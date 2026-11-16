"""Postes de luz nos estacionamentos e nos caminhos do campus (chao.geojson).

Uso:
    python -m scripts.postes_extra

O campus_chao.py põe postes ao longo das vias. Este script completa:
- estacionamentos (asfalto do chão e "estacionamento" do campus): grade de ~28 m dentro do lote,
  desviando de carro, árvore e canteiro;
- caminhos de pedestre (campus.geojson "caminho") e calçadas em volta dos prédios: um poste a
  cada ~25 m, 1,2 m ao lado do eixo.
Nunca dentro de prédio, nem na rua, nem a menos de 12 m de outro poste. Os postes novos levam
"origem": "postes_extra" (rodar de novo refaz só eles). O clima acende todos à noite (tipo "poste").
"""
import json
import math
from pathlib import Path

from shapely.geometry import LineString, Point, shape
from shapely.ops import unary_union
from shapely.strtree import STRtree

RAIZ = Path(__file__).resolve().parents[1]
CHAO = RAIZ / 'frontend/public/assets/data/chao.geojson'
CAMPUS = RAIZ / 'frontend/public/assets/data/campus.geojson'
LAT0 = -15.989
MY = 110574
MX = 111320 * math.cos(math.radians(LAT0))
graus = lambda m: m / MY


