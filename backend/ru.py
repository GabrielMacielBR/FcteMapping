"""Cardápio do RU da FCTE para a tela /ru (prato visto de cima).

O cardápio vem do RUmo (Grupo 04) pelo GET /cardapio: o JSON que o RUmo lê do PDF semanal da DRU,
já separado por compartimento, com trilha (padrão, ovolacto, vegana) e alergênicos. Responde em
menos de 1 s e não passa por LLM. Só se o RUmo não tiver essa rota a tela cai no POST /perguntar
do chat, lendo o texto como lista "- Categoria: item [n]". Nada é inventado: sem itens, a tela
mostra o texto e as fontes.

Reserva: config/ru_cardapio.json, preenchido à mão a partir do cardápio oficial, só entra quando
o RUmo não traz o dia. Horários das refeições: config/ru.json (ru.unb.br/unidades).

A refeição exibida é a que está aberta agora ou a próxima (hora de Brasília).
"""
import asyncio
from datetime import date, datetime, time as Hora, timedelta
import json
import logging
from pathlib import Path
import re
import time
import unicodedata
from zoneinfo import ZoneInfo

from fastapi import FastAPI, HTTPException, Query, Request
from pydantic import BaseModel, Field, ValidationError, field_validator

from .config import Settings
from .consultas_rag import cardapio_estruturado_rumo, perguntar_rumo

log = logging.getLogger('coleta.ru')
FUSO = ZoneInfo('America/Sao_Paulo')
DIAS = ('segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado', 'domingo')
# Janela de datas aceita: não deixa a cache crescer com datas arbitrárias.
DIAS_ANTES, DIAS_DEPOIS = 7, 14
MAX_CACHE = 64
CACHE_FALHA_S = 120

# Setores do prato. A ordem é a da legenda.
CATEGORIAS = {
    'principal': 'Prato principal', 'vegetariano': 'Opção vegetariana', 'guarnicao': 'Guarnição', 'legume': 'Legume',
    'arroz': 'Arroz', 'feijao': 'Feijão', 'salada': 'Salada', 'molho': 'Molho da salada',
    'sobremesa': 'Sobremesa', 'bebida': 'Bebida', 'pao': 'Pão', 'complemento': 'Complemento',
    'fruta': 'Fruta', 'outros': 'Outros',
}
DO_DESJEJUM = ('bebida', 'pao', 'complemento', 'fruta')
DAS_REFEICOES = ('principal', 'vegetariano', 'guarnicao', 'legume', 'arroz', 'feijao', 'salada', 'molho', 'sobremesa', 'bebida')

# Rótulo escrito pelo RUmo (ou pelo cardápio da DRU) -> setor.
ROTULOS = [
    (r'^(prato principal|principal|proteina|carne|prato proteico)', 'principal'),
    (r'(vegetarian|vegan|ovolacto|estrito)', 'vegetariano'),
    (r'^guarni', 'guarnicao'), (r'^(legume|verdura|hortalica)', 'legume'),
    (r'^acompanhamento', 'acompanhamento'),
    (r'^arroz', 'arroz'), (r'^feij', 'feijao'),
    (r'^molho', 'molho'), (r'^salada', 'salada'),
    (r'^sobremesa', 'sobremesa'), (r'^(bebida|refresco|suco)', 'bebida'),
    (r'^(pao|paes)', 'pao'), (r'^complemento', 'complemento'), (r'^fruta', 'fruta'),
]
# Item sem rótulo (ou dentro de "Acompanhamentos"): pela palavra.
PALAVRAS = [
    (r'\barroz\b', 'arroz'), (r'\bfeij', 'feijao'),
    (r'\b(suco|refresco|cafe|leite|cha|achocolatado|bebida)\b', 'bebida'),
    (r'\b(pao|paes|bisnaguinha|torrada|cuscuz|tapioca)\b', 'pao'),
    (r'\b(alface|tomate|pepino|repolho|cenoura ralada|beterraba|acelga|rucula|agriao|salada)\b', 'salada'),
    (r'\b(vinagrete|molho)\b', 'molho'),
    (r'\b(pudim|doce|bolo|gelatina|mousse|sobremesa|paçoca|pacoca|cocada)\b', 'sobremesa'),
    (r'\b(frango|carne|bife|peixe|file|isca|almondega|linguica|lombo|suino|bovin|costela|strogonoff|estrogonofe|picadinho|ovo)\b', 'principal'),
    (r'\b(soja|tofu|grao de bico|lentilha|vegetarian|vegan|proteina vegetal)\b', 'vegetariano'),
    (r'\b(banana|maca|laranja|mamao|melancia|melao|abacaxi|tangerina|uva|goiaba|pera|fruta)\b', 'fruta'),
    (r'\b(queijo|manteiga|margarina|requeijao|presunto|geleia|mortadela)\b', 'complemento'),
    (r'\b(batata|pure|macarrao|farofa|polenta|mandioca|aipim|quibebe|milho|creme de)\b', 'guarnicao'),
    (r'\b(legumes?|abobrinha|abobora|chuchu|brocolis|couve|vagem|berinjela|jilo|quiabo|seleta|cenoura)\b', 'legume'),
]
# Alérgenos e restrições que a DRU marca no cardápio.
ETIQUETAS = [
    (r'\bvegan|estrito\b', 'vegano'), (r'\bgluten\b', 'glúten'), (r'\b(leite|lactose)\b', 'leite'),
    (r'\bovos?\b', 'ovo'), (r'\bsoja\b', 'soja'), (r'\bpimenta\b', 'pimenta'), (r'\bcogumelo', 'cogumelo'),
    (r'\bmel\b', 'mel'), (r'\b(oleaginos|castanha|amendoim|nozes)', 'oleaginosas'),
    (r'\b(suin|porco|bacon|lombo|linguica)', 'carne suína'), (r'\b(camarao|frutos do mar|marisco)', 'frutos do mar'),
]


