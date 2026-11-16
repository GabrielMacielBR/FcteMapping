"""Portas de todas as salas a partir do desenho de porta do PDF (camadas AR-POR-* do CAD).

Uso:
    python -m scripts.portas_do_pdf [ued uac]

O gerador da planta (planta_para_geojson.py) só reconhece porta quando duas pontas de parede
alinhadas cercam o vão; muitas salas ficavam sem porta e a rota só chegava "ao lado" delas.
Aqui cada porta desenhada (batente AR-POR-CRT, folha AR-POR-VT1/HTC, arco AR-POR-PRJ) vira um
vão no GeoJSON do prédio:
1. as peças de porta próximas (até 35 cm) formam um grupo: uma porta (simples ou dupla);
2. a largura é o maior lado do grupo (o arco tem o raio da folha), de 0,6 a 2,6 m;
3. os dois ambientes do andar mais perto do grupo, dos dois lados da mesma parede, ganham
   um vão ("porta") que atravessa a parede ali, com a largura da folha. Sem ambiente do outro
   lado e encostada na borda externa, é porta de fachada ("externa": true), que abre o prédio
   para a rua (o motor de rotas fecha a fachada e só abre nas portas e acessos).
Portas que já existem no GeoJSON (a até 40 cm) não se repetem. Precisa de PyMuPDF só aqui.
"""
import json
import math
import sys
from pathlib import Path

from shapely.geometry import Point, Polygon, mapping, shape
from shapely.ops import nearest_points, unary_union

RAIZ = Path(__file__).resolve().parents[1]
CAMADAS_PORTA = ('AR-POR-CRT', 'AR-POR-VT1', 'AR-POR-HTC', 'AR-POR-PRJ')
JUNTA = 0.12      # m: pedaços de arco que se emendam são da mesma folha
LARG_MIN, LARG_MAX = 0.6, 2.6


def pecas_de_porta(page, andar):
    """Segmentos de porta por camada: arcos de abertura (AR-POR-PRJ, polilinha) e folhas
    (AR-POR-VT1/HTC: retângulo fino com o comprimento da folha). Em metros da prancha."""
    M = page.rotation_matrix
    ox, oy = andar['origem_pt']
    k = andar['metros_por_pt']

    def m(p):
        p = p * M
        return ((p.x - ox) * k, (p.y - oy) * k)

    arcos, folhas = [], []
    for d in page.get_drawings():
        camada = d.get('layer') or ''
        # A UED desenha porta nas camadas AR-POR-*; a UAC, junto das esquadrias (AR-ESQ-*).
        if camada in ('AR-POR-PRJ', 'AR-ESQ-PRJ'):
            destino = arcos
        elif camada in ('AR-POR-VT1', 'AR-POR-HTC', 'AR-ESQ-VT1'):
            destino = folhas
        else:
            continue
        for item in d['items']:
            if item[0] == 'l':
                destino.append((m(item[1]), m(item[2])))
            elif item[0] == 'c':
                destino.append((m(item[1]), m(item[4])))
            elif item[0] in ('re', 'qu'):
                q = item[1].quad if item[0] == 're' else item[1]
                pts = [m(p) for p in (q.ul, q.ur, q.lr, q.ll)]
                destino += list(zip(pts, pts[1:] + pts[:1]))
    return arcos, folhas


def candidatos(page, andar):
    """Caixas (x0, y0, x1, y1, largura) de portas: arco de 0,5 a 2,7 m; folha fina de 0,6 a 1,3 m."""
    arcos, folhas = pecas_de_porta(page, andar)
    out = []
    # Arco tracejado: traços de ~5 cm com intervalos; 20 cm emenda o arco inteiro.
    for grupo in agrupar([s for s in arcos if math.dist(*s) < 0.3], 0.2):
        xs = [p[0] for s in grupo for p in s]; ys = [p[1] for s in grupo for p in s]
        lado = max(max(xs) - min(xs), max(ys) - min(ys))
        if 0.65 <= lado <= LARG_MAX * 1.05 and len(grupo) >= 4:
            out.append((min(xs), min(ys), max(xs), max(ys), min(LARG_MAX, max(LARG_MIN, lado)), 'arco'))
    for grupo in agrupar([s for s in folhas if math.dist(*s) < 1.5], 0.02):
        xs = [p[0] for s in grupo for p in s]; ys = [p[1] for s in grupo for p in s]
        dx, dy = max(xs) - min(xs), max(ys) - min(ys)
        comp, esp = max(dx, dy), min(dx, dy)
        if 0.6 <= comp <= 1.3 and esp <= 0.12:
            out.append((min(xs), min(ys), max(xs), max(ys), comp, 'folha'))
    return out

