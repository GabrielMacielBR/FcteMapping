"""Força bruta do motor de rotas: muitas rotas sorteadas (semente fixa) entre salas de todos os
prédios com planta, andares, pontos de fora e modo acessível, conferidas contra a geometria das
plantas por um verificador independente (tests/rotas_forca_bruta.mjs)."""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

RAIZ = Path(__file__).resolve().parents[1]
node = shutil.which('node')
pytestmark = pytest.mark.skipif(node is None, reason='Node não instalado')


@pytest.mark.parametrize('semente', [1, 7])
def test_nenhuma_rota_atravessa_parede_nem_falha(semente):
    r = subprocess.run([node, str(RAIZ / 'tests/rotas_forca_bruta.mjs'), '--n', '250', '--semente', str(semente), '--json', '--detalhes', '10'],
                       capture_output=True, text=True, timeout=600)
    assert r.returncode == 0, r.stderr
    resumo = json.loads(r.stdout.strip().splitlines()[-1])
    falhas = resumo['falhas']
    assert falhas.get('parede', 0) == 0, r.stdout
    assert falhas.get('erro', 0) == 0, r.stdout
    assert falhas.get('obstaculo', 0) == 0, r.stdout
    assert falhas.get('instrucao', 0) == 0 and falhas.get('acessivel', 0) == 0, r.stdout
    # Rota bem mais longa que a reta (3x + 60 m) só em casos raros: rampa ou acesso do outro lado
    # do prédio (a fachada é fechada fora dos acessos e portas de verdade).
    assert falhas.get('longa', 0) <= resumo['rotas'] * 0.08, r.stdout
    assert resumo['msMediana'] < 400, resumo
