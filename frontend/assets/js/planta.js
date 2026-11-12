/* Mapa interno dos prédios: blocos 3D por andar, no estilo de mapa de shopping.
   Os dados vêm de /api/plantas/<prédio> (editáveis em /planta/editar).
   Cada ambiente tem um código fixo (ex.: T-012) que vai junto da coleta. */

import * as db from './db.js';
import {CENTRO_FGA, caixaDe, cantosFundo} from './geoplanta.js';

const predioId = new URLSearchParams(location.search).get('predio') || 'ued';
let PREDIO = '';

// Altura em metros: salas sobem como blocos, corredor e jardim ficam rentes ao piso.
const CATEGORIAS = {
  sala:        {nome: 'Salas', um: 'Sala',          cor: '#f2d39c', altura: 2.4},
  laboratorio: {nome: 'Laboratórios', um: 'Laboratório',   cor: '#a3c4ec', altura: 2.4},
  banheiro:    {nome: 'Banheiros', um: 'Banheiro',      cor: '#7ccdbd', altura: 2.4, icone: 'wc'},
  // Escada fica rente ao piso: os degraus sobem por cima dela (camada 'degraus').
  escada:      {nome: 'Escadas', um: 'Escada',        cor: '#f29a6c', altura: 0.2, icone: 'escada'},
  elevador:    {nome: 'Elevador', um: 'Elevador',       cor: '#e2706f', altura: 2.8, icone: 'elevador'},
  rampa:       {nome: 'Rampas', um: 'Rampa',            cor: '#f6c177', altura: 0.7, icone: 'rampa'},
  convivencia: {nome: 'Cantina e copa', um: 'Convivência', cor: '#f3a8bf', altura: 2.4, icone: 'cafe'},
  servico:     {nome: 'Apoio técnico', um: 'Apoio técnico',  cor: '#cbc3dc', altura: 2.4},
  circulacao:  {nome: 'Circulação', um: 'Circulação',     cor: '#fbf8f1', altura: 0.2},
  jardim:      {nome: 'Jardins', um: 'Jardim',        cor: '#a8d08d', altura: 0.45},
  patio:       {nome: 'Pátios', um: 'Pátio',         cor: '#e7dfcd', altura: 0.2},
  // Espaço fechado sem carimbo na planta: bloco cinza até alguém dar nome.
  outro:       {nome: 'A validar', um: 'Ambiente a validar', cor: '#d4d0c8', altura: 2.4},
};
const DISCRETOS = new Set(['circulacao', 'jardim', 'patio']);

const ICONES = {
  wc: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="7" cy="4.5" r="2"/><path d="M5 8h4l1 7H8.6l-.4 6H5.8l-.4-6H4z"/><circle cx="17" cy="4.5" r="2"/><path d="M15.2 8h3.6l2.2 8h-2.3l-.5 5h-2.4l-.5-5H13z"/></svg>',
  escada: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"><path d="M3 20h5v-5h5v-5h5V5h3"/></svg>',
  elevador: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 3l4 5H4zM8 21l-4-5h8z"/><rect x="14" y="4" width="7" height="16" rx="1.5" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
  rampa: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="4" r="1.8" fill="currentColor"/><path d="M10 7v6h5l3 5"/><path d="M14 17a5 5 0 11-6-6"/><path d="M3 21l18-6"/></svg>',
  entrada: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h5v16h-5"/><path d="M3 12h11M10 8l4 4-4 4"/></svg>',
  cafe: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 9h12v5a5 5 0 01-5 5H9a5 5 0 01-5-5z"/><path d="M16 11h2a2.5 2.5 0 010 5h-2.5M8 3v3M12 3v3"/></svg>',
};

const $ = (id) => document.getElementById(id);
const semAcento = (t) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

let mapa, dados, andares = [], andarAtual = 0, selecionado = null, podeEditar = false;
let marcadores = [];
// código do ambiente -> quantas coletas já existem (fila do celular + servidor)
let feitos = new Map();
// código do ambiente -> fotos [{url, fila}] e propostas
let fotos = new Map(), propostas = new Map(), urlsFila = [];
const visiveis = new Set(Object.keys(CATEGORIAS));

function ambientes() {
  return dados.features.filter((f) => f.properties.tipo === 'ambiente');
}

function nomeAndar(nivel) {
  return andares.find((a) => a.nivel === nivel)?.nome ?? `Andar ${nivel}`;
}

/* Cada ambiente é um bloco, como mapa de shopping, com a forma e a área da planta:
   o bloco vai até a face da parede, então o vão fino entre dois blocos é a própria parede.
   "Prédio" empilha os andares pelo piso a piso da planta (UED 4,10 m; UAC 3,85 m). */
// Piso a piso vem do mapa (níveis da planta); 4,10 m é o da UED.
let PE_DIREITO = 4.10;
const ESPESSURA_PISO = 0.12;
let predioInteiro = false;

// Desloca cada andar para a altura dele quando o prédio aparece inteiro.
function nivel(m) {
  return predioInteiro ? ['+', ['*', ['get', 'andar'], PE_DIREITO], m] : m;
}

