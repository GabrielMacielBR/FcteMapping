"""Entradas estranhas na API: nada pode virar 500 nem estragar o que já está salvo.

Cada teste aqui nasceu de um envio feito na varredura "força bruta" da API.
"""
from io import BytesIO
import gzip
import json
import re

from fastapi.testclient import TestClient
from openpyxl import load_workbook
from PIL import Image
import pytest

from backend import plantas
from backend.main import create_app
from backend.web import versao_frontend

from .conftest import make_settings, pagina_de, photo, save


@pytest.fixture
def client(tmp_path):
    with TestClient(create_app(make_settings(tmp_path)), raise_server_exceptions=False) as test_client:
        yield test_client


def corpo(doc, **campos):
    p = doc['properties']
    return {'versao': p['versao'], 'nome': p['nome'], 'andares': p['andares'], 'features': []} | campos


def sala(sid='X-001', **props):
    return {'type': 'Feature', 'properties': {'tipo': 'ambiente', 'andar': 0, 'id': sid, 'categoria': 'sala'} | props,
            'geometry': {'type': 'Polygon', 'coordinates': [[[-48.04, -15.99], [-48.04, -15.9899],
                                                             [-48.0399, -15.9899], [-48.04, -15.99]]]}}


def put_cru(client, pid, body):
    """JSON com NaN/Infinity, como um cliente com bug mandaria (httpx recusa por padrão)."""
    return client.put(f'/api/plantas/{pid}', content=json.dumps(body, allow_nan=True),
                      headers={'content-type': 'application/json'})


def test_nan_no_predio_e_recusado_e_nao_derruba_o_mapa(client):
    doc = client.get('/api/plantas/quadra').json()
    for ruim in (sala(rotulo=[float('nan'), 1]), sala(area_m2=float('inf')), sala(base_m=float('nan'))):
        assert put_cru(client, 'quadra', corpo(doc, features=[ruim])).status_code == 422
    assert put_cru(client, 'quadra', corpo(doc, grade=float('inf'))).status_code == 422
    fundo = {'centro': [float('nan'), 0], 'largura_m': 10, 'proporcao': 1, 'rotacao': 0}
    assert put_cru(client, 'quadra', corpo(doc, fundos={'0': fundo})).status_code == 422
    # Antes um rótulo NaN era gravado e o GET do prédio passava a dar 500 para todos.
    assert client.get('/api/plantas/quadra').status_code == 200


def test_erro_de_validacao_nao_ecoa_o_envio(client):
    r = client.post('/api/buildings/suggest', content=b'{"latitude": NaN, "longitude": 0}',
                    headers={'content-type': 'application/json'})
    assert r.status_code == 422
    assert all(set(item) == {'type', 'loc', 'msg'} for item in r.json()['detail'])
    grande = client.put('/api/plantas/quadra', json={'nome': 'x' * 50000})
    assert grande.status_code == 422 and len(grande.content) < 5000


def test_fundo_com_chave_que_nao_e_andar(client):
    doc = client.get('/api/plantas/quadra').json()
    fundo = {'centro': [-48.04, -15.99], 'largura_m': 10, 'proporcao': 1, 'rotacao': 0}
    assert client.put('/api/plantas/quadra', json=corpo(doc, fundos={'abc': fundo})).status_code == 422
    assert client.put('/api/plantas/quadra', json=corpo(doc, fundos={'0': fundo})).status_code == 200


@pytest.mark.parametrize('pid', ['..', '%2e%2e', 'UED', 'ued%0A', 'a' * 80, '-x', 'ued%00'])
def test_id_de_predio_estranho_e_404(client, pid):
    for metodo, caminho in (('get', f'/api/plantas/{pid}'), ('get', f'/api/plantas/{pid}/fundos/0'),
                            ('put', f'/api/plantas/{pid}/fundos/0'), ('delete', f'/api/plantas/{pid}/fundos/0')):
        r = getattr(client, metodo)(caminho) if metodo != 'put' else client.put(caminho, content=photo())
        assert r.status_code in (404, 405), (metodo, caminho, r.status_code)
    r = client.patch(f'/api/plantas/{pid}/ambientes/T-001', json={'nome': 'x'})
    assert r.status_code == 404


def test_corpo_quebrado_nunca_vira_500(client):
    rotas = [('post', '/api/plantas'), ('put', '/api/plantas/quadra'), ('post', '/api/propostas'),
             ('post', '/api/records/status'), ('post', '/api/client-errors'), ('post', '/api/buildings/suggest'),
             ('patch', '/api/plantas/ued/ambientes/T-001')]
    for cru in (b'{', b'null', b'[]', b'"x"', b'\xff\xfe', b'{"a":' * 3000, b'NaN', b'{"nome": NaN}'):
        for metodo, caminho in rotas:
            r = getattr(client, metodo)(caminho, content=cru, headers={'content-type': 'application/json'})
            assert r.status_code < 500, (metodo, caminho, cru[:20], r.status_code)


