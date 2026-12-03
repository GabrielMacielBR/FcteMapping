"""Eventos de extensão do SIGAA (campus Gama): leitura da lista pública, detalhe e cache."""
import httpx
import pytest
from fastapi.testclient import TestClient

from backend.eventos_sigaa import ler_detalhe, ler_lista
from backend.main import create_app
from tests.conftest import make_settings


def linha(ident, titulo, realizacao, campus, inscricao, periodo, vagas):
    total, aprovadas, restantes = vagas
    return f"""<tr class="linhaPar">
      <td><span style="font-weight: bold;">{titulo}</span> <br/>
        <font style="font-size: x-small;"> <i>Coordena&#231;&#227;o: PESSOA FICTICIA</i> </font><br/>
        <font style="font-size: x-small;"> <i>Realiza&#231;&#227;o: {realizacao}</i> </font><br/></td>
      <td style="text-align:center">EVENTO</td><td>TECNOLOGIA E PRODU&#199;&#195;O</td>
      <td style="text-align:center">FCTE</td><td style="text-align:center">{campus}</td>
      <td>{inscricao[0]}<br/>a {inscricao[1]}</td><td>{periodo[0]}<br/>a {periodo[1]}</td>
      <td>{total}</td><td>{aprovadas}</td><td>0</td><td>{restantes}</td><td></td>
      <td><a href="#" onclick="jsfcljs(document.getElementById('f'),{{'f:j_id':'f:j_id','idAtividadeExtensaoSelecionada':'{ident}','idQtdSubatividadeExtensao':'0'}},'');return false">ver</a></td>
      <td><a href="/sigaa/link/public/extensao/acessarAreaInscrito">inscrever</a></td></tr>"""


LISTA = ('<html><body><form><select><option>Gama</option></select></form><div>Inscri&#231;&#245;es Abertas ( 3 )</div><table>'
         + linha('101', 'Palestra de Testes no Campo', 'Gama - Audit&#243;rio da FCTE - Matutino e Vespertino - 12:00 &#224;s 14:00',
                 'Gama', ('26/11/2099', '02/12/2099'), ('02/12/2099', '02/12/2099'), (200, 45, 155))
         + linha('102', 'Semin&#225;rio do Darcy', 'Darcy Ribeiro - Anfiteatro 10 - Noturno',
                 'Darcy Ribeiro', ('01/11/2099', '30/11/2099'), ('01/12/2099', '01/12/2099'), (100, 10, 90))
         + linha('103', 'Cine no Gama', 'Gama - audit&#243;rio da FCTE - Vespertino',
                 'Gama', ('17/09/2026', '08/12/2099'), ('08/09/2026', '08/12/2099'), (300, 57, 243))
         + '</table></body></html>')

DETALHE = """<html><body><table>
  <tr><th>Campus:</th><td colspan="3">Gama</td></tr>
  <tr><th>Local de Realiza&#231;&#227;o:</th><td colspan="3">Audit&#243;rio da FCTE</td></tr>
  <tr><th>Hor&#225;rio:</th><td colspan="3">12:00 &#224;s 14:00</td></tr>
  <tr><th>Tipo do Evento:</th><td colspan="3"> PALESTRA </td><th>Carga Hor&#225;ria:</th><td> 3 </td></tr>
  <tr><th>E-mail do Respons&#225;vel:</th><td colspan="8">alguem@exemplo.com</td></tr>
  <tr><th>Contato do Respons&#225;vel:</th><td colspan="8">(61) 90000-0000</td></tr>
</table><h4> Resumo </h4><p><p class="MsoNormal">Resumo:</p><p>Uma conversa sobre automa&ccedil;&atilde;o de testes.</p></p>
<br/><h4> Programa&#231;&#227;o </h4><p>Abertura</p></body></html>"""


def test_le_so_as_linhas_do_gama_com_datas_vagas_e_local():
    eventos = ler_lista(LISTA)
    assert [e['id'] for e in eventos] == ['101', '103']
    e = eventos[0]
    assert e['titulo'] == 'Palestra de Testes no Campo'
    assert (e['inicio'], e['fim'], e['inscricao_fim']) == ('2099-12-02', '2099-12-02', '2099-12-02')
    assert (e['vagas'], e['vagas_restantes']) == (200, 155)
    assert e['local'] == 'Auditório da FCTE' and e['horario'] == ('12:00', '14:00') and e['turno'] == 'Matutino e vespertino'
    assert 'FICTICIA' not in str(e)          # coordenação não sai


