/* Monta a geometria do campus fora da thread da tela (Web Worker).
   Lê os mesmos GeoJSON do mapa (campus, chão, exteriores, viaduto), triangula e extruda tudo
   em poucos buffers mesclados (uma malha por material) e devolve como ArrayBuffer transferível:
   a tela só cria as malhas, sem parse de JSON nem triangulação.
   Cores: paleta "pintada" do design system (papel, sálvia, ipê, terracota). */
import {Earcut} from 'three/src/extras/Earcut.js';
import {paraLngLat, paraLocal, type LngLat} from './geo.ts';
import {centroAnel, contem, envelope, type Edificio, type Faixa} from './plantas.ts';
import {visivelNaBorda} from './borda.ts';
import {infoDe} from '../shared/ambientes.ts';
import {pecasDoChao} from '../campus/chao3d.ts';
import {pontosDeLuz} from '../campus/luzes.ts';
import {montarTransito} from './transito-rotas.ts';
import type {Colecao as ColecaoMapa} from '../shared/tipos.ts';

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
  pos: number[] = []; nor: number[] = []; cor: number[] = []; idx: number[] = []; id: number[] = []; luz: number[] = [];
  /** Brilho à noite das próximas peças: 0 nada, 1 vidraça (acende amarela), 2 lâmpada. */
  brilho = 0;
  vert(x: number, y: number, z: number, n: [number, number, number], c: [number, number, number], id: number): number {
    this.pos.push(x, y, z); this.nor.push(...n); this.cor.push(...c); this.id.push(id); this.luz.push(this.brilho);
    return this.pos.length / 3 - 1;
  }
  pronto() {
    const pos = new Float32Array(this.pos), nor = new Float32Array(this.nor), cor = new Float32Array(this.cor);
    const idx = this.pos.length / 3 > 65535 ? new Uint32Array(this.idx) : new Uint16Array(this.idx);
    const id = new Float32Array(this.id), luz = new Float32Array(this.luz);
    return {pos, nor, cor, idx, id, luz};
  }
}

const aneis = (g: Feicao['geometry']): Anel[][] => {
  if (g.type === 'Polygon') return [g.coordinates as Anel[]];
  if (g.type === 'MultiPolygon') return g.coordinates as Anel[][];
  return [];
};

/* ---------------------------------------------------------- mais árvores */
// O levantamento só traz as árvores que estão no OSM; o resto da grama ficava pelado.
// Espalha mais árvores (semente fixa: o mapa sai sempre igual) na grama, no lote e mais
// densas na mata, longe de prédios, vias, calçadas, obras, viaduto e das árvores que já existem.
const BLOQUEIA_ARVORE = new Set(['asfalto', 'calcada', 'pergola_solar', 'barro', 'brita', 'area_obra', 'canteiro', 'canteiro_ponta', 'marca']);
const LARGURA_VIA: Record<string, number> = {rodovia: 14, via: 8, caminho: 3};
const MAX_NOVAS = 3600;

