/* Chat do campus: manda a pergunta ao orquestrador (/api/chat) e mostra cada parte
   da resposta com o selo do sistema que respondeu e as fontes dele.
   Tudo que vem do servidor entra no DOM como texto (nunca innerHTML). */

const $ = (id) => document.getElementById(id);
const CHAVE = 'campus-fcte-chat-v1';
const MAX_TURNOS = 30;

const conversa = $('conversa');
const form = $('form');
const caixa = $('mensagem');
const enviar = $('enviar');
let turnos = [];   // [{pergunta, resposta}] — resposta é o JSON de /api/chat (ou {erro})
let ocupado = false;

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

/* Só links do próprio app ("/planta?...") ou http(s) externos. */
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
        const cita = link(fonte.url, m[2], 'ch-cita');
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
      lista.append(el('li', {}, inline(item[1].replace(/^##\s*/, ''), fontes)));
    } else if (linha.trim()) {
      lista = null;
      frag.append(el('p', {}, inline(linha.replace(/^#+\s*/, ''), fontes)));
    } else lista = null;
  }
  return frag;
}

/* ---------- desenho das mensagens ---------- */

function msgUsuario(texto) {
  return el('div', {class: 'ch-msg usuario'}, el('div', {class: 'ch-bolha', text: texto}));
}

function parte(p) {
  const fontes = Array.isArray(p.fontes) ? p.fontes : [];
  const classes = ['ch-parte', p.grupo];
  if (p.indisponivel) classes.push('fora');
  else if (!p.encontrou_base) classes.push('sem-base');
  const sub = p.grupo === 'grupo09' ? 'Grupo 09' : p.grupo === 'grupo04' ? 'Grupo 04' : '';
  const card = el('article', {class: classes.join(' ')},
    el('div', {class: 'ch-cab'}, el('span', {class: 'ch-selo', text: p.rotulo || 'Assistente'}),
      sub ? el('span', {class: 'ch-sub', text: sub}) : null),
    el('div', {class: 'ch-texto'}, blocos(p.resposta, fontes)));
  if (Array.isArray(p.alertas) && p.alertas.length) {
    card.append(el('p', {class: 'ch-alerta',
      text: `Confira na fonte: ${p.alertas.join(', ')} não aparece${p.alertas.length > 1 ? 'm' : ''} nos trechos usados.`}));
  }
  if (Array.isArray(p.acoes) && p.acoes.length) {
    card.append(el('div', {class: 'ch-acoes'}, p.acoes.map((a) => link(a.url, a.rotulo, 'ch-acao'))));
  }
  if (fontes.length) {
    card.append(el('details', {class: 'ch-fontes'},
      el('summary', {text: `Fontes (${fontes.length})`}),
      el('ol', {}, fontes.map((f) => el('li', {value: f.n},
        link(f.url, f.titulo || f.doc_id || 'Fonte'),
        [f.orgao, f.pagina ? `p. ${f.pagina}` : ''].filter(Boolean).length
          ? ` · ${[f.orgao, f.pagina ? `p. ${f.pagina}` : ''].filter(Boolean).join(' · ')}` : '')))));
  }
  return card;
}

function msgResposta(resposta) {
  const caixaMsg = el('div', {class: 'ch-msg bot'});
  if (resposta.erro) {
    const erro = el('p', {class: 'ch-erro'}, resposta.erro);
    if (resposta.offline) erro.append(' O ', el('a', {href: '/planta', text: 'mapa interno'}), ' abre sem internet.');
    caixaMsg.append(erro);
  } else {
    for (const p of resposta.partes || []) caixaMsg.append(parte(p));
  }
  return caixaMsg;
}

function pensando() {
  return el('div', {class: 'ch-msg bot', id: 'pensando'},
    el('div', {class: 'ch-pensando'},
      el('span', {class: 'ch-pontos', 'aria-hidden': 'true'}, el('i'), el('i'), el('i')),
      el('span', {id: 'pensando-texto', text: 'Consultando o mapa e o RUmo…'})));
}

function rolarFim() {
  requestAnimationFrame(() => window.scrollTo({top: document.body.scrollHeight, behavior: 'smooth'}));
}

function atualizarTopo() {
  $('boas-vindas').hidden = turnos.length > 0;
  $('nova').hidden = turnos.length === 0;
}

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
  atualizarTopo();
  $('boas-vindas').hidden = true;
  rolarFim();
  // O RUmo pode levar alguns segundos (LLM gratuito); avisa para não parecer travado.
  const aviso = setTimeout(() => {
    const t = $('pensando-texto');
    if (t) t.textContent = 'Ainda consultando… modelos gratuitos às vezes demoram um pouco.';
  }, 8000);

  let resposta;
  try {
    const r = await fetch('/api/chat', {
      method: 'POST', credentials: 'same-origin',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({mensagem: texto, historico: hist}),
    });
    const dados = await r.json().catch(() => ({}));
    if (r.ok && Array.isArray(dados.partes)) resposta = dados;
    else if (r.status === 429) resposta = {erro: dados.detail || 'Muitas perguntas seguidas. Espere alguns segundos.'};
    else if (dados.offline) resposta = {erro: 'Sem conexão com o servidor.', offline: true};
    else resposta = {erro: typeof dados.detail === 'string' ? dados.detail : 'Não consegui responder agora. Tente de novo.'};
  } catch {
    resposta = {erro: 'Sem conexão com o servidor.', offline: true};
  } finally {
    clearTimeout(aviso);
  }

  espera.remove();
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
  caixa.style.height = `${Math.min(caixa.scrollHeight, 160)}px`;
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
caixa.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    form.requestSubmit();
  }
});

for (const b of document.querySelectorAll('.ch-sugestoes button')) {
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
    const partes = [e.llm ? `Respostas redigidas por IA (${e.modelo})` : 'Sem IA ligada: respostas montadas direto dos dados',
      e.rumo ? 'RUmo conectado' : 'RUmo desligado'];
    $('estado').textContent = `${partes.join(' · ')}. Confira sempre as fontes.`;
  } catch { /* offline: o rodapé fica vazio */ }
}

turnos = carregar();
for (const t of turnos) conversa.append(msgUsuario(t.pergunta), msgResposta(t.resposta || {erro: 'Resposta perdida.'}));
atualizarTopo();
ajustarAltura();
estado();
if (turnos.length) rolarFim();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js', {scope: '/'}).catch(() => { /* o chat funciona sem offline */ });
}
