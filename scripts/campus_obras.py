"""Aplica canteiros temporários ao chão, preservando quadra e pisos pavimentados."""
import json
from pathlib import Path

from shapely.geometry import Polygon, shape, mapping
from shapely.ops import unary_union

RAIZ = Path(__file__).resolve().parents[1]


def aplicar_obras(documento):
    caminho = RAIZ / 'config/campus_obras.json'
    if not caminho.exists():
        return documento
    obras = json.loads(caminho.read_text(encoding='utf-8'))['obras']
    ids = {o['id'] for o in obras}
    feicoes = [f for f in documento['features'] if f['properties'].get('obra_id') not in ids]
    campus = json.loads((RAIZ/'frontend/public/assets/data/campus.geojson').read_text(encoding='utf-8'))

    def partes(g):
        if g.geom_type == 'Polygon':
            return [g] if not g.is_empty else []
        return [p for p in getattr(g, 'geoms', []) if p.geom_type == 'Polygon' and not p.is_empty]

    for obra in obras:
        if not obra['ativa']:
            continue
        area = Polygon(obra['contorno'])
        # A quadra continua intacta. Só a terra ao redor recebe a cor do canteiro.
        pavimentado = unary_union([shape(f['geometry']) for f in feicoes
                                  if f['properties']['tipo'] in {'asfalto', 'calcada', 'brita'}] +
                                 [shape(f['geometry']) for f in campus['features']
                                  if f['properties']['tipo'] in {'quadra', 'predio'}])
        terra = area.difference(pavimentado)
        saida = []
        for f in feicoes:
            g = shape(f['geometry'])
            tipo = f['properties']['tipo']
            if tipo in {'arvore', 'carro', 'banco'} and area.covers(g.centroid):
                continue
            if tipo in {'barro', 'grama', 'mata'} and g.intersects(terra):
                saida.extend({**f, 'geometry': mapping(p)} for p in partes(g.difference(terra)))
            else:
                saida.append(f)
        props = {'obra_id': obra['id'], 'nome': obra['nome']}
        def add(tipo, geometria, **extras):
            saida.append({'type': 'Feature', 'properties': {**props, 'tipo': tipo, **extras}, 'geometry': geometria})
        for p in partes(terra):
            add('barro', mapping(p))
        add('area_obra', mapping(area), interditada=obra['interditada'])
        add('mureta_obra', {'type': 'LineString', 'coordinates': obra['contorno']},
            altura_m=obra['altura_mureta_m'], espessura_m=obra['espessura_mureta_m'])
        for item in obra['equipamentos']:
            add(item['tipo'], {'type': 'Point', 'coordinates': item['ponto']},
                **{k: v for k, v in item.items() if k not in {'tipo', 'ponto'}})
        feicoes = saida
    return {**documento, 'features': feicoes}
