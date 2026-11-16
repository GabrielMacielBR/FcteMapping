/* O Leaflet acha o ícone padrão do marcador pelo caminho do CSS, o que não sobrevive ao
   empacotador (os arquivos ganham hash). Aponta os três arquivos direto. */
import L from 'leaflet';
import icone from 'leaflet/dist/images/marker-icon.png';
import icone2x from 'leaflet/dist/images/marker-icon-2x.png';
import sombra from 'leaflet/dist/images/marker-shadow.png';

delete (L.Icon.Default.prototype as unknown as {_getIconUrl?: unknown})._getIconUrl;
L.Icon.Default.mergeOptions({iconUrl: icone, iconRetinaUrl: icone2x, shadowUrl: sombra});
