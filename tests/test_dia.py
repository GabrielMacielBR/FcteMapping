"""Cartão "seu dia" (frontend/src/app/dia.ts): pedido, buracos, sugestões e fala, rodado no Node."""
import json
import shutil
import subprocess
from pathlib import Path

import pytest

DIA_TS = Path(__file__).resolve().parents[1] / 'frontend' / 'src' / 'app' / 'dia.ts'
node = shutil.which('node')
pytestmark = pytest.mark.skipif(node is None, reason='Node não instalado')

GRADE = [
    {'nome': 'Cálculo 1', 'dias': [2], 'inicio': '08:00', 'fim': '09:50', 'predio': 'ued', 'sala': 'S10', 'local': 'UED · S10'},
    {'nome': 'Estruturas de Dados', 'dias': [2], 'inicio': '12:10', 'fim': '13:50', 'predio': 'uac', 'sala': 'I2', 'local': 'UAC · I2'},
    {'nome': 'Física', 'dias': [2], 'inicio': '14:00', 'fim': '15:50', 'predio': 'uac', 'sala': 'I2', 'local': 'UAC · I2'},
    {'nome': 'Química', 'dias': [4], 'inicio': '10:00', 'fim': '11:50', 'predio': 'ldtea', 'sala': '', 'local': 'LDTEA'},
]
RU = [{'id': 'desjejum', 'nome': 'Café da manhã', 'inicio': '07:00', 'fim': '09:30', 'servida': True},
      {'id': 'almoco', 'nome': 'Almoço', 'inicio': '11:00', 'fim': '14:30', 'servida': True},
      {'id': 'jantar', 'nome': 'Jantar', 'inicio': '17:00', 'fim': '19:30', 'servida': True}]


def run(corpo: str):
    script = f"const m = await import({json.dumps(DIA_TS.as_uri())});\n{corpo}"
    r = subprocess.run([node, '--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', script],
                       capture_output=True, text=True, timeout=30, encoding='utf-8')
    assert r.returncode == 0, r.stderr
    return json.loads(r.stdout)


def dia(pedido_texto, grade=GRADE, eventos=()):
    return run(f'''
const agora = new Date(2026, 11, 7, 20, 0);   // segunda, 07/12/2026, à noite
const pedido = m.interpretarPedidoDia({json.dumps(pedido_texto)}, agora);
const plano = pedido && m.montarDia({{grade: {json.dumps(grade)}, pedido, refeicoes: {json.dumps(RU)}, pratos: {{almoco: 'Lasanha de frango', jantar: 'Strogonoff'}}, eventos: {json.dumps(list(eventos))}}});
console.log(JSON.stringify({{pedido, plano, resumo: plano && m.resumoParaFala(plano)}}));
''')


@pytest.mark.parametrize('texto,data,rotulo', [
    ('Como vai ser meu dia amanhã?', '2026-12-08', 'amanhã'),
    ('o que tenho hoje? minha agenda', '2026-12-07', 'hoje'),
    ('tenho aula na quinta?', '2026-12-10', 'quinta'),
    ('como será meu dia depois de amanhã', '2026-12-09', 'depois de amanhã'),
])
def test_reconhece_o_pedido_e_o_dia(texto, data, rotulo):
    r = dia(texto)['pedido']
    assert r['data'] == data and r['rotulo'] == rotulo


@pytest.mark.parametrize('texto', ['O que tem no almoço hoje?', 'Onde fica o LEMA?', 'qual ônibus pego amanhã?'])
def test_outras_perguntas_seguem_para_o_chat(texto):
    assert dia(texto)['pedido'] is None


def test_buraco_no_almoco_sugere_ru_biblioteca_descanso_e_evento():
    evento = {'titulo': 'CINE-FCTE', 'inicio': '2026-12-08T11:00:00-03:00', 'fim': None, 'local': 'UAC · Auditório'}
    plano = dia('como vai ser meu dia amanhã', eventos=[evento])['plano']
    tipos = [b['tipo'] for b in plano['blocos']]
    assert tipos == ['chegada', 'aula', 'buraco', 'trajeto', 'aula', 'aula', 'saida']   # 13:50→14:00 não é buraco
    buraco = plano['blocos'][2]
    assert buraco['minutos'] == 140 and [s['tipo'] for s in buraco['sugestoes']] == ['ru', 'estudo', 'descanso', 'evento']
    assert 'Lasanha de frango' in buraco['sugestoes'][0]['detalhe']
    # A cantina e o jardim são os do prédio da próxima aula (UAC).
    assert buraco['sugestoes'][2]['lugar']['predio'] == 'uac'
    assert plano['aulas'] == 3 and plano['buracos'] == 1 and '2h20' in plano['fala'] and 'RU' in plano['fala']


def test_buraco_fora_da_refeicao_sugere_lanche_e_sala_sem_mapa_nao_tem_trajeto():
    grade = [dict(GRADE[3]), {**GRADE[3], 'nome': 'Lab. Química', 'inicio': '15:00', 'fim': '16:50', 'predio': 'uac', 'sala': 'I2', 'local': 'UAC · I2'}]
    plano = dia('meu dia na quinta', grade=grade)['plano']
    buraco = next(b for b in plano['blocos'] if b['tipo'] == 'buraco')
    tipos = [s['tipo'] for s in buraco['sugestoes']]
    assert tipos[0] == 'ru' and 'estudo' in tipos   # 11:50–15:00 cruza o almoço
    grade2 = [dict(GRADE[3], inicio='08:00', fim='08:50'), dict(GRADE[3], nome='B', inicio='09:35', fim='10:30')]
    buraco2 = next(b for b in dia('meu dia na quinta', grade=grade2)['plano']['blocos'] if b['tipo'] == 'buraco')
    assert [s['tipo'] for s in buraco2['sugestoes']] == ['lanche', 'descanso']   # 45 min fora da refeição: sem biblioteca
    assert not any(b['tipo'] == 'trajeto' for b in dia('meu dia na quinta', grade=grade2)['plano']['blocos'])


def test_sem_grade_e_dia_livre():
    sem = dia('como vai ser meu dia amanhã', grade=[])['plano']
    assert sem['semGrade'] and not sem['blocos'] and 'Grade' in sem['fala']
    livre = dia('como vai ser meu dia na sexta')['plano']
    assert livre['livre'] and livre['aulas'] == 0 and 'livre' in livre['fala']


def test_resumo_para_a_fala_leva_so_o_que_o_cartao_mostra():
    r = dia('como vai ser meu dia amanhã')['resumo']
    assert set(r) == {'rotulo', 'dia_semana', 'livre', 'sem_grade', 'aulas', 'buracos', 'extras'}
    assert r['aulas'][0] == {'nome': 'Cálculo 1', 'inicio': '08:00', 'fim': '09:50', 'local': 'UED · S10'}
    assert r['buracos'][0]['inicio'] == '09:50' and 'predio' not in json.dumps(r)


def test_jantar_mostra_o_prato_do_jantar_e_nao_o_do_almoco():
    grade = [dict(GRADE[0], inicio='14:00', fim='15:50'), dict(GRADE[1], inicio='19:00', fim='20:40')]
    buraco = next(b for b in dia('como vai ser meu dia amanhã', grade=grade)['plano']['blocos'] if b['tipo'] == 'buraco')
    ru = buraco['sugestoes'][0]
    assert ru['titulo'] == 'Jantar no RU' and 'Strogonoff' in ru['detalhe'] and 'Lasanha' not in ru['detalhe']
