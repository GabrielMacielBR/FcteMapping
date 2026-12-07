"""Assistente do campus: o chat que é a porta de entrada do app.

Cada pergunta é dividida e roteada entre os dois sistemas combinados com o mentor:
- grupo09: serviços/infraestrutura pela API FCTE-Campus; localização pela ferramenta dos mapas internos.
- grupo04 (RUmo): Restaurante Universitário e fluxo de disciplinas, pela API POST /perguntar do RUmo.

As partes voltam separadas, cada uma com as próprias fontes: nenhum sistema responde pelo outro.
Com um LLM configurado (OpenRouter, modelos ":free"), ele divide a pergunta, entende o histórico e
redige a parte do mapa. Sem LLM, tudo funciona por regras, só com respostas mais secas.
"""
import asyncio
from datetime import datetime, date
import json
import logging
import math
import re
import time
import unicodedata
from urllib.parse import urlsplit
from uuid import uuid4, UUID
from typing import Literal
from zoneinfo import ZoneInfo

import httpx
from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from .config import Settings
from .consultas_rag import fallback_g09_ativo, perguntar_grupo09, perguntar_rumo, indisponivel
from .navegacao import pedido_navegacao, navegacao_pelo_mapa
from .transporte import eh_transporte, iniciar_consulta
from .conversa import conversa_prioritaria, FONTES_ACOLHIMENTO
from .guia import GuiaId, com_guia, nome_do_guia
from . import persona

log = logging.getLogger('coleta.assistente')
FUSO = ZoneInfo('America/Sao_Paulo')
DIAS = ('segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado', 'domingo')
ROTULOS = {'grupo09': 'Serviços e infraestrutura · FCTE', 'grupo04': 'RUmo · RU e disciplinas',
           'assistente': 'Assistente', 'transporte': 'Ônibus até a FCTE'}
NAO_ENCONTREI = 'Não encontrei esse ambiente nos mapas internos.'


def normalizar(texto: str) -> str:
    base = unicodedata.normalize('NFKD', texto).encode('ascii', 'ignore').decode()
    return re.sub(r'\s+', ' ', base.lower()).strip()


def tokens(texto: str) -> list[str]:
    return re.findall(r'[a-z0-9]+', normalizar(texto))


# ---------------------------------------------------------------- roteamento por regras

RU = r'\b(ru|restaurante|refeic\w*|almoc\w*|jantar?|janta|cafe da manha|desjejum|cardapio\w*|comida|vegetarian\w*|vegan\w*|bandejao|prato\w*|gratuidade|refeitorio)\b'
# Pergunta sobre o que se come (não preço nem gratuidade): ganha o atalho para a tela /ru.
CARDAPIO = r'\b(cardapio\w*|almoc\w*|jantar?|janta|cafe da manha|desjejum|comida|comer|prato\w*|vegetarian\w*|vegan\w*|sobremesa|o que tem)\b'
FLUXO = (r'\b(disciplinas?|materias?|aulas?|grades?|agendas?|pre.?requisitos?|prerequisitos?|co.?requisitos?|fluxos?|fluxogramas?|semestres?|creditos?|'
         r'matricula\w*|ementas?|optativas?|obrigatorias?|tcc|estagio\w*|calendario|trancamento|curriculo|ppc|'
         r'cursar|reprova\w*|[a-z]{3}\d{4})\b')
MAPA = (r'\b(salas?|onde fica|onde e|onde tem|onde ficam|como chego|chegar|predios?|andar|terreo|superior|banheiros?|'
        r'sanitarios?|laboratorios?|lab|labs|escadas?|elevador\w*|rampas?|ued|uac|ldtea|quadra|containers?|auditorio|'
        r'secretaria|coordenacao|bebedouro|mapa|almoxarifado|copa|[a-z]{1,2}-?\d{1,3})\b')
SERVICOS = (r'\b(biblioteca\w*|cabines?|estudar|estudo|doa\w*|emprest\w*|livros?|acervo|'
            r'assistencia|estudantil|dds|saude|dasu|sou|psicolog\w*|acessibilidade|daces|'
            r'infraestrutura|servicos?|atendimento|computadores?)\b')
CONTEUDO_SERVICO = (r'\b(cabines?|estudar|estudo|doa\w*|emprest\w*|livros?|acervo|funcionamento|horarios?|'
                    r'assistencia|estudantil|saude|psicolog\w*|acessibilidade|servicos?|atendimento|'
                    r'computadores?|externos?|visitantes?|regras?|permit\w*|pode|podem|posso)\b')
GATILHOS = r'(?:como|onde|qual|quais|quanto|quanta|quando|que horas|o que|posso|preciso|tem)'
CUMPRIMENTO = re.compile(r'^(oi|ola|bom dia|boa tarde|boa noite|e ai|opa|hey|obrigad[oa]|valeu|ajuda|help|o que voce faz)\b')


def grupos_do_texto(texto: str) -> list[str]:
    t = normalizar(texto)
    grupos = []
    if eh_transporte(texto):
        grupos.append('transporte')
    elif re.search(MAPA, t) or re.search(SERVICOS, t):
        grupos.append('grupo09')
    if re.search(RU, t) or re.search(FLUXO, t):
        grupos.append('grupo04')
    return grupos


