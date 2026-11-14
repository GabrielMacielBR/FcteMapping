"""Exterior dos prédios com mapa interno: fachadas, telhado e pátios vistos de fora.

Uso:
    python -m scripts.modelos_exterior --saida frontend/assets/data/exteriores.geojson

Lê a seção "exterior" de cada config/plantas/<id>.json listado em
config/plantas/predios.json e desenha, em metros da planta (mesma âncora do mapa
interno), peças extrudadas para o mapa do campus. Fica num arquivo próprio para
não pesar nos mapas internos (o editor limita cada planta a 4000 feições).

Prédios sem mapa interno (RU, LDTEA) ficam em config/exteriores/<id>.json, com
"ancora" medida no contorno do OSM e a mesma seção "exterior". Os prédios pequenos
(contêineres, galpões, oficinas) ficam em config/exteriores/anexos.json e são
encaixados no contorno do campus.geojson (scripts/modelos_anexos.py): rode o
scripts.campus_osm antes.

Peças escondidas dentro de outra do mesmo prédio com a face na mesma cota são
recortadas (recortar_ocultos): faces coincidentes piscam no 3D (z-fighting).

Tipos de elemento (todas as medidas em metros, z a partir do chão externo):
  volume          bloco: "retangulo" [x0,y0,x1,y1] ou "poligono", "furos", base, topo, cor
  pele            faixa colada numa fachada: "de", "ate", "fora" (vetor para fora), base, topo
  ripas           faixas horizontais repetidas numa fachada: "de_z", "ate_z", "passo", "altura_ripa"
  pilares         pilares salientes numa fachada, em "posicoes" (distância desde "de")
  faixas_vazio    faixas nas faces internas de um vazio (pátio), em "contorno"
  paineis_solares fileiras de módulos sobre o telhado, em "regioes"
  pergola         vigas paralelas sobre um "retangulo"
  abobada         cobertura curva sobre um "retangulo", subindo e descendo ao longo de "eixo"
                  ("macica": true fecha o vão entre a base e o telhado, como um oitão)
  cilindro        "centro", "raio", base, topo
  torre           cilindro com guarda no topo e a marca pintada (mesma regra da caixa da UAC)
  copiar_planta   chão, jardins e peças decorativas do térreo do mapa interno
"""
import argparse
import json
import math
from pathlib import Path

from shapely import set_precision
from shapely.affinity import rotate
from shapely.geometry import Polygon, box, shape
from shapely.strtree import STRtree

if __package__:
    from .modelos_anexos import gerar_anexos
    from .modelos_patio import identidade_da_caixa, faixas_do_texto
else:
    from modelos_anexos import gerar_anexos
    from modelos_patio import identidade_da_caixa, faixas_do_texto

RAIZ = Path(__file__).resolve().parents[1]
CAMPUS = RAIZ / 'frontend/assets/data/campus.geojson'
ESPESSURA_PISO = 0.12  # mesma folga do campus.js
# Cores de chão vistas de fora: mais sóbrias que as do mapa interno.
CHAO = {'jardim': ('#86ad62', .45), 'patio': ('#d6cfbf', .2), 'circulacao': ('#e2ded4', .2),
        'rampa': ('#d9d3c6', .7), 'escada': ('#cfc8ba', .2)}


def para_lonlat(ancora):
    """Igual a planta_para_geojson.para_lonlat, sem trazer o OpenCV junto."""
    lat0, lon0 = ancora['lat'], ancora['lon']
    ang = math.radians(ancora.get('rotacao_graus', 0))
    escala = ancora.get('escala', 1.0)
    m_lat, m_lon = 110_574.0, 111_320.0 * math.cos(math.radians(lat0))

    def conv(x, y):
        e = escala * (x * math.cos(ang) + y * math.sin(ang))
        s = escala * (-x * math.sin(ang) + y * math.cos(ang))
        return [round(lon0 + e / m_lon, 7), round(lat0 - s / m_lat, 7)]
    return conv


def retangulo(r):
    x0, y0, x1, y1 = r
    return [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]


