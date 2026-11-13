"""Revisão automática do chão 3D do campus: polígonos que o MapLibre pinta sem falhas,
sem buracos pequenos no asfalto e nas calçadas, e tudo do campus dentro do lote."""
import json
import math
from pathlib import Path

import pytest

from scripts.campus_chao import anel_simples
from scripts.campus_osm import dentro

RAIZ = Path(__file__).resolve().parents[1]
CHAO = RAIZ / 'frontend/assets/data/chao.geojson'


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


def test_sem_buraco_pequeno_no_asfalto_e_na_calcada(chao):
    minimo = {'asfalto': 300, 'calcada': 25}
    pequenos = [(f['properties']['tipo'], round(area_m2(furo), 1)) for f in chao['features']
                if f['properties']['tipo'] in minimo
                for furo in f['geometry']['coordinates'][1:] if area_m2(furo) < minimo[f['properties']['tipo']] * .9]
    assert not pequenos, f'buracos pequenos (parecem falha no 3D): {pequenos[:10]}'


def test_estacionamentos_vagas_e_carros_dentro_do_lote(chao):
    lote = json.loads((RAIZ / 'config/campus_poligonal.json').read_text(encoding='utf-8'))['coordinates']
    areas = json.loads((RAIZ / 'config/campus_estacionamentos.json').read_text(encoding='utf-8'))['areas']
    fora = [a['nome'] for a in areas for p in a.get('poligono', a.get('linha', [])) if not dentro(tuple(p), lote)]
    assert not fora, f'estacionamento fora do perímetro do campus: {sorted(set(fora))}'
    carros = [f['geometry']['coordinates'] for f in chao['features'] if f['properties']['tipo'] == 'carro']
    assert carros and all(dentro(tuple(c), lote) for c in carros)
