/* Mapa interno dos prédios: blocos 3D por andar, no estilo de mapa de shopping.
   Os dados vêm de /api/plantas/<prédio> (editáveis em /planta/editar).
   Cada ambiente tem um código fixo (ex.: T-012) que vai junto da coleta. */

import * as db from '../coleta/db.ts';
import {CENTRO_FGA, caixaDe, cantosFundo, alturaNoAndar, andarDaLigacao} from '../shared/geoplanta.ts';
import {CATEGORIAS, DISCRETOS, infoDe, elevacaoSelecao, alturaDoRotulo} from '../shared/ambientes.ts';
import {iconeHtml} from '../shared/icone-ambiente.ts';
import {instalarRotulosElevados} from '../campus/rotulos3d.ts';
import maplibregl, {type MapLibre} from '../shared/maplibre.ts';
import {$, msg, type Json} from '../shared/dom.ts';
import type {Andar, Caixa, Colecao, Feicao, LngLat, Props} from '../shared/tipos.ts';

// Expressões do MapLibre montadas em código.
type Expr = Json;
type Rotulo = MapLibre.Marker & {feicao: Feicao; ambiente?: string; area?: number};
interface Foto {url: string; fila: boolean; coleta: Json}
interface Extra {id: string; tipo: string; cor: Expr; alto: () => Expr}

const predioId = new URLSearchParams(location.search).get('predio') || 'ued';
let PREDIO = '';

const semAcento = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

let mapa!: MapLibre.Map, dados!: Colecao, andares: Andar[] = [], andarAtual = 0, selecionado: string | null = null, podeEditar = false;
let marcadores: Rotulo[] = [];
// código do ambiente -> quantas coletas já existem (fila do celular + servidor)
let feitos = new Map<string, number>();
// código do ambiente -> fotos [{url, fila}] e propostas
let fotos = new Map<string, Foto[]>(), propostas = new Map<string, Json[]>(), urlsFila: string[] = [];
let erroFotos = '';
const visiveis = new Set(Object.keys(CATEGORIAS));

// Categoria que o app ainda não conhece (nova nos mapas gerados) ou ausente: aparece
// como "a validar" em vez de sumir do mapa, da legenda e dos rótulos.
const catDe = (p: Props | undefined): string => (Object.hasOwn(CATEGORIAS, p?.categoria ?? '') ? p!.categoria : 'outro');
const CATEGORIA = ['match', ['to-string', ['get', 'categoria']], Object.keys(CATEGORIAS),
  ['to-string', ['get', 'categoria']], 'outro'];

function ambientes() {
  return dados.features.filter((f) => f.properties.tipo === 'ambiente');
}

function codigoAtual(codigo: string): string {
  return ambientes().find(f => f.properties.codigos_anteriores?.includes(codigo))?.properties.id || codigo;
}

function nomeAndar(nivel: number): string {
  return andares.find((a) => a.nivel === nivel)?.nome ?? `Andar ${nivel}`;
}

/* Cada ambiente é um bloco, como mapa de shopping, com a forma e a área da planta:
   o bloco vai até a face da parede, então o vão fino entre dois blocos é a própria parede.
   "Prédio" empilha os andares pelo piso a piso da planta (UED 4,10 m; UAC 3,85 m). */
// Piso a piso vem do mapa (níveis da planta); 4,10 m é o da UED.
let PE_DIREITO = 4.10;
let REFERENCIA_VERTICAL = 0;
const ESPESSURA_PISO = 0.12;
let predioInteiro = false;

// Cada piso conserva sua cota também na vista isolada, permitindo ver os acessos descendo.
function nivel(m: unknown, ligacao = false): Expr {
  return alturaNoAndar(REFERENCIA_VERTICAL, PE_DIREITO, m, ligacao);
}

function filtroAndar(): Expr {
  return predioInteiro ? ['has', 'andar'] : ['==', ['get', 'andar'], andarAtual];
}

function filtroAmbientes(): Expr {
  return ['all',
    ['==', ['get', 'tipo'], 'ambiente'],
    ['!', ['has', 'rampa_id']],
    ['!', ['has', 'modelo_id']],
    filtroAndar(),
    ['in', CATEGORIA, ['literal', [...visiveis]]]];
}

