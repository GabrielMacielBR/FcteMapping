"""Edição, revisão por outra pessoa, várias fotos, censura manual e consultas de apoio."""
from io import BytesIO
import json
from uuid import uuid4

import httpx
from fastapi.testclient import TestClient
from PIL import Image

from backend.main import create_app

from .conftest import basic, make_settings, photo, record, save

ANA = basic('ana', 'senha-da-ana-123456')
BRUNO = basic('bruno', 'senha-do-bruno-12345')


def team(tmp_path, **fields):
    return TestClient(create_app(make_settings(
        tmp_path, app_users='ana:senha-da-ana-123456,bruno:senha-do-bruno-12345', **fields)))


def test_edit_keeps_history_and_clears_approval(tmp_path):
    with team(tmp_path) as client:
        client.headers.update(ANA)
        saved = save(client, name='Sala 1O1').json()
        edited = client.patch(f"/api/records/{saved['id']}", json={'name': 'Sala 101', 'tags': ['Projetor']}).json()
        assert edited['name'] == 'Sala 101'
        assert edited['history'][-1]['changes']['name'] == ['Sala 1O1', 'Sala 101']
        assert edited['history'][-1]['by'] is None
        approved = client.post(f"/api/records/{saved['id']}/review", json={'decision': 'approve'}, headers=BRUNO).json()
        assert approved['status'] == 'approved' and approved['review']['by'] is None
        changed = client.patch(f"/api/records/{saved['id']}", json={'notes': 'tomadas quebradas'}).json()
        assert changed['status'] == 'pending' and changed['review'] is None
        assert changed['history'][-1]['review_cleared'] == 'approved'
        # Sem mudança de conteúdo, nada entra no histórico.
        same = client.patch(f"/api/records/{saved['id']}", json={'notes': 'tomadas quebradas'}).json()
        assert len(same['history']) == len(changed['history'])
        assert client.get(f"/api/records/{saved['id']}").json() == same


def test_revisao_sem_login_mantem_motivo_obrigatorio(tmp_path):
    with team(tmp_path) as client:
        client.headers.update(ANA)
        saved = save(client).json()
        own = client.post(f"/api/records/{saved['id']}/review", json={'decision': 'approve'})
        assert own.status_code == 200
        missing_reason = client.post(f"/api/records/{saved['id']}/review", json={'decision': 'return'}, headers=BRUNO)
        assert missing_reason.status_code == 422
        returned = client.post(f"/api/records/{saved['id']}/review",
                               json={'decision': 'return', 'comment': 'Andar errado'}, headers=BRUNO).json()
        assert returned['status'] == 'returned'
        assert [r['id'] for r in client.get('/api/records', params={'status': 'returned'}).json()] == [saved['id']]


def test_lista_antiga_de_revisores_nao_bloqueia_revisao(tmp_path):
    with team(tmp_path, app_reviewers='bruno') as client:
        client.headers.update(BRUNO)
        saved = save(client).json()
        assert client.get('/health').json()['can_review'] is True
        blocked = client.post(f"/api/records/{saved['id']}/review", json={'decision': 'approve'}, headers=ANA)
        assert blocked.status_code == 200
        assert client.get('/health', headers=ANA).json()['can_review'] is True


def test_multiple_photos(client):
    data = record()
    response = client.post('/api/records', data={'data': json.dumps(data)}, files=[
        ('image', ('a.jpg', photo('red'), 'image/jpeg')),
        ('extra_images', ('b.jpg', photo('green'), 'image/jpeg')),
        ('extra_images', ('c.jpg', photo('blue'), 'image/jpeg')),
    ])
    assert response.status_code == 201
    saved = response.json()
    assert saved['photo_count'] == 3
    colors = []
    for index in range(3):
        image = client.get(f"/api/records/{saved['id']}/photo", params={'index': index})
        assert image.status_code == 200
        with Image.open(BytesIO(image.content)) as opened:
            colors.append(opened.convert('RGB').getpixel((10, 10)))
    assert colors[0][0] > 200 and colors[1][1] > 100 and colors[2][2] > 200
    assert client.get(f"/api/records/{saved['id']}/photo", params={'index': 3}).status_code == 404
    assert client.delete(f"/api/records/{saved['id']}").status_code == 204
    assert client.get(f"/api/records/{saved['id']}/photo", params={'index': 1}).status_code == 404


def test_too_many_photos(tmp_path):
    with TestClient(create_app(make_settings(tmp_path, max_photos_per_record=2))) as client:
        files = [('image', ('a.jpg', photo(), 'image/jpeg'))] + [
            ('extra_images', (f'{n}.jpg', photo(), 'image/jpeg')) for n in range(2)]
        assert client.post('/api/records', data={'data': json.dumps(record())}, files=files).status_code == 413


def noisy_photo():
    import random
    rng = random.Random(1)
    image = Image.new('RGB', (200, 160))
    image.putdata([(rng.randrange(256),) * 3 for _ in range(200 * 160)])
    stream = BytesIO()
    image.save(stream, 'PNG')
    return stream.getvalue()


def spread(image, box):
    values = list(image.convert('L').crop(box).getdata())
    mean = sum(values) / len(values)
    return sum((v - mean) ** 2 for v in values) / len(values)


