/* Editor do mapa interno: desenha e ajusta os blocos (salas) de cada andar,
   por cima da planta do prédio (PDF/imagem) ou do mapa da rua.
   Tudo fica no servidor (/api/plantas). Quem salvar uma versão antiga recebe aviso
   em vez de apagar o trabalho de outra pessoa. */

import {CENTRO_FGA, areaAnel, caixaDe, cantosFundo, plano} from '../shared/geoplanta.ts';
import {CATEGORIAS as TIPOS} from '../shared/ambientes.ts';
import maplibregl, {type MapLibre} from '../shared/maplibre.ts';
import {$, msg, type Json} from '../shared/dom.ts';
import type {Anel, Caixa, Colecao, Feicao, LngLat} from '../shared/tipos.ts';
import type {Fundo, Plano} from '../shared/geoplanta.ts';

// O mapa do prédio como vem de /api/plantas/<id>: as propriedades sempre existem.
type DocPlanta = Colecao & {properties: Json};
type Ponto = LngLat;
interface MetaFundo extends Fundo {opacidade: number; versao?: number}

// Mesma lista do mapa interno e do campus (ambientes.ts): categoria nova aparece nos três.
const CATEGORIAS: [string, string, string][] = Object.entries(TIPOS).map(([valor, info]) => [valor, info.um, info.cor]);
const GRADE = 0.25;  // metros: tudo encaixa nessa grade, os blocos ficam alinhados

const params = new URLSearchParams(location.search);
let predioId = params.get('predio') || 'ued';
let mapa!: MapLibre.Map, doc!: DocPlanta, versao = 0, andar = 0, selecionado: string | null = null, modo = 'selecionar', sujo = false, origem: LngLat = CENTRO_FGA;
let arraste: Json = null, rotulos: MapLibre.Marker[] = [], alcas: MapLibre.Marker[] = [], alcasFundo: MapLibre.Marker[] = [], podeEditar = true;
let timerRotulos: ReturnType<typeof setTimeout> | undefined;

/* ---------------------------------------------------------------- estado */

function ambientes(nivel = andar) {
  return doc.features.filter((f) => f.properties.tipo === 'ambiente' && f.properties.andar === nivel);
}

function achar(id: string | null): Feicao | undefined {
  return doc.features.find((f) => f.properties.tipo === 'ambiente' && f.properties.id === id);
}

function fundoAtual(): MetaFundo | null {
  return doc.properties.fundos?.[andar] || null;
}

/* Desenho alinhado com a planta: a grade gira junto com o fundo do andar. */
function planoAtual() {
  return plano(origem, fundoAtual()?.rotacao ?? doc.properties.grade ?? 0);
}

/* Move e gira tudo junto: salas de todos os andares, pisos e plantas de fundo. */
function transformarTudo(mudar: (c: LngLat) => LngLat): void {
  for (const f of doc.features) {
    f.geometry.coordinates = f.geometry.coordinates.map((anel: Anel) => anel.map(mudar));
    if (f.properties.rotulo) f.properties.rotulo = mudar(f.properties.rotulo);
  }
  for (const meta of Object.values(doc.properties.fundos || {}) as MetaFundo[]) meta.centro = mudar(meta.centro);
}

function girarTudo(graus: number): void {
  const antes = plano(origem, 0), depois = plano(origem, graus);
  transformarTudo((c) => depois.paraLonLat(antes.paraLocal(c)));
  for (const meta of Object.values(doc.properties.fundos || {}) as MetaFundo[]) meta.rotacao = ((meta.rotacao + graus + 540) % 360) - 180;
  doc.properties.grade = (((doc.properties.grade || 0) + graus + 540) % 360) - 180;
  marcarSujo();
  redesenhar();
  atualizarFundo();
  selecionar(selecionado);
}

const encaixa = (v: number) => Math.round(v / GRADE) * GRADE;

function marcarSujo(valor = true) {
  sujo = valor;
  $('estado').textContent = valor ? 'Alterações não salvas' : versao ? `Salvo · versão ${versao}` : 'Sem alterações';
  $('estado').classList.toggle('sujo', valor);
  $('salvar').disabled = !valor || !podeEditar;
}

// Erro do servidor em texto: o 422 da validação vem como lista [{msg}], o resto como texto.
function motivo(corpo: Json, status: number): string {
  const detail = corpo?.detail;
  if (Array.isArray(detail)) return detail.map((d: Json) => d?.msg).filter(Boolean).join('; ') || `erro ${status}`;
  return typeof detail === 'string' && detail ? detail : `erro ${status}`;
}

function mostrarErro(texto: string): void {
  $('erro').hidden = !texto;
  $('erro').textContent = texto || '';
}

