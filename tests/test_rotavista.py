"""Exibição da rota no mapa do campus (frontend/src/campus/rotavista.ts), rodada no Node."""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

JS = Path(__file__).resolve().parents[1] / 'frontend' / 'src' / 'campus'
node = shutil.which('node')
pytestmark = pytest.mark.skipif(node is None, reason='Node não instalado')


def run(corpo: str):
    script = f"const m = await import({json.dumps((JS / 'rotavista.ts').as_uri())});\n{corpo}"
    r = subprocess.run([node, '--input-type=module', '-e', script], capture_output=True, text=True, timeout=30)
    assert r.returncode == 0, r.stderr
    return json.loads(r.stdout)


def linha(coords, andar=0, predio='', ligacao=False):
    return {'type': 'Feature', 'properties': {'andar': andar, 'predio': predio, 'ligacao': ligacao},
            'geometry': {'type': 'LineString', 'coordinates': coords}}


ROTA = [[-48.0452, -15.9897], [-48.0446, -15.9893], [-48.0441, -15.9884], [-48.0437, -15.9889, 4.5]]
CELULAR = {'largura': 390, 'altura': 800, 'margem': {'top': 80, 'bottom': 424, 'left': 30, 'right': 64}}
COMPUTADOR = {'largura': 1440, 'altura': 900, 'margem': {'top': 80, 'bottom': 60, 'left': 420, 'right': 80}}


@pytest.mark.parametrize('tela', [CELULAR, COMPUTADOR])
@pytest.mark.parametrize('rumo,inclinacao', [(0, 0), (-32.3, 52), (75, 60)])
def test_enquadrar_cabe_e_centraliza_na_area_visivel(tela, rumo, inclinacao):
    r = run(f'''
const tela = {json.dumps(tela)}, pts = {json.dumps(ROTA)};
const cam = m.enquadrar(pts, {{...tela, rumo: {rumo}, inclinacao: {inclinacao}, zoomMax: 21}});
const xy = pts.map((p) => m.projetar(p, {{...cam, rumo: {rumo}, inclinacao: {inclinacao}}}, tela));
console.log(JSON.stringify({{cam, xy}}));
''')
    m = tela['margem']
    xs = [p[0] for p in r['xy']]
    ys = [p[1] for p in r['xy']]
    area_l = tela['largura'] - m['left'] - m['right']
    area_a = tela['altura'] - m['top'] - m['bottom']
    # Tudo dentro da área livre (1 px de tolerância) ...
    assert min(xs) >= m['left'] - 1 and max(xs) <= tela['largura'] - m['right'] + 1, xs
    assert min(ys) >= m['top'] - 1 and max(ys) <= tela['altura'] - m['bottom'] + 1, ys
    # ... centrado nela ...
    assert abs((min(xs) + max(xs)) / 2 - (m['left'] + area_l / 2)) < 2
    assert abs((min(ys) + max(ys)) / 2 - (m['top'] + area_a / 2)) < 2
    # ... e ocupando a área numa das direções (sem sobrar zoom).
    assert max((max(xs) - min(xs)) / area_l, (max(ys) - min(ys)) / area_a) > 0.97


def test_enquadrar_sem_inclinacao_bate_com_a_conta_plana():
    """Sem inclinação nem rumo, a escala é a do Mercator: largura em px = metros x px/m."""
    r = run('''
const pts = [[-48.045, -15.989], [-48.044, -15.989]];
const cam = m.enquadrar(pts, {largura: 1000, altura: 1000, margem: {}, zoomMax: 22});
console.log(JSON.stringify(cam));
''')
    import math
    metros = 0.001 * 111320 * math.cos(math.radians(15.989))
    px_por_m = 1000 / metros
    zoom = math.log2(px_por_m * 40075016.686 * math.cos(math.radians(15.989)) / 512)
    assert abs(r['zoom'] - zoom) < 0.01
    assert abs(r['centro'][0] + 48.0445) < 1e-7 and abs(r['centro'][1] + 15.989) < 1e-7


