"""Coletas: validação, SQLite local, edição com histórico, revisão e consultas."""
from datetime import datetime, timezone
from contextlib import contextmanager
from hashlib import sha256
from pathlib import Path
from typing import Literal
from uuid import UUID, uuid4
import json
import math
import sqlite3

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, model_validator

from .schemas import AnalysisResponse, Privacy

# Suba quando o formato salvo mudar. Registro sem o campo é da versão 1.
# 2: autor, privacy completo. 3: várias fotos, código, histórico e revisão por outra pessoa.
SCHEMA_VERSION = 3

CATEGORY = Field(default='desconhecido', pattern=r'^[a-z0-9_]{1,60}$')
# Campos que podem ser corrigidos depois de salvar. O resto é evidência de campo.
EDITABLE = ('name', 'building', 'floor', 'notes', 'tags', 'code', 'final_category', 'final_description', 'reviewed')
STATUSES = ('pending', 'reviewed', 'approved', 'returned')


class Point(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)


class GPSPoint(Point):
    accuracy: float | None = Field(default=None, ge=0)
    captured_at: AwareDatetime


def clean_tags(tags: list[str]) -> list[str]:
    cleaned, seen = [], set()
    for tag in tags:
        tag = tag.strip()[:40]
        if tag and tag.lower() not in seen:
            seen.add(tag.lower())
            cleaned.append(tag)
    return cleaned


class RecordInput(BaseModel):
    model_config = ConfigDict(extra='forbid')
    # Gerado no celular antes de entrar na fila: permite reenviar sem duplicar.
    client_id: UUID | None = None
    queued_at: AwareDatetime | None = None
    name: str = Field(min_length=1, max_length=160)
    building: str = Field(default='', max_length=100)
    floor: str = Field(default='', max_length=50)
    notes: str = Field(default='', max_length=3000)
    tags: list[str] = Field(default_factory=list, max_length=20)
    # Número de sala ou plaqueta de patrimônio, digitado ou lido por QR/código de barras.
    code: str = Field(default='', max_length=100)
    photo_source: Literal['camera', 'gallery']
    original_location: GPSPoint | None = None
    location: Point
    # exif: coordenada gravada pela câmera dentro da foto escolhida da galeria.
    location_source: Literal['gps', 'exif', 'manual', 'unknown'] = 'unknown'
    location_confirmed: bool = False
    analysis: AnalysisResponse | None = None
    reviewed: bool = False
    final_category: str = CATEGORY
    final_description: str = Field(default='', max_length=2000)
    # Versão do texto de finalidade e consentimento aceito por quem coletou.
    consent_version: str | None = Field(default=None, max_length=20)

    @model_validator(mode='after')
    def valid_tags(self):
        self.tags = clean_tags(self.tags)
        return self

    @model_validator(mode='after')
    def confirmed_location(self):
        if not self.location_confirmed or self.location_source == 'unknown':
            raise ValueError('Confirme a posição escolhida antes de salvar.')
        if self.location_source in ('gps', 'exif'):
            if not self.original_location:
                raise ValueError('Origem GPS exige a leitura original.')
            if self.location.model_dump() != self.original_location.model_dump(include={'latitude', 'longitude'}):
                raise ValueError('Ponto GPS diferente do original deve ter origem manual.')
        return self


class RecordEdit(BaseModel):
    """Correção posterior. Só os campos enviados mudam."""
    model_config = ConfigDict(extra='forbid')
    name: str | None = Field(default=None, min_length=1, max_length=160)
    building: str | None = Field(default=None, max_length=100)
    floor: str | None = Field(default=None, max_length=50)
    notes: str | None = Field(default=None, max_length=3000)
    tags: list[str] | None = Field(default=None, max_length=20)
    code: str | None = Field(default=None, max_length=100)
    final_category: str | None = Field(default=None, pattern=r'^[a-z0-9_]{1,60}$')
    final_description: str | None = Field(default=None, max_length=2000)
    reviewed: bool | None = None


class ReviewInput(BaseModel):
    model_config = ConfigDict(extra='forbid')
    decision: Literal['approve', 'return']
    comment: str = Field(default='', max_length=1000)

    @model_validator(mode='after')
    def explain_return(self):
        if self.decision == 'return' and not self.comment.strip():
            raise ValueError('Diga o que precisa ser corrigido ao devolver.')
        return self


def now_iso():
    return datetime.now(timezone.utc).isoformat()


