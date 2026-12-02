"""Gera o mapa interno (GeoJSON) de um prédio SEM planta em PDF, a partir de um JSON
escrito à mão (fotos, notícias, medidas no satélite).

Uso:
    python -m scripts.planta_manual config/plantas/ru.json [--saida frontend/public/assets/data/ru.geojson]

A saída tem o mesmo formato do scripts/planta_para_geojson.py (ued.geojson, uac.geojson),
que o mapa do campus (campus.js), o motor de rotas (rotas.js) e o servidor
(backend/plantas.py) já leem. Para o prédio aparecer, registre em config/plantas/predios.json:
    {"id": "<id>", "nome": "...", "titulo": "...", "geojson": "frontend/public/assets/data/<id>.geojson"}
com o mesmo "id" do prédio no campus.geojson (propriedade "predio").

Estilo (regra do mapa interno): cada ambiente é um bloco maciço com a forma e a área
reais; não há paredes altas. Entre dois blocos vizinhos fica um vão vazio exatamente onde
está a parede: cada ambiente encolhe parede_m/2 de cada lado. Portas são pequenas peças
de piso que atravessam esse vão. Ambientes são retângulos encaixados; diagonal só em
jardim, pátio e rampa.

---------------------------------------------------------------- formato do JSON
Todas as medidas em metros, no sistema local do prédio (x ao longo da fachada principal,
y para o outro lado, mesma convenção da "ancora" de config/exteriores/*.json e do
para_lonlat de modelos_exterior.py / planta_para_geojson.py).

{
  "predio": "RU",                      nome curto (vai para properties.predio)
  "id": "ru",                        id do prédio no campus.geojson e no predios.json
  "titulo": "Restaurante Universitário",
  "ancora": {"lat": .., "lon": .., "rotacao_graus": .., "escala": 1.0 (opcional)},
  "pe_direito_m": 4.0,                 altura de um andar (escadas e 3D)
  "parede_m": 0.15,                    espessura das paredes = largura do vão entre blocos
  "referencia_vertical_m": 0,          (opcional) cota do térreo sobre o chão do campus
  "contorno": [[x, y], ...],           (opcional) contorno externo do prédio: laje do piso
                                       e limite dos ambientes; sem ele, vale a união dos
                                       ambientes de cada andar
  "saida": "frontend/public/assets/data/ru.geojson",   (opcional) padrão: frontend/public/assets/data/<id>.geojson
  "entradas_somente": true,            (opcional) só as portas com "entrada": true abrem a fachada
                                       para a rota; as outras portas para a rua ficam fechadas
  "fontes": ["url ou descrição", ...],
  "observacao": "o que foi medido e o que foi inferido",
  "andares": [
    {"nivel": 0, "nome": "Térreo", "codigo": "T",
     "contorno": [[x, y], ...],        (opcional) contorno só deste andar
     "ambientes": [
       {"nome": "Cozinha",
        "categoria": "servico",        (opcional) senão é deduzida do nome, como em
                                       planta_para_geojson.categoria() (+ palavras de RU)
        "retangulo": [x0, y0, x1, y1]  ou  "poligono": [[x, y], ...],
                                       pelo EIXO das paredes (o gerador desconta a parede)
        "area": 70.5,                  (opcional) área conhecida (m²); se a forma der mais
                                       de 5% de diferença, o gerador para com erro
        "codigo": "T-010",             (opcional) código fixo; senão <codigo>-001, -002...
                                       na ordem do arquivo
        "cor_hex": "#aabbcc",          (opcional)
        "observacao": "texto curto",   (opcional) vai para observacao_modelo
        "sem_vao": true,               (opcional) não abre vão livre automático com
                                       ambientes andáveis vizinhos (só pelas portas)
        "portas": [{"em": [x, y], "largura": 0.9}, ...]
                                       ponto sobre uma parede do ambiente (eixo); a porta
                                       liga o ambiente ao vizinho do outro lado da parede,
                                       ou à rua se a parede for a fachada
       }]}],
  "escadas": [
    {"nome": "Escada", "andar_origem": 0, "andar_chegada": 1,
     "retangulo": [x0, y0, x1, y1],    vão da escada (mesmo lugar em todos os andares)
     "eixo": "x" | "y",                direção da subida
     "sentido": 1 | -1,                1 sobe para x (ou y) maior
     "patamar_m": 1.2,                 (opcional) patamar de chegada no topo
     "portas": [...]}],                (opcional) como nos ambientes; sem portas, a escada
                                       se abre para a circulação vizinha (vão livre)
  "elevadores": [
    {"nome": "Elevador", "andares": [0, 1], "retangulo": [x0, y0, x1, y1], "portas": [...]}]
}

Vão livre automático: dois ambientes andáveis vizinhos (circulação, pátio, escada,
elevador, rampa) que dividem uma parede de mais de 0,5 m ficam ligados por um vão do
comprimento da parede (a não ser que um deles tenha "sem_vao").

Conferências (o gerador para com erro, sem gravar, se alguma falhar):
- ambientes do mesmo andar não se sobrepõem e ficam dentro do contorno;
- toda porta fica sobre uma parede do seu ambiente e cabe nela;
- todo ambiente é alcançável a partir de uma porta na fachada, andando só por circulação,
  pátio, escada, elevador, rampa e portas (como no motor de rotas);
- com o prédio no campus.geojson, avisa o quanto de cada ambiente sai do contorno do OSM.
"""
import argparse
import json
import math
import sys
from collections import deque
from pathlib import Path