def rotear_por_regras(pergunta: str) -> dict[str, str]:
    """{grupo: subpergunta}. Pergunta composta ("onde fica X e o que tem no almoço?") vira duas."""
    # "Lab. de Hardware" não é fim de frase: o ponto só separa quando vem maiúscula depois.
    partes = re.split(rf'[?!;]\s+|\.\s+(?=[A-ZÀ-Ý])|,?\s+(?i:e)\s+(?=(?i:{GATILHOS})\b)', pergunta.strip())
    partes = [p.strip(' ?.,') for p in partes if p.strip(' ?.,')]
    rotas: dict[str, list[str]] = {}
    soltas = []
    for parte in partes:
        grupos = grupos_do_texto(parte)
        if not grupos:
            soltas.append(parte)
        for g in grupos:
            rotas.setdefault(g, []).append(parte)
    if not rotas:
        grupos = grupos_do_texto(pergunta)
        return {g: pergunta.strip() for g in grupos}
    # Frases sem pista ("Estou na UAC.") são contexto: vão junto de cada subpergunta.
    contexto = ' '.join(soltas)
    return {g: ' '.join(([contexto] if contexto else []) + ps) for g, ps in rotas.items()}


# ---------------------------------------------------------------- LLM (OpenRouter ou compatível)

class LLMError(Exception):
    pass


class LLM:
    def __init__(self, settings: Settings, transport=None):
        self.settings = settings
        self.transport = transport

    @property
    def ativo(self) -> bool:
        return bool(self.settings.chat_llm_key.get_secret_value().strip())

    async def completar(self, mensagens: list[dict], max_tokens: int = 500) -> str:
        s = self.settings
        try:
            async with httpx.AsyncClient(transport=self.transport, timeout=s.chat_llm_timeout_seconds) as cliente:
                r = await cliente.post(
                    f"{s.chat_llm_url.rstrip('/')}/chat/completions",
                    headers={'Authorization': f'Bearer {s.chat_llm_key.get_secret_value()}',
                             'X-Title': 'Assistente Mapa do campus'},
                    json={'model': s.chat_llm_model, 'messages': mensagens, 'temperature': 0, 'max_tokens': max_tokens})
        except httpx.HTTPError as exc:
            raise LLMError(f'LLM inacessível: {type(exc).__name__}') from None
        if r.status_code >= 400:
            raise LLMError(f'LLM respondeu {r.status_code}: {r.text[:200]}')
        try:
            return (r.json()['choices'][0]['message']['content'] or '').strip()
        except (ValueError, KeyError, IndexError, TypeError):
            raise LLMError('Resposta do LLM em formato inesperado.') from None


ROTEADOR = """Você é o roteador do Milton, assistente do campus FCTE/UnB (Gama).
Milton é o nome DO ASSISTENTE. O nome do usuário é desconhecido; não o chame de Milton.
Cumprimentos, agradecimentos, correções de nome e perguntas sobre sua identidade são conversa,
não são pesquisa documental. Para pedidos ambíguos, peça esclarecimento no campo conversa.
Perguntas fora do contexto do campus recebem uma explicação curta do seu escopo, sem chamar RAGs.
Nunca escolha os dois RAGs por falta de informação. Só escolha ambos se houver assuntos dos dois domínios.
Há três destinos:
- "grupo09": biblioteca (cabines, estudo, doações, empréstimos), serviços estudantis gerais, saúde,
  acessibilidade, infraestrutura e localização de salas, laboratórios e prédios. O mapa é uma ferramenta desse domínio.
- "grupo04": Restaurante Universitário (preços, cardápio, horários, gratuidade) e disciplinas (pré-requisitos, fluxo, matrícula, calendário).
- "transporte": viagens de ônibus até a FCTE. A ferramenta fornece um link do Google Maps com o destino preenchido.
  A pessoa escolhe origem, data e horário no Google Maps, que mostra as opções de transporte e caminhada.
  Não peça GPS nem código de parada no chat para ônibus; não afirme que consultou linhas ou horários aqui.
Uma pergunta que envolva os dois domínios deve gerar uma subpergunta para cada RAG. Não encaminhe ônibus aos RAGs.
Rotas a pé, banheiro mais próximo e localização dentro do campus vão ao grupo09: ele fornece destinos
e o frontend pede a origem e chama o motor de rotas. A LLM nunca decide qual banheiro é o mais próximo.
Se a pessoa disser "peça minha localização", "usar GPS" ou equivalente, retome o destino da última pergunta,
preservando se era ônibus ou rota interna. Não consulte os dois RAGs só por faltar o nome do destino nessa frase.
GPS dentro de um prédio não determina o andar; a interface pode pedir prédio, andar e ambiente de origem.
Não invente posição atual, coordenadas, horários, ônibus, distância ou rota. Não diga que já obteve a permissão do navegador.
O campo conversa é lido pela pessoa: """ + persona.VOZ + """
Leia o histórico e a última mensagem. Responda SOMENTE com um JSON, sem texto em volta:
{"grupo09": "<pergunta completa e autônoma sobre serviços/infraestrutura/localização, ou null>",
 "grupo04": "<pergunta completa e autônoma só sobre RU/disciplinas, ou null>",
 "transporte": "<pergunta completa sobre ônibus até a FCTE, ou null>",
 "tipo": "<consulta, conversa, esclarecimento ou fora_escopo>",
 "conversa": "<resposta curta para conversa, esclarecimento ou explicação do escopo; senão null>"}
Reescreva cada pergunta resolvendo referências ao histórico ("e no andar de cima?"). Onde a pessoa ESTÁ
("estou na UAC") é ponto de partida: não diga que o lugar procurado fica nesse prédio. Não responda a pergunta em si."""


