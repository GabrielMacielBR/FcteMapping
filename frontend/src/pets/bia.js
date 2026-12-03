import {library} from './openmascot.js';

/* Bia, a baratinha, no mesmo esquema da Capi e do Pip (OpenMascot): uma bolha só, dona da silhueta;
   a cabeça não tem desenho próprio (rosto e antenas) e gira no centro da bola. Casca marrom
   brilhante com as duas asas aparecendo de costas, barriga em gomos, antenas longas com mola,
   bracinhos e perninhas do meio. Cores chapadas, sem contorno. (0,0) é o chão. */

const C = {
  casca: '#9a4f2c', cascaEsc: '#7a3a1f', cascaLuz: '#b8693f', brilho: '#e6a77a', escudo: '#c98a52',
  barriga: '#e7b37c', gomo: '#d69a62', perna: '#5b2c17', olho: '#fffdf8', pupila: '#2c1c16', branco: '#ffffff',
  bochecha: '#ff8fa0', boca: '#4a2014', lingua: '#f07fa0', sombra: '#3b2a1c',
};

const elipse = (x, y, rx, ry, cor, extra = '') => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}" fill="${cor}" ${extra}/>`;
const caminho = (d, cor, extra = '') => `<path d="${d}" fill="${cor}" ${extra}/>`;
const traco = (d, cor, w = 6) => `<path d="${d}" fill="none" stroke="${cor}" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"/>`;
const osso = (nome, attrs, arte) => `<g data-om-bone="${nome}" ${attrs}>${arte}</g>`;
const slot = (nome, variantes) => `<g data-om-slot="${nome}">${Object.entries(variantes)
  .map(([k, arte], i) => `<g data-om-variant="${k}"${i ? ' display="none"' : ''}>${arte}</g>`).join('')}</g>`;
const topo = (x, y, rx, ry) => { const k = 0.5523;
  return `M ${x - rx} ${y} C ${x - rx} ${y - k * ry} ${x - k * rx} ${y - ry} ${x} ${y - ry} C ${x + k * rx} ${y - ry} ${x + rx} ${y - k * ry} ${x + rx} ${y} Z`; };
const espiral = (x, y, r) => { const p = [];
  for (let t = 0; t <= 4 * Math.PI; t += 0.3) { const rr = (r * t) / (4 * Math.PI); p.push(`${(x + rr * Math.cos(t)).toFixed(2)} ${(y + rr * Math.sin(t)).toFixed(2)}`); }
  return `M ${p.join(' L ')}`; };
const coracao = (x, y, s) => `M ${x} ${y + 20 * s} C ${x - 7 * s} ${y + 14 * s} ${x - 24 * s} ${y + 2 * s} ${x - 24 * s} ${y - 9 * s} C ${x - 24 * s} ${y - 19 * s} ${x - 16 * s} ${y - 24 * s} ${x - 10 * s} ${y - 24 * s} C ${x - 4 * s} ${y - 24 * s} ${x} ${y - 20 * s} ${x} ${y - 15 * s} C ${x} ${y - 20 * s} ${x + 4 * s} ${y - 24 * s} ${x + 10 * s} ${y - 24 * s} C ${x + 16 * s} ${y - 24 * s} ${x + 24 * s} ${y - 19 * s} ${x + 24 * s} ${y - 9 * s} C ${x + 24 * s} ${y + 2 * s} ${x + 7 * s} ${y + 14 * s} ${x} ${y + 20 * s} Z`;

