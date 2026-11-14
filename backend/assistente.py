"""Assistente do campus: o chat que é a porta de entrada do app.

Cada pergunta é dividida e roteada entre os dois sistemas combinados com o mentor:
- grupo09 (este projeto): onde fica sala, laboratório, banheiro, prédio. Responde com os mapas internos.
- grupo04 (RUmo): Restaurante Universitário e fluxo de disciplinas, pela API POST /perguntar do RUmo.

As partes voltam separadas, cada uma com as próprias fontes: nenhum sistema responde pelo outro.
Com um LLM configurado (OpenRouter, modelos ":free"), ele divide a pergunta, entende o histórico e
redige a parte do mapa. Sem LLM, tudo funciona por regras, só com respostas mais secas.
"""
import asyncio
from datetime import datetime
import json
import logging
import math
import re
import time
import unicodedata
from zoneinfo import ZoneInfo

import httpx
from fastapi import FastAPI, Request
from pydantic import BaseModel, ConfigDict, Field

from .config import Settings

log = logging.getLogger('coleta.assistente')
FUSO = ZoneInfo('America/Sao_Paulo')
DIAS = ('segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado', 'domingo')
ROTULOS = {'grupo09': 'Mapa da FCTE', 'grupo04': 'RUmo · RU e disciplinas', 'assistente': 'Assistente'}
NAO_ENCONTREI = 'Não encontrei esse ambiente nos mapas internos.'


def normalizar(texto: str) -> str:
    base = unicodedata.normalize('NFKD', texto).encode('ascii', 'ignore').decode()
    return re.sub(r'\s+', ' ', base.lower()).strip()


def tokens(texto: str) -> list[str]:
    return re.findall(r'[a-z0-9]+', normalizar(texto))


# ---------------------------------------------------------------- roteamento por regras

RU = r'\b(ru|restaurante|refeic\w*|almoc\w*|jantar?|janta|cafe da manha|desjejum|cardapio\w*|comida|vegetarian\w*|vegan\w*|bandejao|prato\w*|gratuidade|refeitorio)\b'
FLUXO = (r'\b(disciplinas?|materias?|pre.?requisitos?|prerequisitos?|co.?requisitos?|fluxos?|fluxogramas?|semestres?|creditos?|'
         r'matricula\w*|ementas?|optativas?|obrigatorias?|tcc|estagio\w*|calendario|trancamento|curriculo|ppc|'
         r'cursar|reprova\w*|[a-z]{3}\d{4})\b')
MAPA = (r'\b(salas?|onde fica|onde e|onde tem|onde ficam|como chego|chegar|predios?|andar|terreo|superior|banheiros?|'
        r'sanitarios?|laboratorios?|lab|labs|escadas?|elevador\w*|rampas?|ued|uac|ldtea|quadra|containers?|auditorio|'
        r'secretaria|coordenacao|bebedouro|mapa|almoxarifado|copa|[a-z]{1,2}-\d{1,3})\b')
GATILHOS = r'(?:como|onde|qual|quais|quanto|quanta|quando|que horas|o que|posso|preciso|tem)'
CUMPRIMENTO = re.compile(r'^(oi|ola|bom dia|boa tarde|boa noite|e ai|opa|hey|obrigad[oa]|valeu|ajuda|help|o que voce faz)\b')


def grupos_do_texto(texto: str) -> list[str]:
    t = normalizar(texto)
    grupos = []
    if re.search(MAPA, t):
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
        if not grupos and not CUMPRIMENTO.match(normalizar(pergunta)):
            grupos = ['grupo09', 'grupo04']  # sem pista: os dois tentam, quem não souber diz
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
                             'X-Title': 'Assistente Campus FCTE'},
                    json={'model': s.chat_llm_model, 'messages': mensagens, 'temperature': 0, 'max_tokens': max_tokens})
        except httpx.HTTPError as exc:
            raise LLMError(f'LLM inacessível: {type(exc).__name__}') from None
        if r.status_code >= 400:
            raise LLMError(f'LLM respondeu {r.status_code}: {r.text[:200]}')
        try:
            return (r.json()['choices'][0]['message']['content'] or '').strip()
        except (ValueError, KeyError, IndexError, TypeError):
            raise LLMError('Resposta do LLM em formato inesperado.') from None


