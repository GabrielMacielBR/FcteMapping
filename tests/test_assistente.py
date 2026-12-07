"""Chat do campus: roteamento, busca nos mapas internos, RUmo (Grupo 04) e LLM simulados."""
import json

import httpx
from fastapi.testclient import TestClient
import pytest

from backend.assistente import buscar_no_mapa, rotear_por_regras
from backend.main import create_app
from tests.conftest import make_settings, pagina_de


def predio(pid, nome, salas, andares=((0, 'Térreo', 'T'),)):
    return {'type': 'FeatureCollection',
            'properties': {'id': pid, 'nome': nome, 'titulo': '',
                           'andares': [{'nivel': n, 'nome': a, 'codigo': c} for n, a, c in andares]},
            'features': [{'type': 'Feature', 'properties': {'tipo': 'ambiente', 'id': sid, 'nome': snome,
                                                            'categoria': cat, 'andar': nivel}, 'geometry': None}
                         for sid, snome, cat, nivel in salas]}


DOCS = [predio('ued', 'UED', [('T-004', 'Lab. de Hardware', 'laboratorio', 0),
                              ('T-002', 'Sanitário 5 - Feminino', 'banheiro', 0),
                              ('S-010', 'Sanitário Masculino', 'banheiro', 1),
                              ('T-012', 'Almoxarifado', 'servico', 0)],
                andares=((0, 'Térreo', 'T'), (1, 'Superior', 'S'))),
        predio('uac', 'UAC', [])]


def test_rotas_por_regras_dividem_pergunta_composta():
    rotas = rotear_por_regras('Onde fica o Lab. de Hardware e o que tem no almoço hoje?')
    assert rotas == {'grupo09': 'Onde fica o Lab. de Hardware', 'grupo04': 'o que tem no almoço hoje'}
    assert rotear_por_regras('Quais os pré-requisitos de Testes de Software?').keys() == {'grupo04'}
    assert rotear_por_regras('oi') == {}


def test_busca_por_nome_codigo_tipo_e_andar():
    assert [a['id'] for a in buscar_no_mapa('onde fica o laboratório de hardware?', DOCS)['ambientes']] == ['T-004']
    assert [a['id'] for a in buscar_no_mapa('t-012', DOCS)['ambientes']] == ['T-012']
    banheiros = buscar_no_mapa('banheiro no térreo da UED', DOCS)['ambientes']
    assert [a['id'] for a in banheiros] == ['T-002']
    # prédio citado como origem não esconde o destino em outro prédio
    assert [a['id'] for a in buscar_no_mapa('Estou na UAC, onde fica o almoxarifado?', DOCS)['ambientes']] == ['T-012']
    assert buscar_no_mapa('fala da UED', DOCS)['predio']['properties']['id'] == 'ued'
    assert buscar_no_mapa('qual a capital da frança', DOCS)['ambientes'] == []


def rumo_e_llm(llm_respostas=None, rumo_status=200):
    """Transporte falso: /perguntar do RUmo e /chat/completions do LLM."""
    chamadas = []
    llm_respostas = list(llm_respostas or [])

    def tratar(request: httpx.Request):
        corpo = json.loads(request.content or b'{}')
        chamadas.append((request.url.path, corpo, request.headers.get('authorization')))
        if request.url.path.endswith('/perguntar'):
            if rumo_status != 200:
                return httpx.Response(rumo_status)
            return httpx.Response(200, json={
                'grupo': 'grupo04', 'resposta': 'O almoço custa R$ 5,20 [1].', 'encontrou_base': True,
                'fontes': [{'n': 1, 'doc_id': 'F01', 'titulo': 'Resolução CAD', 'orgao': 'UnB', 'pagina': 2,
                            'url': 'https://ru.unb.br/x.pdf', 'chunk_id': 'F01-0001'}],
                'valores_sem_fonte': []})
        if request.url.path.endswith('/chat/completions'):
            if not llm_respostas:
                return httpx.Response(503)
            return httpx.Response(200, json={'choices': [{'message': {'content': llm_respostas.pop(0)}}]})
        return httpx.Response(404)
    return httpx.MockTransport(tratar), chamadas


