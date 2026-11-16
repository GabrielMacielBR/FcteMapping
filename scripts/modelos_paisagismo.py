"""Vegetação e luminárias do pátio, em metros locais e na cota real dos jardins."""
import math

if __package__:
    from .modelos_patio import faixa, ponto_no_anel
else:
    from modelos_patio import faixa, ponto_no_anel

# Topo de cada categoria quando o ambiente não tem altura própria (frontend/src/shared/ambientes.ts).
ALTURA_CATEGORIA = {'jardim': .45, 'patio': .2, 'circulacao': .2, 'rampa': .7}


def aplicar_paisagismo(geo, regra, conv, inv=None):
    """Recria somente a decoração; os ambientes e seus IDs permanecem intactos.

    `inv` (lon/lat -> metros) só é preciso para espalhar arbustos sozinhos num jardim.
    """
    modelo = regra.get('modelo_id', 'uac-paisagismo')
    geo['features'] = [f for f in geo['features'] if f['properties'].get('modelo_id') != modelo]
    ambientes = {f['properties']['id']: f for f in geo['features']
                 if f['properties'].get('tipo') == 'ambiente'
                 and f['properties']['andar'] == regra['andar']}

    def solo_de(ambiente):
        p = ambiente['properties']
        if p.get('altura_m') is not None:
            return p['altura_m']
        return ALTURA_CATEGORIA.get(p.get('categoria'), .2)

    def cabe(codigo, centro, raio):
        aneis = ambientes[codigo]['geometry']['coordinates']
        for i in range(12):
            a = i*math.tau/12
            ponto = conv(centro[0]+raio*math.cos(a), centro[1]+raio*math.sin(a))
            if not ponto_no_anel(ponto, aneis[0]) or any(ponto_no_anel(ponto, r) for r in aneis[1:]):
                return False
        return True

    def conferir(codigo, centro, raio):
        if not cabe(codigo, centro, raio):
            raise ValueError(f'Paisagismo fora do ambiente {codigo}: {centro}')
        return solo_de(ambientes[codigo])

    def peca(pontos, base, topo, cor, codigo):
        anel = [conv(*p) for p in pontos]
        geo['features'].append({'type': 'Feature', 'properties': {
            'tipo': 'elemento_3d', 'andar': regra['andar'], 'modelo_id': modelo,
            'ambiente_id': codigo, 'categoria': 'jardim',
            'base_m': round(base, 4), 'altura_m': round(topo, 4),
            'cor_hex': cor, 'altura_estimada': True},
            'geometry': {'type': 'Polygon', 'coordinates': [anel+[anel[0]]]}})

    def cilindro(centro, raio, base, topo, cor, codigo, lados=12):
        peca([(centro[0]+raio*math.cos(i*math.tau/lados),
               centro[1]+raio*math.sin(i*math.tau/lados)) for i in range(lados)],
             base, topo, cor, codigo)

    def copa(centro, raio, base, altura, faixas, cor, codigo):
        # Bandas curtas dão volume arredondado sem dependência de modelos externos.
        for i in range(faixas):
            t = 2*(i+.5)/faixas-1
            r = raio*math.sqrt(1-t*t)
            cilindro(centro, r, base+altura*i/faixas, base+altura*(i+1)/faixas, cor, codigo)

    cores = ['#527e42', '#70934d', '#608844', '#819f58']
    plantas = list(regra.get('plantas', []))
    # Arbustos espalhados numa grade dentro do canteiro, sem coordenada à mão.
    for grupo in regra.get('arbustos', []):
        if inv is None:
            raise ValueError('Arbustos automáticos precisam da conversão inversa (inv).')
        jardim = ambientes[grupo['jardim']]
        pontos = [inv(*c) for c in jardim['geometry']['coordinates'][0]]
        x0, x1 = min(p[0] for p in pontos), max(p[0] for p in pontos)
        y0, y1 = min(p[1] for p in pontos), max(p[1] for p in pontos)
        passo, raio = grupo['passo_m'], grupo['raio_m']
        nx, ny = max(1, int((x1-x0)/passo)), max(1, int((y1-y0)/passo))
        for i in range(nx):
            for j in range(ny):
                # Desalinha linhas alternadas para não parecer plantio em fila.
                centro = (x0+(i+.5+(.25 if j % 2 else -.25))*(x1-x0)/nx, y0+(j+.5)*(y1-y0)/ny)
                if cabe(grupo['jardim'], centro, raio+.1):
                    plantas.append({'jardim': grupo['jardim'], 'centro': [round(centro[0], 3), round(centro[1], 3)],
                                    'tipo': grupo.get('tipo', 'arbusto'), 'raio_m': raio,
                                    'altura_m': grupo.get('altura_m', raio*1.4)})
    for i, planta in enumerate(plantas):
        codigo, centro = planta['jardim'], planta['centro']
        solo = conferir(codigo, centro, planta['raio_m'])
        cor = cores[i % len(cores)]
        if planta['tipo'] == 'arvore':
            cilindro(centro, .045, solo, solo+1.25, '#78634b', codigo)
            copa(centro, planta['raio_m'], solo+.95, 1.1, 5, cor, codigo)
        else:
            copa(centro, planta['raio_m'], solo, planta['altura_m'], 4, cor, codigo)

    poste = regra.get('modelo_poste')
    for item in regra.get('postes', []):
        codigo, centro = item.get('jardim') or item['ambiente'], item['centro']
        solo = conferir(codigo, centro, .13)
        if poste.get('tipo') == 'cuia':
            poste_cuia(cilindro, centro, solo, poste, codigo)
        else:
            poste_duplo(cilindro, copa, peca, centro, solo, poste, item, codigo)
    return geo


