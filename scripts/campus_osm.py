"""Gera o mapa do campus (prédios em 3D, estacionamentos, quadra, caminhos) a partir do OpenStreetMap.

Uso:
    python -m scripts.campus_osm --saida frontend/public/assets/data/campus.geojson [--entrada osm.json]

Sem --entrada, baixa o recorte do campus pela API do OSM (uma chamada, caixa pequena).
Os dados são do OpenStreetMap (© colaboradores do OpenStreetMap, licença ODbL): a
atribuição vai junto no arquivo e aparece no mapa.

Cada prédio sai com altura (tag height, ou andares x 3 m), nome e, quando há mapa
interno (config/plantas/predios.json), o id dele em "predio".
"""
import argparse
import json
import math
import unicodedata
from pathlib import Path

import httpx

RAIZ = Path(__file__).resolve().parents[1]
CAIXA = (-48.0525, -15.9985, -48.0395, -15.9855)  # oeste, sul, leste, norte (inclui o lote oficial)
CAMPUS_WAY = 271258999  # amenity=university "UnB - Campus do Gama"
AGENTE = 'ColetaFCTE/1.0 (mapa do campus, uso academico)'

# Nome mostrado no mapa quando o do OSM não é o que a equipe usa.
NOMES = {'mesp': 'RU - Restaurante Universitário (MESP)'}
# Poligonal oficial do lote (CONPLAN 2023). Sem ela, vale o contorno do OSM.
POLIGONAL = RAIZ / 'config' / 'campus_poligonal.json'

# Nome no OSM -> id do mapa interno (config/plantas/predios.json).
PREDIOS = {
    'ued': ('ued',),
    'uac': ('uac',),
    'ldtea': ('ldtea',),
    'mesp': ('mesp',),
}


def sem_acento(t):
    return ''.join(c for c in unicodedata.normalize('NFD', t.lower()) if unicodedata.category(c) != 'Mn')


def baixar():
    url = 'https://api.openstreetmap.org/api/0.6/map.json?bbox=' + ','.join(str(v) for v in CAIXA)
    r = httpx.get(url, headers={'User-Agent': AGENTE}, timeout=90)
    r.raise_for_status()
    return r.json()


def aneis_da_relacao(rel, caminhos):
    """Junta os ways 'outer' de um multipolígono em anéis fechados (e 'inner' em furos)."""
    def juntar(papel):
        pedacos = [list(caminhos[m['ref']]) for m in rel.get('members', [])
                   if m['type'] == 'way' and m.get('role', 'outer') == papel and m['ref'] in caminhos]
        aneis = []
        while pedacos:
            anel = pedacos.pop(0)
            mudou = True
            while anel[0] != anel[-1] and mudou:
                mudou = False
                for i, p in enumerate(pedacos):
                    if p[0] == anel[-1]:
                        anel += p[1:]
                    elif p[-1] == anel[-1]:
                        anel += p[::-1][1:]
                    elif p[-1] == anel[0]:
                        anel = p[:-1] + anel
                    elif p[0] == anel[0]:
                        anel = p[::-1][:-1] + anel
                    else:
                        continue
                    pedacos.pop(i)
                    mudou = True
                    break
            if len(anel) >= 4 and anel[0] == anel[-1]:
                aneis.append(anel)
        return aneis
    return juntar('outer'), juntar('inner')


def dentro(pt, anel):
    x, y = pt
    d = False
    for (x1, y1), (x2, y2) in zip(anel, anel[1:]):
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            d = not d
    return d


def centro(anel):
    return (sum(p[0] for p in anel[:-1]) / (len(anel) - 1), sum(p[1] for p in anel[:-1]) / (len(anel) - 1))


def perto_do_campus(anel, campus, folga_m=40):
    """Dentro do contorno do campus ou a até `folga_m` dele (prédio na divisa)."""
    c = centro(anel)
    if dentro(c, campus):
        return True
    kx = 111_320 * math.cos(math.radians(c[1]))
    ky = 110_574
    for (x1, y1), (x2, y2) in zip(campus, campus[1:]):
        ax, ay = (x1 - c[0]) * kx, (y1 - c[1]) * ky
        bx, by = (x2 - c[0]) * kx, (y2 - c[1]) * ky
        dx, dy = bx - ax, by - ay
        t = max(0, min(1, -(ax * dx + ay * dy) / ((dx * dx + dy * dy) or 1)))
        if math.hypot(ax + t * dx, ay + t * dy) <= folga_m:
            return True
    return False


def construido(feicoes):
    # Só os prédios com mapa interno, estacionamentos e quadra: galpões soltos no lote
    # não devem afastar a câmera inicial.
    pts = [p for f in feicoes if f['properties']['tipo'] in ('estacionamento', 'quadra')
           or (f['properties']['tipo'] == 'predio' and f['properties'].get('predio'))
           for p in f['geometry']['coordinates'][0]]
    return [[round(min(p[0] for p in pts), 6), round(min(p[1] for p in pts), 6)],
            [round(max(p[0] for p in pts), 6), round(max(p[1] for p in pts), 6)]]


