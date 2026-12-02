/* Milton no Wobnimo (escolha de 28/11): a capivara de pelúcia de milton-wobnimo.ts, desenhada
   pelo motor Wobnimo (MIT, ~25 KB, um único contexto WebGL2 para todos os mascotes da tela).
   Os humores e gestos que o app já emite (milton-humor, milton-gesto) viram os 10 estados do
   Wobnimo; o próprio motor respira, pisca, olha para o dedo e pula quando tocam nele.
   Para mexer no personagem: npx wobnimo check|preview src/milton3d/milton-wobnimo.ts */
import {mount, type Mascot} from 'wobnimo';
// (29/11) O Milton agora é o Volt, o robô pronto do Wobnimo (MIT). A capivara fica em milton-wobnimo.ts.
import {volt as milton} from 'wobnimo/characters/volt';
import type {Lugar} from './palco.ts';
import type {Gesto} from './capivara.ts';

type Estado = 'idle' | 'thinking' | 'listening' | 'speaking' | 'working' | 'error' | 'surprised' | 'celebrating' | 'sad' | 'sleeping';

/** Humores do app (os do Figma e os antigos) -> estados do Wobnimo. */
const ESTADO: Record<string, Estado> = {
  neutro: 'idle', idle: 'idle',
  feliz: 'celebrating', happy: 'celebrating', comemorando: 'celebrating',
  pensando: 'thinking', thinking: 'thinking',
  apontando: 'listening', pointing: 'listening',
  ouvindo: 'listening', listening: 'listening',
  falando: 'speaking', speaking: 'speaking',
  trabalhando: 'working', working: 'working',
  erro: 'error', confuso: 'surprised', offline: 'sad', triste: 'sad',
  surpreso: 'surprised', dormindo: 'sleeping', sleeping: 'sleeping',
};
export const estadoDoHumor = (h: string): Estado => ESTADO[h] || 'idle';

const globais = new Set<{m: Mascot; voltar: () => void}>();
addEventListener('milton-humor', (e) => { for (const g of globais) g.m.setState(estadoDoHumor(String((e as CustomEvent<string>).detail || 'neutro'))); });
addEventListener('milton-gesto', (e) => { for (const g of globais) gesto(g.m, (e as CustomEvent<Gesto>).detail, g.voltar); });

function gesto(m: Mascot, g: Gesto, voltar: () => void) {
  if (g === 'comemorar') { m.setState('celebrating'); setTimeout(voltar, 2400); return; }
  if (g === 'andar') { m.setState('working'); return; }
  if (g === 'parar') { voltar(); return; }
  if (g === 'nao') { m.setState('error'); setTimeout(voltar, 900); return; }
  m.poke();   // pular, acenar, apontar, virar, sim: o pulinho com giro
}

let suporte: boolean | null = null;
const temWebgl2 = () => (suporte ??= (() => { try { return Boolean(document.createElement('canvas').getContext('webgl2')); } catch { return false; } })());

/** Põe o Milton (Wobnimo) dentro de `el`. null: sem WebGL2 (fica o desenho 2D). */
export function montarMiltonWobnimo(el: HTMLElement, {humor = 'neutro', global = false, interativo = true}: {humor?: string; global?: boolean; interativo?: boolean} = {}): Lugar | null {
  if (!temWebgl2()) return null;
  let atual = estadoDoHumor(humor);
  let m: Mascot;
  try {
    // Pequeno (barra, cartões): sem os efeitos em volta e sem sombra, que não cabem.
    const pequeno = Math.max(el.clientWidth, el.clientHeight) < 72;
    m = mount(el, milton, {state: atual, interactive: interativo, effects: !pequeno, floor: pequeno ? 0 : .7, framing: pequeno ? .72 : 1.12});
  } catch (e) {
    console.warn('Milton (Wobnimo) indisponível', e);
    return null;
  }
  el.classList.add('milton-wob');
  const registro = {m, voltar: () => m.setState(atual)};
  if (global) globais.add(registro);
  return {
    humor(h) { atual = estadoDoHumor(h); m.setState(atual); },
    gesto(g) { gesto(m, g, registro.voltar); },
    destruir() { globais.delete(registro); m.dispose(); el.classList.remove('milton-wob'); },
  };
}