def test_detalhe_traz_tipo_carga_e_resumo_sem_contatos():
    d = ler_detalhe(DETALHE)
    assert d['tipo_evento'] == 'Palestra' and d['carga_horaria'] == 3 and d['horario'] == ('12:00', '14:00')
    assert d['resumo'] == 'Uma conversa sobre automação de testes.'
    assert '@' not in str(d) and '90000' not in str(d)


def test_layout_desconhecido_vira_erro():
    with pytest.raises(ValueError):
        ler_lista('<html>manutenção</html>')


@pytest.fixture
def sigaa(tmp_path):
    chamadas = []

    def servidor(request):
        chamadas.append(request.url.path)
        if request.url.path.endswith('/101') or request.url.path.endswith('/103'):
            return httpx.Response(200, text=DETALHE)
        return httpx.Response(200, text=LISTA)

    def criar(transport=None, **campos):
        return TestClient(create_app(make_settings(tmp_path, **campos), chat_transport=transport or httpx.MockTransport(servidor)))
    return criar, chamadas


def test_rota_devolve_eventos_com_link_e_guarda_a_leitura(sigaa):
    criar, chamadas = sigaa
    with criar() as c:
        r1 = c.get('/api/eventos/sigaa').json()
        r2 = c.get('/api/eventos/sigaa').json()
    assert [e['id'] for e in r1['eventos']] == ['sigaa-101', 'sigaa-103']
    e = r1['eventos'][0]
    assert e['url'] == 'https://sigaa.unb.br/sigaa/link/public/extensao/visualizacaoAcaoExtensao/101'
    assert e['predio'] == 'UAC' and e['tipo'] == 'Palestra' and e['resumo']
    assert r2 == r1 and len(chamadas) == 3     # lista + 2 detalhes, uma vez só (cache)


def test_sigaa_fora_do_ar_nao_quebra(sigaa):
    criar, _ = sigaa
    def fora(request):
        raise httpx.ConnectError('fora')
    with criar(httpx.MockTransport(fora)) as c:
        r = c.get('/api/eventos/sigaa')
    assert r.status_code == 200 and r.json()['eventos'] == [] and r.json()['aviso']


def test_desligado_por_configuracao(sigaa):
    criar, chamadas = sigaa
    with criar(sigaa_eventos_url='') as c:
        assert c.get('/api/eventos/sigaa').json()['eventos'] == []
    assert chamadas == []


def test_conserta_texto_colado_em_utf8():
    from backend.eventos_sigaa import _texto
    assert _texto('Feira de Inova\u00c3\u00a7\u00c3\u00a3o') == 'Feira de Inovação'


def test_guarda_historico_no_supabase_com_upsert(tmp_path):
    import json as _json
    enviados = []

    def servidor(request):
        if request.url.host == 'proj.supabase.co':
            enviados.append(request)
            return httpx.Response(201)
        if request.url.path.endswith(('/101', '/103')):
            return httpx.Response(200, text=DETALHE)
        return httpx.Response(200, text=LISTA)
    with TestClient(create_app(make_settings(tmp_path, supabase_url='https://proj.supabase.co', supabase_secret_key='sb_secret_teste'),
                               chat_transport=httpx.MockTransport(servidor))) as c:
        assert len(c.get('/api/eventos/sigaa').json()['eventos']) == 2
    pedido = enviados[0]
    assert pedido.url.path == '/rest/v1/eventos_sigaa' and pedido.url.params['on_conflict'] == 'id_sigaa'
    assert pedido.headers['apikey'] == 'sb_secret_teste' and 'authorization' not in pedido.headers
    assert 'merge-duplicates' in pedido.headers['prefer']
    linhas = _json.loads(pedido.content)
    assert [l['id_sigaa'] for l in linhas] == [101, 103]
    assert linhas[0]['semestre'] == '2099.2' and linhas[0]['aprovadas'] == 45 and 'primeira_vez' not in linhas[0]
    assert 'FICTICIA' not in pedido.content.decode() and '@' not in pedido.content.decode()


def test_banco_fora_nao_atrapalha_a_lista(tmp_path):
    def servidor(request):
        if request.url.host == 'proj.supabase.co':
            return httpx.Response(404, json={'message': 'relation does not exist'})
        return httpx.Response(200, text=DETALHE if request.url.path.endswith(('/101', '/103')) else LISTA)
    with TestClient(create_app(make_settings(tmp_path, supabase_url='https://proj.supabase.co', supabase_secret_key='sb_secret_teste'),
                               chat_transport=httpx.MockTransport(servidor))) as c:
        r = c.get('/api/eventos/sigaa').json()
    assert len(r['eventos']) == 2 and r['aviso'] is None
