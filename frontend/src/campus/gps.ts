/* Uma única leitura de GPS para o mapa, o Como chegar e o chat. */
import type {LngLat} from '../shared/tipos.ts';

export interface LeituraGps {ponto: LngLat; precisao: number; instante: number}

export function criarGpsCampus(
  geolocalizacao: () => Pick<Geolocation, 'getCurrentPosition'> | undefined,
  aoAtualizar: (leitura: LeituraGps) => void,
  agora: () => number = Date.now,
) {
  let leitura: LeituraGps | null = null;
  let pendente: Promise<LeituraGps | null> | null = null;

  function registrar(pos: GeolocationPosition): LeituraGps | null {
    const {longitude: lon, latitude: lat, accuracy: precisao} = pos.coords;
    if (!Number.isFinite(lon) || !Number.isFinite(lat) || Math.abs(lon) > 180 || Math.abs(lat) > 90) return null;
    leitura = {ponto: [lon, lat], precisao, instante: pos.timestamp || agora()};
    aoAtualizar(leitura);
    return leitura;
  }

  function obter(): Promise<LeituraGps | null> {
    if (leitura && agora() - leitura.instante >= 0 && agora() - leitura.instante <= 30000) {
      return Promise.resolve(leitura);
    }
    if (pendente) return pendente;
    const geo = geolocalizacao();
    if (!geo) return Promise.resolve(null);
    let resolver!: (valor: LeituraGps | null) => void;
    const resultado = new Promise<LeituraGps | null>((resolve) => { resolver = resolve; });
    pendente = resultado;
    let concluido = false;
    const terminar = (valor: LeituraGps | null) => {
      if (concluido) return;
      concluido = true;
      clearTimeout(limite);
      pendente = null;
      resolver(valor);
    };
    const limite = setTimeout(() => terminar(null), 20000);
    try {
      // watchPosition pode não emitir outro evento se a pessoa estiver parada.
      // Uma leitura pontual força a renovação sem reiniciar o acompanhamento.
      geo.getCurrentPosition((pos) => {
        if (!concluido) terminar(registrar(pos));
      }, () => terminar(null), {enableHighAccuracy: true, maximumAge: 5000, timeout: 15000});
    } catch { terminar(null); }
    return resultado;
  }
  return {registrar, obter};
}
