"""Chão do campus em 3D: lote, gramados, ruas na largura real, vagas, calçadas e árvores.

Uso:
    python -m scripts.campus_chao [--saida frontend/assets/data/chao.geojson] [--osm map.json]
                                  [--mosaicos URL] [--conferencia pasta]

Fontes:
- Lote do campus: poligonal oficial (config/campus_poligonal.json, CONPLAN 2023).
- Ruas, calçadas, estacionamentos, faixas de pedestre, guarita, pontos de ônibus,
  pergolados solares e praças: OpenStreetMap. Cada via vira polígono na largura do
  tipo (LARGURAS), em metros; vagas de 2,5 × 5 m ladeiam os corredores dentro dos
  estacionamentos.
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
PARKING_AISLE = 6.0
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


def vagas(q, m_estac, m_via, corredores, feicoes, rgb=None):
    """Vagas onde os carros estacionam de fato, lidas da foto (zoom 19).

    Por pátio: os pixels de carro (escuros, coloridos ou brancos sobre o asfalto cinza)
    projetados na normal das fileiras formam picos; o ângulo que deixa o perfil mais
    "listrado" é o das fileiras, e cada pico é uma fileira. Ao longo dela, as vagas de
    2,5 m ficam onde há carro (falhas curtas preenchidas) e o carro 3D só onde há carro.
    Sem foto, não há vagas: os pátios ficam só asfaltados.
    """
    marcas = []
    if rgb is None:
        return marcas
    so_via = m_via.astype(bool)
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)
    carro_px = ((hsv[..., 2] < 80) | (hsv[..., 1] > 75) | (hsv[..., 2] > 205)).astype(np.uint8)
    regioes = m_estac
    n, rot, stats, _ = cv2.connectedComponentsWithStats(regioes, 8)
    BIN = .5
    for i in range(1, n):
        if stats[i, cv2.CC_STAT_AREA] * RES * RES < 150:
            continue
        regiao = (rot == i)
        ys, xs = np.nonzero(regiao & carro_px.astype(bool) & ~so_via)
        if len(xs) < 400:
            continue
        px = xs * RES
        py = ys * RES
        melhor = (-1, 0)
        for g in range(0, 180):
            a = math.radians(g)
            v = px * math.cos(a) + py * math.sin(a)
            h, _ = np.histogram(v, bins=np.arange(v.min(), v.max() + BIN, BIN))
            h = np.convolve(h, np.ones(3) / 3, 'same')
            nota = float((h ** 2).sum()) / max(1., float(h.sum())) ** 2 * len(h)
            if nota > melhor[0]:
                melhor = (nota, a)
        a = melhor[1]
        nx, ny = math.cos(a), math.sin(a)          # normal das fileiras
        ux, uy = -ny, nx                           # ao longo da fileira
        v = px * nx + py * ny
        u = px * ux + py * uy
        bordas = np.arange(v.min() - 1, v.max() + 1 + BIN, BIN)
        h, _ = np.histogram(v, bins=bordas)
        h = np.convolve(h, np.ones(5) / 5, 'same')
        picos = []
        for k in np.argsort(-h):
            if h[k] < h.max() * .15:
                break
            vc = bordas[k] + BIN / 2
            if all(abs(vc - p) >= 4.6 for p in picos):
                picos.append(vc)
        for vc in picos:
            faixa = np.abs(v - vc) < 2.0
            if faixa.sum() < 150:
                continue
            uu = u[faixa]
            u0 = float(uu.min())
            nb = int((uu.max() - u0) / VAGA_L) + 1
            cont = np.bincount(((uu - u0) / VAGA_L).astype(int), minlength=nb)
            cheio = cont >= (VAGA_L * 4.0 / RES / RES) * .18     # 18% da vaga com pixel de carro
            ocupada = cheio.copy()
            # Falhas de até 2 vagas entre vagas ocupadas também são vagas (vazias na foto).
            idx = np.nonzero(cheio)[0]
            for k0, k1 in zip(idx, idx[1:]):
                if k1 - k0 <= 3:
                    cheio[k0:k1 + 1] = True
            corridas, inicio = [], None
            for k in range(nb + 1):
                if k < nb and cheio[k]:
                    inicio = k if inicio is None else inicio
                elif inicio is not None:
                    if k - inicio >= 3:
                        corridas.append((inicio, k))
                    inicio = None
            for k0, k1 in corridas:
                for k in range(k0, k1):
                    uc = u0 + (k + .5) * VAGA_L
                    cx, cy = uc * ux + vc * nx, uc * uy + vc * ny
                    j, kk = int(cy / RES), int(cx / RES)
                    if not (0 <= kk < q.w and 0 <= j < q.h) or so_via[j, kk]:
                        continue
                    marcas.append(('branca', retangulo_ll(q, cx - ux * VAGA_L / 2, cy - uy * VAGA_L / 2, nx, ny, VAGA_P, .12)))
                    if ocupada[k]:
                        lon, lat = q.ll(cx, cy)
                        feicoes.append({'type': 'Feature', 'properties': {
                            'tipo': 'carro', 'rumo': round(math.degrees(math.atan2(-ny, nx)), 1),
                            'cor': int(abs(math.sin(lon * 91e3 + lat * 57e3)) * 1000) % 7},
                            'geometry': {'type': 'Point', 'coordinates': [lon, lat]}})
                fim = u0 + k1 * VAGA_L
                marcas.append(('branca', retangulo_ll(q, fim * ux + vc * nx, fim * uy + vc * ny, nx, ny, VAGA_P, .12)))
    return marcas


def gerar(osm, poligonal, base_satelite=None, conferencia=None):
    nos = {e['id']: (e['lon'], e['lat']) for e in osm['elements'] if e['type'] == 'node'}
    lote = [tuple(p) for p in poligonal['coordinates']]
    folga = .0015
    q = Quadro(min(p[0] for p in lote) - folga, min(p[1] for p in lote) - folga,
               max(p[0] for p in lote) + folga, max(p[1] for p in lote) + folga)
    dentro_q = lambda pts: any(q.lon0 <= p[0] and p[1] <= q.lat0 for p in pts)

    m_lote, m_via, m_estac, m_calcada, m_predio, m_praca, m_principal = (q.vazio() for _ in range(7))
    cv2.fillPoly(m_lote, [q.px(lote)], 1)
    vias, corredores, travessias, estacionamentos = [], [], [], []
    feicoes = []

    def ponto(tipo, x, y, **props):
        feicoes.append({'type': 'Feature', 'properties': {'tipo': tipo, **props},
                        'geometry': {'type': 'Point', 'coordinates': q.ll(x, y)}})

    for e in osm['elements']:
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
            estacionamentos.append(pts)
        elif t.get('leisure') in ('park', 'garden') and fechado:
            cv2.fillPoly(m_praca, [q.px(pts)], 1)
        elif hw in CALCADA:
            faixa_px(q, m_calcada, pts, CALCADA[hw])
        elif hw == 'service' and t.get('service') == 'parking_aisle':
            faixa_px(q, m_via, pts, PARKING_AISLE)
            corredores.append([q.m(*p) for p in pts])
        elif hw in LARGURAS:
            largura = float(t['width']) if str(t.get('width', '')).replace('.', '', 1).isdigit() else LARGURAS[hw]
            faixa_px(q, m_via, pts, largura)
            mpts = [q.m(*p) for p in pts]
            if hw != 'service':
                faixa_px(q, m_principal, pts, largura)
            vias.append({'pts': mpts, 'largura': largura, 'mao_dupla': t.get('oneway') != 'yes',
                         'rotatoria': t.get('junction') == 'roundabout', 'tipo': hw})
            # Vias de serviço dentro de estacionamento também são corredores de vagas.
            if hw == 'service':
                corredores.append(mpts)
        elif t.get('power') == 'generator' and fechado:
            feicoes.append({'type': 'Feature', 'properties': {'tipo': 'pergola_solar'},
                            'geometry': {'type': 'Polygon', 'coordinates': [[[round(a, 7), round(b, 7)] for a, b in pts]]}})

    # Prédios: o campus.geojson já junta os multipolígonos do OSM (a UED é uma relação),
    # e os exteriores modelados cobrem pórticos, rampas e pátios fora do contorno do OSM.
    for nome in ('campus.geojson', 'exteriores.geojson'):
        caminho = RAIZ / 'frontend/assets/data' / nome
        if not caminho.exists():
            continue
        for f in json.loads(caminho.read_text(encoding='utf-8'))['features']:
            pr = f['properties']
            if pr.get('tipo') in ('predio', 'exterior') and f['geometry']['type'] == 'Polygon':
                cv2.fillPoly(m_predio, [q.px(f['geometry']['coordinates'][0])], 1)
    # Laje do térreo dos mapas internos: cobre pátios e jardins internos (já paisagísticos).
    for nome in ('uac.geojson', 'ued.geojson'):
        caminho = RAIZ / 'frontend/assets/data' / nome
        if caminho.exists():
            for f in json.loads(caminho.read_text(encoding='utf-8'))['features']:
                if f['properties'].get('tipo') == 'piso' and f['properties'].get('andar') == 0:
                    cv2.fillPoly(m_predio, [q.px(f['geometry']['coordinates'][0])], 1)
    # Calçada de 2,5 m em volta dos prédios do campus (os do lote e vizinhos).
    perto = cv2.dilate(m_lote, np.ones((int(60 / RES),) * 2, np.uint8))
    avental = cv2.dilate(m_predio, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (int(5 / RES) | 1,) * 2))
    m_calcada |= (avental & (1 - m_predio) & perto)
    m_asfalto = m_via | m_estac
    m_calcada &= (1 - m_asfalto) & (1 - m_predio)

    # Estacionamentos digitalizados (config/campus_estacionamentos.json): mandam nas vagas.
    m_vagas_area = q.vazio()
    manual = RAIZ / 'config/campus_estacionamentos.json'
    if manual.exists():
        for area in json.loads(manual.read_text(encoding='utf-8'))['areas']:
            if 'poligono' in area:
                cv2.fillPoly(m_vagas_area, [q.px(area['poligono'])], 1)
            else:
                faixa_px(q, m_vagas_area, area['linha'], area['largura'])
        m_estac |= m_vagas_area
    rgb = mosaico_satelite(q, base_satelite) if base_satelite else None
    if rgb is not None:
        # Pátios de estacionamento que o OSM não desenhou: chão cinza (asfalto ou piso) colado
        # nas vias, fora dos telhados. Carros estacionados entram pelo fechamento morfológico.
        hsv_p = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)
        cinza = ((hsv_p[..., 1] < 45) & (hsv_p[..., 2] > 38)).astype(np.float32)
        cinza = cv2.GaussianBlur(cinza, (int(5 / RES) | 1,) * 2, 0) > .55
        cinza = cv2.morphologyEx(cinza.astype(np.uint8), cv2.MORPH_CLOSE, np.ones((int(4 / RES),) * 2, np.uint8))
        cinza &= (1 - cv2.dilate(m_predio, np.ones((int(3 / RES),) * 2, np.uint8))) & perto
        n, rot, stats, _ = cv2.connectedComponentsWithStats(cinza, 8)
        junto = cv2.dilate(m_via, np.ones((int(3 / RES),) * 2, np.uint8))
        for i in range(1, n):
            if stats[i, cv2.CC_STAT_AREA] * RES * RES < 250:
                continue
            parte = (rot == i).astype(np.uint8)
            if (parte & junto).any():
                m_estac |= parte
        # Carros escuros abrem buracos no cinza: cada pátio é preenchido por dentro.
        contornos, _ = cv2.findContours(m_estac, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        cv2.drawContours(m_estac, contornos, -1, 1, -1)
        m_estac &= (1 - m_predio)
        m_asfalto = m_via | m_estac
        m_calcada &= (1 - m_asfalto)
    # Caminhos de concreto: traçados em linha reta sobre o satélite (config/campus_caminhos.json).
    # A detecção automática foi descartada: dava manchas recortadas onde o caminho é reto.
    manual = RAIZ / 'config/campus_caminhos.json'
    if manual.exists():
        for c in json.loads(manual.read_text(encoding='utf-8'))['caminhos']:
            faixa_px(q, m_calcada, c['linha'], c['largura'])
        m_calcada &= (1 - m_asfalto)
    m_calcada &= (1 - m_predio)

    marcas = vagas(q, m_vagas_area if m_vagas_area.any() else m_estac, m_principal, corredores, feicoes, rgb)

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
        ocupado = m_asfalto | m_calcada | cv2.dilate(m_predio, np.ones((int(4 / RES),) * 2, np.uint8))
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
        ocupado = m_asfalto | m_calcada | cv2.dilate(m_predio, np.ones((int(4 / RES),) * 2, np.uint8))
    m_grama |= m_praca & (1 - ocupado)

    camadas = [('lote', m_lote, 50), ('barro', m_barro, 60), ('mata', m_mata, 300), ('grama', m_grama, 40),
               ('asfalto', m_asfalto, 4), ('calcada', m_calcada, 2)]
    # Furos pequenos no asfalto e na calçada viram piso: no 3D parecem buracos.
    furos = {'asfalto': 300.0, 'calcada': 25.0}
    for tipo, limite in furos.items():
        mask = dict((t, m) for t, m, _ in camadas)[tipo]
        cont, hier = cv2.findContours(mask.astype(np.uint8), cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE)
        if hier is not None:
            for i, c in enumerate(cont):
                if hier[0][i][3] != -1 and cv2.contourArea(c) * RES * RES < limite:
                    cv2.drawContours(mask, [c], -1, 1, -1)
    for tipo, mask, area_min in camadas:
        for aneis in poligonos(q, mask, area_min, tamanho_furo=furos.get(tipo)):
            feicoes.append({'type': 'Feature', 'properties': {'tipo': tipo},
                            'geometry': {'type': 'Polygon', 'coordinates': aneis}})
    for cor, aneis in marcas:
        feicoes.append({'type': 'Feature', 'properties': {'tipo': 'marca', 'cor': cor},
                        'geometry': {'type': 'Polygon', 'coordinates': aneis}})
    for x, y, raio in copas:
        ponto('arvore', x, y, raio_m=round(raio, 2))

    # Mobiliário do OSM e postes a cada 25 m na beira das vias do campus.
    for e in osm['elements']:
        t = e.get('tags', {})
        if e['type'] != 'node':
            continue
        x, y = q.m(e['lon'], e['lat'])
        if not (0 <= x / RES < q.w and 0 <= y / RES < q.h):
            continue
        if t.get('barrier') == 'lift_gate':
            ponto('guarita', x, y)
        elif t.get('highway') == 'bus_stop':
            ponto('ponto_onibus', x, y)
    for via in vias:
        if via['tipo'] in ('primary', 'trunk', 'primary_link', 'busway') or via['rotatoria']:
            continue
        resto = 10.
        for (ax, ay), (bx, by) in zip(via['pts'], via['pts'][1:]):
            d = math.hypot(bx - ax, by - ay)
            if d < .1:
                continue
            ux, uy = (bx - ax) / d, (by - ay) / d
            s = resto
            off = via['largura'] / 2 + .7
            while s < d:
                x, y = ax + ux * s - uy * off, ay + uy * s + ux * off
                i, j = int(y / RES), int(x / RES)
                if 0 <= j < q.w and 0 <= i < q.h and perto[i, j] and not m_asfalto[i, j] and not m_predio[i, j]:
                    ponto('poste', x, y)
                s += 25
            resto = s - d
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

    return {'type': 'FeatureCollection', 'properties': {
        'fonte': 'scripts/campus_chao.py: lote oficial (CONPLAN 2023), vias e mobiliário do OpenStreetMap, '
                 'verdes e árvores da foto de satélite',
        'atribuicao': '© colaboradores do OpenStreetMap; verdes derivados de imagem © Esri, Maxar, Earthstar Geographics',
        'aviso': 'Larguras das vias por tipo, vagas geradas ao longo dos corredores; aproximado, não é levantamento.'},
        'features': feicoes}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--saida', default=str(RAIZ / 'frontend/assets/data/chao.geojson'))
    ap.add_argument('--osm', help='JSON da API do OSM já baixado (map.json); sem ele, baixa o recorte do campus')
    ap.add_argument('--mosaicos', default='http://127.0.0.1:8000/tiles/sat/{z}/{x}/{y}.jpg',
                    help='URL dos mosaicos de satélite ({z}/{x}/{y}); "" para não usar a foto')
    ap.add_argument('--conferencia', help='pasta para salvar a foto reamostrada')
    args = ap.parse_args()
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
