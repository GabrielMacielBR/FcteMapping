import {elipse, caminho, osso, camada, slot, olho, boca, bochechas, personagem} from './kit.js';

/* Guará, o lobo-guará do Cerrado: bolha laranja, orelhonas em pé (a assinatura), focinho comprido
   com a ponta preta, meias pretas nas patas, pescoço claro e a crina preta nas costas. */
const C = {pelo: '#d9692b', peloEsc: '#b8521d', claro: '#f6dcb8', preto: '#2a1d18', orelhaDentro: '#fbe3c4', focinho: '#f1c79a'};

function orelha(lado) {
  const x = lado * 46, l = lado < 0 ? 'l' : 'r';
  // orelha grande e pontuda, inclinada para fora, com o miolo claro
  return osso(`ear-${l}`, `data-om-pivot="${x} -200" data-om-z="-10" data-om-surface="flat" data-om-normal="${lado * 25} 0" data-om-spring="120 9" data-om-tip="${x + lado * 22} -268" data-om-spring-limit="-20 20"`,
    caminho(`M ${x - lado * 22} -196 C ${x - lado * 14} -232 ${x + lado * 4} -262 ${x + lado * 24} -276 C ${x + lado * 34} -250 ${x + lado * 34} -218 ${x + lado * 26} -190 Z`, C.pelo) +
    caminho(`M ${x - lado * 10} -200 C ${x - lado * 4} -226 ${x + lado * 8} -248 ${x + lado * 21} -258 C ${x + lado * 26} -238 ${x + lado * 24} -216 ${x + lado * 18} -198 Z`, C.orelhaDentro));
}
function pata(lado) {
  const x = lado * 92, l = lado < 0 ? 'l' : 'r';
  return osso(`wing-${l}`, `data-om-pivot="${x} -96" data-om-z="-14" data-om-surface="flat" data-om-normal="${lado * 45} 0" data-om-spring="90 9" data-om-tip="${x + lado * 6} -46"`,
    slot(`wing-${l}`, {spread: caminho(`M ${x - lado * 10} -104 C ${x + lado * 10} -106 ${x + lado * 20} -92 ${x + lado * 20} -72 C ${x + lado * 20} -54 ${x + lado * 14} -42 ${x + lado * 4} -42 C ${x - lado * 8} -42 ${x - lado * 14} -52 ${x - lado * 14} -70 C ${x - lado * 14} -88 ${x - lado * 16} -102 ${x - lado * 10} -104 Z`, C.preto)}));
}
/* meias pretas: pernas compridas saindo debaixo da bolha */
const pe = (lado) => osso(lado < 0 ? 'foot-l' : 'foot-r', `data-om-pivot="${lado * 34} -24" data-om-z="-6"`,
  caminho(`M ${lado * 20} -40 L ${lado * 48} -40 C ${lado * 50} -24 ${lado * 54} -10 ${lado * 54} -6 C ${lado * 54} 0 ${lado * 46} 0 ${lado * 36} 0 C ${lado * 24} 0 ${lado * 16} -2 ${lado * 16} -8 C ${lado * 16} -16 ${lado * 18} -28 ${lado * 20} -40 Z`, C.preto));

const focinho = osso('nose', 'data-om-pivot="0 -106" data-om-z="100" data-om-surface="feature" data-om-feature-min="0.6"',
  // focinho comprido e afilado, claro, com o nariz preto na ponta
  caminho('M 0 -128 C 26 -128 40 -118 40 -104 C 40 -88 22 -78 0 -78 C -22 -78 -40 -88 -40 -104 C -40 -118 -26 -128 0 -128 Z', C.focinho) +
  caminho('M 0 -122 C 11 -122 17 -118 17 -112 C 17 -105 9 -101 0 -101 C -9 -101 -17 -105 -17 -112 C -17 -118 -11 -122 0 -122 Z', C.preto) +
  elipse(-5, -116, 5, 2.6, '#6a5a52', 'opacity=".8"') + boca(-92, {cor: C.preto}));

const cabeca = osso('head', 'data-om-pivot="0 -128" data-om-z="0" data-om-sort-z="53"',
  orelha(-1) + orelha(1) + bochechas(72, -112) +
  olho(-1, {x: 44, y: -150, rx: 21, ry: 26, tampa: C.pelo}) + olho(1, {x: 44, y: -150, rx: 21, ry: 26, tampa: C.pelo}) + focinho);

const corpo = osso('body', 'data-om-pivot="0 -66"',
  // de costas: a crina preta descendo pelo dorso
  osso('body-back', 'data-om-pivot="0 -150" data-om-z="-60" data-om-surface="back"',
    caminho('M 0 -224 C 22 -224 30 -200 26 -170 C 22 -140 12 -120 0 -112 C -12 -120 -22 -140 -26 -170 C -30 -200 -22 -224 0 -224 Z', C.preto)) +
  pata(-1) + pata(1) + pe(-1) + pe(1) +
  // a bolha: um pouco mais alta e estreita que a da Capi (bicho de pernas compridas)
  caminho('M 0 -224 C 64 -224 104 -184 104 -126 C 104 -70 64 -32 0 -32 C -64 -32 -104 -70 -104 -126 C -104 -184 -64 -224 0 -224 Z', C.pelo) +
  // a crina aparecendo atrás da cabeça e uma sombra de pelo nas laterais
  camada(-2, caminho('M -20 -222 C -12 -232 12 -232 20 -222 C 10 -226 -10 -226 -20 -222 Z', C.preto)) +
  osso('belly', 'data-om-pivot="0 -60" data-om-z="52" data-om-surface="face" data-om-normal="0 20"',
    caminho('M 0 -92 C 26 -92 44 -78 44 -62 C 44 -44 26 -32 0 -32 C -26 -32 -44 -44 -44 -62 C -44 -78 -26 -92 0 -92 Z', C.claro)) +
  cabeca);

const guara = personagem({id: 'guara', nome: 'Lobato, o lobo-guará', corpo, sombra: 80, tears: {eyeX: 44, eyeY: 22, size: 0.9},
  anchors: {head: {bone: 'head', offset: [0, -110]}, mouth: {bone: 'nose', offset: [0, 18]}, feet: {bone: 'root'}}});
export default guara;
