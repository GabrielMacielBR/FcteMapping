/* O guia nos lugares montados fora do React (busca, dicas, conversa, listas, folhas). O robô
   antigo saiu (02/12): quem aparece é o pet escolhido no pacotinho ou, antes da escolha, o Milton (a baratinha)
   (src/pets/mascote.ts). Os nomes antigos (miltonSvg, montarCapivara) ficam para quem já usava. */
import './milton.css';
import {montarPet, retratoPet} from '../pets/mascote.ts';

export interface MiltonVivo {
  humor(h: string, ms?: number): void;
  olhar?(alvo: unknown): void;
  destruir(): void;
}

/** Retrato parado do guia como texto HTML (decorativo), em qualquer humor. */
export function miltonSvg(tamanho = 40, _humor: string = 'neutro'): string {
  return retratoPet(tamanho);
}

/** O guia vivo dentro de `el`; pequeno (menos de 36 px), fica parado. `ms` volta ao humor de antes. */
export function montarCapivara(el: HTMLElement, {humor = 'neutro', rotulo = '', seguir = false}: {humor?: string; seguir?: boolean; rotulo?: string} = {}): MiltonVivo {
  el.classList.add('milton');
  if (rotulo) { el.setAttribute('role', 'img'); el.setAttribute('aria-label', rotulo); }
  const pequeno = Math.max(el.clientWidth, el.clientHeight) < 36;
  const pet = montarPet(el, {humor, interativo: seguir && !pequeno, parado: pequeno});
  let volta: ReturnType<typeof setTimeout> | undefined;
  return {
    humor(h: string, ms = 0) {
      clearTimeout(volta);
      pet.humor(h);
      if (ms) volta = setTimeout(() => pet.humor(humor), ms);
    },
    destruir() { clearTimeout(volta); pet.destruir(); el.replaceChildren(); },
  };
}
