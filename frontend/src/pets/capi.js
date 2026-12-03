import {library} from './openmascot.js';

/* Capi, a capivara do FCTE, no mesmo esquema do Pip (OpenMascot): o corpo é uma bolha só e dono da
   silhueta inteira; a cabeça não tem desenho próprio (só rosto, focinho e a laranjinha) e gira no
   centro da bola, então o rosto "rola" sobre ela em vez de mostrar pedaços. Cores chapadas, sem
   contorno; traço só nos olhos fechados e na boca. Coordenadas do Pip: (0,0) é o chão. */

const C = {
  pelo: '#c3844f', costas: '#a96d40', barriga: '#ecc596', focinho: '#a8703f', focinhoLuz: '#bd8550',
  escuro: '#5e3a26', orelhaDentro: '#7d4c30', olho: '#fffdf8', pupila: '#3a2a24', brilho: '#ffffff',
  bochecha: '#ff8fa0', boca: '#4a2618', lingua: '#f07fa0', dente: '#fffaf0',
  laranja: '#f5921e', laranjaLuz: '#ffb758', folha: '#5fae45', sombra: '#3b2a1c',
};

const elipse = (x, y, rx, ry, cor, extra = '') => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${cor}" ${extra}/>`;
const caminho = (d, cor, extra = '') => `<path d="${d}" fill="${cor}" ${extra}/>`;
const traco = (d, cor, w = 6) => `<path d="${d}" fill="none" stroke="${cor}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
const osso = (nome, attrs, arte) => `<g data-om-bone="${nome}" ${attrs}>${arte}</g>`;
const slot = (nome, variantes) => `<g data-om-slot="${nome}">${Object.entries(variantes)
  .map(([k, arte], i) => `<g data-om-variant="${k}"${i ? ' display="none"' : ''}>${arte}</g>`).join('')}</g>`;
/* metade de cima de uma elipse (pálpebra), em curvas (sem arcos) */
const topo = (x, y, rx, ry) => { const k = 0.5523;
  return `M ${x - rx} ${y} C ${x - rx} ${y - k * ry} ${x - k * rx} ${y - ry} ${x} ${y - ry} C ${x + k * rx} ${y - ry} ${x + rx} ${y - k * ry} ${x + rx} ${y} Z`; };
/* espiral (olho tonto) como polilinha */
const espiral = (x, y, r) => { const p = [];
  for (let t = 0; t <= 4 * Math.PI; t += 0.3) { const rr = (r * t) / (4 * Math.PI); p.push(`${(x + rr * Math.cos(t)).toFixed(2)} ${(y + rr * Math.sin(t)).toFixed(2)}`); }
  return `M ${p.join(' L ')}`; };
const coracao = (x, y, s) => `M ${x} ${y + 20 * s} C ${x - 7 * s} ${y + 14 * s} ${x - 24 * s} ${y + 2 * s} ${x - 24 * s} ${y - 9 * s} C ${x - 24 * s} ${y - 19 * s} ${x - 16 * s} ${y - 24 * s} ${x - 10 * s} ${y - 24 * s} C ${x - 4 * s} ${y - 24 * s} ${x} ${y - 20 * s} ${x} ${y - 15 * s} C ${x} ${y - 20 * s} ${x + 4 * s} ${y - 24 * s} ${x + 10 * s} ${y - 24 * s} C ${x + 16 * s} ${y - 24 * s} ${x + 24 * s} ${y - 19 * s} ${x + 24 * s} ${y - 9 * s} C ${x + 24 * s} ${y + 2 * s} ${x + 7 * s} ${y + 14 * s} ${x} ${y + 20 * s} Z`;

/* ---------- olhos ---------- */
function olho(lado) {
  const x = lado * 47, y = -150, rx = 21, ry = 27, l = lado < 0 ? 'l' : 'r', px = x - lado * 5;
  const pupila = (dy = 2, r = 1) => osso(`pupil-${l}`, `data-om-pivot="${px} ${y + dy}" data-om-z="6" data-om-surface="face" data-om-normal="${lado * 25} 0"`,
    elipse(px, y + dy, 13 * r, 17 * r, C.pupila) + `<circle cx="${px - 4}" cy="${y + dy - 7 * r}" r="${5.5 * r}" fill="${C.brilho}"/>` +
    `<circle cx="${px + 5}" cy="${y + dy + 6 * r}" r="${2.4 * r}" fill="${C.brilho}" opacity=".85"/>`);
  const branco = elipse(x, y, rx, ry, C.olho);
  const tampa = (inclina = 0) => `<g data-om-layer="" data-om-z="8">${caminho(topo(x, y - 2, rx + 3, ry + 4), C.pelo,
    inclina ? `transform="rotate(${inclina * lado} ${x} ${y})"` : '')}</g>`;
  return osso(`eye-${l}`, `data-om-pivot="${x} ${y}" data-om-z="64" data-om-surface="face" data-om-normal="${lado * 25} 0"`, slot(`eye-${l}`, {
    open: branco + pupila(),
    happy: traco(`M ${x - 15} ${y + 4} C ${x - 9} ${y - 12} ${x + 9} ${y - 12} ${x + 15} ${y + 4}`, C.pupila, 6),
    closed: traco(`M ${x - 15} ${y - 2} C ${x - 9} ${y + 10} ${x + 9} ${y + 10} ${x + 15} ${y - 2}`, C.pupila, 6),
    heart: caminho(coracao(x, y + 2, 0.95), '#ff5c8a') + elipse(x - lado * 9, y - 10, 4.5, 3.5, '#ffb3c8'),
    half: branco + pupila(7, 0.9) + tampa(),
    angry: branco + pupila(5, 0.9) + tampa(-18),
    sad: branco + pupila(4, 1.12) + tampa(16),
    surprised: elipse(x, y - 2, rx + 2, ry + 3, C.olho) + pupila(0, 0.62),
    dizzy: branco + traco(espiral(x, y, 15), C.pupila, 3.6),
  }));
}

/* ---------- focinho e boca ---------- */
const boca = osso('mouth', 'data-om-pivot="0 -90" data-om-z="1"', slot('mouth', {
  default: traco('M -11 -93 C -6 -88 -2 -88 0 -92 C 2 -88 6 -88 11 -93', C.boca, 3.6) +
    caminho('M -6 -90 L 6 -90 L 5.5 -81 C 5.5 -79 -5.5 -79 -5.5 -81 Z', C.dente) + traco('M 0 -90 L 0 -81', '#e8dcc8', 1.4),
  smile: traco('M -16 -95 C -9 -85 -3 -86 0 -91 C 3 -86 9 -85 16 -95', C.boca, 3.8) +
    caminho('M -6 -89 L 6 -89 L 5.5 -80 C 5.5 -78 -5.5 -78 -5.5 -80 Z', C.dente) + traco('M 0 -89 L 0 -80', '#e8dcc8', 1.4),
  open: caminho('M -14 -94 C -8 -92 8 -92 14 -94 C 13 -80 7 -75 0 -75 C -7 -75 -13 -80 -14 -94 Z', C.boca) +
    caminho('M -8 -80 C -4 -85 4 -85 8 -80 C 5 -76.5 -5 -76.5 -8 -80 Z', C.lingua) + caminho('M -6 -93 L 6 -93 L 5 -86 L -5 -86 Z', C.dente),
  tongue: caminho('M -10 -93 C -5 -91 5 -91 10 -93 C 9 -85 5 -83 0 -83 C -5 -83 -9 -85 -10 -93 Z', C.boca) +
    caminho('M -2 -86 C 2 -86 10 -84 10 -76 C 10 -71 7 -69 4 -69 C 0 -69 -2 -72 -2 -78 Z', C.lingua),
  o: elipse(0, -86, 6.5, 8.5, C.boca),
  frown: traco('M -11 -84 C -6 -92 6 -92 11 -84', C.boca, 3.6),
  grin: caminho('M -18 -95 C -9 -92 9 -92 18 -95 C 16 -79 9 -72 0 -72 C -9 -72 -16 -79 -18 -95 Z', C.boca) +
    caminho('M -10 -78 C -5 -84 5 -84 10 -78 C 5 -74 -5 -74 -10 -78 Z', C.lingua) + caminho('M -7 -94 L 7 -94 L 6 -86 L -6 -86 Z', C.dente),
}));
const focinho = osso('nose', 'data-om-pivot="0 -104" data-om-z="96" data-om-surface="feature" data-om-feature-min="0.7"',
  // focinho largo e rombudo de capivara, um tom mais escuro, com luz em cima
  caminho('M 0 -127 C 30 -127 47 -120 47 -102 C 47 -84 30 -74 0 -74 C -30 -74 -47 -84 -47 -102 C -47 -120 -30 -127 0 -127 Z', C.focinho) +
  elipse(-14, -119, 16, 4.5, C.focinhoLuz, 'opacity=".7"') +
  elipse(-15, -110, 6.5, 4.5, C.escuro) + elipse(15, -110, 6.5, 4.5, C.escuro) + boca);

/* ---------- partes ---------- */
function orelha(lado) {
  const x = lado * 66, l = lado < 0 ? 'l' : 'r';
  return osso(`ear-${l}`, `data-om-pivot="${x} -200" data-om-z="-30" data-om-surface="flat" data-om-normal="${lado * 30} 0" data-om-spring="110 9" data-om-tip="${x + lado * 6} -222" data-om-spring-limit="-25 25"`,
    elipse(x + lado * 4, -212, 18, 16, C.costas) + elipse(x + lado * 4, -211, 10, 9, C.orelhaDentro));
}
function pata(lado) {
  const x = lado * 96, l = lado < 0 ? 'l' : 'r';
  return osso(`wing-${l}`, `data-om-pivot="${x} -98" data-om-z="-14" data-om-surface="flat" data-om-normal="${lado * 45} 0" data-om-spring="90 9" data-om-tip="${x + lado * 6} -50"`,
    slot(`wing-${l}`, {spread: caminho(`M ${x} -104 C ${x + lado * 16} -104 ${x + lado * 24} -88 ${x + lado * 24} -70 C ${x + lado * 24} -52 ${x + lado * 16} -42 ${x + lado * 4} -42 C ${x - lado * 8} -42 ${x - lado * 14} -54 ${x - lado * 14} -72 C ${x - lado * 14} -90 ${x - lado * 10} -104 ${x} -104 Z`, C.costas) +
      elipse(x + lado * 5, -48, 11, 7, C.escuro)}));
}
const pe = (lado) => osso(lado < 0 ? 'foot-l' : 'foot-r', `data-om-pivot="${lado * 40} -16" data-om-z="-6"`,
  elipse(lado * 42, -12, 27, 13, C.escuro) + elipse(lado * 36, -16, 8, 3.5, '#7a4d33', 'opacity=".9"'));
const laranja = osso('tuft', 'data-om-pivot="8 -218" data-om-z="-4" data-om-spring="150 8" data-om-tip="10 -256" data-om-spring-limit="-30 30"',
  elipse(10, -233, 19, 17, C.laranja) + elipse(4, -240, 7, 4.5, C.laranjaLuz, 'opacity=".85"') +
  caminho('M 10 -250 C 9 -256 11 -260 13 -262 L 15 -260 C 13 -257 12 -254 13 -250 Z', '#6b4a2a') +
  caminho('M 13 -256 C 20 -266 33 -267 38 -260 C 31 -253 20 -252 13 -256 Z', C.folha));
const bochechas = osso('cheeks', 'data-om-pivot="0 -116" data-om-z="60" data-om-surface="face"', slot('blush', {
  off: '', on: elipse(-74, -116, 13, 8, C.bochecha, 'opacity=".55"') + elipse(74, -116, 13, 8, C.bochecha, 'opacity=".55"'),
}));

const cabeca = osso('head', 'data-om-pivot="0 -125" data-om-z="0" data-om-sort-z="53"', laranja + bochechas + olho(-1) + olho(1) + focinho);
const corpo = osso('body', 'data-om-pivot="0 -60"',
  osso('body-back', 'data-om-pivot="0 -170" data-om-z="-60" data-om-surface="back"', elipse(0, -172, 74, 44, C.costas)) +
  orelha(-1) + orelha(1) + pata(-1) + pata(1) + pe(-1) + pe(1) +
  // a bolha da capivara: larga, de topo achatado (a silhueta inteira é esta peça)
  caminho('M 0 -222 C 70 -222 116 -188 117 -128 C 118 -62 72 -18 0 -18 C -72 -18 -118 -62 -117 -128 C -116 -188 -70 -222 0 -222 Z', C.pelo) +
  osso('belly', 'data-om-pivot="0 -50" data-om-z="52" data-om-surface="face" data-om-normal="0 20"',
    caminho('M 0 -78 C 33 -78 56 -66 56 -48 C 56 -30 33 -18 0 -18 C -33 -18 -56 -30 -56 -48 C -56 -66 -33 -78 0 -78 Z', C.barriga)) +
  cabeca);

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-150 -284 300 294" data-om-character="capi"><title>Capitu, a capivara</title>
  <g data-om-bone="shadow" data-om-shadow="">${elipse(0, 0, 88, 8, C.sombra, 'opacity=".12"')}</g>
  <g data-om-bone="root" data-om-pivot="0 0">${corpo}</g></svg>`;

