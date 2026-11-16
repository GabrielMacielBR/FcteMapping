"""Marca os acessos externos das plantas vindas do PDF (UED, UAC), que não desenham porta na fachada.

Uso:
    python -m scripts.marcar_entradas

Lê "entradas" de config/plantas/<id>.json (códigos dos ambientes por onde se entra no prédio,
tirados da planta e das fotos) e põe "entrada": true neles no GeoJSON do prédio. O motor de rotas
fecha toda a borda externa do térreo e só abre nos acessos marcados, em pátio/jardim/rampa
(abertos) e nas portas de fachada. O planta_para_geojson.py aplica a mesma lista ao gerar.
"""
import json
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[1]


def aplicar(geo, entradas, somente=False):
    ids = set(entradas)
    achados = set()
    for f in geo['features']:
        p = f['properties']
        if p.get('tipo') != 'ambiente':
            continue
        p.pop('entrada_unica', None)
        if p.get('id') in ids:
            p['entrada'] = True
            if somente:
                p['entrada_unica'] = True   # o prédio só abre para fora nos acessos marcados
            achados.add(p['id'])
        else:
            p.pop('entrada', None)
    return ids - achados


def main():
    for cfg_path in sorted((RAIZ / 'config/plantas').glob('*.json')):
        cfg = json.loads(cfg_path.read_text(encoding='utf-8'))
        if not cfg.get('entradas'):
            continue
        destino = RAIZ / f"frontend/public/assets/data/{cfg_path.stem}.geojson"
        geo = json.loads(destino.read_text(encoding='utf-8'))
        faltando = aplicar(geo, [e['id'] for e in cfg['entradas']], bool(cfg.get('entradas_somente')))
        destino.write_text(json.dumps(geo, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
        print(cfg_path.stem, 'entradas:', [e['id'] for e in cfg['entradas']], 'faltando:' if faltando else '', sorted(faltando) or '')


if __name__ == '__main__':
    main()
