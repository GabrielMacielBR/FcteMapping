"""Reaplica só os modelos de acabamento num mapa interno já gerado, sem reler o PDF.

Uso:
    python -m scripts.aplicar_modelos config/plantas/ued.json frontend/public/assets/data/ued.geojson

Na mesma ordem do scripts/planta_para_geojson.py: escadas por lances
('escadas_modeladas'), poços das escadas ('acessos_verticais'), guarda-corpo do
superior, rampa com patamares ('rampa_lances'), jardins rebaixados e paisagismo,
terminando com o saneamento das geometrias (scripts/geometria.py).
Cada modelo apaga e refaz só as próprias peças; ambientes e códigos ficam.
Rode sobre o arquivo recém-gerado (ou já processado): é idempotente.
"""
import argparse
import json
from pathlib import Path

if __package__:
    from .modelos_acessos import aplicar_escadas, aplicar_rampa_lances
    from .geometria import sanear
    from .modelos_paisagismo import aplicar_paisagismo
    from .planta_para_geojson import (aplicar_acessos_verticais, aplicar_guarda_corpo, de_lonlat,
                                      para_lonlat, rebaixar_jardins)
else:
    from modelos_acessos import aplicar_escadas, aplicar_rampa_lances
    from geometria import sanear
    from modelos_paisagismo import aplicar_paisagismo
    from planta_para_geojson import (aplicar_acessos_verticais, aplicar_guarda_corpo, de_lonlat,
                                     para_lonlat, rebaixar_jardins)


def aplicar(cfg, geo):
    aplicar_escadas(geo, cfg)
    aplicar_acessos_verticais(geo, cfg)
    aplicar_guarda_corpo(geo, cfg)
    aplicar_rampa_lances(geo, cfg)
    rebaixar_jardins(geo, cfg)
    if cfg.get('paisagismo'):
        aplicar_paisagismo(geo, cfg['paisagismo'], para_lonlat(cfg['ancora']), de_lonlat(cfg['ancora']))
    geo, rel = sanear(geo)
    print('Saneamento:', rel)
    return geo


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('config')
    ap.add_argument('geojson')
    args = ap.parse_args()
    cfg = json.loads(Path(args.config).read_text(encoding='utf-8'))
    caminho = Path(args.geojson)
    geo = aplicar(cfg, json.loads(caminho.read_text(encoding='utf-8')))
    caminho.write_text(json.dumps(geo, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    print(f"{len(geo['features'])} feições em {caminho}")


if __name__ == '__main__':
    main()
