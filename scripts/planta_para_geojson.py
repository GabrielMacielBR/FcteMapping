"""Gera o mapa interno (GeoJSON) a partir da planta em PDF vetorial.

Uso:
    python -m scripts.planta_para_geojson config/plantas/ued.json \
        --saida frontend/public/assets/data/ued.geojson [--conferencia PASTA]

Precisa de PyMuPDF só na hora de gerar (pip install pymupdf); o app não usa.

Como funciona:
1. Lê o PDF por camada do CAD (padrão AsBEA, ver CAMADAS): paredes, divisórias e
   pilares cortados viram parede; esquadria cortada vira vidro; batente, folha e arco
   de porta só servem para reconhecer o vão (nunca viram parede nem limite de sala);
   guarda-corpo e borda de piso fecham ambientes; o X de vazio mantém o vazio vazio.
2. O vão entre duas pontas de parede alinhadas, com desenho de porta, fecha o ambiente
   na linha da parede, sem mexer no tamanho da sala.
3. Cada carimbo de sala (nome + área) cresce até as paredes; a área obtida é comparada
   com a da planta e o resultado vai no relatório (ok / conferir / falhou).
4. O contorno de cada sala vai até a face da parede e é endireitado: só lados
   horizontais e verticais (as salas da UED são retângulos encaixados). Diagonal só
   em jardim, pátio e rampa.
5. Os códigos dos ambientes (T-012...) do arquivo de saída existente são mantidos.

Corrija nomes e categorias no JSON de configuração (rótulo com "em" = ponto dentro
da sala; com "retangulo"/"poligono" = forma desenhada à mão, que tem prioridade) e
gere de novo. Use --conferencia para ver a detecção sobre a planta.
"""
import argparse
import json
import math
import re
import unicodedata
from pathlib import Path

import cv2
import numpy as np

R = 40          # pixels por metro na rasterização (2,5 cm)
GRADE = 0.5     # tamanho da grade dos blocos, em metros
FOLGA = 0.15    # recuo entre blocos vizinhos, em metros (só no modo antigo em grade)
PRECISAO = 0.05  # erro máximo ao simplificar o contorno de um ambiente, em metros

CATEGORIAS = [  # ordem importa: a primeira palavra que bater vence
    ('vazio', ('vazio', 'pergolado', 'alcapao')),
    ('banheiro', ('sanitario', 'vestiario', 'wc', 'banheiro')),
    ('escada', ('escada',)),
    ('elevador', ('elevador',)),
    ('jardim', ('jardim',)),
    ('patio', ('patio', 'patamar')),
    ('rampa', ('rampa',)),
    ('circulacao', ('circulacao', 'hall', 'acesso', 'corredor')),
    ('laboratorio', ('lab',)),
    ('convivencia', ('cantina', 'copa', 'estar', 'convivencia')),
    ('servico', ('tecnica', 'rack', 'shaft', 'quadro', 'deposito', 'almoxarifado', 'limpeza', 'reparos', 'apoio tecnico')),
    ('sala', ('sala', 'reuniao', 'profs', 'direcao', 'recepcao', 'apoio', 'secretaria', 'coordenacao', 'biblio')),
]


def sem_acento(texto):
    return ''.join(c for c in unicodedata.normalize('NFD', texto.lower()) if unicodedata.category(c) != 'Mn')


def categoria(nome):
    base = sem_acento(nome)
    for cat, palavras in CATEGORIAS:
        if any(p in base for p in palavras):
            return cat
    return 'outro'


def bonito(nome):
    """'SALA DE PROFS' -> 'Sala de Profs'."""
    miudas = {'de', 'da', 'do', 'das', 'dos', 'e', 'a', 'o'}
    partes = nome.lower().split()
    return ' '.join(p if (i and p in miudas) else p[:1].upper() + p[1:] for i, p in enumerate(partes))


# ---------------------------------------------------------------- leitura do PDF

def ler_pagina(page, andar):
    """Devolve (segmentos Nx4, preenchimentos Nx4, textos) em metros."""
    import pymupdf

    M = page.rotation_matrix
    ox, oy = andar['origem_pt']
    k = andar['metros_por_pt']

    def m(p):
        return ((p.x - ox) * k, (p.y - oy) * k)

    segs, fills = [], []
    for d in page.get_drawings():
        if d['type'] == 'fs':
            r = d['rect'] * M
            fills.append((*m(r.tl), *m(r.br)))
            continue
        for item in d['items']:
            if item[0] == 'l':
                segs.append((*m(item[1] * M), *m(item[2] * M)))
            elif item[0] in ('re', 'qu'):
                q = item[1].quad if item[0] == 're' else item[1]
                cantos = [m(p * M) for p in (q.ul, q.ur, q.lr, q.ll)]
                segs += [(*cantos[i], *cantos[(i + 1) % 4]) for i in range(4)]
    textos = []
    for bloco in page.get_text('dict')['blocks']:
        for linha in bloco.get('lines', []):
            t = ' '.join(s['text'] for s in linha['spans']).strip()
            x0, y0, x1, y1 = linha['bbox']
            # o texto vem no espaço da página sem rotação
            c = pymupdf.Point((x0 + x1) / 2, (y0 + y1) / 2) * M
            textos.append((t, m(c)))
    return np.array(segs, float).reshape(-1, 4), np.array(fills, float).reshape(-1, 4), textos


# ---------------------------------------------------------------- camadas do CAD
#
# O PDF da UED vem do CAD com as camadas (OCG) no padrão AsBEA: CRT = cortado pelo
# plano de corte, PRJ = projeção, VT = vista, HTC = hachura. Paredes, divisórias,
# pilares e esquadrias cortadas são a arquitetura; mobiliário, cotas, textos e as
# folhas e arcos das portas ficam em outras camadas e nunca viram parede.

RP = 40  # pixels por metro para paredes, portas e janelas (2,5 cm)

CAMADAS = {
    'parede': ('AR-ALV-CRT', 'AR-DIV-EST-CRT', 'AR-EST-CNC-CRT', 'AR-EST-CNC-HTC', 'AR-EST-MET-CRT'),
    # Estrutura de novo, à parte: as peças pequenas e cheias são os pilares.
    'pilar': ('AR-EST-CNC-CRT', 'AR-EST-CNC-HTC', 'AR-EST-MET-CRT'),
    # Divisória de box de sanitário: é construída, mas fica dentro do ambiente (a área
    # do sanitário inclui os boxes), então não separa ambientes.
    'box': ('AR-DIV-REV-CRT',),
    # Só o batente (cortado, nas pontas do vão) reconhece uma porta. Folha e arco
    # (AR-POR-VT1/PRJ) ficam de fora: perto deles há passagem aberta que não é porta.
    'porta': ('AR-POR-CRT',),
    'janela': ('AR-ESQ-CRT',),
    # Borda de piso (jardim, pátio, rampa): fecha ambiente, mas não é parede.
    'borda': ('AR-PIS-VT1',),
    # Guarda-corpo e corrimão (borda dos vazios, rampas e escadas): fecha ambiente e
    # aparece no 3D como peça baixa.
    'guarda': ('AR-COR-VT2',),
    # X desenhado sobre vazio (pé-direito duplo): ali não se cria ambiente.
    'vazio': ('AR-X',),
}
ESPESSURA_MAX = 0.36   # parede mais grossa da planta (m): une as duas faces desenhadas
VAO_MAX = 2.7          # porta mais larga (m), contando porta dupla


def ler_camadas(page, andar):
    """Formas de cada grupo de CAMADAS em metros: ('linha', pts) ou ('area', pts)."""
    M = page.rotation_matrix
    ox, oy = andar['origem_pt']
    k = andar['metros_por_pt']
    grupos_de = {}
    for g, cs in CAMADAS.items():
        for c in cs:
            grupos_de.setdefault(c, []).append(g)

    def m(p):
        p = p * M
        return ((p.x - ox) * k, (p.y - oy) * k)

    formas = {g: [] for g in CAMADAS}
    for d in page.get_drawings():
        gs = grupos_de.get(d.get('layer') or '')
        if not gs:
            continue
        cheio = d['type'] in ('f', 'fs')
        caminho = []
        for item in d['items']:
            if item[0] == 'l':
                caminho.append((m(item[1]), m(item[2])))
            elif item[0] == 'c':  # curva (arco de porta): basta a corda
                caminho.append((m(item[1]), m(item[4])))
            elif item[0] in ('re', 'qu'):
                q = item[1].quad if item[0] == 're' else item[1]
                for g in gs:
                    formas[g].append(('area', [m(p) for p in (q.ul, q.ur, q.lr, q.ll)]))
        for g in gs:
            if cheio and len(caminho) >= 3:
                formas[g].append(('area', [a for a, _ in caminho]))
            else:
                formas[g] += [('linha', [a, b]) for a, b in caminho]
    return formas


def rasterizar(formas, limites, escala, espessura=1):
    X0, Y0, X1, Y1 = limites
    H, W = int((Y1 - Y0) * R) * escala // R, int((X1 - X0) * R) * escala // R
    img = np.zeros((H, W), np.uint8)

    def px(pts):
        return np.array([[(x - X0) * escala, (y - Y0) * escala] for x, y in pts], np.float64).round().astype(np.int32)

    for tipo, pts in formas:
        p = px(pts)
        if tipo == 'area':
            cv2.fillPoly(img, [p], 255)
            cv2.polylines(img, [p], True, 255, espessura)
        else:
            cv2.line(img, tuple(p[0]), tuple(p[1]), 255, espessura)
    return img


def sem_migalhas(mask, area_min_px):
    n, lab, st, _ = cv2.connectedComponentsWithStats(mask, connectivity=8)
    manter = np.zeros(n, bool)
    manter[1:] = st[1:, 4] >= area_min_px
    return np.where(manter[lab], 255, 0).astype(np.uint8)


