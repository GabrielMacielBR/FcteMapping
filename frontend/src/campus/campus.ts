/* Página inicial: o campus em 3D, como um app de navegação.
   - Visão macro: satélite, caminhos e prédios (OpenStreetMap).
   - Ao aproximar de um prédio com planta, as salas aparecem por andar.
   - Folha inferior (painel no computador): "Para onde?", atalhos, prédios, detalhe e rota.
   - Rota a pé de qualquer ponto (GPS, toque no mapa ou "estou na X e quero ir para Y")
     até uma sala, atravessando prédios e andares (rotas.js). Localização e rota podem
     ser compartilhadas por link. */

import {CATEGORIAS, DISCRETOS, ICONES, infoDe, elevacaoSelecao, alturaDoRotulo} from '../shared/ambientes.ts';
import {instalarRotulosElevados} from './rotulos3d.ts';
import {criarMotor, dentroDe, femininoPredio} from './rotas.ts';
import {alturaNoAndar} from '../shared/geoplanta.ts';
import {COR_CHAO, pecasDoChao} from './chao3d.ts';
import {nevoaDoEntorno} from './nevoa.ts';
import {tipoDoPredio} from './predios_icones.ts';
import {miltonSvg} from './milton.ts';
import {enquadrar, margemDaTela, estadosDasPernas, andaresDasPernas, pernaEm3D, pontosComAltura, faixasDaRota,
  pernaDosPassos, distanciaAteRota, lerHashRota, montarHashRota,
  percursoDaRota, pontoNoPercurso, projecaoNaRota, suavizarRumo} from './rotavista.ts';
import {$, type Json} from '../shared/dom.ts';
import maplibregl, {type MapLibre} from '../shared/maplibre.ts';
import type {Alvo, Linha, ResultadoRota, Rota} from './rotas.ts';
import {registrarNavegacaoChat} from './navegacao_chat.ts';
import {criarGpsCampus, type LeituraGps} from './gps.ts';
import type {Anel, Caixa, Colecao, Feicao, LngLat, Planta, Props} from '../shared/tipos.ts';

// Expressões e camadas do MapLibre montadas em código: o tipo exato não ajuda aqui.
type Expr = Json;
type Ponta = Alvo & {nome: string};
type Vista = 'v-inicio' | 'v-lista' | 'v-detalhe' | 'v-rota' | 'v-mira';
type AlturaFolha = 'baixo' | 'meio' | 'alto';
type Escolha = 'origem' | 'destino';
interface Item {
  rotulo: string; extra: string; cor: string; icone?: string | null; distancia?: number | null;
  chave?: string; alvo?: Ponta; peso?: number; ir: () => void;
}
type Selecao =
  | {tipo: 'predio'; id: string; feicao: Feicao}
  | {tipo: 'sala'; id: string; predio: string; andar: number}
  | {tipo: 'ponto'; lngLat: LngLat};
interface EstadoRota {origem: Ponta | null; destino: Ponta | null; acessivel: boolean; resultado?: Rota | null}
type MarcaPredio = MapLibre.Marker & {feicao: Feicao; importante: boolean; principal: boolean; generico: boolean};
type MarcaSala = MapLibre.Marker & {feicao: Feicao; meta: Props; sala: string; categoria: string; peso: number};
type MarcaRota = MapLibre.Marker & {altura: number};
interface Previa {percurso: ReturnType<typeof percursoDaRota>; s: number; ultimo: number | null; quadro: number; marca: MapLibre.Marker; esperandoGps: boolean}

// APIs que nem todo navegador tem (Chrome no Android sim).
const nav = navigator as Navigator & {deviceMemory?: number; connection?: {saveData?: boolean}};

