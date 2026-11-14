/* Assistente do campus, em painel sobre o mapa 3D (página inicial).
   Manda a pergunta ao orquestrador (/api/chat) e mostra cada parte da resposta com o selo
   do sistema que respondeu (Grupo 09: serviços/infraestrutura e mapa; Grupo 04: RUmo).
   "Ver no mapa" troca só o # da URL: o campus.js abre o prédio e a sala sem recarregar.
   Tudo que vem do servidor entra no DOM como texto (nunca innerHTML). */

import {miltonSvg, montarMilton} from './milton.js';

const $ = (id) => document.getElementById(id);
const CHAVE = 'campus-fcte-chat-v1';
const MAX_TURNOS = 30;
const LARGO = matchMedia('(min-width:900px)');

const painel = $('assistente');
const corpo = $('as-corpo');
const conversa = $('conversa');
const form = $('form');
const caixa = $('mensagem');
const enviar = $('enviar');
let turnos = [];   // [{pergunta, resposta}] — resposta é o JSON de /api/chat (ou {erro})
let ocupado = false;
let estadoCarregado = false;

/* ---------- utilidades ---------- */

function el(tag, attrs = {}, ...filhos) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else node.setAttribute(k, v === true ? '' : v);
  }
  for (const f of filhos.flat()) if (f !== null && f !== undefined) node.append(f);
  return node;
}

/* Só links do próprio app ("/#ued/T-004", "/planta?...") ou http(s) externos. */
function urlSegura(url) {
  if (typeof url !== 'string' || !url) return null;
  if (url.startsWith('/') && !url.startsWith('//')) return url;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch { return null; }
}

function link(url, texto, cls) {
  const seguro = urlSegura(url);
  if (!seguro) return el('span', {class: cls, text: texto});
  const externo = !seguro.startsWith('/');
  return el('a', {class: cls, href: seguro, text: texto,
    target: externo ? '_blank' : null, rel: externo ? 'noopener noreferrer' : null});
}

function salvar() {
  try { sessionStorage.setItem(CHAVE, JSON.stringify(turnos.slice(-MAX_TURNOS))); } catch { /* modo privado */ }
}

function carregar() {
  try { return JSON.parse(sessionStorage.getItem(CHAVE) || '[]'); } catch { return []; }
}

/* ---------- texto com **negrito**, listas "- " e citações [n] ---------- */

function inline(texto, fontes) {
  const nos = [];
  const re = /\*\*(.+?)\*\*|\[(\d{1,2})\]/g;
  let ultimo = 0, m;
  while ((m = re.exec(texto))) {
    if (m.index > ultimo) nos.push(texto.slice(ultimo, m.index));
    if (m[1] !== undefined) nos.push(el('strong', {text: m[1]}));
    else {
      const fonte = fontes.find((f) => Number(f.n) === Number(m[2]));
      if (fonte) {
        const cita = link(fonte.url, m[2], 'as-cita');
        cita.title = [fonte.titulo, fonte.pagina ? `p. ${fonte.pagina}` : ''].filter(Boolean).join(' · ');
        cita.setAttribute('aria-label', `Fonte ${m[2]}: ${cita.title}`);
        nos.push(cita);
      } else nos.push(m[0]);
    }
    ultimo = re.lastIndex;
  }
  if (ultimo < texto.length) nos.push(texto.slice(ultimo));
  return nos;
}

