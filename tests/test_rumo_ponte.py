"""Ponte /api/rumo/* (backend/rumo.py) e trace do RUmo no chat (consultas_rag.resumir_trace)."""
import json

import httpx
from fastapi.testclient import TestClient

from backend.consultas_rag import normalizar_resposta, resumir_trace
from backend.main import create_app

from .conftest import make_settings


def cliente(tmp_path, responder, **campos):
    pedidos = []

    def registrar(request: httpx.Request):
        pedidos.append(request)
        return responder(request)

    settings = make_settings(tmp_path, rumo_api_url='http://rumo.teste', rumo_api_token='segredo', **campos)
    return TestClient(create_app(settings, chat_transport=httpx.MockTransport(registrar))), pedidos


def test_get_liberado_repassa_so_parametros_aceitos_e_o_token_fica_no_servidor(tmp_path):
    c, pedidos = cliente(tmp_path, lambda r: httpx.Response(200, json={'curriculos': []}))
    r = c.get('/api/rumo/grafo', params={'curriculo_id': 'software-2024-2', 'intruso': 'x'})
    assert r.status_code == 200 and r.json() == {'curriculos': []}
    assert r.headers['cache-control'] == 'no-store'
    pedido = pedidos[0]
    assert pedido.url.path == '/grafo' and dict(pedido.url.params) == {'curriculo_id': 'software-2024-2'}
    assert pedido.headers['authorization'] == 'Bearer segredo'
    assert 'segredo' not in r.text


def test_post_liberado_repassa_o_corpo(tmp_path):
    c, pedidos = cliente(tmp_path, lambda r: httpx.Response(200, json={'cartao': None}))
    r = c.post('/api/rumo/proativo', json={'hora': '11:40', 'dispensados': []})
    assert r.status_code == 200 and r.json() == {'cartao': None}
    assert json.loads(pedidos[0].content) == {'hora': '11:40', 'dispensados': []}


def test_rotas_fora_da_lista_nao_chegam_ao_rumo(tmp_path):
    c, pedidos = cliente(tmp_path, lambda r: httpx.Response(200, json={}))
    assert c.post('/api/rumo/cardapio/atualizar', json={}).status_code == 404
    assert c.post('/api/rumo/privacidade/extrair', json={}).status_code == 404
    assert c.get('/api/rumo/perguntar').status_code == 404
    assert c.get('/api/rumo/../saude').status_code == 404
    assert pedidos == []


def test_erros_do_rumo_viram_mensagens_claras(tmp_path):
    c, _ = cliente(tmp_path, lambda r: httpx.Response(404, json={'detail': 'Currículo não encontrado'}))
    r = c.get('/api/rumo/grafo', params={'curriculo_id': 'nao-existe'})
    assert r.status_code == 404 and r.json()['detail'] == 'Currículo não encontrado'

    def cair(request):
        raise httpx.ConnectError('fora', request=request)
    c, _ = cliente(tmp_path, cair)
    r = c.get('/api/rumo/saude')
    assert r.status_code == 503 and 'RUmo' in r.json()['detail']

    c, _ = cliente(tmp_path, lambda r: httpx.Response(500, json={'erro': 'x'}))
    assert c.get('/api/rumo/saude').status_code == 503


def test_sem_rumo_configurado_responde_503(tmp_path):
    settings = make_settings(tmp_path, rumo_api_url='')
    c = TestClient(create_app(settings))
    assert c.get('/api/rumo/saude').status_code == 503


def test_corpo_grande_demais_e_recusado(tmp_path):
    c, pedidos = cliente(tmp_path, lambda r: httpx.Response(200, json={}))
    r = c.post('/api/rumo/minha-semana', json={'perfil': {'turmas': ['x' * 30_000]}})
    assert r.status_code == 413 and pedidos == []


TRACE = {
    'subperguntas': ['quanto custa o almoço', 'pré-requisitos de OO'],
    'etapas': [
        {'etapa': 'execucao_paralela', 'execucoes': [
            {'agente': 'ru', 'nome_agente': 'Agente RU', 'subpergunta': 'quanto custa o almoço', 'tempo_total_s': 0.01, 'n_trechos': 5, 'erro': None, 'ferramenta': None},
            {'agente': 'fluxo', 'nome_agente': 'Agente Fluxo', 'subpergunta': 'pré-requisitos de OO', 'tempo_total_s': 0.02, 'n_trechos': 1, 'erro': None,
             'ferramenta': {'nome': 'grafo_fluxo', 'argumentos': {'consulta': 'x'}}}]},
        {'etapa': 'validacao_factual', 'resultados': [{'agente': 'ru', 'aprovado': True, 'motivos': []}]},
    ],
    'interacoes': [{'mensagem': {'contexto': {'trechos_recuperados': [{'texto': 'muito texto ' * 500}]}}}],
    'degradado': False, 'avisos': [],
}


def test_resumo_do_trace_fica_so_com_agentes_ferramentas_e_validacao():
    r = resumir_trace(TRACE)
    assert [e['agente'] for e in r['execucoes']] == ['Agente RU', 'Agente Fluxo']
    assert r['execucoes'][1]['ferramenta'] == 'grafo_fluxo' and r['execucoes'][0]['trechos'] == 5
    assert r['validacao'] == [{'agente': 'ru', 'aprovado': True, 'motivos': []}]
    assert 'muito texto' not in json.dumps(r)


def test_trace_entra_na_parte_do_rumo_e_nao_na_do_grupo09():
    base = {'resposta': 'Almoço custa R$ 5,20 [1].', 'encontrou_base': True,
            'fontes': [{'n': 1, 'doc_id': 'F04', 'titulo': 'Preços', 'orgao': 'DRU', 'pagina': 1, 'url': 'https://ru.unb.br'}], 'trace': TRACE}
    assert normalizar_resposta(base | {'grupo': 'grupo04'}, 'grupo04')['trace']['execucoes']
    assert 'trace' not in normalizar_resposta(base | {'grupo': 'grupo09'}, 'grupo09')


def test_chat_pede_trace_ao_rumo(tmp_path):
    def responder(request: httpx.Request):
        assert request.url.path == '/perguntar' and request.url.params.get('trace') == 'true'
        return httpx.Response(200, json={'grupo': 'grupo04', 'resposta': 'O almoço custa R$ 5,20 [1].', 'encontrou_base': True,
                                         'fontes': [{'n': 1, 'doc_id': 'F04', 'titulo': 'Preços', 'orgao': 'DRU', 'pagina': 1, 'url': 'https://ru.unb.br'}],
                                         'trace': TRACE})
    c, pedidos = cliente(tmp_path, responder)
    r = c.post('/api/chat', json={'mensagem': 'Quanto custa o almoço no RU?'})
    parte = next(p for p in r.json()['partes'] if p['grupo'] == 'grupo04')
    assert parte['trace']['validacao'][0]['aprovado'] is True
