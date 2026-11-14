"""Modelagem do pátio da UAC: arena rebaixada, passarela e torre de água.

Medidas locais em metros. As cotas da arena vêm do PDF; a altura da torre
e o traçado da passarela são aproximações documentadas na configuração.
"""
import math


def interpolar(a, b, t):
    return (a[0] + (b[0]-a[0])*t, a[1] + (b[1]-a[1])*t)


def faixa(a, b, largura):
    d = math.dist(a, b)
    nx, ny = -(b[1]-a[1])*largura/d/2, (b[0]-a[0])*largura/d/2
    return [(a[0]+nx, a[1]+ny), (b[0]+nx, b[1]+ny), (b[0]-nx, b[1]-ny), (a[0]-nx, a[1]-ny)]


def muros_vazados(regras, detalhe):
    """Grade com vãos reais, compartilhada pelas vistas interna e exterior."""
    for muro in regras:
        a, b = muro['de'], muro['ate']
        comprimento = math.dist(a, b)
        base, topo = muro['base_m'], muro['topo_m']
        espessura, barra = muro['espessura_m'], muro['barra_m']
        codigo, cor = muro['ambiente_id'], muro['cor_hex']
        rodape = muro.get('rodape_m', .15)
        detalhe(faixa(a, b, espessura), base, base+rodape, cor, codigo, 'servico')
        colunas = max(1, math.ceil(comprimento/muro['modulo_m']))
        # Os postes das pontas ficam dentro do vão, sem avançar sobre as paredes.
        margem = barra/2/comprimento
        for i in range(colunas+1):
            t = margem+(1-2*margem)*i/colunas
            c = interpolar(a, b, t)
            ux, uy = (b[0]-a[0])/comprimento, (b[1]-a[1])/comprimento
            inicio, fim = (c[0]-ux*barra/2,c[1]-uy*barra/2), (c[0]+ux*barra/2,c[1]+uy*barra/2)
            detalhe(faixa(inicio, fim, espessura), base+rodape, topo, cor, codigo, 'servico')
        altura = topo-base-rodape
        linhas = max(1, math.ceil(altura/muro['modulo_m']))
        for i in range(linhas+1):
            z = base+rodape+(altura-barra)*i/linhas
            detalhe(faixa(a, b, espessura+.015), z, z+barra, cor, codigo, 'servico')


def ponto_no_anel(ponto, anel):
    dentro = False
    x, y = ponto
    for (x1, y1), (x2, y2) in zip(anel, anel[1:]):
        if (y1 > y) != (y2 > y) and x < (x2-x1)*(y-y1)/(y2-y1)+x1:
            dentro = not dentro
    return dentro


def faixas_do_texto(texto, fontes=()):
    """Converte letras em retângulos verticais para as extrusões existentes do mapa."""
    from PIL import Image, ImageDraw, ImageFont

    fonte = ImageFont.load_default(size=30)
    for nome in fontes:
        try:
            fonte = ImageFont.truetype(nome, size=30)
            break
        except OSError:
            continue
    esquerda, topo, direita, fundo = fonte.getbbox(texto)
    imagem = Image.new('L', (direita-esquerda+2, fundo-topo+2))
    ImageDraw.Draw(imagem).text((1-esquerda, 1-topo), texto, font=fonte, fill=255)
    pixels = imagem.load()
    abertas, retangulos = {}, []
    for y in range(imagem.height+1):
        intervalos, inicio = [], None
        for x in range(imagem.width+1):
            preenchido = y < imagem.height and x < imagem.width and pixels[x, y] >= 128
            if preenchido and inicio is None:
                inicio = x
            if not preenchido and inicio is not None:
                intervalos.append((inicio, x))
                inicio = None
        for intervalo in list(abertas):
            if intervalo not in intervalos:
                x0, x1 = intervalo
                retangulos.append((x0/imagem.width, abertas.pop(intervalo)/imagem.height,
                                   x1/imagem.width, y/imagem.height))
        for intervalo in intervalos:
            abertas.setdefault(intervalo, y)
    return retangulos


