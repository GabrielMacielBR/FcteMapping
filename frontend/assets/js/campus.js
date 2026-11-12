/* Mapa do campus (página inicial).
   Visão macro: satélite, caminhos e prédios em blocos 3D (OpenStreetMap).
   Ao aproximar de um prédio com planta (UED, UAC...), a casca dele desce e aparecem
   as salas por andar, as mesmas do mapa interno. A sala leva à coleta e à ficha. */

import {CATEGORIAS, DISCRETOS, ICONES, infoDe} from './ambientes.js';

const $ = (id) => document.getElementById(id);
const semAcento = (t) => (t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const reduzMovimento = matchMedia('(prefers-reduced-motion: reduce)').matches;

// Entra no prédio a partir deste zoom e sai abaixo do outro (a folga evita piscar).
const ZOOM_ENTRA = 18.4;
const ZOOM_SAI = 18.0;
const ZOOM_SALAS = 18.6;      // nomes das salas
const ZOOM_PREDIOS = 15.4;    // nomes dos prédios
const ESPESSURA_PISO = 0.12;
// Câmera do Google Earth que serviu de referência: rumo 327,7° (norte girado 32°).
const RUMO = -32.3;
const INCLINACAO = 52;

let mapa;
let campus;                         // GeoJSON do campus (OSM)
let config = {};
const plantas = new Map();          // id -> {id, nome, titulo, doc, andares, andar, predio (feição do campus)}
let dentro = null;                  // id do prédio aberto
let selecao = null;                 // {tipo: 'predio'|'sala', ...}
let marcasPredio = [];
let marcasSala = [];
let tresD = true;

/* ---------------------------------------------------------------- geometria */

function anelExterno(f) {
  const g = f.geometry;
  return g.type === 'Polygon' ? g.coordinates[0] : g.coordinates[0][0];
}

function dentroDe([x, y], anel) {
  let d = false;
  for (let i = 0, j = anel.length - 1; i < anel.length; j = i++) {
    const [xi, yi] = anel[i], [xj, yj] = anel[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) d = !d;
  }
  return d;
}

function centro(anel) {
  // Centro da caixa: bom para rótulo de prédio quase retangular.
  const xs = anel.map((p) => p[0]), ys = anel.map((p) => p[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}

function metros([x1, y1], [x2, y2]) {
  const kx = 111320 * Math.cos((y1 * Math.PI) / 180);
  return Math.hypot((x2 - x1) * kx, (y2 - y1) * 110574);
}

function caixa(aneis) {
  let o = 180, s = 90, l = -180, n = -90;
  for (const a of aneis) for (const [x, y] of a) { o = Math.min(o, x); l = Math.max(l, x); s = Math.min(s, y); n = Math.max(n, y); }
  return [[o, s], [l, n]];
}

function rotuloDe(f) {
  const r = f.properties.rotulo;
  return typeof r === 'string' ? JSON.parse(r) : r;
}

const nomeCurto = (nome) => (nome || '').split(' - ')[0].trim();

/* ---------------------------------------------------------------- dados */

async function carregar() {
  const resposta = await fetch('/assets/data/campus.geojson');
  campus = await resposta.json();
  try { config = await (await fetch('/health', {credentials: 'same-origin'})).json(); } catch { /* offline */ }
  try {
    const lista = await (await fetch('/api/plantas', {credentials: 'same-origin'})).json();
    await Promise.all(lista.filter((p) => p.ambientes > 0).map(async (p) => {
      const doc = await (await fetch(`/api/plantas/${encodeURIComponent(p.id)}`, {credentials: 'same-origin'})).json();
      const predio = campus.features.find((f) => f.properties.tipo === 'predio' && f.properties.predio === p.id);
      if (!predio) return; // planta sem prédio no mapa do campus: fica só no mapa interno
      // Só o que o mapa do campus desenha por dentro.
      doc.features = doc.features.filter((f) => ['ambiente', 'piso', 'porta', 'degrau'].includes(f.properties.tipo));
      const andares = doc.properties.andares;
      plantas.set(p.id, {id: p.id, nome: p.nome, titulo: p.titulo, doc, andares, andar: andares[0].nivel, predio});
    }));
  } catch { /* sem a API: o campus abre sem as salas */ }
}

/* ---------------------------------------------------------------- camadas */

function porCategoria(campo, padrao) {
  const expr = ['match', ['get', 'categoria']];
  for (const [cat, info] of Object.entries(CATEGORIAS)) expr.push(cat, info[campo]);
  expr.push(padrao);
  return expr;
}

function montarCampus() {
  const comPlanta = [...plantas.keys()];
  mapa.addSource('campus', {type: 'geojson', data: campus, promoteId: 'id',
    attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>'});
  const tipo = (t) => ['==', ['get', 'tipo'], t];
  mapa.addLayer({id: 'estacionamentos', type: 'fill', source: 'campus', filter: tipo('estacionamento'),
    paint: {'fill-color': '#d9dcd6', 'fill-opacity': 0.42}});
  mapa.addLayer({id: 'pracas', type: 'fill', source: 'campus', filter: tipo('praca'),
    paint: {'fill-color': '#9fcf86', 'fill-opacity': 0.3}});
  mapa.addLayer({id: 'quadra', type: 'fill', source: 'campus', filter: tipo('quadra'),
    paint: {'fill-color': '#3f8f6a', 'fill-opacity': 0.55}});
  mapa.addLayer({id: 'piscina', type: 'fill', source: 'campus', filter: tipo('piscina'),
    paint: {'fill-color': '#5fb7d9', 'fill-opacity': 0.7}});
  mapa.addLayer({id: 'campus-contorno', type: 'line', source: 'campus', filter: tipo('campus'),
    paint: {'line-color': '#ffffff', 'line-opacity': 0.55, 'line-width': 1.5, 'line-dasharray': [3, 2]}});
  const largura = (base) => ['interpolate', ['exponential', 1.6], ['zoom'], 15, base, 19, base * 7];
  mapa.addLayer({id: 'rodovias', type: 'line', source: 'campus', filter: tipo('rodovia'),
    layout: {'line-cap': 'round', 'line-join': 'round'},
    paint: {'line-color': '#d8d2c2', 'line-opacity': 0.35, 'line-width': largura(1.2)}});
  mapa.addLayer({id: 'vias-borda', type: 'line', source: 'campus', filter: tipo('via'),
    layout: {'line-cap': 'round', 'line-join': 'round'},
    paint: {'line-color': '#2f3a33', 'line-opacity': 0.35, 'line-width': largura(2.6)}});
  mapa.addLayer({id: 'vias', type: 'line', source: 'campus', filter: tipo('via'),
    layout: {'line-cap': 'round', 'line-join': 'round'},
    paint: {'line-color': '#fbf8ef', 'line-opacity': 0.92, 'line-width': largura(1.8)}});
  mapa.addLayer({id: 'caminhos', type: 'line', source: 'campus', filter: tipo('caminho'),
    layout: {'line-cap': 'round', 'line-join': 'round'},
    paint: {'line-color': '#ffffff', 'line-opacity': 0.95, 'line-width': largura(0.9), 'line-dasharray': [2, 1.4]}});
  const aberto = ['boolean', ['feature-state', 'dentro'], false];
  const ativo = ['boolean', ['feature-state', 'ativo'], false];
  mapa.addLayer({id: 'predios', type: 'fill-extrusion', source: 'campus', filter: tipo('predio'),
    paint: {
      'fill-extrusion-color': ['case', ativo, '#2f8f68',
        ['in', ['coalesce', ['get', 'predio'], ''], ['literal', comPlanta]], '#f3e3bd', '#eeebe3'],
      'fill-extrusion-height': ['case', aberto, 0.05, ['get', 'altura']],
      'fill-extrusion-base': 0,
      'fill-extrusion-opacity': 0.94,
      'fill-extrusion-vertical-gradient': true,
      'fill-extrusion-height-transition': {duration: reduzMovimento ? 0 : 450},
    }});
  // Contorno do prédio aberto: mostra onde fica a fachada enquanto se vê por dentro.
  mapa.addLayer({id: 'predio-aberto', type: 'line', source: 'campus', filter: ['==', ['get', 'id'], ''],
    paint: {'line-color': '#ffffff', 'line-width': 2, 'line-opacity': 0.9}});
}

const alturaSala = () => ['+', ESPESSURA_PISO, porCategoria('altura', 1.6),
  ['case', ['boolean', ['feature-state', 'sel'], false], 0.8, 0]];

function montarInteriores() {
  for (const p of plantas.values()) {
    mapa.addSource(`int-${p.id}`, {type: 'geojson', data: p.doc, promoteId: 'id'});
    const doAndar = (t) => ['all', ['==', ['get', 'tipo'], t], ['==', ['get', 'andar'], p.andar]];
    const base = {layout: {visibility: 'none'}};
    mapa.addLayer({id: `${p.id}-piso`, type: 'fill-extrusion', source: `int-${p.id}`, filter: doAndar('piso'), ...base,
      paint: {'fill-extrusion-color': '#d9d4c9', 'fill-extrusion-height': ESPESSURA_PISO, 'fill-extrusion-opacity': 1}});
    mapa.addLayer({id: `${p.id}-salas`, type: 'fill-extrusion', source: `int-${p.id}`, filter: doAndar('ambiente'), ...base,
      paint: {
        'fill-extrusion-color': ['case', ['boolean', ['feature-state', 'sel'], false], '#1f7a5a', porCategoria('cor', '#dad6cd')],
        'fill-extrusion-height': alturaSala(),
        'fill-extrusion-base': ESPESSURA_PISO,
        'fill-extrusion-opacity': 0.97,
        'fill-extrusion-vertical-gradient': true,
      }});
    mapa.addLayer({id: `${p.id}-portas`, type: 'fill-extrusion', source: `int-${p.id}`, filter: doAndar('porta'), ...base,
      paint: {'fill-extrusion-color': CATEGORIAS.circulacao.cor, 'fill-extrusion-base': ESPESSURA_PISO,
        'fill-extrusion-height': ESPESSURA_PISO + CATEGORIAS.circulacao.altura}});
    mapa.addLayer({id: `${p.id}-degraus`, type: 'fill-extrusion', source: `int-${p.id}`, filter: doAndar('degrau'), ...base,
      paint: {'fill-extrusion-color': CATEGORIAS.escada.cor, 'fill-extrusion-base': ESPESSURA_PISO,
        'fill-extrusion-height': ['+', ESPESSURA_PISO + 0.2, ['*', ['get', 'subida'], 2.6]],
        'fill-extrusion-vertical-gradient': true}});
  }
}

const camadasDe = (id) => [`${id}-piso`, `${id}-salas`, `${id}-portas`, `${id}-degraus`];

function filtrarAndar(p) {
  for (const t of ['piso', 'salas', 'portas', 'degraus']) {
    const tipo = {piso: 'piso', salas: 'ambiente', portas: 'porta', degraus: 'degrau'}[t];
    mapa.setFilter(`${p.id}-${t}`, ['all', ['==', ['get', 'tipo'], tipo], ['==', ['get', 'andar'], p.andar]]);
  }
}

/* ---------------------------------------------------------------- entrar e sair do prédio */

function entrar(id) {
  if (dentro === id) return;
  if (dentro) sair(false);
  const p = plantas.get(id);
  if (!p) return;
  dentro = id;
  mapa.setFeatureState({source: 'campus', id: p.predio.properties.id}, {dentro: true});
  mapa.setFilter('predio-aberto', ['==', ['get', 'id'], p.predio.properties.id]);
  for (const c of camadasDe(id)) mapa.setLayoutProperty(c, 'visibility', 'visible');
  $('dentro-nome').textContent = p.titulo ? `${p.nome} · ${p.titulo}` : p.nome;
  $('dentro').hidden = false;
  montarAndares(p);
  atualizarRotulosPredio();
  atualizarSalas();
  dica('Toque numa sala para ver detalhes e fotografar');
}

function sair(comCamera = true) {
  if (!dentro) return;
  const p = plantas.get(dentro);
  mapa.setFeatureState({source: 'campus', id: p.predio.properties.id}, {dentro: false});
  mapa.setFilter('predio-aberto', ['==', ['get', 'id'], '']);
  for (const c of camadasDe(dentro)) mapa.setLayoutProperty(c, 'visibility', 'none');
  if (selecao?.tipo === 'sala' && selecao.predio === dentro) fecharCartao();
  dentro = null;
  $('dentro').hidden = true;
  marcasSala.forEach((m) => m.remove());
  marcasSala = [];
  atualizarRotulosPredio();
  dica('Toque num prédio ou aproxime para ver por dentro');
  if (comCamera && mapa.getZoom() > ZOOM_SAI - 0.4) {
    mapa.easeTo({zoom: 17.2, duration: reduzMovimento ? 0 : 700});
  }
}

function montarAndares(p) {
  const box = $('andares');
  box.replaceChildren();
  box.hidden = p.andares.length < 2;
  // Andar mais alto à direita, como a leitura natural "térreo, superior".
  for (const a of p.andares) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = a.nome;
    b.dataset.nivel = a.nivel;
    b.setAttribute('aria-pressed', String(a.nivel === p.andar));
    b.addEventListener('click', () => trocarAndar(a.nivel));
    box.append(b);
  }
}

function trocarAndar(nivel) {
  const p = plantas.get(dentro);
  if (!p || p.andar === nivel) return;
  p.andar = nivel;
  filtrarAndar(p);
  $('andares').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.nivel) === nivel)));
  if (selecao?.tipo === 'sala' && selecao.andar !== nivel) fecharCartao();
  atualizarSalas();
}