def _json_do_texto(texto: str) -> dict:
    achado = re.search(r'\{.*\}', texto, re.S)
    if not achado:
        raise LLMError('Roteador sem JSON.')
    try:
        dados = json.loads(achado.group(0))
    except ValueError:
        raise LLMError('JSON inválido do roteador.') from None
    if not isinstance(dados, dict):
        raise LLMError('JSON inválido do roteador.')
    return dados


async def rotear_com_llm(llm: LLM, pergunta: str, historico: list[dict], guia: str = 'Milton') -> tuple[dict[str, str], str | None]:
    conversa = '\n'.join(f"{'Estudante' if h['papel'] == 'usuario' else 'Assistente'}: {h['texto'][:600]}"
                         for h in historico[-6:])
    usuario = (f'Histórico:\n{conversa}\n\n' if conversa else '') + f'Última mensagem: {pergunta}'
    dados = _json_do_texto(await llm.completar([{'role': 'system', 'content': ROTEADOR.replace('Milton', guia)},
                                                {'role': 'user', 'content': usuario}], 300))
    rotas = {g: str(dados[g]).strip()[:1000] for g in ('grupo09', 'grupo04', 'transporte')
             if isinstance(dados.get(g), str) and dados[g].strip() and dados[g].strip().lower() != 'null'}
    conversa_txt = dados.get('conversa')
    conversa_txt = conversa_txt.strip()[:600] if isinstance(conversa_txt, str) and conversa_txt.strip().lower() not in ('', 'null') else None
    explicitos = set(grupos_do_texto(pergunta))
    if explicitos:
        rotas = {g: p for g, p in rotas.items() if g in explicitos}
    elif len(rotas) > 1:
        rotas = {}  # Não aceitar fan-out especulativo da LLM.
    if (rotas or explicitos
            or dados.get('tipo') not in {'conversa', 'esclarecimento', 'fora_escopo'}):
        conversa_txt = None  # Respostas factuais exigem evidências dos serviços.
    return rotas, conversa_txt


def dominio_do_complemento(pergunta: str, historico: list[dict]) -> str | None:
    """Só retoma um domínio quando há uma referência explícita ao turno anterior."""
    t = normalizar(pergunta)
    if not re.search(r'^(?:e\b|(?:mas )?e (?:quanto|como|quando)|sobre isso\b)|\b(?:nesse caso|nesse local|nesse lugar|ali|la)\b', t):
        return None
    anterior = next((h['texto'] for h in reversed(historico) if h['papel'] == 'usuario'), '')
    grupos = grupos_do_texto(anterior)
    return grupos[0] if len(grupos) == 1 else None


def pede_localizacao(texto: str) -> bool:
    """Pedido de ação, não uma pergunta factual sobre geolocalização."""
    acao = r'(?:me )?(?:peca|pedir|solicite|solicitar|use|usar|ative|ativar|acione|acionar|enviar|envie|quero usar|pode usar|pode pedir)'
    objeto = r'(?:(?:a|o)\s+)?(?:(?:minha|meu)\s+)?(?:localizacao|gps)'
    return bool(re.fullmatch(rf'(?:por favor )?(?:{acao}\s+{objeto}|(?:minha )?localizacao|gps)(?: por favor)?[.!?]*', normalizar(texto)))


def retomar_localizacao(pergunta: str, historico: list[dict]) -> str | None:
    """Retoma a pergunta de localização mesmo se a LLM estiver indisponível.

    Só relê a pergunta anterior: o GPS depende da ação explícita no frontend.
    Não conserva coordenadas nem presume que o navegador deu permissão.
    """
    if not pede_localizacao(pergunta) or not historico or historico[-1]['papel'] != 'assistente':
        return None
    ultimo = normalizar(historico[-1]['texto'])
    if not re.search(r'(localizacao|gps|de onde voce vai sair|escolha.*origem|google maps)', ultimo):
        return None
    for mensagem in reversed(historico[:-1]):
        if mensagem['papel'] != 'usuario':
            continue
        texto = mensagem['texto'][:1000]
        pedido = pedido_navegacao(texto)
        if eh_transporte(texto) or pedido and pedido['operacao'] in {'rota', 'proximidade'}:
            return texto
        if not pede_localizacao(texto):
            break  # Não reutilizar uma rota antiga depois de a conversa mudar.
    return None


# ---------------------------------------------------------------- Grupo 09: mapas internos

SINONIMOS = {'lab': 'laboratorio', 'labs': 'laboratorio', 'laboratorios': 'laboratorio', 'banheiros': 'banheiro',
             'sanitario': 'banheiro', 'sanitarios': 'banheiro', 'wc': 'banheiro', 'escadas': 'escada',
             'elevadores': 'elevador', 'rampas': 'rampa', 'salas': 'sala', 'auditorios': 'auditorio'}
CATEGORIA_DA_PALAVRA = {'laboratorio': 'laboratorio', 'banheiro': 'banheiro', 'escada': 'escada',
                        'elevador': 'elevador', 'rampa': 'rampa', 'jardim': 'jardim', 'patio': 'patio'}
VAZIAS = set("""a o as os de da do das dos e em no na nos nas um uma uns umas para pra por com que se ao aos
onde fica ficam fico esta estao e tem ha qual quais como chego chegar ir vou achar acho encontro encontrar
localizacao local lugar fcte unb campus gama predio predios andar andares piso me voce sabe dizer mostra mostrar
mapa porfavor favor por favor quero preciso saber existe existem algum alguma perto daqui aqui ali eu
fala fale falar conte contar sobre descreva descrever informacoes info estou estamos sou""".split())
VAZIAS.update({'mais', 'proximo', 'proxima', 'proximos', 'proximas', 'quantos', 'quantas', 'quantidade', 'total'})
ANDAR_PALAVRAS = {'terreo': 0, 'superior': 1, 'primeiro': 1, '1': 1, '1o': 1, 'segundo': 2, '2o': 2, 'subsolo': -1}


