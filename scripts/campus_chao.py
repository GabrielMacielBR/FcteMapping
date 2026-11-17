"""Chão do campus em 3D: lote, gramados, ruas na largura real, vagas, calçadas e árvores.

Uso:
    python -m scripts.campus_chao [--saida frontend/public/assets/data/chao.geojson] [--osm map.json]
                                  [--mosaicos URL] [--conferencia pasta]

Fontes:
- Lote do campus: poligonal oficial (config/campus_poligonal.json, CONPLAN 2023).
- Ruas, calçadas, estacionamentos, faixas de pedestre, guarita, pontos de ônibus,
  pergolados solares e praças: OpenStreetMap. Cada via vira polígono na largura do
  tipo (LARGURAS), em metros; vagas de 2,5 × 5 m medidas nos pátios e faixas
  desenhados (config/campus_estacionamentos.json).
- Gramados irrigados, mata densa e árvores: lidos da foto de satélite (só o verde
  bem marcado e alisado: o chão fica num tom calmo, sem as manchas da seca).

Tudo é desenhado numa grade de 0,4 m (máscaras OpenCV) e volta como polígonos.
"""
import argparse
import io
import json
import math
from pathlib import Path

import cv2
import httpx
import numpy as np
from PIL import Image

RAIZ = Path(__file__).resolve().parents[1]
RES = 0.3          # metros por pixel da grade de trabalho
ZOOM = 19          # mosaicos de satélite (cerca de 0,28 m por pixel)
TAM = 256

# Largura total da pista (m) por tipo de via do OSM; calçada para pedestres.
LARGURAS = {'primary': 7.5, 'trunk': 7.5, 'primary_link': 5.0, 'secondary': 7.0, 'tertiary': 7.0,
            'tertiary_link': 5.0, 'residential': 6.0, 'unclassified': 6.0, 'service': 5.5,
            'busway': 7.0, 'living_street': 5.5}
CALCADA = {'footway': 2.5, 'pedestrian': 4.0, 'path': 1.8, 'cycleway': 2.5, 'steps': 2.0}
VAGA_L, VAGA_P = 2.5, 5.0


class Quadro:
    """Plano local em metros (x para leste, y para sul) e a grade de pixels sobre ele."""

    def __init__(self, oeste, sul, leste, norte):
        self.lon0, self.lat0 = oeste, norte
        self.kx = 111_320 * math.cos(math.radians((sul + norte) / 2))
        self.ky = 110_574
        self.w = int((leste - oeste) * self.kx / RES) + 1
        self.h = int((norte - sul) * self.ky / RES) + 1

    def m(self, lon, lat):
        return (lon - self.lon0) * self.kx, (self.lat0 - lat) * self.ky

    def ll(self, x, y):
        return [round(float(self.lon0 + x / self.kx), 7), round(float(self.lat0 - y / self.ky), 7)]

    def px(self, pts):
        return np.array([[(x / RES), (y / RES)] for x, y in (self.m(*p) for p in pts)], np.int32)

    def vazio(self):
        return np.zeros((self.h, self.w), np.uint8)


def faixa_px(q, mask, pts, largura):
    """Pinta uma linha de largura em metros (pontas e emendas arredondadas)."""
    p = q.px(pts)
    t = max(1, int(round(largura / RES)))
    cv2.polylines(mask, [p], False, 1, thickness=t, lineType=cv2.LINE_8)
    for x, y in p:
        cv2.circle(mask, (int(x), int(y)), t // 2, 1, -1)


def anel_simples(pts):
    """True se o anel (fechado) não se cruza nem se toca: o MapLibre só pinta direito anéis simples."""
    n = len(pts) - 1
    if n < 3:
        return False

    def lado(a, b, c):
        v = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
        return (v > 0) - (v < 0)

    def cruza(p1, p2, p3, p4):
        d1, d2, d3, d4 = lado(p3, p4, p1), lado(p3, p4, p2), lado(p1, p2, p3), lado(p1, p2, p4)
        if d1 != d2 and d3 != d4:
            return True
        # Encostado (colinear e sobreposto) também conta como toque.
        def sobre(a, b, c):
            return min(a[0], b[0]) <= c[0] <= max(a[0], b[0]) and min(a[1], b[1]) <= c[1] <= max(a[1], b[1])
        return ((d1 == 0 and sobre(p3, p4, p1)) or (d2 == 0 and sobre(p3, p4, p2))
                or (d3 == 0 and sobre(p1, p2, p3)) or (d4 == 0 and sobre(p1, p2, p4)))
    seg = [(pts[i], pts[i + 1]) for i in range(n)]
    if len(set(map(tuple, pts[:-1]))) != n:
        return False
    for i in range(n):
        for j in range(i + 2, n):
            if i == 0 and j == n - 1:
                continue
            if cruza(*seg[i], *seg[j]):
                return False
    return True


def poligonos(q, mask, area_min, simplifica=0.3, tamanho_furo=None):
    """Polígonos simples (sem autointerseção) da máscara.

    Pontes de um pixel fazem o contorno se tocar; por isso a máscara é aberta e fechada
    de leve antes, e cada anel que ainda saia inválido é refeito com menos simplificação.
    Furos menores que `tamanho_furo` m² (padrão: área mínima / 4) são preenchidos.
    """
    k = np.ones((3, 3), np.uint8)
    limpa = cv2.morphologyEx(cv2.morphologyEx(mask.astype(np.uint8), cv2.MORPH_CLOSE, k), cv2.MORPH_OPEN, k)
    contornos, hier = cv2.findContours(limpa, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE)
    saida = []
    if hier is None:
        return saida
    hier = hier[0]
    px2 = RES * RES
    furo_min = tamanho_furo if tamanho_furo is not None else max(2.0, area_min / 4)

    def anel(c):
        for eps in (simplifica, simplifica / 2, simplifica / 4, 0):
            cc = cv2.approxPolyDP(c, eps / RES, True)[:, 0, :] if eps else c[:, 0, :]
            if len(cc) < 3:
                return None
            pts = [q.ll(x * RES, y * RES) for x, y in cc]
            pts = pts + [pts[0]]
            if anel_simples(pts):
                return pts
        return None
    for i, c in enumerate(contornos):
        if hier[i][3] != -1 or cv2.contourArea(c) * px2 < area_min:
            continue
        externo = anel(c)
        if not externo:
            continue
        aneis = [externo]
        j = hier[i][2]
        while j != -1:
            if cv2.contourArea(contornos[j]) * px2 >= furo_min:
                f = anel(contornos[j])
                if f:
                    aneis.append(f)
            j = hier[j][0]
        saida.append(aneis)
    return saida


def retangulo_ll(q, cx, cy, ux, uy, comp, larg):
    """Retângulo centrado em (cx, cy) metros, comprido ao longo de (ux, uy)."""
    nx, ny = -uy, ux
    a, b = comp / 2, larg / 2
    pts = [(cx + ux * s * a + nx * t * b, cy + uy * s * a + ny * t * b) for s, t in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    anel = [q.ll(x, y) for x, y in pts]
    return [anel + [anel[0]]]


def mosaico_satelite(q, base):
    """Foto de satélite reamostrada para a grade local."""
    def tile(lon, lat):
        n = 2 ** ZOOM
        r = math.radians(lat)
        return (lon + 180) / 360 * n, (1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * n
    oeste, norte = q.lon0, q.lat0
    leste, sul = q.ll(q.w * RES, q.h * RES)
    x0, y0 = (int(v) for v in tile(oeste, norte))
    x1, y1 = (int(v) for v in tile(leste, sul))
    img = Image.new('RGB', ((x1 - x0 + 1) * TAM, (y1 - y0 + 1) * TAM))
    with httpx.Client(timeout=30, headers={'User-Agent': 'ColetaFCTE/1.0 (mapa do campus)'}) as cli:
        for tx in range(x0, x1 + 1):
            for ty in range(y0, y1 + 1):
                r = cli.get(base.format(z=ZOOM, x=tx, y=ty))
                r.raise_for_status()
                img.paste(Image.open(io.BytesIO(r.content)).convert('RGB'), ((tx - x0) * TAM, (ty - y0) * TAM))
    fonte = np.array(img)
    # Para cada pixel local, o pixel da foto (Mercator) correspondente.
    xs = q.lon0 + (np.arange(q.w) * RES) / q.kx
    ys = q.lat0 - (np.arange(q.h) * RES) / q.ky
    n = 2 ** ZOOM * TAM
    mx = ((xs + 180) / 360 * n - x0 * TAM).astype(np.float32)
    r = np.radians(ys)
    my = ((1 - np.log(np.tan(r) + 1 / np.cos(r)) / math.pi) / 2 * n - y0 * TAM).astype(np.float32)
    mapx, mapy = np.meshgrid(mx, my)
    return cv2.remap(fonte, mapx, mapy, cv2.INTER_LINEAR)


def verdes(rgb):
    """Gramado irrigado (verde vivo) e mata densa (verde-oliva escuro), alisados."""
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV).astype(np.int16)
    h, s, v = hsv[..., 0] * 2, hsv[..., 1], hsv[..., 2]
    r, g, b = (rgb[..., i].astype(np.int16) for i in range(3))
    verde = (s >= 48) & (g >= r - 2) & (g > b + 8) & (h >= 60) & (h <= 160)
    grama = verde & (v > 100)
    mata = ((verde & (v <= 100)) | ((h >= 35) & (h < 60) & (v < 95) & (s > 45))).astype(np.float32)
    k = int(6 / RES) | 1
    grama = cv2.GaussianBlur(grama.astype(np.float32), (k, k), 0) > .5
    mata = cv2.GaussianBlur(mata, (int(14 / RES) | 1,) * 2, 0) > .55
    return grama.astype(np.uint8), mata.astype(np.uint8)


def barro(rgb):
    """Chão de terra vermelha exposta (trilhas largas, áreas sem grama), alisado."""
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV).astype(np.int16)
    h, s, v = hsv[..., 0] * 2, hsv[..., 1], hsv[..., 2]
    r, g = rgb[..., 0].astype(np.int16), rgb[..., 1].astype(np.int16)
    terra = ((h < 32) & (s > 75) & (r - g > 28) & (v > 80)).astype(np.float32)
    terra = cv2.GaussianBlur(terra, (int(4 / RES) | 1,) * 2, 0) > .5
    return cv2.morphologyEx(terra.astype(np.uint8), cv2.MORPH_OPEN, np.ones((int(1.5 / RES),) * 2, np.uint8))


def arvores(q, rgb, livre, asfalto=None):
    """Copas: manchas escuras e verdes de 2,5 a 13 m, só em chão livre."""
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)
    v = hsv[..., 2].astype(np.float32)
    r, g, b = (rgb[..., i].astype(np.int16) for i in range(3))
    fundo = cv2.GaussianBlur(v, (0, 0), 9 / RES)
    escuro = ((v < fundo - 8) & (v < 135) & (g >= r - 14) & (g > b - 6)).astype(np.uint8)
    escuro = cv2.morphologyEx(escuro, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8)) & livre.astype(np.uint8)
    # Centro de cada copa = máximo local da distância à borda da mancha (separa copas encostadas).
    dist = cv2.distanceTransform(escuro, cv2.DIST_L2, 5)
    pico = (dist == cv2.dilate(dist, np.ones((int(5 / RES) | 1,) * 2, np.uint8))) & (dist * RES >= 1.4)
    ys, xs = np.nonzero(pico)
    sat = hsv[..., 1].astype(np.float32)
    beira = cv2.dilate(asfalto, np.ones((int(8 / RES),) * 2, np.uint8)).astype(bool) if asfalto is not None else None
    # Média de cor na copa e num anel em volta: carro e sombra são escuros e neutros,
    # copa é verde-oliva saturada; carro fica sobre asfalto cinza.
    k_copa = int(1.5 / RES) | 1
    sat_copa = cv2.blur(sat, (k_copa, k_copa))
    verde_copa = cv2.blur((g - r).astype(np.float32), (k_copa, k_copa))
    sat_anel = cv2.blur(sat, (int(9 / RES) | 1,) * 2)
    copas, usados = [], set()
    for y, x in sorted(zip(ys, xs), key=lambda p: -dist[p]):
        if sat_copa[y, x] < 55 or verde_copa[y, x] < -10 or sat_anel[y, x] < 45:
            continue
        # Junto ao asfalto, mancha pequena costuma ser carro estacionado no acostamento.
        if beira is not None and beira[y, x] and dist[y, x] * RES < 2.4:
            continue
        chave = (int(x * RES / 3), int(y * RES / 3))
        if chave in usados:
            continue
        usados.add(chave)
        copas.append((x * RES, y * RES, float(min(6.0, max(1.5, dist[y, x] * RES * 1.1)))))
    return copas


