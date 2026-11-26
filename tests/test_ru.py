"""Tela /ru: horários, leitura do cardápio do RUmo, cache, reserva manual e desenho do prato."""
from datetime import date, datetime, time as Hora, timedelta
import json
from pathlib import Path
import shutil
import subprocess

import httpx
import pytest
from fastapi.testclient import TestClient

from backend.main import create_app
from backend.ru import FUSO, Refeicao, ler_cardapio, refeicao_da_vez

from .conftest import make_settings, pagina_de

REFEICOES = [Refeicao(id='desjejum', nome='Café da manhã', inicio=Hora(7), fim=Hora(9, 30)),
             Refeicao(id='almoco', nome='Almoço', inicio=Hora(11), fim=Hora(14, 30)),
             Refeicao(id='jantar', nome='Jantar', inicio=Hora(17), fim=Hora(19, 30))]
QUARTA = date(2026, 11, 18)

RESPOSTA = ('Cardápio do almoço de quarta-feira [1]:\n'
            '- **Salada**: alface e tomate [1]\n'
            '- Prato principal: Frango grelhado [1]\n'
            '- Opção vegetariana: Grão de bico ao curry (vegano) [1]\n'
            '- Guarnição: Macarrão ao alho e óleo (contém glúten) [1]\n'
            '- Acompanhamentos: arroz branco, arroz integral e feijão carioca [1]\n'
            '- Sobremesa: Laranja [1]\n'
            '- Refresco: Suco de maracujá [1]\n'
            'O cardápio pode mudar sem aviso [1].')


def agora(h, m=0, dia=QUARTA):
    return datetime.combine(dia, Hora(h, m), FUSO)


@pytest.mark.parametrize('hora, refeicao, estado', [
    ((6, 30), 'desjejum', 'antes'), ((8, 0), 'desjejum', 'aberto'), ((10, 0), 'almoco', 'antes'),
    ((13, 0), 'almoco', 'aberto'), ((15, 0), 'jantar', 'antes'), ((19, 0), 'jantar', 'aberto')])
def test_refeicao_da_vez(hora, refeicao, estado):
    dia, r, sit = refeicao_da_vez(agora(*hora), REFEICOES)
    assert (dia, r.id, sit['estado']) == (QUARTA, refeicao, estado)


def test_depois_do_jantar_e_no_fim_de_semana_vem_o_cafe_do_proximo_dia_util():
    dia, r, _ = refeicao_da_vez(agora(21), REFEICOES)
    assert (dia, r.id) == (QUARTA + timedelta(days=1), 'desjejum')
    sexta = QUARTA + timedelta(days=2)
    dia, r, sit = refeicao_da_vez(agora(20, dia=sexta), REFEICOES)
    assert (dia.weekday(), r.id, sit['estado']) == (0, 'desjejum', 'antes') and 'segunda' in sit['texto']


def test_le_o_cardapio_do_rumo():
    itens = ler_cardapio(RESPOSTA, 'almoco')
    por = {(i['categoria'], i['nome']) for i in itens}
    assert ('salada', 'Alface e tomate') in por and ('principal', 'Frango grelhado') in por
    assert {('arroz', 'Arroz branco'), ('arroz', 'Arroz integral'), ('feijao', 'Feijão carioca')} <= por
    assert ('bebida', 'Suco de maracujá') in por and ('sobremesa', 'Laranja') in por
    veg = next(i for i in itens if i['categoria'] == 'vegetariano')
    assert veg['tags'][:1] == ['vegano'] and veg['fontes'] == [1]
    assert 'glúten' in next(i for i in itens if i['categoria'] == 'guarnicao')['tags']
    # Frases de introdução e de aviso não viram comida.
    assert not any('mudar' in i['nome'] or 'quarta' in i['nome'] for i in itens)


def test_resposta_sem_cardapio_nao_inventa_item():
    assert ler_cardapio('Não encontrei o cardápio deste dia nos documentos.', 'almoco') == []
    assert ler_cardapio('- Horário: 11h às 14h30', 'almoco') == []


def rumo(texto=RESPOSTA, chamadas=None, status=200):
    def responder(request):
        if chamadas is not None:
            chamadas.append(json.loads(request.content))
        corpo = {'grupo': 'grupo04', 'resposta': texto, 'encontrou_base': True,
                 'fontes': [{'n': 1, 'doc_id': 'CARD-GAMA', 'titulo': 'Cardápio Gama', 'orgao': 'DRU', 'pagina': 1, 'url': 'https://ru.unb.br/x.pdf'}]}
        return httpx.Response(status, json=corpo)
    return httpx.MockTransport(responder)