const semAcento = (t: string | null | undefined) => (t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const reduzMovimento = matchMedia('(prefers-reduced-motion: reduce)').matches;
/* Modo leve (celular fraco): resolução 1x, sem antialias, árvores e carros só de perto e sem
   chuva/neblina animadas. "auto" liga com até 4 GB de memória, até 4 núcleos ou economia de
   dados; a pessoa pode forçar nas configurações (localStorage "mapa-leve" = sim/nao/auto). */
const MODO_LEVE = (() => {
  let v = 'auto';
  try { v = localStorage.getItem('mapa-leve') || 'auto'; } catch { /* sem armazenamento */ }
  if (v === 'sim') return true;
  if (v === 'nao') return false;
  const mem = nav.deviceMemory, nucleos = nav.hardwareConcurrency;
  return Boolean((mem && mem <= 4) || (nucleos && nucleos <= 4) || nav.connection?.saveData);
})();
window.modoLeveFcte = MODO_LEVE;
const largo = () => innerWidth >= 900;

const ZOOM_ENTRA = 18.4;
const ZOOM_SAI = 18.0;
const ZOOM_SALAS = 18.6;
const ZOOM_PREDIOS = 15.4;
const ESPESSURA_PISO = 0.12;
const RUMO = -32.3;          // câmera de referência (Google Earth, rumo 327,7°)
const INCLINACAO = 52;

const SVG: Record<string, string> = {
  predio: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round"><path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/></svg>',
  seta: '<svg class="seta" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9 5l7 7-7 7"/></svg>',
  pino: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a7 7 0 00-7 7c0 5 7 13 7 13s7-8 7-13a7 7 0 00-7-7zm0 9.5A2.5 2.5 0 1112 6.5a2.5 2.5 0 010 5z"/></svg>',
  andar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 4l8 4-8 4-8-4 8-4z"/><path d="M4 12l8 4 8-4M4 16l8 4 8-4"/></svg>',
  area: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="4" y="4" width="16" height="16" rx="2"/><path d="M4 9h16M9 4v16"/></svg>',
  codigo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M5 9h14M5 15h14M10 4L8 20M16 4l-2 16"/></svg>',
  altura: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4"/></svg>',
  inicio: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="6" fill="currentColor"/></svg>',
  chegada: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M6 3v18h2v-7h9l-2-3.5L17 7H8V3z"/></svg>',
  esquerda: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M17 20v-7a4 4 0 00-4-4H6"/><path d="M10 5L6 9l4 4"/></svg>',
  direita: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M7 20v-7a4 4 0 014-4h7"/><path d="M14 5l4 4-4 4"/></svg>',
  reto: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20V5M7 10l5-5 5 5"/></svg>',
  entrar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h5v16h-5"/><path d="M3 12h11M10 8l4 4-4 4"/></svg>',
  sair: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 4H5v16h5"/><path d="M21 12H10M17 8l4 4-4 4"/></svg>',
};

let mapa!: MapLibre.Map, campus!: Colecao, motor!: ReturnType<typeof criarMotor>;
const vazia = (): Colecao => ({type: 'FeatureCollection', features: []});
// Fachadas, telhados e pátios vistos de fora (scripts/modelos_exterior.py).
let exteriores = vazia();
let comExterior: string[] = [];
// Chão em 3D (scripts/campus_chao.py): cobertura do solo, árvores e mobiliário.
let chao = vazia();
// Viaduto da DF-480 ao lado do campus (scripts/modelos_viaduto.py).
let viaduto = vazia();

let config: Json = {};
const plantas = new Map<string, Planta>();
let listaPlantasMetadados: Json[] = [];
let plantasSegundoPlanoIniciado = false;
let dentro: string | null = null;
let selecao: Selecao | null = null;
let marcasPredio: MarcaPredio[] = [], marcasSala: MarcaSala[] = [];
let tresD = true;
let historico: Vista[] = [];          // pilha de vistas do painel
let rotaAtual: EstadoRota | null = null;
let mirando: Escolha | null = null;   // enquanto escolhe com o pino fixo no centro
let escolhendo: Escolha | null = null; // enquanto escolhe na busca ou no mapa
let meuPonto: LngLat | null = null;
let marcaEu: MapLibre.Marker | null = null, vigia: number | null = null, navegando = false;
let marcasRota: MarcaRota[] = [];
let indice: Item[] = [];
let interioresAuto = (() => { try { return localStorage.getItem('interiores') !== 'nao'; } catch { return true; } })();
let travado = 0;              // animação de câmera que decide sozinha o prédio/andar aberto
let contaCamera = 0, contaRota = 0;
let seguindo = true;          // navegação: o mapa acompanha o GPS até a pessoa arrastar
let foraDaRota = 0, ultimoRecalculo = 0;

/* ================================================================ geometria */

const anelExterno = (f: Feicao): Anel => (f.geometry.type === 'Polygon' ? f.geometry.coordinates[0] : f.geometry.coordinates[0][0]);
function centro(anel: Anel): LngLat {
  const xs = anel.map((p) => p[0]), ys = anel.map((p) => p[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}
function metros([x1, y1]: LngLat, [x2, y2]: LngLat): number {
  const kx = 111320 * Math.cos((y1 * Math.PI) / 180);
  return Math.hypot((x2 - x1) * kx, (y2 - y1) * 110574);
}
function caixa(aneis: Anel[]): Caixa {
  let o = 180, s = 90, l = -180, n = -90;
  for (const a of aneis) for (const [x, y] of a) { o = Math.min(o, x); l = Math.max(l, x); s = Math.min(s, y); n = Math.max(n, y); }
  return [[o, s], [l, n]];
}
const rotuloDe = (f: Feicao): LngLat => (typeof f.properties.rotulo === 'string' ? JSON.parse(f.properties.rotulo) : f.properties.rotulo);
const nomeCurto = (nome: string | undefined) => (nome || '').split(' - ')[0].trim();
const nomeAndar = (p: Planta, nivel: number) => p.andares.find((a) => a.nivel === nivel)?.nome || '';
const ambienteDe = (p: Planta | undefined, id: string) => p?.doc.features.find((f) => f.properties.tipo === 'ambiente'
  && (f.properties.id === id || f.properties.codigos_anteriores?.includes(id)));
const caixaCampus = () => caixa([anelExterno(campus.features.find((f) => f.properties.tipo === 'campus')!)]);
// Vista inicial: a caixa dos prédios de verdade (com nome ou planta), não do lote inteiro,
// para a câmera abrir centrada no miolo do campus (UED, UAC, RU, LDTEA e anexos).
const caixaInicial = (): Caixa => {
  const aneis = campus.features.filter((f) => f.properties.tipo === 'predio' && (f.properties.predio || f.properties.nome)
    && ['Polygon', 'MultiPolygon'].includes(f.geometry.type)).map(anelExterno);
  return aneis.length >= 3 ? caixa(aneis) : (campus.properties?.construido || caixaCampus());
};

/* ================================================================ dados */

// Progresso da abertura (barra e texto sob a logo).
function progresso(frac: number, texto?: string): void {
  const ab = $('abertura');
  if (ab) ab.style.setProperty('--ab-progresso', `${Math.round(frac * 100)}%`);
  if (texto && $('abertura-texto')) $('abertura-texto').textContent = texto;
}

const json = (url: string, opcoes?: RequestInit): Promise<Json> => fetch(url, opcoes).then((r) => { if (!r.ok) throw new Error(`${url}: ${r.status}`); return r.json(); });

// Tudo em paralelo: o tempo de abrir é o do arquivo mais lento, não a soma de todos.
async function carregar() {
  let feitos = 0;
  const conta = (pr: Promise<Json>) => pr.finally(() => { feitos++; progresso(0.1 + 0.45 * (feitos / 5)); });
  const opc: RequestInit = {credentials: 'same-origin'};
  const [c, h, ch, ex, lista, vi] = await Promise.allSettled([
    conta(json('/assets/data/campus.geojson')),
    conta(json('/health', opc)),
    conta(json('/assets/data/chao.geojson')),
    conta(json('/assets/data/exteriores.geojson')),
    conta(json('/api/plantas', opc)),
    json('/assets/data/viaduto.geojson'),
  ]);
  if (vi.status === 'fulfilled') viaduto = vi.value;
  if (c.status !== 'fulfilled') throw c.reason;
  campus = c.value;
  if (h.status === 'fulfilled') config = h.value;
  if (ch.status === 'fulfilled') chao = ch.value;           // sem o modelo: volta a foto
  if (ex.status === 'fulfilled') {                          // sem o modelo: os prédios ficam como blocos
    exteriores = ex.value;
    comExterior = [...new Set(exteriores.features.map((f) => f.properties.predio as string))];
  }
  progresso(0.6, 'Montando os prédios…');
  if (lista.status === 'fulfilled') {
    listaPlantasMetadados = lista.value;
    // Carregamento progressivo em segundo plano: o mapa abre na hora sem esperar todas as plantas internas
    carregarPlantasSegundoPlano(listaPlantasMetadados, opc);
  }
  motor = criarMotor(campus, plantas, chao);
  progresso(0.7, 'Abrindo o mapa 3D…');
}

function carregarPlantasSegundoPlano(itens: Json[], opc: RequestInit): void {
  if (plantasSegundoPlanoIniciado) return;
  plantasSegundoPlanoIniciado = true;
  const listaValida = itens.filter((p: Json) => p.ambientes > 0);
  (async () => {
    for (const p of listaValida) {
      if (plantas.has(p.id)) continue;
      try {
        const doc: Colecao & {properties: Json} = await json(`/api/plantas/${encodeURIComponent(p.id)}`, opc);
        const predio = campus.features.find((f) => ['predio', 'quadra'].includes(f.properties.tipo) && f.properties.predio === p.id);
        if (!predio) continue;
        doc.features = doc.features.filter((f) => ['ambiente', 'piso', 'porta', 'parede', 'degrau', 'rampa_trecho', 'elemento_3d'].includes(f.properties.tipo));
        plantas.set(p.id, {
          id: p.id, nome: p.nome, titulo: p.titulo, doc, andares: doc.properties.andares,
          andar: doc.properties.andares[0].nivel, predio,
        });
        motor = criarMotor(campus, plantas, chao);
        montarListaPredios();
        montarIndice();
        atualizarRotulosPredio();
        if (dentro === p.id) {
          garantirInterior(p.id);
          mostrarInterior(p.id, true);
        }
      } catch { /* planta que falha não impede as outras */ }
    }
  })();
}

async function garantirPlantaPrioritaria(id: string): Promise<Planta | undefined> {
  if (plantas.has(id)) return plantas.get(id);
  const pMeta = listaPlantasMetadados.find((p) => p.id === id);
  if (!pMeta) return undefined;
  const opc: RequestInit = {credentials: 'same-origin'};
  try {
    const doc: Colecao & {properties: Json} = await json(`/api/plantas/${encodeURIComponent(id)}`, opc);
    const predio = campus.features.find((f) => ['predio', 'quadra'].includes(f.properties.tipo) && f.properties.predio === id);
    if (!predio) return undefined;
    doc.features = doc.features.filter((f) => ['ambiente', 'piso', 'porta', 'parede', 'degrau', 'rampa_trecho', 'elemento_3d'].includes(f.properties.tipo));
    const pl: Planta = {
      id, nome: pMeta.nome, titulo: pMeta.titulo, doc, andares: doc.properties.andares,
      andar: doc.properties.andares[0].nivel, predio,
    };
    plantas.set(id, pl);
    motor = criarMotor(campus, plantas, chao);
    montarListaPredios();
    montarIndice();
    return pl;
  } catch {
    return undefined;
  }
}

/* ================================================================ camadas */

function porCategoria(campo: 'cor' | 'altura', padrao: unknown): Expr {
  const expr: unknown[] = ['match', ['get', 'categoria']];
  for (const [cat, info] of Object.entries(CATEGORIAS)) expr.push(cat, info[campo]);
  expr.push(padrao);
  return expr;
}

/* Relevo (scripts/relevo.py): o campus desce ~10 m de nordeste para sudoeste. O MapLibre dobra
   o satélite e o chão sobre o terreno e levanta cada bloco 3D pela altura no centro dele (sob os
   prédios o relevo é plano, para os andares não ficarem tortos). */
const RELEVO = {caixa: [-48.0560, -15.9990, -48.0390, -15.9840] as [number, number, number, number], zoomMax: 15};
// Desligado: com o terreno, cada bloco 3D plano fica meio enterrado no declive e o chão vira
// retalhos com laterais escuras (o MapLibre levanta o bloco inteiro pelo centro). Fica só
// para teste: localStorage "mapa-relevo" = "sim".
const COM_RELEVO = (() => { try { return localStorage.getItem('mapa-relevo') === 'sim'; } catch { return false; } })();
function ligarRelevo() {
  if (!COM_RELEVO || mapa.getSource('relevo')) return;
  try {
    mapa.addSource('relevo', {type: 'raster-dem', tiles: ['/assets/data/relevo/{z}/{x}/{y}.png'], tileSize: 256,
      encoding: 'terrarium', minzoom: 12, maxzoom: RELEVO.zoomMax, bounds: RELEVO.caixa,
      attribution: 'Relevo: Copernicus DEM GLO-30 (ESA)'});
    mapa.setTerrain({source: 'relevo', exaggeration: 1});
  } catch (e) { console.warn('relevo indisponível', e); }
}

function montarCampus() {
  ligarRelevo();
  mapa.addSource('campus', {type: 'geojson', data: campus as GeoJSON.FeatureCollection, promoteId: 'id',
    attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>'});
  const tipo = (t: string): Expr => ['==', ['get', 'tipo'], t];
  const largura = (base: number): Expr => ['interpolate', ['exponential', 1.6], ['zoom'], 15, base, 19, base * 7];
  const modelado = chao.features.length > 0;
  if (modelado) {
    // Chão do lote: base, mata, gramado, asfalto e pintura no plano; calçada sobe 15 cm (meio-fio).
    mapa.addSource('chao', {type: 'geojson', data: chao as GeoJSON.FeatureCollection, maxzoom: 16, tolerance: 0.1, attribution: chao.properties?.atribuicao || ''});
    const chaoTipo = (...t: string[]): Expr => ['all', ['==', ['geometry-type'], 'Polygon'], ['in', ['get', 'tipo'], ['literal', t]]];
    mapa.addLayer({id: 'chao', type: 'fill', source: 'chao', filter: chaoTipo('lote', 'barro', 'mata', 'grama', 'brita', 'asfalto'),
      layout: {'fill-sort-key': ['match', ['get', 'tipo'], 'lote', 0, 'barro', 1, 'mata', 2, 'grama', 3, 'brita', 4, 5]},
      paint: {'fill-color': ['match', ['get', 'tipo'], 'lote', COR_CHAO.lote, 'barro', COR_CHAO.barro, 'mata', COR_CHAO.mata,
        'grama', COR_CHAO.grama, 'brita', COR_CHAO.brita, COR_CHAO.asfalto]}});
    mapa.addLayer({id: 'chao-marcas', type: 'fill', source: 'chao', filter: chaoTipo('marca'), minzoom: 16.5,
      paint: {'fill-color': ['match', ['get', 'cor'], 'amarela', COR_CHAO.amarela, COR_CHAO.branca]}});
    if (COM_RELEVO) {
      // Com relevo: calçada e canteiros colados no terreno (camada plana), meio-fio como linha.
      mapa.addLayer({id: 'chao-calcada', type: 'fill', source: 'chao', filter: chaoTipo('calcada'), paint: {'fill-color': COR_CHAO.calcada}});
      mapa.addLayer({id: 'chao-canteiro', type: 'fill', source: 'chao', filter: chaoTipo('canteiro', 'canteiro_ponta'),
        paint: {'fill-color': ['match', ['get', 'tipo'], 'canteiro_ponta', COR_CHAO.barro, COR_CHAO.canteiro]}});
    } else {
      mapa.addLayer({id: 'chao-calcada', type: 'fill-extrusion', source: 'chao', filter: chaoTipo('calcada'),
        paint: {'fill-extrusion-color': COR_CHAO.calcada, 'fill-extrusion-height': 0.15, 'fill-extrusion-base': 0}});
      // Canteiros do estacionamento: faixa verde e pontas de terra, com meio-fio.
      mapa.addLayer({id: 'chao-canteiro', type: 'fill-extrusion', source: 'chao', filter: chaoTipo('canteiro', 'canteiro_ponta'),
        paint: {'fill-extrusion-color': ['match', ['get', 'tipo'], 'canteiro_ponta', COR_CHAO.barro, COR_CHAO.canteiro],
          'fill-extrusion-height': ['coalesce', ['get', 'altura_m'], 0.18], 'fill-extrusion-base': 0}});
    }
  }
  // Sem o chão modelado, as áreas e linhas do OSM aparecem sobre a foto de satélite.
  if (!modelado) {
    mapa.addLayer({id: 'estacionamentos', type: 'fill', source: 'campus', filter: tipo('estacionamento'), paint: {'fill-color': '#dde3ea', 'fill-opacity': 0.4}});
    mapa.addLayer({id: 'pracas', type: 'fill', source: 'campus', filter: tipo('praca'), paint: {'fill-color': '#9fd3a8', 'fill-opacity': 0.3}});
  }
  mapa.addLayer({id: 'quadra', type: 'fill', source: 'campus', filter: tipo('quadra'), paint: {'fill-color': modelado ? '#3f8fb6' : '#2f8f5b', 'fill-opacity': modelado ? 1 : 0.55}});
  mapa.addLayer({id: 'piscina', type: 'fill', source: 'campus', filter: tipo('piscina'), paint: {'fill-color': '#5fb7d9', 'fill-opacity': 0.7}});
  mapa.addLayer({id: 'campus-contorno', type: 'line', source: 'campus', filter: tipo('campus'),
    paint: {'line-color': '#ffffff', 'line-opacity': 0.7, 'line-width': 1.5, 'line-dasharray': [3, 2]}});
  if (!modelado) {
    mapa.addLayer({id: 'rodovias', type: 'line', source: 'campus', filter: tipo('rodovia'), layout: {'line-cap': 'round', 'line-join': 'round'},
      paint: {'line-color': '#d6dbe2', 'line-opacity': 0.35, 'line-width': largura(1.2)}});
    mapa.addLayer({id: 'vias-borda', type: 'line', source: 'campus', filter: tipo('via'), layout: {'line-cap': 'round', 'line-join': 'round'},
      paint: {'line-color': '#1b2a3a', 'line-opacity': 0.35, 'line-width': largura(2.6)}});
    mapa.addLayer({id: 'vias', type: 'line', source: 'campus', filter: tipo('via'), layout: {'line-cap': 'round', 'line-join': 'round'},
      paint: {'line-color': '#f8fafc', 'line-opacity': 0.92, 'line-width': largura(1.8)}});
    mapa.addLayer({id: 'caminhos', type: 'line', source: 'campus', filter: tipo('caminho'), layout: {'line-cap': 'round', 'line-join': 'round'},
      paint: {'line-color': '#ffffff', 'line-opacity': 0.95, 'line-width': largura(0.9), 'line-dasharray': [2, 1.4]}});
  }
  if (modelado) {
    // Recorte só até o zoom 16 (depois o MapLibre amplia os mesmos blocos): aproximar não
    // refaz o recorte a cada nível, que era o que engasgava o zoom e o fim da animação inicial.
    const pecas=pecasDoChao(chao);
    const solar=(f: Feicao)=>f.properties.modelo_id==='praca-solar-intercalada';
    // Só a estrutura solar exige precisão maior para conservar a superfície inclinada.
    for (const [id,maxzoom,tolerance,features] of [
      ['chao-3d',16,.1,pecas.features.filter(f=>!solar(f))],
      ['praca-solar-3d',18,.01,pecas.features.filter(solar)],
    ] as [string, number, number, Feicao[]][]) {
      mapa.addSource(id,{type:'geojson',data:{type:'FeatureCollection',features} as GeoJSON.FeatureCollection,maxzoom,tolerance});
      mapa.addLayer({id,type:'fill-extrusion',source:id,minzoom:MODO_LEVE ? 16.8 : 15.5,
        paint:{'fill-extrusion-color':['get','cor_hex'],'fill-extrusion-base':['get','base_m'],
          'fill-extrusion-height':['get','altura_m'],'fill-extrusion-vertical-gradient':true}});
    }
  }
  const aberto: Expr = ['boolean', ['feature-state', 'dentro'], false];
  const ativo: Expr = ['boolean', ['feature-state', 'ativo'], false];
  // Prédio com exterior modelado não aparece como bloco: o modelo fica no lugar dele.
  // Peças do OSM dentro de um prédio com planta (ex.: núcleo de sanitários da UED,
  // mapeado com 11,8 m) também somem: furavam o telhado e o mapa interno.
  const comPlantaIds = listaPlantasMetadados.map((p) => p.id as string);
  const internos = campus.features.filter((f) => f.properties.tipo === 'predio' && !f.properties.predio
    && (plantas.size ? [...plantas.values()].some((p) => dentroDe(centro(anelExterno(f)), anelExterno(p.predio)))
      : campus.features.some((p) => ['predio', 'quadra'].includes(p.properties.tipo) && comPlantaIds.includes(p.properties.predio) && dentroDe(centro(anelExterno(f)), anelExterno(p)))))
    .map((f) => f.properties.id);
  // Viaduto: tabuleiro, defensas, pilares e rampas em aterro, na altura de cada trecho.
  if (viaduto.features.length) {
    mapa.addSource('viaduto', {type: 'geojson', data: viaduto as GeoJSON.FeatureCollection, maxzoom: 16, tolerance: 0.1});
    mapa.addLayer({id: 'viaduto', type: 'fill-extrusion', source: 'viaduto', minzoom: 14.5,
      paint: {'fill-extrusion-color': ['get', 'cor_hex'], 'fill-extrusion-base': ['get', 'base_m'],
        'fill-extrusion-height': ['get', 'altura_m'], 'fill-extrusion-vertical-gradient': true}});
  }
  mapa.addLayer({id: 'predios', type: 'fill-extrusion', source: 'campus',
    filter: ['all', tipo('predio'), ['!', ['in', ['coalesce', ['get', 'predio'], ''], ['literal', comExterior]]],
      ['!', ['in', ['get', 'id'], ['literal', internos]]]],
    paint: {
      'fill-extrusion-color': ['case', ativo, '#1767b3', ['in', ['coalesce', ['get', 'predio'], ''], ['literal', [...(comPlantaIds.length ? comPlantaIds : plantas.keys())]]], '#e9eef5', '#d9dee5'],
      'fill-extrusion-height': ['case', aberto, 0.05, ['get', 'altura']],
      'fill-extrusion-opacity': 0.95,
      'fill-extrusion-vertical-gradient': true,
      'fill-extrusion-height-transition': {duration: reduzMovimento ? 0 : 450},
    } as Expr});
  // Telhado: os módulos baixos (contêineres e laboratórios) têm cobertura de telha bege nas
  // fotos aéreas; os demais, laje clara. Faixa fina no topo, na mesma regra de filtro.
  mapa.addLayer({id: 'predios-telhado', type: 'fill-extrusion', source: 'campus',
    filter: ['all', tipo('predio'), ['!', ['in', ['coalesce', ['get', 'predio'], ''], ['literal', comExterior]]],
      ['!', ['in', ['get', 'id'], ['literal', internos]]]],
    paint: {
      'fill-extrusion-color': ['case', ['<', ['get', 'altura'], 5], '#c7ad84', '#c9ccce'],
      'fill-extrusion-base': ['case', aberto, 0.05, ['get', 'altura']],
      'fill-extrusion-height': ['case', aberto, 0.06, ['+', ['get', 'altura'], 0.3]],
    }});
  mapa.addLayer({id: 'predio-aberto', type: 'line', source: 'campus', filter: ['==', ['get', 'id'], ''],
    paint: {'line-color': '#ffffff', 'line-width': 2, 'line-opacity': 0.9}});
  // Conserva os detalhes estreitos dos painéis inclinados e do muro vazado no zoom próximo.
  mapa.addSource('exteriores', {type: 'geojson', data: exteriores as GeoJSON.FeatureCollection, maxzoom: 18, tolerance: 0.01});
  mapa.addLayer({id: 'exteriores', type: 'fill-extrusion', source: 'exteriores', filter: filtroExteriores(),
    paint: {
      'fill-extrusion-color': ['get', 'cor_hex'],
      'fill-extrusion-base': ['get', 'base_m'],
      'fill-extrusion-height': ['get', 'altura_m'],
      'fill-extrusion-vertical-gradient': true,
    }});
  if (modelado) mapa.addLayer(nevoaDoEntorno());
}

// Some o exterior dos prédios abertos (por dentro ou pela rota): as salas aparecem no lugar.
function filtroExteriores(): Expr {
  const abertos = [...abertosPelaRota, ...(dentro ? [dentro] : [])];
  return ['!', ['in', ['get', 'predio'], ['literal', abertos]]];
}
function atualizarExteriores() {
  if (mapa.getLayer('exteriores')) mapa.setFilter('exteriores', filtroExteriores());
}

const alturaSala = (): Expr => ['+', ESPESSURA_PISO, ['coalesce', ['get', 'altura_m'], porCategoria('altura', 1.6)], elevacaoSelecao()];

// Camadas internas só quando o prédio abre pela primeira vez: abrir o app não paga por
// dezenas de camadas e plantas inteiras que ninguém está olhando.
const interioresMontados = new Set<string>();
function garantirInterior(id: string): void {
  if (interioresMontados.has(id) || !mapa?.getStyle()) return;
  if (!plantas.has(id)) {
    garantirPlantaPrioritaria(id).then((pl) => {
      if (pl && dentro === id) {
        interioresMontados.add(id);
        montarInterior(pl);
        mostrarInterior(id, true);
      }
    });
    return;
  }
  interioresMontados.add(id);
  montarInterior(plantas.get(id)!);
}
function mostrarInterior(id: string, visivel: boolean): void {
  if (visivel) garantirInterior(id);
  if (!interioresMontados.has(id)) return;
  const estava = mapa.getLayoutProperty(`${id}-salas`, 'visibility') === 'visible';
  for (const c of camadasDe(id)) if (mapa.getLayer(c)) mapa.setLayoutProperty(c, 'visibility', visivel ? 'visible' : 'none');
  // Ao abrir: as salas aparecem num fade curto, sem estalo (o prédio por fora já desce junto).
  if (visivel && !estava && !reduzMovimento) {
    for (const c of [`${id}-salas`, `${id}-piso`, `${id}-detalhes`]) {
      if (!mapa.getLayer(c)) continue;
      mapa.setPaintProperty(c, 'fill-extrusion-opacity-transition', {duration: 0});
      mapa.setPaintProperty(c, 'fill-extrusion-opacity', 0);
    }
    requestAnimationFrame(() => requestAnimationFrame(() => {
      for (const [c, op] of [[`${id}-salas`, 0.97], [`${id}-piso`, 1], [`${id}-detalhes`, 1]] as [string, number][]) {
        if (!mapa.getLayer(c)) continue;
        mapa.setPaintProperty(c, 'fill-extrusion-opacity-transition', {duration: 450});
        mapa.setPaintProperty(c, 'fill-extrusion-opacity', op);
      }
    }));
  }
}

function montarInterior(p: Planta): void {
  {
    const referencia = p.doc.properties!.referencia_vertical_m || 0;
    const peDireito = p.doc.properties!.pe_direito || 4.1;
    const nivel = (altura: unknown, ligacao = false): Expr => alturaNoAndar(referencia, peDireito, altura, ligacao);
    const piso = nivel(ESPESSURA_PISO);
    const origem = nivel(ESPESSURA_PISO, true);
    const antes = mapa.getLayer('rota-outro') ? 'rota-outro' : undefined;
    const addLayer = (camada: Expr) => mapa.addLayer(camada, antes);
    mapa.addSource(`int-${p.id}`, {type: 'geojson', data: p.doc as GeoJSON.FeatureCollection, promoteId: 'id'});
    const doAndar = (t: string): Expr => ['all', ['==', ['get', 'tipo'], t], ['==', ['get', 'andar'], p.andar]];
    const base = {layout: {visibility: 'none'}};
    addLayer({id: `${p.id}-piso`, type: 'fill-extrusion', source: `int-${p.id}`, filter: doAndar('piso'), ...base,
      paint: {'fill-extrusion-color': '#d9dde3',
        'fill-extrusion-height': nivel(['+', ESPESSURA_PISO, ['coalesce', ['get', 'altura_m'], 0]]),
        'fill-extrusion-base': ['case', ['==', ['get', 'andar'], 0], 0, nivel(0)]}});
    addLayer({id: `${p.id}-salas`, type: 'fill-extrusion', source: `int-${p.id}`, filter: ['all', doAndar('ambiente'), ['!', ['has', 'rampa_id']], ['!', ['has', 'modelo_id']]], ...base,
      paint: {
        'fill-extrusion-color': ['case', ['boolean', ['feature-state', 'sel'], false], '#1767b3', ['coalesce', ['get', 'cor_hex'], porCategoria('cor', '#dad6cd')]],
        'fill-extrusion-height': nivel(alturaSala()), 'fill-extrusion-base': ['+', piso, ['coalesce', ['get', 'base_m'], 0]],
        'fill-extrusion-opacity': 0.97, 'fill-extrusion-vertical-gradient': true,
      }});
    addLayer({id: `${p.id}-portas`, type: 'fill-extrusion', source: `int-${p.id}`, filter: doAndar('porta'), ...base,
      paint: {'fill-extrusion-color': CATEGORIAS.circulacao.cor, 'fill-extrusion-base': piso,
        'fill-extrusion-height': ['+', piso, CATEGORIAS.circulacao.altura]}});
    addLayer({id: `${p.id}-degraus`, type: 'fill-extrusion', source: `int-${p.id}`, filter: doAndar('degrau'), ...base,
      paint: {'fill-extrusion-color': CATEGORIAS.escada.cor,
        'fill-extrusion-base': ['+', origem, CATEGORIAS.circulacao.altura,
          ['*', ['coalesce', ['get', 'base_subida'], 0], ['coalesce', ['get', 'altura_escada'], peDireito]]],
        'fill-extrusion-height': ['+', origem, CATEGORIAS.circulacao.altura,
          ['*', ['get', 'subida'], ['coalesce', ['get', 'altura_escada'], peDireito]]],
        'fill-extrusion-vertical-gradient': true}});

    addLayer({id: `${p.id}-rampas`, type: 'fill-extrusion', source: `int-${p.id}`, filter: doAndar('rampa_trecho'), ...base,
      paint: {'fill-extrusion-color': ['coalesce', ['get', 'cor_hex'], CATEGORIAS.rampa.cor],
        'fill-extrusion-base': ['+', origem, ['get', 'base_m']],
        'fill-extrusion-height': ['+', origem, ['get', 'altura_m']],
        'fill-extrusion-vertical-gradient': true}});
    addLayer({id: `${p.id}-detalhes`, type: 'fill-extrusion', source: `int-${p.id}`, filter: doAndar('elemento_3d'), ...base,
      paint: {'fill-extrusion-color': ['coalesce', ['get', 'cor_hex'], '#72787b'],
        'fill-extrusion-base': ['+', piso, ['get', 'base_m']],
        'fill-extrusion-height': ['+', piso, ['get', 'altura_m']],
        'fill-extrusion-vertical-gradient': true}});
  }
}

// Rota: borda branca e linha azul com setas no chão; trechos de andar de cima e escadas
// viram faixas 3D na altura do piso (rotavista.js). Cada perna tem estado (feature-state):
// 'ativa' em destaque, 'outra' (outro andar) apagada e tracejada. Trocar de andar só muda
// o estado: nada de setData a cada entrar/sair, que piscava a linha e os marcadores.
const ATIVA: Expr = ['==', ['coalesce', ['feature-state', 'estado'], 'ativa'], 'ativa'];
const OUTRA: Expr = ['==', ['feature-state', 'estado'], 'outra'];
function montarRota() {
  const vazio: GeoJSON.FeatureCollection = {type: 'FeatureCollection', features: []};
  mapa.addSource('rota', {type: 'geojson', data: vazio, promoteId: 'perna'});
  mapa.addSource('rota-3d', {type: 'geojson', data: vazio, promoteId: 'perna'});
  const largura = (b: number): Expr => ['interpolate', ['exponential', 1.5], ['zoom'], 15, b, 20, b * 3.2];
  const redonda = {'line-cap': 'round' as const, 'line-join': 'round' as const};
  mapa.addLayer({id: 'rota-outro', type: 'line', source: 'rota', layout: redonda,
    paint: {'line-color': '#1767b3', 'line-opacity': ['case', OUTRA, 0.5, 0], 'line-width': largura(3), 'line-dasharray': [1, 1.6]}});
  mapa.addLayer({id: 'rota-borda', type: 'line', source: 'rota', layout: redonda,
    paint: {'line-color': '#ffffff', 'line-opacity': ['case', ATIVA, 1, 0], 'line-width': largura(8)}});
  mapa.addLayer({id: 'rota', type: 'line', source: 'rota', layout: redonda,
    paint: {'line-color': '#1767b3', 'line-opacity': ['case', ATIVA, 1, 0], 'line-width': largura(5)}});
  mapa.addImage('rota-seta', imagemSeta(), {pixelRatio: 2});
  mapa.addLayer({id: 'rota-setas', type: 'symbol', source: 'rota', minzoom: 16.5,
    layout: {'symbol-placement': 'line', 'symbol-spacing': ['interpolate', ['linear'], ['zoom'], 17, 60, 20, 110],
      'icon-image': 'rota-seta', 'icon-size': ['interpolate', ['linear'], ['zoom'], 16.5, 0.55, 20, 1.1],
      'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-rotation-alignment': 'map', 'icon-pitch-alignment': 'map'},
    paint: {'icon-opacity': ['case', ATIVA, 0.95, 0]}});
  const meio: Expr = ['==', ['get', 'camada'], 'meio'];
  mapa.addLayer({id: 'rota-3d', type: 'fill-extrusion', source: 'rota-3d',
    paint: {'fill-extrusion-color': ['case', meio, ['case', ATIVA, '#1767b3', '#9fb5cf'], ['case', ATIVA, '#ffffff', '#e4e9ef']],
      'fill-extrusion-base': ['get', 'base_m'], 'fill-extrusion-height': ['get', 'altura_m']}});
  // Pontas da rota num andar de cima: o marcador sobe junto com o piso.
  instalarRotulosElevados(mapa, {id: 'rota-pontas-elevadas', marcadores: () => marcasRota.filter((m) => m.altura > 0),
    altura: (m) => m.altura});
  // A rota fica sempre por cima: camada acrescentada depois (ex.: clima.js) desce para baixo dela.
  const minhas = ['rota-outro', 'rota-borda', 'rota', 'rota-setas', 'rota-3d', 'rota-pontas-elevadas'];
  mapa.on('styledata', () => {
    const ordem = mapa.getLayersOrder?.() || [];
    if (!ordem.length || minhas.includes(ordem.at(-1)!)) return;
    for (const id of minhas) if (mapa.getLayer(id)) mapa.moveLayer(id);
  });
}

// Seta branca (chevron) desenhada no canvas: aponta para +x, o sentido da linha.
function imagemSeta(): ImageData {
  const t = 32, c = document.createElement('canvas');
  c.width = c.height = t;
  const g = c.getContext('2d')!;
  g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath(); g.moveTo(11, 8); g.lineTo(21, 16); g.lineTo(11, 24);
  g.strokeStyle = 'rgba(10,50,90,.55)'; g.lineWidth = 7; g.stroke();
  g.strokeStyle = '#ffffff'; g.lineWidth = 4; g.stroke();
  return g.getImageData(0, 0, t, t);
}

const camadasDe = (id: string) => [`${id}-piso`, `${id}-salas`, `${id}-portas`, `${id}-degraus`, `${id}-rampas`, `${id}-detalhes`];

function filtrarAndar(p: Planta): void {
  if (!interioresMontados.has(p.id)) return;   // monta já no andar certo quando abrir
  for (const [t, tipo] of [['piso', 'piso'], ['salas', 'ambiente'], ['portas', 'porta'], ['degraus', 'degrau'], ['rampas', 'rampa_trecho'], ['detalhes', 'elemento_3d']]) {
    const filtro: Expr = ['all', ['==', ['get', 'tipo'], tipo], ['==', ['get', 'andar'], p.andar]];
    if (tipo === 'ambiente') filtro.push(['!', ['has', 'rampa_id']]);
    if (tipo === 'ambiente') filtro.push(['!', ['has', 'modelo_id']]);
    mapa.setFilter(`${p.id}-${t}`, filtro);
  }
}

/* ================================================================ entrar e sair do prédio */

// Mostra o térreo de um prédio sem "entrar" nele (a casca desce): usado para ver a rota.
const abertosPelaRota = new Set<string>();
function abrirPelaRota(ids: string[]): void {
  for (const id of abertosPelaRota) {
    if (ids.includes(id) || id === dentro) continue;
    const p = plantas.get(id)!;
    mapa.setFeatureState({source: 'campus', id: p.predio.properties.id}, {dentro: false});
    mostrarInterior(id, false);
    abertosPelaRota.delete(id);
  }
  for (const id of ids) {
    const p = plantas.get(id);
    if (!p || id === dentro) continue;
    abertosPelaRota.add(id);
    mapa.setFeatureState({source: 'campus', id: p.predio.properties.id}, {dentro: true});
    mostrarInterior(id, true);
  }
  atualizarExteriores();
}

function entrar(id: string): void {
  if (dentro === id) return;
  abertosPelaRota.delete(id);
  if (dentro) sair(false);
  const p = plantas.get(id);
  if (!p) return;
  dentro = id;
  mapa.setFeatureState({source: 'campus', id: p.predio.properties.id}, {dentro: true});
  mapa.setFilter('predio-aberto', ['==', ['get', 'id'], p.predio.properties.id]);
  mostrarInterior(id, true);
  atualizarExteriores();
  $('dentro-nome').textContent = p.nome;
  $('dentro').hidden = false;
  document.body.classList.add('dentro');
  montarAndares(p);
  atualizarRotulosPredio();
  atualizarSalas();
  desenharRota();
}

function sair(comCamera = true): void {
  if (!dentro) return;
  const p = plantas.get(dentro)!;
  if (!rotaAtual?.resultado?.predios?.includes(dentro)) mapa.setFeatureState({source: 'campus', id: p.predio.properties.id}, {dentro: false});
  mapa.setFilter('predio-aberto', ['==', ['get', 'id'], '']);
  // Prédio da rota continua aberto, no térreo (num andar de cima, a casca descia e o
  // andar sumia: ficava um buraco no lugar do prédio).
  const manter = rotaAtual?.resultado?.predios?.includes(dentro);
  if (manter && p.andar !== 0) { p.andar = 0; filtrarAndar(p); }
  if (!manter) {
    mostrarInterior(dentro, false);
  } else {
    abertosPelaRota.add(dentro);
    mapa.setFeatureState({source: 'campus', id: p.predio.properties.id}, {dentro: true});
  }
  if (selecao?.tipo === 'sala' && selecao.predio === dentro) limparSelecao();
  dentro = null;
  atualizarExteriores();
  $('dentro').hidden = true;
  document.body.classList.remove('dentro');
  marcasSala.forEach((m) => m.remove());
  marcasSala = [];
  atualizarRotulosPredio();
  desenharRota();
  if (comCamera && mapa.getZoom() > ZOOM_SAI - 0.4) mapa.easeTo({zoom: 17.2, duration: reduzMovimento ? 0 : 700});
}

function montarAndares(p: Planta): void {
  const box = $('andares');
  box.replaceChildren();
  box.hidden = p.andares.length < 2;
  for (const a of p.andares) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = a.nome;
    b.dataset.nivel = String(a.nivel);
    b.setAttribute('aria-pressed', String(a.nivel === p.andar));
    b.addEventListener('click', () => trocarAndar(a.nivel));
    box.append(b);
  }
}

function trocarAndar(nivel: number): void {
  const p = dentro ? plantas.get(dentro) : undefined;
  if (!p || p.andar === nivel) return;
  p.andar = nivel;
  filtrarAndar(p);
  $('andares').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.nivel) === nivel)));
  if (selecao?.tipo === 'sala' && selecao.andar !== nivel) limparSelecao();
  atualizarSalas();
  desenharRota();
}