def cantos_arredondados(q, pontos, raio):
    """Meio-fio curvo: cada quina do polígono (lon/lat) vira um arco de `raio` metros, tangente
    aos dois lados. O recuo da tangente fica em até 45% do lado mais curto, para não engolir
    faixas estreitas (o arco encolhe junto). Vale para quina convexa e côncava."""
    pts = [q.m(*p) for p in pontos]
    if pts[0] == pts[-1]:
        pts = pts[:-1]
    n, saida = len(pts), []
    for i in range(n):
        a, b, c = pts[i - 1], pts[i], pts[(i + 1) % n]
        la, lc = math.dist(a, b), math.dist(b, c)
        if la < 1e-6 or lc < 1e-6:
            continue
        ua = ((a[0] - b[0]) / la, (a[1] - b[1]) / la)
        uc = ((c[0] - b[0]) / lc, (c[1] - b[1]) / lc)
        ang = math.acos(max(-1.0, min(1.0, ua[0] * uc[0] + ua[1] * uc[1])))
        if ang > math.radians(172):        # quase reto: não há quina
            saida.append(b)
            continue
        recuo = min(raio / math.tan(ang / 2), 0.45 * min(la, lc))
        r = recuo * math.tan(ang / 2)
        t1 = (b[0] + ua[0] * recuo, b[1] + ua[1] * recuo)
        t2 = (b[0] + uc[0] * recuo, b[1] + uc[1] * recuo)
        bis = (ua[0] + uc[0], ua[1] + uc[1])
        nb = math.hypot(*bis)
        centro = (b[0] + bis[0] / nb * r / math.sin(ang / 2), b[1] + bis[1] / nb * r / math.sin(ang / 2))
        a1 = math.atan2(t1[1] - centro[1], t1[0] - centro[0])
        a2 = math.atan2(t2[1] - centro[1], t2[0] - centro[0])
        d = (a2 - a1 + math.pi) % math.tau - math.pi   # arco curto, de t1 até t2
        passos = max(2, int(abs(d) / math.radians(10)))
        saida += [(centro[0] + r * math.cos(a1 + d * k / passos), centro[1] + r * math.sin(a1 + d * k / passos))
                  for k in range(passos + 1)]
    return [list(q.ll(x, y)) for x, y in saida]