@pytest.fixture
def chat(tmp_path):
    def criar(transport, **campos):
        return TestClient(create_app(make_settings(tmp_path, **campos), chat_transport=transport))
    return criar


def test_chat_sem_llm_e_sem_rumo(chat):
    transport, chamadas = rumo_e_llm()
    with chat(transport) as c:
        r = c.post('/api/chat', json={'mensagem': 'Onde fica o Lab. de Hardware e quanto custa o almoço no RU?'}).json()
    assert r['roteamento'] == 'regras' and not r['llm']
    partes = {p['grupo']: p for p in r['partes']}
    assert partes['grupo09']['encontrou_base'] and 'T-004' in partes['grupo09']['resposta']
    assert partes['grupo09']['fontes'][0]['url'] == '/#ued/T-004'
    # A resposta termina em rota: "Me leva lá" primeiro, depois "Ver no mapa".
    assert partes['grupo09']['acoes'][0] == {'rotulo': 'Me leva lá', 'url': '/#rota=|ued/T-004', 'rota': True}
    assert partes['grupo09']['acoes'][1]['url'] == '/#ued/T-004'
    assert 'Me leva lá' in r['milton']['fala'] and r['milton']['humor'] == 'happy'
    assert partes['grupo04']['indisponivel'] and 'RUMO_API_URL' in partes['grupo04']['resposta']
    assert chamadas == []  # sem RUmo e sem chave, nenhuma chamada externa


def test_chat_chama_rumo_no_contrato(chat):
    transport, chamadas = rumo_e_llm()
    with chat(transport, rumo_api_url='http://rumo.local') as c:
        r = c.post('/api/chat', json={'mensagem': 'Quanto custa o almoço no RU?'}).json()
    [parte] = r['partes']
    assert parte['grupo'] == 'grupo04' and parte['encontrou_base']
    assert parte['fontes'] == [{'n': 1, 'doc_id': 'F01', 'titulo': 'Resolução CAD', 'orgao': 'UnB', 'pagina': 2,
                                'url': 'https://ru.unb.br/x.pdf', 'chunk_id': 'F01-0001'}]
    caminho, corpo, _ = next(ch for ch in chamadas if ch[0] == '/perguntar')
    assert caminho == '/perguntar' and corpo['contexto']['campus'] == 'gama' and corpo['contexto']['data']


def test_token_do_rumo_vai_no_cabecalho(chat):
    transport, chamadas = rumo_e_llm()
    with chat(transport, rumo_api_url='http://rumo.local', rumo_api_token='tok-123') as c:
        c.post('/api/chat', json={'mensagem': 'Quanto custa o almoço no RU?'})
    assert chamadas and all(ch[2] == 'Bearer tok-123' for ch in chamadas)


def test_rumo_fora_do_ar_nao_derruba_o_mapa(chat):
    transport, _ = rumo_e_llm(rumo_status=500)
    with chat(transport, rumo_api_url='http://rumo.local') as c:
        r = c.post('/api/chat', json={'mensagem': 'Onde fica o almoxarifado e o que tem no almoço hoje?'}).json()
    partes = {p['grupo']: p for p in r['partes']}
    assert partes['grupo04']['indisponivel'] and partes['grupo09']['encontrou_base']


def test_llm_roteia_e_redige_com_citacao(chat):
    roteador = json.dumps({'grupo09': 'Onde fica o almoxarifado da UED?', 'grupo04': None, 'conversa': None})
    redacao = 'O almoxarifado fica no térreo da UED, código T-012 [1].'
    transport, chamadas = rumo_e_llm([roteador, redacao])
    with chat(transport, chat_llm_key='sk-teste') as c:
        r = c.post('/api/chat', json={'mensagem': 'e o almoxarifado?',
                                      'historico': [{'papel': 'usuario', 'texto': 'Estou na UED'}]}).json()
    assert r['roteamento'] == 'llm' and r['partes'][0]['resposta'] == redacao
    assert chamadas[0][2] == 'Bearer sk-teste'
    assert 'Estou na UED' in chamadas[0][1]['messages'][1]['content']  # histórico chega ao roteador


