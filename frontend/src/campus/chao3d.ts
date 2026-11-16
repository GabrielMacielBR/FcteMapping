/* Chão do campus em 3D a partir de assets/data/chao.geojson (scripts/campus_chao.py).
   Polígonos de cobertura do solo vão direto para uma camada 'fill'; árvores, postes,
   bancos, guarita, pontos de ônibus e pergolados solares viram peças extrudadas aqui,
   para o arquivo continuar pequeno. Medidas em metros, aproximadas. */
import type {Anel, Colecao, Feicao, LngLat} from '../shared/tipos.ts';

// Tons calmos: a variação fica nos gramados perto dos prédios, não no cerrado.
export const COR_CHAO: Record<string, string> = {
  // Um tom só para todo chão verde (grama, mata e entorno): só o barro e os pisos se destacam.
  fundo: '#a4b47e', lote: '#a4b47e', mata: '#a4b47e', grama: '#a4b47e', canteiro: '#94ad6c',
  asfalto: '#5b5f64', calcada: '#d8d4ca', branca: '#f1f1ec', amarela: '#e6bf3a', barro: '#b97f5a', brita: '#bdb7aa',
};

function conversor([lon, lat]: LngLat): (dx: number, dy: number) => LngLat {
  const kx = 111320 * Math.cos((lat * Math.PI) / 180), ky = 110574;
  return (dx: number, dy: number): LngLat => [lon + dx / kx, lat + dy / ky];
}

function circulo(centro: LngLat, raio: number, lados = 8, giro = 0): Anel {
  const p = conversor(centro);
  const anel: Anel = [];
  for (let i = 0; i <= lados; i++) {
    const a = giro + (i % lados) * 2 * Math.PI / lados;
    anel.push(p(raio * Math.cos(a), raio * Math.sin(a)));
  }
  return anel;
}

