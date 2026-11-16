"""Sol, lua e tempo do mapa do campus (frontend/src/campus/sol.ts e clima.ts), rodados no Node.
A posição do sol é conferida contra uma implementação independente (planilha da NOAA) e
contra valores conhecidos de Brasília nos solstícios e no equinócio."""
from datetime import datetime, timedelta, timezone
from pathlib import Path
import json
import math
import shutil
import subprocess

import pytest

from backend.main import content_security_policy

from .conftest import make_settings

RAIZ = Path(__file__).resolve().parents[1]
JS = RAIZ / 'frontend' / 'src' / 'campus'
node = shutil.which('node')
precisa_node = pytest.mark.skipif(node is None, reason='Node não instalado')

BRASILIA = (-15.7939, -47.8828)
CAMPUS = (-15.989, -48.044)


def rodar(corpo: str):
    script = f'''
const sol = await import({json.dumps((JS / 'sol.ts').as_uri())});
const clima = await import({json.dumps((JS / 'clima.ts').as_uri())});
{corpo}
'''
    r = subprocess.run([node, '--input-type=module', '-e', script], capture_output=True, text=True, timeout=60, cwd=RAIZ)
    assert r.returncode == 0, r.stderr
    return json.loads(r.stdout)


def noaa(quando: datetime, lat: float, lon: float):
    """Elevação e azimute do sol pelas fórmulas da planilha da NOAA (sem refração)."""
    rad, deg = math.radians, math.degrees
    jd = quando.timestamp() / 86400 + 2440587.5
    jc = (jd - 2451545) / 36525
    gml = (280.46646 + jc * (36000.76983 + jc * 0.0003032)) % 360
    gma = 357.52911 + jc * (35999.05029 - 0.0001537 * jc)
    ecc = 0.016708634 - jc * (0.000042037 + 0.0000001267 * jc)
    ctr = (math.sin(rad(gma)) * (1.914602 - jc * (0.004817 + 0.000014 * jc))
           + math.sin(rad(2 * gma)) * (0.019993 - 0.000101 * jc) + math.sin(rad(3 * gma)) * 0.000289)
    al = gml + ctr - 0.00569 - 0.00478 * math.sin(rad(125.04 - 1934.136 * jc))
    moe = 23 + (26 + (21.448 - jc * (46.815 + jc * (0.00059 - jc * 0.001813))) / 60) / 60
    oc = moe + 0.00256 * math.cos(rad(125.04 - 1934.136 * jc))
    decl = deg(math.asin(math.sin(rad(oc)) * math.sin(rad(al))))
    vy = math.tan(rad(oc / 2)) ** 2
    eot = 4 * deg(vy * math.sin(2 * rad(gml)) - 2 * ecc * math.sin(rad(gma))
                  + 4 * ecc * vy * math.sin(rad(gma)) * math.cos(2 * rad(gml))
                  - 0.5 * vy * vy * math.sin(4 * rad(gml)) - 1.25 * ecc * ecc * math.sin(2 * rad(gma)))
    minutos = quando.hour * 60 + quando.minute + quando.second / 60
    tst = (minutos + eot + 4 * lon) % 1440
    ha = tst / 4 + 180 if tst / 4 < 0 else tst / 4 - 180
    zen = deg(math.acos(math.sin(rad(lat)) * math.sin(rad(decl)) + math.cos(rad(lat)) * math.cos(rad(decl)) * math.cos(rad(ha))))
    x = (math.sin(rad(lat)) * math.cos(rad(zen)) - math.sin(rad(decl))) / (math.cos(rad(lat)) * math.sin(rad(zen)))
    a = deg(math.acos(max(-1, min(1, x))))
    az = (a + 180) % 360 if ha > 0 else (540 - a) % 360
    return 90 - zen, az


def separacao(e1, a1, e2, a2):
    """Ângulo entre duas direções no céu (azimute sozinho é instável perto do zênite e do nadir)."""
    e1, a1, e2, a2 = map(math.radians, (e1, a1, e2, a2))
    c = math.sin(e1) * math.sin(e2) + math.cos(e1) * math.cos(e2) * math.cos(a1 - a2)
    return math.degrees(math.acos(max(-1, min(1, c))))


def dif_angulo(a, b):
    return abs((a - b + 180) % 360 - 180)


@precisa_node
def test_sol_bate_com_a_noaa_ao_longo_do_ano():
    inicio = datetime(2026, 1, 3, 9, 17, tzinfo=timezone.utc)
    instantes = [inicio + timedelta(days=17 * i, hours=5 * i) for i in range(40)]
    casos = [(t, *lugar) for t in instantes for lugar in (BRASILIA, CAMPUS)]
    js = rodar(f'''
const casos = {json.dumps([[t.isoformat(), la, lo] for t, la, lo in casos])};
console.log(JSON.stringify(casos.map(([t, la, lo]) => sol.posicaoSol(new Date(t), la, lo))));
''')
    for (t, la, lo), p in zip(casos, js):
        elev, az = noaa(t, la, lo)
        assert abs(p['elevacao'] - elev) < 0.3, (t, p, elev)
        assert separacao(p['elevacao'], p['azimute'], elev, az) < 0.35, (t, p, elev, az)


