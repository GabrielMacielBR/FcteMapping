/* Milton, o guia do campus: uma baratinha de gravata amarela (a do balcão de reclamações).
   Desenhado no formato do open-bot-avatar (MIT, Dominik Scholz, em src/vendor/open-bot-avatar):
   o renderer dá volume, piscadas, olhar que segue o cursor e humor (pensando, feliz).

   O formato só aceita uma silhueta de uma cor. Então a gravata e os gomos da barriga são
   recortes na silhueta, e o amarelo é uma camada atrás do avatar que aparece pelo recorte da
   gravata: ela gira junto com o corpo, sem descolar. Profundidade baixa (2) para os recortes
   não ficarem tampados pelas camadas do volume.
   montarMilton() devolve {humor('idle'|'thinking'|'happy'), destruir()}; sem canvas ou com
   movimento reduzido, cai para um SVG parado. */
import {renderAvatarSvg, validateAvatar} from '../vendor/open-bot-avatar/index.js';

export const COR_MILTON = '#8f5f3a';
export const COR_GRAVATA = '#ffcf2e';
const PROFUNDIDADE = 2;
// Como a foto do meme: barata esguia atrás do balcão, gravata comprida, uma mão na mesa e a outra acenando.
export const MILTON = {"version": 1, "id": "milton", "name": "Milton",
  "body": {"path": "M61.5 35L61.36 36.64L60.94 38.24L60.25 39.77L59.3 41.17L58.13 42.42L56.76 43.49L55.22 44.36L53.55 44.99L51.8 45.37L50 45.5L48.2 45.37L46.45 44.99L44.78 44.36L43.24 43.49L41.87 42.42L40.7 41.17L39.75 39.77L39.06 38.24L38.64 36.64L38.5 35L38.64 33.36L39.06 31.76L39.75 30.23L40.7 28.83L41.87 27.58L43.24 26.51L44.78 25.64L46.45 25.01L48.2 24.63L50 24.5L51.8 24.63L53.55 25.01L55.22 25.64L56.76 26.51L58.13 27.58L59.3 28.83L60.25 30.23L60.94 31.76L61.36 33.36ZM63.5 67L63.33 70.6L62.84 74.11L62.03 77.44L60.92 80.52L59.55 83.26L57.94 85.61L56.13 87.49L54.17 88.87L52.11 89.72L50 90L47.89 89.72L45.83 88.87L43.87 87.49L42.06 85.61L40.45 83.26L39.08 80.52L37.97 77.44L37.16 74.11L36.67 70.6L36.5 67L36.67 63.4L37.16 59.89L37.97 56.56L39.08 53.48L40.45 50.74L42.06 48.39L43.87 46.51L45.83 45.13L47.89 44.28L50 44L52.11 44.28L54.17 45.13L56.13 46.51L57.94 48.39L59.55 50.74L60.92 53.48L62.03 56.56L62.84 59.89L63.33 63.4ZM45.24 26.26L44.7 24.63L44.16 23.12L43.62 21.72L43.06 20.41L42.48 19.19L41.89 18.05L41.27 16.99L40.62 15.99L39.93 15.04L39.21 14.15L38.44 13.29L37.62 12.47L36.75 11.68L35.81 10.9L34.82 10.14L33.74 9.37L34.26 8.63L35.36 9.37L36.42 10.12L37.41 10.89L38.35 11.68L39.24 12.51L40.08 13.38L40.88 14.29L41.63 15.26L42.36 16.29L43.05 17.39L43.71 18.56L44.35 19.81L44.97 21.14L45.57 22.58L46.17 24.11L46.76 25.74ZM53.24 25.74L53.83 24.11L54.43 22.58L55.03 21.14L55.65 19.81L56.29 18.56L56.95 17.39L57.64 16.29L58.37 15.26L59.12 14.29L59.92 13.38L60.76 12.51L61.65 11.68L62.59 10.89L63.58 10.12L64.64 9.37L65.74 8.63L66.26 9.37L65.18 10.14L64.19 10.9L63.25 11.68L62.38 12.47L61.56 13.29L60.79 14.15L60.07 15.04L59.38 15.99L58.73 16.99L58.11 18.05L57.52 19.19L56.94 20.41L56.38 21.72L55.84 23.12L55.3 24.63L54.76 26.26ZM39.31 55.26L37.93 55.59L36.74 56.01L35.67 56.55L34.7 57.19L33.83 57.93L33.06 58.78L32.39 59.72L31.8 60.77L31.32 61.91L30.93 63.14L30.64 64.47L30.45 65.88L30.37 67.36L30.38 68.91L30.51 70.53L30.74 72.24L28.46 72.56L28.2 70.79L28.05 69.03L28.01 67.32L28.09 65.67L28.28 64.07L28.59 62.54L29.03 61.08L29.6 59.71L30.29 58.42L31.11 57.23L32.07 56.15L33.16 55.18L34.38 54.35L35.72 53.66L37.19 53.12L38.69 52.74ZM33.4 74L33.3 74.57L33 75.1L32.52 75.56L31.9 75.91L31.18 76.13L30.4 76.2L29.62 76.13L28.9 75.91L28.28 75.56L27.8 75.1L27.5 74.57L27.4 74L27.5 73.43L27.8 72.9L28.28 72.44L28.9 72.09L29.62 71.87L30.4 71.8L31.18 71.87L31.9 72.09L32.52 72.44L33 72.9L33.3 73.43ZM60.95 51.7L62.35 51.66L63.59 51.51L64.74 51.26L65.8 50.91L66.77 50.47L67.66 49.95L68.48 49.32L69.22 48.61L69.9 47.8L70.52 46.89L71.08 45.88L71.56 44.77L71.99 43.56L72.34 42.26L72.63 40.86L72.86 39.34L75.14 39.66L74.92 41.25L74.62 42.79L74.24 44.24L73.78 45.62L73.23 46.92L72.59 48.13L71.86 49.24L71.03 50.27L70.1 51.19L69.07 51.99L67.95 52.69L66.73 53.26L65.43 53.71L64.03 54.03L62.56 54.23L61.05 54.3ZM76.9 36.6L76.81 37.48L76.55 38.3L76.14 39L75.6 39.54L74.97 39.88L74.3 40L73.63 39.88L73 39.54L72.46 39L72.05 38.3L71.79 37.48L71.7 36.6L71.79 35.72L72.05 34.9L72.46 34.2L73 33.66L73.63 33.32L74.3 33.2L74.97 33.32L75.6 33.66L76.14 34.2L76.55 34.9L76.81 35.72ZM48 51L52 51L53.2 47.5L46.8 47.5ZM45.8 70L50 75L54.2 70L51.8 52L48.2 52Z"},
  "eyes": {"x": 50, "y": 33, "spacing": 11.5, "scale": 0.95}};

