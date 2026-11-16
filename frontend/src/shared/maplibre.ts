/* MapLibre na versão "CSP": o worker vem de um arquivo do próprio site (/static/...),
   não de um blob, porque o servidor manda worker-src 'self' (backend/main.py). */
import type * as MapLibre from 'maplibre-gl';
import csp from 'maplibre-gl/dist/maplibre-gl-csp.js';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-csp-worker.js?url';
import 'maplibre-gl/dist/maplibre-gl.css';

const maplibregl = csp as typeof MapLibre;
maplibregl.setWorkerUrl(workerUrl);

export default maplibregl;
export type {MapLibre};
