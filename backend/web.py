"""Entrega o frontend separado, na mesma origem da API para o deploy simples."""
from pathlib import Path

from fastapi import FastAPI
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles


def mount_frontend(app: FastAPI):
    frontend = Path(__file__).resolve().parents[1] / 'frontend'
    app.mount('/assets', StaticFiles(directory=frontend / 'assets'), name='assets')

    @app.get('/', include_in_schema=False)
    def home():
        return FileResponse(frontend / 'index.html')
