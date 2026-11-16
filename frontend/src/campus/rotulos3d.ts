/* Rótulos HTML elevados usando a matriz pública das custom layers do MapLibre 4.
   O deslocamento varia com a câmera; um offset fixo não acompanha o andar em 3D. */
import maplibregl, {type MapLibre} from '../shared/maplibre.ts';

interface Opcoes<M extends MapLibre.Marker> {
  id: string;
  marcadores: () => M[];
  altura: (m: M) => number;
  aoAtualizar?: () => void;
}

export function instalarRotulosElevados<M extends MapLibre.Marker>(mapa: MapLibre.Map, {id, marcadores, altura, aoAtualizar}: Opcoes<M>): void {
  let quadro: number | null = null, esperando = false;
  mapa.addLayer({
    id, type: 'custom', renderingMode: '3d',
    render(_gl, matriz) {
      const canvas = mapa.getCanvas();
      const largura = canvas.clientWidth, tamanho = canvas.clientHeight;
      let mudou = false;
      for (const m of marcadores()) {
        const el = m.getElement();
        // Com relevo, a altura do rótulo soma a do terreno no ponto (o piso sobe junto).
        const terreno = mapa.terrain ? (mapa.queryTerrainElevation(m.getLngLat()) || 0) : 0;
        const c = maplibregl.MercatorCoordinate.fromLngLat(m.getLngLat(), altura(m) + terreno);
        const w = matriz[3]*c.x + matriz[7]*c.y + matriz[11]*c.z + matriz[15];
        if (w <= 0) { el.style.visibility = 'hidden'; continue; }
        const x = matriz[0]*c.x + matriz[4]*c.y + matriz[8]*c.z + matriz[12];
        const y = matriz[1]*c.x + matriz[5]*c.y + matriz[9]*c.z + matriz[13];
        const chao = mapa.project(m.getLngLat());
        // CSS pixels, independentemente da densidade de pixels do celular.
        const dx = (x/w+1)*largura/2 - chao.x;
        const dy = (1-y/w)*tamanho/2 - chao.y - 6;
        const anterior = m.getOffset();
        if (Math.abs(anterior.x-dx) > .05 || Math.abs(anterior.y-dy) > .05
            || el.style.visibility === 'hidden') {
          m.setOffset([dx, dy]);
          el.style.visibility = '';
          mudou = true;
        }
      }
      // Colisões (getBoundingClientRect de cada rótulo força layout): nunca durante o
      // movimento, que engasgava ao aproximar e girar; uma vez quando a câmera para.
      if (mudou && aoAtualizar && !esperando) {
        if (mapa.isMoving()) { esperando = true; mapa.once('moveend', () => { esperando = false; requestAnimationFrame(aoAtualizar); }); }
        else if (quadro === null) quadro = requestAnimationFrame(() => { quadro = null; aoAtualizar(); });
      }
    },
    onRemove() { if (quadro !== null) cancelAnimationFrame(quadro); },
  });
}