def vagas_medidas(q, areas, rgb, feicoes):
    """Vagas de fileiras medidas no recorte alinhado (área com 'referencial' e 'fileiras').

    Cada fileira é um centro v e uma extensão u no referencial girado do pátio.
    Vagas de carros usam 2,5 × 5 m; áreas de motos podem definir largura_vaga e
    profundidade menores. O carro 3D só entra nas áreas de carros onde a foto tem carro.
    """
    marcas = []
    if rgb is not None:
        hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)
        carro_px = (hsv[..., 2] < 80) | (hsv[..., 1] > 75) | (hsv[..., 2] > 205)
    for area in areas:
        ref = area['referencial']
        largura_vaga = area.get('largura_vaga', VAGA_L)
        profundidade = area.get('profundidade', VAGA_P)
        divisoes = area.get('divisoes_gramadas', [])
        if divisoes:
            from shapely.geometry import Polygon, mapping
            from shapely.ops import unary_union
            grama = unary_union([Polygon(d['poligono']) for d in divisoes])
        (ox, oy), a = q.m(*ref['origem']), math.radians(ref['giro_graus'])
        ux, uy = math.cos(a), math.sin(a)          # ao longo da fileira
        nx, ny = -uy, ux                           # profundidade da vaga
        pos = lambda u, v: (ox + u * ux + v * nx, oy + u * uy + v * ny)
        fileiras = list(area.get('fileiras', []))
        for c in area.get('canteiros', []):
            # Canteiro: faixa verde com meio-fio, terra arredondada nas pontas, árvore a cada 7 m.
            (u0, u1), meia = c['u'], c['largura'] / 2
            cx, cy = pos((u0 + u1) / 2, c['v'])
            feicoes.append({'type': 'Feature', 'properties': {'tipo': 'canteiro'},
                            'geometry': {'type': 'Polygon', 'coordinates': retangulo_ll(q, cx, cy, ux, uy, u1 - u0, 2 * meia)}})
            # Ilha de terra na ponta da fileira dupla (satélite, zoom 19): meia-elipse da largura
            # das duas fileiras de vagas e do canteiro, logo depois da última vaga.
            meia_ilha = meia + VAGA_P + .3
            comp_ilha = c.get('ponta_m', 6.0)
            for ponta, sentido in ((u0, -1), (u1, 1)):
                anel = []
                for t in range(25):
                    th = -math.pi / 2 + math.pi * t / 24
                    du, dv = sentido * comp_ilha * math.cos(th), meia_ilha * math.sin(th)
                    anel.append(q.ll(*pos(ponta + du, c['v'] + dv)))
                feicoes.append({'type': 'Feature', 'properties': {'tipo': 'canteiro_ponta'},
                                'geometry': {'type': 'Polygon', 'coordinates': [anel + [anel[0]]]}})
                lon, lat = q.ll(*pos(ponta + sentido * comp_ilha * .45, c['v']))
                feicoes.append({'type': 'Feature', 'properties': {'tipo': 'arvore', 'raio_m': 2.2},
                                'geometry': {'type': 'Point', 'coordinates': [lon, lat]}})
            k = u0 + 7
            while k < u1 - 4:
                lon, lat = q.ll(*pos(k, c['v']))
                feicoes.append({'type': 'Feature', 'properties': {'tipo': 'arvore', 'raio_m': 1.3},
                                'geometry': {'type': 'Point', 'coordinates': [lon, lat]}})
                k += 7
            for lado in (-1, 1):
                fileiras.append({'v': c['v'] + lado * (meia + VAGA_P / 2), 'u': [u0, u1]})
        for f in fileiras:
            u0, u1 = f['u']
            n = int((u1 - u0) / largura_vaga)
            u0 += ((u1 - u0) - n * largura_vaga) / 2
            for k in range(n + 1):
                bx, by = pos(u0 + k * largura_vaga, f['v'])
                aneis = retangulo_ll(q, bx, by, nx, ny, profundidade, .12)
                if not divisoes:
                    marcas.append(('branca', aneis))
                else:
                    restante = Polygon(aneis[0]).difference(grama)
                    partes = [restante] if restante.geom_type == 'Polygon' else getattr(restante, 'geoms', [])
                    marcas.extend(('branca', mapping(p)['coordinates']) for p in partes
                                  if p.geom_type == 'Polygon' and not p.is_empty)
            # O modelo 3D existente representa carros; não desenhá-los nas vagas de motos.
            if area.get('veiculo') == 'moto':
                continue
            for k in range(n):
                cx, cy = pos(u0 + (k + .5) * largura_vaga, f['v'])
                ocupada = True
                if rgb is not None:
                    i0, j0 = int(cy / RES), int(cx / RES)
                    r = int(.9 / RES)
                    janela = carro_px[max(0, i0 - r):i0 + r + 1, max(0, j0 - r):j0 + r + 1]
                    ocupada = janela.size > 0 and janela.mean() > .22
                if ocupada:
                    lon, lat = q.ll(cx, cy)
                    feicoes.append({'type': 'Feature', 'properties': {
                        'tipo': 'carro', 'rumo': round(math.degrees(math.atan2(-ny, nx)), 1)},
                        'geometry': {'type': 'Point', 'coordinates': [lon, lat]}})
    return marcas


def faixas_de_pedestres(q, travessias):
    """Barras da travessia, perpendiculares à direção de caminhada e alinhadas à entrada."""
    feicoes = []
    for t in travessias:
        (ax, ay), (bx, by) = [q.m(*p) for p in t['linha']]
        d = math.hypot(bx-ax, by-ay)
        faixa, intervalo = t.get('faixa_m', .5), t.get('intervalo_m', .5)
        n = int((d + intervalo) / (faixa + intervalo))
        if n < 1:
            continue
        ux, uy = (bx-ax)/d, (by-ay)/d
        inicio = (d - (n*faixa + (n-1)*intervalo))/2 + faixa/2
        for i in range(n):
            s = inicio + i*(faixa+intervalo)
            aneis = retangulo_ll(q, ax+ux*s, ay+uy*s, -uy, ux, t.get('largura', 4), faixa)
            feicoes.append({'type': 'Feature',
                            'properties': {'tipo': 'marca', 'cor': 'branca', 'origem': 'travessia_manual', 'nome': t['nome']},
                            'geometry': {'type': 'Polygon', 'coordinates': aneis}})
    return feicoes


def amostrar_faixa(pts, distancia):
    """Posição e tangente suave por distância acumulada, inclusive em faixas curvas."""
    trechos = [(a, b, math.dist(a, b)) for a, b in zip(pts, pts[1:]) if math.dist(a, b) > 1e-6]
    total = sum(d for _, _, d in trechos)
    if not trechos:
        raise ValueError('Faixa sem comprimento.')
    distancia = min(total, max(0., distancia))

    def pos(s):
        s = min(total, max(0., s))
        for a, b, d in trechos:
            if s <= d:
                return a[0] + (b[0] - a[0]) * s / d, a[1] + (b[1] - a[1]) * s / d
            s -= d
        return trechos[-1][1]

    cx, cy = pos(distancia)
    ax, ay = pos(distancia - .75)
    bx, by = pos(distancia + .75)
    d = math.hypot(bx - ax, by - ay)
    return cx, cy, (bx - ax) / d, (by - ay) / d


def vagas_em_linha(q, areas, rgb, feicoes, *, carro_cabe=None):
    """Faixa de vagas ao longo de uma linha (área com 'linha'): vagas perpendiculares a ela,
    centradas a cada 2,5 m pela distância acumulada, seguindo a tangente nas curvas.
    O carro 3D depende da foto e, quando informado, do espaço livre para a carroceria.
    """
    marcas = []
    carro_px = None
    if rgb is not None:
        hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)
        carro_px = (hsv[..., 2] < 80) | (hsv[..., 1] > 75) | (hsv[..., 2] > 205)
    for area in areas:
        pts = [q.m(*p) for p in area['linha']]
        prof = area.get('profundidade', VAGA_P)
        pintar_vagas = area.get('vagas_pintadas', area.get('piso') != 'brita')
        d = sum(math.dist(a, b) for a, b in zip(pts, pts[1:]))
        n = int(d / VAGA_L)
        if n < 1:
            continue
        ini = (d - n * VAGA_L) / 2
        if pintar_vagas:
            for k in range(n + 1):
                cx, cy, ux, uy = amostrar_faixa(pts, ini + k * VAGA_L)
                nx, ny = -uy, ux
                marcas.append(('branca', retangulo_ll(q, cx, cy, nx, ny, prof, .12)))
        for k in range(n):
            cx, cy, ux, uy = amostrar_faixa(pts, ini + (k + .5) * VAGA_L)
            nx, ny = -uy, ux
            if carro_cabe is not None and not carro_cabe(cx, cy, ux, uy):
                continue
            ocupada = True
            if carro_px is not None:
                i0, j0, r = int(cy / RES), int(cx / RES), int(.9 / RES)
                janela = carro_px[max(0, i0 - r):i0 + r + 1, max(0, j0 - r):j0 + r + 1]
                ocupada = janela.size > 0 and janela.mean() > .22
            if ocupada:
                lon, lat = q.ll(cx, cy)
                feicoes.append({'type': 'Feature', 'properties': {
                    'tipo': 'carro', 'rumo': round(math.degrees(math.atan2(-ny, nx)), 1)},
                    'geometry': {'type': 'Point', 'coordinates': [lon, lat]}})
    return marcas


# Postes: altura da luminária (m), braço (m) e espaçamento ao longo da linha (m).
POSTES = {'via': (9.0, 1.6, 28.0), 'estacionamento': (9.0, 1.0, 26.0), 'caminho': (4.5, 0., 24.0)}


