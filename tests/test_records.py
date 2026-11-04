from io import BytesIO
import json
from unittest.mock import patch

from fastapi.testclient import TestClient
from PIL import Image
import pytest
from pydantic import ValidationError

from backend.config import Settings
from backend.main import create_app


def photo():
    stream = BytesIO()
    exif = Image.Exif(); exif[270] = 'privado'
    Image.new('RGB', (32, 32), 'blue').save(stream, 'JPEG', exif=exif)
    return stream.getvalue()


@pytest.fixture
def client(tmp_path):
    with TestClient(create_app(Settings(_env_file=None, vision_provider='mock', data_dir=tmp_path))) as c:
        yield c


def save(client, **fields):
    payload = {'name': 'Local de teste fictício', 'photo_source': 'gallery'} | fields
    return client.post('/api/records', files={'image': ('foto.jpg', photo(), 'image/jpeg')},
                       data={'data': json.dumps(payload)})


def test_save_without_gps_or_ai_and_delete(client):
    with patch('backend.providers.MockVisionProvider.analyze') as analyze:
        result = save(client)
        assert result.status_code == 201
        analyze.assert_not_called()
    record = result.json()
    assert record['status'] == 'pending'
    assert record['location'] is None
    assert client.get('/api/records').json() == [record]
    image = client.get(f"/api/records/{record['id']}/photo")
    assert image.status_code == 200
    with Image.open(BytesIO(image.content)) as processed:
        assert not processed.getexif()
    assert client.delete(f"/api/records/{record['id']}").status_code == 204
    assert client.get(f"/api/records/{record['id']}/photo").status_code == 404
    assert client.get('/api/records').json() == []


def test_gps_manual_correction_and_geojson(client):
    original = {'latitude': -15, 'longitude': -47, 'accuracy': 40,
                'captured_at': '2026-11-04T15:00:00Z'}
    response = save(client, original_location=original, location={'latitude': -15.1, 'longitude': -47.1},
                    location_source='manual', location_confirmed=True, reviewed=True,
                    final_category='espaco_de_estudo', final_description='Descrição humana.')
    assert response.status_code == 201
    assert response.json()['original_location']['accuracy'] == 40
    assert response.json()['reviewed_at']
    export = client.get('/api/export.geojson').json()
    assert export['features'][0]['geometry']['coordinates'] == [-47.1, -15.1]
    assert 'analysis' not in export['features'][0]['properties']


def test_exports_only_reviewed_and_null_geometry(client):
    save(client)
    save(client, reviewed=True)
    features = client.get('/api/export.geojson').json()['features']
    assert len(features) == 1
    assert features[0]['geometry'] is None


@pytest.mark.parametrize('fields', [
    {'location': {'latitude': 91, 'longitude': 0}, 'location_source': 'manual', 'location_confirmed': True},
    {'location': {'latitude': 0, 'longitude': 0}, 'location_source': 'manual'},
    {'location': {'latitude': 0, 'longitude': 0}, 'location_source': 'gps', 'location_confirmed': True},
    {'location_source': 'manual'},
])
def test_rejects_invalid_or_unconfirmed_location(client, fields):
    assert save(client, **fields).status_code == 422
    assert client.get('/api/records').json() == []


def test_rejects_bad_image(client):
    response = client.post('/api/records', files={'image': ('bad.jpg', b'not image', 'image/jpeg')},
                           data={'data': json.dumps({'name': 'Teste', 'photo_source': 'gallery'})})
    assert response.status_code == 415
    assert client.get('/api/records').json() == []


def test_persists_after_restart(tmp_path):
    settings = Settings(_env_file=None, data_dir=tmp_path, vision_provider='mock')
    with TestClient(create_app(settings)) as first:
        record = save(first).json()
    with TestClient(create_app(settings)) as second:
        assert second.get('/api/records').json()[0]['id'] == record['id']


def test_auth_protects_page_records_photos_analysis_and_export(tmp_path):
    settings = Settings(_env_file=None, data_dir=tmp_path, app_require_auth=True,
                        app_password='test-password-123456', vision_provider='mock')
    with TestClient(create_app(settings)) as client:
        for path in ['/', '/health', '/api/records', '/api/export.geojson', '/docs', '/static/app.js']:
            assert client.get(path).status_code == 401
        assert client.post('/api/analyze').status_code == 401
        assert client.get('/ping').status_code == 200
        client.auth = ('equipe', 'test-password-123456')
        assert client.get('/').status_code == 200
        assert client.get('/health').status_code == 200
        assert save(client).status_code == 201
        assert client.post('/api/records', headers={'Origin': 'https://outro.example'}).status_code == 403


def test_deploy_refuses_missing_password():
    with pytest.raises(ValidationError):
        Settings(_env_file=None, app_require_auth=True, app_password='')


def test_suggestion_and_review_are_separate(client):
    analysis = client.post('/api/analyze', files={'image': ('f.jpg', photo(), 'image/jpeg')}, data={'consent': 'true'}).json()
    response = save(client, analysis=analysis, reviewed=True, final_category='corredor', final_description='Confirmação humana.')
    assert response.status_code == 201
    assert response.json()['analysis']['suggestion']['categoria_sugerida'] == 'desconhecido'
    assert response.json()['final_category'] == 'corredor'