function filtroAndar() {
  return predioInteiro ? ['has', 'andar'] : ['==', ['get', 'andar'], andarAtual];
}

function filtroAmbientes() {
  return ['all',
    ['==', ['get', 'tipo'], 'ambiente'],
    filtroAndar(),
    ['in', ['get', 'categoria'], ['literal', [...visiveis]]]];
}

function porCategoria(campo, padrao) {
  const expr = ['match', ['get', 'categoria']];
  for (const [cat, info] of Object.entries(CATEGORIAS)) expr.push(cat, info[campo]);
  expr.push(padrao);
  return expr;
}

function alturaBloco() {
  const sel = ['boolean', ['feature-state', 'sel'], false];
  return nivel(['+', ESPESSURA_PISO, porCategoria('altura', 1.6), ['case', sel, 0.8, 0]]);
}

// Elementos da planta além das salas: passagem das portas no nível do corredor (liga o
// bloco ao corredor sem recorte na sala) e degraus da escada.
const EXTRAS = [
  {id: 'portas', tipo: 'porta', cor: CATEGORIAS.circulacao.cor, alto: () => ESPESSURA_PISO + CATEGORIAS.circulacao.altura},
  {id: 'degraus', tipo: 'degrau', cor: CATEGORIAS.escada.cor,
    alto: () => ['+', ESPESSURA_PISO + 0.2, ['*', ['get', 'subida'], 2.6]]},
];

function montarExtras() {
  for (const e of EXTRAS) {
    mapa.addLayer({
      id: e.id, type: 'fill-extrusion', source: 'ued',
      filter: ['all', ['==', ['get', 'tipo'], e.tipo], filtroAndar()],
      paint: {
        'fill-extrusion-color': e.cor,
        'fill-extrusion-base': nivel(ESPESSURA_PISO),
        'fill-extrusion-height': nivel(e.alto()),
        'fill-extrusion-vertical-gradient': true,
      },
    });
  }
}

function montarCamadas() {
  mapa.addSource('ued', {type: 'geojson', data: dados, promoteId: 'id'});
  mapa.addLayer({
    id: 'piso', type: 'fill-extrusion', source: 'ued',
    filter: ['all', ['==', ['get', 'tipo'], 'piso'], filtroAndar()],
    paint: {'fill-extrusion-color': '#d9d4c9', 'fill-extrusion-height': nivel(ESPESSURA_PISO), 'fill-extrusion-base': nivel(0)},
  });
  mapa.addLayer({
    id: 'ambientes', type: 'fill-extrusion', source: 'ued', filter: filtroAmbientes(),
    paint: {
      'fill-extrusion-color': ['case', ['boolean', ['feature-state', 'sel'], false], '#1f7a5a', porCategoria('cor', '#dad6cd')],
      'fill-extrusion-height': alturaBloco(),
      'fill-extrusion-base': nivel(ESPESSURA_PISO),
      'fill-extrusion-opacity': 0.96,
      'fill-extrusion-vertical-gradient': true,
    },
  });
  montarExtras();
}

/* Troca entre um andar e o prédio inteiro (andares empilhados). */
function aplicarVista() {
  mapa.setFilter('piso', ['all', ['==', ['get', 'tipo'], 'piso'], filtroAndar()]);
  mapa.setFilter('ambientes', filtroAmbientes());
  mapa.setPaintProperty('piso', 'fill-extrusion-base', nivel(0));
  mapa.setPaintProperty('piso', 'fill-extrusion-height', nivel(ESPESSURA_PISO));
  mapa.setPaintProperty('ambientes', 'fill-extrusion-base', nivel(ESPESSURA_PISO));
  mapa.setPaintProperty('ambientes', 'fill-extrusion-height', alturaBloco());
  for (const e of EXTRAS) {
    mapa.setFilter(e.id, ['all', ['==', ['get', 'tipo'], e.tipo], filtroAndar()]);
    mapa.setPaintProperty(e.id, 'fill-extrusion-base', nivel(ESPESSURA_PISO));
    mapa.setPaintProperty(e.id, 'fill-extrusion-height', nivel(e.alto()));
  }
  $('vista').setAttribute('aria-pressed', String(predioInteiro));
  document.querySelectorAll('.pl-floors button[data-nivel]').forEach((b) =>
    b.setAttribute('aria-pressed', String(!predioInteiro && Number(b.dataset.nivel) === andarAtual)));
  // Nomes ficam no chão do andar: no prédio inteiro só atrapalhariam.
  atualizarRotulos();
}

/* Planta de fundo do andar, bem clara, por baixo dos blocos. */
function atualizarFundo() {
  if (mapa.getLayer('fundo-planta')) mapa.removeLayer('fundo-planta');
  if (mapa.getSource('fundo-planta')) mapa.removeSource('fundo-planta');
  const meta = dados.properties?.fundos?.[andarAtual];
  if (!meta) return;
  mapa.addSource('fundo-planta', {type: 'image', coordinates: cantosFundo(meta),
    url: `/api/plantas/${predioId}/fundos/${andarAtual}?v=${meta.versao || 1}`});
  mapa.addLayer({id: 'fundo-planta', type: 'raster', source: 'fundo-planta',
    paint: {'raster-opacity': Math.min(0.35, meta.opacidade ?? 0.35), 'raster-fade-duration': 0}}, 'piso');
}

