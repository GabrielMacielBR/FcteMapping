"""Grade do SIGAA por print ou PDF: o backend repassa o arquivo ao RAG do Grupo 09 e devolve a grade lida.

Fluxo: app -> POST /api/grade/importar (multipart `arquivo`) -> RAG completo pelo túnel
(G09_API_URL + G09_API_TOKEN, rota /api/v1/grade/consultar) e, se ele estiver fora, o deploy
light do Render (G09_FALLBACK_*). O RAG faz OCR local, recorta só as tabelas (sem nome,
matrícula nem código do documento) e o Gemini transcreve. Aqui:
  - o arquivo só passa pela memória: não é gravado, não vai para log nem para o banco;
  - a resposta é validada e reduzida ao que o app usa (turmas, encontros, locais, pendências);
  - salvar a grade é do app (aparelho e, com conta, a tabela `grades` no Supabase).
"""
from __future__ import annotations

import asyncio
import logging
from typing import Literal

import httpx
from fastapi import FastAPI, File, HTTPException, Request, UploadFile
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from .config import Settings
from .consultas_rag import cabecalhos_integracao, fallback_g09_ativo

log = logging.getLogger('coleta.grade')

LIMITE_BYTES = 8 * 1024 * 1024          # o mesmo limite do RAG
ROTA_RAG = '/api/v1/grade/consultar'
TIMEOUT_S = 210                          # o RAG tenta por até ~170 s quando o Gemini está sobrecarregado
TIPOS = {b'%PDF-': ('comprovante.pdf', 'application/pdf'),
         b'\x89PNG\r\n\x1a\n': ('grade.png', 'image/png'),
         b'\xff\xd8\xff': ('grade.jpg', 'image/jpeg')}


class _M(BaseModel):
    model_config = ConfigDict(extra='ignore')


class Encontro(_M):
    dia: Literal['seg', 'ter', 'qua', 'qui', 'sex', 'sab']
    inicio: str = Field(pattern=r'^([01]\d|2[0-3]):[0-5]\d$')
    fim: str = Field(pattern=r'^([01]\d|2[0-3]):[0-5]\d$')


class Local(_M):
    textoOriginal: str = Field(max_length=80)
    situacao: Literal['declarado', 'a_definir'] = 'declarado'
    codigo: str | None = Field(default=None, max_length=40)


class Localizacao(_M):
    textoOriginal: str = Field(max_length=80)
    predio: str = Field(max_length=40)
    andar: str | None = Field(default=None, max_length=40)
    ambienteId: str | None = Field(default=None, max_length=40)
    precisao: Literal['ambiente', 'predio']


class Pendencia(_M):
    codigo: str = Field(max_length=60)
    mensagem: str = Field(max_length=300)
    codigoComponente: str | None = Field(default=None, max_length=12)


class Turma(_M):
    codigoComponente: str = Field(pattern=r'^[A-Z]{2,4}\d{3,4}$')
    nomeComponente: str | None = Field(default=None, max_length=200)
    turma: str | None = Field(default=None, max_length=20)
    situacaoOriginal: str | None = Field(default=None, max_length=80)
    encontros: list[Encontro] = Field(default_factory=list, max_length=20)
    localTextoOriginal: str | None = Field(default=None, max_length=120)
    locaisDeclarados: list[Local] = Field(default_factory=list, max_length=6)
    localizacoes: list[Localizacao] = Field(default_factory=list, max_length=6)
    pendencias: list[Pendencia] = Field(default_factory=list, max_length=20)


class Grade(_M):
    semestre: str | None = Field(default=None, pattern=r'^\d{4}\.[1-3]$')
    origem: Literal['pdf_texto', 'pdf_visual', 'imagem', 'formulario']
    turmas: list[Turma] = Field(max_length=40)
    pendencias: list[Pendencia] = Field(default_factory=list, max_length=40)


class _Resposta(_M):
    grade: Grade


def tipo_do_arquivo(conteudo: bytes) -> tuple[str, str]:
    for assinatura, tipo in TIPOS.items():
        if conteudo.startswith(assinatura):
            return tipo
    raise HTTPException(415, 'Envie um PDF ou uma imagem PNG/JPEG do comprovante.')