def test_llm_sem_citacao_cai_para_resposta_fiel(chat):
    roteador = json.dumps({'grupo09': 'almoxarifado', 'grupo04': None, 'conversa': None})
    transport, _ = rumo_e_llm([roteador, 'Fica perto da cantina, no segundo andar.'])
    with chat(transport, chat_llm_key='sk-teste') as c:
        r = c.post('/api/chat', json={'mensagem': 'almoxarifado'}).json()
    assert r['partes'][0]['resposta'].startswith('**Almoxarifado** fica na UED')


def test_llm_fora_do_ar_usa_regras(chat):
    transport, _ = rumo_e_llm([])  # LLM responde 503
    with chat(transport, chat_llm_key='sk-teste') as c:
        r = c.post('/api/chat', json={'mensagem': 'oi'}).json()
    assert r['roteamento'] == 'regras' and r['partes'][0]['grupo'] == 'assistente'


def test_contrato_perguntar_do_grupo09(chat):
    transport, _ = rumo_e_llm()
    with chat(transport) as c:
        r = c.post('/perguntar', json={'pergunta': 'onde fica o lab de hardware', 'contexto': {'campus': 'gama'}}).json()
        estado = c.get('/api/chat/estado').json()
    assert r['grupo'] == 'grupo09' and r['encontrou_base'] and r['fontes'][0]['doc_id'] == 'planta-ued'
    assert estado == {'llm': False, 'modelo': None, 'provedor': None, 'transporte': True, 'rumo': False, 'grupo09': False}


def test_servicos_vao_ao_rag_grupo09_com_token_contexto_e_proveniencia(chat):
    chamadas = []
    def responder(req):
        chamadas.append(req)
        return httpx.Response(200, json={'grupo': 'grupo09', 'status': 'answered', 'resposta': 'Há cabines individuais. [1]',
            'encontrou_base': True, 'fontes': [{'n': 1, 'doc_id': 'DOC-012', 'titulo': 'Biblioteca',
                'url': 'https://bce.unb.br/', 'chunk_id': 'chunk-1', 'versao': '2026-11-11', 'trecho': 'Há cabines individuais.'}],
            'dominio': 'servicos_infraestrutura', 'request_id': '87d58dee-d3d0-4e6a-8b69-acbc3a223585',
            'base_version': 'base', 'afirmacoes': [{'texto': 'Há cabines individuais.', 'chunk_ids': ['chunk-1']}]})
    with chat(httpx.MockTransport(responder), g09_api_url='https://g09.local', g09_api_token='token-interno') as client:
        r = client.post('/api/chat', json={'mensagem': 'A biblioteca oferece cabines individuais?',
            'contexto': {'previous_request_id': '87d58dee-d3d0-4e6a-8b69-acbc3a223585', 'data': '2026-11-16'}})
    assert r.status_code == 200
    [parte] = r.json()['partes']
    assert parte['base_version'] == 'base' and parte['fontes'][0]['trecho'] == 'Há cabines individuais.'
    assert parte['afirmacoes'][0]['chunk_ids'] == ['chunk-1']
    assert len(chamadas) == 1 and chamadas[0].headers['authorization'] == 'Bearer token-interno'
    body = json.loads(chamadas[0].content)
    assert body['contexto']['previous_request_id'] == '87d58dee-d3d0-4e6a-8b69-acbc3a223585'
    assert body['contexto']['campus'] == 'gama' and body['max_trechos'] == 5
    assert body['contexto']['data'] == '2026-11-16' and body['contexto']['dia_semana'] == 'segunda-feira'