/* Decide sozinho, pelo zoom e pelo centro da tela, se está dentro de um prédio. */
function conferirDentro() {
  const z = mapa.getZoom();
  const c = mapa.getCenter().toArray();
  if (dentro) {
    const p = plantas.get(dentro);
    const anel = anelExterno(p.predio);
    const longe = !dentroDe(c, anel) && metros(c, centro(anel)) > 70;
    if (z < ZOOM_SAI || longe) sair(false);
    return;
  }
  if (z < ZOOM_ENTRA) return;
  for (const p of plantas.values()) {
    const anel = anelExterno(p.predio);
    if (dentroDe(c, anel) || metros(c, centro(anel)) < 25) { entrar(p.id); return; }
  }
}

/* ---------------------------------------------------------------- rótulos */

function marcaPredio(f) {
  const p = f.properties;
  const planta = p.predio && plantas.get(p.predio);
  const el = document.createElement('button');
  el.type = 'button';
  el.className = 'cp-label' + (planta ? '' : ' sem-planta');
  if (planta) {
    const ico = document.createElement('span');
    ico.className = 'ico';
    ico.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"><path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/></svg>';
    el.append(ico);
  }
  el.append(planta ? planta.nome : nomeCurto(p.nome));
  el.setAttribute('aria-label', `${p.nome}${planta ? ', com mapa interno' : ''}`);
  el.addEventListener('click', (ev) => { ev.stopPropagation(); selecionarPredio(f, true); });
  const m = new maplibregl.Marker({element: el, anchor: 'bottom', offset: [0, -4]}).setLngLat(centro(anelExterno(f)));
  m.feicao = f;
  m.importante = Boolean(planta);
  // Nome genérico do OSM ("oficina", "laboratório", "lab") só aparece de perto.
  m.generico = !planta && /^(lab|laborat[oó]rio|oficina)$/i.test((p.nome || '').trim());
  return m;
}

