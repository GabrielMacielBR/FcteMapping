/* Palco do Milton 3D: um só WebGLRenderer (canvas transparente fixo por cima da interface, sem
   receber toques) desenha cada Milton no retângulo do elemento que o hospeda (o "lugar"), com
   tesoura/viewport. Assim dezenas de Miltons na tela custam um contexto WebGL só.
   - Só desenha lugares visíveis e não cobertos (confere com elementFromPoint de tempos em tempos).
   - Quadros sob demanda: ~30 fps parado (respira, pisca), 60 fps em gesto ou andando.
   - Movimento reduzido: um quadro por troca de humor, sem animação contínua.
   - Sem WebGL: quem chamou recebe null e fica com o SVG animado (src/ui/milton.ts). */
import * as THREE from 'three';
import {criarCapivara, luzesDoMilton, miniCampus, type Capivara, type Gesto} from './capivara.ts';

export interface Lugar {
  humor(h: string): void;
  gesto(g: Gesto): void;
  destruir(): void;
}

interface Registro {el: HTMLElement; cap: Capivara; cena: THREE.Scene; cam: THREE.PerspectiveCamera; visivel: boolean; global: boolean; ultimoDesenho: number; corpo: boolean}

const REDUZIDO = matchMedia('(prefers-reduced-motion: reduce)').matches;
let renderer: THREE.WebGLRenderer | null = null;
let falhou = false;
const lugares = new Set<Registro>();
let quadro = 0, t0 = performance.now(), ultimo = 0, checagem = 0;
let px = innerWidth / 2, py = innerHeight / 2;