function espalharArvores(arvores: number[], chao: Colecao | null, campus: Colecao | null, viaduto: Colecao | null, exteriores: Colecao | null, outros: LngLat[][] = []) {
  const local = (pol: Anel[]) => pol.map((anel) => anel.map((p) => paraLocal(p) as LngLat));
  const caixaDe = (anel: LngLat[]) => {
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
    for (const [x, z] of anel) { a = Math.min(a, x); b = Math.min(b, z); c = Math.max(c, x); d = Math.max(d, z); }
    return [a, b, c, d];
  };
  type Area = {pol: LngLat[][]; cx: number[]; densidade: number};
  const areas: Area[] = [], bloqueios: {anel: LngLat[]; cx: number[]}[] = [], vias: {a: LngLat; b: LngLat; meia: number}[] = [];
  const bloquear = (g: Feicao['geometry']) => {
    for (const pol of aneis(g)) { const anel = local(pol)[0]; if (anel) bloqueios.push({anel, cx: caixaDe(anel)}); }
  };
  for (const f of chao?.features || []) {
    const tipo = String(f.properties.tipo);
    if (f.geometry.type === 'Point') continue;
    if (tipo === 'grama' || tipo === 'lote' || tipo === 'mata') {
      // árvores por m²: lote é o chão de tudo, então bem ralo; mata bem cheia
      const densidade = tipo === 'mata' ? 1 / 150 : tipo === 'grama' ? 1 / 380 : 1 / 1100;
      for (const pol of aneis(f.geometry)) { const l = local(pol); areas.push({pol: l, cx: caixaDe(l[0]), densidade}); }
    } else if (BLOQUEIA_ARVORE.has(tipo)) bloquear(f.geometry);
  }
  for (const f of campus?.features || []) {
    const tipo = String(f.properties.tipo);
    if (tipo === 'predio' || tipo === 'estacionamento' || tipo === 'praca' || tipo === 'quadra') bloquear(f.geometry);
    const meia = LARGURA_VIA[tipo];
    if (meia && f.geometry.type === 'LineString') {
      const pts = (f.geometry.coordinates as LngLat[]).map((p) => paraLocal(p) as LngLat);
      for (let i = 1; i < pts.length; i++) vias.push({a: pts[i - 1], b: pts[i], meia: meia / 2 + 2});
    }
  }
  for (const f of [...(viaduto?.features || []), ...(exteriores?.features || [])]) bloquear(f.geometry);
  for (const anel of outros) bloqueios.push({anel, cx: caixaDe(anel)});   // corredor do BRT (já em metros)

  // grade de 8 m com as árvores (antigas e novas) para manter distância entre elas
  const CEL = 8, grade = new Map<string, number[]>();
  const chave = (x: number, z: number) => `${Math.floor(x / CEL)},${Math.floor(z / CEL)}`;
  const guardar = (x: number, z: number, r: number) => {
    const k = chave(x, z);
    (grade.get(k) || grade.set(k, []).get(k)!).push(x, z, r);
  };
  for (let i = 0; i < arvores.length; i += 3) guardar(arvores[i], arvores[i + 1], arvores[i + 2]);
  const folga = (x: number, z: number, r: number) => {
    const gx = Math.floor(x / CEL), gz = Math.floor(z / CEL);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const v = grade.get(`${gx + i},${gz + j}`);
      if (v) for (let k = 0; k < v.length; k += 3) if (Math.hypot(v[k] - x, v[k + 1] - z) < (v[k + 2] + r) * 1.15) return false;
    }
    return true;
  };
  const distSeg = (x: number, z: number, [ax, az]: LngLat, [bx, bz]: LngLat) => {
    const dx = bx - ax, dz = bz - az, l = dx * dx + dz * dz;
    const t = l ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l)) : 0;
    return Math.hypot(x - ax - t * dx, z - az - t * dz);
  };
  const livre = (x: number, z: number, r: number) => {
    for (const {anel, cx} of bloqueios) {
      if (x < cx[0] - r || x > cx[2] + r || z < cx[1] - r || z > cx[3] + r) continue;
      // o tronco e a copa: o centro e quatro pontos na borda da copa
      if (contem(anel, [x, z]) || contem(anel, [x + r, z]) || contem(anel, [x - r, z]) || contem(anel, [x, z + r]) || contem(anel, [x, z - r])) return false;
    }
    for (const v of vias) if (distSeg(x, z, v.a, v.b) < v.meia + r) return false;
    return true;
  };
  const dentro = (pol: LngLat[][], x: number, z: number) => contem(pol[0], [x, z]) && !pol.slice(1).some((furo) => contem(furo, [x, z]));

  // gerador com semente fixa (mulberry32)
  let semente = 0x5eed1e;
  const aleatorio = () => {
    semente = (semente + 0x6d2b79f5) | 0;
    let t = Math.imul(semente ^ (semente >>> 15), 1 | semente);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  // mata primeiro (mais densa), depois grama e por fim o lote; para no limite
  areas.sort((a, b) => b.densidade - a.densidade);
  let novas = 0;
  for (const area of areas) {
    const [x0, z0, x1, z1] = area.cx;
    const alvo = Math.min(MAX_NOVAS - novas, Math.round((x1 - x0) * (z1 - z0) * area.densidade));
    let feitas = 0;
    for (let tentativa = 0; tentativa < alvo * 6 && feitas < alvo; tentativa++) {
      const x = x0 + aleatorio() * (x1 - x0), z = z0 + aleatorio() * (z1 - z0);
      const r = 1.8 + aleatorio() * 1.6;
      if (!dentro(area.pol, x, z) || !visivelNaBorda(paraLngLat(x, z)) || !folga(x, z, r) || !livre(x, z, r)) continue;
      arvores.push(x, z, r);
      guardar(x, z, r);
      feitas++;
    }
    novas += feitas;
    if (novas >= MAX_NOVAS) break;
  }
}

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
  for (const [indiceAnel, anel] of poligono.entries()) {
    const pts = anel.map(paraLocal);
    if (pts.length > 1 && pts[0][0] === pts.at(-1)![0] && pts[0][1] === pts.at(-1)![1]) pts.pop();
    const n = pts.length;
    if (n < 3) continue;
    // área com sinal para saber o sentido do anel (paredes viradas para fora)
    let area = 0;
    for (let i = 0; i < n; i++) { const [x1, z1] = pts[i], [x2, z2] = pts[(i + 1) % n]; area += x1 * z2 - x2 * z1; }
    const faceExterna = (area > 0) === (indiceAnel === 0);
    for (let i = 0; i < n; i++) {
      const [x1, z1] = pts[i], [x2, z2] = pts[(i + 1) % n];
      const dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz) || 1;
      const s = faceExterna ? 1 : -1;
      const nrm: [number, number, number] = [(dz / len) * s, 0, (-dx / len) * s];
      // sombra suave pintada: paredes um pouco mais escuras embaixo (só a cor, sem custo de luz)
      const embaixo: [number, number, number] = [corParede[0] * .9, corParede[1] * .9, corParede[2] * .92];
      const a = m.vert(x1, base, z1, nrm, embaixo, id), b = m.vert(x2, base, z2, nrm, embaixo, id);
      const c = m.vert(x2, topo, z2, nrm, corParede, id), d = m.vert(x1, topo, z1, nrm, corParede, id);
      if (faceExterna) m.idx.push(a, c, b, a, d, c); else m.idx.push(a, b, c, a, c, d);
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

/* ---------------------------------------------------------------- sala aberta (2.5D) */
// Sala por dentro como maquete: piso na cor da sala e paredes baixas com espessura, sem teto,
// para ver o interior de cima. As portas abrem um vão na parede.
const PAREDE_SALA = 1.3, ESPESSURA_PAREDE = .16;
type Vao = {x: number; z: number; raio: number};

function vaosDasPortas(portas: Feicao[]): Vao[] {
  const vaos: Vao[] = [];
  for (const f of portas) for (const pol of aneis(f.geometry)) {
    const pts = pol[0].map(paraLocal);
    const xs = pts.map(p => p[0]), zs = pts.map(p => p[1]);
    const x = (Math.min(...xs) + Math.max(...xs)) / 2, z = (Math.min(...zs) + Math.max(...zs)) / 2;
    // meia largura da porta: a maior dimensão do retângulo dela, com folga mínima de 45 cm
    const raio = Math.max(.45, Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)) / 2);
    vaos.push({x, z, raio});
  }
  return vaos;
}