/* ---------- olhos (grandes, como os do Pip) ---------- */
function olho(lado) {
  const x = lado * 44, y = -146, rx = 25, ry = 31, l = lado < 0 ? 'l' : 'r', px = x - lado * 6;
  const pupila = (dy = 2, r = 1) => osso(`pupil-${l}`, `data-om-pivot="${px} ${y + dy}" data-om-z="6" data-om-surface="face" data-om-normal="${lado * 25} 0"`,
    elipse(px, y + dy, 15 * r, 19 * r, C.pupila) + `<circle cx="${px - 5}" cy="${y + dy - 8 * r}" r="${6 * r}" fill="${C.branco}"/>` +
    `<circle cx="${px + 5}" cy="${y + dy + 7 * r}" r="${2.6 * r}" fill="${C.branco}" opacity=".85"/>`);
  const branco = elipse(x, y, rx, ry, C.olho);
  const tampa = (inclina = 0) => `<g data-om-layer="" data-om-z="8">${caminho(topo(x, y - 2, rx + 3, ry + 4), C.casca,
    inclina ? `transform="rotate(${inclina * lado} ${x} ${y})"` : '')}</g>`;
  return osso(`eye-${l}`, `data-om-pivot="${x} ${y}" data-om-z="64" data-om-surface="face" data-om-normal="${lado * 25} 0"`, slot(`eye-${l}`, {
    open: branco + pupila(),
    happy: traco(`M ${x - 17} ${y + 4} C ${x - 10} ${y - 13} ${x + 10} ${y - 13} ${x + 17} ${y + 4}`, C.pupila, 6.5),
    closed: traco(`M ${x - 17} ${y - 2} C ${x - 10} ${y + 11} ${x + 10} ${y + 11} ${x + 17} ${y - 2}`, C.pupila, 6.5),
    heart: caminho(coracao(x, y + 2, 1.05), '#ff5c8a') + elipse(x - lado * 10, y - 11, 5, 4, '#ffb3c8'),
    half: branco + pupila(8, 0.9) + tampa(),
    angry: branco + pupila(5, 0.9) + tampa(-18),
    sad: branco + pupila(4, 1.1) + tampa(16),
    surprised: elipse(x, y - 2, rx + 2, ry + 3, C.olho) + pupila(0, 0.6),
    dizzy: branco + traco(espiral(x, y, 17), C.pupila, 3.8),
  }));
}

/* ---------- boca (sem focinho: fica direto no rosto) ---------- */
const boca = osso('mouth', 'data-om-pivot="0 -100" data-om-z="1"', slot('mouth', {
  default: traco('M -9 -102 C -4 -96 4 -96 9 -102', C.boca, 4),
  smile: traco('M -14 -104 C -7 -93 7 -93 14 -104', C.boca, 4.2),
  open: caminho('M -13 -104 C -7 -102 7 -102 13 -104 C 12 -91 7 -86 0 -86 C -7 -86 -12 -91 -13 -104 Z', C.boca) +
    caminho('M -7 -91 C -3 -96 3 -96 7 -91 C 4 -87.5 -4 -87.5 -7 -91 Z', C.lingua),
  tongue: caminho('M -9 -103 C -4 -101 4 -101 9 -103 C 8 -96 4 -94 0 -94 C -4 -94 -8 -96 -9 -103 Z', C.boca) +
    caminho('M -2 -97 C 2 -97 9 -95 9 -88 C 9 -83 6 -81 3.5 -81 C 0 -81 -2 -84 -2 -89 Z', C.lingua),
  o: elipse(0, -97, 6, 8, C.boca),
  frown: traco('M -9 -94 C -4 -101 4 -101 9 -94', C.boca, 4),
  grin: caminho('M -16 -105 C -8 -102 8 -102 16 -105 C 14 -90 8 -84 0 -84 C -8 -84 -14 -90 -16 -105 Z', C.boca) +
    caminho('M -9 -90 C -4 -95 4 -95 9 -90 C 4 -86.5 -4 -86.5 -9 -90 Z', C.lingua),
}));
const rosto = osso('nose', 'data-om-pivot="0 -100" data-om-z="80" data-om-surface="face"', boca);