def test_divisao_de_dominios_e_falha_de_um_rag_nao_apaga_o_outro(chat):
    assert set(rotear_por_regras('Como doar livros para a biblioteca?')) == {'grupo09'}
    assert set(rotear_por_regras('Como solicitar atendimento de saúde?')) == {'grupo09'}
    assert set(rotear_por_regras('Quais os pré-requisitos da disciplina?')) == {'grupo04'}
    def responder(req):
        if req.url.host == 'g09.local':
            return httpx.Response(401)
        return httpx.Response(200, json={'grupo': 'grupo04', 'resposta': 'Cardápio conforme a fonte. [1]',
            'encontrou_base': True, 'fontes': [{'n': 1, 'doc_id': 'F01', 'titulo': 'Cardápio', 'url': 'https://ru.unb.br/'}]})
    with chat(httpx.MockTransport(responder), g09_api_url='https://g09.local', rumo_api_url='https://rumo.local') as client:
        data = client.post('/api/chat', json={'mensagem': 'A biblioteca tem cabines individuais e qual o cardápio de amanhã?'}).json()
    partes = {p['grupo']: p for p in data['partes']}
    assert partes['grupo09']['status'] == 'unavailable' and partes['grupo09']['status_http'] == 401
    assert partes['grupo04']['status'] == 'answered' and partes['grupo04']['encontrou_base']


def test_servico_sem_url_e_diferente_de_nao_encontrar_e_mapa_nao_chama_rag(chat):
    transport, chamadas = rumo_e_llm()
    with chat(transport) as client:
        data = client.post('/api/chat', json={'mensagem': 'Como doar livros para a biblioteca?'}).json()
        assert data['partes'][0]['status'] == 'unavailable'
        assert 'G09_API_URL' in data['partes'][0]['resposta']
        data = client.post('/api/chat', json={'mensagem': 'Onde fica o lab de hardware?'}).json()
        assert data['partes'][0]['dominio'] == 'mapa'
        assert data['partes'][0]['acoes'][0]['url'] == '/#rota=|ued/T-004'
        assert data['partes'][0]['acoes'][1]['url'] == '/#ued/T-004'
    assert not chamadas


def test_rejeita_grupo_errado_e_bloqueia_loop_de_configuracao(chat):
    transport, chamadas = rumo_e_llm()
    with chat(transport, g09_api_url='http://g09.local') as client:
        data = client.post('/api/chat', json={'mensagem': 'Como doar livros?'}).json()
        assert data['partes'][0]['status'] == 'unavailable'  # mock respondeu grupo04 no lugar de grupo09
    with chat(transport, g09_api_url='http://testserver') as client:
        data = client.post('/api/chat', json={'mensagem': 'Como doar livros?'}).json()
        assert 'próprio orquestrador' in data['partes'][0]['resposta']
        assert client.post('/perguntar', json={'pergunta': 'Onde fica?'},
                           headers={'X-Campus-RAG-Client': 'portal'}).status_code == 503


def test_falha_do_rag_preserva_identificador_da_origem(chat):
    identificador = '87d58dee-d3d0-4e6a-8b69-acbc3a223585'
    def responder(_req):
        return httpx.Response(504, json={'grupo': 'grupo09', 'status': 'unavailable', 'resposta': 'Gemini demorou.',
            'encontrou_base': False, 'fontes': [], 'request_id': identificador})
    with chat(httpx.MockTransport(responder), g09_api_url='http://g09.local') as client:
        parte = client.post('/api/chat', json={'mensagem': 'Como doar livros?'}).json()['partes'][0]
    assert parte['status'] == 'unavailable' and parte['request_id'] == identificador and parte['status_http'] == 504