def _sem_repetidos(ll):
    """Tira vértices repetidos em sequência (e o fechamento): anel com ponto duplicado
    não é simples e o MapLibre deixa falha."""
    saida = []
    for p in ll:
        if not saida or p != saida[-1]:
            saida.append(p)
    while len(saida) > 1 and saida[0] == saida[-1]:
        saida.pop()
    return saida


def area_assinada(pts):
    return sum(a[0]*b[1]-b[0]*a[1] for a, b in zip(pts, pts[1:]+pts[:1])) / 2


class Exterior:
    def __init__(self, predio, conv):
        self.predio, self.conv, self.features = predio, conv, []
        self.locais = []  # (polígono em metros da planta, base, topo, parte): apoio dos painéis

    def peca(self, pontos, base, topo, cor, parte, furos=()):
        base = max(0.0, base)
        if topo - base < .005:
            return
        aneis = [list(pontos)] + [list(f) for f in furos]
        coords = []
        for anel in aneis:
            ll = _sem_repetidos([self.conv(*p) for p in anel])
            if len(ll) < 3:
                return
            coords.append(ll + [ll[0]])
        self.locais.append((Polygon(pontos, [list(f) for f in furos]).buffer(0), base, topo, parte))
        self.features.append({'type': 'Feature', 'properties': {
            'tipo': 'exterior', 'predio': self.predio, 'parte': parte,
            'base_m': round(base, 3), 'altura_m': round(topo, 3), 'cor_hex': cor},
            'geometry': {'type': 'Polygon', 'coordinates': coords}})

    # ------------------------------------------------------------ fachada

    @staticmethod
    def eixo(de, ate, fora):
        """Tangente unitária do trecho e a normal apontando para o lado de fora."""
        d = math.dist(de, ate)
        tx, ty = (ate[0]-de[0])/d, (ate[1]-de[1])/d
        nx, ny = -ty, tx
        if nx*fora[0]+ny*fora[1] < 0:
            nx, ny = -nx, -ny
        return d, (tx, ty), (nx, ny)

    def faixa_fachada(self, de, ate, fora, base, topo, cor, parte, recuo=0., espessura=.08, inicio=0., fim=None):
        d, (tx, ty), (nx, ny) = self.eixo(de, ate, fora)
        fim = d if fim is None else fim
        a = (de[0]+tx*inicio, de[1]+ty*inicio)
        b = (de[0]+tx*fim, de[1]+ty*fim)
        r0, r1 = recuo, recuo+espessura
        self.peca([(a[0]+nx*r0, a[1]+ny*r0), (b[0]+nx*r0, b[1]+ny*r0),
                   (b[0]+nx*r1, b[1]+ny*r1), (a[0]+nx*r1, a[1]+ny*r1)], base, topo, cor, parte)

    def pele(self, e):
        self.faixa_fachada(e['de'], e['ate'], e['fora'], e['base'], e['topo'], e['cor'], e.get('parte', 'fachada'),
                           e.get('recuo', 0.), e.get('espessura', .08), e.get('inicio', 0.), e.get('fim'))

    def ripas(self, e):
        z, passo, h = e['de_z'], e['passo'], e.get('altura_ripa', .05)
        pular = e.get('pular', [])
        while z + h <= e['ate_z'] + 1e-6:
            if not any(p0 - h < z < p1 for p0, p1 in pular):
                self.faixa_fachada(e['de'], e['ate'], e['fora'], z, z+h, e['cor'], e.get('parte', 'ripa'),
                                   e.get('recuo', 0.), e.get('espessura', .06), e.get('inicio', 0.), e.get('fim'))
            z += passo

    def pilares(self, e):
        largura = e.get('largura', .45)
        for p in e['posicoes']:
            self.faixa_fachada(e['de'], e['ate'], e['fora'], e.get('base', 0.), e['topo'], e['cor'],
                               e.get('parte', 'pilar'), e.get('recuo', 0.), e.get('saliencia', .4),
                               p-largura/2, p+largura/2)

    def faixas_vazio(self, e):
        """Faixas nas quatro (ou mais) faces de um pátio, viradas para dentro dele."""
        pts = [tuple(p) for p in e['contorno']]
        horario = area_assinada(pts) > 0  # y da planta cresce para baixo
        for a, b in zip(pts, pts[1:]+pts[:1]):
            d = math.dist(a, b)
            if d < .3:
                continue
            tx, ty = (b[0]-a[0])/d, (b[1]-a[1])/d
            dentro = (-ty, tx) if horario else (ty, -tx)
            for f in e['faixas']:
                self.faixa_fachada(a, b, dentro, f['base'], f['topo'], f['cor'], f.get('parte', 'patio'),
                                   f.get('recuo', 0.), f.get('espessura', .08))
            pil = e.get('pilares')
            if pil:
                n = max(1, round(d/pil['passo']))
                for i in range(n+1):
                    c = d*i/n
                    lo, hi = max(0., c-pil['largura']/2), min(d, c+pil['largura']/2)
                    self.faixa_fachada(a, b, dentro, pil.get('base', 0.), pil['topo'], pil['cor'], 'pilar',
                                       0., pil['largura'], lo, hi)

    # ------------------------------------------------------------ cobertura

    def volume(self, e):
        pts = retangulo(e['retangulo']) if 'retangulo' in e else [tuple(p) for p in e['poligono']]
        furos = [retangulo(f) if len(f) == 4 and not isinstance(f[0], list) else [tuple(p) for p in f]
                 for f in e.get('furos', [])]
        self.peca(pts, e.get('base', 0.), e['topo'], e['cor'], e.get('parte', 'volume'), furos)

    def fachada_entrada(self, e):
        """Vidros recuados sob a borda branca descendente da fachada da UAC."""
        x0, meio, x1 = e['limites_x']
        vidro_y, borda_y, fundo_y = e['vidro_y'], e['borda_y'], e['fundo_y']
        baixo, alto = e['base_vidro_m'], e['altura_entrada_m']
        def perfil(x):
            return alto if x <= meio else alto+(e['altura_extremidade_m']-alto)*(x-meio)/(x1-meio)
        def frente(a, b, y, base, topo, cor, parte, espessura=.045):
            if topo > base:
                self.peca(retangulo([a,y,b,y+espessura]),base,topo,cor,parte)
        frente(x0,meio,vidro_y,baixo,alto-.015,'#526e75','entrada-vidro')
        n = math.ceil((x1-meio)/.1)
        for i in range(n):
            a, b = meio+(x1-meio)*i/n, meio+(x1-meio)*(i+1)/n
            z = perfil((a+b)/2)
            self.peca(retangulo([a,fundo_y,b,borda_y]),z,e['topo_m'],'#efefeb','entrada-fachada-inclinada')
            frente(a,b,vidro_y,baixo,z-.015,'#526e75','entrada-vidro')
            # Faixa azul de sinalização, como nos panos de vidro da fotografia.
            if z > 1.6:
                frente(a,b,vidro_y+.055,1.45,1.51,'#214d78','entrada-faixa-azul',.025)
        # Montantes metálicos; os vidros continuam livres entre eles.
        xs = [x0+i*1.5 for i in range(math.ceil((x1-x0)/1.5))]+[x1]
        for x in xs:
            frente(max(x0,x-.025),min(x1,x+.025),vidro_y+.06,
                   baixo,perfil(x)-.035,'#aeb7b3','entrada-caixilho',.055)
        frente(x0,meio,vidro_y+.06,alto-.07,alto,'#b8beb8','entrada-caixilho',.055)
        frente(x0,meio,vidro_y+.055,1.45,1.51,'#214d78','entrada-faixa-azul',.025)
        for x in e['portas_x']:
            frente(x,x+.04,vidro_y+.095,e['soleira_m'],alto-.07,'#d0d1c7','entrada-porta-vidro',.055)
        for x in e['puxadores_x']:
            frente(x,x+.055,vidro_y+.16,1.16,1.77,'#d0d1c7','entrada-puxador',.055)
        # Aproximação contínua ao nível da soleira, sem degrau vertical no passeio.
        xa,ya,xb,yb=e['patamar'];partes=math.ceil((yb-ya)/.1)
        for i in range(partes):
            a,b=ya+(yb-ya)*i/partes,ya+(yb-ya)*(i+1)/partes
            z=e['soleira_m']+(e['nivel_passeio_m']-e['soleira_m'])*((a+b)/2-ya)/(yb-ya)
            self.peca(retangulo([xa,a,xb,b]),.14,z,'#d8d4ca','entrada-acesso-inclinado')

    def paineis_solares(self, e):
        if 'orientacao_graus' in e:
            self.paineis_orientados(e)
            return
        fileira, passo, modulo, folga = e['fileira_m'], e['passo_m'], e['modulo_m'], e.get('folga_m', .5)
        for x0, y0, x1, y1 in e['regioes']:
            ao_longo_x = e.get('eixo', 'x') == 'x'
            comp0, comp1 = (x0, x1) if ao_longo_x else (y0, y1)
            larg0, larg1 = (y0, y1) if ao_longo_x else (x0, x1)
            w = larg0
            while w + fileira <= larg1 + 1e-6:
                c = comp0
                while c + 1 <= comp1:
                    c1 = min(comp1, c+modulo)
                    r = (c, w, c1, w+fileira) if ao_longo_x else (w, c, w+fileira, c1)
                    z = self.assento(r, e['cota'])
                    # Moldura clara na borda de cima da fileira, como o alumínio dos módulos;
                    # o vidro começa depois dela (as duas peças não se sobrepõem: sem z-fighting).
                    borda = (c, w, c1, w+.06) if ao_longo_x else (w, c, w+.06, c1)
                    vidro = (c, w+.06, c1, w+fileira) if ao_longo_x else (w+.06, c, w+fileira, c1)
                    self.peca(retangulo(vidro), z, z+.18, e.get('cor', '#2b3f5c'), 'solar')
                    self.peca(retangulo(borda), z, z+.2, '#9aa4ad', 'solar')
                    c = c1 + folga
                w += passo

    def paineis_orientados(self, e):
        """Fileiras em um referencial comum, recortadas nas alas da cobertura.

        Faixas finas em cotas sucessivas representam a inclinação no renderizador
        de extrusões existente, sem adicionar dependências de renderização.
        """
        angulo = e['orientacao_graus']
        fileira, passo, modulo = e['fileira_m'], e['passo_m'], e['modulo_m']
        espacamento = modulo+e.get('folga_m', .5)
        declive = math.tan(math.radians(e.get('inclinacao_graus', 0)))
        fatias = max(1, math.ceil(fileira/.085))
        for regiao in e['regioes']:
            limite = rotate(box(*regiao), -angulo, origin=(0, 0))
            u0, v0, u1, v1 = limite.bounds
            v = math.floor(v0/passo)*passo
            while v < v1:
                u = math.floor(u0/espacamento)*espacamento
                while u < u1:
                    painel = box(u, v, u+modulo, v+fileira).intersection(limite)
                    if painel.area >= modulo*fileira*.2:
                        apoio = rotate(painel, angulo, origin=(0, 0))
                        z = self.assento(apoio.bounds, e['cota'])+.08
                        for i in range(fatias):
                            w0, w1 = fileira*i/fatias, fileira*(i+1)/fatias
                            faixa = painel.intersection(box(u, v+w0, u+modulo, v+w1))
                            partes = [faixa] if faixa.geom_type == 'Polygon' else getattr(faixa, 'geoms', [])
                            for parte in partes:
                                if parte.geom_type != 'Polygon' or parte.area < .015:
                                    continue
                                pts = list(rotate(parte, angulo, origin=(0, 0)).exterior.coords)[:-1]
                                base = z+declive*(w0+w1)/2
                                cor = '#9aa4ad' if i in (0, fatias-1) else e.get('cor', '#2b3f5c')
                                self.peca(pts, base, base+.035, cor, 'solar')
                    u += espacamento
                v += passo

    def assento(self, r, cota):
        """Cota do módulo: a pedida, ou logo acima do telhado que passa dela embaixo do
        módulo (telhado de duas águas: o painel acompanha a água, não fica enterrado)."""
        alvo = Polygon(retangulo(r))
        topo = max((t for g, b, t, parte in self.locais
                    if parte != 'solar' and t <= cota + 3 and g.intersection(alvo).area > .01), default=None)
        return cota if topo is None or topo < cota - .005 else topo + .03

    def pergola(self, e):
        x0, y0, x1, y1 = e['retangulo']
        viga, passo = e['largura_viga'], e['passo']
        if e.get('eixo', 'x') == 'x':  # vigas correm em x, repetidas ao longo de y
            y = y0
            while y + viga <= y1 + 1e-6:
                self.peca(retangulo((x0, y, x1, y+viga)), e['base'], e['topo'], e['cor'], 'pergola')
                y += passo
        else:
            x = x0
            while x + viga <= x1 + 1e-6:
                self.peca(retangulo((x, y0, x+viga, y1)), e['base'], e['topo'], e['cor'], 'pergola')
                x += passo

    def abobada(self, e):
        x0, y0, x1, y1 = e['retangulo']
        n = e.get('partes', 10)
        for i in range(n):
            t0, t1 = i/n, (i+1)/n
            # 'arco' sobe e desce; 'quarto' começa no alto (junto à parede) e cai para fora;
            # 'duas_aguas' sobe reto até a cumeeira no meio e desce reto.
            meio = (t0+t1)/2
            if e.get('perfil', 'arco') == 'quarto':
                z = e['base'] + e['flecha']*math.cos(math.pi/2*meio)
            elif e.get('perfil') == 'duas_aguas':
                z = e['base'] + e['flecha']*(1-abs(2*meio-1))
            else:
                z = e['base'] + e['flecha']*math.sin(math.pi*(t0+t1)/2)
            r = (x0+(x1-x0)*t0, y0, x0+(x1-x0)*t1, y1) if e.get('eixo', 'x') == 'x' \
                else (x0, y0+(y1-y0)*t0, x1, y0+(y1-y0)*t1)
            # 'macica': cada faixa desce até a base (oitão fechado, sem vão embaixo do telhado).
            self.peca(retangulo(r), e['base'] if e.get('macica') else z, z+e.get('espessura', .15), e['cor'], 'cobertura')

    def cilindro(self, e, lados=32):
        cx, cy = e['centro']
        pts = [(cx+e['raio']*math.cos(i*math.tau/lados), cy+e['raio']*math.sin(i*math.tau/lados))
               for i in range(lados)]
        self.peca(pts, e.get('base', 0.), e['topo'], e['cor'], e.get('parte', 'cilindro'))

    def totem(self, e):
        """Placa única orientada para o passeio, com inscrição de baixo para cima."""
        cx, cy = e['centro']
        angulo = math.radians(e['giro_graus'])
        ux, uy = math.cos(angulo), math.sin(angulo)
        nx, ny = -uy, ux
        largura, espessura = e['largura_m'], e['espessura_m']
        def faixa(s0, s1, n0, n1, base, topo, cor, parte):
            pts = [(cx+ux*s+nx*n, cy+uy*s+ny*n)
                   for s, n in [(s0,n0),(s1,n0),(s1,n1),(s0,n1)]]
            self.peca(pts, base, topo, cor, parte)
        faixa(-largura/2, largura/2, -espessura/2, espessura/2,
              .12, e['altura_m'], '#d0cfc4', 'totem-entrada-corpo')
        face = espessura/2+.015
        faixa(-largura/2+.055, largura/2-.055, face, face+.035,
              .55, e['altura_m']-.45, '#064681', 'totem-entrada-painel')
        inicio, altura, texto_largura = .85, e['altura_m']-1.65, .44
        for x0, y0, x1, y1 in faixas_do_texto(e['texto']):
            faixa((.5-y1)*texto_largura, (.5-y0)*texto_largura,
                  face+.055, face+.085, inicio+x0*altura, inicio+x1*altura,
                  '#f3f1e7', 'totem-entrada-texto')
        # Pequeno símbolo institucional no cabeçalho claro.
        z = e['altura_m']-.27
        for s0,s1,z0,z1 in [(-.18,.18,z-.08,z-.065),(-.18,.18,z+.065,z+.08),
                             (-.18,-.165,z-.08,z+.08),(.165,.18,z-.08,z+.08),
                             (-.008,.008,z-.08,z+.08)]:
            faixa(s0,s1,face,face+.025,z0,z1,'#365068','totem-entrada-simbolo')

    def torre(self, e):
        cx, cy = e['centro']
        raio, topo = e['raio'], e['topo']
        self.cilindro({'centro': e['centro'], 'raio': raio, 'topo': topo, 'cor': e['cor'], 'parte': 'torre'}, 64)
        # Faixa vertical de brise que sobe pela lateral da torre, como nas fotos.
        if e.get('brise'):
            b = e['brise']
            ang = math.radians(b['face_graus'])
            ux, uy = math.cos(ang), math.sin(ang)
            px, py = -uy, ux
            meia = b['largura']/2
            pts = [(cx+ux*(raio-.2)+px*s*meia, cy+uy*(raio-.2)+py*s*meia) for s in (-1, 1)]
            pts += [(cx+ux*(raio+.12)+px*s*meia, cy+uy*(raio+.12)+py*s*meia) for s in (1, -1)]
            self.peca(pts, b['base'], b['topo'], b['cor'], 'torre')
        circulo = [(cx+raio*math.cos(i*math.tau/64), cy+raio*math.sin(i*math.tau/64)) for i in range(64)]
        for i in range(16):
            a, b = circulo[i*4], circulo[((i+1)*4) % 64]
            d = math.dist(a, b)
            nx, ny = -(b[1]-a[1])/d*.02, (b[0]-a[0])/d*.02
            self.peca([(a[0]+nx, a[1]+ny), (b[0]+nx, b[1]+ny), (b[0]-nx, b[1]-ny), (a[0]-nx, a[1]-ny)],
                      topo+.95, topo+1.0, '#5d6469', 'torre')
            x, y = a
            self.peca([(x-.025, y-.025), (x+.025, y-.025), (x+.025, y+.025), (x-.025, y+.025)],
                      topo, topo+1.0, '#5d6469', 'torre')
        if e.get('identidade'):
            regra = {'centro': e['centro'], 'raio_m': raio, 'codigo': 'torre', 'identidade': e['identidade']}

            def detalhe(pts, base, topo_, cor, _codigo, _categoria):
                self.peca(pts, base, topo_, cor, 'marca')
            identidade_da_caixa(regra, detalhe)

    # ------------------------------------------------------------ planta

    def copiar_planta(self, e, doc, pe_direito):
        """Traz do térreo interno o chão dos pátios e as peças decorativas (postes, árvores)."""
        o = e.get('deslocamento_m', 0.) + ESPESSURA_PISO
        categorias = set(e.get('categorias', []))
        modelos = set(e.get('modelos', []))
        ambientes = set(e.get('ambientes', []))
        excluir = set(e.get('excluir_ambientes', []))
        for f in doc['features']:
            p = f['properties']
            if p.get('andar', 0) != 0 or p.get('id') in excluir or p.get('ambiente_id') in excluir:
                continue
            aneis = [[tuple(c) for c in anel[:-1]] for anel in f['geometry']['coordinates']]
            if p['tipo'] == 'ambiente' and (p.get('categoria') in categorias or p.get('id') in ambientes) \
                    and not p.get('rampa_id'):
                cor, padrao = CHAO.get(p.get('categoria'), ('#d9d4c8', .2))
                if p.get('id') in ambientes:
                    cor = p.get('cor_hex') or '#e7e6de'
                topo = o + (p['altura_m'] if p.get('altura_m') is not None else padrao)
                # Visto de fora o piso é um maciço sobre o terreno: sem vão embaixo do pátio.
                self.peca_lonlat(aneis, 0., topo, cor, 'chao')
            elif p['tipo'] == 'elemento_3d' and p.get('modelo_id') in modelos:
                self.peca_lonlat(aneis, o + p['base_m'], o + p['altura_m'], p.get('cor_hex', '#72787b'), 'detalhe')
            elif p['tipo'] == 'rampa_trecho' and e.get('rampas'):
                self.peca_lonlat(aneis, o + p['base_m'], o + p['altura_m'], p.get('cor_hex', '#d9d3c6'), 'rampa')
            elif p['tipo'] == 'degrau' and e.get('degraus'):
                # De fora a escada vira um maciço: cada degrau desce até o chão.
                h = p.get('altura_escada') or pe_direito
                self.peca_lonlat(aneis, 0., o + .2 + p['subida']*h, '#c9c2b4', 'escada')

    def peca_lonlat(self, aneis, base, topo, cor, parte):
        base = max(0.0, base)
        if topo - base < .005:
            return
        aneis = [_sem_repetidos([list(c) for c in anel]) for anel in aneis]
        if len(aneis[0]) < 3:
            return
        self.features.append({'type': 'Feature', 'properties': {
            'tipo': 'exterior', 'predio': self.predio, 'parte': parte,
            'base_m': round(base, 3), 'altura_m': round(topo, 3), 'cor_hex': cor},
            'geometry': {'type': 'Polygon', 'coordinates': [anel + [anel[0]] for anel in aneis if len(anel) >= 3]}})