ROTEADOR = """Você é o roteador do assistente do campus FCTE/UnB (Gama). Há dois sistemas:
- "grupo09": localização dentro do campus: salas, laboratórios, banheiros, escadas, prédios (UED, UAC, LDTEA...), andares.
- "grupo04": Restaurante Universitário (preços, cardápio, horários, gratuidade) e disciplinas (pré-requisitos, fluxo, matrícula, calendário).
Leia o histórico e a última mensagem. Responda SOMENTE com um JSON, sem texto em volta:
{"grupo09": "<pergunta completa e autônoma só sobre localização, ou null>",
 "grupo04": "<pergunta completa e autônoma só sobre RU/disciplinas, ou null>",
 "conversa": "<resposta curta e simpática SÓ se for cumprimento, agradecimento ou pergunta sobre você; senão null>"}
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


async def rotear_com_llm(llm: LLM, pergunta: str, historico: list[dict]) -> tuple[dict[str, str], str | None]:
    conversa = '\n'.join(f"{'Estudante' if h['papel'] == 'usuario' else 'Assistente'}: {h['texto'][:600]}"
                         for h in historico[-6:])
    usuario = (f'Histórico:\n{conversa}\n\n' if conversa else '') + f'Última mensagem: {pergunta}'
    dados = _json_do_texto(await llm.completar([{'role': 'system', 'content': ROTEADOR},
                                                {'role': 'user', 'content': usuario}], 300))
    rotas = {g: str(dados[g]).strip()[:500] for g in ('grupo09', 'grupo04')
             if isinstance(dados.get(g), str) and dados[g].strip() and dados[g].strip().lower() != 'null'}
    conversa_txt = dados.get('conversa')
    conversa_txt = conversa_txt.strip()[:600] if isinstance(conversa_txt, str) and conversa_txt.strip().lower() not in ('', 'null') else None
    return rotas, conversa_txt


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
        return NAO_ENCONTREI + ' Tente o nome da sala como está na porta, ou o código (ex.: T-004).'
    if len(ambientes) == 1:
        a = ambientes[0]
        texto = f"**{a['nome']}** fica na {a['predio']}, {a['andar']} (código {a['id']}). [1]"
    else:
        linhas = [f"- **{a['nome']}**: {a['predio']}, {a['andar']} (código {a['id']}) [{i}]"
                  for i, a in enumerate(ambientes, 1)]
        extra = f' Mostrando {len(ambientes)} de {achado["total"]}.' if achado['total'] > len(ambientes) else ''
        texto = f'Encontrei {achado["total"]} ambientes.{extra}\n' + '\n'.join(linhas)
    if re.search(r'\b(como chego|chegar|caminho|rota)\b', normalizar(pergunta)):
        texto += '\n\nToque em **Ver no mapa** e depois em **Como chegar** para a rota a pé.'
    return texto


def fontes_mapa(achado: dict) -> list[dict]:
    if achado['predio']:
        p = achado['predio']['properties']
        return [{'n': 1, 'doc_id': f"planta-{p['id']}", 'titulo': f"Mapa interno · {p['nome']}",
                 'orgao': 'Grupo 09 · mapeamento da FCTE', 'pagina': None, 'url': link_mapa(p['id'])}]
    return [{'n': i, 'doc_id': f"planta-{a['predio_id']}", 'titulo': f"Mapa interno · {a['predio']} · {a['nome']}",
             'orgao': 'Grupo 09 · mapeamento da FCTE', 'pagina': None, 'url': link_mapa(a['predio_id'], a['id'])}
            for i, a in enumerate(achado['ambientes'], 1)]


REDATOR_MAPA = """Você é o assistente de localização do campus FCTE/UnB (Gama). Responda em português, em até 80 palavras,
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


async def perguntar_rumo(settings: Settings, pergunta: str, contexto: dict, transport=None) -> dict:
    base = {'grupo': 'grupo04', 'encontrou_base': False, 'fontes': []}
    if not settings.rumo_api_url.strip():
        return base | {'indisponivel': True,
                       'resposta': 'A parte de RU e disciplinas é do RUmo (Grupo 04), que não está ligado neste servidor. '
                                   'Configure RUMO_API_URL para ativá-la.'}
    try:
        token = settings.rumo_api_token.get_secret_value().strip()
        cabecalhos = {'Authorization': f'Bearer {token}'} if token else {}
        async with httpx.AsyncClient(transport=transport, timeout=settings.rumo_timeout_seconds) as cliente:
            r = await cliente.post(f"{settings.rumo_api_url.rstrip('/')}/perguntar", headers=cabecalhos,
                                   json={'pergunta': pergunta, 'contexto': contexto, 'max_trechos': 5})
        r.raise_for_status()
        dados = r.json()
        fontes = [f for f in dados.get('fontes') or [] if isinstance(f, dict)][:10]
        return {'grupo': 'grupo04', 'resposta': str(dados.get('resposta') or '').strip()[:4000],
                'encontrou_base': bool(dados.get('encontrou_base')),
                'fontes': [{k: f.get(k) for k in ('n', 'doc_id', 'titulo', 'orgao', 'pagina', 'url')} for f in fontes],
                'alertas': [str(v) for v in (dados.get('valores_sem_fonte') or [])][:10]}
    except (httpx.HTTPError, ValueError, AttributeError) as exc:
        log.warning('RUmo indisponível: %s', type(exc).__name__)
        return base | {'indisponivel': True,
                       'resposta': 'O RUmo (Grupo 04) não respondeu agora. Tente de novo em instantes; '
                                   'a parte do mapa continua funcionando.'}


# ---------------------------------------------------------------- rotas

class Mensagem(BaseModel):
    model_config = ConfigDict(extra='forbid')
    papel: str = Field(pattern=r'^(usuario|assistente)$')
    texto: str = Field(max_length=4000)


