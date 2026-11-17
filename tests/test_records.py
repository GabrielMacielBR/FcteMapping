from io import BytesIO
from datetime import datetime, timedelta, timezone
import csv
import json
import sqlite3

from fastapi.testclient import TestClient
from openpyxl import load_workbook
from PIL import Image

from backend.main import create_app
from backend.records import SCHEMA_VERSION

from .conftest import basic, make_settings, photo, record, save


def test_save_strips_exif_and_delete(client):
    response = save(client)
    assert response.status_code == 201
    saved = response.json()
    assert saved['status'] == 'pending'
    assert saved['schema_version'] == SCHEMA_VERSION
    assert set(saved['privacy']) >= {'faces_blurred', 'plates_blurred', 'text_blurred', 'engine'}
    image = client.get(f"/api/records/{saved['id']}/photo")
    assert image.status_code == 200
    with Image.open(BytesIO(image.content)) as processed:
        assert not processed.getexif()
    assert client.delete(f"/api/records/{saved['id']}").status_code == 204
    assert client.get(f"/api/records/{saved['id']}/photo").status_code == 404


def test_location_is_required(client):
    data = record()
    del data['location']
    response = client.post('/api/records', files={'image': ('f.jpg', photo(), 'image/jpeg')},
                           data={'data': json.dumps(data)})
    assert response.status_code == 422


def test_resending_same_client_id_does_not_duplicate(client):
    data = record()
    first = save(client, **data)
    second = save(client, **data)
    assert first.status_code == 201
    assert second.status_code == 200 and second.json()['duplicate'] is True
    assert second.json()['id'] == first.json()['id']
    assert len(client.get('/api/records').json()) == 1


def test_rejects_non_image(client):
    response = client.post('/api/records', files={'image': ('f.txt', b'oi', 'text/plain')},
                           data={'data': json.dumps(record())})
    assert response.status_code == 415


def test_cross_origin_post_blocked(client):
    response = client.post('/api/records', headers={'Origin': 'https://outro.site'},
                           files={'image': ('f.jpg', photo(), 'image/jpeg')}, data={'data': json.dumps(record())})
    assert response.status_code == 403


def test_contas_antigas_nao_restringem_registros(tmp_path):
    settings = make_settings(tmp_path, app_users='ana:senha-da-ana-123456,bruno:senha-do-bruno-12345')
    with TestClient(create_app(settings)) as client:
        assert client.get('/api/records').status_code == 200
        assert client.get('/api/records', headers=basic('ana', 'errada')).status_code == 200
        assert client.get('/api/records', headers=basic('carla', 'senha-da-ana-123456')).status_code == 200
        client.headers.update(basic('ana', 'senha-da-ana-123456'))
        assert save(client).json()['collected_by'] is None
        assert client.get('/health').json()['user'] is None
        assert client.get('/ping').status_code == 200


def test_shared_password_still_works(tmp_path):
    with TestClient(create_app(make_settings(tmp_path, app_password='senha-compartilhada'))) as client:
        assert client.get('/api/records', headers=basic('equipe', 'senha-compartilhada')).status_code == 200
        assert client.get('/api/records', headers=basic('outro', 'senha-compartilhada')).status_code == 200


def test_rate_limit_returns_retry_after(tmp_path):
    with TestClient(create_app(make_settings(tmp_path, rate_limit_records=2))) as client:
        assert save(client).status_code == 201
        assert save(client).status_code == 201
        blocked = save(client)
        assert blocked.status_code == 429
        assert int(blocked.headers['retry-after']) > 0


def test_filter_and_pagination(client):
    save(client, name='Sala 101', building='UAC', reviewed=True)
    save(client, name='Laboratório de redes', building='UED', tags=['informática'])
    save(client, name='Sala 102', building='UAC')
    everything = client.get('/api/records')
    assert len(everything.json()) == 3 and everything.headers['x-total-count'] == '3'
    assert [r['name'] for r in client.get('/api/records', params={'building': 'uac'}).json()] == ['Sala 102', 'Sala 101']
    assert [r['name'] for r in client.get('/api/records', params={'q': 'informática'}).json()] == ['Laboratório de redes']
    assert [r['name'] for r in client.get('/api/records', params={'status': 'reviewed'}).json()] == ['Sala 101']
    page = client.get('/api/records', params={'limit': 2, 'offset': 2})
    assert len(page.json()) == 1 and page.headers['x-total-count'] == '3'


def test_csv_and_xlsx_export_escape_formulas(client):
    save(client, name='=HYPERLINK("http://mal")', building='UAC', tags=['a', 'b'])
    response = client.get('/api/export.csv')
    assert response.status_code == 200
    rows = list(csv.reader(response.content.decode('utf-8-sig').splitlines()))
    header, line = rows[0], rows[1]
    assert line[header.index('nome')].startswith("'=")
    assert line[header.index('etiquetas')] == 'a, b'
    assert line[header.index('latitude')] == '-15.99'
    workbook = load_workbook(BytesIO(client.get('/api/export.xlsx').content))
    sheet = workbook['coletas']
    assert sheet.cell(1, 2).value == 'nome'
    assert sheet.cell(2, 2).value.startswith("'=")


def test_retention_purges_old_records(tmp_path):
    settings = make_settings(tmp_path, retention_days=30)
    with TestClient(create_app(settings)) as client:
        old, recent = save(client).json(), save(client).json()
    # Envelhece uma coleta direto no banco e reinicia o app: o expurgo roda ao subir.
    with sqlite3.connect(tmp_path / 'collections.sqlite3') as db:
        stale = old | {'created_at': (datetime.now(timezone.utc) - timedelta(days=40)).isoformat()}
        db.execute('UPDATE records SET payload = ? WHERE id = ?', (json.dumps(stale), old['id']))
    with TestClient(create_app(settings)) as client:
        assert [r['id'] for r in client.get('/api/records').json()] == [recent['id']]


def test_required_detector_refuses_without_it(tmp_path, monkeypatch):
    class NoDetector:
        available, engine, reason = False, 'unavailable', 'sem OpenCV'

        def __init__(self, *args, **kwargs):
            pass

        def describe(self):
            return 'unavailable'
    monkeypatch.setattr('backend.main.FaceRedactor', NoDetector)
    with TestClient(create_app(make_settings(tmp_path, face_blur='required'))) as client:
        assert client.get('/health').json()['faces']['available'] is False
        assert save(client).status_code == 503
        assert client.get('/api/records').json() == []