function retangulo(centro: LngLat, larg: number, comp: number, rumoGraus = 0, dx = 0, dy = 0): Anel {
  const p = conversor(centro);
  const a = (rumoGraus * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const canto = (x: number, y: number) => { const X = x + dx, Y = y + dy; return p(X * c - Y * s, X * s + Y * c); };
  const w = larg / 2, h = comp / 2;
  const anel = [canto(-w, -h), canto(w, -h), canto(w, h), canto(-w, h)];
  return [...anel, anel[0]];
}

// Pseudoaleatório estável por posição: a mesma árvore sai sempre igual.
function semente(lon: number, lat: number): number {
  const x = Math.sin(lon * 12.9898e3 + lat * 78.233e3) * 43758.5453;
  return x - Math.floor(x);
}

// Frota típica: branco, prata, cinza e preto dominam; vermelho e azul são minoria.
const CARROS = ['#ecebe7', '#e6e5e1', '#b8bbbe', '#b0b3b6', '#7a7e83', '#2a2d32', '#33363b', '#ecebe7', '#8e2a26', '#26446e'];
const COPAS = ['#4f6b33', '#5d7a3a', '#47622f', '#6a8240', '#576f36'];

export function pecasDoChao(chao: Colecao): Colecao {
  const pecas: Feicao[] = [];
  const add = (anel: Anel, base: number, topo: number, cor: string, tipo: string) => pecas.push({type: 'Feature',
    properties: {base_m: base, altura_m: topo, cor_hex: cor, tipo},
    geometry: {type: 'Polygon', coordinates: [anel]}});
  for (const f of chao.features) {
    const p = f.properties;
    const c = f.geometry.coordinates as LngLat;
    if (p.tipo === 'arvore') {
      const r = Math.max(1.2, p.raio_m);
      const s = semente(c[0], c[1]);
      const h = 2.6 + r * 1.15 + s * 1.5;     // cerrado: árvores baixas e copa larga
      const cor = COPAS[Math.floor(s * COPAS.length)];
      add(circulo(c, 0.12 + r * 0.03, 5), 0, h * 0.5, '#6b5844', 'tronco');
      add(circulo(c, r, 9, s), h * 0.45, h * 0.85, cor, 'copa');
      add(circulo(c, r * 0.6, 8, s), h * 0.85, h, cor, 'copa');
    } else if (p.tipo === 'carro') {
      // Carroceria, cabine e vidros; rumo = direção da frente da vaga.
      const r = p.rumo || 0;
      const cor = CARROS[Math.floor(semente(c[0], c[1]) * CARROS.length)];
      add(retangulo(c, 1.75, 4.3, r - 90), 0.2, 0.85, cor, 'carro');
      add(retangulo(c, 1.55, 2.3, r - 90, 0, -0.2), 0.85, 1.4, cor, 'carro');
      add(retangulo(c, 1.6, 2.0, r - 90, 0, -0.2), 0.9, 1.32, '#2e3a44', 'carro');
    } else if (p.tipo === 'poste') {
      add(circulo(c, 0.07, 6), 0, 6.5, '#5a6166', 'poste');
      add(retangulo(c, 0.35, 0.7, 0, 0, 0.3), 6.3, 6.5, '#e9e6d8', 'poste');
    } else if (p.tipo === 'banco') {
      const r = p.rumo || 0;
      add(retangulo(c, 1.8, 0.45, r + 90), 0.42, 0.5, '#8a6a4a', 'banco');
      add(retangulo(c, 0.1, 0.4, r + 90, -0.75), 0, 0.42, '#5f6467', 'banco');
      add(retangulo(c, 0.1, 0.4, r + 90, 0.75), 0, 0.42, '#5f6467', 'banco');
    } else if (p.tipo === 'guarita') {
      // Entrada norte (foto da equipe): cancela atravessando a via, cabine branca com janela e
      // faixa azul ao lado, totem azul "Campus UnB Gama" do outro lado e cerca verde na divisa.
      // Referencial local: x ao longo da via, y atravessando; rumo = direção da via.
      const r = p.rumo_via || 0;
      const meia = (p.largura_via || 6) / 2;
      const b = (larg: number, comp: number, dx: number, dy: number, base: number, topo: number, cor: string, tipo = 'guarita') => add(retangulo(c, larg, comp, r, dx, dy), base, topo, cor, tipo);
      const sinal = p.lado_cabine || -1;
      const lado = sinal * (p.afastamento_cabine_m || meia + 2.2);
      b(2.6, 2.6, 0, lado, 0, 2.8, '#f1f1ee');
      b(2.66, 2.66, 0, lado, 1.0, 1.9, '#3e5566');
      b(2.66, 2.66, 0, lado, 2.2, 2.55, '#1f4e9c');
      b(3.3, 3.3, 0, lado, 2.8, 3.0, '#e9e9e5');
      b(0.35, 0.35, 0, sinal * (meia + .4), 0, 1.0, '#e2c341', 'cancela');
      for (let i = 0; i < 6; i++) {
        const y = -meia + (i + .5) * (2 * meia) / 6;
        b(0.1, (2 * meia) / 6, 0, y, 0.9, 1.0, i % 2 ? '#ffffff' : '#c8332b', 'cancela');
      }
      const totem = sinal * (meia + 2.0);
      b(0.5, 1.3, 1.5, totem, 0, 6.5, '#1f4e9c', 'totem');
      b(0.55, 1.35, 1.5, totem, 6.5, 7.2, '#f1f1ee', 'totem');
      b(0.52, 0.25, 1.5, totem - sinal * .4, 5.2, 6.2, '#f1f1ee', 'totem');
      // Cerca verde na divisa: paralela à via, atrás da cabine, de 25 m antes a 12 m depois.
      const yc = lado + sinal * 2.5, x0 = -25, x1 = 12;
      const n = Math.round((x1 - x0) / 2.5);
      for (let i = 0; i <= n; i++) b(0.08, 0.08, x0 + (x1 - x0) * i / n, yc, 0, 1.8, '#3f8a4f', 'cerca');
      b(x1 - x0, 0.05, (x0 + x1) / 2, yc, 0.85, 0.92, '#3f8a4f', 'cerca');
      b(x1 - x0, 0.05, (x0 + x1) / 2, yc, 1.72, 1.8, '#3f8a4f', 'cerca');
    } else if (p.tipo === 'ponto_onibus') {
      add(retangulo(c, 4.5, 1.6), 2.4, 2.55, '#7c8a96', 'abrigo');
      add(retangulo(c, 0.12, 0.12, 0, -2.1, 0.6), 0, 2.4, '#5f6467', 'abrigo');
      add(retangulo(c, 0.12, 0.12, 0, 2.1, 0.6), 0, 2.4, '#5f6467', 'abrigo');
      add(retangulo(c, 4.4, 0.06, 0, 0, 0.75), 0.3, 2.3, '#a9c3d0', 'abrigo');
      add(retangulo(c, 3.6, 0.45, 0, 0, 0.4), 0.42, 0.5, '#8a6a4a', 'abrigo');
    }
  }
  // Pergolados solares: pilares nos cantos, vigas e módulos inclinados em faixas.
  for (const f of chao.features.filter((x) => x.properties.tipo === 'pergola_solar')) {
    const anel = f.geometry.coordinates[0];
    for (const v of (anel as Anel).slice(0, -1)) add(circulo(v, 0.15, 6), 0, 3.2, '#6e4a36', 'pergola');
    pecas.push({type: 'Feature', properties: {base_m: 3.2, altura_m: 3.35, cor_hex: '#7a5340', tipo: 'pergola'}, geometry: f.geometry});
    pecas.push({type: 'Feature', properties: {base_m: 3.35, altura_m: 3.5, cor_hex: '#2c4262', tipo: 'pergola'}, geometry: f.geometry});
  }
  return {type: 'FeatureCollection', features: pecas};
}