// Prédio com planta sob o ponto `c` (a mesma regra decide antes de mover a câmera).
function predioEm(c: LngLat): string | null {
  for (const p of plantas.values()) {
    const anel = anelExterno(p.predio);
    if (dentroDe(c, anel) || metros(c, centro(anel)) < 25) return p.id;
  }
  return null;
}
// Meio da parte livre da tela (acima da folha, à direita do painel): é para onde a pessoa
// olha e onde a câmera põe o que enquadra. O centro do canvas fica escondido atrás da folha.
function centroVisivel(): LngLat {
  const m = margem(), tela = mapa.getCanvas();
  const x = (m.left + tela.clientWidth - m.right) / 2, y = (m.top + tela.clientHeight - m.bottom) / 2;
  try { return mapa.unproject([x, y]).toArray() as LngLat; } catch { return mapa.getCenter().toArray() as LngLat; }
}
const saiDe = (id: string, c: LngLat, z: number) => z < ZOOM_SAI || (!dentroDe(c, anelExterno(plantas.get(id)!.predio)) && metros(c, centro(anelExterno(plantas.get(id)!.predio))) > 70);

function conferirDentro() {
  // Animação da rota (ou de "ver por dentro") já decidiu o prédio e o andar: não brigar com ela.
  if (travado || mirando) return;
  const z = mapa.getZoom(), c = centroVisivel();
  if (dentro) {
    if (saiDe(dentro, c, z)) sair(false);
    return;
  }
  if (z < ZOOM_ENTRA || !interioresAuto) return;
  const id = predioEm(c);
  if (id) entrar(id);
}

/* Câmera: um movimento por vez, com padding zero (o centro é o meio do canvas; a parte
   livre da tela entra pela conta de enquadrar()). Enquanto anda, entrar/sair automático
   fica desligado; solta no fim, na interrupção pelo usuário ou por tempo. */
type AlvoCamera = {center: LngLat; zoom: number; bearing: number; pitch: number};
function alvoCamera(pontos: number[][], {rumo = mapa.getBearing(), inclinacao = tresD ? INCLINACAO : 0, ...opcoes}:
  {rumo?: number; inclinacao?: number; zoomMin?: number; zoomMax?: number; zoom?: number | null} = {}): AlvoCamera | null {
  const tela = mapa.getCanvas();
  const r = enquadrar(pontos, {largura: tela.clientWidth, altura: tela.clientHeight, margem: margem(), rumo, inclinacao,
    zoomMin: 15, zoomMax: 20.5, ...opcoes});
  return r && {center: r.centro, zoom: r.zoom, bearing: rumo, pitch: inclinacao};
}

function moverCamera(alvo: AlvoCamera | null, {duracao = 850, travar = true} = {}): void {
  if (!alvo) return;
  mapa.stop();
  const vez = ++contaCamera;
  if (travar) travado = vez;
  const soltar = () => { if (travado === vez) travado = 0; };
  const d = reduzMovimento ? 0 : duracao;
  mapa.once('moveend', soltar);
  setTimeout(soltar, d + 500);
  mapa.easeTo({...alvo, padding: {top: 0, bottom: 0, left: 0, right: 0}, duration: d, essential: true});
}

/* ================================================================ rótulos no mapa */

// Badge do prédio no mapa: ícone do tipo (ensino, RU, laboratório...) e nome. Tocar leva até ele.
const PRINCIPAIS = new Set(['ued', 'uac', 'ru', 'ldtea']);

function marcaPredio(f: Feicao): MarcaPredio {
  const p = f.properties;
  const planta: Planta | undefined = p.predio ? plantas.get(p.predio) : undefined;
  const tipo = tipoDoPredio({...p, nome: `${p.nome || ''} ${planta?.titulo || ''}`});
  const el = document.createElement('button');
  el.type = 'button';
  el.className = `cp-pin cp-pin--${tipo.tipo}${planta ? ' com-planta' : ' simples'}`;
  el.style.setProperty('--pin-cor', tipo.cor);
  el.innerHTML = `<span class="ico">${tipo.icone}</span>`;
  const txt = document.createElement('span');
  txt.className = 'nome';
  const emObras = p.tipo === 'quadra' && chao.features.some(area=>area.properties.tipo==='area_obra'
    && area.properties.interditada && dentroDe(centro(anelExterno(f)), anelExterno(area)));
  txt.textContent = emObras ? 'Quadra · em obras' : planta ? planta.nome : nomeCurto(p.nome) || tipo.rotulo;
  el.append(txt);
  el.title = planta ? `${planta.nome} · ${planta.titulo || tipo.rotulo}` : (p.nome || tipo.rotulo);
  if (emObras) el.title += ' · Em obras, acesso restrito';
  el.setAttribute('aria-label', `${p.nome || tipo.rotulo}${emObras ? ', em obras, acesso restrito' : ''}${planta ? ', com mapa por dentro' : ''}. Ir até o prédio`);
  el.addEventListener('click', (ev) => { ev.stopPropagation(); selecionarPredio(f, true); });
  const m = new maplibregl.Marker({element: el, anchor: 'bottom', offset: [0, -6]}).setLngLat(centro(anelExterno(f)));
  return Object.assign(m, {feicao: f, importante: Boolean(planta),
    // Só os prédios principais aparecem de longe (os outros com mapa ocupavam a tela toda).
    principal: PRINCIPAIS.has(p.predio),
    generico: !planta && /^(lab|laborat[oó]rio|oficina)$/i.test((p.nome || '').trim())});
}

function montarRotulosPredio() {
  marcasPredio = campus.features
    .filter((f) => (f.properties.tipo === 'predio' && (f.properties.nome || f.properties.predio)) || f.properties.tipo === 'quadra')
    .map(marcaPredio);
  atualizarRotulosPredio();
}

// Tamanho dos rótulos pelo zoom: de longe só o ícone (menor) dos prédios principais, para a
// modelagem aparecer; no meio, ícone e nome compactos; de perto, a badge inteira.
// Nomes só bem de perto: antes apareciam cedo e tampavam a modelagem do campus.
const ZOOM_ROTULO_MEDIO = 17.4, ZOOM_ROTULO_PERTO = 18.3;
function nivelRotulos() {
  const z = mapa.getZoom();
  const nivel = z < ZOOM_ROTULO_MEDIO ? 'longe' : z < ZOOM_ROTULO_PERTO ? 'medio' : 'perto';
  const raiz = mapa.getContainer();
  if (raiz.dataset.rotulos !== nivel) raiz.dataset.rotulos = nivel;
}

function atualizarRotulosPredio() {
  const z = mapa.getZoom();
  nivelRotulos();
  for (const m of marcasPredio) {
    const aberto = dentro && m.feicao.properties.predio === dentro;
    // Secundários só bem de perto; dentro de um prédio, só ele importa (os outros somem).
    const minimo = m.principal ? ZOOM_PREDIOS + .8 : m.importante ? 18 : m.generico ? 19.2 : 18.7;
    const mostra = !aberto && z >= minimo && !(dentro && !m.principal);
    if (mostra && !m._map) m.addTo(mapa);
    if (!mostra && m._map) m.remove();
    m.getElement().classList.toggle('ativo', selecao?.tipo === 'predio' && selecao.id === m.feicao.properties.id);
  }
  requestAnimationFrame(() => evitarSobreposicao(marcasPredio.filter((m) => m._map), (m) => (m.principal ? 3 : m.importante ? 2 : 1)));
}

function marcaSala(p: Planta, f: Feicao): MarcaSala {
  const props = f.properties;
  const info = infoDe(props);
  const el = document.createElement('div');
  el.className = 'cp-room';
  el.style.visibility = 'hidden';
  if (DISCRETOS.has(props.categoria)) el.classList.add('discreto');
  if (info.icone) {
    const ico = document.createElement('span');
    ico.className = 'ico';
    ico.style.background = info.cor === '#fbf8f1' ? '#2f8f8a' : info.cor;
    ico.innerHTML = ICONES[info.icone];
    el.append(ico);
  }
  const nome = document.createElement('span');
  nome.className = 'nome';
  nome.textContent = props.nome;
  el.append(nome);
  el.addEventListener('click', (ev) => { ev.stopPropagation(); selecionarSala(p.id, props.id); });
  const m = new maplibregl.Marker({element: el, anchor: 'bottom'}).setLngLat(rotuloDe(f));
  return Object.assign(m, {feicao: f, meta: p.doc.properties!, sala: props.id as string, categoria: props.categoria as string,
    peso: (info.icone ? 1e6 : 0) + (DISCRETOS.has(props.categoria) ? -1e6 : 0) + (props.area_m2 || 0)});
}

// Rótulos das salas: só recria quando muda o prédio ou o andar (antes, a cada fim de zoom).
let salasDe = '';
function atualizarSalas() {
  const chave = dentro && mapa.getZoom() >= ZOOM_SALAS ? `${dentro}:${plantas.get(dentro)?.andar}` : '';
  if (chave && chave === salasDe && marcasSala.length) { marcarSalaAtiva(); return; }
  salasDe = chave;
  marcasSala.forEach((m) => m.remove());
  marcasSala = [];
  if (!chave) return;
  const p = plantas.get(dentro!)!;
  marcasSala = p.doc.features
    .filter((f) => f.properties.tipo === 'ambiente' && f.properties.andar === p.andar && f.properties.nomeado)
    .map((f) => { const m = marcaSala(p, f); m.addTo(mapa); return m; });
  marcarSalaAtiva();
}

function marcarSalaAtiva() {
  const realce = $('atalhos').querySelector<HTMLElement>('[aria-pressed=true]')?.dataset.cats?.split(',') || [];
  for (const m of marcasSala) {
    m.getElement().classList.toggle('ativo', selecao?.tipo === 'sala' && selecao.id === m.sala);
    m.getElement().classList.toggle('realce', realce.includes(m.categoria));
  }
  mapa.triggerRepaint();
  requestAnimationFrame(() => evitarSobreposicao(marcasSala, pesoSala, '.nome'));
}

// Peso do rótulo da sala: a selecionada sempre por cima.
const pesoSala = (m: MarcaSala) => (selecao?.tipo === 'sala' && selecao.id === m.sala ? 1e9 : m.peso);

function evitarSobreposicao<M extends MapLibre.Marker>(marcas: M[], peso: (m: M) => number, parte: string | null = null): void {
  const ocupados: DOMRect[] = [];
  for (const m of [...marcas].sort((a, b) => peso(b) - peso(a))) {
    const el = parte ? m.getElement().querySelector<HTMLElement>(parte) : m.getElement();
    if (!el) continue;
    el.style.visibility = '';
    const r = el.getBoundingClientRect();
    if (!r.width) continue;
    if (ocupados.some((o) => r.left < o.right + 4 && r.right > o.left - 4 && r.top < o.bottom + 2 && r.bottom > o.top - 2)) el.style.visibility = 'hidden';
    else ocupados.push(r);
  }
}

