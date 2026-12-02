"""Grade do SIGAA por print/PDF: o backend repassa ao RAG do Grupo 09 pelo túnel e devolve só a grade."""
import httpx
import pytest
from fastapi.testclient import TestClient

from backend.main import create_app
from tests.conftest import make_settings

PDF = b'%PDF-1.4\n% comprovante falso\n'
GRADE = {
    'grade': {
        'versaoContrato': '1', 'semestre': '2025.1', 'origem': 'pdf_visual', 'pendencias': [],
        'turmas': [{
            'codigoComponente': 'FGA0083', 'nomeComponente': 'APRENDIZADO DE MÁQUINA', 'cargaHoraria': 60,
            'turma': 'Turma 01', 'situacaoOriginal': 'AGUARDANDO PROCESSAMENTO',
            'encontros': [{'dia': 'seg', 'inicio': '08:00', 'fim': '09:50'}, {'dia': 'qua', 'inicio': '08:00', 'fim': '09:50'}],
            'localTextoOriginal': 'FCTE - I2', 'locaisDeclarados': [{'textoOriginal': 'FCTE - I2', 'codigo': 'I2'}],
            'localizacoes': [{'textoOriginal': 'I2', 'predio': 'UAC', 'andar': 'Térreo', 'ambienteId': 'T-001',
                              'evidencia': 'mapa', 'precisao': 'ambiente', 'fonte': {'identificador': 'MAP-UAC-0', 'titulo': 'x', 'versaoFonte': 'v'}}],
            'pendencias': [{'codigo': 'situacao_aguardando_processamento', 'mensagem': 'Aguarda.', 'codigoComponente': 'FGA0083'}],
        }],
    },
    'respostaStatus': 'sem_pergunta', 'citacoes': [], 'fontes': [],
}


@pytest.fixture
def app(tmp_path):
    def criar(transport, **campos):
        return TestClient(create_app(make_settings(tmp_path, **campos), chat_transport=transport))
    return criar


def enviar(c, conteudo=PDF, nome='comprovante.pdf'):
    return c.post('/api/grade/importar', files={'arquivo': (nome, conteudo, 'application/pdf')})


def test_repassa_pelo_tunel_com_token_e_devolve_so_a_grade(app):
    vistos = []

    def rag(request):
        vistos.append(request)
        return httpx.Response(200, json=GRADE)
    with app(httpx.MockTransport(rag), g09_api_url='https://g09.ngrok-free.app', g09_api_token='token-mac') as c:
        r = enviar(c)
    assert r.status_code == 200
    grade = r.json()['grade']
    assert grade['semestre'] == '2025.1' and grade['turmas'][0]['codigoComponente'] == 'FGA0083'
    assert grade['turmas'][0]['localizacoes'][0]['ambienteId'] == 'T-001'
    assert 'fonte' not in grade['turmas'][0]['localizacoes'][0]          # só o que o app usa
    pedido = vistos[0]
    assert pedido.url.path == '/api/v1/grade/consultar'
    assert pedido.headers['authorization'] == 'Bearer token-mac'
    assert pedido.headers['ngrok-skip-browser-warning'] == '1'
    assert b'comprovante falso' in pedido.content                         # o arquivo vai inteiro ao RAG


def test_tunel_fora_usa_o_deploy_light(app):
    def rag(request):
        if request.url.host == 'fora.local':
            raise httpx.ConnectError('sem túnel')
        return httpx.Response(200, json=GRADE)
    with app(httpx.MockTransport(rag), g09_api_url='https://fora.local',
             g09_fallback_url='https://light.local', g09_fallback_token='token-render') as c:
        r = enviar(c)
    assert r.status_code == 200 and r.json()['grade']['reserva'] is True


@pytest.mark.parametrize('conteudo, status', [(b'texto qualquer', 415), (b'', 422)])
def test_recusa_arquivo_que_nao_e_pdf_nem_imagem(app, conteudo, status):
    with app(httpx.MockTransport(lambda r: httpx.Response(200, json=GRADE)), g09_api_url='https://g09.local') as c:
        assert enviar(c, conteudo).status_code == status


def test_resposta_fora_do_contrato_vira_erro_claro(app):
    with app(httpx.MockTransport(lambda r: httpx.Response(200, json={'grade': {'turmas': 'x'}})), g09_api_url='https://g09.local') as c:
        r = enviar(c)
    assert r.status_code == 502 and 'inválida' in r.json()['detail']


def test_sem_rag_configurado_avisa(app):
    with app(httpx.MockTransport(lambda r: httpx.Response(500)), g09_api_url='') as c:
        r = enviar(c)
    assert r.status_code == 503 and 'G09_API_URL' in r.json()['detail']
