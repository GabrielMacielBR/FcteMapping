"""Gera o mapa interno (GeoJSON) a partir da planta em PDF vetorial.

Uso:
    python -m scripts.planta_para_geojson config/plantas/ued.json \
        --saida frontend/assets/data/ued.geojson [--conferencia PASTA]

Precisa de PyMuPDF só na hora de gerar (pip install pymupdf); o app não usa.

Como funciona:
1. Lê as linhas do PDF e converte para metros com a calibração de cada página
   (origem em pontos e metros por ponto, ver config/plantas/ued.json).
2. Parede é linha que tem outra paralela a 6-30 cm cobrindo boa parte dela.
   Assim mesa, cadeira e cota quase sempre ficam de fora.
3. Liga pontas de parede alinhadas com até 1,35 m de vão (portas) e trata
   cada espaço fechado como um ambiente.
4. Dá nome com o texto do PDF ou com os rótulos manuais do arquivo de
   configuração. Um ambiente com dois nomes é dividido entre eles.
5. Simplifica cada ambiente para blocos retos numa grade de 50 cm.

O resultado é aproximado de propósito: serve para mostrar onde fica cada sala,
banheiro e escada, não para medir. Corrija nomes e categorias no JSON de
configuração (rótulo com "em" = ponto dentro da sala; com "retangulo" =
bloco desenhado à mão, que tem prioridade sobre a detecção) e gere de novo.
"""
import argparse
import json
import math
import re
import unicodedata
from pathlib import Path

import cv2
import numpy as np

R = 20          # pixels por metro na rasterização
GRADE = 0.5     # tamanho da grade dos blocos, em metros
FOLGA = 0.15    # recuo entre blocos vizinhos, em metros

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
    ('sala', ('sala', 'reuniao', 'profs', 'direcao', 'recepcao', 'apoio', 'secretaria', 'coordenacao')),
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


def dentro_de(regra, x, y):
    """A regra de sobra vale só nas regiões dela (ex.: fileiras de escritórios), se houver."""
    return not regra.get('regioes') or any(a <= x <= c and b <= y <= d for a, b, c, d in regra['regioes'])


def salas_por_carimbo(paredes, rotulos, limites, tolerancia=0.2, sobras=(), vazios=()):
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
        if x == 0 or y == 0 or x + w >= W or y + h >= H or not 4 <= area <= 60:
            continue
        reg = lab == k
        ys, xs = np.nonzero(reg)
        (_, (rw, rh), _) = cv2.minAreaRect(np.column_stack([xs, ys]).astype(np.float32))
        if min(rw, rh) < 1.2 * R:
            continue  # faixa estreita: vão entre vigas, brise, sobra de desenho
        cx, cy = X0 + (x + w / 2) / R, Y0 + (y + h / 2) / R
        if any(a <= cx <= c and b <= cy <= d for a, b, c, d in vazios):
            continue  # vazio do pé-direito duplo, passarela aberta, varanda
        regra = next((r for r in sobras if r['area_min'] <= area <= r['area_max'] and dentro_de(r, cx, cy)), {})
        rotulo = {'nome': regra.get('nome'), 'categoria': regra.get('categoria'),
                  'em': [X0 + xs.mean() / R, Y0 + ys.mean() / R]}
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


def contorno(mask, limites, folga=FOLGA, precisao=0.25):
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
        return saida if len(saida) >= 3 else None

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
    m_lat = 110_574.0
    m_lon = 111_320.0 * math.cos(math.radians(lat0))

    def conv(x, y):
        # x para leste, y da prancha para sul; gira em torno da âncora
        e = x * math.cos(ang) + y * math.sin(ang)
        s = -x * math.sin(ang) + y * math.cos(ang)
        return [round(lon0 + e / m_lon, 7), round(lat0 - s / m_lat, 7)]
    return conv