function criarRotulo(f) {
  const p = f.properties;
  let info = CATEGORIAS[p.categoria] || CATEGORIAS.outro;
  // Hall de acesso é a entrada do prédio: ganha ícone de entrada.
  if (p.categoria === 'circulacao' && /acesso/i.test(p.nome)) info = {...info, cor: '#9fd1c0', icone: 'entrada'};
  const el = document.createElement('div');
  el.className = 'room-label';
  if (info.icone) {
    el.classList.add('destaque');
    const icone = document.createElement('span');
    icone.className = 'icone';
    icone.style.background = info.cor;
    icone.innerHTML = ICONES[info.icone];
    el.append(icone);
  } else if (DISCRETOS.has(p.categoria)) {
    el.classList.add('discreto');
  }
  const nome = document.createElement('span');
  nome.className = 'nome';
  if (feitos.has(p.id)) {
    const ok = document.createElement('span');
    ok.className = 'ok';
    ok.textContent = '✓';
    ok.title = 'Já fotografado';
    nome.append(ok);
  }
  nome.append(p.nome);
  const nProp = (propostas.get(p.id) || []).filter((x) => x.situacao === 'aberta' || x.situacao === 'em_andamento').length;
  if (nProp) {
    const prop = document.createElement('span');
    prop.className = 'prop';
    prop.textContent = `💬${nProp}`;
    prop.title = `${nProp} proposta(s) em aberto`;
    nome.append(prop);
  }
  el.append(nome);
  el.addEventListener('click', (ev) => { ev.stopPropagation(); selecionar(p.id); });
  return new maplibregl.Marker({element: el, anchor: 'center'}).setLngLat(rotuloDe(f));
}

function rotuloDe(f) {
  const r = f.properties.rotulo;
  return typeof r === 'string' ? JSON.parse(r) : r;
}

function atualizarRotulos() {
  marcadores.forEach((m) => m.remove());
  if (predioInteiro) { marcadores = []; return; }
  marcadores = ambientes()
    .filter((f) => f.properties.andar === andarAtual && f.properties.nomeado && visiveis.has(f.properties.categoria))
    .map((f) => {
      const m = criarRotulo(f).addTo(mapa);
      m.ambiente = f.properties.id;
      m.area = f.properties.area_m2;
      return m;
    });
  marcarRotuloAtivo();
}

function marcarRotuloAtivo() {
  for (const m of marcadores) m.getElement().classList.toggle('ativo', m.ambiente === selecionado);
  requestAnimationFrame(evitarSobreposicao);
}

// Nome que encostaria em outro some (o ícone fica). Prioridade: selecionado,
// banheiro/escada/elevador, depois salas maiores; corredor e jardim por último.
function evitarSobreposicao() {
  const peso = (m) => (m.ambiente === selecionado ? 1e9 : 0)
    + (m.getElement().classList.contains('destaque') ? 1e6 : 0)
    + (m.getElement().classList.contains('discreto') ? -1e6 : 0)
    + (m.area || 0);
  const bate = (r, o) => r.left < o.right + 4 && r.right > o.left - 4 && r.top < o.bottom + 2 && r.bottom > o.top - 2;
  // Ícones nunca somem: ocupam espaço antes de qualquer nome.
  const icones = new Map();
  for (const m of marcadores) {
    const r = m.getElement().querySelector('.icone')?.getBoundingClientRect();
    if (r?.width) icones.set(m, r);
  }
  const nomes = [];
  for (const m of [...marcadores].sort((a, b) => peso(b) - peso(a))) {
    const nome = m.getElement().querySelector('.nome');
    nome.style.visibility = '';
    const r = nome.getBoundingClientRect();
    if (!r.width) continue;
    const colide = nomes.some((o) => bate(r, o))
      || [...icones].some(([dono, o]) => dono !== m && bate(r, o));
    if (colide) nome.style.visibility = 'hidden';
    else nomes.push(r);
  }
}

/* Ambientes já fotografados, com as fotos de cada um: o que está na fila do celular
   e o que já chegou ao servidor. E as propostas do prédio. */
