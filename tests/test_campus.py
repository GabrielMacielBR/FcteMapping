"""Página inicial do campus, coleta em /coleta e satélite servido pelo backend."""
import json
import math
from pathlib import Path

import httpx
from fastapi.testclient import TestClient

from backend.main import create_app

from .conftest import make_settings, pagina_de, script_da_pagina

RAIZ = Path(__file__).resolve().parents[1]


def mosaico(lat, lon, z):
    x = int((lon + 180) / 360 * 2 ** z)
    r = math.radians(lat)
    y = int((1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * 2 ** z)
    return x, y


def test_inicio_e_o_mapa_do_campus_e_a_coleta_fica_em_coleta(tmp_path):
    with TestClient(create_app(make_settings(tmp_path))) as client:
        inicio = client.get('/')
        assert inicio.status_code == 200 and pagina_de(inicio.text) == 'campus'
        coleta = client.get('/coleta')
        assert coleta.status_code == 200 and pagina_de(coleta.text) == 'coleta'
        # Link antigo da coleta guiada pela planta continua funcionando.
        antigo = client.get('/?predio=ued&sala=T-012', follow_redirects=False)
        assert antigo.status_code == 307 and antigo.headers['location'] == '/coleta?predio=ued&sala=T-012'


def test_satelite_busca_uma_vez_e_so_no_campus(tmp_path):
    chamadas = []

    def origem(request):
        chamadas.append(str(request.url))
        return httpx.Response(200, content=b'\xff\xd8 jpeg falso')
    with TestClient(create_app(make_settings(tmp_path), tile_transport=httpx.MockTransport(origem))) as client:
        x, y = mosaico(-15.9893, -48.0452, 17)
        a = client.get(f'/tiles/sat/17/{x}/{y}.jpg')
        b = client.get(f'/tiles/sat/17/{x}/{y}.jpg')
        assert a.status_code == b.status_code == 200 and a.headers['content-type'] == 'image/jpeg'
        assert len(chamadas) == 1 and f'/tile/17/{y}/{x}' in chamadas[0]
        fora_x, fora_y = mosaico(-15.80, -47.90, 17)  # Plano Piloto: fora da caixa do campus
        assert client.get(f'/tiles/sat/17/{fora_x}/{fora_y}.jpg').status_code == 404
        assert client.get('/health').json()['satellite_url'] == '/tiles/sat/{z}/{x}/{y}.jpg'
        assert len(chamadas) == 1


def test_mapa_do_campus_liga_predios_aos_mapas_internos():
    campus = json.loads((RAIZ / 'frontend/public/assets/data/campus.geojson').read_text(encoding='utf-8'))
    predios = {f['properties'].get('predio') for f in campus['features'] if f['properties']['tipo'] == 'predio'}
    assert {'ued', 'uac'} <= predios
    assert all(f['properties']['altura'] > 0 for f in campus['features'] if f['properties']['tipo'] == 'predio')
    assert 'OpenStreetMap' in campus['properties']['atribuicao']


def test_mapa_inicial_abre_sem_login_e_o_resto_continua_protegido(tmp_path):
    with TestClient(create_app(make_settings(tmp_path, app_password='senha-bem-comprida-123'))) as client:
        # Com build, o bundle do mapa (/static/...) também abre sem login.
        script = script_da_pagina(client.get('/').text)
        bundle = (script,) if script.startswith('/static/') else ()
        for caminho in ('/', *bundle, '/assets/data/campus.geojson', '/health',
                        '/api/plantas', '/api/plantas/ued', '/sw.js'):
            assert client.get(caminho).status_code == 200, caminho
        for caminho in ('/coleta', '/api/records', '/api/export.csv', '/planta/editar', '/api/plantas/ued/fundos/0'):
            assert client.get(caminho).status_code == 401, caminho
        assert client.put('/api/plantas/ued', json={}).status_code == 401
        assert client.post('/api/plantas', json={'nome': 'X'}).status_code == 401
        ok = client.get('/api/records', auth=('equipe', 'senha-bem-comprida-123'))
        assert ok.status_code == 200


def test_mapa_pode_ser_fechado_com_public_map_false(tmp_path):
    with TestClient(create_app(make_settings(tmp_path, app_password='senha-bem-comprida-123', public_map=False))) as client:
        assert client.get('/').status_code == 401
        assert client.get('/api/plantas').status_code == 401