def _norm_token(t: str) -> str:
    return SINONIMOS.get(t, t)


def _codigo(texto: str) -> str:
    return re.sub(r'[^a-z0-9]', '', normalizar(texto))


def _andar_nome(doc: dict, nivel: int) -> str:
    for a in doc['properties'].get('andares', []):
        if a['nivel'] == nivel:
            return a['nome']
    return 'Térreo' if nivel == 0 else f'{nivel}º andar'


def _ambientes(docs: list[dict]) -> list[dict]:
    lista = []
    for doc in docs:
        p = doc['properties']
        for f in doc.get('features', []):
            q = f.get('properties') or {}
            if q.get('tipo') != 'ambiente' or not q.get('id'):
                continue
            nome = q.get('nome') or q['id']
            lista.append({'predio_id': p['id'], 'predio': p['nome'], 'predio_titulo': p.get('titulo') or '',
                          'id': q['id'], 'nome': nome, 'categoria': q.get('categoria') or 'outro',
                          'nivel': q.get('andar', 0), 'andar': _andar_nome(doc, q.get('andar', 0)),
                          'termos': {_norm_token(t) for t in tokens(nome)}, 'codigo': _codigo(q['id'])})
    return lista


def buscar_no_mapa(pergunta: str, docs: list[dict], limite: int = 5) -> dict:
    """Ambientes e prédios citados na pergunta, por nome, código, tipo, prédio e andar."""
    toks = [_norm_token(t) for t in tokens(pergunta)]
    texto = normalizar(pergunta)
    citados = set()
    nomes_predio = set()
    for d in docs:
        pid, nome = d['properties']['id'], normalizar(d['properties']['nome'])
        nomes_predio |= set(tokens(nome)) | {pid}
        # "ued" como palavra, ou o nome inteiro ("praça dos containers norte") dentro da frase
        if pid in toks or nome in toks or (' ' in nome and nome in texto):
            citados.add(pid)
    niveis = {ANDAR_PALAVRAS[t] for t in toks if t in ANDAR_PALAVRAS}
    categoria = next((CATEGORIA_DA_PALAVRA[t] for t in toks if t in CATEGORIA_DA_PALAVRA), None)
    codigos = {_codigo(m) for m in re.findall(r'\b[a-z]{1,2}-?\d{1,3}\b', texto)}
    conteudo = [t for t in toks if t not in VAZIAS and t not in nomes_predio and t not in ANDAR_PALAVRAS
                and t not in CATEGORIA_DA_PALAVRA and len(t) > 1]

    todos = [a for a in _ambientes(docs) if not niveis or a['nivel'] in niveis]
    ambientes = [a for a in todos if a['predio_id'] in citados] if citados else todos
    if citados and (conteudo or categoria) and not ambientes:
        ambientes = todos  # "Estou na UAC, onde fica o lab X?": a UAC é a origem, não o destino
    n = max(len(ambientes), 1)
    df: dict[str, int] = {}
    for a in ambientes:
        for t in a['termos']:
            df[t] = df.get(t, 0) + 1

    def peso(t):
        return math.log(1 + n / (1 + df.get(t, 0)))

    resultados = []
    for a in ambientes:
        if codigos and a['codigo'] in codigos:
            resultados.append((100.0, a))
            continue
        if conteudo:
            alvo = sum(peso(t) for t in conteudo) or 1
            achou = sum(peso(t) for t in conteudo
                        if t in a['termos'] or (len(t) >= 4 and any(x.startswith(t) or t.startswith(x) for x in a['termos'] if len(x) >= 4)))
            cobertura = achou / alvo
            if cobertura >= 0.5 and (not categoria or a['categoria'] == categoria or categoria in a['termos']):
                resultados.append((cobertura * 10 + (2 if categoria and a['categoria'] == categoria else 0), a))
        elif categoria and (a['categoria'] == categoria or categoria in a['termos']):
            resultados.append((5.0, a))
    resultados.sort(key=lambda x: (-x[0], x[1]['predio'], x[1]['nivel'], x[1]['id']))
    if resultados:
        melhor = resultados[0][0]
        resultados = [r for r in resultados if r[0] >= melhor * 0.75]
    total = len(resultados)
    escolhidos = [a for _, a in resultados[:limite]]
    so_predio = not escolhidos and not conteudo and not categoria and not codigos and len(citados) == 1
    return {'ambientes': escolhidos, 'total': total,
            'predio': next((d for d in docs if d['properties']['id'] in citados), None) if so_predio else None}


def link_mapa(predio_id: str, sala_id: str | None = None) -> str:
    """Link do mapa 3D do campus (página inicial): '/#ued/T-004' abre o prédio e a sala."""
    return f'/#{predio_id}/{sala_id}' if sala_id else f'/#{predio_id}'


def link_rota(predio_id: str, sala_id: str | None = None) -> str:
    """Link que já abre a rota a pé até a sala (ou o prédio), saindo de onde a pessoa está."""
    return f'/#rota=|{predio_id}/{sala_id}' if sala_id else f'/#rota=|{predio_id}'


def fala_do_milton(partes: list[dict]) -> dict:
    """Frase curta do Milton antes das respostas, e o humor dele (ver backend/persona.py)."""
    return persona.fala(partes)


