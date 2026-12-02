"""Passagens confirmadas pela equipe que o leitor de portas do PDF não liga.

Uso:
    python -m scripts.portas_manuais [uac ued ...]

Lê "portas_manuais" de config/plantas/<id>.json:
    {"andar": 1, "entre": ["S-041", "S-037"], "em": [lon, lat], "largura_m": 2.1, "nome": "..."}
e põe no GeoJSON do prédio um vão ("porta", origem "manual") que atravessa a parede entre os
dois ambientes no ponto "em", com a largura dada. Rodar de novo não duplica: as portas de
origem "manual" são refeitas. Rodar depois de portas_do_pdf.py (que refaz as de origem "pdf").
"""
import json
import math
import sys
from pathlib import Path

from shapely.geometry import Point, Polygon, mapping, shape
from shapely.ops import nearest_points

RAIZ = Path(__file__).resolve().parents[1]
FOLGA_M = 0.15      # o vão entra um pouco em cada ambiente, para a rota atravessar a parede
PAREDE_MAX_M = 1.2  # paredes mais grossas que isso não são uma passagem


def portas(geo, itens, lat0):
    my = 110574.0
    graus = lambda metros: metros / my
    amb = {f['properties'].get('id'): (f['properties'], shape(f['geometry'])) for f in geo['features']
           if f['properties'].get('tipo') == 'ambiente'}
    novas, erros = [], []
    for item in itens:
        a, b = item['entre']
        if a not in amb or b not in amb:
            erros.append(f"{item.get('nome')}: ambiente {a if a not in amb else b} não existe na planta")
            continue
        (pa, ga), (pb, gb) = amb[a], amb[b]
        if pa.get('andar') != item['andar'] or pb.get('andar') != item['andar']:
            erros.append(f"{item.get('nome')}: {a} e {b} precisam estar no andar {item['andar']}")
            continue
        # A parede no lugar da porta: "em" pode vir do centro de um vão desenhado, que avança
        # para dentro de um dos lados. Do ponto, a borda mais perto de B, dela a borda mais perto
        # de A (e volta a B): o par atravessa a parede ali; o vão fica no meio dele.
        ponto = Point(item['em'])
        pb_ = nearest_points(gb, ponto)[0]
        pa_ = nearest_points(ga, pb_)[0]
        pb_ = nearest_points(gb, pa_)[0]
        parede = pa_.distance(pb_) / graus(1)
        if parede > PAREDE_MAX_M or ponto.distance(pa_) > graus(2 * item['largura_m']) and ponto.distance(pb_) > graus(2 * item['largura_m']):
            erros.append(f"{item.get('nome')}: o ponto {item['em']} não fica na parede entre {a} e {b} "
                         f"(parede ali com {parede:.2f} m)")
            continue
        # Pontos a até (parede + folga) dos dois: a parede e mais FOLGA_M para dentro de cada lado.
        alcance = graus(parede + FOLGA_M)
        faixa = ga.buffer(alcance).intersection(gb.buffer(alcance))
        ponto = Point((pa_.x + pb_.x) / 2, (pa_.y + pb_.y) / 2)
        vao = faixa.intersection(ponto.buffer(graus(item['largura_m'] / 2)))
        if vao.geom_type != 'Polygon':
            vao = max(getattr(vao, 'geoms', [vao]), key=lambda g: g.area, default=vao)
        if vao.is_empty or vao.geom_type != 'Polygon' or not (vao.intersects(ga) and vao.intersects(gb)):
            erros.append(f"{item.get('nome')}: o ponto {item['em']} não fica na parede entre {a} e {b}")
            continue
        vao = Polygon([(round(x, 7), round(y, 7)) for x, y in vao.simplify(graus(0.02)).exterior.coords])
        novas.append({'type': 'Feature', 'geometry': mapping(vao), 'properties': {
            'tipo': 'porta', 'andar': item['andar'], 'origem': 'manual', 'largura_m': item['largura_m'],
            'ambientes': [a, b], 'nome': item.get('nome', '')}})
    return novas, erros


def main():
    ids = sys.argv[1:] or [p.stem for p in sorted((RAIZ / 'config/plantas').glob('*.json')) if p.stem != 'predios']
    falhou = False
    for pid in ids:
        cfg = json.loads((RAIZ / f'config/plantas/{pid}.json').read_text(encoding='utf-8'))
        if not cfg.get('portas_manuais'):
            continue
        destino = RAIZ / f'frontend/public/assets/data/{pid}.geojson'
        geo = json.loads(destino.read_text(encoding='utf-8'))
        geo['features'] = [f for f in geo['features'] if f['properties'].get('origem') != 'manual']
        novas, erros = portas(geo, cfg['portas_manuais'], cfg['ancora']['lat'])
        for e in erros:
            print(f'{pid}: ERRO {e}')
        if erros:
            falhou = True
            continue   # não grava um prédio com passagem faltando
        geo['features'] += novas
        destino.write_text(json.dumps(geo, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
        print(f'{pid}: {len(novas)} passagens manuais:', '; '.join(f['properties']['nome'] for f in novas))
    return 1 if falhou else 0


if __name__ == '__main__':
    sys.exit(main())