function porCategoria(campo: 'cor' | 'altura', padrao: unknown): Expr {
  const expr: unknown[] = ['match', ['get', 'categoria']];
  for (const [cat, info] of Object.entries(CATEGORIAS)) expr.push(cat, info[campo]);
  expr.push(padrao);
  return expr;
}

function alturaBloco() {
  return nivel(['+', ESPESSURA_PISO, ['coalesce', ['get', 'altura_m'], porCategoria('altura', 1.6)], elevacaoSelecao()]);
}

const baseAmbiente = () => nivel(['+', ESPESSURA_PISO, ['coalesce', ['get', 'base_m'], 0]]);
const basePiso = () => nivel(['case', ['==', ['get', 'andar'], 0], -REFERENCIA_VERTICAL, 0]);
const alturaPiso = () => nivel(['+', ESPESSURA_PISO, ['coalesce', ['get', 'altura_m'], 0]]);

// Elementos da planta além das salas: passagem das portas no nível do corredor (liga o
// bloco ao corredor sem recorte na sala) e degraus da escada.
const EXTRAS: Extra[] = [
  {id: 'portas', tipo: 'porta', cor: CATEGORIAS.circulacao.cor, alto: () => ESPESSURA_PISO + CATEGORIAS.circulacao.altura},
  {id: 'degraus', tipo: 'degrau', cor: CATEGORIAS.escada.cor,
    alto: () => ['+', ESPESSURA_PISO, CATEGORIAS.circulacao.altura,
      ['*', ['get', 'subida'], ['coalesce', ['get', 'altura_escada'], PE_DIREITO]]]},
  // Guarda e corrimão de rampa trazem a própria cor; o tabuleiro usa a da categoria.
  {id: 'rampas', tipo: 'rampa_trecho', cor: ['coalesce', ['get', 'cor_hex'], CATEGORIAS.rampa.cor],
    alto: () => ['+', ESPESSURA_PISO, ['get', 'altura_m']]},
  {id: 'detalhes', tipo: 'elemento_3d', cor: ['coalesce', ['get', 'cor_hex'], '#72787b'],
    alto: () => ['+', ESPESSURA_PISO, ['get', 'altura_m']]},
];

function baseDegrau(): Expr {
  return ['+', ESPESSURA_PISO, CATEGORIAS.circulacao.altura,
    ['*', ['coalesce', ['get', 'base_subida'], 0], ['coalesce', ['get', 'altura_escada'], PE_DIREITO]]];
}

const ligacaoVertical = (e: Extra) => ['degrau', 'rampa_trecho'].includes(e.tipo);

function baseExtra(e: Extra): Expr {
  if (e.tipo === 'degrau') return baseDegrau();
  return ['rampa_trecho', 'elemento_3d'].includes(e.tipo) ? ['+', ESPESSURA_PISO, ['get', 'base_m']] : ESPESSURA_PISO;
}

function filtroExtra(e: Extra): Expr {
  const filtros: unknown[] = ['all', ['==', ['get', 'tipo'], e.tipo], filtroAndar()];
  // O mesmo lance é mostrado nos dois andares isolados, mas uma única vez no prédio.
  if (predioInteiro && ligacaoVertical(e)) filtros.push(['==', ['get', 'andar'], andarDaLigacao()]);
  if (e.tipo === 'rampa_trecho') filtros.push(['in', 'rampa', ['literal', [...visiveis]]]);
  if (e.tipo === 'elemento_3d') filtros.push(['in', CATEGORIA, ['literal', [...visiveis]]]);
  return filtros;
}

function montarExtras() {
  for (const e of EXTRAS) {
    mapa.addLayer({
      id: e.id, type: 'fill-extrusion', source: 'ued',
      filter: filtroExtra(e),
      paint: {
        'fill-extrusion-color': e.cor,
        'fill-extrusion-base': nivel(baseExtra(e), ligacaoVertical(e)),
        'fill-extrusion-height': nivel(e.alto(), ligacaoVertical(e)),
        'fill-extrusion-vertical-gradient': true,
      },
    });
  }
}

