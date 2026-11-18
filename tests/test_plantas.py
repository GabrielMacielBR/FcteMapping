"""Mapas internos editáveis: prédios iniciais, edição com controle de versão e planta de fundo."""
from io import BytesIO
import json

import httpx
from fastapi.testclient import TestClient
from PIL import Image

from backend.cloud_store import SupabaseStore
from backend.config import Settings
from backend.main import create_app
from backend.plantas import PlantaStoreSupabase

from .conftest import basic, make_settings


def sala(sid='T-900', nome='Sala nova', andar=0, x=-48.044):
    return {'type': 'Feature', 'id': sid,
            'properties': {'tipo': 'ambiente', 'id': sid, 'nome': nome, 'categoria': 'sala', 'andar': andar,
                           'area_m2': 20.0, 'rotulo': [x + 0.00002, -15.98922], 'nomeado': True},
            'geometry': {'type': 'Polygon', 'coordinates': [[[x, -15.9892], [x + 0.00004, -15.9892],
                                                             [x + 0.00004, -15.98924], [x, -15.98924], [x, -15.9892]]]}}


def edicao(doc, **mudancas):
    p = doc['properties']
    return {'versao': p['versao'], 'nome': p['nome'], 'titulo': p['titulo'], 'andares': p['andares'],
            'fundos': p.get('fundos', {}), 'features': doc['features']} | mudancas


def png(w=300, h=150):
    stream = BytesIO()
    Image.new('RGBA', (w, h), (10, 20, 30, 128)).save(stream, 'PNG')
    return stream.getvalue()


def test_lista_tem_os_predios_iniciais_e_a_ued_ja_vem_com_salas(tmp_path):
    with TestClient(create_app(make_settings(tmp_path))) as client:
        lista = client.get('/api/plantas').json()
        ids = [p['id'] for p in lista]
        assert ids[:3] == ['ued', 'uac', 'ldtea'] and 'praca-containers-sul' in ids
        ued = next(p for p in lista if p['id'] == 'ued')
        assert ued['ambientes'] > 50 and ued['versao'] == 0 and [a['nivel'] for a in ued['andares']] == [0, 1]
        doc = client.get('/api/plantas/ued').json()
        assert doc['properties']['nome'] == 'UED' and doc['features']


def test_editar_salva_nova_versao_e_recusa_quem_editou_versao_antiga(tmp_path):
    with TestClient(create_app(make_settings(tmp_path))) as client:
        doc = client.get('/api/plantas/uac').json()
        r = client.put('/api/plantas/uac', json=edicao(doc, features=[sala()]))
        assert r.status_code == 200, r.text
        assert r.json()['properties']['versao'] == 1
        # Quem abriu antes (versão 0) e tenta salvar não apaga o trabalho de quem salvou.
        atrasado = client.put('/api/plantas/uac', json=edicao(doc, features=[]))
        assert atrasado.status_code == 409
        atual = client.get('/api/plantas/uac').json()
        assert [f['properties']['nome'] for f in atual['features']] == ['Sala nova']
        assert next(p for p in client.get('/api/plantas').json() if p['id'] == 'uac')['ambientes'] == 1


def test_recusa_codigo_repetido_categoria_estranha_e_andar_inexistente(tmp_path):
    with TestClient(create_app(make_settings(tmp_path))) as client:
        doc = client.get('/api/plantas/quadra').json()
        assert client.put('/api/plantas/quadra', json=edicao(doc, features=[sala(), sala()])).status_code == 422
        estranha = sala()
        estranha['properties']['categoria'] = 'boate'
        assert client.put('/api/plantas/quadra', json=edicao(doc, features=[estranha])).status_code == 422
        assert client.put('/api/plantas/quadra', json=edicao(doc, features=[sala(andar=3)])).status_code == 422


def test_criar_predio_novo_e_nome_repetido(tmp_path):
    with TestClient(create_app(make_settings(tmp_path))) as client:
        r = client.post('/api/plantas', json={'nome': 'Biblioteca Central'})
        assert r.status_code == 201 and r.json()['properties']['id'] == 'biblioteca-central'
        assert client.post('/api/plantas', json={'nome': 'Biblioteca central'}).status_code == 409
        assert client.post('/api/plantas', json={'nome': 'UED'}).status_code == 409
        assert 'biblioteca-central' in [p['id'] for p in client.get('/api/plantas').json()]


