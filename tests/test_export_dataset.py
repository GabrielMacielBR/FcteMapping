import hashlib
import json
import sys
import zipfile

import httpx
import pytest

from scripts import export_dataset


def test_exports_metadata_and_matching_photo_without_supabase_credentials(tmp_path, monkeypatch):
    record_id = '11111111-1111-4111-8111-111111111111'
    record = {'id': record_id, 'name': 'Teste fictício', 'location': None}
    output = tmp_path / 'coletas-test.zip'
    real_client = httpx.Client
    def handle(request):
        assert request.headers['authorization'].startswith('Basic ')
        if request.url.path == '/api/records':
            return httpx.Response(200, json=[record])
        assert request.url.path == f'/api/records/{record_id}/photo'
        return httpx.Response(200, content=b'jpeg-test-bytes')
    monkeypatch.setattr(export_dataset.httpx, 'Client', lambda **kwargs: real_client(transport=httpx.MockTransport(handle), **kwargs))
    monkeypatch.setattr(export_dataset, 'getpass', lambda prompt: 'fake-team-password')
    monkeypatch.setattr(sys, 'argv', ['export_dataset.py', '--url', 'https://app.example', '--output', str(output)])
    export_dataset.main()
    with zipfile.ZipFile(output) as archive:
        assert json.loads(archive.read('records.json')) == [record]
        assert archive.read(f'photos/{record_id}.jpg') == b'jpeg-test-bytes'
        manifest = json.loads(archive.read('manifest.json'))
        assert manifest['photos'][0]['sha256'] == hashlib.sha256(b'jpeg-test-bytes').hexdigest()
    assert not output.with_suffix('.zip.partial').exists()


def test_export_rejects_insecure_remote_url(tmp_path, monkeypatch):
    monkeypatch.setattr(sys, 'argv', ['export_dataset.py', '--url', 'http://remote.example'])
    with pytest.raises(SystemExit):
        export_dataset.main()