def recortar_ocultos(features):
    """Tira de cada peça a parte que fica escondida dentro de outra do mesmo prédio.

    Quando a peça A cobre toda a faixa de altura da peça B (base de A <= base de B e
    topo de A >= topo de B) e as duas têm o topo (ou a base suspensa) na mesma cota, o
    pedaço de B dentro da planta de A nunca aparece e as faces coincidentes (topo do pilar
    com o topo da fachada, painel e telhado, peças duplicadas) brigam no 3D (z-fighting):
    o telhado pisca. Com faixas iguais, só a
    peça que vem depois perde o pedaço. Lascas com menos de 1,5 cm de espessura somem.
    """
    if not features:
        return features
    lat = features[0]['geometry']['coordinates'][0][0][1]
    kx, ky = 111_320 * math.cos(math.radians(lat)), 110_574.0
    grade = 1e-7  # a mesma precisão da saída (7 casas, ~1 cm): o arredondamento não recria sobreposição
    geoms = [set_precision(shape(f['geometry']).buffer(0), grade) for f in features]
    arvore = STRtree(geoms)
    saida = []
    for i, f in enumerate(features):
        p, g = f['properties'], geoms[i]
        corte = []
        for j in arvore.query(g):
            if j == i:
                continue
            q = features[j]['properties']
            if q['base_m'] > p['base_m'] + 1e-3 or q['altura_m'] < p['altura_m'] - 1e-3:
                continue
            mesmo_topo = abs(q['altura_m'] - p['altura_m']) <= 5e-3
            mesma_base = abs(q['base_m'] - p['base_m']) <= 5e-3 and p['base_m'] > .01
            if not (mesmo_topo or mesma_base):
                continue  # faces em cotas diferentes não brigam: recortar só multiplicaria peças
            if abs(q['base_m'] - p['base_m']) <= 1e-3 and abs(q['altura_m'] - p['altura_m']) <= 1e-3 and j > i:
                continue  # mesma faixa: a primeira fica inteira
            if g.intersection(geoms[j]).area * kx * ky > 1e-4:
                corte.append(geoms[j])
        if not corte:
            saida.append(f)
            continue
        resto = g
        for c in corte:
            resto = set_precision(resto.difference(c), grade)
        # Espessura média (2 x área / perímetro) abaixo de 1,5 cm: lasca do recorte.
        m = math.sqrt(kx * ky)
        partes = [x for x in getattr(resto, 'geoms', [resto]) if x.geom_type == 'Polygon'
                  and not x.is_empty and 2 * x.area * m / x.length > .015]
        for x in partes:
            x = x.buffer(0)
            aneis = [_sem_repetidos([[round(a, 7), round(b, 7)] for a, b in r.coords])
                     for r in [x.exterior, *x.interiors]]
            if len(aneis[0]) < 3:
                continue
            aneis = [a + [a[0]] for a in aneis if len(a) >= 3]
            saida.append({'type': 'Feature', 'properties': dict(p), 'geometry': {'type': 'Polygon', 'coordinates': aneis}})
    return saida