def postes_do_campus(q, vias, areas, caminhos, livre, distancia_min=9.0):
    """Postes de iluminação (x, y em metros do quadro; props do GeoJSON).

    - via: na beira das ruas do campus (sem rodovia e rotatória), braço sobre a pista;
    - estacionamento: no eixo dos canteiros do pátio norte (luminária dupla, entre as
      árvores), na borda dos pátios desenhados e atrás das faixas de vagas;
    - caminho: poste baixo de jardim ao lado dos caminhos de concreto.
    Cada poste fica em chão livre (fora do asfalto, da brita e dos prédios) e a pelo menos
    `distancia_min` de outro. "rumo" é o ângulo do braço em graus, anti-horário a partir
    do leste; a luz fica a "braco_m" do poste nessa direção e a "altura_m" do chão.
    """
    saida = []

    def por(x, y, modelo, rumo=0., **extra):
        if not livre(x, y) or any(math.hypot(x - a, y - b) < distancia_min for a, b, _ in saida):
            return False
        altura, braco, _ = POSTES[modelo]
        saida.append((x, y, {'modelo': modelo, 'altura_m': altura, 'braco_m': braco,
                             'rumo': round(rumo % 360, 1), **extra}))
        return True

    def ao_longo(pts, modelo, desloc, inicio, lados=(1,), rumo_braco=None):
        """Percorre a polilinha (metros, y para o sul) a cada espaçamento do modelo."""
        passo = POSTES[modelo][2]
        resto = inicio
        for (ax, ay), (bx, by) in zip(pts, pts[1:]):
            d = math.hypot(bx - ax, by - ay)
            if d < .1:
                continue
            ux, uy = (bx - ax) / d, (by - ay) / d
            s_ = resto
            while s_ < d:
                for lado in lados:
                    nx, ny = -uy * lado, ux * lado
                    x, y = ax + ux * s_ + nx * desloc, ay + uy * s_ + ny * desloc
                    # Braço volta para a linha (sobre a pista); y do quadro cresce para o sul.
                    rumo = math.degrees(math.atan2(ny, -nx)) if rumo_braco is None else rumo_braco
                    if por(x, y, modelo, rumo):
                        break
                s_ += passo
            resto = s_ - d

    for via in vias:
        if via['tipo'] in ('primary', 'trunk', 'primary_link', 'busway') or via['rotatoria']:
            continue
        ao_longo(via['pts'], 'via', via['largura'] / 2 + .7, 10., lados=(1, -1))
    for area in areas:
        if 'referencial' in area:
            ref = area['referencial']
            (ox, oy), a = q.m(*ref['origem']), math.radians(ref['giro_graus'])
            ux, uy = math.cos(a), math.sin(a)
            nx, ny = -uy, ux
            pos = lambda u, v: (ox + u * ux + v * nx, oy + u * uy + v * ny)
            for c in area.get('canteiros', []):
                # Entre as árvores do canteiro (uma a cada 7 m a partir de u0 + 7): no meio do vão.
                u0, u1 = c['u']
                k = u0 + 10.5
                while k < u1 - 3:
                    x, y = pos(k, c['v'])
                    por(x, y, 'estacionamento', math.degrees(math.atan2(-ny, nx)), luzes=2)
                    k += 28
        if 'poligono' in area:
            anel = [q.m(*p) for p in area['poligono']]
            if anel[0] != anel[-1]:
                anel.append(anel[0])
            horario = sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(anel, anel[1:])) > 0
            ao_longo(anel, 'estacionamento', 1.2, 6., lados=(-1 if horario else 1, 1 if horario else -1))
        elif 'linha' in area and area.get('piso') != 'brita':
            pts = [q.m(*p) for p in area['linha']]
            ao_longo(pts, 'estacionamento', area.get('largura', 5.) / 2 + 1.0, 8., lados=(1, -1))
    for c in caminhos:
        pts = [q.m(*p) for p in c['linha']]
        ao_longo(pts, 'caminho', c.get('largura', 2.5) / 2 + .6, 8., lados=(1, -1))
    return saida


def luminarias_dos_patios():
    """Postes dos pátios internos (UED: cuia; UAC: dois globos), já desenhados no exterior
    pelo copiar_planta: entram só como pontos de luz ("desenhado": false), na cota real
    do jardim (deslocamento do térreo + piso + chão do ambiente + altura do poste)."""
    if __package__:
        from .modelos_exterior import ESPESSURA_PISO, para_lonlat
        from .modelos_paisagismo import ALTURA_CATEGORIA
    else:
        from modelos_exterior import ESPESSURA_PISO, para_lonlat
        from modelos_paisagismo import ALTURA_CATEGORIA
    saida = []
    for pid in ('ued', 'uac'):
        cfg_p, doc_p = RAIZ / f'config/plantas/{pid}.json', RAIZ / f'frontend/public/assets/data/{pid}.geojson'
        if not cfg_p.exists() or not doc_p.exists():
            continue
        cfg = json.loads(cfg_p.read_text(encoding='utf-8'))
        regra = cfg.get('paisagismo') or {}
        modelo = regra.get('modelo_poste') or {}
        copia = next((e for e in cfg.get('exterior', {}).get('elementos', []) if e['tipo'] == 'copiar_planta'), {})
        o = copia.get('deslocamento_m', 0.) + ESPESSURA_PISO
        solos = {}
        for f in json.loads(doc_p.read_text(encoding='utf-8'))['features']:
            pr = f['properties']
            if pr.get('tipo') == 'ambiente' and pr.get('andar') == regra.get('andar', 0):
                solos[pr['id']] = pr['altura_m'] if pr.get('altura_m') is not None else ALTURA_CATEGORIA.get(pr.get('categoria'), .2)
        conv = para_lonlat(cfg['ancora'])
        tipo = 'cuia' if modelo.get('tipo') == 'cuia' else 'globo'
        for item in regra.get('postes', []):
            codigo = item.get('jardim') or item.get('ambiente')
            topo = o + solos.get(codigo, .2) + modelo.get('altura_m', 3.5)
            saida.append({'type': 'Feature', 'properties': {
                'tipo': 'poste', 'modelo': tipo, 'altura_m': round(topo, 2), 'braco_m': 0., 'rumo': 0.,
                'predio': pid, 'desenhado': False, **({'luzes': 2, 'alcance_m': modelo.get('alcance_m', .8),
                                                         'rumo': float(item.get('orientacao_graus', 0))} if tipo == 'globo' else {})},
                'geometry': {'type': 'Point', 'coordinates': conv(*item['centro'])}})
    return saida


def limpar_arvores(feicoes):
    """Árvore duplicada (canteiro e foto na mesma copa) ou com o tronco colado num poste,
    banco, abrigo ou carro sai; das duplicadas fica a primeira (canteiros vêm antes)."""
    kx = 111_320 * math.cos(math.radians(-15.99))
    ky = 110_574
    obstaculos = [(f['geometry']['coordinates'], {'poste': 1.3, 'banco': 1.2, 'ponto_onibus': 2.8, 'carro': 2.3,
                                                   'guarita': 3.5}[f['properties']['tipo']])
                  for f in feicoes if f['geometry']['type'] == 'Point'
                  and f['properties']['tipo'] in ('poste', 'banco', 'ponto_onibus', 'carro', 'guarita')]
    grade = {}
    for c, r in obstaculos:
        grade.setdefault((int(c[0] * kx / 10), int(c[1] * ky / 10)), []).append((c, r))
    mantidas, saida = {}, []
    for f in feicoes:
        if f['properties']['tipo'] != 'arvore':
            saida.append(f)
            continue
        x, y = f['geometry']['coordinates']
        gx, gy = int(x * kx / 10), int(y * ky / 10)
        perto = [o for i in (-1, 0, 1) for j in (-1, 0, 1) for o in grade.get((gx + i, gy + j), [])]
        if any(math.hypot((x - c[0]) * kx, (y - c[1]) * ky) < r for c, r in perto):
            continue
        r = f['properties']['raio_m']
        vizinhas = [m for i in (-1, 0, 1) for j in (-1, 0, 1) for m in mantidas.get((gx + i, gy + j), [])]
        if any(math.hypot((x - a) * kx, (y - b) * ky) < max(1.0, .6 * min(r, rb)) for a, b, rb in vizinhas):
            continue
        mantidas.setdefault((gx, gy), []).append((x, y, r))
        saida.append(f)
    return saida


def configurar_pergolados(feicoes, regras):
    por_id={r['osm']:r for r in regras}
    for f in feicoes:
        p=f['properties']
        regra=por_id.get(p.get('id'))
        if p['tipo']=='pergola_solar' and regra:
            p.update({k:v for k,v in regra.items() if k in ('nome','modelo','altura_m','fileiras','modulos_por_fileira',
                                                          'inclinacao_graus','profundidade_relativa','espessura_cobertura_m')})


