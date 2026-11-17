"""Propostas por ambiente: criar, apoiar uma vez só e moderar."""
from fastapi.testclient import TestClient

from backend.main import create_app

from .conftest import basic, make_settings

APARELHO = 'aparelho-de-teste-0001'


def nova(client, **campos):
    return client.post('/api/propostas', json={'predio': 'ued', 'sala': 'T-010', 'tipo': 'melhoria',
                                               'texto': 'Colocar mais tomadas', 'quem': APARELHO} | campos)


def test_criar_listar_e_apoiar_sem_contar_duas_vezes(tmp_path):
    with TestClient(create_app(make_settings(tmp_path))) as client:
        criada = nova(client)
        assert criada.status_code == 201 and criada.json()['apoios'] == 1
        assert 'aparelho' not in str(criada.json())  # quem apoiou não sai na resposta
        nova(client, sala='T-011', tipo='problema', texto='Lâmpada queimada')
        pid = criada.json()['id']
        assert client.post(f'/api/propostas/{pid}/apoio', json={'quem': APARELHO}).json()['apoios'] == 1
        assert client.post(f'/api/propostas/{pid}/apoio', json={'quem': 'outro-aparelho-0002'}).json()['apoios'] == 2
        da_sala = client.get('/api/propostas', params={'predio': 'ued', 'sala': 'T-010'}).json()
        assert [p['texto'] for p in da_sala] == ['Colocar mais tomadas']
        assert len(client.get('/api/propostas', params={'predio': 'ued'}).json()) == 2


def test_recusa_texto_vazio_e_tipo_estranho(tmp_path):
    with TestClient(create_app(make_settings(tmp_path))) as client:
        assert nova(client, texto='').status_code == 422
        assert nova(client, tipo='reclamacao').status_code == 422


def test_mudar_situacao_e_apagar_sem_login(tmp_path):
    settings = make_settings(tmp_path, app_users='ana:senha-forte-da-ana-123,bia:senha-forte-da-bia-123',
                             app_reviewers='ana')
    ana, bia = basic('ana', 'senha-forte-da-ana-123'), basic('bia', 'senha-forte-da-bia-123')
    with TestClient(create_app(settings)) as client:
        criada = client.post('/api/propostas', headers=bia, json={'predio': 'ued', 'sala': 'T-010',
                                                                  'tipo': 'ideia', 'texto': 'Um bebedouro aqui', 'quem': 'aparelho-diagnostico'}).json()
        assert criada['autor'] is None and criada['apoios'] == 1
        pid = criada['id']
        assert client.patch(f'/api/propostas/{pid}', headers=bia, json={'situacao': 'feita'}).status_code == 200
        assert client.patch(f'/api/propostas/{pid}', headers=ana, json={'situacao': 'feita'}).json()['situacao'] == 'feita'
        assert client.delete(f'/api/propostas/{pid}', headers=bia).status_code == 204
        assert client.delete(f'/api/propostas/{pid}', headers=ana).status_code == 404