function montarRotulosPredio() {
  marcasPredio = campus.features
    .filter((f) => f.properties.tipo === 'predio' && (f.properties.nome || f.properties.predio) || f.properties.tipo === 'quadra')
    .map(marcaPredio);
  atualizarRotulosPredio();
}

function atualizarRotulosPredio() {
  const z = mapa.getZoom();
  for (const m of marcasPredio) {
    const aberto = dentro && m.feicao.properties.predio === dentro;
    const minimo = m.importante ? ZOOM_PREDIOS - 1.6 : m.generico ? 17.4 : ZOOM_PREDIOS + 0.6;
    const mostra = !aberto && z >= minimo;
    if (mostra && !m._map) m.addTo(mapa);
    if (!mostra && m._map) m.remove();
    m.getElement().classList.toggle('ativo', selecao?.tipo === 'predio' && selecao.id === m.feicao.properties.id);
  }
  requestAnimationFrame(() => evitarSobreposicao(marcasPredio.filter((m) => m._map), (m) => (m.importante ? 2 : 1)));
}

function marcaSala(p, f) {
  const props = f.properties;
  const info = infoDe(props);
  const el = document.createElement('div');
  el.className = 'cp-room';
  if (DISCRETOS.has(props.categoria)) el.classList.add('discreto');
  if (info.icone) {
    const ico = document.createElement('span');
    ico.className = 'ico';
    ico.style.background = info.cor === '#fbf8f1' ? '#9fd1c0' : info.cor;
    ico.innerHTML = ICONES[info.icone];
    el.append(ico);
  }
  const nome = document.createElement('span');
  nome.className = 'nome';
  nome.textContent = props.nome;
  el.append(nome);
  el.addEventListener('click', (ev) => { ev.stopPropagation(); selecionarSala(p.id, props.id); });
  const m = new maplibregl.Marker({element: el, anchor: 'center'}).setLngLat(rotuloDe(f));
  m.sala = props.id;
  m.peso = (info.icone ? 1e6 : 0) + (DISCRETOS.has(props.categoria) ? -1e6 : 0) + (props.area_m2 || 0);
  return m;
}