def test_planilha_aceita_caracteres_de_controle(client):
    assert save(client, name='Sala\x01 com\x0b controle', notes='a\x00b').status_code == 201
    r = client.get('/api/export.xlsx')
    assert r.status_code == 200
    linhas = list(load_workbook(BytesIO(r.content)).active.iter_rows(values_only=True))
    assert linhas[1][1] == 'Sala com controle'


def test_nome_sem_letras_gera_codigos_diferentes(client):
    a = client.post('/api/plantas', json={'nome': '😀'})
    b = client.post('/api/plantas', json={'nome': '🏫'})
    assert a.status_code == b.status_code == 201
    assert a.json()['properties']['id'] != b.json()['properties']['id']
    assert re.fullmatch(plantas.ID_PREDIO, a.json()['properties']['id'])


def test_predio_grande_cabe(client):
    """Os mapas gerados passam de 3 mil feições; o editor precisa conseguir salvar um prédio maior."""
    doc = client.get('/api/plantas/quadra').json()
    muitas = [sala(f'X-{i}', categoria='circulacao') for i in range(4500)]
    assert client.put('/api/plantas/quadra', json=corpo(doc, features=muitas)).status_code == 200


def test_categoria_dos_mapas_gerados_vale_no_editor(tmp_path):
    geo = tmp_path / 'novo.geojson'
    geo.write_text(json.dumps({'type': 'FeatureCollection', 'properties': {},
                               'features': [sala('T-001', categoria='auditorio')]}))
    lista = tmp_path / 'predios.json'
    lista.write_text(json.dumps({'predios': [{'id': 'novo', 'nome': 'Novo', 'geojson': str(geo)}]}))
    plantas.CATEGORIAS_EXTRAS.discard('auditorio')
    try:
        settings = make_settings(tmp_path, plantas_config_path=lista)
        with TestClient(create_app(settings)) as client:
            doc = client.get('/api/plantas/novo').json()
            body = corpo(doc, features=doc['features'])
            assert client.put('/api/plantas/novo', json=body).status_code == 200
            assert client.patch('/api/plantas/novo/ambientes/T-001', json={'categoria': 'auditorio'}).status_code == 200
            assert client.patch('/api/plantas/novo/ambientes/T-001', json={'categoria': 'boate'}).status_code == 422
    finally:
        plantas.CATEGORIAS_EXTRAS.discard('auditorio')


def test_fundo_bomba_e_partes_sem_tamanho(client, monkeypatch):
    stream = BytesIO()
    Image.new('1', (10000, 9000)).save(stream, 'PNG')  # 90 megapixels em poucos KB
    assert client.put('/api/plantas/ued/fundos/0', content=stream.getvalue()).status_code == 422
    monkeypatch.setattr(plantas, 'MAX_FUNDO_BYTES', 1000)

    def partes():
        for _ in range(10):
            yield b'x' * 500
    # Gerador: o httpx manda em partes, sem Content-Length.
    assert client.put('/api/plantas/ued/fundos/0', content=partes()).status_code == 413


@pytest.mark.parametrize('modo', ['P', 'RGBA', 'LA', 'I;16', 'CMYK'])
def test_fundo_em_modos_de_cor_variados(client, modo):
    stream = BytesIO()
    Image.new(modo, (40, 30)).save(stream, 'JPEG' if modo == 'CMYK' else 'PNG')
    r = client.put('/api/plantas/ued/fundos/0', content=stream.getvalue())
    assert r.status_code == 200, r.text
    assert r.json()['proporcao'] == pytest.approx(0.75)


def test_mapas_grandes_vao_comprimidos_e_revalidam(client):
    r = client.get('/assets/data/ued.geojson', headers={'Accept-Encoding': 'gzip'})
    assert r.status_code == 200 and r.headers['content-encoding'] == 'gzip'
    assert r.headers['cache-control'] == 'no-cache'
    assert r.json()['type'] == 'FeatureCollection'  # o httpx já descomprimiu
    de_novo = client.get('/assets/data/ued.geojson', headers={'If-None-Match': r.headers['etag']})
    assert de_novo.status_code == 304
    for pagina in ('/', '/coleta', '/planta', '/planta/editar', '/ru'):
        assert client.get(pagina).headers['cache-control'] == 'no-cache'
    # API e fotos continuam sem guardar; imagem não passa pelo gzip.
    assert client.get('/api/records').headers['cache-control'] == 'no-store'
    icone = client.get('/assets/icons/icon-512.png', headers={'Accept-Encoding': 'gzip'})
    assert 'content-encoding' not in icone.headers


