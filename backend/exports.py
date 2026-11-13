"""Exportação em planilha: CSV e XLSX com uma linha por coleta."""
from io import BytesIO, StringIO
import csv
import re

COLUMNS = [
    ('id', 'id'), ('nome', 'name'), ('predio', 'building'), ('andar', 'floor'),
    ('categoria', 'final_category'), ('descricao', 'final_description'), ('observacoes', 'notes'),
    ('etiquetas', 'tags'), ('codigo', 'code'), ('situacao', 'status'), ('coletado_por', 'collected_by'),
    ('revisado_por', 'review_by'), ('comentario_revisao', 'review_comment'), ('fotos', 'photo_count'),
    ('latitude', 'latitude'), ('longitude', 'longitude'), ('origem_ponto', 'location_source'),
    ('precisao_gps_m', 'accuracy'), ('criado_em', 'created_at'), ('revisado_em', 'reviewed_at'),
    ('rostos_borrados', 'faces_blurred'), ('placas_borradas', 'plates_blurred'),
    ('versao_formato', 'schema_version'),
]
# Planilhas executam células que começam com estes caracteres como fórmula.
FORMULA_START = ('=', '+', '-', '@', '\t', '\r')
# Caracteres de controle que o formato XLSX não aceita (o openpyxl recusa a planilha inteira).
CONTROLE = re.compile(r'[\x00-\x08\x0b\x0c\x0e-\x1f]')


def row(record: dict) -> list:
    location = record.get('location') or {}
    original = record.get('original_location') or {}
    privacy = record.get('privacy') or {}
    values = record | {
        'tags': ', '.join(record.get('tags') or ()),
        'latitude': location.get('latitude'), 'longitude': location.get('longitude'),
        'accuracy': original.get('accuracy'),
        'faces_blurred': privacy.get('faces_blurred'), 'plates_blurred': privacy.get('plates_blurred'),
        'schema_version': record.get('schema_version', 1),
        'review_by': (record.get('review') or {}).get('by'),
        'review_comment': (record.get('review') or {}).get('comment'),
        'photo_count': record.get('photo_count', 1),
    }
    return [safe(values.get(key)) for _, key in COLUMNS]


def safe(value):
    if isinstance(value, str) and value.startswith(FORMULA_START):
        return "'" + value
    return '' if value is None else value


def to_csv(records: list[dict]) -> bytes:
    stream = StringIO()
    writer = csv.writer(stream)
    writer.writerow([title for title, _ in COLUMNS])
    writer.writerows(row(record) for record in records)
    # BOM: o Excel só reconhece acentos em CSV UTF-8 com ele.
    return ('﻿' + stream.getvalue()).encode('utf-8')


def to_xlsx(records: list[dict]) -> bytes:
    from openpyxl import Workbook

    book = Workbook(write_only=True)
    sheet = book.create_sheet('coletas')
    sheet.append([title for title, _ in COLUMNS])
    for record in records:
        sheet.append([CONTROLE.sub('', value) if isinstance(value, str) else value for value in row(record)])
    output = BytesIO()
    book.save(output)
    return output.getvalue()