def normalizar(texto: str) -> str:
    base = unicodedata.normalize('NFKD', texto).encode('ascii', 'ignore').decode()
    return re.sub(r'\s+', ' ', base.lower()).strip()


def categoria_por_palavra(nome: str, desjejum: bool = False) -> str:
    t = normalizar(nome)
    for padrao, categoria in PALAVRAS:
        if re.search(padrao, t):
            # "Ovo mexido" no café é complemento; "leite" no almoço, quase sempre ingrediente.
            if desjejum and categoria in ('principal', 'vegetariano', 'guarnicao'):
                return 'complemento'
            return categoria
    return 'complemento' if desjejum else 'outros'


# Guarnição que é só verdura cozida (abobrinha, brócolis, seleta) vai para o setor Legume do prato.
LEGUME = r'\b(legumes?|abobrinha|chuchu|brocolis|couve|vagem|berinjela|jilo|quiabo|seleta|cenoura|abobora)\b'


def refinar(categoria: str, nome: str) -> str:
    t = normalizar(nome)
    if categoria == 'guarnicao' and re.search(LEGUME, t) and not re.search(r'\b(pure|creme|farofa|suflê|sufle|macarrao|batata)\b', t):
        return 'legume'
    return categoria


def etiquetas(nome: str, categoria: str) -> list[str]:
    t = normalizar(nome)
    achadas = [rotulo for padrao, rotulo in ETIQUETAS if re.search(padrao, t)]
    if categoria == 'vegetariano' and 'vegano' not in achadas:
        achadas.insert(0, 'vegetariano')
    return list(dict.fromkeys(achadas))