def revisar_passeios_locais(documento, configuracao, revisao_id=None):
    """Substitui somente calçadas de áreas aprovadas, preservando o restante do mapa.

    As linhas continuam em campus_caminhos.json. A revisão também roda no fim da
    geração completa, para o avental automático não recriar ligações descartadas.
    """
    from shapely.affinity import affine_transform
    from shapely.geometry import shape, mapping, Polygon, LineString
    from shapely.ops import unary_union

    revisoes = [r for r in configuracao.get('revisoes_locais_passeios', [])
                if r.get('aprovada') and (revisao_id is None or r['id'] == revisao_id)]
    if revisao_id and not revisoes:
        raise ValueError(f'Revisão de passeios não encontrada: {revisao_id}')
    if not revisoes:
        return documento
    lon0, lat0 = -48.0445, -15.9903
    kx, ky = 111320 * math.cos(math.radians(lat0)), 110574
    para_m = lambda g: affine_transform(g, [kx, 0, 0, -ky, -lon0*kx, lat0*ky])
    para_ll = lambda g: affine_transform(g, [1/kx, 0, 0, -1/ky, lon0, lat0])
    campus = json.loads((RAIZ/'frontend/public/assets/data/campus.geojson').read_text(encoding='utf-8'))
    predios = unary_union([para_m(shape(f['geometry'])).buffer(0) for f in campus['features']
                          if f['properties'].get('tipo') == 'predio'])
    caminhos = {c['nome']: c for c in configuracao['caminhos']}
    resultado = {**documento, 'features': list(documento['features'])}

    def partes(g):
        if g.geom_type == 'Polygon':
            poligonos = [g] if g.area > .05 else []
        else:
            poligonos = [p for p in getattr(g, 'geoms', []) if p.geom_type == 'Polygon' and p.area > .05]
        # Interseções tangentes podem gerar vértices repetidos ao voltar para lon/lat.
        # Um milímetro remove esses resíduos numéricos sem mudar o desenho do piso.
        return [p.simplify(.001, preserve_topology=True) for p in poligonos]

    for revisao in revisoes:
        area_revisao = unary_union([para_m(Polygon(p)) for p in revisao['poligonos']])
        # Uma área de revisão pode encostar em um passeio já aprovado (por exemplo,
        # junto ao RU). Preservar integralmente essas outras linhas e sua folga raster.
        preservados = unary_union([para_m(LineString(c['linha'])).buffer(c['largura']/2 + .75)
                                   for n, c in caminhos.items() if n not in revisao['caminhos']])
        zona = area_revisao.difference(preservados)
        faixas = [para_m(LineString(caminhos[n]['linha'])).buffer(caminhos[n]['largura']/2,
                    cap_style=2, join_style=2) for n in revisao['caminhos']]
        pavimentos = [para_m(Polygon(p['poligono'], p.get('furos', [])))
                      for p in revisao.get('pavimentos', [])]
        novos = unary_union(faixas + pavimentos).intersection(area_revisao).difference(predios)
        # Concordâncias entre piso e curva: arredondar só as quinas internas
        # indicadas, sem deformar as retas nem o contorno inteiro da praça.
        for acabamento in revisao.get('arredondamentos', []):
            raio = acabamento['raio_m']
            regiao = para_m(Polygon(acabamento['poligono']))
            concordancia = novos.buffer(raio, quad_segs=12).buffer(-raio, quad_segs=12)
            novos = novos.union(concordancia.intersection(regiao)).intersection(area_revisao).difference(predios)
        recortes = unary_union([para_m(Polygon(p)) for p in revisao.get('recortes_piso', [])])
        novos = novos.difference(recortes)
        corte = zona.union(novos)  # A nova faixa encosta nos passeios preservados sem deixar fresta.
        solos = [(s['tipo'], para_m(Polygon(s['poligono'])).difference(predios).difference(novos))
                 for s in revisao.get('coberturas_solo', [])]
        area_solo = unary_union([g for _, g in solos])

        def removido(f):
            for regra in revisao.get('objetos_removidos', []):
                if f['properties'].get('tipo') != regra['tipo']:
                    continue
                if regra.get('id') and f['properties'].get('id') == regra['id']:
                    return True
                if regra.get('poligono') and para_m(Polygon(regra['poligono'])).covers(
                        para_m(shape(f['geometry'])).centroid):
                    return True
            return False

        saida = []
        ids_elementos = {e['id'] for e in revisao.get('elementos', [])}
        for f in resultado['features']:
            tipo = f['properties'].get('tipo')
            if f['properties'].get('id') in ids_elementos:
                continue
            if removido(f):
                continue
            if tipo in {'barro', 'grama', 'mata'} and not area_solo.is_empty:
                g = para_m(shape(f['geometry']))
                if g.intersects(area_solo):
                    saida.extend({**f, 'geometry': mapping(para_ll(p))} for p in partes(g.difference(area_solo)))
                    continue
            if tipo == 'calcada':
                g = para_m(shape(f['geometry']))
                if g.intersects(corte):
                    saida.extend({**f, 'geometry': mapping(para_ll(p))} for p in partes(g.difference(corte)))
                    continue
            elif tipo in {'poste', 'banco'} and f['geometry']['type'] == 'Point':
                p = para_m(shape(f['geometry']))
                if zona.contains(p) and not novos.buffer(2).covers(p):
                    continue  # Mobiliário gerado junto aos passeios que deixaram de existir.
            saida.append(f)
        saida.extend({'type': 'Feature', 'properties': {'tipo': 'calcada', 'revisao': revisao['id']},
                      'geometry': mapping(para_ll(p))} for p in partes(novos))
        saida.extend({'type': 'Feature', 'properties': {'tipo': tipo, 'revisao': revisao['id']},
                      'geometry': mapping(para_ll(p))} for tipo, solo in solos for p in partes(solo))
        saida.extend({'type': 'Feature',
                      'properties': {k: v for k, v in e.items() if k != 'ponto'} | {'revisao': revisao['id']},
                      'geometry': {'type': 'Point', 'coordinates': e['ponto']}}
                     for e in revisao.get('elementos', []))
        resultado['features'] = saida
    # Ao converter recortes tangentes para lon/lat, a precisão de ponto flutuante
    # pode encostar um furo na borda. Reparar somente os polígonos desta revisão.
    ids_revisoes = {r['id'] for r in revisoes}
    limpos = []
    for f in resultado['features']:
        if f['properties'].get('revisao') in ids_revisoes and f['geometry']['type'] == 'Polygon':
            g = shape(f['geometry'])
            if not g.is_valid:
                corrigido = g.buffer(0)
                poligonos = [corrigido] if corrigido.geom_type == 'Polygon' else getattr(corrigido, 'geoms', [])
                limpos.extend({**f, 'geometry': mapping(p)} for p in poligonos
                              if p.geom_type == 'Polygon' and not p.is_empty)
                continue
        limpos.append(f)
    resultado['features'] = limpos
    return resultado