@pytest.fixture
def ru(tmp_path):
    def criar(transport=None, **campos):
        settings = make_settings(tmp_path, rumo_api_url='http://rumo.test', **campos)
        return TestClient(create_app(settings, chat_transport=transport))
    return criar


def test_endpoint_desenha_o_cardapio_e_guarda_na_cache(ru):
    chamadas = []
    hoje = datetime.now(FUSO).date().isoformat()
    with ru(rumo(chamadas=chamadas)) as c:
        r = c.get('/api/ru/cardapio', params={'data': hoje, 'refeicao': 'almoco'}).json()
        assert r['refeicao']['id'] == 'almoco' and r['cardapio']['origem'] == 'rumo'
        assert len(r['cardapio']['itens']) >= 8 and r['cardapio']['fontes'][0]['doc_id'] == 'CARD-GAMA'
        assert r['links']['rota'] == '/#rota=|ru'
        # Pergunta fixa com a data no contexto, como o chat.
        assert chamadas[0]['contexto']['data'] == hoje and 'almoço' in chamadas[0]['pergunta']
        de_novo = c.get('/api/ru/cardapio', params={'data': hoje, 'refeicao': 'almoco'}).json()
        assert de_novo['cardapio']['cache'] is True and len(chamadas) == 1


def rumo_estruturado(chamadas):
    """RUmo com GET /cardapio (formato real de 25/11/2026, almoço); o POST /perguntar falha."""
    def op(nome, trilha='todas', alergenicos=()):
        return {'id': nome.lower(), 'nome': nome, 'trilha': trilha, 'alergenicos': list(alergenicos),
                'fonte': {'doc_id': 'F99', 'pagina': 2, 'chunk_id': 'F99-0008'}}

    def responder(request):
        chamadas.append((request.method, request.url.path, dict(request.url.params)))
        if request.method == 'GET' and request.url.path == '/cardapio':
            almoco = request.url.params.get('refeicao') == 'almoco'
            cardapios = [{'unidade': 'gama', 'data': request.url.params.get('data'), 'refeicao': 'almoco', 'compartimentos': [
                {'slot': 'salada', 'titulo': 'Salada', 'opcoes': [op('Acelga'), op('Rabanete')]},
                {'slot': 'molho', 'titulo': 'Molho para salada', 'opcoes': [op('Chimichurri')]},
                {'slot': 'principal', 'titulo': 'Prato principal', 'opcoes': [
                    op('Lasanha à bolonhesa', 'padrao', ['suino', 'gluten', 'leite']),
                    op('Isca de soja ao sugo gratinada', 'ovolacto', ['leite', 'soja']),
                    op('Tomate recheado com homus de ervilha', 'vegano')]},
                {'slot': 'guarnicao', 'titulo': 'Guarnição', 'opcoes': [op('Chuchu com vagem')]},
                {'slot': 'arroz', 'titulo': 'Arroz', 'opcoes': [op('Arroz branco'), op('Arroz integral')]},
                {'slot': 'feijao', 'titulo': 'Feijão', 'opcoes': [op('Feijão carioca')]},
                {'slot': 'sobremesa', 'titulo': 'Sobremesa', 'opcoes': [op('Laranja')]},
                {'slot': 'bebida', 'titulo': 'Refresco', 'opcoes': [op('Acerola')]}]}] if almoco else []
            fontes = [{'n': 1, 'doc_id': 'F99', 'titulo': 'Cardápio semanal do RU Gama — Almoço', 'orgao': 'UnB · Diretoria do RU',
                       'pagina': 2, 'url': 'https://ru.unb.br/x.pdf', 'chunk_id': 'F99-0008'}] if almoco else []
            return httpx.Response(200, json={'ferramenta': 'cardapio_do_dia', 'sucesso': almoco, 'recusado': not almoco,
                                             'motivo_recusa': None if almoco else 'Não há cardápio registrado.',
                                             'dados': {'cardapios': cardapios}, 'fontes': fontes})
        return httpx.Response(500)
    return httpx.MockTransport(responder)