async function carregarFeitos() {
  const contagem = new Map(), galeria = new Map();
  const doPredio = (r) => r?.code && semAcento((r.building || '').trim()) === semAcento(PREDIO);
  const somar = (codigo, lista) => {
    contagem.set(codigo, (contagem.get(codigo) || 0) + 1);
    galeria.set(codigo, [...(galeria.get(codigo) || []), ...lista]);
  };
  urlsFila.forEach((u) => URL.revokeObjectURL(u));
  urlsFila = [];
  // Coletas contadas pela fila do celular não entram de novo pelo servidor.
  const daFila = new Set();
  try {
    for (const item of await db.all()) {
      if (!doPredio(item.record)) continue;
      if (item.state === 'done' && item.savedId) continue;  // já está no servidor: as fotos vêm de lá
      daFila.add(item.client_id);
      const blobs = [item.photo, ...(item.extraPhotos || [])].filter(Boolean);
      const lista = blobs.map((b) => {
        const url = URL.createObjectURL(b);
        urlsFila.push(url);
        return {url, fila: true};
      });
      somar(item.record.code, lista);
    }
  } catch { /* sem IndexedDB: segue só com o servidor */ }
  try {
    const resposta = await fetch(`/api/records?building=${encodeURIComponent(PREDIO)}`, {credentials: 'same-origin', signal: AbortSignal.timeout(8000)});
    if (resposta.ok) {
      for (const registro of await resposta.json()) {
        if (!doPredio(registro)) continue;
        if (registro.client_id && daFila.has(registro.client_id)) continue;
        const v = encodeURIComponent(registro.updated_at || registro.created_at || '');
        const lista = Array.from({length: registro.photo_count || 1},
          (_, i) => ({url: `/api/records/${registro.id}/photo?index=${i}&v=${v}`, fila: false}));
        somar(registro.code, lista);
      }
    }
  } catch { /* offline: fica com o que está no celular */ }
  feitos = contagem;
  fotos = galeria;
  await carregarPropostas();
  atualizarRotulos();
  atualizarProgresso();
}

async function carregarPropostas() {
  try {
    const resposta = await fetch(`/api/propostas?predio=${encodeURIComponent(predioId)}`, {credentials: 'same-origin', signal: AbortSignal.timeout(8000)});
    if (!resposta.ok) return;
    const porSala = new Map();
    for (const p of await resposta.json()) porSala.set(p.sala, [...(porSala.get(p.sala) || []), p]);
    propostas = porSala;
  } catch { /* offline: mantém o que já tinha */ }
}

/* ---------------------------------------------------------------- ficha do ambiente */

const TIPOS = {melhoria: 'Melhoria', problema: 'Problema', ideia: 'Ideia'};
const SITUACOES = {aberta: 'Aberta', em_andamento: 'Em andamento', feita: 'Feita', descartada: 'Descartada'};

function guardado(chave, padrao) {
  try { return JSON.parse(localStorage.getItem(chave)) ?? padrao; } catch { return padrao; }
}
function guardar(chave, valor) {
  try { localStorage.setItem(chave, JSON.stringify(valor)); } catch { /* navegação privativa */ }
}

/* Código deste aparelho, para o mesmo celular não apoiar duas vezes (sem conta individual). */
function aparelho() {
  let id = guardado('aparelho', null);
  if (!id) { id = crypto.randomUUID(); guardar('aparelho', id); }
  return id;
}

let fichaAberta = null;

function abrirFicha(id, aba = 'fotos') {
  const f = ambientes().find((x) => x.properties.id === id);
  if (!f) return;
  fichaAberta = id;
  const p = f.properties;
  const info = CATEGORIAS[p.categoria] || CATEGORIAS.outro;
  $('f-tipo').textContent = info.um;
  $('f-tipo').style.background = info.cor;
  $('f-nome').textContent = p.nome;
  $('f-info').textContent = `${PREDIO} · ${nomeAndar(p.andar)} · código ${p.id}`;
  $('f-adicionar').href = $('fotografar').href;
  $('f-renomear').hidden = !podeEditar;
  $('form-renomear').hidden = true;
  desenharGaleria();
  desenharPropostas();
  trocarAba(aba);
  $('cartao').hidden = true;
  $('ficha').hidden = false;
}

function fecharFicha() {
  fichaAberta = null;
  $('ficha').hidden = true;
  if (selecionado) $('cartao').hidden = false;
}

function trocarAba(aba) {
  for (const [nome, painel] of [['fotos', 'painel-fotos'], ['propostas', 'painel-propostas']]) {
    $(`aba-${nome}`).setAttribute('aria-selected', String(nome === aba));
    $(painel).hidden = nome !== aba;
  }
}

function desenharGaleria() {
  const lista = fotos.get(fichaAberta) || [];
  $('n-fotos').textContent = lista.length ? `(${lista.length})` : '';
  $('galeria-vazia').hidden = Boolean(lista.length);
  $('galeria').replaceChildren(...lista.map((foto, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('aria-label', `Ampliar foto ${i + 1} de ${lista.length}`);
    const img = document.createElement('img');
    img.src = foto.url;
    img.loading = 'lazy';
    img.alt = '';
    b.append(img);
    if (foto.fila) {
      const tag = document.createElement('span');
      tag.className = 'fila';
      tag.textContent = 'na fila';
      b.append(tag);
    }
    b.addEventListener('click', () => { $('visor-img').src = foto.url; $('visor').showModal(); });
    return b;
  }));
}

