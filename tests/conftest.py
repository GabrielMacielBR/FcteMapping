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
