from io import BytesIO
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import httpx
import pytest
from fastapi.testclient import TestClient
from google.genai import errors
from PIL import Image

from backend.config import Settings
from backend.images import sanitize_image
from backend.main import create_app
from backend.providers import GeminiVisionProvider, ProviderError
from backend.schemas import VisionSuggestion


def settings(**kwargs):
    return Settings(_env_file=None, **kwargs)


def photo():
    output = BytesIO()
    exif = Image.Exif()
    exif[270] = 'metadado privado'
    Image.new('RGB', (32, 32), 'green').save(output, 'JPEG', exif=exif)
    return output.getvalue()


def test_mock_journey():
    with TestClient(create_app(settings())) as client:
        assert client.get('/health').json()['simulated'] is True
        response = client.post('/api/analyze', data={'consent': 'true'},
                               files={'image': ('foto.jpg', photo(), 'image/jpeg')})
        assert response.status_code == 200
        assert response.json()['simulated'] is True
        assert response.json()['requires_human_review'] is True
        assert 'SIMULAÇÃO' in response.json()['suggestion']['descricao_visual']


def test_removes_metadata():
    with Image.open(BytesIO(sanitize_image(photo()))) as clean:
        assert not clean.getexif()
        assert clean.format == 'JPEG'


@pytest.mark.parametrize(('raw', 'mime', 'consent', 'limit', 'status'), [
    (b'invalido', 'image/jpeg', 'true', 10000, 415),
    (b'invalido', 'text/plain', 'true', 10000, 415),
    (b'123456', 'image/jpeg', 'true', 5, 413),
    (b'123456', 'image/jpeg', 'false', 10000, 400),
])
def test_rejects_before_provider(raw, mime, consent, limit, status):
    with patch('backend.main.get_provider') as factory:
        with TestClient(create_app(settings(max_image_bytes=limit))) as client:
            response = client.post('/api/analyze', data={'consent': consent},
                                   files={'image': ('arquivo', raw, mime)})
            assert response.status_code == status
            factory.return_value.analyze.assert_not_called()


def test_missing_key_does_not_contact_google():
    with patch('backend.providers.genai.Client') as constructor:
        with TestClient(create_app(settings(vision_provider='gemini'))) as client:
            assert client.get('/health').json()['credentials_configured'] is False
            response = client.post('/api/analyze', data={'consent': 'true'},
                                   files={'image': ('foto.jpg', photo(), 'image/jpeg')})
            assert response.status_code == 503
            constructor.assert_not_called()


@pytest.mark.parametrize(('failure', 'status'), [
    (errors.ClientError(429, {'error': {'message': 'secret'}}), 429),
    (errors.ClientError(403, {'error': {'message': 'secret'}}), 503),
    (errors.ServerError(503, {'error': {'message': 'secret'}}), 502),
    (httpx.ReadTimeout('secret'), 504),
    (httpx.ConnectError('secret'), 503),
])
def test_provider_errors_are_sanitized(failure, status):
    with patch('backend.providers.genai.Client') as constructor:
        client = constructor.return_value.__enter__.return_value
        client.models.generate_content.side_effect = failure
        with pytest.raises(ProviderError) as error:
            GeminiVisionProvider(settings(gemini_api_key='fake-test-key')).analyze(photo())
        assert error.value.status == status
        assert 'secret' not in str(error.value)


def test_invalid_structured_output():
    with patch('backend.providers.genai.Client') as constructor:
        client = constructor.return_value.__enter__.return_value
        client.models.generate_content.return_value = SimpleNamespace(text='{}')
        with pytest.raises(ProviderError, match='inválida'):
            GeminiVisionProvider(settings(gemini_api_key='fake-test-key')).analyze(photo())


def test_gemini_adapter_and_schema():
    suggestion = {
        'categoria_sugerida': 'desconhecido', 'descricao_visual': 'Não verificado.',
        'objetos': [], 'textos_visiveis': [], 'limitacoes': ['Revisar.'],
    }
    import json
    with patch('backend.providers.genai.Client') as constructor:
        client = constructor.return_value.__enter__.return_value
        client.models.generate_content.return_value = SimpleNamespace(
            text=json.dumps(suggestion), usage_metadata=None,
        )
        result = GeminiVisionProvider(settings(gemini_api_key='fake-test-key')).analyze(photo())
        assert result.simulated is False
        assert result.suggestion.categoria_sugerida == 'desconhecido'
        call = client.models.generate_content.call_args
        assert call.kwargs['model'] == 'gemini-3.5-flash-lite'
        assert call.kwargs['config'].response_mime_type == 'application/json'
        assert call.kwargs['config'].response_json_schema == VisionSuggestion.model_json_schema()