function atualizarSalas() {
  marcasSala.forEach((m) => m.remove());
  marcasSala = [];
  if (!dentro || mapa.getZoom() < ZOOM_SALAS) return;
  const p = plantas.get(dentro);
  marcasSala = p.doc.features
    .filter((f) => f.properties.tipo === 'ambiente' && f.properties.andar === p.andar && f.properties.nomeado)
    .map((f) => marcaSala(p, f).addTo(mapa));
  marcarSalaAtiva();
}

function marcarSalaAtiva() {
  for (const m of marcasSala) m.getElement().classList.toggle('ativo', selecao?.tipo === 'sala' && selecao.id === m.sala);
  requestAnimationFrame(() => evitarSobreposicao(marcasSala, (m) => (selecao?.id === m.sala ? 1e9 : m.peso), '.nome'));
}

/* Nome que encostaria em outro some (o mais importante fica). */
function evitarSobreposicao(marcas, peso, parte = null) {
  const ocupados = [];
  for (const m of [...marcas].sort((a, b) => peso(b) - peso(a))) {
    const el = parte ? m.getElement().querySelector(parte) : m.getElement();
    if (!el) continue;
    el.style.visibility = '';
    const r = el.getBoundingClientRect();
    if (!r.width) continue;
    const bate = ocupados.some((o) => r.left < o.right + 4 && r.right > o.left - 4 && r.top < o.bottom + 2 && r.bottom > o.top - 2);
    if (bate) el.style.visibility = 'hidden';
    else ocupados.push(r);
  }
}

