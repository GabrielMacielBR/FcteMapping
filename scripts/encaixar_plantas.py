"""Encaixa a planta interna de um prédio no contorno dele no mapa do campus (OSM).

Uso:
    python -m scripts.encaixar_plantas config/plantas/ued.json --predio ued \
        --mapa frontend/public/assets/data/ued.geojson --campus frontend/public/assets/data/campus.geojson

Procura o giro e o deslocamento (sem mudar a escala, que vem da planta) que mais
sobrepõem o que é construído no térreo (salas e paredes) ao contorno do prédio no OpenStreetMap e grava a nova
âncora (lat/lon do ponto 0,0 da planta e rotação) no arquivo de configuração.
Depois é só gerar o mapa interno de novo com scripts.planta_para_geojson.
"""
import argparse
import json
import math
from pathlib import Path

import cv2
import numpy as np

R = 4  # pixels por metro na busca (25 cm)


def local(lat0, lon0):
    kx = 111_320.0 * math.cos(math.radians(lat0))
    ky = 110_574.0

    def para(lon, lat):
        return ((lon - lon0) * kx, -(lat - lat0) * ky)  # x leste, y sul (como a planta)

    def de(x, y):
        return (lon0 + x / kx, lat0 - y / ky)
    return para, de


def raster(aneis, caixa):
    x0, y0, x1, y1 = caixa
    img = np.zeros((int((y1 - y0) * R) + 1, int((x1 - x0) * R) + 1), np.uint8)
    pts = [np.array([[(x - x0) * R, (y - y0) * R] for x, y in a], np.int32) for a in aneis]
    cv2.fillPoly(img, pts[:1], 1)
    for f in pts[1:]:
        cv2.fillPoly(img, [f], 0)
    return img


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('config')
    ap.add_argument('--predio', required=True)
    ap.add_argument('--mapa', required=True, help='GeoJSON interno gerado (para ler o piso do térreo)')
    ap.add_argument('--campus', required=True)
    ap.add_argument('--giro-perto', type=float,
                    help='giro aproximado (graus): prédio quase simétrico encaixa igual virado 180°; '
                         'confira no satélite qual ponta é qual e passe o valor')
    args = ap.parse_args()

    cfg = json.loads(Path(args.config).read_text(encoding='utf-8'))
    mapa = json.loads(Path(args.mapa).read_text(encoding='utf-8'))
    campus = json.loads(Path(args.campus).read_text(encoding='utf-8'))
    alvo = next(f for f in campus['features'] if f['properties'].get('predio') == args.predio)
    anc = cfg['ancora']
    # Planta em metros: desfaz a âncora atual.
    ang0 = math.radians(anc.get('rotacao_graus', 0))
    para_a, _ = local(anc['lat'], anc['lon'])

    def planta_xy(lon, lat):
        e, s = para_a(lon, lat)
        return (e * math.cos(ang0) - s * math.sin(ang0), e * math.sin(ang0) + s * math.cos(ang0))

    # Só o que é construído no térreo (salas e paredes): jardim, pátio e praça ficam fora,
    # como no contorno do prédio no OSM.
    abertos = {'jardim', 'patio', 'rampa'}
    construido = [f for f in mapa['features'] if f['properties']['andar'] == 0 and (
        f['properties']['tipo'] == 'parede' or
        (f['properties']['tipo'] == 'ambiente' and f['properties'].get('categoria') not in abertos))]
    pecas = [[[planta_xy(*p) for p in a] for a in f['geometry']['coordinates']] for f in construido]
    aneis_p = [anel for peca in pecas for anel in peca[:1]]
    # Contorno OSM em metros em torno do próprio centro.
    oc = np.mean(np.array(alvo['geometry']['coordinates'][0][:-1]), axis=0)
    para_o, de_o = local(oc[1], oc[0])
    aneis_o = [[para_o(*p) for p in a] for a in alvo['geometry']['coordinates']]

    todos = np.array([p for a in aneis_p for p in a])
    cp = (todos.min(axis=0) + todos.max(axis=0)) / 2
    co = np.array([0.0, 0.0])
    meia = max(np.ptp(todos, axis=0).max(), np.ptp(np.array(aneis_o[0]), axis=0).max()) * 0.75 + 10
    caixa = (-meia, -meia, meia, meia)
    img_o = raster(aneis_o, caixa)

    def pontuar(theta, dx, dy):
        c, s = math.cos(theta), math.sin(theta)
        img = np.zeros_like(img_o)
        for a in aneis_p:
            anel = [((x - cp[0]) * c - (y - cp[1]) * s + dx, (x - cp[0]) * s + (y - cp[1]) * c + dy) for x, y in a]
            img |= raster([anel], caixa)
        inter, uniao = (img & img_o).sum(), (img | img_o).sum()
        return inter / uniao if uniao else 0

    # Giro: busca grossa (2°), depois fina (0,1°); deslocamento ±4 m a cada passo.
    melhor = (0, 0, 0, 0)
    faixa = (np.arange(args.giro_perto - 20, args.giro_perto + 20, 2.0) if args.giro_perto is not None
             else np.arange(-180, 180, 2.0))
    for graus in faixa:
        for dx in np.arange(-6, 6.1, 3.0):
            for dy in np.arange(-6, 6.1, 3.0):
                sc = pontuar(math.radians(graus), dx, dy)
                if sc > melhor[0]:
                    melhor = (sc, graus, dx, dy)
    for passo_a, passo_d, alcance in ((0.5, 1.0, 4), (0.1, 0.25, 1.5), (0.05, 0.1, 0.4)):
        _, g0, dx0, dy0 = melhor
        for graus in np.arange(g0 - 4 * passo_a, g0 + 4 * passo_a + 1e-9, passo_a):
            for dx in np.arange(dx0 - alcance, dx0 + alcance + 1e-9, passo_d):
                for dy in np.arange(dy0 - alcance, dy0 + alcance + 1e-9, passo_d):
                    sc = pontuar(math.radians(graus), dx, dy)
                    if sc > melhor[0]:
                        melhor = (sc, graus, dx, dy)
    iou, graus, dx, dy = melhor
    # Ponto (0,0) da planta no mapa: gira em torno do centro do piso e desloca.
    th = math.radians(graus)
    x0 = (0 - cp[0]) * math.cos(th) - (0 - cp[1]) * math.sin(th) + dx
    y0 = (0 - cp[0]) * math.sin(th) + (0 - cp[1]) * math.cos(th) + dy
    lon, lat = de_o(x0, y0)
    # para_lonlat da geração gira a planta com e = x cos(a) + y sin(a): a = -giro aqui.
    cfg['ancora'] = {'lat': round(lat, 7), 'lon': round(lon, 7), 'rotacao_graus': round(-graus, 2)}
    if 'escala' in anc:
        cfg['ancora']['escala'] = anc['escala']
    cfg['_ancora'] = (f'Encaixada no contorno do prédio no OpenStreetMap por scripts/encaixar_plantas.py '
                      f'(sobreposição IoU {iou:.3f} das salas e paredes do térreo; a planta mantém a própria escala).')
    Path(args.config).write_text(json.dumps(cfg, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(f'{args.predio}: giro {graus:.2f}°, IoU {iou:.3f}, âncora {lat:.7f}, {lon:.7f}')


if __name__ == '__main__':
    main()
