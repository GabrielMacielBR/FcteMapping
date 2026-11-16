/* Sugestão de prédio sem internet: mesma regra do servidor (backend/buildings.py). */

type Ring = [number, number][];
interface Catalog {available?: boolean; features?: {properties: Record<string, unknown>; geometry?: {coordinates?: Ring[]}}[]}
export interface Suggestion {status: 'unavailable' | 'empty' | 'match' | 'ambiguous' | 'not_found'; building: Record<string, unknown> | null; message: string}

function insideRing(x: number, y: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0; i < ring.length - 1; i++) {
    const [x1, y1] = ring[i], [x2, y2] = ring[i + 1];
    if ((y1 > y) !== (y2 > y) && x < (x2 - x1) * (y - y1) / (y2 - y1) + x1) inside = !inside;
  }
  return inside;
}

function boundaryDistance(latitude: number, longitude: number, rings: Ring[]): number {
  const scaleX = 111320 * Math.cos(latitude * Math.PI / 180);
  let minimum = Infinity;
  for (const ring of rings) {
    for (let i = 0; i < ring.length - 1; i++) {
      const [lon1, lat1] = ring[i], [lon2, lat2] = ring[i + 1];
      const x1 = (lon1 - longitude) * scaleX, y1 = (lat1 - latitude) * 111320;
      const x2 = (lon2 - longitude) * scaleX, y2 = (lat2 - latitude) * 111320;
      const dx = x2 - x1, dy = y2 - y1;
      const t = dx || dy ? Math.max(0, Math.min(1, -(x1 * dx + y1 * dy) / (dx * dx + dy * dy))) : 0;
      minimum = Math.min(minimum, Math.hypot(x1 + t * dx, y1 + t * dy));
    }
  }
  return minimum;
}

export function suggest(catalog: Catalog | null | undefined, {latitude, longitude, accuracy}: {latitude: number; longitude: number; accuracy?: number | null}): Suggestion {
  if (!catalog || catalog.available === false) return {status: 'unavailable', building: null, message: 'Catálogo de prédios não baixado ainda. Informe o prédio manualmente.'};
  const features = catalog.features || [];
  if (!features.length) return {status: 'empty', building: null, message: 'Ainda não há prédios no catálogo. Informe o nome manualmente.'};
  const margin = accuracy ?? 25;
  const matches: NonNullable<Catalog['features']> = [];
  let near = false;
  for (const feature of features) {
    const rings = feature.geometry?.coordinates || [];
    if (!rings.length) continue;
    const inside = insideRing(longitude, latitude, rings[0]) && !rings.slice(1).some((ring) => insideRing(longitude, latitude, ring));
    if (inside) matches.push(feature);
    if (boundaryDistance(latitude, longitude, rings) <= margin) near = true;
  }
  if (matches.length === 1 && !near) {
    return {status: 'match', building: matches[0].properties, message: 'Prédio sugerido pelo catálogo guardado no celular. Confira o nome.'};
  }
  if (matches.length || near) return {status: 'ambiguous', building: null, message: 'O ponto ou a precisão alcança áreas ambíguas. Confira o prédio e preencha manualmente.'};
  return {status: 'not_found', building: null, message: 'Não há prédio cadastrado para este ponto. Informe o nome manualmente.'};
}