def gerar(dados):
    nos = {e['id']: (round(e['lon'], 7), round(e['lat'], 7)) for e in dados['elements'] if e['type'] == 'node'}
    caminhos = {e['id']: [nos[n] for n in e['nodes'] if n in nos] for e in dados['elements'] if e['type'] == 'way'}
    tags = {(e['type'], e['id']): e.get('tags', {}) for e in dados['elements']}
    campus = caminhos[CAMPUS_WAY]
    if POLIGONAL.exists():
        campus = [tuple(p) for p in json.loads(POLIGONAL.read_text(encoding='utf-8'))['coordinates']]
    feicoes = [{'type': 'Feature', 'properties': {'tipo': 'campus', 'nome': 'UnB - Campus do Gama (FCTE)'},
                'geometry': {'type': 'Polygon', 'coordinates': [campus]}}]

    def area(tipo, aneis, props):
        feicoes.append({'type': 'Feature', 'properties': {'tipo': tipo, **props},
                        'geometry': {'type': 'Polygon', 'coordinates': aneis}})

    for e in dados['elements']:
        t = e.get('tags', {})
        if e['type'] == 'way':
            anel = caminhos[e['id']]
            fechado = len(anel) >= 4 and anel[0] == anel[-1]
            aneis = [anel]
        elif e['type'] == 'relation' and t.get('type') == 'multipolygon':
            externos, internos = aneis_da_relacao(e, caminhos)
            if not externos:
                continue
            anel = max(externos, key=len)
            aneis = [anel] + [f for f in internos if dentro(f[0], anel)]
            fechado = True
        else:
            continue
        nome = t.get('name')
        if 'building' in t and fechado and perto_do_campus(anel, campus):
            altura = float(t['height']) if t.get('height') else 3.0 * float(t.get('building:levels', 1))
            predio = next((pid for pid, chaves in PREDIOS.items()
                           if nome and any(sem_acento(nome).startswith(k) for k in chaves)), None)
            area('predio', aneis, {'id': f"osm-{e['type'][0]}{e['id']}", 'nome': NOMES.get(predio, nome),
                                   'altura': round(altura, 2), 'andares': int(float(t.get('building:levels', 1))),
                                   **({'predio': predio} if predio else {})})
        elif t.get('amenity') == 'parking' and fechado and perto_do_campus(anel, campus):
            area('estacionamento', aneis, {'id': f"osm-{e['type'][0]}{e['id']}", 'nome': nome or 'Estacionamento'})
        elif t.get('leisure') == 'pitch' and fechado and perto_do_campus(anel, campus):
            area('quadra', aneis, {'id': f"osm-{e['type'][0]}{e['id']}", 'nome': nome or 'Quadra', 'predio': 'quadra'})
        elif t.get('leisure') in ('park', 'garden') and fechado and perto_do_campus(anel, campus):
            area('praca', aneis, {'id': f"osm-{e['type'][0]}{e['id']}", 'nome': nome})
        elif t.get('leisure') == 'swimming_pool' and fechado and perto_do_campus(anel, campus):
            area('piscina', aneis, {'id': f"osm-{e['type'][0]}{e['id']}", 'nome': nome or 'Piscina'})
        elif 'highway' in t and e['type'] == 'way' and not fechado:
            hw = t['highway']
            if hw in ('footway', 'path', 'pedestrian', 'steps', 'cycleway'):
                tipo = 'caminho'
            elif hw in ('service', 'residential', 'unclassified', 'tertiary', 'tertiary_link', 'living_street'):
                tipo = 'via'
            elif hw in ('primary', 'primary_link', 'trunk', 'secondary', 'busway'):
                tipo = 'rodovia'
            else:
                continue
            # Só os trechos dentro do campus (ou a até 40 m dele); rodovia passa inteira na frente.
            folga = 400 if tipo == 'rodovia' else 40
            trecho = []
            for p in anel + [None]:
                if p is not None and perto_do_campus([p, p, p, p], campus, folga_m=folga):
                    trecho.append(p)
                    continue
                if len(trecho) >= 2:
                    feicoes.append({'type': 'Feature', 'properties': {'tipo': tipo, 'nome': nome},
                                    'geometry': {'type': 'LineString', 'coordinates': trecho}})
                trecho = []
    return {
        'type': 'FeatureCollection',
        'properties': {
            'fonte': 'OpenStreetMap', 'atribuicao': '© colaboradores do OpenStreetMap (ODbL)',
            'centro': [round(v, 6) for v in centro(campus)],
            # Enquadramento inicial: prédios, estacionamentos e quadra (o campus inclui o cerrado ao sul).
            'construido': construido(feicoes),
        },
        'features': feicoes,
    }


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--saida', required=True)
    ap.add_argument('--entrada', help='JSON da API do OSM já baixado (map.json)')
    args = ap.parse_args()
    dados = json.loads(Path(args.entrada).read_text(encoding='utf-8')) if args.entrada else baixar()
    geo = gerar(dados)
    cont = {}
    for f in geo['features']:
        cont[f['properties']['tipo']] = cont.get(f['properties']['tipo'], 0) + 1
    Path(args.saida).write_text(json.dumps(geo, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(cont)
    for f in geo['features']:
        if f['properties'].get('predio'):
            print(' ', f['properties']['predio'], f['properties'].get('nome'), f['properties'].get('altura'))


if __name__ == '__main__':
    main()
