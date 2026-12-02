/* Peças comuns dos bichinhos no esquema do Pip (OpenMascot): olhos, boca, expressões, movimentos e
   a seção na página. Cada bicho só desenha a própria silhueta e os detalhes dele. (0,0) é o chão. */
import {library} from './openmascot.js';

export const elipse = (x, y, rx, ry, cor, extra = '') => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${cor}" ${extra}/>`;
export const caminho = (d, cor, extra = '') => `<path d="${d}" fill="${cor}" ${extra}/>`;
export const traco = (d, cor, w = 6) => `<path d="${d}" fill="none" stroke="${cor}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
export const osso = (nome, attrs, arte) => `<g data-om-bone="${nome}" ${attrs}>${arte}</g>`;
export const camada = (z, arte) => `<g data-om-layer="" data-om-z="${z}">${arte}</g>`;
export const slot = (nome, variantes) => `<g data-om-slot="${nome}">${Object.entries(variantes)
  .map(([k, arte], i) => `<g data-om-variant="${k}"${i ? ' display="none"' : ''}>${arte}</g>`).join('')}</g>`;
const topo = (x, y, rx, ry) => { const k = 0.5523;
  return `M ${x - rx} ${y} C ${x - rx} ${y - k * ry} ${x - k * rx} ${y - ry} ${x} ${y - ry} C ${x + k * rx} ${y - ry} ${x + rx} ${y - k * ry} ${x + rx} ${y} Z`; };
const espiral = (x, y, r) => { const p = [];
  for (let t = 0; t <= 4 * Math.PI; t += 0.3) { const rr = (r * t) / (4 * Math.PI); p.push(`${(x + rr * Math.cos(t)).toFixed(2)} ${(y + rr * Math.sin(t)).toFixed(2)}`); }
  return `M ${p.join(' L ')}`; };
const coracao = (x, y, s) => `M ${x} ${y + 20 * s} C ${x - 7 * s} ${y + 14 * s} ${x - 24 * s} ${y + 2 * s} ${x - 24 * s} ${y - 9 * s} C ${x - 24 * s} ${y - 19 * s} ${x - 16 * s} ${y - 24 * s} ${x - 10 * s} ${y - 24 * s} C ${x - 4 * s} ${y - 24 * s} ${x} ${y - 20 * s} ${x} ${y - 15 * s} C ${x} ${y - 20 * s} ${x + 4 * s} ${y - 24 * s} ${x + 10 * s} ${y - 24 * s} C ${x + 16 * s} ${y - 24 * s} ${x + 24 * s} ${y - 19 * s} ${x + 24 * s} ${y - 9 * s} C ${x + 24 * s} ${y + 2 * s} ${x + 7 * s} ${y + 14 * s} ${x} ${y + 20 * s} Z`;

/** Um olho grande como os do Pip, com todas as variantes que as expressões da biblioteca usam.
    `tampa` é a cor do pelo em volta (pálpebra). */
export function olho(lado, {x, y, rx = 22, ry = 28, tampa, pupila = '#2c1c16'}) {
  x = lado * x;
  const l = lado < 0 ? 'l' : 'r', px = x - lado * (rx * 0.24), s = rx / 22;
  const pup = (dy = 2, r = 1) => osso(`pupil-${l}`, `data-om-pivot="${px} ${y + dy}" data-om-z="6" data-om-surface="face" data-om-normal="${lado * 25} 0"`,
    elipse(px, y + dy, 13.5 * s * r, 17.5 * s * r, pupila) + `<circle cx="${px - 4.5 * s}" cy="${y + dy - 7.5 * s * r}" r="${5.6 * s * r}" fill="#fff"/>` +
    `<circle cx="${px + 5 * s}" cy="${y + dy + 6.5 * s * r}" r="${2.4 * s * r}" fill="#fff" opacity=".85"/>`);
  const branco = elipse(x, y, rx, ry, '#fffdf8');
  const lid = (inclina = 0) => camada(8, caminho(topo(x, y - 2, rx + 3, ry + 4), tampa, inclina ? `transform="rotate(${inclina * lado} ${x} ${y})"` : ''));
  const arco = (dy, dir) => traco(`M ${x - 15 * s} ${y + dy} C ${x - 9 * s} ${y + dy + dir * 14 * s} ${x + 9 * s} ${y + dy + dir * 14 * s} ${x + 15 * s} ${y + dy}`, pupila, 6);
  return osso(`eye-${l}`, `data-om-pivot="${x} ${y}" data-om-z="64" data-om-surface="face" data-om-normal="${lado * 25} 0"`, slot(`eye-${l}`, {
    open: branco + pup(), happy: arco(4, -1), closed: arco(-2, 1),
    heart: caminho(coracao(x, y + 2, s * 0.95), '#ff5c8a') + elipse(x - lado * 9 * s, y - 10 * s, 4.5 * s, 3.5 * s, '#ffb3c8'),
    half: branco + pup(7, 0.9) + lid(), angry: branco + pup(5, 0.9) + lid(-18), sad: branco + pup(4, 1.1) + lid(16),
    surprised: elipse(x, y - 2, rx + 2, ry + 3, '#fffdf8') + pup(0, 0.62), dizzy: branco + traco(espiral(x, y, 15 * s), pupila, 3.6),
  }));
}

/** Boca pequena com as variantes padrão, centrada em (0, y). */
export function boca(y, {cor = '#4a2014', lingua = '#f07fa0', escala = 1} = {}) {
  const k = escala, Y = (v) => (y + v * k).toFixed(1), X = (v) => (v * k).toFixed(1);
  const P = (pts) => pts.replace(/(-?\d+(\.\d+)?) (-?\d+(\.\d+)?)/g, (_, a, _b, c) => `${X(+a)} ${Y(+c)}`);
  return osso('mouth', `data-om-pivot="0 ${y}" data-om-z="1"`, slot('mouth', {
    default: traco(P('M -9 -2 C -4 4 4 4 9 -2'), cor, 4 * k),
    smile: traco(P('M -14 -4 C -7 7 7 7 14 -4'), cor, 4.2 * k),
    open: caminho(P('M -13 -4 C -7 -2 7 -2 13 -4 C 12 9 7 14 0 14 C -7 14 -12 9 -13 -4 Z'), cor) + caminho(P('M -7 9 C -3 4 3 4 7 9 C 4 12.5 -4 12.5 -7 9 Z'), lingua),
    tongue: caminho(P('M -9 -3 C -4 -1 4 -1 9 -3 C 8 4 4 6 0 6 C -4 6 -8 4 -9 -3 Z'), cor) + caminho(P('M -2 3 C 2 3 9 5 9 12 C 9 17 6 19 3.5 19 C 0 19 -2 16 -2 11 Z'), lingua),
    o: elipse(0, +Y(3), 6 * k, 8 * k, cor),
    frown: traco(P('M -9 6 C -4 -1 4 -1 9 6'), cor, 4 * k),
    grin: caminho(P('M -16 -5 C -8 -2 8 -2 16 -5 C 14 10 8 16 0 16 C -8 16 -14 10 -16 -5 Z'), cor) + caminho(P('M -9 10 C -4 5 4 5 9 10 C 4 13.5 -4 13.5 -9 10 Z'), lingua),
  }));
}

export const bochechas = (x, y) => osso('cheeks', `data-om-pivot="0 ${y}" data-om-z="60" data-om-surface="face"`, slot('blush', {
  off: '', on: elipse(-x, y, 13, 8, '#ff8fa0', 'opacity=".55"') + elipse(x, y, 13, 8, '#ff8fa0', 'opacity=".55"'),
}));

const e = (olhoV, bocaV, blush) => ({'eye-l': olhoV, 'eye-r': olhoV, mouth: bocaV, ...(blush ? {blush} : {})});
export const EXPRESSOES = {
  neutral: e('open', 'default', 'off'), happy: e('happy', 'smile', 'on'), joyful: e('happy', 'open', 'on'), excited: e('open', 'open'),
  love: e('happy', 'smile', 'on'), inlove: e('heart', 'open', 'on'), unimpressed: e('half', 'default'),
  playful: {'eye-l': 'open', 'eye-r': 'happy', mouth: 'tongue'}, wink: {'eye-l': 'open', 'eye-r': 'happy', mouth: 'smile'},
  determined: e('angry', 'default'), sad: e('sad', 'frown'), surprised: e('surprised', 'o'), singing: e('open', 'o'),
  dizzy: e('dizzy', 'grin'), sleepy: e('closed', 'default'), proud: e('happy', 'grin', 'on'),
};

const FOLD = {rot: [[0, 30], [0.5, 0], [1, -6]], x: [[0, -3], [0.5, 0], [1, 6]], sx: [[0, 0.04], [0.5, 0], [1, -0.25]], sy: [[0, 0.08], [0.5, 0], [1, -0.04]]};
/** Movimentos do Pip (olhar, piscar, respirar, pular, braços) para um bicho com ossos wing-l/wing-r. */
export function parametros({olharK = 20} = {}) {
  const dobra = Object.entries(FOLD).flatMap(([channel, curve]) => [
    {bone: 'wing-l', channel, curve},
    {bone: 'wing-r', channel, curve: channel === 'rot' || channel === 'x' ? curve.map(([a, b]) => [a, -b]) : curve},
  ]);
  return {
    lookX: {min: -1.5, max: 1.5, drives: [{bone: 'head', channel: 'yaw', k: olharK}, {bone: 'body', channel: 'yaw', k: 4},
      {bone: 'pupil-l', channel: 'x', k: 4}, {bone: 'pupil-r', channel: 'x', k: 4}]},
    lookY: {min: -1.5, max: 1.5, drives: [{bone: 'head', channel: 'pitch', k: 12}, {bone: 'pupil-l', channel: 'y', k: 4}, {bone: 'pupil-r', channel: 'y', k: 4}]},
    blink: {min: 0, max: 1, drives: [{bone: 'eye-l', channel: 'sy', k: -0.92}, {bone: 'eye-r', channel: 'sy', k: -0.92}]},
    breathe: {drives: [{bone: 'body', channel: 'sy', k: 0.014}, {bone: 'body', channel: 'sx', k: 0.006}, {bone: 'head', channel: 'y', k: -1.2},
      {bone: 'wing-l', channel: 'rot', k: 2}, {bone: 'wing-r', channel: 'rot', k: -2}]},
    squash: {min: -1, max: 1, drives: [{bone: 'root', channel: 'sy', k: -0.2}, {bone: 'root', channel: 'sx', k: 0.17}]},
    flap: {min: -1.5, max: 1.5, drives: [
      {bone: 'wing-l', channel: 'rot', curve: [[-1.5, -55], [-1, -40], [0, 0], [1, 70], [1.5, 115]]},
      {bone: 'wing-r', channel: 'rot', curve: [[-1.5, 55], [-1, 40], [0, 0], [1, -70], [1.5, -115]]},
      {bone: 'wing-l', channel: 'dz', curve: [[-1.5, 140], [-0.62, 140], [-0.5, 0]]},
      {bone: 'wing-r', channel: 'dz', curve: [[-1.5, 140], [-0.62, 140], [-0.5, 0]]}]},
    lean: {min: -1.5, max: 1.5, drives: [{bone: 'body', channel: 'rot', k: 10}]},
    wingFold: {min: 0, max: 1, default: 0.5, drives: dobra},
    raiseL: {min: -1, max: 1.5, drives: [{bone: 'wing-l', channel: 'rot', curve: [[-1, -8], [0, 0], [0.5, 80], [1, 140], [1.5, 160]]},
      {bone: 'wing-l', channel: 'x', curve: [[0.5, 0], [1, -8], [1.5, -14]]}]},
    raiseR: {min: -1, max: 1.5, drives: [{bone: 'wing-r', channel: 'rot', curve: [[-1, 8], [0, 0], [0.5, -80], [1, -140], [1.5, -160]]},
      {bone: 'wing-r', channel: 'x', curve: [[0.5, 0], [1, 8], [1.5, 14]]}]},
  };
}

/** O personagem completo, com as animações da biblioteca. */
export function personagem({id, nome, corpo, viewBox = '-150 -290 300 300', sombra = 88, anchors, tears, olharK}) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}" data-om-character="${id}"><title>${nome}</title>
  <g data-om-bone="shadow" data-om-shadow="">${elipse(0, 0, sombra, 8, '#3b2a1c', 'opacity=".12"')}</g>
  <g data-om-bone="root" data-om-pivot="0 0">${corpo}</g></svg>`;
  return {
    id, name: nome, svg, clips: library, expressions: EXPRESSOES, params: parametros({olharK}), restParams: {wingFold: 0.5},
    effectParams: {tears}, anchors,
    idle: {clip: 'idle', blinkEvery: 3.5, fidgetEvery: 6, fidgets: ['fidget-look-around', 'fidget-ear-twitch', 'fidget-hop', 'fidget-wing-stretch']},
  };
}
