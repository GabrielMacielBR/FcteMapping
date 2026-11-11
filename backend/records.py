"""Persistência inicial: SQLite com foto reprocessada no mesmo banco/transação."""
from datetime import datetime, timezone
from contextlib import contextmanager
from pathlib import Path
from typing import Literal
from uuid import UUID, uuid4
import json
import sqlite3

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, model_validator

from .schemas import AnalysisResponse, Privacy

CATEGORIES = Literal['sala_de_aula', 'espaco_de_estudo', 'corredor', 'area_externa',
                     'biblioteca', 'lanchonete', 'outro', 'desconhecido']


class Point(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)


class GPSPoint(Point):
    accuracy: float | None = Field(default=None, ge=0)
    captured_at: AwareDatetime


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
    photo_source: Literal['camera', 'gallery']
    original_location: GPSPoint | None = None
    location: Point
    location_source: Literal['gps', 'manual', 'unknown'] = 'unknown'
    location_confirmed: bool = False
    analysis: AnalysisResponse | None = None
    reviewed: bool = False
    final_category: CATEGORIES = 'desconhecido'
    final_description: str = Field(default='', max_length=2000)

    @model_validator(mode='after')
    def valid_tags(self):
        cleaned, seen = [], set()
        for tag in self.tags:
            tag = tag.strip()[:40]
            if tag and tag.lower() not in seen:
                seen.add(tag.lower())
                cleaned.append(tag)
        self.tags = cleaned
        return self

    @model_validator(mode='after')
    def confirmed_location(self):
        if self.location:
            if not self.location_confirmed or self.location_source == 'unknown':
                raise ValueError('Confirme a posição escolhida antes de salvar.')
            if self.location_source == 'gps':
                if not self.original_location:
                    raise ValueError('Origem GPS exige a leitura original.')
                if self.location.model_dump() != self.original_location.model_dump(include={'latitude', 'longitude'}):
                    raise ValueError('Ponto GPS diferente do original deve ter origem manual.')
        elif self.location_source != 'unknown':
            raise ValueError('Informe o ponto ou selecione origem desconhecida.')
        return self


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

    def save(self, record: RecordInput, photo: bytes, privacy: Privacy | None = None, extra: dict | None = None):
        existing = self.find(str(record.client_id) if record.client_id else None)
        if existing:
            return existing | {'duplicate': True}
        payload = record_payload(record, privacy, extra)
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
        return payload

    def list(self):
        with self.connect() as db:
            return [json.loads(row[0]) for row in db.execute('SELECT payload FROM records ORDER BY rowid DESC')]

    def photo(self, record_id: str):
        with self.connect() as db:
            row = db.execute('SELECT photo FROM records WHERE id = ?', (record_id,)).fetchone()
        return row[0] if row else None

    def delete(self, record_id: str):
        with self.connect() as db:
            return db.execute('DELETE FROM records WHERE id = ?', (record_id,)).rowcount > 0


def record_payload(record: RecordInput, privacy: Privacy | None = None, extra: dict | None = None):
    now = datetime.now(timezone.utc).isoformat()
    return record.model_dump(mode='json') | (extra or {}) | {
        'id': str(uuid4()),
        'client_id': str(record.client_id) if record.client_id else None,
        'created_at': now, 'updated_at': now,
        'reviewed_at': now if record.reviewed else None,
        'status': 'reviewed' if record.reviewed else 'pending',
        'privacy': (privacy or Privacy()).model_dump(mode='json'),
    }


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
    return {'type': 'FeatureCollection', 'features': [
        {'type': 'Feature', 'id': r['id'],
         'geometry': {'type': 'Point', 'coordinates': [r['location']['longitude'], r['location']['latitude']]} if r['location'] else None,
         'properties': {k: r.get(k) for k in ('name', 'building', 'floor', 'notes', 'tags', 'status', 'created_at', 'reviewed_at', 'location_source', 'final_category', 'final_description', 'privacy')}}
        for r in records if r['reviewed']
    ]}