/* ================================================================ folha inferior */

// Recolhido: no início, cabe a busca e o cartão inteiro do Milton (protagonista); o cartão
// cortado ao meio não se lia. Nas outras vistas, 178 px. Nunca mais que 40% da tela.
function alturaRecolhida(): number {
  const heroi = document.querySelector<HTMLElement>('#v-inicio:not([hidden]) .mi-heroi');
  const painel = $('painel');
  if (!heroi || !painel) return 178;
  const fundo = heroi.offsetTop + heroi.offsetHeight + 14;
  let alvo = fundo;
  for (let el = heroi.offsetParent as HTMLElement | null; el && el !== painel; el = el.offsetParent as HTMLElement | null) alvo += el.offsetTop;
  return Math.max(178, Math.min(Math.round(innerHeight * 0.4), alvo));
}
const ALTURAS: Record<AlturaFolha, () => number> = {baixo: alturaRecolhida, meio: () => Math.round(innerHeight * 0.5), alto: () => innerHeight - 84};

function altura(nome: AlturaFolha): void {
  const painel = $('painel');
  painel.dataset.altura = nome;
  if (mirando) setTimeout(posicionarMira, 280);
  if (largo()) {
    painel.style.height = '';
    document.documentElement.style.setProperty('--folha', '0px');
    return;
  }
  const px = ALTURAS[nome]();
  // Folha aberta no celular: o mapa fica livre (sem os botões flutuantes por cima).
  document.body.classList.toggle('folha-aberta', nome !== 'baixo');
  painel.style.height = `${px}px`;
  document.documentElement.style.setProperty('--folha', `${px}px`);
}

// Arrasta pela alça entre baixo, meio e alto; toque simples alterna baixo/meio.
function arrastavel() {
  const painel = $('painel'), alca = $('alca');
  let y0 = 0, h0 = 0, ativo = false, moveu = false;
  alca.addEventListener('pointerdown', (ev) => {
    if (largo()) return;
    ativo = true; moveu = false; y0 = ev.clientY; h0 = painel.getBoundingClientRect().height;
    painel.classList.add('arrastando');
    alca.setPointerCapture(ev.pointerId);
  });
  alca.addEventListener('pointermove', (ev) => {
    if (!ativo) return;
    const dy = y0 - ev.clientY;
    if (Math.abs(dy) > 4) moveu = true;
    const h = Math.max(ALTURAS.baixo(), Math.min(ALTURAS.alto(), h0 + dy));
    painel.style.height = `${h}px`;
    document.documentElement.style.setProperty('--folha', `${h}px`);
  });
  const fim = (ev: PointerEvent) => {
    if (!ativo) return;
    ativo = false;
    painel.classList.remove('arrastando');
    if (!moveu) { altura(painel.dataset.altura === 'baixo' ? 'meio' : 'baixo'); return; }
    const h = painel.getBoundingClientRect().height + (y0 > ev.clientY ? 60 : -60);  // empurra no sentido do gesto
    const alvo = (Object.entries(ALTURAS) as [AlturaFolha, () => number][]).sort((a, b) => Math.abs(a[1]() - h) - Math.abs(b[1]() - h))[0][0];
    altura(alvo);
  };
  alca.addEventListener('pointerup', fim);
  alca.addEventListener('pointercancel', fim);
}

const VISTAS: Vista[] = ['v-inicio', 'v-lista', 'v-detalhe', 'v-rota', 'v-mira'];

function mostrarVista(id: Vista, {empilhar = true, alt}: {empilhar?: boolean; alt?: AlturaFolha} = {}): void {
  const atual = VISTAS.find((v) => !$(v).hidden);
  if (empilhar && atual && atual !== id) historico.push(atual);
  for (const v of VISTAS) $(v).hidden = v !== id;
  $('painel').querySelector('.cp-sheet-body')!.scrollTop = 0;
  if (alt) altura(alt);
}

function voltar() {
  const atual = VISTAS.find((v) => !$(v).hidden);
  const anterior = historico.pop() || 'v-inicio';
  if (atual === 'v-detalhe') limparSelecao();
  if (atual === 'v-rota') limparRota();
  if (anterior === 'v-inicio') { inicio(); return; }
  mostrarVista(anterior, {empilhar: false, alt: 'meio'});
}

function inicio() {
  fecharMira();
  historico = [];
  limparSelecao();
  limparRota();
  escolhendo = null;
  $('atalhos').querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', 'false'));
  mostrarVista('v-inicio', {empilhar: false, alt: 'baixo'});
  history.replaceState(null, '', dentro ? `#${dentro}` : location.pathname);
}

/* ---------- atalhos (pontos de interesse) ---------- */

interface Atalho {nome: string; cats: string[]; icone?: string; filtro?: RegExp; cor: string}
const ATALHOS: Atalho[] = [
  {nome: 'Banheiros', cats: ['banheiro'], icone: 'wc', cor: CATEGORIAS.banheiro.cor},
  {nome: 'Lanche e copa', cats: ['convivencia'], icone: 'cafe', cor: CATEGORIAS.convivencia.cor},
  {nome: 'Salas de aula', cats: ['sala'], filtro: /aula/i, cor: '#d9a441'},
  {nome: 'Laboratórios', cats: ['laboratorio'], cor: '#4f86c6'},
  {nome: 'Escadas', cats: ['escada'], icone: 'escada', cor: CATEGORIAS.escada.cor},
  {nome: 'Acessível', cats: ['elevador', 'rampa'], icone: 'rampa', cor: '#d98a1e'},
];

function montarAtalhos() {
  const box = $('atalhos');
  for (const a of ATALHOS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'u-chip';
    b.dataset.cats = a.cats.join(',');
    b.setAttribute('aria-pressed', 'false');
    b.innerHTML = `<span class="bola" style="background:${a.cor}">${a.icone ? ICONES[a.icone] : SVG.pino}</span>`;
    b.append(a.nome);
    b.addEventListener('click', () => abrirAtalho(a, b));
    box.append(b);
  }
}

function abrirAtalho(a: Atalho, botao: HTMLElement): void {
  $('atalhos').querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === botao)));
  const itens: Item[] = [];
  for (const p of plantas.values()) {
    for (const f of p.doc.features) {
      const s = f.properties;
      if (s.tipo !== 'ambiente' || !s.nomeado || !a.cats.includes(s.categoria) || (a.filtro && !a.filtro.test(s.nome))) continue;
      itens.push(itemSala(p, f));
    }
  }
  itens.sort((x, y) => (x.distancia ?? 0) - (y.distancia ?? 0) || x.extra.localeCompare(y.extra) || x.rotulo.localeCompare(y.rotulo));
  listar(a.nome, itens, meuPonto ? 'Mais perto de você primeiro.' : `${itens.length} no campus.`);
  marcarSalaAtiva();
}

/* ---------- listas ---------- */

function montarListaPredios() {
  const itens = [...plantas.values()];
  const base = itens.length > 0 ? itens : (listaPlantasMetadados.map((p) => {
    const predio = campus?.features.find((f) => ['predio', 'quadra'].includes(f.properties.tipo) && f.properties.predio === p.id);
    return predio ? {id: p.id as string, nome: p.nome as string, titulo: p.titulo as string, andares: [{nivel: 0, nome: 'Térreo'}], predio, doc: {type: 'FeatureCollection', features: []}} as unknown as Planta : null;
  }).filter(Boolean) as Planta[]);

  $('lista-predios').replaceChildren(...base.map((p) => {
    const pl = plantas.get(p.id);
    const n = pl ? pl.doc.features.filter((f) => f.properties.tipo === 'ambiente' && f.properties.nomeado).length
      : ((listaPlantasMetadados.find((m) => m.id === p.id)?.ambientes as number) || 0);
    const li = document.createElement('li');
    const tipo = tipoDoPredio({...p.predio.properties, nome: `${p.nome} ${p.titulo || ''}`});
    const andares = (pl ? pl.andares : p.andares).length === 1 ? '1 andar' : `${(pl ? pl.andares : p.andares).length} andares`;
    li.append(botaoItem({rotulo: p.titulo ? `${p.nome} · ${p.titulo}` : p.nome, extra: `${andares} · ${n} ${n === 1 ? 'ambiente' : 'ambientes'}`,
      cor: tipo.cor, icone: tipo.icone, ir: () => selecionarPredio(p.predio, true)}));
    return li;
  }));
}

function botaoItem(it: Item, i?: number, atual?: number): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'cp-item';
  b.setAttribute('role', 'option');
  if (i !== undefined) b.setAttribute('aria-selected', String(i === atual));
  // Pastilha clara com o glifo na cor (sem color-mix, o navegador antigo usa a cor cheia).
  const claro = /^(#|var\()/.test(String(it.cor)) && !String(it.icone || '').includes('viewBox="0 0 100 100"');
  b.innerHTML = claro
    ? `<span class="ico" style="--ico-cor:${it.cor};background:${it.cor};background:color-mix(in srgb, ${it.cor} 15%, transparent)">${it.icone || SVG.pino}</span>`
    : `<span class="ico" style="background:${it.cor}">${it.icone || SVG.pino}</span>`;
  const txt = document.createElement('span');
  txt.className = 'txt';
  const forte = document.createElement('strong');
  forte.textContent = it.rotulo;
  const peq = document.createElement('small');
  peq.textContent = it.extra + (it.distancia != null ? ` · ${distTexto(it.distancia)}` : '');
  txt.append(forte, peq);
  b.append(txt);
  b.insertAdjacentHTML('beforeend', SVG.seta);
  b.addEventListener('click', () => it.ir());
  return b;
}

function distTexto(m: number): string { return m < 1000 ? `${Math.max(5, Math.round(m / 5) * 5)} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`; }

function itemSala(p: Planta, f: Feicao): Item {
  const s = f.properties;
  const info = infoDe(s);
  const alvo: Ponta = {tipo: 'sala', predio: p.id, id: s.id, nome: `${s.nome} (${p.nome})`};
  return {rotulo: s.nome, extra: `${p.nome} · ${nomeAndar(p, s.andar)}`, cor: info.cor === '#fbf8f1' ? '#2f8f8a' : info.cor,
    icone: info.icone ? ICONES[info.icone] : null, distancia: meuPonto ? metros(meuPonto, rotuloDe(f)) : null,
    chave: semAcento(`${s.nome} ${info.um} ${s.id} ${p.nome} ${p.titulo}`), alvo,
    ir: () => (escolhendo ? definirPonta(alvo) : selecionarSala(p.id, s.id, true))};
}

function listar(titulo: string, itens: Item[], nota?: string): void {
  $('lista-titulo').textContent = titulo;
  const ul = $('resultados');
  ul.replaceChildren(...(itens.length ? itens.map((it) => { const li = document.createElement('li'); li.append(botaoItem(it)); return li; })
    : [Object.assign(document.createElement('li'), {className: 'cp-vazio', textContent: 'Nada por aqui ainda.'})]));
  if (nota) ul.prepend(Object.assign(document.createElement('li'), {className: 'cp-nota', textContent: nota}));
  mostrarVista('v-lista', {alt: 'meio'});
}

/* ================================================================ seleção e detalhe */

function limparSelecao(): void {
  if (!selecao) return;
  if (selecao.tipo === 'predio') mapa.setFeatureState({source: 'campus', id: selecao.id}, {ativo: false});
  if (selecao.tipo === 'sala') mapa.setFeatureState({source: `int-${selecao.predio}`, id: selecao.id}, {sel: false});
  selecao = null;
  atualizarRotulosPredio();
  marcarSalaAtiva();
}

function fato(svg: string, texto: string): HTMLLIElement {
  const li = document.createElement('li');
  li.innerHTML = svg;
  li.append(texto);
  return li;
}

// Cor clara (luminância alta)? Aceita #rgb e #rrggbb; outras notações contam como escuras.
function corClara(cor: string): boolean {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(cor.trim());
  if (!m) return false;
  const h = m[1].length === 3 ? [...m[1]].map((c) => c + c).join('') : m[1];
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4));
  return .2126 * r + .7152 * g + .0722 * b > .4;
}

const BOTOES = ['d-rota', 'd-entrar', 'd-fotografar', 'd-ficha', 'd-coletar', 'd-compartilhar', 'd-cardapio'];
// Prédio do RU: o cartão leva também à tela do cardápio (/ru).
const PREDIO_RU = 'ru';

function detalhe({tipo, nome, fatos, cor, botoes, nota}:
  {tipo: string; nome: string; fatos: HTMLElement[]; cor?: string; botoes: Record<string, {href?: string; texto?: string} | null>; nota?: string}): void {
  $('d-tipo').textContent = tipo;
  $('d-tipo').style.background = cor || '';
  // Cores de categoria claras (laboratório, sala...) com texto branco não se liam: texto escuro nelas.
  $('d-tipo').style.color = cor ? (corClara(cor) ? '#14202c' : '#fff') : '';
  $('d-nome').textContent = nome;
  $('d-fatos').replaceChildren(...fatos);
  for (const id of BOTOES) $(id).hidden = !(id in botoes);
  for (const [id, v] of Object.entries(botoes)) {
    if (v?.href) $(id).href = v.href;
    if (v?.texto) $(id).querySelector('.rotulo')!.textContent = v.texto;
  }
  $('d-nota').hidden = !nota;
  $('d-nota').textContent = nota || '';
  mostrarVista('v-detalhe', {alt: 'meio'});
}

function selecionarPredio(f: Feicao, voar = false): void {
  if (escolhendo) { definirPonta({tipo: 'predio', feicao: f, nome: nomeDoPredio(f)}); return; }
  limparSelecao();
  const p = f.properties;
  const planta: Planta | undefined = p.predio ? plantas.get(p.predio) : undefined;
  selecao = {tipo: 'predio', id: p.id, feicao: f};
  mapa.setFeatureState({source: 'campus', id: p.id}, {ativo: true});
  const fatos: HTMLLIElement[] = [];
  if (planta) fatos.push(fato(SVG.andar, planta.andares.map((a) => a.nome).join(' e ')));
  else if (p.andares) fatos.push(fato(SVG.andar, p.andares === 1 ? '1 pavimento' : `${p.andares} pavimentos`));
  if (p.altura) fatos.push(fato(SVG.altura, `${Math.round(p.altura)} m de altura`));
  if (planta) fatos.push(fato(SVG.area, `${planta.doc.features.filter((x) => x.properties.tipo === 'ambiente' && x.properties.nomeado).length} ambientes`));
  if (meuPonto) fatos.push(fato(SVG.pino, `a ${distTexto(metros(meuPonto, centro(anelExterno(f))))} de você`));
  detalhe({
    tipo: planta ? 'Prédio · mapa por dentro' : p.tipo === 'quadra' ? 'Área esportiva' : 'Prédio',
    nome: nomeDoPredio(f), fatos,
    botoes: {'d-rota': null, ...(planta ? {'d-entrar': null, 'd-ficha': {href: `/planta?predio=${encodeURIComponent(planta.id)}`, texto: 'Mapa interno completo'}} : {'d-coletar': null}), 'd-compartilhar': null,
      ...((planta?.id ?? p.predio) === PREDIO_RU ? {'d-cardapio': null} : {})},
    nota: planta ? '' : 'Este prédio ainda não tem planta no mapa. A coleta funciona pelo GPS.',
  });
  atualizarRotulosPredio();
  history.replaceState(null, '', planta ? `#${planta.id}` : location.pathname);
  if (voar) moverCamera(alvoCamera(anelExterno(f), {zoomMax: 17.6}), {duracao: 900, travar: false});
}

function nomeDoPredio(f: Feicao): string {
  const planta: Planta | undefined = f.properties.predio ? plantas.get(f.properties.predio) : undefined;
  return planta ? (planta.titulo && planta.titulo !== planta.nome ? `${planta.nome} · ${planta.titulo}` : planta.nome) : (f.properties.nome || 'Prédio sem nome');
}

function selecionarSala(predioId: string, salaId: string, voar = false): void {
  const p = plantas.get(predioId);
  const f = ambienteDe(p, salaId);
  if (!p || !f) return;
  salaId = f.properties.id;
  if (escolhendo) { definirPonta({tipo: 'sala', predio: predioId, id: salaId, nome: `${f.properties.nome} (${p.nome})`}); return; }
  limparSelecao();
  if (dentro !== predioId) entrar(predioId);
  if (p.andar !== f.properties.andar) trocarAndar(f.properties.andar);
  selecao = {tipo: 'sala', id: salaId, predio: predioId, andar: f.properties.andar};
  mapa.setFeatureState({source: `int-${predioId}`, id: salaId}, {sel: true});
  const s = f.properties;
  const info = infoDe(s);
  const fatos = [fato(SVG.predio, `${p.nome} · ${nomeAndar(p, s.andar)}`), fato(SVG.area, `${Math.round(s.area_m2)} m²`), fato(SVG.codigo, s.id)];
  if (meuPonto) fatos.push(fato(SVG.pino, `a ${distTexto(metros(meuPonto, rotuloDe(f)))} de você`));
  detalhe({
    tipo: info.um, cor: info.cor, nome: s.nome, fatos,
    botoes: {
      'd-rota': null,
      'd-fotografar': {href: `/coleta?predio=${encodeURIComponent(predioId)}&sala=${encodeURIComponent(salaId)}`},
      'd-ficha': {href: `/planta?predio=${encodeURIComponent(predioId)}#${encodeURIComponent(salaId)}`, texto: 'Fotos e propostas'},
      'd-compartilhar': null,
    },
  });
  marcarSalaAtiva();
  history.replaceState(null, '', `#${predioId}/${salaId}`);
  // Travado: no caminho até outro prédio, o centro passa longe e o automático fecharia este.
  if (voar) moverCamera(alvoCamera([[...rotuloDe(f), alturaDe(predioId, s.andar)]], {zoom: Math.max(mapa.getZoom(), 19.3)}), {duracao: 900});
}

// Parte livre da tela: a altura-alvo da folha (style.height, que altura() e o arrasto
// definem na hora) e não a altura no meio da transição do CSS.
function margem() {
  const alt = ($('painel').dataset.altura || 'baixo') as AlturaFolha;
  const folha = parseFloat($('painel').style.height) || ALTURAS[alt]();
  return margemDaTela({largo: largo(), alturaTela: innerHeight, folha});
}

