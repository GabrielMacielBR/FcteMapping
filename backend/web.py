"""Entrega o frontend separado, na mesma origem da API para o deploy simples."""
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import FileResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles

from .config import Settings

FRONTEND = Path(__file__).resolve().parents[1] / 'frontend'


def mount_frontend(app: FastAPI, settings: Settings | None = None):
    version = (settings or Settings()).app_version
    app.mount('/assets', StaticFiles(directory=FRONTEND / 'assets'), name='assets')

    @app.get('/', include_in_schema=False)
    def home(request: Request):
        """Mapa do campus com o assistente. Link antigo da coleta (/?predio=..&sala=..) segue para /coleta;
        /?pergunta=... fica aqui e abre o assistente já perguntando."""
        if 'predio' in request.query_params or 'sala' in request.query_params:
            return RedirectResponse(f'/coleta?{request.url.query}', status_code=307)
        return FileResponse(FRONTEND / 'campus.html')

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
        source = (FRONTEND / 'sw.js').read_text(encoding='utf-8').replace('__APP_VERSION__', version)
        return Response(source, media_type='text/javascript',
                        headers={'Service-Worker-Allowed': '/'})