/* ---------------------------------------------------------------- seleção e cartão */

function limparSelecao() {
  if (!selecao) return;
  if (selecao.tipo === 'predio') mapa.setFeatureState({source: 'campus', id: selecao.id}, {ativo: false});
  if (selecao.tipo === 'sala') mapa.setFeatureState({source: `int-${selecao.predio}`, id: selecao.id}, {sel: false});
  selecao = null;
}

function mostrar(id, visivel) { $(id).hidden = !visivel; }

function selecionarPredio(f, voar = false) {
  limparSelecao();
  const p = f.properties;
  const planta = p.predio && plantas.get(p.predio);
  selecao = {tipo: 'predio', id: p.id};
  mapa.setFeatureState({source: 'campus', id: p.id}, {ativo: true});
  $('c-tipo').textContent = planta ? 'Prédio com mapa interno' : (p.tipo === 'quadra' ? 'Área esportiva' : 'Prédio');
  $('c-tipo').style.background = planta ? '#f3e3bd' : '';
  $('c-nome').textContent = planta && planta.titulo ? `${planta.nome} · ${planta.titulo}` : (p.nome || 'Prédio sem nome');
  const partes = [];
  if (p.andares) partes.push(p.andares === 1 ? '1 pavimento' : `${p.andares} pavimentos`);
  if (p.altura) partes.push(`cerca de ${Math.round(p.altura)} m de altura`);
  if (planta) partes.push(`${planta.doc.features.filter((x) => x.properties.tipo === 'ambiente' && x.properties.nomeado).length} ambientes`);
  $('c-info').textContent = partes.join(' · ');
  mostrar('c-entrar', Boolean(planta));
  mostrar('c-fotografar', false);
  mostrar('c-ficha', Boolean(planta));
  $('c-ficha').textContent = 'Abrir o mapa interno completo';
  $('c-ficha').href = planta ? `/planta?predio=${encodeURIComponent(planta.id)}` : '/planta';
  mostrar('c-coletar', !planta);
  $('c-nota').hidden = Boolean(planta);
  $('c-nota').textContent = 'Este prédio ainda não tem planta interna no mapa. A coleta funciona normalmente pelo GPS.';
  $('cartao').hidden = false;
  atualizarRotulosPredio();
  history.replaceState(null, '', `#${planta ? planta.id : ''}`);
  if (voar) {
    const [[o, s], [l, n]] = caixa([anelExterno(f)]);
    mapa.fitBounds([[o, s], [l, n]], {padding: margemCartao(), maxZoom: 17.6, pitch: tresD ? INCLINACAO : 0,
      bearing: mapa.getBearing(), duration: reduzMovimento ? 0 : 900});
  }
}

