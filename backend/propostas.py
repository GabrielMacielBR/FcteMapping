"""Propostas por ambiente: melhoria, problema ou ideia para uma sala do mapa interno.

Qualquer pessoa da equipe propõe e apoia; só quem revisa muda a situação ou apaga.
O apoio é guardado pelo nome da conta (contas individuais) ou por um código do
aparelho, para a mesma pessoa não contar duas vezes.
"""
from contextlib import contextmanager
from datetime import datetime, timezone
import json
from pathlib import Path
import sqlite3
import threading
from typing import Literal
from uuid import UUID, uuid4

from fastapi import FastAPI, HTTPException, Query, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from .plantas import ID_PREDIO

SALA = r'^[A-Za-z0-9-]{1,24}$'
QUEM = r'^[A-Za-z0-9-]{8,64}$'


class PropostaInput(BaseModel):
    model_config = ConfigDict(extra='forbid')
    predio: str = Field(pattern=ID_PREDIO)
    sala: str = Field(pattern=SALA)
    tipo: Literal['melhoria', 'problema', 'ideia']
    texto: str = Field(min_length=3, max_length=1000)
    quem: str | None = Field(default=None, pattern=QUEM)


class ApoioInput(BaseModel):
    model_config = ConfigDict(extra='forbid')
    quem: str | None = Field(default=None, pattern=QUEM)


class SituacaoInput(BaseModel):
    model_config = ConfigDict(extra='forbid')
    situacao: Literal['aberta', 'em_andamento', 'feita', 'descartada']


def publica(doc: dict) -> dict:
    """O que vai para o app: a contagem de apoios, nunca quem apoiou."""
    return {k: v for k, v in doc.items() if k != 'apoios'} | {'apoios': len(doc.get('apoios', []))}


class PropostaStoreSQLite:
    def __init__(self, directory: Path):
        self.directory = directory

    @contextmanager
    def connect(self):
        self.directory.mkdir(parents=True, exist_ok=True)
        db = sqlite3.connect(self.directory / 'plantas.sqlite3', timeout=15)
        try:
            with db:
                db.execute('CREATE TABLE IF NOT EXISTS propostas (id TEXT PRIMARY KEY, predio TEXT NOT NULL, '
                           'sala TEXT NOT NULL, doc TEXT NOT NULL)')
                yield db
        finally:
            db.close()

    def listar(self, predio: str, sala: str = '') -> list[dict]:
        with self.connect() as db:
            if sala:
                rows = db.execute('SELECT doc FROM propostas WHERE predio = ? AND sala = ?', (predio, sala))
            else:
                rows = db.execute('SELECT doc FROM propostas WHERE predio = ?', (predio,))
            return [json.loads(r[0]) for r in rows]

    def obter(self, pid: str) -> dict | None:
        with self.connect() as db:
            row = db.execute('SELECT doc FROM propostas WHERE id = ?', (pid,)).fetchone()
        return json.loads(row[0]) if row else None

    def salvar(self, doc: dict):
        with self.connect() as db:
            db.execute('INSERT OR REPLACE INTO propostas (id, predio, sala, doc) VALUES (?, ?, ?, ?)',
                       (doc['id'], doc['predio'], doc['sala'], json.dumps(doc, ensure_ascii=False)))

    def apagar(self, pid: str) -> bool:
        with self.connect() as db:
            return db.execute('DELETE FROM propostas WHERE id = ?', (pid,)).rowcount > 0


