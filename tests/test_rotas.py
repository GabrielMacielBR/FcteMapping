"""Rotas a pé de verdade, com o motor do frontend rodando no Node (rasterizador próprio)."""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

RAIZ = Path(__file__).resolve().parents[1]
node = shutil.which('node')
pytestmark = pytest.mark.skipif(node is None, reason='Node não instalado')

ENTRADA_NORTE = {'tipo': 'ponto', 'lngLat': [-48.043939, -15.9882964], 'nome': 'Entrada norte'}
CASOS = [
    {'de': {'tipo': 'sala', 'predio': 'ued', 'id': 'T-007'}, 'para': {'tipo': 'sala', 'predio': 'uac', 'id': 'T-005'}},
    {'de': ENTRADA_NORTE, 'para': {'tipo': 'sala', 'predio': 'ued', 'id': 'S-001'}},
    {'de': ENTRADA_NORTE, 'para': {'tipo': 'sala', 'predio': 'ued', 'id': 'S-001'}, 'acessivel': True},
    {'de': {'tipo': 'sala', 'predio': 'ued', 'id': 'S-001'}, 'para': {'tipo': 'sala', 'predio': 'uac', 'id': 'T-005'}},
    {'de': {'tipo': 'ponto', 'lngLat': [-48.04355, -15.99045], 'nome': 'Estacionamento leste'}, 'para': {'predio': 'ru'}},
    {'de': {'tipo': 'sala', 'predio': 'uac', 'id': 'T-005'}, 'para': {'tipo': 'sala', 'predio': 'uac', 'id': 'S-040'}},
    # RU (planta_manual, config/plantas/ru.json): T-017 é a Cozinha; entra por um acesso do RU.
    {'de': {'tipo': 'sala', 'predio': 'uac', 'id': 'T-005'}, 'para': {'tipo': 'sala', 'predio': 'ru', 'id': 'T-017'}},
    # Prédio como ponta: sai e chega pelas entradas cadastradas (LDTEA: só a da torre).
    {'de': {'predio': 'ldtea'}, 'para': {'predio': 'lab-soldagem'}},
    {'de': {'tipo': 'sala', 'predio': 'uac', 'id': 'T-005'}, 'para': {'tipo': 'sala', 'predio': 'ldtea', 'id': '104'}},
    # S3 no superior da UAC: a rampa sobe para o Hall do Auditório, que não liga às salas S1-S9.
    {'de': {'tipo': 'ponto', 'lngLat': [-48.04402, -15.99035], 'nome': 'Perto do LDTEA'}, 'para': {'tipo': 'sala', 'predio': 'uac', 'id': 'S-005'}},
    {'de': {'tipo': 'ponto', 'lngLat': [-48.04402, -15.99035], 'nome': 'Perto do LDTEA'}, 'para': {'tipo': 'sala', 'predio': 'uac', 'id': 'S-005'}, 'acessivel': True},
    # Auditório da UAC (portas_manuais): superior pela rampa -> Hall Auditório -> Antecâmara ->
    # Platéia; térreo pelo Pátio Descoberto -> Platéia.
    {'de': {'tipo': 'ponto', 'lngLat': [-48.04402, -15.99035], 'nome': 'Perto do LDTEA'}, 'para': {'tipo': 'sala', 'predio': 'uac', 'id': 'S-033'}},
    {'de': {'tipo': 'ponto', 'lngLat': [-48.04402, -15.99035], 'nome': 'Perto do LDTEA'}, 'para': {'tipo': 'sala', 'predio': 'uac', 'id': 'T-048'}},
]


@pytest.fixture(scope='module')
def rotas():
    r = subprocess.run([node, str(RAIZ / 'tests/rotas_node.mjs'), json.dumps(CASOS)],
                       capture_output=True, text=True, encoding='utf-8', timeout=240)
    assert r.returncode == 0, r.stderr
    return json.loads(r.stdout)


def test_todas_as_rotas_tem_caminho(rotas):
    for caso, r in zip(CASOS, rotas):
        assert not r['erro'], (caso, r['erro'])
        assert 20 < r['metros'] < 600, (caso, r['metros'])
        assert r['passos'][0].startswith('Saia') and r['passos'][-1].startswith('Chegue')


def test_entre_predios_sai_de_um_e_entra_no_outro(rotas):
    passos = rotas[0]['passos']
    assert any(p.startswith('Saia da UED') for p in passos)
    assert any(p.startswith('Entre na UAC') for p in passos)
    assert 120 < rotas[0]['metros'] < 300   # sai pela porta de verdade da UED (fachada fechada)


def test_de_fora_ate_o_superior_usa_calcada_entra_e_sobe_escada(rotas):
    """Entra por um acesso de verdade (a fachada é fechada fora dos acessos e portas) e sobe
    por escada ou rampa; atravessa a rua pela calçada antes de entrar."""
    passos = rotas[1]['passos']
    sobe = next(i for i, p in enumerate(passos) if p.startswith('Suba pel'))
    assert any(p.startswith('Entre na UED') for p in passos[:sobe]), passos
    assert any('calçada' in p or 'Atravesse' in p for p in passos[:sobe]), passos
    assert 'degraus' in passos[sobe] or 'Rampa' in passos[sobe], passos


def test_acessivel_nao_usa_escada(rotas):
    r = rotas[2]
    assert not any('Escada' in p for p in r['passos']), r['passos']
    assert any(p.startswith('Pegue o Elevador') or 'Rampa' in p for p in r['passos']), r['passos']


