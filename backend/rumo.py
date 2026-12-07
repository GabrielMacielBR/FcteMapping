"""Ponte para as rotas determinísticas do RUmo (Grupo 04), usadas pelas telas do app.

O chat já fala com o RUmo por POST /perguntar (consultas_rag.py). As telas de Fluxograma,
Minha Semana, cartão proativo e Perfil precisam das outras rotas do RUmo: grafo curricular,
oferta de turmas, cartão do Milton, semana com alertas, aviso de privacidade e saúde.

O navegador nunca fala direto com o RUmo: o token (RUMO_API_TOKEN) fica só no servidor, e só
as rotas desta lista passam. Nenhuma dessas rotas usa LLM nem guarda o que recebe (o RUmo
devolve `persistido_em_servidor: false`); aqui também não se guarda nada.
"""
import asyncio
import logging

import httpx
from fastapi import Body, FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse

from .consultas_rag import cabecalhos_integracao

log = logging.getLogger('coleta.rumo')

# (método, caminho no RUmo) -> parâmetros de consulta aceitos (GET)
ROTAS_GET = {
    'grafo': ('curriculo_id', 'curso', 'vigencia'),
    'turmas': ('codigo', 'dia', 'busca', 'limite'),
    'privacidade/documento': (),
    'saude': (),
    'calendario': ('data',),
    'precos': (),
}
ROTAS_POST = {'grafo/progresso', 'proativo', 'minha-semana'}

MAX_RESPOSTA = 2_000_000      # o grafo completo de um currículo tem ~150 KB
MAX_CORPO = 20_000            # perfis e listas de disciplinas são pequenos
TIMEOUT_S = 20                # rotas determinísticas: respondem em menos de 1 s


def registrar(app: FastAPI, settings, throttle, transport=None):

    async def repassar(metodo: str, rota: str, params: dict | None = None, corpo: dict | None = None):
        url = settings.rumo_api_url.strip()
        if not url:
            raise HTTPException(503, 'RUmo não configurado neste servidor (RUMO_API_URL).')
        token = settings.rumo_api_token.get_secret_value().strip()
        timeout = min(TIMEOUT_S, settings.rumo_timeout_seconds)
        try:
            prazo = httpx.Timeout(timeout, connect=min(10, timeout))
            async with asyncio.timeout(timeout), httpx.AsyncClient(transport=transport, timeout=prazo, follow_redirects=False) as cliente:
                resposta = await cliente.request(metodo, f"{url.rstrip('/')}/{rota}", params=params or None, json=corpo,
                                                 headers=cabecalhos_integracao(url, token))
        except (httpx.HTTPError, TimeoutError) as exc:
            log.warning('grupo04: /%s indisponível (%s)', rota, type(exc).__name__)
            raise HTTPException(503, 'O RUmo não respondeu agora. Tente de novo em instantes.') from exc
        if len(resposta.content) > MAX_RESPOSTA:
            raise HTTPException(502, 'Resposta do RUmo grande demais.')
        try:
            dados = resposta.json()
        except ValueError as exc:
            raise HTTPException(502, 'O RUmo respondeu algo que não é JSON.') from exc
        if resposta.status_code >= 500:
            raise HTTPException(503, 'O RUmo está com problema agora.')
        # 404 (currículo não existe) e 422 (dia inválido) chegam como estão: a tela explica.
        return JSONResponse(dados, status_code=resposta.status_code,
                            headers={'Cache-Control': 'no-store'})

    @app.get('/api/rumo/{rota:path}', include_in_schema=False)
    async def rumo_get(rota: str, request: Request):
        if rota not in ROTAS_GET:
            raise HTTPException(404, 'Rota do RUmo não liberada.')
        throttle(request, 'rumo')
        aceitos = ROTAS_GET[rota]
        params = {k: v[:120] for k, v in request.query_params.items() if k in aceitos}
        return await repassar('GET', rota, params=params)

    @app.post('/api/rumo/{rota:path}', include_in_schema=False)
    async def rumo_post(rota: str, request: Request, corpo: dict = Body(default_factory=dict)):
        if rota not in ROTAS_POST:
            raise HTTPException(404, 'Rota do RUmo não liberada.')
        throttle(request, 'rumo')
        tamanho = request.headers.get('content-length') or '0'
        if not tamanho.isdigit() or int(tamanho) > MAX_CORPO:
            raise HTTPException(413, 'Pedido grande demais.')
        return await repassar('POST', rota, corpo=corpo)