class Indisponivel(Exception):
    def __init__(self, status: int, mensagem: str):
        super().__init__(mensagem)
        self.status, self.mensagem = status, mensagem


async def _ler_no_rag(url: str, token: str, conteudo: bytes, nome: str, tipo: str, transport=None) -> dict:
    if not url.strip():
        raise Indisponivel(503, 'A leitura de grade não está configurada neste servidor (G09_API_URL).')
    try:
        prazo = httpx.Timeout(TIMEOUT_S, connect=10)
        async with asyncio.timeout(TIMEOUT_S + 5), httpx.AsyncClient(transport=transport, timeout=prazo, follow_redirects=False) as cliente:
            resposta = await cliente.post(f"{url.rstrip('/')}{ROTA_RAG}", headers=cabecalhos_integracao(url, token),
                                          files={'arquivo': (nome, conteudo, tipo)})
    except httpx.ConnectError:
        raise Indisponivel(503, 'Não foi possível falar com o leitor de grade agora.') from None
    except (httpx.TimeoutException, TimeoutError):
        raise Indisponivel(504, 'A leitura do comprovante demorou demais. Tente de novo em instantes.') from None
    except httpx.HTTPError:
        raise Indisponivel(503, 'Não foi possível falar com o leitor de grade agora.') from None
    if resposta.status_code in (413, 415, 422):
        try:
            detalhe = str(resposta.json().get('detail') or '')[:200]
        except ValueError:
            detalhe = ''
        raise HTTPException(resposta.status_code, detalhe or 'Não consegui ler esse arquivo. Envie o comprovante do SIGAA em PDF ou um print nítido.')
    if resposta.status_code == 429:
        raise HTTPException(429, 'O leitor está ocupado com outro comprovante. Tente de novo em instantes.', headers={'Retry-After': '20'})
    if resposta.status_code in (401, 403):
        log.warning('grade: o RAG recusou a credencial (HTTP %s)', resposta.status_code)
        raise Indisponivel(503, 'O servidor não conseguiu autenticar no leitor de grade.')
    if not resposta.is_success:
        raise Indisponivel(503 if resposta.status_code >= 500 else 502, 'O leitor de grade está indisponível agora.')
    if len(resposta.content) > 400_000:
        raise Indisponivel(502, 'O leitor de grade devolveu uma resposta grande demais.')
    try:
        return _Resposta.model_validate(resposta.json()).grade.model_dump()
    except (ValueError, ValidationError):
        log.warning('grade: resposta fora do contrato')
        raise Indisponivel(502, 'O leitor de grade devolveu uma leitura inválida. Tente de novo.') from None


async def importar_grade(settings: Settings, conteudo: bytes, transport=None) -> dict:
    """RAG completo (túnel) primeiro; fora do ar, o deploy light do Render."""
    nome, tipo = tipo_do_arquivo(conteudo)
    try:
        return await _ler_no_rag(settings.g09_api_url, settings.g09_api_token.get_secret_value().strip(), conteudo, nome, tipo, transport)
    except Indisponivel as primario:
        # Estourou o tempo lendo: estava trabalhando; outra espera de minutos não ajuda.
        if primario.status == 504 or not fallback_g09_ativo(settings):
            raise HTTPException(primario.status, primario.mensagem) from None
        log.warning('grade: RAG completo indisponível (%s); tentando o deploy light', primario.status)
        try:
            return await _ler_no_rag(settings.g09_fallback_url, settings.g09_fallback_token.get_secret_value().strip(),
                                     conteudo, nome, tipo, transport) | {'reserva': True}
        except Indisponivel as reserva:
            raise HTTPException(reserva.status, primario.mensagem if reserva.status != 504 else reserva.mensagem) from None


def registrar(app: FastAPI, settings: Settings, throttle, transport=None):
    @app.post('/api/grade/importar')
    async def grade_importar(request: Request, arquivo: UploadFile = File(...)):
        throttle(request, 'grade')
        conteudo = await arquivo.read(LIMITE_BYTES + 1)
        if len(conteudo) > LIMITE_BYTES:
            raise HTTPException(413, 'O arquivo passa de 8 MB.')
        if not conteudo:
            raise HTTPException(422, 'O arquivo enviado está vazio.')
        grade = await importar_grade(settings, conteudo, transport)
        return {'grade': grade}
