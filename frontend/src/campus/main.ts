import '../styles/tokens.css';
import '../styles/abertura.css';
import '../styles/campus.css';
import '../styles/clima.css';
import '../styles/chat.css';
import '../styles/config.css';
// Barra de abas e telas do app (Figma "Milton · Design System").
import '../app/main.tsx';
import {motorMapa} from '../shared/motor-mapa.ts';
import {MODO_LEVE} from '../shared/modo.ts';

/* Carregamento com o Milton 3D andando no mini-campus (28/11); frases mudando enquanto o mapa monta. */
{
  const lugar = document.getElementById('ab-milton');
  if (lugar && !MODO_LEVE) void import('../milton3d/palco.ts').then(({montarMilton3D}) => {
    if (document.getElementById('abertura')) montarMilton3D(lugar, {humor: 'feliz', planeta: true});
  });
  const frases = ['Arrumando os prédios…', 'Plantando as árvores…', 'Acendendo os postes…', 'Varrendo as calçadas…', 'Conferindo o cardápio do RU…'];
  let i = 0;
  const t = setInterval(() => {
    const el = document.getElementById('abertura-texto');
    if (!el || !document.getElementById('abertura')) { clearInterval(t); return; }
    if (!/Não consegui/.test(el.textContent || '')) el.textContent = frases[i++ % frases.length];
  }, 1400);
}

const parametros = new URLSearchParams(location.search);
const perguntaDireta = parametros.has('pergunta');
let mapaSolicitado = false;

function iniciarMapaVisivel() {
  // O chat também consulta o mapa para localizar salas e calcular rotas.
  const usaMapa = !document.body.hasAttribute('data-mapa-encoberto')
    || document.body.dataset.aba === 'milton' || perguntaDireta;
  if (mapaSolicitado || !usaMapa) return;
  mapaSolicitado = true;
  if (motorMapa === 'three') void import('../mapa3d/main.ts');
  else void import('./campus.ts');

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