def gerar(config_path, conferencia=None):
    import pymupdf

    cfg = json.loads(Path(config_path).read_text(encoding='utf-8'))
    raiz = Path(config_path).resolve().parents[2]
    doc = pymupdf.open(raiz / cfg['pdf'])
    limites = cfg['limites_m']
    conv = para_lonlat(cfg['ancora'])
    features = []
    andares = []
    relatorio = []
    for andar in cfg['andares']:
        page = doc[andar['pagina']]
        seg, fills, textos = ler_pagina(page, andar)
        paredes = mascara_paredes(seg, fills, limites)
        manuais = andar.get('rotulos', [])
        ignorar = set(andar.get('ignorar_textos', []))
        carimbos = [c for c in carimbos_do_texto(textos, limites) if c['nome'] not in ignorar]
        rotulos = carimbos + [r for r in manuais if 'em' in r]
        formas = [r for r in manuais if 'retangulo' in r or 'poligono' in r or 'circulo' in r]

        # Formas desenhadas à mão (retângulos e polígonos medidos na planta) têm prioridade:
        # viram parede para a detecção automática.
        X0, Y0 = limites[0], limites[1]
        mascaras_manuais = [(r, forma_manual(r, limites, paredes.shape)) for r in formas]
        paredes_reais = paredes.copy()
        for _, m in mascaras_manuais:
            paredes[m] = 255

        salas = []
        for rotulo, mask, info in salas_por_carimbo(paredes, rotulos, limites, sobras=andar.get('sobras', []),
                                                    vazios=andar.get('vazios', [])):
            rotulo['_status'] = info['status']
            relatorio.append({'andar': andar['nome'], 'nome': rotulo.get('nome') or 'Sala sem nome',
                              'em': [round(v, 1) for v in rotulo['em']], **info})
            if mask is not None:
                salas.append((rotulo, preenche(mask, paredes), info))
        salas += [(r, m, {'status': 'manual'}) for r, m in mascaras_manuais]

        def cat_de(rotulo):
            return rotulo.get('categoria') or (categoria(rotulo['nome']) if rotulo.get('nome') else 'sala')

        # Corredores e halls se encostam: crescem sobre paredes e vãos, nunca sobre outra sala.
        ocupado = np.zeros(paredes.shape, bool)
        for rotulo, m, _ in salas:
            if cat_de(rotulo) != 'circulacao':
                ocupado |= m
        k = np.ones((int(0.7 * R) | 1, int(0.7 * R) | 1), np.uint8)
        salas = [(r, (cv2.dilate(m.astype(np.uint8), k) > 0) & ~ocupado if cat_de(r) == 'circulacao' else m, i)
                 for r, m, i in salas]

        itens = []
        for rotulo, mask, info in salas:
            circ = cat_de(rotulo) == 'circulacao'
            folga = 0 if circ else FOLGA
            if 'circulo' in rotulo:
                bloco = contorno(mask, limites, 0.05, precisao=0.04)  # curva: muitos pontos, quase sem recuo
            elif 'poligono' in rotulo:
                bloco = contorno(mask, limites, folga)
            else:
                bloco = blocos(mask, limites, folga=folga)
                # Sala que não é retangular (diagonal, recorte): usa o contorno real.
                if bloco and area_bloco(bloco) < 0.9 * mask.sum() / (R * R) * (0.95 if folga else 1):
                    bloco = contorno(mask, limites, folga) or bloco
            if bloco:
                info['area_bloco'] = round(area_bloco(bloco), 1)
                itens.append((rotulo, bloco))
            elif info['status'] not in ('falhou',):
                rotulo['_status'] = info['status'] = 'falhou'

        # contorno do pavimento: tudo que é prédio, em blocos
        piso = cv2.morphologyEx(paredes, cv2.MORPH_CLOSE, np.ones((int(2 * R), int(2 * R)), np.uint8))
        cheio = piso.copy()
        contornos, _ = cv2.findContours(piso, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        cv2.drawContours(cheio, contornos, -1, 255, -1)
        contorno_piso = blocos(cheio > 0, limites, folga=0)
        if contorno_piso:
            features.append({
                'type': 'Feature',
                'properties': {'tipo': 'piso', 'andar': andar['nivel']},
                'geometry': geometria(contorno_piso, conv),
            })

        cont = 0
        sem_nome = 0
        for rotulo, bloco in sorted(itens, key=lambda it: (round(it[1]['centro'][1] / 3), it[1]['centro'][0])):
            nome = rotulo.get('nome')
            cat = rotulo.get('categoria') or (categoria(nome) if nome else 'sala')
            if cat == 'vazio':
                continue
            if not nome:
                sem_nome += 1
                nome = f'Sala sem nome {sem_nome}'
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
                },
                'geometry': geometria(bloco, conv),
            })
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
                       'aviso': 'Gerado automaticamente a partir da planta; posições e áreas são aproximadas.'},
        'features': features,
    }, relatorio


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('config')
    ap.add_argument('--saida', required=True)
    ap.add_argument('--conferencia', help='pasta para imagens de conferência da detecção')
    args = ap.parse_args()
    geo, relatorio = gerar(args.config, args.conferencia)
    problemas = [r for r in relatorio if r['status'] in ('conferir', 'falhou')]
    print(f"Salas por carimbo: {sum(r['status'] == 'ok' for r in relatorio)} ok, "
          f"{sum(r['status'] == 'conferir' for r in relatorio)} para conferir, "
          f"{sum(r['status'] == 'falhou' for r in relatorio)} falharam")
    for r in problemas:
        print(f"  [{r['status']}] {r['andar']} · {r['nome']} em {r['em']}: planta {r.get('area_planta')} m², "
              f"obtido {r.get('area_obtida')} m²")
    if args.conferencia:
        Path(args.conferencia, 'relatorio.json').write_text(json.dumps(relatorio, ensure_ascii=False, indent=1), encoding='utf-8')
    Path(args.saida).parent.mkdir(parents=True, exist_ok=True)
    Path(args.saida).write_text(json.dumps(geo, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(f'Salvo em {args.saida}')


if __name__ == '__main__':
    main()
