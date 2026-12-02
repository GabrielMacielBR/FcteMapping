/* Milton em Rive (2.5D, decisão de 28/11). O personagem vem de um arquivo .riv feito no editor
   do Rive e servido em /assets/milton/milton.riv (frontend/public, sem hash: dá para trocar o
   arquivo sem mexer no código). Enquanto ele não existir, quem chama recebe null e o app segue
   com o Milton 3D (palco.ts) ou o desenho 2D.

   Contrato do arquivo (docs/usabilidade/milton-rive.md):
   - artboard "Milton" (corpo inteiro) e, opcional, "Milton cabeça" (barra de abas, cartões);
   - state machine "Milton" com as entradas:
     · número `humor`: 0 neutro, 1 feliz, 2 pensando, 3 apontando, 4 erro, 5 ouvindo, 6 dormindo;
     · gatilhos `pular`, `acenar`, `apontar`, `comemorar`, `virar`, `sim`, `nao`;
     · booleano `andando`;
     · números `olharX` e `olharY`, de -100 a 100 (para onde o dedo está).
   Entradas que o arquivo não tiver são ignoradas. */
import {Fit, Layout, Rive, RiveFile, RuntimeLoader, type StateMachineInput} from '@rive-app/canvas';
import wasmUrl from '@rive-app/canvas/rive.wasm?url';
import type {Lugar} from './palco.ts';
import type {Gesto} from './capivara.ts';

import {ARQUIVO_MILTON_RIVE as ARQUIVO, temMiltonRive} from '../shared/milton-rive.ts';
const MAQUINA = 'Milton';
export const HUMOR_NUMERO: Record<string, number> = {
  neutro: 0, idle: 0, feliz: 1, happy: 1, comemorando: 1, pensando: 2, thinking: 2, apontando: 3, pointing: 3,
  erro: 4, confuso: 4, offline: 4, ouvindo: 5, listening: 5, dormindo: 6, sleeping: 6,
};

// O runtime (WebAssembly) vem do próprio app, não de CDN (CSP: script-src 'self' 'wasm-unsafe-eval').
RuntimeLoader.setWasmUrl(wasmUrl);

let arquivo: Promise<RiveFile | null> | null = null;
/** O .riv existe? Carrega uma vez e compartilha entre todos os Miltons da tela. */
export function carregarMiltonRive(): Promise<RiveFile | null> {
  arquivo ||= temMiltonRive()
    .then((sim) => (sim ? new Promise<RiveFile | null>((ok) => {
      const f = new RiveFile({src: ARQUIVO, onLoad: () => ok(f), onLoadError: () => ok(null)});
      void f.init().catch(() => ok(null));
    }) : null))
    .catch(() => null);
  return arquivo;
}

interface Instancia {rive: Rive; entradas: Map<string, StateMachineInput>; el: HTMLElement; visivel: boolean}
const vivas = new Set<Instancia>();
let px = innerWidth / 2, py = innerHeight / 2, quadroOlhar = 0;
function olharTodos() {
  quadroOlhar = 0;
  for (const i of vivas) {
    if (!i.visivel) continue;
    const r = i.el.getBoundingClientRect();
    const x = (px - (r.left + r.width / 2)) / Math.max(160, innerWidth / 2), y = (py - (r.top + r.height / 2)) / Math.max(160, innerHeight / 2);
    const ex = i.entradas.get('olharX'), ey = i.entradas.get('olharY');
    if (ex) ex.value = Math.max(-100, Math.min(100, x * 100));
    if (ey) ey.value = Math.max(-100, Math.min(100, y * 100));
  }
}
addEventListener('pointermove', (e) => { px = e.clientX; py = e.clientY; if (!quadroOlhar && vivas.size) quadroOlhar = requestAnimationFrame(olharTodos); }, {passive: true});
// humor e gestos do app inteiro (os mesmos eventos do Milton 3D)
const globais = new Set<Instancia>();
addEventListener('milton-humor', (e) => { for (const i of globais) definirHumor(i, String((e as CustomEvent<string>).detail || 'neutro')); });
addEventListener('milton-gesto', (e) => { for (const i of globais) disparar(i, (e as CustomEvent<Gesto>).detail); });

function definirHumor(i: Instancia, h: string) {
  const e = i.entradas.get('humor');
  if (e) e.value = HUMOR_NUMERO[h] ?? 0;
}
function disparar(i: Instancia, g: Gesto) {
  if (g === 'andar' || g === 'parar') { const b = i.entradas.get('andando'); if (b) b.value = g === 'andar'; return; }
  i.entradas.get(g)?.fire();
}

/** Monta o Milton do .riv em `el`. null: sem arquivo (ou sem WebAssembly) — use o 3D/2D. */
export async function montarMiltonRive(el: HTMLElement, {humor = 'neutro', corpo = false, global = false}: {humor?: string; corpo?: boolean; global?: boolean} = {}): Promise<Lugar | null> {
  const f = await carregarMiltonRive();
  if (!f || !el.isConnected) return null;
  const canvas = document.createElement('canvas');
  canvas.className = 'milton-rive';
  canvas.setAttribute('aria-hidden', 'true');
  el.append(canvas);
  el.classList.add('milton-com-rive');
  let instancia: Instancia | null = null;
  let humorPendente = humor;
  const rive = await new Promise<Rive | null>((ok) => {
    const tentar = (artboard?: string) => {
      const r: Rive = new Rive({
        riveFile: f, canvas, artboard, stateMachines: MAQUINA, autoplay: true,
        layout: new Layout({fit: Fit.Contain}),
        onLoad: () => ok(r),
        onLoadError: () => { if (artboard) { r.cleanup(); tentar(undefined); } else ok(null); },
      });
    };
    tentar(corpo ? 'Milton' : 'Milton cabeça');
  });
  if (!rive) { canvas.remove(); el.classList.remove('milton-com-rive'); return null; }
  rive.resizeDrawingSurfaceToCanvas();
  const entradas = new Map((rive.stateMachineInputs(MAQUINA) || []).map((x) => [x.name, x] as const));
  instancia = {rive, entradas, el, visivel: true};
  vivas.add(instancia);
  if (global) globais.add(instancia);
  definirHumor(instancia, humorPendente);
  // pausa fora da tela (economia de bateria)
  const vigia = new IntersectionObserver(([e]) => {
    if (!instancia) return;
    instancia.visivel = e.isIntersecting;
    if (e.isIntersecting) rive.play(); else rive.pause();
  });
  vigia.observe(el);
  const ro = new ResizeObserver(() => rive.resizeDrawingSurfaceToCanvas());
  ro.observe(el);
  return {
    humor(h) { humorPendente = h; if (instancia) definirHumor(instancia, h); },
    gesto(g) { if (instancia) disparar(instancia, g); },
    destruir() {
      vigia.disconnect(); ro.disconnect();
      if (instancia) { vivas.delete(instancia); globais.delete(instancia); }
      instancia = null;
      rive.cleanup();
      canvas.remove();
      el.classList.remove('milton-com-rive');
    },
  };
}
