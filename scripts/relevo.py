"""Relevo do campus para o mapa 3D: blocos de elevação (raster-dem, codificação terrarium).

Uso:
    python -m scripts.relevo --dem Copernicus_DSM_COG_10_S16_00_W049_00_DEM.tif

O DEM de origem é o Copernicus GLO-30 (30 m, público), baixado de
https://copernicus-dem-30m.s3.amazonaws.com/Copernicus_DSM_COG_10_S16_00_W049_00_DEM/Copernicus_DSM_COG_10_S16_00_W049_00_DEM.tif
(precisa de `pip install tifffile imagecodecs scipy`).

Ele é um modelo de *superfície*: inclui telhados, copas de árvores e o próprio viaduto. O
script tira tudo isso para sobrar o chão:
1. mascara os prédios do campus e o viaduto com suas rampas (o 3D já desenha os dois por cima)
   e preenche o buraco pelo entorno;
2. abertura morfológica de 90 m e suavização: some o que é mais estreito que isso (árvores,
   galpões) e fica a forma do terreno;
3. sob cada prédio o chão vira um patamar plano (a média do entorno): o MapLibre levanta cada
   bloco 3D pela altura do terreno no centro dele, e um piso inclinado separaria as salas.

As alturas saem relativas a REFERENCIA_M (o MapLibre aceita negativas). Saída em
frontend/public/assets/data/relevo/{z}/{x}/{y}.png e o resumo em relevo/info.json.
"""
import argparse
import json
import math
from pathlib import Path

import numpy as np

RAIZ = Path(__file__).resolve().parents[1]
REFERENCIA_M = 1200.0
# Caixa coberta (lon/lat): o lote do campus, a DF-480 e o viaduto, com folga.
CAIXA = (-48.0560, -15.9990, -48.0390, -15.9840)
ZOOMS = range(12, 16)            # z15 ≈ 4,8 m por pixel; acima disso o MapLibre amplia
GRADE_M = 2.0                    # grade de trabalho (m)


def ler_dem(caminho):
    import tifffile
    a = tifffile.imread(caminho).astype(np.float64)
    h, w = a.shape
    # Tile de 1° x 1°; centro do pixel (i, j) em lon = -49 + (j + .5)/w, lat = -15 - (i + .5)/h.
    return a, (lambda lon, lat: ((lon + 49) * w - .5, (-15 - lat) * h - .5))


def amostrar(a, ij):
    """Bilinear em (linha, coluna) fracionários."""
    from scipy.ndimage import map_coordinates
    return map_coordinates(a, ij, order=1, mode='nearest')