/* ---------------------------------------------------------------- geometria */

function retangulo(p: Plano, [x0, y0]: Ponto, [x1, y1]: Ponto): Anel[] {
  const [a, b] = [Math.min(x0, x1), Math.max(x0, x1)];
  const [c, d] = [Math.min(y0, y1), Math.max(y0, y1)];
  const anel = ([[a, d], [b, d], [b, c], [a, c], [a, d]] as Ponto[]).map((pt) => p.paraLonLat(pt));
  return [anel];
}

function recalcular(f: Feicao): void {
  const [externo, ...furos] = f.geometry.coordinates as Anel[];
  f.properties.area_m2 = Math.round((areaAnel(externo) - furos.reduce((s, a) => s + areaAnel(a), 0)) * 10) / 10;
  const p = planoAtual();
  const pts = externo.slice(0, -1).map((c) => p.paraLocal(c));
  const caixa = caixaDe(pts)!;
  f.properties.rotulo = p.paraLonLat([(caixa[0][0] + caixa[1][0]) / 2, (caixa[0][1] + caixa[1][1]) / 2]);
}

/* Retângulo alinhado à grade atual: só esses ganham alças de canto. */
function cantosSeRetangulo(f: Feicao): Ponto[] | null {
  const aneis = f.geometry.coordinates as Anel[];
  if (aneis.length !== 1 || aneis[0].length !== 5) return null;
  const p = planoAtual();
  const pts = aneis[0].slice(0, 4).map((c) => p.paraLocal(c));
  for (let i = 0; i < 4; i++) {
    const [a, b] = [pts[i], pts[(i + 1) % 4]];
    if (Math.abs(a[0] - b[0]) > 0.05 && Math.abs(a[1] - b[1]) > 0.05) return null;
  }
  return pts;
}

function proximoCodigo(nivel: number): string {
  const codigo = doc.properties.andares.find((a: Json) => a.nivel === nivel)?.codigo || 'A';
  const padrao = new RegExp(`^${codigo}-(\\d+)$`);
  const usados = doc.features.map((f) => padrao.exec(f.properties.id || '')).filter((m): m is RegExpExecArray => Boolean(m)).map((m) => Number(m[1]));
  return `${codigo}-${String(Math.max(0, ...usados) + 1).padStart(3, '0')}`;
}

/* ---------------------------------------------------------------- mapa */

function corPorCategoria(): Json {
  const expr: unknown[] = ['match', ['get', 'categoria']];
  for (const [valor, , cor] of CATEGORIAS) expr.push(valor, cor);
  expr.push('#dad6cd');
  return expr;
}

function filtroAndar(tipo: string): Json {
  return ['all', ['==', ['get', 'tipo'], tipo], ['==', ['get', 'andar'], andar]];
}

function montarCamadas() {
  mapa.addSource('planta', {type: 'geojson', data: doc as GeoJSON.FeatureCollection});
  mapa.addSource('desenho', {type: 'geojson', data: {type: 'FeatureCollection', features: []}});
  mapa.addLayer({id: 'piso', type: 'fill', source: 'planta', filter: filtroAndar('piso'),
    paint: {'fill-color': '#cfc8bb', 'fill-opacity': 0.3}});
  mapa.addLayer({id: 'amb', type: 'fill', source: 'planta', filter: filtroAndar('ambiente'),
    paint: {'fill-color': corPorCategoria(), 'fill-opacity': 0.62}});
  mapa.addLayer({id: 'amb-linha', type: 'line', source: 'planta', filter: filtroAndar('ambiente'),
    paint: {'line-color': '#2f3d36', 'line-width': 1}});
  mapa.addLayer({id: 'amb-sel', type: 'line', source: 'planta', filter: ['==', ['get', 'id'], ''],
    paint: {'line-color': '#c8372d', 'line-width': 3}});
  mapa.addLayer({id: 'desenho', type: 'fill', source: 'desenho', paint: {'fill-color': '#1767b3', 'fill-opacity': 0.35}});
  mapa.addLayer({id: 'desenho-linha', type: 'line', source: 'desenho',
    paint: {'line-color': '#1767b3', 'line-width': 2, 'line-dasharray': [2, 1]}});
}

function redesenhar() {
  (mapa.getSource('planta') as MapLibre.GeoJSONSource | undefined)?.setData(doc as GeoJSON.FeatureCollection);
  clearTimeout(timerRotulos);
  timerRotulos = setTimeout(atualizarRotulos, 120);
}

