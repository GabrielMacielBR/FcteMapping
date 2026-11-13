/* Chão do campus em 3D a partir de assets/data/chao.geojson (scripts/campus_chao.py).
   Polígonos de cobertura do solo vão direto para uma camada 'fill'; árvores, postes,
   bancos, guarita, pontos de ônibus e pergolados solares viram peças extrudadas aqui,
   para o arquivo continuar pequeno. Medidas em metros, aproximadas. */

// Tons calmos: a variação fica nos gramados perto dos prédios, não no cerrado.
export const COR_CHAO = {
  // Um tom só para todo chão verde (grama, mata e entorno): só o barro e os pisos se destacam.
  fundo: '#a4b47e', lote: '#a4b47e', mata: '#a4b47e', grama: '#a4b47e', canteiro: '#94ad6c',
  asfalto: '#5b5f64', calcada: '#d8d4ca', branca: '#f1f1ec', amarela: '#e6bf3a', barro: '#b97f5a', brita: '#bdb7aa',
};

function conversor([lon, lat]) {
  const kx = 111320 * Math.cos((lat * Math.PI) / 180), ky = 110574;
  return (dx, dy) => [lon + dx / kx, lat + dy / ky];
}

function circulo(centro, raio, lados = 8, giro = 0) {
  const p = conversor(centro);
  const anel = [];
  for (let i = 0; i <= lados; i++) {
    const a = giro + (i % lados) * 2 * Math.PI / lados;
    anel.push(p(raio * Math.cos(a), raio * Math.sin(a)));
  }
  return anel;
}

function retangulo(centro, larg, comp, rumoGraus = 0, dx = 0, dy = 0) {
  const p = conversor(centro);
  const a = (rumoGraus * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const canto = (x, y) => { const X = x + dx, Y = y + dy; return p(X * c - Y * s, X * s + Y * c); };
  const w = larg / 2, h = comp / 2;
  const anel = [canto(-w, -h), canto(w, -h), canto(w, h), canto(-w, h)];
  return [...anel, anel[0]];
}

// Pseudoaleatório estável por posição: a mesma árvore sai sempre igual.
function semente(lon, lat) {
  const x = Math.sin(lon * 12.9898e3 + lat * 78.233e3) * 43758.5453;
  return x - Math.floor(x);
}

// Frota típica: branco, prata, cinza e preto dominam; vermelho e azul são minoria.
const CARROS = ['#ecebe7', '#e6e5e1', '#b8bbbe', '#b0b3b6', '#7a7e83', '#2a2d32', '#33363b', '#ecebe7', '#8e2a26', '#26446e'];
const COPAS = ['#4f6b33', '#5d7a3a', '#47622f', '#6a8240', '#576f36'];

export function pecasDoChao(chao) {
  const pecas = [];
  const add = (anel, base, topo, cor, tipo) => pecas.push({type: 'Feature',
    properties: {base_m: base, altura_m: topo, cor_hex: cor, tipo},
    geometry: {type: 'Polygon', coordinates: [anel]}});
  for (const f of chao.features) {
    const p = f.properties;
    const c = f.geometry.coordinates;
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
      // Cabine com beiral largo e cancela listrada atravessando a via.
      add(retangulo(c, 2.8, 2.8, 0, -4.5, 0), 0, 2.7, '#eeeeea', 'guarita');
      add(retangulo(c, 2.4, 0.08, 0, -4.5, -1.43), 0.9, 2.2, '#5b7887', 'guarita');
      add(retangulo(c, 4.0, 4.0, 0, -4.5, 0), 2.7, 2.95, '#9aa1a6', 'guarita');
      add(retangulo(c, 0.4, 0.4, 0, -2.6, 0), 0, 1.0, '#e2c341', 'cancela');
      for (let i = 0; i < 5; i++) add(retangulo(c, 1.0, 0.1, 0, -2.0 + i * 1.0 + 0.5, 0), 0.9, 1.0, i % 2 ? '#ffffff' : '#c8332b', 'cancela');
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
    for (const v of anel.slice(0, -1)) add(circulo(v, 0.15, 6), 0, 3.2, '#6e4a36', 'pergola');
    pecas.push({type: 'Feature', properties: {base_m: 3.2, altura_m: 3.35, cor_hex: '#7a5340', tipo: 'pergola'}, geometry: f.geometry});
    pecas.push({type: 'Feature', properties: {base_m: 3.35, altura_m: 3.5, cor_hex: '#2c4262', tipo: 'pergola'}, geometry: f.geometry});
  }
  return {type: 'FeatureCollection', features: pecas};
}
