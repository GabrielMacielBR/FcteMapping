import {elipse, caminho, osso, camada, slot, olho, boca, bochechas, personagem} from './kit.js';

/* Bolinha, o tatu-bola do Cerrado: bolha cor de areia com a carapaça em faixas (a assinatura), o
   escudinho na cabeça, orelhinhas, focinho curto e pontudo, rabinho em ponta e patinhas. */
const C = {casca: '#c99a5e', faixa: '#b0814a', faixaLuz: '#dcb27a', escudo: '#a87843', pele: '#f0cfa1', escuro: '#5a3d26', orelha: '#d9a876', focinho: '#e7bb85'};

/* faixas da carapaça: arcos de lado a lado, do alto até a cintura (o corpo continua dono da silhueta) */
const faixas = camada(2, [-176, -150, -124].map((y, i) =>
  caminho(`M ${-104 + i * 2} ${y + 10} C ${-70} ${y - 8} ${70} ${y - 8} ${104 - i * 2} ${y + 10} C ${70} ${y + 4} ${-70} ${y + 4} ${-104 + i * 2} ${y + 10} Z`, C.faixa) +
  caminho(`M ${-96 + i * 2} ${y + 3} C ${-60} ${y - 12} ${60} ${y - 12} ${96 - i * 2} ${y + 3} C ${60} ${y - 6} ${-60} ${y - 6} ${-96 + i * 2} ${y + 3} Z`, C.faixaLuz, 'opacity=".7"')).join(''));

const focinho = osso('nose', 'data-om-pivot="0 -88" data-om-z="92" data-om-surface="feature" data-om-feature-min="0.7"',
  caminho('M 0 -108 C 20 -108 30 -98 28 -86 C 26 -74 14 -66 0 -66 C -14 -66 -26 -74 -28 -86 C -30 -98 -20 -108 0 -108 Z', C.focinho) +
  elipse(0, -96, 9, 6, C.escuro) + elipse(-3, -98, 3, 1.8, '#9a7a5e', 'opacity=".9"') + boca(-80, {cor: C.escuro, escala: 0.8}));

function orelha(lado) {
  const x = lado * 52, l = lado < 0 ? 'l' : 'r';
  return osso(`ear-${l}`, `data-om-pivot="${x} -196" data-om-z="-10" data-om-surface="flat" data-om-normal="${lado * 25} 0" data-om-spring="120 9" data-om-tip="${x + lado * 10} -226" data-om-spring-limit="-22 22"`,
    caminho(`M ${x - lado * 12} -196 C ${x - lado * 10} -214 ${x + lado * 2} -230 ${x + lado * 14} -232 C ${x + lado * 20} -220 ${x + lado * 18} -204 ${x + lado * 12} -192 Z`, C.orelha) +
    caminho(`M ${x - lado * 4} -198 C ${x - lado * 2} -210 ${x + lado * 6} -222 ${x + lado * 12} -224 C ${x + lado * 14} -214 ${x + lado * 12} -204 ${x + lado * 8} -196 Z`, C.pele));
}
function pata(lado) {
  const x = lado * 96, l = lado < 0 ? 'l' : 'r';
  return osso(`wing-${l}`, `data-om-pivot="${x} -92" data-om-z="-14" data-om-surface="flat" data-om-normal="${lado * 45} 0" data-om-spring="90 9" data-om-tip="${x + lado * 6} -48"`,
    slot(`wing-${l}`, {spread: caminho(`M ${x} -98 C ${x + lado * 14} -98 ${x + lado * 20} -84 ${x + lado * 20} -68 C ${x + lado * 20} -54 ${x + lado * 14} -46 ${x + lado * 4} -46 C ${x - lado * 6} -46 ${x - lado * 12} -56 ${x - lado * 12} -70 C ${x - lado * 12} -86 ${x - lado * 8} -98 ${x} -98 Z`, C.pele) +
      elipse(x + lado * 4, -50, 9, 5, C.escuro)}));
}
const pe = (lado) => osso(lado < 0 ? 'foot-l' : 'foot-r', `data-om-pivot="${lado * 40} -16" data-om-z="-6"`, elipse(lado * 42, -11, 24, 11, C.escuro));
const rabo = osso('tail', 'data-om-pivot="0 -40" data-om-z="-86" data-om-surface="feature" data-om-spring="120 8" data-om-tip="0 -12"',
  caminho('M -12 -44 C -10 -30 -4 -16 0 -6 C 4 -16 10 -30 12 -44 Z', C.faixa));

const cabeca = osso('head', 'data-om-pivot="0 -125" data-om-z="0" data-om-sort-z="53"',
  orelha(-1) + orelha(1) + bochechas(70, -104) +
  // o escudinho da cabeça, entre as orelhas, acima dos olhos
  camada(-4, caminho('M -36 -200 C -24 -212 24 -212 36 -200 C 30 -184 -30 -184 -36 -200 Z', C.escudo)) +
  olho(-1, {x: 44, y: -140, rx: 21, ry: 26, tampa: C.casca}) + olho(1, {x: 44, y: -140, rx: 21, ry: 26, tampa: C.casca}) + focinho);

const corpo = osso('body', 'data-om-pivot="0 -60"',
  osso('body-back', 'data-om-pivot="0 -130" data-om-z="-60" data-om-surface="back"',
    [-190, -160, -130, -100, -70].map((y) => caminho(`M -90 ${y + 8} C -60 ${y - 10} 60 ${y - 10} 90 ${y + 8} C 60 ${y + 2} -60 ${y + 2} -90 ${y + 8} Z`, C.faixa)).join('')) +
  rabo + pata(-1) + pata(1) + pe(-1) + pe(1) +
  // a bolha do tatu-bola: bem redonda, quase uma bola
  caminho('M 0 -220 C 66 -220 112 -182 112 -120 C 112 -58 66 -18 0 -18 C -66 -18 -112 -58 -112 -120 C -112 -182 -66 -220 0 -220 Z', C.casca) +
  faixas +
  osso('belly', 'data-om-pivot="0 -48" data-om-z="52" data-om-surface="face" data-om-normal="0 20"',
    caminho('M 0 -70 C 30 -70 50 -58 50 -44 C 50 -28 30 -18 0 -18 C -30 -18 -50 -28 -50 -44 C -50 -58 -30 -70 0 -70 Z', C.pele)) +
  cabeca);

const bolinha = personagem({id: 'bolinha', nome: 'Bolinha, o tatu-bola', corpo, sombra: 90, tears: {eyeX: 44, eyeY: 15, size: 0.9},
  anchors: {head: {bone: 'head', offset: [0, -90]}, mouth: {bone: 'nose', offset: [0, 8]}, feet: {bone: 'root'}}});
export default bolinha;