function atualizarRotulos() {
  rotulos.forEach((m) => m.remove());
  rotulos = ambientes().filter((f) => f.properties.rotulo).map((f) => {
    const el = document.createElement('div');
    el.className = 'ed-rotulo';
    el.textContent = f.properties.nome || f.properties.id;
    return new maplibregl.Marker({element: el}).setLngLat(f.properties.rotulo).addTo(mapa);
  });
}

function aplicarFiltros() {
  mapa.setFilter('piso', filtroAndar('piso'));
  mapa.setFilter('amb', filtroAndar('ambiente'));
  mapa.setFilter('amb-linha', filtroAndar('ambiente'));
}

/* ---------------------------------------------------------------- planta de fundo */

function atualizarFundo(recriar = false) {
  const meta = fundoAtual();
  const existe = mapa.getSource('fundo-planta');
  if (existe && (recriar || !meta)) {
    mapa.removeLayer('fundo-planta');
    mapa.removeSource('fundo-planta');
  }
  alcasFundo.forEach((m) => m.remove());
  alcasFundo = [];
  $('f-ajustes').hidden = !meta;
  if (!meta) return;
  if (mapa.getSource('fundo-planta')) {
    (mapa.getSource('fundo-planta') as MapLibre.ImageSource).setCoordinates(cantosFundo(meta));
    mapa.setPaintProperty('fundo-planta', 'raster-opacity', meta.opacidade);
  } else {
    mapa.addSource('fundo-planta', {type: 'image', coordinates: cantosFundo(meta),
      url: `/api/plantas/${encodeURIComponent(predioId)}/fundos/${andar}?v=${meta.versao || 1}`});
    mapa.addLayer({id: 'fundo-planta', type: 'raster', source: 'fundo-planta',
      paint: {'raster-opacity': meta.opacidade, 'raster-fade-duration': 0}}, 'piso');
  }
  $('f-largura').value = meta.largura_m.toFixed(1);
  $('f-rotacao').value = meta.rotacao.toFixed(1);
  $('f-opacidade').value = String(meta.opacidade);
  if (!podeEditar) return;
  // ✥ no centro move a planta; ◢ no canto gira e muda a escala.
  const centro = alca('✥', true).setLngLat(meta.centro).addTo(mapa);
  centro.on('drag', () => { meta.centro = centro.getLngLat().toArray() as LngLat; moverFundo(); });
  centro.on('dragend', () => marcarSujo());
  const canto = alca('◢', true).setLngLat(cantosFundo(meta)[1]).addTo(mapa);
  canto.on('drag', () => {
    const [x, y] = plano(meta.centro, 0).paraLocal(canto.getLngLat().toArray() as LngLat);
    const base = Math.atan2(meta.proporcao, 1);
    meta.largura_m = Math.min(3000, Math.max(2, (2 * Math.hypot(x, y)) / Math.hypot(1, meta.proporcao)));
    let graus = ((base - Math.atan2(y, x)) * 180) / Math.PI;
    graus = ((graus + 540) % 360) - 180;
    meta.rotacao = Math.round(graus * 10) / 10;
    moverFundo(false);
  });
  canto.on('dragend', () => { marcarSujo(); atualizarFundo(); selecionar(selecionado); });
  alcasFundo = [centro, canto];
}

function moverFundo(moverCanto = true): void {
  const meta = fundoAtual()!;
  (mapa.getSource('fundo-planta') as MapLibre.ImageSource | undefined)?.setCoordinates(cantosFundo(meta));
  $('f-largura').value = meta.largura_m.toFixed(1);
  $('f-rotacao').value = meta.rotacao.toFixed(1);
  if (moverCanto && alcasFundo[1]) alcasFundo[1].setLngLat(cantosFundo(meta)[1]);
  if (!moverCanto && alcasFundo[0]) alcasFundo[0].setLngLat(meta.centro);
}

function alca(texto: string, fundo = false): MapLibre.Marker {
  const el = document.createElement('div');
  el.className = fundo ? 'ed-alca fundo' : 'ed-alca';
  el.textContent = texto;
  return new maplibregl.Marker({element: el, draggable: true});
}

function larguraVisivel() {
  const b = mapa.getBounds();
  const p = plano(mapa.getCenter().toArray() as LngLat);
  return Math.abs(p.paraLocal([b.getEast(), b.getCenter().lat])[0] - p.paraLocal([b.getWest(), b.getCenter().lat])[0]);
}

// O leitor de PDF (~1 MB) só baixa quando alguém escolhe um PDF como planta de fundo.
async function carregarPdfJs() {
  try {
    const [pdfjs, worker] = await Promise.all([import('pdfjs-dist'), import('pdfjs-dist/build/pdf.worker.min.js?url')]);
    pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
    return pdfjs;
  } catch {
    throw new Error('não foi possível carregar o leitor de PDF');
  }
}

