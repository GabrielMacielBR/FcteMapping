"""Supabase REST: metadados PostgreSQL e JPEG em bucket privado, sem SDK extra."""
from datetime import datetime, timezone
import logging
import re
from uuid import UUID

import httpx

from .config import Settings
from .records import RecordInput, RecordStore, record_payload
from .schemas import Privacy

log = logging.getLogger('coleta.storage')


def storage_failure(response: httpx.Response, method: str, path: str) -> 'StoreError':
    """Classifica erros sem repassar corpo, credenciais ou identificadores de fotos."""
    try:
        body = response.json()
    except ValueError:
        body = {}
    if not isinstance(body, dict):
        body = {}
    raw_code = str(body.get('code') or body.get('statusCode') or '')
    code = raw_code if re.fullmatch(r'[A-Za-z0-9_]{1,32}', raw_code) else ''
    storage = path.startswith('/storage/v1/')
    table = next((name for name in ('collections', 'plantas', 'propostas')
                  if path == f'/rest/v1/{name}'), None)
    resource = f'tabela {table}' if table else 'Storage de fotos' if storage else 'API de dados'
    action = {'GET': 'consulta', 'POST': 'gravação', 'PUT': 'substituição',
              'PATCH': 'atualização', 'DELETE': 'remoção'}.get(method, 'operação')
    detail = f'Etapa: {action} em {resource}; HTTP {response.status_code}' + (f'; código {code}' if code else '')
    log.warning('Falha Supabase: metodo=%s recurso=%s http=%s codigo=%s',
                method, resource, response.status_code, code or '-')
    if response.status_code in (401, 403) or code in {'401', '403', '42501'}:
        message = 'Supabase recusou o acesso. Confira a chave secreta e as permissões no backend.'
    elif response.status_code == 429:
        message = 'Limite do Supabase atingido. Confira as cotas e tente mais tarde.'
    elif code in {'42P01', 'PGRST205'}:
        message = f'A {resource} não foi encontrada no Supabase. Execute supabase/setup.sql no projeto usado pela coleta.'
    elif code in {'42703', 'PGRST204'}:
        message = f'O esquema da {resource} está desatualizado: falta uma coluna exigida pelo app. Execute supabase/setup.sql no projeto usado pela coleta.'
    elif storage and (code in {'NoSuchBucket', 'BucketNotFound'}
                      or 'bucket not found' in str(body.get('message', '')).lower()):
        message = 'O bucket de fotos configurado não foi encontrado no Supabase. Confira SUPABASE_BUCKET e o bucket privado criado por supabase/setup.sql.'
    elif storage and (response.status_code == 413 or code in {'413', 'EntityTooLarge'}):
        message = 'O Supabase recusou a foto por tamanho. Confira o limite do bucket configurado.'
    elif code == '23505':
        message = 'O Supabase encontrou um registro ou arquivo duplicado. Confira se a coleta já aparece na lista antes de repetir.'
    elif response.status_code >= 500:
        message = 'O Supabase não conseguiu concluir a operação. Confira o estado do projeto e tente novamente.'
    else:
        message = 'O Supabase recusou a operação de armazenamento.'
    return StoreError(f'{message} ({detail}.)')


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
            if not response.is_success:
                raise storage_failure(response, method, path)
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

    def get(self, record_id):
        row = self.row(record_id)
        return row['payload'] if row and row['state'] == 'ready' else None

    @staticmethod
    def photo_paths(record_id: str, count: int) -> list[str]:
        """Principal em <id>.jpg; adicionais em <id>-1.jpg, <id>-2.jpg…"""
        return [f'{record_id}.jpg'] + [f'{record_id}-{index}.jpg' for index in range(1, max(1, count))]

    def save(self, record: RecordInput, photo: bytes, privacy: Privacy | None = None, extra: dict | None = None,
             extra_photos: list[bytes] = ()):
        client_id = str(record.client_id) if record.client_id else None
        existing = self.find(client_id)
        if existing:
            return existing | {'duplicate': True}
        payload = record_payload(record, privacy, extra, photo_count=1 + len(extra_photos))
        path = f"{payload['id']}.jpg"
        paths = self.photo_paths(payload['id'], payload['photo_count'])
        # Uma linha provisória permite localizar operações interrompidas sem expô-las como salvas.
        try:
            self.request('POST', '/rest/v1/collections', json={
                'id': payload['id'], 'payload': payload, 'photo_path': path,
                'photo_bytes': len(photo), 'state': 'uploading', 'client_id': client_id,
            }, headers={'Prefer': 'return=minimal'})
        except StoreError as original_error:
            # Pode ser a restrição de client_id: outro envio da mesma coleta chegou antes.
            try:
                duplicate = self.find(client_id)
            except StoreError:
                raise original_error from None
            if duplicate:
                return duplicate | {'duplicate': True}
            raise
        try:
            for object_path, data in zip(paths, [photo, *extra_photos]):
                self.request('POST', f'/storage/v1/object/{self.bucket}/{object_path}', content=data,
                             headers={'Content-Type': 'image/jpeg', 'x-upsert': 'false'})
            self.request('PATCH', '/rest/v1/collections',
                         params={'id': f"eq.{payload['id']}"}, json={'state': 'ready'},
                         headers={'Prefer': 'return=minimal'})
        except StoreError:
            # Banco e Storage não compartilham transação: compensação de melhor esforço.
            # Se a rede impedir a limpeza, a linha provisória fica para reconciliação.
            try:
                self.request('DELETE', f'/storage/v1/object/{self.bucket}', json={'prefixes': paths})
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

    def update(self, record_id, payload) -> bool:
        if not self.get(record_id):
            return False
        self.request('PATCH', '/rest/v1/collections', params={'id': f'eq.{UUID(record_id)}'},
                     json={'payload': payload}, headers={'Prefer': 'return=minimal'})
        return True

    def photo(self, record_id, index: int = 0):
        row = self.row(record_id)
        if not row or row['state'] != 'ready' or index >= (row['payload'].get('photo_count') or 1):
            return None
        path = self.photo_paths(row['id'], index + 1)[index]
        response = self.request('GET', f"/storage/v1/object/authenticated/{self.bucket}/{path}", allow_missing=True)
        return response.content if response is not None else None

    def add_photo(self, record_id, index: int, data: bytes):
        """Foto enviada depois da coleta, em <id>-<index>.jpg (reenvio sobrescreve a mesma)."""
        path = self.photo_paths(str(UUID(record_id)), index + 1)[index]
        self.request('POST', f'/storage/v1/object/{self.bucket}/{path}', content=data,
                     headers={'Content-Type': 'image/jpeg', 'x-upsert': 'true'})

    def replace_photo(self, record_id, index: int, data: bytes) -> bool:
        row = self.row(record_id)
        if not row or row['state'] != 'ready' or index >= (row['payload'].get('photo_count') or 1):
            return False
        path = self.photo_paths(row['id'], index + 1)[index]
        # PUT sobrescreve o objeto: a versão sem censura deixa de existir no bucket.
        self.request('PUT', f'/storage/v1/object/{self.bucket}/{path}', content=data,
                     headers={'Content-Type': 'image/jpeg', 'x-upsert': 'true'})
        return True

    def delete(self, record_id):
        row = self.row(record_id)
        if not row:
            return False
        # Mantém a referência no banco caso a remoção de arquivo falhe, para permitir repetir.
        count = (row.get('payload') or {}).get('photo_count') or 1
        self.request('DELETE', f'/storage/v1/object/{self.bucket}', json={'prefixes': self.photo_paths(row['id'], count)})
        self.request('DELETE', '/rest/v1/collections', params={'id': f'eq.{record_id}'})
        return True

    def purge(self, before: datetime) -> int:
        """Apaga coletas antigas em lotes: primeiro as fotos, depois as linhas."""
        cutoff = before.astimezone(timezone.utc).isoformat()
        removed = 0
        while True:
            rows = self.json(self.request('GET', '/rest/v1/collections', params={
                'created_at': f'lt.{cutoff}', 'select': 'id,photo_path,photo_count:payload->photo_count', 'limit': 100,
            }))
            if not rows:
                return removed
            paths = [path for row in rows for path in self.photo_paths(row['id'], row.get('photo_count') or 1)]
            self.request('DELETE', f'/storage/v1/object/{self.bucket}', json={'prefixes': paths})
            ids = ','.join(str(UUID(row['id'])) for row in rows)
            self.request('DELETE', '/rest/v1/collections', params={'id': f'in.({ids})'})
            removed += len(rows)


def get_store(settings: Settings):
    return SupabaseStore(settings) if settings.storage_provider == 'supabase' else RecordStore(settings.data_dir)