@precisa_node
def test_sol_em_brasilia_nos_solsticios_e_equinocio():
    r = rodar(f'''
const b = {json.dumps(BRASILIA)};
console.log(JSON.stringify({{
  verao: sol.posicaoSol(new Date('2024-12-21T15:09:30Z'), ...b),     // meio-dia solar
  inverno: sol.posicaoSol(new Date('2025-06-21T15:13:00Z'), ...b),
  equinocio: sol.posicaoSol(new Date('2025-03-20T15:19:00Z'), ...b),
  madrugada: sol.posicaoSol(new Date('2025-03-20T06:00:00Z'), ...b),
  manha: sol.posicaoSol(new Date('2025-03-20T11:00:00Z'), ...b),
  tarde: sol.posicaoSol(new Date('2025-03-20T21:15:00Z'), ...b),
}}));
''')
    # No verão o sol do meio-dia passa a 7,6° do zênite, para o SUL; no inverno, alto ao norte.
    assert abs(r['verao']['elevacao'] - 82.35) < 0.3 and dif_angulo(r['verao']['azimute'], 180) < 5
    assert abs(r['inverno']['elevacao'] - 50.8) < 0.3 and dif_angulo(r['inverno']['azimute'], 0) < 5
    assert abs(r['equinocio']['elevacao'] - 74.2) < 0.4
    assert r['madrugada']['elevacao'] < -30
    assert 0 < r['manha']['elevacao'] < 30 and 60 < r['manha']['azimute'] < 120      # nasce a leste
    assert -10 < r['tarde']['elevacao'] < 10 and 240 < r['tarde']['azimute'] < 300   # põe-se a oeste


@precisa_node
def test_lua_cheia_e_nova():
    r = rodar('''
console.log(JSON.stringify([
  sol.posicaoLua(new Date('2025-11-05T13:19:00Z'), -15.989, -48.044).fracao,   // lua cheia
  sol.posicaoLua(new Date('2025-11-20T06:47:00Z'), -15.989, -48.044).fracao,   // lua nova
]));
''')
    assert r[0] > 0.97 and r[1] < 0.03


@precisa_node
def test_fase_do_dia():
    r = rodar('''
console.log(JSON.stringify([[-20, false], [-3, true], [-3, false], [4, true], [30, false]].map(([e, m]) => sol.faseDoDia(e, m))));
''')
    assert r == ['noite', 'aurora', 'crepusculo', 'dourada', 'dia']


@precisa_node
def test_codigos_wmo():
    r = rodar('''
const c = [0, 1, 2, 3, 45, 48, 53, 61, 65, 81, 95, 99, 12345].map((k) => sol.climaDoCodigo(k));
const noite = sol.climaDoCodigo(1, false);
console.log(JSON.stringify({c, noite, lua: sol.climaDoCodigo(0, false).icone}));
''')
    tipos = [x['tipo'] for x in r['c']]
    assert tipos == ['limpo', 'poucas_nuvens', 'parcial', 'nublado', 'neblina', 'neblina', 'garoa', 'chuva', 'chuva',
                     'pancadas', 'tempestade', 'tempestade', 'limpo']
    assert [x['chove'] for x in r['c']][6:12] == [True] * 6 and not any(x['chove'] for x in r['c'][:6])
    assert r['c'][10]['icone'] == 'raio' and r['c'][4]['icone'] == 'neblina' and r['c'][7]['icone'] == 'chuva'
    assert r['c'][8]['intensidade'] > r['c'][7]['intensidade']
    assert r['c'][-1]['rotulo'] == 'Sem informação'
    assert r['noite']['rotulo'] == 'Poucas nuvens' and r['noite']['icone'] == 'lua-nuvem' and r['lua'] == 'lua'