/* Uma página do PDF vira imagem de até 4000 px no maior lado. */
async function pdfParaImagem(arquivo: File, pagina: number): Promise<Blob | null> {
  const pdfjs = await carregarPdfJs();
  const pdf = await pdfjs.getDocument({data: await arquivo.arrayBuffer(), isEvalSupported: false}).promise;
  if (pagina > pdf.numPages) throw new Error(`o PDF tem ${pdf.numPages} página(s)`);
  const page = await pdf.getPage(pagina);
  const base = page.getViewport({scale: 1});
  const escala = Math.min(4000 / Math.max(base.width, base.height), 8);
  const vista = page.getViewport({scale: escala});
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(vista.width);
  canvas.height = Math.round(vista.height);
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({canvasContext: ctx, viewport: vista}).promise;
  return new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/png'));
}

async function enviarFundo() {
  const arquivo = $('f-arquivo').files?.[0];
  if (!arquivo) return;
  mostrarErro('');
  $('estado').textContent = 'Preparando a planta…';
  try {
    const pdf = arquivo.type === 'application/pdf' || /\.pdf$/i.test(arquivo.name);
    const imagem: Blob | null = pdf ? await pdfParaImagem(arquivo, Math.max(1, Number($('f-pagina').value) || 1)) : arquivo;
    $('estado').textContent = 'Enviando a planta…';
    const resposta = await fetch(`/api/plantas/${encodeURIComponent(predioId)}/fundos/${andar}`, {
      method: 'PUT', body: imagem, credentials: 'same-origin',
      headers: {'Content-Type': imagem?.type || 'application/octet-stream'},
    });
    if (!resposta.ok) throw new Error(motivo(await resposta.json().catch(() => ({})), resposta.status));
    const {proporcao} = await resposta.json();
    const antigo = fundoAtual();
    const meta: MetaFundo = antigo
      ? {...antigo, proporcao, versao: (antigo.versao || 1) + 1}
      // O servidor aceita de 1 a 3000 m: muito perto ou muito longe não pode travar o salvamento.
      : {centro: mapa.getCenter().toArray() as LngLat, largura_m: Math.min(3000, Math.max(5, Math.round(larguraVisivel() * 0.7))),
        proporcao, rotacao: 0, opacidade: 0.6, versao: 1};
    doc.properties.fundos = {...(doc.properties.fundos || {}), [andar]: meta};
    atualizarFundo(true);
    marcarSujo();
  } catch (erro) {
    mostrarErro(`Não foi possível usar esta planta: ${msg(erro)}.`);
    marcarSujo(sujo);
  } finally {
    $('f-arquivo').value = '';
  }
}

async function removerFundo() {
  if (!fundoAtual()) return;
  try {
    const resposta = await fetch(`/api/plantas/${encodeURIComponent(predioId)}/fundos/${andar}`, {method: 'DELETE', credentials: 'same-origin'});
    if (!resposta.ok && resposta.status !== 404) throw new Error(`erro ${resposta.status}`);
  } catch (erro) {
    mostrarErro(`Não foi possível remover a planta: ${msg(erro)}.`);
    return;
  }
  delete doc.properties.fundos[andar];
  atualizarFundo();
  marcarSujo();
}

/* ---------------------------------------------------------------- seleção */

function selecionar(id: string | null): void {
  selecionado = id && achar(id) ? id : null;
  mapa.setFilter('amb-sel', ['==', ['get', 'id'], selecionado || '']);
  alcas.forEach((m) => m.remove());
  alcas = [];
  const f = selecionado && achar(selecionado);
  $('sec-ambiente').hidden = !f;
  if (!f) return;
  $('a-nome').value = f.properties.nome || '';
  const categoria = f.properties.categoria || 'outro';
  if (![...$('a-categoria').options].some((op) => op.value === categoria)) {
    // Categoria vinda dos mapas gerados que o editor ainda não conhece: mostra em vez de apagar.
    const op = document.createElement('option');
    op.value = categoria;
    op.textContent = `${categoria} (não listada)`;
    $('a-categoria').append(op);
  }
  $('a-categoria').value = categoria;
  $('a-codigo').textContent = f.properties.id;
  $('a-area').textContent = `cerca de ${Math.round(f.properties.area_m2 || 0)} m²`;
  const cantos = cantosSeRetangulo(f);
  $('a-retangulo').hidden = Boolean(cantos);
  if (!cantos || !podeEditar) return;
  const p = planoAtual();
  alcas = cantos.map((c, i) => {
    const m = alca('').setLngLat(p.paraLonLat(c)).addTo(mapa);
    m.on('drag', () => {
      const oposto = cantos[(i + 2) % 4];
      const novo = p.paraLocal(m.getLngLat().toArray() as LngLat).map(encaixa) as Ponto;
      if (Math.abs(novo[0] - oposto[0]) < 0.5 || Math.abs(novo[1] - oposto[1]) < 0.5) return;
      f.geometry.coordinates = retangulo(p, oposto, novo);
      redesenhar();
    });
    m.on('dragend', () => { recalcular(f); marcarSujo(); redesenhar(); selecionar(f.properties.id); });
    return m;
  });
}

