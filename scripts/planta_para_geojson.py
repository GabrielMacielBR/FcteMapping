"""Gera o mapa interno (GeoJSON) a partir da planta em PDF vetorial.

Uso:
    python -m scripts.planta_para_geojson config/plantas/ued.json \
        --saida frontend/assets/data/ued.geojson [--conferencia PASTA]

Precisa de PyMuPDF só na hora de gerar (pip install pymupdf); o app não usa.

Como funciona:
1. Lê as linhas do PDF e converte para metros com a calibração de cada página
   (origem em pontos e metros por ponto, ver config/plantas/ued.json).
2. Parede é linha que tem outra paralela a 7-36 cm cobrindo boa parte dela.
   Assim mesa, cadeira e cota quase sempre ficam de fora.
3. Liga pontas de parede alinhadas com até 1,6 m de vão (portas) e trata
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
    ('circulacao', ('circulacao', 'hall', 'acesso', 'rampa', 'corredor')),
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
    """Marca linhas com outra paralela a 7-36 cm cobrindo 30% delas (faces de parede)."""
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
        while c[i] - c[j0] > 0.36:
            j0 += 1
        j = j0
        while j < len(c) and c[j] - c[i] <= 0.36:
            if 0.07 <= abs(c[j] - c[i]) and b[j] - a[j] >= 0.2:
                cobertura[i] += max(0.0, min(b[i], b[j]) - max(a[i], a[j]))
            j += 1
    marca = np.zeros(len(c), bool)
    marca[ordem] = cobertura >= 0.3 * (b - a)
    return marca


def pontes(seg, eixo):
    """Liga pontas de parede na mesma reta separadas por até 1,6 m (vão de porta)."""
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
            if 0.05 < vao <= 1.6:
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
    hor = (np.abs(dy) < 0.02 * L) & (L > 0.15)
    ver = (np.abs(dx) < 0.02 * L) & (L > 0.15)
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
        manter = max(w, h) >= 15 * R
        if not manter:
            contornos, hier = cv2.findContours(comp, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_SIMPLE)
            if hier is not None:
                for k, hh in enumerate(hier[0]):
                    if hh[3] >= 0:
                        (_, (rw, rh), _) = cv2.minAreaRect(contornos[k])
                        manter |= min(rw, rh) >= 0.8 * R and rw * rh >= 1.5 * R * R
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

    Fecha a máscara com 1,6 m, mas só cresce sobre pixels de parede: nunca invade
    outro ambiente.
    """
    ys, xs = np.nonzero(mask)
    m = int(2 * R)
    y0, y1 = max(0, ys.min() - m), ys.max() + m + 1
    x0, x1 = max(0, xs.min() - m), xs.max() + m + 1
    sub = mask[y0:y1, x0:x1].astype(np.uint8)
    k = cv2.getStructuringElement(cv2.MORPH_RECT, (int(1.6 * R), int(1.6 * R)))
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
    if celulas.sum() < 4:
        return None
    # Só retângulos grandes: some com degrau de diagonal e sobra de desenho.
    rets = retangulos_maximos(celulas)
    if not rets:
        return None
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
    for andar in cfg['andares']:
        page = doc[andar['pagina']]
        seg, fills, textos = ler_pagina(page, andar)
        paredes = mascara_paredes(seg, fills, limites)
        manuais = andar.get('rotulos', [])
        ignorar = set(andar.get('ignorar_textos', []))
        rotulos = [r for r in rotulos_do_texto(textos, limites) if r['nome'] not in ignorar]
        rotulos += [r for r in manuais if 'em' in r]
        retangulos = [r for r in manuais if 'retangulo' in r]

        # Retângulos manuais têm prioridade: viram parede para a detecção.
        X0, Y0 = limites[0], limites[1]
        for r in retangulos:
            x0, y0, x1, y1 = r['retangulo']
            cv2.rectangle(paredes, (int((x0 - X0) * R), int((y0 - Y0) * R)),
                          (int((x1 - X0) * R), int((y1 - Y0) * R)), 255, -1)

        itens = []
        for rotulo, mask in ambientes(paredes, rotulos, limites):
            bloco = blocos(mask, limites)
            if bloco:
                itens.append((rotulo, bloco))
        itens += [(r, retangulo(r)) for r in retangulos]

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
            cat = rotulo.get('categoria') or (categoria(nome) if nome else 'outro')
            if cat == 'vazio':
                continue
            if not nome:
                sem_nome += 1
                nome = f'Ambiente sem nome {sem_nome}'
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
            img = cv2.cvtColor(255 - paredes, cv2.COLOR_GRAY2BGR)
            cores = np.random.default_rng(1)
            for rotulo, bloco in itens:
                aneis = [np.array([[(x - X0) * R, (y - Y0) * R] for x, y in a], np.int32) for a in bloco['aneis']]
                cv2.fillPoly(img, aneis, [int(v) for v in cores.integers(80, 230, 3)])
                if rotulo.get('nome'):
                    cx, cy = int((bloco['centro'][0] - X0) * R), int((bloco['centro'][1] - Y0) * R)
                    cv2.putText(img, rotulo['nome'][:18], (int(cx) - 40, int(cy)), cv2.FONT_HERSHEY_SIMPLEX, 0.35, (0, 0, 0), 1)
            cv2.imwrite(str(Path(conferencia) / f"conferencia_{andar['codigo']}.png"), img)

    return {
        'type': 'FeatureCollection',
        'properties': {'predio': cfg['predio'], 'andares': andares, 'fonte': cfg['pdf'],
                       'aviso': 'Gerado automaticamente a partir da planta; posições e áreas são aproximadas.'},
        'features': features,
    }


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('config')
    ap.add_argument('--saida', required=True)
    ap.add_argument('--conferencia', help='pasta para imagens de conferência da detecção')
    args = ap.parse_args()
    geo = gerar(args.config, args.conferencia)
    Path(args.saida).parent.mkdir(parents=True, exist_ok=True)
    Path(args.saida).write_text(json.dumps(geo, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(f'Salvo em {args.saida}')


if __name__ == '__main__':
    main()
