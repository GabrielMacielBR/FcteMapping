// Mesma ordem das folhas de estilo de antes: MapLibre primeiro, as regras do app por cima.
import '../shared/maplibre.ts';
import '../styles/tokens.css';
import '../styles/abertura.css';
import '../styles/campus.css';
import '../styles/clima.css';
import '../styles/chat.css';
import '../styles/config.css';
// Barra de abas e telas do app (Figma "Milton · Design System").
import '../app/main.tsx';

// Motor do mapa: MapLibre (padrão) ou o novo em Three.js, em migração (?motor=three).
const MOTOR_THREE = new URLSearchParams(location.search).get('motor') === 'three';
if (MOTOR_THREE) import('../mapa3d/main.ts');
else import('./campus.ts');

// Carrega os módulos auxiliares em idle/segundo plano para liberar banda e CPU para o mapa
const carregarAuxiliares = () => {
  import('./ru_cartao.ts');
  import('./config.ts');
  import('./chat.tsx');
};

if (new URLSearchParams(location.search).has('pergunta')) {
  import('./chat.tsx');
  import('./ru_cartao.ts');
  import('./config.ts');
} else {
  const agendar = window.requestIdleCallback || ((f: () => void) => setTimeout(f, 1000));
  agendar(carregarAuxiliares, {timeout: 2500});

  const abrirChatUrgente = () => { import('./chat.tsx').then(() => window.milton?.abrir()); };
  document.getElementById('abrir-assistente')?.addEventListener('click', abrirChatUrgente, {once: true});
  document.getElementById('abrir-assistente-2')?.addEventListener('click', abrirChatUrgente, {once: true});
  document.getElementById('config')?.addEventListener('click', () => { import('./config.ts'); }, {once: true});
}