/* ---------------------------------------------------------------- desenhar e mover */

type EventoMapa = MapLibre.MapMouseEvent | MapLibre.MapTouchEvent;

function pontoLocal(ev: EventoMapa): Ponto {
  return planoAtual().paraLocal(ev.lngLat.toArray() as LngLat);
}

function inicio(ev: EventoMapa): void {
  const toques = (ev.originalEvent as TouchEvent).touches;
  if (!podeEditar || (toques && toques.length > 1)) return;
  if (modo === 'desenhar') {
    ev.preventDefault();
    const a = pontoLocal(ev).map(encaixa);
    arraste = {tipo: 'desenho', a, b: a};
    return;
  }
  if (modo === 'tudo') {
    ev.preventDefault();
    arraste = {tipo: 'tudo', a: ev.lngLat.toArray(), feito: [0, 0]};
    return;
  }
  const alvo = mapa.queryRenderedFeatures(ev.point, {layers: ['amb']})[0];
  if (!alvo) return;
  ev.preventDefault();
  if (alvo.properties.id !== selecionado) selecionar(alvo.properties.id);
  const f = achar(alvo.properties.id)!;
  arraste = {tipo: 'mover', f, a: pontoLocal(ev), original: structuredClone(f.geometry.coordinates), moveu: false};
}

function durante(ev: EventoMapa): void {
  if (!arraste) return;
  if (arraste.tipo === 'tudo') {
    const [x, y] = ev.lngLat.toArray();
    const passo = [x - arraste.a[0] - arraste.feito[0], y - arraste.a[1] - arraste.feito[1]];
    arraste.feito = [x - arraste.a[0], y - arraste.a[1]];
    transformarTudo(([lon, lat]) => [lon + passo[0], lat + passo[1]]);
    redesenhar();
    atualizarFundo();
    return;
  }
  const p = planoAtual();
  const b = pontoLocal(ev);
  if (arraste.tipo === 'desenho') {
    arraste.b = b.map(encaixa);
    (mapa.getSource('desenho') as MapLibre.GeoJSONSource).setData({type: 'Feature', properties: {},
      geometry: {type: 'Polygon', coordinates: retangulo(p, arraste.a, arraste.b)}});
    return;
  }
  const dx = encaixa(b[0] - arraste.a[0]), dy = encaixa(b[1] - arraste.a[1]);
  if (!dx && !dy && !arraste.moveu) return;
  arraste.moveu = true;
  arraste.f.geometry.coordinates = arraste.original.map((anel: Anel) => anel.map((c) => {
    const [x, y] = p.paraLocal(c);
    return p.paraLonLat([x + dx, y + dy]);
  }));
  alcas.forEach((m) => m.remove());
  alcas = [];
  redesenhar();
}

function fim() {
  if (!arraste) return;
  const atual = arraste;
  arraste = null;
  if (atual.tipo === 'tudo') {
    if (atual.feito[0] || atual.feito[1]) {
      origem = [origem[0] + atual.feito[0], origem[1] + atual.feito[1]];
      marcarSujo();
      selecionar(selecionado);
    }
    return;
  }
  if (atual.tipo === 'desenho') {
    (mapa.getSource('desenho') as MapLibre.GeoJSONSource).setData({type: 'FeatureCollection', features: []});
    const [w, h] = [Math.abs(atual.b[0] - atual.a[0]), Math.abs(atual.b[1] - atual.a[1])];
    if (w < 1 || h < 1) return;  // toque sem arrastar não cria sala
    const id = proximoCodigo(andar);
    const f: Feicao = {type: 'Feature', id, properties: {tipo: 'ambiente', id, nome: 'Nova sala', categoria: 'sala',
      andar, nomeado: true}, geometry: {type: 'Polygon', coordinates: retangulo(planoAtual(), atual.a, atual.b)}};
    recalcular(f);
    doc.features.push(f);
    marcarSujo();
    redesenhar();
    selecionar(id);
    $('a-nome').select();
    return;
  }
  if (atual.moveu) {
    recalcular(atual.f);
    marcarSujo();
    redesenhar();
  }
  selecionar(atual.f.properties.id);
}