def ler_cardapio(texto: str, refeicao: str) -> list[dict]:
    """Itens do texto do RUmo. Só linhas de lista ou "Rótulo: itens" contam; prosa fica de fora.

    Cada item guarda as citações [n] da linha, para a tela ligar o setor do prato à fonte.
    """
    desjejum = refeicao == 'desjejum'
    itens: list[dict] = []
    for linha in str(texto or '').splitlines():
        lista = re.match(r'^\s*(?:[-•*]|\d+[.)])\s+(.*)$', linha)
        corpo = (lista.group(1) if lista else linha).strip()
        corpo = re.sub(r'\*\*|__', '', corpo).strip()
        citacoes = sorted({int(n) for n in re.findall(r'\[(\d{1,2})\]', corpo)})
        corpo = re.sub(r'\s*\[\d{1,2}\]', '', corpo).strip(' .;')
        rotulado = re.match(r'^([A-Za-zÀ-ÿ /()-]{3,40}?)\s*[:–—]\s*(.+)$', corpo)
        if not lista and not rotulado:
            continue  # frase de introdução ou de aviso
        rotulo = categoria_rotulo = None
        valor = corpo
        if rotulado:
            achado = next((c for p, c in ROTULOS if re.search(p, normalizar(rotulado.group(1)))), None)
            if achado:
                rotulo, categoria_rotulo, valor = rotulado.group(1).strip(), achado, rotulado.group(2).strip()
            elif not lista or categoria_por_palavra(corpo, desjejum) in ('outros', 'complemento'):
                continue  # "Horário: 11h às 14h30" e "Preço: R$ 5,20" não são comida
        if not valor or re.search(r'\b(nao (ha|encontrei|consta)|sem cardapio|indisponivel|fechado)\b', normalizar(valor)):
            continue
        # "Acompanhamentos: arroz branco, arroz integral e feijão" vira um item por parte.
        if categoria_rotulo == 'acompanhamento' or (categoria_rotulo is None and re.search(r'\barroz\b.*\bfeij|\bfeij.*\barroz\b', normalizar(valor))):
            pedacos = [p.strip() for p in re.split(r',|;|\s+e\s+(?=[a-zà-ÿ])', valor) if p.strip()]
        else:
            pedacos = [valor]
        for pedaco in pedacos:
            nome = pedaco[:1].upper() + pedaco[1:]
            categoria = categoria_rotulo if categoria_rotulo not in (None, 'acompanhamento') else categoria_por_palavra(pedaco, desjejum)
            categoria = refinar(categoria, pedaco)
            if len(nome) > 120:
                nome = nome[:117].rstrip() + '…'
            itens.append({'categoria': categoria, 'nome': nome, 'tags': etiquetas(pedaco, categoria),
                          'fontes': citacoes, **({'rotulo': rotulo} if rotulo else {})})
    # Mesmo item repetido (o RUmo às vezes resume no fim): fica o primeiro.
    vistos, unicos = set(), []
    for item in itens:
        chave = (item['categoria'], normalizar(item['nome']))
        if chave not in vistos:
            vistos.add(chave)
            unicos.append(item)
    return unicos[:24]


# ---------------------------------------------------------------- horários

class Refeicao(BaseModel):
    id: str = Field(pattern=r'^(desjejum|almoco|jantar)$')
    nome: str
    inicio: Hora
    fim: Hora
    dias: list[int] = Field(default_factory=lambda: [0, 1, 2, 3, 4])

    @field_validator('dias')
    @classmethod
    def dias_validos(cls, v):
        if not all(0 <= d <= 6 for d in v):
            raise ValueError('dias vão de 0 (segunda) a 6 (domingo)')
        return v


class Unidade(BaseModel):
    unidade: str = 'RU'
    titulo: str = 'Restaurante Universitário'
    predio: str = 'ru'
    refeicoes: list[Refeicao]
    aviso: str = ''
    fontes: list[dict] = Field(default_factory=list)


def carregar_unidade(caminho: Path) -> Unidade:
    try:
        return Unidade.model_validate(json.loads(caminho.read_text(encoding='utf-8')))
    except (OSError, ValueError, ValidationError) as exc:
        log.warning('config do RU inválida (%s): usando os horários padrão da DRU.', exc)
        return Unidade(refeicoes=[Refeicao(id='desjejum', nome='Café da manhã', inicio=Hora(7), fim=Hora(9, 30)),
                                  Refeicao(id='almoco', nome='Almoço', inicio=Hora(11), fim=Hora(14, 30)),
                                  Refeicao(id='jantar', nome='Jantar', inicio=Hora(17), fim=Hora(19, 30))])


def hm(h: Hora) -> str:
    return h.strftime('%H:%M')


def minutos_texto(minutos: int) -> str:
    if minutos < 60:
        return f'{minutos} min'
    h, m = divmod(minutos, 60)
    return f'{h} h' + (f' {m:02d}' if m else '')


def refeicao_da_vez(agora: datetime, refeicoes: list[Refeicao]) -> tuple[date, Refeicao, dict]:
    """Refeição aberta agora; senão a próxima (hoje ou nos próximos dias de funcionamento)."""
    for dias in range(8):
        dia = agora.date() + timedelta(days=dias)
        for r in sorted(refeicoes, key=lambda r: r.inicio):
            if dia.weekday() not in r.dias:
                continue
            inicio = datetime.combine(dia, r.inicio, FUSO)
            fim = datetime.combine(dia, r.fim, FUSO)
            if agora < fim:
                return dia, r, situacao(agora, dia, r)
    r = refeicoes[0]
    return agora.date(), r, situacao(agora, agora.date(), r)