// Altura (m) do piso de um andar do prédio, como nas camadas internas.
function alturaDe(predio: string, andar: number): number {
  const props: Props = plantas.get(predio)?.doc.properties || {};
  return (props.referencia_vertical_m || 0) + (andar || 0) * (props.pe_direito || 4.1);
}

// "Ver por dentro": abre o prédio já, depois anda até ele (sem fitBounds + moveend + easeTo).
function irParaPredio(id: string, andar: number | null = null): void {
  const p = plantas.get(id);
  if (!p) return;
  entrar(id);
  if (andar !== null) trocarAndar(andar);
  moverCamera(alvoCamera(anelExterno(p.predio).map(([x, y]) => [x, y, alturaDe(id, p.andar)]),
    {zoomMin: ZOOM_ENTRA + 0.3, zoomMax: 19.2}), {duracao: 1000});
}

/* ================================================================ busca */

function montarIndice() {
  indice = [];
  for (const f of campus.features) {
    const p = f.properties;
    if (p.tipo !== 'predio' && p.tipo !== 'quadra') continue;
    const planta: Planta | undefined = p.predio ? plantas.get(p.predio) : undefined;
    if (!p.nome && !planta) continue;
    const nome = nomeDoPredio(f);
    const alvo: Ponta = {tipo: 'predio', feicao: f, nome};
    // Título curto (o nome) e a explicação embaixo: "Laboratório anexo · Laboratório…" repetia e cortava.
    const titulo = planta ? planta.nome : nome;
    const tipoTxt = planta?.titulo && planta.titulo !== planta.nome ? planta.titulo : (p.tipo === 'quadra' ? 'Área esportiva' : 'Prédio');
    indice.push({rotulo: titulo, extra: planta ? `${tipoTxt} · tem mapa por dentro` : tipoTxt,
      cor: planta ? 'var(--azul-700)' : '#8a96a6', icone: SVG.predio, peso: planta ? 3 : 1,
      chave: semAcento(`${nome} ${p.nome || ''}`), alvo,
      ir: () => (escolhendo ? definirPonta(alvo) : selecionarPredio(f, true))});
  }
  for (const p of plantas.values()) {
    for (const f of p.doc.features) if (f.properties.tipo === 'ambiente' && f.properties.nomeado) indice.push({...itemSala(p, f), peso: 2});
  }
}

const VAZIAS = new Set(['de', 'da', 'do', 'das', 'dos', 'na', 'no', 'a', 'o', 'e', 'em']);

function procurar(texto: string, limite = 12): Item[] {
  const termos = semAcento(texto).split(/\s+/).filter((t) => t.length > 1 && !VAZIAS.has(t));
  if (!termos.length) return [];
  const q = semAcento(texto).trim();
  return indice.filter((it) => termos.every((t) => it.chave!.includes(t)))
    .map((it) => ({it, s: (semAcento(it.rotulo) === q ? 100 : 0) + (semAcento(it.rotulo).startsWith(q) ? 20 : 0) + (it.peso || 0) * 3 - it.rotulo.length / 20
      - (it.distancia != null ? it.distancia / 200 : 0)}))
    .sort((a, b) => b.s - a.s).slice(0, limite).map((x) => x.it);
}

// "estou na UED e quero ir para a cantina", "da biblioteca para o banheiro", "como chego na UAC"
export function entenderFrase(texto: string): {de: string | null; para: string} | null {
  const t = texto.trim();
  const padroes = [
    /^(?:eu\s+)?(?:estou|to|tô|estamos)\s+(?:na|no|em|perto\s+d[aeo])\s+(.+?)\s*,?\s*(?:e\s+)?(?:quero|queria|preciso|vou|gostaria\s+de)\s+(?:ir\s+)?(?:para|pra|pro|até|ao|à|a|na|no)\s+(.+)$/i,
    /^(?:sair\s+)?d[aeo]s?\s+(.+?)\s+(?:para|pra|pro|até|ao|à)\s+(.+)$/i,
    /^(?:como\s+(?:chego|chegar|vou)|quero\s+ir|ir|me\s+leva|leva\s+me)\s+(?:para|pra|pro|até|ao|à|a|na|no)\s+(.+)$/i,
  ];
  const limpa = (s: string) => s.replace(/^(?:a|o|as|os)\s+/i, '').replace(/[?.!]+$/, '').trim();
  for (const [i, re] of padroes.entries()) {
    const m = t.match(re);
    if (m) return i === 2 ? {de: null, para: limpa(m[1])} : {de: limpa(m[1]), para: limpa(m[2])};
  }
  return null;
}

function montarBusca() {
  const campo = $('busca');
  let achados: Item[] = [], atual = 0;
  const desenhar = () => {
    const frase = entenderFrase(campo.value);
    $('lista-titulo').textContent = escolhendo === 'origem' ? 'De onde você sai?' : escolhendo === 'destino' ? 'Para onde você vai?' : campo.value.trim() ? 'Resultados' : 'Buscar';
    const extras: Item[] = [];
    if (escolhendo === 'origem') extras.push({rotulo: 'Minha localização', extra: 'Usar o GPS do aparelho', cor: 'var(--azul-500)', icone: SVG.inicio, ir: () => usarGps()});
    if (escolhendo) extras.push({rotulo: 'Escolher no mapa', extra: 'Toque no ponto do mapa', cor: '#5f6e80', icone: SVG.pino, ir: () => escolherNoMapa()});
    if (frase && !escolhendo) extras.push({rotulo: frase.de ? `De ${frase.de} para ${frase.para}` : `Ir para ${frase.para}`, extra: 'Traçar a rota a pé', cor: 'var(--verde-700)', icone: SVG.reto, ir: () => rotaPorFrase(frase)});
    // AI first: pergunta em linguagem natural (ou nada encontrado) vai para o Milton.
    const texto = campo.value.trim();
    if (texto.length > 2 && !escolhendo && window.milton) {
      const pergunta = /\?$|^(onde|qual|quais|quanto|quando|como|que|o que|tem|existe|posso|preciso|me )/i.test(texto)
        || texto.split(/\s+/).length >= 4 || /card[aá]pio|almo[cç]o|jantar|pre[cç]o|hor[aá]rio|disciplina|pr[eé]-?requisito|mat[eé]ria/i.test(texto);
      const item = {rotulo: `Perguntar pro Milton: “${texto.length > 48 ? `${texto.slice(0, 46)}…` : texto}”`, extra: 'Ele responde e te leva até lá',
        cor: '#fff1c2', icone: miltonSvg(40), ir: () => { const t = campo.value; sairDaBusca(); voltar(); window.milton!.perguntar(t); }};
      if (pergunta || !achados.length) extras.unshift(item); else extras.push(item);
    }
    const ul = $('resultados');
    ul.replaceChildren(...[...extras, ...achados].map((it, i) => { const li = document.createElement('li'); li.append(botaoItem(it, i, atual)); return li; }));
    if (!campo.value.trim() && !escolhendo) {
      ul.append(Object.assign(document.createElement('li'), {className: 'cp-nota', textContent: 'Dica: escreva ou fale "estou na UED e quero ir para a cantina da UAC".'}));
    } else if (campo.value.trim() && !achados.length && !frase && !window.milton) {
      ul.append(Object.assign(document.createElement('li'), {className: 'cp-vazio', textContent: 'Nada encontrado. Tente o nome do prédio, da sala ou "banheiro".'}));
    }
    campo.setAttribute('aria-expanded', 'true');
  };
  campo.addEventListener('focus', () => {
    if ($('v-lista').hidden || !escolhendo) mostrarVista('v-lista', {alt: 'alto'});
    else altura('alto');
    achados = procurar(campo.value);
    desenhar();
  });
  campo.addEventListener('input', () => {
    $('limpar').hidden = !campo.value;
    achados = procurar(campo.value);
    atual = 0;
    desenhar();
  });
  campo.addEventListener('keydown', (ev) => {
    const botoes = [...$('resultados').querySelectorAll<HTMLElement>('.cp-item')];
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      atual = (atual + (ev.key === 'ArrowDown' ? 1 : botoes.length - 1)) % Math.max(1, botoes.length);
      botoes.forEach((b, i) => b.setAttribute('aria-selected', String(i === atual)));
    } else if (ev.key === 'Enter') {
      ev.preventDefault();
      const frase = entenderFrase(campo.value);
      if (frase && !escolhendo) rotaPorFrase(frase);
      else botoes[atual]?.click();   // o primeiro item já é o Milton quando é uma pergunta
    } else if (ev.key === 'Escape') {
      campo.blur();
      escolhendo = null;
      sairDaBusca();
      voltar();
    }
  });
  $('limpar').addEventListener('click', () => { campo.value = ''; $('limpar').hidden = true; campo.focus(); campo.dispatchEvent(new Event('input')); });
  // Voz: "estou na UED e quero ir para a cantina".
  const Reconhecer = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (Reconhecer) {
    const mic = $('falar');
    mic.hidden = false;
    mic.addEventListener('click', () => {
      const r = new Reconhecer();
      r.lang = 'pt-BR';
      mic.setAttribute('aria-pressed', 'true');
      aviso('Fale, por exemplo: "estou na UED e quero ir para a cantina"');
      r.onresult = (ev) => {
        campo.value = ev.results[0][0].transcript;
        const frase = entenderFrase(campo.value);
        if (frase) rotaPorFrase(frase);
        // Falou uma pergunta e não um lugar: o Milton responde (AI first).
        else if (window.milton && !procurar(campo.value).length) { const t = campo.value; sairDaBusca(); window.milton!.perguntar(t); }
        else { campo.focus(); campo.dispatchEvent(new Event('input')); }
      };
      r.onend = () => mic.setAttribute('aria-pressed', 'false');
      r.onerror = () => aviso('Não consegui ouvir. Tente digitar.');
      r.start();
    });
  }
}

function sairDaBusca() {
  $('busca').value = '';
  $('limpar').hidden = true;
  $('busca').blur();
}

/* ================================================================ rotas */

const textoPonta = (x: Ponta | null | undefined) => (x ? x.nome : '');

function abrirRota(destino: Ponta, origem: Ponta | null = null, calculada?: {rota: Rota; acessivel: boolean}): void {
  sairDaBusca();
  limparSelecao();
  // Para a navegação e apaga a rota anterior (ficava no mapa se o GPS não respondesse).
  limparRota();
  const acessivel = calculada?.acessivel ?? rotaAtual?.acessivel ?? false;
  rotaAtual = {origem: origem || (meuPonto && motor.dentroDoCampus(meuPonto) ? {tipo: 'ponto', lngLat: meuPonto, nome: 'Sua localização'} : null), destino, acessivel};
  mostrarVista('v-rota', {alt: 'meio'});
  atualizarCamposRota();
  if (calculada) {
    rotaAtual.resultado = calculada.rota;
    mostrarResultado(calculada.rota);
    return;
  }
  if (!rotaAtual.origem) usarGps(true);
  else calcularRota();
}

function atualizarCamposRota(): void {
  const {origem, destino, acessivel} = rotaAtual!;
  $('r-de').querySelector('.rotulo')!.textContent = textoPonta(origem) || 'Escolha o ponto de partida';
  $('r-de').classList.toggle('vazio', !origem);
  $('r-para').querySelector('.rotulo')!.textContent = textoPonta(destino) || 'Escolha o destino';
  $('r-para').classList.toggle('vazio', !destino);
  $('r-acessivel').setAttribute('aria-pressed', String(acessivel));
  // Sem partida: as duas opções grandes aparecem; escolhida, somem (toca no "De" para trocar).
  $('r-rapidos').hidden = Boolean(origem);
  $('r-acessivel-chk').checked = Boolean(acessivel);
  // O campo que mudou dá um "pulo" (Waze): fica claro o que foi escolhido.
  for (const [id, x] of [['r-de', origem], ['r-para', destino]] as [string, Ponta | null][]) {
    const el = $(id), chave = x ? JSON.stringify([x.tipo, 'id' in x ? x.id : undefined, 'lngLat' in x ? x.lngLat : undefined, x.nome]) : '';
    if (el.dataset.chave !== chave) { el.dataset.chave = chave; if (x) { el.classList.remove('mudou'); void el.offsetWidth; el.classList.add('mudou'); } }
  }
}

function definirPonta(x: Ponta): void {
  const qual = escolhendo || 'destino';
  escolhendo = null;
  sairDaBusca();
  $('aviso').hidden = true;
  if (!rotaAtual) rotaAtual = {origem: null, destino: null, acessivel: false};
  rotaAtual[qual] = x;
  historico = historico.filter((v) => v !== 'v-lista' && v !== 'v-rota');
  mostrarVista('v-rota', {empilhar: false, alt: 'meio'});
  atualizarCamposRota();
  calcularRota();
}

function escolherPonta(qual: Escolha): void {
  escolhendo = qual;
  mostrarVista('v-lista', {alt: 'alto'});
  $('busca').value = '';
  $('busca').focus();
}

function escolherNoMapa() {
  $('busca').value = '';
  $('busca').blur();
  abrirMira(escolhendo || 'destino');
}

/* ---------- escolher no mapa com o pino fixo (como no Waze) ----------
   O pino fica parado no meio da parte livre do mapa e o mapa anda por baixo: arrastar
   ajusta, tocar num lugar leva o mapa até lá, e "Confirmar" usa o ponto sob o pino. Nada
   de entrar/sair de prédio sozinho nem de câmera pulando enquanto se escolhe. */
function pontoDaMira(): [number, number] {
  const m = margem(), tela = mapa.getContainer();
  return [(m.left + tela.clientWidth - m.right) / 2, (m.top + tela.clientHeight - m.bottom) / 2];
}

function posicionarMira() {
  if (!mirando) return;
  const [x, y] = pontoDaMira();
  const el = $('mira');
  el.style.left = `${x}px`;
  el.style.top = `${y}px`;
}

function alvoNaMira(): Ponta {
  let ll: LngLat;
  try { ll = mapa.unproject(pontoDaMira()).toArray() as LngLat; } catch { ll = mapa.getCenter().toArray() as LngLat; }
  // Dentro do prédio aberto: a sala sob o pino (rota até a porta dela, não até um ponto solto).
  const p = dentro ? plantas.get(dentro) : undefined;
  if (p) {
    const sala = p.doc.features.find((f) => f.properties.tipo === 'ambiente' && f.properties.andar === p.andar
      && f.properties.nomeado && dentroDe(ll, f.geometry.coordinates[0]));
    if (sala) return {tipo: 'sala', predio: p.id, id: sala.properties.id, nome: `${sala.properties.nome} (${p.nome})`};
  }
  const pr = motor.predioEm(ll);
  return {tipo: 'ponto', lngLat: ll, nome: pr?.nome ? `Ponto ${femininoPredio(pr.nome) ? 'na' : 'no'} ${pr.nome}` : 'Ponto no mapa'};
}

let miraQuadro: number | null = null;
function atualizarNomeMira() {
  if (!mirando || miraQuadro) return;
  miraQuadro = requestAnimationFrame(() => {
    miraQuadro = null;
    if (!mirando) return;
    const bruto = alvoNaMira().nome, nome = bruto === 'Ponto no mapa' ? bruto : bruto.replace(/^Ponto (no|na) /, '');
    const el = $('mira-nome');
    if (el.textContent !== nome) { el.textContent = nome; el.parentElement!.classList.remove('troca'); void el.offsetWidth; el.parentElement!.classList.add('troca'); }
  });
}

function abrirMira(qual: Escolha): void {
  escolhendo = null;
  mirando = qual;
  sairDaBusca();
  $('aviso').hidden = true;
  $('mira-titulo').textContent = qual === 'origem' ? 'Arraste o mapa até de onde você sai' : 'Arraste o mapa até para onde você vai';
  $('mira-confirmar').textContent = qual === 'origem' ? 'Confirmar partida' : 'Confirmar destino';
  mostrarVista('v-mira', {alt: 'baixo'});
  document.body.classList.add('mirando');
  const el = $('mira');
  el.classList.toggle('destino', qual === 'destino');
  el.hidden = false;
  el.classList.remove('cai'); void el.offsetWidth; el.classList.add('cai');
  posicionarMira();
  setTimeout(posicionarMira, 320);   // depois da folha baixar
  // Começa onde faz sentido (a ponta já escolhida ou você), sem pular se já está perto.
  const atual = rotaAtual?.[qual];
  const centroIni = (atual && 'lngLat' in atual ? atual.lngLat : null) || (qual === 'origem' && meuPonto && motor.dentroDoCampus(meuPonto) ? meuPonto : null);
  if (centroIni || mapa.getZoom() < 17) {
    const [x, y] = pontoDaMira(), tela = mapa.getContainer();
    mapa.easeTo({center: centroIni || mapa.getCenter(), zoom: Math.max(mapa.getZoom(), 17.6),
      offset: [x - tela.clientWidth / 2, y - tela.clientHeight / 2], duration: reduzMovimento ? 0 : 700, essential: true});
  }
  atualizarNomeMira();
}

function fecharMira() {
  mirando = null;
  document.body.classList.remove('mirando');
  $('mira').hidden = true;
}

function confirmarMira() {
  if (!mirando) return;
  const qual = mirando, alvo = alvoNaMira();
  const el = $('mira');
  el.classList.add('fixa');
  vibrar(15);
  setTimeout(() => {
    el.classList.remove('fixa');
    fecharMira();
    escolhendo = qual;
    definirPonta(alvo);
  }, reduzMovimento ? 0 : 260);
}

function cancelarMira() {
  fecharMira();
  if (rotaAtual) mostrarVista('v-rota', {empilhar: false, alt: 'meio'});
  else inicio();
}

/* Todo botão do sistema afunda ao apertar, volta com mola e solta uma onda do ponto do
   toque (como no Waze). Delegado no documento: vale também para botões criados depois. */
