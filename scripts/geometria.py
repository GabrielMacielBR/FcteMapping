"""Saneamento das geometrias geradas para o mapa 3D (plantas internas e exteriores).

O MapLibre só pinta direito polígonos válidos: anel que se cruza ou furo fora do
contorno vira falha no piso, na sala ou no guarda-corpo. Este passo roda no fim de
cada gerador e é idempotente:

- conserta anéis que se cruzam e furos fora do contorno (buffer 0); quando o conserto
  divide a peça, as partes viram feições separadas, exceto em ambiente, que fica com a
  parte maior (o código da sala é único);
- pátio cede espaço aos ambientes que ele invade no mesmo andar (caixa d'água, passarela);
- rótulo fora da sala volta para dentro dela;
- peça com área menor que 0,002 m² é descartada (não aparece e só pesa).
"""
import math

from shapely.geometry import Point, shape

AREA_MIN_M2 = .002


def _m2(geom, lat):
    return geom.area * 111_320 * math.cos(math.radians(lat)) * 110_574


def _arredonda(geom):
    def anel(c):
        return [[round(x, 7), round(y, 7)] for x, y in c]
    return {'type': 'Polygon', 'coordinates': [anel(geom.exterior.coords)] + [anel(i.coords) for i in geom.interiors]}


def _poligonos(geom):
    if geom.geom_type == 'Polygon':
        return [geom]
    if hasattr(geom, 'geoms'):
        return [p for g in geom.geoms for p in _poligonos(g)]
    return []


def sanear(geo, recalcular_area=('patio',), area_min_por_parte=None):
    """Devolve (geo, relatório). `recalcular_area`: categorias cuja área segue a geometria nova."""
    feats = geo['features']
    if not feats:
        return geo, {}
    lat = next(iter(_pontos(feats[0]['geometry'])))[1]
    rel = {'consertadas': 0, 'divididas': 0, 'descartadas': 0, 'rotulos': 0, 'patio_recortado': 0}

    # Pátio cede espaço aos ambientes que ele invade.
    ambientes = [f for f in feats if f['properties'].get('tipo') == 'ambiente' and f['geometry']['type'] == 'Polygon']
    for f in ambientes:
        p = f['properties']
        if p.get('categoria') != 'patio':
            continue
        g = shape(f['geometry']).buffer(0)
        recorte = g
        for o in ambientes:
            if o is f or o['properties'].get('andar') != p.get('andar') or o['properties'].get('rampa_id'):
                continue
            og = shape(o['geometry']).buffer(0)
            if g.intersects(og) and _m2(g.intersection(og), lat) > .3:
                recorte = recorte.difference(og)
        if recorte is not g:
            partes = sorted(_poligonos(recorte), key=lambda x: -x.area)
            if partes:
                f['geometry'] = _arredonda(partes[0])
                rel['patio_recortado'] += 1

    saida = []
    for f in feats:
        gm = f['geometry']
        if gm['type'] != 'Polygon':
            saida.append(f)
            continue
        g = shape(gm)
        partes = [g] if g.is_valid else sorted(_poligonos(g.buffer(0)), key=lambda x: -x.area)
        if not g.is_valid:
            rel['consertadas'] += 1
        minimo = (area_min_por_parte or {}).get(f['properties'].get('parte'), AREA_MIN_M2)
        partes = [x for x in partes if _m2(x, lat) >= minimo]
        if not partes:
            rel['descartadas'] += 1
            continue
        if f['properties'].get('tipo') == 'ambiente':
            partes = partes[:1]
        elif len(partes) > 1:
            rel['divididas'] += 1
        for k, parte in enumerate(partes):
            nova = f if k == 0 else {'type': 'Feature', 'properties': dict(f['properties'])}
            if parte is not g:
                nova['geometry'] = _arredonda(parte)
            saida.append(nova)
    geo['features'] = saida

    for f in saida:
        p = f['properties']
        if p.get('tipo') != 'ambiente' or f['geometry']['type'] != 'Polygon':
            continue
        g = shape(f['geometry'])
        if p.get('rotulo') and not g.buffer(1e-7).contains(Point(p['rotulo'])):
            c = g.representative_point()
            p['rotulo'] = [round(c.x, 7), round(c.y, 7)]
            rel['rotulos'] += 1
        if p.get('categoria') in recalcular_area:
            p['area_m2'] = round(_m2(g, lat), 1)
    return geo, rel


def _pontos(gm):
    c = gm['coordinates']
    if gm['type'] == 'Point':
        return [c]
    while isinstance(c[0][0], list):
        c = c[0]
    return c
