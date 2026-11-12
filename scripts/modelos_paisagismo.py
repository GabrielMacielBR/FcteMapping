"""Vegetação e luminárias do pátio, em metros locais e na cota real dos jardins."""
import math

if __package__:
    from .modelos_patio import faixa, ponto_no_anel
else:
    from modelos_patio import faixa, ponto_no_anel


def aplicar_paisagismo(geo, regra, conv):
    """Recria somente a decoração; os ambientes e seus IDs permanecem intactos."""
    modelo = 'uac-paisagismo'
    geo['features'] = [f for f in geo['features'] if f['properties'].get('modelo_id') != modelo]
    jardins = {f['properties']['id']: f for f in geo['features']
               if f['properties'].get('tipo') == 'ambiente'
               and f['properties'].get('categoria') == 'jardim'
               and f['properties']['andar'] == regra['andar']}

    def conferir(codigo, centro, raio):
        jardim = jardins[codigo]
        aneis = jardim['geometry']['coordinates']
        for i in range(12):
            a = i*math.tau/12
            ponto = conv(centro[0]+raio*math.cos(a), centro[1]+raio*math.sin(a))
            if not ponto_no_anel(ponto, aneis[0]) or any(ponto_no_anel(ponto, r) for r in aneis[1:]):
                raise ValueError(f'Paisagismo fora do jardim {codigo}: {centro}')
        return jardim['properties']['altura_m']

    def peca(pontos, base, topo, cor, codigo):
        anel = [conv(*p) for p in pontos]
        geo['features'].append({'type': 'Feature', 'properties': {
            'tipo': 'elemento_3d', 'andar': regra['andar'], 'modelo_id': modelo,
            'ambiente_id': codigo, 'categoria': 'jardim',
            'base_m': round(base, 4), 'altura_m': round(topo, 4),
            'cor_hex': cor, 'altura_estimada': True},
            'geometry': {'type': 'Polygon', 'coordinates': [anel+[anel[0]]]}})

    def cilindro(centro, raio, base, topo, cor, codigo):
        peca([(centro[0]+raio*math.cos(i*math.tau/12),
               centro[1]+raio*math.sin(i*math.tau/12)) for i in range(12)],
             base, topo, cor, codigo)

    def copa(centro, raio, base, altura, faixas, cor, codigo):
        # Bandas curtas dão volume arredondado sem dependência de modelos externos.
        for i in range(faixas):
            t = 2*(i+.5)/faixas-1
            r = raio*math.sqrt(1-t*t)
            cilindro(centro, r, base+altura*i/faixas, base+altura*(i+1)/faixas, cor, codigo)

    cores = ['#527e42', '#70934d', '#608844', '#819f58']
    for i, planta in enumerate(regra['plantas']):
        codigo, centro = planta['jardim'], planta['centro']
        solo = conferir(codigo, centro, planta['raio_m'])
        cor = cores[i % len(cores)]
        if planta['tipo'] == 'arvore':
            cilindro(centro, .045, solo, solo+1.25, '#78634b', codigo)
            copa(centro, planta['raio_m'], solo+.95, 1.1, 5, cor, codigo)
        else:
            copa(centro, planta['raio_m'], solo, planta['altura_m'], 4, cor, codigo)

    poste = regra['modelo_poste']
    for item in regra['postes']:
        codigo, centro = item['jardim'], item['centro']
        solo = conferir(codigo, centro, .13)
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
                peca(faixa(a, b, .045), min(za,zb)-.0225, max(za,zb)+.0225, metal, codigo)
            fim = arco[-1][0]
            topo = solo+poste['altura_m']
            cilindro(fim, .026, topo-.06, topo+.015, metal, codigo)
            raio = poste['raio_globo_m']
            copa(fim, raio, topo-.05-2*raio, 2*raio, 5, '#f6f3e8', codigo)
    return geo
