"""Eventos de extensão com inscrição aberta no campus Gama, lidos do SIGAA (página pública).

Fonte: a lista pública "Inscrições Abertas" da extensão (SIGAA_EVENTOS_URL). Um GET simples já
traz todas as ações abertas da UnB, com a coluna Campus; ficam as de Gama. Para cada uma, a
página pública de detalhe (o próprio SIGAA publica como "Url da Ação") dá o resumo, o tipo
(palestra, minicurso...) e a carga horária.

- Lido no máximo a cada SIGAA_EVENTOS_HORAS; quem abre o app recebe a cópia guardada (nunca espera
  o SIGAA). Com o SIGAA fora do ar ou com o layout mudado, segue a última leitura boa.
- O detalhe de cada ação é lido uma vez (ids novos) e guardado.
- Só o que o app mostra: nada de coordenador, responsável, e-mail ou telefone.
- Histórico: a cada leitura, os eventos vão para a tabela public.eventos_sigaa do Supabase
  (supabase/migrations/20261202_eventos_sigaa.sql), com upsert pelo id do SIGAA. O evento que sai
  da lista (inscrição encerrada) continua lá: é o registro do semestre para relatório. Sem
  SUPABASE_URL/SUPABASE_SECRET_KEY, ou com o banco fora, o app segue igual (só não guarda).
"""
from __future__ import annotations

import asyncio
import html
import logging
import re
import time
from datetime import date, datetime
from zoneinfo import ZoneInfo

import httpx
from fastapi import FastAPI, Request

from .config import Settings

log = logging.getLogger('coleta.sigaa')

FUSO = ZoneInfo('America/Sao_Paulo')
BASE = 'https://sigaa.unb.br'
DETALHE = BASE + '/sigaa/link/public/extensao/visualizacaoAcaoExtensao/{id}'
INSCRICAO = BASE + '/sigaa/link/public/extensao/acessarAreaInscrito'
AGENTE = 'ColetaFCTE/1.0 (mapa do campus Gama; leitura da lista publica de extensao)'
MAX_EVENTOS = 40
TURNOS = re.compile(r'^(?:matutino|vespertino|noturno|integral)(?:\s+e\s+(?:matutino|vespertino|noturno))*$', re.I)
HORARIO = re.compile(r'(\d{1,2}):(\d{2})\s*(?:às|as|a|-)\s*(\d{1,2}):(\d{2})', re.I)
PERIODO = re.compile(r'(\d{2}/\d{2}/\d{4})\s*a\s*(\d{2}/\d{2}/\d{4})')


def _conserta(texto: str) -> str:
    """Texto colado no SIGAA em UTF-8 e servido como latin-1 ("InovaÃ§Ã£o"): desfaz a troca."""
    if re.search('[ÃÂ][\x80-\xbf]', texto):
        try:
            return texto.encode('latin-1').decode('utf-8')
        except (UnicodeEncodeError, UnicodeDecodeError):
            return texto
    return texto


def _texto(trecho: str) -> str:
    sem_tags = re.sub(r'<br\s*/?>', '\n', trecho, flags=re.I)
    sem_tags = re.sub(r'<!--.*?-->|<[^>]+>', ' ', sem_tags, flags=re.S)
    return _conserta(re.sub(r'[ \t\r\f\v]+', ' ', html.unescape(sem_tags)).replace('\xa0', ' ').strip())


def _uma_linha(trecho: str) -> str:
    return re.sub(r'\s+', ' ', _texto(trecho)).strip()


def _data(texto: str) -> date | None:
    try:
        return datetime.strptime(texto, '%d/%m/%Y').date()
    except ValueError:
        return None