function trocarModo(novo: string): void {
  modo = novo;
  $('modo-selecionar').setAttribute('aria-pressed', String(novo === 'selecionar'));
  $('modo-desenhar').setAttribute('aria-pressed', String(novo === 'desenhar'));
  $('modo-tudo').setAttribute('aria-pressed', String(novo === 'tudo'));
  mapa.getCanvas().style.cursor = novo === 'desenhar' ? 'crosshair' : novo === 'tudo' ? 'move' : '';
  if (novo === 'tudo') selecionar(null);
}

/* ---------------------------------------------------------------- prédio e andares */

function montarAndares() {
  const sel = $('andar');
  sel.replaceChildren(...doc.properties.andares.map((a: Json) => {
    const op = document.createElement('option');
    op.value = a.nivel;
    op.textContent = a.nome;
    op.selected = a.nivel === andar;
    return op;
  }));
  $('p-andar-nome').value = doc.properties.andares.find((a: Json) => a.nivel === andar)?.nome || '';
}

function trocarAndar(nivel: number): void {
  andar = nivel;
  selecionar(null);
  aplicarFiltros();
  atualizarFundo(true);
  montarAndares();
  atualizarRotulos();
}

function novoAndar() {
  const niveis: number[] = doc.properties.andares.map((a: Json) => a.nivel);
  const nivel = Math.max(...niveis) + 1;
  let codigo = String(nivel);
  while (doc.properties.andares.some((a: Json) => a.codigo === codigo)) codigo = `${codigo}A`.slice(-3);
  doc.properties.andares.push({nivel, nome: `${nivel}º andar`, codigo});
  marcarSujo();
  trocarAndar(nivel);
}

/* Piso de cada andar sem piso próprio: um retângulo em volta das salas, só para o 3D. */
function pisosAutomaticos() {
  doc.features = doc.features.filter((f) => !(f.properties.tipo === 'piso' && f.properties.auto));
  for (const {nivel} of doc.properties.andares) {
    if (doc.features.some((f) => f.properties.tipo === 'piso' && f.properties.andar === nivel)) continue;
    const salas = ambientes(nivel);
    if (!salas.length) continue;
    const p = plano(origem, doc.properties.fundos?.[nivel]?.rotacao || 0);
    const caixa = caixaDe(salas.flatMap((f) => (f.geometry.coordinates[0] as Anel).map((c) => p.paraLocal(c))))!;
    doc.features.unshift({type: 'Feature', properties: {tipo: 'piso', andar: nivel, auto: true},
      geometry: {type: 'Polygon', coordinates: retangulo(p, [caixa[0][0] - 0.6, caixa[0][1] - 0.6], [caixa[1][0] + 0.6, caixa[1][1] + 0.6])}});
  }
}

async function salvar() {
  if (!sujo || !podeEditar) return;
  mostrarErro('');
  pisosAutomaticos();
  const p = doc.properties;
  $('salvar').disabled = true;
  $('estado').textContent = 'Salvando…';
  try {
    const resposta = await fetch(`/api/plantas/${encodeURIComponent(predioId)}`, {
      method: 'PUT', credentials: 'same-origin', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({versao, nome: p.nome, titulo: p.titulo || '', andares: p.andares,
        fundos: p.fundos || {}, grade: p.grade || 0, pe_direito: p.pe_direito || null,
        referencia_vertical_m: p.referencia_vertical_m || 0, features: doc.features}),
    });
    const corpo = await resposta.json().catch(() => ({}));
    if (!resposta.ok) throw new Error(motivo(corpo, resposta.status));
    versao = corpo.properties.versao;
    marcarSujo(false);
    redesenhar();
  } catch (erro) {
    mostrarErro(`Não foi salvo: ${msg(erro)}`);
    marcarSujo(true);
  }
}

async function criarPredio(ev: Event): Promise<void> {
  ev.preventDefault();
  $('np-erro').hidden = true;
  try {
    const resposta = await fetch('/api/plantas', {method: 'POST', credentials: 'same-origin',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({nome: $('np-nome').value.trim(), titulo: $('np-titulo').value.trim()})});
    const corpo = await resposta.json().catch(() => ({}));
    if (!resposta.ok) throw new Error(motivo(corpo, resposta.status));
    sujo = false;
    location.href = `/planta/editar?predio=${encodeURIComponent(corpo.properties.id)}`;
  } catch (erro) {
    $('np-erro').textContent = msg(erro);
    $('np-erro').hidden = false;
  }
}

/* ---------------------------------------------------------------- início */

