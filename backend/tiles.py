"""Mosaicos do mapa servidos pelo próprio backend, com cache em disco.

O celular baixa daqui, não do OpenStreetMap: um mosaico é pedido ao OSM uma
vez só, para todos da equipe, e só dentro da caixa do campus.
"""
from pathlib import Path
import math
import os
import threading

import httpx

from .config import Settings


class TileError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


def tile_bounds(z: int, x: int, y: int) -> tuple[float, float, float, float]:
    """oeste, sul, leste, norte do mosaico, em graus."""
    n = 2 ** z

    def lat(row):
        return math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * row / n))))
    return x / n * 360 - 180, lat(y + 1), (x + 1) / n * 360 - 180, lat(y)


class TileCache:
    def __init__(self, settings: Settings, transport=None):
        self.settings = settings
        self.directory = Path(settings.data_dir) / 'tiles'
        self.transport = transport
        self.lock = threading.Lock()

    def check(self, z: int, x: int, y: int):
        s = self.settings
        if not s.tile_min_zoom <= z <= s.tile_max_zoom:
            raise TileError(404, 'Zoom fora do intervalo servido.')
        if not (0 <= x < 2 ** z and 0 <= y < 2 ** z):
            raise TileError(404, 'Mosaico inexistente.')
        west, south, east, north = tile_bounds(z, x, y)
        box_west, box_south, box_east, box_north = s.bbox()
        if east < box_west or west > box_east or north < box_south or south > box_north:
            raise TileError(404, 'Fora da área do campus configurada em TILE_BBOX.')

    def path(self, z, x, y) -> Path:
        return self.directory / str(z) / str(x) / f'{y}.png'

    def get(self, z: int, x: int, y: int) -> bytes:
        self.check(z, x, y)
        path = self.path(z, x, y)
        try:
            return path.read_bytes()
        except FileNotFoundError:
            pass
        url = self.settings.tile_upstream_url.format(z=z, x=x, y=y, s='a', r='')
        try:
            with httpx.Client(timeout=15, transport=self.transport, follow_redirects=True,
                              headers={'User-Agent': self.settings.tile_user_agent}) as client:
                response = client.get(url)
        except httpx.RequestError:
            raise TileError(502, 'Servidor de mapas indisponível.') from None
        if response.status_code != 200 or not response.content:
            raise TileError(502, 'Servidor de mapas recusou o pedido.')
        path.parent.mkdir(parents=True, exist_ok=True)
        partial = path.with_suffix('.part')
        partial.write_bytes(response.content)
        os.replace(partial, path)
        self.trim()
        return response.content

    def trim(self):
        """Apaga os mais antigos quando passa do limite."""
        limit = self.settings.tile_cache_max_files
        if limit <= 0 or not self.lock.acquire(blocking=False):
            return
        try:
            files = list(self.directory.rglob('*.png'))
            if len(files) <= limit:
                return
            files.sort(key=lambda item: item.stat().st_mtime)
            for stale in files[:len(files) - int(limit * 0.9)]:
                stale.unlink(missing_ok=True)
        finally:
            self.lock.release()