function desenharPropostas() {
  const lista = propostas.get(fichaAberta) || [];
  const apoiadas = new Set(guardado('apoiadas', []));
  $('n-propostas').textContent = lista.length ? `(${lista.length})` : '';
  $('lista-propostas').replaceChildren(...lista.map((p) => {
    const li = document.createElement('li');
    const topo = document.createElement('div');
    topo.className = 'linha';
    const tag = document.createElement('span');
    tag.className = `tag ${p.tipo}`;
    tag.textContent = TIPOS[p.tipo] || p.tipo;
    const situacao = document.createElement('span');
    situacao.className = 'situacao';
    situacao.textContent = SITUACOES[p.situacao] || p.situacao;
    topo.append(tag, situacao);
    const texto = document.createElement('p');
    texto.textContent = p.texto;
    const rodape = document.createElement('div');
    rodape.className = 'linha';
    const quando = document.createElement('span');
    quando.textContent = `${p.autor ? `${p.autor} · ` : ''}${new Date(p.criado_em).toLocaleDateString('pt-BR')}`;
    const apoiar = document.createElement('button');
    apoiar.type = 'button';
    apoiar.className = 'apoiar';
    const ja = apoiadas.has(p.id);
    apoiar.setAttribute('aria-pressed', String(ja));
    apoiar.textContent = `${ja ? 'Apoiado' : 'Apoiar'} · ${p.apoios}`;
    apoiar.addEventListener('click', () => apoiarProposta(p, apoiar));
    rodape.append(quando, apoiar);
    li.append(topo, texto, rodape);
    return li;
  }));
}

/* ---------------------------------------------------------------- renomear no mapa */

function abrirRenomear() {
  const f = ambientes().find((x) => x.properties.id === fichaAberta);
  if (!f) return;
  $('r-tipo').replaceChildren(...Object.entries(CATEGORIAS).map(([valor, info]) => {
    const op = document.createElement('option');
    op.value = valor;
    op.textContent = info.um;
    op.selected = valor === f.properties.categoria;
    return op;
  }));
  $('r-nome').value = f.properties.nome;
  $('r-status').textContent = '';
  $('form-renomear').hidden = false;
  $('r-nome').focus();
  $('r-nome').select();
}

async function salvarNome(ev) {
  ev.preventDefault();
  const id = fichaAberta;
  const nome = $('r-nome').value.trim();
  if (!nome) return;
  $('r-salvar').disabled = true;
  $('r-status').textContent = 'Salvando…';
  try {
    const resposta = await fetch(`/api/plantas/${encodeURIComponent(predioId)}/ambientes/${encodeURIComponent(id)}`, {
      method: 'PATCH', credentials: 'same-origin', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({nome, categoria: $('r-tipo').value})});
    const corpo = await resposta.json().catch(() => ({}));
    if (!resposta.ok) throw new Error(typeof corpo.detail === 'string' ? corpo.detail : `erro ${resposta.status}`);
    const f = ambientes().find((x) => x.properties.id === id);
    Object.assign(f.properties, {nome: corpo.ambiente.properties.nome, categoria: corpo.ambiente.properties.categoria, nomeado: true});
    dados.properties.versao = corpo.versao;
    mapa.getSource('ued').setData(dados);
    $('form-renomear').hidden = true;
    atualizarRotulos();
    selecionar(id);
    abrirFicha(id);
  } catch (erro) {
    $('r-status').textContent = `Não foi salvo: ${erro.message}.`;
  } finally {
    $('r-salvar').disabled = false;
  }
}

async function enviarProposta(ev) {
  ev.preventDefault();
  const texto = $('p-texto').value.trim();
  if (texto.length < 3) { $('p-status').textContent = 'Escreva a proposta antes de enviar.'; return; }
  const tipo = document.querySelector('input[name=tipo]:checked').value;
  $('p-enviar').disabled = true;
  $('p-status').textContent = 'Enviando…';
  try {
    const resposta = await fetch('/api/propostas', {method: 'POST', credentials: 'same-origin',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({predio: predioId, sala: fichaAberta, tipo, texto, quem: aparelho()})});
    const corpo = await resposta.json().catch(() => ({}));
    if (!resposta.ok) throw new Error(typeof corpo.detail === 'string' ? corpo.detail : `erro ${resposta.status}`);
    propostas.set(fichaAberta, [corpo, ...(propostas.get(fichaAberta) || [])]);
    guardar('apoiadas', [...guardado('apoiadas', []), corpo.id]);
    $('p-texto').value = '';
    $('p-status').textContent = 'Proposta enviada.';
    desenharPropostas();
    atualizarRotulos();
  } catch (erro) {
    $('p-status').textContent = navigator.onLine
      ? `Não foi possível enviar: ${erro.message}.`
      : 'Sem internet agora. O texto continua aqui: envie quando a conexão voltar.';
  } finally {
    $('p-enviar').disabled = false;
  }
}

