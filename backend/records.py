"""Persistência inicial: SQLite com foto reprocessada no mesmo banco/transação."""
from datetime import datetime, timezone
from contextlib import contextmanager
from pathlib import Path
from typing import Literal
from uuid import uuid4
import json
import sqlite3

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, model_validator

from .schemas import AnalysisResponse


class Point(BaseModel):
    model_config = ConfigDict(extra='forbid', allow_inf_nan=False)
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)


class GPSPoint(Point):
    accuracy: float | None = Field(default=None, ge=0)
    captured_at: AwareDatetime


class RecordInput(BaseModel):
    model_config = ConfigDict(extra='forbid')
    name: str = Field(min_length=1, max_length=160)
    building: str = Field(default='', max_length=100)
    floor: str = Field(default='', max_length=50)
    notes: str = Field(default='', max_length=3000)
    photo_source: Literal['camera', 'gallery']
    original_location: GPSPoint | None = None
    location: Point | None = None
    location_source: Literal['gps', 'manual', 'unknown'] = 'unknown'
    location_confirmed: bool = False
    analysis: AnalysisResponse | None = None
    reviewed: bool = False
    final_category: Literal['sala_de_aula', 'espaco_de_estudo', 'corredor', 'area_externa', 'biblioteca', 'lanchonete', 'outro', 'desconhecido'] = 'desconhecido'
    final_description: str = Field(default='', max_length=2000)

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
                yield db
        finally:
            db.close()

    def save(self, record: RecordInput, photo: bytes):
        payload = record_payload(record)
        with self.connect() as db:
            db.execute('INSERT INTO records VALUES (?, ?, ?)', (payload['id'], json.dumps(payload, ensure_ascii=False), photo))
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


def record_payload(record: RecordInput):
    now = datetime.now(timezone.utc).isoformat()
    return record.model_dump(mode='json') | {
        'id': str(uuid4()), 'created_at': now, 'updated_at': now,
        'reviewed_at': now if record.reviewed else None,
        'status': 'reviewed' if record.reviewed else 'pending',
    }


def geojson(records: list[dict]):
    return {'type': 'FeatureCollection', 'features': [
        {'type': 'Feature', 'id': r['id'],
         'geometry': {'type': 'Point', 'coordinates': [r['location']['longitude'], r['location']['latitude']]} if r['location'] else None,
         'properties': {k: r[k] for k in ('name', 'building', 'floor', 'notes', 'status', 'created_at', 'reviewed_at', 'location_source', 'final_category', 'final_description')}}
        for r in records if r['reviewed']
    ]}
