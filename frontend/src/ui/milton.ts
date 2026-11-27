/* Milton, a capivara assistente (Figma "Milton · Design System", página Milton).

   As seis expressões vêm do Figma como SVG em camadas (src/ui/figma/milton): orelhas, cabeça,
   focinho, olhos, sobrancelhas, boca e acessórios (bolhas, fone, gota) têm data-parte. A
   estrutura é fixa; a expressão só troca olhos, sobrancelhas, boca e acessórios, então dá para
   animar por CSS (src/ui/milton.css):
   - piscar (olhos), orelhas mexendo, respiração;
   - olhos seguindo o ponteiro (um ouvinte só para todos os Miltons da página);
   - cada expressão com o seu gesto: bolhas subindo (pensando), fone pulsando (ouvindo),
     cabeça inclinada (apontando), bochechas (feliz), gota (erro);
   - troca de expressão com um "pulo" curto.
   Com movimento reduzido, fica parado (só a troca de expressão). */
import './milton.css';

export type Expressao = 'neutro' | 'feliz' | 'pensando' | 'apontando' | 'erro' | 'ouvindo';

const BRUTOS = import.meta.glob('./figma/milton/*.svg', {query: '?raw', import: 'default', eager: true}) as Record<string, string>;
const SVGS: Partial<Record<Expressao, string>> = {};
for (const [caminho, svg] of Object.entries(BRUTOS)) {
  const nome = caminho.split('/').pop()!.replace('.svg', '') as Expressao;
  SVGS[nome] = svg;
}

// Humores antigos do app (chat.tsx, campus.ts) para as expressões do Figma.
const HUMORES: Record<string, Expressao> = {
  idle: 'neutro', neutro: 'neutro', thinking: 'pensando', pensando: 'pensando', happy: 'feliz', feliz: 'feliz',
  comemorando: 'feliz', confuso: 'erro', offline: 'erro', erro: 'erro', listening: 'ouvindo', ouvindo: 'ouvindo',
  pointing: 'apontando', apontando: 'apontando',
};
export const expressaoDe = (humor: string | undefined): Expressao => HUMORES[humor || ''] || 'neutro';

let contador = 0;

/** SVG da expressão, com ids únicos (cada instância tem as próprias máscaras do traço). */
export function miltonSvg(tamanho = 40, humor: string = 'neutro'): string {
  const exp = expressaoDe(humor);
  const bruto = SVGS[exp] || SVGS.neutro || '';
  const p = `mt${++contador}-`;
  return bruto
    .replace(/\bid="([^"]+)"/g, (_, id) => `id="${p}${id}"`)
    .replace(/(xlink:href|href)="#([^"]+)"/g, (_, a, id) => `${a}="#${p}${id}"`)
    .replace(/url\(#([^)]+)\)/g, (_, id) => `url(#${p}${id})`)
    .replace(/<svg([^>]*?)\swidth="\d+"\sheight="\d+"/, `<svg$1 width="${tamanho}" height="${tamanho}"`)
    .replace('<svg', `<svg class="milton-svg" data-expressao="${exp}" aria-hidden="true" focusable="false"`);
}

/* ---------- olhos seguindo o ponteiro ---------- */

const vivos = new Set<HTMLElement>();
let quadro = 0;
let px = -1, py = -1;
const reduzido = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

function atualizarOlhares() {
  quadro = 0;
  for (const el of vivos) {
    const r = el.getBoundingClientRect();
    if (!r.width) continue;
    const cx = r.left + r.width / 2, cy = r.top + r.height * .45;
    const dx = px - cx, dy = py - cy;
    const d = Math.hypot(dx, dy) || 1;
    // Até 1,4 unidade do desenho (64 de largura): os olhos andam sem sair do rosto.
    const k = Math.min(1, d / 260) * 1.4;
    el.style.setProperty('--olho-x', `${(dx / d * k).toFixed(2)}px`);
    el.style.setProperty('--olho-y', `${(dy / d * k * .8).toFixed(2)}px`);
  }
}
function aoMover(e: PointerEvent) {
  px = e.clientX; py = e.clientY;
  if (!quadro) quadro = requestAnimationFrame(atualizarOlhares);
}
function vigiar(el: HTMLElement) {
  if (!vivos.size) addEventListener('pointermove', aoMover, {passive: true});
  vivos.add(el);
}
function esquecer(el: HTMLElement) {
  vivos.delete(el);
  if (!vivos.size) removeEventListener('pointermove', aoMover);
}

export interface MiltonVivo {
  humor(h: string, ms?: number): void;
  olhar?(alvo: unknown): void;
  destruir(): void;
}

/** Monta o Milton animado dentro de `el` (substitui o conteúdo). */
export function montarCapivara(el: HTMLElement, {humor = 'neutro', seguir = true, rotulo = ''}: {humor?: string; seguir?: boolean; rotulo?: string} = {}): MiltonVivo {
  el.classList.add('milton');
  if (rotulo) { el.setAttribute('role', 'img'); el.setAttribute('aria-label', rotulo); }
  let atual: Expressao | null = null;
  let volta: ReturnType<typeof setTimeout> | undefined;
  const pintar = (h: string) => {
    const exp = expressaoDe(h);
    if (exp === atual) return;
    const tamanho = Math.round(el.clientWidth || el.clientHeight || 40);
    el.innerHTML = miltonSvg(tamanho || 40, exp);
    el.dataset.expressao = exp;
    if (atual !== null && !reduzido()) {
      el.classList.remove('milton-troca');
      void el.offsetWidth;   // reinicia o "pulo"
      el.classList.add('milton-troca');
    }
    atual = exp;
  };
  pintar(humor);
  if (seguir && !reduzido()) vigiar(el);
  return {
    humor(h: string, ms = 0) {
      clearTimeout(volta);
      pintar(h);
      if (ms) volta = setTimeout(() => pintar(humor), ms);
    },
    destruir() { clearTimeout(volta); esquecer(el); el.replaceChildren(); },
  };
}
