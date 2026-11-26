"""Gera o mapa do campus (prédios em 3D, estacionamentos, quadra, caminhos) a partir do OpenStreetMap.

Uso:
    python -m scripts.campus_osm --saida frontend/public/assets/data/campus.geojson [--entrada osm.json]

Sem --entrada, baixa o recorte do campus pela API do OSM (uma chamada, caixa pequena).
Os dados são do OpenStreetMap (© colaboradores do OpenStreetMap, licença ODbL): a
atribuição vai junto no arquivo e aparece no mapa.

Cada prédio sai com altura (tag height, ou andares x 3 m), nome e, quando há mapa
interno (config/plantas/predios.json), o id dele em "predio".

- config/predios_identificados.json (quando existe) dá id de prédio e nome aos contornos
  sem nome do OSM, pelo id do OSM ou pelo centroide: é por esse "predio" que o mapa
  liga o contorno ao mapa interno (/api/plantas).
- Contorno quase todo dentro de outro (o OSM tem "lab" desenhado dentro do galpão)
  sai do mapa; o nome passa para o de fora quando ele não tem.
- Prédio com exterior modelado (exteriores.geojson) fica com a altura do modelo
  (telhado principal), para o painel mostrar a mesma altura que se vê no 3D.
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
NOMES = {'ru': 'RU - Restaurante Universitário'}
# Poligonal oficial do lote (CONPLAN 2023). Sem ela, vale o contorno do OSM.
POLIGONAL = RAIZ / 'config' / 'campus_poligonal.json'

IDENTIFICADOS = RAIZ / 'config' / 'predios_identificados.json'
EXTERIORES = RAIZ / 'frontend' / 'public' / 'assets' / 'data' / 'exteriores.geojson'
# Partes do exterior que formam o volume principal (sem torres, caixas d'água e painéis).
PARTES_CORPO = ('corpo', 'cobertura', 'laje', 'nave', 'balanco', 'auditorio', 'base')

# Nome no OSM -> id do mapa interno (config/plantas/predios.json).
PREDIOS = {
    'ued': ('ued',),
    'uac': ('uac',),
    'ldtea': ('ldtea',),
}
# Prédio cujo nome no OSM não é o que a equipe usa: casa pelo contorno (way).
PREDIOS_POR_WAY = {302367610: 'ru'}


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


def _area(anel):
    return abs(sum(a[0] * b[1] - b[0] * a[1] for a, b in zip(anel, anel[1:]))) / 2


def _fracao_dentro(menor, maior):
    """Fração da área de `menor` dentro de `maior` (shapely; 0 se não houver)."""
    from shapely.geometry import Polygon
    a, b = Polygon(menor).buffer(0), Polygon(maior).buffer(0)
    return a.intersection(b).area / a.area if a.area else 0.


def tirar_contidos(feicoes):
    """Remove o prédio desenhado dentro de outro (≥ 85% da área): no 3D os dois blocos
    se sobrepõem e as faces piscam. O nome do de dentro passa para o de fora sem nome."""
    predios = [f for f in feicoes if f['properties']['tipo'] == 'predio']
    fora = set()
    for f in predios:
        for g in predios:
            if f is g or id(g) in fora or _area(f['geometry']['coordinates'][0]) >= _area(g['geometry']['coordinates'][0]):
                continue
            if _fracao_dentro(f['geometry']['coordinates'][0], g['geometry']['coordinates'][0]) >= .85:
                if not g['properties'].get('nome') and f['properties'].get('nome'):
                    g['properties']['nome'] = f['properties']['nome']
                fora.add(id(f))
                break
    return [f for f in feicoes if id(f) not in fora]


def _ler_identificados(caminho=IDENTIFICADOS):
    """Lista de {osm, centroide, predio, nome} em formatos tolerantes (lista, {"predios": [...]}
    ou {id_osm: {...}}); id do OSM como "osm-w123", "w123" ou 123."""
    if not caminho.exists():
        return []
    dados = json.loads(caminho.read_text(encoding='utf-8'))
    if isinstance(dados, dict):
        lista = dados.get('predios') or dados.get('identificados')
        if lista is None:
            lista = [{'osm': k, **v} for k, v in dados.items() if isinstance(v, dict)]
    else:
        lista = dados
    saida = []
    for item in lista:
        if not isinstance(item, dict):
            continue
        osm = item.get('osm') or item.get('osm_id') or item.get('id_osm') or item.get('id')
        if osm is not None:
            osm = str(osm)
            if osm.isdigit():
                osm = 'w' + osm
            if not osm.startswith('osm-'):
                osm = 'osm-' + osm
        centro_ = item.get('centroide') or item.get('centro')
        predio = item.get('predio') or item.get('predio_id')
        if predio or item.get('nome'):
            saida.append({'osm': osm, 'centro': centro_, 'predio': predio, 'nome': item.get('nome'),
                          'contorno': item.get('contorno')})
    return saida


def aplicar_identificados(feicoes, identificados):
    """Põe "predio" e "nome" nos contornos identificados: pelo id do OSM e, sem ele,
    pelo contorno que contém o centroide (ou o mais perto, até 10 m)."""
    predios = [f for f in feicoes if f['properties']['tipo'] == 'predio']
    por_id = {f['properties']['id']: f for f in predios}
    usados = 0
    for item in identificados:
        f = por_id.get(item['osm'])
        if f is None and item.get('centro'):
            c = tuple(item['centro'])
            f = next((g for g in predios if dentro(c, g['geometry']['coordinates'][0])), None)
            if f is None:
                kx = 111_320 * math.cos(math.radians(c[1]))
                perto = min(predios, key=lambda g: math.dist(
                    ((centro(g['geometry']['coordinates'][0])[0] - c[0]) * kx, (centro(g['geometry']['coordinates'][0])[1] - c[1]) * 110_574), (0, 0)))
                cg = centro(perto['geometry']['coordinates'][0])
                if math.hypot((cg[0] - c[0]) * kx, (cg[1] - c[1]) * 110_574) <= 10:
                    f = perto
        if f is None:
            continue
        if item.get('predio'):
            f['properties']['predio'] = item['predio']
        if item.get('nome'):
            f['properties']['nome'] = item['nome']
        if item.get('contorno'):
            # Contorno medido no satélite (o do OSM está errado): anel lon/lat fechado.
            anel = [list(map(float, q)) for q in item['contorno']]
            if anel[0] != anel[-1]:
                anel.append(anel[0])
            f['geometry'] = {'type': 'Polygon', 'coordinates': [anel]}
        usados += 1
    return usados


def alturas_dos_modelos(feicoes, caminho=EXTERIORES):
    """Altura do prédio = topo do volume principal do exterior modelado, quando há."""
    if not caminho.exists():
        return
    topo = {}
    for f in json.loads(caminho.read_text(encoding='utf-8'))['features']:
        p = f['properties']
        if p.get('parte') in PARTES_CORPO:
            topo[p['predio']] = max(topo.get(p['predio'], 0), p['altura_m'])
    for f in feicoes:
        p = f['properties']
        chave = p.get('predio') or p.get('id')
        if p['tipo'] == 'predio' and chave in topo:
            p['altura'] = round(topo[chave], 2)


def construido(feicoes):
    # Só os prédios com mapa interno, estacionamentos e quadra: galpões soltos no lote
    # não devem afastar a câmera inicial.
    pts = [p for f in feicoes if f['properties']['tipo'] in ('estacionamento', 'quadra')
           or (f['properties']['tipo'] == 'predio' and f['properties'].get('predio'))
           for p in f['geometry']['coordinates'][0]]
    return [[round(min(p[0] for p in pts), 6), round(min(p[1] for p in pts), 6)],
            [round(max(p[0] for p in pts), 6), round(max(p[1] for p in pts), 6)]]


def objetos_removidos(caminho=IDENTIFICADOS):
    """Contornos descartados pela equipe, mesmo que continuem no mapa público do OSM."""
    if not caminho.exists():
        return set()
    dados = json.loads(caminho.read_text(encoding='utf-8'))
    return set(dados.get('removidos', [])) if isinstance(dados, dict) else set()


def recortar_caminhos_desativados(feicoes, caminho=RAIZ / 'config/campus_caminhos.json'):
    """Não devolver ao mapa ou ao roteador a rede de caminhos descartada pela equipe."""
    from shapely.geometry import Polygon, mapping, shape
    from shapely.ops import unary_union
    if not caminho.exists():
        return feicoes
    areas = json.loads(caminho.read_text(encoding='utf-8')).get('areas_desativadas', [])
    if not areas:
        return feicoes
    zona = unary_union([Polygon(a['poligono']) for a in areas])
    saida = []
    for f in feicoes:
        if f['properties']['tipo'] not in ('caminho', 'via'):
            saida.append(f)
            continue
        restante = shape(f['geometry']).difference(zona)
        partes = [restante] if restante.geom_type == 'LineString' else getattr(restante, 'geoms', [])
        saida.extend({**f, 'geometry': mapping(g)} for g in partes if not g.is_empty and g.geom_type == 'LineString')
    return saida


def gerar(dados):
    removidos = objetos_removidos()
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
        if f"osm-{e['type'][0]}{e['id']}" in removidos:
            continue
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
            predio = PREDIOS_POR_WAY.get(e['id']) if e['type'] == 'way' else None
            predio = predio or next((pid for pid, chaves in PREDIOS.items()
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
    feicoes = recortar_caminhos_desativados(tirar_contidos(feicoes))
    aplicar_identificados(feicoes, _ler_identificados())
    alturas_dos_modelos(feicoes)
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
