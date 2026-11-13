"""Escadas por lances e rampas com patamares, no mesmo formato das da UAC.

- 'escadas_modeladas': troca os degraus fatiados automaticamente (sentido não lido
  da planta) por lances e patamares na ordem real de subida. Cada escada tem
  "segmentos" em sequência: {"lance": [x0,y0,x1,y1], "eixo": "x"|"y", "sentido": 1|-1,
  "espelhos": n} ou {"patamar": [x0,y0,x1,y1]}. "sentido" 1 sobe para x (ou y) maior.
- 'rampa_lances': tabuleiro em faixas curtas ('rampa_trecho') por um trajeto de nós
  [x, y, cota], com cota constante nos patamares, guarda-corpo de chapa perfurada
  com corrimão e vão aberto na laje do superior.
"""
import math

if __package__:
    from .planta_para_geojson import de_lonlat, geometria, para_lonlat
else:
    from planta_para_geojson import de_lonlat, geometria, para_lonlat


def _retangulo(r):
    x0, y0, x1, y1 = r
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]


def _centro_em(f, inv, r):
    pontos = [inv(*xy) for xy in f['geometry']['coordinates'][0][:-1]]
    cx = sum(x for x, _ in pontos)/len(pontos)
    cy = sum(y for _, y in pontos)/len(pontos)
    return r[0] <= cx <= r[2] and r[1] <= cy <= r[3]


def aplicar_escadas(geo, cfg):
    regras = cfg.get('escadas_modeladas', [])
    if not regras:
        return geo
    conv, inv = para_lonlat(cfg['ancora']), de_lonlat(cfg['ancora'])
    altura = cfg['pe_direito_m']
    niveis = [a['nivel'] for a in cfg['andares']]
    for regra in regras:
        area = regra['area_m']
        geo['features'] = [f for f in geo['features']
                           if not (f['properties'].get('tipo') == 'degrau'
                                   and (_centro_em(f, inv, area) or _centro_em(f, inv, regra['chegada_m'])))]
        total = sum(s.get('espelhos', 0) for s in regra['segmentos'])
        for andar in niveis:
            feitos = 0
            for n, seg in enumerate(regra['segmentos']):
                codigo = regra['codigo_terreo'] if andar == regra['andar_origem'] else regra['codigo_superior']

                def peca(rect, subida, parte):
                    geo['features'].append({'type': 'Feature', 'properties': {
                        'tipo': 'degrau', 'andar': andar, 'andar_origem': regra['andar_origem'],
                        'subida': round(subida, 4), 'base_subida': round(max(0, subida - .15/altura), 4),
                        'altura_escada': altura, 'parte_escada': parte, 'ambiente_id': codigo},
                        'geometry': geometria({'aneis': [_retangulo(rect)]}, conv)})
                if 'patamar' in seg:
                    peca(seg['patamar'], feitos/total, f'patamar-{n+1}')
                    continue
                x0, y0, x1, y1 = seg['lance']
                pisos = seg['espelhos'] - 1
                for i in range(pisos):
                    j = i if seg['sentido'] > 0 else pisos - 1 - i
                    if seg['eixo'] == 'x':
                        r = [x0 + j*(x1-x0)/pisos, y0, x0 + (j+1)*(x1-x0)/pisos, y1]
                    else:
                        r = [x0, y0 + j*(y1-y0)/pisos, x1, y0 + (j+1)*(y1-y0)/pisos]
                    peca(r, (feitos + i + 1)/total, f'lance-{n+1}')
                feitos += seg['espelhos']
        # Chegada: a escada do superior vira só o patamar de chegada e a laje abre sobre os lances.
        chegada = regra['chegada_m']
        for andar in niveis:
            codigo = regra['codigo_terreo'] if andar == regra['andar_origem'] else regra['codigo_superior']
            geo['features'].append({'type': 'Feature', 'properties': {
                'tipo': 'degrau', 'andar': andar, 'andar_origem': regra['andar_origem'],
                'subida': 1.0, 'base_subida': round(1 - .16/altura, 4), 'altura_escada': altura,
                'parte_escada': 'patamar-superior', 'ambiente_id': codigo},
                'geometry': geometria({'aneis': [_retangulo(chegada)]}, conv)})
        furo = geometria({'aneis': [_retangulo(regra['abertura_m'])]}, conv)['coordinates'][0]
        for f in geo['features']:
            p = f['properties']
            if p.get('tipo') == 'piso' and p['andar'] == regra['andar_chegada'] \
                    and furo not in f['geometry']['coordinates'][1:]:
                f['geometry']['coordinates'].append(furo)
            if p.get('tipo') == 'ambiente' and p.get('id') == regra['codigo_superior']:
                f['geometry'] = geometria({'aneis': [_retangulo(chegada)]}, conv)
                p['rotulo'] = conv((chegada[0]+chegada[2])/2, (chegada[1]+chegada[3])/2)
    return geo