def test_service_worker_muda_quando_o_frontend_muda(client, monkeypatch, tmp_path):
    sw = client.get('/sw.js')
    assert sw.headers['cache-control'] == 'no-store'
    # APP_VERSION (40) + impressão dos arquivos; o build minificado não guarda o nome da constante.
    assert re.search(r"\b40-[0-9a-f]{10}\b", sw.text) and '__APP_VERSION__' not in sw.text
    falso = tmp_path / 'frontend'
    (falso / 'assets').mkdir(parents=True)
    (falso / 'assets' / 'a.js').write_text('1')
    monkeypatch.setattr('backend.web.FRONTEND', falso)
    antes = versao_frontend('40')
    (falso / 'assets' / 'a.js').write_text('22')
    assert versao_frontend('40') != antes


def test_cabecalhos_de_seguranca_em_todas_as_paginas(client):
    for caminho in ('/', '/coleta', '/planta', '/planta/editar', '/ru', '/api/plantas', '/assets/js/tema.js', '/sw.js'):
        r = client.get(caminho)
        assert r.headers['x-content-type-options'] == 'nosniff'
        csp = r.headers['content-security-policy']
        assert "script-src 'self'" in csp and "frame-ancestors 'none'" in csp and "object-src 'none'" in csp


def test_paginas_nao_tem_script_inline():
    """script-src 'self' bloqueia script inline: nenhuma página pode depender de um."""
    from backend.web import FRONTEND
    for html in FRONTEND.glob('*.html'):
        texto = html.read_text(encoding='utf-8')
        for tag in re.findall(r'<script\b[^>]*>', texto):
            assert 'src=' in tag, (html.name, tag)
        assert not re.search(r'\son[a-z]+\s*=\s*["\']', texto), html.name
        assert 'javascript:' not in texto, html.name


def test_gzip_nao_quebra_resposta_pequena(client):
    r = client.get('/health', headers={'Accept-Encoding': 'gzip'})
    assert r.status_code == 200 and r.json()['status'] == 'ok'
    corpo_gz = client.get('/assets/data/campus.geojson', headers={'Accept-Encoding': 'gzip'})
    assert corpo_gz.headers.get('content-encoding') == 'gzip'
    assert gzip.compress(corpo_gz.content)  # conteúdo íntegro após descompressão


def test_documentacao_da_api_abre_com_csp_propria(client):
    docs = client.get('/docs')
    assert docs.status_code == 200
    assert 'cdn.jsdelivr.net' in docs.headers['content-security-policy']
    # O resto do app continua sem script inline nem CDN.
    assert 'cdn.jsdelivr.net' not in client.get('/coleta').headers['content-security-policy']
    assert "'unsafe-inline'" not in client.get('/').headers['content-security-policy'].split('script-src')[1].split(';')[0]


def test_mapa_da_coleta_sabe_o_zoom_minimo_dos_mosaicos(client):
    assert client.get('/health').json()['map_min_zoom'] == 12


def test_limites_de_envio_e_origem(client):
    grande = client.post('/api/propostas', content=b'{}', headers={'content-type': 'application/json',
                                                                   'content-length': str(10 ** 9)})
    assert grande.status_code == 413
    torto = client.post('/api/propostas', content=b'{}', headers={'content-type': 'application/json',
                                                                  'content-length': 'abc'})
    assert torto.status_code == 400
    assert client.post('/api/propostas', json={}, headers={'Sec-Fetch-Site': 'cross-site'}).status_code == 403
    assert client.post('/api/propostas', json={}, headers={'Origin': 'null'}).status_code == 403


def test_propostas_respeitam_o_limite_por_minuto(tmp_path):
    with TestClient(create_app(make_settings(tmp_path, rate_limit_records=2))) as client:
        corpo_ok = {'predio': 'ued', 'sala': 'T-001', 'tipo': 'ideia', 'texto': 'Mais tomadas', 'quem': 'aparelho-1'}
        assert [client.post('/api/propostas', json=corpo_ok).status_code for _ in range(3)] == [201, 201, 429]
        assert int(client.post('/api/propostas', json=corpo_ok).headers['retry-after']) > 0


def test_mapa_publico_nao_vira_intermediario_do_osm(tmp_path):
    settings = make_settings(tmp_path, app_password='senha-bem-comprida-123', tile_bbox='-48.06,-16.00,-48.03,-15.98')
    with TestClient(create_app(settings, tile_transport=None)) as client:
        assert client.get('/tiles/16/23800/36400.png').status_code == 404  # fora do campus, não bloqueio de login
        assert client.get('/tiles/sat/16/1/1.jpg').status_code != 401  # satélite do mapa inicial segue aberto


def test_previa_do_tempo_fica_no_mapa_e_link_antigo_vai_para_a_coleta(client):
    previa = client.get('/?clima=chuva&hora=19:30', follow_redirects=False)
    assert previa.status_code == 200 and pagina_de(previa.text) == 'campus'
    antigo = client.get('/?sala=T-012', follow_redirects=False)
    assert antigo.status_code == 307 and antigo.headers['location'] == '/coleta?sala=T-012'
