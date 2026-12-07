/* Rotas do trânsito do mapa 3D (rodam no construir.worker.ts). Tudo em metros locais (geo.ts).
   - Rodovia: as linhas "rodovia" do campus.geojson já vêm no sentido do tráfego (mão direita:
     o lado sudeste segue para nordeste). Os pedaços são emendados ponta com ponta.
   - Vias do campus: mão dupla, cada linha uma rota (ida e volta).
   - Viaduto: o tabuleiro vem em pedaços (viaduto.geojson, um por trecho de OSM); os centros
     viram uma linha com a altura do tabuleiro, e os trechos são emendados ponta com ponta.
   - Corredor do BRT: no canteiro central entre as duas pistas da rodovia (satélite: faixas de
     concreto e o terminal do BRT Gama entre as duas rotatórias). O eixo é o meio das pistas. */
import {paraLocal, type LngLat} from './geo.ts';

type P2 = [number, number];
type P3 = [number, number, number];
interface Feicao {geometry: {type: string; coordinates: unknown}; properties: Record<string, unknown>}
interface Colecao {features: Feicao[]}

export const TIPO_ROTA = {rodovia: 0, via: 1, viaduto: 2} as const;
// Terminal do BRT Gama (centro da estação, imagem de satélite).
const TERMINAL_BRT: LngLat = [-48.04966, -15.99206];

const dist = (a: P2 | P3, b: P2 | P3) => Math.hypot(a[0] - b[0], (a.length === 3 ? a[2] : a[1]) - (b.length === 3 ? (b as P3)[2] : (b as P2)[1]));
const xz = (p: P3): P2 => [p[0], p[2]];
const comprimento = (pts: P3[]) => pts.reduce((s, p, i) => (i ? s + dist(xz(pts[i - 1]), xz(p)) : 0), 0);

/** Emenda linhas dirigidas ponta (fim) com ponta (início). */
function emendarDirigidas(linhas: P3[][], tolerancia = 4): P3[][] {
  const livres = new Set(linhas.map((_, i) => i));
  const temAntes = (i: number) => linhas.some((l, j) => j !== i && dist(xz(l.at(-1)!), xz(linhas[i][0])) < tolerancia);
  const cadeias: P3[][] = [];
  for (const ini of [...livres].filter((i) => !temAntes(i)).concat([...livres])) {
    if (!livres.has(ini)) continue;
    livres.delete(ini);
    const cadeia = [...linhas[ini]];
    for (;;) {
      const fim = xz(cadeia.at(-1)!);
      let melhor = -1, d = tolerancia;
      for (const j of livres) { const dj = dist(fim, xz(linhas[j][0])); if (dj < d) { d = dj; melhor = j; } }
      if (melhor < 0) break;
      livres.delete(melhor);
      cadeia.push(...linhas[melhor].slice(1));
    }
    cadeias.push(cadeia);
  }
  return cadeias;
}

/** Emenda linhas sem sentido (pode inverter), pela ponta mais perto. */
function emendarLivres(linhas: P3[][], tolerancia: number): P3[][] {
  const livres = new Set(linhas.map((_, i) => i));
  const ordem = [...livres].sort((a, b) => comprimento(linhas[b]) - comprimento(linhas[a]));
  const cadeias: P3[][] = [];
  for (const ini of ordem) {
    if (!livres.has(ini)) continue;
    livres.delete(ini);
    let cadeia = [...linhas[ini]];
    for (let lado = 0; lado < 2; lado++) {
      for (;;) {
        const fim = xz(cadeia.at(-1)!);
        let melhor = -1, inverter = false, d = tolerancia;
        for (const j of livres) {
          const a = dist(fim, xz(linhas[j][0])), b = dist(fim, xz(linhas[j].at(-1)!));
          if (a < d) { d = a; melhor = j; inverter = false; }
          if (b < d) { d = b; melhor = j; inverter = true; }
        }
        if (melhor < 0) break;
        livres.delete(melhor);
        cadeia.push(...(inverter ? [...linhas[melhor]].reverse() : linhas[melhor]));
      }
      cadeia = cadeia.reverse();
    }
    cadeias.push(cadeia);
  }
  return cadeias;
}

/** Ponto mais perto numa polilinha (só x/z). */
function maisPerto(p: P2, linha: P3[]): {q: P2; d: number} {
  let melhor: P2 = xz(linha[0]), d = Infinity;
  for (let i = 1; i < linha.length; i++) {
    const [ax, , az] = linha[i - 1], [bx, , bz] = linha[i];
    const dx = bx - ax, dz = bz - az, l = dx * dx + dz * dz;
    const t = l ? Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - az) * dz) / l)) : 0;
    const q: P2 = [ax + t * dx, az + t * dz], dq = dist(p, q);
    if (dq < d) { d = dq; melhor = q; }
  }
  return {q: melhor, d};
}

/** Reamostra a cada `passo` metros. */
function reamostrar(pts: P3[], passo: number): P3[] {
  const out: P3[] = [pts[0]];
  let resto = passo;
  for (let i = 1; i < pts.length; i++) {
    let [ax, ay, az] = pts[i - 1];
    const [bx, by, bz] = pts[i];
    let seg = dist([ax, az], [bx, bz]);
    while (seg >= resto) {
      const t = resto / seg;
      ax += (bx - ax) * t; ay += (by - ay) * t; az += (bz - az) * t;
      out.push([ax, ay, az]);
      seg -= resto; resto = passo;
    }
    resto -= seg;
  }
  if (dist(xz(out.at(-1)!), xz(pts.at(-1)!)) > .5) out.push(pts.at(-1)!);
  return out;
}