def _realizacao(bloco: str) -> dict:
    """'Gama - Auditório da FCTE - Matutino e Vespertino - 12:00 às 14:00' -> local, turno, horário."""
    m = re.search(r'Realiza\w*\s*:(.*)', bloco, re.S | re.I)
    if not m:
        return {}
    partes = [p.strip() for p in re.sub(r'\s+', ' ', m.group(1)).split(' - ') if p.strip()]
    if partes and partes[0].lower() in {'gama', 'darcy ribeiro', 'planaltina', 'ceilândia', 'ceilandia'}:
        partes = partes[1:]
    turno, horario, local = None, None, []
    for p in partes:
        h = HORARIO.search(p)
        if h:
            horario = (f'{int(h[1]):02d}:{h[2]}', f'{int(h[3]):02d}:{h[4]}')
        elif TURNOS.match(p):
            turno = p.capitalize()
        else:
            local.append(p)
    return {'local': ' - '.join(local)[:160] or None, 'turno': turno, 'horario': horario}


def ler_lista(pagina: str, campus: str = 'Gama') -> list[dict]:
    """Linhas da tabela 'Inscrições Abertas' do campus pedido."""
    inicio = pagina.find('Abertas')
    if inicio < 0:
        raise ValueError('A lista de inscrições abertas não está na página.')
    eventos = []
    for linha in re.findall(r'<tr[^>]*>(.*?)</tr>', pagina[inicio:], re.S):
        celulas = re.findall(r'<td[^>]*>(.*?)</td>', linha, re.S)
        ident = re.search(r"idAtividadeExtensaoSelecionada'\s*:\s*'(\d+)'", linha)
        if len(celulas) < 11 or not ident:
            continue
        col = [_uma_linha(c) for c in celulas]
        if col[4].casefold() != campus.casefold():
            continue
        titulo = re.search(r'<span[^>]*font-weight:\s*bold[^>]*>(.*?)</span>', celulas[0], re.S)
        inscricao, periodo = PERIODO.search(col[5]), PERIODO.search(col[6])
        numero = lambda t: int(t) if t.isdigit() else None
        eventos.append({
            'id': ident[1], 'titulo': _uma_linha(titulo[1] if titulo else celulas[0])[:200],
            'tipo': col[1].capitalize(), 'area': col[2].capitalize(), 'unidade': col[3][:40],
            'inscricao_inicio': inscricao and str(_data(inscricao[1])), 'inscricao_fim': inscricao and str(_data(inscricao[2])),
            'inicio': periodo and str(_data(periodo[1])), 'fim': periodo and str(_data(periodo[2])),
            'vagas': numero(col[7]), 'aprovadas': numero(col[8]), 'vagas_restantes': numero(col[10]),
            **_realizacao(_texto(celulas[0])),
        })
    return eventos[:MAX_EVENTOS]


def ler_detalhe(pagina: str) -> dict:
    """Do detalhe público: tipo do evento, carga horária, local, horário e o resumo (sem contatos)."""
    campos = {_uma_linha(k).rstrip(':'): _uma_linha(v)
              for k, v in re.findall(r'<th[^>]*>(.*?)</th>\s*<td[^>]*>(.*?)</td>', pagina, re.S)}
    resumo = re.search(r'<h4>\s*Resumo\s*</h4>(.*?)(?:<h4>|</body>)', pagina, re.S | re.I)
    texto = re.sub(r'^\s*Resumo\s*:\s*', '', _texto(resumo[1]) if resumo else '', flags=re.I)
    texto = re.sub(r'\s*\n\s*', '\n', texto).strip()
    if len(texto) > 700:
        texto = texto[:700].rsplit(' ', 1)[0] + '…'
    horario = HORARIO.search(campos.get('Horário', ''))
    carga = re.match(r'\d+', campos.get('Carga Horária', ''))
    return {
        'tipo_evento': campos.get('Tipo do Evento', '').capitalize() or None,
        'carga_horaria': int(carga[0]) if carga else None,
        'local': campos.get('Local de Realização') or None,
        'horario': (f'{int(horario[1]):02d}:{horario[2]}', f'{int(horario[3]):02d}:{horario[4]}') if horario else None,
        'resumo': texto or None,
    }