async function apoiarProposta(p, botao) {
  if (botao.getAttribute('aria-pressed') === 'true') return;
  botao.disabled = true;
  try {
    const resposta = await fetch(`/api/propostas/${p.id}/apoio`, {method: 'POST', credentials: 'same-origin',
      headers: {'Content-Type': 'application/json'}, body: JSON.stringify({quem: aparelho()})});
    if (!resposta.ok) throw new Error();
    Object.assign(p, await resposta.json());
    guardar('apoiadas', [...guardado('apoiadas', []), p.id]);
    desenharPropostas();
  } catch {
    botao.textContent = 'Sem conexão';
  } finally {
    botao.disabled = false;
  }
}

function atualizarProgresso() {
  const doAndar = ambientes().filter((f) => f.properties.andar === andarAtual && f.properties.nomeado);
  const prontos = doAndar.filter((f) => feitos.has(f.properties.id)).length;
  $('progresso').hidden = !feitos.size || !doAndar.length;
  $('progresso').textContent = `${prontos} de ${doAndar.length} ambientes fotografados neste andar`;
}

function trocarAndar(nivel) {
  andarAtual = nivel;
  predioInteiro = false;
  aplicarVista();
  atualizarFundo();
  avisoVazio();
  const atual = ambientes().find((f) => f.properties.id === selecionado);
  if (atual && atual.properties.andar !== nivel) fecharCartao();
  atualizarRotulos();
  atualizarProgresso();
}

function selecionar(id, voar = false) {
  const f = ambientes().find((x) => x.properties.id === id);
  if (!f) return;
  if (selecionado) mapa.setFeatureState({source: 'ued', id: selecionado}, {sel: false});
  selecionado = id;
  if (f.properties.andar !== andarAtual || predioInteiro) trocarAndar(f.properties.andar);
  mapa.setFeatureState({source: 'ued', id}, {sel: true});
  const p = f.properties;
  const info = CATEGORIAS[p.categoria] || CATEGORIAS.outro;
  $('c-tipo').textContent = info.um;
  $('c-tipo').style.background = info.cor;
  $('c-nome').textContent = p.nome;
  $('c-info').textContent = `${nomeAndar(p.andar)} · cerca de ${Math.round(p.area_m2)} m² · código ${p.id}`;
  $('copiar').textContent = 'Copiar localização';
  const total = feitos.get(p.id) || 0;
  $('c-feito').hidden = !total;
  $('c-feito').textContent = `✓ ${total === 1 ? '1 coleta' : `${total} coletas`} deste ambiente`;
  $('fotografar').textContent = total ? 'Fotografar de novo' : 'Fotografar este ambiente';
  $('fotografar').href = `/?predio=${encodeURIComponent(predioId)}&sala=${encodeURIComponent(p.id)}`;
  const nFotos = (fotos.get(p.id) || []).length, nProp = (propostas.get(p.id) || []).length;
  $('ver-ficha').textContent = `Fotos (${nFotos}) e propostas (${nProp})`;
  $('cartao').hidden = false;
  history.replaceState(null, '', `${location.pathname}${location.search}#${id}`);
  marcarRotuloAtivo();
  if (fichaAberta) abrirFicha(id);
  if (voar) mapa.flyTo({center: rotuloDe(f), zoom: Math.max(mapa.getZoom(), 19.6), duration: 700});
}

function fecharCartao() {
  if (selecionado) mapa.setFeatureState({source: 'ued', id: selecionado}, {sel: false});
  selecionado = null;
  $('cartao').hidden = true;
  if (fichaAberta) fecharFicha();
  history.replaceState(null, '', location.pathname + location.search);
  marcarRotuloAtivo();
}

function montarAndares() {
  const nav = document.querySelector('.pl-floors');
  // Andar mais alto em cima, como num elevador.
  for (const a of [...andares].sort((x, y) => y.nivel - x.nivel)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.nivel = a.nivel;
    b.textContent = a.nome;
    b.setAttribute('aria-pressed', String(a.nivel === andarAtual));
    b.addEventListener('click', () => trocarAndar(a.nivel));
    nav.append(b);
  }
  const todos = document.createElement('button');
  todos.type = 'button';
  todos.id = 'vista';
  todos.className = 'vista';
  todos.textContent = 'Prédio';
  todos.title = 'Todos os andares empilhados';
  todos.setAttribute('aria-pressed', 'false');
  todos.addEventListener('click', () => {
    predioInteiro = !predioInteiro;
    if (predioInteiro) fecharCartao();
    aplicarVista();
  });
  nav.prepend(todos);
}

function montarLegenda() {
  const usadas = new Set(ambientes().map((f) => f.properties.categoria));
  const box = $('legenda');
  for (const [cat, info] of Object.entries(CATEGORIAS)) {
    if (!usadas.has(cat)) continue;
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('aria-pressed', 'true');
    b.innerHTML = `<i style="background:${info.cor}"></i>`;
    b.append(info.nome);
    b.addEventListener('click', () => {
      const liga = !visiveis.has(cat);
      liga ? visiveis.add(cat) : visiveis.delete(cat);
      b.setAttribute('aria-pressed', String(liga));
      mapa.setFilter('ambientes', filtroAmbientes());
      atualizarRotulos();
    });
    box.append(b);
  }
}

