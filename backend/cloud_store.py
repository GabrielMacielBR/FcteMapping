"""Supabase REST: metadados PostgreSQL e JPEG em bucket privado, sem SDK extra."""
from uuid import UUID

import httpx

from .config import Settings
from .records import RecordInput, RecordStore, record_payload
from .schemas import Privacy


class StoreError(Exception):
    """Erro seguro para a interface: nunca inclui a resposta bruta ou credenciais."""


class SupabaseStore:
    def __init__(self, settings: Settings, transport=None):
        self.url = settings.supabase_url.rstrip('/')
        self.bucket = settings.supabase_bucket
        self.transport = transport
        key = settings.supabase_secret_key.get_secret_value()
        self.headers = {'apikey': key}
        # Chaves novas não são JWTs. Somente a chave legada usa Bearer.
        if not key.startswith('sb_secret_'):
            self.headers['Authorization'] = f'Bearer {key}'

    def request(self, method, path, *, allow_missing=False, **kwargs):
        try:
            with httpx.Client(base_url=self.url, headers=self.headers, timeout=30,
                              transport=self.transport, follow_redirects=False) as client:
                response = client.request(method, path, **kwargs)
            if allow_missing and response.status_code == 404:
                return None
            if response.status_code in (401, 403):
                raise StoreError('Supabase recusou o acesso. Confira a chave secreta e as permissões no backend.')
            if response.status_code == 429:
                raise StoreError('Limite do Supabase atingido. Confira as cotas e tente mais tarde.')
            if not response.is_success:
                raise StoreError('Falha no Supabase. Confira se o projeto está ativo, o SQL foi executado e o bucket privado existe.')
            return response
        except httpx.RequestError:
            raise StoreError('Não foi possível confirmar a operação no Supabase. Confira a conexão e a lista antes de repetir.') from None

    def json(self, response):
        try:
            return response.json()
        except ValueError:
            raise StoreError('Resposta inválida do armazenamento. Tente novamente mais tarde.') from None

    def row(self, record_id):
        record_id = str(UUID(record_id))
        response = self.request('GET', '/rest/v1/collections', params={
            'id': f'eq.{record_id}', 'select': 'id,payload,photo_path,state', 'limit': 1,
        })
        rows = self.json(response)
        return rows[0] if rows else None

    def find(self, client_id: str | None):
        """Reenvio da mesma coleta devolve o registro já salvo em vez de duplicar."""
        if not client_id:
            return None
        response = self.request('GET', '/rest/v1/collections', params={
            'client_id': f'eq.{UUID(client_id)}', 'state': 'eq.ready', 'select': 'payload', 'limit': 1,
        })
        rows = self.json(response)
        return rows[0]['payload'] if rows else None

    def remove_object(self, path):
        self.request('DELETE', f'/storage/v1/object/{self.bucket}', json={'prefixes': [path]})

    def save(self, record: RecordInput, photo: bytes, privacy: Privacy | None = None, extra: dict | None = None):
        client_id = str(record.client_id) if record.client_id else None
        existing = self.find(client_id)
        if existing:
            return existing | {'duplicate': True}
        payload = record_payload(record, privacy, extra)
        path = f"{payload['id']}.jpg"
        # Uma linha provisória permite localizar operações interrompidas sem expô-las como salvas.
        try:
            self.request('POST', '/rest/v1/collections', json={
                'id': payload['id'], 'payload': payload, 'photo_path': path,
                'photo_bytes': len(photo), 'state': 'uploading', 'client_id': client_id,
            }, headers={'Prefer': 'return=minimal'})
        except StoreError:
            # Pode ser a restrição de client_id: outro envio da mesma coleta chegou antes.
            duplicate = self.find(client_id)
            if duplicate:
                return duplicate | {'duplicate': True}
            raise
        try:
            self.request('POST', f'/storage/v1/object/{self.bucket}/{path}', content=photo,
                         headers={'Content-Type': 'image/jpeg', 'x-upsert': 'false'})
            self.request('PATCH', '/rest/v1/collections',
                         params={'id': f"eq.{payload['id']}"}, json={'state': 'ready'},
                         headers={'Prefer': 'return=minimal'})
        except StoreError:
            # Banco e Storage não compartilham transação: compensação de melhor esforço.
            # Se a rede impedir a limpeza, a linha provisória fica para reconciliação.
            try:
                self.remove_object(path)
                self.request('DELETE', '/rest/v1/collections', params={'id': f"eq.{payload['id']}"})
            except StoreError:
                pass
            raise
        return payload

    def list(self):
        result = []
        offset = 0
        while True:
            response = self.request('GET', '/rest/v1/collections', params={
                'state': 'eq.ready', 'select': 'payload', 'order': 'created_at.desc,id.desc',
                'limit': 500, 'offset': offset,
            })
            page = self.json(response)
            result.extend(row['payload'] for row in page)
            if len(page) < 500:
                return result
            offset += len(page)

    def photo(self, record_id):
        row = self.row(record_id)
        if not row or row['state'] != 'ready':
            return None
        response = self.request('GET', f"/storage/v1/object/authenticated/{self.bucket}/{row['photo_path']}", allow_missing=True)
        return response.content if response is not None else None

    def delete(self, record_id):
        row = self.row(record_id)
        if not row:
            return False
        # Mantém a referência no banco caso a remoção de arquivo falhe, para permitir repetir.
        self.remove_object(row['photo_path'])
        self.request('DELETE', '/rest/v1/collections', params={'id': f'eq.{record_id}'})
        return True


def get_store(settings: Settings):
    return SupabaseStore(settings) if settings.storage_provider == 'supabase' else RecordStore(settings.data_dir)