function instalarToqueAnimado() {
  if (reduzMovimento) return;
  const ALVO = 'button, .u-btn, .u-chip, [role=button], [role=option]';
  let apertado: HTMLElement | null = null;
  const soltar = () => {
    if (!apertado) return;
    const b = apertado;
    apertado = null;
    b.classList.remove('aperta');
    b.classList.remove('solta'); void b.offsetWidth; b.classList.add('solta');
    setTimeout(() => b.classList.remove('solta'), 400);
  };
  document.addEventListener('pointerdown', (ev) => {
    const b = (ev.target as Element | null)?.closest<HTMLElement>(ALVO);
    // Marcador do mapa fica de fora: o MapLibre o posiciona pelo transform.
    if (!b || (b as HTMLButtonElement).disabled || b.closest('.maplibregl-ctrl, .maplibregl-marker')) return;
    apertado = b;
    b.classList.add('aperta');
    if (getComputedStyle(b).overflow === 'hidden') {
      const r = b.getBoundingClientRect(), d = Math.hypot(r.width, r.height) * 2;
      const onda = document.createElement('span');
      onda.className = 'cp-onda';
      onda.style.left = `${ev.clientX - r.left}px`;
      onda.style.top = `${ev.clientY - r.top}px`;
      onda.style.setProperty('--d', `${d}px`);
      b.append(onda);
      setTimeout(() => onda.remove(), 600);
    }
  }, {passive: true});
  for (const t of ['pointerup', 'pointercancel', 'pointerleave', 'dragstart']) document.addEventListener(t, soltar, {passive: true});
}

/* Milton em todo o app: perguntas prontas no cartão do início, botão no detalhe de prédio e
   sala, linha na rota e o rostinho nos botões (o avatar SVG do milton.js). */
function instalarMiltonNoApp() {
  const perguntar = (t: string) => { vibrar(12); window.milton?.perguntar(t); };
  document.querySelectorAll<HTMLElement>('.mi-sugestoes [data-pergunta]').forEach((b) => b.addEventListener('click', () => perguntar(b.dataset.pergunta!)));
  document.querySelectorAll('.mi-mini').forEach((el) => { el.innerHTML = miltonSvg(26); });
  $('d-milton').addEventListener('click', () => {
    const nome = ($('d-nome').textContent || '').trim();
    perguntar(selecao?.tipo === 'sala' ? `Me fala sobre ${nome}: o que tem lá e como eu chego?` : `Me fala sobre o prédio ${nome}: o que tem lá dentro?`);
  });
  $('r-milton').addEventListener('click', () => {
    const d = rotaAtual?.destino?.nome, o = rotaAtual?.origem?.nome;
    perguntar(d ? `Estou indo ${o && o !== 'Sua localização' ? `de ${o} ` : ''}para ${d}. Alguma dica do caminho?` : 'Me ajuda com a rota?');
  });
}

// Toque curto no aparelho (Android); iPhone ignora.
function vibrar(ms = 10) { try { navigator.vibrate?.(ms); } catch { /* sem vibração */ } }

function rotaPorFrase(frase: {de: string | null; para: string}): void {
  const achar = (t: string): Ponta | null => {
    if (/^(aqui|onde estou|minha localiza)/i.test(t)) return meuPonto ? {tipo: 'ponto', lngLat: meuPonto, nome: 'Sua localização'} : null;
    return procurar(t, 1)[0]?.alvo || null;
  };
  const para = achar(frase.para);
  if (!para) { aviso(`Não achei "${frase.para}". Tenta pelo nome ou código da sala?`, 4500, 'confuso'); return; }
  const de = frase.de ? achar(frase.de) : null;
  if (frase.de && !de) { aviso(`Não achei "${frase.de}". Tenta pelo nome ou código da sala?`, 4500, 'confuso'); return; }
  abrirRota(para, de);
}

// `mover`: enquadra a rota nova (recalcular durante a navegação não mexe na câmera).
function calcularRota({mover = true} = {}): void {
  const vez = ++contaRota;
  const rota = rotaAtual!;
  const {origem, destino, acessivel} = rota;
  // Resultado velho não volta a ser desenhado (entrar/sair redesenhava a rota anterior).
  rota.resultado = null;
  $('r-resumo').hidden = true;
  $('r-passos').replaceChildren();
  $('r-erro').hidden = true;
  $('r-erro').classList.remove('mi-recado');
  $('r-acoes').hidden = true;
  $('r-milton').hidden = true;
  if (!origem || !destino) { $('r-calculando').hidden = true; limparDesenhoRota(); return; }
  $('r-calculando').hidden = false;
  // Deixa o "Calculando" aparecer antes do trabalho pesado. A linha anterior fica até a
  // nova chegar (trocar "sem escadas" não pisca o mapa).
  const terminar = (res: ResultadoRota | null) => {
    if (vez !== contaRota || !rotaAtual) return;   // fechou a rota ou trocou as pontas
    $('r-calculando').hidden = true;
    if (!res || 'erro' in res || !res.linhas?.length) { erroDaRota((res && 'erro' in res && res.erro) || 'Não foi possível calcular a rota.'); return; }
    const r = res;
    rotaAtual.resultado = r;
    mostrarResultado(r, mover);
    $('r-milton').hidden = false;
    history.replaceState(null, '', `#${montarHashRota(origem.nome === 'Sua localização' ? '' : codificar(origem), codificar(destino), acessivel)}`);
  };
  // No Worker (sem travar o mapa); sem ele, no fio principal depois de o "Calculando" aparecer.
  if (rotasWorker.pronto) { pedirRota({origem, destino, acessivel}).then(terminar); return; }
  setTimeout(() => {
    if (vez !== contaRota || !rotaAtual) return;
    let r: ResultadoRota | null;
    try { r = motor.rota(origem, destino, {acessivel}); } catch (e) { console.error(e); r = null; }
    terminar(r);
  }, 40);
}

/* ---------- motor de rotas no Web Worker ---------- */
const rotasWorker: {w: Worker | null; pronto: boolean; pedidos: Map<number, (r: ResultadoRota | null) => void>; seq: number} = {w: null, pronto: false, pedidos: new Map(), seq: 0};
function iniciarWorkerRotas(): void {
  if (rotasWorker.w || typeof Worker === 'undefined') return;
  try {
    const w = new Worker(new URL('./rotas_worker.ts', import.meta.url), {type: 'module'});
    w.onmessage = ({data}) => {
      if (data.tipo === 'pronto') rotasWorker.pronto = true;
      if (data.tipo === 'rota') { rotasWorker.pedidos.get(data.id)?.(data.r); rotasWorker.pedidos.delete(data.id); }
    };
    w.onerror = () => { rotasWorker.pronto = false; for (const f of rotasWorker.pedidos.values()) f(null); rotasWorker.pedidos.clear(); };
    const [[o, sul], [l, n]] = caixaInicial();
    w.postMessage({tipo: 'iniciar', campus, chao, plantas: [...plantas.values()].map(({id, nome, titulo, doc, andares, predio}) => ({id, nome, titulo, doc, andares, andar: 0, predio})),
      aquecer: [[o, sul], [l, n]]});
    rotasWorker.w = w;
  } catch (e) { console.warn('rotas no fio principal:', e); }
}
function pedirRota(pedido: {origem: Ponta; destino: Ponta; acessivel: boolean}): Promise<ResultadoRota | null> {
  return new Promise((ok) => {
    const id = ++rotasWorker.seq;
    rotasWorker.pedidos.set(id, ok);
    rotasWorker.w!.postMessage({tipo: 'rota', id, ...pedido});
    // Worker travado: não deixa a pessoa esperando para sempre.
    setTimeout(() => { if (rotasWorker.pedidos.has(id)) { rotasWorker.pedidos.delete(id); ok({erro: 'A rota demorou demais. Tente de novo.'}); } }, 20000);
  });
}

function erroDaRota(texto: string): void {
  if (navegando) pararNavegacao();
  limparDesenhoRota();
  const erro = $('r-erro');
  erro.classList.add('mi-recado');
  const rosto = document.createElement('span');
  rosto.className = 'mi-mini';
  rosto.setAttribute('aria-hidden', 'true');
  rosto.innerHTML = miltonSvg(26);
  const txt = document.createElement('span');
  txt.textContent = `${texto} Me pergunta aqui embaixo que eu tento achar outro jeito.`;
  erro.replaceChildren(rosto, txt);
  erro.hidden = false;
  $('r-milton').hidden = false;
  window.milton?.humor('confuso', 2600);
}

function mostrarResultado(r: Rota, mover = true): void {
  $('r-tempo').textContent = `${r.minutos} min`;
  $('r-distancia').textContent = `${distTexto(r.metros)} a pé${rotaAtual?.acessivel ? ' · sem escadas' : ''}`;
  $('r-resumo').hidden = false;
  $('r-acoes').hidden = false;
  $('r-iniciar').hidden = navegando;
  $('r-parar').hidden = !navegando;
  const pernas = pernaDosPassos(r.passos, r.linhas);
  $('r-passos').replaceChildren(...r.passos.map((p, i) => {
    const li = document.createElement('li');
    li.className = `cp-step ${p.icone}${i === r.passos.length - 1 ? ' fim' : ''}`;
    const icone = SVG[p.icone] || ICONES[p.icone] || SVG.reto;
    li.innerHTML = `<span class="ico">${icone}</span>`;
    const txt = document.createElement('span');
    txt.className = 'txt';
    txt.append(p.texto);
    if (p.metros) { const m = document.createElement('small'); m.textContent = distTexto(p.metros); txt.append(m); }
    li.append(txt);
    // Tocar num passo abre o prédio e o andar daquele trecho e enquadra só ele.
    const perna = pernas[i];
    if (perna !== null && perna !== undefined) {
      li.tabIndex = 0;
      li.setAttribute('role', 'button');
      li.title = 'Ver este trecho no mapa';
      const ir = () => {
        $('r-passos').querySelectorAll<HTMLElement>('.cp-step').forEach((x) => { x.classList.toggle('atual', x === li); x.toggleAttribute('aria-current', x === li); });
        enquadrarRota(perna);
      };
      li.addEventListener('click', ir);
      li.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); ir(); } });
    }
    return li;
  }));
  desenharRota(true);
  if (mover) enquadrarRota();
}

/* Câmera da rota, calculada uma vez com a inclinação e o rumo finais. O prédio e o andar
   são escolhidos antes de mover e o automático fica travado durante a animação.
   Sem `perna`: a rota toda, de fora (abaixo do zoom de entrar, para nenhum prédio abrir
   no meio do caminho). Com `perna`: só aquele trecho, já no andar dele. */
function enquadrarRota(perna: number | null = null, {rumo = mapa?.getBearing()}: {rumo?: number} = {}): void {
  const r = rotaAtual?.resultado;
  if (!r || !mapa) return;
  if (navegando) pararDeSeguir();
  if (perna === null) {
    if (dentro) sair(false);
    moverCamera(alvoCamera(pontosComAltura(r.linhas, alturaDe), {rumo, zoomMax: ZOOM_ENTRA - 0.1}), {duracao: 900});
    return;
  }
  const l = r.linhas[perna];
  if (!l) return;
  const andares = andaresDasPernas(r.linhas)[perna];
  const pts = pontosComAltura(r.linhas, alturaDe, perna);
  if (pernaEm3D(l, andares) && plantas.has(l.properties.predio)) {
    entrar(l.properties.predio);
    trocarAndar(Math.min(...andares));
    moverCamera(alvoCamera(pts, {zoomMin: ZOOM_ENTRA + 0.2, zoomMax: 20}), {duracao: 900});
  } else {
    if (dentro) sair(false);
    moverCamera(alvoCamera(pts, {zoomMax: ZOOM_ENTRA - 0.1}), {duracao: 900});
  }
}

// Linhas e faixas vão para o mapa uma vez por rota; entrar, sair e trocar de andar só
// mudam o estado de cada perna (feature-state), sem recarregar a fonte.
let desenhada: Rota | null = null;
function desenharRota(nova = false): void {
  const fonte = mapa?.getSource('rota') as MapLibre.GeoJSONSource | undefined;
  const r = rotaAtual?.resultado;
  if (!fonte || !r) return;
  if (nova || desenhada !== r) {
    desenhada = r;
    const andares = andaresDasPernas(r.linhas);
    fonte.setData({type: 'FeatureCollection', features: r.linhas
      .map((l, i) => ({...l, properties: {...l.properties, perna: i}}))
      .filter((l, i) => !pernaEm3D(l, andares[i]))} as GeoJSON.FeatureCollection);
    (mapa.getSource('rota-3d') as MapLibre.GeoJSONSource).setData(faixasDaRota(r.linhas, alturaDe) as GeoJSON.FeatureCollection);
    abrirPelaRota(r.predios || []);
    marcasRota.forEach((m) => m.remove());
    const ponta = (l: Linha, fim: boolean) => {
      const [a, b] = andares[r.linhas.indexOf(l)];
      const andar = fim ? b : a;
      return {lngLat: fim ? l.geometry.coordinates.at(-1)! : l.geometry.coordinates[0],
        altura: andar > 0 ? alturaDe(l.properties.predio, andar) + 0.5 : 0};
    };
    const a = document.createElement('div');
    a.className = 'cp-rota-a';
    const b = document.createElement('div');
    b.className = 'cp-rota-b';
    b.innerHTML = SVG.chegada;
    const ini = ponta(r.linhas[0], false), fim = ponta(r.linhas.at(-1)!, true);
    marcasRota = [Object.assign(new maplibregl.Marker({element: a}).setLngLat(ini.lngLat).addTo(mapa), {altura: ini.altura}),
      Object.assign(new maplibregl.Marker({element: b, anchor: 'bottom'}).setLngLat(fim.lngLat).addTo(mapa), {altura: fim.altura})];
  }
  const andar = dentro ? plantas.get(dentro)!.andar : 0;
  estadosDasPernas(r.linhas, {dentro, andar}).forEach((estado, i) => {
    mapa.setFeatureState({source: 'rota', id: i}, {estado});
    mapa.setFeatureState({source: 'rota-3d', id: i}, {estado});
  });
}

function limparDesenhoRota() {
  desenhada = null;
  if (mapa?.getSource('campus')) abrirPelaRota([]);
  marcasRota.forEach((m) => m.remove());
  marcasRota = [];
  const vazio: GeoJSON.FeatureCollection = {type: 'FeatureCollection', features: []};
  for (const fonte of ['rota', 'rota-3d']) {
    if (!mapa?.getSource(fonte)) continue;
    (mapa.getSource(fonte) as MapLibre.GeoJSONSource).setData(vazio);
    mapa.removeFeatureState({source: fonte});
  }
}

function limparRota() {
  pararNavegacao();
  contaRota++;   // cálculo pendente não desenha mais nada
  $('r-calculando').hidden = true;
  if (rotaAtual) rotaAtual.resultado = null;
  limparDesenhoRota();
}

// Pontas no link: "ued/T-012", "p:lng,lat", "b:osm-r123".
function codificar(x: Ponta): string {
  if (x.tipo === 'sala') return `${x.predio}/${x.id}`;
  if (x.tipo === 'predio') return `b:${x.feicao.properties.id}`;
  return `p:${x.lngLat.map((v) => v.toFixed(6)).join(',')}`;
}
function decodificar(s: string | null | undefined): Ponta | null {
  if (!s) return null;
  if (s.startsWith('p:')) {
    const [lng, lat] = s.slice(2).split(',').map(Number);
    return Number.isFinite(lng) && Number.isFinite(lat) ? {tipo: 'ponto', lngLat: [lng, lat], nome: 'Ponto compartilhado'} : null;
  }
  if (s.startsWith('b:')) {
    const f = campus.features.find((k) => k.properties.id === s.slice(2));
    return f ? {tipo: 'predio', feicao: f, nome: nomeDoPredio(f)} : null;
  }
  const [predio, id] = s.split('/');
  const p = plantas.get(predio);
  // Só o prédio ("Me leva lá" do Milton para um prédio): a rota vai até ele.
  if (p && !id) return {tipo: 'predio', feicao: p.predio, nome: nomeDoPredio(p.predio)};
  const f = ambienteDe(p, id);
  return p && f ? {tipo: 'sala', predio, id: f.properties.id, nome: `${f.properties.nome} (${p.nome})`} : null;
}

/* ---------- navegação: segue o GPS pela rota ---------- */

/* Navegação como app de mapa: câmera inclinada, girada no sentido da caminhada, com a
   pessoa no terço de baixo da parte livre da tela.
   - GPS dentro do campus: acompanha a posição real (seguirEu).
   - Sem GPS, ou fora do campus (testando de casa): nunca voa para fora; um "bonequinho"
     percorre a rota no ritmo de caminhada acelerado (prévia), entrando nos prédios e
     trocando de andar na hora certa. */
const NAV_ZOOM = 19.3, NAV_INCLINACAO = 62, PREVIA_VEZES = 6;
let previa: Previa | null = null;
let rumoNav: number | null = null;

function iniciarNavegacao(): void {
  const r = rotaAtual?.resultado;
  if (!r) return;
  navegando = true;
  document.body.classList.add('navegando');
  seguindo = true;
  foraDaRota = 0;
  rumoNav = null;
  $('r-iniciar').hidden = true;
  $('r-parar').hidden = false;
  $('r-seguir').hidden = true;
  altura('baixo');
  const origemGps = rotaAtual!.origem?.tipo === 'ponto' && rotaAtual!.origem?.nome === 'Sua localização';
  const gpsNoCampus = meuPonto && motor.dentroDoCampus(meuPonto);
  if (navigator.geolocation && (origemGps || gpsNoCampus)) {
    vigiar();
    aviso('Siga a linha azul. O mapa acompanha você.');
    if (gpsNoCampus) seguirEu(true);
    else iniciarPrevia(true);   // GPS ainda procurando: mostra o começo da rota enquanto isso
    return;
  }
  iniciarPrevia(false);
  aviso(meuPonto && !gpsNoCampus ? 'Você está fora do campus: mostrando o trajeto a pé.' : 'Mostrando o trajeto a pé, passo a passo.');
}

function pararNavegacao() {
  navegando = false;
  document.body.classList.remove('navegando');
  pararPrevia();
  travado = 0;
  $('r-iniciar').hidden = false;
  $('r-parar').hidden = true;
  $('r-seguir').hidden = true;
}

// A pessoa arrastou o mapa (ou tocou num passo): para de puxar a câmera até "Centralizar".
function pararDeSeguir() {
  if (!navegando || !seguindo) return;
  seguindo = false;
  travado = 0;
  $('r-seguir').hidden = false;
}

