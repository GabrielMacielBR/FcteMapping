from io import BytesIO
import base64
import json
from uuid import uuid4

from fastapi.testclient import TestClient
from PIL import Image
import pytest

from backend.config import Settings
from backend.main import create_app


def photo(color='blue'):
    stream = BytesIO()
    exif = Image.Exif()
    exif[270] = 'privado'
    Image.new('RGB', (64, 48), color).save(stream, 'JPEG', exif=exif)
    return stream.getvalue()


def make_settings(tmp_path, **fields):
    # Cenários legados verificam o modo privado; o diagnóstico de captura pública
    # ativa PUBLIC_COLLECT explicitamente, sem enfraquecer essas verificações.
    fields.setdefault('public_collect', False)
    return Settings(_env_file=None, vision_provider='mock', data_dir=tmp_path, **fields)


def record(**fields):
    """Coleta mínima válida: ponto manual confirmado."""
    return {'name': 'Sala fictícia 101', 'photo_source': 'gallery',
            'location': {'latitude': -15.99, 'longitude': -48.04},
            'location_source': 'manual', 'location_confirmed': True,
            'client_id': str(uuid4())} | fields


def save(client, image=None, **fields):
    return client.post('/api/records', files={'image': ('foto.jpg', image or photo(), 'image/jpeg')},
                       data={'data': json.dumps(record(**fields))})


def basic(user, password):
    return {'Authorization': 'Basic ' + base64.b64encode(f'{user}:{password}'.encode()).decode()}


@pytest.fixture
def client(tmp_path):
    with TestClient(create_app(make_settings(tmp_path))) as test_client:
        yield test_client


# Páginas do Vite: com build (frontend/dist) o HTML aponta para /static/<entrada>-<hash>.js;
# sem build, para o fonte em /src/. Os testes aceitam os dois.
ENTRADAS = {'campus': ('/src/campus/main.ts', '/static/campus-'), 'coleta': ('/src/coleta/main.ts', '/static/coleta-'), 'entrar': ('/src/entrar/main.ts', '/static/entrar-'),
            'planta': ('/src/planta/main-planta.ts', '/static/planta-'), 'editor': ('/src/planta/main-editor.ts', '/static/editor-')}


def script_da_pagina(html: str) -> str:
    """Endereço do script de entrada (type=module) da página."""
    import re
    achado = re.search(r'<script type="module"[^>]*src="([^"]+)"', html)
    assert achado, 'página sem script de entrada'
    return achado.group(1)


def pagina_de(html: str) -> str | None:
    """Qual página do frontend (campus, coleta, planta, editor) este HTML carrega."""
    script = script_da_pagina(html)
    return next((nome for nome, (fonte, build) in ENTRADAS.items() if script == fonte or script.startswith(build)), None)