def gerar(args):
    from PIL import Image, ImageDraw
    from scipy import ndimage
    from shapely.geometry import shape, LineString
    from shapely.ops import unary_union

    dem, px = ler_dem(args.dem)
    o, s, l, n = CAIXA
    lat0 = (s + n) / 2
    kx, ky = 111320 * math.cos(math.radians(lat0)), 110574
    W, H = int((l - o) * kx / GRADE_M), int((n - s) * ky / GRADE_M)
    lons = o + (np.arange(W) + .5) * GRADE_M / kx
    lats = n - (np.arange(H) + .5) * GRADE_M / ky
    LON, LAT = np.meshgrid(lons, lats)
    jj, ii = px(LON, LAT)

    # 1) Máscara de prédios e viaduto, desenhada na grade do DEM (30 m), e preenchimento pelo entorno.
    campus = json.loads((RAIZ / 'frontend/public/assets/data/campus.geojson').read_text(encoding='utf-8'))
    viad = json.loads((RAIZ / 'config/viaduto.json').read_text(encoding='utf-8'))
    predios = [shape(f['geometry']) for f in campus['features']
               if f['properties'].get('tipo') in ('predio', 'quadra') and f['geometry']['type'] in ('Polygon', 'MultiPolygon')]
    # Viaduto: o trecho em ponte e as alças (as vias tertiary_link ligadas às pontes).
    alcas = [LineString(v['coords']) for v in viad['vias'] if v['tags'].get('highway') == 'tertiary_link']
    i0, i1 = int(min(px(o, n)[1], px(l, s)[1])) - 4, int(max(px(o, n)[1], px(l, s)[1])) + 5
    j0, j1 = int(min(px(o, n)[0], px(l, s)[0])) - 4, int(max(px(o, n)[0], px(l, s)[0])) + 5
    jan = dem[i0:i1, j0:j1].copy()
    mask = Image.new('L', (jan.shape[1], jan.shape[0]), 0)
    dm = ImageDraw.Draw(mask)
    pj = lambda q: (px(*q)[0] - j0, px(*q)[1] - i0)
    for g in predios:
        for p in getattr(g, 'geoms', [g]):
            dm.polygon([pj(q) for q in p.buffer(0.00012).exterior.coords], fill=1)
    for a in alcas:
        dm.polygon([pj(q) for q in a.buffer(0.00025).exterior.coords], fill=1)
    m = np.array(mask, bool)
    # Preenche o buraco pela média do entorno (difusão), a partir da borda.
    cheio = jan.copy()
    cheio[m] = np.nan
    for _ in range(200):
        if not np.isnan(cheio).any():
            break
        viz = np.nanmean(np.stack([np.roll(cheio, d, ax) for ax in (0, 1) for d in (1, -1)]), axis=0)
        cheio = np.where(np.isnan(cheio), viz, cheio)
    cheio = np.where(np.isnan(cheio), np.nanmean(jan), cheio)
    # 2) Abertura (tira o que é mais alto que o entorno e estreito: copas, galpões) e suavização.
    chao = ndimage.grey_opening(cheio, size=(3, 3))
    chao = ndimage.gaussian_filter(chao, 0.9)
    dem2 = dem.copy()
    dem2[i0:i1, j0:j1] = chao
    z = amostrar(dem2, [ii.ravel(), jj.ravel()]).reshape(H, W) - REFERENCIA_M

    # 3) Patamar plano sob cada prédio (média de um anel de 6 m em volta), com transição de 8 m.
    img = Image.new('I', (W, H), 0)
    di = ImageDraw.Draw(img)
    pg = lambda q: ((q[0] - o) * kx / GRADE_M, (n - q[1]) * ky / GRADE_M)
    for k, g in enumerate(predios, 1):
        for p in getattr(g, 'geoms', [g]):
            di.polygon([pg(q) for q in p.exterior.coords], fill=k)
    rot = np.array(img)
    plano = z.copy()
    for k in range(1, len(predios) + 1):
        dentro = rot == k
        if not dentro.any():
            continue
        anel = ndimage.binary_dilation(dentro, iterations=int(6 / GRADE_M)) & ~dentro
        plano[dentro] = z[anel].mean() if anel.any() else z[dentro].mean()
    predio = rot > 0
    dist = ndimage.distance_transform_edt(~predio) * GRADE_M
    peso = np.clip(1 - dist / 8.0, 0, 1)
    # Fora do prédio, o patamar se espalha pelo valor do prédio mais perto (índice da EDT).
    _, (ri, rj) = ndimage.distance_transform_edt(~predio, return_indices=True)
    z = z * (1 - peso) + plano[ri, rj] * peso

    # 4) Blocos terrarium (256 px): elevação = R*256 + G + B/256 - 32768.
    saida = Path(args.saida)
    saida.mkdir(parents=True, exist_ok=True)
    total = 0
    for zoom in ZOOMS:
        N = 2 ** zoom
        tx = lambda lon: (lon + 180) / 360 * N
        ty = lambda lat: (1 - math.log(math.tan(math.radians(lat)) + 1 / math.cos(math.radians(lat))) / math.pi) / 2 * N
        for x in range(int(tx(o)), int(tx(l)) + 1):
            for y in range(int(ty(n)), int(ty(s)) + 1):
                # Centro de cada pixel do bloco -> lon/lat -> grade.
                fx = x + (np.arange(256) + .5) / 256
                fy = y + (np.arange(256) + .5) / 256
                lon_b = fx / N * 360 - 180
                lat_b = np.degrees(np.arctan(np.sinh(math.pi * (1 - 2 * fy / N))))
                LB, AB = np.meshgrid(lon_b, lat_b)
                gx = (LB - o) * kx / GRADE_M - .5
                gy = (n - AB) * ky / GRADE_M - .5
                dentro_g = (gx >= 0) & (gy >= 0) & (gx <= W - 1) & (gy <= H - 1)
                from scipy.ndimage import map_coordinates
                v = map_coordinates(z, [gy.ravel(), gx.ravel()], order=1, mode='nearest').reshape(256, 256)
                # Fora da grade: o DEM suavizado direto (sem patamares), para não haver degrau na borda.
                if not dentro_g.all():
                    dj, di_ = px(LB, AB)
                    fora = amostrar(dem2, [di_.ravel(), dj.ravel()]).reshape(256, 256) - REFERENCIA_M
                    v = np.where(dentro_g, v, fora)
                e = v + 32768
                r = np.floor(e / 256)
                g_ = np.floor(e - r * 256)
                b = np.round((e - r * 256 - g_) * 256).clip(0, 255)
                rgb = np.stack([r, g_, b], -1).astype(np.uint8)
                (saida / str(zoom) / str(x)).mkdir(parents=True, exist_ok=True)
                Image.fromarray(rgb, 'RGB').save(saida / str(zoom) / str(x) / f'{y}.png', optimize=True)
                total += 1
    amostras = {}
    for nome, (lo, la) in {'UAC': (-48.04473, -15.98911), 'UED': (-48.0456, -15.98967), 'estacionamento norte': (-48.0440, -15.9888),
                           'RU': (-48.04417, -15.98955), 'containers norte': (-48.0447, -15.9903), 'LDTEA': (-48.0443, -15.9904),
                           'rotatória': (-48.04374, -15.98839), 'cerrado sudoeste': (-48.0500, -15.9940)}.items():
        gx, gy = (lo - o) * kx / GRADE_M, (n - la) * ky / GRADE_M
        amostras[nome] = round(float(z[int(gy), int(gx)]) + REFERENCIA_M, 2)
    info = {'fonte': 'Copernicus DEM GLO-30 (© DLR e Airbus, distribuído pela ESA), sem prédios, viaduto e copas',
            'referencia_m': REFERENCIA_M, 'codificacao': 'terrarium', 'caixa': CAIXA, 'zooms': [min(ZOOMS), max(ZOOMS)],
            'min_m': round(float(z.min()) + REFERENCIA_M, 1), 'max_m': round(float(z.max()) + REFERENCIA_M, 1), 'amostras_m': amostras}
    (saida / 'info.json').write_text(json.dumps(info, ensure_ascii=False, indent=1), encoding='utf-8')
    print(total, 'blocos;', json.dumps(info, ensure_ascii=False))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--dem', required=True)
    ap.add_argument('--saida', default=str(RAIZ / 'frontend/public/assets/data/relevo'))
    gerar(ap.parse_args())


if __name__ == '__main__':
    main()
