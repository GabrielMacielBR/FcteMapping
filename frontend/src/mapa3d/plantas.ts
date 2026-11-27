import type {LngLat} from './geo.ts';

export interface Edificio {
  id: string; nome: string; anel: LngLat[]; centro: LngLat; altura: number;
}
export interface Faixa {
  dono: string; inicio: number; fim: number; linhaInicio: number; linhaFim: number;
}

export function contem(anel: LngLat[], [x, y]: LngLat) {
  let dentro = false;
  for (let i = 0, j = anel.length - 1; i < anel.length; j = i++) {
    const [a, b] = anel[i], [c, d] = anel[j];
    if ((b > y) !== (d > y) && x < (c - a) * (y - b) / (d - b) + a) dentro = !dentro;
  }
  return dentro;
}

export function centroAnel(anel: LngLat[]): LngLat {
  const xs = anel.map(p => p[0]), ys = anel.map(p => p[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}

// A mira pode cair no pátio entre as alas da UAC ou da UED.
export function envelope(anel: LngLat[]): LngLat[] {
  const pontos = [...anel].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  function metade(ordem: LngLat[]) {
    const borda: LngLat[] = [];
    for (const p of ordem) {
      while (borda.length >= 2) {
        const a = borda[borda.length - 2], b = borda[borda.length - 1];
        if ((b[0]-a[0])*(p[1]-a[1]) > (b[1]-a[1])*(p[0]-a[0])) break;
        borda.pop();
      }
      borda.push(p);
    }
    return borda.slice(0, -1);
  }
  return metade(pontos).concat(metade(pontos.reverse()));
}