def identidade_da_caixa(torre, detalhe):
    """Bandeira e letras acompanham a curvatura da torre nas faces configuradas."""
    regra = torre.get('identidade')
    if not regra:
        return
    cx, cy = torre['centro']
    raio = torre['raio_m'] + .035
    largura = regra['largura_m']
    letras = [(linha, faixas_do_texto(linha['texto'])) for linha in regra['linhas']]

    def pintar(x0, x1, base, topo, cor, angulo):
        # Faixas curtas evitam que a corda do cilindro esconda a pintura dentro da parede.
        partes = max(1, math.ceil((x1-x0)*largura/.16))
        for i in range(partes):
            inicio = angulo-((x0+(x1-x0)*i/partes)-.5)*largura/raio
            fim = angulo-((x0+(x1-x0)*(i+1)/partes)-.5)*largura/raio
            pontos = [(cx+r*math.cos(a), cy+r*math.sin(a))
                      for r, a in [(raio, inicio), (raio, fim),
                                   (raio+.035, fim), (raio+.035, inicio)]]
            detalhe(pontos, base, topo, cor, torre['codigo'], 'servico')

    for face in regra['faces_graus']:
        angulo = math.radians(face)
        bandeira = regra['bandeira']
        for coluna in range(32):
            x0, x1 = coluna/32, (coluna+1)/32
            if x0 < .52 and x1 > .48:
                continue  # Filete branco central do símbolo.
            curva = .10+.55*math.sin(math.pi*(x0+x1)/2)
            pintar(x0, x1, bandeira['topo_m']-curva*bandeira['altura_m'],
                   bandeira['topo_m'], regra['azul'], angulo)
            pintar(x0, x1, bandeira['topo_m']-bandeira['altura_m'],
                   bandeira['topo_m']-(curva+.045)*bandeira['altura_m'], regra['verde'], angulo)
        for linha, retangulos in letras:
            for x0, y0, x1, y1 in retangulos:
                pintar(x0, x1, linha['topo_m']-y1*linha['altura_m'],
                       linha['topo_m']-y0*linha['altura_m'], regra['azul'], angulo)


