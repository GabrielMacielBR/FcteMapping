/* Relevo do chão no mapa 3D (scripts/relevo.py: Copernicus GLO-30, sem prédios, viaduto e
   copas; patamar plano sob cada prédio). Lê os blocos z15 (≈4,8 m por pixel, codificação
   terrarium) e responde a altura do chão em qualquer ponto, em metros, relativa ao centro do
   campus: o campus fica perto de 0 e o cerrado a sudoeste desce. Fora da área coberta vale a
   borda mais próxima. Sem os blocos (offline no primeiro acesso), tudo fica plano (0).

   Quem posiciona algo no chão soma alturaEm(x, z); a geometria fixa do worker é levantada de
   uma vez por relevarGeometria (com triângulos do chão subdivididos para seguir o terreno). */
import * as THREE from 'three';
import {paraLngLat, paraLocal, type LngLat} from './geo.ts';
import {CENTRO} from './borda.ts';

const Z = 15;
// Exagero leve: o campus desce ~10 m em 500 m, quase invisível em vista de cima sem ele.
const EXAGERO = 1.6;

type Grade = {dados: Float32Array; largura: number; altura: number; x0: number; y0: number};
let grade: Grade | null = null;
let base = 0;

function pixelMundo([lon, lat]: LngLat): [number, number] {
  const n = 2 ** Z * 256;
  const s = Math.sin((lat * Math.PI) / 180);
  return [((lon + 180) / 360) * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n];
}

