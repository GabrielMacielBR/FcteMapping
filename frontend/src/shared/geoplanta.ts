/* Contas de geometria do mapa interno, usadas pelo visualizador e pelo editor.
   Em escala de prédio a Terra é plana: metros viram graus por um fator fixo. */
import type {Anel, Caixa, LngLat} from './tipos.ts';

export const CENTRO_FGA: LngLat = [-48.0444, -15.9892];

// Rampas e escadas pertencem ao nível de origem, inclusive quando vistas pela chegada.
export function andarDaLigacao(): unknown[] {
  return ['coalesce', ['get', 'andar_origem'], ['max', 0, ['-', ['get', 'andar'], 1]]];
}

export function alturaNoAndar(referencia: number, peDireito: number, altura: unknown, ligacao = false): unknown[] {
  const andar = ligacao ? andarDaLigacao() : ['get', 'andar'];
  return ['+', referencia, ['*', andar, peDireito], altura];
}

export function metrosPorGrau(lat: number): {x: number; y: number} {
  return {x: 111320 * Math.cos((lat * Math.PI) / 180), y: 110574};
}

export interface Plano {
  paraLocal(p: LngLat): LngLat;
  paraLonLat(p: LngLat): LngLat;
}

/* Plano local em metros, girado `angulo` graus (horário) em torno de `origem` [lon, lat]. */
export function plano(origem: LngLat, angulo = 0): Plano {
  const m = metrosPorGrau(origem[1]);
  const a = (angulo * Math.PI) / 180;
  const cos = Math.cos(a), sin = Math.sin(a);
  return {
    // [lon, lat] -> [x, y] em metros; x para a "direita" do prédio, y para "cima"
    paraLocal([lon, lat]) {
      const e = (lon - origem[0]) * m.x, n = (lat - origem[1]) * m.y;
      return [e * cos - n * sin, e * sin + n * cos];
    },
    paraLonLat([x, y]) {
      const e = x * cos + y * sin, n = -x * sin + y * cos;
      return [origem[0] + e / m.x, origem[1] + n / m.y];
    },
  };
}

export interface Fundo {
  centro: LngLat;
  rotacao: number;
  largura_m: number;
  proporcao: number;
}

/* Cantos da imagem de fundo na ordem que o MapLibre pede: sup.-esq., sup.-dir., inf.-dir., inf.-esq. */
export function cantosFundo(f: Fundo): [LngLat, LngLat, LngLat, LngLat] {
  const p = plano(f.centro, f.rotacao);
  const w = f.largura_m / 2, h = (f.largura_m * f.proporcao) / 2;
  const [a, b, c, d] = ([[-w, h], [w, h], [w, -h], [-w, -h]] as LngLat[]).map((q) => p.paraLonLat(q));
  return [a, b, c, d];
}

export function caixaDe(pontos: Iterable<LngLat>): Caixa | null {
  let w = 180, s = 90, e = -180, n = -90;
  for (const [x, y] of pontos) {
    w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y);
  }
  return w <= e ? [[w, s], [e, n]] : null;
}

/* Área em m² de um anel [lon, lat] (fórmula do laço no plano local). */
export function areaAnel(anel: Anel): number {
  const p = plano(anel[0]);
  const pts = anel.map((c) => p.paraLocal(c));
  let soma = 0;
  for (let i = 0; i < pts.length - 1; i++) soma += pts[i][0] * pts[i + 1][1] - pts[i + 1][0] * pts[i][1];
  return Math.abs(soma) / 2;
}