function montarCamadas() {
  mapa.addSource('ued', {type: 'geojson', data: dados as GeoJSON.FeatureCollection, promoteId: 'id'});
  mapa.addLayer({
    id: 'piso', type: 'fill-extrusion', source: 'ued',
    filter: ['all', ['==', ['get', 'tipo'], 'piso'], filtroAndar()],
    paint: {'fill-extrusion-color': '#d9dde3', 'fill-extrusion-height': alturaPiso(), 'fill-extrusion-base': basePiso()},
  });
  mapa.addLayer({
    id: 'ambientes', type: 'fill-extrusion', source: 'ued', filter: filtroAmbientes(),
    paint: {
      'fill-extrusion-color': ['case', ['boolean', ['feature-state', 'sel'], false], '#1767b3', ['coalesce', ['get', 'cor_hex'], porCategoria('cor', '#dad6cd')]],
      'fill-extrusion-height': alturaBloco(),
      'fill-extrusion-base': baseAmbiente(),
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
  mapa.setPaintProperty('piso', 'fill-extrusion-base', basePiso());
  mapa.setPaintProperty('piso', 'fill-extrusion-height', alturaPiso());
  mapa.setPaintProperty('ambientes', 'fill-extrusion-base', baseAmbiente());
  mapa.setPaintProperty('ambientes', 'fill-extrusion-height', alturaBloco());
  for (const e of EXTRAS) {
    mapa.setFilter(e.id, filtroExtra(e));
    mapa.setPaintProperty(e.id, 'fill-extrusion-base', nivel(baseExtra(e), ligacaoVertical(e)));
    mapa.setPaintProperty(e.id, 'fill-extrusion-height', nivel(e.alto(), ligacaoVertical(e)));
  }
  $('vista').setAttribute('aria-pressed', String(predioInteiro));
  document.querySelectorAll<HTMLElement>('.pl-floors button[data-nivel]').forEach((b) =>
    b.setAttribute('aria-pressed', String(!predioInteiro && Number(b.dataset.nivel) === andarAtual)));
  // No prédio inteiro, nomes dos andares empilhados dificultariam a leitura.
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

function criarRotulo(f: Feicao): Rotulo {
  const p = f.properties;
  const info = infoDe(p);
  const el = document.createElement('div');
  el.className = 'room-label';
  el.style.visibility = 'hidden';
  if (info.icone) {
    el.classList.add('destaque');
    const icone = document.createElement('span');
    icone.className = 'icone';
    icone.style.background = info.cor;
    icone.innerHTML = iconeHtml(info.icone);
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
  const nProp = (propostas.get(p.id) || []).filter((x: Json) => x.situacao === 'aberta' || x.situacao === 'em_andamento').length;
  if (nProp) {
    const prop = document.createElement('span');
    prop.className = 'prop';
    prop.textContent = `💬${nProp}`;
    prop.title = `${nProp} proposta(s) em aberto`;
    nome.append(prop);
  }
  el.append(nome);
  el.addEventListener('click', (ev) => { ev.stopPropagation(); selecionar(p.id); });
  const m = new maplibregl.Marker({element: el, anchor: 'bottom'}).setLngLat(rotuloDe(f));
  return Object.assign(m, {feicao: f});
}

function rotuloDe(f: Feicao): LngLat {
  const r = f.properties.rotulo;
  if (Array.isArray(r) && r.length === 2) return r as LngLat;
  if (typeof r === 'string') { try { return JSON.parse(r); } catch { /* cai no centro abaixo */ } }
  // Sala sem ponto de rótulo (desenhada à mão): centro da caixa do polígono.
  const [[w, s], [e, n]] = caixaDe(f.geometry.coordinates[0]) || [CENTRO_FGA, CENTRO_FGA];
  return [(w + e) / 2, (s + n) / 2];
}

function atualizarRotulos() {
  marcadores.forEach((m) => m.remove());
  if (predioInteiro) { marcadores = []; return; }
  marcadores = ambientes()
    .filter((f) => f.properties.andar === andarAtual && f.properties.nomeado && visiveis.has(catDe(f.properties)))
    .map((f) => {
      const m = criarRotulo(f);
      m.addTo(mapa);
      m.ambiente = f.properties.id;
      m.area = f.properties.area_m2;
      return m;
    });
  marcarRotuloAtivo();
}

function marcarRotuloAtivo() {
  for (const m of marcadores) m.getElement().classList.toggle('ativo', m.ambiente === selecionado);
  mapa.triggerRepaint();
  requestAnimationFrame(evitarSobreposicao);
}

// Nome que encostaria em outro some (o ícone fica). Prioridade: selecionado,
// banheiro/escada/elevador, depois salas maiores; corredor e jardim por último.
function evitarSobreposicao() {
  const peso = (m: Rotulo) => (m.ambiente === selecionado ? 1e9 : 0)
    + (m.getElement().classList.contains('destaque') ? 1e6 : 0)
    + (m.getElement().classList.contains('discreto') ? -1e6 : 0)
    + (m.area || 0);
  const bate = (r: DOMRect, o: DOMRect) => r.left < o.right + 4 && r.right > o.left - 4 && r.top < o.bottom + 2 && r.bottom > o.top - 2;
  // Ícones nunca somem: ocupam espaço antes de qualquer nome.
  const icones = new Map<Rotulo, DOMRect>();
  for (const m of marcadores) {
    const r = m.getElement().querySelector('.icone')?.getBoundingClientRect();
    if (r?.width) icones.set(m, r);
  }
  const nomes: DOMRect[] = [];
  for (const m of [...marcadores].sort((a, b) => peso(b) - peso(a))) {
    const nome = m.getElement().querySelector<HTMLElement>('.nome')!;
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
  erroFotos = '';
  const contagem = new Map<string, number>(), galeria = new Map<string, Foto[]>();
  const doPredio = (r: Json) => r?.code && semAcento((r.building || '').trim()) === semAcento(PREDIO);
  const somar = (codigo: string, lista: Foto[]) => {
    codigo = codigoAtual(codigo);
    contagem.set(codigo, (contagem.get(codigo) || 0) + 1);
    galeria.set(codigo, [...(galeria.get(codigo) || []), ...lista]);
  };
  urlsFila.forEach((u) => URL.revokeObjectURL(u));
  urlsFila = [];
  // Coletas contadas pela fila do celular não entram de novo pelo servidor.
  const daFila = new Set<string>();
  try {
    for (const item of await db.all()) {
      if (!doPredio(item.record)) continue;
      if (item.state === 'done' && item.savedId) continue;  // já está no servidor: as fotos vêm de lá
      if (crypto.subtle) {
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(item.client_id));
        daFila.add(Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join(''));
      }
      const blobs = [item.photo, ...(item.extraPhotos || [])].filter((b): b is Blob => Boolean(b));
      const lista = blobs.map((b) => {
        const url = URL.createObjectURL(b);
        urlsFila.push(url);
        return {url, fila: true, coleta: item.record};
      });
      somar(item.record.code, lista);
    }
  } catch { /* sem IndexedDB: segue só com o servidor */ }
  try {
    const resposta = await fetch(`/api/records/gallery?building=${encodeURIComponent(PREDIO)}`, {credentials: 'same-origin', signal: AbortSignal.timeout(8000)});
    if (!resposta.ok) throw new Error(`HTTP ${resposta.status}`);
    for (const registro of await resposta.json()) {
      if (!doPredio(registro)) continue;
      if (registro.queue_key && daFila.has(registro.queue_key)) continue;
      const v = encodeURIComponent(registro.updated_at || registro.created_at || '');
      const lista = Array.from({length: registro.photo_count || 1},
        (_, i) => ({url: `/api/records/${registro.id}/photo?index=${i}&v=${v}`, fila: false, coleta: registro}));
      somar(registro.code, lista);
    }
  } catch {
    erroFotos = 'Não foi possível atualizar as fotos do servidor. Confira a conexão e reabra este ambiente; isso não significa que as fotos foram apagadas.';
  }
  feitos = contagem;
  fotos = galeria;
  await carregarPropostas();
  atualizarRotulos();
  atualizarProgresso();
  if (selecionado) selecionar(selecionado);
  if (fichaAberta) desenharGaleria();
}

async function carregarPropostas() {
  try {
    const resposta = await fetch(`/api/propostas?predio=${encodeURIComponent(predioId)}`, {credentials: 'same-origin', signal: AbortSignal.timeout(8000)});
    if (!resposta.ok) return;
    const porSala = new Map<string, Json[]>();
    for (const p of await resposta.json()) { const codigo = codigoAtual(p.sala); porSala.set(codigo, [...(porSala.get(codigo) || []), p]); }
    propostas = porSala;
  } catch { /* offline: mantém o que já tinha */ }
}

/* ---------------------------------------------------------------- ficha do ambiente */

const TIPOS: Record<string, string> = {melhoria: 'Melhoria', problema: 'Problema', ideia: 'Ideia'};
const SITUACOES: Record<string, string> = {aberta: 'Aberta', em_andamento: 'Em andamento', feita: 'Feita', descartada: 'Descartada'};

function guardado<T>(chave: string, padrao: T): T {
  try { return JSON.parse(localStorage.getItem(chave) || 'null') ?? padrao; } catch { return padrao; }
}
function guardar(chave: string, valor: unknown): void {
  try { localStorage.setItem(chave, JSON.stringify(valor)); } catch { /* navegação privativa */ }
}

/* Código deste aparelho, para o mesmo celular não apoiar duas vezes (sem conta individual). */
function aparelho() {
  let id = guardado<string | null>('aparelho', null);
  if (!id) { id = crypto.randomUUID(); guardar('aparelho', id); }
  return id;
}

let fichaAberta: string | null = null;

function abrirFicha(id: string, aba = 'fotos'): void {
  const f = ambientes().find((x) => x.properties.id === id);
  if (!f) return;
  fichaAberta = id;
  const p = f.properties;
  const info = CATEGORIAS[catDe(p)];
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

function trocarAba(aba: string): void {
  for (const [nome, painel] of [['fotos', 'painel-fotos'], ['propostas', 'painel-propostas']]) {
    $(`aba-${nome}`).setAttribute('aria-selected', String(nome === aba));
    $(painel).hidden = nome !== aba;
  }
}

function desenharGaleria() {
  const lista = (fichaAberta && fotos.get(fichaAberta)) || [];
  $('n-fotos').textContent = lista.length ? `(${lista.length})` : '';
  $('galeria-vazia').hidden = Boolean(lista.length) || Boolean(erroFotos);
  $('galeria-status').hidden = !erroFotos;
  $('galeria-status').textContent = erroFotos;
  $('galeria').replaceChildren(...lista.map((foto, i) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.setAttribute('aria-label', `Ampliar foto ${i + 1} de ${lista.length}`);
    const img = document.createElement('img');
    img.src = foto.url;
    img.loading = 'lazy';
    img.addEventListener('error', () => {
      $('galeria-status').hidden = false;
      $('galeria-status').textContent = 'Uma foto não pôde ser carregada. Tente abrir este ambiente novamente.';
    });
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
  const coletas = [...new Set(lista.map((foto) => foto.coleta))];
  $('coletas-descricoes').replaceChildren(...coletas.map((coleta) => {
    const artigo = document.createElement('article');
    artigo.className = 'pl-coleta';
    const situacao = document.createElement('p');
    situacao.className = 'pl-hint';
    situacao.textContent = ({pending: 'Pendente de revisão', reviewed: 'Conferida por quem coletou',
      approved: 'Aprovada', returned: 'Devolvida para correção'} as Record<string, string>)[coleta.status] || 'Aguardando envio e revisão';
    artigo.append(situacao);
    if (coleta.final_description) {
      const descricao = document.createElement('p');
      descricao.textContent = coleta.final_description;
      artigo.append(descricao);
    }
    if (coleta.tags?.length) {
      const etiquetas = document.createElement('p');
      etiquetas.className = 'pl-hint';
      etiquetas.textContent = coleta.tags.join(' · ');
      artigo.append(etiquetas);
    }
    return artigo;
  }));
}

function desenharPropostas() {
  const lista = (fichaAberta && propostas.get(fichaAberta)) || [];
  const apoiadas = new Set(guardado<string[]>('apoiadas', []));
  $('n-propostas').textContent = lista.length ? `(${lista.length})` : '';
  $('lista-propostas').replaceChildren(...lista.map((p: Json) => {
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
    op.selected = valor === catDe(f.properties);
    return op;
  }));
  $('r-nome').value = f.properties.nome;
  $('r-status').textContent = '';
  $('form-renomear').hidden = false;
  $('r-nome').focus();
  $('r-nome').select();
}

async function salvarNome(ev: Event): Promise<void> {
  ev.preventDefault();
  const id = fichaAberta;
  const nome = $('r-nome').value.trim();
  if (!nome) return;
  $('r-salvar').disabled = true;
  $('r-status').textContent = 'Salvando…';
  try {
    const resposta = await fetch(`/api/plantas/${encodeURIComponent(predioId)}/ambientes/${encodeURIComponent(id!)}`, {
      method: 'PATCH', credentials: 'same-origin', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({nome, categoria: $('r-tipo').value})});
    const corpo = await resposta.json().catch(() => ({}));
    if (!resposta.ok) throw new Error(typeof corpo.detail === 'string' ? corpo.detail : `erro ${resposta.status}`);
    const f = ambientes().find((x) => x.properties.id === id)!;
    Object.assign(f.properties, {nome: corpo.ambiente.properties.nome, categoria: corpo.ambiente.properties.categoria, nomeado: true});
    dados.properties!.versao = corpo.versao;
    (mapa.getSource('ued') as MapLibre.GeoJSONSource).setData(dados as GeoJSON.FeatureCollection);
    $('form-renomear').hidden = true;
    atualizarRotulos();
    selecionar(id!);
    abrirFicha(id!);
  } catch (erro) {
    $('r-status').textContent = `Não foi salvo: ${msg(erro)}.`;
  } finally {
    $('r-salvar').disabled = false;
  }
}

async function enviarProposta(ev: Event): Promise<void> {
  ev.preventDefault();
  const texto = $('p-texto').value.trim();
  if (texto.length < 3) { $('p-status').textContent = 'Escreva a proposta antes de enviar.'; return; }
  const tipo = document.querySelector<HTMLInputElement>('input[name=tipo]:checked')!.value;
  $('p-enviar').disabled = true;
  $('p-status').textContent = 'Enviando…';
  try {
    const resposta = await fetch('/api/propostas', {method: 'POST', credentials: 'same-origin',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({predio: predioId, sala: fichaAberta, tipo, texto, quem: aparelho()})});
    const corpo = await resposta.json().catch(() => ({}));
    if (!resposta.ok) throw new Error(typeof corpo.detail === 'string' ? corpo.detail : `erro ${resposta.status}`);
    propostas.set(fichaAberta!, [corpo, ...(propostas.get(fichaAberta!) || [])]);
    guardar('apoiadas', [...guardado<string[]>('apoiadas', []), corpo.id]);
    $('p-texto').value = '';
    $('p-status').textContent = 'Proposta enviada.';
    desenharPropostas();
    atualizarRotulos();
  } catch (erro) {
    $('p-status').textContent = navigator.onLine
      ? `Não foi possível enviar: ${msg(erro)}.`
      : 'Sem internet agora. O texto continua aqui: envie quando a conexão voltar.';
  } finally {
    $('p-enviar').disabled = false;
  }
}

async function apoiarProposta(p: Json, botao: HTMLButtonElement): Promise<void> {
  if (botao.getAttribute('aria-pressed') === 'true') return;
  botao.disabled = true;
  try {
    const resposta = await fetch(`/api/propostas/${p.id}/apoio`, {method: 'POST', credentials: 'same-origin',
      headers: {'Content-Type': 'application/json'}, body: JSON.stringify({quem: aparelho()})});
    if (!resposta.ok) throw new Error();
    Object.assign(p, await resposta.json());
    guardar('apoiadas', [...guardado<string[]>('apoiadas', []), p.id]);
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

function trocarAndar(nivel: number): void {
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

function selecionar(id: string, voar = false): void {
  id = codigoAtual(id);
  const f = ambientes().find((x) => x.properties.id === id);
  if (!f) return;
  if (selecionado) mapa.setFeatureState({source: 'ued', id: selecionado}, {sel: false});
  selecionado = id;
  if (f.properties.andar !== andarAtual || predioInteiro) trocarAndar(f.properties.andar);
  mapa.setFeatureState({source: 'ued', id}, {sel: true});
  const p = f.properties;
  const info = CATEGORIAS[catDe(p)];
  $('c-tipo').textContent = info.um;
  $('c-tipo').style.background = info.cor;
  $('c-nome').textContent = p.nome;
  const area = Number.isFinite(p.area_m2) ? ` · cerca de ${Math.round(p.area_m2)} m²` : '';
  $('c-info').textContent = `${nomeAndar(p.andar)}${area} · código ${p.id}`;
  if (p.altura_estimada) $('c-info').textContent += ` · altura visual aproximada: ${p.altura_m} m`;
  $('copiar').textContent = 'Copiar localização';
  const total = feitos.get(p.id) || 0;
  $('c-feito').hidden = !total;
  $('c-feito').textContent = `✓ ${total === 1 ? '1 coleta' : `${total} coletas`} deste ambiente`;
  $('fotografar').textContent = total ? 'Fotografar de novo' : 'Fotografar este ambiente';
  $('fotografar').href = `/coleta?predio=${encodeURIComponent(predioId)}&sala=${encodeURIComponent(p.id)}`;
  const nFotos = (fotos.get(p.id) || []).length, nProp = (propostas.get(p.id) || []).length;
  $('ver-ficha').textContent = erroFotos ? `Fotos: atualização indisponível · propostas (${nProp})` : `Fotos (${nFotos}) e propostas (${nProp})`;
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
  const nav = document.querySelector('.pl-floors')!;
  // Andar mais alto em cima, como num elevador.
  for (const a of [...andares].sort((x, y) => y.nivel - x.nivel)) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.nivel = String(a.nivel);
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
  const usadas = new Set(ambientes().map((f) => catDe(f.properties)));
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
    const achados = todos.filter((f) => semAcento(f.properties.nome || '').includes(q) || semAcento(f.properties.id || '') === q
      || semAcento(CATEGORIAS[catDe(f.properties)].nome).includes(q)).slice(0, 12);
    for (const f of achados) {
      const li = document.createElement('li');
      li.setAttribute('role', 'option');
      const cor = infoDe(f.properties).cor;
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
    if (ev.key === 'Enter') lista.querySelector<HTMLElement>('li:not(.vazio)')?.click();
    if (ev.key === 'Escape') { lista.hidden = true; input.blur(); }
  });
  document.addEventListener('click', (ev) => { if (!(ev.target as Element | null)?.closest('.pl-search')) lista.hidden = true; });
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
function limites(): Caixa {
  const coords = (filtro: (f: Feicao) => boolean): LngLat[] => dados.features.filter(filtro).flatMap((f) => f.geometry.coordinates[0]);
  const fundos = (Object.values(dados.properties?.fundos || {}) as Json[]).flatMap((f) => cantosFundo(f));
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
    const lista: Json[] = await (await fetch('/api/plantas', {credentials: 'same-origin'})).json();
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
    if (resposta.status === 404) throw new Error('Prédio não encontrado. Escolha outro no mapa do campus.');
    if (!resposta.ok) throw new Error();
    dados = await resposta.json();
  } catch (erro) {
    $('aviso').textContent = msg(erro) || 'Não foi possível carregar o mapa deste prédio. Abra uma vez com internet.';
    return;
  }
  PREDIO = dados.properties?.nome || predioId.toUpperCase();
  $('titulo').textContent = dados.properties?.titulo || '';
  document.title = `Mapa interno · ${PREDIO}`;
  andares = dados.properties?.andares ?? [{nivel: 0, nome: 'Térreo'}];
  if (dados.properties?.pe_direito > 1) PE_DIREITO = dados.properties!.pe_direito;
  REFERENCIA_VERTICAL = dados.properties?.referencia_vertical_m || 0;
  andarAtual = andares[0].nivel;

  const caixa = limites();
  const fundo = getComputedStyle(document.documentElement).getPropertyValue('--map-bg').trim() || '#eef1ec';
  // Em tela em pé o prédio (comprido) gira para ocupar a altura.
  const emPe = innerHeight > innerWidth * 1.1;
  const giro = dados.properties?.grade || 0;
  const angulo = giro + (emPe ? 74 : -16);
  const margem = emPe ? {top: 120, bottom: 70, left: 16, right: 16} : {top: 60, bottom: 70, left: 20, right: 110};
  const opcoes: MapLibre.MapOptions = {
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
    document.querySelector('#mapa')!.replaceChildren();
    mapa = new maplibregl.Map({...opcoes, antialias: false, pixelRatio: window.devicePixelRatio || 1});
  }

  mapa.on('load', () => {
    montarCamadas();
    instalarRotulosElevados(mapa, {
      id: 'rotulos-elevados', marcadores: () => marcadores,
      altura: (m) => alturaDoRotulo(m.feicao.properties, dados.properties!, m.ambiente === selecionado),
      aoAtualizar: evitarSobreposicao,
    });
    atualizarFundo();
    montarPredios();
    mapa.fitBounds(caixa, {padding: margem, pitch: 52, bearing: angulo, duration: 0});
    // O encaixe ignora a inclinação e sobra espaço: aproxima enquanto
    // os quatro cantos do prédio continuam dentro da área livre da tela.
    const [[w, sul], [e, norte]] = caixa;
    const cantos: LngLat[] = [[w, sul], [w, norte], [e, sul], [e, norte]];
    const cabe = () => {
      const {width, height} = mapa.getCanvas().getBoundingClientRect();
      return cantos.every((c) => {
        const p = mapa.project(c);
        return p.x >= margem.left && p.x <= width - margem.right && p.y >= margem.top && p.y <= height - margem.bottom;
      });
    };
    for (let i = 0; i < 80 && cabe(); i++) mapa.setZoom(mapa.getZoom() + 0.05);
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
    mapa.on('click', (ev) => {
      const detalhe = mapa.queryRenderedFeatures(ev.point, {layers: ['detalhes', 'degraus']})[0];
      if (detalhe?.properties.ambiente_id) { selecionar(detalhe.properties.ambiente_id); return; }
      const trecho = mapa.queryRenderedFeatures(ev.point, {layers: ['rampas']})[0];
      const alvo = trecho ? ambientes().find(f => f.properties.rampa_id === trecho.properties.rampa_id
        && f.properties.andar === andarAtual) : mapa.queryRenderedFeatures(ev.point, {layers: ['ambientes']})[0];
      if (alvo) selecionar(alvo.properties.id);
      else fecharCartao();
    });
    mapa.on('mouseenter', 'rampas', () => { mapa.getCanvas().style.cursor = 'pointer'; });
    mapa.on('mouseleave', 'rampas', () => { mapa.getCanvas().style.cursor = ''; });
    mapa.on('mouseenter', 'detalhes', () => { mapa.getCanvas().style.cursor = 'pointer'; });
    mapa.on('mouseleave', 'detalhes', () => { mapa.getCanvas().style.cursor = ''; });
    mapa.on('mouseenter', 'ambientes', () => { mapa.getCanvas().style.cursor = 'pointer'; });
    mapa.on('mouseleave', 'ambientes', () => { mapa.getCanvas().style.cursor = ''; });
    const inicial = decodeURIComponent(location.hash.slice(1));
    if (inicial) selecionar(inicial, true);
    carregarFeitos().then(() => { if (selecionado) selecionar(selecionado); });
  });
  $('fechar').addEventListener('click', fecharCartao);
  $('ver-ficha').addEventListener('click', () => { if (selecionado) abrirFicha(selecionado); });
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

window.addEventListener('pageshow', (event) => { if (event.persisted) void carregarFeitos(); });
iniciar();
