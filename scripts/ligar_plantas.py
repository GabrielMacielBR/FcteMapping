"""Liga as plantas feitas à mão (scripts/planta_manual.py) aos prédios do mapa do campus.

Uso:
    python -m scripts.ligar_plantas [--sem-gerar]

Para cada config/plantas/<id>.json sem PDF:
1. gera frontend/public/assets/data/<id>.geojson (planta_manual), salvo com --sem-gerar;
2. acha o contorno do campus (campus.geojson) que contém o centro da planta e grava o par
   osm -> predio em config/predios_identificados.json (o campus_osm.py usa o mesmo arquivo
   quando o campus é baixado de novo do OSM);
3. aplica no campus.geojson atual: o contorno ganha "predio" (e nome, se não tinha). Prédio sem
   contorno no OSM (praça dos containers, por exemplo) ganha um contorno feito da própria planta;
4. registra a planta em config/plantas/predios.json (quem já está lá só tem o geojson conferido).
"""
import argparse
import json
from pathlib import Path

from shapely.geometry import mapping, shape
from shapely.ops import unary_union

RAIZ = Path(__file__).resolve().parents[1]
PLANTAS = RAIZ / 'config' / 'plantas'
CAMPUS = RAIZ / 'frontend' / 'public' / 'assets' / 'data' / 'campus.geojson'
IDENTIFICADOS = RAIZ / 'config' / 'predios_identificados.json'
REGISTRO = PLANTAS / 'predios.json'


def configs_manuais():
    for p in sorted(PLANTAS.glob('*.json')):
        if p.name == 'predios.json':
            continue
        cfg = json.loads(p.read_text(encoding='utf-8'))
        if cfg.get('pdf') or not cfg.get('andares'):
            continue
        yield p, cfg


def contorno_da_planta(geo):
    pecas = [shape(f['geometry']) for f in geo['features']
             if f['properties'].get('andar', 0) == 0 and f['properties'].get('tipo') in ('ambiente', 'piso')]
    return unary_union(pecas).buffer(0.000002).buffer(-0.000002) if pecas else None


EXTERIORES = RAIZ / 'frontend' / 'public' / 'assets' / 'data' / 'exteriores.geojson'
CORES_CONTAINER = ['#d9dde1', '#3f7cc0', '#e3a33b', '#c9573f', '#5e9a68', '#eceae3', '#7a8794']


