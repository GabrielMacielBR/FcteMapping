/* Milton em retrato (28/11): nos lugares pequenos e fixos (busca, dicas, conversa, listas,
   folhas), uma "foto" de cabeça e ombros do Milton capivara do Wobnimo, uma por expressão, em
   /assets/milton/<estado>.webp (geradas do próprio personagem, src/milton3d/milton-wobnimo.ts).
   Onde há espaço, o componente <Milton> usa o Milton vivo do Wobnimo (src/milton3d/wobnimo.ts).
   A troca de expressão dá um "pulinho" curto (milton.css); com movimento reduzido, só troca. */
import './milton.css';
import {montarPet, petAtual, retratoPet} from '../pets/mascote.ts';

export type Expressao = 'neutro' | 'feliz' | 'pensando' | 'apontando' | 'erro' | 'ouvindo' | 'dormindo' | 'triste' | 'surpreso';

// Humores do app (os do Figma e os antigos) para as expressões.
const HUMORES: Record<string, Expressao> = {
  idle: 'neutro', neutro: 'neutro', thinking: 'pensando', pensando: 'pensando', happy: 'feliz', feliz: 'feliz',
  comemorando: 'feliz', confuso: 'surpreso', offline: 'triste', erro: 'erro', listening: 'ouvindo', ouvindo: 'ouvindo',
  pointing: 'apontando', apontando: 'apontando', dormindo: 'dormindo', sleeping: 'dormindo', triste: 'triste', surpreso: 'surpreso',
};
export const expressaoDe = (humor: string | undefined): Expressao => HUMORES[humor || ''] || 'neutro';

/** Expressão -> retrato (estado do Wobnimo com que foi fotografado). */
const RETRATO: Record<Expressao, string> = {
  neutro: 'idle', feliz: 'celebrating', pensando: 'thinking', apontando: 'listening', erro: 'error',
  ouvindo: 'listening', dormindo: 'sleeping', triste: 'sad', surpreso: 'surprised',
};
export const urlRetrato = (humor?: string) => `/assets/milton/${RETRATO[expressaoDe(humor)]}.webp`;

/** O retrato como texto HTML (decorativo). O nome antigo continua para quem já usava. */
export function miltonSvg(tamanho = 40, humor: string = 'neutro'): string {
  // Com pet escolhido (pacotinho), o retrato é o dele.
  const pet = retratoPet(tamanho);
  if (pet) return pet;
  return `<img class="milton-retrato" src="${urlRetrato(humor)}" width="${tamanho}" height="${tamanho}" alt="" aria-hidden="true" draggable="false" data-expressao="${expressaoDe(humor)}">`;
}

const reduzido = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export interface MiltonVivo {
  humor(h: string, ms?: number): void;
  olhar?(alvo: unknown): void;
  destruir(): void;
}

/** Retrato que troca de expressão dentro de `el`. */
export function montarCapivara(el: HTMLElement, {humor = 'neutro', rotulo = '', seguir = false}: {humor?: string; seguir?: boolean; rotulo?: string} = {}): MiltonVivo {
  el.classList.add('milton');
  if (rotulo) { el.setAttribute('role', 'img'); el.setAttribute('aria-label', rotulo); }
  // Com pet escolhido (pacotinho), ele no lugar do retrato; pequeno, fica parado.
  if (petAtual()) {
    const pequeno = Math.max(el.clientWidth, el.clientHeight) < 36;
    const pet = montarPet(el, {humor, interativo: seguir && !pequeno, parado: pequeno});
    if (pet) return {humor: (h: string) => pet.humor(h), destruir: () => { pet.destruir(); el.replaceChildren(); }};
  }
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
      void el.offsetWidth;   // reinicia o "pulinho"
      el.classList.add('milton-troca');
    }
    atual = exp;
  };
  pintar(humor);
  return {
    humor(h: string, ms = 0) {
      clearTimeout(volta);
      pintar(h);
      if (ms) volta = setTimeout(() => pintar(humor), ms);
    },
    destruir() { clearTimeout(volta); el.replaceChildren(); },
  };
}