function montarBusca() {
  const input = $('busca');
  const lista = $('resultados');
  const todos = ambientes().filter((f) => f.properties.nomeado);
  const mostrar = () => {
    const q = semAcento(input.value.trim());
    lista.replaceChildren();
    if (!q) { lista.hidden = true; return; }
    const achados = todos.filter((f) => semAcento(f.properties.nome).includes(q) || semAcento(f.properties.id) === q
      || semAcento(CATEGORIAS[f.properties.categoria]?.nome || '').includes(q)).slice(0, 12);
    for (const f of achados) {
      const li = document.createElement('li');
      li.setAttribute('role', 'option');
      const cor = CATEGORIAS[f.properties.categoria]?.cor || '#ccc';
      li.innerHTML = `<i style="width:10px;height:10px;border-radius:3px;background:${cor};flex:none"></i>`;
      li.append(f.properties.nome);
      const andar = document.createElement('small');
      andar.textContent = nomeAndar(f.properties.andar);
      li.append(andar);
      li.addEventListener('click', () => {
        selecionar(f.properties.id, true);
        lista.hidden = true;
        input.value = f.properties.nome;
        input.blur();
      });
      lista.append(li);
    }
    if (!achados.length) {
      const li = document.createElement('li');
      li.className = 'vazio';
      li.textContent = 'Nada encontrado.';
      lista.append(li);
    }
    lista.hidden = false;
  };
  input.addEventListener('input', mostrar);
  input.addEventListener('focus', mostrar);
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') lista.querySelector('li:not(.vazio)')?.click();
    if (ev.key === 'Escape') { lista.hidden = true; input.blur(); }
  });
  document.addEventListener('click', (ev) => { if (!ev.target.closest('.pl-search')) lista.hidden = true; });
}

async function copiar() {
  const f = ambientes().find((x) => x.properties.id === selecionado);
  if (!f) return;
  const p = f.properties;
  const texto = `${p.nome} — ${PREDIO}, ${nomeAndar(p.andar)} (${p.id})`;
  try {
    await navigator.clipboard.writeText(texto);
    $('copiar').textContent = 'Copiado!';
  } catch {
    $('copiar').textContent = texto;  // sem permissão de área de transferência: mostra para copiar à mão
  }
}

/* Enquadramento: piso do prédio; sem piso, os ambientes; sem nada, a planta ou o campus. */
function limites() {
  const coords = (filtro) => dados.features.filter(filtro).flatMap((f) => f.geometry.coordinates[0]);
  const fundos = Object.values(dados.properties?.fundos || {}).flatMap(cantosFundo);
  const caixa = caixaDe(coords((f) => f.properties.tipo === 'piso'))
    || caixaDe(coords((f) => f.properties.tipo === 'ambiente'))
    || caixaDe(fundos);
  if (caixa) return caixa;
  const [x, y] = CENTRO_FGA;
  return [[x - 0.0006, y - 0.0004], [x + 0.0006, y + 0.0004]];
}

function avisoVazio() {
  const vazio = !ambientes().some((f) => f.properties.andar === andarAtual);
  $('vazio').hidden = !vazio;
  $('vazio-editar').hidden = !podeEditar;
  $('vazio-editar').href = `/planta/editar?predio=${encodeURIComponent(predioId)}`;
}

async function montarPredios() {
  const seletor = $('predio');
  try {
    const lista = await (await fetch('/api/plantas', {credentials: 'same-origin'})).json();
    for (const p of lista) {
      const op = document.createElement('option');
      op.value = p.id;
      op.textContent = p.nome;
      op.selected = p.id === predioId;
      seletor.append(op);
    }
  } catch {
    const op = document.createElement('option');
    op.textContent = PREDIO;
    seletor.append(op);
  }
  seletor.addEventListener('change', () => { location.href = `/planta?predio=${encodeURIComponent(seletor.value)}`; });
  try {
    podeEditar = (await (await fetch('/health', {credentials: 'same-origin'})).json()).can_edit_maps !== false;
  } catch { podeEditar = false; }
  $('editar').hidden = !podeEditar;
  $('editar').href = `/planta/editar?predio=${encodeURIComponent(predioId)}`;
  avisoVazio();
}

