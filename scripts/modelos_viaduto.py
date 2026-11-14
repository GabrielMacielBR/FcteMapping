"""Viaduto da DF-480 ao lado do campus em 3D: as alças que passam por cima da rodovia.

Uso:
    python -m scripts.modelos_viaduto [--saida frontend/assets/data/viaduto.geojson]

Lê config/viaduto.json (geometria das vias do OpenStreetMap). As vias com bridge=yes ficam na
altura do tabuleiro; as rampas descem até o chão ao longo das vias ligadas a elas, por
`rampa_m` metros (aterro). Saem peças para fill-extrusion (base_m/altura_m/cor_hex):
- tabuleiro: faixas curtas ao longo da via, cada uma na altura daquele trecho;
- defensa: mureta tipo New Jersey dos dois lados (90 cm acima do pavimento);
- pilar: pilares sob o trecho em ponte, a cada `vao_pilares_m`;
- encontro: muro de contenção nas pontas da ponte (onde o aterro termina).
A rodovia que passa por baixo continua desenhada no chão pelo campus.geojson.
"""
import argparse
import json
import math
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[1]

COR = {'tabuleiro': '#6b7078', 'defensa': '#c9c6bf', 'pilar': '#a9a59c', 'encontro': '#b3aea4', 'faixa': '#e9e4d8'}


def conversor(lat0, lon0):
    kx, ky = 111320 * math.cos(math.radians(lat0)), 110574
    return (lambda lon, lat: ((lon - lon0) * kx, (lat - lat0) * ky)), (lambda x, y: [round(lon0 + x / kx, 7), round(lat0 + y / ky, 7)])


def perfil(vias, cfg, paraM):
    """Altura (m) de cada vértice de cada via: ponte no alto, rampa descendo pelas vizinhas."""
    H, rampa = cfg['altura_tabuleiro_m'], cfg['rampa_m']
    pontos = {}  # vértice (arredondado) -> altura
    chave = lambda c: (round(c[0], 7), round(c[1], 7))
    alt = {v['osm']: [0.0] * len(v['coords']) for v in vias}
    for v in vias:
        if v['tags'].get('bridge'):
            alt[v['osm']] = [H] * len(v['coords'])
            for c in v['coords']:
                pontos[chave(c)] = H
    # Propaga a descida a partir de todo vértice que já tem altura (ponta da ponte), nos dois
    # sentidos de cada via ligada: a alça pode encostar no meio de uma via longa, não só na ponta.
    for _ in range(4):
        for v in vias:
            if v['tags'].get('bridge') or v['tags'].get('highway') == 'primary':
                continue
            cs = v['coords']
            m = [paraM(*c) for c in cs]
            acum = [0.0]
            for i in range(1, len(m)):
                acum.append(acum[-1] + math.dist(m[i - 1], m[i]))
            fontes = [(j, pontos[chave(c)]) for j, c in enumerate(cs) if pontos.get(chave(c), 0) > 0]
            novo = list(alt[v['osm']])
            for j, h in fontes:
                for i in range(len(cs)):
                    novo[i] = max(novo[i], h - H * abs(acum[i] - acum[j]) / rampa)
            novo = [max(0.0, h) for h in novo]
            alt[v['osm']] = novo
            for c, h in zip(cs, novo):
                if h > pontos.get(chave(c), 0):
                    pontos[chave(c)] = h
    return alt


def faixa(a, b, largura, deM, desloc=0.0):
    dx, dy = b[0] - a[0], b[1] - a[1]
    L = math.hypot(dx, dy) or 1
    nx, ny = -dy / L, dx / L
    w = largura / 2
    o = desloc
    cantos = [(a[0] + nx * (o - w), a[1] + ny * (o - w)), (b[0] + nx * (o - w), b[1] + ny * (o - w)),
              (b[0] + nx * (o + w), b[1] + ny * (o + w)), (a[0] + nx * (o + w), a[1] + ny * (o + w))]
    anel = [deM(*c) for c in cantos]
    return [anel + [anel[0]]]