def test_chat_valida_entrada_e_limita(chat):
    transport, _ = rumo_e_llm()
    with chat(transport, rate_limit_chat=2) as c:
        assert c.post('/api/chat', json={'mensagem': ''}).status_code == 422
        assert c.post('/api/chat', json={'mensagem': 'x' * 1001}).status_code == 422
        c.post('/api/chat', json={'mensagem': 'oi'})
        c.post('/api/chat', json={'mensagem': 'oi'})
        assert c.post('/api/chat', json={'mensagem': 'oi'}).status_code == 429


def test_paginas(client):
    # O assistente é um componente React da página do mapa (frontend/src/campus/chat.tsx).
    inicio = client.get('/').text
    assert pagina_de(inicio) == 'campus' and 'id="assistente-raiz"' in inicio
    assert pagina_de(client.get('/coleta').text) == 'coleta'
    # link antigo da coleta vai para /coleta; /?pergunta= fica no mapa e abre o assistente
    antigo = client.get('/?predio=ued&sala=T-004', follow_redirects=False)
    assert antigo.status_code == 307 and antigo.headers['location'] == '/coleta?predio=ued&sala=T-004'
    assert pagina_de(client.get('/?pergunta=onde+fica+o+RU').text) == 'campus'


def test_chat_publico_junto_com_o_mapa(tmp_path):
    senha = 'senha-bem-longa-123'
    with TestClient(create_app(make_settings(tmp_path, app_password=senha))) as c:
        assert c.post('/api/chat', json={'mensagem': 'oi'}).status_code == 200
        assert c.get('/api/chat/estado').status_code == 200
        assert c.get('/api/records').status_code == 200
    with TestClient(create_app(make_settings(tmp_path, app_password=senha, public_map=False))) as c:
        assert c.post('/api/chat', json={'mensagem': 'oi'}).status_code == 200


RESPOSTA_LIGHT = {'grupo': 'grupo09', 'status': 'answered', 'resposta': 'A biblioteca fica na UAC. [1]',
    'encontrou_base': True, 'fontes': [{'n': 1, 'doc_id': 'DOC-012', 'titulo': 'Biblioteca', 'url': 'https://bce.unb.br/'}]}


@pytest.mark.parametrize('falha', [
    lambda req: httpx.Response(404, text='ERR_NGROK_3200'),  # túnel sem agente no Mac
    lambda req: (_ for _ in ()).throw(httpx.ConnectError('recusada', request=req)),
])
def test_rag_completo_fora_repassa_ao_deploy_light(chat, falha):
    chamadas = []
    def responder(req):
        chamadas.append((req.url.host, req.headers.get('authorization')))
        return falha(req) if req.url.host == 'g09.ngrok-free.app' else httpx.Response(200, json=RESPOSTA_LIGHT)
    with chat(httpx.MockTransport(responder), g09_api_url='https://g09.ngrok-free.app', g09_api_token='token-mac',
              g09_fallback_url='https://light.local', g09_fallback_token='token-render') as client:
        parte = client.post('/api/chat', json={'mensagem': 'Como doar livros para a biblioteca?'}).json()['partes'][0]
    assert parte['status'] == 'answered' and parte['fallback'] is True
    assert chamadas == [('g09.ngrok-free.app', 'Bearer token-mac'), ('light.local', 'Bearer token-render')]


def test_sem_fallback_quando_completo_responde_demora_ou_sem_token(chat):
    chamadas = []
    def responder(req):
        chamadas.append(req.url.host)
        if req.url.host == 'lento.local':
            raise httpx.ReadTimeout('lento', request=req)
        if req.url.host == 'fora.local':
            return httpx.Response(503)
        return httpx.Response(200, json=RESPOSTA_LIGHT)
    reserva = {'g09_fallback_url': 'https://light.local', 'g09_fallback_token': 'token-render'}
    pergunta = {'mensagem': 'Como doar livros para a biblioteca?'}
    with chat(httpx.MockTransport(responder), g09_api_url='https://ok.local', **reserva) as client:
        assert 'fallback' not in client.post('/api/chat', json=pergunta).json()['partes'][0]
    with chat(httpx.MockTransport(responder), g09_api_url='https://lento.local', **reserva) as client:
        assert client.post('/api/chat', json=pergunta).json()['partes'][0]['status_http'] == 504
    with chat(httpx.MockTransport(responder), g09_api_url='https://fora.local') as client:
        assert client.post('/api/chat', json=pergunta).json()['partes'][0]['status_http'] == 503
    assert chamadas == ['ok.local', 'lento.local', 'fora.local']