/** Trechos [t0, t1] (0..1) da aresta que ficam de pé, tirando os vãos das portas encostadas nela. */
function trechosDaParede(x1: number, z1: number, x2: number, z2: number, vaos: Vao[]): [number, number][] {
  const dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz);
  if (len < .05) return [];
  const cortes: [number, number][] = [];
  for (const v of vaos) {
    const t = ((v.x - x1) * dx + (v.z - z1) * dz) / (len * len);
    if (t < -.1 || t > 1.1) continue;
    const dist = Math.abs((v.x - x1) * dz - (v.z - z1) * dx) / len;
    if (dist > .6) continue;
    cortes.push([t - v.raio / len, t + v.raio / len]);
  }
  cortes.sort((a, b) => a[0] - b[0]);
  const trechos: [number, number][] = [];
  let ini = 0;
  for (const [a, b] of cortes) { if (a > ini) trechos.push([ini, Math.min(a, 1)]); ini = Math.max(ini, b); }
  if (ini < 1) trechos.push([ini, 1]);
  return trechos.filter(([a, b]) => (b - a) * len > .08);
}

function salaAberta(m: Malha, poligono: Anel[], base: number, topo: number, cor: string, id: number, vaos: Vao[]) {
  const corPiso = pintado(cor, .12), corParede = pintado(cor, .3), corTopo = pintado(cor, -.12);
  plano(m, poligono, base + .03, corPiso, id);
  const alto = base + Math.min(PAREDE_SALA, topo - base);
  for (const [k, anel] of poligono.entries()) {
    const pts = anel.map(paraLocal);
    if (pts.length > 1 && pts[0][0] === pts.at(-1)![0] && pts[0][1] === pts.at(-1)![1]) pts.pop();
    const n = pts.length;
    if (n < 3) continue;
    let area = 0;
    for (let i = 0; i < n; i++) { const [a, b] = pts[i], [c, d] = pts[(i + 1) % n]; area += a * d - c * b; }
    const s = ((area > 0) === (k === 0)) ? -1 : 1;   // -1: normal de fora para dentro
    for (let i = 0; i < n; i++) {
      const [ax, az] = pts[i], [bx, bz] = pts[(i + 1) % n];
      const dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz) || 1;
      const nx = (dz / len) * s, nz = (-dx / len) * s;      // aponta para dentro da sala
      for (const [t0, t1] of trechosDaParede(ax, az, bx, bz, vaos)) {
        const x1 = ax + dx * t0, z1 = az + dz * t0, x2 = ax + dx * t1, z2 = az + dz * t1;
        const ix1 = x1 + nx * ESPESSURA_PAREDE, iz1 = z1 + nz * ESPESSURA_PAREDE, ix2 = x2 + nx * ESPESSURA_PAREDE, iz2 = z2 + nz * ESPESSURA_PAREDE;
        const caixa = (p: [number, number][], nrm: [number, number, number]) => {
          const embaixo: [number, number, number] = [corParede[0] * .86, corParede[1] * .86, corParede[2] * .9];
          const a = m.vert(p[0][0], base, p[0][1], nrm, embaixo, id), b = m.vert(p[1][0], base, p[1][1], nrm, embaixo, id);
          const c = m.vert(p[1][0], alto, p[1][1], nrm, corParede, id), d = m.vert(p[0][0], alto, p[0][1], nrm, corParede, id);
          m.idx.push(a, c, b, a, d, c, a, b, c, a, c, d);   // dupla face: vista de dentro e de fora
        };
        caixa([[x1, z1], [x2, z2]], [-nx, 0, -nz]);
        caixa([[ix1, iz1], [ix2, iz2]], [nx, 0, nz]);
        caixa([[x1, z1], [ix1, iz1]], [-dz / len, 0, dx / len]);
        caixa([[x2, z2], [ix2, iz2]], [dz / len, 0, -dx / len]);
        // tampo da parede, um tom mais escuro: desenha o contorno da sala vista de cima
        const q = [m.vert(x1, alto, z1, [0, 1, 0], corTopo, id), m.vert(x2, alto, z2, [0, 1, 0], corTopo, id),
          m.vert(ix2, alto, iz2, [0, 1, 0], corTopo, id), m.vert(ix1, alto, iz1, [0, 1, 0], corTopo, id)];
        m.idx.push(q[0], q[1], q[2], q[0], q[2], q[3], q[0], q[2], q[1], q[0], q[3], q[2]);
      }
    }
  }
}