def compute_status(payload: dict) -> str:
    review = payload.get('review') or {}
    if review.get('state') == 'approved':
        return 'approved'
    if review.get('state') == 'returned':
        return 'returned'
    return 'reviewed' if payload.get('reviewed') else 'pending'


def apply_edit(payload: dict, edit: RecordEdit, user: str | None) -> tuple[dict, dict]:
    """Devolve o registro novo e as mudanças {campo: [antes, depois]}."""
    changes = {}
    for field, value in edit.model_dump(exclude_unset=True).items():
        if value is None:
            continue
        if field == 'tags':
            value = clean_tags(value)
        before = payload.get(field, '' if field != 'tags' else [])
        if before != value:
            changes[field] = [before, value]
    if not changes:
        return payload, {}
    updated = payload | {field: new for field, (_, new) in changes.items()}
    at = now_iso()
    entry = {'at': at, 'by': user, 'action': 'edit', 'changes': changes}
    history = list(payload.get('history') or [])
    review = payload.get('review')
    if review and review.get('state') in ('approved', 'returned'):
        # Conteúdo mudou: a aprovação ou devolução anterior não vale para a versão nova.
        entry['review_cleared'] = review.get('state')
        updated['review'] = None
    if 'reviewed' in changes:
        updated['reviewed_at'] = at if updated['reviewed'] else None
    history.append(entry)
    updated |= {'history': history, 'updated_at': at}
    updated['status'] = compute_status(updated)
    return updated, changes


def apply_review(payload: dict, review: ReviewInput, user: str | None) -> dict:
    at = now_iso()
    state = 'approved' if review.decision == 'approve' else 'returned'
    history = list(payload.get('history') or [])
    history.append({'at': at, 'by': user, 'action': state, 'comment': review.comment.strip()})
    updated = payload | {'review': {'state': state, 'by': user, 'at': at, 'comment': review.comment.strip()},
                         'history': history, 'updated_at': at}
    updated['status'] = compute_status(updated)
    return updated


def add_history(payload: dict, entry: dict) -> dict:
    at = now_iso()
    return payload | {'history': list(payload.get('history') or []) + [{'at': at} | entry], 'updated_at': at}