@pytest.mark.parametrize('guia, esperado', [(None, 'o **Milton**'), ('bia', 'o **Milton**'), ('capi', 'a **Capitu**'), ('tami', 'o **Tadeu**')])
def test_o_guia_se_apresenta_com_o_nome_do_pet(chat, guia, esperado):
    transport, _ = rumo_e_llm([])
    corpo = {'mensagem': 'quem é você?'} | ({'guia': guia} if guia else {})
    with chat(transport) as c:
        r = c.post('/api/chat', json=corpo).json()
    assert esperado in r['partes'][0]['resposta'] and ('Milton' not in r['partes'][0]['resposta'] or guia in (None, 'bia'))


def test_chama_o_pet_pelo_nome_e_guia_desconhecido_e_recusado(chat):
    transport, _ = rumo_e_llm([])
    with chat(transport) as c:
        r = c.post('/api/chat', json={'mensagem': 'oi Capitu', 'guia': 'capi'}).json()
        assert 'a **Capitu**' in r['partes'][0]['resposta']
        assert c.post('/api/chat', json={'mensagem': 'oi', 'guia': 'robo'}).status_code == 422


DIA = {'rotulo': 'amanhã', 'dia_semana': 'terça', 'aulas': [
    {'nome': 'Cálculo 1', 'inicio': '08:00', 'fim': '09:50', 'local': 'UED · S10'},
    {'nome': 'Estruturas de Dados', 'inicio': '12:10', 'fim': '13:50', 'local': 'UAC · I2'}],
    'buracos': [{'inicio': '09:50', 'fim': '12:10', 'sugestoes': ['Almoço no RU', 'Estudar na biblioteca']}]}


def test_fala_do_dia_vem_do_llm_com_o_nome_do_guia_e_so_horas_do_resumo(chat):
    transport, chamadas = rumo_e_llm(llm_respostas=['Amanhã o Milton te espera às 8h! Das 9h50 às 12h10 dá pra almoçar no RU e estudar.'])
    with chat(transport, chat_llm_key='sk-teste') as c:
        r = c.post('/api/dia/fala', json={'guia': 'capi', 'dia': DIA})
    assert r.status_code == 200 and 'Capitu' in r.json()['fala'] and '9h50' in r.json()['fala']
    # A grade não vai inteira: só o resumo do cartão.
    corpo = json.loads(chamadas[-1][1]) if isinstance(chamadas[-1][1], str) else chamadas[-1][1]
    assert 'Estruturas de Dados' in json.dumps(corpo, ensure_ascii=False)


@pytest.mark.parametrize('resposta', ['Amanhã começa às 7h30 na UED!', None])
def test_fala_do_dia_com_hora_inventada_ou_sem_llm_fica_com_o_texto_por_regras(chat, resposta):
    transport, _ = rumo_e_llm(llm_respostas=[resposta] if resposta else [])
    with chat(transport, chat_llm_key='sk-teste') as c:
        assert c.post('/api/dia/fala', json={'dia': DIA}).status_code == 204
    with chat(transport) as c:   # sem chave de LLM
        assert c.post('/api/dia/fala', json={'dia': DIA}).status_code == 204
    with chat(transport, chat_llm_key='sk-teste') as c:   # resumo fora do formato
        assert c.post('/api/dia/fala', json={'dia': {**DIA, 'aulas': [{'nome': 'x', 'inicio': '8h', 'fim': '9h'}]}}).status_code == 422
