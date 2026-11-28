/* Pontos de luz do campus à noite (postes, abrigos de ônibus, guarita, luminárias dos pátios
   e vidraças), a partir do chão e do modelo dos prédios. Funções puras: usadas pelo clima do
   mapa MapLibre (clima.ts) e pelo mapa Three.js (mapa3d), inclusive dentro de Web Workers. */
import type {Colecao, Feicao, LngLat} from '../shared/tipos.ts';

export const JANELA = '#ffcf7a';
export const VIDROS = ['janela', 'vidro'];

function metrosPorGrau(lat: number): [number, number] { return [111320 * Math.cos((lat * Math.PI) / 180), 110574]; }

/** Pontos de luz no chão: postes, abrigos, luminárias dos pátios e vidraças. */
export function pontosDeLuz(chao: Colecao | null | undefined, exteriores: Colecao | null | undefined): Colecao {
  const pts: Feicao[] = [];
  const ponto = (c: LngLat, raio: number, forca: number, cor: string, nucleo = false, altura = 0) => pts.push({type: 'Feature',
    properties: {raio, forca, cor, nucleo, altura}, geometry: {type: 'Point', coordinates: c}});
  for (const f of chao?.features || []) {
    const t = f.properties.tipo, c = f.geometry.coordinates;
    // Poço de luz de um poste de rua: ~8 m de raio, suave (com muitos postes, halos fortes se somavam).
    if (t === 'poste') {
      ponto(c, 8, 0.5, '#ffcf85', true, f.properties.altura_m || 7);
      // ~5% dos postes têm lâmpada com defeito e piscam à noite (sempre os mesmos, pela posição).
      const h = Math.abs(Math.sin(c[0] * 91731.7 + c[1] * 47123.3) * 10000) % 1;
      if (h < 0.05) pts.at(-1)!.properties.pisca = true;
    }
    else if (t === 'ponto_onibus') ponto(c, 4, 0.6, '#f4f1ff', true, 2.3);
    else if (t === 'guarita') ponto(c, 9, 0.6, '#ffe2a8', true, 2.8);
  }
  // Luminárias dos pátios: várias peças empilhadas por luminária; junta pelo centro (~0,5 m).
  const lampadas = new Map<string, [LngLat, number]>();
  for (const f of exteriores?.features || []) {
    const p = f.properties;
    const anel: LngLat[] | undefined = f.geometry.type === 'Polygon' ? f.geometry.coordinates[0] : f.geometry.coordinates?.[0]?.[0];
    if (!anel) continue;
    if (p.parte === 'detalhe' && (p.cor_hex === '#d9dcd8' || p.cor_hex === '#f6f3e8')) {
      const n = anel.length - 1 || 1;
      const c: LngLat = [anel.slice(0, n).reduce((s, q) => s + q[0], 0) / n, anel.slice(0, n).reduce((s, q) => s + q[1], 0) / n];
      const chave = `${Math.round(c[0] * 2e5)}:${Math.round(c[1] * 2e5)}`;
      const topo = Number(p.altura_m) || 3.5;
      if (!lampadas.has(chave) || lampadas.get(chave)![1] < topo) lampadas.set(chave, [c, topo]);
    } else if (VIDROS.includes(p.parte)) {
      // Luz que sai da vidraça: pontos a cada ~6 m ao longo do contorno.
      const [kx, ky] = metrosPorGrau(anel[0][1]);
      for (let i = 0; i + 1 < anel.length; i++) {
        const [a, b] = [anel[i], anel[i + 1]];
        const m = Math.hypot((b[0] - a[0]) * kx, (b[1] - a[1]) * ky);
        if (m < 2) continue;
        const k = Math.ceil(m / 6);
        for (let j = 0; j < k; j++) {
          const t = (j + 0.5) / k;
          ponto([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], 5, 0.35, JANELA);
        }
      }
    }
  }
  for (const [c, topo] of lampadas.values()) ponto(c, 6, 0.75, '#ffe2a8', true, topo);
  return {type: 'FeatureCollection', features: pts};
}
