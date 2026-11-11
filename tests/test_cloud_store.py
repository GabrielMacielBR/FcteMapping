from datetime import datetime, timezone
import json
from uuid import uuid4

import httpx
import pytest

from backend.cloud_store import StoreError, SupabaseStore
from backend.config import Settings
from backend.records import RecordInput


def settings():
    return Settings(_env_file=None, storage_provider='supabase', supabase_url='https://test.supabase.co',
                    supabase_secret_key='sb_secret_fake_for_tests', vision_provider='mock')


def record():
    return RecordInput(name='Teste fictício', photo_source='gallery',
                       location={'latitude': -15.99, 'longitude': -48.04},
                       location_source='manual', location_confirmed=True)


def test_photo_not_in_database_and_secret_never_in_url():
    calls = []

    def handle(request):
        calls.append(request)
        assert request.headers['apikey'] == 'sb_secret_fake_for_tests'
        assert 'authorization' not in request.headers
        assert 'sb_secret' not in str(request.url)
        return httpx.Response(200, json={})
    result = SupabaseStore(settings(), httpx.MockTransport(handle)).save(record(), b'jpeg-pixels')
    assert [r.method for r in calls] == ['POST', 'POST', 'PATCH']
    metadata = json.loads(calls[0].content)
    assert metadata['state'] == 'uploading' and 'photo' not in metadata['payload']
    assert metadata['payload']['schema_version'] == result['schema_version']
    assert calls[1].content == b'jpeg-pixels'


def test_failed_upload_rolls_back_without_leaking_details():
    methods = []

    def handle(request):
        methods.append((request.method, request.url.path))
        if request.method == 'POST' and '/storage/' in request.url.path:
            return httpx.Response(500, json={'message': 'secret details'})
        return httpx.Response(200, json={})
    with pytest.raises(StoreError) as error:
        SupabaseStore(settings(), httpx.MockTransport(handle)).save(record(), b'pixels')
    assert 'secret details' not in str(error.value)
    assert methods[-2:] == [('DELETE', '/storage/v1/object/campus-photos'), ('DELETE', '/rest/v1/collections')]


def test_purge_deletes_photos_then_rows_in_batches():
    old = [{'id': str(uuid4()), 'photo_path': 'x.jpg'} for _ in range(2)]
    pending = [old]
    calls = []

    def handle(request):
        calls.append((request.method, request.url.path, dict(request.url.params), request.content))
        if request.method == 'GET':
            return httpx.Response(200, json=pending.pop(0) if pending else [])
        return httpx.Response(200, json={})
    removed = SupabaseStore(settings(), httpx.MockTransport(handle)).purge(datetime(2026, 1, 1, tzinfo=timezone.utc))
    assert removed == 2
    assert calls[0][2]['created_at'] == 'lt.2026-01-01T00:00:00+00:00'
    assert calls[1][:2] == ('DELETE', '/storage/v1/object/campus-photos')
    assert calls[2][2]['id'] == f"in.({old[0]['id']},{old[1]['id']})"


def test_extra_photos_go_to_numbered_objects_and_are_deleted_together():
    calls = []

    def handle(request):
        calls.append((request.method, request.url.path, request.content))
        return httpx.Response(200, json={})
    store = SupabaseStore(settings(), httpx.MockTransport(handle))
    saved = store.save(record(), b'main', extra_photos=[b'one', b'two'])
    uploads = [(path, content) for method, path, content in calls if method == 'POST' and '/storage/' in path]
    assert uploads == [(f"/storage/v1/object/campus-photos/{saved['id']}.jpg", b'main'),
                       (f"/storage/v1/object/campus-photos/{saved['id']}-1.jpg", b'one'),
                       (f"/storage/v1/object/campus-photos/{saved['id']}-2.jpg", b'two')]
    assert saved['photo_count'] == 3


def row_store(payload, calls):
    def handle(request):
        calls.append((request.method, request.url.path, request.content))
        if request.method == 'GET' and request.url.path == '/rest/v1/collections':
            return httpx.Response(200, json=[{'id': payload['id'], 'payload': payload,
                                              'photo_path': f"{payload['id']}.jpg", 'state': 'ready'}])
        return httpx.Response(200, json={})
    return SupabaseStore(settings(), httpx.MockTransport(handle))


def test_update_replace_and_delete_all_photos():
    payload = {'id': str(uuid4()), 'photo_count': 2, 'name': 'x'}
    calls = []
    store = row_store(payload, calls)
    assert store.update(payload['id'], payload | {'name': 'y'})
    patch = next(c for c in calls if c[0] == 'PATCH')
    assert json.loads(patch[2])['payload']['name'] == 'y'
    assert store.replace_photo(payload['id'], 1, b'censored')
    put = next(c for c in calls if c[0] == 'PUT')
    assert put[1].endswith(f"{payload['id']}-1.jpg") and put[2] == b'censored'
    assert not store.replace_photo(payload['id'], 2, b'x')
    calls.clear()
    assert store.delete(payload['id'])
    removal = next(c for c in calls if c[0] == 'DELETE' and '/storage/' in c[1])
    assert json.loads(removal[2])['prefixes'] == [f"{payload['id']}.jpg", f"{payload['id']}-1.jpg"]