from shapely.geometry import LineString, Point, Polygon, shape
from shapely.ops import unary_union

if __package__:
    from .geometria import sanear
    from .modelos_exterior import para_lonlat
    from .planta_para_geojson import categoria as categoria_base, de_lonlat, sem_acento
else:
    from geometria import sanear
    from modelos_exterior import para_lonlat
    from planta_para_geojson import categoria as categoria_base, de_lonlat, sem_acento

RAIZ = Path(__file__).resolve().parents[1]
ANDAVEIS = {'circulacao', 'patio', 'escada', 'elevador', 'rampa'}  # mesmos do rotas.js (sem jardim)
SOBRA_PORTA = 0.05   # a porta entra 5 cm em cada bloco, para não sobrar fresta
PORTA_FORA_M = 0.6   # porta da fachada avança sobre a calçada (o contorno do OSM varia uns cm)
VAO_MIN_M = 0.5      # parede comum mínima para abrir vão livre entre ambientes andáveis

# Palavras de prédios sem planta (RU, laboratórios) que o planta_para_geojson não conhece.
# Vêm antes das de lá: a primeira que bater vence.
CATEGORIAS_EXTRA = [
    ('banheiro', ('vestiario', 'sanitario', 'banheiro', 'wc')),
    ('patio', ('varanda', 'terraco')),
    ('convivencia', ('refeitorio', 'restaurante', 'lanchonete', 'refeicoes')),
    ('circulacao', ('corredor', 'circulacao', 'hall', 'fila', 'catraca', 'saguao', 'distribuicao')),
    ('servico', ('cozinha', 'preparo', 'coccao', 'camara', 'lavagem', 'mercadorias', 'balcao', 'despensa',
                 'estoque', 'lixo', 'residuos', 'gas', 'casa de maquinas', 'deposito')),
    ('sala', ('administracao', 'nutricao', 'nutricionista', 'escritorio')),
]


def categoria(nome):
    base = sem_acento(nome)
    for cat, palavras in CATEGORIAS_EXTRA:
        if any(p in base for p in palavras):
            return cat
    return categoria_base(nome)


class ErroPlanta(Exception):
    pass


def _poligono(item):
    if 'retangulo' in item:
        x0, y0, x1, y1 = item['retangulo']
        g = Polygon([(x0, y0), (x1, y0), (x1, y1), (x0, y1)])
    elif 'poligono' in item:
        g = Polygon(item['poligono'])
    else:
        raise ErroPlanta(f"{item.get('nome')}: falta 'retangulo' ou 'poligono'")
    if not g.is_valid or g.area <= 0:
        raise ErroPlanta(f"{item.get('nome')}: forma inválida")
    return g.normalize()