def poste_cuia(cilindro, centro, solo, poste, codigo):
    """Haste fina com luminária em prato aberto para cima, como nos pátios da UED."""
    metal, cuia = poste.get('cor', '#4c5357'), poste.get('cor_cuia', '#d9dcd8')
    topo = solo+poste['altura_m']
    cilindro(centro, .11, solo, solo+.06, metal, codigo)
    cilindro(centro, .04, solo+.06, topo-.12, metal, codigo)
    # O prato abre em três anéis: estreito embaixo, largo na borda.
    for i, (r, h) in enumerate([(.12, .05), (poste['raio_cuia_m']*.65, .05), (poste['raio_cuia_m'], .04)]):
        base = topo-.14+i*.05
        cilindro(centro, r, base, base+h, cuia, codigo, lados=16)


def poste_duplo(cilindro, copa, peca, centro, solo, poste, item, codigo):
    """Duas hastes curvas com globos claros, como no pátio da UAC."""
    x, y = centro
    direcao = math.radians(item['orientacao_graus'])
    ux, uy = math.cos(direcao), math.sin(direcao)
    metal = '#303a39'
    cilindro(centro, .13, solo, solo+.07, metal, codigo)
    cilindro(centro, .045, solo+.07, solo+poste['altura_m'], metal, codigo)
    for lado in [-1, 1]:
        arco = []
        for i in range(13):
            a = i*math.pi/12
            d = lado*poste['alcance_m']*(1-math.cos(a))/2
            arco.append(((x+ux*d, y+uy*d),
                         solo+poste['altura_m']+poste['curva_m']*math.sin(a)))
        for (a, za), (b, zb) in zip(arco, arco[1:]):
            peca(faixa(a, b, .045), min(za, zb)-.0225, max(za, zb)+.0225, metal, codigo)
        fim = arco[-1][0]
        topo = solo+poste['altura_m']
        cilindro(fim, .026, topo-.06, topo+.015, metal, codigo)
        raio = poste['raio_globo_m']
        copa(fim, raio, topo-.05-2*raio, 2*raio, 5, '#f6f3e8', codigo)
