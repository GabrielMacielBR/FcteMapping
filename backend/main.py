import base64
import secrets
from urllib.parse import urlsplit
from uuid import UUID

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse, Response
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool

from .config import Settings
from .faces import FaceRedactor
from .images import ImageError, Sanitized, sanitize_image, supported_upload
from .providers import ProviderError, get_provider
from .schemas import AnalysisResponse, Privacy
from .records import RecordInput, geojson, suggestions
from .cloud_store import StoreError, get_store
from .web import mount_frontend
from .buildings import BuildingCatalog, BuildingLookup


def content_security_policy(settings: Settings) -> str:
    """Permite só o necessário: o próprio servidor e o host de mosaicos configurado."""
    tiles = urlsplit(settings.map_tile_url)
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
        f"connect-src 'self' {host}".strip(),
        "worker-src 'self'",
        "manifest-src 'self'",
    ])


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings()
    app = FastAPI(title='Coleta FCTE — preparação Gemini', version='0.2.0')
    provider = get_provider(settings)
    store = get_store(settings)
    buildings = BuildingCatalog(settings.building_catalog_path)
    redactor = FaceRedactor(settings.face_model_path if settings.face_blur != 'off' else None)
    policy = content_security_policy(settings)

    def face_status():
        if settings.face_blur == 'off':
            return {'mode': 'off', 'engine': 'desativado', 'available': False,
                    'message': 'Censura automática desligada no servidor (FACE_BLUR=off).'}
        if redactor.available:
            return {'mode': settings.face_blur, 'engine': redactor.engine, 'available': True,
                    'message': 'Rostos são borrados automaticamente no servidor, antes de salvar '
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

    @app.exception_handler(StoreError)
    async def storage_error(request, exc):
        return JSONResponse({'detail': str(exc)}, status_code=503)

    @app.middleware('http')
    async def protect(request: Request, call_next):
        if request.url.path == '/ping':
            return JSONResponse({'status': 'ok'})
        password = settings.app_password.get_secret_value()
        if password:
            try:
                scheme, encoded = request.headers.get('authorization', '').split(' ', 1)
                username, supplied = base64.b64decode(encoded, validate=True).decode().split(':', 1)
                valid = (scheme.lower() == 'basic'
                         and secrets.compare_digest(username.encode(), settings.app_username.encode())
                         and secrets.compare_digest(supplied.encode(), password.encode()))
            except (ValueError, UnicodeError):
                valid = False
            if not valid:
                return Response(status_code=401, headers={'WWW-Authenticate': 'Basic realm="Coleta FCTE", charset="UTF-8"'})
        if request.method not in {'GET', 'HEAD', 'OPTIONS'}:
            origin = request.headers.get('origin')
            if (origin and urlsplit(origin).netloc != request.headers.get('host')) or request.headers.get('sec-fetch-site') == 'cross-site':
                return JSONResponse({'detail': 'Origem não autorizada.'}, status_code=403)
            try:
                if int(request.headers.get('content-length', '0')) > settings.max_image_bytes + 262144:
                    return JSONResponse({'detail': 'Envio excede o limite de tamanho.'}, status_code=413)
            except ValueError:
                return Response(status_code=400)
        response = await call_next(request)
        response.headers['Cache-Control'] = 'no-store'
        response.headers['X-Content-Type-Options'] = 'nosniff'
        response.headers['Referrer-Policy'] = 'same-origin'
        response.headers['Content-Security-Policy'] = policy
        response.headers['Permissions-Policy'] = 'geolocation=(self), camera=(self)'
        return response
    mount_frontend(app, settings)

    @app.post('/api/buildings/suggest')
    def suggest_building(point: BuildingLookup):
        return buildings.suggest(point)

    @app.get('/api/buildings')
    def building_names():
        """Baixado uma vez e guardado no celular para autocompletar sem rede."""
        return {'names': buildings.names()}

    @app.get('/api/suggestions')
    def collection_suggestions():
        """Nomes, prédios, andares e etiquetas já usados, para digitar menos."""
        return suggestions(store.list())

    @app.get('/health')
    def health():
        return {
            'status': 'ok', 'provider': settings.vision_provider,
            'model': settings.vision_model if settings.vision_provider == 'gemini' else 'simulacao-v1',
            'simulated': settings.vision_provider == 'mock',
            'credentials_configured': bool(settings.gemini_api_key.get_secret_value().strip()),
            'max_image_bytes': settings.max_image_bytes,
            'timeout_seconds': settings.vision_timeout_seconds,
            'map_tile_url': settings.map_tile_url,
            'map_attribution': settings.map_attribution,
            'storage_provider': settings.storage_provider,
            'app_version': settings.app_version,
            'offline_tile_budget': settings.offline_tile_budget,
            'faces': face_status(),
        }

    @app.post('/api/records')
    async def save_record(image: UploadFile = File(...), data: str = Form(...),
                          analyze: bool = Form(False)):
        """Salva uma coleta. Reenviar o mesmo client_id devolve o registro já salvo."""
        try:
            if len(data) > 100000:
                raise HTTPException(413, 'Dados do registro muito grandes.')
            try:
                record = RecordInput.model_validate_json(data)
            except ValidationError:
                raise HTTPException(422, 'Informe os campos obrigatórios e uma localização válida e confirmada antes de salvar.') from None
            require_detector()
            existing = await run_in_threadpool(store.find, str(record.client_id) if record.client_id else None)
            if existing:
                return JSONResponse(existing | {'duplicate': True}, status_code=200)
            clean = await clean_photo(image)
            extra: dict = {}
            if analyze and record.analysis is None:
                # A análise é um extra: se falhar, a coleta ainda precisa ser salva.
                try:
                    record.analysis = await run_in_threadpool(provider.analyze, clean.data)
                except ProviderError as exc:
                    extra['analysis_error'] = str(exc)
            privacy = Privacy(faces_blurred=clean.faces_blurred, engine=clean.engine)
            saved = await run_in_threadpool(store.save, record, clean.data, privacy, extra)
            return JSONResponse(saved, status_code=200 if saved.get('duplicate') else 201)
        finally:
            await image.close()

    @app.get('/api/records')
    def records():
        return store.list()

    @app.get('/api/export.geojson')
    def export_geojson():
        return JSONResponse(geojson(store.list()), media_type='application/geo+json',
                            headers={'Content-Disposition': 'attachment; filename="coletas.geojson"'})

    @app.get('/api/records/{record_id}/photo')
    def record_photo(record_id: UUID):
        photo = store.photo(str(record_id))
        if photo is None:
            raise HTTPException(404, 'Registro não encontrado.')
        return Response(photo, media_type='image/jpeg')

    @app.delete('/api/records/{record_id}', status_code=204)
    def delete_record(record_id: UUID):
        if not store.delete(str(record_id)):
            raise HTTPException(404, 'Registro não encontrado.')
        return Response(status_code=204)

    @app.post('/api/analyze', response_model=AnalysisResponse)
    async def analyze(image: UploadFile = File(...), consent: bool = Form(False)):
        try:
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

    return app


app = create_app()