def main():
    chao = json.loads(CHAO.read_text(encoding='utf-8'))
    campus = json.loads(CAMPUS.read_text(encoding='utf-8'))
    chao['features'] = [f for f in chao['features'] if f['properties'].get('origem') != 'postes_extra']
    tipo = lambda t: [f for f in chao['features'] if f['properties'].get('tipo') == t]
    poly = lambda fs: [shape(f['geometry']).buffer(0) for f in fs if f['geometry']['type'] in ('Polygon', 'MultiPolygon')]

    predios = unary_union([shape(f['geometry']).buffer(0) for f in campus['features']
                           if f['properties'].get('tipo') in ('predio', 'quadra', 'piscina') and not f['properties'].get('ao_ar_livre')])
    ruas = unary_union([shape(f['geometry']).buffer(graus(4 if f['properties']['tipo'] == 'via' else 6))
                        for f in campus['features'] if f['properties'].get('tipo') in ('via', 'rodovia')])
    canteiros = unary_union(poly(tipo('canteiro') + tipo('canteiro_ponta')))
    obstaculos = [Point(f['geometry']['coordinates']) for f in chao['features']
                  if f['properties'].get('tipo') in ('carro', 'arvore', 'banco') and f['geometry']['type'] == 'Point']
    arvore_idx = STRtree(obstaculos) if obstaculos else None
    postes = [Point(f['geometry']['coordinates']) for f in tipo('poste')]
    novos = []

    def livre(p, perto_poste=12, folga_carro=1.8, no_lote=False):
        if predios.contains(p) or (not no_lote and ruas.contains(p)) or canteiros.contains(p):
            return False
        if any(p.distance(q) * MY < perto_poste for q in postes):
            return False
        if arvore_idx is not None and any(p.distance(obstaculos[i]) * MY < folga_carro for i in arvore_idx.query(p.buffer(graus(2)))):
            return False
        return True

    def por(p):
        postes.append(p)
        novos.append({'type': 'Feature', 'properties': {'tipo': 'poste', 'origem': 'postes_extra'},
                      'geometry': {'type': 'Point', 'coordinates': [round(p.x, 7), round(p.y, 7)]}})

    # 1) Estacionamentos: grade de 28 m dentro do lote (recuado 2 m da borda).
    # Só os lotes de dentro do terreno do campus (o asfalto da DF-480 fica de fora).
    terreno = unary_union([shape(f['geometry']).buffer(0) for f in campus['features'] if f['properties'].get('tipo') == 'campus'])
    lotes = [shape(f['geometry']).buffer(0) for f in campus['features'] if f['properties'].get('tipo') == 'estacionamento']
    # Pátios de estacionamento do chão; o pedaço enorme (> 2 ha) é o asfalto da DF-480, fica de fora.
    lotes += [a for a in poly(tipo('asfalto')) if a.area * MY * MX < 20000]
    # Corredores do estacionamento também são "via": dentro do lote, só 1,5 m em volta deles.
    corredores = unary_union([shape(f['geometry']).buffer(graus(1.5)) for f in campus['features'] if f['properties'].get('tipo') == 'via'])
    lotes = [l.difference(corredores) for l in lotes if not l.is_empty]
    ruas_fora = ruas
    n_estac = 0
    # 1a) Nas ilhas das árvores, entre as fileiras de carros (como nos estacionamentos da UnB):
    #     um poste ao lado da árvore, a cada ~18 m.
    arvores_lote = [Point(f['geometry']['coordinates']) for f in chao['features']
                    if f['properties'].get('tipo') == 'arvore' and f['geometry']['type'] == 'Point'
                    and canteiros.buffer(graus(1)).contains(Point(f['geometry']['coordinates']))]
    for arv in arvores_lote:
        if any(arv.distance(q) * MY < 18 for q in postes):
            continue
        for ox, oy in ((1.6, 0), (-1.6, 0), (0, 1.6), (0, -1.6), (1.2, 1.2), (-1.2, -1.2)):
            p = Point(arv.x + ox / MX, arv.y + oy / MY)
            # No canteiro (ilha da árvore) pode: é lá que fica o poste do estacionamento.
            if predios.contains(p) or ruas.contains(p) or any(p.distance(q) * MY < 18 for q in postes):
                continue
            if arvore_idx is not None and any(p.distance(obstaculos[i]) * MY < 0.7 for i in arvore_idx.query(p.buffer(graus(1)))):
                continue
            por(p)
            n_estac += 1
            break
    for lote in lotes:
        dentro = lote.buffer(-graus(2))
        if dentro.is_empty:
            continue
        x0, y0, x1, y1 = dentro.bounds
        passo_x, passo_y = 28 / MX, 28 / MY
        y = y0 + passo_y / 2
        while y < y1:
            x = x0 + passo_x / 2
            while x < x1:
                # Lote cheio de carros: procura um lugar livre perto do ponto da grade (até 5 m).
                for ox, oy in [(0, 0)] + [(r * math.cos(a), r * math.sin(a)) for r in (1.5, 3, 5) for a in (0, 1.57, 3.14, 4.71, 0.78, 2.36, 3.93, 5.5)]:
                    p = Point(x + ox / MX, y + oy / MY)
                    if dentro.contains(p) and livre(p, folga_carro=0.9, no_lote=True):
                        por(p)
                        n_estac += 1
                        break
                x += passo_x
            y += passo_y

    # 2) Caminhos de pedestre e calçadas: a cada 25 m, 1,2 m ao lado do eixo.
    linhas = [LineString(f['geometry']['coordinates']) for f in campus['features']
              if f['properties'].get('tipo') == 'caminho' and f['geometry']['type'] == 'LineString']
    for c in poly(tipo('calcada')):
        for anel in ([c.exterior] if c.geom_type == 'Polygon' else [g.exterior for g in c.geoms]):
            linhas.append(LineString(anel.coords))
    n_cam = 0
    for linha in linhas:
        comp = linha.length * MY
        s = 8.0
        while s < comp:
            a = linha.interpolate(graus(s))
            b = linha.interpolate(graus(min(comp, s + 1)))
            dx, dy = (b.x - a.x) * MX, (b.y - a.y) * MY
            L = math.hypot(dx, dy) or 1
            for lado in (1, -1):
                p = Point(a.x - dy / L * lado * 1.2 / MX, a.y + dx / L * lado * 1.2 / MY)
                if livre(p):
                    por(p)
                    n_cam += 1
                    break
            s += 25
    chao['features'] += novos
    CHAO.write_text(json.dumps(chao, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(f'postes: {len(postes) - len(novos)} das vias + {n_estac} nos estacionamentos + {n_cam} nos caminhos e calçadas = {len(postes)}')


if __name__ == '__main__':
    main()
