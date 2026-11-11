"""Sugestão por polígonos revisados da equipe, sem enviar coordenadas a terceiros."""
import math
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field, ValidationError, model_validator

from .records import Point


class BuildingLookup(Point):
    accuracy: float | None = Field(default=None, ge=0, le=100000)


class BuildingProperties(BaseModel):
    id: str = Field(min_length=1, max_length=100)
    name: str = Field(min_length=1, max_length=100)
    source: str = Field(default='Catálogo revisado da equipe', max_length=200)


class Polygon(BaseModel):
    type: Literal['Polygon']
    coordinates: list[list[tuple[float, float]]] = Field(min_length=1)

    @model_validator(mode='after')
    def valid_rings(self):
        for ring in self.coordinates:
            if len(ring) < 4 or ring[0] != ring[-1]:
                raise ValueError('Polígonos devem ter anéis fechados com pelo menos quatro posições.')
            if any(not math.isfinite(x) or not math.isfinite(y) or not -180 <= x <= 180 or not -90 <= y <= 90 for x, y in ring):
                raise ValueError('Coordenada inválida no catálogo.')
        return self


class Feature(BaseModel):
    type: Literal['Feature']
    properties: BuildingProperties
    geometry: Polygon


class Catalog(BaseModel):
    type: Literal['FeatureCollection']
    features: list[Feature]


def inside_ring(x, y, ring):
    inside = False
    for (x1, y1), (x2, y2) in zip(ring, ring[1:]):
        if (y1 > y) != (y2 > y) and x < (x2 - x1) * (y - y1) / (y2 - y1) + x1:
            inside = not inside
    return inside


def boundary_distance(latitude, longitude, rings):
    # Projeção local em metros, suficiente para polígonos pequenos de edifícios.
    scale_x = 111320 * math.cos(math.radians(latitude))
    minimum = math.inf
    for ring in rings:
        for (lon1, lat1), (lon2, lat2) in zip(ring, ring[1:]):
            x1, y1 = (lon1 - longitude) * scale_x, (lat1 - latitude) * 111320
            x2, y2 = (lon2 - longitude) * scale_x, (lat2 - latitude) * 111320
            dx, dy = x2 - x1, y2 - y1
            t = max(0, min(1, -(x1 * dx + y1 * dy) / (dx * dx + dy * dy))) if dx or dy else 0
            minimum = min(minimum, math.hypot(x1 + t * dx, y1 + t * dy))
    return minimum


class BuildingCatalog:
    def __init__(self, path: Path):
        self.catalog = None
        try:
            self.catalog = Catalog.model_validate_json(path.read_text(encoding='utf-8-sig'))
        except (OSError, ValidationError):
            pass

    def names(self):
        """Catálogo em texto para autocompletar no celular, inclusive offline."""
        if self.catalog is None:
            return []
        return sorted({feature.properties.name for feature in self.catalog.features})

    def geojson(self):
        """Catálogo inteiro, para o celular sugerir o prédio sem internet."""
        if self.catalog is None:
            return {'type': 'FeatureCollection', 'features': [], 'available': False}
        return self.catalog.model_dump(mode='json') | {'available': True}

    def suggest(self, point: BuildingLookup):
        if self.catalog is None:
            return {'status': 'unavailable', 'building': None, 'message': 'Catálogo indisponível. Informe o prédio manualmente.'}
        if not self.catalog.features:
            return {'status': 'empty', 'building': None, 'message': 'Ainda não há prédios no catálogo. Informe o nome manualmente; GPS sozinho não identifica o prédio.'}
        margin = point.accuracy if point.accuracy is not None else 25
        matches, near = [], False
        for feature in self.catalog.features:
            rings = feature.geometry.coordinates
            inside = inside_ring(point.longitude, point.latitude, rings[0]) and not any(inside_ring(point.longitude, point.latitude, ring) for ring in rings[1:])
            distance = boundary_distance(point.latitude, point.longitude, rings)
            if inside:
                matches.append((feature, distance))
            if distance <= margin:
                near = True
        if len(matches) == 1 and not near:
            return {'status': 'match', 'building': matches[0][0].properties.model_dump(),
                    'message': 'Prédio sugerido pelo catálogo da equipe. Confira o nome antes de salvar.'}
        if matches or near:
            return {'status': 'ambiguous', 'building': None, 'message': 'O ponto ou a precisão alcança áreas ambíguas. Confira o prédio e preencha manualmente.'}
        return {'status': 'not_found', 'building': None, 'message': 'Não há prédio cadastrado para este ponto. Informe o nome manualmente.'}
