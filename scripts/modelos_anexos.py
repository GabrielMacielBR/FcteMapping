"""Prédios pequenos do campus (contêineres, galpões, oficinas, garagem) vistos de fora.

Lido por scripts/modelos_exterior.py a partir de config/exteriores/anexos.json. Cada
anexo aponta um contorno do campus.geojson (id do OSM, "osm-w...") e um modelo; as
peças são encaixadas no próprio contorno: retângulo mínimo girado (x ao longo do lado
maior), paredes no contorno exato e telhado recortado pelo contorno com beiral.
A altura total é a do OSM (tag height), salvo "altura" no anexo.

Modelos (medidas em metros):
  conteiner  módulos ISO (2,44 m de largura, 6,06 ou 12,19 m) esticados para preencher o
             contorno, sobre calços, com nervuras de chapa ondulada nas faces longas,
             colunas de canto, travas da porta na ponta e, se o OSM for mais alto que o
             contêiner, cobertura metálica sobre pilaretes
  galpao     paredes de chapa sobre embasamento, telhado metálico de duas águas ("perfil":
             "duas_aguas") ou em arco ("arco"), com faixas de telha translúcida opcionais
  telha      casinha de alvenaria com telhado baixo de fibrocimento, janelas e porta
  laje       caixa de alvenaria com platibanda e laje impermeabilizada clara
  garagem    cobertura de uma água sobre pilares, sem paredes
"""
import math

from shapely import affinity
from shapely.geometry import Polygon, box

PAREDE = '#e4e0d6'
CHAPA = '#c9cdcf'
FIBROCIMENTO = '#b9ab92'
CINZA_ESCURO = '#4f5559'
VIDRO = '#55707e'
CALCO = '#8d8f8c'


def _escurece(cor, f=.82):
    r, g, b = (int(cor[i:i + 2], 16) for i in (1, 3, 5))
    return '#%02x%02x%02x' % tuple(max(0, min(255, round(c * f))) for c in (r, g, b))


