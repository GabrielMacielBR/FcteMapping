"""Intenções espaciais do Milton e contrato de destinos do inventário do RAG."""
import re
import unicodedata
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class LocalNavegacao(BaseModel):
    model_config = ConfigDict(extra='ignore', strict=True)
    predio_id: str = Field(pattern=r'^[a-z0-9-]{1,60}$')
    predio: str = Field(max_length=100)
    ambiente_id: str = Field(pattern=r'^[A-Za-z0-9-]{1,24}$')
    nome: str = Field(max_length=120)
    andar: int = Field(ge=-5, le=40)
    andar_nome: str = Field(max_length=40)
    categoria: str = Field(max_length=30)
    fonte_n: int = Field(ge=1, le=20)


class PlanoNavegacao(BaseModel):
    model_config = ConfigDict(extra='ignore', strict=True)
    operacao: Literal['listar', 'contar', 'proximidade', 'rota']
    locais: list[LocalNavegacao] = Field(max_length=300)
    total: int = Field(ge=0, le=300)
    acessivel: bool = False


def pedido_navegacao(pergunta: str) -> dict | None:
    t = ''.join(c for c in unicodedata.normalize('NFKD', pergunta.casefold())
                if not unicodedata.combining(c))
    perto = bool(re.search(r'\b(mais perto|mais proxim[oa]|perto de mim|aqui perto|proxim[oa] de mim)\b', t))
    contar = bool(re.search(r'\b(quantos|quantas|quantidade|numero de|total de)\b', t))
    rota = bool(re.search(r'\b(como chego|como chegar|me lev[ae]|trac\w*|rota|caminho|ir ate)\b', t))
    localizar = bool(re.search(r'\b(onde fica|onde ficam|onde tem|onde encontro|localiz\w*)\b', t))
    destino = re.sub(r'\b(?:estou|saindo|partindo)\s+(?:no|na|da|do)\s+(?:sala\s+)?[a-z0-9-]+', '', t)
    categoria = next((c for padrao, c in [
        (r'\b(banheiro\w*|sanitario\w*|wc)\b', 'banheiro'),
        (r'\b(laboratorio\w*|labs?)\b', 'laboratorio'),
        (r'\b(escada\w*)\b', 'escada'), (r'\b(elevador\w*)\b', 'elevador'),
        (r'\b(rampa\w*)\b', 'rampa'), (r'\b(salas?)\b', 'sala'),
    ] if re.search(padrao, t)), None)
    codigo = re.search(r'\b(?:i\d{1,2}|s\d{1,2}|[ts]-\d{3})\b', destino)
    if not (perto or contar or rota or localizar) or not (categoria or codigo or 'biblioteca' in t):
        return None
    pedido = {'operacao': 'proximidade' if perto else 'contar' if contar else 'rota' if rota else 'listar',
              'acessivel': bool(re.search(r'\b(sem escadas|cadeir\w*|acessivel)\b', t))}
    # "Estou na UAC" informa origem, não restringe os destinos a essa unidade.
    predio = re.search(r'\b(uac|ued|ldtea)\b', destino)
    if predio:
        pedido['predio_id'] = predio.group(1)
    if re.search(r'\bterreo\b', destino):
        pedido['andar'] = 0
    elif re.search(r'\b(superior|primeiro andar|1[oº]? andar)\b', destino):
        pedido['andar'] = 1
    if codigo:
        pedido['nome'] = codigo.group().upper()
    elif categoria == 'banheiro':
        pedido['categoria'] = categoria
        genero = re.search(r'\b(feminin[oa]|masculin[oa])\b', t)
        if genero:
            pedido['nome'] = genero.group()[:-1] + 'o'
    elif categoria in ('escada', 'elevador', 'rampa') or contar or perto:
        pedido['categoria'] = categoria
    else:
        nome = re.sub(r'^.*?\b(?:como chego|como chegar|onde fica|onde ficam|onde encontro|me leve|me leva|ir ate)\b', '', destino)
        nome = re.sub(r'\b(?:no|na|do|da|ao|a|o|em|predio|terreo|superior|uac|ued|ldtea|por favor)\b', ' ', nome)
        pedido['nome'] = re.sub(r'\s+', ' ', nome).strip(' ?.!')[:200]
    return pedido


def navegacao_pelo_mapa(pedido: dict, ambientes: list[dict]) -> dict | None:
    """Fallback espacial completo, sem pedir à LLM para decidir proximidade."""
    locais = []
    for a in ambientes:
        # Mesmo escopo conferido das fichas do RAG; não incluir sanitários inferidos.
        if a['predio_id'] not in {'uac', 'ued'}:
            continue
        if pedido.get('predio_id') and a['predio_id'] != pedido['predio_id']:
            continue
        if pedido.get('andar') is not None and a['nivel'] != pedido['andar']:
            continue
        if pedido.get('categoria') and a['categoria'] != pedido['categoria']:
            continue
        if pedido.get('nome'):
            texto = ''.join(c for c in unicodedata.normalize('NFKD', pedido['nome'].casefold())
                            if not unicodedata.combining(c))
            codigo = re.sub(r'[^a-z0-9]', '', texto)
            palavras = {('laboratorio' if t in {'lab', 'labs'} else t)
                        for t in re.findall(r'[a-z0-9]+', texto) if t not in {'de', 'da', 'do', 'a', 'o'}}
            if codigo != a['codigo'] and not palavras <= a['termos']:
                continue
        locais.append(a)
    if not locais or len(locais) > 300:
        return None
    fontes, numeros, destinos = [], {}, []
    for a in locais:
        unidade = (a['predio_id'], a['nivel'])
        if unidade not in numeros:
            n = len(fontes) + 1
            numeros[unidade] = n
            fontes.append({'n': n, 'doc_id': f"planta-{a['predio_id']}-{a['nivel']}",
                'titulo': f"Mapa interno · {a['predio']} · {a['andar']}",
                'orgao': 'Grupo 09 · mapeamento da FCTE', 'pagina': None,
                'url': f"/#{a['predio_id']}/{a['id']}"})
        destinos.append({'predio_id': a['predio_id'], 'predio': a['predio'], 'ambiente_id': a['id'],
            'nome': a['nome'], 'andar': a['nivel'], 'andar_nome': a['andar'],
            'categoria': a['categoria'], 'fonte_n': numeros[unidade]})
    refs = ' '.join(f'[{f["n"]}]' for f in fontes)
    return {'grupo': 'grupo09', 'dominio': 'mapa', 'rotulo': 'Mapa da FCTE',
            'status': 'answered', 'encontrou_base': True, 'fontes': fontes,
            'resposta': f'O mapa registra **{len(destinos)}** ambientes para esse pedido. {refs}',
            'backend': 'inventario_mapa_local',
            'navegacao': {'operacao': pedido['operacao'], 'total': len(destinos),
                          'acessivel': pedido.get('acessivel', False), 'locais': destinos}}