// Câmera de navegação centrada num ponto da rota, girada para o rumo da caminhada.
function cameraNav(lngLat: LngLat, rumo: number, {altura: h = 0, duracao = 0} = {}): void {
  const tela = mapa.getCanvas();
  const m = margem();
  // A pessoa fica no terço de baixo da parte livre: mais caminho à frente.
  const livre = tela.clientHeight - m.top - m.bottom;
  const margemNav = {...m, top: m.top + livre * 0.38};
  const inclinacao = tresD ? NAV_INCLINACAO : 0;
  const zoom = Math.max(mapa.getZoom() > NAV_ZOOM + 1.2 ? mapa.getZoom() : NAV_ZOOM, 17.5);
  const r = enquadrar([[lngLat[0], lngLat[1], h]], {largura: tela.clientWidth, altura: tela.clientHeight, margem: margemNav,
    rumo, inclinacao, zoom});
  if (!r) return;
  const alvo = {center: r.centro, zoom: r.zoom, bearing: rumo, pitch: inclinacao, padding: {top: 0, bottom: 0, left: 0, right: 0}};
  if (duracao && !reduzMovimento) mapa.easeTo({...alvo, duration: duracao, essential: true});
  else mapa.jumpTo(alvo);
}

// Abre o prédio/andar onde o ponto da rota está (só ao trocar: sem piscar a cada quadro).
function andarDaNav(pt: {predio: string; andar: number; ligacao?: boolean; lngLat: LngLat}): void {
  const predio = pt.predio && plantas.has(pt.predio) && (pt.andar > 0 || pt.ligacao || motor.predioEm(pt.lngLat)?.id === pt.predio)
    ? pt.predio : null;
  if (predio) {
    if (dentro !== predio) entrar(predio);
    if (plantas.get(predio)!.andar !== pt.andar) trocarAndar(pt.andar);
  } else if (dentro) sair(false);
}

function seguirEu(inicio = false) {
  if (!navegando || !seguindo || !meuPonto) return;
  if (!motor.dentroDoCampus(meuPonto)) return;   // nunca leva a câmera para fora do campus
  const r = rotaAtual?.resultado;
  if (!r) return;
  pararPrevia();
  const perc = percursoDaRota(r.linhas);
  const na = projecaoNaRota(meuPonto, perc);
  const alvoRumo: number = na && na.dist < 25 ? na.rumo : (rumoNav ?? mapa.getBearing());
  rumoNav = rumoNav == null ? alvoRumo : suavizarRumo(rumoNav, alvoRumo, 0.6);
  travado = -1;   // a navegação decide o prédio e o andar
  if (na && na.dist < 25) andarDaNav({...na, lngLat: meuPonto});
  cameraNav(meuPonto, rumoNav, {altura: na && na.dist < 25 ? alturaDe(na.predio, na.andar) : 0, duracao: inicio ? 900 : 800});
}

function iniciarPrevia(esperandoGps: boolean): void {
  pararPrevia();
  const r = rotaAtual?.resultado;
  if (!r) return;
  const percurso = percursoDaRota(r.linhas);
  if (!percurso.total) return;
  const el = document.createElement('div');
  el.className = 'cp-eu cp-eu-previa';
  el.setAttribute('aria-label', 'Posição na prévia do trajeto');
  const marca = new maplibregl.Marker({element: el}).setLngLat(percurso.trechos[0].de).addTo(mapa);
  previa = {percurso, s: 0, ultimo: null, quadro: 0, marca, esperandoGps};
  travado = -1;
  const p0 = pontoNoPercurso(percurso, 0)!;
  rumoNav = p0.rumo;
  andarDaNav(p0);
  cameraNav(p0.lngLat, rumoNav, {altura: alturaDe(p0.predio, p0.andar), duracao: 1100});
  // Começa a andar quando a câmera chega.
  setTimeout(() => { if (previa?.marca === marca) previa.quadro = requestAnimationFrame(passoPrevia); }, reduzMovimento ? 0 : 1150);
}

function passoPrevia(t: number): void {
  if (!previa || !navegando) return;
  // Com GPS dentro do campus, a posição real assume.
  if (previa.esperandoGps && meuPonto && motor.dentroDoCampus(meuPonto)) { seguirEu(true); return; }
  const dt = previa.ultimo == null ? 0 : Math.min(0.1, (t - previa.ultimo) / 1000);
  previa.ultimo = t;
  if (seguindo && !document.hidden) previa.s += dt * 1.25 * PREVIA_VEZES;
  const pt = pontoNoPercurso(previa.percurso, previa.s)!;
  previa.marca.setLngLat(pt.lngLat);
  // Olha um pouco à frente: a curva começa a girar a câmera antes da esquina.
  const frente = pontoNoPercurso(previa.percurso, previa.s + 6)!;
  rumoNav = suavizarRumo(rumoNav ?? pt.rumo, frente.rumo, dt * 2.2);
  andarDaNav(pt);
  if (seguindo) cameraNav(pt.lngLat, rumoNav, {altura: alturaDe(pt.predio, pt.andar)});
  if (pt.fim) {
    const fimDe = rotaAtual?.destino ? textoPonta(rotaAtual.destino) : 'destino';
    pararNavegacao();
    aviso(`Chegamos! ${fimDe}`, 5000, 'comemorando');
    return;
  }
  previa.quadro = requestAnimationFrame(passoPrevia);
}

function pararPrevia() {
  if (!previa) return;
  cancelAnimationFrame(previa.quadro);
  previa.marca.remove();
  previa = null;
}

// Saiu da linha (> 15 m em duas leituras boas seguidas): refaz a rota a partir daqui.
function conferirRota(precisao: number): void {
  const r = rotaAtual?.resultado;
  if (!r || !meuPonto) return;
  if (metros(meuPonto, r.linhas.at(-1)!.geometry.coordinates.at(-1)!) < 10) {
    pararNavegacao();
    aviso(`Chegamos! ${textoPonta(rotaAtual?.destino)}`, 5000, 'comemorando');
    return;
  }
  if (precisao > 30) return;   // leitura ruim: nem conta
  foraDaRota = distanciaAteRota(meuPonto, r.linhas) > 15 ? foraDaRota + 1 : 0;
  if (foraDaRota < 2 || Date.now() - ultimoRecalculo < 8000 || !motor.dentroDoCampus(meuPonto)) return;
  foraDaRota = 0;
  ultimoRecalculo = Date.now();
  rotaAtual!.origem = {tipo: 'ponto', lngLat: meuPonto, nome: 'Sua localização'};
  atualizarCamposRota();
  aviso('Você saiu do caminho. Refazendo a rota…', 2500);
  calcularRota({mover: false});
}

/* ================================================================ localização */

const gpsCampus = criarGpsCampus(() => navigator.geolocation, (leitura) => {
  const ponto = leitura.ponto;
  meuPonto = ponto;
  if (!marcaEu) {
    const el = document.createElement('div');
    el.className = 'cp-eu';
    el.setAttribute('aria-label', 'Você está aqui');
    marcaEu = new maplibregl.Marker({element: el}).setLngLat(ponto).addTo(mapa);
  } else marcaEu.setLngLat(ponto);
  $('localizar').setAttribute('aria-pressed', 'true');
  if (navegando) {
    seguirEu();
    conferirRota(leitura.precisao);
  }
});

async function obterGpsAtual(): Promise<LeituraGps | null> {
  const leitura = await gpsCampus.obter();
  if (leitura) vigiar();
  return leitura;
}

function vigiar(): void {
  if (vigia !== null || !navigator.geolocation) return;
  vigia = navigator.geolocation.watchPosition((pos) => { gpsCampus.registrar(pos); }, (erro) => {
    // Demora do GPS (sem sinal por um tempo) não desliga o acompanhamento; só a permissão negada.
    if (erro?.code !== 1) return;
    if (vigia !== null) navigator.geolocation.clearWatch(vigia);
    vigia = null;
    $('localizar').setAttribute('aria-pressed', 'false');
    if (navegando) { pararNavegacao(); aviso('Sem permissão de localização: a navegação parou.'); }
  }, {enableHighAccuracy: true, maximumAge: 5000, timeout: 15000});
}

function localizar() {
  if (!navigator.geolocation) { aviso('Este aparelho não informa a localização.'); return; }
  if (!meuPonto) aviso('Procurando você…', 0);
  void obterGpsAtual().then((leitura) => {
    const p = leitura?.ponto;
    if (!p) { aviso('Não consegui ver onde você está. Libera a localização no navegador?', 4500, 'confuso'); return; }
    $('aviso').hidden = true;
    if (!motor.dentroDoCampus(p)) { aviso('Você está fora do campus. Quando chegar, eu te mostro onde está.', 4500, 'confuso'); return; }
    mapa.easeTo({center: p, zoom: Math.max(mapa.getZoom(), 18), duration: reduzMovimento ? 0 : 800});
  });
}

function usarGps(automatico = false) {
  const continuar = (p: LngLat | null) => {
    $('aviso').hidden = true;
    if (!p || !motor.dentroDoCampus(p)) {
      if (p) aviso('Você está fora do campus. Escolha de onde vai sair.');
      else if (!automatico) aviso('Não deu para pegar a localização. Escolha de onde vai sair.');
      escolhendo = null;
      mostrarVista('v-rota', {empilhar: false, alt: 'meio'});
      atualizarCamposRota();
      $('r-rapidos').classList.add('chama');   // o próximo passo pisca: marcar no mapa
      return;
    }
    escolhendo = 'origem';
    definirPonta({tipo: 'ponto', lngLat: p, nome: 'Sua localização'});
  };
  sairDaBusca();
  if (!automatico) aviso('Procurando você…', 0);
  void obterGpsAtual().then((leitura) => continuar(leitura?.ponto || null));
}

/* ---------- compartilhar ---------- */

async function compartilhar(titulo: string, hash: string): Promise<void> {
  const url = `${location.origin}/#${hash}`;
  try {
    if (navigator.share) { await navigator.share({title: titulo, text: titulo, url}); return; }
    await navigator.clipboard.writeText(url);
    aviso('Link copiado. É só colar na conversa.');
  } catch (e) {
    if ((e as Error)?.name !== 'AbortError') aviso(url, 10000);
  }
}

function compartilharLocal() {
  aviso('Procurando você…', 0);
  void obterGpsAtual().then((leitura) => {
    const p = leitura?.ponto;
    $('aviso').hidden = true;
    if (!p) { aviso('Não deu para pegar a localização. Verifique a permissão do navegador.'); return; }
    compartilhar('Estou aqui no campus FCTE', `aqui=${p[1].toFixed(6)},${p[0].toFixed(6)}`);
  });
}

function compartilharSelecao() {
  if (selecao?.tipo === 'sala') {
    const sel = selecao;
    const p = plantas.get(sel.predio)!;
    const f = p.doc.features.find((k) => k.properties.id === sel.id && k.properties.tipo === 'ambiente')!;
    compartilhar(`${f.properties.nome} · ${p.nome}`, `${selecao.predio}/${selecao.id}`);
  } else if (selecao?.tipo === 'predio') {
    compartilhar(nomeDoPredio(selecao.feicao), selecao.feicao.properties.predio || `rota=|b:${selecao.id}`);
  } else if (selecao?.tipo === 'ponto') {
    compartilhar('Ponto no campus FCTE', `aqui=${selecao.lngLat[1].toFixed(6)},${selecao.lngLat[0].toFixed(6)}`);
  }
}

/* ================================================================ diversos */

let temporizador: ReturnType<typeof setTimeout> | undefined;
/* `milton`: o recado sai com o rostinho dele (erro, nada encontrado, chegada), e o humor dele muda junto. */
function aviso(texto: string, ms = 4500, milton: string | null = null): void {
  const el = $('aviso');
  el.classList.toggle('mi-recado', Boolean(milton));
  if (milton) {
    const rosto = document.createElement('span');
    rosto.className = 'mi-mini';
    rosto.setAttribute('aria-hidden', 'true');
    rosto.innerHTML = miltonSvg(26);
    const txt = document.createElement('span');
    txt.textContent = texto;
    el.replaceChildren(rosto, txt);
    window.milton?.humor(milton, Math.max(ms, 2600));
  } else el.textContent = texto;
  el.hidden = false;
  clearTimeout(temporizador);
  if (ms) temporizador = setTimeout(() => { el.hidden = true; }, ms);
}

function visaoGeral(animar = true) {
  if (dentro) sair(false);
  inicio();
  const fim = vistaDosPredios();
  if (!fim) return;
  mapa.stop();
  mapa.easeTo({...fim, duration: animar && !reduzMovimento ? 1200 : 0, essential: true});
}

let marcaCompartilhada: MapLibre.Marker | null = null;
function aplicarHash(): boolean {
  const bruto = location.hash.slice(1);
  if (!bruto) return false;
  let h = bruto;
  try { h = decodeURIComponent(bruto); } catch { /* "%" solto no link: usa como veio */ }
  // O prédio do RU já teve outro id: links antigos (compartilhados ou do chat) continuam abrindo.
  h = h.replace(/(^|[=|])m[e]sp(?=$|[/|])/g, '$1ru');
  if (h.startsWith('aqui=')) {
    const [lat, lng] = h.slice(5).split(',').map(Number);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
    const el = document.createElement('div');
    el.className = 'cp-rota-b compartilhado';
    el.innerHTML = SVG.pino;
    marcaCompartilhada?.remove();   // outro link aberto na mesma aba não empilha pinos
    marcaCompartilhada = new maplibregl.Marker({element: el, anchor: 'bottom'}).setLngLat([lng, lat]).addTo(mapa);
    mapa.jumpTo({center: [lng, lat], zoom: 18.3, bearing: RUMO, pitch: tresD ? INCLINACAO : 0});
    const predio = motor.predioEm([lng, lat]);
    detalhe({tipo: 'Localização compartilhada', nome: predio ? `Na ${predio.nome}` : 'Neste ponto do campus',
      fatos: [fato(SVG.pino, 'Enviado por link')], botoes: {'d-rota': null}});
    selecao = {tipo: 'ponto', lngLat: [lng, lat]};
    return true;
  }
  if (h.startsWith('rota=')) {
    const link = lerHashRota(h);
    const destino = link && decodificar(link.destino);
    if (!destino) { aviso('Esse destino não existe mais no mapa. Me pergunta pelo nome que eu procuro.', 6000, 'confuso'); return false; }
    const origem = decodificar(link!.origem);
    visaoGeral(false);
    rotaAtual = {origem: null, destino: null, acessivel: link.acessivel};
    abrirRota(destino, origem);
    if (link!.origem && !origem) aviso('Não achei o ponto de partida do link. Escolha de onde vai sair.');
    return true;
  }
  const [predio, sala] = h.split('/');
  if (!plantas.has(predio)) return false;
  if (sala) {
    const f = ambienteDe(plantas.get(predio), sala);
    if (f) {
      entrar(predio);
      selecionarSala(predio, sala);
      const alvo = alvoCamera([[...rotuloDe(f), alturaDe(predio, f.properties.andar)]], {zoom: 19.3, rumo: RUMO});
      if (alvo) mapa.jumpTo({...alvo, padding: {top: 0, bottom: 0, left: 0, right: 0}});
      atualizarSalas();
      return true;
    }
  }
  const alvo = alvoCamera(anelExterno(plantas.get(predio)!.predio), {rumo: RUMO, zoomMin: ZOOM_ENTRA + 0.2, zoomMax: 19});
  if (alvo) mapa.jumpTo({...alvo, padding: {top: 0, bottom: 0, left: 0, right: 0}});
  entrar(predio);
  return true;
}

/* ================================================================ início */

/* Abertura: some quando o mapa desenhou a primeira vez; então a câmera desce de cima,
   girando até a vista 3D do campus. Na primeira visita a volta é mais longa. Enquanto anda,
   nada de entrar em prédio nem recalcular rótulos (travado), para não engasgar. */
let abertura = 'carregando';
function fecharAbertura() {
  if (abertura !== 'carregando') return;
  abertura = 'saindo';
  progresso(1, 'Pronto');
  const ab = $('abertura');
  if (!ab) return;
  ab.classList.add('saindo');
  setTimeout(() => ab.remove(), 700);
}

// Vista do campus centrada nos prédios: enquadra os vértices reais dos prédios (com a altura
// de cada um) na parte livre da tela, com a perspectiva da câmera inclinada (rotavista.enquadrar).
// A caixa retangular tinha cantos vazios e deixava os prédios fora do centro.
function vistaDosPredios() {
  const pts = campus.features.filter((f) => ['predio', 'quadra'].includes(f.properties.tipo) && (f.properties.predio || f.properties.nome)
    && !f.properties.ao_ar_livre && ['Polygon', 'MultiPolygon'].includes(f.geometry.type))
    .flatMap((f) => anelExterno(f).map(([x, y]) => [x, y, f.properties.altura || 0]));
  if (pts.length < 3) return null;
  const inclinacao = tresD ? INCLINACAO : 0;
  // Até logo antes do zoom em que o app entra sozinho num prédio.
  const alvo = alvoCamera(pts, {rumo: RUMO, inclinacao, zoomMin: 15, zoomMax: ZOOM_ENTRA - 0.1});
  return alvo && {...alvo, padding: {top: 0, bottom: 0, left: 0, right: 0}};
}

function animacaoDeEntrada(aplicado: boolean): void {
  if (aplicado) { fecharAbertura(); return; }
  let semIntro = false;
  try { semIntro = localStorage.getItem('sem-intro') === 'sim'; } catch { /* ok */ }
  const fim = vistaDosPredios();
  if (!fim) { fecharAbertura(); return; }
  if (reduzMovimento || semIntro) { mapa.jumpTo(fim); fecharAbertura(); return; }
  let primeira = true;
  try { primeira = !localStorage.getItem('ja-abriu'); localStorage.setItem('ja-abriu', '1'); } catch { /* ok */ }
  // Começa de cima, mais longe e girado: a descida mostra o 3D crescendo.
  mapa.jumpTo({...fim, zoom: fim.zoom - (primeira ? 1.5 : 0.8), bearing: RUMO + (primeira ? 70 : 30), pitch: 0});
  // Fecha a tela de abertura no primeiro quadro desenhado para liberar a visão do mapa de imediato
  mapa.once('render', fecharAbertura);
  const vez = ++contaCamera;
  travado = vez;
  setTimeout(() => {
    fecharAbertura();
    mapa.easeTo({...fim, duration: primeira ? 1600 : 1000, essential: true, easing: (t) => 1 - (1 - t) ** 3});
    // Sem jumpTo no fim (dava uma tremida): o alvo já tem padding zero.
    mapa.once('moveend', () => { if (travado === vez) travado = 0; requestAnimationFrame(atualizarRotulosPredio); });
  }, 100);
}