class RecordStore:
    def __init__(self, directory: Path):
        self.directory = directory

    @contextmanager
    def connect(self):
        self.directory.mkdir(parents=True, exist_ok=True)
        db = sqlite3.connect(self.directory / 'collections.sqlite3', timeout=15)
        try:
            with db:
                db.execute('PRAGMA secure_delete=ON')
                db.execute('CREATE TABLE IF NOT EXISTS records (id TEXT PRIMARY KEY, payload TEXT NOT NULL, photo BLOB NOT NULL)')
                columns = {row[1] for row in db.execute('PRAGMA table_info(records)')}
                if 'client_id' not in columns:
                    db.execute('ALTER TABLE records ADD COLUMN client_id TEXT')
                db.execute('CREATE UNIQUE INDEX IF NOT EXISTS records_client_id ON records (client_id) WHERE client_id IS NOT NULL')
                # Fotos adicionais (índice 1 em diante). A principal continua em records.photo.
                db.execute('CREATE TABLE IF NOT EXISTS photos (record_id TEXT NOT NULL, idx INTEGER NOT NULL, '
                           'photo BLOB NOT NULL, PRIMARY KEY (record_id, idx))')
                yield db
        finally:
            db.close()

    def find(self, client_id: str | None):
        """Reenvio da mesma coleta devolve o registro já salvo em vez de duplicar."""
        if not client_id:
            return None
        with self.connect() as db:
            row = db.execute('SELECT payload FROM records WHERE client_id = ?', (client_id,)).fetchone()
        return json.loads(row[0]) if row else None

    def get(self, record_id: str):
        with self.connect() as db:
            row = db.execute('SELECT payload FROM records WHERE id = ?', (record_id,)).fetchone()
        return json.loads(row[0]) if row else None

    def save(self, record: RecordInput, photo: bytes, privacy: Privacy | None = None, extra: dict | None = None,
             extra_photos: list[bytes] = ()):
        existing = self.find(str(record.client_id) if record.client_id else None)
        if existing:
            return existing | {'duplicate': True}
        payload = record_payload(record, privacy, extra, photo_count=1 + len(extra_photos))
        with self.connect() as db:
            try:
                db.execute('INSERT INTO records (id, payload, photo, client_id) VALUES (?, ?, ?, ?)',
                           (payload['id'], json.dumps(payload, ensure_ascii=False), photo, payload['client_id']))
            except sqlite3.IntegrityError:
                # Corrida entre dois envios da mesma coleta: o primeiro vence.
                row = db.execute('SELECT payload FROM records WHERE client_id = ?', (payload['client_id'],)).fetchone()
                if row:
                    return json.loads(row[0]) | {'duplicate': True}
                raise
            db.executemany('INSERT INTO photos (record_id, idx, photo) VALUES (?, ?, ?)',
                           [(payload['id'], index, data) for index, data in enumerate(extra_photos, start=1)])
        return payload

    def update(self, record_id: str, payload: dict) -> bool:
        with self.connect() as db:
            return db.execute('UPDATE records SET payload = ? WHERE id = ?',
                              (json.dumps(payload, ensure_ascii=False), record_id)).rowcount > 0

    def list(self):
        with self.connect() as db:
            return [json.loads(row[0]) for row in db.execute('SELECT payload FROM records ORDER BY rowid DESC')]

    def photo(self, record_id: str, index: int = 0):
        with self.connect() as db:
            if index == 0:
                row = db.execute('SELECT photo FROM records WHERE id = ?', (record_id,)).fetchone()
            else:
                row = db.execute('SELECT photo FROM photos WHERE record_id = ? AND idx = ?', (record_id, index)).fetchone()
        return row[0] if row else None

    def add_photo(self, record_id: str, index: int, data: bytes):
        """Foto enviada depois da coleta, na posição `index` (reenvio sobrescreve a mesma)."""
        with self.connect() as db:
            db.execute('INSERT OR REPLACE INTO photos (record_id, idx, photo) VALUES (?, ?, ?)', (record_id, index, data))

    def replace_photo(self, record_id: str, index: int, data: bytes) -> bool:
        with self.connect() as db:
            if index == 0:
                return db.execute('UPDATE records SET photo = ? WHERE id = ?', (data, record_id)).rowcount > 0
            return db.execute('UPDATE photos SET photo = ? WHERE record_id = ? AND idx = ?',
                              (data, record_id, index)).rowcount > 0

    def delete(self, record_id: str):
        with self.connect() as db:
            db.execute('DELETE FROM photos WHERE record_id = ?', (record_id,))
            return db.execute('DELETE FROM records WHERE id = ?', (record_id,)).rowcount > 0

    def purge(self, before: datetime) -> int:
        """Apaga coletas (com as fotos) criadas antes da data. Devolve quantas saíram."""
        with self.connect() as db:
            removed = db.execute("DELETE FROM records WHERE json_extract(payload, '$.created_at') < ?",
                                 (before.astimezone(timezone.utc).isoformat(),)).rowcount
            db.execute('DELETE FROM photos WHERE record_id NOT IN (SELECT id FROM records)')
            return removed


def record_payload(record: RecordInput, privacy: Privacy | None = None, extra: dict | None = None,
                   photo_count: int = 1):
    now = now_iso()
    payload = record.model_dump(mode='json') | (extra or {}) | {
        'schema_version': SCHEMA_VERSION,
        'id': str(uuid4()),
        'client_id': str(record.client_id) if record.client_id else None,
        'created_at': now, 'updated_at': now,
        'reviewed_at': now if record.reviewed else None,
        'privacy': (privacy or Privacy()).model_dump(mode='json'),
        'photo_count': photo_count,
        'review': None,
        'history': [],
    }
    payload['status'] = compute_status(payload)
    return payload


def distance_meters(a: dict, b: dict) -> float:
    lat1, lat2 = math.radians(a['latitude']), math.radians(b['latitude'])
    dlat = lat2 - lat1
    dlon = math.radians(b['longitude'] - a['longitude'])
    h = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    return 6371000 * 2 * math.asin(math.sqrt(h))


def nearby(records: list[dict], point: dict, radius: float, floor: str = '') -> list[dict]:
    """Coletas a até `radius` metros. Com andar informado, só as do mesmo andar (ou sem andar)."""
    found = []
    for record in records:
        location = record.get('location')
        if not location:
            continue
        if floor and record.get('floor') and record['floor'].casefold() != floor.casefold():
            continue
        distance = distance_meters(point, location)
        if distance <= radius:
            found.append({'id': record['id'], 'name': record.get('name'), 'building': record.get('building'),
                          'floor': record.get('floor'), 'status': record.get('status'),
                          'collected_by': record.get('collected_by'), 'created_at': record.get('created_at'),
                          'distance_m': round(distance, 1)})
    return sorted(found, key=lambda item: item['distance_m'])