function amostra(px: number, py: number): number {
  if (!grade) return 0;
  const {dados, largura, altura, x0, y0} = grade;
  const x = Math.min(largura - 1.001, Math.max(0, px - x0 - .5));
  const y = Math.min(altura - 1.001, Math.max(0, py - y0 - .5));
  const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j;
  const k = j * largura + i;
  const a = dados[k], b = dados[k + 1], c = dados[k + largura], d = dados[k + largura + 1];
  return (a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy;
}

/** Altura do chão (m) no ponto local (x leste, z sul), relativa ao centro do campus. */
export function alturaEm(x: number, z: number): number {
  if (!grade) return 0;
  const [px, py] = pixelMundo(paraLngLat(x, z));
  return (amostra(px, py) - base) * EXAGERO;
}

async function bloco(x: number, y: number): Promise<ImageData | null> {
  try {
    const r = await fetch(`/assets/data/relevo/${Z}/${x}/${y}.png`);
    if (!r.ok) return null;
    const img = await createImageBitmap(await r.blob(), {colorSpaceConversion: 'none', premultiplyAlpha: 'none'});
    const tela = new OffscreenCanvas(img.width, img.height);
    const ctx = tela.getContext('2d', {willReadFrequently: true})!;
    ctx.drawImage(img, 0, 0);
    return ctx.getImageData(0, 0, img.width, img.height);
  } catch { return null; }
}

/** Baixa os blocos que cobrem a caixa do relevo (info.json). Chame antes de montar a cena. */
export async function carregarRelevo(): Promise<void> {
  try {
    const info = await (await fetch('/assets/data/relevo/info.json')).json() as {caixa: [number, number, number, number]};
    const [o, s, l, n] = info.caixa;
    const [ax, ay] = pixelMundo([o, n]), [bx, by] = pixelMundo([l, s]);
    const tx0 = Math.floor(ax / 256), tx1 = Math.floor(bx / 256), ty0 = Math.floor(ay / 256), ty1 = Math.floor(by / 256);
    const largura = (tx1 - tx0 + 1) * 256, altura = (ty1 - ty0 + 1) * 256;
    const dados = new Float32Array(largura * altura);
    const pedidos: Promise<void>[] = [];
    for (let tx = tx0; tx <= tx1; tx++) for (let ty = ty0; ty <= ty1; ty++) {
      pedidos.push(bloco(tx, ty).then((im) => {
        if (!im) throw new Error(`bloco ${tx}/${ty}`);
        const ox = (tx - tx0) * 256, oy = (ty - ty0) * 256;
        for (let j = 0; j < 256; j++) for (let i = 0; i < 256; i++) {
          const p = (j * 256 + i) * 4, d = im.data;
          dados[(oy + j) * largura + ox + i] = d[p] * 256 + d[p + 1] + d[p + 2] / 256 - 32768;
        }
      }));
    }
    await Promise.all(pedidos);
    grade = {dados, largura, altura, x0: tx0 * 256, y0: ty0 * 256};
    base = amostra(...pixelMundo(CENTRO));
  } catch (e) {
    grade = null;
    console.warn('relevo indisponível; mapa plano', e);
  }
}

export const temRelevo = () => grade !== null;

/** Divide triângulos com lado maior que `maximo` (m) para o chão acompanhar o relevo. */
function subdividir(g: THREE.BufferGeometry, maximo: number): THREE.BufferGeometry {
  if (!g.index) return g;
  const nomes = Object.keys(g.attributes);
  const attrs = nomes.map((n) => g.attributes[n] as THREE.BufferAttribute);
  const vals: number[][] = attrs.map((a) => Array.from(a.array as ArrayLike<number>));
  const pos = vals[nomes.indexOf('position')];
  const meio = new Map<string, number>();
  const pontoMedio = (a: number, b: number): number => {
    const chave = a < b ? `${a}_${b}` : `${b}_${a}`;
    let m = meio.get(chave);
    if (m !== undefined) return m;
    m = pos.length / 3;
    attrs.forEach((at, k) => {
      const t = at.itemSize, v = vals[k];
      for (let c = 0; c < t; c++) v.push((v[a * t + c] + v[b * t + c]) / 2);
    });
    meio.set(chave, m);
    return m;
  };
  const lado = (a: number, b: number) => Math.hypot(pos[a * 3] - pos[b * 3], pos[a * 3 + 2] - pos[b * 3 + 2]);
  let tri = Array.from(g.index.array as ArrayLike<number>);
  for (let passo = 0; passo < 7; passo++) {
    const novo: number[] = [];
    let mudou = false;
    for (let i = 0; i < tri.length; i += 3) {
      const a = tri[i], b = tri[i + 1], c = tri[i + 2];
      const ab = lado(a, b), bc = lado(b, c), ca = lado(c, a), m = Math.max(ab, bc, ca);
      if (m <= maximo) { novo.push(a, b, c); continue; }
      mudou = true;
      // divide só o lado maior (não deixa triângulos finos demais)
      if (m === ab) { const d = pontoMedio(a, b); novo.push(a, d, c, d, b, c); }
      else if (m === bc) { const d = pontoMedio(b, c); novo.push(a, b, d, a, d, c); }
      else { const d = pontoMedio(c, a); novo.push(a, b, d, d, b, c); }
    }
    tri = novo;
    if (!mudou) break;
  }
  const saida = new THREE.BufferGeometry();
  attrs.forEach((at, k) => saida.setAttribute(nomes[k], new THREE.BufferAttribute(new Float32Array(vals[k]), at.itemSize)));
  const n = pos.length / 3;
  saida.setIndex(n > 65535 ? new THREE.Uint32BufferAttribute(tri, 1) : new THREE.Uint16BufferAttribute(tri, 1));
  return saida;
}

/** Levanta cada vértice pela altura do chão onde ele está (geometria em coordenadas do mundo).
    Com `maximo`, subdivide antes (para chão e marcas, que são polígonos grandes). */
export function relevarGeometria(g: THREE.BufferGeometry, maximo = 0): THREE.BufferGeometry {
  if (!grade) return g;
  const r = maximo > 0 ? subdividir(g, maximo) : g;
  const p = r.getAttribute('position') as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) p.setY(i, p.getY(i) + alturaEm(p.getX(i), p.getZ(i)));
  p.needsUpdate = true;
  r.computeBoundingSphere();
  r.computeBoundingBox();
  return r;
}

/** Instâncias (árvores, postes, poços de luz): sobe cada uma pela altura do chão no seu pé. */
export function relevarInstancias(im: THREE.InstancedMesh): void {
  if (!grade) return;
  const m = new THREE.Matrix4();
  for (let i = 0; i < im.count; i++) {
    im.getMatrixAt(i, m);
    m.elements[13] += alturaEm(m.elements[12], m.elements[14]);
    im.setMatrixAt(i, m);
  }
  im.instanceMatrix.needsUpdate = true;
  im.computeBoundingSphere();
}

/** Ponto local [x, z] -> altura do chão; atalho para LngLat. */
export const alturaNoLngLat = (p: LngLat): number => { const [x, z] = paraLocal(p); return alturaEm(x, z); };

/** Mesmo que relevarGeometria, direto num Float32Array de posições (x, y, z): devolve uma cópia. */
export function relevarPosicoes(pos: Float32Array): Float32Array {
  const r = pos.slice();
  if (!grade) return r;
  for (let i = 0; i < r.length; i += 3) r[i + 1] += alturaEm(r[i], r[i + 2]);
  return r;
}
