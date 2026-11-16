"""Entrega o frontend (build do Vite em frontend/dist), na mesma origem da API para o deploy simples.

- /static/...  JS e CSS com hash no nome: cache longo e imutável.
- /assets/...  dados (GeoJSON) e ícones de frontend/public/assets, sem hash.
- /, /coleta, /planta, /planta/editar: as páginas HTML do build.

Sem `npm run build`, as páginas caem no HTML-fonte (frontend/*.html), que só funciona pelo
`npm run dev` do Vite; o servidor avisa no log. Os dados continuam servidos normalmente.
"""
import logging
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles

from .config import Settings

log = logging.getLogger(__name__)

FRONTEND = Path(__file__).resolve().parents[1] / 'frontend'
DIST = FRONTEND / 'dist'
PUBLICO = FRONTEND / 'public'

# Rota -> arquivo HTML do build (vite.config.ts, rollupOptions.input).
PAGINAS = {'/': 'index.html', '/coleta': 'coleta.html', '/planta': 'planta.html', '/planta/editar': 'editor.html'}


class Imutavel(StaticFiles):
    """Arquivos com hash no nome nunca mudam: o navegador guarda por um ano."""

    def file_response(self, *args, **kwargs):
        response = super().file_response(*args, **kwargs)
        response.headers['Cache-Control'] = 'public, max-age=31536000, immutable'
        return response


def mount_frontend(app: FastAPI, settings: Settings | None = None):
    version = (settings or Settings()).app_version
    construido = (DIST / 'index.html').is_file()
    raiz = DIST if construido else FRONTEND
    if not construido:
        log.warning('frontend/dist não existe: rode "npm ci && npm run build" em frontend/ (ou use "npm run dev").')

    app.mount('/assets', StaticFiles(directory=PUBLICO / 'assets'), name='assets')
    if (DIST / 'static').is_dir():
        app.mount('/static', Imutavel(directory=DIST / 'static'), name='static')

    def pagina(rota: str) -> FileResponse:
        return FileResponse(raiz / PAGINAS[rota], media_type='text/html')

    @app.get('/', include_in_schema=False)
    def home(request: Request):
        """Mapa do campus com o assistente. Link antigo da coleta (/?predio=..&sala=..) segue para /coleta;
        /?pergunta=... fica aqui e abre o assistente já perguntando."""
        if 'predio' in request.query_params or 'sala' in request.query_params:
            return RedirectResponse(f'/coleta?{request.url.query}', status_code=307)
        return pagina('/')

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

    @app.get('/manifest.webmanifest', include_in_schema=False)
    def manifest():
        return FileResponse(PUBLICO / 'manifest.webmanifest', media_type='application/manifest+json')

    @app.get('/sw.js', include_in_schema=False)
    def service_worker():
        """Precisa ficar na raiz para controlar todo o app, inclusive offline.
        A lista de arquivos vem do build; APP_VERSION ainda separa os caches de dados."""
        arquivo = DIST / 'sw.js'
        if not arquivo.is_file():
            return Response('// sem build do frontend: nada para guardar offline\n', media_type='text/javascript',
                            headers={'Service-Worker-Allowed': '/'})
        source = arquivo.read_text(encoding='utf-8').replace('__APP_VERSION__', version)
        return Response(source, media_type='text/javascript', headers={'Service-Worker-Allowed': '/'})