def gerar(cfg):
    vias = cfg['vias']
    todos = [c for v in vias for c in v['coords']]
    lat0 = sum(c[1] for c in todos) / len(todos)
    lon0 = sum(c[0] for c in todos) / len(todos)
    paraM, deM = conversor(lat0, lon0)
    alt = perfil(vias, cfg, paraM)
    esp, larg, vao = cfg['espessura_m'], cfg['largura_m'], cfg['vao_pilares_m']
    feats = []

    def peca(tipo, aneis, base, topo, **extra):
        feats.append({'type': 'Feature', 'properties': {'tipo': tipo, 'base_m': round(base, 2), 'altura_m': round(max(topo, base + 0.05), 2),
                                                        'cor_hex': COR[tipo], **extra},
                      'geometry': {'type': 'Polygon', 'coordinates': aneis}})

    for v in vias:
        if v['tags'].get('highway') == 'primary':
            continue
        hs = alt[v['osm']]
        if max(hs) <= 0.05:
            continue
        m = [paraM(*c) for c in v['coords']]
        # Fatia em pedaços de ~3 m para a rampa subir suave.
        for i in range(1, len(m)):
            a, b = m[i - 1], m[i]
            L = math.dist(a, b)
            n = max(1, math.ceil(L / 3))
            for k in range(n):
                p = (a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n)
                q = (a[0] + (b[0] - a[0]) * (k + 1) / n, a[1] + (b[1] - a[1]) * (k + 1) / n)
                h = hs[i - 1] + (hs[i] - hs[i - 1]) * (k + 0.5) / n
                if h <= 0.05:
                    continue
                ponte = bool(v['tags'].get('bridge'))
                # Na ponte, laje com espessura; na rampa, aterro cheio até o chão.
                base = max(0.0, h - esp) if ponte else 0.0
                peca('tabuleiro', faixa(p, q, larg, deM), base, h, osm=v['osm'])
                for lado in (-1, 1):
                    peca('defensa', faixa(p, q, 0.4, deM, lado * (larg / 2 - 0.2)), h, h + 0.9)
                # Faixa pintada no meio (tracejada): só um pedaço sim, outro não.
                if k % 2 == 0:
                    peca('faixa', faixa(p, q, 0.15, deM), h, h + 0.02)
        if v['tags'].get('bridge'):
            # Pilares (dois por apoio) e encontros nas pontas.
            acum, total = [0.0], 0.0
            for i in range(1, len(m)):
                total += math.dist(m[i - 1], m[i])
                acum.append(total)
            s = vao / 2
            while s < total - vao / 3:
                i = next(j for j in range(1, len(m)) if acum[j] >= s)
                t = (s - acum[i - 1]) / ((acum[i] - acum[i - 1]) or 1)
                c = (m[i - 1][0] + (m[i][0] - m[i - 1][0]) * t, m[i - 1][1] + (m[i][1] - m[i - 1][1]) * t)
                dx, dy = m[i][0] - m[i - 1][0], m[i][1] - m[i - 1][1]
                L = math.hypot(dx, dy) or 1
                for lado in (-1, 1):
                    cx, cy = c[0] - dy / L * lado * larg * 0.28, c[1] + dx / L * lado * larg * 0.28
                    q = [deM(cx - 0.6, cy - 0.6), deM(cx + 0.6, cy - 0.6), deM(cx + 0.6, cy + 0.6), deM(cx - 0.6, cy + 0.6)]
                    peca('pilar', [q + [q[0]]], 0, cfg['altura_tabuleiro_m'] - esp)
                s += vao
            for a, b in ((m[0], m[1]), (m[-1], m[-2])):
                dx, dy = b[0] - a[0], b[1] - a[1]
                L = math.hypot(dx, dy) or 1
                p2 = (a[0] + dx / L * 0.8, a[1] + dy / L * 0.8)
                peca('encontro', faixa(a, p2, larg + 0.6, deM), 0, cfg['altura_tabuleiro_m'] - esp)
    return {'type': 'FeatureCollection', 'properties': {'fonte': '© colaboradores do OpenStreetMap (ODbL); alturas estimadas'}, 'features': feats}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--config', default=str(RAIZ / 'config/viaduto.json'))
    ap.add_argument('--saida', default=str(RAIZ / 'frontend/assets/data/viaduto.geojson'))
    args = ap.parse_args()
    geo = gerar(json.loads(Path(args.config).read_text(encoding='utf-8')))
    Path(args.saida).write_text(json.dumps(geo, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    cont = {}
    for f in geo['features']:
        cont[f['properties']['tipo']] = cont.get(f['properties']['tipo'], 0) + 1
    print(cont, 'altura máx', max(f['properties']['altura_m'] for f in geo['features']))


if __name__ == '__main__':
    main()
