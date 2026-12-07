"""Clientes HTTP do contrato /perguntar. Cada grupo mantém seu próprio pipeline."""
import logging
import asyncio
import re
from typing import Literal
from urllib.parse import urlsplit
from uuid import uuid4

import httpx
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from .navegacao import PlanoNavegacao

log = logging.getLogger('coleta.rag')


class RespostaRemota(BaseModel):
    model_config = ConfigDict(extra='ignore', strict=True)
    grupo: Literal['grupo09', 'grupo04']
    resposta: str = Field(min_length=1, max_length=20000)
    encontrou_base: bool
    fontes: list[dict] = Field(max_length=20)
    status: Literal['answered', 'insufficient', 'unavailable'] | None = None


def indisponivel(grupo, mensagem, status_http=None):
    return {'grupo': grupo, 'status': 'unavailable', 'indisponivel': True,
            'encontrou_base': False, 'fontes': [], 'resposta': mensagem,
            'status_http': status_http, 'request_id': str(uuid4())}


def normalizar_resposta(dados, grupo):
    resposta = RespostaRemota.model_validate(dados)
    if resposta.grupo != grupo or (resposta.encontrou_base and not resposta.fontes):
        raise ValueError('Grupo ou evidências incompatíveis com o contrato')
    status = resposta.status or ('answered' if resposta.encontrou_base else 'insufficient')
    if (status == 'answered') != resposta.encontrou_base:
        raise ValueError('Status incompatível com encontrou_base')
    campos = ('n', 'doc_id', 'titulo', 'orgao', 'pagina', 'url')
    extras = ('chunk_id', 'versao', 'trecho', 'secao', 'data_revisao', 'validade')
    fontes, numeros = [], set()
    for fonte in resposta.fontes:
        n = fonte.get('n')
        if type(n) is not int or n < 1 or n in numeros or not isinstance(fonte.get('doc_id'), str):
            raise ValueError('Referências inválidas')
        numeros.add(n)
        fontes.append({**{k: fonte.get(k) for k in campos}, **{k: fonte[k] for k in extras if k in fonte}})
    citadas = {int(n) for n in re.findall(r'\[(\d+)\]', resposta.resposta)}
    if resposta.encontrou_base and (not citadas or not citadas <= numeros):
        raise ValueError('Citação sem fonte correspondente')
    # Não trunca a resposta: isso poderia cortar uma afirmação ou sua referência.
    parte = {'grupo': grupo, 'status': status, 'resposta': resposta.resposta,
             'encontrou_base': resposta.encontrou_base, 'fontes': fontes,
             'alertas': [str(v) for v in (dados.get('valores_sem_fonte') or [])][:10]}
    if status == 'unavailable':
        parte['indisponivel'] = True
    if grupo == 'grupo04' and isinstance(dados.get('trace'), dict):
        parte['trace'] = resumir_trace(dados['trace'])
    if grupo == 'grupo09' and dados.get('navegacao') is not None:
        plano = PlanoNavegacao.model_validate(dados['navegacao'])
        if plano.total != len(plano.locais) or any(l.fonte_n not in numeros for l in plano.locais):
            raise ValueError('Inventário espacial incompleto ou sem fonte correspondente')
        parte['navegacao'] = plano.model_dump()
    for campo in ('contrato_versao', 'dominio', 'request_id', 'base_version', 'modelo', 'backend',
                  'tempo_ms', 'usage', 'afirmacoes', 'trechos', 'max_trechos_aplicado'):
        if campo in dados:
            parte[campo] = dados[campo]
    return parte


