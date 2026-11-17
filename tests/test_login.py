"""Compatibilidade dos links antigos e acesso sem autenticação em todo o app."""
from fastapi.testclient import TestClient

from backend import sessao
from backend.main import create_app
from tests.conftest import basic, make_settings

HTML = {'accept': 'text/html,application/xhtml+xml'}


def app(tmp_path, **campos):
    return TestClient(create_app(make_settings(tmp_path, app_users='ana:senha-da-ana-123456', **campos)))


def test_pagina_e_api_abrem_sem_sessao_mesmo_com_configuracao_antiga(tmp_path):
    with app(tmp_path) as c:
        r = c.get('/coleta', headers=HTML, follow_redirects=False)
        assert r.status_code == 200
        api = c.get('/api/records')
        assert api.status_code == 200 and 'www-authenticate' not in api.headers
        assert 'www-authenticate' not in c.get('/api/records', headers=basic('ana', 'x')).headers
        old = c.get('/entrar', follow_redirects=False)
        assert old.status_code == 307 and old.headers['location'] == '/coleta'
        assert c.get('/', headers=HTML).status_code == 200   # mapa continua aberto


def test_rotas_antigas_nao_criam_sessao_nem_exigem_senha(tmp_path):
    with app(tmp_path) as c:
        assert c.post('/api/login', json={'usuario': 'ana', 'senha': 'errada'}).status_code == 200
        r = c.post('/api/login', json={'usuario': 'ana', 'senha': 'senha-da-ana-123456', 'volta': '//mal.com'})
        assert r.status_code == 200 and r.json()['volta'] == '/coleta'
        assert 'set-cookie' not in r.headers
        assert c.get('/api/records').status_code == 200
        assert c.get('/api/sessao').json() == {'usuario': None, 'login_exigido': False}
        assert c.get('/coleta', headers=HTML, follow_redirects=False).status_code == 200
        c.post('/api/logout')
        assert c.get('/api/records').status_code == 200


def test_cookie_adulterado_vencido_ou_de_senha_antiga_nao_vale(tmp_path):
    contas = {'ana': 'senha-da-ana-123456'}
    k = sessao.chave(contas)
    bom = sessao.criar('ana', k)
    assert sessao.conta_do_cookie(bom, k, contas) == 'ana'
    corpo, assinatura = bom.split('.')
    assert sessao.conta_do_cookie(corpo + '.' + assinatura[::-1], k, contas) is None
    assert sessao.conta_do_cookie(sessao.criar('ana', k, agora=0), k, contas) is None
    assert sessao.conta_do_cookie(bom, sessao.chave({'ana': 'nova-senha-0000000'}), contas) is None
    assert sessao.conta_do_cookie('lixo', k, contas) is None
    assert sessao.volta_segura('https://mal.com') == '/coleta' and sessao.volta_segura('/planta?x=1') == '/planta?x=1'


def test_variaveis_antigas_nao_restringem_outras_telas(tmp_path):
    with app(tmp_path, app_require_auth=True, app_reviewers='inexistente', public_map=False, public_collect=False) as c:
        for path in ('/coleta', '/planta/editar', '/api/records', '/api/coverage', '/api/export.csv', '/api/client-errors', '/docs'):
            assert c.get(path).status_code == 200, path
        health = c.get('/health').json()
        assert health['can_review'] and health['can_edit_maps']
        assert not health['individual_accounts']