def no_campus(local: str | None) -> str | None:
    """Prédio do mapa para o pino: o auditório da FCTE fica na UAC."""
    t = (local or '').casefold()
    for chave, predio in (('ued', 'UED'), ('uac', 'UAC'), ('ldtea', 'LDTEA'), ('audit', 'UAC'), ('restaurante', 'RU'), (' ru', 'RU'), ('ginásio', 'Quadra'), ('quadra', 'Quadra')):
        if chave in t:
            return predio
    return None


def montar(evento: dict, detalhe: dict | None) -> dict:
    d = detalhe or {}
    horario = d.get('horario') or evento.get('horario')
    local = d.get('local') or evento.get('local')
    if local and re.search(r'audit[óo]rio', local, re.I):
        local = 'Auditório da FCTE'   # "...TEL - Auditório da Faculdade de Ciências..." e variações
    elif local and re.search(r'CAMPUS UNB GAMA|FACULDADE DE CI', local, re.I):
        local = 'Campus Gama (FCTE)'
    elif local:
        local = local[0].upper() + local[1:]
    return {
        'id': f"sigaa-{evento['id']}", 'fonte': 'sigaa', 'titulo': evento['titulo'],
        'inicio': evento.get('inicio'), 'fim': evento.get('fim'),
        'hora_inicio': horario[0] if horario else None, 'hora_fim': horario[1] if horario else None,
        'turno': evento.get('turno'), 'local': local, 'predio': no_campus(local),
        'tipo': d.get('tipo_evento') or evento.get('tipo'), 'area': evento.get('area'),
        'carga_horaria': d.get('carga_horaria'), 'resumo': d.get('resumo'),
        'inscricao_inicio': evento.get('inscricao_inicio'), 'inscricao_fim': evento.get('inscricao_fim'),
        'vagas': evento.get('vagas'), 'aprovadas': evento.get('aprovadas'), 'vagas_restantes': evento.get('vagas_restantes'),
        'url': DETALHE.format(id=evento['id']), 'url_inscricao': INSCRICAO,
    }


def semestre_de(dia: str | None) -> str | None:
    """'2026-09-08' -> '2026.2' (1º semestre até julho)."""
    if not dia:
        return None
    return f'{dia[:4]}.{1 if int(dia[5:7]) <= 7 else 2}'


def linha_historico(e: dict, agora: str) -> dict:
    """Uma linha de public.eventos_sigaa. Sem primeira_vez: o banco preenche só ao inserir."""
    return {
        'id_sigaa': int(e['id'].removeprefix('sigaa-')), 'campus': 'Gama', 'semestre': semestre_de(e.get('inicio')),
        'titulo': e['titulo'], 'tipo': e.get('tipo'), 'area': e.get('area'), 'local': e.get('local'), 'predio': e.get('predio'),
        'inicio': e.get('inicio'), 'fim': e.get('fim'), 'hora_inicio': e.get('hora_inicio'), 'hora_fim': e.get('hora_fim'),
        'turno': e.get('turno'), 'carga_horaria': e.get('carga_horaria'), 'resumo': e.get('resumo'),
        'inscricao_inicio': e.get('inscricao_inicio'), 'inscricao_fim': e.get('inscricao_fim'),
        'vagas': e.get('vagas'), 'aprovadas': e.get('aprovadas'), 'vagas_restantes': e.get('vagas_restantes'),
        'url': e.get('url'), 'ultima_vez': agora,
    }