/* ---------- antenas, bracinhos, perninhas ---------- */
function antena(lado) {
  const x = lado * 26, l = lado < 0 ? 'l' : 'r';
  // sobe do alto da cabeça, faz uma curva para fora e termina numa bolinha
  return osso(`ear-${l}`, `data-om-pivot="${x} -214" data-om-z="-8" data-om-surface="flat" data-om-normal="${lado * 20} 0" data-om-spring="70 6" data-om-tip="${x + lado * 52} -272" data-om-spring-limit="-30 30"`,
    traco(`M ${x} -210 C ${x + lado * 4} -240 ${x + lado * 20} -262 ${x + lado * 52} -270`, C.perna, 6) +
    elipse(x + lado * 56, -270, 8, 7.5, C.cascaEsc));
}
function braco(lado) {
  const x = lado * 88, l = lado < 0 ? 'l' : 'r';
  return osso(`wing-${l}`, `data-om-pivot="${x} -104" data-om-z="-14" data-om-surface="flat" data-om-normal="${lado * 45} 0" data-om-spring="95 9" data-om-tip="${x + lado * 14} -60"`,
    slot(`wing-${l}`, {spread: traco(`M ${x} -104 C ${x + lado * 18} -96 ${x + lado * 22} -80 ${x + lado * 16} -62`, C.perna, 7) +
      elipse(x + lado * 15, -58, 8, 6.5, C.perna)}));
}
/* o par do meio fica fixo, saindo das laterais, atrás da bolha */
const pernasDoMeio = `<g data-om-layer="" data-om-z="-20">${[-1, 1].map((s) =>
  traco(`M ${s * 80} -62 C ${s * 104} -58 ${s * 114} -46 ${s * 118} -30`, C.perna, 6.5) + elipse(s * 120, -27, 7, 5.5, C.perna)).join('')}</g>`;
const pe = (lado) => osso(lado < 0 ? 'foot-l' : 'foot-r', `data-om-pivot="${lado * 36} -16" data-om-z="-6"`,
  elipse(lado * 38, -11, 22, 11, C.perna) + elipse(lado * 33, -15, 7, 3, '#7a4128', 'opacity=".9"'));
const bochechas = osso('cheeks', 'data-om-pivot="0 -110" data-om-z="60" data-om-surface="face"', slot('blush', {
  off: '', on: elipse(-70, -112, 13, 8, C.bochecha, 'opacity=".55"') + elipse(70, -112, 13, 8, C.bochecha, 'opacity=".55"'),
}));

