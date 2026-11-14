"""Login pela página /entrar com cookie de sessão (sem a janela de senha do navegador)."""
from fastapi.testclient import TestClient

from backend import sessao
from backend.main import create_app
from tests.conftest import basic, make_settings

HTML = {'accept': 'text/html,application/xhtml+xml'}


def app(tmp_path, **campos):
    return TestClient(create_app(make_settings(tmp_path, app_users='ana:senha-da-ana-123456', **campos)))


def test_pagina_sem_sessao_vai_para_o_login_e_api_nao_abre_janela(tmp_path):
    with app(tmp_path) as c:
        r = c.get('/coleta', headers=HTML, follow_redirects=False)
        assert r.status_code == 303 and r.headers['location'] == '/entrar?volta=%2Fcoleta'
        api = c.get('/api/records')
        assert api.status_code == 401 and 'www-authenticate' not in api.headers
        # Quem manda Basic errado (script) continua recebendo o desafio Basic.
        assert 'www-authenticate' in c.get('/api/records', headers=basic('ana', 'x')).headers
        assert c.get('/entrar').status_code == 200
        assert c.get('/', headers=HTML).status_code == 200   # mapa continua aberto


def test_login_cria_sessao_e_logout_derruba(tmp_path):
    with app(tmp_path) as c:
        assert c.post('/api/login', json={'usuario': 'ana', 'senha': 'errada'}).status_code == 401
        r = c.post('/api/login', json={'usuario': 'ana', 'senha': 'senha-da-ana-123456', 'volta': '//mal.com'})
        assert r.status_code == 200 and r.json()['volta'] == '/coleta'
        cookie = r.headers['set-cookie'].lower()
        assert 'httponly' in cookie and 'samesite=lax' in cookie
        assert c.get('/api/records').status_code == 200
        assert c.get('/api/sessao').json()['usuario'] == 'ana'
        assert c.get('/coleta', headers=HTML, follow_redirects=False).status_code == 200
        c.post('/api/logout')
        assert c.get('/api/records').status_code == 401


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


def test_login_limita_tentativas(tmp_path):
    with app(tmp_path) as c:
        codigos = [c.post('/api/login', json={'usuario': 'ana', 'senha': f'x{i}'}).status_code for i in range(14)]
        assert 429 in codigos
