/* Monta a geometria do campus fora da thread da tela (Web Worker).
   Lê os mesmos GeoJSON do mapa (campus, chão, exteriores, viaduto), triangula e extruda tudo
   em poucos buffers mesclados (uma malha por material) e devolve como ArrayBuffer transferível:
   a tela só cria as malhas, sem parse de JSON nem triangulação.
   Cores: paleta "pintada" do design system (papel, sálvia, ipê, terracota). */
import {Earcut} from 'three/src/extras/Earcut.js';
import {paraLocal, type LngLat} from './geo.ts';

type Anel = LngLat[];
interface Feicao {type: 'Feature'; geometry: {type: string; coordinates: unknown}; properties: Record<string, unknown>}
interface Colecao {features: Feicao[]}

/* ---------------------------------------------------------------- paleta */
const COR_CHAO: Record<string, string> = {
  lote: '#a9c374', mata: '#79a656', grama: '#a6cc6c', canteiro: '#93c35c', canteiro_ponta: '#93c35c',
  barro: '#d6ad84', brita: '#cdc2aa', asfalto: '#6e7684', calcada: '#ecdfc6', area_obra: '#d9b48a',
};
// altura de cada camada do chão (evita piscar onde as camadas se sobrepõem)
const NIVEL_CHAO: Record<string, number> = {
  lote: .02, mata: .04, grama: .06, barro: .07, brita: .07, area_obra: .08, asfalto: .09, calcada: .12, canteiro: .14, canteiro_ponta: .14,
};
const COR_MARCA: Record<string, string> = {branca: '#f7f2e6', amarela: '#f3d27a'};

function rgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h.slice(0, 6), 16);
  return [lin((n >> 16 & 255) / 255), lin((n >> 8 & 255) / 255), lin((n & 255) / 255)];
}
// sRGB -> linear: o Three.js trabalha em cor linear; sem isso tudo sai desbotado.
const lin = (c: number) => (c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4);
// Puxa as cores do modelo para o tom de papel: menos saturadas, mais quentes e claras.
function pintado(hex: string, quanto = .28): [number, number, number] {
  const [r, g, b] = rgb(hex);
  const papel = [lin(.98), lin(.94), lin(.86)];
  return [r + (papel[0] - r) * quanto, g + (papel[1] - g) * quanto, b + (papel[2] - b) * quanto];
}

/* ---------------------------------------------------------------- acumulador de malha */
class Malha {
  pos: number[] = []; nor: number[] = []; cor: number[] = []; idx: number[] = []; id: number[] = [];
  vert(x: number, y: number, z: number, n: [number, number, number], c: [number, number, number], id: number): number {
    this.pos.push(x, y, z); this.nor.push(...n); this.cor.push(...c); this.id.push(id);
    return this.pos.length / 3 - 1;
  }
  pronto() {
    const pos = new Float32Array(this.pos), nor = new Float32Array(this.nor), cor = new Float32Array(this.cor);
    const idx = this.pos.length / 3 > 65535 ? new Uint32Array(this.idx) : new Uint16Array(this.idx);
    const id = new Float32Array(this.id);
    return {pos, nor, cor, idx, id};
  }
}

const aneis = (g: Feicao['geometry']): Anel[][] => {
  if (g.type === 'Polygon') return [g.coordinates as Anel[]];
  if (g.type === 'MultiPolygon') return g.coordinates as Anel[][];
  return [];
};

/** Polígono plano na altura y (chão, telhado). */
function plano(m: Malha, poligono: Anel[], y: number, c: [number, number, number], id = 0) {
  const plano: number[] = [], furos: number[] = [];
  const base = m.pos.length / 3;
  for (let k = 0; k < poligono.length; k++) {
    const anel = poligono[k];
    const n = anel.length - (anel.length > 1 && anel[0][0] === anel.at(-1)![0] && anel[0][1] === anel.at(-1)![1] ? 1 : 0);
    if (k) furos.push(plano.length / 2);
    for (let i = 0; i < n; i++) {
      const [x, z] = paraLocal(anel[i]);
      plano.push(x, z);
      m.vert(x, y, z, [0, 1, 0], c, id);
    }
  }
  const tri = Earcut.triangulate(plano, furos, 2);
  // Earcut devolve no sentido do anel; o telhado precisa olhar para cima (sentido anti-horário em x/z com z para o sul)
  for (let i = 0; i < tri.length; i += 3) m.idx.push(base + tri[i], base + tri[i + 2], base + tri[i + 1]);
}