def _encolher(g, d):
    r = g.buffer(-d, join_style='mitre')
    if r.geom_type != 'Polygon':
        r = max(getattr(r, 'geoms', []), key=lambda p: p.area, default=Polygon())
    return r


def _arestas(g):
    c = list(g.exterior.coords)
    return [LineString([a, b]) for a, b in zip(c, c[1:]) if math.dist(a, b) > 1e-6]


class Gerador:
    def __init__(self, cfg):
        self.cfg = cfg
        self.w = cfg.get('parede_m', 0.15)
        self.pe = cfg.get('pe_direito_m', 4.0)
        self.conv = para_lonlat(cfg['ancora'])
        self.andares = {a['nivel']: a for a in cfg['andares']}
        self.salas = []      # dict: id, andar, nome, categoria, geom (eixo), bloco (encolhido), cfg
        self.features = []
        self.ligacoes = []   # (id_a, id_b | 'rua')
        self.contornos = {}

    # ---------------------------------------------------------------- geometria

    def ll(self, g):
        aneis = [g.exterior] + list(g.interiors)
        return {'type': 'Polygon', 'coordinates': [[self.conv(x, y) for x, y in a.coords] for a in aneis]}

    def m2(self, g):
        return g.area * self.cfg['ancora'].get('escala', 1.0) ** 2

    # ---------------------------------------------------------------- ambientes

    def montar(self):
        cont = {n: 0 for n in self.andares}
        usados = set()

        def novo_codigo(nivel, pedido=None):
            if pedido:
                if pedido in usados:
                    raise ErroPlanta(f'código repetido: {pedido}')
                usados.add(pedido)
                return pedido
            while True:
                cont[nivel] += 1
                c = f"{self.andares[nivel]['codigo']}-{cont[nivel]:03d}"
                if c not in usados:
                    usados.add(c)
                    return c

        def sala(nivel, item, cat, geom=None, bloco=None, extra=None):
            if nivel not in self.andares:
                raise ErroPlanta(f"{item.get('nome')}: andar {nivel} não está em 'andares'")
            geom = geom or _poligono(item)
            bloco = bloco or _encolher(geom, self.w / 2)
            if bloco.is_empty or self.m2(bloco) < 0.3:
                raise ErroPlanta(f"{item.get('nome')}: some ao descontar a parede (pequeno demais)")
            s = {'id': novo_codigo(nivel, item.get('codigo') if not extra else None), 'andar': nivel,
                 'nome': item.get('nome'), 'categoria': cat, 'geom': geom, 'bloco': bloco, 'cfg': item,
                 'portas': item.get('portas', []), 'sem_vao': item.get('sem_vao', False), 'ref': geom,
                 **(extra or {})}
            self.salas.append(s)
            return s

        for andar in self.cfg['andares']:
            for item in andar.get('ambientes', []):
                cat = item.get('categoria') or categoria(item['nome'])
                if cat == 'vazio':
                    continue
                sala(andar['nivel'], item, cat)

        self.degraus = []
        for k, esc in enumerate(self.cfg.get('escadas', [])):
            a0, a1 = esc['andar_origem'], esc['andar_chegada']
            if a1 <= a0:
                raise ErroPlanta(f"{esc.get('nome')}: andar_chegada deve ser maior que andar_origem")
            geom = _poligono(esc)
            x0, y0, x1, y1 = esc['retangulo']
            x0, x1 = sorted((x0, x1))
            y0, y1 = sorted((y0, y1))
            pat = esc.get('patamar_m', 1.2)
            eixo, sentido = esc.get('eixo', 'x' if x1 - x0 >= y1 - y0 else 'y'), esc.get('sentido', 1)
            if eixo == 'x':
                chegada = (x1 - pat, y0, x1, y1) if sentido > 0 else (x0, y0, x0 + pat, y1)
                lance = (x0, y0, x1 - pat, y1) if sentido > 0 else (x0 + pat, y0, x1, y1)
            else:
                chegada = (x0, y1 - pat, x1, y1) if sentido > 0 else (x0, y0, x1, y0 + pat)
                lance = (x0, y0, x1, y1 - pat) if sentido > 0 else (x0, y0 + pat, x1, y1)
            chegada_p = Polygon([(chegada[0], chegada[1]), (chegada[2], chegada[1]),
                                 (chegada[2], chegada[3]), (chegada[0], chegada[3])])
            chegada_g = _encolher(chegada_p, self.w / 2)
            nome = esc.get('nome', 'Escada')
            anterior = None
            for nivel in range(a0, a1 + 1):
                topo = nivel > a0
                s = sala(nivel, {**esc, 'nome': nome}, 'escada', geom=geom,
                         bloco=chegada_g if topo else None,
                         extra={'escada': k, 'area_cheia': self.m2(_encolher(geom, self.w / 2)),
                                **({'ref': chegada_p} if topo else {})})
                if anterior:
                    self.ligacoes.append((anterior['id'], s['id']))
                if nivel < a1:
                    self.degraus.append((s, nivel, lance, eixo, sentido))
                anterior = s
        for k, el in enumerate(self.cfg.get('elevadores', [])):
            anterior = None
            for nivel in el['andares']:
                s = sala(nivel, {**el, 'nome': el.get('nome', 'Elevador')}, 'elevador', extra={'elevador': k})
                if anterior:
                    self.ligacoes.append((anterior['id'], s['id']))
                anterior = s

    # ---------------------------------------------------------------- conferências

    def conferir_forma(self):
        erros = []
        for nivel, andar in self.andares.items():
            doandar = [s for s in self.salas if s['andar'] == nivel]
            c = andar.get('contorno') or self.cfg.get('contorno')
            contorno = Polygon(c) if c else unary_union([s['geom'] for s in doandar]).buffer(0)
            if not contorno.is_valid:
                erros.append(f'{andar["nome"]}: contorno inválido')
            self.contornos[nivel] = contorno
            for i, a in enumerate(doandar):
                fora = a['geom'].difference(contorno)
                if self.m2(fora) > 0.05:
                    erros.append(f"{a['id']} {a['nome']}: {self.m2(fora):.2f} m² fora do contorno do prédio")
                for b in doandar[i + 1:]:
                    if a.get('escada') is not None and a.get('escada') == b.get('escada'):
                        continue
                    inter = a['geom'].intersection(b['geom'])
                    if self.m2(inter) > 0.01:
                        erros.append(f"{a['id']} {a['nome']} e {b['id']} {b['nome']} se sobrepõem ({self.m2(inter):.2f} m²)")
            for s in doandar:
                area = s['cfg'].get('area')
                obtida = self.m2(s['bloco'])
                if area and s['categoria'] != 'escada' and abs(area - obtida) > max(1.0, .05 * area):
                    erros.append(f"{s['id']} {s['nome']}: área informada {area} m², a forma dá {obtida:.1f} m²")
        if erros:
            raise ErroPlanta('Formas com problema:\n  ' + '\n  '.join(erros))

    # ---------------------------------------------------------------- portas e vãos

    def vizinho(self, nivel, ponto, exceto):
        for s in self.salas:
            if s['andar'] == nivel and s is not exceto and s['ref'].buffer(1e-6).contains(ponto):
                return s
        return None

    def portas(self):
        erros = []
        w = self.w
        for s in self.salas:
            geom_ref = s['ref']  # no andar de cima, a escada é só o patamar de chegada
            for porta in s['portas']:
                q = Point(porta['em'])
                larg = porta.get('largura', 0.9)
                aresta = min(_arestas(geom_ref), key=lambda e: e.distance(q))
                if aresta.distance(q) > 0.3:
                    erros.append(f"{s['id']} {s['nome']}: porta em {porta['em']} não está sobre uma parede do ambiente")
                    continue
                (ax, ay), (bx, by) = aresta.coords
                comp = aresta.length
                tx, ty = (bx - ax) / comp, (by - ay) / comp
                t = max(0.0, min(comp, (q.x - ax) * tx + (q.y - ay) * ty))
                if t - larg / 2 < w / 2 - 1e-6 or t + larg / 2 > comp - w / 2 + 1e-6:
                    erros.append(f"{s['id']} {s['nome']}: porta de {larg} m em {porta['em']} não cabe na parede ({comp:.2f} m)")
                    continue
                cx, cy = ax + tx * t, ay + ty * t
                nx, ny = ty, -tx
                if geom_ref.contains(Point(cx + nx * 0.05, cy + ny * 0.05)):
                    nx, ny = -nx, -ny  # normal para fora do ambiente
                outro = self.vizinho(s['andar'], Point(cx + nx * (w / 2 + 0.05), cy + ny * (w / 2 + 0.05)), s)
                contorno = self.contornos[s['andar']]
                rua = outro is None and not contorno.buffer(-1e-3).contains(Point(cx + nx * (w / 2 + 0.05), cy + ny * (w / 2 + 0.05)))
                if outro is None and not rua:
                    erros.append(f"{s['id']} {s['nome']}: porta em {porta['em']} dá para um espaço sem ambiente")
                    continue
                d0 = -(w / 2 + SOBRA_PORTA)
                d1 = (PORTA_FORA_M if rua else w / 2 + SOBRA_PORTA)
                pts = [(cx + tx * a + nx * b, cy + ty * a + ny * b)
                       for a, b in ((-larg / 2, d0), (larg / 2, d0), (larg / 2, d1), (-larg / 2, d1))]
                g = Polygon(pts)
                lado = [x for x in (s, outro) if x]
                invadidos = [x['id'] for x in self.salas if x['andar'] == s['andar'] and x not in lado
                             and self.m2(x['bloco'].intersection(g)) > 0.005]
                if invadidos:
                    erros.append(f"{s['id']} {s['nome']}: porta em {porta['em']} invade {invadidos}")
                    continue
                # "entradas_somente": só as portas de entrada abrem a fachada para a rota; as outras
                # portas para a rua (serviço, emergência, ou estimadas sem confirmação) ficam fechadas.
                somente = rua and self.cfg.get('entradas_somente')
                extra = ({'entrada': True, **({'entrada_unica': True} if somente else {})} if porta.get('entrada')
                         else {'externa': True} if somente else {})
                self.features.append({'type': 'Feature', 'properties': {'tipo': 'porta', 'andar': s['andar'], **extra},
                                      'geometry': self.ll(g)})
                self.ligacoes.append((s['id'], outro['id'] if outro else 'rua'))
        if erros:
            raise ErroPlanta('Portas com problema:\n  ' + '\n  '.join(erros))

        # Vão livre entre ambientes andáveis vizinhos.
        w = self.w
        for nivel in self.andares:
            andaveis = [s for s in self.salas if s['andar'] == nivel and s['categoria'] in ANDAVEIS and not s['sem_vao']]
            blocos = [s for s in self.salas if s['andar'] == nivel]
            for i, a in enumerate(andaveis):
                for b in andaveis[i + 1:]:
                    if a.get('escada') is not None and a.get('escada') == b.get('escada'):
                        continue
                    comum = a['ref'].boundary.intersection(b['ref'].boundary)
                    linhas = [g for g in getattr(comum, 'geoms', [comum]) if g.geom_type in ('LineString', 'MultiLineString')]
                    linhas = [l for g in linhas for l in getattr(g, 'geoms', [g])]
                    for l in linhas:
                        if l.length < VAO_MIN_M:
                            continue
                        vao = l.buffer(w / 2 + SOBRA_PORTA, cap_style='flat', join_style='mitre')
                        for o in blocos:
                            if o is not a and o is not b:
                                vao = vao.difference(o['bloco'])
                        vao = _encolher(vao, 0) if vao.geom_type != 'Polygon' else vao
                        if vao.is_empty:
                            continue
                        self.features.append({'type': 'Feature', 'properties': {'tipo': 'porta', 'andar': nivel},
                                              'geometry': self.ll(vao)})
                        self.ligacoes.append((a['id'], b['id']))

    def conferir_acesso(self):
        viz = {s['id']: set() for s in self.salas}
        viz['rua'] = set()
        for a, b in self.ligacoes:
            viz[a].add(b)
            viz[b].add(a)
        por_id = {s['id']: s for s in self.salas}
        visto, fila = {'rua'}, deque(['rua'])
        while fila:
            n = fila.popleft()
            if n != 'rua' and por_id[n]['categoria'] not in ANDAVEIS:
                continue  # sala é ponto final: não se atravessa uma sala para chegar em outra
            for m in viz[n]:
                if m not in visto:
                    visto.add(m)
                    fila.append(m)
        if len(visto) == 1:
            raise ErroPlanta('Nenhuma porta na fachada: o prédio não tem entrada.')
        sem = [f"{s['id']} {s['nome']}" for s in self.salas if s['id'] not in visto]
        # Escada e elevador precisam sair para a circulação em cada andar (o patamar de
        # chegada encostado num corredor), não só ligar um andar ao outro.
        sem += [f"{s['id']} {s['nome']} (andar {s['andar']}: não encosta em circulação nem tem porta)"
                for s in self.salas if s['categoria'] in ('escada', 'elevador')
                and not any(por_id[m]['andar'] == s['andar'] for m in viz[s['id']] if m != 'rua')
                and 'rua' not in viz[s['id']]]
        if sem:
            raise ErroPlanta('Ambientes sem caminho a partir da entrada (pela circulação e portas):\n  '
                             + '\n  '.join(sem))

    # ---------------------------------------------------------------- saída

    def gerar(self):
        self.montar()
        self.conferir_forma()
        self.portas()
        self.conferir_acesso()
        feats = []
        furos = {}
        for s, nivel, lance, eixo, sentido in self.degraus:
            x0, y0, x1, y1 = lance  # a laje de cima abre sobre o lance; o patamar de chegada fica
            furos.setdefault(nivel + 1, []).append(Polygon([(x0, y0), (x1, y0), (x1, y1), (x0, y1)]).intersection(
                _encolher(s['geom'], self.w / 2)))
        for nivel, contorno in self.contornos.items():
            piso = contorno
            for f in furos.get(nivel, []):
                piso = piso.difference(f)
            for parte in getattr(piso, 'geoms', [piso]):
                feats.append({'type': 'Feature', 'properties': {'tipo': 'piso', 'andar': nivel}, 'geometry': self.ll(parte)})
        for s in self.salas:
            b = s['bloco']
            c = b.centroid if b.contains(b.centroid) else b.representative_point()
            p = {'tipo': 'ambiente', 'id': s['id'], 'nome': s['nome'], 'categoria': s['categoria'],
                 'andar': s['andar'], 'area_m2': round(s.get('area_cheia') or self.m2(b), 1),
                 'rotulo': self.conv(c.x, c.y), 'nomeado': bool(s['nome'])}
            if s['cfg'].get('cor_hex'):
                p['cor_hex'] = s['cfg']['cor_hex']
            if s['cfg'].get('observacao'):
                p['observacao_modelo'] = s['cfg']['observacao'][:500]
            feats.append({'type': 'Feature', 'id': s['id'], 'properties': p, 'geometry': self.ll(b)})
        feats.extend(self.features)
        feats.extend(self.pecas_degraus())
        cfg = self.cfg
        geo = {'type': 'FeatureCollection', 'properties': {
            'predio': cfg['predio'],
            'andares': [{k: a[k] for k in ('nivel', 'nome', 'codigo')} for a in cfg['andares']],
            'fonte': 'planta estimada (sem PDF): ' + '; '.join(cfg.get('fontes', [])),
            'pe_direito': self.pe, 'ancora': cfg['ancora'],
            **({'referencia_vertical_m': cfg['referencia_vertical_m']} if cfg.get('referencia_vertical_m') else {}),
            'aviso': 'Planta estimada a partir de fotos e medidas externas; posições e áreas são aproximadas.',
            **({'observacao': cfg['observacao']} if cfg.get('observacao') else {}),
        }, 'features': feats}
        geo, rel = sanear(geo, recalcular_area=())
        return geo, rel

    def pecas_degraus(self):
        out = []
        for s, nivel, lance, eixo, sentido in self.degraus:
            x0, y0, x1, y1 = lance
            h = self.pe
            n = max(2, round(h / 0.175))
            run = (x1 - x0) if eixo == 'x' else (y1 - y0)
            if run / n < 0.24:
                print(f"  aviso: {s['nome']}: piso de {run / n:.2f} m por degrau (escada curta para {h} m)", file=sys.stderr)
            m = self.w / 2  # o lance fica dentro do bloco encolhido
            for i in range(n):
                j = i if sentido > 0 else n - 1 - i
                if eixo == 'x':
                    r = (x0 + j * run / n, y0 + m, x0 + (j + 1) * run / n, y1 - m)
                else:
                    r = (x0 + m, y0 + j * run / n, x1 - m, y0 + (j + 1) * run / n)
                r = (max(r[0], x0 + m), max(r[1], y0 + m), min(r[2], x1 - m), min(r[3], y1 - m))
                g = Polygon([(r[0], r[1]), (r[2], r[1]), (r[2], r[3]), (r[0], r[3])])
                sub = (i + 1) / n
                out.append({'type': 'Feature', 'properties': {
                    'tipo': 'degrau', 'andar': nivel, 'andar_origem': nivel, 'subida': round(sub, 4),
                    'base_subida': round(max(0, sub - .15 / h), 4), 'altura_escada': h,
                    'parte_escada': 'lance-1', 'ambiente_id': s['id']}, 'geometry': self.ll(g)})
        return out


