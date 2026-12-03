import {elipse, caminho, osso, camada, slot, olho, boca, bochechas, personagem} from './kit.js';

/* Tami, o tamanduá-bandeira: bolha cinza-terra, focinho comprido em tubo apontando para baixo (a
   assinatura), a faixa preta com borda branca no ombro, o rabo de bandeira peludo atrás e
   bracinhos claros com garrinhas. */
const C = {pelo: '#8f7d68', peloEsc: '#6f5f4e', claro: '#cdbfa8', faixa: '#2b2420', borda: '#f1ebdf', rabo: '#5b4c3f', raboPonta: '#7a6a58', unha: '#3a302a'};

const focinho = osso('nose', 'data-om-pivot="0 -112" data-om-z="104" data-om-surface="feature" data-om-feature-min="0.7"',
  // tubo comprido descendo do rosto, mais claro, com a pontinha escura e a boca miudinha
  caminho('M -16 -128 C -16 -112 -14 -92 -12 -70 C -11 -58 11 -58 12 -70 C 14 -92 16 -112 16 -128 C 8 -132 -8 -132 -16 -128 Z', C.claro) +
  elipse(0, -64, 11, 7, C.faixa) + elipse(-3, -66, 3.5, 2, '#6a5a52', 'opacity=".9"') +
  boca(-56, {cor: C.faixa, escala: 0.55}));

function orelha(lado) {
  const x = lado * 60, l = lado < 0 ? 'l' : 'r';
  return osso(`ear-${l}`, `data-om-pivot="${x} -200" data-om-z="-24" data-om-surface="flat" data-om-normal="${lado * 30} 0" data-om-spring="120 9" data-om-tip="${x + lado * 6} -218" data-om-spring-limit="-20 20"`,
    elipse(x + lado * 4, -208, 13, 12, C.peloEsc) + elipse(x + lado * 4, -207, 7, 6.5, C.claro));
}
function braco(lado) {
  const x = lado * 92, l = lado < 0 ? 'l' : 'r';
  return osso(`wing-${l}`, `data-om-pivot="${x} -100" data-om-z="-14" data-om-surface="flat" data-om-normal="${lado * 45} 0" data-om-spring="90 9" data-om-tip="${x + lado * 6} -48"`,
    slot(`wing-${l}`, {spread: caminho(`M ${x} -106 C ${x + lado * 16} -106 ${x + lado * 24} -90 ${x + lado * 24} -72 C ${x + lado * 24} -54 ${x + lado * 16} -44 ${x + lado * 4} -44 C ${x - lado * 8} -44 ${x - lado * 14} -56 ${x - lado * 14} -74 C ${x - lado * 14} -92 ${x - lado * 10} -106 ${x} -106 Z`, C.claro) +
      // duas garrinhas curvas
      caminho(`M ${x + lado * 2} -46 C ${x + lado * 2} -38 ${x - lado * 2} -34 ${x - lado * 6} -34 C ${x - lado * 4} -38 ${x - lado * 4} -42 ${x - lado * 4} -46 Z`, C.unha) +
      caminho(`M ${x + lado * 12} -48 C ${x + lado * 13} -40 ${x + lado * 10} -36 ${x + lado * 6} -35 C ${x + lado * 7} -39 ${x + lado * 6} -44 ${x + lado * 6} -47 Z`, C.unha)}));
}
const pe = (lado) => osso(lado < 0 ? 'foot-l' : 'foot-r', `data-om-pivot="${lado * 40} -16" data-om-z="-6"`, elipse(lado * 42, -11, 25, 12, C.peloEsc));
/* o rabo de bandeira: um leque peludo atrás, saindo para a direita da tela */
const rabo = osso('tail', 'data-om-pivot="40 -60" data-om-z="-80" data-om-surface="flat" data-om-spring="80 7" data-om-tip="130 -170" data-om-spring-limit="-18 18"',
  caminho('M 40 -50 C 60 -80 92 -140 118 -196 C 128 -214 146 -214 148 -196 C 150 -176 140 -140 124 -104 C 108 -70 80 -44 52 -36 Z', C.rabo) +
  caminho('M 118 -192 C 126 -206 140 -206 142 -194 C 143 -180 136 -160 126 -140 C 126 -160 122 -178 118 -192 Z', C.raboPonta));

const cabeca = osso('head', 'data-om-pivot="0 -132" data-om-z="0" data-om-sort-z="53"',
  orelha(-1) + orelha(1) + bochechas(66, -128) +
  olho(-1, {x: 42, y: -158, rx: 20, ry: 25, tampa: C.pelo}) + olho(1, {x: 42, y: -158, rx: 20, ry: 25, tampa: C.pelo}) + focinho);

const corpo = osso('body', 'data-om-pivot="0 -60"',
  osso('body-back', 'data-om-pivot="0 -150" data-om-z="-60" data-om-surface="back"', elipse(0, -150, 70, 60, C.peloEsc)) +
  rabo + braco(-1) + braco(1) + pe(-1) + pe(1) +
  caminho('M 0 -222 C 68 -222 112 -186 112 -124 C 112 -60 68 -18 0 -18 C -68 -18 -112 -60 -112 -124 C -112 -186 -68 -222 0 -222 Z', C.pelo) +
  // a faixa do tamanduá-bandeira: preta com borda branca, descendo dos ombros pelas laterais
  camada(4, [-1, 1].map((s) =>
    // borda branca por cima e a faixa preta por baixo, subindo do peito em diagonal até o ombro
    caminho(`M ${s * 30} -40 C ${s * 48} -84 ${s * 74} -122 ${s * 98} -158 L ${s * 106} -142 C ${s * 84} -110 ${s * 60} -74 ${s * 44} -32 Z`, C.borda) +
    caminho(`M ${s * 42} -34 C ${s * 58} -76 ${s * 82} -112 ${s * 105} -144 L ${s * 110} -116 C ${s * 92} -92 ${s * 72} -62 ${s * 60} -26 Z`, C.faixa)).join('')) +
  osso('belly', 'data-om-pivot="0 -50" data-om-z="52" data-om-surface="face" data-om-normal="0 20"',
    caminho('M 0 -74 C 28 -74 46 -62 46 -46 C 46 -28 28 -18 0 -18 C -28 -18 -46 -28 -46 -46 C -46 -62 -28 -74 0 -74 Z', C.claro)) +
  cabeca);

const tami = personagem({id: 'tami', nome: 'Tadeu, o tamanduá-bandeira', corpo, viewBox: '-160 -290 320 300', sombra: 92, tears: {eyeX: 42, eyeY: 26, size: 0.9},
  anchors: {head: {bone: 'head', offset: [0, -90]}, mouth: {bone: 'nose', offset: [0, 60]}, feet: {bone: 'root'}}});
export default tami;