def test_enquadrar_respeita_zoom_maximo_e_zoom_fixo():
    r = run('''
const t = {largura: 400, altura: 800, margem: {top: 80, bottom: 202, left: 30, right: 64}, rumo: -32.3, inclinacao: 52};
const curto = m.enquadrar([[-48.0444, -15.9892], [-48.04441, -15.98921]], {...t, zoomMax: 18.3});
const fixo = m.enquadrar([[-48.0444, -15.9892]], {...t, zoom: 19});
const xy = m.projetar([-48.0444, -15.9892], {...fixo, rumo: -32.3, inclinacao: 52}, t);
console.log(JSON.stringify({curto, fixo, xy, vazio: m.enquadrar([], t)}));
''')
    assert abs(r['curto']['zoom'] - 18.3) < 1e-9
    assert r['fixo']['zoom'] == 19
    # Um ponto só (o GPS) vai para o meio da área livre, acima da folha.
    assert abs(r['xy'][0] - (30 + (400 - 94) / 2)) < 1 and abs(r['xy'][1] - (80 + (800 - 282) / 2)) < 1
    assert r['vazio'] is None


def test_margem_da_tela():
    r = run('''console.log(JSON.stringify([
  m.margemDaTela({largo: true, alturaTela: 900, folha: 0}),
  m.margemDaTela({largo: false, alturaTela: 800, folha: 178}),
  m.margemDaTela({largo: false, alturaTela: 800, folha: 716}),
]));''')
    assert r[0]['left'] == 420
    assert r[1]['bottom'] == 178 + 24
    assert r[2]['bottom'] == 400 + 24   # folha no alto: conta só até o meio


def test_estados_por_andar_aberto():
    linhas = [linha([[0, 0], [1, 0]], 0, 'ued'), linha([[1, 0], [1, 1]], 0, 'ued', True), linha([[1, 1], [2, 1]], 1, 'ued')]
    r = run(f'''const l = {json.dumps(linhas)};
console.log(JSON.stringify([m.estadosDasPernas(l, {{}}), m.estadosDasPernas(l, {{dentro: 'ued', andar: 0}}),
  m.estadosDasPernas(l, {{dentro: 'ued', andar: 1}}), m.estadosDasPernas(l, {{dentro: 'uac', andar: 1}})]));''')
    assert r[0] == ['ativa', 'ativa', 'ativa']
    assert r[1] == ['ativa', 'ativa', 'outra']
    assert r[2] == ['outra', 'ativa', 'ativa']
    assert r[3] == ['outra', 'outra', 'outra']


def test_ligacao_sobe_ou_desce_conforme_a_perna_vizinha():
    sobe = [linha([[0, 0], [1, 0]]), linha([[1, 0], [1, 1]], 0, 'ued', True), linha([[1, 1], [2, 1]], 1, 'ued')]
    desce = [linha([[2, 1], [1, 1]], 2, 'uac'), linha([[1, 1], [1, 0]], 0, 'uac', True), linha([[1, 0], [0, 0]])]
    r = run(f'console.log(JSON.stringify([m.andaresDasPernas({json.dumps(sobe)}), m.andaresDasPernas({json.dumps(desce)})]));')
    assert r[0] == [[0, 0], [0, 1], [1, 1]]
    assert r[1] == [[2, 2], [2, 0], [0, 0]]


def test_faixas_3d_no_andar_certo_e_rampa_subindo():
    lon, lat = -48.0444, -15.9892
    d = 0.00002
    linhas = [linha([[lon, lat], [lon + 5 * d, lat]]),
              linha([[lon + 5 * d, lat], [lon + 5 * d, lat + 5 * d]], 0, 'ued', True),
              linha([[lon + 5 * d, lat + 5 * d], [lon + 9 * d, lat + 5 * d]], 1, 'ued')]
    r = run(f'''
const fc = m.faixasDaRota({json.dumps(linhas)}, (predio, andar) => 1 + andar * 4.1);
console.log(JSON.stringify(fc.features.map((f) => f.properties)));
''')
    pernas = {p['perna'] for p in r}
    assert pernas == {1, 2}, 'térreo fica como linha comum'
    cima = [p for p in r if p['perna'] == 2 and p['camada'] == 'meio']
    assert all(abs(p['altura_m'] - (1 + 4.1 + 0.36 + 0.14)) < 1e-6 for p in cima)
    meio = [p for p in r if p['camada'] == 'meio']
    borda = [p for p in r if p['camada'] == 'borda']
    assert len(meio) == len(borda)
    # Faixa azul por cima da borda branca na mesma peça.
    assert all(a['altura_m'] > b['altura_m'] for a, b in zip(meio, borda))
    rampa = [p['base_m'] for p in r if p['perna'] == 1 and p['camada'] == 'meio']
    assert min(rampa) < 1 + 1.2 and max(rampa) > 1 + 4.1 - 0.5