def conferir_campus(geo, cfg):
    """Quanto de cada ambiente sai do contorno do prédio no campus.geojson (OSM)."""
    try:
        campus = json.loads((RAIZ / 'frontend/public/assets/data/campus.geojson').read_text(encoding='utf-8'))
    except OSError:
        return []
    predio = next((f for f in campus['features'] if f['properties'].get('tipo') in ('predio', 'quadra')
                   and f['properties'].get('predio') == cfg['id']), None)
    if not predio:
        print(f"  aviso: prédio '{cfg['id']}' não está no campus.geojson; o mapa do campus não vai mostrar o interior")
        return []
    inv = de_lonlat(cfg['ancora'])
    contorno = Polygon([inv(*p) for p in predio['geometry']['coordinates'][0]]).buffer(0)
    ruins = []
    for f in geo['features']:
        p = f['properties']
        if p['tipo'] != 'ambiente':
            continue
        g = Polygon([inv(*q) for q in f['geometry']['coordinates'][0]])
        fora = g.difference(contorno).area
        if fora > 0.5 and fora > 0.05 * g.area:
            ruins.append(f"{p['id']} {p['nome']}: {fora:.1f} m² fora do contorno do campus")
    return ruins


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('config')
    ap.add_argument('--saida')
    args = ap.parse_args()
    cfg = json.loads(Path(args.config).read_text(encoding='utf-8'))
    saida = Path(args.saida or cfg.get('saida') or f"frontend/public/assets/data/{cfg['id']}.geojson")
    try:
        geo, rel = Gerador(cfg).gerar()
    except ErroPlanta as e:
        sys.exit(f'ERRO ({args.config}): {e}')
    ruins = conferir_campus(geo, cfg)
    if ruins:
        sys.exit('ERRO: ambientes fora do prédio no campus (confira a âncora):\n  ' + '\n  '.join(ruins))
    n = {}
    for f in geo['features']:
        n[f['properties']['tipo']] = n.get(f['properties']['tipo'], 0) + 1
    print(f"{cfg['predio']}: {n} | saneamento {rel}")
    saida.parent.mkdir(parents=True, exist_ok=True)
    saida.write_text(json.dumps(geo, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(f'Salvo em {saida}')


if __name__ == '__main__':
    main()
