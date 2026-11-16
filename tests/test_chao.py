"""Revisão automática do chão 3D do campus: polígonos que o MapLibre pinta sem falhas,
sem buracos pequenos no asfalto e nas calçadas, e tudo do campus dentro do lote."""
import json
import math
from pathlib import Path

import pytest

from scripts.campus_chao import anel_simples
from scripts.campus_osm import dentro

RAIZ = Path(__file__).resolve().parents[1]
CHAO = RAIZ / 'frontend/public/assets/data/chao.geojson'


def area_m2(anel):
    lat0 = anel[0][1]
    kx, ky = 111_320 * math.cos(math.radians(lat0)), 110_574
    pts = [(x * kx, y * ky) for x, y in anel]
    return abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(pts, pts[1:]))) / 2


@pytest.fixture(scope='module')
def chao():
    if not CHAO.exists():
        pytest.skip('chao.geojson não gerado')
    return json.loads(CHAO.read_text(encoding='utf-8'))


def test_todo_poligono_do_chao_e_simples(chao):
    ruins = [(f['properties']['tipo'], k) for f in chao['features'] if f['geometry']['type'] == 'Polygon'
             for k, anel in enumerate(f['geometry']['coordinates']) if not anel_simples(anel)]
    assert not ruins, f'anéis que se cruzam ou se tocam (o mapa deixa falhas): {ruins[:10]}'


def descoberto(furo, pisos):
    """m² do furo que nenhum outro piso cobre (com 50 cm de folga do raster)."""
    from shapely.geometry import Polygon
    p = Polygon(furo).buffer(0)
    return p.difference(pisos.buffer(5e-6)).area / p.area * area_m2(furo) if p.area else 0.0


def test_sem_buraco_pequeno_no_asfalto_e_na_calcada(chao):
    """Furo pequeno descoberto parece falha no 3D. Furo preenchido por outro piso (ilha gramada
    ou de concreto no meio da pista, desenhada à mão) é intencional."""
    from shapely.geometry import Polygon, shape
    from shapely.ops import unary_union
    minimo = {'asfalto': 300, 'calcada': 25}
    pisos = unary_union([shape(f['geometry']).buffer(0) for f in chao['features']
                         if f['properties']['tipo'] in ('grama', 'calcada', 'canteiro', 'canteiro_ponta', 'brita')
                         and f['geometry']['type'] == 'Polygon'])
    pequenos = [(f['properties']['tipo'], round(area_m2(furo), 1)) for f in chao['features']
                if f['properties']['tipo'] in minimo
                for furo in f['geometry']['coordinates'][1:] if area_m2(furo) < minimo[f['properties']['tipo']] * .9
                and descoberto(furo, pisos) > max(5.0, .1 * area_m2(furo))]  # 50 cm de folga do raster
    assert not pequenos, f'buracos pequenos (parecem falha no 3D): {pequenos[:10]}'


def test_estacionamentos_vagas_e_carros_dentro_do_lote(chao):
    lote = json.loads((RAIZ / 'config/campus_poligonal.json').read_text(encoding='utf-8'))['coordinates']
    areas = json.loads((RAIZ / 'config/campus_estacionamentos.json').read_text(encoding='utf-8'))['areas']
    fora = [a['nome'] for a in areas for p in a.get('poligono', a.get('linha', [])) if not dentro(tuple(p), lote)]
    assert not fora, f'estacionamento fora do perímetro do campus: {sorted(set(fora))}'
    carros = [f['geometry']['coordinates'] for f in chao['features'] if f['properties']['tipo'] == 'carro']
    assert carros and all(dentro(tuple(c), lote) for c in carros)


def test_nada_do_chao_dentro_dos_predios(chao):
    """Pergolado, árvore, poste, banco e carro ficam fora dos prédios (o bug do painel solar
    do telhado da UAC virando placa azul dentro do prédio)."""
    from shapely.geometry import Point, shape
    campus = json.loads((RAIZ / 'frontend/public/assets/data/campus.geojson').read_text(encoding='utf-8'))
    # Praça aberta com planta (containers): área rente ao chão, os bancos dela ficam lá dentro.
    predios = [shape(f['geometry']).buffer(0) for f in campus['features'] if f['properties']['tipo'] == 'predio'
               and not f['properties'].get('ao_ar_livre')]
    dentro_predio = []
    for f in chao['features']:
        t = f['properties']['tipo']
        if t == 'pergola_solar':
            g = shape(f['geometry'])
            if any(p.intersection(g).area > .3 * g.area for p in predios):
                dentro_predio.append(t)
        elif t in ('arvore', 'poste', 'banco', 'carro'):
            pt = Point(f['geometry']['coordinates'])
            if any(p.contains(pt) for p in predios):
                dentro_predio.append(t)
    assert not dentro_predio, f'peças do chão dentro de prédios: {dentro_predio[:10]}'