const cabeca = osso('head', 'data-om-pivot="0 -125" data-om-z="0" data-om-sort-z="53"', antena(-1) + antena(1) + bochechas + olho(-1) + olho(1) + rosto);
const corpo = osso('body', 'data-om-pivot="0 -60"',
  // de costas: as duas asas da casca, com o vinco no meio
  osso('body-back', 'data-om-pivot="0 -120" data-om-z="-60" data-om-surface="back"',
    caminho('M -2 -214 C -50 -212 -92 -170 -92 -116 C -92 -66 -60 -30 -2 -24 Z', C.cascaEsc) +
    caminho('M 2 -214 C 50 -212 92 -170 92 -116 C 92 -66 60 -30 2 -24 Z', C.cascaEsc) +
    elipse(-40, -170, 18, 30, C.cascaLuz, 'opacity=".6" transform="rotate(20 -40 -170)"')) +
  pernasDoMeio + braco(-1) + braco(1) + pe(-1) + pe(1) +
  // a bolha da baratinha: um ovo marrom brilhante (a silhueta inteira é esta peça)
  caminho('M 0 -226 C 62 -226 106 -186 106 -124 C 106 -60 64 -18 0 -18 C -64 -18 -106 -60 -106 -124 C -106 -186 -62 -226 0 -226 Z', C.casca) +
  // o escudo claro em cima (como o pronoto de verdade) e um brilho de verniz
  caminho('M -64 -196 C -46 -219 46 -219 64 -196 C 40 -206 -40 -206 -64 -196 Z', C.escudo, 'opacity=".9"') +
  elipse(-86, -142, 7, 20, C.brilho, 'opacity=".5" transform="rotate(14 -86 -142)"') +
  osso('belly', 'data-om-pivot="0 -52" data-om-z="52" data-om-surface="face" data-om-normal="0 20"',
    caminho('M 0 -84 C 32 -84 54 -70 54 -52 C 54 -32 32 -19 0 -19 C -32 -19 -54 -32 -54 -52 C -54 -70 -32 -84 0 -84 Z', C.barriga) +
    caminho('M -48 -62 C -24 -55 24 -55 48 -62 C 50 -58 51 -55 51 -52 C 26 -46 -26 -46 -51 -52 C -51 -55 -50 -58 -48 -62 Z', C.gomo) +
    caminho('M -42 -38 C -20 -32 20 -32 42 -38 C 40 -34 38 -31 35 -28 C 14 -24 -14 -24 -35 -28 C -38 -31 -40 -34 -42 -38 Z', C.gomo)) +
  cabeca);

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-150 -290 300 300" data-om-character="bia"><title>Milton, a baratinha</title>
  <g data-om-bone="shadow" data-om-shadow="">${elipse(0, 0, 92, 8, C.sombra, 'opacity=".12"')}</g>
  <g data-om-bone="root" data-om-pivot="0 0">${corpo}</g></svg>`;

/* ---------- movimento (o mesmo do Pip, ajustado aos bracinhos) ---------- */
const FOLD = {rot: [[0, 30], [0.5, 0], [1, -6]], x: [[0, -3], [0.5, 0], [1, 6]], sx: [[0, 0.04], [0.5, 0], [1, -0.25]], sy: [[0, 0.08], [0.5, 0], [1, -0.04]]};
const dobra = () => Object.entries(FOLD).flatMap(([channel, curve]) => [
  {bone: 'wing-l', channel, curve},
  {bone: 'wing-r', channel, curve: channel === 'rot' || channel === 'x' ? curve.map(([a, b]) => [a, -b]) : curve},
]);
const e = (olho, boca, blush) => ({'eye-l': olho, 'eye-r': olho, mouth: boca, ...(blush ? {blush} : {})});
const expressoes = {
  neutral: e('open', 'default', 'off'), happy: e('happy', 'smile', 'on'), joyful: e('happy', 'open', 'on'), excited: e('open', 'open'),
  love: e('happy', 'smile', 'on'), inlove: e('heart', 'open', 'on'), unimpressed: e('half', 'default'),
  playful: {'eye-l': 'open', 'eye-r': 'happy', mouth: 'tongue'}, wink: {'eye-l': 'open', 'eye-r': 'happy', mouth: 'smile'},
  determined: e('angry', 'default'), sad: e('sad', 'frown'), surprised: e('surprised', 'o'), singing: e('open', 'o'),
  dizzy: e('dizzy', 'grin'), sleepy: e('closed', 'default'), proud: e('happy', 'grin', 'on'),
};
const bia = {
  id: 'bia', name: 'Milton', svg, clips: library, expressions: expressoes,
  params: {
    lookX: {min: -1.5, max: 1.5, drives: [{bone: 'head', channel: 'yaw', k: 20}, {bone: 'body', channel: 'yaw', k: 4},
      {bone: 'pupil-l', channel: 'x', k: 5}, {bone: 'pupil-r', channel: 'x', k: 5}]},
    lookY: {min: -1.5, max: 1.5, drives: [{bone: 'head', channel: 'pitch', k: 12}, {bone: 'pupil-l', channel: 'y', k: 4}, {bone: 'pupil-r', channel: 'y', k: 4}]},
    blink: {min: 0, max: 1, drives: [{bone: 'eye-l', channel: 'sy', k: -0.92}, {bone: 'eye-r', channel: 'sy', k: -0.92}]},
    breathe: {drives: [{bone: 'body', channel: 'sy', k: 0.014}, {bone: 'body', channel: 'sx', k: 0.006}, {bone: 'head', channel: 'y', k: -1.2},
      {bone: 'wing-l', channel: 'rot', k: 3}, {bone: 'wing-r', channel: 'rot', k: -3}]},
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
  effectParams: {tears: {eyeX: 44, eyeY: 24, size: 0.95}},
  anchors: {head: {bone: 'head', offset: [0, -80]}, mouth: {bone: 'nose', offset: [0, 4]}, feet: {bone: 'root'}},
  idle: {clip: 'idle', blinkEvery: 3.2, fidgetEvery: 5.5, fidgets: ['fidget-look-around', 'fidget-ear-twitch', 'fidget-hop', 'fidget-wing-stretch']},
};

export default bia;