/** Sala que vira maquete aberta: bloco de sala comum, sem altura própria na planta. */
const salaVazada = (p: Record<string, unknown>, altura: number) =>
  p.altura_m == null && p.base_m == null && altura >= 2 && p.categoria !== 'elevador';

/** Prisma com altura própria em cada canto (bases[i], topos[i]): rampas e taludes do viaduto
    sobem e descem inclinados, sem os degraus de um prisma por trecho. Só anel simples. */
function prismaInclinado(m: Malha, linhas: number[], anel: Anel, bases: number[], topos: number[], corParede: [number, number, number],
  corTopo: [number, number, number], comLinhas: boolean) {
  const pts = anel.map(paraLocal);
  if (pts.length > 1 && pts[0][0] === pts.at(-1)![0] && pts[0][1] === pts.at(-1)![1]) pts.pop();
  const n = pts.length;
  if (n < 3 || bases.length < n || topos.length < n) return;
  let area = 0;
  for (let i = 0; i < n; i++) { const [x1, z1] = pts[i], [x2, z2] = pts[(i + 1) % n]; area += x1 * z2 - x2 * z1; }
  const externa = area > 0;
  const embaixo: [number, number, number] = [corParede[0] * .9, corParede[1] * .9, corParede[2] * .92];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    if (topos[i] - bases[i] < .01 && topos[j] - bases[j] < .01) continue;   // parede sem altura (pé do talude)
    const [x1, z1] = pts[i], [x2, z2] = pts[j];
    const dx = x2 - x1, dz = z2 - z1, len = Math.hypot(dx, dz) || 1, s = externa ? 1 : -1;
    const nrm: [number, number, number] = [(dz / len) * s, 0, (-dx / len) * s];
    const a = m.vert(x1, bases[i], z1, nrm, embaixo, 0), b = m.vert(x2, bases[j], z2, nrm, embaixo, 0);
    const c = m.vert(x2, topos[j], z2, nrm, corParede, 0), d = m.vert(x1, topos[i], z1, nrm, corParede, 0);
    if (externa) m.idx.push(a, c, b, a, d, c); else m.idx.push(a, b, c, a, c, d);
    // Só as bordas no sentido da pista (lados 0-1 e 2-3 da faixa): as transversais riscavam a
    // avenida a cada 5 m, como se fosse feita de placas.
    if (comLinhas && (n !== 4 || i % 2 === 0)) linhas.push(x1, topos[i], z1, x2, topos[j], z2);
  }
  // Tampa em leque a partir do canto 0, cada triângulo com a própria normal, virada para cima.
  const face = (alturas: number[], cima: boolean, cor: [number, number, number]) => {
    for (let k = 1; k < n - 1; k++) {
      const v = [0, k, k + 1].map((i) => [pts[i][0], alturas[i], pts[i][1]]);
      const ux = v[1][0] - v[0][0], uy = v[1][1] - v[0][1], uz = v[1][2] - v[0][2];
      const wx = v[2][0] - v[0][0], wy = v[2][1] - v[0][1], wz = v[2][2] - v[0][2];
      let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
      const l = Math.hypot(nx, ny, nz) || 1;
      nx /= l; ny /= l; nz /= l;
      const inverter = (ny < 0) === cima;
      if (inverter) { nx = -nx; ny = -ny; nz = -nz; }
      const ids = v.map((p) => m.vert(p[0], p[1], p[2], [nx, ny, nz], cor, 0));
      if (inverter) m.idx.push(ids[0], ids[2], ids[1]); else m.idx.push(ids[0], ids[1], ids[2]);
    }
  };
  face(topos, true, corTopo);
  if (Math.min(...bases.slice(0, n)) > .3) face(bases, false, corParede);
}

/* ---------------------------------------------------------------- montagem */
async function lerJson(url: string): Promise<Colecao | null> {
  try { const r = await fetch(url); return r.ok ? await r.json() : null; } catch { return null; }
}

