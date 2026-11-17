from collections import deque
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
import base64
import json
import re
import logging
import secrets
import threading
import time
from urllib.parse import quote, urlsplit
from uuid import UUID

from fastapi import Body, FastAPI, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse, RedirectResponse, Response
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from starlette.concurrency import run_in_threadpool

from .buildings import BuildingCatalog, BuildingLookup
from .cloud_store import StoreError, get_store
from .config import Settings
from .exports import to_csv, to_xlsx
from .faces import FaceRedactor
from .form import load_form
from .images import ImageError, Sanitized, censor_regions, sanitize_image, supported_upload
from .limits import RateLimiter
from .providers import ProviderError, get_provider
from .records import (STATUSES, RecordEdit, RecordInput, ReviewInput, add_history, apply_edit, apply_review,
                      coverage, filter_records, geojson, nearby, public_gallery, suggestions)
from .schemas import AnalysisResponse, Privacy
from .tiles import SatelliteCache, TileCache, TileError
from .plantas import carregar_iniciais, get_planta_store, registrar as registrar_plantas
from .assistente import registrar as registrar_assistente
from .propostas import get_proposta_store, registrar as registrar_propostas
from .web import cache_control, mount_frontend
from . import sessao

log = logging.getLogger('coleta')
STATUS_PATTERN = '^(|' + '|'.join(STATUSES) + ')$'


class Region(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)
    x: float = Field(ge=0, le=1)
    y: float = Field(ge=0, le=1)
    width: float = Field(gt=0, le=1)
    height: float = Field(gt=0, le=1)


class RedactInput(BaseModel):
    model_config = ConfigDict(extra='forbid')
    index: int = Field(default=0, ge=0, le=1999)
    regions: list[Region] = Field(min_length=1, max_length=50)


class StatusQuery(BaseModel):
    model_config = ConfigDict(extra='forbid')
    client_ids: list[UUID] = Field(max_length=1000)


class ClientError(BaseModel):
    model_config = ConfigDict(extra='ignore')
    message: str = Field(max_length=1000)
    source: str = Field(default='', max_length=300)
    line: int | None = None
    column: int | None = None
    stack: str = Field(default='', max_length=4000)
    page: str = Field(default='', max_length=300)
    user_agent: str = Field(default='', max_length=300)
    app_version: str = Field(default='', max_length=40)


def authenticate(header: str, accounts: dict[str, str]) -> str | None:
    """Nome da conta se o cabeçalho Basic confere; None caso contrário."""
    try:
        scheme, encoded = header.split(' ', 1)
        username, supplied = base64.b64decode(encoded, validate=True).decode().split(':', 1)
    except (ValueError, UnicodeError):
        return None
    if scheme.lower() != 'basic':
        return None
    # Compara mesmo com conta inexistente, para o tempo não revelar quais nomes existem.
    expected = accounts.get(username, secrets.token_hex(16))
    if secrets.compare_digest(supplied.encode(), expected.encode()) and username in accounts:
        return username
    return None


def content_security_policy(settings: Settings) -> str:
    """Permite só o necessário: o próprio servidor e, sem cache próprio, o host de mosaicos."""
    tiles = urlsplit(settings.tiles_url())
    host = f'{tiles.scheme}://{tiles.netloc}' if tiles.scheme in ('http', 'https') and tiles.netloc else ''
    return '; '.join([
        "default-src 'self'",
        "base-uri 'none'",
        "object-src 'none'",
        "frame-ancestors 'none'",
        "form-action 'self'",
        "script-src 'self'",
        # O Leaflet escreve estilos diretamente nos elementos do mapa.
        "style-src 'self' 'unsafe-inline'",
        f"img-src 'self' data: blob: {host}".strip(),
        "media-src 'self' blob:",
        # Previsão do tempo do mapa do campus (clima.js), direto do Open-Meteo, sem chave.
        f"connect-src 'self' {host} https://api.open-meteo.com".replace('  ', ' '),
        "worker-src 'self'",
        "manifest-src 'self'",
    ])