function blocos(texto, fontes) {
  const frag = document.createDocumentFragment();
  let lista = null;
  for (const linha of String(texto || '').split('\n')) {
    const item = linha.match(/^\s*[-•*]\s+(.*)$/);
    if (item) {
      if (!lista) { lista = el('ul'); frag.append(lista); }
      lista.append(el('li', {}, inline(item[1].replace(/^#+\s*/, ''), fontes)));
    } else if (linha.trim()) {
      lista = null;
      frag.append(el('p', {}, inline(linha.replace(/^#+\s*/, ''), fontes)));
    } else lista = null;
  }
  return frag;
}

/* ---------- desenho das mensagens ---------- */

// Rostinho do Milton nos balões: um SVG parado, desenhado uma vez e copiado.
let rostinho = null;
function avatarBalao() {
  const s = el('span', {class: 'as-av', 'aria-hidden': 'true'});
  if (rostinho === null) rostinho = miltonSvg(64);
  s.innerHTML = rostinho;   // SVG gerado aqui mesmo (open-bot-avatar), nunca dado do servidor
  return s;
}

function msgUsuario(texto) {
  return el('div', {class: 'as-msg usuario'}, el('div', {class: 'as-bolha', text: texto}));
}

function parte(p) {
  const fontes = Array.isArray(p.fontes) ? p.fontes : [];
  const classes = ['as-parte', p.grupo];
  if (p.indisponivel) classes.push('fora');
  else if (!p.encontrou_base) classes.push('sem-base');
  const sub = p.grupo === 'grupo09' ? 'Grupo 09' : p.grupo === 'grupo04' ? 'Grupo 04' : '';
  const card = el('article', {class: classes.join(' ')},
    el('div', {class: 'as-cab'}, el('span', {class: 'as-selo', text: p.rotulo || 'Assistente'}),
      sub ? el('span', {class: 'as-sub', text: sub}) : null),
    el('div', {class: 'as-texto'}, blocos(p.resposta, fontes)));
  if (Array.isArray(p.alertas) && p.alertas.length) {
    card.append(el('p', {class: 'as-alerta',
      text: `Confira na fonte: ${p.alertas.join(', ')} não aparece${p.alertas.length > 1 ? 'm' : ''} nos trechos usados.`}));
  }
  if (Array.isArray(p.acoes) && p.acoes.length) {
    card.append(el('div', {class: 'as-acoes'},
      p.acoes.map((a, i) => link(a.url, a.rotulo, i === 0 ? 'u-btn u-btn--principal' : 'u-btn'))));
  }
  if (fontes.length) {
    card.append(el('details', {class: 'as-fontes'},
      el('summary', {text: `Fontes (${fontes.length})`}),
      el('ol', {}, fontes.map((f) => {
        const extra = [f.orgao, f.pagina ? `p. ${f.pagina}` : '', f.secao,
          f.versao ? `versão ${f.versao}` : '', f.chunk_id].filter(Boolean).join(' · ');
        const item = el('li', {value: f.n}, link(f.url, f.titulo || f.doc_id || 'Fonte'), extra ? ` · ${extra}` : '');
        if (typeof f.trecho === 'string' && f.trecho) item.append(el('details', {},
          el('summary', {text: 'Trecho utilizado'}), el('p', {text: f.trecho})));
        return item;
      }))));
  }
  if (p.request_id || p.base_version) card.append(el('details', {class: 'as-fontes'},
    el('summary', {text: 'Registro da consulta'}), el('p', {text: [
      p.request_id ? `Execução: ${p.request_id}` : '', p.base_version ? `Base: ${p.base_version}` : '',
      p.modelo ? `Modelo: ${p.modelo}` : '', p.backend ? `Modo: ${p.backend}` : '',
    ].filter(Boolean).join(' · ')})));
  return card;
}

function msgResposta(resposta) {
  const respostas = el('div', {class: 'as-respostas'});
  if (resposta.erro) {
    const erro = el('p', {class: 'as-erro'}, resposta.erro);
    if (resposta.offline) erro.append(' O mapa e a ', el('a', {href: '/coleta', text: 'coleta'}), ' continuam funcionando sem internet.');
    respostas.append(erro);
  } else {
    for (const p of resposta.partes || []) respostas.append(parte(p));
  }
  return el('div', {class: 'as-msg bot'}, avatarBalao(), respostas);
}

function pensando() {
  return el('div', {class: 'as-msg bot', id: 'pensando'}, avatarBalao(),
    el('div', {class: 'as-pensando'},
      el('span', {class: 'as-pontos', 'aria-hidden': 'true'}, el('i'), el('i'), el('i')),
      el('span', {id: 'pensando-texto', text: 'Deixa eu ver…'})));
}

function rolarFim() {
  requestAnimationFrame(() => corpo.scrollTo({top: corpo.scrollHeight, behavior: 'smooth'}));
}

function atualizarTopo() {
  $('boas-vindas').hidden = turnos.length > 0;
  $('nova').hidden = turnos.length === 0;
}

/* ---------- abrir e fechar ---------- */

const botoesAbrir = [$('abrir-assistente'), $('abrir-assistente-2')].filter(Boolean);

/* ---------- Milton animado (botão, cartão e topo da conversa) ---------- */
const miltons = {};
async function animar(id, opcoes) {
  if (miltons[id] || !$(id)) return miltons[id];
  miltons[id] = montarMilton($(id), opcoes);
  return miltons[id];
}
function humor(h, ms) {
  for (const m of Object.values(miltons)) m?.then?.((x) => x.humor(h, ms));
  const st = $('as-status');
  if (st) st.textContent = h === 'thinking' ? 'pensando…' : 'Seu guia no campus';
}
// O botão aparece com a página; o cartão do painel quando houver tempo livre.
animar('milton-fab', {profundidade: 8});
(window.requestIdleCallback || ((f) => setTimeout(f, 1200)))(() => animar('milton-cartao', {profundidade: 6}));

// Balão de boas-vindas só nas primeiras visitas; some sozinho.
(() => {
  const balao = $('milton-balao');
  if (!balao) return;
  let vezes = 0;
  try { vezes = Number(localStorage.getItem('milton-oi') || 0); localStorage.setItem('milton-oi', String(vezes + 1)); } catch { /* ok */ }
  if (vezes >= 3 || new URLSearchParams(location.search).get('pergunta')) return;
  balao.hidden = false;
  balao.addEventListener('click', () => { balao.hidden = true; abrir(); });
  setTimeout(() => { balao.hidden = true; }, 10000);
})();

function abrir({focar = true} = {}) {
  painel.hidden = false;
  animar('milton-topo', {profundidade: 6});
  if ($('milton-balao')) $('milton-balao').hidden = true;
  document.body.classList.add('assistente-aberto');
  for (const b of botoesAbrir) b.setAttribute('aria-expanded', 'true');
  if (!estadoCarregado) estado();
  rolarFim();
  if (focar) caixa.focus({preventScroll: true});
}

function fechar() {
  painel.hidden = true;
  document.body.classList.remove('assistente-aberto');
  for (const b of botoesAbrir) b.setAttribute('aria-expanded', 'false');
  $('abrir-assistente')?.focus({preventScroll: true});
}

for (const b of botoesAbrir) b.addEventListener('click', () => (painel.hidden ? abrir() : fechar()));
$('fechar-assistente').addEventListener('click', fechar);
painel.addEventListener('keydown', (e) => { if (e.key === 'Escape') fechar(); });

/* "Ver no mapa" e citações do mapa: só trocam o #, o campus.js move a câmera.
   No celular o painel cobre o mapa, então ele fecha; no computador fica aberto ao lado. */
painel.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="/#"]');
  if (!a) return;
  e.preventDefault();
  const alvo = a.getAttribute('href').slice(1);
  if (location.hash === alvo) history.replaceState(null, '', location.pathname);  // força o hashchange
  location.hash = alvo;
  if (!LARGO.matches) fechar();
});

/* ---------- envio ---------- */

function historico() {
  const h = [];
  for (const t of turnos.slice(-5)) {
    h.push({papel: 'usuario', texto: t.pergunta.slice(0, 4000)});
    if (t.resposta && !t.resposta.erro) {
      h.push({papel: 'assistente', texto: (t.resposta.partes || []).map((p) => p.resposta).join('\n').slice(0, 4000)});
    }
  }
  return h;
}

async function perguntar(texto) {
  texto = texto.trim();
  if (!texto || ocupado) return;
  ocupado = true;
  enviar.disabled = true;
  const hist = historico();
  conversa.append(msgUsuario(texto));
  const espera = pensando();
  conversa.append(espera);
  $('boas-vindas').hidden = true;
  humor('thinking');
  rolarFim();
  // Modelos gratuitos às vezes demoram: avisa para não parecer travado.
  const aviso = setTimeout(() => {
    const t = $('pensando-texto');
    if (t) t.textContent = 'Só mais um pouquinho… tô procurando aqui.';
  }, 8000);

  let resposta;
  const controller = new AbortController();
  const limite = setTimeout(() => controller.abort(), 180000);
  try {
    const anterior = (turnos.at(-1)?.resposta?.partes || [])
      .find(p => p.grupo === 'grupo09' && p.dominio === 'servicos_infraestrutura' && p.encontrou_base &&
        typeof p.request_id === 'string' && /^[a-f0-9-]{36}$/i.test(p.request_id));
    const r = await fetch('/api/chat', {
      method: 'POST', credentials: 'same-origin', signal: controller.signal,
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({mensagem: texto, historico: hist,
        contexto: anterior ? {previous_request_id: anterior.request_id} : {}}),
    });
    const dados = await r.json().catch(() => ({}));
    if (r.ok && Array.isArray(dados.partes)) resposta = dados;
    else if (r.status === 429) resposta = {erro: dados.detail || 'Muitas perguntas seguidas. Espere alguns segundos.'};
    else if (dados.offline) resposta = {erro: 'Sem conexão com o servidor.', offline: true};
    else resposta = {erro: typeof dados.detail === 'string' ? dados.detail : 'Não consegui responder agora. Tente de novo.'};
  } catch {
    resposta = controller.signal.aborted ? {erro: 'A consulta demorou demais. Uma chamada iniciada pode ainda consumir cota; aguarde antes de repetir.'}
      : {erro: 'Sem conexão com o servidor.', offline: true};
  } finally {
    clearTimeout(aviso);
    clearTimeout(limite);
  }

  espera.remove();
  humor(resposta.erro ? 'idle' : 'happy', 2600);
  conversa.append(msgResposta(resposta));
  turnos.push({pergunta: texto, resposta});
  salvar();
  atualizarTopo();
  rolarFim();
  ocupado = false;
  enviar.disabled = !caixa.value.trim();
}

/* ---------- caixa de texto ---------- */

function ajustarAltura() {
  caixa.style.height = 'auto';
  caixa.style.height = `${Math.min(caixa.scrollHeight, 150)}px`;
  enviar.disabled = ocupado || !caixa.value.trim();
}

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const texto = caixa.value;
  caixa.value = '';
  ajustarAltura();
  perguntar(texto);
});

caixa.addEventListener('input', ajustarAltura);
caixa.addEventListener('focus', () => setTimeout(rolarFim, 250));
caixa.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    form.requestSubmit();
  }
});