def resposta_mapa_regras(pergunta: str, achado: dict) -> str:
    ambientes = achado['ambientes']
    if achado['predio']:
        p = achado['predio']['properties']
        qtd = sum(1 for f in achado['predio']['features'] if f['properties'].get('tipo') == 'ambiente')
        andares = ', '.join(a['nome'] for a in p['andares'])
        titulo = f" ({p['titulo']})" if p.get('titulo') else ''
        return (f"**{p['nome']}**{titulo}: andares {andares}; {qtd} ambientes desenhados no mapa interno. [1]"
                if qtd else f"**{p['nome']}**{titulo} já está no mapa, mas ainda sem salas desenhadas. [1]")
    if not ambientes:
        return persona.SEM_LUGAR
    if len(ambientes) == 1:
        a = ambientes[0]
        texto = f"**{a['nome']}** fica na {a['predio']}, {a['andar']} · {a['id']}. [1]"
    else:
        linhas = [f"- **{a['nome']}**: {a['predio']}, {a['andar']} · {a['id']} [{i}]"
                  for i, a in enumerate(ambientes, 1)]
        # A contagem já está na fala do Milton (persona.py); aqui fica só a lista.
        extra = f'\nE mais {achado["total"] - len(ambientes)} parecidos: me fala o andar ou o prédio que eu filtro.' if achado['total'] > len(ambientes) else ''
        texto = '\n'.join(linhas) + extra
    if re.search(r'\b(como chego|chegar|caminho|rota)\b', normalizar(pergunta)):
        texto += '\n\nToca em **Me leva lá** que eu traço o caminho a pé.'
    return texto


def fontes_mapa(achado: dict) -> list[dict]:
    if achado['predio']:
        p = achado['predio']['properties']
        return [{'n': 1, 'doc_id': f"planta-{p['id']}", 'titulo': f"Mapa interno · {p['nome']}",
                 'orgao': 'Grupo 09 · mapeamento da FCTE', 'pagina': None, 'url': link_mapa(p['id'])}]
    return [{'n': i, 'doc_id': f"planta-{a['predio_id']}", 'titulo': f"Mapa interno · {a['predio']} · {a['nome']}",
             'orgao': 'Grupo 09 · mapeamento da FCTE', 'pagina': None, 'url': link_mapa(a['predio_id'], a['id'])}
            for i, a in enumerate(achado['ambientes'], 1)]


REDATOR_MAPA = persona.VOZ + """
Você é o assistente de localização do campus FCTE/UnB (Gama). Responda em português, em até 50 palavras,
usando SOMENTE os ambientes numerados abaixo. Cite cada um com [n]. Não invente rotas, distâncias, horários
ou salas que não estão na lista. Se a lista não responde, diga: "Não encontrei esse ambiente nos mapas internos." """


async def redigir_mapa(llm: LLM, pergunta: str, achado: dict, padrao: str) -> str:
    if not achado['ambientes']:
        return padrao
    lista = '\n'.join(f"[{i}] {a['nome']} · prédio {a['predio']} {('(' + a['predio_titulo'] + ')') if a['predio_titulo'] else ''}"
                      f" · {a['andar']} · código {a['id']} · tipo {a['categoria']}"
                      for i, a in enumerate(achado['ambientes'], 1))
    try:
        texto = await llm.completar([{'role': 'system', 'content': REDATOR_MAPA},
                                     {'role': 'user', 'content': f'Ambientes:\n{lista}\n\nPergunta: {pergunta}'}], 300)
    except LLMError as exc:
        log.info('Redação do mapa sem LLM: %s', exc)
        return padrao
    citados = {int(n) for n in re.findall(r'\[(\d+)\]', texto)}
    # Resposta sem citação ou citando item inexistente: fica a versão por regras, que é fiel.
    if not texto or not citados or not citados <= set(range(1, len(achado['ambientes']) + 1)):
        return padrao
    return texto


# ---------------------------------------------------------------- Grupo 04: RUmo

def contexto_padrao(agora: datetime | None = None) -> dict:
    agora = agora or datetime.now(FUSO)
    return {'campus': 'gama', 'data': agora.date().isoformat(), 'dia_semana': DIAS[agora.weekday()]}


# ---------------------------------------------------------------- rotas

class Mensagem(BaseModel):
    model_config = ConfigDict(extra='forbid')
    papel: str = Field(pattern=r'^(usuario|assistente)$')
    texto: str = Field(max_length=4000)


class TurmaPerfilChat(BaseModel):
    model_config = ConfigDict(extra='ignore')
    codigo: str = Field(min_length=1, max_length=20)
    turma: str = Field(default='', max_length=10)


class AulaPerfilChat(BaseModel):
    model_config = ConfigDict(extra='ignore')
    dia: str = Field(default='', max_length=20)
    horario: str = Field(default='', max_length=40)
    codigo: str = Field(default='', max_length=20)
    turma: str = Field(default='', max_length=10)
    nome: str = Field(default='', max_length=120)
    sala: str = Field(default='', max_length=80)


class PerfilChat(BaseModel):
    model_config = ConfigDict(extra='ignore')
    curso: str | None = Field(default=None, max_length=80)
    turmas: list[TurmaPerfilChat] = Field(default_factory=list, max_length=30)
    aulas: list[AulaPerfilChat] = Field(default_factory=list, max_length=120)


class ContextoChat(BaseModel):
    model_config = ConfigDict(extra='ignore')
    campus: Literal['gama'] = 'gama'
    data: date | None = None
    curso: str | None = Field(default=None, max_length=60)
    previous_request_id: UUID | None = None
    aprovadas: list[str] | None = Field(default=None, max_length=120)
    perfil: PerfilChat | None = None


