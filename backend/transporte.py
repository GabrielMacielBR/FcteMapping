"""Ônibus para a FCTE: dados programados do DFTrans, sem inferência por LLM.

Busca linhas diretas com o mesmo sequencial/sentido nas duas paradas e confere
a ordem no percurso. Horários são saídas do terminal, nunca previsões no ponto.
"""
import asyncio
from datetime import date, datetime, timedelta
from dataclasses import dataclass
import math
import logging
import re
import time
import unicodedata
from urllib.parse import quote, urlencode
from zoneinfo import ZoneInfo

import httpx
from fastapi import FastAPI, Request
from pydantic import BaseModel, ConfigDict, Field, model_validator

from .config import Settings

FUSO = ZoneInfo('America/Sao_Paulo')
CAMPUS = (-48.0445, -15.9893)  # lon, lat; referência geral do campus, não uma sala.
ATRIBUICAO = 'SEMOB/DFTrans · caminhada: © OpenStreetMap contributors / FOSSGIS'
DIAS = ('segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado', 'domingo')
AGENTE = 'ColetaFCTE/0.4 (https://github.com/Muniz2811/FcteMapping)'
log = logging.getLogger('coleta.transporte')


def normal(texto: str) -> str:
    return unicodedata.normalize('NFKD', texto).encode('ascii', 'ignore').decode().lower()


def eh_transporte(texto: str) -> bool:
    return bool(re.search(r'\b(onibus|busao|brt|transporte publico|linha de onibus|parada de onibus)\b', normal(texto)))


async def iniciar_consulta(pergunta: str, contexto: dict) -> dict:
    dia = date.fromisoformat(contexto['data'])
    if re.search(r'\bamanha\b', normal(pergunta)):
        dia += timedelta(days=1)
    return {'grupo': 'transporte', 'rotulo': 'Ônibus até a FCTE', 'encontrou_base': False,
            'resposta': 'Posso procurar linhas diretas até o campus Gama, mesmo se você estiver fora dele. '
                        'Escolha a data e toque em **Usar minha localização e buscar ônibus** no formulário abaixo. '
                        'O navegador pedirá a permissão de GPS, se necessário. Você também pode informar o código de uma parada.',
            'fontes': [], 'acoes': [], 'transporte': {'data': dia.isoformat()}}


class Coordenada(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)


class Planejamento(BaseModel):
    model_config = ConfigDict(extra='forbid')
    origem: Coordenada | None = None
    codigo_parada: str | None = Field(default=None, pattern=r'^\d{1,8}$')
    data: date | None = None
    caminhada_maxima_m: int = Field(default=1200, ge=100, le=3000)

    @model_validator(mode='after')
    def origem_unica(self):
        if bool(self.origem) == bool(self.codigo_parada):
            raise ValueError('Informe a localização ou o código da parada.')
        return self


@dataclass(frozen=True)
class Parada:
    codigo: str
    sequencial: int
    ponto: tuple[float, float]


class TransporteError(Exception):
    def __init__(self, codigo: str, etapa: str = 'dados', status_http: int | None = None):
        self.codigo, self.etapa, self.status_http = codigo, etapa, status_http
        super().__init__(codigo)


def coordenadas(ponto) -> tuple[float, float]:
    x, y = map(float, ponto[:2])
    # O endpoint GeoJSON do DFTrans entrega Web Mercator sem declarar CRS.
    if abs(x) > 180 or abs(y) > 90:
        x, y = math.degrees(x / 6378137), math.degrees(math.atan(math.sinh(y / 6378137)))
    if not (math.isfinite(x) and math.isfinite(y) and -180 <= x <= 180 and -90 <= y <= 90):
        raise ValueError('Coordenada inválida')
    return x, y


