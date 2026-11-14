/* Milton, o guia do campus: uma baratinha simpática desenhada no formato do open-bot-avatar
   (MIT, Dominik Scholz, vendorizado em /assets/vendor/open-bot-avatar). Corpo e antenas num
   path só (0..100), olhos no corpo; o renderer dá volume, piscadas, olhar e humor.
   montarMilton() devolve {humor('idle'|'thinking'|'happy'), destruir()}; sem canvas ou com
   movimento reduzido, cai para um SVG parado. */
import {renderAvatarSvg, validateAvatar} from '../vendor/open-bot-avatar/index.js';

export const COR_MILTON = '#8a5530';
export const MILTON = {"version": 1, "id": "milton", "name": "Milton", "body": {"path": "M50 34L56 34.7L61.7 36.7L66.8 39.9L71.1 44.2L74.3 49.3L76.3 55L77 61L76.3 67L74.3 72.7L71.1 77.8L66.8 82.1L61.7 85.3L56 87.3L50 88L44 87.3L38.3 85.3L33.2 82.1L28.9 77.8L25.7 72.7L23.7 67L23 61L23.7 55L25.7 49.3L28.9 44.2L33.2 39.9L38.3 36.7L44 34.7ZM50 23L53.1 23.2L56.1 23.9L58.7 25L60.9 26.4L62.6 28.1L63.6 30L64 32L63.6 34L62.6 35.9L60.9 37.6L58.7 39L56.1 40.1L53.1 40.8L50 41L46.9 40.8L43.9 40.1L41.3 39L39.1 37.6L37.4 35.9L36.4 34L36 32L36.4 30L37.4 28.1L39.1 26.4L41.3 25L43.9 23.9L46.9 23.2ZM43.6 26.8L41.8 23.9L39.9 21.3L37.8 19L35.5 17.1L33.1 15.4L30.5 14.1L27.7 13.1L24.7 12.5L21.5 12.1L18.1 12.1L17.9 9.9L21.6 9.8L25 10.1L28.3 10.7L31.4 11.7L34.4 13.1L37.2 14.8L39.8 16.9L42.2 19.3L44.4 22.1L46.4 25.2ZM53.6 25.2L55.6 22.1L57.8 19.3L60.2 16.9L62.8 14.8L65.6 13.1L68.6 11.7L71.7 10.7L75 10.1L78.4 9.8L82.1 9.9L81.9 12.1L78.5 12.1L75.3 12.5L72.3 13.1L69.5 14.1L66.9 15.4L64.5 17.1L62.2 19L60.1 21.3L58.2 23.9L56.4 26.8ZM26.6 53.8L24.6 53.3L22.7 52.7L20.8 52.1L19.1 51.4L17.4 50.6L15.8 49.8L14.2 49L12.8 48L11.4 47L10.2 46L11.8 44L13 44.9L14.3 45.7L15.7 46.4L17.1 47.1L18.6 47.8L20.2 48.4L21.9 48.9L23.6 49.4L25.5 49.9L27.4 50.2ZM72.6 50.2L74.5 49.9L76.4 49.4L78.1 48.9L79.8 48.4L81.4 47.8L82.9 47.1L84.3 46.4L85.7 45.7L87 44.9L88.2 44L89.8 46L88.6 47L87.2 48L85.8 49L84.2 49.8L82.6 50.6L80.9 51.4L79.2 52.1L77.3 52.7L75.4 53.3L73.4 53.8ZM27 64.8L25 64.8L23.2 64.7L21.4 64.7L19.6 64.6L18 64.5L16.4 64.5L15 64.5L13.6 64.4L12.2 64.3L11 64.3L11 61.7L12.2 61.6L13.6 61.6L15 61.5L16.4 61.5L18 61.5L19.6 61.4L21.4 61.4L23.2 61.3L25 61.3L27 61.2ZM73 61.2L75 61.3L76.8 61.3L78.6 61.4L80.4 61.4L82 61.5L83.6 61.5L85 61.5L86.4 61.6L87.8 61.6L89 61.7L89 64.3L87.8 64.3L86.4 64.4L85 64.5L83.6 64.5L82 64.5L80.4 64.6L78.6 64.7L76.8 64.7L75 64.8L73 64.8ZM27.4 75.8L25.5 76.2L23.7 76.7L21.9 77.3L20.3 77.9L18.7 78.6L17.2 79.3L15.7 80.1L14.4 81L13.1 82L11.9 83L10.1 81L11.4 79.9L12.7 78.8L14.2 77.7L15.7 76.7L17.3 75.8L19 75L20.8 74.2L22.6 73.5L24.6 72.8L26.6 72.2ZM73.4 72.2L75.4 72.8L77.4 73.5L79.2 74.2L81 75L82.7 75.8L84.3 76.7L85.8 77.7L87.3 78.8L88.6 79.9L89.9 81L88.1 83L86.9 82L85.6 81L84.3 80.1L82.8 79.3L81.3 78.6L79.7 77.9L78.1 77.3L76.3 76.7L74.5 76.2L72.6 75.8Z"}, "eyes": {"x": 50, "y": 55, "spacing": 18, "scale": 1.15}};

const valido = validateAvatar(MILTON);
const definicao = valido.ok ? valido.value : null;

export function miltonSvg(tamanho = 40, cor = COR_MILTON) {
  return definicao ? renderAvatarSvg(definicao, {color: cor, size: tamanho, motion: 'idle'}) : '';
}

export async function montarMilton(el, {seguir = true, cor = COR_MILTON, rotulo = 'Milton, guia do campus', profundidade = 7} = {}) {
  if (!definicao || !el) return {humor() {}, destruir() {}};
  try {
    const {mountAvatar} = await import('../vendor/open-bot-avatar/dom/index.js');
    const av = mountAvatar(el, {definition: definicao, color: cor, followPointer: seguir, depth: profundidade, label: rotulo});
    let volta = null;
    return {
      humor(h, ms = 0) {
        clearTimeout(volta);
        av.update({mood: h});
        if (ms) volta = setTimeout(() => av.update({mood: 'idle'}), ms);
      },
      olhar(alvo) { av.update({lookAt: alvo || undefined}); },
      destruir() { clearTimeout(volta); av.destroy(); },
    };
  } catch (e) {
    console.warn('Milton sem animação:', e);
    el.innerHTML = miltonSvg(el.clientWidth || 48, cor);
    return {humor() {}, olhar() {}, destruir() { el.replaceChildren(); }};
  }
}