def aplicar_modelo_patio(geo, regra, conv):
    """Atualiza IDs estáveis após a geração e recria apenas os detalhes deste modelo."""
    modelo = 'uac-patio'
    geo['features'] = [f for f in geo['features'] if not (
        f['properties'].get('tipo') == 'elemento_3d' and f['properties'].get('modelo_id') == modelo)]
    geo['properties']['referencia_vertical_m'] = regra['referencia_vertical_m']

    def geometria(pts):
        return {'type': 'Polygon', 'coordinates': [[conv(*p) for p in list(pts)+[pts[0]]]]}

    def area(pts):
        return abs(sum(a[0]*b[1]-b[0]*a[1] for a, b in zip(pts, pts[1:]+pts[:1]))) / 2

    def ambiente(codigo):
        return next(f for f in geo['features'] if f['properties'].get('id') == codigo)

    def detalhe(pts, base, topo, cor, codigo, categoria):
        geo['features'].append({'type': 'Feature', 'properties': {
            'tipo': 'elemento_3d', 'andar': 0, 'andar_origem': 0, 'modelo_id': modelo,
            'ambiente_id': codigo, 'categoria': categoria, 'base_m': round(base, 4),
            'altura_m': round(topo, 4), 'cor_hex': cor}, 'geometry': geometria(pts)})

    patio = regra.get('patio_aberto')
    if patio:
        principal = ambiente(patio['codigo'])
        principal['geometry'] = geometria(patio['contorno'])
        principal['geometry']['coordinates'].extend(
            geometria(furo)['coordinates'][0] for furo in patio.get('furos', []))
        aliases = set(principal['properties'].get('codigos_anteriores', [])) | set(patio['incorporar_codigos'])
        aneis = principal['geometry']['coordinates']
        for f in geo['features']:
            p = f['properties']
            if (p.get('tipo') == 'ambiente' and p.get('andar') == 0 and not p.get('nomeado')
                    and p.get('categoria') == 'patio' and p.get('rotulo')
                    and ponto_no_anel(p['rotulo'], aneis[0])
                    and not any(ponto_no_anel(p['rotulo'], furo) for furo in aneis[1:])):
                aliases.add(p['id'])
        principal['properties'].update(nome='Pátio Descoberto', nomeado=True,
            area_m2=round(area(patio['contorno'])-sum(area(f) for f in patio.get('furos', [])), 1),
            codigos_anteriores=sorted(aliases))
        incorporados = set(principal['properties']['codigos_anteriores'])
        geo['features'] = [f for f in geo['features'] if f['properties'].get('id') not in incorporados]

    arena = regra['arena']
    externo, interno = arena['externo'], arena['interno']
    teatro = ambiente(arena['codigo'])
    teatro['geometry'] = geometria(externo)
    teatro['properties'].update(modelo_id=modelo, area_m2=round(area(externo), 1),
        observacao_modelo='Desnível de 1,20 m: pátio +0,55 m e arena −0,65 m, conforme a planta.')
    aliases = set(teatro['properties'].get('codigos_anteriores', [])) | set(arena['incorporar_codigos'])
    def dentro_do_teatro(ponto):
        return ponto_no_anel(ponto, teatro['geometry']['coordinates'][0])

    # Nova segmentação pode renumerar os fragmentos das arquibancadas. O vínculo
    # é espacial: conserva também os códigos das partes incorporadas à arena.
    for f in geo['features']:
        p = f['properties']
        if (p.get('tipo') == 'ambiente' and p.get('andar') == 0 and not p.get('nomeado')
                and p.get('categoria') == 'patio' and p.get('rotulo') and dentro_do_teatro(p['rotulo'])):
            aliases.add(p['id'])
    teatro['properties']['codigos_anteriores'] = sorted(aliases)
    geo['features'] = [f for f in geo['features'] if f['properties'].get('id') not in aliases]

    # Recorta a laje: o fundo da arena deve aparecer abaixo do pátio, sem um piso sobre ele.
    buraco = teatro['geometry']['coordinates'][0]
    for f in geo['features']:
        if f['properties'].get('tipo') == 'piso' and f['properties']['andar'] == 0:
            if buraco not in f['geometry']['coordinates'][1:]:
                f['geometry']['coordinates'].append(buraco)

    nivel_patio = 0.2
    fundo = nivel_patio - arena['profundidade_m']
    detalhe(interno, fundo-0.08, fundo, '#a4a8a9', arena['codigo'], 'patio')
    # Três faixas de arquibancada em U, interrompidas pelas duas escadas da planta.
    for nivel in range(3):
        fora = [interpolar(a, b, nivel/3) for a, b in zip(externo, interno)]
        dentro = [interpolar(a, b, (nivel+1)/3) for a, b in zip(externo, interno)]
        for inicio, fim, escada in [(3, 0, None), (0, 1, 0.47), (1, 2, 0.78)]:
            trechos = [(0, 1)]
            if escada is not None:
                meio = arena['largura_escada_m'] / math.dist(fora[inicio], fora[fim]) / 2
                trechos = [(0, escada-meio), (escada+meio, 1)]
            for a, b in trechos:
                quad = [interpolar(fora[inicio], fora[fim], a), interpolar(fora[inicio], fora[fim], b),
                        interpolar(dentro[inicio], dentro[fim], b), interpolar(dentro[inicio], dentro[fim], a)]
                topo = nivel_patio - arena['profundidade_m']*(nivel+1)/4
                detalhe(quad, fundo-0.08, topo, '#81888b', arena['codigo'], 'patio')
    for inicio, fim, t in [(0, 1, 0.47), (1, 2, 0.78)]:
        a, b = interpolar(externo[inicio], externo[fim], t), interpolar(interno[inicio], interno[fim], t)
        for n in range(8):
            pts = faixa(interpolar(a, b, n/8), interpolar(a, b, (n+1)/8), arena['largura_escada_m'])
            detalhe(pts, fundo-0.08, nivel_patio-arena['profundidade_m']*(n+1)/8,
                    '#70777a', arena['codigo'], 'patio')

    ponte = regra['passarela']
    nivel_passarela = nivel_patio + .04  # Separação visual evita sobreposição coplanar com o pátio.
    a, b = ponte['trajeto']
    contorno = faixa(a, b, ponte['largura_m'])
    if ponte.get('recorte_jardim'):
        recorte = ponte['recorte_jardim']
        jardim = ambiente(recorte['codigo'])
        jardim['geometry'] = geometria(recorte['contorno'])
        jardim['properties']['area_m2'] = round(area(recorte['contorno']), 1)
    codigo = ponte['codigo']
    nova = next((f for f in geo['features'] if f['properties'].get('id') == codigo), None)
    props = {'tipo': 'ambiente', 'id': codigo, 'nome': 'Passarela lateral do teatro', 'categoria': 'circulacao',
             'andar': 0, 'area_m2': round(area(contorno), 1), 'rotulo': conv(*interpolar(a, b, .5)),
             'nomeado': True, 'base_m': .16, 'altura_m': nivel_passarela, 'cor_hex': '#41484b',
             'observacao_modelo': ponte['observacao']}
    if nova:
        nova.update(properties=props, geometry=geometria(contorno))
    else:
        geo['features'].append({'type': 'Feature', 'id': codigo, 'properties': props, 'geometry': geometria(contorno)})
    for c, d in [(contorno[0], contorno[1]), (contorno[3], contorno[2])]:
        for h in [.65, 1.15]:
            detalhe(faixa(c, d, .045), nivel_passarela+h-.045, nivel_passarela+h, '#20272b', codigo, 'circulacao')
        n = math.ceil(math.dist(c, d)/1.2)
        for i in range(n+1):
            x, y = interpolar(c, d, i/n)
            detalhe([(x-.03,y-.03),(x+.03,y-.03),(x+.03,y+.03),(x-.03,y+.03)],
                    nivel_passarela, nivel_passarela+1.15, '#20272b', codigo, 'circulacao')

    torre = regra['caixa_agua']
    cx, cy = torre['centro']
    circulo = [(cx+torre['raio_m']*math.cos(i*2*math.pi/64), cy+torre['raio_m']*math.sin(i*2*math.pi/64)) for i in range(64)]
    caixa = ambiente(torre['codigo'])
    caixa['geometry'] = geometria(circulo)
    caixa['properties'].update(nome='Caixa d’água', categoria='servico', nomeado=True,
        rotulo=conv(cx,cy), area_m2=round(area(circulo),1), base_m=0, altura_m=torre['altura_m'],
        cor_hex='#e7e6de', altura_estimada=True, observacao_modelo=torre['observacao'])
    identidade_da_caixa(torre, detalhe)
    # Guarda-corpo no topo, como nas fotos; continua vinculado ao código da torre.
    for i in range(16):
        a, b = circulo[i*4], circulo[((i+1)*4)%64]
        detalhe(faixa(a,b,.04), torre['altura_m']+.95, torre['altura_m']+1,
                '#5d6469', torre['codigo'], 'servico')
        x, y = a
        detalhe([(x-.025,y-.025),(x+.025,y-.025),(x+.025,y+.025),(x-.025,y+.025)],
                torre['altura_m'], torre['altura_m']+1, '#5d6469', torre['codigo'], 'servico')
    muros_vazados(regra.get('muros_vazados', []), detalhe)
    return geo