def test_fundo_vira_jpeg_sem_transparencia_e_so_em_andar_existente(tmp_path):
    with TestClient(create_app(make_settings(tmp_path))) as client:
        r = client.put('/api/plantas/ued/fundos/1', content=png(), headers={'Content-Type': 'image/png'})
        assert r.status_code == 200 and abs(r.json()['proporcao'] - 0.5) < 0.01
        imagem = client.get('/api/plantas/ued/fundos/1')
        assert imagem.headers['content-type'] == 'image/jpeg'
        assert Image.open(BytesIO(imagem.content)).mode == 'RGB'
        assert client.put('/api/plantas/ued/fundos/7', content=png()).status_code == 404
        assert client.put('/api/plantas/ued/fundos/0', content=b'nao e imagem').status_code == 422
        assert client.delete('/api/plantas/ued/fundos/1').status_code == 204
        assert client.get('/api/plantas/ued/fundos/1').status_code == 404


def test_lista_antiga_de_revisores_nao_bloqueia_editor(tmp_path):
    settings = make_settings(tmp_path, app_users='ana:senha-forte-da-ana-123,bia:senha-forte-da-bia-123',
                             app_reviewers='ana')
    with TestClient(create_app(settings)) as client:
        doc = client.get('/api/plantas/uac', headers=basic('bia', 'senha-forte-da-bia-123')).json()
        negado = client.put('/api/plantas/uac', json=edicao(doc), headers=basic('bia', 'senha-forte-da-bia-123'))
        assert negado.status_code == 200
        assert client.get('/health', headers=basic('bia', 'senha-forte-da-bia-123')).json()['can_edit_maps'] is True
        ok = client.put('/api/plantas/uac', json=edicao(negado.json()), headers=basic('ana', 'senha-forte-da-ana-123'))
        assert ok.status_code == 200 and ok.json()['properties']['atualizado_por'] is None


def test_supabase_salva_com_filtro_de_versao():
    chamadas = []

    def responder(request):
        chamadas.append(request)
        return httpx.Response(200, json=[{'doc': {}}])
    settings = Settings(_env_file=None, storage_provider='supabase', supabase_url='https://teste.supabase.co',
                        supabase_secret_key='sb_secret_fake_for_tests', vision_provider='mock')
    store = PlantaStoreSupabase(SupabaseStore(settings, httpx.MockTransport(responder)))
    doc = {'type': 'FeatureCollection', 'properties': {'id': 'uac', 'versao': 4}, 'features': []}
    assert store.salvar(doc, 3) is True
    assert chamadas[-1].method == 'PATCH' and 'versao=eq.3' in str(chamadas[-1].url)
    assert json.loads(chamadas[-1].content)['versao'] == 4


def test_sem_tabela_no_supabase_o_mapa_abre_e_so_a_edicao_avisa(tmp_path):
    def responder(request):
        if '/rest/v1/plantas' in str(request.url):
            return httpx.Response(404, json={'message': 'relation "plantas" does not exist'})
        return httpx.Response(200, json=[])
    settings = Settings(_env_file=None, storage_provider='supabase', supabase_url='https://teste.supabase.co',
                        supabase_secret_key='sb_secret_fake_for_tests', vision_provider='mock', data_dir=tmp_path)
    app = create_app(settings)
    import backend.cloud_store as cloud
    original = cloud.httpx.Client

    class Cliente(original):
        def __init__(self, *a, **k):
            k['transport'] = httpx.MockTransport(responder)
            super().__init__(*a, **k)
    cloud.httpx.Client = Cliente
    try:
        with TestClient(app) as client:
            assert [p['id'] for p in client.get('/api/plantas').json()][0] == 'ued'
            doc = client.get('/api/plantas/ued').json()
            assert doc['features']
            r = client.put('/api/plantas/ued', json=edicao(doc))
            assert r.status_code == 503 and 'setup.sql' in r.json()['detail']
    finally:
        cloud.httpx.Client = original


def test_renomear_sala_no_mapa_sem_mandar_o_predio(tmp_path):
    with TestClient(create_app(make_settings(tmp_path))) as client:
        r = client.patch('/api/plantas/ued/ambientes/T-010', json={'nome': 'Recepção técnica', 'categoria': 'sala'})
        assert r.status_code == 200, r.text
        assert r.json()['versao'] == 1
        doc = client.get('/api/plantas/ued').json()
        sala = next(f for f in doc['features'] if f['properties'].get('id') == 'T-010')
        assert sala['properties']['nome'] == 'Recepção técnica' and sala['properties']['categoria'] == 'sala'
        assert len(doc['features']) > 100  # o resto do prédio continua lá
        assert client.patch('/api/plantas/ued/ambientes/X-999', json={'nome': 'Nada'}).status_code == 404
        assert client.patch('/api/plantas/ued/ambientes/T-010', json={'categoria': 'boate'}).status_code == 422
        assert client.patch('/api/plantas/ued/ambientes/T-010', json={'nome': ''}).status_code == 422
