/* Milton, o guia do campus: o gato da galeria do open-bot-avatar (MIT, Dominik Scholz,
   vendorizado em /assets/vendor/open-bot-avatar; definição de gallery/cat.json). O renderer
   dá volume, piscadas, olhar que segue o cursor e humor (pensando, feliz).
   montarMilton() devolve {humor('idle'|'thinking'|'happy'), destruir()}; sem canvas ou com
   movimento reduzido, cai para um SVG parado. */
import {renderAvatarSvg, validateAvatar} from '../vendor/open-bot-avatar/index.js';

export const COR_MILTON = '#2a8fd8';
export const MILTON = {"version": 1, "id": "milton", "name": "Milton", "body": {"path": "M50 23C68 23 82 30 82 45C82 58 68 65 50 65C32 65 18 58 18 45C18 30 32 23 50 23ZM24 42C21 32 20 22 22 15C23 11 26 10 29 12C34 16 39 21 44 28L36 42ZM64 42L56 28C61 21 66 16 71 12C74 10 77 11 78 15C80 22 79 32 76 42ZM38 56L62 56C70 56 74 66 74 76C74 83 70 86 63 86L37 86C30 86 26 83 26 76C26 66 30 56 38 56ZM70 72C77 74 81 70 80 64C79 60 81 57 84 58C87 59 88.5 63 88 68C87 77 80 83 70 81Z"}, "eyes": {"x": 50, "y": 43, "spacing": 17, "scale": 1.1}};

const valido = validateAvatar(MILTON);
const definicao = valido.ok ? valido.value : null;

export function miltonSvg(tamanho = 40, cor = COR_MILTON) {
  return definicao ? renderAvatarSvg(definicao, {color: cor, size: tamanho, motion: 'idle'}) : '';
}

export interface Milton {humor(h: string, ms?: number): void; olhar?(alvo: unknown): void; destruir(): void}

export async function montarMilton(el: HTMLElement | null, {seguir = true, cor = COR_MILTON, rotulo = 'Milton, guia do campus', profundidade = 7} = {}): Promise<Milton> {
  if (!definicao || !el) return {humor() {}, destruir() {}};
  try {
    const {mountAvatar} = await import('../vendor/open-bot-avatar/dom/index.js');
    const av = mountAvatar(el, {definition: definicao, color: cor, followPointer: seguir, depth: profundidade, label: rotulo});
    let volta: ReturnType<typeof setTimeout> | undefined;
    return {
      humor(h: string, ms = 0) {
        clearTimeout(volta);
        av.update({mood: h});
        if (ms) volta = setTimeout(() => av.update({mood: 'idle'}), ms);
      },
      olhar(alvo: unknown) { av.update({lookAt: alvo || undefined}); },
      destruir() { clearTimeout(volta); av.destroy(); },
    };
  } catch (e) {
    console.warn('Milton sem animação:', e);
    el.innerHTML = miltonSvg(el.clientWidth || 48, cor);
    return {humor() {}, olhar() {}, destruir() { el.replaceChildren(); }};
  }
}