class ChatInput(BaseModel):
    model_config = ConfigDict(extra='forbid')
    mensagem: str = Field(min_length=1, max_length=1000)
    historico: list[Mensagem] = Field(default_factory=list, max_length=20)
    contexto: ContextoChat = Field(default_factory=ContextoChat)
    # Pet que conversa no app (o Milton é a baratinha): as frases prontas saem com o nome dele.
    guia: GuiaId = 'bia'


class AulaResumo(BaseModel):
    model_config = ConfigDict(extra='forbid')
    nome: str = Field(max_length=80)
    inicio: str = Field(pattern=r'^\d{2}:\d{2}$')
    fim: str = Field(pattern=r'^\d{2}:\d{2}$')
    local: str = Field(default='', max_length=60)


class BuracoResumo(BaseModel):
    model_config = ConfigDict(extra='forbid')
    inicio: str = Field(pattern=r'^\d{2}:\d{2}$')
    fim: str = Field(pattern=r'^\d{2}:\d{2}$')
    sugestoes: list[str] = Field(default_factory=list, max_length=5)


class DiaResumo(BaseModel):
    """O que o cartão "seu dia" mostra (frontend/src/app/dia.ts, resumoParaFala). A grade fica no aparelho;
    só este resumo vem para a fala do guia."""
    model_config = ConfigDict(extra='forbid')
    rotulo: str = Field(max_length=20)
    dia_semana: str = Field(max_length=10)
    livre: bool = False
    sem_grade: bool = False
    aulas: list[AulaResumo] = Field(default_factory=list, max_length=12)
    buracos: list[BuracoResumo] = Field(default_factory=list, max_length=12)
    extras: list[str] = Field(default_factory=list, max_length=6)


class FalaDiaInput(BaseModel):
    model_config = ConfigDict(extra='forbid')
    guia: GuiaId = 'bia'
    dia: DiaResumo


REDATOR_DIA = persona.VOZ + """
Você escreve a fala de abertura do cartão "seu dia" do app do campus FCTE/UnB (Gama). O cartão logo abaixo
já mostra cada aula, trajeto e sugestão: a fala não lista tudo. Em português, de 20 a 45 palavras, 1 ou 2 frases,
com o jeito do guia. Diga como começa o dia, destaque o maior intervalo e uma ou duas ideias para ele.
Use SOMENTE as aulas, horários, locais e sugestões do JSON; não invente horários, salas, pratos nem eventos.
Escreva horários como 8h ou 9h50. Se não houver aula, anime a pessoa para o dia livre. Sem listas e sem títulos."""

_HORA_FALA = re.compile(r'\b(\d{1,2})(?:h(\d{2})?|:(\d{2}))\b')


def horas_permitidas(dia: DiaResumo) -> set[int]:
    hs = {a.inicio for a in dia.aulas} | {a.fim for a in dia.aulas} | {b.inicio for b in dia.buracos} | {b.fim for b in dia.buracos}
    return {int(h[:2]) * 60 + int(h[3:]) for h in hs}


def fala_confere(texto: str, dia: DiaResumo) -> bool:
    """Toda hora citada precisa estar no resumo; durações ("2h20 livres") também aparecem como hora, então
    aceita-se também a diferença entre o fim e o início de cada intervalo."""
    if not texto or len(texto) > 420:
        return False
    permitidas = horas_permitidas(dia)
    permitidas |= {(int(b.fim[:2]) * 60 + int(b.fim[3:])) - (int(b.inicio[:2]) * 60 + int(b.inicio[3:])) for b in dia.buracos}
    for m in _HORA_FALA.finditer(texto):
        minutos = int(m.group(1)) * 60 + int(m.group(2) or m.group(3) or 0)
        if minutos not in permitidas:
            return False
    return True


class PerguntaInput(BaseModel):
    """Contrato comum entre os grupos (docs/visao/escopo-grupos.md do Grupo 04)."""
    model_config = ConfigDict(extra='ignore')
    pergunta: str = Field(min_length=1, max_length=1000)
    contexto: ContextoChat = Field(default_factory=ContextoChat)
    max_trechos: int = Field(default=5, ge=1, le=20)


def contexto_da_entrada(entrada):
    contexto = contexto_padrao() | entrada.model_dump(mode='json', exclude_none=True)
    if entrada.data:
        contexto['dia_semana'] = DIAS[entrada.data.weekday()]
    return contexto


APRESENTACAO = persona.APRESENTACAO