class PropostaStoreSupabase:
    """Tabela public.propostas (supabase/setup.sql)."""

    def __init__(self, cloud):
        self.cloud = cloud

    def listar(self, predio: str, sala: str = '') -> list[dict]:
        params = {'predio': f'eq.{predio}', 'select': 'doc', 'order': 'created_at.desc', 'limit': 2000}
        if sala:
            params['sala'] = f'eq.{sala}'
        return [r['doc'] for r in self.cloud.json(self.cloud.request('GET', '/rest/v1/propostas', params=params))]

    def obter(self, pid: str) -> dict | None:
        resposta = self.cloud.request('GET', '/rest/v1/propostas', params={'id': f'eq.{UUID(pid)}', 'select': 'doc', 'limit': 1})
        linhas = self.cloud.json(resposta)
        return linhas[0]['doc'] if linhas else None

    def salvar(self, doc: dict):
        self.cloud.request('POST', '/rest/v1/propostas', params={'on_conflict': 'id'},
                           headers={'Prefer': 'resolution=merge-duplicates,return=minimal'},
                           json={'id': doc['id'], 'predio': doc['predio'], 'sala': doc['sala'], 'doc': doc})

    def apagar(self, pid: str) -> bool:
        resposta = self.cloud.request('DELETE', '/rest/v1/propostas', params={'id': f'eq.{UUID(pid)}'},
                                      headers={'Prefer': 'return=representation'})
        return bool(self.cloud.json(resposta))


def get_proposta_store(settings, record_store):
    if settings.storage_provider == 'supabase':
        return PropostaStoreSupabase(record_store)
    return PropostaStoreSQLite(settings.data_dir)


def registrar(app: FastAPI, store, *, pode_moderar, autor, individual, throttle):
    trava = threading.Lock()

    def eleitor(request: Request, quem: str | None) -> str:
        if individual and request.state.user:
            return f'conta:{request.state.user}'
        if not quem:
            raise HTTPException(422, 'Falta o código do aparelho para registrar o apoio.')
        return f'aparelho:{quem}'

    def carregar(pid: UUID) -> dict:
        doc = store.obter(str(pid))
        if doc is None:
            raise HTTPException(404, 'Proposta não encontrada.')
        return doc

    @app.get('/api/propostas')
    def listar_propostas(predio: str = Query(pattern=ID_PREDIO), sala: str = Query('', pattern=r'^[A-Za-z0-9-]{0,24}$')):
        docs = sorted(store.listar(predio, sala), key=lambda d: d['criado_em'], reverse=True)
        docs.sort(key=lambda d: (d.get('situacao') in ('feita', 'descartada'), -len(d.get('apoios', []))))
        return [publica(d) for d in docs]

    @app.post('/api/propostas', status_code=201)
    def criar_proposta(request: Request, entrada: PropostaInput):
        throttle(request, 'records')
        doc = {'id': str(uuid4()), 'predio': entrada.predio, 'sala': entrada.sala, 'tipo': entrada.tipo,
               'texto': entrada.texto.strip(), 'autor': autor(request), 'situacao': 'aberta',
               'criado_em': datetime.now(timezone.utc).isoformat(timespec='seconds'),
               # Quem propõe já apoia.
               'apoios': [eleitor(request, entrada.quem)] if (entrada.quem or (individual and request.state.user)) else []}
        store.salvar(doc)
        return publica(doc)

    @app.post('/api/propostas/{pid}/apoio')
    def apoiar(pid: UUID, request: Request, entrada: ApoioInput):
        throttle(request, 'records')
        quem = eleitor(request, entrada.quem)
        with trava:
            doc = carregar(pid)
            if quem not in doc.get('apoios', []):
                doc['apoios'] = [*doc.get('apoios', []), quem]
                store.salvar(doc)
        return publica(doc)

    @app.patch('/api/propostas/{pid}')
    def mudar_situacao(pid: UUID, request: Request, entrada: SituacaoInput):
        if not pode_moderar(request):
            raise HTTPException(403, 'Só quem revisa pode mudar a situação de uma proposta.')
        with trava:
            doc = carregar(pid) | {'situacao': entrada.situacao, 'situacao_por': autor(request)}
            store.salvar(doc)
        return publica(doc)

    @app.delete('/api/propostas/{pid}', status_code=204)
    def apagar_proposta(pid: UUID, request: Request):
        if not pode_moderar(request):
            raise HTTPException(403, 'Só quem revisa pode apagar uma proposta.')
        if not store.apagar(str(pid)):
            raise HTTPException(404, 'Proposta não encontrada.')
        return Response(status_code=204)
