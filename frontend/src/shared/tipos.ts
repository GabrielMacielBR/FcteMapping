/* Tipos dos dados do mapa (GeoJSON dos scripts/ e da API de plantas).
   As propriedades variam por tipo de feição, então ficam abertas (Props). */

export type LngLat = [number, number];
export type Anel = LngLat[];
export type Caixa = [LngLat, LngLat];
export type Props = Record<string, any>;

export interface Geometria {
  type: string;
  coordinates: any;
}

export interface Feicao<P extends Props = Props> {
  type: 'Feature';
  id?: string | number;
  properties: P;
  geometry: Geometria;
}

export interface Colecao<P extends Props = Props> {
  type: 'FeatureCollection';
  features: Feicao<P>[];
  properties?: Props;
}

export interface Andar {
  nivel: number;
  nome: string;
}

/* Prédio com mapa interno, já ligado ao contorno dele no campus. */
export interface Planta {
  id: string;
  nome: string;
  titulo?: string;
  doc: Colecao;
  andares: Andar[];
  andar: number;
  predio: Feicao;
}
