/* Borda do que está mapeado no 3D: dentro dela o mapa; fora, a névoa (nevoa.ts). Gerada dos
   GeoJSON do mapa (prédios, praças, estacionamentos e viaduto, concave hull + ~30 m de folga) e
   cortada a oeste pelo canteiro central da rodovia (entre as pistas OSM 778765716 e 778765717),
   como marcado em 02/12. É estrelada em relação ao CENTRO: cada raio cruza a borda uma vez só. */
import {contem} from './plantas.ts';
import {paraLocal, paraLngLat, type LngLat} from './geo.ts';

export const CONTORNO: LngLat[] = [
  [-48.043463, -15.986956], [-48.0430986, -15.9890026], [-48.0430592, -15.9900623], [-48.0431392, -15.9902508],
  [-48.0439741, -15.9911324], [-48.0446053, -15.9911944], [-48.047636, -15.9910872], [-48.0482728, -15.9908372],
  [-48.0435825, -15.9865899],
];
export const CENTRO: LngLat = [-48.0450185, -15.9895291];

/** Contorno empurrado `folga` metros para fora, a partir do centro. */
function expandido(folga: number): LngLat[] {
  const [cx, cz] = paraLocal(CENTRO);
  return CONTORNO.map((p) => {
    const [x, z] = paraLocal(p), dx = x - cx, dz = z - cz, r = Math.hypot(dx, dz) || 1;
    return paraLngLat(x + dx / r * folga, z + dz / r * folga);
  });
}
const AREA_VISIVEL = expandido(22);

/** O ponto ainda aparece (dentro da borda ou na beirada onde a névoa começa)? Fora disso fica
    sob a névoa: árvores, carros, postes e luzes de lá nem são desenhados. */
export const visivelNaBorda = (p: LngLat) => contem(AREA_VISIVEL, p);