class ChatInput(BaseModel):
    model_config = ConfigDict(extra='forbid')
    mensagem: str = Field(min_length=1, max_length=1000)
    historico: list[Mensagem] = Field(default_factory=list, max_length=20)


class PerguntaInput(BaseModel):
    """Contrato comum entre os grupos (docs/visao/escopo-grupos.md do Grupo 04)."""
    model_config = ConfigDict(extra='ignore')
    pergunta: str = Field(min_length=1, max_length=1000)
    contexto: dict = Field(default_factory=dict)
    max_trechos: int = Field(default=5, ge=1, le=20)


APRESENTACAO = ('Oi! Sou o assistente do campus FCTE. Posso dizer **onde fica** uma sala, laboratório ou banheiro '
                '(mapa da FCTE, Grupo 09) e responder sobre o **RU** e as **disciplinas** (RUmo, Grupo 04). '
                'Pergunte, por exemplo: “Onde fica o Lab. de Hardware?” ou “Quanto custa o almoço no RU?”.')


def registrar(app: FastAPI, settings: Settings, plantas, throttle, transport=None):
    """`plantas()` devolve os documentos de todos os prédios (iniciais + editados)."""
    llm = LLM(settings, transport)

    async def parte_mapa(pergunta: str, max_trechos: int = 5, redigir: bool = True) -> dict:
        achado = buscar_no_mapa(pergunta, plantas(), max_trechos)
        texto = resposta_mapa_regras(pergunta, achado)
        if redigir and llm.ativo:
            texto = await redigir_mapa(llm, pergunta, achado, texto)
        acoes = ([{'rotulo': f"Ver {a['nome']} no mapa", 'url': link_mapa(a['predio_id'], a['id'])}
                  for a in achado['ambientes'][:3]]
                 or ([{'rotulo': f"Abrir o mapa da {achado['predio']['properties']['nome']}",
                       'url': link_mapa(achado['predio']['properties']['id'])}] if achado['predio'] else []))
        return {'grupo': 'grupo09', 'resposta': texto, 'encontrou_base': bool(achado['ambientes'] or achado['predio']),
                'fontes': fontes_mapa(achado), 'acoes': acoes}

    @app.get('/api/chat/estado')
    def estado_chat():
        return {'llm': llm.ativo, 'modelo': settings.chat_llm_model if llm.ativo else None,
                'rumo': bool(settings.rumo_api_url.strip())}

    @app.post('/api/chat')
    async def chat(request: Request, entrada: ChatInput):
        throttle(request, 'chat')
        inicio = time.monotonic()
        historico = [h.model_dump() for h in entrada.historico]
        roteamento, conversa = 'regras', None
        rotas = rotear_por_regras(entrada.mensagem)
        if llm.ativo:
            try:
                rotas_llm, conversa = await rotear_com_llm(llm, entrada.mensagem, historico)
                if rotas_llm or conversa:
                    rotas, roteamento = rotas_llm, 'llm'
            except LLMError as exc:
                log.info('Roteador por regras (LLM falhou): %s', exc)
        if not rotas:
            return {'partes': [{'grupo': 'assistente', 'rotulo': ROTULOS['assistente'],
                                'resposta': conversa or APRESENTACAO, 'encontrou_base': True, 'fontes': [], 'acoes': []}],
                    'roteamento': roteamento, 'llm': llm.ativo, 'tempo_ms': int((time.monotonic() - inicio) * 1000)}

        contexto = contexto_padrao()
        tarefas = {}
        if 'grupo09' in rotas:
            tarefas['grupo09'] = parte_mapa(rotas['grupo09'])
        if 'grupo04' in rotas:
            tarefas['grupo04'] = perguntar_rumo(settings, rotas['grupo04'], contexto, transport)
        resultados = await asyncio.gather(*tarefas.values())
        partes = []
        for grupo, parte in zip(tarefas, resultados):
            parte = {'acoes': [], 'alertas': []} | parte
            partes.append(parte | {'rotulo': ROTULOS[grupo], 'pergunta': rotas[grupo]})
        if len(partes) > 1 and any(p['encontrou_base'] for p in partes):
            if roteamento == 'regras':
                # Pergunta sem pista foi aos dois só como palpite: some a parte que não achou nada.
                partes = [p for p in partes if p['encontrou_base'] or p['grupo'] in grupos_do_texto(p['pergunta'])]
            partes.sort(key=lambda p: not p['encontrou_base'])
        return {'partes': partes, 'roteamento': roteamento, 'llm': llm.ativo,
                'tempo_ms': int((time.monotonic() - inicio) * 1000)}

    @app.post('/perguntar')
    async def perguntar(request: Request, entrada: PerguntaInput):
        """Contrato do Grupo 09 para orquestradores externos (OpenClaw, portal comum)."""
        throttle(request, 'chat')
        inicio = time.monotonic()
        parte = await parte_mapa(entrada.pergunta, min(entrada.max_trechos, 10))
        return {'grupo': 'grupo09', 'resposta': parte['resposta'], 'encontrou_base': parte['encontrou_base'],
                'fontes': parte['fontes'], 'tempo_ms': int((time.monotonic() - inicio) * 1000)}

    return llm