async function carregar() {
  let config: Json = {};
  try { config = await (await fetch('/health', {credentials: 'same-origin'})).json(); } catch { /* offline */ }
  podeEditar = config.can_edit_maps !== false;
  try {
    const lista: Json[] = await (await fetch('/api/plantas', {credentials: 'same-origin'})).json();
    $('predio').replaceChildren(...lista.map((p) => {
      const op = document.createElement('option');
      op.value = p.id;
      op.textContent = p.nome;
      op.selected = p.id === predioId;
      return op;
    }));
    const resposta = await fetch(`/api/plantas/${encodeURIComponent(predioId)}`, {credentials: 'same-origin'});
    if (!resposta.ok) throw new Error();
    doc = await resposta.json();
  } catch {
    $('estado').textContent = 'Sem conexão com o servidor.';
    mostrarErro('O editor precisa de internet para abrir e salvar os mapas.');
    return;
  }
  versao = doc.properties.versao || 0;
  andar = doc.properties.andares[0].nivel;
  doc.properties.fundos ||= {};
  for (const f of doc.features) {
    if (f.properties.tipo === 'ambiente' && typeof f.properties.rotulo === 'string') f.properties.rotulo = JSON.parse(f.properties.rotulo);
  }
  $('voltar').href = `/planta?predio=${encodeURIComponent(predioId)}`;
  $('p-nome').value = doc.properties.nome;
  $('p-titulo').value = doc.properties.titulo || '';
  document.title = `Editor · ${doc.properties.nome}`;
  if (!podeEditar) mostrarErro('Sua conta só pode ver. Para editar mapas, peça para entrar na lista de revisores.');

  const caixa: Caixa | null = caixaDe(doc.features.flatMap((f) => f.geometry.coordinates[0] as Anel))
    || caixaDe((Object.values(doc.properties.fundos) as MetaFundo[]).flatMap((f) => cantosFundo(f)));
  origem = caixa ? [(caixa[0][0] + caixa[1][0]) / 2, (caixa[0][1] + caixa[1][1]) / 2] : CENTRO_FGA;

  const ladrilhos = config.map_tile_url ? (config.map_tile_url.startsWith('/') ? location.origin + config.map_tile_url : config.map_tile_url) : null;
  mapa = new maplibregl.Map({
    container: 'mapa',
    style: {version: 8 as const, sources: ladrilhos ? {rua: {type: 'raster', tiles: [ladrilhos], tileSize: 256, maxzoom: config.map_max_zoom || 19}} : {},
      layers: [{id: 'fundo', type: 'background', paint: {'background-color': '#eef2f6'}},
        ...(ladrilhos ? [{id: 'rua', type: 'raster' as const, source: 'rua', paint: {'raster-opacity': 0.55}}] : [])]},
    center: origem, zoom: 18, maxZoom: 23, dragRotate: false, pitchWithRotate: false, attributionControl: false,
  });
  mapa.touchZoomRotate.disableRotation();
  mapa.on('load', () => {
    if (caixa) mapa.fitBounds(caixa, {padding: 40, duration: 0});
    montarCamadas();
    montarAndares();
    atualizarFundo(true);
    atualizarRotulos();
    marcarSujo(false);
    for (const tipo of ['mousedown', 'touchstart'] as const) mapa.on(tipo, inicio);
    for (const tipo of ['mousemove', 'touchmove'] as const) mapa.on(tipo, durante);
    for (const tipo of ['mouseup', 'touchend', 'touchcancel'] as const) mapa.on(tipo, fim);
    // De longe os nomes viram borrão: só aparecem com o mapa mais perto.
    const longe = () => $('mapa').classList.toggle('longe', mapa.getZoom() < 18.6);
    mapa.on('zoom', longe);
    longe();
    mapa.on('click', (ev) => {
      if (modo === 'selecionar' && !mapa.queryRenderedFeatures(ev.point, {layers: ['amb']}).length) selecionar(null);
    });
  });
}