async function iniciar() {
  try {
    const resposta = await fetch(`/api/plantas/${encodeURIComponent(predioId)}`, {credentials: 'same-origin'});
    if (!resposta.ok) throw new Error();
    dados = await resposta.json();
  } catch {
    $('aviso').textContent = 'Não foi possível carregar o mapa deste prédio. Abra uma vez com internet.';
    return;
  }
  PREDIO = dados.properties?.nome || predioId.toUpperCase();
  $('titulo').textContent = dados.properties?.titulo || '';
  document.title = `Mapa interno · ${PREDIO}`;
  andares = dados.properties?.andares ?? [{nivel: 0, nome: 'Térreo'}];
  if (dados.properties?.pe_direito > 1) PE_DIREITO = dados.properties.pe_direito;
  andarAtual = andares[0].nivel;

  maplibregl.setWorkerUrl('/assets/vendor/maplibre/maplibre-gl-csp-worker.js');
  const caixa = limites();
  const fundo = getComputedStyle(document.documentElement).getPropertyValue('--map-bg').trim() || '#eef1ec';
  // Em tela em pé o prédio (comprido) gira para ocupar a altura.
  const emPe = innerHeight > innerWidth * 1.1;
  const giro = dados.properties?.grade || 0;
  const angulo = giro + (emPe ? 74 : -16);
  const margem = emPe ? {top: 120, bottom: 70, left: 16, right: 16} : {top: 60, bottom: 70, left: 20, right: 110};
  const opcoes = {
    container: 'mapa',
    style: {version: 8, sources: {}, layers: [{id: 'fundo', type: 'background', paint: {'background-color': fundo}}]},
    bounds: caixa,
    fitBoundsOptions: {padding: margem},
    pitch: 52,
    bearing: angulo,
    maxPitch: 70,
    attributionControl: false,
    dragRotate: true,
    // Suaviza as bordas serrilhadas dos blocos 3D (MSAA do WebGL).
    antialias: true,
    // Desenha em pelo menos 2x: as bordas ficam lisas mesmo em tela comum.
    pixelRatio: Math.max(window.devicePixelRatio || 1, 2),
  };
  try {
    mapa = new maplibregl.Map(opcoes);
  } catch {
    // Aparelho sem suporte ao antialias do WebGL: abre sem ele em vez de não abrir.
    document.querySelector('#mapa').replaceChildren();
    mapa = new maplibregl.Map({...opcoes, antialias: false, pixelRatio: window.devicePixelRatio || 1});
  }

  mapa.on('load', () => {
    montarCamadas();
    atualizarFundo();
    montarPredios();
    mapa.fitBounds(caixa, {padding: margem, pitch: 52, bearing: angulo, duration: 0});
    // O encaixe ignora a inclinação e sobra espaço: aproxima enquanto
    // os quatro cantos do prédio continuam dentro da área livre da tela.
    const [[w, sul], [e, norte]] = caixa;
    const cantos = [[w, sul], [w, norte], [e, sul], [e, norte]];
    const cabe = () => {
      const {width, height} = mapa.getCanvas().getBoundingClientRect();
      return cantos.every((c) => {
        const p = mapa.project(c);
        return p.x >= margem.left && p.x <= width - margem.right && p.y >= margem.top && p.y <= height - margem.bottom;
      });
    };
    for (let i = 0; i < 20 && cabe(); i++) mapa.setZoom(mapa.getZoom() + 0.05);
    if (!cabe()) mapa.setZoom(mapa.getZoom() - 0.05);
    mapa.setMinZoom(mapa.getZoom() - 1.5);
    montarAndares();
    montarLegenda();
    montarBusca();
    atualizarRotulos();
    const zoomInicial = mapa.getZoom();
    const ajustaZoom = () => $('mapa').classList.toggle('zoom-baixo', mapa.getZoom() < zoomInicial - 0.3);
    mapa.on('zoom', ajustaZoom);
    ajustaZoom();
    // Os rótulos só ficam na posição final depois do quadro desenhado.
    const depoisDoQuadro = () => requestAnimationFrame(evitarSobreposicao);
    mapa.on('moveend', depoisDoQuadro);
    mapa.once('idle', depoisDoQuadro);
    mapa.on('click', 'ambientes', (ev) => selecionar(ev.features[0].properties.id));
    mapa.on('click', (ev) => {
      if (!mapa.queryRenderedFeatures(ev.point, {layers: ['ambientes']}).length) fecharCartao();
    });
    mapa.on('mouseenter', 'ambientes', () => { mapa.getCanvas().style.cursor = 'pointer'; });
    mapa.on('mouseleave', 'ambientes', () => { mapa.getCanvas().style.cursor = ''; });
    const inicial = decodeURIComponent(location.hash.slice(1));
    if (inicial) selecionar(inicial, true);
    carregarFeitos().then(() => { if (selecionado) selecionar(selecionado); });
  });
  $('fechar').addEventListener('click', fecharCartao);
  $('ver-ficha').addEventListener('click', () => abrirFicha(selecionado));
  $('f-fechar').addEventListener('click', fecharFicha);
  $('aba-fotos').addEventListener('click', () => trocarAba('fotos'));
  $('aba-propostas').addEventListener('click', () => trocarAba('propostas'));
  $('form-proposta').addEventListener('submit', enviarProposta);
  $('f-renomear').addEventListener('click', abrirRenomear);
  $('r-cancelar').addEventListener('click', () => { $('form-renomear').hidden = true; });
  $('form-renomear').addEventListener('submit', salvarNome);
  $('visor-fechar').addEventListener('click', () => $('visor').close());
  $('visor').addEventListener('click', (ev) => { if (ev.target === $('visor')) $('visor').close(); });
  $('copiar').addEventListener('click', copiar);
}

iniciar();
