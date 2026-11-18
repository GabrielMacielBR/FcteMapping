"""Entrega o frontend (build do Vite em frontend/dist), na mesma origem da API para o deploy simples.

- /static/...  JS e CSS com hash no nome: cache longo e imutável.
- /assets/...  dados (GeoJSON, relevo), ícones, fonte e os scripts de tema/teclado
               (frontend/public/assets), sem hash: revalidam a cada uso.
- /, /entrar, /coleta, /planta, /planta/editar: as páginas HTML do build.

Sem `npm run build`, as páginas caem no HTML-fonte (frontend/*.html), que só funciona pelo
`npm run dev` do Vite; o servidor avisa no log. Dados e API continuam funcionando.
"""
from hashlib import sha1
import logging
from pathlib import Path
import re

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from starlette.middleware.gzip import GZipMiddleware

from .config import Settings

log = logging.getLogger(__name__)

FRONTEND = Path(__file__).resolve().parents[1] / 'frontend'
# Rota -> HTML do build (vite.config.ts, rolldownOptions.input).
HTML = {'/': 'index.html', '/entrar': 'entrar.html', '/coleta': 'coleta.html',
        '/planta': 'planta.html', '/planta/editar': 'editor.html', '/ru': 'ru.html'}
# Páginas do app: o navegador pode guardar, mas confere com o servidor antes de usar.
PAGINAS = frozenset({*HTML, '/manifest.webmanifest'})
# Já comprimidos (foto, mosaico, planilha) ou binários: gzip só gastaria CPU.
SEM_GZIP = re.compile(r'^/tiles/|/photo$|/fundos/|\.(png|jpe?g|webp|gif|ico|woff2?|xlsx|pdf)$')


def cache_control(path: str) -> str:
    """JS/CSS com hash (/static) ficam um ano; o resto do app revalida (ETag → 304); a API não fica guardada."""
    if path.startswith('/static/'):
        return 'public, max-age=31536000, immutable'
    return 'no-cache' if path.startswith('/assets/') or path in PAGINAS else 'no-store'


def versao_frontend(base: str) -> str:
    """Versão do service worker: APP_VERSION + impressão dos arquivos do frontend.

    Com build, a impressão é a do frontend/dist; sem build, a dos fontes (sem node_modules).
    Qualquer arquivo mudado no deploy muda o sw.js; o navegador instala o novo,
    que apaga os caches antigos.
    """
    dist = FRONTEND / 'dist'
    raiz = dist if dist.is_dir() else FRONTEND
    digest = sha1()
    for arquivo in sorted(raiz.rglob('*')):
        relativo = arquivo.relative_to(raiz)
        if 'node_modules' in relativo.parts or (raiz == FRONTEND and relativo.parts[:1] == ('dist',)):
            continue
        if arquivo.is_file():
            info = arquivo.stat()
            digest.update(f'{relativo}:{info.st_size}:{info.st_mtime_ns}\n'.encode())
    return f'{base}-{digest.hexdigest()[:10]}'


class GZipSeletivo:
    """GZip para HTML, JS, CSS, JSON e GeoJSON (os mapas têm mais de 1 MB); imagens passam direto."""

    def __init__(self, app):
        self.app = app
        self.gzip = GZipMiddleware(app, minimum_size=1024, compresslevel=6)

    async def __call__(self, scope, receive, send):
        if scope['type'] == 'http' and not SEM_GZIP.search(scope.get('path', '')):
            await self.gzip(scope, receive, send)
        else:
            await self.app(scope, receive, send)


def mount_frontend(app: FastAPI, settings: Settings | None = None):
    version = (settings or Settings()).app_version
    dist = FRONTEND / 'dist'
    construido = (dist / 'index.html').is_file()
    if not construido:
        log.warning('frontend/dist não existe: rode "npm ci && npm run build" em frontend/ (ou use "npm run dev").')
    paginas = dist if construido else FRONTEND

    app.add_middleware(GZipSeletivo)
    app.mount('/assets', StaticFiles(directory=FRONTEND / 'public' / 'assets'), name='assets')
    if (dist / 'static').is_dir():
        app.mount('/static', StaticFiles(directory=dist / 'static'), name='static')

    def pagina(rota: str) -> FileResponse:
        return FileResponse(paginas / HTML[rota], media_type='text/html')

    @app.get('/', include_in_schema=False)
    def home(request: Request):
        """Mapa do campus com o assistente. Link antigo da coleta (/?predio=..&sala=..) segue para /coleta;
        /?pergunta=... abre o assistente já perguntando e /?clima=chuva (prévia do tempo) fica no mapa."""
        if 'predio' in request.query_params or 'sala' in request.query_params:
            return RedirectResponse(f'/coleta?{request.url.query}', status_code=307)
        return pagina('/')

    @app.get('/entrar', include_in_schema=False)
    def entrar():
        """Links antigos de login seguem direto para a coleta, sem formulário."""
        return RedirectResponse('/coleta', status_code=307)

    @app.get('/coleta', include_in_schema=False)
    def coleta():
        """App de coleta (foto, local, formulário, fila offline)."""
        return pagina('/coleta')

    @app.get('/planta', include_in_schema=False)
    def planta():
        """Mapa interno da UED (salas, banheiros e escadas por andar)."""
        return pagina('/planta')

    @app.get('/planta/editar', include_in_schema=False)
    def editor_planta():
        """Editor dos mapas internos: blocos, nomes, andares e planta de fundo."""
        return pagina('/planta/editar')

    @app.get('/ru', include_in_schema=False)
    def ru():
        """Cardápio do RU da refeição da vez, desenhado num prato visto de cima."""
        return pagina('/ru')

    @app.get('/manifest.webmanifest', include_in_schema=False)
    def manifest():
        return FileResponse(FRONTEND / 'public' / 'manifest.webmanifest', media_type='application/manifest+json')

    @app.get('/sw.js', include_in_schema=False)
    def service_worker():
        """Precisa ficar na raiz para controlar todo o app, inclusive offline.
        O build (src/sw.ts) traz a lista de arquivos; a versão muda a cada deploy."""
        arquivo = dist / 'sw.js'
        versao = versao_frontend(version)
        if arquivo.is_file():
            source = arquivo.read_text(encoding='utf-8').replace('__APP_VERSION__', versao)
        else:
            source = f"// Sem build do frontend: nada para guardar offline.\nconst VERSION = '{versao}';\n"
        return Response(source, media_type='text/javascript', headers={'Service-Worker-Allowed': '/'})
