import '../styles/tokens.css';
import '../styles/abertura.css';
import '../styles/campus.css';
import '../styles/clima.css';
import '../styles/chat.css';
import '../styles/config.css';
// Barra de abas e telas do app (Figma "Milton · Design System").
import '../app/main.tsx';
import {motorMapa} from '../shared/motor-mapa.ts';
import {montarPet, petAtual} from '../pets/mascote.ts';

/* Carregamento com o Milton 3D andando no mini-campus (28/11); frases mudando enquanto o mapa monta. */
{
  const lugar = document.getElementById('ab-milton');
  // Com pet escolhido (pacotinho), é ele que dança enquanto o mapa monta.
  if (lugar && petAtual()) {
    lugar.querySelector('img')?.remove();
    montarPet(lugar, {humor: 'trabalhando', interativo: false});
  } else if (lugar) {
    // Rive (2.5D) se o arquivo existir; senão o 3D andando no mini-campus.
    void import('../shared/milton-rive.ts').then((x) => x.temMiltonRive())
      .then((sim) => (sim ? import('../milton3d/rive.ts').then((m) => m.montarMiltonRive(lugar, {humor: 'feliz', corpo: true})) : null))
      .catch(() => null)
      .then((rive) => {
        if (rive) { lugar.querySelector('img')?.remove(); rive.gesto('andar'); return; }
        void import('../milton3d/wobnimo.ts').then(({montarMiltonWobnimo}) => {
          if (!document.getElementById('abertura')) return;
          if (montarMiltonWobnimo(lugar, {humor: 'trabalhando', interativo: false})) lugar.querySelector('img')?.remove();
        });
      });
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
