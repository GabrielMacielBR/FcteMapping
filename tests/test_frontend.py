"""Partes puras do frontend (JavaScript), rodadas com Node quando disponível."""
from pathlib import Path
import json
import shutil
import subprocess

from PIL import Image
from PIL.TiffImagePlugin import IFDRational as R
import pytest

JS = Path(__file__).resolve().parents[1] / 'frontend' / 'src' / 'coleta'
node = shutil.which('node')
pytestmark = pytest.mark.skipif(node is None, reason='Node não instalado')


def run(script: str) -> object:
    result = subprocess.run([node, '--input-type=module', '-e', script], capture_output=True, text=True, timeout=30)
    assert result.returncode == 0, result.stderr
    return json.loads(result.stdout)


def read_gps(path: Path):
    return run(f'''
import {{readFileSync}} from 'node:fs';
const {{readGps}} = await import({json.dumps((JS / 'exif.ts').as_uri())});
const file = new File([readFileSync({json.dumps(str(path))})], 'f.jpg', {{type: 'image/jpeg', lastModified: 0}});
console.log(JSON.stringify(await readGps(file)));
''')


def test_exif_gps_is_read(tmp_path):
    exif = Image.Exif()
    exif.get_ifd(0x8825).update({1: 'S', 2: (R(15), R(59), R(24)), 3: 'W', 4: (R(48), R(2), R(24)),
                                  0x1D: '2026:11:10', 7: (R(12), R(30), R(0)), 0x1F: R(7)})
    Image.new('RGB', (40, 30)).save(tmp_path / 'gps.jpg', exif=exif)
    fix = read_gps(tmp_path / 'gps.jpg')
    assert abs(fix['latitude'] + 15.99) < 1e-6 and abs(fix['longitude'] + 48.04) < 1e-6
    assert fix['accuracy'] == 7 and fix['captured_at'] == '2026-11-10T12:30:00.000Z'


def test_exif_without_gps(tmp_path):
    Image.new('RGB', (40, 30)).save(tmp_path / 'plain.jpg')
    assert read_gps(tmp_path / 'plain.jpg') is None


def test_offline_building_suggestion_matches_server_rule():
    square = [[-48.05, -16.0], [-48.03, -16.0], [-48.03, -15.98], [-48.05, -15.98], [-48.05, -16.0]]
    catalog = {'type': 'FeatureCollection', 'features': [
        {'type': 'Feature', 'properties': {'id': 'uac', 'name': 'UAC'}, 'geometry': {'type': 'Polygon', 'coordinates': [square]}}]}
    result = run(f'''
const geo = await import({json.dumps((JS / 'geo.ts').as_uri())});
const catalog = {json.dumps(catalog)};
console.log(JSON.stringify([
  geo.suggest(catalog, {{latitude: -15.99, longitude: -48.04, accuracy: 10}}).status,
  geo.suggest(catalog, {{latitude: -15.98005, longitude: -48.04, accuracy: 30}}).status,
  geo.suggest(catalog, {{latitude: -15.90, longitude: -48.04, accuracy: 10}}).status,
  geo.suggest(null, {{latitude: 0, longitude: 0}}).status,
]));
''')
    assert result == ['match', 'ambiguous', 'not_found', 'unavailable']