def test_cardapio_vem_do_json_estruturado_sem_llm(ru):
    chamadas = []
    hoje = datetime.now(FUSO).date().isoformat()
    with ru(rumo_estruturado(chamadas)) as c:
        r = c.get('/api/ru/cardapio', params={'data': hoje, 'refeicao': 'almoco'}).json()['cardapio']
        por = {(i['categoria'], i['nome']): i for i in r['itens']}
        assert r['origem'] == 'rumo' and r['indisponivel'] is False
        assert {('principal', 'Lasanha à bolonhesa'), ('salada', 'Acelga'), ('bebida', 'Acerola'), ('feijao', 'Feijão carioca')} <= set(por)
        assert por[('vegetariano', 'Isca de soja ao sugo gratinada')]['tags'][:3] == ['vegetariano', 'leite', 'soja']
        assert por[('vegetariano', 'Tomate recheado com homus de ervilha')]['tags'][0] == 'vegano'
        assert 'carne suína' in por[('principal', 'Lasanha à bolonhesa')]['tags']
        assert r['fontes'] == [{'n': 1, 'doc_id': 'F99', 'titulo': 'Cardápio semanal do RU Gama — Almoço',
                                'orgao': 'UnB · Diretoria do RU', 'pagina': 2, 'url': 'https://ru.unb.br/x.pdf'}]
        # Só o GET estruturado: nenhuma pergunta em texto passa pelo LLM.
        assert chamadas == [('GET', '/cardapio', {'data': hoje, 'refeicao': 'almoco'})]
        # Dia sem cardápio no RUmo: não inventa item e não cai no /perguntar.
        cafe = c.get('/api/ru/cardapio', params={'data': hoje, 'refeicao': 'desjejum'}).json()['cardapio']
        assert cafe['itens'] == [] and cafe['indisponivel'] is False
        assert all(metodo == 'GET' for metodo, *_ in chamadas)


def test_hora_simulada_escolhe_a_refeicao(ru):
    with ru(rumo()) as c:
        r = c.get('/api/ru/cardapio', params={'hora': '15:10'}).json()
        assert r['simulado'] is True
        assert r['refeicao']['id'] in {'jantar', 'desjejum'}  # desjejum se hoje for fim de semana


def test_valida_data_e_refeicao(ru):
    with ru(rumo()) as c:
        longe = (datetime.now(FUSO).date() + timedelta(days=60)).isoformat()
        assert c.get('/api/ru/cardapio', params={'data': longe}).status_code == 422
        assert c.get('/api/ru/cardapio', params={'refeicao': 'lanche'}).status_code == 422
        assert c.get('/api/ru/cardapio', params={'hora': '25:00'}).status_code == 422


def test_rumo_fora_usa_a_reserva_manual(ru, tmp_path):
    hoje = datetime.now(FUSO).date().isoformat()
    reserva = tmp_path / 'ru_cardapio.json'
    reserva.write_text(json.dumps({'cardapios': [{'data': hoje, 'refeicao': 'jantar', 'fonte': {'titulo': 'Cardápio Gama (site)'},
                                                  'itens': [{'categoria': 'principal', 'nome': 'Carne assada'}, {'nome': 'Arroz branco'}]}]}),
                       encoding='utf-8')
    with ru(rumo(status=500), ru_cardapio_path=reserva) as c:
        r = c.get('/api/ru/cardapio', params={'data': hoje, 'refeicao': 'jantar'}).json()['cardapio']
        assert r['origem'] == 'manual' and r['indisponivel'] is True and 'fora do ar' in r['aviso']
        assert [i['categoria'] for i in r['itens']] == ['principal', 'arroz']
        vazio = c.get('/api/ru/cardapio', params={'data': hoje, 'refeicao': 'almoco'}).json()['cardapio']
        assert vazio['origem'] == 'nenhuma' and vazio['itens'] == [] and vazio['indisponivel'] is True


def test_demonstracao_sem_aviso_e_so_quando_pedida(ru, tmp_path):
    hoje = datetime.now(FUSO).date().isoformat()
    chamadas = []
    with ru(rumo(chamadas=chamadas)) as c:
        r = c.get('/api/ru/cardapio', params={'refeicao': 'desjejum', 'simular': 'true'}).json()['cardapio']
        assert r['origem'] == 'simulado' and {i['categoria'] for i in r['itens']} == {'bebida', 'pao', 'complemento', 'fruta'}
        assert 'aviso' not in r and chamadas == []
    with ru(rumo(status=500), ru_simular_sem_rumo=True) as c:
        a = c.get('/api/ru/cardapio', params={'data': hoje, 'refeicao': 'jantar'}).json()['cardapio']
        assert a['origem'] == 'simulado' and a['itens'] and any(i['categoria'] == 'legume' for i in a['itens'])