function selecionarSala(predioId, salaId, voar = false) {
  const p = plantas.get(predioId);
  const f = p?.doc.features.find((x) => x.properties.tipo === 'ambiente' && x.properties.id === salaId);
  if (!f) return;
  limparSelecao();
  if (dentro !== predioId) entrar(predioId);
  if (p.andar !== f.properties.andar) trocarAndar(f.properties.andar);
  selecao = {tipo: 'sala', id: salaId, predio: predioId, andar: f.properties.andar};
  mapa.setFeatureState({source: `int-${predioId}`, id: salaId}, {sel: true});
  const props = f.properties;
  const info = infoDe(props);
  const andar = p.andares.find((a) => a.nivel === props.andar)?.nome || '';
  $('c-tipo').textContent = info.um;
  $('c-tipo').style.background = info.cor;
  $('c-nome').textContent = props.nome;
  $('c-info').textContent = `${p.nome} · ${andar} · cerca de ${Math.round(props.area_m2)} m² · código ${props.id}`;
  mostrar('c-entrar', false);
  mostrar('c-fotografar', true);
  $('c-fotografar').href = `/coleta?predio=${encodeURIComponent(predioId)}&sala=${encodeURIComponent(salaId)}`;
  mostrar('c-ficha', true);
  $('c-ficha').textContent = 'Fotos e propostas desta sala';
  $('c-ficha').href = `/planta?predio=${encodeURIComponent(predioId)}#${encodeURIComponent(salaId)}`;
  mostrar('c-coletar', false);
  $('c-nota').hidden = true;
  $('cartao').hidden = false;
  marcarSalaAtiva();
  history.replaceState(null, '', `#${predioId}/${salaId}`);
  if (voar) {
    mapa.easeTo({center: rotuloDe(f), zoom: Math.max(mapa.getZoom(), 19.4), padding: margemCartao(),
      duration: reduzMovimento ? 0 : 900});
  }
}

function fecharCartao() {
  limparSelecao();
  $('cartao').hidden = true;
  atualizarRotulosPredio();
  marcarSalaAtiva();
  history.replaceState(null, '', dentro ? `#${dentro}` : location.pathname);
}

function margemCartao() {
  const largo = innerWidth >= 900;
  const alto = $('cartao').hidden ? 0 : $('cartao').getBoundingClientRect().height;
  return largo ? {top: 90, bottom: 40, left: 40, right: 420} : {top: 120, bottom: 30 + alto, left: 30, right: 30};
}

function irParaPredio(id) {
  const p = plantas.get(id);
  if (!p) return;
  const [[o, s], [l, n]] = caixa([anelExterno(p.predio)]);
  fecharCartao();
  mapa.fitBounds([[o, s], [l, n]], {padding: {top: 120, bottom: 40, left: 30, right: 30}, maxZoom: 19.2,
    pitch: tresD ? INCLINACAO : 0, bearing: mapa.getBearing(), duration: reduzMovimento ? 0 : 1100});
  mapa.once('moveend', () => { if (mapa.getZoom() < ZOOM_ENTRA) mapa.easeTo({zoom: ZOOM_ENTRA + 0.3, duration: 300}); entrar(id); });
}

/* ---------------------------------------------------------------- busca */

function indiceBusca() {
  const itens = [];
  for (const f of campus.features) {
    const p = f.properties;
    if (p.tipo !== 'predio' && p.tipo !== 'quadra') continue;
    const planta = p.predio && plantas.get(p.predio);
    const nome = planta ? `${planta.nome} · ${planta.titulo}` : p.nome;
    if (!nome) continue;
    itens.push({rotulo: nome, extra: planta ? 'mapa interno' : 'prédio', cor: planta ? '#f3e3bd' : '#d8d5cc',
      chave: semAcento(`${nome} ${p.nome || ''}`), ir: () => selecionarPredio(f, true)});
  }
  for (const p of plantas.values()) {
    for (const f of p.doc.features) {
      const s = f.properties;
      if (s.tipo !== 'ambiente' || !s.nomeado) continue;
      const andar = p.andares.find((a) => a.nivel === s.andar)?.nome || '';
      const info = CATEGORIAS[s.categoria] || CATEGORIAS.outro;
      itens.push({rotulo: s.nome, extra: `${p.nome} · ${andar}`, cor: info.cor,
        chave: semAcento(`${s.nome} ${info.um} ${s.id} ${p.nome}`), ir: () => selecionarSala(p.id, s.id, true)});
    }
  }
  return itens;
}