/* ---------- movimento (o mesmo do Pip, ajustado às patinhas) ---------- */
const FOLD = {rot: [[0, 30], [0.5, 0], [1, -6]], x: [[0, -3], [0.5, 0], [1, 6]], sx: [[0, 0.04], [0.5, 0], [1, -0.25]], sy: [[0, 0.08], [0.5, 0], [1, -0.04]]};
const dobra = () => Object.entries(FOLD).flatMap(([channel, curve]) => [
  {bone: 'wing-l', channel, curve},
  {bone: 'wing-r', channel, curve: channel === 'rot' || channel === 'x' ? curve.map(([a, b]) => [a, -b]) : curve},
]);
const expressoes = {
  neutral: {'eye-l': 'open', 'eye-r': 'open', mouth: 'default', blush: 'off'},
  happy: {'eye-l': 'happy', 'eye-r': 'happy', mouth: 'smile', blush: 'on'},
  joyful: {'eye-l': 'happy', 'eye-r': 'happy', mouth: 'open', blush: 'on'},
  excited: {'eye-l': 'open', 'eye-r': 'open', mouth: 'open'},
  love: {'eye-l': 'happy', 'eye-r': 'happy', mouth: 'smile', blush: 'on'},
  inlove: {'eye-l': 'heart', 'eye-r': 'heart', mouth: 'open', blush: 'on'},
  unimpressed: {'eye-l': 'half', 'eye-r': 'half', mouth: 'default'},
  playful: {'eye-l': 'open', 'eye-r': 'happy', mouth: 'tongue'},
  wink: {'eye-l': 'open', 'eye-r': 'happy', mouth: 'smile'},
  determined: {'eye-l': 'angry', 'eye-r': 'angry', mouth: 'default'},
  sad: {'eye-l': 'sad', 'eye-r': 'sad', mouth: 'frown'},
  surprised: {'eye-l': 'surprised', 'eye-r': 'surprised', mouth: 'o'},
  singing: {'eye-l': 'open', 'eye-r': 'open', mouth: 'o'},
  dizzy: {'eye-l': 'dizzy', 'eye-r': 'dizzy', mouth: 'grin'},
  sleepy: {'eye-l': 'closed', 'eye-r': 'closed', mouth: 'default'},
  proud: {'eye-l': 'happy', 'eye-r': 'happy', mouth: 'grin', blush: 'on'},
};
const capi = {
  id: 'capi', name: 'Capitu', svg, clips: library, expressions: expressoes,
  params: {
    lookX: {min: -1.5, max: 1.5, drives: [{bone: 'head', channel: 'yaw', k: 20}, {bone: 'body', channel: 'yaw', k: 4},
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
    wingFold: {min: 0, max: 1, default: 0.5, drives: dobra()},
    raiseL: {min: -1, max: 1.5, drives: [{bone: 'wing-l', channel: 'rot', curve: [[-1, -8], [0, 0], [0.5, 80], [1, 140], [1.5, 160]]},
      {bone: 'wing-l', channel: 'x', curve: [[0.5, 0], [1, -8], [1.5, -14]]}]},
    raiseR: {min: -1, max: 1.5, drives: [{bone: 'wing-r', channel: 'rot', curve: [[-1, 8], [0, 0], [0.5, -80], [1, -140], [1.5, -160]]},
      {bone: 'wing-r', channel: 'x', curve: [[0.5, 0], [1, 8], [1.5, 14]]}]},
  },
  restParams: {wingFold: 0.5},
  effectParams: {tears: {eyeX: 47, eyeY: 30, size: 0.9}},
  anchors: {head: {bone: 'head', offset: [0, -60]}, mouth: {bone: 'nose', offset: [0, 14]}, feet: {bone: 'root'}},
  idle: {clip: 'idle', blinkEvery: 3.6, fidgetEvery: 6.5, fidgets: ['fidget-look-around', 'fidget-ear-twitch', 'fidget-hop', 'fidget-wing-stretch']},
};

export default capi;