def construtivos(formas, limites):
    """Paredes, vãos de porta e janelas a partir das camadas, em máscaras de RP px/m.

    Paredes: as duas faces de cada parede cortada são unidas (fechamento do tamanho da
    parede mais grossa); pilares e divisórias entram cheios. O vão de uma porta é a
    falha entre duas pontas de parede alinhadas, com a mesma espessura da parede, onde
    há batente, folha ou arco de porta desenhado. O arco e a folha nunca entram na parede.
    """
    k = int(round(ESPESSURA_MAX * RP)) | 1
    paredes = rasterizar(formas['parede'], limites, RP)
    paredes = cv2.morphologyEx(paredes, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (k, k)))
    paredes = sem_migalhas(paredes, int(0.01 * RP * RP))

    box = rasterizar(formas['box'], limites, RP)
    box = cv2.morphologyEx(box, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
    box[paredes > 0] = 0
    box = sem_migalhas(box, int(0.01 * RP * RP))

    # Esquadria cortada vem em traço simples (o vidro): vira uma faixa de ~12 cm.
    janelas = rasterizar(formas['janela'], limites, RP)
    janelas = cv2.morphologyEx(janelas, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (k, k)))
    # Esquadria em fita vem picada entre montantes: une os trechos alinhados (até 60 cm).
    j = int(0.6 * RP)
    janelas = np.maximum(cv2.morphologyEx(janelas, cv2.MORPH_CLOSE, np.ones((1, j), np.uint8)),
                         cv2.morphologyEx(janelas, cv2.MORPH_CLOSE, np.ones((j, 1), np.uint8)))
    janelas = cv2.dilate(janelas, np.ones((5, 5), np.uint8))
    janelas[paredes > 0] = 0
    janelas = sem_migalhas(janelas, int(0.03 * RP * RP))

    porta = rasterizar(formas['porta'], limites, RP)
    porta = cv2.dilate(porta, np.ones((int(0.1 * RP) | 1,) * 2, np.uint8))

    vaos = np.zeros_like(paredes)
    L = int(VAO_MAX * RP)
    for eixo in ('h', 'v'):
        kern = cv2.getStructuringElement(cv2.MORPH_RECT, (L, 1) if eixo == 'h' else (1, L))
        falha = cv2.morphologyEx(paredes, cv2.MORPH_CLOSE, kern)
        falha[(paredes > 0) | (janelas > 0) | (box > 0)] = 0
        n, lab, st, _ = cv2.connectedComponentsWithStats(falha, connectivity=4)
        for i in range(1, n):
            x, y, w, h, area = st[i]
            ao_longo, atraves = (w, h) if eixo == 'h' else (h, w)
            if not (0.05 * RP <= atraves <= (ESPESSURA_MAX + 0.1) * RP and 0.45 * RP <= ao_longo <= L):
                continue
            comp = lab[y:y + h, x:x + w] == i
            if area < 0.8 * w * h:
                continue  # vão torto: passagem aberta, fica aberto
            # Porta tem batente nas duas pontas do vão; batente só numa ponta é de outra
            # porta ao lado, e o vão é passagem aberta.
            pedaco = porta[y:y + h, x:x + w] > 0
            ponta = max(2, int(0.15 * RP))
            if eixo == 'h':
                lados = (pedaco[:, :ponta], pedaco[:, -ponta:])
            else:
                lados = (pedaco[:ponta, :], pedaco[-ponta:, :])
            if not all(lado.any() for lado in lados):
                continue
            vaos[y:y + h, x:x + w][comp] = 255
    # Pilar: peça de estrutura cheia, pequena (até 1,5 m²) e compacta.
    est = rasterizar(formas['pilar'], limites, RP)
    est = cv2.morphologyEx(est, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (k, k)))
    contornos, _ = cv2.findContours(est, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    pilares = np.zeros_like(est)
    for c in contornos:
        x, y, w, h = cv2.boundingRect(c)
        if 0.1 * RP <= min(w, h) and max(w, h) <= 1.3 * RP and w * h <= 1.5 * RP * RP:
            cv2.drawContours(pilares, [c], -1, 255, -1)
    guarda = rasterizar(formas['guarda'], limites, RP, espessura=2)
    guarda = cv2.morphologyEx(guarda, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
    guarda[(paredes > 0) | (janelas > 0)] = 0
    guarda = sem_migalhas(guarda, int(0.02 * RP * RP))
    return {'paredes': paredes, 'janelas': janelas, 'vaos': vaos, 'box': box, 'guarda': guarda, 'pilares': pilares}


def poligonos(mask, limites, escala, precisao=0.02, area_min=0.0):
    """Máscara -> [{'aneis': [...], 'area': m²}], com furos, lados quase retos endireitados."""
    X0, Y0 = limites[0], limites[1]
    contornos, hier = cv2.findContours(mask, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
    if hier is None:
        return []
    tg = np.tan(np.radians(4))

    def anel(c):
        pts = cv2.approxPolyDP(c, max(0.6, precisao * escala), True)[:, 0, :].astype(float)
        for _ in range(2):
            for i in range(len(pts)):
                a, b = pts[i], pts[(i + 1) % len(pts)]
                dx, dy = b - a
                if abs(dy) <= tg * abs(dx):
                    a[1] = b[1] = (a[1] + b[1]) / 2
                elif abs(dx) <= tg * abs(dy):
                    a[0] = b[0] = (a[0] + b[0]) / 2
        saida = []
        for i, p in enumerate(pts):
            ant, prox = pts[i - 1], pts[(i + 1) % len(pts)]
            if np.allclose(p, ant) or abs((p[0] - ant[0]) * (prox[1] - ant[1]) - (p[1] - ant[1]) * (prox[0] - ant[0])) < 1e-6:
                continue
            saida.append((X0 + (p[0] + 0.5) / escala, Y0 + (p[1] + 0.5) / escala))
        return saida if len(saida) >= 3 else None

    saida = []
    for i, hh in enumerate(hier[0]):
        if hh[3] >= 0:
            continue
        externo = anel(contornos[i])
        if not externo:
            continue
        furos = [anel(contornos[j]) for j, h2 in enumerate(hier[0]) if h2[3] == i and cv2.contourArea(contornos[j]) > 4]
        externo = retilineo(externo, minimo=0.05, diagonais=True) if len(externo) >= 4 else externo
        furos = [retilineo(f, minimo=0.05, diagonais=True) if f and len(f) >= 4 else f for f in furos]
        if not externo:
            continue
        bloco = {'aneis': [externo] + [f for f in furos if f]}
        bloco['area'] = area_bloco(bloco)
        if bloco['area'] >= area_min:
            saida.append(bloco)
    return saida


def barreira(cons, formas, limites):
    """O que separa um ambiente do outro, na grade de R px/m: paredes, portas, janelas e bordas de piso."""
    tudo = cons['paredes'] | cons['vaos'] | cons['janelas'] | cons['guarda']
    # Falha de até ~10 cm entre peças do desenho (pilar e esquadria, por exemplo) não é passagem.
    tudo = cv2.morphologyEx(tudo, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
    f = RP // R
    H, W = tudo.shape
    tudo = tudo[:H - H % f, :W - W % f].reshape(H // f, f, W // f, f).max((1, 3))
    borda = rasterizar(formas['borda'], limites, R, espessura=2)
    tudo = np.maximum(tudo[:borda.shape[0], :borda.shape[1]], borda[:tudo.shape[0], :tudo.shape[1]])
    return cv2.morphologyEx(tudo, cv2.MORPH_CLOSE, np.ones((3, 3), np.uint8))


RUIDO = re.compile(r'^(m2|m²|[A-Z]{1,4}\s?\d+[A-Z]?|[IVX]+\d*[A-Z]?|[+-]?\s?\d+([.,]\d+)?|D|S|.*\bi\s*=.*|PROJ\..*|ÁREA TOTAL.*|PLANTA .*)$')


def rotulos_do_texto(textos, limites):
    """Separa nomes de ambientes do resto (cotas, códigos de esquadria, níveis)."""
    x0, y0, x1, y1 = limites
    nomes = []
    for t, (x, y) in textos:
        t = re.sub(r'^m2\s+', '', t).strip()
        if not (x0 < x < x1 and y0 < y < y1) or len(t) < 3 or RUIDO.match(t):
            continue
        if sum(ch.isalpha() for ch in t) < 3:
            continue
        nomes.append({'nome': bonito(t), 'em': [x, y]})
    # Linha curta logo abaixo de outro nome é continuação ("Lab. de ... / Módulo 2").
    nomes.sort(key=lambda r: r['em'][1])
    juntos = []
    for r in nomes:
        acima = [j for j in juntos if 0.25 < r['em'][1] - j['em'][1] <= 1.0 and abs(r['em'][0] - j['em'][0]) <= 5]
        if len(r['nome']) <= 12 and acima:
            acima[-1]['nome'] += ' - ' + r['nome']
        else:
            juntos.append(r)
    return juntos


# ---------------------------------------------------------------- paredes

def faces_pareadas(seg, eixo):
    """Marca linhas com outra paralela a 6-30 cm cobrindo 30% delas (faces de parede)."""
    if eixo == 'h':
        c = (seg[:, 1] + seg[:, 3]) / 2
        a, b = np.minimum(seg[:, 0], seg[:, 2]), np.maximum(seg[:, 0], seg[:, 2])
    else:
        c = (seg[:, 0] + seg[:, 2]) / 2
        a, b = np.minimum(seg[:, 1], seg[:, 3]), np.maximum(seg[:, 1], seg[:, 3])
    ordem = np.argsort(c)
    c, a, b = c[ordem], a[ordem], b[ordem]
    cobertura = np.zeros(len(c))
    j0 = 0
    for i in range(len(c)):
        while c[i] - c[j0] > 0.30:
            j0 += 1
        j = j0
        while j < len(c) and c[j] - c[i] <= 0.30:
            if 0.06 <= abs(c[j] - c[i]) and b[j] - a[j] >= 0.17:
                cobertura[i] += max(0.0, min(b[i], b[j]) - max(a[i], a[j]))
            j += 1
    marca = np.zeros(len(c), bool)
    marca[ordem] = cobertura >= 0.3 * (b - a)
    return marca


def pontes(seg, eixo):
    """Liga pontas de parede na mesma reta separadas por até 1,35 m (vão de porta)."""
    if not len(seg):
        return []
    if eixo == 'h':
        c = (seg[:, 1] + seg[:, 3]) / 2
        a, b = np.minimum(seg[:, 0], seg[:, 2]), np.maximum(seg[:, 0], seg[:, 2])
    else:
        c = (seg[:, 0] + seg[:, 2]) / 2
        a, b = np.minimum(seg[:, 1], seg[:, 3]), np.maximum(seg[:, 1], seg[:, 3])
    ordem = np.lexsort((a, np.round(c / 0.04)))
    novas = []
    for n, p in enumerate(ordem):
        for q in ordem[n + 1:n + 40]:
            if abs(c[p] - c[q]) > 0.04:
                continue
            vao = a[q] - b[p]
            if 0.05 < vao <= 1.35:
                cc = (c[p] + c[q]) / 2
                novas.append((b[p], cc, a[q], cc) if eixo == 'h' else (cc, b[p], cc, a[q]))
                break
    return novas


def mascara_paredes(seg, fills, limites):
    X0, Y0, X1, Y1 = limites
    W, H = int((X1 - X0) * R), int((Y1 - Y0) * R)

    def px(x, y):
        return int(round((x - X0) * R)), int(round((y - Y0) * R))

    dentro = ((seg[:, [0, 2]].min(1) > X0) & (seg[:, [0, 2]].max(1) < X1)
              & (seg[:, [1, 3]].min(1) > Y0) & (seg[:, [1, 3]].max(1) < Y1))
    seg = seg[dentro]
    dx, dy = seg[:, 2] - seg[:, 0], seg[:, 3] - seg[:, 1]
    L = np.hypot(dx, dy)
    hor = (np.abs(dy) < 0.02 * L) & (L > 0.13)
    ver = (np.abs(dx) < 0.02 * L) & (L > 0.13)
    sh, sv = seg[hor], seg[ver]
    ph, pv = sh[faces_pareadas(sh, 'h')], sv[faces_pareadas(sv, 'v')]

    img = np.zeros((H, W), np.uint8)
    for s in list(ph) + list(pv) + pontes(ph, 'h') + pontes(pv, 'v'):
        cv2.line(img, px(s[0], s[1]), px(s[2], s[3]), 255, 2)
    for f in fills:  # pilares
        a = px(min(f[0], f[2]), min(f[1], f[3]))
        b = px(max(f[0], f[2]), max(f[1], f[3]))
        if (b[0] - a[0]) * (b[1] - a[1]) > 30:
            cv2.rectangle(img, a, b, 255, -1)
    img = cv2.morphologyEx(img, cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))

    # Descarta peças soltas que não fecham espaço útil (fileiras de carteiras etc.).
    n, lab, st, _ = cv2.connectedComponentsWithStats(img, 8)
    limpa = np.zeros_like(img)
    for i in range(1, n):
        x, y, w, h, _a = st[i]
        comp = (lab[y:y + h, x:x + w] == i).astype(np.uint8)
        manter = max(w, h) >= 12.5 * R
        if not manter:
            contornos, hier = cv2.findContours(comp, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE)
            if hier is not None:
                for k, hh in enumerate(hier[0]):
                    if hh[3] >= 0:
                        (_, (rw, rh), _) = cv2.minAreaRect(contornos[k])
                        manter |= min(rw, rh) >= 0.67 * R and rw * rh >= 1.05 * R * R
        if manter:
            limpa[y:y + h, x:x + w][comp > 0] = 255
    return limpa


# ---------------------------------------------------------------- ambientes

def ambientes(paredes, rotulos, limites):
    """Rotula o espaço livre: cada região fechada vira um ou mais ambientes."""
    X0, Y0, _, _ = limites
    H, W = paredes.shape
    n, lab = cv2.connectedComponents((paredes == 0).astype(np.uint8), connectivity=4)
    externo = set(np.unique(np.concatenate([lab[0], lab[-1], lab[:, 0], lab[:, -1]])))

    def px(x, y):
        return int(round((x - X0) * R)), int(round((y - Y0) * R))

    # rótulo -> região (procura a mais próxima num raio de 1,5 m se cair na parede)
    por_regiao = {}
    for r in rotulos:
        if 'retangulo' in r:
            continue
        x, y = px(*r['em'])
        if not (0 <= x < W and 0 <= y < H):
            continue
        reg = 0
        for raio in range(0, int(1.5 * R), 2):
            jan = lab[max(0, y - raio):y + raio + 1, max(0, x - raio):x + raio + 1]
            validos = [v for v in np.unique(jan) if v and v not in externo]
            if validos:
                reg = validos[0]
                break
        if reg:
            por_regiao.setdefault(reg, []).append(r)

    saida = []
    for reg in range(1, n):
        if reg in externo:
            continue
        mask = lab == reg
        area = mask.sum() / (R * R)
        nomes = por_regiao.get(reg, [])
        if not nomes:
            # sem nome: só fica se for um espaço de verdade (não faixa entre vigas)
            ys, xs = np.nonzero(mask)
            (_, (rw, rh), _) = cv2.minAreaRect(np.column_stack([xs, ys]).astype(np.float32))
            lado, comprimento = min(rw, rh) / R, max(rw, rh) / R
            if area < 4 or lado < 1.5:
                continue  # faixa entre vigas, brise, sobra de desenho
            # comprido e estreito sem nome quase sempre é corredor
            rotulo = {'nome': 'Circulação'} if comprimento >= 4 * lado and lado <= 4.5 else {'nome': None}
            saida.append((rotulo, preenche(mask, paredes)))
            continue
        if len(nomes) == 1:
            saida.append((nomes[0], preenche(mask, paredes)))
            continue
        # vários nomes na mesma região: corta em linhas retas entre os rótulos
        mask = preenche(mask, paredes)
        ys, xs = np.nonzero(mask)
        pts = np.array([px(*r['em']) for r in nomes], float)
        dono = divide_reto(xs, ys, pts, np.arange(len(nomes)))
        for k, r in enumerate(nomes):
            parte = np.zeros_like(mask)
            parte[ys[dono == k], xs[dono == k]] = True
            saida.append((r, parte))
    return saida


# ---------------------------------------------------------------- sala por sala (carimbos)

NUMERO = re.compile(r'^\d{1,4}[.,]\d{1,2}$')
M2 = re.compile(r'^m\s*(2|²)$', re.I)


def carimbos_do_texto(textos, limites):
    """Carimbos de sala no texto do PDF: área ("7.65" seguido de "m 2") e o nome logo acima.

    Um carimbo sem nome legível vira "Sala sem nome": a área já basta para achar o espaço.
    """
    x0, y0, x1, y1 = limites
    linhas = [(t.strip(), x, y) for t, (x, y) in textos if x0 < x < x1 and y0 < y < y1 and t.strip()]
    carimbos = []
    for t, x, y in linhas:
        valor = t.replace('m2', '').replace('m²', '').strip()
        if not NUMERO.match(valor):
            continue
        tem_m2 = t != valor or any(M2.match(u) and abs(v - y) < 0.2 and 0 < u_x - x < 2.2 for u, u_x, v in linhas)
        if not tem_m2:
            continue
        # Nome: linha logo acima e alinhada com o número (o vizinho fica a ~3 m de lado).
        acima = [(u, ux, uy) for u, ux, uy in linhas
                 if 0.3 < y - uy < 1.6 and abs(ux - x) < 2.2 and sum(c.isalpha() for c in u) >= 3 and not RUIDO.match(u)]
        acima.sort(key=lambda item: (y - item[2]) + 0.5 * abs(item[1] - x))
        partes = []
        if acima:
            primeira = acima[0]
            partes.append((primeira[0], primeira[2]))
            # continuação de nome em duas linhas: logo acima e na mesma coluna
            for u, ux, uy in acima[1:]:
                if 0.2 < partes[-1][1] - uy <= 0.75 and abs(ux - primeira[1]) < 1.5:
                    partes.append((u, uy))
        nome = ' - '.join(u for u, _ in reversed(partes)) if partes else None
        em = [acima[0][1], acima[0][2]] if acima else [x + 0.5, y]
        carimbos.append({'nome': bonito(nome) if nome else None, 'em': em, 'area': float(valor.replace(',', '.'))})
    return carimbos


def dividir_por_area(xs, ys, pts, areas, ids):
    """Reparte os pixels entre carimbos com cortes retos, cada parte com a área proporcional."""
    dono = np.full(len(xs), ids[0])
    if len(ids) == 1 or not len(xs):
        return dono
    sub = pts[ids]
    eixo = 0 if np.ptp(sub[:, 0]) >= np.ptp(sub[:, 1]) else 1
    if np.ptp(sub[:, eixo]) < 1.0 * R:
        eixo = 1 - eixo
    coord = (xs, ys)[eixo]
    ordem = ids[np.argsort(pts[ids, eixo])]
    # corta entre o primeiro e o resto, na posição que dá a área certa ao primeiro
    fracao = areas[ordem[0]] / areas[ordem].sum()
    ordenadas = np.sort(coord)
    corte = ordenadas[min(len(ordenadas) - 1, max(0, int(round(fracao * len(ordenadas))) - 1))] + 0.5
    lado = coord < corte if pts[ordem[0], eixo] < pts[ordem[-1], eixo] else coord >= corte
    dono[lado] = ordem[0]
    resto = ~lado
    dono[resto] = dividir_por_area(xs[resto], ys[resto], pts, areas, ordem[1:])
    return dono


def dividir_pelo_caminho(reg, xs, ys, pts, ids):
    """Voronoi geodésico: cada pixel da região vai para a semente mais perto pelo caminho."""
    from collections import deque
    H, W = reg.shape
    dono_img = np.full((H, W), -1, np.int32)
    fila = deque()
    for j in ids:
        x, y = int(pts[j, 0]), int(pts[j, 1])
        # semente: pixel da região mais perto do carimbo
        if not (0 <= y < H and 0 <= x < W and reg[y, x]):
            k = int(np.argmin((xs - x) ** 2 + (ys - y) ** 2))
            x, y = int(xs[k]), int(ys[k])
        if dono_img[y, x] < 0:
            dono_img[y, x] = j
            fila.append(y * W + x)
    plano = reg.ravel()
    dono_flat = dono_img.ravel()
    while fila:
        i = fila.popleft()
        d = dono_flat[i]
        y, x = divmod(i, W)
        for v in ((i - 1) if x else -1, (i + 1) if x + 1 < W else -1, i - W, i + W):
            if 0 <= v < H * W and plano[v] and dono_flat[v] < 0:
                dono_flat[v] = d
                fila.append(v)
    dono = dono_flat.reshape(H, W)[ys, xs]
    dono[dono < 0] = ids[0]
    return dono


def dentro_de(regra, x, y):
    """A regra de sobra vale só nas regiões dela (ex.: fileiras de escritórios), se houver."""
    return not regra.get('regioes') or any(a <= x <= c and b <= y <= d for a, b, c, d in regra['regioes'])


def salas_por_carimbo(paredes, rotulos, limites, tolerancia=0.2, sobras=(), vazios=(), marca_vazio=None, construido=None):
    """Cresce cada sala a partir do carimbo, da menor para a maior, até a área bater.

    Em cada sala tenta fechar vãos cada vez maiores (porta comum, porta dupla, abertura
    larga). A sala aceita reserva o espaço, para a próxima não invadir. Carimbos que caem
    no mesmo espaço sem parede (ex.: Reunião + Sala de Profs) dividem esse espaço com cortes
    retos, proporcionais às áreas. Devolve [(rótulo, máscara, relatório)].
    """
    X0, Y0, _, _ = limites
    H, W = paredes.shape
    niveis = [0, 0.8, 1.2, 1.7, 2.5]
    fechadas = []
    for n in niveis:
        if not n:
            fechadas.append(paredes.copy())
            continue
        k = int(n * R)
        c = cv2.morphologyEx(paredes, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (k, 1)))
        c = cv2.morphologyEx(c, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (1, k)))
        fechadas.append(np.maximum(c, paredes))
    reservado = np.zeros((H, W), bool)

    def px(x, y):
        return int(round((x - X0) * R)), int(round((y - Y0) * R))

    def semente(base, x, y):
        livre = (base == 0) & ~reservado
        for raio in range(0, int(1.5 * R), 2):
            ya, yb, xa, xb = max(0, y - raio), y + raio + 1, max(0, x - raio), x + raio + 1
            ys, xs = np.nonzero(livre[ya:yb, xa:xb])
            if len(xs):
                i = int(np.argmin((xs + xa - x) ** 2 + (ys + ya - y) ** 2))
                return int(xs[i] + xa), int(ys[i] + ya)
        return None

    def regiao(base, p):
        img = base.copy()
        img[reservado] = 255
        mascara = np.zeros((H + 2, W + 2), np.uint8)
        cv2.floodFill(img, mascara, p, 128, flags=4 | cv2.FLOODFILL_MASK_ONLY | (1 << 8))
        return mascara[1:-1, 1:-1] > 0

    com_area = sorted([r for r in rotulos if r.get('area')], key=lambda r: r['area'])
    sem_area = [r for r in rotulos if not r.get('area')]
    pts_todos = np.array([px(*r['em']) for r in com_area], float).reshape(-1, 2)
    areas = np.array([r['area'] for r in com_area], float)
    feitos = [False] * len(com_area)
    saida = []

    for i, rotulo in enumerate(com_area):
        if feitos[i]:
            continue
        melhor = None
        for nivel, base in zip(niveis, fechadas):
            p = semente(base, *px(*rotulo['em']))
            if p is None:
                continue
            reg = regiao(base, p)
            if reg[0].any() or reg[-1].any() or reg[:, 0].any() or reg[:, -1].any():
                continue  # vazou para fora do prédio: com este fechamento a sala não está fechada
            obtida = reg.sum() / (R * R)
            # outros carimbos pendentes no mesmo espaço
            juntos = [j for j in range(len(com_area)) if not feitos[j] and j != i
                      and 0 <= int(pts_todos[j, 1]) < H and 0 <= int(pts_todos[j, 0]) < W
                      and reg[int(pts_todos[j, 1]), int(pts_todos[j, 0])]]
            grupo = [i, *juntos]
            esperado = areas[grupo].sum()
            razao = obtida / esperado
            if melhor is None or abs(np.log(razao)) < abs(np.log(melhor[2])):
                melhor = (nivel, reg, razao, grupo)
            if abs(razao - 1) <= tolerancia:
                break
        if melhor is None:
            saida.append((rotulo, None, {'status': 'falhou', 'area_planta': rotulo['area'],
                                         'motivo': 'espaço aberto para fora em todos os fechamentos'}))
            feitos[i] = True
            continue
        nivel, reg, razao, grupo = melhor
        # Divisórias de box e a espessura das linhas comem área: sala menor ainda vale (conferir).
        status = 'ok' if abs(razao - 1) <= tolerancia else 'conferir' if 0.45 <= razao <= 1.6 else 'falhou'
        # Jardim e pátio fechados por bordas de piso: área do carimbo é aproximada, o espaço fica.
        if status == 'falhou' and (rotulo.get('categoria') or categoria(rotulo.get('nome') or '')) in ('jardim', 'patio') \
                and 0.2 <= razao <= 3 and len(grupo) == 1:
            status = 'conferir'
        # Espaço com um carimbo só e área sobrando do tamanho de uma sala padrão (ex.: Reunião +
        # Sala de Profs sem divisória no desenho): divide em duas com corte reto.
        if status == 'falhou' and razao > 1.6 and len(grupo) == 1:
            ys, xs = np.nonzero(reg)
            resto = reg.sum() / (R * R) - rotulo['area']
            cx, cy = (X0 + xs.mean() / R, Y0 + ys.mean() / R)
            regra = next((r for r in sobras if r['area_min'] * 0.85 <= resto <= r['area_max'] * 1.15
                          and dentro_de(r, cx, cy)), None)
            if regra:
                semente_px = np.array(px(*rotulo['em']), float)
                longe = int(np.argmax((xs - semente_px[0]) ** 2 + (ys - semente_px[1]) ** 2))
                pts2 = np.array([semente_px, [xs[longe], ys[longe]]], float)
                dono = dividir_por_area(xs, ys, pts2, np.array([rotulo['area'], resto]), np.array([0, 1]))
                reservado |= reg
                for k, (rot, st) in enumerate([(rotulo, 'conferir'), ({'nome': regra['nome'], 'categoria': regra.get('categoria'),
                                                                        'em': [X0 + xs[longe] / R, Y0 + ys[longe] / R]}, 'sem carimbo')]):
                    parte = np.zeros((H, W), bool)
                    parte[ys[dono == k], xs[dono == k]] = True
                    saida.append((rot, parte, {'status': st, 'area_planta': rot.get('area'),
                                               'area_obtida': round(parte.sum() / (R * R), 1), 'dividida_com': 1}))
                feitos[i] = True
                continue
        if status == 'falhou':
            # Não reserva nada: o espaço continua livre para os outros carimbos.
            saida.append((rotulo, None, {'status': 'falhou', 'area_planta': rotulo['area'],
                                         'area_obtida': round(reg.sum() / (R * R), 1), 'fechamento_m': nivel}))
            feitos[i] = True
            continue
        reservado |= reg
        ys, xs = np.nonzero(reg)
        def _cat(r):
            return r.get('categoria') or categoria(r.get('nome') or '')
        circ = [j for j in grupo if _cat(com_area[j]) == 'circulacao'
                and com_area[j]['area'] >= 0.5 * areas[grupo].sum()]
        if len(grupo) > 1 and circ and all(_cat(com_area[j]) == 'circulacao' for j in grupo) \
                and all(areas[j] < 0.05 * areas[grupo].sum() for j in grupo if j != circ[0]):
            # Hall bem pequeno (< 5%) dentro do corredor, sem parede que o separe: o corredor
            # fica inteiro (cortar uma fatia dele seria inventar forma) e o hall vira pendência.
            for j in grupo:
                feitos[j] = True
                if j == circ[0]:
                    saida.append((com_area[j], reg, {'status': status, 'area_planta': com_area[j]['area'],
                                                     'area_obtida': round(reg.sum() / (R * R), 1),
                                                     'fechamento_m': nivel}))
                else:
                    saida.append((com_area[j], None, {'status': 'falhou', 'area_planta': com_area[j]['area'],
                                                      'motivo': 'sem parede separando do corredor'}))
            continue
        if all(_cat(com_area[j]) == 'circulacao' for j in grupo):
            # Corredor e halls contínuos (sem parede entre eles): cada trecho fica com o
            # carimbo mais próximo andando pelo próprio corredor, não com um corte reto.
            dono = dividir_pelo_caminho(reg, xs, ys, pts_todos, np.array(grupo))
        else:
            dono = dividir_por_area(xs, ys, pts_todos, areas, np.array(grupo))
        for j in grupo:
            parte = np.zeros((H, W), bool)
            parte[ys[dono == j], xs[dono == j]] = True
            feitos[j] = True
            saida.append((com_area[j], parte, {'status': status, 'area_planta': com_area[j]['area'],
                                               'area_obtida': round(parte.sum() / (R * R), 1),
                                               'fechamento_m': nivel, 'dividida_com': len(grupo) - 1}))

    # Rótulos sem área (manuais): ficam com o espaço livre que sobrou ao redor.
    for rotulo in sem_area:
        p = semente(paredes, *px(*rotulo['em']))
        if p is None:
            continue
        reg = regiao(paredes, p)
        if reg.sum() / (R * R) < 1 or reg[0].any() or reg[-1].any() or reg[:, 0].any() or reg[:, -1].any():
            continue
        reservado |= reg
        saida.append((rotulo, reg, {'status': 'sem área', 'area_obtida': round(reg.sum() / (R * R), 1)}))

    # Espaços fechados que nenhum carimbo pegou: salas cujo carimbo virou desenho no PDF.
    livre = ((fechadas[1] == 0) & ~reservado).astype(np.uint8)
    n, lab, st, _ = cv2.connectedComponentsWithStats(livre, connectivity=4)
    for k in range(1, n):
        x, y, w, h, area_px = st[k]
        area = area_px / (R * R)
        cx, cy = X0 + (x + w / 2) / R, Y0 + (y + h / 2) / R
        # Regra com região própria na configuração (ex.: faixas da rampa) vale mesmo
        # para faixa estreita ou pequena.
        especial = any(r.get('regioes') and r['area_min'] <= area <= r['area_max'] and dentro_de(r, cx, cy)
                       and r.get('categoria') in ('rampa', 'escada', 'circulacao') for r in sobras)
        if x == 0 or y == 0 or x + w >= W or y + h >= H or not (4 <= area <= 60 or especial):
            continue
        reg = lab == k
        ys, xs = np.nonzero(reg)
        (_, (rw, rh), _) = cv2.minAreaRect(np.column_stack([xs, ys]).astype(np.float32))
        if min(rw, rh) < 1.2 * R and not especial:
            continue  # faixa estreita: vão entre vigas, brise, sobra de desenho
        if any(a <= cx <= c and b <= cy <= d for a, b, c, d in vazios):
            continue  # vazio do pé-direito duplo, passarela aberta, varanda
        if marca_vazio is not None and (marca_vazio & reg).sum() > 0.3 * R:
            continue  # tem o X de vazio desenhado: continua vazio
        regra = next((r for r in sobras if r['area_min'] <= area <= r['area_max'] and dentro_de(r, cx, cy)), {})
        rotulo = {'nome': regra.get('nome'), 'categoria': regra.get('categoria'),
                  'em': [X0 + xs.mean() / R, Y0 + ys.mean() / R]}
        if construido is not None and not regra:
            # Cercado mais por borda de piso do que por parede: é área aberta (calçada,
            # varanda), não sala. Fica plana, sem virar bloco.
            anel = cv2.dilate(reg.astype(np.uint8), np.ones((5, 5), np.uint8)) > 0
            anel &= ~reg
            if (anel & construido).sum() < 0.5 * anel.sum():
                rotulo['categoria'] = 'patio'
        reservado |= reg
        saida.append((rotulo, reg, {'status': 'sem carimbo', 'area_obtida': round(area, 1)}))
    return saida


def divide_reto(xs, ys, pts, ids):
    """Reparte os pixels entre rótulos só com cortes horizontais e verticais.

    Corta no eixo em que os rótulos estão mais espalhados, no meio entre
    grupos vizinhos, e repete dentro de cada grupo no outro eixo.
    """
    dono = np.full(len(xs), ids[0])
    if len(ids) == 1:
        return dono
    sub = pts[ids]
    eixo = 0 if np.ptp(sub[:, 0]) >= np.ptp(sub[:, 1]) else 1
    coord = (xs, ys)[eixo]
    ordem = ids[np.argsort(sub[:, eixo])]
    grupos = [[ordem[0]]]
    for i in ordem[1:]:
        if pts[i, eixo] - pts[grupos[-1][-1], eixo] > 1.0 * R:
            grupos.append([i])
        else:
            grupos[-1].append(i)
    if len(grupos) == 1:  # todos alinhados nesse eixo: tenta o outro
        eixo = 1 - eixo
        coord = (xs, ys)[eixo]
        ordem = ids[np.argsort(pts[ids, eixo])]
        grupos = [[i] for i in ordem]
    cortes = [(pts[a[-1], eixo] + pts[b[0], eixo]) / 2 for a, b in zip(grupos, grupos[1:])]
    faixa = np.searchsorted(np.array(cortes), coord)
    for g, grupo in enumerate(grupos):
        sel = faixa == g
        dono[sel] = divide_reto(xs[sel], ys[sel], pts, np.array(grupo))
    return dono


def retangulos_maximos(celulas, max_ret=14):
    """Cobre a máscara com poucos retângulos grandes (o maior primeiro)."""
    resto = celulas.copy().astype(bool)
    total = resto.sum()
    rets = []
    while len(rets) < max_ret and resto.any():
        h, w = resto.shape
        alt = np.zeros(w, int)
        melhor = (0, None)
        for y in range(h):
            alt = np.where(resto[y], alt + 1, 0)
            pilha = []
            for x in range(w + 1):
                a = alt[x] if x < w else 0
                inicio = x
                while pilha and pilha[-1][1] >= a:
                    inicio, ah = pilha.pop()
                    area = ah * (x - inicio)
                    if area > melhor[0] and ah >= 2 and x - inicio >= 2:
                        melhor = (area, (inicio, y - ah + 1, x, y + 1))
                pilha.append((inicio, a))
        area, ret = melhor
        if not ret or area < max(8, 0.04 * total):
            break
        x0, y0, x1, y1 = ret
        rets.append(ret)
        resto[y0:y1, x0:x1] = False
    return rets


def preenche(mask, paredes):
    """Absorve bancadas e carteiras presas na parede (a sala sai em pente sem isso).

    Fecha a máscara com 1,35 m, mas só cresce sobre pixels de parede: nunca invade
    outro ambiente.
    """
    ys, xs = np.nonzero(mask)
    m = int(2 * R)
    y0, y1 = max(0, ys.min() - m), ys.max() + m + 1
    x0, x1 = max(0, xs.min() - m), xs.max() + m + 1
    sub = mask[y0:y1, x0:x1].astype(np.uint8)
    k = cv2.getStructuringElement(cv2.MORPH_RECT, (int(1.35 * R), int(1.35 * R)))
    fechado = cv2.morphologyEx(sub, cv2.MORPH_CLOSE, k) > 0
    out = mask.copy()
    out[y0:y1, x0:x1] |= fechado & (paredes[y0:y1, x0:x1] > 0)
    return out


def blocos(mask, limites, folga=FOLGA):
    """Simplifica a máscara para um polígono reto na grade de 50 cm."""
    X0, Y0, _, _ = limites
    passo = int(GRADE * R)
    H, W = mask.shape
    h, w = H // passo, W // passo
    celulas = mask[:h * passo, :w * passo].reshape(h, passo, w, passo).mean((1, 3)) >= 0.5
    celulas = celulas.astype(np.uint8)
    if celulas.sum() < 2:
        return None
    # Só retângulos grandes: some com degrau de diagonal e sobra de desenho.
    rets = retangulos_maximos(celulas)
    if not rets:
        # Sala pequena ou estreita demais para a cobertura: vira o retângulo que a envolve.
        ys, xs = np.nonzero(celulas)
        rets = [(xs.min(), ys.min(), xs.max() + 1, ys.max() + 1)]
    celulas = np.zeros_like(celulas)
    for x0, y0, x1, y1 in rets:
        celulas[y0:y1, x0:x1] = 1
    n, lab, st, _ = cv2.connectedComponentsWithStats(celulas, connectivity=4)
    celulas = (lab == 1 + int(np.argmax(st[1:, 4]))).astype(np.uint8)
    # Contorno na escala da grade x4, recuado para separar os blocos vizinhos.
    fino = cv2.resize(celulas, (w * 4, h * 4), interpolation=cv2.INTER_NEAREST)
    recuo = round(folga / GRADE * 4)
    if recuo:
        fino = cv2.erode(fino, np.ones((2 * recuo + 1, 2 * recuo + 1), np.uint8))
    contornos, hier = cv2.findContours(fino, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE)
    if not contornos:
        return None
    escala = GRADE / 4

    def anel(c):
        return [(X0 + (px + 0.5) * escala, Y0 + (py + 0.5) * escala) for px, py in c[:, 0, :]]

    externos = [i for i, hh in enumerate(hier[0]) if hh[3] < 0]
    ext = max(externos, key=lambda i: cv2.contourArea(contornos[i]))
    furos = [i for i, hh in enumerate(hier[0]) if hh[3] == ext and cv2.contourArea(contornos[i]) > 16]
    # ponto mais "dentro" do bloco: é onde vai o nome no mapa
    dist = cv2.distanceTransform(fino, cv2.DIST_L2, 3)
    cy, cx = np.unravel_index(int(dist.argmax()), dist.shape)
    centro = (X0 + (cx + 0.5) * escala, Y0 + (cy + 0.5) * escala)
    return {'aneis': [anel(contornos[ext])] + [anel(contornos[i]) for i in furos], 'centro': centro}


# Lado inclinado mais fechado que isto (graus) é ruído e vira reto. A UED não tem
# parede inclinada em sala (20°); a UAC tem auditório e palco inclinados (config).
ANG_DIAGONAL = 20


def retilineo(pts, minimo=0.15, diagonais=False):
    """Endireita um anel: cada lado vira horizontal ou vertical e degraus curtos somem.

    As salas da UED são retângulos encaixados, com paredes de mesma espessura: lado
    torto ou dente de poucos centímetros é sobra da rasterização, não arquitetura. Com
    `diagonais`, um lado inclinado longo (>= 1 m, entre 20 e 70 graus) fica como está
    (borda de jardim, rampa).
    """
    lados = []
    n = len(pts)
    for i in range(n):
        (ax, ay), (bx, by) = pts[i], pts[(i + 1) % n]
        dx, dy = bx - ax, by - ay
        ang = math.degrees(math.atan2(abs(dy), abs(dx)))
        if diagonais and math.hypot(dx, dy) >= 1.0 and ANG_DIAGONAL <= ang <= 90 - ANG_DIAGONAL:
            lados.append(['d', (ax, ay), (bx, by)])
        elif abs(dx) >= abs(dy):
            lados.append(['h', (ay + by) / 2, abs(dx)])
        else:
            lados.append(['v', (ax + bx) / 2, abs(dy)])

    def cantos(lados):
        out = []
        for i, a in enumerate(lados):
            b = lados[(i + 1) % len(lados)]
            if a[0] == 'd':
                out.append(a[2])
            elif b[0] == 'd':
                out.append(b[1])
            elif a[0] == 'h':
                out.append((b[1], a[1]))
            else:
                out.append((a[1], b[1]))
        return out

    def comprimentos(lados):
        c = cantos(lados)
        return [math.dist(c[i - 1], c[i]) for i in range(len(c))]

    for _ in range(4 * n):
        # junta lados vizinhos na mesma direção (média ponderada pelo comprimento)
        mudou = False
        for i in range(len(lados)):
            a, b = lados[i], lados[(i + 1) % len(lados)]
            if a[0] == b[0] != 'd' and len(lados) > 4:
                tot = a[2] + b[2] or 1
                a[1] = (a[1] * a[2] + b[1] * b[2]) / tot
                a[2] = a[2] + b[2]
                del lados[(i + 1) % len(lados)]
                mudou = True
                break
        if mudou:
            continue
        if len(lados) <= 4:
            break
        comp = comprimentos(lados)  # comp[i] = lado que termina no canto i = lados[i]
        for i, lado in enumerate(lados):
            if lado[0] != 'd':
                lado[2] = comp[i]
        retos = [i for i, l in enumerate(lados) if l[0] != 'd' and l[2] < minimo]
        if not retos:
            break
        del lados[min(retos, key=lambda i: lados[i][2])]
    out = cantos(lados)
    return out if len(out) >= 3 else None


def fechar_recuos_pequenos(anel, limite):
    """Fecha entalhes ortogonais pequenos; não corta saliências nem paredes diagonais."""
    pts = [tuple(p) for p in anel]
    for _ in range(len(pts)):
        alterou = False
        for i in range(len(pts)):
            q = pts[i:] + pts[:i]
            if len(q) < 6:
                break
            a, b, c, d = q[:4]
            xs, ys = zip(a, b, c, d)
            alinhado = abs(a[0]-d[0]) < .04 or abs(a[1]-d[1]) < .04
            if not alinhado or max(xs)-min(xs) > limite or max(ys)-min(ys) > limite:
                continue
            novo = [a, d] + q[4:]
            ganho = area_anel(novo) - area_anel(pts)
            if ganho > .005 and ganho <= limite * limite:
                pts = novo
                alterou = True
                break
        if not alterou:
            break
    return pts


def acabamento_visual(bloco, rotulo, andar, cfg):
    if andar != 0 or not cfg.get('limpeza_visual_terreo'):
        return bloco
    regra = cfg['limpeza_visual_terreo']
    cat = rotulo.get('categoria') or categoria(rotulo.get('nome') or '')
    biblioteca = rotulo.get('nome') in regra['preencher_furos']
    limite = regra['biblioteca_recuos_m'] if biblioteca else regra['remover_recuos'].get(cat)
    if limite:
        bloco['aneis'][0] = fechar_recuos_pequenos(bloco['aneis'][0], limite)
    if biblioteca:
        bloco['aneis'] = bloco['aneis'][:1]
    if rotulo.get('volume_unico'):
        x0, y0, x1, y1 = rotulo['retangulo']
        bloco['aneis'] = [[(x0,y0),(x1,y0),(x1,y1),(x0,y1)]]
        bloco['centro'] = ((x0+x1)/2, (y0+y1)/2)
    return bloco


def expandir(anel, d):
    """Desloca o anel `d` metros para fora (cantos em esquadria).

    O contorno da máscara passa pelo centro dos pixels da borda: meio pixel para
    dentro da face da parede. Sem isso toda sala sai 5 cm menor em cada lado.
    """
    n = len(anel)
    area2 = sum(anel[i][0] * anel[(i + 1) % n][1] - anel[(i + 1) % n][0] * anel[i][1] for i in range(n))
    sinal = 1 if area2 > 0 else -1  # y para baixo: área positiva = sentido horário na tela

    def normal(a, b):
        dx, dy = b[0] - a[0], b[1] - a[1]
        L = math.hypot(dx, dy) or 1
        return (-dy / L * sinal * -1, dx / L * sinal * -1)

    saida = []
    for i in range(n):
        a, b, c = anel[i - 1], anel[i], anel[(i + 1) % n]
        n1, n2 = normal(a, b), normal(b, c)
        bx, by = n1[0] + n2[0], n1[1] + n2[1]
        cos = n1[0] * n2[0] + n1[1] * n2[1]
        k = d / max(0.3, (1 + cos))  # esquadria: d / cos²(θ/2) ao longo da bissetriz
        saida.append((b[0] + bx * k, b[1] + by * k))
    return saida


def contorno(mask, limites, folga=FOLGA, precisao=0.25, retos=True, diagonais=False):
    """Contorno real simplificado: guarda as diagonais da planta e endireita o que é quase reto."""
    X0, Y0, _, _ = limites
    m = mask.astype(np.uint8)
    recuo = int(round(folga * R))
    if recuo:
        m = cv2.erode(m, np.ones((2 * recuo + 1, 2 * recuo + 1), np.uint8))
    contornos, hier = cv2.findContours(m, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)
    if not contornos:
        return None
    externos = [i for i, hh in enumerate(hier[0]) if hh[3] < 0]
    ext = max(externos, key=lambda i: cv2.contourArea(contornos[i]))
    if cv2.contourArea(contornos[ext]) < 1.0 * R * R:
        return None
    furos = [i for i, hh in enumerate(hier[0]) if hh[3] == ext and cv2.contourArea(contornos[i]) > 0.5 * R * R]

    def limpo(c):
        pts = cv2.approxPolyDP(c, precisao * R, True)[:, 0, :].astype(float)
        tg = np.tan(np.radians(8))
        for _ in range(2):  # lados quase retos viram retos (duas passadas acertam os cantos)
            for i in range(len(pts)):
                a, b = pts[i], pts[(i + 1) % len(pts)]
                dx, dy = b - a
                if abs(dy) <= tg * abs(dx):
                    a[1] = b[1] = (a[1] + b[1]) / 2
                elif abs(dx) <= tg * abs(dy):
                    a[0] = b[0] = (a[0] + b[0]) / 2
        saida = []
        for i, p in enumerate(pts):  # tira pontos repetidos e no meio de um lado reto
            ant, prox = pts[i - 1], pts[(i + 1) % len(pts)]
            if np.allclose(p, ant):
                continue
            if abs((p[0] - ant[0]) * (prox[1] - ant[1]) - (p[1] - ant[1]) * (prox[0] - ant[0])) < 1e-6:
                continue
            saida.append((X0 + (p[0] + 0.5) / R, Y0 + (p[1] + 0.5) / R))
        if retos and len(saida) >= 4:
            saida = retilineo(saida, diagonais=diagonais)
        if saida and len(saida) >= 3:
            saida = expandir(saida, 0.5 / R)
        return saida if saida and len(saida) >= 3 else None

    externo = limpo(contornos[ext])
    if not externo:
        return None
    dist = cv2.distanceTransform(m, cv2.DIST_L2, 3)
    cy, cx = np.unravel_index(int(dist.argmax()), dist.shape)
    return {'aneis': [externo] + [a for a in (limpo(contornos[i]) for i in furos) if a],
            'centro': (X0 + cx / R, Y0 + cy / R)}


def forma_manual(r, limites, shape):
    """Máscara de um retângulo ou polígono (com furos) desenhado à mão no arquivo de configuração."""
    X0, Y0, _, _ = limites
    H, W = shape
    if 'retangulo' in r:
        x0, y0, x1, y1 = r['retangulo']
        externo = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
    elif 'circulo' in r:
        (cx, cy), raio = r['circulo']['centro'], r['circulo']['raio']
        externo = [[cx + raio * np.cos(a), cy + raio * np.sin(a)] for a in np.linspace(0, 2 * np.pi, 48, endpoint=False)]
    else:
        externo = r['poligono']
    def anel(f):  # furo como [x0, y0, x1, y1] ou como lista de pontos
        if len(f) == 4 and not isinstance(f[0], list):
            a, b, c, d = f
            return [[a, b], [c, b], [c, d], [a, d]]
        return f
    furos = [anel(f) for f in r.get('furos', [])]
    def px(anel):
        return np.array([[(x - X0) * R, (y - Y0) * R] for x, y in anel], np.int32)
    m = np.zeros((H, W), np.uint8)
    cv2.fillPoly(m, [px(externo)], 1)
    for furo in furos:
        cv2.fillPoly(m, [px(furo)], 0)
    return m > 0


def retangulo(r):
    x0, y0, x1, y1 = r['retangulo']
    f = FOLGA
    return {'aneis': [[(x0 + f, y0 + f), (x1 - f, y0 + f), (x1 - f, y1 - f), (x0 + f, y1 - f)]],
            'centro': ((x0 + x1) / 2, (y0 + y1) / 2)}


def area_anel(pts):
    return abs(sum(x0 * y1 - x1 * y0 for (x0, y0), (x1, y1) in zip(pts, pts[1:] + pts[:1]))) / 2


def area_bloco(bloco):
    externo, *furos = bloco['aneis']
    return area_anel(externo) - sum(area_anel(f) for f in furos)


def geometria(bloco, conv):
    return {'type': 'Polygon', 'coordinates': [[conv(*p) for p in a + a[:1]] for a in bloco['aneis']]}


# ---------------------------------------------------------------- GeoJSON

def para_lonlat(ancora):
    lat0, lon0 = ancora['lat'], ancora['lon']
    ang = math.radians(ancora.get('rotacao_graus', 0))
    escala = ancora.get('escala', 1.0)
    m_lat = 110_574.0
    m_lon = 111_320.0 * math.cos(math.radians(lat0))

    def conv(x, y):
        # x para leste, y da prancha para sul; gira em torno da âncora
        e = escala * (x * math.cos(ang) + y * math.sin(ang))
        s = escala * (-x * math.sin(ang) + y * math.cos(ang))
        return [round(lon0 + e / m_lon, 7), round(lat0 - s / m_lat, 7)]
    return conv


def degraus_em_u(esc, andar, altura, conv):
    """Dois lances opostos, patamar a meia altura e pisos sem recuo lateral artificial."""
    features = []
    espelhos = esc['espelhos_por_lance']
    def peca(rect, subida, parte):
        x0, y0, x1, y1 = rect
        features.append({'type': 'Feature', 'properties': {
            'tipo': 'degrau', 'andar': andar, 'andar_origem': 0, 'subida': subida,
            'base_subida': max(0, subida - 0.15 / altura), 'altura_escada': altura,
            'parte_escada': parte}, 'geometry': geometria({'aneis': [
                [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]]}, conv)})
    peca(esc['patamar'], 0.5, 'patamar')
    for lance, regra in enumerate(esc['lances']):
        x0, y0, x1, y1 = regra['retangulo']
        pisos = espelhos - 1
        for i in range(pisos):
            j = i if regra['sentido'] > 0 else pisos - 1 - i
            peca([x0 + j * (x1 - x0) / pisos, y0, x0 + (j + 1) * (x1 - x0) / pisos, y1],
                 (lance * espelhos + i + 1) / (2 * espelhos), f'lance-{lance + 1}')
    return features


def bordas_rampa(regra, passo):
    """Bordas contínuas compartilhadas pelo tabuleiro e pelas proteções laterais."""
    caminho = []
    for a, b in zip(regra['trajeto'], regra['trajeto'][1:]):
        distancia = math.dist(a, b)
        if distancia < 0.001:
            continue
        n = max(1, math.ceil(distancia / passo))
        caminho.extend([(a[0] + (b[0]-a[0])*i/n, a[1] + (b[1]-a[1])*i/n) for i in range(n)])
    caminho.append(tuple(regra['trajeto'][-1]))
    comprimentos = [math.dist(a, b) for a, b in zip(caminho, caminho[1:])]
    normais = [(-(b[1]-a[1])/d, (b[0]-a[0])/d) for a, b, d in zip(caminho, caminho[1:], comprimentos)]
    bordas = []
    for i, (x, y) in enumerate(caminho):
        n1, n2 = normais[max(0, i-1)], normais[min(i, len(normais)-1)]
        nx, ny = n1[0]+n2[0], n1[1]+n2[1]
        fator = regra['largura_m'] / max(0.5, 1+n1[0]*n2[0]+n1[1]*n2[1]) / 2
        bordas.append(((x+nx*fator, y+ny*fator), (x-nx*fator, y-ny*fator)))
    return bordas, comprimentos


def trechos_rampa(regra, andar, conv, passo=.6):
    """Tabuleiro em faixas de até 60 cm subindo ao longo do trajeto (degrau de ~6 cm na
    inclinação da rampa; antes eram 8 cm de faixa e ~1.300 peças por andar)."""
    bordas, comprimentos = bordas_rampa(regra, passo)
    total = sum(comprimentos)
    features, percorrido = [], 0
    for i, distancia in enumerate(comprimentos):
        percorrido += distancia
        topo = regra.get('nivel_inicial_m', 0.2) + regra['desnivel_m'] * percorrido / total
        features.append({'type': 'Feature', 'properties': {
            'tipo': 'rampa_trecho', 'andar': andar, 'andar_origem': regra['andar_origem'],
            'rampa_id': regra['id'], 'base_m': round(max(0, topo-regra.get('espessura_m', 0.16)), 4),
            'altura_m': round(topo, 4)}, 'geometry': geometria({'aneis': [[
                bordas[i][0], bordas[i+1][0], bordas[i+1][1], bordas[i][1]]]}, conv)})
    return features


def aplicar_protecoes_rampa(geo, cfg):
    """Abre o vão da laje e acompanha a subida com duas muretas sem fechar as pontas."""
    regra = cfg.get('rampa_curva', {})
    protecao = regra.get('muretas')
    if not protecao:
        return geo
    conv, inv = para_lonlat(cfg['ancora']), de_lonlat(cfg['ancora'])
    modelo = 'uac-muretas-rampa'
    geo['features'] = [f for f in geo['features'] if f['properties'].get('modelo_id') != modelo]
    poco = cfg['poco_rampa_superior']
    x0, y0, x1, y1 = poco['substituir_furos_regiao_m']
    for f in geo['features']:
        if f['properties'].get('tipo') != 'piso' or f['properties']['andar'] != poco['andar']:
            continue
        mantidos = f['geometry']['coordinates'][:1]
        for anel in f['geometry']['coordinates'][1:]:
            xy = [inv(*p) for p in anel[:-1]]
            intercepta = (min(x for x,y in xy) < x1 and max(x for x,y in xy) > x0
                          and min(y for x,y in xy) < y1 and max(y for x,y in xy) > y0)
            if not intercepta:
                mantidos.append(anel)
        mantidos.extend(geometria({'aneis': [poco['contorno_vazio']]}, conv)['coordinates'])
        f['geometry']['coordinates'] = mantidos

    bordas, comprimentos = bordas_rampa(regra, protecao['trecho_m'])
    total, percorrido = sum(comprimentos), 0
    fracao = protecao['espessura_m']/regra['largura_m']

    def interior(a, b):
        return (a[0]+(b[0]-a[0])*fracao, a[1]+(b[1]-a[1])*fracao)

    for i, distancia in enumerate(comprimentos):
        inicio = regra['nivel_inicial_m'] + regra['desnivel_m']*percorrido/total
        percorrido += distancia
        fim = regra['nivel_inicial_m'] + regra['desnivel_m']*percorrido/total
        esquerda, direita = bordas[i]
        proxima_esquerda, proxima_direita = bordas[i+1]
        lados = [
            [esquerda, proxima_esquerda, interior(proxima_esquerda, proxima_direita), interior(esquerda, direita)],
            [direita, proxima_direita, interior(proxima_direita, proxima_esquerda), interior(direita, esquerda)],
        ]
        for andar in (a['nivel'] for a in cfg['andares']):
            for pontos in lados:
                geo['features'].append({'type': 'Feature', 'properties': {
                    'tipo': 'rampa_trecho', 'andar': andar, 'andar_origem': regra['andar_origem'],
                    'rampa_id': regra['id'], 'modelo_id': modelo,
                    'base_m': round(inicio-regra['espessura_m'], 4),
                    'altura_m': round(fim+protecao['altura_m'], 4)},
                    'geometry': geometria({'aneis': [pontos]}, conv)})
    return geo


def gerar(config_path, conferencia=None):
    import pymupdf

    global ANG_DIAGONAL
    cfg = json.loads(Path(config_path).read_text(encoding='utf-8'))
    ANG_DIAGONAL = cfg.get('angulo_min_diagonal', 20)
    # Camadas próprias do CAD deste prédio (ex.: cobogó, pele de vidro) somadas às do padrão.
    for grupo, extras in cfg.get('camadas_extra', {}).items():
        CAMADAS[grupo] = tuple(dict.fromkeys(CAMADAS.get(grupo, ()) + tuple(extras)))
    raiz = Path(config_path).resolve().parents[2]
    doc = pymupdf.open(raiz / cfg['pdf'])
    limites = cfg['limites_m']
    conv = para_lonlat(cfg['ancora'])
    features = []
    andares = []
    relatorio = []
    auditoria = []
    globais = []
    for andar in cfg['andares']:
        page = doc[andar['pagina']]
        seg, fills, textos = ler_pagina(page, andar)
        camadas = ler_camadas(page, andar)
        cons = construtivos(camadas, limites)
        paredes = barreira(cons, camadas, limites)
        manuais = andar.get('rotulos', [])
        ignorar = set(andar.get('ignorar_textos', []))
        carimbos = [c for c in carimbos_do_texto(textos, limites) if c['nome'] not in ignorar]
        # Nome lido errado do carimbo (linhas fora de ordem no PDF): corrigido na configuração.
        for c in carimbos:
            c['nome'] = andar.get('renomear', {}).get(c['nome'], c['nome'])
        rotulos = carimbos + [r for r in manuais if 'em' in r]
        formas = [r for r in manuais if 'retangulo' in r or 'poligono' in r or 'circulo' in r]

        # Formas desenhadas à mão (retângulos e polígonos medidos na planta) têm prioridade:
        # viram parede para a detecção automática.
        X0, Y0 = limites[0], limites[1]
        # A forma manual nunca cobre parede: entre dois ambientes fica o vão da parede.
        so_parede = cv2.resize(cons['paredes'] | cons['janelas'], (paredes.shape[1], paredes.shape[0]),
                               interpolation=cv2.INTER_AREA) > 0
        mascaras_manuais = [(r, forma_manual(r, limites, paredes.shape) & ~so_parede) for r in formas]
        paredes_reais = paredes.copy()
        for _, m in mascaras_manuais:
            paredes[m] = 255

        salas = []
        marca_vazio = rasterizar(camadas['vazio'], limites, R) > 0
        f_rp = RP // R
        construido = cv2.dilate(cons['paredes'] | cons['janelas'] | cons['vaos'], np.ones((3, 3), np.uint8))
        construido = construido[:paredes.shape[0] * f_rp, :paredes.shape[1] * f_rp].reshape(
            paredes.shape[0], f_rp, paredes.shape[1], f_rp).max((1, 3)) > 0
        for rotulo, mask, info in salas_por_carimbo(paredes, rotulos, limites, sobras=andar.get('sobras', []),
                                                    vazios=andar.get('vazios', []), marca_vazio=marca_vazio,
                                                    construido=construido):
            rotulo['_status'] = info['status']
            relatorio.append({'andar': andar['nome'], 'nome': rotulo.get('nome') or 'Sala sem nome',
                              'em': [round(v, 1) for v in rotulo['em']], **info})
            if mask is not None:
                salas.append((rotulo, mask, info))
        salas += [(r, m, {'status': 'manual'}) for r, m in mascaras_manuais]

        def cat_de(rotulo):
            return rotulo.get('categoria') or (categoria(rotulo['nome']) if rotulo.get('nome') else 'outro')

        # Cada ambiente vai até a face da parede: sem recuo e sem grade, para a área
        # do mapa ser a da planta. As paredes são desenhadas à parte.
        # Forma manual que a parede partiu em pedaços: cada pedaço de 1 m² ou mais fica.
        partidas = []
        for rotulo, mask, info in salas:
            if mask is not None and not rotulo.get('volume_unico') and ('retangulo' in rotulo or 'poligono' in rotulo):
                n_c, lab_c, st_c, _ = cv2.connectedComponentsWithStats(mask.astype(np.uint8), connectivity=4)
                grandes = [k for k in range(1, n_c) if st_c[k, 4] >= R * R]
                if len(grandes) > 1:
                    partidas += [(dict(rotulo), lab_c == k, dict(info)) for k in grandes]
                    continue
            partidas.append((rotulo, mask, info))
        salas = partidas

        # Fechar recortes dos boxes no volume do sanitário, mantendo o recuo do rack.
        salas = [(r, cv2.morphologyEx(m.astype(np.uint8), cv2.MORPH_CLOSE,
                  np.ones((int(r['unificar_contorno_m'] * R) | 1,) * 2, np.uint8)) > 0
                  if r.get('unificar_contorno_m') and m is not None else m, info)
                 for r, m, info in salas]
        itens = []
        for rotulo, mask, info in salas:
            livre = (cat_de(rotulo) in ('jardim', 'patio', 'rampa', 'vazio') or 'poligono' in rotulo
                     or cfg.get('salas_com_diagonal', False))
            bloco = contorno(mask, limites, 0, precisao=0.04 if 'circulo' in rotulo else PRECISAO,
                             retos='circulo' not in rotulo, diagonais=livre)
            if bloco and rotulo.get('contorno_visual'):
                # Contorno conferido na planta: volumes e ligações que a segmentação separou.
                bloco['aneis'] = [rotulo['contorno_visual'], *rotulo.get('furos_visuais', [])]
            if bloco:
                bloco = acabamento_visual(bloco, rotulo, andar['nivel'], cfg)
                info['area_bloco'] = round(area_bloco(bloco), 1)
                rotulo['_aud'] = medir(mask, bloco, limites, info)
                itens.append((rotulo, bloco))
            elif info['status'] not in ('falhou',):
                rotulo['_status'] = info['status'] = 'falhou'

        # contorno do pavimento: tudo que é prédio, em blocos
        piso = cv2.morphologyEx(paredes, cv2.MORPH_CLOSE, np.ones((int(2 * R), int(2 * R)), np.uint8))
        cheio = piso.copy()
        contornos, _ = cv2.findContours(piso, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        cv2.drawContours(cheio, contornos, -1, 255, -1)
        # Vazio (pé-direito duplo, marcado com X na planta) fica sem piso.
        n_l, lab_l = cv2.connectedComponents((paredes == 0).astype(np.uint8), connectivity=4)
        furos_vazio = np.unique(lab_l[marca_vazio & (paredes == 0)])
        tamanhos = np.bincount(lab_l.ravel())
        # Só espaço fechado pelo guarda-corpo: se o X cair num espaço aberto, o piso fica.
        furos_vazio = [k for k in furos_vazio if k > 0 and tamanhos[k] < 400 * R * R]
        # Vazio grande sem X desenhado (ex.: pátio central da UAC visto do superior):
        # ponto dentro dele na configuração.
        for fx, fy in andar.get('furos_piso', []):
            px_, py_ = int((fx - limites[0]) * R), int((fy - limites[1]) * R)
            if 0 <= py_ < lab_l.shape[0] and 0 <= px_ < lab_l.shape[1] and lab_l[py_, px_] > 0:
                furos_vazio.append(lab_l[py_, px_])
        if len(furos_vazio):
            cheio[np.isin(lab_l, furos_vazio) & (cheio > 0)] = 0
        contorno_piso = contorno(cheio > 0, limites, 0, precisao=PRECISAO, diagonais=True)
        if contorno_piso:
            if andar['nivel'] > 0:
                for r in manuais:
                    if r.get('rampa_3d'):
                        contorno_piso['aneis'].append(r['contorno_visual'])
            features.append({
                'type': 'Feature',
                'properties': {'tipo': 'piso', 'andar': andar['nivel']},
                'geometry': geometria(contorno_piso, conv),
            })

        cont = 0
        sem_nome = 0
        for rotulo, bloco in sorted(itens, key=lambda it: (round(it[1]['centro'][1] / 3), it[1]['centro'][0])):
            nome = rotulo.get('nome')
            cat = rotulo.get('categoria') or (categoria(nome) if nome else 'outro')  # sem nome na planta: a validar
            if cat == 'vazio':
                continue
            if not nome:
                sem_nome += 1
                nome = {'patio': f'Área aberta {sem_nome}', 'circulacao': 'Circulação'}.get(cat, f'Sala sem nome {sem_nome}')
            cont += 1
            features.append({
                'type': 'Feature',
                'id': f"{andar['codigo']}-{cont:03d}",
                'properties': {
                    'tipo': 'ambiente',
                    'id': f"{andar['codigo']}-{cont:03d}",
                    'nome': nome,
                    'categoria': cat,
                    'andar': andar['nivel'],
                    'area_m2': round(area_bloco(bloco), 1),
                    'rotulo': conv(*bloco['centro']),
                    'nomeado': rotulo.get('nome') is not None,
                    **({'cor_hex': rotulo['cor_hex']} if rotulo.get('cor_hex') else {}),
                    **({'codigos_anteriores': rotulo['codigos_anteriores']} if rotulo.get('codigos_anteriores') else {}),
                    **({'rampa_id': cfg['rampa_curva']['id']} if rotulo.get('rampa_3d') else {}),
                },
                'geometry': geometria(bloco, conv),
            })
            auditoria.append({'feicao': features[-1], 'andar': andar['nome'], 'nome': nome, 'categoria': cat,
                              'manual': 'retangulo' in rotulo or 'poligono' in rotulo or 'circulo' in rotulo,
                              **rotulo.get('_aud', {})})
        if any(r.get('rampa_3d') for r in manuais):
            features.extend(trechos_rampa(cfg['rampa_curva'], andar['nivel'], conv))

        # Escada: a área dela em faixas de 30 cm (piso de degrau), subindo ao longo do lado
        # maior. O sentido de subida não é lido da planta (pendente de validação).
        n_degraus = 0
        for rotulo, mask, _ in salas:
            if cat_de(rotulo) != 'escada' or mask is None:
                continue
            if rotulo.get('escada_u'):
                novas = degraus_em_u(rotulo['escada_u'], andar['nivel'], cfg['pe_direito_m'], conv)
                features.extend(novas)
                n_degraus += len(novas)
                continue
            ys, xs = np.nonzero(mask)
            if not len(xs):
                continue
            eixo_x = np.ptp(xs) >= np.ptp(ys)
            a, b = (xs.min(), xs.max() + 1) if eixo_x else (ys.min(), ys.max() + 1)
            passo = max(1, int(0.30 * R))
            faixas = list(range(a, b, passo))
            for i, ini in enumerate(faixas):
                faixa = np.zeros_like(mask)
                if eixo_x:
                    faixa[:, ini:ini + passo] = mask[:, ini:ini + passo]
                else:
                    faixa[ini:ini + passo, :] = mask[ini:ini + passo, :]
                for bl in poligonos(faixa.astype(np.uint8) * 255, limites, R, precisao=0.01, area_min=0.02):
                    n_degraus += 1
                    features.append({'type': 'Feature',
                                     'properties': {'tipo': 'degrau', 'andar': andar['nivel'],
                                                    'subida': round((i + 1) / len(faixas), 3)},
                                     'geometry': geometria(bl, conv)})

        # Paredes com os vãos de porta abertos, vergas sobre as portas e vidros das janelas.
        n_el = {}
        for tipo, mask, minimo in (('parede', cons['paredes'], 0.02), ('porta', cons['vaos'], 0.05),
                                   ('divisoria', cons['box'], 0.01), ('guarda', cons['guarda'], 0.02),
                                   ('janela', cons['janelas'], 0.03)):
            blocos_el = poligonos(mask, limites, RP, area_min=minimo)
            n_el[tipo] = len(blocos_el)
            for b in blocos_el:
                features.append({'type': 'Feature', 'properties': {'tipo': tipo, 'andar': andar['nivel']},
                                 'geometry': geometria(b, conv)})
        globais.append(auditar_andar(andar, cons, paredes, limites, features, relatorio))
        print(f"{andar['nome']}: {n_el['parede']} trechos de parede, {n_el['divisoria']} divisórias de box, "
              f"{n_el['porta']} portas, {n_el['janela']} janelas, {n_el['guarda']} guarda-corpos")
        andares.append({'nivel': andar['nivel'], 'nome': andar['nome'], 'codigo': andar['codigo']})
        print(f"{andar['nome']}: {cont} ambientes ({cont - sem_nome} com nome)")

        if conferencia:
            Path(conferencia).mkdir(parents=True, exist_ok=True)
            H, W = paredes.shape
            img = np.full((H, W, 3), 255, np.uint8)
            dentro = ((seg[:, [0, 2]].min(1) > X0) & (seg[:, [1, 3]].min(1) > Y0))
            for x1, y1, x2, y2 in seg[dentro]:  # desenho original, claro, ao fundo
                cv2.line(img, (int((x1 - X0) * R), int((y1 - Y0) * R)), (int((x2 - X0) * R), int((y2 - Y0) * R)), (200, 200, 200), 1)
            camada = img.copy()
            cores = {'ok': (120, 200, 120), 'conferir': (60, 170, 250), 'sem área': (220, 180, 120),
                     'sem carimbo': (230, 200, 160)}
            for rotulo, bloco in itens:
                aneis = [np.array([[(x - X0) * R, (y - Y0) * R] for x, y in a], np.int32) for a in bloco['aneis']]
                cv2.fillPoly(camada, aneis, cores.get(rotulo.get('_status'), (200, 200, 120)))
                cv2.polylines(camada, aneis, True, (60, 60, 60), 1)
            img = cv2.addWeighted(camada, 0.55, img, 0.45, 0)
            img[paredes_reais > 0] = (40, 40, 40)
            for rotulo, bloco in itens:
                if rotulo.get('nome'):
                    cx, cy = int((bloco['centro'][0] - X0) * R), int((bloco['centro'][1] - Y0) * R)
                    cv2.putText(img, sem_acento(rotulo['nome'])[:20], (cx - 45, cy), cv2.FONT_HERSHEY_SIMPLEX, 0.38, (0, 0, 0), 1)
            for item in relatorio:
                if item['andar'] == andar['nome'] and item['status'] == 'falhou':
                    x, y = item['em']
                    c = (int((x - X0) * R), int((y - Y0) * R))
                    cv2.circle(img, c, 9, (0, 0, 220), -1)
                    cv2.putText(img, sem_acento(item['nome'])[:20], (c[0] + 11, c[1] + 4), cv2.FONT_HERSHEY_SIMPLEX, 0.4, (0, 0, 200), 1)
            cv2.imwrite(str(Path(conferencia) / f"conferencia_{andar['codigo']}.png"), img)

    return {
        'type': 'FeatureCollection',
        'properties': {'predio': cfg['predio'], 'andares': andares, 'fonte': cfg['pdf'],
                       **({'pe_direito': cfg['pe_direito_m']} if cfg.get('pe_direito_m') else {}),
                       'ancora': cfg['ancora'],
                       'aviso': 'Gerado automaticamente a partir da planta; posições e áreas são aproximadas.'},
        'features': features,
    }, relatorio, (auditoria, globais)


# ---------------------------------------------------------------- auditoria geométrica
#
# Referência de cada ambiente: o espaço livre entre as faces das paredes do CAD
# (rasterizado a 5 cm), que é a geometria da planta. O polígono final do mapa é
# comparado com ela (área, lados, IoU) e com a área escrita no carimbo da planta.

TOL_AREA = 2.0     # % de diferença de área para APROVADO
TOL_LINEAR = 1.0   # % nas dimensões
TOL_IOU = 0.98


SUPER = 4  # a auditoria compara em grade 4x mais fina (1,25 cm)


def _raster_bloco(bloco, limites, shape):
    """Polígono em pixels de 1,25 cm (centro do pixel i em i + 0,5)."""
    X0, Y0 = limites[0], limites[1]
    img = np.zeros((shape[0] * SUPER, shape[1] * SUPER), np.uint8)
    # fillPoly com 8 bits de fração: coordenada OpenCV = borda - 0,5 pixel
    aneis = [np.array([[((x - X0) * R * SUPER - 0.5) * 256, ((y - Y0) * R * SUPER - 0.5) * 256] for x, y in a],
                      np.float64).round().astype(np.int32) for a in bloco['aneis']]
    cv2.fillPoly(img, aneis[:1], 1, shift=8)
    for f in aneis[1:]:
        cv2.fillPoly(img, [f], 0, shift=8)
    return img > 0


def _lados(mask, escala=R):
    ys, xs = np.nonzero(mask)
    if len(xs) < 3:
        return 0.0, 0.0
    (_, (w, h), _) = cv2.minAreaRect(np.column_stack([xs, ys]).astype(np.float32))
    w, h = (w + 1) / escala, (h + 1) / escala
    return max(w, h), min(w, h)


def medir(mask, bloco, limites, info):
    """Compara o polígono final com a referência (máscara entre paredes) e com o carimbo."""
    poli = _raster_bloco(bloco, limites, mask.shape)
    ref = np.kron(mask, np.ones((SUPER, SUPER), bool))
    inter, uniao = (poli & ref).sum(), (poli | ref).sum()
    ref_area = mask.sum() / (R * R)
    comp_ref, larg_ref = _lados(ref, R * SUPER)
    comp, larg = _lados(poli, R * SUPER)
    return {'area_carimbo': info.get('area_planta'), 'area_referencia': round(ref_area, 2),
            'area_mapa': round(area_bloco(bloco), 2), 'iou': round(inter / uniao, 4) if uniao else 0.0,
            'comprimento_ref': round(comp_ref, 2), 'largura_ref': round(larg_ref, 2),
            'comprimento_mapa': round(comp, 2), 'largura_mapa': round(larg, 2),
            'dividida': bool(info.get('dividida_com')), 'status_deteccao': info.get('status')}


def classificar(a):
    """APROVADO / ATENÇÃO / ERRO e os motivos, pelas tolerâncias do topo."""
    motivos, nivel = [], 0

    def pior(n, m):
        nonlocal nivel
        nivel = max(nivel, n)
        motivos.append(m)

    def pct(x, ref):
        return abs(x - ref) / ref * 100 if ref else 0.0

    a['dif_area_ref_pct'] = round(pct(a['area_mapa'], a['area_referencia']), 2)
    a['dif_comp_pct'] = round(pct(a['comprimento_mapa'], a['comprimento_ref']), 2)
    a['dif_larg_pct'] = round(pct(a['largura_mapa'], a['largura_ref']), 2)
    if a['dif_area_ref_pct'] > TOL_AREA:
        pior(2 if a['dif_area_ref_pct'] > 5 else 1, f"área do mapa {a['dif_area_ref_pct']}% fora da geometria da planta")
    irregular = a['categoria'] in ('circulacao', 'jardim', 'patio', 'rampa')  # C×L não descreve a forma
    if not irregular and max(a['dif_comp_pct'], a['dif_larg_pct']) > TOL_LINEAR:
        d = max(a['dif_comp_pct'], a['dif_larg_pct'])
        # erro absoluto pequeno (até 5 cm) em sala estreita não é deformação
        absoluto = max(abs(a['comprimento_mapa'] - a['comprimento_ref']), abs(a['largura_mapa'] - a['largura_ref']))
        if absoluto > 0.05:
            pior(2 if d > 5 else 1, f'dimensão {d}% diferente da planta')
    if a['iou'] < TOL_IOU:
        pior(2 if a['iou'] < 0.95 else 1, f"IoU {a['iou']} com a planta")
    if a.get('area_carimbo'):
        a['dif_area_carimbo_pct'] = round(pct(a['area_mapa'], a['area_carimbo']), 2)
        if a['dif_area_carimbo_pct'] > TOL_AREA:
            pior(2 if a['dif_area_carimbo_pct'] > 10 else 1,
                 f"área {a['dif_area_carimbo_pct']}% diferente do carimbo ({a['area_carimbo']} m²)")
    if a.get('dividida'):
        pior(1, 'espaço sem parede dividido entre dois carimbos (corte reto)')
    if a.get('manual'):
        motivos.append('forma desenhada à mão na configuração')
    a['resultado'] = ('APROVADO', 'ATENÇÃO', 'ERRO')[nivel]
    a['motivos'] = motivos
    return a


def auditar_andar(andar, cons, barreira_r, limites, features, relatorio):
    """Escala, portas (largura e ligação) e pilares de um andar."""
    # Portas: cada vão precisa ligar dois espaços diferentes (sala-corredor ou sala-sala).
    n, lab = cv2.connectedComponents((barreira_r == 0).astype(np.uint8), connectivity=4)
    f = RP // R
    vaos = cons['vaos']
    nv, lv, st, _ = cv2.connectedComponentsWithStats(vaos, connectivity=4)
    larguras, sem_ligacao = [], []
    X0, Y0 = limites[0], limites[1]
    for i in range(1, nv):
        x, y, w, h, _ = st[i]
        larguras.append(round(max(w, h) / RP, 2))
        x0, y0, x1, y1 = max(0, x // f - 3), max(0, y // f - 3), (x + w) // f + 4, (y + h) // f + 4
        vizinhos = set(np.unique(lab[y0:y1, x0:x1])) - {0}
        if len(vizinhos) < 2:
            sem_ligacao.append([round(float(X0 + (x + w / 2) / RP), 1), round(float(Y0 + (y + h / 2) / RP), 1)])
    # Pilares: distância entre eixos da malha estrutural (mesmo fator de escala em X e Y).
    _, _, stp, cen = cv2.connectedComponentsWithStats(cons['pilares'], connectivity=8)
    cx, cy = cen[1:, 0] / RP + X0, cen[1:, 1] / RP + Y0

    def eixos(v):
        v = np.sort(v)
        grupos = [[v[0]]] if len(v) else []
        for a in v[1:]:
            (grupos[-1].append(a) if a - grupos[-1][-1] < 0.5 else grupos.append([a]))
        return [float(np.mean(g)) for g in grupos if len(g) >= 3]

    ex, ey = eixos(cx), eixos(cy)
    vaos_x = np.diff(ex) if len(ex) > 1 else []
    vaos_y = np.diff(ey) if len(ey) > 1 else []
    # Escala: área medida / área do carimbo, nas salas que fecharam sozinhas (sem corte).
    razoes = [r['area_obtida'] / r['area_planta'] for r in relatorio
              if r['andar'] == andar['nome'] and r.get('area_planta') and r.get('area_obtida')
              and r['status'] == 'ok' and not r.get('dividida_com')]
    k = float(np.median(razoes)) if razoes else None
    return {
        'andar': andar['nome'], 'metros_por_pt': andar['metros_por_pt'],
        'escala_mediana_area': round(k, 4) if k else None,
        'erro_escala_linear_pct': round(abs(math.sqrt(k) - 1) * 100, 2) if k else None,
        'salas_usadas_na_escala': len(razoes),
        'portas': len(larguras), 'largura_portas_min_max': [min(larguras), max(larguras)] if larguras else None,
        'portas_sem_ligacao': sem_ligacao,
        'pilares': len(cx), 'eixos_x': len(ex), 'eixos_y': len(ey),
        'vaos_estruturais_x_m': sorted({round(float(v), 2) for v in vaos_x}),
        'vaos_estruturais_y_m': sorted({round(float(v), 2) for v in vaos_y}),
    }


def escrever_auditoria(caminho, auditoria, globais, geo):
    linhas = []
    tot = {'APROVADO': 0, 'ATENÇÃO': 0, 'ERRO': 0}
    for a in auditoria:
        classificar(a)
        a['codigo'] = a['feicao']['properties']['id']
        tot[a['resultado']] += 1
    linhas.append('# Auditoria geométrica — mapa 3D da UED\n')
    linhas.append('Gerado por `scripts/planta_para_geojson.py` a partir de `assets/UED.pdf`. '
                  'Referência de cada ambiente: o espaço livre entre as faces das paredes nas camadas do CAD '
                  '(AR-ALV/DIV/EST-CRT), rasterizado a 5 cm. Também se compara com a área escrita no carimbo da sala.\n')
    linhas.append(f'Tolerâncias: área {TOL_AREA}%, dimensões {TOL_LINEAR}% (ou até 5 cm), IoU ≥ {TOL_IOU}.\n')
    linhas.append('## Resumo\n')
    linhas.append(f'- Ambientes no mapa: **{len(auditoria)}**')
    linhas.append(f"- APROVADO: **{tot['APROVADO']}** · ATENÇÃO: **{tot['ATENÇÃO']}** · ERRO: **{tot['ERRO']}**")
    com_carimbo = [a for a in auditoria if a.get('area_carimbo')]
    ok_carimbo = [a for a in com_carimbo if a['dif_area_carimbo_pct'] <= TOL_AREA]
    linhas.append(f'- Com área no carimbo: {len(com_carimbo)}; dentro de {TOL_AREA}% do carimbo: {len(ok_carimbo)}')
    ious = [a['iou'] for a in auditoria]
    linhas.append(f'- IoU com a planta: mínimo {min(ious):.3f}, mediana {float(np.median(ious)):.3f}\n')
    linhas.append('## Escala, estrutura e portas por pavimento\n')
    for g in globais:
        areas = [f['properties']['area_m2'] for f in geo['features'] if f['properties'].get('tipo') == 'ambiente'
                 and f['properties']['andar'] == next(a['nivel'] for a in geo['properties']['andares'] if a['nome'] == g['andar'])]
        circ = [f['properties']['area_m2'] for f in geo['features'] if f['properties'].get('tipo') == 'ambiente'
                and f['properties']['categoria'] == 'circulacao'
                and f['properties']['andar'] == next(a['nivel'] for a in geo['properties']['andares'] if a['nome'] == g['andar'])]
        linhas.append(f"### {g['andar']}\n")
        linhas.append(f"- Escala: {g['metros_por_pt']} m por ponto do PDF, a mesma em X e Y (sem distorção por construção).")
        if g['escala_mediana_area']:
            linhas.append(f"- Conferência pela área dos carimbos ({g['salas_usadas_na_escala']} salas): área medida / carimbo = "
                          f"{g['escala_mediana_area']} (mediana) → erro linear de escala {g['erro_escala_linear_pct']}% "
                          f"({'APROVADO' if g['erro_escala_linear_pct'] <= 0.5 else 'ATENÇÃO'}, tolerância 0,5%).")
        linhas.append(f"- Pilares: {g['pilares']}; eixos da malha X {g['eixos_x']}, Y {g['eixos_y']}; "
                      f"vãos entre eixos X {g['vaos_estruturais_x_m']} m, Y {g['vaos_estruturais_y_m']} m.")
        faixa = (f", largura de {g['largura_portas_min_max'][0]} a {g['largura_portas_min_max'][1]} m"
                 if g['largura_portas_min_max'] else '')
        linhas.append(f"- Portas (vão com batente nas duas pontas): {g['portas']}{faixa}. "
                      f"Sem ligar dois espaços: {len(g['portas_sem_ligacao'])}"
                      + (f" em {g['portas_sem_ligacao']}" if g['portas_sem_ligacao'] else '') + '.')
        linhas.append(f"- Área dos ambientes: {sum(areas):.1f} m²; circulação: {sum(circ):.1f} m².\n")
    linhas.append('## Por ambiente\n')
    linhas.append('Áreas em m², dimensões em m (comprimento × largura do retângulo mínimo). '
                  '"Planta" = espaço entre as paredes no CAD.\n')
    linhas.append('| Resultado | Código | Ambiente | Carimbo | Planta | Mapa | Δ carimbo | Δ planta | Planta C×L | Mapa C×L | IoU | Observações |')
    linhas.append('|---|---|---|---:|---:|---:|---:|---:|---|---|---:|---|')
    ordem = {'ERRO': 0, 'ATENÇÃO': 1, 'APROVADO': 2}
    for a in sorted(auditoria, key=lambda a: (ordem[a['resultado']], a['codigo'])):
        dc = f"{a['dif_area_carimbo_pct']}%" if a.get('area_carimbo') else '—'
        linhas.append(f"| {a['resultado']} | {a['codigo']} | {a['nome']} | {a.get('area_carimbo') or '—'} | "
                      f"{a['area_referencia']} | {a['area_mapa']} | {dc} | {a['dif_area_ref_pct']}% | "
                      f"{a['comprimento_ref']}×{a['largura_ref']} | {a['comprimento_mapa']}×{a['largura_mapa']} | "
                      f"{a['iou']} | {'; '.join(a['motivos'])} |")
    Path(caminho).parent.mkdir(parents=True, exist_ok=True)
    Path(caminho).write_text('\n'.join(linhas) + '\n', encoding='utf-8')
    return tot


def de_lonlat(ancora):
    """Inverso de para_lonlat: lon/lat -> metros da planta (x, y)."""
    lat0, lon0 = ancora['lat'], ancora['lon']
    ang = math.radians(ancora.get('rotacao_graus', 0))
    escala = ancora.get('escala', 1.0)
    m_lat = 110_574.0
    m_lon = 111_320.0 * math.cos(math.radians(lat0))

    def conv(lon, lat):
        e, s = (lon - lon0) * m_lon, -(lat - lat0) * m_lat
        return ((e * math.cos(ang) - s * math.sin(ang)) / escala,
                (e * math.sin(ang) + s * math.cos(ang)) / escala)
    return conv


def recortar_area_externa(geo, cfg):
    """Limita a planta ao prédio, recortando também a laje e os detalhes da borda."""
    regra = cfg.get('recorte_externo')
    if not regra:
        return geo
    limite = regra['limite_y_m']
    inv, conv = de_lonlat(cfg['ancora']), para_lonlat(cfg['ancora'])
    descartados = set(regra['descartar_codigos'])

    def cortar(anel):
        pontos = [inv(*p) for p in anel[:-1]]
        saida = []
        for a, b in zip(pontos[-1:]+pontos[:-1], pontos):
            dentro_a, dentro_b = a[1] <= limite, b[1] <= limite
            if dentro_a != dentro_b:
                fracao = (limite-a[1])/(b[1]-a[1])
                saida.append((a[0]+fracao*(b[0]-a[0]), limite))
            if dentro_b:
                saida.append(b)
        coordenadas = []
        for p in saida:
            novo = conv(*p)
            if not coordenadas or novo != coordenadas[-1]:
                coordenadas.append(novo)
        if coordenadas and coordenadas[-1] == coordenadas[0]:
            coordenadas.pop()
        if len({tuple(p) for p in coordenadas}) < 3:
            return None
        return coordenadas+[coordenadas[0]]

    mantidas = []
    for f in geo['features']:
        p = f['properties']
        if p.get('id') in descartados or p.get('modelo_id') == 'uac-entrada':
            continue
        if p['andar'] != regra['andar']:
            mantidas.append(f)
            continue
        aneis = f['geometry']['coordinates']
        if all(inv(*xy)[1] <= limite for anel in aneis for xy in anel):
            mantidas.append(f)
            continue
        externo = cortar(aneis[0])
        if externo:
            furos = [cortado for anel in aneis[1:] if (cortado := cortar(anel))]
            f['geometry']['coordinates'] = [externo, *furos]
            mantidas.append(f)
    geo['features'] = mantidas
    if regra.get('remover_piso'):
        from shapely.geometry import Polygon, mapping, shape
        from shapely.ops import transform, unary_union
        recortes = unary_union([Polygon(anel) for anel in regra['remover_piso']])
        finais = []
        for f in geo['features']:
            p = f['properties']
            if p.get('tipo') != 'piso' or p.get('andar') != regra['andar']:
                finais.append(f)
                continue
            restante = transform(inv, shape(f['geometry'])).difference(recortes)
            partes = [restante] if restante.geom_type == 'Polygon' else getattr(restante, 'geoms', [])
            finais.extend({**f, 'geometry': mapping(transform(conv, g))}
                          for g in partes if not g.is_empty and g.geom_type == 'Polygon')
        geo['features'] = finais
    return geo


def unificar_circulacao(geo, cfg):
    """Aplica o contorno revisado dos corredores e conserva os códigos incorporados."""
    regra = cfg.get('circulacao_unificada')
    if not regra:
        return geo
    principal = next(f for f in geo['features'] if f['properties'].get('id') == regra['codigo'])
    preservados = set(regra.get('preservar_codigos', []))
    bloco = {'aneis': [regra['contorno'], *regra.get('furos', [])]}
    principal['geometry'] = geometria(bloco, para_lonlat(cfg['ancora']))
    principal['properties'].update(nome='Circulação', categoria='circulacao', nomeado=True,
        area_m2=round(area_bloco(bloco), 1),
        codigos_anteriores=sorted((set(principal['properties'].get('codigos_anteriores', []))
                                   | set(regra['incorporar_codigos'])) - preservados))
    geo['features'] = [f for f in geo['features'] if f is principal or not (
        f['properties'].get('tipo') == 'ambiente'
        and f['properties'].get('andar') == regra['andar']
        and f['properties'].get('categoria') == 'circulacao'
        and f['properties'].get('id') not in preservados)]
    for f in geo['features']:
        if f['properties'].get('tipo') == 'piso' and f['properties']['andar'] == regra['andar']:
            for recorte in regra.get('furos_laje', []):
                anel = geometria({'aneis': [recorte]}, para_lonlat(cfg['ancora']))['coordinates'][0]
                if anel not in f['geometry']['coordinates'][1:]:
                    f['geometry']['coordinates'].append(anel)
    return geo


def aplicar_acessos_verticais(geo, cfg):
    """Abre os poços das escadas no piso de chegada e conecta os patamares."""
    regras = cfg.get('acessos_verticais', [])
    if not regras:
        return geo
    conv, inv = para_lonlat(cfg['ancora']), de_lonlat(cfg['ancora'])
    geo['features'] = [f for f in geo['features']
                       if f['properties'].get('parte_escada') != 'patamar-superior']
    ambientes = {f['properties'].get('id'): f for f in geo['features']
                 if f['properties'].get('tipo') == 'ambiente'}
    for regra in regras:
        x0, y0, x1, y1 = regra['abertura_m']
        abertura = geometria({'aneis': [[(x0,y0),(x1,y0),(x1,y1),(x0,y1)]]}, conv)['coordinates'][0]
        superior = ambientes[regra['codigo_superior']]
        if regra.get('contorno_escada_m'):
            # O aro da escada abre na chegada; assim ele não fica coplanar
            # ao patamar, que termina exatamente na borda da circulação.
            ox0, oy0, ox1, oy1 = regra['contorno_escada_m']
            px0, py0, px1, py1 = regra['patamar_superior_m']
            a, b, c, d = x0, y0, x1, y1
            espelhado = regra['lado_chegada'] == 'esquerda'
            if espelhado:
                ox0, ox1, a, c = -ox1, -ox0, -c, -a
            contorno = [(ox1,py0),(c,py0),(c,b),(a,b),(a,d),(c,d),
                        (c,py1),(ox1,py1),(ox1,oy1),(ox0,oy1),
                        (ox0,oy0),(ox1,oy0)]
            if espelhado:
                contorno = [(-x,y) for x,y in contorno]
            superior['geometry'] = geometria({'aneis': [contorno]}, conv)
        elif abertura not in superior['geometry']['coordinates'][1:]:
            superior['geometry']['coordinates'].append(abertura)
        for f in geo['features']:
            p = f['properties']
            if p.get('tipo') == 'piso' and p['andar'] == regra['andar_chegada']:
                if abertura not in f['geometry']['coordinates'][1:]:
                    f['geometry']['coordinates'].append(abertura)
            if p.get('tipo') == 'degrau':
                pontos = [inv(*xy) for xy in f['geometry']['coordinates'][0][:-1]]
                cx = sum(x for x,y in pontos)/len(pontos)
                cy = sum(y for x,y in pontos)/len(pontos)
                if x0 <= cx <= x1 and y0 <= cy <= y1:
                    p['andar_origem'] = regra['andar_origem']
                    p['ambiente_id'] = (regra['codigo_superior'] if p['andar'] == regra['andar_chegada']
                                        else regra['codigo_terreo'])
        px0, py0, px1, py1 = regra['patamar_superior_m']
        altura = cfg['pe_direito_m']
        for andar, codigo in [(regra['andar_origem'], regra['codigo_terreo']),
                              (regra['andar_chegada'], regra['codigo_superior'])]:
            geo['features'].append({'type': 'Feature', 'properties': {
                'tipo': 'degrau', 'andar': andar, 'andar_origem': regra['andar_origem'],
                'subida': 1.0, 'base_subida': 1-.16/altura, 'altura_escada': altura,
                'parte_escada': 'patamar-superior', 'ambiente_id': codigo},
                'geometry': geometria({'aneis': [[(px0,py0),(px1,py0),(px1,py1),(px0,py1)]]}, conv)})
    return geo


def rebaixar_jardins(geo, cfg):
    """Rebaixa a terra e abre a laje para ela não encobrir os canteiros."""
    regra = cfg.get('jardins_rebaixados')
    if not regra:
        return geo
    modelo = regra.get('modelo_id', 'uac-jardins')
    geo['features'] = [f for f in geo['features'] if f['properties'].get('modelo_id') != modelo]
    jardins = [f for f in geo['features'] if f['properties'].get('tipo') == 'ambiente'
               and f['properties'].get('categoria') == 'jardim'
               and f['properties']['andar'] == regra['andar']]
    pisos = [f for f in geo['features'] if f['properties'].get('tipo') == 'piso'
             and f['properties']['andar'] == regra['andar']]
    # A laje preenche as folgas entre revestimento e canteiro na mesma cota
    # do passeio. Dois milímetros de separação evitam faces coplanares.
    nivel_laje = round(regra['nivel_passeio_m']-regra.get('folga_revestimento_m', .002), 4)
    for piso in pisos:
        piso['properties']['altura_m'] = nivel_laje
    topo = round(regra['nivel_passeio_m']-regra['desnivel_m'], 4)
    for jardim in jardins:
        jardim['properties'].update(altura_m=topo, base_m=round(topo-regra['espessura_m'], 4))
        for piso in pisos:
            abertura = jardim['geometry']['coordinates'][0]
            if abertura not in piso['geometry']['coordinates'][1:]:
                piso['geometry']['coordinates'].append(abertura)
        # Furos do jardim (como a plataforma) continuam com sua base de piso.
        for ilha in jardim['geometry']['coordinates'][1:]:
            geo['features'].append({'type': 'Feature', 'properties': {
                'tipo': 'piso', 'andar': regra['andar'], 'modelo_id': modelo,
                'altura_m': nivel_laje},
                'geometry': {'type': 'Polygon', 'coordinates': [ilha]}})
    return geo


def aplicar_guarda_corpo(geo, cfg):
    """Painéis e montantes do pavimento superior, com vãos nos acessos às escadas."""
    regra = cfg.get('guarda_corpo_superior')
    if not regra:
        return geo
    modelo = regra.get('modelo_id', 'uac-guarda-superior')
    geo['features'] = [f for f in geo['features']
                       if f['properties'].get('modelo_id') != modelo]
    conv = para_lonlat(cfg['ancora'])
    base, altura = regra['base_m'], regra['altura_m']

    def elemento(pontos, fundo, topo, cor):
        geo['features'].append({'type': 'Feature', 'properties': {
            'tipo': 'elemento_3d', 'andar': regra['andar'], 'modelo_id': modelo,
            'ambiente_id': regra['ambiente_id'], 'categoria': 'circulacao',
            'base_m': round(fundo, 4), 'altura_m': round(topo, 4),
            'cor_hex': cor, 'altura_estimada': True},
            'geometry': geometria({'aneis': [pontos]}, conv)})

    def faixa(a, b, largura):
        tamanho = math.dist(a, b)
        nx = -(b[1]-a[1])*largura/tamanho/2
        ny = (b[0]-a[0])*largura/tamanho/2
        return [(a[0]+nx, a[1]+ny), (b[0]+nx, b[1]+ny),
                (b[0]-nx, b[1]-ny), (a[0]-nx, a[1]-ny)]

    montantes = set()
    for caminho in regra['trechos']:
        for a, b in zip(caminho['pontos'], caminho['pontos'][1:]):
            tamanho = math.dist(a, b)
            if tamanho < regra['montante_m']:
                raise ValueError('Trecho de guarda-corpo menor que o montante.')
            partes = max(1, math.ceil(tamanho/regra['espacamento_m']))
            ux, uy = (b[0]-a[0])/tamanho, (b[1]-a[1])/tamanho
            pontos = [(a[0]+(b[0]-a[0])*i/partes,
                       a[1]+(b[1]-a[1])*i/partes) for i in range(partes+1)]
            montantes.update((round(x, 6), round(y, 6)) for x, y in pontos)
            folga = regra['montante_m']/2
            for inicio, fim in zip(pontos, pontos[1:]):
                p = (inicio[0]+ux*folga, inicio[1]+uy*folga)
                q = (fim[0]-ux*folga, fim[1]-uy*folga)
                elemento(faixa(p, q, regra['espessura_m']), base+.06,
                         base+altura-.06, '#dce1e3')
            elemento(faixa(a, b, .09), base+altura-.04, base+altura, '#7d898e')
    for x, y in sorted(montantes):
        r = regra['montante_m']/2
        elemento([(x-r,y-r),(x+r,y-r),(x+r,y+r),(x-r,y+r)],
                 base, base+altura, '#929ca1')
    return geo


def preencher_furos_piso(geo, cfg):
    """Preenche somente pequenos vazios nas regiões revisadas da laje."""
    inv = de_lonlat(cfg['ancora'])
    for regra in cfg.get('preencher_furos_piso', []):
        x0, y0, x1, y1 = regra['regiao_m']
        for f in geo['features']:
            p = f['properties']
            if p.get('tipo') != 'piso' or p['andar'] != regra['andar']:
                continue
            aneis = f['geometry']['coordinates']
            mantidos = aneis[:1]
            for anel in aneis[1:]:
                pontos = [inv(*xy) for xy in anel[:-1]]
                na_regiao = all(x0 <= x <= x1 and y0 <= y <= y1 for x,y in pontos)
                if not (na_regiao and area_anel(pontos) <= regra['area_max_m2']):
                    mantidos.append(anel)
            f['geometry']['coordinates'] = mantidos
    return geo


def manter_codigos(geo, anterior, ancora_anterior=None):
    """Reaproveita o código (ex.: T-012) de cada ambiente do mapa anterior.

    As coletas guardam esse código: ambiente que continua no mesmo lugar da planta
    (mesmo andar, centro a até 3 m, de preferência com o mesmo nome) fica com o código
    antigo; o que é novo de verdade ganha um código depois do maior que já existia.
    A comparação é em metros da planta: mudar a âncora no mapa não troca os códigos.
    """
    def centro(f):
        r = f['properties'].get('rotulo')
        r = json.loads(r) if isinstance(r, str) else r
        return r
    anc_novo = geo['properties'].get('ancora')
    anc_velho = anterior.get('properties', {}).get('ancora') or ancora_anterior or anc_novo
    xy_novo = de_lonlat(anc_novo) if anc_novo else None
    xy_velho = de_lonlat(anc_velho) if anc_velho else None
    velhos = [f for f in anterior.get('features', []) if f['properties'].get('tipo') == 'ambiente']
    novos = [f for f in geo['features'] if f['properties'].get('tipo') == 'ambiente']
    pares = []
    for i, n in enumerate(novos):
        cn = xy_novo(*centro(n))
        for j, v in enumerate(velhos):
            if v['properties']['andar'] != n['properties']['andar']:
                continue
            cv = xy_velho(*centro(v))
            d = math.hypot(cn[0] - cv[0], cn[1] - cv[1])
            mesmo_nome = v['properties'].get('nome') == n['properties'].get('nome')
            if d <= 3 and (mesmo_nome or d <= 1.5):
                pares.append((d - (5 if mesmo_nome else 0), i, j))
    usados_n, usados_v, codigo = set(), set(), {}
    for _, i, j in sorted(pares):
        if i in usados_n or j in usados_v:
            continue
        usados_n.add(i)
        usados_v.add(j)
        codigo[i] = velhos[j]['properties']['id']
    maior = {}
    for v in velhos:
        pre, num = v['properties']['id'].rsplit('-', 1)
        maior[pre] = max(maior.get(pre, 0), int(num))
    for i, n in enumerate(novos):
        pre = n['properties']['id'].rsplit('-', 1)[0]
        if i not in codigo:
            maior[pre] = maior.get(pre, 0) + 1
            codigo[i] = f'{pre}-{maior[pre]:03d}'
        n['id'] = n['properties']['id'] = codigo[i]
    return len(usados_n), len(novos) - len(usados_n), len(velhos) - len(usados_v)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('config')
    ap.add_argument('--saida', required=True)
    ap.add_argument('--conferencia', help='pasta para imagens de conferência da detecção')
    ap.add_argument('--auditoria', help='arquivo Markdown com a auditoria geométrica (planta x mapa)')
    ap.add_argument('--ancora-anterior', help='lat,lon,giro da âncora com que o arquivo de saída existente foi '
                    'gerado (só para arquivo antigo, sem a âncora gravada dentro)')
    ap.add_argument('--codigos-novos', action='store_true',
                    help='numera os ambientes do zero em vez de manter os códigos do arquivo de saída existente')
    args = ap.parse_args()
    geo, relatorio, (auditoria, globais) = gerar(args.config, args.conferencia)
    problemas = [r for r in relatorio if r['status'] in ('conferir', 'falhou')]
    print(f"Salas por carimbo: {sum(r['status'] == 'ok' for r in relatorio)} ok, "
          f"{sum(r['status'] == 'conferir' for r in relatorio)} para conferir, "
          f"{sum(r['status'] == 'falhou' for r in relatorio)} falharam")
    for r in problemas:
        print(f"  [{r['status']}] {r['andar']} · {r['nome']} em {r['em']}: planta {r.get('area_planta')} m², "
              f"obtido {r.get('area_obtida')} m²")
    if args.conferencia:
        Path(args.conferencia, 'relatorio.json').write_text(json.dumps(relatorio, ensure_ascii=False, indent=1), encoding='utf-8')
    if Path(args.saida).exists() and not args.codigos_novos:
        anterior_anc = None
        if args.ancora_anterior:
            la, lo, rot = (float(v) for v in args.ancora_anterior.split(','))
            anterior_anc = {'lat': la, 'lon': lo, 'rotacao_graus': rot}
        mantidos, novos, sumiram = manter_codigos(geo, json.loads(Path(args.saida).read_text(encoding='utf-8')),
                                                  anterior_anc)
        print(f'Códigos: {mantidos} mantidos do mapa anterior, {novos} novos, {sumiram} ambientes antigos sem par')
    cfg_modelos = json.loads(Path(args.config).read_text(encoding='utf-8'))
    if cfg_modelos.get('modelo_patio'):
        if __package__:
            from .modelos_patio import aplicar_modelo_patio
        else:
            from modelos_patio import aplicar_modelo_patio
        aplicar_modelo_patio(geo, cfg_modelos['modelo_patio'], para_lonlat(cfg_modelos['ancora']))
    if __package__:
        from .modelos_acessos import aplicar_escadas, aplicar_rampa_lances
    else:
        from modelos_acessos import aplicar_escadas, aplicar_rampa_lances
    recortar_area_externa(geo, cfg_modelos)
    unificar_circulacao(geo, cfg_modelos)
    aplicar_escadas(geo, cfg_modelos)
    aplicar_acessos_verticais(geo, cfg_modelos)
    preencher_furos_piso(geo, cfg_modelos)
    aplicar_guarda_corpo(geo, cfg_modelos)
    aplicar_protecoes_rampa(geo, cfg_modelos)
    aplicar_rampa_lances(geo, cfg_modelos)
    rebaixar_jardins(geo, cfg_modelos)
    if cfg_modelos.get('paisagismo'):
        if __package__:
            from .modelos_paisagismo import aplicar_paisagismo
        else:
            from modelos_paisagismo import aplicar_paisagismo
        aplicar_paisagismo(geo, cfg_modelos['paisagismo'], para_lonlat(cfg_modelos['ancora']),
                           de_lonlat(cfg_modelos['ancora']))
    if __package__:
        from .geometria import sanear
    else:
        from geometria import sanear
    geo, rel = sanear(geo)
    print('Saneamento:', rel)
    if args.auditoria:
        tot = escrever_auditoria(args.auditoria, auditoria, globais, geo)
        print(f"Auditoria: {tot['APROVADO']} aprovados, {tot['ATENÇÃO']} atenção, {tot['ERRO']} erro -> {args.auditoria}")
    Path(args.saida).parent.mkdir(parents=True, exist_ok=True)
    # Acessos externos (a planta não desenha porta na fachada): ver scripts/marcar_entradas.py.
    cfg_json = json.loads(Path(args.config).read_text(encoding='utf-8'))
    if cfg_json.get('entradas'):
        from scripts.marcar_entradas import aplicar as marcar_entradas
        marcar_entradas(geo, [e['id'] for e in cfg_json['entradas']], bool(cfg_json.get('entradas_somente')))
    Path(args.saida).write_text(json.dumps(geo, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(f'Salvo em {args.saida}')


if __name__ == '__main__':
    main()