for (const b of painel.querySelectorAll('.as-sugestoes button')) {
  b.addEventListener('click', () => perguntar(b.textContent));
}

$('nova').addEventListener('click', () => {
  turnos = [];
  salvar();
  conversa.replaceChildren();
  atualizarTopo();
  caixa.focus();
});

/* ---------- início ---------- */

async function estado() {
  try {
    const r = await fetch('/api/chat/estado', {credentials: 'same-origin'});
    if (!r.ok) return;
    const e = await r.json();
    estadoCarregado = true;
    // Só avisa quando falta algo (RU e disciplinas vêm do RUmo); sem jargão técnico.
    $('estado').textContent = e.rumo ? '' : 'Cardápio do RU e disciplinas fora do ar agora; o mapa responde normalmente.';
  } catch { /* offline: o rodapé fica vazio */ }
}

// Um Milton só na tela: com o cartão do painel à vista, o botão flutuante e o balão saem.
if ('IntersectionObserver' in window && $('abrir-assistente-2')) {
  new IntersectionObserver(([e]) => {
    const visivel = e.isIntersecting && e.intersectionRatio > 0.6;
    document.body.classList.toggle('milton-no-painel', visivel);
    if (visivel && $('milton-balao')) $('milton-balao').hidden = true;
  }, {threshold: [0, 0.6, 1]}).observe($('abrir-assistente-2'));
}

// Rostinho no balão de boas-vindas (escrito no HTML sem o SVG).
for (const av of document.querySelectorAll('.as-boas-vindas .as-av')) av.replaceWith(avatarBalao());

turnos = carregar();
for (const t of turnos) conversa.append(msgUsuario(t.pergunta), msgResposta(t.resposta || {erro: 'Resposta perdida.'}));
atualizarTopo();
ajustarAltura();
// Link "/?pergunta=..." (ex.: vindo do OpenClaw ou de um QR code) já abre o assistente com a pergunta.
// Busca do mapa e outros pontos do app falam com o Milton por aqui (AI first).
window.milton = {abrir, fechar, perguntar: (texto) => { abrir({focar: false}); perguntar(String(texto || '').slice(0, 1000)); }};
const inicial = new URLSearchParams(location.search).get('pergunta');
if (inicial) { abrir({focar: false}); perguntar(inicial.slice(0, 1000)); }
