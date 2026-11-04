from pathlib import Path
import base64
import secrets
from urllib.parse import urlsplit
from uuid import UUID

from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response
from pydantic import ValidationError
from fastapi.staticfiles import StaticFiles
from starlette.concurrency import run_in_threadpool

from .config import Settings
from .images import ImageError, sanitize_image
from .providers import ProviderError, get_provider
from .schemas import AnalysisResponse
from .records import RecordInput, geojson
from .cloud_store import StoreError, get_store


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or Settings()
    app = FastAPI(title='Coleta FCTE — preparação Gemini', version='0.1.0')
    provider = get_provider(settings)
    store = get_store(settings)

    @app.exception_handler(StoreError)
    async def storage_error(request, exc):
        return JSONResponse({'detail': str(exc)}, status_code=503)

    @app.middleware('http')
    async def protect(request, call_next):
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
        response.headers['Permissions-Policy'] = 'geolocation=(self), camera=(self)'
        return response
    static_dir = Path(__file__).resolve().parent / 'static'
    app.mount('/static', StaticFiles(directory=static_dir), name='static')

    @app.get('/', include_in_schema=False)
    def home():
        return FileResponse(static_dir / 'index.html')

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
        }

    @app.post('/api/records', status_code=201)
    async def save_record(image: UploadFile = File(...), data: str = Form(...)):
        try:
            if len(data) > 100000:
                raise HTTPException(413, 'Dados do registro muito grandes.')
            try:
                record = RecordInput.model_validate_json(data)
            except ValidationError:
                raise HTTPException(422, 'Confira os campos e confirme a localização antes de salvar.') from None
            if image.content_type not in {'image/jpeg', 'image/png', 'image/webp'}:
                raise HTTPException(415, 'Use JPEG, PNG ou WebP.')
            raw = await image.read(settings.max_image_bytes + 1)
            if len(raw) > settings.max_image_bytes:
                raise HTTPException(413, 'Imagem maior que o limite configurado.')
            try:
                clean = await run_in_threadpool(sanitize_image, raw)
            except ImageError as exc:
                raise HTTPException(415, str(exc)) from None
            return await run_in_threadpool(store.save, record, clean)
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
            if image.content_type not in {'image/jpeg', 'image/png', 'image/webp'}:
                raise HTTPException(415, 'Use uma imagem JPEG, PNG ou WebP.')
            raw = await image.read(settings.max_image_bytes + 1)
            if len(raw) > settings.max_image_bytes:
                raise HTTPException(413, 'Imagem maior que o limite configurado (padrão: 10 MiB).')
            try:
                clean = await run_in_threadpool(sanitize_image, raw)
                return await run_in_threadpool(provider.analyze, clean)
            except ImageError as exc:
                raise HTTPException(415, str(exc)) from None
            except ProviderError as exc:
                raise HTTPException(exc.status, str(exc)) from None
        finally:
            await image.close()

    return app


app = create_app()