async function carregarInterior(id: string) {
  const resposta = await fetch('/api/plantas/' + encodeURIComponent(id));
  if (!resposta.ok) throw new Error('Planta indisponível');
  const doc = await resposta.json() as Colecao & {properties: {andares: {nivel: number; nome: string}[]; referencia_vertical_m?: number; pe_direito?: number}};
  const ref = doc.properties.referencia_vertical_m ?? 0, pe = doc.properties.pe_direito ?? 4.1;
  const pisos = doc.properties.andares.map(({nivel, nome}) => {
    const m = new Malha(), laje = ref + nivel * pe, piso = laje + .12;
    const features = doc.features.filter(f => f.properties.andar === nivel);
    const ambientes = features.filter(f => f.properties.tipo === 'ambiente');
    const salas = ambientes.map(f => {
      const p = f.properties, info = infoDe(p);
      return {codigo: String(p.id), nome: String(p.nome || p.id), nomeado: !!p.nomeado,
        centro: p.rotulo as LngLat || centroAnel(aneis(f.geometry)[0][0]),
        altura: piso + (salaVazada(p, info.altura) ? PAREDE_SALA : Number(p.rampa_id ? .2 : p.altura_m ?? info.altura)), area: Number(p.area_m2),
        categoria: info.um, icone: info.icone, cor: info.cor};
    });
    const ids = new Map(ambientes.map((f, i) => [f.properties.id, i + 1]));
    const vaos = vaosDasPortas(features.filter(f => f.properties.tipo === 'porta'));
    const rampas = new Map(ambientes.filter(f => f.properties.rampa_id).map(f => [f.properties.rampa_id, ids.get(f.properties.id)!]));
    for (const f of features) {
      const p = f.properties, info = infoDe(p);
      const origem = ref + Number(p.andar_origem ?? Math.max(0, nivel - 1)) * pe + .12;
      let base = piso, topo: number, tinta: string;
      let sala = ids.get(p.ambiente_id) ?? 0;
      switch (p.tipo) {
        case 'piso':
          base = nivel === 0 ? 0 : laje; topo = piso + Number(p.altura_m ?? 0); tinta = '#d9dde3'; break;
        case 'ambiente':
          if (p.rampa_id || p.modelo_id) continue;
          if (salaVazada(p, info.altura)) {
            salaAberta(m, aneis(f.geometry)[0] ? aneis(f.geometry)[0] : [], piso, piso + info.altura, String(p.cor_hex ?? info.cor), ids.get(p.id)!, vaos);
            for (const pol of aneis(f.geometry).slice(1)) salaAberta(m, pol, piso, piso + info.altura, String(p.cor_hex ?? info.cor), ids.get(p.id)!, vaos);
            continue;
          }
          base += Number(p.base_m ?? 0); topo = piso + Number(p.altura_m ?? info.altura);
          tinta = String(p.cor_hex ?? info.cor); sala = ids.get(p.id)!; break;
        case 'porta':
          topo = piso + .2; tinta = '#fbf8f1'; break;
        case 'degrau': {
          const h = Number(p.altura_escada ?? pe);
          base = origem + .2 + Number(p.base_subida ?? 0) * h;
          topo = origem + .2 + Number(p.subida) * h; tinta = '#f29a6c'; break;
        }
        case 'rampa_trecho':
          base = origem + Number(p.base_m); topo = origem + Number(p.altura_m);
          tinta = String(p.cor_hex ?? '#f6c177'); sala = rampas.get(p.rampa_id) ?? 0; break;
        case 'elemento_3d':
          base += Number(p.base_m); topo = piso + Number(p.altura_m); tinta = String(p.cor_hex ?? '#72787b'); break;
        default: continue;
      }
      const cor = rgb(tinta);
      for (const pol of aneis(f.geometry)) prisma(m, [], pol, base, topo, cor, cor, sala, false);
    }
    return {nivel, nome, salas, buffers: m.pronto()};
  });
  (self as unknown as Worker).postMessage({pisos}, pisos.flatMap(p => Object.values(p.buffers).map(a => a.buffer)));
}

/* Corredor do BRT (satélite): faixas de concreto cinza-claro no canteiro central, diferentes do
   asfalto das pistas, com o terminal do BRT Gama no meio (plataforma e cobertura branca). */
