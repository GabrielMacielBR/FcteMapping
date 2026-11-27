/* Entrada do mapa 3D em Three.js (?motor=three enquanto a migração não termina).
   Monta a geometria no Worker, cria a cena no #mapa e fecha a abertura no primeiro quadro.
   Por enquanto: visual, câmera e clique em prédio. Busca, rotas, andares e GPS continuam no
   motor MapLibre até serem portados (fase 2). */
import {criarMapa, type Geometria} from './cena.ts';
import ConstruirWorker from './construir.worker.ts?worker';

function progresso(frac: number, texto?: string) {
  const ab = document.getElementById('abertura');
  ab?.style.setProperty('--ab-progresso', `${Math.round(frac * 100)}%`);
  const t = document.getElementById('abertura-texto');
  if (t && texto) t.textContent = texto;
}

function aviso(texto: string) {
  const el = document.getElementById('aviso');
  if (!el) return;
  el.textContent = texto;
  el.hidden = false;
  clearTimeout((aviso as unknown as {t?: number}).t);
  (aviso as unknown as {t?: number}).t = window.setTimeout(() => { el.hidden = true; }, 3000);
}

async function iniciar() {
  const t0 = performance.now();
  progresso(.15, 'Desenhando o campus…');
  const worker = new ConstruirWorker();
  const geo = await new Promise<Geometria>((ok, erro) => {
    worker.onmessage = (e) => ok(e.data as Geometria);
    worker.onerror = erro;
    worker.postMessage('montar');
  });
  worker.terminate();
  progresso(.85, 'Pintando…');
  const container = document.getElementById('mapa')!;
  const mapa = criarMapa(container, geo);
  mapa.aoClicarPredio((p) => { if (p) aviso(p.nome); });
  requestAnimationFrame(() => requestAnimationFrame(() => {
    const ab = document.getElementById('abertura');
    ab?.classList.add('saindo');
    setTimeout(() => ab?.remove(), 700);
    const total = Math.round(performance.now() - t0);
    console.info(`[mapa3d] pronto em ${total} ms (baixar ${geo.tempos.baixar} ms, montar ${geo.tempos.montar} ms)`);
    (window as unknown as {mapa3d?: unknown}).mapa3d = {mapa, tempos: {...geo.tempos, total}};
  }));
}

iniciar().catch((e) => {
  console.error('mapa3d', e);
  progresso(1, 'Não consegui abrir o mapa 3D. Recarregue a página.');
});
