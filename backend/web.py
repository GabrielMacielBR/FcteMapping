"""Entrega o frontend separado, na mesma origem da API para o deploy simples."""
from hashlib import sha1
from pathlib import Path
import re

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from starlette.middleware.gzip import GZipMiddleware

from .config import Settings

FRONTEND = Path(__file__).resolve().parents[1] / 'frontend'
# Páginas do app: o navegador pode guardar, mas confere com o servidor antes de usar.
PAGINAS = frozenset({'/', '/entrar', '/coleta', '/planta', '/planta/editar', '/manifest.webmanifest'})
# Já comprimidos (foto, mosaico, planilha) ou binários: gzip só gastaria CPU.
SEM_GZIP = re.compile(r'^/tiles/|/photo$|/fundos/|\.(png|jpe?g|webp|gif|ico|woff2?|xlsx|pdf)$')


def cache_control(path: str) -> str:
    """Arquivos do app revalidam (ETag → 304, sem baixar de novo); o resto não fica guardado."""
    return 'no-cache' if path.startswith('/assets/') or path in PAGINAS else 'no-store'


def versao_frontend(base: str) -> str:
    """Versão do service worker: APP_VERSION + impressão dos arquivos do frontend.

    Qualquer arquivo mudado no deploy muda o sw.js; o navegador instala o novo,
    que apaga os caches antigos. Ninguém precisa abrir aba anônima nem lembrar
    de subir APP_VERSION.
    """
    digest = sha1()
    for arquivo in sorted(FRONTEND.rglob('*')):
        if arquivo.is_file():
            info = arquivo.stat()
            digest.update(f'{arquivo.relative_to(FRONTEND)}:{info.st_size}:{info.st_mtime_ns}\n'.encode())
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
    app.add_middleware(GZipSeletivo)
    app.mount('/assets', StaticFiles(directory=FRONTEND / 'assets'), name='assets')

    @app.get('/', include_in_schema=False)
    def home(request: Request):
        """Mapa do campus com o assistente. Link antigo da coleta (/?predio=..&sala=..) segue para /coleta;
        /?pergunta=... abre o assistente já perguntando e /?clima=chuva (prévia do tempo) fica no mapa."""
        if 'predio' in request.query_params or 'sala' in request.query_params:
            return RedirectResponse(f'/coleta?{request.url.query}', status_code=307)
        return FileResponse(FRONTEND / 'campus.html')

    @app.get('/entrar', include_in_schema=False)
    def entrar():
        """Tela de login do app (logo animada e formulário), no lugar da janela de senha do navegador."""
        return FileResponse(FRONTEND / 'entrar.html')

    @app.get('/coleta', include_in_schema=False)
    def coleta():
        """App de coleta (foto, local, formulário, fila offline)."""
        return FileResponse(FRONTEND / 'index.html')

    @app.get('/planta', include_in_schema=False)
    def planta():
        """Mapa interno da UED (salas, banheiros e escadas por andar)."""
        return FileResponse(FRONTEND / 'planta.html')

    @app.get('/planta/editar', include_in_schema=False)
    def editor_planta():
        """Editor dos mapas internos: blocos, nomes, andares e planta de fundo."""
        return FileResponse(FRONTEND / 'editor.html')

    @app.get('/manifest.webmanifest', include_in_schema=False)
    def manifest():
        return FileResponse(FRONTEND / 'manifest.webmanifest', media_type='application/manifest+json')

    @app.get('/sw.js', include_in_schema=False)
    def service_worker():
        """Precisa ficar na raiz para controlar todo o app, inclusive offline."""
        source = (FRONTEND / 'sw.js').read_text(encoding='utf-8').replace('__APP_VERSION__', versao_frontend(version))
        return Response(source, media_type='text/javascript',
                        headers={'Service-Worker-Allowed': '/'})
