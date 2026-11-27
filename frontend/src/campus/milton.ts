/* Milton, o guia do campus: a capivara do design system (Figma "Milton · Design System").
   O desenho e as animações ficam em src/ui/milton.ts; aqui fica a mesma API que o mapa
   (campus.ts), o chat (chat.tsx) e a tela do RU já usavam:
   - miltonSvg(tamanho, humor?) devolve o SVG parado;
   - montarMilton(el) anima e devolve {humor('idle'|'thinking'|'happy'|...), destruir()}. */
import {miltonSvg as svgDaCapivara, montarCapivara, type MiltonVivo} from '../ui/milton.ts';

export const COR_MILTON = '#c49a6c';

export function miltonSvg(tamanho = 40, humor = 'neutro'): string {
  return svgDaCapivara(tamanho, humor);
}

export type Milton = MiltonVivo;

export async function montarMilton(el: HTMLElement | null, {seguir = true, rotulo = ''}: {seguir?: boolean; cor?: string; rotulo?: string; profundidade?: number} = {}): Promise<Milton> {
  if (!el) return {humor() {}, destruir() {}};
  return montarCapivara(el, {seguir, rotulo});
}