const COR_CONCRETO = '#cfccc4', COR_PLATAFORMA = '#e4e0d6', COR_COBERTURA = '#f6f4ee', MEIA_CORREDOR = 8;
function desenharCorredor(solo: Malha, marcas: Malha, predios: Malha, linhas: number[], eixo: [number, number][], terminal: number): LngLat[][] {
  if (eixo.length < 2) return [];
  const aneis: LngLat[][] = [];
  const normal = (i: number): [number, number] => {
    const a = eixo[Math.max(0, i - 1)], b = eixo[Math.min(eixo.length - 1, i + 1)];
    const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1;
    return [-dz / l, dx / l];
  };
  const lado = (i: number, o: number): [number, number] => { const [nx, nz] = normal(i); return [eixo[i][0] + nx * o, eixo[i][1] + nz * o]; };
  const ll = (q: [number, number]) => paraLngLat(q[0], q[1]);
  const s: number[] = [0];
  for (let i = 1; i < eixo.length; i++) s.push(s[i - 1] + Math.hypot(eixo[i][0] - eixo[i - 1][0], eixo[i][1] - eixo[i - 1][1]));
  const concreto = rgb(COR_CONCRETO), branca = rgb(COR_MARCA.branca);
  for (let i = 1; i < eixo.length; i++) {
    const anel = [lado(i - 1, MEIA_CORREDOR), lado(i, MEIA_CORREDOR), lado(i, -MEIA_CORREDOR), lado(i - 1, -MEIA_CORREDOR)];
    aneis.push(anel as LngLat[]);
    plano(solo, [anel.map(ll)], .1, concreto);
    // tracejado no meio (fora do terminal) e as bordas contínuas
    const noTerminal = terminal >= 0 && Math.abs(s[i] - terminal) < 62;
    if (!noTerminal && Math.floor(s[i] / 6) % 2 === 0) plano(marcas, [[lado(i - 1, .12), lado(i, .12), lado(i, -.12), lado(i - 1, -.12)].map(ll)], .13, branca);
    for (const o of [MEIA_CORREDOR - .4, -(MEIA_CORREDOR - .4)]) plano(marcas, [[lado(i - 1, o + .12), lado(i, o + .12), lado(i, o - .12), lado(i - 1, o - .12)].map(ll)], .13, branca);
  }
  if (terminal >= 0) {
    const faixa = eixo.map((_, i) => i).filter((i) => Math.abs(s[i] - terminal) < 55);
    if (faixa.length > 1) {
      const ilha = (o: number) => [...faixa.map((i) => lado(i, o)), ...[...faixa].reverse().map((i) => lado(i, -o))].map(ll);
      prisma(predios, linhas, [ilha(3)], 0, .45, rgb('#bdb8ad'), rgb(COR_PLATAFORMA), 0, false);
      prisma(predios, linhas, [ilha(4.3)], 4.2, 4.5, rgb('#d8d5cc'), rgb(COR_COBERTURA), 0, true);
      let ultimo = -Infinity;
      for (const i of faixa) {
        if (s[i] - ultimo < 14) continue;
        ultimo = s[i];
        const [x, z] = eixo[i];
        prisma(predios, linhas, [[[x - .25, z - .25], [x + .25, z - .25], [x + .25, z + .25], [x - .25, z + .25]].map((q) => paraLngLat(q[0], q[1]))], .45, 4.2, rgb('#9aa0a8'), rgb('#9aa0a8'), 0, false);
      }
    }
  }
  return aneis;
}