function montarBusca() {
  const itens = indiceBusca();
  const campo = $('busca'), lista = $('resultados');
  let achados = [], atual = -1;
  const desenhar = () => {
    lista.replaceChildren(...(achados.length ? achados.map((it, i) => {
      const li = document.createElement('li');
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(i === atual));
      const cor = document.createElement('i');
      cor.style.background = it.cor;
      const extra = document.createElement('small');
      extra.textContent = it.extra;
      li.append(cor, it.rotulo, extra);
      li.addEventListener('mousedown', (ev) => { ev.preventDefault(); escolher(i); });
      return li;
    }) : [Object.assign(document.createElement('li'), {className: 'vazio', textContent: 'Nada encontrado'})]));
    lista.hidden = !campo.value.trim();
    campo.setAttribute('aria-expanded', String(!lista.hidden));
  };
  const escolher = (i) => {
    const it = achados[i];
    if (!it) return;
    campo.value = '';
    lista.hidden = true;
    campo.blur();
    it.ir();
  };
  campo.addEventListener('input', () => {
    const termos = semAcento(campo.value).split(/\s+/).filter(Boolean);
    achados = termos.length ? itens.filter((it) => termos.every((t) => it.chave.includes(t))).slice(0, 10) : [];
    atual = achados.length ? 0 : -1;
    desenhar();
  });
  campo.addEventListener('keydown', (ev) => {
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      if (!achados.length) return;
      atual = (atual + (ev.key === 'ArrowDown' ? 1 : achados.length - 1)) % achados.length;
      desenhar();
    } else if (ev.key === 'Enter') {
      ev.preventDefault();
      escolher(Math.max(0, atual));
    } else if (ev.key === 'Escape') {
      campo.value = '';
      lista.hidden = true;
    }
  });
  campo.addEventListener('blur', () => setTimeout(() => { lista.hidden = true; }, 150));
}

/* ---------------------------------------------------------------- câmera e controles */

function caixaCampus() {
  return caixa([anelExterno(campus.features.find((f) => f.properties.tipo === 'campus'))]);
}

// Abertura: a área construída, não o terreno todo do campus (que inclui o cerrado ao sul).
function caixaInicial() {
  return campus.properties.construido || caixaCampus();
}

function visaoGeral(animar = true) {
  if (dentro) sair(false);
  fecharCartao();
  const largo = innerWidth >= 900;
  mapa.fitBounds(caixaInicial(), {padding: largo ? {top: 90, bottom: 50, left: 60, right: 60} : {top: 100, bottom: 70, left: 16, right: 16},
    bearing: RUMO, pitch: tresD ? INCLINACAO : 0, duration: animar && !reduzMovimento ? 1200 : 0});
  // Tela em pé: o campus é largo e ficaria miúdo; corta um pouco das bordas (estacionamento, cerrado).
  if (innerHeight > innerWidth * 1.2) {
    mapa.once('moveend', () => mapa.easeTo({zoom: mapa.getZoom() + 0.45, duration: animar && !reduzMovimento ? 400 : 0}));
  }
}

let temporizadorDica;
function dica(texto) {
  const el = $('dica');
  el.textContent = texto;
  el.classList.remove('sumir');
  clearTimeout(temporizadorDica);
  temporizadorDica = setTimeout(() => el.classList.add('sumir'), 6000);
}

function aplicarHash() {
  const [predio, sala] = decodeURIComponent(location.hash.slice(1)).split('/');
  if (!predio || !plantas.has(predio)) return false;
  if (sala) {
    const p = plantas.get(predio);
    const f = p.doc.features.find((x) => x.properties.tipo === 'ambiente' && x.properties.id === sala);
    if (f) {
      entrar(predio);
      selecionarSala(predio, sala);
      mapa.jumpTo({center: rotuloDe(f), zoom: 19.4, pitch: tresD ? INCLINACAO : 0, bearing: RUMO, padding: margemCartao()});
      atualizarSalas();
      return true;
    }
  }
  const [[o, s], [l, n]] = caixa([anelExterno(plantas.get(predio).predio)]);
  mapa.fitBounds([[o, s], [l, n]], {padding: 60, bearing: RUMO, pitch: INCLINACAO, duration: 0, maxZoom: 19});
  if (mapa.getZoom() < ZOOM_ENTRA) mapa.jumpTo({zoom: ZOOM_ENTRA + 0.2});
  entrar(predio);
  return true;
}

/* ---------------------------------------------------------------- início */