async function iniciar() {
  await carregar();
  altura('baixo');
  progresso(0.75, 'Desenhando o campus em 3D…');
  const satAttr = config.satellite_attribution || 'Imagem © Esri, Maxar, Earthstar Geographics';
  const [[o, s], [l, n]] = caixaCampus();
  const opcoes: MapLibre.MapOptions = {
    container: 'mapa',
    // Com o chão modelado (chao.geojson) o fundo é o cerrado em volta; a foto de
    // satélite só aparece se o modelo não carregar.
    style: chao.features.length ? {
      version: 8, sources: {},
      layers: [{id: 'fundo', type: 'background', paint: {'background-color': COR_CHAO.fundo}}],
    } : {
      version: 8,
      sources: {sat: {type: 'raster', tiles: [config.satellite_url || '/tiles/sat/{z}/{x}/{y}.jpg'], tileSize: 256,
        minzoom: 13, maxzoom: config.satellite_max_zoom || 19, attribution: satAttr}},
      layers: [
        {id: 'fundo', type: 'background', paint: {'background-color': '#53604f'}},
        {id: 'satelite', type: 'raster', source: 'sat',
          paint: {'raster-saturation': -0.35, 'raster-brightness-max': 0.84, 'raster-contrast': -0.05, 'raster-fade-duration': 120}},
      ],
    },
    bounds: caixaInicial(), fitBoundsOptions: {padding: 20},
    bearing: reduzMovimento ? RUMO : 0, pitch: reduzMovimento ? INCLINACAO : 0,
    maxPitch: 70, minZoom: 14, maxZoom: 21,
    maxBounds: [[o - 0.01, s - 0.008], [l + 0.01, n + 0.008]],
    // Celular: resolução até 1,5x e sem antialias (o 3D pesa muito mais em tela retina);
    // computador: até 2x com antialias.
    attributionControl: {compact: true}, antialias: largo() && !MODO_LEVE,
    pixelRatio: MODO_LEVE ? 1 : Math.min(window.devicePixelRatio || 1, largo() ? 2 : 1.5),
    fadeDuration: 150,
  };
  try { mapa = new maplibregl.Map(opcoes); } catch { $('mapa').replaceChildren(); mapa = new maplibregl.Map({...opcoes, antialias: false}); }
  mapa.on('error', () => { /* mosaico que falha (offline) não derruba o mapa */ });
  setTimeout(fecharAbertura, 12000);

  montarAtalhos();
  montarListaPredios();
  montarIndice();
  montarBusca();
  arrastavel();

  mapa.on('load', () => {
    registrarNavegacaoChat({
      existe: (local) => {
        const f = ambienteDe(plantas.get(local.predio_id), local.ambiente_id);
        return Boolean(f && f.properties.andar === local.andar && f.properties.nome === local.nome);
      },
      origens: () => [...plantas.values()].flatMap((p) => p.doc.features
        .filter((f) => f.properties.tipo === 'ambiente' && f.properties.nomeado && f.properties.id
          && !['jardim', 'outro'].includes(f.properties.categoria))
        .map((f) => ({chave: `${p.id}/${f.properties.id}`, predio: p.id,
          rotulo: `${p.nome} · ${nomeAndar(p, f.properties.andar)} · ${f.properties.nome} (${f.properties.id})`})))
        .sort((a, b) => a.rotulo.localeCompare(b.rotulo)),
      gps: obterGpsAtual,
      andares: (id) => plantas.get(id)?.andares || [],
      dentroDoCampus: (p) => motor.dentroDoCampus(p),
      predioEm: (p) => {
        const predio = motor.predioEm(p);
        return predio ? {id: predio.id, nome: predio.nome,
          aoArLivre: Boolean(predio.predio.properties.ao_ar_livre)} : null;
      },
      rota: async (origem, destino, acessivel) => {
        const de: Ponta = {...origem, nome: origem.nome || 'Partida'};
        const para: Ponta = {...destino, nome: destino.nome || 'Destino'};
        if (rotasWorker.pronto) return pedirRota({origem: de, destino: para, acessivel});
        return new Promise((resolve) => setTimeout(() => {
          try { resolve(motor.rota(de, para, {acessivel})); }
          catch { resolve({erro: 'Não foi possível calcular a rota.'}); }
        }, 20));
      },
      exibir: (origem, destino, rota, acessivel) => abrirRota(
        {...destino, nome: destino.nome || 'Destino'}, {...origem, nome: origem.nome || 'Partida'}, {rota, acessivel}),
    });
    montarCampus();
    instalarRotulosElevados(mapa, {
      id: 'rotulos-elevados', marcadores: () => marcasSala,
      altura: (m) => alturaDoRotulo(m.feicao.properties, m.meta,
        selecao?.tipo === 'sala' && selecao.id === m.sala),
      aoAtualizar: () => evitarSobreposicao(marcasSala, pesoSala, '.nome'),
    });
    montarRota();
    // Sol, lua, luzes noturnas e tempo real (clima.js); se falhar, o mapa segue sem.
    import('./clima.ts').then(({instalarClima}) => {
      window.climaFcte = instalarClima(mapa, {chao, exteriores});
      // Chuva/neblina na tela pesam: no modo leve começam desligadas (se a pessoa não escolheu).
      let escolheu = false;
      try { escolheu = localStorage.getItem('clima-efeitos') !== null; } catch { /* ok */ }
      if (MODO_LEVE && !escolheu) window.climaFcte?.definirEfeitos?.(false);
      dispatchEvent(new Event('clima-pronto'));
    })
      .catch((e) => console.warn('clima indisponível', e));
    montarRotulosPredio();
    // Link quebrado não pode derrubar o resto da carga (os eventos abaixo não seriam ligados).
    let aplicado = false;
    try { aplicado = aplicarHash(); } catch (e) { console.error(e); }
    animacaoDeEntrada(aplicado);
    // Motor de rotas no Worker, quando o mapa já está de pé (não disputa a abertura).
    (window.requestIdleCallback || ((f: () => void) => setTimeout(f, 2500)))(iniciarWorkerRotas, {timeout: 6000});
    // Créditos num "i": o texto só aparece quando a pessoa toca (OSM e Esri pedem o crédito acessível).
    const creditos = mapa.getContainer().querySelector('.maplibregl-ctrl-attrib');
    creditos?.querySelector('.maplibregl-ctrl-attrib-button')?.addEventListener('click', () => creditos!.classList.toggle('cp-aberto'));
    // Links internos (ex.: "Ver no mapa" do assistente) trocam só o #: abre a sala sem recarregar.
    addEventListener('hashchange', () => { try { aplicarHash(); } catch (e) { console.error(e); } });
    // Navegação: gesto da pessoa no mapa para de puxar a câmera para o GPS.
    mapa.on('movestart', (ev) => { if (ev.originalEvent) pararDeSeguir(); });

    let pendente = false;
    mapa.on('move', () => {
      if (pendente) return;
      pendente = true;
      requestAnimationFrame(() => { pendente = false; conferirDentro(); });
    });
    mapa.on('zoomend', () => { atualizarRotulosPredio(); atualizarSalas(); });
    mapa.on('zoom', nivelRotulos);
    mapa.on('movestart', () => document.body.classList.add('movendo-mapa'));
    mapa.on('moveend', () => document.body.classList.remove('movendo-mapa'));  // só troca um atributo quando o nível muda: barato durante o zoom
    mapa.on('moveend', () => {
      if (dentro && !marcasSala.length && mapa.getZoom() >= ZOOM_SALAS) atualizarSalas();
      requestAnimationFrame(() => { evitarSobreposicao(marcasPredio.filter((m) => m._map), (m) => (m.principal ? 3 : m.importante ? 2 : 1)); marcarSalaAtiva(); });
    });
    mapa.on('rotate', () => { $('bussola').querySelector('svg')!.style.transform = `rotate(${-mapa.getBearing()}deg)`; });

    mapa.on('click', (ev) => {
      if (mirando) {
        const [x, y] = pontoDaMira();
        mapa.panBy([ev.point.x - x, ev.point.y - y], {duration: reduzMovimento ? 0 : 450, essential: true});
        return;
      }
      if (escolhendo) {
        const ll = ev.lngLat.toArray() as LngLat, pr = motor.predioEm(ll);
        definirPonta({tipo: 'ponto', lngLat: ll, nome: pr?.nome ? `Ponto ${femininoPredio(pr.nome) ? 'na' : 'no'} ${pr.nome}` : 'Ponto no mapa'});
        return;
      }
      if (dentro) {
        const detalhe = mapa.queryRenderedFeatures(ev.point, {layers: [`${dentro}-detalhes`, `${dentro}-degraus`]})[0];
        const aberto = dentro;
        if (detalhe?.properties.ambiente_id) { selecionarSala(aberto, detalhe.properties.ambiente_id); return; }
        const trecho = mapa.queryRenderedFeatures(ev.point, {layers: [`${dentro}-rampas`]})[0];
        if (trecho) {
          const p = plantas.get(aberto)!;
          const rampa = p.doc.features.find(f => f.properties.tipo === 'ambiente'
            && f.properties.rampa_id === trecho.properties.rampa_id && f.properties.andar === p.andar);
          if (rampa) { selecionarSala(aberto, rampa.properties.id); return; }
        }
        const sala = mapa.queryRenderedFeatures(ev.point, {layers: [`${dentro}-salas`]})[0];
        if (sala) { selecionarSala(aberto, sala.properties.id); return; }
      }
      const alvo = mapa.queryRenderedFeatures(ev.point, {layers: ['predios', 'quadra', 'exteriores']})[0];
      if (alvo) {
        const f = alvo.layer.id === 'exteriores'
          ? campus.features.find((x) => x.properties.tipo === 'predio' && x.properties.predio === alvo.properties.predio)
          : campus.features.find((x) => x.properties.id === alvo.properties.id);
        if (f) { selecionarPredio(f); return; }
      }
      if (!$('v-detalhe').hidden) inicio();
      else if ($('painel').dataset.altura !== 'baixo' && $('v-rota').hidden && !largo()) altura('baixo');
    });
    for (const camada of ['predios', 'quadra', 'exteriores', ...[...plantas.keys()].flatMap((id) => [`${id}-salas`, `${id}-rampas`])]) {
      mapa.on('mouseenter', camada, () => { mapa.getCanvas().style.cursor = 'pointer'; });
      mapa.on('mouseleave', camada, () => { mapa.getCanvas().style.cursor = ''; });
    }
  });

  $('lista-voltar').addEventListener('click', () => { const tinha = escolhendo; escolhendo = null; sairDaBusca(); if (tinha) mostrarVista('v-rota', {empilhar: false, alt: 'meio'}); else voltar(); });
  $('detalhe-voltar').addEventListener('click', voltar);
  $('detalhe-fechar').addEventListener('click', inicio);
  $('rota-fechar').addEventListener('click', () => { rotaAtual = null; inicio(); });
  $('d-entrar').addEventListener('click', () => { const id = selecao?.tipo === 'predio' ? selecao.feicao.properties.predio : null; if (id) { altura('baixo'); irParaPredio(id); } });
  $('d-rota').addEventListener('click', () => {
    const sel = selecao;
    if (sel?.tipo === 'sala') {
      const p = plantas.get(sel.predio)!;
      const f = p.doc.features.find((k) => k.properties.id === sel.id && k.properties.tipo === 'ambiente')!;
      abrirRota({tipo: 'sala', predio: sel.predio, id: sel.id, nome: `${f.properties.nome} (${p.nome})`});
    } else if (sel?.tipo === 'predio') abrirRota({tipo: 'predio', feicao: sel.feicao, nome: nomeDoPredio(sel.feicao)});
    else if (sel?.tipo === 'ponto') abrirRota({tipo: 'ponto', lngLat: sel.lngLat, nome: 'Ponto compartilhado'});
  });
  $('d-compartilhar').addEventListener('click', compartilharSelecao);
  $('r-de').addEventListener('click', () => escolherPonta('origem'));
  $('r-aqui').addEventListener('click', () => { vibrar(); usarGps(); });
  $('r-acessivel-chk').addEventListener('change', () => $('r-acessivel').click());
  $('r-no-mapa').addEventListener('click', () => { vibrar(); $('r-rapidos').classList.remove('chama'); abrirMira('origem'); });
  $('mira-confirmar').addEventListener('click', confirmarMira);
  $('mira-cancelar').addEventListener('click', cancelarMira);
  $('mira-gps').addEventListener('click', () => {
    vibrar();
    void obterGpsAtual().then((leitura) => {
      const p = leitura?.ponto;
      if (!p || !mirando) { if (!p) aviso('Não deu para pegar a localização.'); return; }
      if (!motor.dentroDoCampus(p)) { aviso('Você está fora do campus.'); return; }
      const [x, y] = pontoDaMira(), tela = mapa.getContainer();
      mapa.easeTo({center: p, zoom: Math.max(mapa.getZoom(), 18), offset: [x - tela.clientWidth / 2, y - tela.clientHeight / 2], duration: reduzMovimento ? 0 : 700});
    });
  });
  mapa.on('movestart', () => { if (mirando) $('mira').classList.add('levanta'); });
  mapa.on('move', atualizarNomeMira);
  mapa.on('moveend', () => {
    if (!mirando) return;
    const el = $('mira');
    el.classList.remove('levanta', 'cai'); void el.offsetWidth; el.classList.add('cai');
    atualizarNomeMira();
  });
  addEventListener('resize', posicionarMira);
  instalarToqueAnimado();
  instalarMiltonNoApp();
  // Versão nova publicada: o service worker novo assume e a página recarrega uma vez, para
  // não continuar rodando o código antigo (o motor de rotas antigo saía pela rampa da UED).
  if (navigator.serviceWorker) {
    const tinha = !!navigator.serviceWorker.controller;
    let recarregou = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!tinha || recarregou || navegando) return;
      recarregou = true;
      location.reload();
    });
    navigator.serviceWorker.getRegistration().then((reg) => reg?.update()).catch(() => {});
  }
  $('r-para').addEventListener('click', () => escolherPonta('destino'));
  $('r-trocar').addEventListener('click', () => { if (!rotaAtual) return; [rotaAtual.origem, rotaAtual.destino] = [rotaAtual.destino, rotaAtual.origem]; atualizarCamposRota(); calcularRota(); });
  $('r-acessivel').addEventListener('click', () => { if (!rotaAtual) return; rotaAtual.acessivel = !rotaAtual.acessivel; atualizarCamposRota(); calcularRota(); });
  $('r-iniciar').addEventListener('click', iniciarNavegacao);
  $('r-parar').addEventListener('click', pararNavegacao);
  $('r-seguir').addEventListener('click', () => {
    seguindo = true; $('r-seguir').hidden = true;
    if (previa) { if (previa.ultimo != null) previa.ultimo = null; } else seguirEu(true);
  });
  $('r-ver').addEventListener('click', () => {
    $('r-passos').querySelectorAll<HTMLElement>('.cp-step.atual').forEach((x) => { x.classList.remove('atual'); x.removeAttribute('aria-current'); });
    enquadrarRota();
  });
  $('r-compartilhar').addEventListener('click', () => rotaAtual?.destino && compartilhar(`Rota até ${textoPonta(rotaAtual.destino)}`,
    `rota=${rotaAtual.origem && rotaAtual.origem.nome !== 'Sua localização' ? codificar(rotaAtual.origem) : ''}|${codificar(rotaAtual.destino!)}${rotaAtual.acessivel ? '|a' : ''}`));
  $('compartilhar-local').addEventListener('click', compartilharLocal);
  $('sair').addEventListener('click', () => sair(true));
  // Com uma rota aberta, a bússola volta ao norte de referência e mostra a rota inteira (antes apagava a rota).
  $('bussola').addEventListener('click', () => {
    if (rotaAtual?.resultado && !$('v-rota').hidden) enquadrarRota(null, {rumo: RUMO});
    else visaoGeral(true);
  });
  $('localizar').addEventListener('click', localizar);
  $('zoom-mais').addEventListener('click', () => mapa.zoomIn({duration: reduzMovimento ? 0 : 300}));
  $('zoom-menos').addEventListener('click', () => mapa.zoomOut({duration: reduzMovimento ? 0 : 300}));
  // Interior dos prédios ao aproximar: desligado, aproximar só mostra o prédio por fora
  // (mais leve); "Ver por dentro" e as rotas continuam abrindo o prédio.
  const marcarInteriores = () => {
    $('interiores').setAttribute('aria-pressed', String(interioresAuto));
    $('interiores').title = interioresAuto ? 'Interior dos prédios ao aproximar: ligado' : 'Interior dos prédios ao aproximar: desligado';
  };
  marcarInteriores();
  $('interiores').addEventListener('click', () => {
    interioresAuto = !interioresAuto;
    try { localStorage.setItem('interiores', interioresAuto ? 'sim' : 'nao'); } catch { /* ok */ }
    marcarInteriores();
    if (!interioresAuto && dentro && !rotaAtual?.resultado) sair(false);
    else conferirDentro();
    aviso(interioresAuto ? 'Interior dos prédios ligado: aproxime para ver as salas.' : 'Interior dos prédios desligado: aproximar mostra só o prédio por fora.', 2600);
  });
  const marcarTema = () => {
    const escuro = window.temaFcte?.atual() === 'escuro';
    $('tema').setAttribute('aria-pressed', String(escuro));
    $('tema').setAttribute('aria-label', escuro ? 'Modo claro' : 'Modo escuro');
    $('tema').title = escuro ? 'Modo claro' : 'Modo escuro';
  };
  marcarTema();
  addEventListener('tema', marcarTema);
  $('tema').addEventListener('click', () => window.temaFcte?.trocar());
  $('perspectiva').addEventListener('click', () => {
    tresD = !tresD;
    $('perspectiva').setAttribute('aria-pressed', String(tresD));
    $('perspectiva').textContent = tresD ? '3D' : '2D';
    mapa.easeTo({pitch: tresD ? INCLINACAO : 0, duration: reduzMovimento ? 0 : 600});
  });
  addEventListener('resize', () => altura(($('painel').dataset.altura || 'baixo') as AlturaFolha));
}

iniciar().catch((e) => {
  console.error(e);
  fecharAbertura();
  aviso('Não consegui abrir o mapa 3D aqui. Mas pode me perguntar onde fica qualquer sala, e a coleta continua em /coleta.', 0, 'confuso');
});