self.onmessage = async ({data}) => {
  if (data?.planta) {
    try { await carregarInterior(data.planta); }
    catch { self.postMessage({erro: true}); }
    return;
  }
  const t0 = performance.now();
  const [campus, chao, exteriores, viaduto] = await Promise.all([
    lerJson('/assets/data/campus.geojson'), lerJson('/assets/data/chao.geojson'),
    lerJson('/assets/data/exteriores.geojson'), lerJson('/assets/data/viaduto.geojson'),
  ]);
  const t1 = performance.now();

  const solo = new Malha(), marcas = new Malha(), predios = new Malha(), linhas: number[] = [];
  /* Passeios dos bichos (cachorros e gatos do campus): gramados a céu aberto (as calçadas do
     miolo ficam sob as pérgolas solares e os bichos sumiam de vista), em coordenadas
     locais. Formato: [n, y, x0, z0, ..., x(n-1), z(n-1)] por área, em sequência. */
  const passeios: number[] = [];
  const guardarPasseio = (anel: Anel, y: number) => {
    const pts = anel.map(paraLocal);
    let area = 0;
    for (let i = 0; i < pts.length; i++) { const [a, b] = pts[i], [c, d] = pts[(i + 1) % pts.length]; area += a * d - c * b; }
    area = Math.abs(area) / 2;
    if (area < 80) return;
    passeios.push(pts.length, y, ...pts.flat());
  };
  // Onde bicho e flor não entram: prédios (mais abaixo), vias, calçadas, pérgolas e barro.
  const BLOQUEIA_BICHO = new Set(['asfalto', 'calcada', 'pergola_solar', 'barro', 'brita', 'area_obra', 'canteiro', 'canteiro_ponta']);
  const obstaculos: number[] = [];
  const guardarBloqueio = (anel: Anel) => { const pts = anel.map(paraLocal); obstaculos.push(pts.length, 0, ...pts.flat()); };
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
      // fora da borda do mapa, sob a névoa: não desenha (borda.ts)
      if (!visivelNaBorda(f.geometry.coordinates as LngLat)) continue;
      const [x, z] = paraLocal(f.geometry.coordinates as LngLat);
      if (tipo === 'arvore') arvores.push(x, z, Number(p.raio_m) || 2.5);
      else if (tipo === 'carro') carros.push(x, z, Number(p.rumo) || 0);
      // Postes: modelo (via, estacionamento, caminho), altura, braço e direção do braço.
      // Cuia e globo dos pátios já vêm desenhados no modelo dos prédios (desenhado: false).
      else if (tipo === 'poste' && p.desenhado !== false) postes.push(x, z, Number(p.altura_m) || 7, Number(p.braco_m) || 0, Number(p.rumo) || 0, ['via', 'estacionamento', 'caminho'].indexOf(String(p.modelo)));
      continue;
    }
    if (tipo === 'marca') {
      for (const pol of aneis(f.geometry)) plano(marcas, pol, .13, rgb(COR_MARCA[String(p.cor)] || COR_MARCA.branca));
      continue;
    }
    const cor = COR_CHAO[tipo];
    if (!cor) continue;
    for (const pol of aneis(f.geometry)) {
      if ((tipo === 'grama' || tipo === 'lote') && pol[0]?.length > 3) guardarPasseio(pol[0], NIVEL_CHAO[tipo]);
      else if (BLOQUEIA_BICHO.has(tipo) && pol[0]?.length > 3) guardarBloqueio(pol[0]);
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
  const edificios: Edificio[] = [];
  const donos = new Map<string, string>();
  for (const f of campus?.features || []) {
    const p = f.properties, anel = aneis(f.geometry)[0]?.[0];
    if (p.predio && anel) edificios.push({id: String(p.predio), nome: String(p.nome), anel: envelope(anel), centro: centroAnel(anel), altura: Number(p.altura) || 3});
  }
  for (const f of campus?.features || []) {
    const anel = aneis(f.geometry)[0]?.[0];
    if (f.properties.tipo !== 'predio' || f.properties.predio || !anel) continue;
    const praca = edificios.find(e => e.id.startsWith('praca-containers-') && contem(e.anel, centroAnel(anel)));
    if (praca) donos.set(String(f.properties.id), praca.id);
  }
  const faixas: Faixa[] = [];
  function registrar(chave: string) {
    const dono = donos.get(chave) || chave;
    const ultima = faixas.at(-1);
    if (ultima?.dono === dono) return;
    if (ultima) { ultima.fim = predios.idx.length; ultima.linhaFim = linhas.length / 3; }
    faixas.push({dono, inicio: predios.idx.length, fim: 0, linhaInicio: linhas.length / 3, linhaFim: 0});
  }
  for (const f of exteriores?.features || []) {
    const p = f.properties, chave = String(p.predio);
    registrar(chave);
    const id = idPredio(chave, nomePor.get(chave) || chave);
    const base = Number(p.base_m) || 0, topo = Number(p.altura_m) || 0;
    const cor = pintado(String(p.cor_hex || '#d8d2c4'));
    const grande = topo - base >= 1.2;
    // Vidraças acendem à noite; as peças claras das luminárias dos pátios viram lâmpada.
    const parte = String(p.parte);
    predios.brilho = ['janela', 'vidro', 'entrada-vidro', 'entrada-porta-vidro'].includes(parte) ? 1
      : parte === 'detalhe' && (p.cor_hex === '#d9dcd8' || p.cor_hex === '#f6f3e8') ? 2 : 0;
    for (const pol of aneis(f.geometry)) prisma(predios, linhas, pol, base, topo, cor, [cor[0] * 1.04, cor[1] * 1.03, cor[2] * 1.0], id, grande);
    predios.brilho = 0;
  }
  for (const f of campus?.features || []) {
    const p = f.properties;
    const chave = String(p.predio || p.id);
    if (p.tipo !== 'predio' || comExterior.has(chave)) continue;
    registrar(chave);
    const id = idPredio(chave, String(p.nome || chave));
    for (const pol of aneis(f.geometry)) prisma(predios, linhas, pol, 0, Number(p.altura) || 6, pintado('#e3d5bb', .1), pintado('#c9b48f', .1), id, true);
  }
  registrar('');
  for (const f of viaduto?.features || []) {
    const p = f.properties;
    // O aterro é grama: o mesmo verde do chão em volta (sem o tom de papel), lado um pouco mais escuro.
    const aterro = p.tipo === 'aterro', grama = rgb(COR_CHAO.grama);
    const parede = aterro ? [grama[0] * .8, grama[1] * .8, grama[2] * .8] as [number, number, number] : pintado(String(p.cor_hex || '#8a8f98'), .2);
    // O tabuleiro é pista: o mesmo asfalto do chão (sem o tom de papel), para emendar com as vias.
    const topo = aterro ? grama : p.tipo === 'tabuleiro' ? rgb(COR_CHAO.asfalto) : pintado(String(p.cor_hex || '#8a8f98'), .15);
    // Peças com altura por canto (scripts/modelos_viaduto.py): rampa e talude contínuos.
    if (Array.isArray(p.bases_m) && Array.isArray(p.topos_m) && f.geometry.type === 'Polygon') {
      prismaInclinado(predios, linhas, (f.geometry.coordinates as Anel[])[0], p.bases_m as number[], p.topos_m as number[], parede, topo, p.tipo === 'tabuleiro');
      continue;
    }
    for (const pol of aneis(f.geometry)) prisma(predios, linhas, pol, Number(p.base_m) || 0, Number(p.altura_m) || 0, parede, topo, 0, p.tipo === 'tabuleiro');
  }

  // Peças do chão, as mesmas do mapa MapLibre (chao3d.ts e obras3d.ts): praça solar ao lado
  // do LDTEA (pergolado com módulos em faixas), canteiro de obras da quadra (mureta, máquinas,
  // equipe, cones, placas), bancos, abrigos de ônibus, guarita, alambrado, mesas e totens.
  // Árvores, carros e postes ficam de fora: aqui eles são instâncias (cena.ts).
  if (chao) {
    const INSTANCIAS = new Set(['arvore', 'copa', 'tronco', 'carro', 'poste']);
    for (const f of pecasDoChao(chao as unknown as ColecaoMapa).features) {
      const p = f.properties;
      if (INSTANCIAS.has(String(p.tipo))) continue;
      const base = Number(p.base_m) || 0, topo = Number(p.altura_m) || 0;
      const cor = pintado(String(p.cor_hex || '#b9b2a6'), .12);
      for (const pol of aneis(f.geometry as Feicao['geometry'])) prisma(predios, linhas, pol, base, topo, cor, [cor[0] * 1.05, cor[1] * 1.05, cor[2] * 1.03], 0, topo - base >= 2);
    }
    // Quadra interditada pela obra: o rótulo avisa, como no mapa MapLibre.
    const obras = chao.features.filter((f) => f.properties.tipo === 'area_obra' && f.properties.interditada);
    for (const e of edificios) {
      if (e.id === 'quadra' || /quadra/i.test(e.nome)) {
        if (obras.some((o) => contem(aneis(o.geometry)[0][0], e.centro))) e.nome = 'Quadra · em obras';
      }
    }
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
  // Trânsito: rotas dos carros e do BRT, e o corredor de concreto do BRT no canteiro central.
  const transito = montarTransito(campus, viaduto);
  const corredorAneis = desenharCorredor(solo, marcas, predios, linhas, transito.corredor, transito.terminal);
  espalharArvores(arvores, chao, campus, viaduto, exteriores, corredorAneis);
  const t2 = performance.now();
  faixas.at(-1)!.fim = predios.idx.length;
  faixas.at(-1)!.linhaFim = linhas.length / 3;
  const s = solo.pronto(), m = marcas.pronto(), pr = predios.pronto();
  const ln = new Float32Array(linhas), ar = new Float32Array(arvores), ca = new Float32Array(carros), po = new Float32Array(postes);
  // Luzes da noite (as mesmas do clima do MapLibre): x, z, raio, força, r, g, b, núcleo, pisca, altura.
  const luzes: number[] = [];
  for (const f of pontosDeLuz(chao as unknown as ColecaoMapa, exteriores as unknown as ColecaoMapa).features) {
    if (!visivelNaBorda(f.geometry.coordinates as LngLat)) continue;
    const q = f.properties, [x, z] = paraLocal(f.geometry.coordinates as LngLat), [r, g, b] = rgb(String(q.cor));
    luzes.push(x, z, Number(q.raio), Number(q.forca), r, g, b, q.nucleo ? 1 : 0, q.pisca ? 1 : 0, Number(q.altura) || 0);
  }
  // Contorno dos prédios: os bichos não entram (há calçada desenhada por baixo de alguns).
  for (const f of campus?.features || []) {
    if (!['predio', 'estacionamento'].includes(String(f.properties.tipo))) continue;
    for (const pol of aneis(f.geometry)) {
      const pts = pol[0].map(paraLocal);
      if (pts.length > 2) obstaculos.push(pts.length, 0, ...pts.flat());
    }
  }
  const lz = new Float32Array(luzes), pa = new Float32Array(passeios), ob = new Float32Array(obstaculos);
  const ro = new Float32Array(transito.rotas), co = new Float32Array([transito.terminal, ...transito.corredor.flat()]);
  const transferir = [s, m, pr].flatMap((x) => [x.pos.buffer, x.nor.buffer, x.cor.buffer, x.idx.buffer, x.id.buffer, x.luz.buffer]).concat([ln.buffer, ar.buffer, ca.buffer, po.buffer, lz.buffer, pa.buffer, ob.buffer, ro.buffer, co.buffer]);
  (self as unknown as Worker).postMessage({solo: s, marcas: m, predios: pr, linhas: ln, arvores: ar, carros: ca, postes: po, luzes: lz, passeios: pa, obstaculos: ob, rotas: ro, corredor: co, nomesPredios, caixa, edificios, faixas,
    tempos: {baixar: Math.round(t1 - t0), montar: Math.round(t2 - t1)}}, transferir as Transferable[]);
};
