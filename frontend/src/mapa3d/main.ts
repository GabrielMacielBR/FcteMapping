/* Entrada do mapa 3D em Three.js (?motor=three enquanto a migração não termina).
   Monta a geometria no Worker, cria a cena no #mapa e fecha a abertura no primeiro quadro.
   Por enquanto: visual, câmera e clique em prédio. Busca, rotas, andares e GPS continuam no
   motor MapLibre até serem portados (fase 2). */
import {criarMapa, type Geometria} from './cena.ts';
import {MODO_LEVE} from '../shared/modo.ts';
window.modoLeveFcte = MODO_LEVE;
import ConstruirWorker from './construir.worker.ts?worker';
import {contem} from './plantas.ts';
import {carregarRelevo} from './relevo.ts';
import {instalarNavegacao} from './navegar.ts';
import type {Mapa3D} from './cena.ts';

/* Clima (src/campus/clima.ts) no mapa Three.js: o mesmo módulo do MapLibre, com um adaptador.
   Sol e lua na posição real, cor do céu e da névoa por hora e tempo, e os efeitos que já eram
   camadas HTML por cima do mapa (chuva, neblina, relâmpago) mais o chip e o painel do tempo.
   Camadas do MapLibre (luzes dos postes, tinta do chão) não existem aqui e são ignoradas. */
function instalarClima3D(mapa: Mapa3D) {
  const ouvintes: Record<string, (() => void)[]> = {};
  let fimDoGesto: ReturnType<typeof setTimeout> | undefined;
  mapa.canvas.addEventListener('pointerup', () => {
    clearTimeout(fimDoGesto);
    fimDoGesto = setTimeout(() => { for (const f of [...(ouvintes.pitchend || []), ...(ouvintes.rotateend || [])]) f(); }, 300);
  });
  const adaptador = {
    getLayer: () => undefined, addLayer() {}, addSource() {}, getPaintProperty: () => undefined,
    // Única pintura que o clima faz direto (sem checar a camada): o pisca das lâmpadas com defeito.
    setPaintProperty: (id: string, _prop: string, valor: unknown) => { if (id === 'clima-pisca' && typeof valor === 'number') mapa.pisca(valor / .3); },
    setLight: (l: {position?: number[]; color?: string; intensity?: number}) => mapa.luz(l),
    setSky: (c: Record<string, unknown>) => {
      mapa.ceu(c);
      // A tinta (noite, chuva, neblina) vem do mesmo ambiente; lida depois que o clima.ts devolve o controle.
      setTimeout(() => {
        const a = window.climaFcte?.ambiente;
        if (!a) return;
        mapa.tinta(a.tinta.cor, a.tinta.forca);
        mapa.luzes(a.luzes, a.janelas);
      }, 0);
    },
    getContainer: () => document.getElementById('mapa')!,
    getPitch: () => mapa.inclinacao(),
    getBearing: () => mapa.rumo(),
    on: (evento: string, f: () => void) => { (ouvintes[evento] ||= []).push(f); },
  };
  import('../campus/clima.ts').then(({instalarClima}) => {
    // O clima.ts foi escrito para o MapLibre; o adaptador cobre só o que ele usa.
    window.climaFcte = instalarClima(adaptador as unknown as Parameters<typeof instalarClima>[0]);
    dispatchEvent(new Event('clima-pronto'));
  }).catch((e) => console.warn('clima indisponível', e));
}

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
  // o relevo baixa junto com a montagem no worker (são poucos blocos pequenos)
  const [geo] = await Promise.all([new Promise<Geometria>((ok, erro) => {
    worker.onmessage = (e) => ok(e.data as Geometria);
    worker.onerror = erro;
    worker.postMessage('montar');
  }), carregarRelevo()]);
  worker.terminate();
  progresso(.85, 'Pintando…');
  const container = document.getElementById('mapa')!;
  const mapa = criarMapa(container, geo);
  for (const [id, passo] of [['zoom-mais', 1], ['zoom-menos', -1]] as const) {
    document.getElementById(id)?.addEventListener('click', () => mapa.irPara({zoom: mapa.zoom() + passo, duracao: 300}));
  }
  const nav = instalarNavegacao(mapa, (predio, codigo) => mapa.focarSala(predio, codigo));
  instalarClima3D(mapa);
  // Toque num prédio (no mapa ou no rótulo): abre o destino (Figma 11:454). O interior só
  // abre pelo "Ver por dentro".
  mapa.aoClicarPredio((p, ponto) => {
    if (!p) return;
    const edificio = geo.edificios.find(e => e.id === p.id) ??
      (ponto && geo.edificios.find(e => contem(e.anel, ponto)));
    if (nav.abrirPredio(edificio?.id || p.id)) return;
    if (edificio) mapa.irPara({centro: edificio.centro, zoom: 18.6});
    else aviso(p.nome);
  });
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