def test_pagina_e_api_abertas(ru):
    # O app não tem mais login: a tela e a API do RU abrem para todos, como o mapa.
    with ru(rumo()) as c:
        assert pagina_de(c.get('/ru').text) == 'ru'
        assert c.get('/api/ru/cardapio').status_code == 200


def test_chat_de_cardapio_leva_ao_prato(ru):
    with ru(rumo()) as c:
        parte = next(p for p in c.post('/api/chat', json={'mensagem': 'O que tem no almoço hoje?'}).json()['partes'] if p['grupo'] == 'grupo04')
        assert any(a['rotulo'] == 'Ver no prato' and a['url'].startswith('/ru') for a in parte['acoes'])
        # O prato vem junto para o chat desenhar: mesma leitura do cardápio da tela /ru.
        assert parte['prato']['itens'] and parte['prato']['url'].startswith('/ru?data=')
        preco = next(p for p in c.post('/api/chat', json={'mensagem': 'Quanto custa o RU?'}).json()['partes'] if p['grupo'] == 'grupo04')
        assert not any(a['url'] == '/ru' for a in preco['acoes'])


node = shutil.which('node')
PRATO = Path(__file__).resolve().parents[1] / 'frontend' / 'src' / 'ru' / 'prato.ts'



@pytest.mark.skipif(node is None, reason='Node não instalado')
def test_nome_curto_corta_no_complemento():
    script = f"""
const {{nomeCurto}} = await import({json.dumps(PRATO.as_uri())});
console.log(JSON.stringify(['Macarrão ao alho e óleo', 'Alface, tomate e cenoura ralada', 'Frango grelhado', 'Abobrinha refogada'].map(nomeCurto)));
"""
    r = subprocess.run([node, '--input-type=module', '-e', script], capture_output=True, text=True, timeout=30)
    assert r.returncode == 0, r.stderr
    assert json.loads(r.stdout) == ['Macarrão', 'Alface', 'Frango grelhado', 'Abobrinha']


@pytest.mark.skipif(node is None, reason='Node não instalado')
def test_prato_desenha_porcoes_com_nome_em_cima():
    script = f"""
const {{desenharPrato}} = await import({json.dumps(PRATO.as_uri())});
const grupos = ['salada', 'proteina', 'feijao', 'arroz', 'legume', 'guarnicao'];
const escolha = {{arroz: {{categoria: 'arroz', nome: 'Arroz <b>branco</b>'}}, proteina: {{categoria: 'principal', nome: 'Frango grelhado'}},
  salada: null, feijao: null, legume: null, guarnicao: null}};
const a = desenharPrato({{grupos, escolha, nomes: true, extras: [{{categoria: 'bebida', nome: 'Suco de uva'}}]}});
const b = desenharPrato({{grupos, escolha, nomes: true, extras: [{{categoria: 'bebida', nome: 'Suco de uva'}}]}});
console.log(JSON.stringify({{igual: a === b, escapado: !a.includes('<b>') && a.includes('&lt;b&gt;'),
  porcoes: (a.match(/class="ru-fatia[ "]/g) || []).length, vazios: (a.match(/ru-vazio/g) || []).length,
  nomes: (a.match(/class="ru-tag"/g) || []).length, curto: a.includes('>Frango grelhado<'), potes: (a.match(/class="ru-pote"/g) || []).length,
  semFatiaReta: !a.includes('clip-path')}}));
"""
    r = subprocess.run([node, '--input-type=module', '-e', script], capture_output=True, text=True, timeout=30)
    assert r.returncode == 0, r.stderr
    # mesmo nome, mesmo desenho; 2 porções com nome em cima; 4 lugares vazios; 1 potinho; sem recorte em fatia
    assert json.loads(r.stdout) == {'igual': True, 'escapado': True, 'porcoes': 6, 'vazios': 4, 'nomes': 2, 'curto': True, 'potes': 1, 'semFatiaReta': True}