def gerar_predio(pid, cfg, doc):
    ext = Exterior(pid, para_lonlat(cfg['ancora']))
    pe_direito = cfg.get('pe_direito_m', 4.1)
    for e in cfg['exterior']['elementos']:
        tipo = e['tipo']
        if tipo == 'copiar_planta':
            ext.copiar_planta(e, doc, pe_direito)
        else:
            getattr(ext, tipo)(e)
    return recortar_ocultos(ext.features)


def gerar(predios_json=RAIZ / 'config/plantas/predios.json'):
    lista = json.loads(Path(predios_json).read_text(encoding='utf-8'))['predios']
    features = []
    # Prédios sem planta interna (RU, LDTEA): config/exteriores/<id>.json com âncora própria.
    for caminho in sorted((RAIZ / 'config/exteriores').glob('*.json')):
        cfg = json.loads(caminho.read_text(encoding='utf-8'))
        if 'anexos' in cfg:
            # Prédios pequenos (contêineres, galpões, oficinas): encaixados no contorno do OSM.
            campus = json.loads(CAMPUS.read_text(encoding='utf-8')) if CAMPUS.exists() else {'features': []}
            features += recortar_ocultos(gerar_anexos(cfg, campus))
            continue
        features += gerar_predio(caminho.stem, cfg, {'features': []})
    for item in lista:
        caminho = RAIZ / 'config/plantas' / f"{item['id']}.json"
        if not caminho.exists():
            continue
        cfg = json.loads(caminho.read_text(encoding='utf-8'))
        if not cfg.get('exterior'):
            continue
        doc = json.loads((RAIZ / item['geojson']).read_text(encoding='utf-8')) if item.get('geojson') else {'features': []}
        features += gerar_predio(item['id'], cfg, doc)
    if __package__:
        from .geometria import sanear
    else:
        from geometria import sanear
    # Letras verticais têm pouca área no chão, apesar da face legível em altura.
    features = sanear({'features': features}, recalcular_area=(),
                     area_min_por_parte={'totem-entrada-texto': .0001,
                                         'totem-entrada-simbolo': .0001})[0]['features']
    return {'type': 'FeatureCollection', 'properties': {
        'fonte': 'scripts/modelos_exterior.py (config/plantas/*.json, seção "exterior")',
        'aviso': 'Volumes aproximados a partir das plantas e de fotografias; alturas e acabamentos estimados.'},
        'features': features}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--saida', default=str(RAIZ / 'frontend/assets/data/exteriores.geojson'))
    ap.add_argument('--predio', help='Regenera somente este prédio, preservando os demais modelos já publicados.')
    args = ap.parse_args()
    geo = gerar()
    if args.predio:
        novas = [f for f in geo['features'] if f['properties'].get('predio') == args.predio]
        if not novas:
            ap.error(f'Nenhum modelo gerado para {args.predio}.')
        anterior = json.loads(Path(args.saida).read_text(encoding='utf-8')) if Path(args.saida).exists() else {'features': []}
        geo['features'] = [f for f in anterior['features'] if f['properties'].get('predio') != args.predio] + novas
    Path(args.saida).write_text(json.dumps(geo, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    por = {}
    for f in geo['features']:
        por[f['properties']['predio']] = por.get(f['properties']['predio'], 0) + 1
    print(f"{len(geo['features'])} peças em {args.saida}: {por}")


if __name__ == '__main__':
    main()