def _bordas(pontos, largura):
    """Bordas esquerda e direita de um trajeto, com cantos em meia-esquadria."""
    normais = []
    for a, b in zip(pontos, pontos[1:]):
        d = math.dist(a, b)
        normais.append((-(b[1]-a[1])/d, (b[0]-a[0])/d))
    bordas = []
    for i, (x, y) in enumerate(pontos):
        n1, n2 = normais[max(0, i-1)], normais[min(i, len(normais)-1)]
        nx, ny = n1[0]+n2[0], n1[1]+n2[1]
        fator = largura / max(.5, 1 + n1[0]*n2[0] + n1[1]*n2[1]) / 2
        bordas.append(((x+nx*fator, y+ny*fator), (x-nx*fator, y-ny*fator)))
    return bordas


def aplicar_rampa_lances(geo, cfg):
    """Aceita 'rampa_lances' (uma rampa) ou 'rampas_lances' (lista)."""
    regras = cfg.get('rampas_lances') or ([cfg['rampa_lances']] if cfg.get('rampa_lances') else [])
    for regra in regras:
        _rampa(geo, cfg, regra)
    return geo


def _rampa(geo, cfg, regra):
    conv = para_lonlat(cfg['ancora'])
    modelo = regra['id']
    geo['features'] = [f for f in geo['features'] if f['properties'].get('rampa_id') != modelo
                       or f['properties'].get('tipo') == 'ambiente']
    for f in geo['features']:
        if f['properties'].get('id') in regra['ambientes']:
            f['properties']['rampa_id'] = modelo

    # Trajeto subdividido em passos curtos; a cota de cada ponto vem dos nós.
    passo, pontos, cotas = regra.get('passo_m', .25), [], []
    for (xa, ya, za), (xb, yb, zb) in zip(regra['nos'], regra['nos'][1:]):
        n = max(1, math.ceil(math.dist((xa, ya), (xb, yb))/passo))
        for i in range(n):
            pontos.append((xa + (xb-xa)*i/n, ya + (yb-ya)*i/n))
            cotas.append(za + (zb-za)*i/n)
    x, y, z = regra['nos'][-1]
    pontos.append((x, y))
    cotas.append(z)
    bordas = _bordas(pontos, regra['largura_m'])
    guarda = regra['guarda']
    espessura = regra.get('espessura_m', .16)
    niveis = regra.get('andares', [a['nivel'] for a in cfg['andares']])
    # 'esquerda' e 'direita' no sentido do trajeto, do primeiro nó para o último.
    lados_com_guarda = regra.get('guarda_lados', ['esquerda', 'direita'])

    def trecho(andar, pts, base, topo, cor=None, parte='tabuleiro'):
        geo['features'].append({'type': 'Feature', 'properties': {
            'tipo': 'rampa_trecho', 'andar': andar, 'andar_origem': regra['andar_origem'],
            'rampa_id': modelo, 'base_m': round(max(0, base), 4), 'altura_m': round(topo, 4),
            **({'cor_hex': cor} if cor else {}), 'parte_escada': parte},
            'geometry': geometria({'aneis': [pts]}, conv)})

    def recuo(a, b, t):
        return (a[0]+(b[0]-a[0])*t, a[1]+(b[1]-a[1])*t)

    sem_guarda = [tuple(t) for t in regra.get('sem_guarda_entre_nos', [])]
    limites = []  # índice do primeiro ponto de cada trecho entre nós
    k = 0
    for (xa, ya, _), (xb, yb, _) in zip(regra['nos'], regra['nos'][1:]):
        limites.append(k)
        k += max(1, math.ceil(math.dist((xa, ya), (xb, yb))/passo))
    for andar in niveis:
        for i in range(len(pontos)-1):
            (e0, d0), (e1, d1) = bordas[i], bordas[i+1]
            topo = max(cotas[i], cotas[i+1])
            trecho(andar, [e0, e1, d1, d0], topo-espessura, topo)
            no = max(j for j, ini in enumerate(limites) if ini <= i)
            if (no, no+1) in sem_guarda:
                continue
            fracao = guarda['espessura_m']/regra['largura_m']
            lados = [('esquerda', (e0, e1, d0, d1)), ('direita', (d0, d1, e0, e1))]
            for a0, a1, b0, b1 in [v for k, v in lados if k in lados_com_guarda]:
                pts = [a0, a1, recuo(a1, b1, fracao), recuo(a0, b0, fracao)]
                trecho(andar, pts, cotas[i]+.03, max(cotas[i], cotas[i+1])+guarda['altura_m']-.06,
                       guarda['cor'], 'guarda')
                corr = [a0, a1, recuo(a1, b1, fracao*1.8), recuo(a0, b0, fracao*1.8)]
                trecho(andar, corr, max(cotas[i], cotas[i+1])+guarda['altura_m']-.07,
                       max(cotas[i], cotas[i+1])+guarda['altura_m'], guarda['cor_corrimao'], 'corrimao')

    # Vão na laje do superior sobre a subida; o patamar de chegada fica com laje.
    if not regra.get('vao_superior_m'):
        return geo
    furo = geometria({'aneis': [_retangulo(regra['vao_superior_m'])]}, conv)['coordinates'][0]
    for f in geo['features']:
        p = f['properties']
        if p.get('tipo') == 'piso' and p['andar'] == regra['andar_chegada'] and furo not in f['geometry']['coordinates'][1:]:
            f['geometry']['coordinates'].append(furo)
    return geo
