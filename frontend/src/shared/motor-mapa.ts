export const chaveMotorMapa = 'motor-mapa';

function lerMotorMapa(): 'three' | 'maplibre' {
  const solicitado = new URLSearchParams(location.search).get('motor');
  if (solicitado === 'three' || solicitado === 'maplibre') return solicitado;
  if (location.hash.startsWith('#rota=')) return 'maplibre';
  try {
    return localStorage.getItem(chaveMotorMapa) === 'three' ? 'three' : 'maplibre';
  } catch {
    return 'maplibre';
  }
}

export const motorMapa = lerMotorMapa();
