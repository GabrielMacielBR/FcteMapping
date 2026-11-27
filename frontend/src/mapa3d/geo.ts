/* Projeção do mapa 3D: metros locais a partir do centro do campus (plano tangente).
   x = leste, z = sul (Three.js: y é para cima, -z é o norte). No tamanho do campus (~1 km)
   o erro do plano é de milímetros. Mesmas constantes de chao3d.ts. */
export type LngLat = [number, number];

export const ORIGEM: LngLat = [-48.04776, -15.99204];
const KY = 110574;
const KX = 111320 * Math.cos((ORIGEM[1] * Math.PI) / 180);

export const paraLocal = ([lon, lat]: LngLat): [number, number] => [(lon - ORIGEM[0]) * KX, -(lat - ORIGEM[1]) * KY];
export const paraLngLat = (x: number, z: number): LngLat => [ORIGEM[0] + x / KX, ORIGEM[1] - z / KY];

/* "Zoom" no sentido do MapLibre, para os limites que o campus.ts já usa (ZOOM_ENTRA etc.):
   distância da câmera ao alvo <-> nível de zoom, calibrado para tela de ~800 px de altura e
   campo de visão de 40°. */
const FOV = 40;
// blocos de 512 px, como o MapLibre
const METROS_POR_PIXEL_Z0 = 78271.517 * Math.cos((ORIGEM[1] * Math.PI) / 180);
export const CAMPO_DE_VISAO = FOV;
export function distanciaDoZoom(zoom: number, alturaTela = 800): number {
  const mpp = METROS_POR_PIXEL_Z0 / 2 ** zoom;
  return (mpp * alturaTela / 2) / Math.tan(((FOV / 2) * Math.PI) / 180);
}
export function zoomDaDistancia(d: number, alturaTela = 800): number {
  const mpp = (d * Math.tan(((FOV / 2) * Math.PI) / 180) * 2) / alturaTela;
  return Math.log2(METROS_POR_PIXEL_Z0 / mpp);
}