def situacao(agora: datetime, dia: date, r: Refeicao) -> dict:
    inicio, fim = datetime.combine(dia, r.inicio, FUSO), datetime.combine(dia, r.fim, FUSO)
    if dia.weekday() not in r.dias:
        return {'estado': 'sem_servico', 'texto': f'Sem {r.nome.lower()} neste dia', 'minutos': None}
    if inicio <= agora < fim:
        falta = int((fim - agora).total_seconds() // 60)
        return {'estado': 'aberto', 'minutos': falta,
                'texto': f'Aberto agora · fecha às {hm(r.fim)}' + (f' (em {minutos_texto(falta)})' if falta <= 45 else '')}
    if agora < inicio:
        falta = int((inicio - agora).total_seconds() // 60) + 1
        quando = 'hoje' if dia == agora.date() else 'amanhã' if dia == agora.date() + timedelta(days=1) else DIAS[dia.weekday()]
        texto = f'Abre em {minutos_texto(falta)} · {hm(r.inicio)} às {hm(r.fim)}' if falta <= 180 else f'Abre {quando} às {hm(r.inicio)}'
        return {'estado': 'antes', 'minutos': falta, 'texto': texto}
    return {'estado': 'encerrado', 'minutos': None, 'texto': f'Encerrado · foi das {hm(r.inicio)} às {hm(r.fim)}'}


# ---------------------------------------------------------------- reserva manual

def carregar_reserva(caminho: Path) -> dict[tuple[str, str], dict]:
    try:
        dados = json.loads(caminho.read_text(encoding='utf-8'))
    except (OSError, ValueError):
        return {}
    reserva = {}
    for c in dados.get('cardapios') or []:
        try:
            chave = (date.fromisoformat(str(c['data'])).isoformat(), str(c['refeicao']))
            itens = [{'categoria': refinar(i['categoria'], i['nome']) if i.get('categoria') in CATEGORIAS else categoria_por_palavra(i['nome'], chave[1] == 'desjejum'),
                      'nome': str(i['nome'])[:120], 'tags': [str(t)[:30] for t in (i.get('tags') or [])][:8], 'fontes': [1]}
                     for i in c.get('itens') or [] if str(i.get('nome', '')).strip()]
        except (KeyError, TypeError, ValueError):
            log.warning('ru_cardapio.json: entrada ignorada (%s)', c.get('data') if isinstance(c, dict) else c)
            continue
        fonte = c.get('fonte') or {}
        reserva[chave] = {'itens': itens, 'fontes': [{'n': 1, 'doc_id': f'ru-manual-{chave[0]}', 'titulo': fonte.get('titulo') or 'Cardápio do RU Gama',
                                                     'orgao': fonte.get('orgao') or 'DRU/DAC · UnB', 'pagina': None,
                                                     'url': fonte.get('url') or 'https://ru.unb.br/cardapio-refeitorio/'}]}
    return reserva


# ---------------------------------------------------------------- cardápio de demonstração
# Para apresentar a tela sem o RUmo no ar: /ru?exemplo=1 (sempre) ou, com RU_SIMULAR_SEM_RUMO=true,
# sempre que o RUmo não responder. A tela não mostra aviso; a API marca origem "simulado".
# Pratos típicos do bandejão, sorteados por data e refeição (o mesmo dia sai sempre igual).

def _i(categoria, nome, *tags):
    return {'categoria': categoria, 'nome': nome, 'tags': list(tags), 'fontes': []}


SIMULADOS = {
    'desjejum': [
        [_i('bebida', 'Café com leite', 'leite'), _i('pao', 'Pão francês', 'glúten'), _i('complemento', 'Manteiga', 'leite'), _i('fruta', 'Banana prata')],
        [_i('bebida', 'Achocolatado', 'leite'), _i('pao', 'Pão de forma integral', 'glúten'), _i('complemento', 'Queijo minas', 'leite'), _i('fruta', 'Mamão')],
        [_i('bebida', 'Café preto'), _i('pao', 'Cuscuz de milho'), _i('complemento', 'Ovo mexido', 'ovo'), _i('fruta', 'Melancia')],
        [_i('bebida', 'Chá mate'), _i('pao', 'Pão francês', 'glúten'), _i('complemento', 'Presunto e queijo', 'leite'), _i('fruta', 'Laranja')],
    ],
    'almoco': [
        [_i('salada', 'Alface, tomate e cenoura ralada'), _i('molho', 'Vinagrete'), _i('principal', 'Frango grelhado'),
         _i('vegetariano', 'Grão de bico ao molho', 'vegano'), _i('guarnicao', 'Macarrão ao alho e óleo', 'glúten'), _i('legume', 'Abobrinha refogada'),
         _i('arroz', 'Arroz branco'), _i('arroz', 'Arroz integral'), _i('feijao', 'Feijão carioca'),
         _i('sobremesa', 'Laranja'), _i('bebida', 'Suco de maracujá')],
        [_i('salada', 'Repolho roxo e pepino'), _i('principal', 'Carne assada ao molho'), _i('vegetariano', 'Proteína de soja acebolada', 'vegetariano', 'soja'),
         _i('guarnicao', 'Purê de batata', 'leite'), _i('legume', 'Cenoura e vagem no vapor'), _i('arroz', 'Arroz branco'), _i('feijao', 'Feijão preto'),
         _i('sobremesa', 'Gelatina de morango'), _i('bebida', 'Suco de acerola')],
        [_i('salada', 'Alface americana e beterraba'), _i('molho', 'Molho de mostarda e mel', 'mel'), _i('principal', 'Peixe empanado', 'glúten'),
         _i('vegetariano', 'Lentilha refogada', 'vegano'), _i('guarnicao', 'Farofa de cenoura'), _i('legume', 'Brócolis cozido'), _i('arroz', 'Arroz branco'),
         _i('arroz', 'Arroz integral'), _i('feijao', 'Feijão carioca'), _i('sobremesa', 'Banana'), _i('bebida', 'Suco de goiaba')],
        [_i('salada', 'Acelga, tomate e pepino'), _i('principal', 'Isca de frango acebolada'), _i('vegetariano', 'Tofu grelhado', 'vegano', 'soja'),
         _i('guarnicao', 'Batata sauté'), _i('legume', 'Legumes refogados'), _i('arroz', 'Arroz branco'), _i('feijao', 'Feijão preto'),
         _i('sobremesa', 'Doce de leite', 'leite'), _i('bebida', 'Suco de laranja')],
    ],
    'jantar': [
        [_i('salada', 'Repolho e cenoura'), _i('principal', 'Strogonoff de carne', 'leite'), _i('vegetariano', 'Strogonoff de grão de bico', 'vegetariano', 'leite'),
         _i('guarnicao', 'Batata palha'), _i('legume', 'Seleta de legumes'), _i('arroz', 'Arroz branco'), _i('feijao', 'Feijão carioca'),
         _i('sobremesa', 'Pudim de leite', 'leite', 'ovo'), _i('bebida', 'Suco de uva')],
        [_i('salada', 'Alface e tomate'), _i('principal', 'Almôndegas ao sugo', 'glúten'), _i('vegetariano', 'Omelete de legumes', 'vegetariano', 'ovo'),
         _i('guarnicao', 'Macarrão ao sugo', 'glúten'), _i('legume', 'Chuchu refogado'), _i('arroz', 'Arroz branco'), _i('feijao', 'Feijão preto'),
         _i('sobremesa', 'Maçã'), _i('bebida', 'Suco de limão')],
        [_i('salada', 'Rúcula e tomate'), _i('principal', 'Coxa e sobrecoxa assada'), _i('vegetariano', 'Quibe de abóbora', 'vegano', 'glúten'),
         _i('guarnicao', 'Polenta frita'), _i('legume', 'Couve refogada'), _i('arroz', 'Arroz integral'), _i('feijao', 'Feijão carioca'),
         _i('sobremesa', 'Mousse de maracujá', 'leite'), _i('bebida', 'Suco de caju')],
    ],
}


# ---------------------------------------------------------------- cardápio estruturado do RUmo

REFEICAO_RUMO = {'desjejum': 'cafe', 'almoco': 'almoco', 'jantar': 'jantar'}
# Compartimento do JSON do RUmo -> setor do prato. Sopa e torrada (jantar) vão para "Outros".
SLOT_SETOR = {'panificacao': 'pao', 'gordura': 'complemento', 'complemento': 'complemento', 'bebida': 'bebida',
              'fruta': 'fruta', 'salada': 'salada', 'molho': 'molho', 'guarnicao': 'guarnicao', 'arroz': 'arroz',
              'feijao': 'feijao', 'sobremesa': 'sobremesa'}
ALERGENICO_ETIQUETA = {'gluten': 'glúten', 'leite': 'leite', 'ovo': 'ovo', 'soja': 'soja', 'pimenta': 'pimenta',
                       'cogumelo': 'cogumelo', 'mel': 'mel', 'amendoim': 'oleaginosas', 'oleaginosa': 'oleaginosas',
                       'suino': 'carne suína'}


def itens_estruturados(resposta: dict, refeicao: str) -> tuple[list[dict], list[dict]]:
    """Itens da tela a partir do GET /cardapio do RUmo, sem ler texto livre.

    O prato principal vira "principal" na trilha padrão e "vegetariano" nas trilhas ovolacto e
    vegana. Os alergênicos do JSON viram etiquetas. Todos os itens citam a fonte [1], o PDF da DRU.
    """
    alvo = REFEICAO_RUMO[refeicao]
    cardapios = [c for c in (resposta.get('dados') or {}).get('cardapios') or [] if c.get('refeicao') == alvo]
    if not cardapios:
        return [], []
    cardapio = cardapios[0]
    itens: list[dict] = []
    chunks = set()
    for comp in cardapio.get('compartimentos') or []:
        slot = comp.get('slot')
        for op in comp.get('opcoes') or []:
            nome = str(op.get('nome') or '').strip()
            if not nome:
                continue
            chunks.add((op.get('fonte') or {}).get('chunk_id'))
            trilha = op.get('trilha')
            if slot == 'principal':
                categoria = 'vegetariano' if trilha in ('ovolacto', 'vegano') else 'principal'
            else:
                categoria = refinar(SLOT_SETOR.get(slot, 'outros'), nome)
            tags = (['vegano'] if trilha == 'vegano' else ['vegetariano'] if trilha == 'ovolacto' and slot == 'principal' else [])
            tags += [ALERGENICO_ETIQUETA[a] for a in op.get('alergenicos') or [] if a in ALERGENICO_ETIQUETA]
            tags += etiquetas(nome, categoria)
            item = {'categoria': categoria, 'nome': (nome[:1].upper() + nome[1:])[:120], 'tags': list(dict.fromkeys(tags))[:8],
                    'fontes': [1]}
            if categoria == 'outros' and comp.get('titulo'):
                item['rotulo'] = str(comp['titulo'])[:40]
            itens.append(item)
    fonte = next((f for f in resposta.get('fontes') or [] if f.get('chunk_id') in chunks), None)
    fontes = [{'n': 1, **{k: fonte.get(k) for k in ('doc_id', 'titulo', 'orgao', 'pagina', 'url')}}] if fonte else []
    return itens[:24], fontes


def cardapio_simulado(dia: date, refeicao: str) -> list[dict]:
    opcoes = SIMULADOS.get(refeicao) or []
    if not opcoes:
        return []
    escolha = (dia.toordinal() * 7 + sum(map(ord, refeicao))) % len(opcoes)
    return [dict(i, tags=list(i['tags'])) for i in opcoes[escolha]]


# ---------------------------------------------------------------- rotas

def pergunta_ao_rumo(dia: date, r: Refeicao) -> str:
    cats = 'Bebida, Pão, Complemento, Fruta' if r.id == 'desjejum' else \
        'Prato principal, Opção vegetariana, Guarnição, Legume, Acompanhamentos, Salada, Molho, Sobremesa, Refresco'
    return (f'Qual é o cardápio do {r.nome.lower()} do RU do campus Gama (FCTE) em {DIAS[dia.weekday()]}, '
            f'{dia.strftime("%d/%m/%Y")}? Responda só com a lista, um item por linha, no formato '
            f'"- Categoria: item [n]", usando as categorias {cats}. Marque alérgenos entre parênteses.')


def quando_da_pergunta(texto: str, agora: datetime) -> tuple[date, str | None]:
    """Dia e refeição citados numa pergunta do chat ("o que tem no jantar de amanhã?")."""
    t = normalizar(texto)
    dia = agora.date()
    if re.search(r'\bdepois de amanha\b', t):
        dia += timedelta(days=2)
    elif re.search(r'\bamanha\b', t):
        dia += timedelta(days=1)
    elif re.search(r'\bontem\b', t):
        dia -= timedelta(days=1)
    else:
        for i, nome in enumerate(DIAS):
            if re.search(rf'\b{normalizar(nome.split("-")[0])}\b', t):
                dia += timedelta(days=(i - dia.weekday()) % 7)
                break
    refeicao = ('desjejum' if re.search(r'\b(cafe da manha|desjejum|cafe)\b', t)
                else 'jantar' if re.search(r'\b(jantar?|janta)\b', t)
                else 'almoco' if re.search(r'\balmoc', t) else None)
    return dia, refeicao


def registrar(app: FastAPI, settings: Settings, throttle, transport=None):
    unidade = carregar_unidade(settings.ru_config_path)
    por_id = {r.id: r for r in unidade.refeicoes}
    cache: dict[tuple[str, str], tuple[float, dict]] = {}
    travas: dict[tuple[str, str], asyncio.Lock] = {}

    async def cardapio_de(request: Request, dia: date, r: Refeicao) -> dict:
        chave = (dia.isoformat(), r.id)
        guardado = cache.get(chave)
        if guardado and guardado[0] > time.monotonic():
            return guardado[1] | {'cache': True}
        trava = travas.setdefault(chave, asyncio.Lock())
        async with trava:  # duas telas abrindo juntas fazem uma consulta só
            guardado = cache.get(chave)
            if guardado and guardado[0] > time.monotonic():
                return guardado[1] | {'cache': True}
            throttle(request, 'ru')  # só a consulta de verdade conta no limite
            resultado = await consultar(dia, r)
            ttl = settings.ru_cache_minutes * 60 if resultado['itens'] and resultado['origem'] != 'simulado' else CACHE_FALHA_S
            if len(cache) >= MAX_CACHE:
                for velho in sorted(cache, key=lambda k: cache[k][0])[:MAX_CACHE // 4]:
                    cache.pop(velho, None)
            cache[chave] = (time.monotonic() + ttl, resultado)
            travas.pop(chave, None)
            return resultado

    async def consultar(dia: date, r: Refeicao) -> dict:
        agora = datetime.now(FUSO).isoformat(timespec='seconds')
        estruturado = await cardapio_estruturado_rumo(settings, dia.isoformat(), REFEICAO_RUMO[r.id], transport)
        if estruturado is not None:
            itens, fontes = itens_estruturados(estruturado, r.id)
            base = {'texto': '' if itens else (estruturado.get('motivo_recusa') or estruturado.get('texto_base') or ''),
                    'fontes': fontes, 'alertas': [], 'encontrou_base': bool(itens), 'indisponivel': False,
                    'request_id': None, 'atualizado_em': agora}
            if itens:
                return base | {'origem': 'rumo', 'itens': itens}
        else:
            # RUmo sem a rota /cardapio (versão antiga): pergunta em texto e lê a lista.
            contexto = {'campus': 'gama', 'data': dia.isoformat(), 'dia_semana': DIAS[dia.weekday()]}
            parte = await perguntar_rumo(settings, pergunta_ao_rumo(dia, r), contexto, transport)
            itens = ler_cardapio(parte.get('resposta', ''), r.id) if parte.get('encontrou_base') else []
            base = {'texto': parte.get('resposta', ''), 'fontes': parte.get('fontes', []), 'alertas': parte.get('alertas', []),
                    'encontrou_base': bool(parte.get('encontrou_base')), 'indisponivel': bool(parte.get('indisponivel')),
                    'request_id': parte.get('request_id'), 'atualizado_em': agora}
            if itens:
                return base | {'origem': 'rumo', 'itens': itens}
        reserva = carregar_reserva(settings.ru_cardapio_path).get((dia.isoformat(), r.id))
        if reserva and reserva['itens']:
            aviso = 'O RUmo está fora do ar; este é o cardápio copiado do site da DRU.' if base['indisponivel'] \
                else 'O RUmo não trouxe este cardápio; este é o copiado do site da DRU.'
            return base | {'origem': 'manual', 'itens': reserva['itens'], 'fontes': reserva['fontes'], 'aviso': aviso}
        if base['indisponivel'] and settings.ru_simular_sem_rumo:
            return base | simulado(dia, r)
        return base | {'origem': 'rumo' if base['encontrou_base'] else 'nenhuma', 'itens': []}

    def simulado(dia: date, r: Refeicao) -> dict:
        # Sem aviso na tela (pedido da equipe); só a origem na API diz que é demonstração.
        return {'origem': 'simulado', 'itens': cardapio_simulado(dia, r.id), 'fontes': [], 'alertas': [],
                'indisponivel': False, 'texto': ''}


    async def prato_do_chat(request: Request, pergunta: str) -> dict | None:
        """Prato para o chat do Milton desenhar: mesma consulta (e cache) da tela /ru."""
        agora = datetime.now(FUSO)
        dia, ref = quando_da_pergunta(pergunta, agora)
        hoje = agora.date()
        if not (hoje - timedelta(days=DIAS_ANTES) <= dia <= hoje + timedelta(days=DIAS_DEPOIS)):
            return None
        if ref and ref in por_id:
            r = por_id[ref]
        elif dia == hoje:
            dia, r, _ = refeicao_da_vez(agora, unidade.refeicoes)
        else:
            r = por_id.get('almoco') or unidade.refeicoes[0]
        if dia.weekday() not in r.dias:
            return None
        resultado = await cardapio_de(request, dia, r)
        if not resultado.get('itens'):
            return None
        return {'data': dia.isoformat(), 'dia_semana': DIAS[dia.weekday()],
                'refeicao': {'id': r.id, 'nome': r.nome, 'inicio': hm(r.inicio), 'fim': hm(r.fim)},
                'itens': resultado['itens'], 'origem': resultado['origem'],
                'url': f'/ru?data={dia.isoformat()}&refeicao={r.id}'}

    # O chat (assistente.py) é registrado antes: ele acha esta função em app.state na hora da pergunta.
    app.state.ru_prato = prato_do_chat

    @app.get('/api/ru/cardapio')
    async def cardapio(request: Request,
                       data: date | None = Query(default=None, description='Dia (AAAA-MM-DD). Padrão: o da refeição da vez.'),
                       refeicao: str | None = Query(default=None, pattern=r'^(desjejum|almoco|jantar)$'),
                       hora: str | None = Query(default=None, pattern=r'^([01]\d|2[0-3]):[0-5]\d$',
                                                description='Hora simulada (HH:MM), para testar a refeição da vez.'),
                       simular: bool = Query(default=False, description='Cardápio de demonstração, sem consultar o RUmo.')):
        agora = datetime.now(FUSO)
        if hora:
            agora = datetime.combine(data or agora.date(), Hora.fromisoformat(hora), FUSO)
        hoje = datetime.now(FUSO).date()
        if data and not (hoje - timedelta(days=DIAS_ANTES) <= data <= hoje + timedelta(days=DIAS_DEPOIS)):
            raise HTTPException(422, f'Escolha um dia entre {DIAS_ANTES} dias atrás e {DIAS_DEPOIS} dias à frente.')
        if refeicao and refeicao not in por_id:
            raise HTTPException(404, 'Esta refeição não é servida nesta unidade.')
        if refeicao:
            dia, r = (data or agora.date()), por_id[refeicao]
            estado = situacao(agora, dia, r)
        elif data and not hora:
            dia, r, estado = refeicao_da_vez(max(agora, datetime.combine(data, Hora(0), FUSO)), unidade.refeicoes)
            if dia != data:  # dia sem serviço: mostra o primeiro horário do dia pedido
                dia, r = data, sorted(unidade.refeicoes, key=lambda x: x.inicio)[0]
                estado = situacao(agora, dia, r)
        else:
            dia, r, estado = refeicao_da_vez(agora, unidade.refeicoes)
        return {
            'unidade': unidade.unidade, 'titulo': unidade.titulo, 'predio': unidade.predio,
            'agora': agora.isoformat(timespec='minutes'), 'simulado': bool(hora),
            'data': dia.isoformat(), 'dia_semana': DIAS[dia.weekday()],
            'refeicao': {'id': r.id, 'nome': r.nome, 'inicio': hm(r.inicio), 'fim': hm(r.fim)},
            'situacao': estado,
            'refeicoes': [{'id': x.id, 'nome': x.nome, 'inicio': hm(x.inicio), 'fim': hm(x.fim),
                           'servida': dia.weekday() in x.dias} for x in sorted(unidade.refeicoes, key=lambda x: x.inicio)],
            'categorias': CATEGORIAS,
            'setores': list(DO_DESJEJUM if r.id == 'desjejum' else DAS_REFEICOES),
            'cardapio': ({'encontrou_base': False, 'atualizado_em': agora.isoformat(timespec='seconds')} | simulado(dia, r))
                        if simular else await cardapio_de(request, dia, r),
            'horarios': {'aviso': unidade.aviso, 'fontes': unidade.fontes},
            'links': {'mapa': f'/#{unidade.predio}', 'rota': f'/#rota=|{unidade.predio}',
                      'milton': f'/?pergunta={r.nome.lower()} no RU hoje'.replace(' ', '+')},
        }