export interface Transito {
  /** [n, tipo, x, y, z, ...] por rota. */
  rotas: number[];
  /** Eixo do corredor do BRT (x, z) e a posição (m) do terminal ao longo dele. */
  corredor: P2[];
  terminal: number;
}

export function montarTransito(campus: Colecao | null, viaduto: Colecao | null): Transito {
  const rotas: number[] = [];
  const guardar = (tipo: number, pts: P3[]) => { rotas.push(pts.length, tipo, ...pts.flat()); };
  const Y = .1;

  // Rodovia (sentido do tráfego) e vias (mão dupla).
  const rodovia: P3[][] = [];
  for (const f of campus?.features || []) {
    if (f.geometry.type !== 'LineString') continue;
    const pts = (f.geometry.coordinates as LngLat[]).map((c) => { const [x, z] = paraLocal(c); return [x, Y, z] as P3; });
    if (f.properties.tipo === 'rodovia') rodovia.push(pts);
    else if (f.properties.tipo === 'via' && comprimento(pts) > 60) guardar(TIPO_ROTA.via, reamostrar(pts, 4));
  }
  const pistas = emendarDirigidas(rodovia).filter((c) => comprimento(c) > 150).map((c) => reamostrar(c, 4));
  for (const p of pistas) guardar(TIPO_ROTA.rodovia, p);

  // Viaduto: centro e altura de cada pedaço do tabuleiro, em ordem dentro do trecho do OSM.
  const trechos = new Map<string, P3[]>();
  for (const f of viaduto?.features || []) {
    const p = f.properties;
    if (p.tipo !== 'tabuleiro' || f.geometry.type !== 'Polygon') continue;
    const anel = (f.geometry.coordinates as LngLat[][])[0].map(paraLocal);
    const n = anel.length - 1 || 1;
    const cx = anel.slice(0, n).reduce((s, q) => s + q[0], 0) / n, cz = anel.slice(0, n).reduce((s, q) => s + q[1], 0) / n;
    const topos = p.topos_m as number[] | undefined;
    const y = topos?.length ? topos.reduce((s, v) => s + v, 0) / topos.length : Number(p.altura_m) || 0;
    const k = String(p.osm ?? 'sem');
    (trechos.get(k) || trechos.set(k, []).get(k)!).push([cx, y, cz]);
  }
  const linhasViaduto: P3[][] = [];
  for (const pts of trechos.values()) {
    if (pts.length < 2) continue;
    // começa na ponta (o mais longe do meio) e segue pelo vizinho mais perto
    const mx = pts.reduce((s, q) => s + q[0], 0) / pts.length, mz = pts.reduce((s, q) => s + q[2], 0) / pts.length;
    const resto = [...pts];
    resto.sort((a, b) => dist([b[0], b[2]], [mx, mz]) - dist([a[0], a[2]], [mx, mz]));
    const linha = [resto.shift()!];
    while (resto.length) {
      const u = xz(linha.at(-1)!);
      let k = 0;
      for (let i = 1; i < resto.length; i++) if (dist(u, xz(resto[i])) < dist(u, xz(resto[k]))) k = i;
      if (dist(u, xz(resto[k])) > 25) break;   // pedaço solto
      linha.push(resto.splice(k, 1)[0]);
    }
    linhasViaduto.push(linha);
  }
  for (const c of emendarLivres(linhasViaduto, 12)) if (comprimento(c) > 120) guardar(TIPO_ROTA.viaduto, reamostrar(c, 3));

  // Corredor do BRT: meio entre a pista que vai (nordeste) e a que volta, onde as duas correm juntas.
  let corredor: P2[] = [], terminal = 0;
  if (pistas.length >= 2) {
    const ordem = [...pistas].sort((a, b) => comprimento(b) - comprimento(a));
    const [a, b] = [ordem[0], ordem.find((c) => c !== ordem[0] && maisPerto(xz(ordem[0][Math.floor(ordem[0].length / 2)]), c).d < 120)];
    if (b) {
      const meio: P2[] = [];
      for (let i = 0; i < a.length; i += 3) {
        const p = xz(a[i]), {q, d} = maisPerto(p, b);
        if (d > 22 && d < 110) meio.push([(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]);
      }
      // suaviza (média móvel) e corta pontas soltas
      corredor = meio.map((_, i) => {
        const viz = meio.slice(Math.max(0, i - 3), i + 4);
        return [viz.reduce((s, v) => s + v[0], 0) / viz.length, viz.reduce((s, v) => s + v[1], 0) / viz.length] as P2;
      });
      const t = paraLocal(TERMINAL_BRT);
      let s = 0, melhor = Infinity;
      for (let i = 0; i < corredor.length; i++) {
        if (i) s += dist(corredor[i - 1], corredor[i]);
        const d = dist(corredor[i], t);
        if (d < melhor) { melhor = d; terminal = s; }
      }
      if (melhor > 60) terminal = -1;   // o terminal não está no corredor encontrado
    }
  }
  return {rotas, corredor, terminal};
}
