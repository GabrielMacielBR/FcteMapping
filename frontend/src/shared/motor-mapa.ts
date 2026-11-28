export const chaveMotorMapa = 'motor-mapa';

function lerMotorMapa(): 'three' | 'maplibre' {
  const solicitado = new URLSearchParams(location.search).get('motor');
  if (solicitado === 'three' || solicitado === 'maplibre') return solicitado;
  try {
    // Three.js é o padrão (decisão de 2026-11-27); o MapLibre fica como alternativa.
    return localStorage.getItem(chaveMotorMapa) === 'maplibre' ? 'maplibre' : 'three';
  } catch {
    return 'three';
  }
}

export const motorMapa = lerMotorMapa();