const valido = validateAvatar(MILTON);
const definicao = valido.ok ? valido.value : null;
if (!valido.ok) console.warn('Milton: desenho inválido', valido);

// Amarelo da gravata, atrás da silhueta (coordenadas do viewBox 0..100).
const FUNDO_GRAVATA = `<ellipse cx="50" cy="61" rx="5" ry="14" fill="${COR_GRAVATA}"/>`;

/* Balcão de reclamações na frente do busto (o meme do Milton). Nos tamanhos pequenos fica só o
   tampo e a caixa; a plaquinha "MILTON" a partir de 40 px e o letreiro a partir de 80 px. */
export function balcao(tamanho: number): string {
  const tag = tamanho >= 40
    ? '<g transform="rotate(7 76 73.5)"><rect x="64" y="69.5" width="24" height="8" rx="1" fill="#4fae55" stroke="#2f7a35" stroke-width=".8"/>'
      + '<text x="76" y="75.6" font-size="5.6" font-weight="800" text-anchor="middle" fill="#123" font-family="system-ui,sans-serif">MILTON</text></g>'
    : '';
  const letreiro = tamanho >= 80
    ? '<text x="50" y="94" font-size="9" font-weight="800" text-anchor="middle" fill="#3d2c18" font-family="system-ui,sans-serif">RECLAMAÇÕES</text>'
    : '';
  return '<path d="M10 79L90 79L87 100L13 100Z" fill="#c9a26b" stroke="#8a6a3e" stroke-width="1.2" stroke-linejoin="round"/>'
    + '<path d="M7 76.5L93 76.5L91 81L9 81Z" fill="#d8b47c" stroke="#8a6a3e" stroke-width="1.2" stroke-linejoin="round"/>'
    + tag + letreiro;
}

export function miltonSvg(tamanho = 40, cor = COR_MILTON) {
  if (!definicao) return '';
  const svg = renderAvatarSvg(definicao, {color: cor, size: tamanho, motion: 'idle', depth: PROFUNDIDADE});
  return svg.replace(/(<svg[^>]*>)/, `$1${FUNDO_GRAVATA}`).replace(/<\/svg>\s*$/, `${balcao(tamanho)}</svg>`);
}

export interface Milton {humor(h: string, ms?: number): void; olhar?(alvo: unknown): void; destruir(): void}

export async function montarMilton(el: HTMLElement | null, {seguir = false, cor = COR_MILTON, rotulo = 'Milton, guia do campus', profundidade = 7} = {}): Promise<Milton> {
  if (!definicao || !el) return {humor() {}, destruir() {}};
  try {
    const {mountAvatar} = await import('../vendor/open-bot-avatar/dom/index.js');
    const av = mountAvatar(el, {definition: definicao, color: cor, followPointer: seguir, depth: Math.min(profundidade, PROFUNDIDADE), label: rotulo});
    // O amarelo da gravata é o fundo do próprio elemento (.mi-avatar no chat.css): a lib troca o
    // conteúdo do elemento ao montar, mas não mexe no fundo dele.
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