async def guardar_historico(settings: Settings, eventos: list[dict], transport=None) -> bool:
    """Upsert no Supabase (chave secreta do servidor; o RLS da tabela só libera leitura)."""
    url, chave = settings.supabase_url.strip().rstrip('/'), settings.supabase_secret_key.get_secret_value().strip()
    if not (url and chave and eventos):
        return False
    cabecalhos = {'apikey': chave, 'Content-Type': 'application/json', 'Prefer': 'resolution=merge-duplicates,return=minimal'}
    if not chave.startswith('sb_secret_'):   # chave legada (JWT) vai também como Bearer
        cabecalhos['Authorization'] = f'Bearer {chave}'
    agora = datetime.now(FUSO).isoformat(timespec='seconds')
    try:
        async with httpx.AsyncClient(transport=transport, timeout=15) as cliente:
            r = await cliente.post(f'{url}/rest/v1/eventos_sigaa', params={'on_conflict': 'id_sigaa'},
                                   headers=cabecalhos, json=[linha_historico(e, agora) for e in eventos])
        if r.is_success:
            return True
        log.warning('SIGAA: histórico não foi salvo (Supabase HTTP %s; a tabela eventos_sigaa existe?)', r.status_code)
    except httpx.HTTPError as exc:
        log.warning('SIGAA: histórico não foi salvo (%s)', type(exc).__name__)
    return False


def registrar(app: FastAPI, settings: Settings, throttle, transport=None):
    estado: dict = {'eventos': [], 'lido_em': None, 'proxima': 0.0, 'erro': None}
    detalhes: dict[str, dict] = {}
    trava = asyncio.Lock()
    tarefas: set[asyncio.Task] = set()

    async def atualizar() -> None:
        url = settings.sigaa_eventos_url.strip()
        if not url:
            return
        async with httpx.AsyncClient(transport=transport, timeout=httpx.Timeout(25, connect=8), follow_redirects=True,
                                     headers={'User-Agent': AGENTE}) as cliente:
            resposta = await cliente.get(url)
            resposta.raise_for_status()
            lista = ler_lista(resposta.text)
            for e in lista:
                if e['id'] in detalhes:
                    continue
                try:
                    r = await cliente.get(DETALHE.format(id=e['id']))
                    detalhes[e['id']] = ler_detalhe(r.text) if r.is_success else {}
                except httpx.HTTPError:
                    pass   # sem detalhe: o evento sai só com o que a lista tem (tenta de novo na próxima)
        hoje = datetime.now(FUSO).date().isoformat()
        eventos = [montar(e, detalhes.get(e['id'])) for e in lista]
        await guardar_historico(settings, eventos, transport)
        estado['eventos'] = [e for e in eventos if not e['fim'] or e['fim'] >= hoje]
        estado['lido_em'] = datetime.now(FUSO).isoformat(timespec='minutes')
        estado['erro'] = None
        for velho in set(detalhes) - {e['id'] for e in lista}:
            detalhes.pop(velho, None)

    async def garantir() -> None:
        if time.monotonic() < estado['proxima']:
            return
        async with trava:   # várias telas abrindo juntas fazem uma leitura só
            if time.monotonic() < estado['proxima']:
                return
            try:
                await atualizar()
                estado['proxima'] = time.monotonic() + settings.sigaa_eventos_horas * 3600
            except (httpx.HTTPError, ValueError) as exc:
                log.warning('SIGAA: não consegui ler os eventos (%s); sigo com a última leitura', type(exc).__name__)
                estado['erro'] = 'O SIGAA não respondeu agora; mostrando a última leitura.'
                estado['proxima'] = time.monotonic() + 15 * 60   # tenta de novo em 15 min

    @app.get('/api/eventos/sigaa')
    async def eventos_sigaa(request: Request):
        throttle(request, 'sigaa')
        if estado['lido_em'] is None:
            await garantir()                       # primeira leitura: espera
        elif time.monotonic() >= estado['proxima'] and not trava.locked():
            tarefas.add(t := asyncio.create_task(garantir()))   # vencida: renova por trás, responde a cópia
            t.add_done_callback(tarefas.discard)
        return {'eventos': estado['eventos'], 'lido_em': estado['lido_em'], 'aviso': estado['erro'],
                'fonte': 'SIGAA UnB · Extensão · Inscrições abertas (campus Gama)'}