/** Prisma: paredes + telhado (+ fundo se estiver suspenso). Linhas de contorno em `linhas`. */
function prisma(m: Malha, linhas: number[], poligono: Anel[], base: number, topo: number, corParede: [number, number, number],
  corTopo: [number, number, number], id: number, comLinhas: boolean) {
  if (topo - base < 0.01) return;
  for (const anel of poligono) {
    const pts = anel.map(paraLocal);
    if (pts.length > 1 && pts[0][0] === pts.at(-1)![0] && pts[0][1] === pts.at(-1)![1]) pts.pop();
    const n = pts.length;
    if (n < 3) continue;
    // área com sinal para saber o sentido do anel (paredes viradas para fora)
    let area = 0;
    for (let i = 0; i < n; i++) { const [x1, z1] = pts[i], [x2, z2] = pts[(i + 1) % n]; area += x1 * z2 - x2 * z1; }
    const horario = area > 0;
    for (let i = 0; i < n; i++) {
      const [x1, z1] = pts[i], [x2, z2] = pts[(i + 1) % n];
      const dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz) || 1;
      const s = horario ? 1 : -1;
      const nrm: [number, number, number] = [(-dz / len) * s, 0, (dx / len) * s];
      // sombra suave pintada: paredes um pouco mais escuras embaixo (só a cor, sem custo de luz)
      const embaixo: [number, number, number] = [corParede[0] * .9, corParede[1] * .9, corParede[2] * .92];
      const a = m.vert(x1, base, z1, nrm, embaixo, id), b = m.vert(x2, base, z2, nrm, embaixo, id);
      const c = m.vert(x2, topo, z2, nrm, corParede, id), d = m.vert(x1, topo, z1, nrm, corParede, id);
      if (horario) m.idx.push(a, c, b, a, d, c); else m.idx.push(a, b, c, a, c, d);
      if (comLinhas) {
        linhas.push(x1, topo, z1, x2, topo, z2);
        // aresta vertical só onde a parede dobra (canto de verdade, não curva suave)
        const [x0, z0] = pts[(i - 1 + n) % n];
        const ax = x1 - x0, az = z1 - z0, cos = (ax * dx + az * dz) / ((Math.hypot(ax, az) || 1) * len);
        if (cos < .85) linhas.push(x1, base, z1, x1, topo, z1);
      }
    }
  }
  plano(m, poligono, topo, corTopo, id);
  if (base > .3) {
    const ini = m.idx.length;
    plano(m, poligono, base, corParede, id);
    for (let i = ini; i < m.idx.length; i += 3) { const t = m.idx[i + 1]; m.idx[i + 1] = m.idx[i + 2]; m.idx[i + 2] = t; }
  }
}

/* ---------------------------------------------------------------- montagem */
async function lerJson(url: string): Promise<Colecao | null> {
  try { const r = await fetch(url); return r.ok ? await r.json() : null; } catch { return null; }
}