def distancia(a, b) -> float:
    lat1, lat2 = math.radians(a[1]), math.radians(b[1])
    d = math.sin((lat2 - lat1) / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(math.radians(b[0] - a[0]) / 2) ** 2
    return 6371000 * 2 * math.asin(min(1, math.sqrt(d)))


def projetar(ponto, caminho) -> tuple[float, float]:
    """Posição acumulada no traçado e afastamento do ponto, em metros."""
    escala = 111195 * math.cos(math.radians(ponto[1]))
    melhor, acumulado = (0.0, math.inf), 0.0
    for a, b in zip(caminho, caminho[1:]):
        ax, ay = (a[0] - ponto[0]) * escala, (a[1] - ponto[1]) * 111195
        dx, dy = (b[0] - a[0]) * escala, (b[1] - a[1]) * 111195
        tamanho = math.hypot(dx, dy)
        t = max(0, min(1, -(ax * dx + ay * dy) / (tamanho * tamanho))) if tamanho else 0
        afastamento = math.hypot(ax + t * dx, ay + t * dy)
        if afastamento < melhor[1]:
            melhor = (acumulado + tamanho * t, afastamento)
        acumulado += tamanho
    return melhor


class DFTrans:
    def __init__(self, settings: Settings, transport=None, walk_transport=None):
        self.settings, self.transport, self.walk_transport = settings, transport, walk_transport
        self.cache: dict[str, tuple[float, object]] = {}
        self.limite = asyncio.Semaphore(4)
        self.trava_caminhada = asyncio.Lock()
        self.ultima_caminhada = 0.0

    async def dados(self, path: str):
        agora = time.monotonic()
        cached = self.cache.get(path)
        if cached and cached[0] > agora:
            return cached[1]
        try:
            async with self.limite, httpx.AsyncClient(transport=self.transport, timeout=self.settings.transporte_timeout_seconds,
                    headers={'User-Agent': AGENTE}, follow_redirects=False) as client:
                response = await client.get(self.settings.transporte_api_url.rstrip('/') + path)
                response.raise_for_status()
                if len(response.content) > 10_000_000:
                    raise TransporteError('resposta_grande', path.split('/')[1])
                data = response.json()
        except (httpx.HTTPError, ValueError) as exc:
            status_http = exc.response.status_code if isinstance(exc, httpx.HTTPStatusError) else None
            # Nunca registrar corpo da requisição, chave ou coordenadas da pessoa.
            log.warning('DFTrans: %s em %s (HTTP %s)', type(exc).__name__, path.split('/')[1], status_http)
            raise TransporteError(type(exc).__name__, path.split('/')[1], status_http) from None
        if len(self.cache) >= 256:
            self.cache.pop(next(iter(self.cache)))
        self.cache[path] = (time.monotonic() + self.settings.transporte_cache_seconds, data)
        return data

    async def paradas(self) -> list[Parada]:
        data = await self.dados('/parada/geo/paradas')
        if not isinstance(data, dict) or not isinstance(data.get('features'), list):
            raise TransporteError('formato_invalido', 'parada')
        result = []
        for feature in data.get('features', []):
            try:
                if feature['geometry']['type'] != 'Point':
                    continue
                props = feature['properties']
                result.append(Parada(str(props['codDftrans']), int(props['sequencial']), coordenadas(feature['geometry']['coordinates'])))
            except (KeyError, ValueError, TypeError, OverflowError):
                continue
        return result

    async def linhas(self, parada: Parada) -> list[dict]:
        data = await self.dados('/linha/parada/codigo/' + quote(parada.codigo, safe=''))
        return [l for l in data if isinstance(l, dict) and l.get('sequencial') and l.get('ativa') is not False] if isinstance(data, list) else []

    async def caminhada(self, a, b) -> dict:
        fallback = {'tipo': 'linha_reta', 'metros': round(distancia(a, b)), 'minutos': None}
        if not self.settings.transporte_walk_url:
            return fallback
        try:
            async with self.trava_caminhada:
                # Serviço comunitário FOSSGIS: no máximo uma requisição por segundo.
                await asyncio.sleep(max(0, 1.05 - (time.monotonic() - self.ultima_caminhada)))
                self.ultima_caminhada = time.monotonic()
                path = f'/route/v1/foot/{a[0]},{a[1]};{b[0]},{b[1]}'
                async with httpx.AsyncClient(transport=self.walk_transport, timeout=8, headers={'User-Agent': AGENTE}) as client:
                    r = await client.get(self.settings.transporte_walk_url.rstrip('/') + path,
                                         params={'overview': 'false', 'steps': 'false'})
                    r.raise_for_status()
                    data = r.json()
            if not isinstance(data, dict) or data.get('code') != 'Ok' or len(data.get('waypoints', [])) != 2 or any(p.get('distance', math.inf) > 100 for p in data.get('waypoints', [])):
                return fallback
            route = data['routes'][0]
            meters, seconds = float(route['distance']), float(route['duration'])
            if not all(math.isfinite(v) and v >= 0 for v in (meters, seconds)):
                return fallback
            return {'tipo': 'rota_a_pe', 'metros': round(meters), 'minutos': max(1, math.ceil(seconds / 60))}
        except (httpx.HTTPError, KeyError, IndexError, ValueError, TypeError, AttributeError):
            return fallback

    async def planejar(self, pedido: Planejamento) -> dict:
        paradas = await self.paradas()
        if pedido.codigo_parada:
            origens = [p for p in paradas if p.codigo == pedido.codigo_parada]
            if not origens:
                return resposta([], pedido, 'Não encontrei esse código de parada na base do DFTrans.')
            origem = origens[0].ponto
        else:
            origem = (pedido.origem.longitude, pedido.origem.latitude)
            origens = sorted((p for p in paradas if distancia(origem, p.ponto) <= pedido.caminhada_maxima_m),
                             key=lambda p: distancia(origem, p.ponto))[:8]
        destinos = sorted((p for p in paradas if distancia(CAMPUS, p.ponto) <= 1000), key=lambda p: distancia(CAMPUS, p.ponto))[:8]
        if not origens:
            return resposta([], pedido, 'Não encontrei paradas do DFTrans próximas dessa origem. A busca aceita locais fora do campus, mas depende da cobertura do Distrito Federal.')
        todas = {p.codigo: p for p in origens + destinos}
        consultas = await asyncio.gather(*(self.linhas(p) for p in todas.values()), return_exceptions=True)
        por_parada = dict(zip(todas, consultas))
        parcial = any(isinstance(v, BaseException) for v in consultas)
        candidatos = {}
        for embarque in origens:
            ls = por_parada[embarque.codigo]
            if isinstance(ls, BaseException):
                continue
            for desembarque in destinos:
                ld = por_parada[desembarque.codigo]
                if isinstance(ld, BaseException) or desembarque.codigo == embarque.codigo:
                    continue
                comuns = {(l['sequencial'], normal(str(l.get('sentido', '')))) for l in ld}
                for linha in ls:
                    if (linha['sequencial'], normal(str(linha.get('sentido', '')))) not in comuns:
                        continue
                    custo = distancia(origem, embarque.ponto) + distancia(CAMPUS, desembarque.ponto)
                    chave = (linha['sequencial'], embarque.codigo, desembarque.codigo)
                    candidatos[chave] = (custo, linha, embarque, desembarque)
        opcoes, usadas = [], set()
        dia = pedido.data or datetime.now(FUSO).date()
        for _, linha, embarque, desembarque in sorted(candidatos.values(), key=lambda c: c[0])[:24]:
            seq = linha['sequencial']
            if seq in usadas:
                continue
            try:
                shape = await self.dados(f'/percurso/linha/{seq}')
                paths = []
                for feature in shape.get('features', []):
                    geometry = feature.get('geometry') or {}
                    if geometry.get('type') == 'LineString':
                        paths.append([coordenadas(p) for p in geometry['coordinates']])
                    elif geometry.get('type') == 'MultiLineString':
                        paths.extend([[coordenadas(p) for p in path] for path in geometry['coordinates']])
                circular = 'circular' in normal(str(linha.get('sentido', '')))
                ordem = any((lambda a, b: max(a[1], b[1]) <= 150 and (b[0] > a[0] + 10
                    or (circular and len(path) > 2 and distancia(path[0], path[-1]) < 150)))
                    (projetar(embarque.ponto, path), projetar(desembarque.ponto, path)) for path in paths if len(path) > 1)
                if not ordem:
                    parcial = True
                    continue
                horarios = await self.dados(f'/horario/linha/{seq}')
                horarios = horarios if isinstance(horarios, dict) else next((h for h in horarios if h.get('sentido') == linha.get('sentido')), {})
                tabela = horarios.get('horarios', [])
                horas = sorted({h['horario'] for h in tabela if len(h.get('diasSemana', '')) == 7
                    and h['diasSemana'][dia.weekday()] == 'S' and re.fullmatch(r'\d{2}:\d{2}', str(h.get('horario', '')))})
                if tabela and not horas:
                    continue  # A tabela não informa operação nesse dia da semana.
                ida = {'tipo': 'na_parada', 'metros': 0, 'minutos': 0} if pedido.codigo_parada else await self.caminhada(origem, embarque.ponto)
                fim = await self.caminhada(desembarque.ponto, CAMPUS)
                if ida['metros'] > pedido.caminhada_maxima_m:
                    continue
                opcoes.append({'linha': str(linha['numero']), 'descricao': linha.get('descricao', ''), 'sentido': linha.get('sentido'),
                    'embarque': {'codigo': embarque.codigo, 'longitude': embarque.ponto[0], 'latitude': embarque.ponto[1]},
                    'desembarque': {'codigo': desembarque.codigo, 'longitude': desembarque.ponto[0], 'latitude': desembarque.ponto[1]},
                    'caminhada_origem': ida, 'caminhada_campus': fim, 'horarios_terminal': horas,
                    'fonte': self.settings.transporte_api_url.rstrip('/') + f'/horario/linha/{seq}'})
                usadas.add(seq)
                if len(opcoes) == 3:
                    break
            except (TransporteError, KeyError, TypeError, ValueError, OverflowError, AttributeError):
                parcial = True
        texto = ('Não confirmei uma linha direta para essa origem e data. Pode haver opções com baldeação ou dados incompletos; abra o planejamento completo abaixo.' if not opcoes else '')
        return resposta(opcoes, pedido, texto, parcial)


def resposta(opcoes: list[dict], pedido: Planejamento, mensagem: str = '', parcial: bool = False) -> dict:
    dia = pedido.data or datetime.now(FUSO).date()
    textos = [mensagem or f'Encontrei {len(opcoes)} linha(s) direta(s) candidata(s) para a FCTE em **{dia:%d/%m/%Y} ({DIAS[dia.weekday()]})**.']
    fontes, acoes = [], []
    for opcao in opcoes:
        def caminhada(info):
            if info['tipo'] == 'na_parada':
                return 'origem informada na própria parada'
            if info['tipo'] == 'rota_a_pe':
                return f"caminhada estimada de {info['metros']} m, cerca de {info['minutos']} min"
            return f"aproximadamente {info['metros']} m em linha reta; caminho a pé não calculado"
        base = len(fontes) + 1
        textos += [f"- **{opcao['linha']} — {opcao['descricao']}**, sentido {opcao['sentido']}. [{base}]",
                   f"Embarque na parada **{opcao['embarque']['codigo']}**: {caminhada(opcao['caminhada_origem'])}. [{base+1}]",
                   f"Desembarque na parada **{opcao['desembarque']['codigo']}**: {caminhada(opcao['caminhada_campus'])} até a referência do campus. [{base+2}]",
                   'Saídas programadas do terminal: ' + (', '.join(opcao['horarios_terminal']) or 'não informadas pela fonte para este dia.')]
        base_url = opcao['fonte'].split('/horario/')[0]
        fontes.extend([
            {'n': base, 'titulo': f"SEMOB/DFTrans · linha {opcao['linha']} · tabela programada", 'url': opcao['fonte'], 'orgao': 'SEMOB/DFTrans'},
            {'n': base+1, 'titulo': f"Linhas na parada de embarque {opcao['embarque']['codigo']}", 'url': base_url + '/linha/parada/codigo/' + opcao['embarque']['codigo'], 'orgao': 'SEMOB/DFTrans'},
            {'n': base+2, 'titulo': f"Linhas na parada de desembarque {opcao['desembarque']['codigo']}", 'url': base_url + '/linha/parada/codigo/' + opcao['desembarque']['codigo'], 'orgao': 'SEMOB/DFTrans'},
        ])
        acoes.append({'rotulo': f"Ver embarque da {opcao['linha']}", 'url': 'https://www.google.com/maps/search/?' + urlencode({
            'api': 1, 'query': f"{opcao['embarque']['latitude']},{opcao['embarque']['longitude']}"})})
    textos.append('Os horários são de saída do terminal, não de passagem no seu ponto. Esta consulta não informa posição ao vivo, previsão de embarque nem horário de chegada ao campus. Alterações de feriado precisam ser conferidas na fonte.')
    if parcial:
        textos.append('Algumas consultas ou percursos estavam incompletos; a lista pode não incluir todas as alternativas.')
    acoes.append({'rotulo': 'Planejar viagem com baldeações no Google Maps', 'url': 'https://www.google.com/maps/dir/?' + urlencode({
        'api': 1, 'destination': f'{CAMPUS[1]},{CAMPUS[0]}', 'travelmode': 'transit'})})
    return {'grupo': 'transporte', 'rotulo': 'Ônibus até a FCTE', 'resposta': '\n\n'.join(textos),
            'encontrou_base': bool(opcoes), 'fontes': fontes, 'acoes': acoes, 'opcoes': opcoes,
            'data': dia.isoformat(), 'consultado_em': datetime.now(FUSO).isoformat(), 'atribuicao': ATRIBUICAO,
            'tempo_real': False, 'parcial': parcial}


def registrar(app: FastAPI, settings: Settings, throttle, transport=None, walk_transport=None):
    service = DFTrans(settings, transport, walk_transport)

    @app.post('/api/transporte/planejar')
    async def planejar(request: Request, entrada: Planejamento):
        throttle(request, 'chat')
        try:
            async with asyncio.timeout(75):
                return await service.planejar(entrada)
        except (TransporteError, TimeoutError) as exc:
            diagnostico = {'codigo': exc.codigo, 'etapa': exc.etapa, 'status_http': exc.status_http} if isinstance(exc, TransporteError) else {'codigo': 'tempo_total', 'etapa': 'planejamento'}
            detalhe = ('O servidor não conseguiu conectar à API do DFTrans no tempo limite.' if diagnostico['codigo'] in {'ConnectTimeout', 'ConnectError'}
                       else 'A API de transporte não respondeu corretamente à consulta.')
            parte = resposta([], entrada, detalhe + ' Tente novamente ou abra o planejamento externo abaixo.')
            return parte | {'status': 'unavailable', 'indisponivel': True, 'falha': diagnostico}