def test_manual_redaction_overwrites_photo(client):
    response = client.post('/api/records', data={'data': json.dumps(record())},
                           files={'image': ('n.png', noisy_photo(), 'image/png')})
    saved = response.json()
    with Image.open(BytesIO(client.get(f"/api/records/{saved['id']}/photo").content)) as before:
        noise_before = spread(before, (10, 10, 90, 70))
    response = client.post(f"/api/records/{saved['id']}/redact",
                           json={'regions': [{'x': 0.0, 'y': 0.0, 'width': 0.5, 'height': 0.5}]})
    assert response.status_code == 200
    assert response.json()['privacy']['manual_regions'] == 1
    assert response.json()['history'][-1]['action'] == 'redact'
    with Image.open(BytesIO(client.get(f"/api/records/{saved['id']}/photo").content)) as after:
        assert spread(after, (10, 10, 90, 70)) < noise_before / 10   # área borrada
        assert spread(after, (110, 90, 190, 150)) > noise_before / 2  # resto intacto
    bad = client.post(f"/api/records/{saved['id']}/redact",
                      json={'index': 1, 'regions': [{'x': 0, 'y': 0, 'width': 1, 'height': 1}]})
    assert bad.status_code == 404


def test_form_config_and_categories(client):
    form = client.get('/api/form').json()
    values = [c['value'] for c in form['categories']]
    assert 'laboratorio' in values and form['floors'] and form['tags']
    assert save(client, final_category='laboratorio').status_code == 201
    assert save(client, final_category='inventada').status_code == 422


def test_custom_form_file(tmp_path):
    path = tmp_path / 'form.json'
    path.write_text(json.dumps({'categories': [{'value': 'oficina', 'label': 'Oficina'}], 'floors': ['Único'], 'tags': []}))
    with TestClient(create_app(make_settings(tmp_path, form_config_path=path))) as client:
        assert client.get('/api/form').json()['floors'] == ['Único']
        assert save(client, final_category='oficina').status_code == 201
        # Categorias que a IA pode sugerir continuam aceitas.
        assert save(client, final_category='corredor').status_code == 201


def test_nearby_status_and_coverage(client):
    first = save(client, building='UAC', floor='Térreo').json()
    save(client, building='UAC', floor='1º andar', location={'latitude': -15.99003, 'longitude': -48.04})
    far = save(client, building='UED', location={'latitude': -15.98, 'longitude': -48.03}).json()
    near = client.get('/api/records/nearby', params={'latitude': -15.99, 'longitude': -48.04}).json()
    assert len(near['records']) == 2 and near['records'][0]['id'] == first['id']
    same_floor = client.get('/api/records/nearby', params={'latitude': -15.99, 'longitude': -48.04, 'floor': 'térreo'}).json()
    assert [r['id'] for r in same_floor['records']] == [first['id']]
    unknown = str(uuid4())
    status = client.post('/api/records/status', json={'client_ids': [far['client_id'], unknown]}).json()
    assert status['found'] == {far['client_id']: far['id']}
    cover = client.get('/api/coverage').json()
    uac = next(b for b in cover['buildings'] if b['name'] == 'UAC')
    assert uac['total'] == 2 and len(uac['floors']) == 2


def test_exif_location_source(client):
    original = {'latitude': -15.99, 'longitude': -48.04, 'accuracy': 8, 'captured_at': '2026-11-10T12:00:00Z'}
    ok = save(client, location_source='exif', original_location=original,
              location={'latitude': -15.99, 'longitude': -48.04})
    assert ok.status_code == 201
    moved = save(client, location_source='exif', original_location=original,
                 location={'latitude': -15.98, 'longitude': -48.04})
    assert moved.status_code == 422


def test_client_errors_are_kept(client):
    assert client.post('/api/client-errors', json={'message': 'TypeError: x is undefined', 'line': 3}).status_code == 204
    assert client.get('/api/client-errors').json()[0]['message'] == 'TypeError: x is undefined'


def test_consent_and_health(client):
    consent = client.get('/api/consent').json()
    assert consent['version'] and consent['items']
    health = client.get('/health').json()
    assert health['map_tile_url'] == '/tiles/{z}/{x}/{y}.png'
    assert health['max_photos_per_record'] >= 1
    saved = save(client, consent_version=consent['version']).json()
    assert saved['consent_version'] == consent['version']


def test_tile_cache_fetches_once_and_respects_bbox(tmp_path):
    calls = []

    def upstream(request):
        calls.append(str(request.url))
        assert request.headers['user-agent'].startswith('ColetaFCTE')
        return httpx.Response(200, content=b'\x89PNG fake')
    settings = make_settings(tmp_path, tile_bbox='-48.06,-16.00,-48.02,-15.97')
    with TestClient(create_app(settings, tile_transport=httpx.MockTransport(upstream))) as client:
        # z=16 mosaico que contém -15.99, -48.04
        x = int((-48.04 + 180) / 360 * 2 ** 16)
        import math
        lat = math.radians(-15.99)
        y = int((1 - math.log(math.tan(lat) + 1 / math.cos(lat)) / math.pi) / 2 * 2 ** 16)
        first = client.get(f'/tiles/16/{x}/{y}.png')
        second = client.get(f'/tiles/16/{x}/{y}.png')
        assert first.status_code == second.status_code == 200
        assert first.content == b'\x89PNG fake' and len(calls) == 1
        assert 'max-age' in first.headers['cache-control']
        assert client.get('/tiles/16/0/0.png').status_code == 404
        assert client.get(f'/tiles/5/{x >> 11}/{y >> 11}.png').status_code == 404  # abaixo do zoom mínimo
        assert len(calls) == 1


def test_building_catalog_geojson(client):
    catalog = client.get('/api/buildings/catalog').json()
    assert catalog['type'] == 'FeatureCollection'
