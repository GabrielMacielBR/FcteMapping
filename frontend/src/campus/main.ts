import '../styles/tokens.css';
import '../styles/abertura.css';
import '../styles/campus.css';
import '../styles/clima.css';
import '../styles/chat.css';
import '../styles/config.css';
// Barra de abas e telas do app (Figma "Milton · Design System").
import '../app/main.tsx';
import {motorMapa} from '../shared/motor-mapa.ts';
import {montarPet} from '../pets/mascote.ts';
import {preencherGuia} from '../pets/guia.ts';

preencherGuia();

/* Carregamento: o pet (pets/mascote.ts) dançando; frases mudando enquanto o mapa monta. */
{
  const lugar = document.getElementById('ab-milton');
  // O pet (ou o Milton, na primeira visita) dança enquanto o mapa monta; o robô antigo saiu.
  if (lugar) {
    lugar.querySelector('img')?.remove();
    montarPet(lugar, {humor: 'trabalhando', interativo: false});
  }
  const frases = ['Arrumando os prédios…', 'Plantando as árvores…', 'Acendendo os postes…', 'Varrendo as calçadas…', 'Conferindo o cardápio do RU…'];
  let i = 0;
  const t = setInterval(() => {
    const el = document.getElementById('abertura-texto');
    if (!el || !document.getElementById('abertura')) { clearInterval(t); return; }
    if (/Não consegui/.test(el.textContent || '')) return;
    el.textContent = frases[i++ % frases.length];
    // cada frase entra deslizando (abertura.css: .ab-texto.troca)
    el.classList.remove('troca'); void el.offsetWidth; el.classList.add('troca');
  }, 1400);
}

const parametros = new URLSearchParams(location.search);
const perguntaDireta = parametros.has('pergunta');
let mapaSolicitado = false;
function abrirMapa3D() { return import('../mapa3d/main.ts'); }
function abrirMapa2D() { return import('./campus.ts'); }

function iniciarMapaVisivel() {
  // O chat também consulta o mapa para localizar salas e calcular rotas.
  const usaMapa = !document.body.hasAttribute('data-mapa-encoberto')
    || document.body.dataset.aba === 'milton' || perguntaDireta;
  if (mapaSolicitado || !usaMapa) return;
  mapaSolicitado = true;
  // Cada motor num import próprio: num `if/else` de uma linha o build juntava as duas chamadas
  // e o pré-carregamento baixava o MapLibre (700 KB) mesmo com o mapa em Three.js.
  void (motorMapa === 'three' ? abrirMapa3D() : abrirMapa2D());

  const agendar = window.requestIdleCallback || ((f: () => void) => setTimeout(f, 1000));
  agendar(() => {
    void import('./ru_cartao.ts');
    void import('./config.ts');
    void import('./chat.tsx');
  }, {timeout: 2500});
}
addEventListener('mapa-visibilidade', iniciarMapaVisivel);

if (perguntaDireta) void import('./chat.tsx');

const abrirChatUrgente = () => { void import('./chat.tsx').then(() => window.milton?.abrir()); };
document.getElementById('abrir-assistente')?.addEventListener('click', abrirChatUrgente, {once: true});
document.getElementById('abrir-assistente-2')?.addEventListener('click', abrirChatUrgente, {once: true});
document.getElementById('config')?.addEventListener('click', () => {
  if (!window.configFcte) void import('./config.ts').then(() => window.configFcte?.abrir());
}, {once: true});