def resumir_trace(trace: dict) -> dict:
    """Trace do orquestrador do RUmo (?trace=true), sem os trechos inteiros nem as mensagens.

    Fica o que a tela "Como cheguei nisso" mostra: subperguntas, agentes e ferramentas acionados,
    tempos e o veredito do Agente Validador. Os trechos já vêm nas fontes da resposta.
    """
    def texto(v, n=200):
        return str(v)[:n] if v is not None else ''
    etapas = {e.get('etapa'): e for e in trace.get('etapas') or [] if isinstance(e, dict)}
    execucoes = []
    for ex in (etapas.get('execucao_paralela') or {}).get('execucoes') or []:
        if not isinstance(ex, dict):
            continue
        ferramenta = ex.get('ferramenta') if isinstance(ex.get('ferramenta'), dict) else None
        execucoes.append({'agente': texto(ex.get('nome_agente') or ex.get('agente'), 60),
                          'subpergunta': texto(ex.get('subpergunta')),
                          'tempo_s': ex.get('tempo_total_s') if isinstance(ex.get('tempo_total_s'), (int, float)) else None,
                          'trechos': ex.get('n_trechos') if isinstance(ex.get('n_trechos'), int) else None,
                          'ferramenta': texto(ferramenta.get('nome'), 60) if ferramenta else '',
                          'erro': texto(ex.get('erro'), 120)})
    validacao = []
    for r in (etapas.get('validacao_factual') or {}).get('resultados') or []:
        if isinstance(r, dict):
            validacao.append({'agente': texto(r.get('agente'), 60), 'aprovado': bool(r.get('aprovado')),
                              'motivos': [texto(m, 160) for m in (r.get('motivos') or [])[:5]]})
    return {'subperguntas': [texto(s) for s in (trace.get('subperguntas') or [])[:6]],
            'execucoes': execucoes[:8], 'validacao': validacao[:8],
            'degradado': bool(trace.get('degradado')),
            'avisos': [texto(a, 200) for a in (trace.get('avisos') or [])[:5]]}


async def consultar(grupo, url, token, timeout, pergunta, contexto, max_trechos=5, transport=None):
    nome, variavel = ('RAG de serviços e infraestrutura', 'G09_API_URL') if grupo == 'grupo09' else ('RUmo', 'RUMO_API_URL')
    if not url.strip():
        return indisponivel(grupo, f'O {nome} não está configurado neste servidor. Configure {variavel}.')
    try:
        headers = cabecalhos_integracao(url, token)
        prazo = httpx.Timeout(timeout, connect=min(10, timeout))
        async with asyncio.timeout(timeout), httpx.AsyncClient(transport=transport, timeout=prazo, follow_redirects=False) as cliente:
            # Do RUmo pede também o trace do orquestrador (agentes, ferramentas e validação).
            params = {'trace': 'true'} if grupo == 'grupo04' else None
            resposta = await cliente.post(f"{url.rstrip('/')}/perguntar", headers=headers, params=params,
                json={'pergunta': pergunta, 'contexto': contexto, 'max_trechos': max_trechos})
        resposta.raise_for_status()
        # O trace do RUmo traz as mensagens entre agentes com os trechos: cabe mais.
        if len(resposta.content) > (2_000_000 if grupo == 'grupo04' else 512_000):
            raise ValueError('Resposta remota excede limite')
        return normalizar_resposta(resposta.json(), grupo)
    except httpx.HTTPStatusError as exc:
        codigo = exc.response.status_code
        try:
            dados = exc.response.json()
            if isinstance(dados, dict) and dados.get('grupo') == grupo and dados.get('status') == 'unavailable':
                parte = normalizar_resposta(dados, grupo)
                return parte | {'status_http': codigo}  # preserva o UUID da falha no RAG de origem
        except (ValueError, ValidationError, TypeError):
            pass
        mensagem = f'O {nome} está temporariamente indisponível.'
        if codigo in (401, 403):
            mensagem = f'O servidor não conseguiu autenticar no {nome}. A equipe precisa conferir o token da integração.'
        elif codigo == 429:
            mensagem = f'O {nome} atingiu o limite de consultas. Aguarde antes de tentar novamente.'
        log.warning('%s: HTTP %s', grupo, codigo)
        return indisponivel(grupo, mensagem, codigo)
    except httpx.ConnectTimeout:
        log.warning('%s: tempo esgotado ao conectar', grupo)
        return indisponivel(grupo, f'Não foi possível consultar o {nome} agora. As outras partes continuam disponíveis.', 503)
    except (httpx.TimeoutException, TimeoutError):
        return indisponivel(grupo, f'O {nome} demorou a responder. As outras partes continuam disponíveis.', 504)
    except (httpx.HTTPError, ValueError, ValidationError, AttributeError, TypeError):
        log.warning('%s: serviço inacessível ou contrato inválido', grupo)
        return indisponivel(grupo, f'Não foi possível consultar o {nome} agora. As outras partes continuam disponíveis.', 503)