self.onmessage = async () => {
  const t0 = performance.now();
  const [campus, chao, exteriores, viaduto] = await Promise.all([
    lerJson('/assets/data/campus.geojson'), lerJson('/assets/data/chao.geojson'),
    lerJson('/assets/data/exteriores.geojson'), lerJson('/assets/data/viaduto.geojson'),
  ]);
  const t1 = performance.now();

  const solo = new Malha(), marcas = new Malha(), predios = new Malha(), linhas: number[] = [];
  const arvores: number[] = [], carros: number[] = [], postes: number[] = [];
  const nomesPredios: {id: string; nome: string}[] = [{id: '', nome: ''}];
  const idDoPredio = new Map<string, number>();
  const idPredio = (chave: string, nome: string) => {
    if (!idDoPredio.has(chave)) { idDoPredio.set(chave, nomesPredios.length); nomesPredios.push({id: chave, nome}); }
    return idDoPredio.get(chave)!;
  };

  // nomes dos prédios (campus.geojson)
  const nomePor = new Map<string, string>();
  for (const f of campus?.features || []) if (f.properties.predio) nomePor.set(String(f.properties.predio), String(f.properties.nome || f.properties.predio));

  // chão
  for (const f of chao?.features || []) {
    const p = f.properties, tipo = String(p.tipo);
    if (f.geometry.type === 'Point') {
      const [x, z] = paraLocal(f.geometry.coordinates as LngLat);
      if (tipo === 'arvore') arvores.push(x, z, Number(p.raio_m) || 2.5);
      else if (tipo === 'carro') carros.push(x, z, Number(p.rumo) || 0);
      else if (tipo === 'poste') postes.push(x, z, Number(p.altura_m) || 7);
      continue;
    }
    if (tipo === 'marca') {
      for (const pol of aneis(f.geometry)) plano(marcas, pol, .13, rgb(COR_MARCA[String(p.cor)] || COR_MARCA.branca));
      continue;
    }
    const cor = COR_CHAO[tipo];
    if (!cor) continue;
    for (const pol of aneis(f.geometry)) {
      if ((tipo === 'canteiro' || tipo === 'canteiro_ponta') && p.altura_m) prisma(solo, [], pol, 0, Number(p.altura_m), rgb('#b9a98a'), rgb(cor), 0, false);
      else plano(solo, pol, NIVEL_CHAO[tipo] ?? .05, rgb(cor));
    }
  }
  // vias e praças do campus.geojson (onde o chão detalhado não cobre)
  for (const f of campus?.features || []) {
    const t = String(f.properties.tipo);
    if (t === 'estacionamento' || t === 'praca') for (const pol of aneis(f.geometry)) plano(solo, pol, .03, rgb(t === 'praca' ? '#e4d6bb' : '#8a8f98'));
  }

  // prédios: o modelo detalhado (exteriores) onde existe; o bloco simples nos outros
  const comExterior = new Set((exteriores?.features || []).map((f) => String(f.properties.predio)));
  for (const f of exteriores?.features || []) {
    const p = f.properties, chave = String(p.predio);
    const id = idPredio(chave, nomePor.get(chave) || chave);
    const base = Number(p.base_m) || 0, topo = Number(p.altura_m) || 0;
    const cor = pintado(String(p.cor_hex || '#d8d2c4'));
    const grande = topo - base >= 1.2;
    for (const pol of aneis(f.geometry)) prisma(predios, linhas, pol, base, topo, cor, [cor[0] * 1.04, cor[1] * 1.03, cor[2] * 1.0], id, grande);
  }
  for (const f of campus?.features || []) {
    const p = f.properties;
    if (p.tipo !== 'predio' || comExterior.has(String(p.predio))) continue;
    const chave = String(p.predio || p.id);
    const id = idPredio(chave, String(p.nome || chave));
    for (const pol of aneis(f.geometry)) prisma(predios, linhas, pol, 0, Number(p.altura) || 6, pintado('#e3d5bb', .1), pintado('#c9b48f', .1), id, true);
  }
  for (const f of viaduto?.features || []) {
    const p = f.properties;
    for (const pol of aneis(f.geometry)) prisma(predios, linhas, pol, Number(p.base_m) || 0, Number(p.altura_m) || 0, pintado(String(p.cor_hex || '#8a8f98'), .2), pintado(String(p.cor_hex || '#8a8f98'), .15), 0, p.tipo === 'tabuleiro');
  }

  // caixa dos prédios com modelo detalhado: o núcleo do campus (a câmera abre enquadrando ela)
  const caixa = [Infinity, Infinity, -Infinity, -Infinity];
  for (const f of exteriores?.features || []) {
    if (String(f.properties.predio).startsWith('osm-')) continue;   // avulsos longe do núcleo
    for (const pol of aneis(f.geometry)) for (const p of pol[0]) {
      const [x, z] = paraLocal(p);
      caixa[0] = Math.min(caixa[0], x); caixa[1] = Math.min(caixa[1], z); caixa[2] = Math.max(caixa[2], x); caixa[3] = Math.max(caixa[3], z);
    }
  }
  const t2 = performance.now();
  const s = solo.pronto(), m = marcas.pronto(), pr = predios.pronto();
  const ln = new Float32Array(linhas), ar = new Float32Array(arvores), ca = new Float32Array(carros), po = new Float32Array(postes);
  const transferir = [s, m, pr].flatMap((x) => [x.pos.buffer, x.nor.buffer, x.cor.buffer, x.idx.buffer, x.id.buffer]).concat([ln.buffer, ar.buffer, ca.buffer, po.buffer]);
  (self as unknown as Worker).postMessage({solo: s, marcas: m, predios: pr, linhas: ln, arvores: ar, carros: ca, postes: po, nomesPredios, caixa,
    tempos: {baixar: Math.round(t1 - t0), montar: Math.round(t2 - t1)}}, transferir as Transferable[]);
};