def test_linha_acompanha_a_escada_e_a_rampa(rotas):
    """A troca de andar desenha a ligação (lances e patamares, ou o tabuleiro da rampa)."""
    for r in (rotas[1], rotas[3]):
        ligacoes = [l for l in r['linhas'] if l['ligacao']]
        assert ligacoes and all(l['n'] >= 3 for l in ligacoes), r['linhas']


def test_mesmo_predio_de_um_andar_ao_outro(rotas):
    passos = rotas[5]['passos']
    assert any(p.startswith('Suba pel') or p.startswith('Pegue') for p in passos), passos
    assert not any(p.startswith('Saia da UAC') for p in passos), passos


def test_chega_na_cozinha_do_ru_por_uma_entrada_do_ru(rotas):
    """O RU só abre para fora na varanda e na lateral do refeitório (entradas_somente, 2026-12-02):
    a porta do corredor de serviço e a da fila não são acesso."""
    passos = rotas[6]['passos']
    entrada = next(p for p in passos if p.startswith('Entre no RU'))
    assert 'Varanda de refeições' in entrada or 'Refeitório' in entrada, passos
    assert passos[-1].startswith('Chegue em Cozinha'), passos


def test_predio_como_ponta_sai_pela_entrada_e_nao_pela_parede(rotas):
    """Antes a rota "saía" do LDTEA pela parede mais perto (2 m até o galpão ao lado); agora sai
    pela entrada da torre e contorna."""
    r = rotas[7]
    assert not r['erro'] and r['metros'] > 40, r
    assert r['passos'][-1].startswith('Chegue em Lab. de Soldagem'), r['passos']


def test_entra_no_ldtea(rotas):
    r = rotas[8]
    assert not r['erro'], r
    assert any(p.startswith('Entre no LDTEA') for p in r['passos']), r['passos']


def test_artigo_do_predio_nas_instrucoes(rotas):
    """"Entre no RU" (masculino), "Saia da UAC" (feminino)."""
    passos = rotas[6]['passos']
    assert any(p.startswith('Entre no RU') for p in passos), passos
    assert not any(p.startswith('Entre na RU') for p in passos), passos
    assert any(p.startswith('Saia da UAC') for p in passos), passos


@pytest.mark.parametrize('predio, entradas', [('ldtea', 1), ('ru', 2)])
def test_entradas_somente_deixa_so_os_acessos_de_verdade(predio, entradas):
    """Entradas confirmadas por Pedro (2026-12-02): LDTEA só na ponta da torre; RU na varanda e na
    lateral do refeitório. As demais portas para a rua saem como "externa" (fechadas para a rota)."""
    doc = json.loads((RAIZ / f'frontend/public/assets/data/{predio}.geojson').read_text(encoding='utf-8'))
    portas = [f['properties'] for f in doc['features'] if f['properties'].get('tipo') == 'porta' and f['properties'].get('andar') == 0]
    abertas = [p for p in portas if p.get('entrada')]
    assert len(abertas) == entradas and all(p.get('entrada_unica') for p in abertas)
    assert not any(p.get('entrada') and p.get('externa') for p in portas)


def test_superior_da_uac_nao_trava_na_rampa(rotas):
    """A rampa da UAC chega a um pedaço do superior sem ligação com S1-S9. A rota tem de subir por
    um conector que alcança a sala (escada; sem escadas, a plataforma) e não parar no topo da rampa."""
    normal, acessivel = rotas[9], rotas[10]
    for r in (normal, acessivel):
        assert not r['erro'], r
        assert not any('não mostra um acesso completo' in p for p in r['passos']), r['passos']
        assert r['passos'][-1].startswith('Chegue em S3'), r['passos']
    assert any(p.startswith('Suba pela Escada') for p in normal['passos']), normal['passos']
    assert any(p.startswith('Pegue a Plataforma') for p in acessivel['passos']), acessivel['passos']


def test_auditorio_da_uac_tem_as_duas_entradas(rotas):
    """Palco do superior pela rampa e pela Antecâmara; palco do térreo pela porta do pátio."""
    for r in (rotas[11], rotas[12]):
        assert not r['erro'], r
        assert not any('não mostra um acesso completo' in p for p in r['passos']), r['passos']
        assert r['passos'][-1].startswith('Chegue em Palco'), r['passos']
    assert any(p.startswith('Suba pela Rampa') for p in rotas[11]['passos']), rotas[11]['passos']
    assert not any(p.startswith(('Suba', 'Pegue')) for p in rotas[12]['passos']), rotas[12]['passos']


def test_portas_manuais_ligam_os_dois_lados():
    """As passagens de config/plantas/uac.json existem no GeoJSON e tocam os dois ambientes."""
    from shapely.geometry import shape
    cfg = json.loads((RAIZ / 'config/plantas/uac.json').read_text(encoding='utf-8'))
    doc = json.loads((RAIZ / 'frontend/public/assets/data/uac.geojson').read_text(encoding='utf-8'))
    amb = {f['properties']['id']: shape(f['geometry']) for f in doc['features'] if f['properties'].get('tipo') == 'ambiente'}
    manuais = [f for f in doc['features'] if f['properties'].get('origem') == 'manual']
    assert len(manuais) == len(cfg['portas_manuais'])
    for f in manuais:
        a, b = f['properties']['ambientes']
        g = shape(f['geometry'])
        assert g.intersects(amb[a]) and g.intersects(amb[b]), f['properties']