def filter_records(records: list[dict], *, q: str = '', status: str = '', building: str = '',
                   collected_by: str = '') -> list[dict]:
    """Filtro simples em memória: o volume do levantamento cabe folgado."""
    words = [word for word in q.casefold().split() if word]

    def text(record):
        parts = [record.get(key) or '' for key in ('name', 'building', 'floor', 'notes', 'final_description', 'code')]
        return ' '.join(parts + list(record.get('tags') or ())).casefold()

    return [record for record in records
            if (not status or record.get('status') == status)
            and (not building or (record.get('building') or '').casefold() == building.casefold())
            and (not collected_by or record.get('collected_by') == collected_by)
            and all(word in text(record) for word in words)]


def public_gallery(records: list[dict], building: str) -> list[dict]:
    """Ficha visual do prédio, sem autor, GPS, histórico ou análise bruta."""
    fields = ('id', 'name', 'code', 'building', 'floor', 'photo_count', 'final_category',
              'final_description', 'tags', 'status', 'created_at', 'updated_at')
    return [
        {**{field: record.get(field) for field in fields},
         'queue_key': sha256(str(record['client_id']).encode()).hexdigest() if record.get('client_id') else None}
        for record in filter_records(records, building=building) if record.get('code')
    ]


def coverage(records: list[dict], catalog_names: list[str]) -> dict:
    """Quantas coletas por prédio e andar, incluindo prédios do catálogo ainda sem nenhuma."""
    buildings: dict[str, dict] = {name: {'name': name, 'total': 0, 'approved': 0, 'floors': {}} for name in catalog_names}
    for record in records:
        name = (record.get('building') or '').strip() or 'Sem prédio'
        floor = (record.get('floor') or '').strip() or 'Sem andar'
        entry = buildings.setdefault(name, {'name': name, 'total': 0, 'approved': 0, 'floors': {}})
        floor_entry = entry['floors'].setdefault(floor, {'floor': floor, 'total': 0, 'approved': 0, 'returned': 0})
        entry['total'] += 1
        floor_entry['total'] += 1
        if record.get('status') == 'approved':
            entry['approved'] += 1
            floor_entry['approved'] += 1
        if record.get('status') == 'returned':
            floor_entry['returned'] += 1
    result = []
    for entry in sorted(buildings.values(), key=lambda item: (item['total'] == 0, item['name'])):
        result.append(entry | {'floors': sorted(entry['floors'].values(), key=lambda item: item['floor'])})
    return {'buildings': result, 'total': len(records),
            'empty_buildings': sum(1 for entry in result if entry['total'] == 0)}


def suggestions(records: list[dict], limit: int = 40):
    """Valores já usados, para autocompletar e digitar menos no celular."""
    def frequent(key):
        counts: dict[str, int] = {}
        for record in records:
            value = (record.get(key) or '').strip()
            if value:
                counts[value] = counts.get(value, 0) + 1
        return [value for value, _ in sorted(counts.items(), key=lambda item: (-item[1], item[0]))][:limit]

    tags: dict[str, int] = {}
    for record in records:
        for tag in record.get('tags') or ():
            tags[tag] = tags.get(tag, 0) + 1
    return {
        'buildings': frequent('building'),
        'names': frequent('name'),
        'floors': frequent('floor'),
        'tags': [tag for tag, _ in sorted(tags.items(), key=lambda item: (-item[1], item[0]))][:limit],
    }


def geojson(records: list[dict]):
    """Só o que já foi conferido: confirmado por quem coletou ou aprovado por outra pessoa."""
    return {'type': 'FeatureCollection', 'features': [
        {'type': 'Feature', 'id': r['id'],
         'geometry': {'type': 'Point', 'coordinates': [r['location']['longitude'], r['location']['latitude']]} if r.get('location') else None,
         'properties': {k: r.get(k) for k in ('name', 'building', 'floor', 'notes', 'tags', 'code', 'status', 'created_at',
                                              'reviewed_at', 'location_source', 'final_category', 'final_description',
                                              'collected_by', 'review', 'photo_count', 'privacy')}}
        for r in records if r.get('status') in ('reviewed', 'approved') or (r.get('reviewed') and 'status' not in r)
    ]}
