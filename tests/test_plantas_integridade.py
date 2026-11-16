"""Varredura de integridade dos mapas 3D: plantas internas (UED, UAC), exteriores e chão.

Cada defeito aqui já apareceu como falha visível no mapa (piso com buraco, sala sem cor,
guarda-corpo faltando) ou como rota quebrada entre andares.
"""
import json
import math
from collections import Counter
from pathlib import Path

import pytest
from shapely.geometry import Point, shape

from backend.plantas import CATEGORIAS, Feicao

RAIZ = Path(__file__).resolve().parents[1]
DADOS = RAIZ / 'frontend/public/assets/data'
PLANTAS = ['ued', 'uac']


def carregar(nome):
    return json.loads((DADOS / nome).read_text(encoding='utf-8'))


def m2(geom, lat=-15.989):
    return geom.area * 111_320 * math.cos(math.radians(lat)) * 110_574


@pytest.fixture(scope='module', params=PLANTAS)
def planta(request):
    return request.param, carregar(f'{request.param}.geojson')


def test_planta_cabe_no_editor_e_o_servidor_aceita(planta):
    pid, doc = planta
    assert len(doc['features']) <= 4000, f'{pid}: o editor só salva até 4000 feições'
    for f in doc['features']:
        Feicao.model_validate(f)


def test_ambientes_com_codigo_unico_categoria_e_andar(planta):
    pid, doc = planta
    niveis = {a['nivel'] for a in doc['properties']['andares']}
    amb = [f['properties'] for f in doc['features'] if f['properties']['tipo'] == 'ambiente']
    repetidos = [k for k, n in Counter(p['id'] for p in amb).items() if n > 1]
    assert not repetidos, f'{pid}: códigos repetidos {repetidos}'
    assert all(p.get('categoria') in CATEGORIAS for p in amb)
    assert all(f['properties']['andar'] in niveis for f in doc['features'])
    assert all(p.get('nome') for p in amb if p.get('nomeado'))


def test_todo_poligono_da_planta_e_valido(planta):
    pid, doc = planta
    ruins = [(f['properties']['tipo'], f['properties'].get('id') or f['properties'].get('modelo_id'))
             for f in doc['features'] if f['geometry']['type'] == 'Polygon' and not shape(f['geometry']).is_valid]
    assert not ruins, f'{pid}: polígonos inválidos (o mapa deixa falhas): {ruins[:10]}'


def test_alturas_e_degraus_coerentes(planta):
    pid, doc = planta
    for f in doc['features']:
        p = f['properties']
        if p.get('base_m') is not None and p.get('altura_m') is not None:
            assert p['base_m'] <= p['altura_m'] + 1e-6, (pid, p)
        if p['tipo'] == 'degrau':
            assert 0 <= p['subida'] <= 1 and (p.get('base_subida') or 0) <= p['subida'] + 1e-9, (pid, p)


def test_rotulo_dentro_da_sala(planta):
    pid, doc = planta
    fora = [f['properties']['id'] for f in doc['features']
            if f['properties']['tipo'] == 'ambiente' and f['properties'].get('rotulo')
            and not shape(f['geometry']).buffer(1e-7).contains(Point(f['properties']['rotulo']))]
    assert not fora, f'{pid}: rótulo fora da sala {fora}'


def test_salas_do_mesmo_andar_nao_se_sobrepoem(planta):
    pid, doc = planta
    amb = [(f['properties'], shape(f['geometry'])) for f in doc['features']
           if f['properties']['tipo'] == 'ambiente' and not f['properties'].get('rampa_id')]
    sobre = []
    for i, (pa, ga) in enumerate(amb):
        for pb, gb in amb[i + 1:]:
            if pa['andar'] == pb['andar'] and ga.intersects(gb) and m2(ga.intersection(gb)) > 1.0:
                sobre.append((pa['id'], pb['id'], round(m2(ga.intersection(gb)), 1)))
    assert not sobre, f'{pid}: salas sobrepostas {sobre}'


def test_area_da_sala_bate_com_a_geometria(planta):
    """Exceção: escada e rampa do superior, que no mapa são só a chegada ou o aro do vão,
    mas mostram a área da escada inteira (carimbo da planta)."""
    pid, doc = planta
    ruins = []
    for f in doc['features']:
        p = f['properties']
        if p['tipo'] != 'ambiente' or not p.get('area_m2') or (p['andar'] > 0 and p['categoria'] in ('escada', 'rampa')):
            continue
        a = m2(shape(f['geometry']))
        if abs(p['area_m2'] - a) > max(1.0, .05 * p['area_m2']):
            ruins.append((p['id'], p.get('nome'), p['area_m2'], round(a, 1)))
    assert not ruins, f'{pid}: area_m2 diferente da geometria {ruins}'


def test_escadas_rampas_e_elevadores_ligam_os_andares(planta):
    """Mesma regra do motor de rotas (rotas.js, conectores): par no andar de cima com a mesma
    categoria a até 8 m (25 m para rampa) do rótulo do térreo."""
    pid, doc = planta
    if len(doc['properties']['andares']) < 2:
        pytest.skip('prédio de um andar')
    amb = [f['properties'] for f in doc['features'] if f['properties']['tipo'] == 'ambiente'
           and f['properties']['categoria'] in ('escada', 'rampa', 'elevador')]
    lat = -15.989
    k = (111_320 * math.cos(math.radians(lat)), 110_574)
    dist = lambda a, b: math.hypot((a[0] - b[0]) * k[0], (a[1] - b[1]) * k[1])
    def tem_par(b):
        limite = 25 if b['categoria'] == 'rampa' else 8
        return any(c['andar'] == 1 and c['categoria'] == b['categoria'] and dist(b['rotulo'], c['rotulo']) < limite for c in amb)
    terreo = [p for p in amb if p['andar'] == 0]
    # Escada e elevador sempre ligam andares; rampa pode ser só do térreo (ex.: a do Lab. de Mockup).
    sem_par = [(b['id'], b.get('nome')) for b in terreo if b['categoria'] != 'rampa' and not tem_par(b)]
    assert not sem_par, f'{pid}: conectores sem par no superior (rota não sobe): {sem_par}'
    if any(c['andar'] == 1 and c['categoria'] == 'rampa' for c in amb):
        assert any(tem_par(b) for b in terreo if b['categoria'] == 'rampa'), f'{pid}: nenhuma rampa liga os andares'


def test_exteriores_validos_e_de_todos_os_predios():
    ext = carregar('exteriores.geojson')
    ruins = [(f['properties']['predio'], f['properties']['parte']) for f in ext['features']
             if not shape(f['geometry']).is_valid or f['properties']['base_m'] >= f['properties']['altura_m']]
    assert not ruins, f'peças de exterior inválidas: {ruins[:10]}'
    assert {'ued', 'uac', 'mesp', 'ldtea'} <= {f['properties']['predio'] for f in ext['features']}


def test_campus_valido():
    campus = carregar('campus.geojson')
    ruins = [f['properties'].get('id') for f in campus['features']
             if f['geometry']['type'] == 'Polygon' and not shape(f['geometry']).is_valid]
    assert not ruins, f'polígonos inválidos no campus: {ruins}'