function iniciar(): THREE.WebGLRenderer | null {
  if (renderer || falhou) return renderer;
  try {
    const canvas = document.createElement('canvas');
    canvas.className = 'milton-palco';
    canvas.setAttribute('aria-hidden', 'true');
    renderer = new THREE.WebGLRenderer({canvas, alpha: true, antialias: true, premultipliedAlpha: true});
    renderer.setClearColor(0x000000, 0);
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    renderer.setSize(innerWidth, innerHeight, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    renderer.autoClear = false;
    document.body.append(canvas);
    addEventListener('resize', () => { renderer?.setSize(innerWidth, innerHeight, false); acordar(); });
    addEventListener('pointermove', (e) => { px = e.clientX; py = e.clientY; acordar(); }, {passive: true});
    addEventListener('scroll', acordar, {passive: true, capture: true});
    // Humor e gestos do app inteiro (chat, avaliações, abas) chegam aos Miltons "globais" (barra).
    addEventListener('milton-humor', (e) => { for (const r of lugares) if (r.global) r.cap.humor(String((e as CustomEvent<string>).detail || 'neutro')); acordar(); });
    addEventListener('milton-gesto', (e) => { for (const r of lugares) if (r.global || r.corpo) r.cap.gesto((e as CustomEvent<Gesto>).detail); acordar(); });
    new MutationObserver(acordar).observe(document.body, {attributes: true, childList: true, subtree: false});
    return renderer;
  } catch (e) {
    console.warn('Milton 3D sem WebGL, fica o desenho 2D', e);
    falhou = true;
    renderer = null;
    return null;
  }
}

export const palcoDisponivel = () => !falhou && !matchMedia('(max-width: 0px)').matches && Boolean(window.WebGLRenderingContext);

function acordar() { if (!quadro && lugares.size) quadro = requestAnimationFrame(desenhar); }

function coberto(r: Registro, ret: DOMRect): boolean {
  const cx = ret.left + ret.width / 2, cy = ret.top + ret.height * .45;
  if (cx < 0 || cy < 0 || cx > innerWidth || cy > innerHeight) return true;
  const topo = document.elementFromPoint(cx, cy);
  return Boolean(topo && topo !== r.el && !r.el.contains(topo) && !topo.contains(r.el) && !topo.classList.contains('milton-palco'));
}

function desenhar(agoraMs: number) {
  quadro = 0;
  if (!renderer || document.hidden) return;
  const t = (agoraMs - t0) / 1000, dt = Math.min(.1, (agoraMs - (ultimo || agoraMs)) / 1000);
  let ocupado = false;
  const conferir = agoraMs - checagem > 220;
  if (conferir) checagem = agoraMs;
  renderer.setScissorTest(false);
  renderer.clear();
  renderer.setScissorTest(true);
  const H = innerHeight;
  for (const r of lugares) {
    if (!r.el.isConnected) { lugares.delete(r); continue; }
    const ret = r.el.getBoundingClientRect();
    if (ret.width < 4 || ret.bottom < 0 || ret.top > H || ret.right < 0 || ret.left > innerWidth) { r.visivel = false; continue; }
    if (conferir) r.visivel = !coberto(r, ret) && getComputedStyle(r.el).visibility !== 'hidden';
    if (!r.visivel) continue;
    // olhar para o dedo/ponteiro
    const cx = ret.left + ret.width / 2, cy = ret.top + ret.height / 2;
    r.cap.olhar((px - cx) / Math.max(160, innerWidth / 2), (py - cy) / Math.max(160, innerHeight / 2));
    if (!REDUZIDO) { r.cap.atualizar(t, dt); (r.cap as Capivara & {extra?: (t: number) => void}).extra?.(t); }
    ocupado ||= r.cap.ocupado();
    // área um pouco maior que o elemento (orelhas e gestos saem da caixa, como no SVG)
    const folga = r.corpo ? .15 : .12;
    const x = ret.left - ret.width * folga, y = ret.top - ret.height * folga, w = ret.width * (1 + 2 * folga), h = ret.height * (1 + 2 * folga);
    renderer.setViewport(x, H - y - h, w, h);
    renderer.setScissor(x, H - y - h, w, h);
    r.cam.aspect = w / h;
    r.cam.updateProjectionMatrix();
    renderer.render(r.cena, r.cam);
    r.ultimoDesenho = agoraMs;
  }
  ultimo = agoraMs;
  if (REDUZIDO) return;
  const algum = [...lugares].some((r) => r.visivel);
  if (!algum && !conferir) return;
  // parado: ~30 fps; ocupado: 60 fps
  if (ocupado) quadro = requestAnimationFrame(desenhar);
  else setTimeout(() => { if (!quadro) quadro = requestAnimationFrame(desenhar); }, 28);
}

/** Põe um Milton 3D dentro de `el` (que reserva o espaço). null: sem WebGL, use o SVG. */
export function montarMilton3D(el: HTMLElement, {humor = 'neutro', corpo = false, global = false, planeta = false, giro = 0}: {humor?: string; corpo?: boolean; global?: boolean; planeta?: boolean; giro?: number} = {}): Lugar | null {
  if (!iniciar() || !renderer) return null;
  const cena = new THREE.Scene();
  luzesDoMilton(cena);
  // Fios do pelo pelo tamanho na tela: em 56 px eles nem aparecem; de perto, 12 camadas.
  const px = Math.max(el.clientWidth, el.clientHeight, 40);
  const cap = criarCapivara({corpo: corpo || planeta, camadas: px < 70 ? 4 : px < 140 ? 8 : 12});
  cap.humor(humor);
  cap.grupo.rotation.y = giro;   // (conferência de ângulos no desenvolvimento)
  cena.add(cap.grupo);
  if (planeta) {
    // Mini-campus girando sob os pés: o Milton "anda" pelo campus enquanto ele carrega.
    const mundo = miniCampus();
    mundo.position.y = -1.98 - 2.2;
    cena.add(mundo);
    cap.gesto('andar');
    (cap as Capivara & {extra?: (t: number) => void}).extra = (t) => { mundo.rotation.x = t * .45; };
    corpo = true;
  }
  const cam = new THREE.PerspectiveCamera(planeta ? 34 : corpo ? 26 : 24, 1, .1, 50);
  // só a cabeça: perto do rosto (as expressões precisam ler em 44–64 px)
  const dist = planeta ? 9.5 : corpo ? 8.4 : 4.3;
  cam.position.set(0, cap.alvo.y + (corpo ? .8 : .5), dist);
  cam.lookAt(cap.alvo.x, cap.alvo.y + (corpo ? 0 : -.08), cap.alvo.z);
  const r: Registro = {el, cap, cena, cam, visivel: true, global, ultimoDesenho: 0, corpo};
  lugares.add(r);
  el.classList.add('milton-3d');
  acordar();
  return {
    humor(h) { cap.humor(h); acordar(); },
    gesto(g) { cap.gesto(g); acordar(); },
    destruir() { lugares.delete(r); cap.destruir(); el.classList.remove('milton-3d'); acordar(); },
  };
}

/** Confete curto por cima de tudo (chegou ao destino, avaliou). Só CSS. */
export function confete(x = innerWidth / 2, y = innerHeight / 2): void {
  if (REDUZIDO) return;
  const cores = ['#F3D27A', '#C0582F', '#2E6390', '#7CCDBD', '#D3827F', '#8063A5'];
  const caixa = document.createElement('div');
  caixa.className = 'confete';
  caixa.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < 28; i++) {
    const p = document.createElement('i');
    const ang = Math.random() * Math.PI * 2, forca = 90 + Math.random() * 140;
    p.style.cssText = `left:${x}px;top:${y}px;background:${cores[i % cores.length]};--dx:${Math.cos(ang) * forca}px;--dy:${Math.sin(ang) * forca - 120}px;--r:${Math.random() * 720 - 360}deg;animation-delay:${Math.random() * 80}ms`;
    caixa.append(p);
  }
  document.body.append(caixa);
  setTimeout(() => caixa.remove(), 1600);
}

// Para conferir o modelo de perto durante o desenvolvimento (console: miltonTeste(el, {...})).
if (import.meta.env.DEV) (window as unknown as {miltonTeste: typeof montarMilton3D}).miltonTeste = montarMilton3D;
