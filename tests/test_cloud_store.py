from io import BytesIO
import json
from unittest.mock import patch
from uuid import uuid4

from fastapi.testclient import TestClient
import httpx
from PIL import Image
from pydantic import SecretStr, ValidationError
import pytest

from backend.cloud_store import StoreError, SupabaseStore, get_store
from backend.config import Settings
from backend.main import create_app
from backend.records import RecordInput, RecordStore


def settings(**fields):
    return Settings(_env_file=None, storage_provider='supabase', supabase_url='https://test.supabase.co',
                    supabase_secret_key='sb_secret_fake_for_tests', vision_provider='mock', **fields)


def record():
    return RecordInput(name='Teste fictício', photo_source='gallery')


def test_photo_not_in_database_and_secret_never_in_url():
    calls = []
    def handle(request):
        calls.append(request)
        assert request.headers['apikey'] == 'sb_secret_fake_for_tests'
        assert 'authorization' not in request.headers
        assert 'sb_secret' not in str(request.url)
        return httpx.Response(200, json={})
    store = SupabaseStore(settings(), httpx.MockTransport(handle))
    result = store.save(record(), b'jpeg-pixels')
    assert [r.method for r in calls] == ['POST', 'POST', 'PATCH']
    metadata = json.loads(calls[0].content)
    assert metadata['state'] == 'uploading'
    assert metadata['photo_bytes'] == 11
    assert 'photo' not in metadata['payload']
    assert metadata['photo_path'] == f"{result['id']}.jpg"
    assert calls[1].content == b'jpeg-pixels'
    assert calls[1].headers['content-type'] == 'image/jpeg'
    assert json.loads(calls[2].content) == {'state': 'ready'}


def test_failed_upload_rolls_back_row_and_object():
    methods = []
    def handle(request):
        methods.append((request.method, request.url.path))
        if request.method == 'POST' and '/storage/' in request.url.path:
            return httpx.Response(500, json={'message': 'secret details'})
        return httpx.Response(200, json={})
    store = SupabaseStore(settings(), httpx.MockTransport(handle))
    with pytest.raises(StoreError) as error:
        store.save(record(), b'pixels')
    assert 'secret details' not in str(error.value)
    assert methods[-2:] == [('DELETE', '/storage/v1/object/campus-photos'), ('DELETE', '/rest/v1/collections')]


def test_failed_cleanup_preserves_actionable_storage_error():
    def handle(request):
        return httpx.Response(200 if request.url.path == '/rest/v1/collections' else 503, json={})
    with pytest.raises(StoreError):
        SupabaseStore(settings(), httpx.MockTransport(handle)).save(record(), b'pixels')


def test_private_photo_read():
    record_id = str(uuid4())
    def handle(request):
        if request.url.path.startswith('/rest/'):
            return httpx.Response(200, json=[{'id': record_id, 'photo_path': f'{record_id}.jpg', 'state': 'ready'}])
        assert request.url.path == f'/storage/v1/object/authenticated/campus-photos/{record_id}.jpg'
        return httpx.Response(200, content=b'private-jpeg')
    assert SupabaseStore(settings(), httpx.MockTransport(handle)).photo(record_id) == b'private-jpeg'


def test_missing_photo_and_provisional_record_not_exposed():
    store = SupabaseStore(settings(), httpx.MockTransport(lambda r: httpx.Response(200, json=[])))
    assert store.photo(str(uuid4())) is None
    assert store.delete(str(uuid4())) is False


def test_list_paginates_and_filters_provisional_rows():
    offsets = []
    def handle(request):
        assert request.url.params['state'] == 'eq.ready'
        offsets.append(int(request.url.params['offset']))
        count = 500 if offsets[-1] == 0 else 1
        return httpx.Response(200, json=[{'payload': {'id': str(i)}} for i in range(count)])
    result = SupabaseStore(settings(), httpx.MockTransport(handle)).list()
    assert len(result) == 501
    assert offsets == [0, 500]


def test_delete_photo_before_row():
    record_id = str(uuid4())
    calls = []
    def handle(request):
        calls.append(request)
        return httpx.Response(200, json=[{'id': record_id, 'state': 'ready', 'photo_path': f'{record_id}.jpg'}] if request.method == 'GET' else {})
    assert SupabaseStore(settings(), httpx.MockTransport(handle)).delete(record_id)
    assert '/storage/' in calls[1].url.path
    assert calls[2].method == 'DELETE' and '/rest/' in calls[2].url.path


@pytest.mark.parametrize('status', [401, 403, 429, 500])
def test_cloud_errors_are_safe(status):
    store = SupabaseStore(settings(), httpx.MockTransport(lambda r: httpx.Response(status, json={'secret': 'never show'})))
    with pytest.raises(StoreError) as error:
        store.list()
    assert 'never show' not in str(error.value)
    assert 'sb_secret' not in str(error.value)


def test_storage_network_failure():
    def handle(request):
        raise httpx.ConnectError('private-details')
    with pytest.raises(StoreError, match='confirmar'):
        SupabaseStore(settings(), httpx.MockTransport(handle)).list()


def test_legacy_key_uses_bearer():
    config = settings()
    config.supabase_secret_key = SecretStr('legacy-test-key')
    def handle(request):
        assert request.headers['authorization'] == 'Bearer legacy-test-key'
        return httpx.Response(200, json=[])
    assert SupabaseStore(config, httpx.MockTransport(handle)).list() == []


def test_api_reports_cloud_failure_without_silent_sqlite_fallback():
    with patch('backend.main.get_store') as factory:
        factory.return_value.list.side_effect = StoreError('Falha segura de armazenamento.')
        with TestClient(create_app(settings())) as client:
            response = client.get('/api/records')
            assert response.status_code == 503
            assert response.json()['detail'] == 'Falha segura de armazenamento.'
            assert client.get('/health').json()['storage_provider'] == 'supabase'


def test_cloud_config_requires_credentials():
    with pytest.raises(ValidationError):
        Settings(_env_file=None, storage_provider='supabase')
    with pytest.raises(ValidationError):
        Settings(_env_file=None, storage_provider='supabase', supabase_url='http://insecure', supabase_secret_key='fake')
    assert isinstance(get_store(settings()), SupabaseStore)
    assert isinstance(get_store(Settings(_env_file=None, storage_provider='sqlite')), RecordStore)
