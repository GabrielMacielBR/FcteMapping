import hashlib
import json
import sys
import zipfile

import httpx
import pytest

from scripts import export_dataset


def test_exports_every_photo_with_hashes(tmp_path, monkeypatch):
    record_id = '11111111-1111-4111-8111-111111111111'
    record = {'id': record_id, 'name': 'Teste fictício', 'photo_count': 2}
    output = tmp_path / 'coletas-test.zip'
    real_client = httpx.Client

    def handle(request):
        assert request.headers['authorization'].startswith('Basic ')
        if request.url.path == '/api/records':
            return httpx.Response(200, json=[record])
        assert request.url.path == f'/api/records/{record_id}/photo'
        return httpx.Response(200, content=f"foto-{request.url.params['index']}".encode())
    monkeypatch.setattr(export_dataset.httpx, 'Client', lambda **kwargs: real_client(transport=httpx.MockTransport(handle), **kwargs))
    monkeypatch.setattr(export_dataset, 'getpass', lambda prompt: 'fake-team-password')
    monkeypatch.setattr(sys, 'argv', ['export_dataset.py', '--url', 'https://app.example', '--output', str(output)])
    export_dataset.main()
    with zipfile.ZipFile(output) as archive:
        assert json.loads(archive.read('records.json')) == [record]
        assert archive.read(f'photos/{record_id}.jpg') == b'foto-0'
        assert archive.read(f'photos/{record_id}-1.jpg') == b'foto-1'
        manifest = json.loads(archive.read('manifest.json'))
        assert [p['sha256'] for p in manifest['photos']] == [hashlib.sha256(b'foto-0').hexdigest(), hashlib.sha256(b'foto-1').hexdigest()]
    assert not output.with_suffix('.zip.partial').exists()


def test_export_rejects_insecure_remote_url(monkeypatch):
    monkeypatch.setattr(sys, 'argv', ['export_dataset.py', '--url', 'http://remote.example'])
    with pytest.raises(SystemExit):
        export_dataset.main()