def escrever_containers(praças):
    """Praça a céu aberto: por fora, cada container é uma caixa metálica de 2,9 m (cores variadas,
    como as fotos da praça) e cada varanda ganha a cobertura metálica comum. Vai para o
    exteriores.geojson com o id da planta: some quando o interior abre, como nos outros prédios."""
    if not EXTERIORES.exists():
        return
    ext = json.loads(EXTERIORES.read_text(encoding='utf-8'))
    ext['features'] = [f for f in ext['features'] if f['properties'].get('origem') != 'ligar_plantas']
    for pid, cfg, geo in praças:
        altura = float(cfg.get('pe_direito_m', 2.9))
        k = 0
        for f in geo['features']:
            p = f['properties']
            if p.get('tipo') != 'ambiente' or p.get('andar', 0) != 0:
                continue
            if p.get('categoria') in ('sala', 'laboratorio', 'servico', 'banheiro'):
                ext['features'].append({'type': 'Feature', 'geometry': f['geometry'], 'properties': {
                    'tipo': 'exterior', 'predio': pid, 'parte': 'container', 'base_m': 0.0, 'altura_m': altura,
                    'cor_hex': CORES_CONTAINER[k % len(CORES_CONTAINER)], 'origem': 'ligar_plantas'}})
                k += 1
            elif p.get('categoria') in ('circulacao', 'patio') and 'jardim' not in (p.get('nome') or '').lower() and 'sul' not in (p.get('nome') or '').lower() and 'norte' not in (p.get('nome') or '').lower():
                # Cobertura metálica da varanda (laje fina no alto, aberta embaixo).
                ext['features'].append({'type': 'Feature', 'geometry': f['geometry'], 'properties': {
                    'tipo': 'exterior', 'predio': pid, 'parte': 'cobertura', 'base_m': altura, 'altura_m': altura + 0.12,
                    'cor_hex': '#b8bec4', 'origem': 'ligar_plantas'}})
    EXTERIORES.write_text(json.dumps(ext, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--sem-gerar', action='store_true')
    args = ap.parse_args()
    from scripts import planta_manual

    campus = json.loads(CAMPUS.read_text(encoding='utf-8'))
    registro = json.loads(REGISTRO.read_text(encoding='utf-8'))
    ja = {p['id']: p for p in registro['predios']}
    identificados = []
    praças = []
    for caminho, cfg in configs_manuais():
        pid = cfg['id']
        saida = RAIZ / (cfg.get('saida') or f'frontend/public/assets/data/{pid}.geojson')
        if not args.sem_gerar:
            geo, _ = planta_manual.Gerador(cfg).gerar()
            saida.write_text(json.dumps(geo, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
        geo = json.loads(saida.read_text(encoding='utf-8'))
        forma = contorno_da_planta(geo)
        if forma is None:
            print(f'{pid}: planta vazia, pulei')
            continue
        centro = forma.representative_point()
        # Contorno do campus que contém a planta (o de maior sobreposição).
        alvo, melhor = None, 0.0
        for f in campus['features']:
            if f['properties'].get('tipo') not in ('predio', 'quadra') or f['geometry']['type'] not in ('Polygon', 'MultiPolygon'):
                continue
            g = shape(f['geometry'])
            sobre = g.intersection(forma).area / forma.area if forma.area else 0
            if (g.contains(centro) or sobre > 0.3) and sobre > melhor:
                alvo, melhor = f, sobre
        if alvo and alvo['properties'].get('predio') not in (None, pid):
            print(f'{pid}: contorno já é de {alvo["properties"]["predio"]}, pulei')
            continue
        if alvo is None:
            # Praça aberta (containers): área rente ao chão, não um bloco por cima dos bancos;
            # os containers aparecem como os blocos do interior.
            alvo = {'type': 'Feature', 'properties': {'tipo': 'predio', 'id': f'planta-{pid}', 'nome': cfg.get('predio'),
                                                      'altura': 0.05, 'andares': len(cfg['andares']), 'ao_ar_livre': True},
                    'geometry': mapping(forma.convex_hull if forma.geom_type != 'Polygon' else forma)}
            campus['features'].append(alvo)
            print(f'{pid}: sem contorno no OSM, criado da planta')
        elif melhor < 0.995 and alvo['geometry']['type'] == 'Polygon':
            # A planta pesquisada passa um pouco do contorno do OSM (vestiário ao lado da quadra):
            # o contorno do campus cresce para cobrir a planta.
            uniao = shape(alvo['geometry']).union(forma.buffer(0.0000005)).buffer(0)
            if uniao.geom_type == 'Polygon':
                alvo['geometry'] = mapping(uniao.simplify(0.0000003))
                print(f'{pid}: contorno ampliado para caber a planta')
        if cfg.get('contorno_predio'):
            # Contorno medido no satélite manda sobre o do OSM (ex.: RU, cujo contorno do OSM
            # avança sobre o pátio de serviço): o prédio do campus passa a ser este anel.
            anel = [list(map(float, q)) for q in cfg['contorno_predio']]
            if anel[0] != anel[-1]:
                anel.append(anel[0])
            alvo['geometry'] = {'type': 'Polygon', 'coordinates': [anel]}
            print(f'{pid}: contorno medido ({len(anel) - 1} vértices) no lugar do OSM')
        if cfg.get('praca_aberta'):
            praças.append((pid, cfg, geo))
        alvo['properties']['predio'] = pid
        if not alvo['properties'].get('nome') or alvo['properties']['nome'].lower() in ('lab', 'laboratório', 'oficina'):
            alvo['properties']['nome'] = cfg.get('predio') or pid
        c = shape(alvo['geometry']).centroid
        identificados.append({'osm': alvo['properties']['id'], 'centro': [round(c.x, 7), round(c.y, 7)], 'predio': pid,
                              'nome': alvo['properties']['nome'], 'titulo': cfg.get('titulo', ''),
                              'fontes': cfg.get('fontes', []), 'confianca': 'estimada' if pid != 'mesp' else 'media',
                              **({'contorno': alvo['geometry']['coordinates'][0]} if cfg.get('contorno_predio') else {})})
        caminho_rel = str(saida.relative_to(RAIZ))
        if pid in ja:
            ja[pid]['geojson'] = caminho_rel
            ja[pid].pop('andares', None)
        else:
            novo = {'id': pid, 'nome': cfg.get('predio') or pid, 'titulo': cfg.get('titulo', ''), 'geojson': caminho_rel}
            registro['predios'].append(novo)
            ja[pid] = novo
        print(f'{pid}: ligado a {alvo["properties"]["id"]} ({melhor:.0%} da planta dentro)')
    escrever_containers(praças)
    # Preserva o que a equipe mantém à mão no arquivo (ex.: "removidos").
    anterior = json.loads(IDENTIFICADOS.read_text(encoding='utf-8')) if IDENTIFICADOS.exists() else {}
    extras = {k: v for k, v in anterior.items() if k not in ('_comentario', 'predios')} if isinstance(anterior, dict) else {}
    IDENTIFICADOS.write_text(json.dumps({'_comentario': 'Gerado por scripts/ligar_plantas.py: contorno do OSM -> id da planta interna. '
                                         'O scripts/campus_osm.py aplica de novo quando o campus é baixado do OSM.',
                                         'predios': identificados, **extras}, ensure_ascii=False, indent=1), encoding='utf-8')
    CAMPUS.write_text(json.dumps(campus, ensure_ascii=False, separators=(',', ':')), encoding='utf-8')
    REGISTRO.write_text(json.dumps(registro, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