def agrupar(segs, junta=JUNTA):
    """União por proximidade numa grade de JUNTA (rápido mesmo com milhares de peças)."""
    pai = list(range(len(segs)))

    def raiz(i):
        while pai[i] != i:
            pai[i] = pai[pai[i]]
            i = pai[i]
        return i
    grade = {}
    for i, (a, b, *_) in enumerate(segs):
        for p in (a, b, ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2)):
            c = (int(p[0] // junta), int(p[1] // junta))
            for dx in (-1, 0, 1):
                for dy in (-1, 0, 1):
                    for j in grade.get((c[0] + dx, c[1] + dy), ()):
                        pj = segs[j]
                        if min(math.dist(p, q) for q in (pj[0], pj[1])) < junta:
                            ri, rj = raiz(i), raiz(j)
                            if ri != rj:
                                pai[ri] = rj
            grade.setdefault(c, []).append(i)
    grupos = {}
    for i in range(len(segs)):
        grupos.setdefault(raiz(i), []).append(segs[i])
    return list(grupos.values())


def portas_do_andar(cfg, page, andar, geo, conv):
    nivel = andar['nivel']
    ambs = [(f, shape(f['geometry'])) for f in geo['features']
            if f['properties'].get('tipo') == 'ambiente' and f['properties'].get('andar') == nivel and f['properties'].get('categoria') != 'vazio']
    existentes = [shape(f['geometry']).centroid for f in geo['features']
                  if f['properties'].get('tipo') == 'porta' and f['properties'].get('andar') == nivel]
    if not ambs:
        return []
    # Metros locais -> graus: escala aproximada no lugar (para buffers em metros).
    lat0 = cfg['ancora']['lat']
    MX, MY = 111320 * math.cos(math.radians(lat0)), 110574
    em_graus = lambda metros: metros / MY
    planta = unary_union([g for _, g in ambs]).buffer(em_graus(0.12)).buffer(-em_graus(0.12))
    novas = []
    for x0, y0, x1, y1, larg, fonte in candidatos(page, andar):
        xs, ys = [x0, x1], [y0, y1]
        c = Point(*conv((min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2))
        perto = sorted(((g.distance(c) * MY, f, g) for f, g in ambs), key=lambda t: t[0])
        perto = [t for t in perto if t[0] < larg * 0.9]
        if not perto:
            continue
        d1, f1, g1 = perto[0]
        par = next(((d, f, g) for d, f, g in perto[1:] if g.distance(g1) * MY < 0.45), None)
        if par:
            _, f2, g2 = par
            pa, pb = nearest_points(g1, c)[0], nearest_points(g2, c)[0]
            meio = Point((pa.x + pb.x) / 2, (pa.y + pb.y) / 2)
            vao = g1.buffer(em_graus(0.3)).intersection(g2.buffer(em_graus(0.3))).intersection(meio.buffer(em_graus(larg / 2)))
            externa = False
        elif fonte == 'folha':
            continue   # folha solta sem ambiente do outro lado pode ser janela da fachada
        else:
            # Porta de fachada: encostada na borda externa da planta.
            borda = planta.exterior if planta.geom_type == 'Polygon' else unary_union([p.exterior for p in planta.geoms])
            if borda.distance(c) * MY > larg:
                continue
            pa = nearest_points(g1, c)[0]
            pb = nearest_points(borda, pa)[0]
            meio = Point((pa.x + pb.x) / 2, (pa.y + pb.y) / 2)
            vao = g1.buffer(em_graus(0.6)).difference(planta.buffer(-em_graus(0.05)).difference(g1.buffer(em_graus(0.3)))) \
                .intersection(meio.buffer(em_graus(larg / 2)))
            externa = True
        if vao.is_empty or vao.area * MY * MY < 0.08:
            continue
        if vao.geom_type != 'Polygon':
            vao = max(getattr(vao, 'geoms', [vao]), key=lambda g: g.area)
            if vao.geom_type != 'Polygon':
                continue
        if any(vao.centroid.distance(e) * MY < 0.4 for e in existentes):
            continue
        existentes.append(vao.centroid)
        vao = Polygon([(round(x, 7), round(y, 7)) for x, y in vao.simplify(em_graus(0.02)).exterior.coords])
        props = {'tipo': 'porta', 'andar': nivel, 'origem': 'pdf', 'largura_m': round(larg, 2)}
        if externa:
            props['externa'] = True
        props['ambientes'] = [f1['properties'].get('id')] + ([par[1]['properties'].get('id')] if par else [])
        novas.append({'type': 'Feature', 'properties': props, 'geometry': mapping(vao)})
    return novas


def main():
    import fitz
    from scripts.planta_para_geojson import para_lonlat
    ids = sys.argv[1:] or ['ued', 'uac']
    for pid in ids:
        cfg = json.loads((RAIZ / f'config/plantas/{pid}.json').read_text(encoding='utf-8'))
        destino = RAIZ / f'frontend/public/assets/data/{pid}.geojson'
        geo = json.loads(destino.read_text(encoding='utf-8'))
        # Refazer não duplica: tira as portas que vieram daqui antes.
        geo['features'] = [f for f in geo['features'] if f['properties'].get('origem') != 'pdf']
        doc = fitz.open(RAIZ / cfg['pdf'])
        conv = para_lonlat(cfg['ancora'])
        total = []
        for andar in cfg['andares']:
            novas = portas_do_andar(cfg, doc[andar['pagina']], andar, geo, conv)
            geo['features'] += novas
            total += novas
            sem = [f['properties']['id'] for f in geo['features'] if f['properties'].get('tipo') == 'ambiente'
                   and f['properties'].get('andar') == andar['nivel'] and f['properties'].get('categoria') not in ('circulacao', 'patio', 'jardim', 'vazio')
                   and not any(f['properties']['id'] in (p['properties'].get('ambientes') or []) for p in total)]
            print(f"{pid} {andar['nome']}: {len(novas)} portas ({sum(1 for f in novas if f['properties'].get('externa'))} de fachada); "
                  f"salas ainda sem porta do PDF: {len(sem)}")
        destino.write_text(json.dumps(geo, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')


if __name__ == '__main__':
    main()