def registrar(app: FastAPI, settings: Settings, plantas, throttle, transport=None):
    """`plantas()` devolve os documentos de todos os prédios (iniciais + editados)."""
    llm = LLM(settings, transport)

    async def parte_mapa(pergunta: str, max_trechos: int = 5, redigir: bool = True) -> dict:
        achado = buscar_no_mapa(pergunta, plantas(), max_trechos)
        texto = resposta_mapa_regras(pergunta, achado)
        if redigir and llm.ativo:
            texto = await redigir_mapa(llm, pergunta, achado, texto)
        ambientes, predio = achado['ambientes'], achado['predio']
        acoes = ([{'rotulo': f"Ver {a['nome']} no mapa", 'url': link_mapa(a['predio_id'], a['id'])}
                  for a in ambientes[:3]]
                 or ([{'rotulo': f"Abrir o mapa da {predio['properties']['nome']}",
                       'url': link_mapa(predio['properties']['id'])}] if predio else []))
        # "Me leva lá" vem primeiro: a resposta termina em rota, não só em texto.
        if ambientes:
            acoes.insert(0, {'rotulo': 'Me leva lá', 'url': link_rota(ambientes[0]['predio_id'], ambientes[0]['id']), 'rota': True})
        elif predio:
            acoes.insert(0, {'rotulo': 'Me leva lá', 'url': link_rota(predio['properties']['id']), 'rota': True})
        resumo = {'lugares': len(ambientes), 'primeiro': ambientes[0]['nome'] if ambientes else None,
                  'predio': predio['properties']['nome'] if predio and not ambientes else None}
        return {'grupo': 'grupo09', 'resposta': texto, 'encontrou_base': bool(ambientes or predio),
                'status': 'answered' if ambientes or predio else 'insufficient',
                'dominio': 'mapa', 'rotulo': 'Mapa da FCTE', 'fontes': fontes_mapa(achado), 'acoes': acoes, 'resumo': resumo}

    async def parte_grupo09(pergunta, contexto, origem, max_trechos=5):
        navegacao = pedido_navegacao(pergunta)
        # Proximidade/rota precisam do inventário completo e atual do mapa. O RAG
        # pode conter só parte dos prédios: seus top-k não definem os candidatos.
        if navegacao and navegacao['operacao'] != 'listar':
            espacial = navegacao_pelo_mapa(navegacao, _ambientes(plantas()))
            if espacial:
                return espacial
        resultado = None
        if navegacao and (settings.g09_api_url.strip() or fallback_g09_ativo(settings)):
            destino, atual = urlsplit(settings.g09_api_url), urlsplit(origem)
            if destino.hostname == atual.hostname and (destino.hostname not in {'127.0.0.1', 'localhost', '::1'} or destino.port == atual.port):
                return indisponivel('grupo09', 'G09_API_URL aponta para o próprio orquestrador.')
            resultado = await perguntar_grupo09(settings, pergunta, contexto | {'navegacao': navegacao}, max_trechos, transport)
            if resultado.get('navegacao', {}).get('locais'):
                return resultado
        if navegacao and navegacao['operacao'] != 'listar' and resultado is not None:
            return resultado
        # Mapa fornece ambientes e ações. Conteúdo documental sempre vai ao RAG.
        if re.search(MAPA, normalizar(pergunta)) and not re.search(CONTEUDO_SERVICO, normalizar(pergunta)):
            mapa = await parte_mapa(pergunta, max_trechos)
            if mapa['encontrou_base']:
                return mapa
        destino, atual = urlsplit(settings.g09_api_url), urlsplit(origem)
        if destino.hostname and destino.hostname == atual.hostname:
            local = destino.hostname in {'127.0.0.1', 'localhost', '::1'}
            if not local or destino.port == atual.port:
                return indisponivel('grupo09', 'G09_API_URL aponta para o próprio orquestrador. Configure o endereço do FCTE-Campus.')
        return await perguntar_grupo09(settings, pergunta, contexto, max_trechos, transport)

    @app.get('/api/chat/estado')
    def estado_chat():
        return {'llm': llm.ativo, 'modelo': settings.chat_llm_model if llm.ativo else None,
                'provedor': urlsplit(settings.chat_llm_url).hostname if llm.ativo else None,
                'transporte': True,
                'rumo': bool(settings.rumo_api_url.strip()), 'grupo09': bool(settings.g09_api_url.strip()) or fallback_g09_ativo(settings)}

    @app.post('/api/chat')
    async def chat(request: Request, entrada: ChatInput):
        throttle(request, 'chat')
        inicio = time.monotonic()
        request_id = str(uuid4())
        historico = [h.model_dump() for h in entrada.historico]
        direta = conversa_prioritaria(entrada.mensagem, historico)
        if direta:
            acolhimento = direta.motivo == 'acolhimento'
            return {'partes': [{'grupo': 'assistente', 'rotulo': 'Acolhimento' if acolhimento else 'Assistente',
                                'resposta': com_guia(direta.texto, entrada.guia), 'encontrou_base': True, 'fontes': [],
                                'acoes': FONTES_ACOLHIMENTO if acolhimento else []}],
                    'milton': {'fala': '', 'humor': 'idle' if acolhimento else 'happy'},
                    'roteamento': 'regras', 'motivo': direta.motivo, 'llm': llm.ativo, 'request_id': request_id,
                    'tempo_ms': int((time.monotonic() - inicio) * 1000)}
        roteamento, conversa = 'regras', None
        retomada = retomar_localizacao(entrada.mensagem, historico)
        pergunta = retomada or entrada.mensagem
        rotas = rotear_por_regras(pergunta)
        if pede_localizacao(entrada.mensagem) and not retomada:
            rotas = {}
            conversa = ('Bora! Me diz pra onde você quer ir, tipo “banheiro mais perto”, '
                        'que aí eu peço sua localização.')
        if not rotas and not conversa:
            dominio = dominio_do_complemento(pergunta, historico)
            if dominio:
                anterior = next(h['texto'] for h in reversed(historico) if h['papel'] == 'usuario')
                rotas = {dominio: (entrada.mensagem if dominio == 'grupo09' and entrada.contexto.previous_request_id
                                  else f'{anterior}\nPergunta de seguimento: {entrada.mensagem}')}
        if llm.ativo and 'transporte' not in rotas and not retomada and not conversa:
            try:
                rotas_llm, conversa = await rotear_com_llm(llm, entrada.mensagem, historico, nome_do_guia(entrada.guia))
                if rotas_llm or conversa:
                    rotas, roteamento = rotas_llm, 'llm'
            except LLMError as exc:
                log.info('Roteador por regras (LLM falhou): %s', exc)
        pergunta_espacial = rotear_por_regras(pergunta).get('grupo09', pergunta)
        if pedido_navegacao(pergunta_espacial) and 'transporte' not in rotas:
            # O roteador LLM pode reescrever "mais perto"; preserve a intenção original.
            rotas['grupo09'] = pergunta_espacial
        if not rotas:
            return {'partes': [{'grupo': 'assistente', 'rotulo': ROTULOS['assistente'],
                                'resposta': com_guia(conversa or (APRESENTACAO if CUMPRIMENTO.match(normalizar(pergunta)) else
                                    persona.NAO_ENTENDI), entrada.guia), 'encontrou_base': True, 'fontes': [], 'acoes': []}],
                    'milton': {'fala': '', 'humor': 'happy'},
                    'roteamento': roteamento, 'llm': llm.ativo, 'request_id': request_id,
                    'tempo_ms': int((time.monotonic() - inicio) * 1000)}

        contexto = contexto_da_entrada(entrada.contexto)
        tarefas = {}
        if 'transporte' in rotas:
            tarefas['transporte'] = iniciar_consulta(rotas['transporte'], contexto)
        if 'grupo09' in rotas:
            tarefas['grupo09'] = parte_grupo09(rotas['grupo09'], contexto, str(request.base_url))
        if 'grupo04' in rotas:
            tarefas['grupo04'] = perguntar_rumo(settings, rotas['grupo04'], contexto, transport)
        # Pergunta de cardápio: o prato do dia vem junto, para o chat desenhar (mesma consulta da tela /ru).
        prato = None
        ru_prato = getattr(request.app.state, 'ru_prato', None)
        if 'grupo04' in rotas and ru_prato and re.search(CARDAPIO, normalizar(rotas['grupo04'])):
            prato = asyncio.ensure_future(ru_prato(request, rotas['grupo04']))
        resultados = await asyncio.gather(*tarefas.values(), return_exceptions=True)
        if prato is not None:
            try:
                prato = await prato
            except Exception as exc:  # o prato é enfeite: a resposta do RUmo sai mesmo sem ele
                log.info('Prato do chat indisponível: %s', type(exc).__name__)
                prato = None
        partes = []
        for grupo, parte in zip(tarefas, resultados):
            if isinstance(parte, BaseException):
                log.warning('Consulta %s: %s falhou (%s)', request_id, grupo, type(parte).__name__)
                parte = indisponivel(grupo, 'Não foi possível consultar este serviço. As outras partes continuam disponíveis.', 503)
            parte = {'acoes': [], 'alertas': []} | parte
            if grupo == 'grupo04' and re.search(CARDAPIO, normalizar(rotas[grupo])):
                # Cardápio: a tela /ru desenha a refeição no prato; o texto continua sendo o do RUmo.
                if prato:
                    parte['prato'] = prato
                parte['acoes'] = [*parte['acoes'], {'rotulo': 'Ver no prato', 'url': prato['url'] if prato else '/ru'},
                                  {'rotulo': 'Como chegar ao RU', 'url': link_rota('ru'), 'rota': True}]
            partes.append(parte | {'rotulo': parte.get('rotulo') or ROTULOS[grupo], 'pergunta': rotas[grupo]})
        if len(partes) > 1 and any(p['encontrou_base'] for p in partes):
            partes.sort(key=lambda p: not p['encontrou_base'])
        return {'partes': partes, 'milton': fala_do_milton(partes), 'roteamento': roteamento, 'llm': llm.ativo, 'request_id': request_id,
                'tempo_ms': int((time.monotonic() - inicio) * 1000)}

    @app.post('/api/dia/fala')
    async def fala_do_dia(request: Request, entrada: FalaDiaInput):
        """Fala do guia no cartão "seu dia". Sem LLM, lenta ou com hora inventada: 204 e o app mantém o texto por regras."""
        throttle(request, 'chat')
        if not llm.ativo:
            return JSONResponse(None, status_code=204)
        nome = nome_do_guia(entrada.guia)
        try:
            texto = await asyncio.wait_for(llm.completar([
                {'role': 'system', 'content': REDATOR_DIA.replace('Milton', nome)},
                {'role': 'user', 'content': json.dumps(entrada.dia.model_dump(), ensure_ascii=False)}], 220), timeout=9)
        except (LLMError, asyncio.TimeoutError) as exc:
            log.info('Fala do dia sem LLM: %s', type(exc).__name__)
            return JSONResponse(None, status_code=204)
        texto = ' '.join(texto.replace('#', '').split())
        if not fala_confere(texto, entrada.dia):
            log.info('Fala do dia descartada: hora fora do resumo')
            return JSONResponse(None, status_code=204)
        return {'fala': com_guia(texto, entrada.guia)}

    @app.post('/perguntar')
    async def perguntar(request: Request, entrada: PerguntaInput):
        """Contrato do Grupo 09 para orquestradores externos (OpenClaw, portal comum)."""
        throttle(request, 'chat')
        if request.headers.get('x-campus-rag-client') == 'portal':
            return JSONResponse(indisponivel('grupo09', 'A URL da integração deve apontar ao FCTE-Campus, não a outro portal.', 503), status_code=503)
        inicio = time.monotonic()
        contexto = contexto_da_entrada(entrada.contexto)
        parte = await parte_grupo09(entrada.pergunta, contexto, str(request.base_url), min(entrada.max_trechos, 5))
        return parte | {'contrato_versao': '1.0', 'tempo_ms': int((time.monotonic() - inicio) * 1000)}

    return llm