async function iniciar() {
  await carregar();
  maplibregl.setWorkerUrl('/assets/vendor/maplibre/maplibre-gl-csp-worker.js');
  const satAttr = config.satellite_attribution || 'Imagem © Esri, Maxar, Earthstar Geographics';
  const opcoes = {
    container: 'mapa',
    style: {
      version: 8,
      sources: {
        sat: {type: 'raster', tiles: [config.satellite_url || '/tiles/sat/{z}/{x}/{y}.jpg'], tileSize: 256,
          minzoom: 13, maxzoom: config.satellite_max_zoom || 19, attribution: satAttr},
      },
      layers: [
        {id: 'fundo', type: 'background', paint: {'background-color': '#5f6b57'}},
        // Satélite um pouco mais calmo: os prédios e caminhos precisam saltar aos olhos.
        {id: 'satelite', type: 'raster', source: 'sat',
          paint: {'raster-saturation': -0.3, 'raster-brightness-max': 0.86, 'raster-contrast': -0.05, 'raster-fade-duration': 120}},
      ],
    },
    bounds: caixaInicial(),
    fitBoundsOptions: {padding: 20},
    bearing: reduzMovimento ? RUMO : 0,
    pitch: reduzMovimento ? INCLINACAO : 0,
    maxPitch: 70,
    minZoom: 14,
    maxZoom: 21,
    maxBounds: [[caixaCampus()[0][0] - 0.01, caixaCampus()[0][1] - 0.008], [caixaCampus()[1][0] + 0.01, caixaCampus()[1][1] + 0.008]],
    attributionControl: {compact: true},
    antialias: true,
    pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
  };
  try {
    mapa = new maplibregl.Map(opcoes);
  } catch {
    $('mapa').replaceChildren();
    mapa = new maplibregl.Map({...opcoes, antialias: false});
  }
  mapa.on('error', () => { /* mosaico de satélite que falha (offline) não derruba o mapa */ });

  mapa.on('load', () => {
    montarCampus();
    montarInteriores();
    montarRotulosPredio();
    montarBusca();
    if (!aplicarHash()) visaoGeral(true);
    dica('Toque num prédio ou aproxime para ver por dentro');

    let pendente = false;
    mapa.on('move', () => {
      if (pendente) return;
      pendente = true;
      requestAnimationFrame(() => { pendente = false; conferirDentro(); });
    });
    mapa.on('zoomend', () => { atualizarRotulosPredio(); atualizarSalas(); });
    mapa.on('moveend', () => {
      if (dentro && !marcasSala.length && mapa.getZoom() >= ZOOM_SALAS) atualizarSalas();
      requestAnimationFrame(() => {
        evitarSobreposicao(marcasPredio.filter((m) => m._map), (m) => (m.importante ? 2 : 1));
        marcarSalaAtiva();
      });
      $('bussola').querySelector('svg').style.transform = `rotate(${-mapa.getBearing()}deg)`;
    });
    mapa.on('rotate', () => { $('bussola').querySelector('svg').style.transform = `rotate(${-mapa.getBearing()}deg)`; });

    mapa.on('click', (ev) => {
      if (dentro) {
        const sala = mapa.queryRenderedFeatures(ev.point, {layers: [`${dentro}-salas`]})[0];
        if (sala) { selecionarSala(dentro, sala.properties.id); return; }
      }
      const predio = mapa.queryRenderedFeatures(ev.point, {layers: ['predios', 'quadra']})[0];
      if (predio) {
        const f = campus.features.find((x) => x.properties.id === predio.properties.id && x.properties.tipo === predio.properties.tipo)
          || campus.features.find((x) => x.properties.tipo === 'quadra');
        if (f) { selecionarPredio(f); return; }
      }
      fecharCartao();
    });
    for (const camada of ['predios', 'quadra', ...[...plantas.keys()].map((id) => `${id}-salas`)]) {
      mapa.on('mouseenter', camada, () => { mapa.getCanvas().style.cursor = 'pointer'; });
      mapa.on('mouseleave', camada, () => { mapa.getCanvas().style.cursor = ''; });
    }
  });

  $('c-fechar').addEventListener('click', fecharCartao);
  $('c-entrar').addEventListener('click', () => {
    const f = campus.features.find((x) => x.properties.id === selecao?.id);
    if (f?.properties.predio) irParaPredio(f.properties.predio);
  });
  $('sair').addEventListener('click', () => sair(true));
  $('bussola').addEventListener('click', () => visaoGeral(true));
  $('perspectiva').addEventListener('click', () => {
    tresD = !tresD;
    $('perspectiva').setAttribute('aria-pressed', String(tresD));
    $('perspectiva').textContent = tresD ? '3D' : '2D';
    mapa.easeTo({pitch: tresD ? INCLINACAO : 0, duration: reduzMovimento ? 0 : 600});
  });
  addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && !$('cartao').hidden) fecharCartao();
  });
}

iniciar().catch(() => {
  $('dica').textContent = 'Não foi possível abrir o mapa do campus. A coleta continua em /coleta.';
});