@precisa_node
def test_ambiente_por_hora_e_tempo():
    r = rodar('''
const base = new Date('2026-11-13T12:00:00Z');
const amb = (hora, tempo) => {
  const t = sol.horaHoje(hora, base);
  return sol.ambiente({sol: sol.posicaoSol(t, -15.989, -48.044), lua: sol.posicaoLua(t, -15.989, -48.044), tempo});
};
const limpo = {codigo: 0, nuvens: 0, vento: 5, rumoVento: 90, visibilidade: 30000, chuva: 0};
console.log(JSON.stringify({
  dia: amb('12:00', limpo), semRede: amb('12:00', null), noite: amb('23:00', limpo), entardecer: amb('18:00', limpo),
  chuva: amb('12:00', {...limpo, codigo: 63, nuvens: 100, chuva: 3, visibilidade: 8000}),
  neblina: amb('07:00', {...limpo, codigo: 45, nuvens: 100, visibilidade: 300}),
  tempestade: amb('15:00', {...limpo, codigo: 95, nuvens: 100, chuva: 12}),
  hora: sol.horaHoje('22:30', base).toISOString(), invalida: sol.horaHoje('xx'),
}));
''')
    dia, noite = r['dia'], r['noite']
    assert dia['fase'] == 'dia' and dia['luzes'] < 0.01 and dia['tinta']['forca'] < 0.05 and dia['chuva'] == 0
    assert dia['luz']['anchor'] == 'map' and 0 <= dia['luz']['position'][2] <= 90
    assert r['semRede']['tinta']['forca'] < 0.05 and r['semRede']['clima']['tipo'] == 'limpo'
    assert noite['fase'] == 'noite' and noite['luzes'] > 0.99 and noite['janelas'] > 0.99 and noite['tinta']['forca'] > 0.7
    assert noite['ceu']['sky-color'] != dia['ceu']['sky-color']
    assert r['entardecer']['fase'] in ('dourada', 'crepusculo') and r['entardecer']['dourada'] > 0
    chuva = r['chuva']
    assert chuva['chuva'] > 0.5 and chuva['encoberto'] > 0.8 and chuva['tinta']['forca'] > dia['tinta']['forca']
    assert chuva['luz']['intensity'] < dia['luz']['intensity']
    assert r['neblina']['neblina'] > 0.6 and r['neblina']['chuva'] == 0
    assert r['tempestade']['raios'] and r['tempestade']['chuva'] > 0.8
    assert r['hora'] == '2026-11-14T01:30:00.000Z' and r['invalida'] is None


@precisa_node
def test_luzes_do_campus_e_cor_dos_blocos():
    r = rodar('''
import('node:fs').then(({readFileSync}) => {
  const ler = (p) => JSON.parse(readFileSync(p, 'utf8'));
  const luzes = clima.pontosDeLuz(ler('frontend/public/assets/data/chao.geojson'), ler('frontend/public/assets/data/exteriores.geojson'));
  const t = sol.horaHoje('23:00', new Date('2026-11-13T12:00:00Z'));
  const noite = sol.ambiente({sol: sol.posicaoSol(t, -15.989, -48.044), tempo: null});
  const dia = sol.ambiente({sol: sol.posicaoSol(sol.horaHoje('12:00', t), -15.989, -48.044), tempo: null});
  console.log(JSON.stringify({
    nucleos: luzes.features.filter((f) => f.properties.nucleo).length, total: luzes.features.length,
    noite: clima.corDosBlocos('exteriores', ['get', 'cor_hex'], noite),
    dia: clima.corDosBlocos('exteriores', ['get', 'cor_hex'], dia),
    constante: clima.corDosBlocos('predios', '#e9eef5', noite),
  }));
});
''')
    assert r['nucleos'] >= 90 + 20       # 90 postes, abrigos e as luminárias dos pátios
    assert r['total'] > r['nucleos']     # mais a luz que sai das vidraças
    assert r['dia'] == ['get', 'cor_hex']
    texto = json.dumps(r['noite'])
    assert '#ffcf7a' in texto and 'janela' in texto and '#ffe9b0' in texto
    assert r['constante'].startswith('#') and r['constante'] != '#e9eef5'


def test_csp_libera_o_open_meteo_e_a_pagina_carrega_o_clima(tmp_path):
    politica = content_security_policy(make_settings(tmp_path))
    conectar = next(p for p in politica.split('; ') if p.startswith('connect-src'))
    assert 'https://api.open-meteo.com' in conectar and "'self'" in conectar and '  ' not in conectar
    assert 'clima.css' in (JS / 'main.ts').read_text(encoding='utf-8')
    assert "import('./clima.ts')" in (JS / 'campus.ts').read_text(encoding='utf-8')
    fonte = (JS / 'clima.ts').read_text(encoding='utf-8')
    assert 'https://api.open-meteo.com/v1/forecast?latitude=-15.989&longitude=-48.044' in fonte


def test_estacao_seca_do_df():
    """Seca de maio a setembro (capim amarelo no auge em julho e agosto); chuvas de novembro a março."""
    r = subprocess.run([node, '--input-type=module', '-e', f'''
const m = await import({json.dumps((JS / 'clima.ts').as_uri())});
const v = ['2026-01-15', '2026-05-15', '2026-07-20', '2026-08-10', '2026-10-15', '2026-12-10'].map((d) => m.secaDoMes(d + 'T12:00:00-03:00'));
console.log(JSON.stringify(v));
'''], capture_output=True, text=True, timeout=30)
    assert r.returncode == 0, r.stderr
    jan, mai, jul, ago, out, dez = json.loads(r.stdout)
    assert jan == 0 and dez == 0
    assert jul == 1 and ago == 1
    assert 0 < mai < 1 and 0 < out < 1