def test_passo_leva_a_perna_certa():
    linhas = [linha([[0, 0], [1, 0]], 2, 'uac'), linha([[1, 0], [1, 1]], 0, 'uac', True), linha([[1, 1], [2, 1]]),
              linha([[2, 1], [2, 2]], 0, 'ued', True), linha([[2, 2], [3, 2]], 1, 'ued')]
    passos = [{'icone': 'inicio'}, {'icone': 'esquerda'}, {'icone': 'escada', 'andar': 0, 'predio': 'uac'},
              {'icone': 'sair'}, {'icone': 'entrar'}, {'icone': 'escada', 'andar': 1, 'predio': 'ued'},
              {'icone': 'direita'}, {'icone': 'chegada'}]
    r = run(f'console.log(JSON.stringify(m.pernaDosPassos({json.dumps(passos)}, {json.dumps(linhas)})));')
    assert r == [0, 0, 2, 2, 2, 4, 4, 4]


def test_distancia_ate_a_rota():
    lon, lat = -48.0444, -15.9892
    linhas = [linha([[lon, lat], [lon + 0.001, lat]])]
    r = run(f'''const l = {json.dumps(linhas)};
console.log(JSON.stringify([m.distanciaAteRota([{lon + 0.0005}, {lat + 0.0002}], l), m.distanciaAteRota([{lon - 0.0001}, {lat}], l)]));''')
    assert abs(r[0] - 0.0002 * 110574) < 0.5
    assert abs(r[1] - 0.0001 * 111320 * 0.9613) < 0.5


def test_link_da_rota_robusto():
    r = run('''console.log(JSON.stringify([
  m.lerHashRota('#rota=ued/T-012|uac/S-040|a'),
  m.lerHashRota('rota=%7Cb%3Aosm-r123'),
  m.lerHashRota('#rota=p:-48.044,-15.989|ued/T-012%'),
  m.lerHashRota('#rota=ued/T-012|'),
  m.lerHashRota('#ued/T-012'),
  m.montarHashRota('', 'uac/S-040', true),
]));''')
    assert r[0] == {'origem': 'ued/T-012', 'destino': 'uac/S-040', 'acessivel': True}
    assert r[1] == {'origem': None, 'destino': 'b:osm-r123', 'acessivel': False}
    assert r[2]['origem'] == 'p:-48.044,-15.989' and r[2]['destino'] == 'ued/T-012%'
    assert r[3] is None and r[4] is None
    assert r[5] == 'rota=|uac/S-040|a'


def test_campus_importa_so_o_que_existe():
    """Nome importado errado em campus.js derruba a página inteira (módulo não carrega)."""
    import re
    fonte = (JS / 'campus.ts').read_text(encoding='utf-8')
    bloco = re.search(r"import \{([^}]*)\} from './rotavista.ts'", fonte)
    assert bloco, 'campus.ts deveria importar rotavista.ts'
    nomes = [n.strip() for n in bloco.group(1).split(',') if n.strip()]
    r = run(f'console.log(JSON.stringify({json.dumps(nomes)}.filter((n) => !(n in m))));')
    assert r == []


def test_percurso_anda_pela_rota_na_ordem_e_troca_de_andar():
    """Prévia da navegação: posição e rumo ao longo das pernas, com o andar da escada."""
    linhas = [linha([[-48.0450, -15.9900], [-48.0450, -15.9895]], 0, 'ued'),
              linha([[-48.0450, -15.9895], [-48.0449, -15.9895], [-48.0448, -15.9895]], 0, 'ued', True),
              linha([[-48.0448, -15.9895], [-48.0448, -15.9890]], 1, 'ued')]
    r = run(f'''
const L = {json.dumps(linhas)};
const p = m.percursoDaRota(L);
const amostras = [0, 30, 60, 70, 1e9].map((s) => m.pontoNoPercurso(p, s));
const proj = m.projecaoNaRota([-48.04502, -15.9898], p);
console.log(JSON.stringify({{total: p.total, amostras, proj, giro: m.suavizarRumo(350, 10, 0.5), giro2: m.suavizarRumo(10, 350, 1)}}));
''')
    assert 130 < r['total'] < 150
    a = r['amostras']
    assert a[0]['perna'] == 0 and a[0]['andar'] == 0 and abs(a[0]['rumo']) < 1      # indo para o norte
    assert a[2]['perna'] == 1 and 80 < a[2]['rumo'] < 100                            # escada para o leste
    assert a[-1]['perna'] == 2 and a[-1]['andar'] == 1 and a[-1]['fim']
    assert r['proj']['perna'] == 0 and r['proj']['dist'] < 5
    assert r['giro'] == 0 and r['giro2'] == 350