function ligar() {
  $('a-categoria').replaceChildren(...CATEGORIAS.map(([valor, rotulo]) => {
    const op = document.createElement('option');
    op.value = valor;
    op.textContent = rotulo;
    return op;
  }));
  $('modo-selecionar').addEventListener('click', () => trocarModo('selecionar'));
  $('modo-desenhar').addEventListener('click', () => trocarModo('desenhar'));
  $('modo-tudo').addEventListener('click', () => trocarModo(modo === 'tudo' ? 'selecionar' : 'tudo'));
  for (const [id, graus] of [['girar-menos5', -5], ['girar-menos', -0.5], ['girar-mais', 0.5], ['girar-mais5', 5]] as [string, number][]) {
    $(id).addEventListener('click', () => girarTudo(graus));
  }
  $('salvar').addEventListener('click', salvar);
  $('a-nome').addEventListener('input', () => {
    const f = achar(selecionado);
    if (!f) return;
    f.properties.nome = $('a-nome').value.trim() || f.properties.id;
    f.properties.nomeado = true;
    marcarSujo();
    redesenhar();
  });
  $('a-categoria').addEventListener('change', () => {
    const f = achar(selecionado);
    if (!f) return;
    f.properties.categoria = $('a-categoria').value;
    marcarSujo();
    redesenhar();
  });
  $('a-excluir').addEventListener('click', () => {
    if (!selecionado) return;
    doc.features = doc.features.filter((f) => !(f.properties.tipo === 'ambiente' && f.properties.id === selecionado));
    selecionar(null);
    marcarSujo();
    redesenhar();
  });
  $('a-retangulo').addEventListener('click', () => {
    const f = achar(selecionado);
    if (!f) return;
    const p = planoAtual();
    const caixa = caixaDe((f.geometry.coordinates[0] as Anel).map((c) => p.paraLocal(c)))!;
    f.geometry.coordinates = retangulo(p, caixa[0].map(encaixa) as Ponto, caixa[1].map(encaixa) as Ponto);
    recalcular(f);
    marcarSujo();
    redesenhar();
    selecionar(f.properties.id);
  });
  $('f-arquivo').addEventListener('change', enviarFundo);
  $('f-remover').addEventListener('click', removerFundo);
  $('f-centralizar').addEventListener('click', () => {
    const meta = fundoAtual();
    if (!meta) return;
    meta.centro = mapa.getCenter().toArray() as LngLat;
    moverFundo();
    alcasFundo[0]?.setLngLat(meta.centro);
    marcarSujo();
  });
  for (const [id, campo] of [['f-largura', 'largura_m'], ['f-rotacao', 'rotacao']] as const) {
    $(id).addEventListener('change', () => {
      const meta = fundoAtual();
      const valor = Number($(id).value);
      if (!meta || !Number.isFinite(valor)) return;
      meta[campo] = campo === 'largura_m' ? Math.min(3000, Math.max(2, valor)) : Math.max(-180, Math.min(180, valor));
      atualizarFundo();
      marcarSujo();
    });
  }
  $('f-opacidade').addEventListener('input', () => {
    const meta = fundoAtual();
    if (!meta) return;
    meta.opacidade = Number($('f-opacidade').value);
    mapa.setPaintProperty('fundo-planta', 'raster-opacity', meta.opacidade);
    marcarSujo();
  });
  $('p-nome').addEventListener('input', () => { doc.properties.nome = $('p-nome').value.trim() || doc.properties.nome; marcarSujo(); });
  $('p-titulo').addEventListener('input', () => { doc.properties.titulo = $('p-titulo').value.trim(); marcarSujo(); });
  $('p-andar-nome').addEventListener('input', () => {
    const a = doc.properties.andares.find((x: Json) => x.nivel === andar);
    if (!a || !$('p-andar-nome').value.trim()) return;
    a.nome = $('p-andar-nome').value.trim();
    (($('andar') as unknown) as HTMLSelectElement).selectedOptions[0].textContent = a.nome;
    marcarSujo();
  });
  $('andar').addEventListener('change', () => trocarAndar(Number($('andar').value)));
  $('novo-andar').addEventListener('click', novoAndar);
  $('predio').addEventListener('change', () => {
    if (sujo && !confirm('Há alterações não salvas. Trocar de prédio e perdê-las?')) {
      $('predio').value = predioId;
      return;
    }
    sujo = false;
    location.href = `/planta/editar?predio=${encodeURIComponent($('predio').value)}`;
  });
  $('novo-predio').addEventListener('click', () => { $('np-erro').hidden = true; $('dlg-predio').showModal(); $('np-nome').focus(); });
  $('np-cancelar').addEventListener('click', () => $('dlg-predio').close());
  $('form-predio').addEventListener('submit', criarPredio);
  document.addEventListener('keydown', (ev) => {
    if ((ev.target as Element | null)?.closest('input, select, textarea')) return;
    if ((ev.key === 'Delete' || ev.key === 'Backspace') && selecionado) $('a-excluir').click();
    if (ev.key === 'Escape') { trocarModo('selecionar'); selecionar(null); }
    if ((ev.ctrlKey || ev.metaKey) && ev.key === 's') { ev.preventDefault(); salvar(); }
  });
  window.addEventListener('beforeunload', (ev) => { if (sujo) { ev.preventDefault(); ev.returnValue = ''; } });
}

ligar();
carregar();