def fallback_g09_ativo(settings):
    return bool(settings.g09_fallback_url.strip() and settings.g09_fallback_token.get_secret_value().strip())


async def perguntar_grupo09(settings, pergunta, contexto, max_trechos=5, transport=None):
    """RAG completo (Mac/ngrok) primeiro; se estiver fora, repassa ao deploy light do Render.

    Não recorre à reserva quando o RAG completo estourou o tempo de leitura: ele estava
    respondendo, e somar outra espera deixaria o chat lento demais.
    """
    max_trechos = min(max_trechos, 5)
    primario = await consultar('grupo09', settings.g09_api_url, settings.g09_api_token.get_secret_value().strip(),
        settings.g09_timeout_seconds, pergunta, contexto, max_trechos, transport)
    if not primario.get('indisponivel') or primario.get('status_http') == 504 or not fallback_g09_ativo(settings):
        return primario
    log.warning('grupo09: RAG completo indisponível (HTTP %s); usando o deploy light', primario.get('status_http'))
    reserva = await consultar('grupo09', settings.g09_fallback_url, settings.g09_fallback_token.get_secret_value().strip(),
        settings.g09_fallback_timeout_seconds, pergunta, contexto, max_trechos, transport)
    if reserva.get('indisponivel'):
        log.warning('grupo09: deploy light também indisponível (HTTP %s)', reserva.get('status_http'))
        return primario
    return reserva | {'fallback': True}


async def perguntar_rumo(settings, pergunta, contexto, transport=None):
    return await consultar('grupo04', settings.rumo_api_url, settings.rumo_api_token.get_secret_value().strip(),
        settings.rumo_timeout_seconds, pergunta, contexto, transport=transport)


def cabecalhos_integracao(url, token=''):
    """Somente o backend envia a credencial; ngrok deve devolver JSON, sem página intermediária."""
    headers = {'X-Campus-RAG-Client': 'portal', 'Accept': 'application/json'}
    host = (urlsplit(url).hostname or '').lower()
    if any(host.endswith('.' + sufixo) for sufixo in ('ngrok-free.app', 'ngrok-free.dev', 'ngrok.app', 'ngrok.dev', 'ngrok.io')):
        headers['ngrok-skip-browser-warning'] = '1'
    if token:
        headers['Authorization'] = f'Bearer {token}'
    return headers


async def cardapio_estruturado_rumo(settings, data_iso: str, refeicao: str, transport=None) -> dict | None:
    """GET /cardapio do RUmo: o cardápio já separado por compartimento, lido do PDF da DRU, sem LLM.

    Responde em menos de 1 s, contra 10 a 70 s do /perguntar (que passa pelo LLM), e não depende
    de ler texto livre. None quando o RUmo não tem essa rota ou não respondeu.
    """
    url = settings.rumo_api_url.strip()
    if not url:
        return None
    timeout = settings.rumo_timeout_seconds
    try:
        prazo = httpx.Timeout(timeout, connect=min(10, timeout))
        async with asyncio.timeout(timeout), httpx.AsyncClient(transport=transport, timeout=prazo, follow_redirects=False) as cliente:
            resposta = await cliente.get(f"{url.rstrip('/')}/cardapio", params={'data': data_iso, 'refeicao': refeicao},
                                         headers=cabecalhos_integracao(url, settings.rumo_api_token.get_secret_value().strip()))
        resposta.raise_for_status()
        if len(resposta.content) > 512_000:
            raise ValueError('Resposta remota excede limite')
        dados = resposta.json()
    except (httpx.HTTPError, TimeoutError, ValueError) as exc:
        log.warning('grupo04: /cardapio indisponível (%s)', type(exc).__name__)
        return None
    if not isinstance(dados, dict) or not isinstance(dados.get('dados'), dict):
        return None
    return dados