class Anexo:
    """Plano local do contorno: s ao longo do lado maior, t atravessando (metros)."""

    def __init__(self, feicao, predio):
        self.predio = predio
        anel = feicao['geometry']['coordinates'][0]
        self.lon0 = sum(p[0] for p in anel[:-1]) / (len(anel) - 1)
        self.lat0 = sum(p[1] for p in anel[:-1]) / (len(anel) - 1)
        self.kx = 111_320 * math.cos(math.radians(self.lat0))
        self.ky = 110_574.0
        local = Polygon([((x - self.lon0) * self.kx, (y - self.lat0) * self.ky) for x, y in anel]).buffer(0)
        ret = list(local.minimum_rotated_rectangle.exterior.coords)
        lados = [(math.dist(ret[i], ret[i + 1]), i) for i in range(2)]
        comp, i = max(lados)
        ax, ay = ret[i]
        bx, by = ret[i + 1]
        self.ang = math.atan2(by - ay, bx - ax)
        cx, cy = local.minimum_rotated_rectangle.centroid.coords[0]
        self.cx, self.cy = cx, cy
        # Contorno no plano (s, t), centrado no retângulo mínimo.
        self.contorno = affinity.rotate(affinity.translate(local, -cx, -cy), -self.ang, origin=(0, 0), use_radians=True)
        x0, y0, x1, y1 = self.contorno.bounds
        self.L, self.W = x1 - x0, y1 - y0
        self.s0, self.t0 = x0, y0
        self.retangular = self.contorno.area / (self.L * self.W) > .95
        # Paredes 3 cm para fora do contorno do OSM: o bloco simples do campus fica por dentro
        # (sem faces coincidentes piscando) enquanto o mapa ainda o desenhar.
        self.corpo = self.contorno.buffer(.03, join_style='mitre')
        self.features = []

    def ll(self, s, t):
        c, n = math.cos(self.ang), math.sin(self.ang)
        x, y = self.cx + s * c - t * n, self.cy + s * n + t * c
        return [round(self.lon0 + x / self.kx, 7), round(self.lat0 + y / self.ky, 7)]

    def peca(self, geom, base, topo, cor, parte):
        if geom.is_empty or topo - base < .005:
            return
        for g in getattr(geom, 'geoms', [geom]):
            if g.geom_type != 'Polygon' or g.area < .002:
                continue
            aneis = []
            for anel in [g.exterior, *g.interiors]:
                pts = []
                for s, t in anel.coords[:-1]:
                    p = self.ll(s, t)
                    if not pts or p != pts[-1]:
                        pts.append(p)
                if len(pts) >= 3 and pts[0] != pts[-1]:
                    aneis.append(pts + [pts[0]])
            if aneis:
                self.features.append({'type': 'Feature', 'properties': {
                    'tipo': 'exterior', 'predio': self.predio, 'parte': parte,
                    'base_m': round(max(0., base), 3), 'altura_m': round(topo, 3), 'cor_hex': cor},
                    'geometry': {'type': 'Polygon', 'coordinates': aneis}})

    # ---------------------------------------------------------------- auxiliares

    @property
    def extremos(self):
        return self.s0, self.s0 + self.L, self.t0, self.t0 + self.W

    def placa_lateral(self, lado, de, ate, base, topo, cor, parte, espessura=.05, saliencia=.03):
        """Placa colada numa face do retângulo: lado 'n'/'s' (faces longas, t máx./mín.)
        ou 'l'/'o' (pontas, s máx./mín.); de/ate medidos ao longo da face."""
        s0, s1, t0, t1 = self.extremos
        if lado in ('n', 's'):
            t = t1 if lado == 'n' else t0
            sinal = 1 if lado == 'n' else -1
            g = box(s0 + de, min(t + sinal * saliencia, t + sinal * (saliencia + espessura)),
                    s0 + ate, max(t + sinal * saliencia, t + sinal * (saliencia + espessura)))
        else:
            s = s1 if lado == 'l' else s0
            sinal = 1 if lado == 'l' else -1
            g = box(min(s + sinal * saliencia, s + sinal * (saliencia + espessura)), t0 + de,
                    max(s + sinal * saliencia, s + sinal * (saliencia + espessura)), t0 + ate)
        self.peca(g, base, topo, cor, parte)

    def telhado(self, beirada, cumeeira, topo, perfil, cor, espessura=.12, faixas=None, claraboias=None):
        """Duas águas ou arco com a cumeeira ao longo de s; faixas maciças desde o beiral."""
        s0, s1, t0, t1 = self.extremos
        b = .35
        area = self.contorno.buffer(b, join_style='mitre')
        n = faixas or max(6, round(self.W / .9))
        alturas = []
        for k in range(n):
            ta, tb = t0 - b + (self.W + 2 * b) * k / n, t0 - b + (self.W + 2 * b) * (k + 1) / n
            meio = ((ta + tb) / 2 - (t0 - b)) / (self.W + 2 * b)
            if perfil == 'arco':
                z = beirada + (cumeeira - beirada) * math.sin(math.pi * meio)
            elif perfil == 'uma_agua':
                z = beirada + (cumeeira - beirada) * meio
            else:
                z = beirada + (cumeeira - beirada) * (1 - abs(2 * meio - 1))
            z = min(z, topo - espessura)
            alturas.append((ta, tb, z))
            self.peca(box(s0 - b, ta, s1 + b, tb).intersection(area), beirada, z + espessura, cor, 'cobertura')
        if claraboias:
            # Telhas translúcidas: faixas claras atravessando as águas, por cima da chapa.
            passo, larg = claraboias.get('passo', 2.4), claraboias.get('largura', .9)
            s = s0 + passo / 2
            while s + larg <= s1 - .3:
                for ta, tb, z in alturas:
                    g = box(s, ta, s + larg, tb).intersection(self.contorno.buffer(b - .05, join_style='mitre'))
                    self.peca(g, z + espessura, z + espessura + .025, claraboias.get('cor', '#eef0ea'), 'claraboia')
                s += passo

    def janelas(self, lados, base, topo, largura=1.4, passo=3.2, cor=VIDRO):
        for lado in lados:
            comp = self.L if lado in ('n', 's') else self.W
            n = int((comp - 1.0) // passo)
            if n < 1:
                continue
            ini = (comp - (n - 1) * passo) / 2
            for k in range(n):
                c = ini + k * passo
                self.placa_lateral(lado, c - largura / 2, c + largura / 2, base, topo, cor, 'janela')

    def porta(self, lado, largura, topo, cor=CINZA_ESCURO):
        comp = self.L if lado in ('n', 's') else self.W
        self.placa_lateral(lado, comp / 2 - largura / 2, comp / 2 + largura / 2, 0, topo, cor, 'porta')

    # ---------------------------------------------------------------- modelos

    def conteiner(self, a, H):
        s0, s1, t0, t1 = self.extremos
        cores = a.get('cores', ['#e6e4de'])
        h_cont = min(H, a.get('altura_conteiner', 2.75))
        calco = .15
        topo = h_cont
        # Quantos módulos: ao longo, 20 ou 40 pés (o que esticar menos); atravessando, 2,44 m.
        n20, n40 = self.L / 6.06, self.L / 12.19
        n_s = max(1, round(n40)) if abs(n40 - round(n40)) < abs(n20 - round(n20)) and n40 > .6 else max(1, round(n20))
        n_t = max(1, round(self.W / 2.44 - .01))
        ds, dt = self.L / n_s, self.W / n_t
        k = 0
        for i in range(n_s):
            for j in range(n_t):
                cor = cores[k % len(cores)]
                k += 1
                a0, a1 = s0 + i * ds + .02, s0 + (i + 1) * ds - .02
                b0, b1 = t0 + j * dt + .02, t0 + (j + 1) * dt - .02
                escuro = _escurece(cor)
                for cs, ct in ((a0, b0), (a0, b1), (a1, b0), (a1, b1)):
                    self.peca(box(cs - .15, ct - .15, cs + .15, ct + .15).intersection(box(a0, b0, a1, b1)), 0, calco, CALCO, 'calco')
                self.peca(box(a0 + .04, b0 + .04, a1 - .04, b1 - .04), calco, topo - .06, cor, 'conteiner')
                # Teto levemente mais claro e colunas de canto.
                self.peca(box(a0, b0, a1, b1), topo - .06, topo, _escurece(cor, 1.06), 'conteiner')
                for cs, ct in ((a0, b0), (a0, b1 - .16), (a1 - .16, b0), (a1 - .16, b1 - .16)):
                    self.peca(box(cs, ct, cs + .16, ct + .16), calco, topo - .06, escuro, 'conteiner')
                # Chapa ondulada: nervuras verticais nas faces longas que dão para fora.
                faces = ([(b0, -1)] if j == 0 else []) + ([(b1, 1)] if j == n_t - 1 else [])
                passo = .42
                s = a0 + .3
                while s + .14 < a1 - .2:
                    for tb, sinal in faces:
                        self.peca(box(s, min(tb, tb - sinal * .05), s + .14, max(tb, tb - sinal * .05)),
                                  calco + .1, topo - .12, escuro, 'nervura')
                    s += passo
                # Porta de duas folhas na ponta: emenda e quatro travas verticais.
                ponta = a1 if i == n_s - 1 else None
                if ponta is not None:
                    mid = (b0 + b1) / 2
                    for tt in (b0 + .35, mid - .25, mid + .2, b1 - .4):
                        self.peca(box(ponta, tt, ponta + .05, tt + .05), calco + .1, topo - .15, CINZA_ESCURO, 'porta')
                    self.peca(box(ponta - .01, mid - .02, ponta + .03, mid + .02), calco + .05, topo - .1, escuro, 'porta')
        if H > h_cont + .45:
            # Cobertura de chapa sobre pilaretes: sombra para os contêineres (o OSM mede o topo dela).
            for cs in (s0 - .25, s1 + .1):
                for ct in (t0 - .25, t1 + .1):
                    self.peca(box(cs, ct, cs + .15, ct + .15), 0, H - .08, '#6c7378', 'pilar')
            self.telhado(H - .3, H, H, 'uma_agua', a.get('cor_telhado', CHAPA), espessura=.08, faixas=4)

    def galpao(self, a, H):
        flecha = a.get('flecha', min(1.3, self.W * .1))
        beirada = H - flecha
        parede = a.get('cor_parede', '#d9dcdc')
        self.peca(self.corpo, 0, .9, a.get('cor_embasamento', '#b7b2a6'), 'embasamento')
        self.peca(self.corpo, .9, beirada, parede, 'parede')
        if self.retangular:
            # Portão de enrolar numa ponta e faixa de janelas altas nas faces longas.
            self.porta(a.get('porta', 'l'), min(3.2, self.W * .45), min(beirada - .3, 3.0))
            self.janelas(('n', 's'), beirada - .9, beirada - .3, largura=2.0, passo=4.0, cor='#6d8590')
        self.telhado(beirada, H, H, a.get('perfil', 'duas_aguas'), a.get('cor_telhado', CHAPA),
                     claraboias=a.get('claraboias'))

    def telha(self, a, H):
        flecha = a.get('flecha', min(.7, self.W * .08))
        beirada = H - flecha
        self.peca(self.corpo, 0, beirada, a.get('cor_parede', PAREDE), 'parede')
        if self.retangular:
            self.janelas(a.get('lados_janela', ('n', 's')), 1.1, min(2.1, beirada - .2))
            self.porta(a.get('porta', 'l'), 1.0, min(2.1, beirada - .15), a.get('cor_porta', '#7a6a58'))
        self.telhado(beirada, H, H, a.get('perfil', 'duas_aguas'), a.get('cor_telhado', FIBROCIMENTO))

    def laje(self, a, H):
        parede = a.get('cor_parede', PAREDE)
        self.peca(self.corpo, 0, H - .25, parede, 'parede')
        miolo = self.contorno.buffer(-.18, join_style='mitre')
        self.peca(self.corpo.difference(miolo), H - .25, H, _escurece(parede, 1.03), 'platibanda')
        self.peca(miolo, H - .25, H - .17, a.get('cor_laje', '#efefec'), 'laje')
        if self.retangular:
            self.janelas(a.get('lados_janela', ('n', 's')), 1.1, min(2.2, H - .6))
            self.porta(a.get('porta', 'l'), 1.0, min(2.1, H - .5), a.get('cor_porta', '#6c6f70'))

    def garagem(self, a, H):
        s0, s1, t0, t1 = self.extremos
        n = max(1, round(self.L / 3.3))
        for i in range(n + 1):
            s = s0 + .15 + (self.L - .3 - .14) * i / n
            for t in (t0 + .15, t1 - .29):
                self.peca(box(s, t, s + .14, t + .14).intersection(self.contorno), 0, H - .3, '#7b8084', 'pilar')
        self.telhado(H - .35, H - .05, H, 'uma_agua', a.get('cor_telhado', '#868c90'), espessura=.06, faixas=5)
        # Vaga marcada no piso: faixa clara fina, encosta no chão (piso da garagem).
        self.peca(self.contorno.buffer(-.05), 0, .04, '#c8c4bb', 'piso')


def gerar_anexos(cfg, campus):
    """Peças de todos os anexos de config/exteriores/anexos.json; contorno e altura do campus."""
    por_id = {f['properties']['id']: f for f in campus['features']
              if f['properties'].get('tipo') == 'predio' and f['geometry']['type'] == 'Polygon'}
    features = []
    for a in cfg.get('anexos', []):
        f = por_id.get(a['osm'])
        if f is None:
            continue
        p = f['properties']
        anexo = Anexo(f, p.get('predio') or p['id'])
        getattr(anexo, a['modelo'])(a, float(a.get('altura', p['altura'])))
        features += anexo.features
    return features