# Documentação da API (/docs, link "API ↗" da coleta): o FastAPI carrega o Swagger de um CDN
# com script inline. Só essas páginas, sem dado de usuário, ganham essa exceção.
LOGIN_PATHS = frozenset({'/entrar', '/api/login', '/api/logout', '/api/sessao'})
DOCS_PATHS = frozenset({'/docs', '/docs/oauth2-redirect', '/redoc'})
DOCS_POLICY = '; '.join([
    "default-src 'self'", "base-uri 'none'", "object-src 'none'", "frame-ancestors 'none'",
    "script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net",
    "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: https://fastapi.tiangolo.com https://cdn.redoc.ly",
    "worker-src 'self' blob:", "connect-src 'self'",
])


def create_app(settings: Settings | None = None, *, tile_transport=None, chat_transport=None) -> FastAPI:
    settings = settings or Settings()
    store = get_store(settings)
    form = load_form(settings.form_config_path)
    last_purge = {'at': 0.0}

    def purge_old(force: bool = False):
        """Expurgo por prazo de guarda. Roda ao subir e no máximo a cada 6 horas."""
        if settings.retention_days <= 0 or (not force and time.monotonic() - last_purge['at'] < 6 * 3600):
            return 0
        last_purge['at'] = time.monotonic()
        cutoff = datetime.now(timezone.utc) - timedelta(days=settings.retention_days)
        try:
            removed = store.purge(cutoff)
        except StoreError:
            log.warning('Expurgo por prazo de guarda falhou; tenta de novo no próximo ciclo.')
            last_purge['at'] = 0.0
            return 0
        if removed:
            log.info('Expurgo: %s coleta(s) com mais de %s dias apagada(s).', removed, settings.retention_days)
        return removed

    @asynccontextmanager
    async def lifespan(app):
        await run_in_threadpool(purge_old, True)
        yield

    app = FastAPI(title='Coleta FCTE', version='0.4.0', lifespan=lifespan)
    provider = get_provider(settings)
    buildings = BuildingCatalog(settings.building_catalog_path)
    tiles = TileCache(settings, tile_transport)
    satelite = SatelliteCache(settings, tile_transport)
    redactor = FaceRedactor(settings.face_model_path if settings.face_blur != 'off' else None,
                            plates=settings.plate_blur, text=settings.text_blur == 'auto')
    policy = content_security_policy(settings)
    accounts = settings.users()
    individual = bool(settings.app_users.get_secret_value().strip())
    reviewers = settings.reviewers()
    limits = {'records': RateLimiter(settings.rate_limit_records),
              'analyze': RateLimiter(settings.rate_limit_analyze),
              # Fotos enviadas uma a uma depois da coleta: muitas por minuto é normal.
              'photos': RateLimiter(max(240, settings.rate_limit_records * 4)),
              'errors': RateLimiter(30),
              'chat': RateLimiter(settings.rate_limit_chat),
              # Tentativas de login por IP: segura adivinhação de senha.
              'login': RateLimiter(10)}
    chave_sessao = sessao.chave(accounts, settings.session_secret.get_secret_value())
    client_errors: deque = deque(maxlen=200)
    try:
        consent = json.loads(settings.consent_path.read_text(encoding='utf-8-sig'))
    except (OSError, ValueError):
        consent = {'title': 'Antes de coletar', 'purpose': '', 'legal_basis': '', 'items': [], 'contact': ''}
    consent['version'] = settings.consent_version
    upload_limit = settings.max_image_bytes * settings.max_photos_per_record + 262144

    def throttle(request: Request, kind: str):
        who = request.state.user or (request.client.host if request.client else 'desconhecido')
        wait = limits[kind].check(who)
        if wait:
            raise HTTPException(429, f'Muitos envios seguidos. Aguarde {wait} s; a fila tenta de novo sozinha.',
                                headers={'Retry-After': str(wait)})

    def author(request: Request) -> str | None:
        """Só contas individuais identificam alguém. A senha compartilhada não diz quem é."""
        return request.state.user if individual else None

    def face_status():
        if settings.face_blur == 'off':
            return {'mode': 'off', 'engine': 'desativado', 'available': False,
                    'message': 'Censura automática desligada no servidor (FACE_BLUR=off).'}
        if redactor.available:
            return {'mode': settings.face_blur, 'engine': redactor.describe(), 'available': True,
                    'message': 'Rostos e placas são borrados automaticamente no servidor, antes de salvar '
                               'e antes de qualquer análise. Nenhum detector acerta sempre: '
                               'continue evitando fotografar pessoas.'}
        return {'mode': settings.face_blur, 'engine': 'unavailable', 'available': False,
                'message': f'Censura automática indisponível. {redactor.reason}'}

    def require_detector():
        if settings.face_blur == 'required' and not redactor.available:
            raise HTTPException(503, 'A censura automática de rostos é obrigatória neste servidor '
                                     'e o detector não está disponível. Avise a equipe.')

    async def clean_photo(image: UploadFile) -> Sanitized:
        if not supported_upload(image.content_type, image.filename):
            raise HTTPException(415, 'Use uma imagem JPEG, PNG ou WebP.')
        raw = await image.read(settings.max_image_bytes + 1)
        if len(raw) > settings.max_image_bytes:
            raise HTTPException(413, 'Imagem maior que o limite configurado.')
        try:
            return await run_in_threadpool(
                sanitize_image, raw,
                redactor=redactor, blur_faces=settings.face_blur != 'off',
            )
        except ImageError as exc:
            raise HTTPException(415, str(exc)) from None

    def load(record_id: UUID) -> dict:
        record = store.get(str(record_id))
        if record is None:
            raise HTTPException(404, 'Registro não encontrado.')
        return record

    def check_category(value: str | None):
        if value is not None and value not in form.category_values():
            raise HTTPException(422, f'Categoria desconhecida: {value}.')

    @app.exception_handler(StoreError)
    async def storage_error(request, exc):
        return JSONResponse({'detail': str(exc)}, status_code=503)

    @app.exception_handler(RequestValidationError)
    async def invalid_request(request, exc):
        """Como o padrão do FastAPI, mas sem devolver o que foi enviado: um NaN no corpo
        derrubava a própria resposta de erro (500) e um prédio inteiro voltava no 422."""
        detail = [{'type': error.get('type'), 'loc': [str(part) for part in error.get('loc', ())],
                   'msg': str(error.get('msg', ''))[:300]} for error in exc.errors()[:20]]
        return JSONResponse({'detail': detail}, status_code=422)

    # Mapa público (PUBLIC_MAP): só leitura do que a página inicial carrega.
    # O mapa de ruas (OSM) é liberado separadamente para a captura pública.
    mapa_publico = re.compile(r'^(/|/sw\.js|/manifest\.webmanifest|/health|/assets/.*|/static/.*|/tiles/sat/.*|/api/plantas(/[^/]+)?)$')

    # O assistente fica na mesma página e só lê o que já é público (mapas e documentos da UnB).
    # O limite por IP (RATE_LIMIT_CHAT) segura abuso.
    assistente_publico = {('POST', '/api/chat'), ('GET', '/api/chat/estado'), ('POST', '/perguntar')}

    # Captura e galeria visual do mapa. JSON completo de registros, exportação,
    # edição, exclusão e revisão continuam sob autenticação.
    coleta_publica = re.compile(
        r'^(/coleta|/planta|/sw\.js|/manifest\.webmanifest|/health|/assets/.*|/static/.*'
        r'|/tiles/\d+/\d+/\d+\.png|/api/form|/api/consent|/api/buildings(/catalog)?'
        r'|/api/suggestions|/api/records/(nearby|gallery)|/api/propostas|/api/plantas(/[^/]+)?)$')
    envios_publicos = {'/api/analyze', '/api/records', '/api/records/status',
                       '/api/buildings/suggest', '/api/client-errors'}
    fotos_adicionais = re.compile(r'^/api/records/[0-9a-fA-F-]{36}/photos$')
    fotos_galeria = re.compile(r'^/api/records/[0-9a-fA-F-]{36}/photo$')

    def publico(request: Request) -> bool:
        if settings.public_collect:
            if request.method in {'GET', 'HEAD'} and coleta_publica.fullmatch(request.url.path):
                return True
            if request.method in {'GET', 'HEAD'} and fotos_galeria.fullmatch(request.url.path):
                return True
            if request.method == 'POST' and (request.url.path in envios_publicos
                                              or fotos_adicionais.fullmatch(request.url.path)):
                return True
        if not settings.public_map:
            return False
        if (request.method, request.url.path) in assistente_publico:
            return True
        return request.method in {'GET', 'HEAD'} and bool(mapa_publico.match(request.url.path))

    @app.middleware('http')
    async def protect(request: Request, call_next):
        if request.url.path == '/ping':
            return JSONResponse({'status': 'ok'})
        request.state.user = None
        if accounts:
            cabecalho = request.headers.get('authorization', '')
            request.state.user = authenticate(cabecalho, accounts) or sessao.conta_do_cookie(
                request.cookies.get(sessao.COOKIE, ''), chave_sessao, accounts)
            if not request.state.user and not publico(request) and request.url.path not in LOGIN_PATHS:
                # Página aberta no navegador: vai para a tela de login do app (sem a janela de senha).
                if request.method == 'GET' and 'text/html' in request.headers.get('accept', ''):
                    volta = request.url.path + (f'?{request.url.query}' if request.url.query else '')
                    return RedirectResponse(f'/entrar?volta={quote(volta, safe="")}', status_code=303)
                # Só quem já mandou Basic (scripts) recebe o desafio Basic; o app recebe 401 simples.
                headers = {'WWW-Authenticate': 'Basic realm="Coleta FCTE", charset="UTF-8"'} if cabecalho.lower().startswith('basic') else None
                return JSONResponse({'detail': 'Entre com sua conta.', 'entrar': '/entrar'}, status_code=401, headers=headers)
        if request.method not in {'GET', 'HEAD', 'OPTIONS'}:
            origin = request.headers.get('origin')
            if (origin and urlsplit(origin).netloc != request.headers.get('host')) or request.headers.get('sec-fetch-site') == 'cross-site':
                return JSONResponse({'detail': 'Origem não autorizada.'}, status_code=403)
            try:
                if int(request.headers.get('content-length', '0')) > upload_limit:
                    return JSONResponse({'detail': 'Envio excede o limite de tamanho.'}, status_code=413)
            except ValueError:
                return Response(status_code=400)
        response = await call_next(request)
        response.headers.setdefault('Cache-Control', cache_control(request.url.path))
        response.headers['X-Content-Type-Options'] = 'nosniff'
        response.headers['Referrer-Policy'] = 'same-origin'
        response.headers['Content-Security-Policy'] = DOCS_POLICY if request.url.path in DOCS_PATHS else policy
        response.headers['Permissions-Policy'] = 'geolocation=(self), camera=(self), microphone=(self)'
        return response
    mount_frontend(app, settings)

    # ---------- login ----------

    class Login(BaseModel):
        model_config = ConfigDict(extra='forbid')
        usuario: str = Field(min_length=1, max_length=80)
        senha: str = Field(min_length=1, max_length=200)
        volta: str = Field(default='/coleta', max_length=500)

    @app.post('/api/login')
    def login(request: Request, dados: Login):
        throttle(request, 'login')
        if not accounts:
            return {'ok': True, 'usuario': None, 'volta': sessao.volta_segura(dados.volta)}
        cabecalho = 'Basic ' + base64.b64encode(f'{dados.usuario.strip()}:{dados.senha}'.encode()).decode()
        conta = authenticate(cabecalho, accounts)
        if not conta:
            raise HTTPException(401, 'Usuário ou senha incorretos.')
        resposta = JSONResponse({'ok': True, 'usuario': conta, 'volta': sessao.volta_segura(dados.volta)})
        resposta.set_cookie(sessao.COOKIE, sessao.criar(conta, chave_sessao), max_age=sessao.DURACAO_S, httponly=True,
                            samesite='lax', secure=request.url.scheme == 'https', path='/')
        return resposta

    @app.post('/api/logout')
    def logout():
        resposta = JSONResponse({'ok': True})
        resposta.delete_cookie(sessao.COOKIE, path='/')
        return resposta

    @app.get('/api/sessao')
    def estado_sessao(request: Request):
        return {'usuario': request.state.user, 'login_exigido': bool(accounts)}

    # ---------- configuração ----------

    @app.get('/health')
    def health(request: Request):
        return {
            'status': 'ok', 'provider': settings.vision_provider,
            'model': settings.vision_model if settings.vision_provider == 'gemini' else 'simulacao-v1',
            'simulated': settings.vision_provider == 'mock',
            'credentials_configured': bool(settings.gemini_api_key.get_secret_value().strip()),
            'max_image_bytes': settings.max_image_bytes,
            'max_photos_per_record': settings.max_photos_per_record,
            'max_photos_total': settings.max_photos_total,
            'timeout_seconds': settings.vision_timeout_seconds,
            'map_tile_url': settings.tiles_url(),
            'map_attribution': settings.map_attribution,
            'satellite_url': '/tiles/sat/{z}/{x}/{y}.jpg',
            'satellite_attribution': settings.satellite_attribution,
            'satellite_max_zoom': settings.satellite_max_zoom,
            'map_max_zoom': settings.tile_max_zoom,
            # Abaixo disso o cache de mosaicos recusa (404): o mapa da coleta nem pede.
            'map_min_zoom': settings.tile_min_zoom if settings.tile_cache_enabled else 0,
            'storage_provider': settings.storage_provider,
            'app_version': settings.app_version,
            'offline_tile_budget': settings.offline_tile_budget,
            'faces': face_status(),
            'user': request.state.user,
            'individual_accounts': individual,
            'public_collect': settings.public_collect,
            'can_review': request.state.user in reviewers if reviewers else True,
            'can_edit_maps': pode_editar_mapas(request),
            'retention_days': settings.retention_days,
            'duplicate_radius_meters': settings.duplicate_radius_meters,
            'consent_version': settings.consent_version,
        }

    # ---------- mapas internos dos prédios ----------

    def pode_editar_mapas(request: Request) -> bool:
        return request.state.user in reviewers if reviewers else True

    planta_store = get_planta_store(settings, store)
    plantas_iniciais = carregar_iniciais(settings.plantas_config_path)
    registrar_plantas(app, planta_store, plantas_iniciais,
                      pode_editar=pode_editar_mapas, autor=lambda request: author(request) or request.state.user)

    def todas_plantas() -> list[dict]:
        """Prédios iniciais com as edições salvas por cima (o mesmo que o mapa interno mostra)."""
        try:
            salvos = {d['properties']['id']: d for d in planta_store.listar()}
        except StoreError:
            salvos = {}
        return list({**plantas_iniciais, **salvos}.values())

    # ---------- assistente (chat: porta de entrada do app) ----------
    registrar_assistente(app, settings, todas_plantas, throttle, chat_transport)
    registrar_propostas(app, get_proposta_store(settings, store), pode_moderar=pode_editar_mapas,
                        autor=author, individual=individual, throttle=throttle)

    @app.get('/api/form')
    def form_config():
        """Categorias, andares e etiquetas. Mudar config/form.json não exige mexer no app."""
        return form.model_dump()

    @app.get('/api/consent')
    def consent_text():
        return consent

    # ---------- prédios e mapa ----------

    @app.post('/api/buildings/suggest')
    def suggest_building(point: BuildingLookup):
        return buildings.suggest(point)

    @app.get('/api/buildings')
    def building_names():
        """Baixado uma vez e guardado no celular para autocompletar sem rede."""
        return {'names': buildings.names()}

    @app.get('/api/buildings/catalog')
    def building_catalog():
        """Polígonos inteiros: o celular faz a mesma consulta sem internet."""
        return buildings.geojson()

    @app.get('/tiles/{z}/{x}/{y}.png', include_in_schema=False)
    def tile(z: int, x: int, y: int):
        if not settings.tile_cache_enabled:
            raise HTTPException(404, 'Cache de mosaicos desligado.')
        try:
            content = tiles.get(z, x, y)
        except TileError as exc:
            raise HTTPException(exc.status, str(exc)) from None
        # O service worker guarda para uso offline; o navegador pode reaproveitar por uma semana.
        return Response(content, media_type='image/png', headers={'Cache-Control': 'private, max-age=604800'})

    @app.get('/tiles/sat/{z}/{x}/{y}.jpg', include_in_schema=False)
    def satellite_tile(z: int, x: int, y: int):
        """Satélite do mapa inicial do campus: uma busca por mosaico para toda a equipe."""
        try:
            content = satelite.get(z, x, y)
        except TileError as exc:
            raise HTTPException(exc.status, str(exc)) from None
        return Response(content, media_type='image/jpeg', headers={'Cache-Control': 'private, max-age=2592000'})

    # ---------- coletas ----------

    @app.get('/api/suggestions')
    def collection_suggestions():
        """Nomes, prédios, andares e etiquetas já usados, para digitar menos."""
        return suggestions(store.list())

    @app.post('/api/records')
    async def save_record(request: Request, image: UploadFile = File(...), data: str = Form(...),
                          analyze: bool = Form(False), extra_images: list[UploadFile] = File(default=[])):
        """Salva uma coleta. Reenviar o mesmo client_id devolve o registro já salvo."""
        try:
            throttle(request, 'records')
            if len(data) > 100000:
                raise HTTPException(413, 'Dados do registro muito grandes.')
            try:
                record = RecordInput.model_validate_json(data)
            except ValidationError:
                raise HTTPException(422, 'Informe os campos obrigatórios e uma localização válida e confirmada antes de salvar.') from None
            check_category(record.final_category)
            if 1 + len(extra_images) > settings.max_photos_per_record:
                raise HTTPException(413, f'No máximo {settings.max_photos_per_record} fotos por coleta.')
            require_detector()
            existing = await run_in_threadpool(store.find, str(record.client_id) if record.client_id else None)
            if existing:
                return JSONResponse(existing | {'duplicate': True}, status_code=200)
            clean = await clean_photo(image)
            extras = [await clean_photo(extra) for extra in extra_images]
            extra: dict = {'collected_by': author(request)}
            if analyze and record.analysis is None:
                # A análise é um extra: se falhar, a coleta ainda precisa ser salva.
                try:
                    record.analysis = await run_in_threadpool(provider.analyze, clean.data)
                except ProviderError as exc:
                    extra['analysis_error'] = str(exc)
            every = [clean, *extras]
            privacy = Privacy(faces_blurred=sum(p.faces_blurred for p in every),
                              plates_blurred=sum(p.plates_blurred for p in every),
                              text_blurred=sum(p.text_blurred for p in every), engine=clean.engine)
            saved = await run_in_threadpool(store.save, record, clean.data, privacy, extra, [p.data for p in extras])
            await run_in_threadpool(purge_old)
            return JSONResponse(saved, status_code=200 if saved.get('duplicate') else 201)
        finally:
            await image.close()
            for extra_image in extra_images:
                await extra_image.close()

    photo_lock = threading.Lock()

    @app.post('/api/records/{record_id}/photos')
    async def add_record_photo(record_id: UUID, request: Request, image: UploadFile = File(...),
                               key: str = Form(..., pattern=r'^[A-Za-z0-9-]{8,64}$')):
        """Mais uma foto de uma coleta já salva. A `key` vem do celular: reenviar não duplica."""
        try:
            throttle(request, 'photos')
            record = await run_in_threadpool(load, record_id)
            if key in record.get('photo_keys', []):
                return {'id': record['id'], 'photo_count': record.get('photo_count', 1), 'duplicate': True}
            if (record.get('photo_count') or 1) >= settings.max_photos_total:
                raise HTTPException(413, f'Esta coleta já tem {settings.max_photos_total} fotos, o máximo do servidor.')
            require_detector()
            clean = await clean_photo(image)

            def gravar():
                # Leitura, gravação da foto e atualização do registro sem outra foto no meio.
                with photo_lock:
                    current = load(record_id)
                    if key in current.get('photo_keys', []):
                        return current, True
                    index = current.get('photo_count') or 1
                    store.add_photo(str(record_id), index, clean.data)
                    privacy = dict(current.get('privacy') or {})
                    for field in ('faces_blurred', 'plates_blurred', 'text_blurred'):
                        privacy[field] = privacy.get(field, 0) + getattr(clean, field)
                    current = current | {'photo_count': index + 1, 'privacy': privacy,
                                         'photo_keys': [*current.get('photo_keys', []), key]}
                    store.update(str(record_id), current)
                    return current, False
            updated, duplicate = await run_in_threadpool(gravar)
            return {'id': updated['id'], 'photo_count': updated['photo_count'], 'duplicate': duplicate,
                    'privacy': updated.get('privacy')}
        finally:
            await image.close()

    @app.get('/api/records')
    def records(q: str = Query('', max_length=200), status: str = Query('', pattern=STATUS_PATTERN),
                building: str = Query('', max_length=100), collected_by: str = Query('', max_length=100),
                limit: int | None = Query(None, ge=1, le=500), offset: int = Query(0, ge=0)):
        """Sem limit devolve tudo, como antes. O total filtrado vai em X-Total-Count."""
        found = filter_records(store.list(), q=q, status=status, building=building, collected_by=collected_by)
        page = found[offset:offset + limit] if limit else found[offset:]
        return JSONResponse(page, headers={'X-Total-Count': str(len(found))})

    @app.get('/api/records/gallery')
    def record_gallery(building: str = Query(min_length=1, max_length=100)):
        """Fotos e descrição da coleta por ambiente; pendência de revisão é preservada."""
        return public_gallery(store.list(), building)

    @app.get('/api/records/nearby')
    def records_nearby(latitude: float = Query(ge=-90, le=90), longitude: float = Query(ge=-180, le=180),
                       floor: str = Query('', max_length=50)):
        """Coletas já salvas perto deste ponto: aviso de possível duplicata."""
        point = {'latitude': latitude, 'longitude': longitude}
        return {'radius_m': settings.duplicate_radius_meters,
                'records': nearby(store.list(), point, settings.duplicate_radius_meters, floor)[:10]}

    @app.post('/api/records/status')
    def records_status(query: StatusQuery):
        """Quais coletas da fila do celular já estão no servidor."""
        wanted = {str(client_id) for client_id in query.client_ids}
        found = {record['client_id']: record['id'] for record in store.list() if record.get('client_id') in wanted}
        return {'found': found, 'checked_at': datetime.now(timezone.utc).isoformat()}

    @app.get('/api/coverage')
    def campus_coverage():
        return coverage(store.list(), buildings.names())

    @app.get('/api/records/{record_id}')
    def record_detail(record_id: UUID):
        return load(record_id)

    @app.patch('/api/records/{record_id}')
    def edit_record(record_id: UUID, request: Request, edit: RecordEdit):
        record = load(record_id)
        check_category(edit.final_category)
        updated, changes = apply_edit(record, edit, author(request) or request.state.user)
        if changes:
            store.update(str(record_id), updated)
        return updated

    @app.post('/api/records/{record_id}/review')
    def review_record(record_id: UUID, request: Request, review: ReviewInput):
        record = load(record_id)
        user = request.state.user
        if reviewers and user not in reviewers:
            raise HTTPException(403, 'Sua conta não está entre as que podem revisar (APP_REVIEWERS).')
        if individual and record.get('collected_by') and record['collected_by'] == user:
            raise HTTPException(403, 'A revisão precisa ser feita por outra pessoa, não por quem coletou.')
        updated = apply_review(record, review, author(request) or user)
        store.update(str(record_id), updated)
        return updated

    @app.post('/api/records/{record_id}/redact')
    def redact_record(record_id: UUID, request: Request, body: RedactInput):
        """Censura manual de áreas que o detector deixou passar. Não tem volta."""
        record = load(record_id)
        if body.index >= (record.get('photo_count') or 1):
            raise HTTPException(404, 'Foto não encontrada nesta coleta.')
        current = store.photo(str(record_id), body.index)
        if current is None:
            raise HTTPException(404, 'Foto não encontrada nesta coleta.')
        try:
            censored = censor_regions(current, [(r.x, r.y, r.width, r.height) for r in body.regions])
        except ImageError as exc:
            raise HTTPException(422, str(exc)) from None
        store.replace_photo(str(record_id), body.index, censored)
        privacy = (record.get('privacy') or {}) | {
            'manual_regions': (record.get('privacy') or {}).get('manual_regions', 0) + len(body.regions)}
        updated = add_history(record | {'privacy': privacy},
                              {'by': author(request) or request.state.user, 'action': 'redact',
                               'photo': body.index, 'regions': len(body.regions)})
        store.update(str(record_id), updated)
        return updated

    @app.get('/api/records/{record_id}/photo')
    def record_photo(record_id: UUID, index: int = Query(0, ge=0, le=1999)):
        photo = store.photo(str(record_id), index)
        if photo is None:
            raise HTTPException(404, 'Registro não encontrado.')
        return Response(photo, media_type='image/jpeg')

    @app.delete('/api/records/{record_id}', status_code=204)
    def delete_record(record_id: UUID):
        if not store.delete(str(record_id)):
            raise HTTPException(404, 'Registro não encontrado.')
        return Response(status_code=204)

    # ---------- exportação ----------

    def filtered(q, status, building):
        return filter_records(store.list(), q=q, status=status, building=building)

    @app.get('/api/export.geojson')
    def export_geojson():
        return JSONResponse(geojson(store.list()), media_type='application/geo+json',
                            headers={'Content-Disposition': 'attachment; filename="coletas.geojson"'})

    @app.get('/api/export.csv')
    def export_csv(q: str = Query('', max_length=200), status: str = Query('', pattern=STATUS_PATTERN),
                   building: str = Query('', max_length=100)):
        return Response(to_csv(filtered(q, status, building)), media_type='text/csv; charset=utf-8',
                        headers={'Content-Disposition': 'attachment; filename="coletas.csv"'})

    @app.get('/api/export.xlsx')
    def export_xlsx(q: str = Query('', max_length=200), status: str = Query('', pattern=STATUS_PATTERN),
                    building: str = Query('', max_length=100)):
        content = to_xlsx(filtered(q, status, building))
        return Response(content, media_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                        headers={'Content-Disposition': 'attachment; filename="coletas.xlsx"'})

    # ---------- análise ----------

    @app.post('/api/analyze', response_model=AnalysisResponse)
    async def analyze(request: Request, image: UploadFile = File(...), consent: bool = Form(False)):
        try:
            throttle(request, 'analyze')
            if not consent:
                raise HTTPException(400, 'Confirme o envio da imagem para análise com consent=true.')
            require_detector()
            # A foto é borrada antes de sair para o Gemini, não só antes de ser salva.
            clean = await clean_photo(image)
            try:
                return await run_in_threadpool(provider.analyze, clean.data)
            except ProviderError as exc:
                raise HTTPException(exc.status, str(exc)) from None
        finally:
            await image.close()

    # ---------- erros do celular ----------

    @app.post('/api/client-errors', status_code=204)
    def report_client_error(request: Request, error: ClientError = Body(...)):
        """Falhas no aparelho chegam aqui e aparecem no log do servidor."""
        if limits['errors'].check(request.state.user or (request.client.host if request.client else '?')):
            return Response(status_code=204)
        entry = error.model_dump() | {'at': datetime.now(timezone.utc).isoformat(), 'user': request.state.user}
        client_errors.append(entry)
        log.warning('Erro no celular (%s, %s): %s em %s:%s', entry['user'] or '-', entry['app_version'] or '-',
                    entry['message'], entry['source'], entry['line'])
        return Response(status_code=204)

    @app.get('/api/client-errors')
    def list_client_errors():
        """Últimos 200 erros desde que o servidor subiu."""
        return list(reversed(client_errors))

    return app


app = create_app()