def gerar(osm, poligonal, base_satelite=None, conferencia=None):
    if __package__:
        from .campus_osm import objetos_removidos
    else:
        from campus_osm import objetos_removidos
    removidos = objetos_removidos()
    nos = {e['id']: (e['lon'], e['lat']) for e in osm['elements'] if e['type'] == 'node'}
    lote = [tuple(p) for p in poligonal['coordinates']]
    folga = .0015
    q = Quadro(min(p[0] for p in lote) - folga, min(p[1] for p in lote) - folga,
               max(p[0] for p in lote) + folga, max(p[1] for p in lote) + folga)
    dentro_q = lambda pts: any(q.lon0 <= p[0] and p[1] <= q.lat0 for p in pts)

    m_lote, m_via, m_estac, m_calcada, m_predio, m_praca, m_brita = (q.vazio() for _ in range(7))
    manual = RAIZ / 'config/campus_estacionamentos.json'
    cfg_estac = json.loads(manual.read_text(encoding='utf-8')) if manual.exists() else {}
    # Rotatórias medidas no satélite: centro, raio externo do anel e raio da ilha (o anel do OSM
    # ficava deslocado e com a ilha maior). O anel do OSM a até 15 m do centro medido é ignorado.
    rotatorias_cfg = [(q.m(*r['centro']), r) for r in cfg_estac.get('rotatorias', [])]

    def rotatoria_medida(pts_ll):
        if not rotatorias_cfg:
            return False
        mx = sum(q.m(*p)[0] for p in pts_ll) / len(pts_ll)
        my = sum(q.m(*p)[1] for p in pts_ll) / len(pts_ll)
        return any(math.hypot(mx - c[0], my - c[1]) < 15 for c, _ in rotatorias_cfg)
    def ligar_a_rotatoria(pts_ll):
        # Braço que terminava no anel do OSM (ignorado): a ponta vai até o centro da rotatória
        # medida, senão sobra grama entre o braço e o anel (a ilha cobre o centro).
        if not rotatorias_cfg:
            return pts_ll
        pts_ll = list(pts_ll)
        for i in (0, -1):
            x, y = q.m(*pts_ll[i])
            for (cx, cy), r in rotatorias_cfg:
                if math.hypot(x - cx, y - cy) < r['raio_externo_m'] + 8:
                    c = q.ll(cx, cy)
                    if i == 0: pts_ll.insert(0, c)
                    else: pts_ll.append(c)
                    break
        return pts_ll
    # Vias do OSM que no local são de brita (sem asfalto nem faixa pintada).
    vias_brita = set(cfg_estac.get('vias_brita', []))
    cv2.fillPoly(m_lote, [q.px(lote)], 1)
    vias, travessias, geradores = [], [], []
    feicoes = []

    def ponto(tipo, x, y, **props):
        feicoes.append({'type': 'Feature', 'properties': {'tipo': tipo, **props},
                        'geometry': {'type': 'Point', 'coordinates': q.ll(x, y)}})

    for e in osm['elements']:
        if f"osm-{e['type'][0]}{e['id']}" in removidos:
            continue
        t = e.get('tags', {})
        if e['type'] == 'node':
            if t.get('highway') == 'crossing':
                travessias.append(q.m(e['lon'], e['lat']))
            continue
        if e['type'] != 'way':
            continue
        pts = [nos[n] for n in e.get('nodes', []) if n in nos]
        if len(pts) < 2 or not dentro_q(pts):
            continue
        fechado = pts[0] == pts[-1] and len(pts) >= 4
        hw = t.get('highway')
        if 'building' in t and fechado:
            cv2.fillPoly(m_predio, [q.px(pts)], 1)
        elif t.get('amenity') == 'parking' and fechado:
            cv2.fillPoly(m_estac, [q.px(pts)], 1)
        elif t.get('leisure') in ('park', 'garden') and fechado:
            cv2.fillPoly(m_praca, [q.px(pts)], 1)
        elif hw in CALCADA:
            faixa_px(q, m_calcada, pts, CALCADA[hw])
        elif hw == 'service' and t.get('service') == 'parking_aisle':
            continue  # corredores ficam dentro dos pátios desenhados, que já são asfalto
        elif hw in LARGURAS and t.get('junction') == 'roundabout' and rotatoria_medida(pts):
            continue  # rotatória medida no satélite (config "rotatorias"): desenhada abaixo
        elif hw in LARGURAS and e['id'] in vias_brita:
            faixa_px(q, m_brita, pts, LARGURAS[hw])
        elif hw in LARGURAS:
            pts = ligar_a_rotatoria(pts)
            largura = float(t['width']) if str(t.get('width', '')).replace('.', '', 1).isdigit() else LARGURAS[hw]
            faixa_px(q, m_via, pts, largura)
            mpts = [q.m(*p) for p in pts]
            vias.append({'pts': mpts, 'largura': largura, 'mao_dupla': t.get('oneway') != 'yes',
                         'rotatoria': t.get('junction') == 'roundabout', 'tipo': hw})
        elif t.get('power') == 'generator' and fechado:
            geradores.append((e['id'],pts))

    # Prédios: o campus.geojson já junta os multipolígonos do OSM (a UED é uma relação),
    # e os exteriores modelados cobrem pórticos, rampas e pátios fora do contorno do OSM.
    for nome in ('campus.geojson', 'exteriores.geojson'):
        caminho = RAIZ / 'frontend/public/assets/data' / nome
        if not caminho.exists():
            continue
        for f in json.loads(caminho.read_text(encoding='utf-8'))['features']:
            pr = f['properties']
            if pr.get('tipo') in ('predio', 'exterior') and f['geometry']['type'] == 'Polygon':
                cv2.fillPoly(m_predio, [q.px(f['geometry']['coordinates'][0])], 1)
    # Laje do térreo dos mapas internos: cobre pátios e jardins internos (já paisagísticos).
    for nome in ('uac.geojson', 'ued.geojson'):
        caminho = RAIZ / 'frontend/public/assets/data' / nome
        if caminho.exists():
            for f in json.loads(caminho.read_text(encoding='utf-8'))['features']:
                if f['properties'].get('tipo') == 'piso' and f['properties'].get('andar') == 0:
                    cv2.fillPoly(m_predio, [q.px(f['geometry']['coordinates'][0])], 1)
    # Pergolado solar só no chão: no OSM os painéis do telhado (UAC e outros) também são
    # "generator", e virariam uma placa a 3,5 m dentro do prédio. Telhado já está no exterior.
    for id_osm,pts in geradores:
        m = q.vazio()
        cv2.fillPoly(m, [q.px(pts)], 1)
        total = int(m.sum())
        if total and (m & m_predio).sum() / total < .3:
            feicoes.append({'type': 'Feature', 'properties': {'tipo': 'pergola_solar','id':f'osm-w{id_osm}'},
                            'geometry': {'type': 'Polygon', 'coordinates': [[[round(a, 7), round(b, 7)] for a, b in pts]]}})
    # Calçada de 2,5 m em volta dos prédios do campus (os do lote e vizinhos).
    perto = cv2.dilate(m_lote, np.ones((int(60 / RES),) * 2, np.uint8))
    avental = cv2.dilate(m_predio, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (int(5 / RES) | 1,) * 2))
    m_calcada |= (avental & (1 - m_predio) & perto)
    m_asfalto = m_via | m_estac
    m_calcada &= (1 - m_asfalto) & (1 - m_predio)

    # Estacionamentos digitalizados (config/campus_estacionamentos.json): mandam nas vagas.
    m_vagas_area = q.vazio()
    areas_manuais = cfg_estac.get('areas', [])
    if areas_manuais:
        for area in areas_manuais:
            alvo = m_brita if area.get('piso') == 'brita' else m_vagas_area
            if 'poligono' in area:
                pol = area['poligono']
                if area.get('raio_cantos_m'):
                    pol = cantos_arredondados(q, pol, area['raio_cantos_m'])
                cv2.fillPoly(alvo, [q.px(pol)], 1)
            else:
                faixa_px(q, alvo, area['linha'], area['largura'])
        # Os pátios desenhados substituem os do OSM (contornos antigos e desalinhados com a foto).
        m_estac = m_vagas_area.copy()
    for (cx, cy), r in rotatorias_cfg:
        cv2.circle(m_via, (int(round(cx / RES)), int(round(cy / RES))), int(round(r['raio_externo_m'] / RES)), 1, -1)
    # Recuos de embarque/desembarque ampliam a pista, sem produzir vagas ou carros.
    for baia in cfg_estac.get('baias', []) + cfg_estac.get('faixas_viarias', []):
        recuo = q.vazio()
        cv2.fillPoly(recuo, [q.px(baia['poligono'])], 1)
        m_via |= recuo & (1 - m_predio)
    m_estac &= (1 - m_predio)
    m_asfalto = (m_via | m_estac) & (1 - m_brita)
    # Meio-fio curvo nos pátios com 'raio_cantos_m': as vias de serviço do OSM que correm por
    # dentro e pela borda do pátio somavam quinas vivas e degraus ao contorno. Perto do pátio, o
    # asfalto é fechado e aberto com um disco de até 2,5 m (menos que meia pista de 5,5 m, para
    # não apagar via) e as quinas viram curvas; longe dele, nada muda.
    for area in cfg_estac.get('areas', []):
        r = min(2.5, area.get('raio_cantos_m', 0))
        if not area.get('poligono') or r <= 0:
            continue
        zona = q.vazio()
        cv2.fillPoly(zona, [q.px(area['poligono'])], 1)
        zona = cv2.dilate(zona, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (int(16 / RES) | 1,) * 2))
        disco = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (int(2 * r / RES) | 1,) * 2)
        liso = cv2.morphologyEx(cv2.morphologyEx(m_asfalto, cv2.MORPH_CLOSE, disco), cv2.MORPH_OPEN, disco)
        liso &= (1 - m_predio) & (1 - m_brita)
        m_asfalto = np.where(zona.astype(bool), liso, m_asfalto).astype(m_asfalto.dtype)
    m_brita &= (1 - m_predio)
    m_calcada &= (1 - m_asfalto) & (1 - m_brita)
    rgb = mosaico_satelite(q, base_satelite) if base_satelite else None
    # Caminhos de concreto: traçados em linha reta sobre o satélite (config/campus_caminhos.json).
    # A detecção automática foi descartada: dava manchas recortadas onde o caminho é reto.
    manual = RAIZ / 'config/campus_caminhos.json'
    desativado = q.vazio()
    grama_manual = q.vazio()
    sob_cobertura = q.vazio()
    travessias_manuais = []
    objetos_descartados = []
    if manual.exists():
        cfg_caminhos = json.loads(manual.read_text(encoding='utf-8'))
        configurar_pergolados(feicoes,cfg_caminhos.get('pergolados_solares',[]))
        objetos_descartados = cfg_caminhos.get('objetos_descartados', [])
        travessias_manuais = cfg_caminhos.get('travessias', [])
        for area in cfg_caminhos.get('areas_desativadas', []):
            cv2.fillPoly(desativado, [q.px(area['poligono'])], 1)
        # Descartar a rede antiga antes de aplicar somente os passeios confirmados.
        m_calcada &= (1 - desativado)
        m_asfalto &= (1 - desativado)
        jardins = list(cfg_caminhos.get('areas_gramadas', []))
        jardins += [d for area in areas_manuais for d in area.get('divisoes_gramadas', [])]
        for area in jardins:
            cv2.fillPoly(grama_manual, [q.px(area['poligono'])], 1)
            if area.get('meio_fio'):
                aneis = [area['poligono'] + [area['poligono'][0]]]
                feicoes.append({'type': 'Feature', 'properties': {'tipo': 'canteiro', 'nome': area['nome'],
                                                               'altura_m': area.get('altura_m', .18)},
                                'geometry': {'type': 'Polygon', 'coordinates': aneis}})
        grama_manual &= (1 - m_predio)
        m_calcada &= (1 - grama_manual)
        m_asfalto &= (1 - grama_manual)
        m_brita &= (1 - grama_manual)
        concreto_manual = q.vazio()
        for c in cfg_caminhos['caminhos']:
            faixa_px(q, concreto_manual, c['linha'], c['largura'])
        ilhas_concreto = q.vazio()
        for area in cfg_caminhos.get('areas_cimentadas', []):
            if area.get('recorta_asfalto'):
                # Ilha de concreto no meio da pista (ex.: entre as saídas da rotatória).
                cv2.fillPoly(ilhas_concreto, [q.px(area['poligono'])], 1)
                continue
            alvo = sob_cobertura if area.get('sob_cobertura') else concreto_manual
            cv2.fillPoly(alvo, [q.px(area['poligono'])], 1)
        # Os passeios e patamares de concreto recortam a brita, sem degraus sobrepostos.
        concreto_manual &= (1 - m_predio) & (1 - m_asfalto) & (1 - grama_manual)
        concreto_manual |= sob_cobertura & (1 - m_asfalto)
        m_brita &= (1 - concreto_manual)
        m_calcada |= concreto_manual
        m_calcada &= (1 - m_asfalto)
        m_asfalto &= (1 - ilhas_concreto)
        # O contorno do asfalto é aberto/fechado em poligonos(): a ponta fina de pista em volta
        # da ilha some e o furo cresce. O concreto cobre essa folga (90 cm).
        m_calcada |= cv2.dilate(ilhas_concreto, np.ones((7, 7), np.uint8)) & (1 - m_predio)  # por cima do asfalto
    m_calcada &= (1 - m_predio) | sob_cobertura

    # Vagas: pátios com fileiras medidas e faixas ao longo de linha. Nada é adivinhado.
    piso_carros = (m_asfalto | m_brita) & (1 - m_calcada) & (1 - m_predio)

    def carro_cabe(cx, cy, ux, uy):
        # Mesma carroceria de 1,75 × 4,30 m desenhada por chao3d.js.
        nx, ny = -uy, ux
        pontos = np.array([[(cx + u * ux + v * nx) / RES, (cy + u * uy + v * ny) / RES]
                           for u, v in [(-.875, -2.15), (.875, -2.15), (.875, 2.15), (-.875, 2.15)]], dtype=np.int32)
        x0, y0 = pontos.min(axis=0)
        x1, y1 = pontos.max(axis=0) + 1
        if x0 < 0 or y0 < 0 or x1 > q.w or y1 > q.h:
            return False
        mascara = np.zeros((y1 - y0, x1 - x0), np.uint8)
        cv2.fillPoly(mascara, [pontos - [x0, y0]], 1)
        return bool(np.all(piso_carros[y0:y1, x0:x1][mascara != 0]))

    marcas = vagas_medidas(q, [ar for ar in areas_manuais if ar.get('fileiras') or ar.get('canteiros')], rgb, feicoes)
    marcas += vagas_em_linha(q, [ar for ar in areas_manuais if 'linha' in ar], rgb, feicoes, carro_cabe=carro_cabe)

    # Faixa central tracejada nas vias de mão dupla; faixa de pedestre nos cruzamentos.
    for via in vias:
        if via['rotatoria'] or via['largura'] < 5.5 or via['tipo'] == 'service':
            continue
        cor = 'amarela' if via['mao_dupla'] else 'branca'
        if not via['mao_dupla'] and via['largura'] < 7:
            continue
        resto = 0.
        for (ax, ay), (bx, by) in zip(via['pts'], via['pts'][1:]):
            d = math.hypot(bx - ax, by - ay)
            if d < .1:
                continue
            ux, uy = (bx - ax) / d, (by - ay) / d
            s = resto
            while s + 3 <= d:
                marcas.append((cor, retangulo_ll(q, ax + ux * (s + 1.5), ay + uy * (s + 1.5), ux, uy, 3, .14)))
                s += 7
            resto = max(0., s - d)
    for tx, ty in travessias:
        melhor = None
        for via in vias:
            for (ax, ay), (bx, by) in zip(via['pts'], via['pts'][1:]):
                d = math.hypot(bx - ax, by - ay)
                if d < .1:
                    continue
                t = max(0, min(1, ((tx - ax) * (bx - ax) + (ty - ay) * (by - ay)) / d / d))
                dist = math.hypot(ax + t * (bx - ax) - tx, ay + t * (by - ay) - ty)
                if melhor is None or dist < melhor[0]:
                    melhor = (dist, (bx - ax) / d, (by - ay) / d, via['largura'])
        if melhor and melhor[0] < 3:
            _, ux, uy, larg = melhor
            nx, ny = -uy, ux
            i = -larg / 2 + .5
            while i <= larg / 2 - .4:
                marcas.append(('branca', retangulo_ll(q, tx + nx * i, ty + ny * i, nx, ny, .5, 3.0)))
                i += 1.0

    # Verdes da foto: gramado e mata só dentro do lote (e na faixa vizinha).
    m_grama, m_mata = q.vazio(), q.vazio()
    copas = []
    m_barro = q.vazio()
    if rgb is not None:
        ocupado = m_asfalto | m_brita | m_calcada | cv2.dilate(m_predio, np.ones((int(4 / RES),) * 2, np.uint8))
        g, mt = verdes(rgb)
        m_grama = g & perto & (1 - ocupado)
        m_mata = mt & perto & (1 - ocupado) & (1 - m_grama)
        m_barro = barro(rgb) & perto & (1 - ocupado) & (1 - m_grama) & (1 - m_mata)
        livre = (perto & (1 - ocupado)).astype(bool)
        copas = arvores(q, rgb, livre, m_asfalto)
        if conferencia:
            Path(conferencia).mkdir(parents=True, exist_ok=True)
            Image.fromarray(rgb).save(Path(conferencia, 'satelite_local.jpg'), quality=80)
    else:
        ocupado = m_asfalto | m_brita | m_calcada | cv2.dilate(m_predio, np.ones((int(4 / RES),) * 2, np.uint8))
    m_grama |= m_praca & (1 - ocupado)
    m_grama |= grama_manual
    m_mata &= (1 - grama_manual)
    m_barro &= (1 - grama_manual)

    camadas = [('lote', m_lote, 50), ('barro', m_barro, 60), ('mata', m_mata, 300), ('grama', m_grama, 40),
               ('brita', m_brita, 4),
               ('asfalto', m_asfalto, 4), ('calcada', m_calcada, 2)]
    # Furos pequenos no asfalto e na calçada viram piso: no 3D parecem buracos.
    furos = {'asfalto': 300.0, 'calcada': 25.0}
    for tipo, limite in furos.items():
        mask = dict((t, m) for t, m, _ in camadas)[tipo]
        cont, hier = cv2.findContours(mask.astype(np.uint8), cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE)
        if hier is not None:
            for i, c in enumerate(cont):
                if hier[0][i][3] != -1 and cv2.contourArea(c) * RES * RES < limite:
                    # Furo que é jardim desenhado à mão (ilha gramada no meio da pista) fica.
                    furo = np.zeros_like(mask, dtype=np.uint8)
                    cv2.drawContours(furo, [c], -1, 1, -1)
                    if 'grama_manual' in locals() and (furo & grama_manual).sum() > .5 * furo.sum():
                        continue
                    cv2.drawContours(mask, [c], -1, 1, -1)
    for tipo, mask, area_min in camadas:
        for aneis in poligonos(q, mask, area_min, tamanho_furo=(20.0 if tipo in furos else None)):  # furos já tratados acima
            feicoes.append({'type': 'Feature', 'properties': {'tipo': tipo},
                            'geometry': {'type': 'Polygon', 'coordinates': aneis}})
    for cor, aneis in marcas:
        feicoes.append({'type': 'Feature', 'properties': {'tipo': 'marca', 'cor': cor},
                        'geometry': {'type': 'Polygon', 'coordinates': aneis}})
    if travessias_manuais:
        from shapely.geometry import shape, mapping
        from shapely.ops import unary_union
        pista = unary_union([shape(f['geometry']) for f in feicoes if f['properties']['tipo'] == 'asfalto'])
        for f in faixas_de_pedestres(q, travessias_manuais):
            pintura = shape(f['geometry']).intersection(pista)
            partes = [pintura] if pintura.geom_type == 'Polygon' else getattr(pintura, 'geoms', [])
            feicoes.extend({**f, 'geometry': mapping(g)} for g in partes if not g.is_empty and g.geom_type == 'Polygon')
    for x, y, raio in copas:
        ponto('arvore', x, y, raio_m=round(raio, 2))
    # Entradas do campus (config/campus_estacionamentos.json, "entradas").
    for ent in cfg_estac.get('entradas', []):
        x, y = q.m(*ent['ponto'])
        ponto('guarita', x, y, rumo_via=ent['rumo_via'], largura_via=ent.get('largura_via', 6.0),
              lado_cabine=ent.get('lado_cabine', -1), afastamento_cabine_m=ent.get('afastamento_cabine_m'))
    # Rotatórias: jardim no centro (grama com meio-fio e arbustos), como na entrada norte.
    # As medidas no satélite (config "rotatorias") usam o centro e o raio da ilha medidos.
    centros = []
    for via in vias:
        if not via['rotatoria'] or len(via['pts']) < 5:
            continue
        pts = via['pts'][:-1] if via['pts'][0] == via['pts'][-1] else via['pts']
        cx, cy = sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)
        centros.append((cx, cy, sum(math.hypot(p[0] - cx, p[1] - cy) for p in pts) / len(pts) - via['largura'] / 2 - .3))
    centros += [(c[0], c[1], r['raio_ilha_m']) for c, r in rotatorias_cfg]
    for cx, cy, r in centros:
        if r < 1.5:
            continue
        anel = [q.ll(cx + r * math.cos(k * math.tau / 32), cy + r * math.sin(k * math.tau / 32)) for k in range(32)]
        feicoes.append({'type': 'Feature', 'properties': {'tipo': 'canteiro'},
                        'geometry': {'type': 'Polygon', 'coordinates': [anel + [anel[0]]]}})
        ponto('arvore', cx, cy, raio_m=round(min(2.5, r * .35), 2))
        for k in range(6):
            a = k * math.tau / 6 + .3
            ponto('arvore', cx + r * .62 * math.cos(a), cy + r * .62 * math.sin(a), raio_m=round(min(1.0, r * .18), 2))

    # Mobiliário do OSM e postes a cada 25 m na beira das vias do campus.
    for e in osm['elements']:
        t = e.get('tags', {})
        if e['type'] != 'node':
            continue
        x, y = q.m(e['lon'], e['lat'])
        # A guarita e os pontos de ônibus ficam na entrada, às vezes além da grade de trabalho.
        if math.hypot(x - q.w * RES / 2, y - q.h * RES / 2) > max(q.w, q.h) * RES:
            continue
        if t.get('barrier') == 'lift_gate':
            continue  # a cancela do OSM perto daqui é de outro terreno; a entrada vem da configuração
        elif t.get('highway') == 'bus_stop':
            ponto('ponto_onibus', x, y)
    # Iluminação: postes de via, de estacionamento e de caminho (ver postes_do_campus).
    livre = lambda x, y: (0 <= int(x / RES) < q.w and 0 <= int(y / RES) < q.h and perto[int(y / RES), int(x / RES)]
                          and not m_asfalto[int(y / RES), int(x / RES)] and not m_predio[int(y / RES), int(x / RES)]
                          and not m_brita[int(y / RES), int(x / RES)])
    caminhos_cfg = json.loads((RAIZ / 'config/campus_caminhos.json').read_text(encoding='utf-8'))['caminhos'] \
        if (RAIZ / 'config/campus_caminhos.json').exists() else []
    for x, y, props in postes_do_campus(q, vias, areas_manuais, caminhos_cfg, livre):
        ponto('poste', x, y, **props)
    feicoes.extend(luminarias_dos_patios())
    # Bancos nas praças do OSM, recuados das bordas.
    for e in osm['elements']:
        t = e.get('tags', {})
        if e['type'] == 'way' and t.get('leisure') == 'park':
            pts = [q.m(*nos[n]) for n in e.get('nodes', []) if n in nos][:-1]
            if len(pts) < 3:
                continue
            cx, cy = sum(p[0] for p in pts) / len(pts), sum(p[1] for p in pts) / len(pts)
            for x, y in pts:
                dx, dy = cx - x, cy - y
                d = math.hypot(dx, dy) or 1
                if d > 5:
                    ponto('banco', x + dx / d * 2.5, y + dy / d * 2.5, rumo=round(math.degrees(math.atan2(-dy, dx)), 1))

    # Alambrado em volta das quadras (vídeos 2 e 3: tela alta com refletores nos cantos).
    for e in osm['elements']:
        t = e.get('tags', {})
        if e['type'] == 'way' and t.get('leisure') == 'pitch':
            anel = [nos[n] for n in e.get('nodes', []) if n in nos]
            if len(anel) >= 4 and anel[0] == anel[-1]:
                feicoes.append({'type': 'Feature', 'properties': {'tipo': 'alambrado', 'altura_m': 4.0},
                                'geometry': {'type': 'LineString', 'coordinates': [[round(a, 7), round(b, 7)] for a, b in anel]}})
    # Detalhes vistos nos vídeos (config/campus_detalhes.json): mesas, totens, placas, bancos.
    detalhes = RAIZ / 'config/campus_detalhes.json'
    if detalhes.exists():
        for it in json.loads(detalhes.read_text(encoding='utf-8')).get('itens', []):
            x, y = q.m(*it['ponto'])
            ponto(it['tipo'], x, y, **{k: v for k, v in it.items() if k not in ('tipo', 'ponto')})

    def objeto_descartado(f):
        if f['geometry']['type'] != 'Point':
            return False
        tipo = f['properties']['tipo']
        posicao = q.m(*f['geometry']['coordinates'])
        for objeto in objetos_descartados:
            if (tipo == objeto['tipo'] and
                    math.dist(posicao, q.m(*objeto['centro'])) <= objeto.get('raio_m', 1)):
                return True
        if tipo not in ('poste', 'banco'):
            return False
        c, r = q.px([f['geometry']['coordinates']])[0]
        return (0 <= c < q.w and 0 <= r < q.h and desativado[r, c]
                and not m_calcada[r, c] and not grama_manual[r, c])

    feicoes = limpar_arvores([f for f in feicoes if not objeto_descartado(f)])
    documento = {'type': 'FeatureCollection', 'properties': {
        'fonte': 'scripts/campus_chao.py: lote oficial (CONPLAN 2023), vias e mobiliário do OpenStreetMap, '
                 'verdes e árvores da foto de satélite',
        'atribuicao': '© colaboradores do OpenStreetMap; verdes derivados de imagem © Esri, Maxar, Earthstar Geographics',
        'aviso': 'Larguras das vias por tipo; pátios e vagas desenhados sobre o satélite; aproximado, não é levantamento.'},
        'features': feicoes}
    if __package__:
        from .campus_obras import aplicar_obras
    else:
        from campus_obras import aplicar_obras
    return aplicar_obras(revisar_passeios_locais(documento, cfg_caminhos if manual.exists() else {}))


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--saida', default=str(RAIZ / 'frontend/public/assets/data/chao.geojson'))
    ap.add_argument('--osm', help='JSON da API do OSM já baixado (map.json); sem ele, baixa o recorte do campus')
    ap.add_argument('--mosaicos', default='http://127.0.0.1:8000/tiles/sat/{z}/{x}/{y}.jpg',
                    help='URL dos mosaicos de satélite ({z}/{x}/{y}); "" para não usar a foto')
    ap.add_argument('--conferencia', help='pasta para salvar a foto reamostrada')
    ap.add_argument('--revisao-local', help='aplica só uma revisão aprovada ao GeoJSON existente, sem baixar mosaicos')
    args = ap.parse_args()
    if args.revisao_local:
        caminho = Path(args.saida)
        cfg = json.loads((RAIZ/'config/campus_caminhos.json').read_text(encoding='utf-8'))
        geo = revisar_passeios_locais(json.loads(caminho.read_text(encoding='utf-8')), cfg, args.revisao_local)
        if __package__:
            from .campus_obras import aplicar_obras
        else:
            from campus_obras import aplicar_obras
        geo = aplicar_obras(geo)
        caminho.write_text(json.dumps(geo, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
        print(f'Revisão aplicada: {args.revisao_local}; {len(geo["features"])} feições.')
        return
    poligonal = json.loads((RAIZ / 'config/campus_poligonal.json').read_text(encoding='utf-8'))
    if args.osm:
        osm = json.loads(Path(args.osm).read_text(encoding='utf-8'))
    else:
        if __package__:
            from .campus_osm import baixar
        else:
            from campus_osm import baixar
        osm = baixar()
    geo = gerar(osm, poligonal, args.mosaicos or None, args.conferencia)
    Path(args.saida).write_text(json.dumps(geo, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    cont = {}
    for f in geo['features']:
        cont[f['properties']['tipo']] = cont.get(f['properties']['tipo'], 0) + 1
    print(cont)


if __name__ == '__main__':
    main()
