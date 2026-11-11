"""Quantas fotos quiser por coleta: as que não cabem no envio seguem uma a uma."""
from fastapi.testclient import TestClient

from backend.main import create_app

from .conftest import make_settings, photo, save


def mais_uma(client, record_id, key, color='red'):
    return client.post(f'/api/records/{record_id}/photos', data={'key': key},
                       files={'image': ('foto.jpg', photo(color), 'image/jpeg')})


def test_fotos_depois_da_coleta_somam_e_reenvio_nao_duplica(tmp_path):
    with TestClient(create_app(make_settings(tmp_path))) as client:
        saved = save(client).json()
        for n in range(6):
            r = mais_uma(client, saved['id'], f'chave-foto-{n:02d}')
            assert r.status_code == 200 and r.json()['photo_count'] == n + 2
        # O celular perdeu a resposta e mandou de novo: nada muda.
        again = mais_uma(client, saved['id'], 'chave-foto-03')
        assert again.json()['duplicate'] is True and again.json()['photo_count'] == 7
        record = client.get('/api/records').json()[0]
        assert record['photo_count'] == 7
        for index in range(7):
            assert client.get(f"/api/records/{saved['id']}/photo?index={index}").status_code == 200
        assert client.get(f"/api/records/{saved['id']}/photo?index=7").status_code == 404


def test_limite_total_de_fotos_e_coleta_inexistente(tmp_path):
    with TestClient(create_app(make_settings(tmp_path, max_photos_total=2))) as client:
        saved = save(client).json()
        assert mais_uma(client, saved['id'], 'primeira-extra').status_code == 200
        assert mais_uma(client, saved['id'], 'segunda-extra').status_code == 413
        assert mais_uma(client, '00000000-0000-4000-8000-000000000000', 'qualquer-chave').status_code == 404


def test_chave_invalida_e_recusada(tmp_path):
    with TestClient(create_app(make_settings(tmp_path))) as client:
        saved = save(client).json()
        assert mais_uma(client, saved['id'], 'x').status_code == 422
