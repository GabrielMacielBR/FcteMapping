/* Página inicial: o campus em 3D, como um app de navegação.
   - Visão macro: satélite, caminhos e prédios (OpenStreetMap).
   - Ao aproximar de um prédio com planta, as salas aparecem por andar.
   - Folha inferior (painel no computador): "Para onde?", atalhos, prédios, detalhe e rota.
   - Rota a pé de qualquer ponto (GPS, toque no mapa ou "estou na X e quero ir para Y")
     até uma sala, atravessando prédios e andares (rotas.ts, num Web Worker). Localização e
     rota podem ser compartilhadas por link.

   Este controlador é dono do mapa (MapLibre, imperativo, nunca recriado) e do estado da
   interface (`ui`, uma Loja). Os componentes React só leem `ui` e chamam os métodos daqui. */

import maplibregl, {type MapLibre} from '../shared/maplibre.ts';
import {CATEGORIAS, DISCRETOS, ICONES, infoDe, elevacaoSelecao, alturaDoRotulo} from '../shared/ambientes.ts';
import {alturaNoAndar} from '../shared/geoplanta.ts';
import type {Andar, Anel, Caixa, Colecao, Feicao, LngLat, Planta, Props} from '../shared/tipos.ts';
import {instalarRotulosElevados} from './rotulos3d.ts';
import {dentroDe, type Alvo, type Passo, type Rota} from './rotas.ts';
import {criarMotorAssincrono, type MotorAssincrono} from './motor.ts';
import {COR_CHAO, pecasDoChao} from './chao3d.ts';
import {Loja} from './loja.ts';
import {SVG} from './icones.ts';

const semAcento = (t: string | null | undefined) => (t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const reduzMovimento = matchMedia('(prefers-reduced-motion: reduce)').matches;
const largo = () => innerWidth >= 900;

const ZOOM_ENTRA = 18.4;
const ZOOM_SAI = 18.0;
const ZOOM_SALAS = 18.6;
const ZOOM_PREDIOS = 15.4;
const ESPESSURA_PISO = 0.12;
const RUMO = -32.3;          // câmera de referência (Google Earth, rumo 327,7°)
const INCLINACAO = 52;

/* ================================================================ tipos da interface */

export type Vista = 'v-inicio' | 'v-lista' | 'v-detalhe' | 'v-rota';
export type AlturaFolha = 'baixo' | 'meio' | 'alto';
export type Botao = 'd-rota' | 'd-entrar' | 'd-fotografar' | 'd-ficha' | 'd-coletar' | 'd-compartilhar';
export type Ponta = Alvo & {nome: string};

export interface Item {
  rotulo: string;
  extra: string;
  cor: string;
  icone?: string | null;
  distancia?: number | null;
  chave?: string;
  alvo?: Ponta;
  peso?: number;
  ir: () => void;
}

export interface Nota {classe: 'cp-nota' | 'cp-vazio'; texto: string}

export interface Detalhe {
  tipo: string;
  nome: string;
  cor?: string;
  fatos: {svg: string; texto: string}[];
  botoes: Partial<Record<Botao, {href?: string; texto?: string} | null>>;
  nota?: string;
}

export interface EstadoRota {
  origem: Ponta | null;
  destino: Ponta | null;
  acessivel: boolean;
  resultado?: Rota | null;
}

export interface UI {
  pronto: boolean;
  vista: Vista;
  altura: AlturaFolha;
  dentro: {id: string; nome: string; andares: Andar[]; andar: number} | null;
  tresD: boolean;
  localizado: boolean;
  aviso: string | null;
  atalho: number | null;
  predios: Item[];
  lista: {titulo: string; itens: Item[]; antes?: Nota; depois?: Nota; comSelecao: boolean};
  busca: string;
  atual: number;
  escolhendo: 'origem' | 'destino' | null;
  detalhe: Detalhe | null;
  rota: EstadoRota | null;
  calculando: boolean;
  erroRota: string | null;
  navegando: boolean;
  podeFalar: boolean;
  ouvindo: boolean;
}

type Selecao =
  | {tipo: 'predio'; id: string; feicao: Feicao}
  | {tipo: 'sala'; id: string; predio: string; andar: number}
  | {tipo: 'ponto'; lngLat: LngLat};

type Marca = MapLibre.Marker & {noMapa?: boolean};
type MarcaPredio = Marca & {feicao: Feicao; importante: boolean; generico: boolean};
type MarcaSala = Marca & {feicao: Feicao; meta: Props; sala: string; categoria: string; peso: number};

export interface Atalho {nome: string; cats: string[]; icone?: string; filtro?: RegExp; cor: string}

export const ATALHOS: Atalho[] = [
  {nome: 'Banheiros', cats: ['banheiro'], icone: 'wc', cor: CATEGORIAS.banheiro.cor},
  {nome: 'Lanche e copa', cats: ['convivencia'], icone: 'cafe', cor: CATEGORIAS.convivencia.cor},
  {nome: 'Salas de aula', cats: ['sala'], filtro: /aula/i, cor: '#d9a441'},
  {nome: 'Laboratórios', cats: ['laboratorio'], cor: '#4f86c6'},
  {nome: 'Escadas', cats: ['escada'], icone: 'escada', cor: CATEGORIAS.escada.cor},
  {nome: 'Acessível', cats: ['elevador', 'rampa'], icone: 'rampa', cor: '#d98a1e'},
];

const ALTURAS: Record<AlturaFolha, () => number> = {
  baixo: () => 178, meio: () => Math.round(innerHeight * 0.5), alto: () => innerHeight - 84,
};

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

export function distTexto(m: number): string {
  return m < 1000 ? `${Math.max(5, Math.round(m / 5) * 5)} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`;
}

const VAZIAS = new Set(['de', 'da', 'do', 'das', 'dos', 'na', 'no', 'a', 'o', 'e', 'em']);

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

function gradiente(t: number): MapLibre.ExpressionSpecification {
  if (t >= 1) return ['interpolate', ['linear'], ['line-progress'], 0, '#1e8a50', 1, '#1767b3'];
  const a = Math.max(0.001, t);
  return ['interpolate', ['linear'], ['line-progress'], 0, '#1e8a50', a, '#1767b3', Math.min(0.9999, a + 0.0005), 'rgba(23,103,179,0)', 1, 'rgba(23,103,179,0)'];
}

// Expressões do MapLibre montadas em código: o tipo exato não ajuda aqui.
type Expr = any;

const camadasDe = (id: string) => [`${id}-piso`, `${id}-salas`, `${id}-portas`, `${id}-degraus`, `${id}-rampas`, `${id}-detalhes`];

function porCategoria(campo: 'cor' | 'altura', padrao: unknown): Expr {
  const expr: unknown[] = ['match', ['get', 'categoria']];
  for (const [cat, info] of Object.entries(CATEGORIAS)) expr.push(cat, info[campo]);
  expr.push(padrao);
  return expr;
}

/* ================================================================ controlador */

export class CampusMapa {
  readonly ui = new Loja<UI>({
    pronto: false, vista: 'v-inicio', altura: 'baixo', dentro: null, tresD: true, localizado: false, aviso: null,
    atalho: null, predios: [], lista: {titulo: '', itens: [], comSelecao: false}, busca: '', atual: 0, escolhendo: null,
    detalhe: null, rota: null, calculando: false, erroRota: null, navegando: false,
    podeFalar: Boolean(window.SpeechRecognition || window.webkitSpeechRecognition), ouvindo: false,
  });

  // Elementos que o controlador precisa tocar direto (foco, rolagem, altura arrastada, bússola).
  readonly el: {painel?: HTMLElement | null; corpo?: HTMLElement | null; busca?: HTMLInputElement | null; bussola?: SVGElement | null} = {};

  private mapa!: MapLibre.Map;
  private campus!: Colecao;
  private motor!: MotorAssincrono;
  // Fachadas, telhados e pátios vistos de fora (scripts/modelos_exterior.py).
  private exteriores: Colecao = {type: 'FeatureCollection', features: []};
  private comExterior: string[] = [];
  // Chão em 3D (scripts/campus_chao.py): cobertura do solo, árvores e mobiliário.
  private chao: Colecao = {type: 'FeatureCollection', features: []};
  private config: Props = {};
  private readonly plantas = new Map<string, Planta>();
  private dentro: string | null = null;
  private selecao: Selecao | null = null;
  private marcasPredio: MarcaPredio[] = [];
  private marcasSala: MarcaSala[] = [];
  private historico: Vista[] = [];
  private rotaAtual: EstadoRota | null = null;
  private calculo = 0;
  private escolhendo: 'origem' | 'destino' | null = null;
  private meuPonto: LngLat | null = null;
  private marcaEu: Marca | null = null;
  private vigia: number | null = null;
  private navegando = false;
  private marcasRota: Marca[] = [];
  private indice: Item[] = [];
  private achados: Item[] = [];
  private esperando: ((p: LngLat | null) => void)[] = [];
  private temporizador: ReturnType<typeof setTimeout> | undefined;
  // Mostra o térreo de um prédio sem "entrar" nele (a casca desce): usado para ver a rota.
  private readonly abertosPelaRota = new Set<string>();

  /* ================================================================ dados */

  private async carregar(): Promise<void> {
    this.campus = await (await fetch('/assets/data/campus.geojson')).json();
    try { this.config = await (await fetch('/health', {credentials: 'same-origin'})).json(); } catch { /* offline */ }
    try { this.chao = await (await fetch('/assets/data/chao.geojson')).json(); } catch { /* sem o modelo: volta a foto */ }
    try {
      this.exteriores = await (await fetch('/assets/data/exteriores.geojson')).json();
      this.comExterior = [...new Set(this.exteriores.features.map((f) => f.properties.predio as string))];
    } catch { /* sem o modelo: os prédios ficam como blocos */ }
    try {
      const lista: Props[] = await (await fetch('/api/plantas', {credentials: 'same-origin'})).json();
      await Promise.all(lista.filter((p) => p.ambientes > 0).map(async (p) => {
        const doc: Colecao = await (await fetch(`/api/plantas/${encodeURIComponent(p.id)}`, {credentials: 'same-origin'})).json();
        const predio = this.campus.features.find((f) => f.properties.tipo === 'predio' && f.properties.predio === p.id);
        if (!predio) return;
        doc.features = doc.features.filter((f) => ['ambiente', 'piso', 'porta', 'degrau', 'rampa_trecho', 'elemento_3d'].includes(f.properties.tipo));
        this.plantas.set(p.id, {id: p.id, nome: p.nome, titulo: p.titulo, doc, andares: doc.properties!.andares,
          andar: doc.properties!.andares[0].nivel, predio});
      }));
    } catch { /* sem a API: o campus abre sem as salas */ }
    this.motor = criarMotorAssincrono(this.campus, this.plantas, this.chao.features.length ? this.chao : null);
  }

  private caixaCampus(): Caixa {
    return caixa([anelExterno(this.campus.features.find((f) => f.properties.tipo === 'campus')!)]);
  }
  private caixaInicial(): Caixa {
    return (this.campus.properties?.construido as Caixa) || this.caixaCampus();
  }

  /* ================================================================ camadas */

  private montarCampus(): void {
    const {mapa, chao, campus} = this;
    mapa.addSource('campus', {type: 'geojson', data: campus as GeoJSON.FeatureCollection, promoteId: 'id',
      attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>'});
    const tipo = (t: string): Expr => ['==', ['get', 'tipo'], t];
    const largura = (base: number): Expr => ['interpolate', ['exponential', 1.6], ['zoom'], 15, base, 19, base * 7];
    const modelado = chao.features.length > 0;
    if (modelado) {
      // Chão do lote: base, mata, gramado, asfalto e pintura no plano; calçada sobe 15 cm (meio-fio).
      mapa.addSource('chao', {type: 'geojson', data: chao as GeoJSON.FeatureCollection, attribution: chao.properties?.atribuicao || ''});
      const chaoTipo = (...t: string[]): Expr => ['all', ['==', ['geometry-type'], 'Polygon'], ['in', ['get', 'tipo'], ['literal', t]]];
      mapa.addLayer({id: 'chao', type: 'fill', source: 'chao', filter: chaoTipo('lote', 'barro', 'mata', 'grama', 'brita', 'asfalto'),
        layout: {'fill-sort-key': ['match', ['get', 'tipo'], 'lote', 0, 'barro', 1, 'mata', 2, 'grama', 3, 'brita', 4, 5]},
        paint: {'fill-color': ['match', ['get', 'tipo'], 'lote', COR_CHAO.lote, 'barro', COR_CHAO.barro, 'mata', COR_CHAO.mata,
          'grama', COR_CHAO.grama, 'brita', COR_CHAO.brita, COR_CHAO.asfalto]}});
      mapa.addLayer({id: 'chao-marcas', type: 'fill', source: 'chao', filter: chaoTipo('marca'), minzoom: 16.5,
        paint: {'fill-color': ['match', ['get', 'cor'], 'amarela', COR_CHAO.amarela, COR_CHAO.branca]}});
      mapa.addLayer({id: 'chao-calcada', type: 'fill-extrusion', source: 'chao', filter: chaoTipo('calcada'),
        paint: {'fill-extrusion-color': COR_CHAO.calcada, 'fill-extrusion-height': 0.15, 'fill-extrusion-base': 0}});
      // Canteiros do estacionamento: faixa verde e pontas de terra, com meio-fio.
      mapa.addLayer({id: 'chao-canteiro', type: 'fill-extrusion', source: 'chao', filter: chaoTipo('canteiro', 'canteiro_ponta'),
        paint: {'fill-extrusion-color': ['match', ['get', 'tipo'], 'canteiro_ponta', COR_CHAO.barro, COR_CHAO.canteiro],
          'fill-extrusion-height': 0.18, 'fill-extrusion-base': 0}});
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
      mapa.addSource('chao-3d', {type: 'geojson', data: pecasDoChao(chao) as GeoJSON.FeatureCollection});
      mapa.addLayer({id: 'chao-3d', type: 'fill-extrusion', source: 'chao-3d', minzoom: 15.5,
        paint: {'fill-extrusion-color': ['get', 'cor_hex'], 'fill-extrusion-base': ['get', 'base_m'],
          'fill-extrusion-height': ['get', 'altura_m'], 'fill-extrusion-vertical-gradient': true}});
    }
    const aberto: Expr = ['boolean', ['feature-state', 'dentro'], false];
    const ativo: Expr = ['boolean', ['feature-state', 'ativo'], false];
    // Prédio com exterior modelado não aparece como bloco: o modelo fica no lugar dele.
    // Peças do OSM dentro de um prédio com planta (ex.: núcleo de sanitários da UED,
    // mapeado com 11,8 m) também somem: furavam o telhado e o mapa interno.
    const internos = campus.features.filter((f) => f.properties.tipo === 'predio' && !f.properties.predio
      && [...this.plantas.values()].some((p) => dentroDe(centro(anelExterno(f)), anelExterno(p.predio))))
      .map((f) => f.properties.id);
    const semModelo: Expr = ['all', tipo('predio'), ['!', ['in', ['coalesce', ['get', 'predio'], ''], ['literal', this.comExterior]]],
      ['!', ['in', ['get', 'id'], ['literal', internos]]]];
    mapa.addLayer({id: 'predios', type: 'fill-extrusion', source: 'campus', filter: semModelo,
      paint: {
        'fill-extrusion-color': ['case', ativo, '#1767b3', ['in', ['coalesce', ['get', 'predio'], ''], ['literal', [...this.plantas.keys()]]], '#e9eef5', '#d9dee5'],
        'fill-extrusion-height': ['case', aberto, 0.05, ['get', 'altura']],
        'fill-extrusion-opacity': 0.95,
        'fill-extrusion-vertical-gradient': true,
        'fill-extrusion-height-transition': {duration: reduzMovimento ? 0 : 450},
      } as Expr});
    // Telhado: os módulos baixos (contêineres e laboratórios) têm cobertura de telha bege nas
    // fotos aéreas; os demais, laje clara. Faixa fina no topo, na mesma regra de filtro.
    mapa.addLayer({id: 'predios-telhado', type: 'fill-extrusion', source: 'campus', filter: semModelo,
      paint: {
        'fill-extrusion-color': ['case', ['<', ['get', 'altura'], 5], '#c7ad84', '#c9ccce'],
        'fill-extrusion-base': ['case', aberto, 0.05, ['get', 'altura']],
        'fill-extrusion-height': ['case', aberto, 0.06, ['+', ['get', 'altura'], 0.3]],
      }});
    mapa.addLayer({id: 'predio-aberto', type: 'line', source: 'campus', filter: ['==', ['get', 'id'], ''],
      paint: {'line-color': '#ffffff', 'line-width': 2, 'line-opacity': 0.9}});
    mapa.addSource('exteriores', {type: 'geojson', data: this.exteriores as GeoJSON.FeatureCollection});
    mapa.addLayer({id: 'exteriores', type: 'fill-extrusion', source: 'exteriores', filter: this.filtroExteriores(),
      paint: {
        'fill-extrusion-color': ['get', 'cor_hex'],
        'fill-extrusion-base': ['get', 'base_m'],
        'fill-extrusion-height': ['get', 'altura_m'],
        'fill-extrusion-vertical-gradient': true,
      }});
  }

  // Some o exterior dos prédios abertos (por dentro ou pela rota): as salas aparecem no lugar.
  private filtroExteriores(): Expr {
    const abertos = [...this.abertosPelaRota, ...(this.dentro ? [this.dentro] : [])];
    return ['!', ['in', ['get', 'predio'], ['literal', abertos]]];
  }
  private atualizarExteriores(): void {
    if (this.mapa.getLayer('exteriores')) this.mapa.setFilter('exteriores', this.filtroExteriores());
  }

  private montarInteriores(): void {
    const alturaSala: Expr = ['+', ESPESSURA_PISO, ['coalesce', ['get', 'altura_m'], porCategoria('altura', 1.6)], elevacaoSelecao()];
    for (const p of this.plantas.values()) {
      const referencia = p.doc.properties!.referencia_vertical_m || 0;
      const peDireito = p.doc.properties!.pe_direito || 4.1;
      const nivel = (altura: unknown, ligacao = false): Expr => alturaNoAndar(referencia, peDireito, altura, ligacao);
      const piso = nivel(ESPESSURA_PISO);
      const origem = nivel(ESPESSURA_PISO, true);
      this.mapa.addSource(`int-${p.id}`, {type: 'geojson', data: p.doc as GeoJSON.FeatureCollection, promoteId: 'id'});
      const doAndar = (t: string): Expr => ['all', ['==', ['get', 'tipo'], t], ['==', ['get', 'andar'], p.andar]];
      const base = {layout: {visibility: 'none' as const}};
      const add = (camada: Expr) => this.mapa.addLayer({source: `int-${p.id}`, ...base, ...camada});
      add({id: `${p.id}-piso`, type: 'fill-extrusion', filter: doAndar('piso'),
        paint: {'fill-extrusion-color': '#d9dde3',
          'fill-extrusion-height': nivel(['+', ESPESSURA_PISO, ['coalesce', ['get', 'altura_m'], 0]]),
          'fill-extrusion-base': ['case', ['==', ['get', 'andar'], 0], 0, nivel(0)]}});
      add({id: `${p.id}-salas`, type: 'fill-extrusion', filter: ['all', doAndar('ambiente'), ['!', ['has', 'rampa_id']], ['!', ['has', 'modelo_id']]],
        paint: {
          'fill-extrusion-color': ['case', ['boolean', ['feature-state', 'sel'], false], '#1767b3', ['coalesce', ['get', 'cor_hex'], porCategoria('cor', '#dad6cd')]],
          'fill-extrusion-height': nivel(alturaSala), 'fill-extrusion-base': ['+', piso, ['coalesce', ['get', 'base_m'], 0]],
          'fill-extrusion-opacity': 0.97, 'fill-extrusion-vertical-gradient': true,
        }});
      add({id: `${p.id}-portas`, type: 'fill-extrusion', filter: doAndar('porta'),
        paint: {'fill-extrusion-color': CATEGORIAS.circulacao.cor, 'fill-extrusion-base': piso,
          'fill-extrusion-height': ['+', piso, CATEGORIAS.circulacao.altura]}});
      add({id: `${p.id}-degraus`, type: 'fill-extrusion', filter: doAndar('degrau'),
        paint: {'fill-extrusion-color': CATEGORIAS.escada.cor,
          'fill-extrusion-base': ['+', origem, CATEGORIAS.circulacao.altura,
            ['*', ['coalesce', ['get', 'base_subida'], 0], ['coalesce', ['get', 'altura_escada'], peDireito]]],
          'fill-extrusion-height': ['+', origem, CATEGORIAS.circulacao.altura,
            ['*', ['get', 'subida'], ['coalesce', ['get', 'altura_escada'], peDireito]]],
          'fill-extrusion-vertical-gradient': true}});
      add({id: `${p.id}-rampas`, type: 'fill-extrusion', filter: doAndar('rampa_trecho'),
        paint: {'fill-extrusion-color': ['coalesce', ['get', 'cor_hex'], CATEGORIAS.rampa.cor],
          'fill-extrusion-base': ['+', origem, ['get', 'base_m']],
          'fill-extrusion-height': ['+', origem, ['get', 'altura_m']],
          'fill-extrusion-vertical-gradient': true}});
      add({id: `${p.id}-detalhes`, type: 'fill-extrusion', filter: doAndar('elemento_3d'),
        paint: {'fill-extrusion-color': ['coalesce', ['get', 'cor_hex'], '#72787b'],
          'fill-extrusion-base': ['+', piso, ['get', 'base_m']],
          'fill-extrusion-height': ['+', piso, ['get', 'altura_m']],
          'fill-extrusion-vertical-gradient': true}});
    }
  }

  // Rota: borda branca e linha com degradê verde (saída) -> azul (chegada); outro andar tracejado.
  private montarRota(): void {
    this.mapa.addSource('rota', {type: 'geojson', data: {type: 'FeatureCollection', features: []}, lineMetrics: true});
    const largura = (b: number): Expr => ['interpolate', ['exponential', 1.5], ['zoom'], 15, b, 20, b * 3.2];
    this.mapa.addLayer({id: 'rota-borda', type: 'line', source: 'rota', filter: ['==', ['get', 'visivel'], true],
      layout: {'line-cap': 'round', 'line-join': 'round'}, paint: {'line-color': '#ffffff', 'line-width': largura(8)}});
    this.mapa.addLayer({id: 'rota', type: 'line', source: 'rota', filter: ['==', ['get', 'visivel'], true],
      layout: {'line-cap': 'round', 'line-join': 'round'}, paint: {'line-width': largura(5), 'line-gradient': gradiente(1)}});
    this.mapa.addLayer({id: 'rota-outro', type: 'line', source: 'rota', filter: ['==', ['get', 'visivel'], false],
      layout: {'line-cap': 'round', 'line-join': 'round'},
      paint: {'line-color': '#1767b3', 'line-opacity': 0.8, 'line-width': largura(3), 'line-dasharray': [1, 1.6]}});
  }

  private filtrarAndar(p: Planta): void {
    for (const [t, tipo] of [['piso', 'piso'], ['salas', 'ambiente'], ['portas', 'porta'], ['degraus', 'degrau'], ['rampas', 'rampa_trecho'], ['detalhes', 'elemento_3d']]) {
      const filtro: Expr = ['all', ['==', ['get', 'tipo'], tipo], ['==', ['get', 'andar'], p.andar]];
      if (tipo === 'ambiente') filtro.push(['!', ['has', 'rampa_id']]);
      if (tipo === 'ambiente') filtro.push(['!', ['has', 'modelo_id']]);
      this.mapa.setFilter(`${p.id}-${t}`, filtro);
    }
  }

  /* ================================================================ entrar e sair do prédio */

  private estadoPredio(p: Planta, dentro: boolean): void {
    this.mapa.setFeatureState({source: 'campus', id: p.predio.properties.id}, {dentro});
  }
  private visibilidade(id: string, visivel: boolean): void {
    for (const c of camadasDe(id)) this.mapa.setLayoutProperty(c, 'visibility', visivel ? 'visible' : 'none');
  }

  private abrirPelaRota(ids: string[]): void {
    for (const id of this.abertosPelaRota) {
      if (ids.includes(id) || id === this.dentro) continue;
      this.estadoPredio(this.plantas.get(id)!, false);
      this.visibilidade(id, false);
      this.abertosPelaRota.delete(id);
    }
    for (const id of ids) {
      const p = this.plantas.get(id);
      if (!p || id === this.dentro) continue;
      this.abertosPelaRota.add(id);
      this.estadoPredio(p, true);
      this.visibilidade(id, true);
    }
    this.atualizarExteriores();
  }

  private publicarDentro(): void {
    const p = this.dentro ? this.plantas.get(this.dentro) : null;
    this.ui.set({dentro: p ? {id: p.id, nome: p.nome, andares: p.andares, andar: p.andar} : null});
    document.body.classList.toggle('dentro', Boolean(p));
  }

  private entrar(id: string): void {
    if (this.dentro === id) return;
    this.abertosPelaRota.delete(id);
    if (this.dentro) this.sair(false);
    const p = this.plantas.get(id);
    if (!p) return;
    this.dentro = id;
    this.estadoPredio(p, true);
    this.mapa.setFilter('predio-aberto', ['==', ['get', 'id'], p.predio.properties.id]);
    this.visibilidade(id, true);
    this.atualizarExteriores();
    this.publicarDentro();
    this.atualizarRotulosPredio();
    this.atualizarSalas();
    this.desenharRota();
  }

  sair(comCamera = true): void {
    if (!this.dentro) return;
    const p = this.plantas.get(this.dentro)!;
    const naRota = this.rotaAtual?.resultado?.predios?.includes(this.dentro);
    if (!naRota) this.estadoPredio(p, false);
    this.mapa.setFilter('predio-aberto', ['==', ['get', 'id'], '']);
    const manter = naRota && p.andar === 0;
    if (!manter) {
      this.visibilidade(this.dentro, false);
    } else {
      this.abertosPelaRota.add(this.dentro);
      this.estadoPredio(p, true);
    }
    if (this.selecao?.tipo === 'sala' && this.selecao.predio === this.dentro) this.limparSelecao();
    this.dentro = null;
    this.atualizarExteriores();
    this.publicarDentro();
    this.marcasSala.forEach((m) => m.remove());
    this.marcasSala = [];
    this.atualizarRotulosPredio();
    this.desenharRota();
    if (comCamera && this.mapa.getZoom() > ZOOM_SAI - 0.4) this.mapa.easeTo({zoom: 17.2, duration: reduzMovimento ? 0 : 700});
  }

  trocarAndar(nivel: number): void {
    const p = this.dentro ? this.plantas.get(this.dentro) : undefined;
    if (!p || p.andar === nivel) return;
    p.andar = nivel;
    this.filtrarAndar(p);
    this.publicarDentro();
    if (this.selecao?.tipo === 'sala' && this.selecao.andar !== nivel) this.limparSelecao();
    this.atualizarSalas();
    this.desenharRota();
  }

  private conferirDentro(): void {
    const z = this.mapa.getZoom(), c = this.mapa.getCenter().toArray() as LngLat;
    if (this.dentro) {
      const anel = anelExterno(this.plantas.get(this.dentro)!.predio);
      if (z < ZOOM_SAI || (!dentroDe(c, anel) && metros(c, centro(anel)) > 70)) this.sair(false);
      return;
    }
    if (z < ZOOM_ENTRA) return;
    for (const p of this.plantas.values()) {
      const anel = anelExterno(p.predio);
      if (dentroDe(c, anel) || metros(c, centro(anel)) < 25) { this.entrar(p.id); return; }
    }
  }

  /* ================================================================ rótulos no mapa */

  private marcaPredio(f: Feicao): MarcaPredio {
    const p = f.properties;
    const planta: Planta | undefined = p.predio ? this.plantas.get(p.predio) : undefined;
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'cp-pin' + (planta ? '' : ' simples');
    el.innerHTML = planta ? `<span class="ico">${SVG.predio}</span>` : '';
    const txt = document.createElement('span');
    txt.textContent = planta ? planta.nome : nomeCurto(p.nome);
    el.append(txt);
    el.setAttribute('aria-label', `${p.nome}${planta ? ', com mapa por dentro' : ''}`);
    el.addEventListener('click', (ev) => { ev.stopPropagation(); this.selecionarPredio(f, true); });
    const m = new maplibregl.Marker({element: el, anchor: 'bottom', offset: [0, -6]}).setLngLat(centro(anelExterno(f)));
    return Object.assign(m, {feicao: f, importante: Boolean(planta),
      generico: !planta && /^(lab|laborat[oó]rio|oficina)$/i.test((p.nome || '').trim())});
  }

  private montarRotulosPredio(): void {
    this.marcasPredio = this.campus.features
      .filter((f) => (f.properties.tipo === 'predio' && (f.properties.nome || f.properties.predio)) || f.properties.tipo === 'quadra')
      .map((f) => this.marcaPredio(f));
    this.atualizarRotulosPredio();
  }

  private atualizarRotulosPredio(): void {
    const z = this.mapa.getZoom();
    for (const m of this.marcasPredio) {
      const aberto = this.dentro && m.feicao.properties.predio === this.dentro;
      const minimo = m.importante ? ZOOM_PREDIOS - 1.6 : m.generico ? 17.4 : ZOOM_PREDIOS + 0.6;
      const mostra = !aberto && z >= minimo;
      if (mostra && !m.noMapa) { m.addTo(this.mapa); m.noMapa = true; }
      if (!mostra && m.noMapa) { m.remove(); m.noMapa = false; }
      m.getElement().classList.toggle('ativo', this.selecao?.tipo === 'predio' && this.selecao.id === m.feicao.properties.id);
    }
    requestAnimationFrame(() => this.sobreposicaoPredios());
  }

  private sobreposicaoPredios(): void {
    evitarSobreposicao(this.marcasPredio.filter((m) => m.noMapa), (m) => (m.importante ? 2 : 1));
  }

  private marcaSala(p: Planta, f: Feicao): MarcaSala {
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
    el.addEventListener('click', (ev) => { ev.stopPropagation(); this.selecionarSala(p.id, props.id); });
    const m = new maplibregl.Marker({element: el, anchor: 'bottom'}).setLngLat(rotuloDe(f));
    return Object.assign(m, {feicao: f, meta: p.doc.properties!, sala: props.id as string, categoria: props.categoria as string,
      peso: (info.icone ? 1e6 : 0) + (DISCRETOS.has(props.categoria) ? -1e6 : 0) + (props.area_m2 || 0)});
  }

  private atualizarSalas(): void {
    this.marcasSala.forEach((m) => m.remove());
    this.marcasSala = [];
    if (!this.dentro || this.mapa.getZoom() < ZOOM_SALAS) return;
    const p = this.plantas.get(this.dentro)!;
    this.marcasSala = p.doc.features
      .filter((f) => f.properties.tipo === 'ambiente' && f.properties.andar === p.andar && f.properties.nomeado)
      .map((f) => {
        const m = this.marcaSala(p, f);
        m.addTo(this.mapa);
        return m;
      });
    this.marcarSalaAtiva();
  }

  private pesoSala = (m: MarcaSala) => (this.selecao?.tipo === 'sala' && this.selecao.id === m.sala ? 1e9 : m.peso);

  private marcarSalaAtiva(): void {
    const i = this.ui.get().atalho;
    const realce = i === null ? [] : ATALHOS[i].cats;
    for (const m of this.marcasSala) {
      m.getElement().classList.toggle('ativo', this.selecao?.tipo === 'sala' && this.selecao.id === m.sala);
      m.getElement().classList.toggle('realce', realce.includes(m.categoria));
    }
    this.mapa.triggerRepaint();
    requestAnimationFrame(() => evitarSobreposicao(this.marcasSala, this.pesoSala, '.nome'));
  }

  /* ================================================================ folha inferior */

  altura(nome: AlturaFolha): void {
    this.ui.set({altura: nome});
    const painel = this.el.painel;
    if (!painel) return;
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

  /* Alça da folha: o React repassa o gesto; o controlador decide a altura final. */
  arrastar(px: number): void {
    const h = Math.max(ALTURAS.baixo(), Math.min(ALTURAS.alto(), px));
    if (this.el.painel) this.el.painel.style.height = `${h}px`;
    document.documentElement.style.setProperty('--folha', `${h}px`);
  }

  soltar(moveu: boolean, subindo: boolean): void {
    const atual = this.ui.get().altura;
    if (!moveu) { this.altura(atual === 'baixo' ? 'meio' : 'baixo'); return; }
    const h = (this.el.painel?.getBoundingClientRect().height || 0) + (subindo ? 60 : -60);  // empurra no sentido do gesto
    const alvo = (Object.entries(ALTURAS) as [AlturaFolha, () => number][])
      .sort((a, b) => Math.abs(a[1]() - h) - Math.abs(b[1]() - h))[0][0];
    this.altura(alvo);
  }

  podeArrastar = (): boolean => !largo();

  private mostrarVista(id: Vista, {empilhar = true, alt}: {empilhar?: boolean; alt?: AlturaFolha} = {}): void {
    const atual = this.ui.get().vista;
    if (empilhar && atual !== id) this.historico.push(atual);
    this.ui.set({vista: id});
    if (this.el.corpo) this.el.corpo.scrollTop = 0;
    if (alt) this.altura(alt);
  }

  voltar = (): void => {
    const atual = this.ui.get().vista;
    const anterior = this.historico.pop() || 'v-inicio';
    if (atual === 'v-detalhe') this.limparSelecao();
    if (atual === 'v-rota') this.limparRota();
    if (anterior === 'v-inicio') { this.inicio(); return; }
    this.mostrarVista(anterior, {empilhar: false, alt: 'meio'});
  };

  inicio = (): void => {
    this.historico = [];
    this.limparSelecao();
    this.limparRota();
    this.escolher(null);
    this.ui.set({atalho: null});
    this.mostrarVista('v-inicio', {empilhar: false, alt: 'baixo'});
    history.replaceState(null, '', this.dentro ? `#${this.dentro}` : location.pathname);
  };

  private escolher(qual: 'origem' | 'destino' | null): void {
    this.escolhendo = qual;
    this.ui.set({escolhendo: qual});
  }

  /* ---------- atalhos (pontos de interesse) ---------- */

  abrirAtalho(indice: number): void {
    const a = ATALHOS[indice];
    this.ui.set({atalho: indice});
    const itens: Item[] = [];
    for (const p of this.plantas.values()) {
      for (const f of p.doc.features) {
        const s = f.properties;
        if (s.tipo !== 'ambiente' || !s.nomeado || !a.cats.includes(s.categoria) || (a.filtro && !a.filtro.test(s.nome))) continue;
        itens.push(this.itemSala(p, f));
      }
    }
    itens.sort((x, y) => (x.distancia ?? 0) - (y.distancia ?? 0) || x.extra.localeCompare(y.extra) || x.rotulo.localeCompare(y.rotulo));
    this.listar(a.nome, itens, this.meuPonto ? 'Mais perto de você primeiro.' : `${itens.length} no campus.`);
    this.marcarSalaAtiva();
  }

  /* ---------- listas ---------- */

  private montarListaPredios(): void {
    this.ui.set({predios: [...this.plantas.values()].map((p) => {
      const n = p.doc.features.filter((f) => f.properties.tipo === 'ambiente' && f.properties.nomeado).length;
      return {rotulo: `${p.nome} · ${p.titulo}`, extra: `${p.andares.length} andares · ${n} ambientes`,
        cor: 'var(--azul-700)', icone: SVG.predio, ir: () => this.selecionarPredio(p.predio, true)};
    })});
  }

  private itemSala(p: Planta, f: Feicao): Item {
    const s = f.properties;
    const info = infoDe(s);
    const alvo: Ponta = {tipo: 'sala', predio: p.id, id: s.id, nome: `${s.nome} (${p.nome})`};
    return {rotulo: s.nome, extra: `${p.nome} · ${nomeAndar(p, s.andar)}`, cor: info.cor === '#fbf8f1' ? '#2f8f8a' : info.cor,
      icone: info.icone ? ICONES[info.icone] : null, distancia: this.meuPonto ? metros(this.meuPonto, rotuloDe(f)) : null,
      chave: semAcento(`${s.nome} ${info.um} ${s.id} ${p.nome} ${p.titulo}`), alvo,
      ir: () => (this.escolhendo ? this.definirPonta(alvo) : this.selecionarSala(p.id, s.id, true))};
  }

  private listar(titulo: string, itens: Item[], nota?: string): void {
    this.ui.set({lista: {titulo, itens, comSelecao: false,
      antes: nota ? {classe: 'cp-nota', texto: nota} : undefined,
      depois: itens.length ? undefined : {classe: 'cp-vazio', texto: 'Nada por aqui ainda.'}}});
    this.mostrarVista('v-lista', {alt: 'meio'});
  }

  /* ================================================================ seleção e detalhe */

  private limparSelecao(): void {
    const sel = this.selecao;
    if (!sel) return;
    if (sel.tipo === 'predio') this.mapa.setFeatureState({source: 'campus', id: sel.id}, {ativo: false});
    if (sel.tipo === 'sala') this.mapa.setFeatureState({source: `int-${sel.predio}`, id: sel.id}, {sel: false});
    this.selecao = null;
    this.atualizarRotulosPredio();
    this.marcarSalaAtiva();
  }

  private detalhe(d: Detalhe): void {
    this.ui.set({detalhe: d});
    this.mostrarVista('v-detalhe', {alt: 'meio'});
  }

  private selecionarPredio(f: Feicao, voar = false): void {
    if (this.escolhendo) { this.definirPonta({tipo: 'predio', feicao: f, nome: this.nomeDoPredio(f)}); return; }
    this.limparSelecao();
    const p = f.properties;
    const planta: Planta | undefined = p.predio ? this.plantas.get(p.predio) : undefined;
    this.selecao = {tipo: 'predio', id: p.id, feicao: f};
    this.mapa.setFeatureState({source: 'campus', id: p.id}, {ativo: true});
    const fatos: Detalhe['fatos'] = [];
    if (planta) fatos.push({svg: SVG.andar, texto: planta.andares.map((a) => a.nome).join(' e ')});
    else if (p.andares) fatos.push({svg: SVG.andar, texto: p.andares === 1 ? '1 pavimento' : `${p.andares} pavimentos`});
    if (p.altura) fatos.push({svg: SVG.altura, texto: `${Math.round(p.altura)} m de altura`});
    if (planta) fatos.push({svg: SVG.area, texto: `${planta.doc.features.filter((x) => x.properties.tipo === 'ambiente' && x.properties.nomeado).length} ambientes`});
    if (this.meuPonto) fatos.push({svg: SVG.pino, texto: `a ${distTexto(metros(this.meuPonto, centro(anelExterno(f))))} de você`});
    this.detalhe({
      tipo: planta ? 'Prédio · mapa por dentro' : p.tipo === 'quadra' ? 'Área esportiva' : 'Prédio',
      nome: this.nomeDoPredio(f), fatos,
      botoes: {'d-rota': null, ...(planta ? {'d-entrar': null, 'd-ficha': {href: `/planta?predio=${encodeURIComponent(planta.id)}`, texto: 'Mapa interno completo'}} : {'d-coletar': null}), 'd-compartilhar': null},
      nota: planta ? '' : 'Este prédio ainda não tem planta no mapa. A coleta funciona pelo GPS.',
    });
    this.atualizarRotulosPredio();
    history.replaceState(null, '', planta ? `#${planta.id}` : location.pathname);
    if (voar) this.mapa.fitBounds(caixa([anelExterno(f)]), {padding: this.margem(), maxZoom: 17.6, pitch: this.ui.get().tresD ? INCLINACAO : 0, bearing: this.mapa.getBearing(), duration: reduzMovimento ? 0 : 900});
  }

  private nomeDoPredio(f: Feicao): string {
    const planta: Planta | undefined = f.properties.predio ? this.plantas.get(f.properties.predio) : undefined;
    return planta ? `${planta.nome} · ${planta.titulo}` : (f.properties.nome || 'Prédio sem nome');
  }

  private selecionarSala(predioId: string, salaId: string, voar = false): void {
    const p = this.plantas.get(predioId);
    const f = ambienteDe(p, salaId);
    if (!p || !f) return;
    salaId = f.properties.id;
    if (this.escolhendo) { this.definirPonta({tipo: 'sala', predio: predioId, id: salaId, nome: `${f.properties.nome} (${p.nome})`}); return; }
    this.limparSelecao();
    if (this.dentro !== predioId) this.entrar(predioId);
    if (p.andar !== f.properties.andar) this.trocarAndar(f.properties.andar);
    this.selecao = {tipo: 'sala', id: salaId, predio: predioId, andar: f.properties.andar};
    this.mapa.setFeatureState({source: `int-${predioId}`, id: salaId}, {sel: true});
    const s = f.properties;
    const info = infoDe(s);
    const fatos = [{svg: SVG.predio, texto: `${p.nome} · ${nomeAndar(p, s.andar)}`}, {svg: SVG.area, texto: `${Math.round(s.area_m2)} m²`}, {svg: SVG.codigo, texto: s.id}];
    if (this.meuPonto) fatos.push({svg: SVG.pino, texto: `a ${distTexto(metros(this.meuPonto, rotuloDe(f)))} de você`});
    this.detalhe({
      tipo: info.um, cor: info.cor, nome: s.nome, fatos,
      botoes: {
        'd-rota': null,
        'd-fotografar': {href: `/coleta?predio=${encodeURIComponent(predioId)}&sala=${encodeURIComponent(salaId)}`},
        'd-ficha': {href: `/planta?predio=${encodeURIComponent(predioId)}#${encodeURIComponent(salaId)}`, texto: 'Fotos e propostas'},
        'd-compartilhar': null,
      },
    });
    this.marcarSalaAtiva();
    history.replaceState(null, '', `#${predioId}/${salaId}`);
    if (voar) this.mapa.easeTo({center: rotuloDe(f), zoom: Math.max(this.mapa.getZoom(), 19.3), padding: this.margem(), duration: reduzMovimento ? 0 : 900});
  }

  private margem(): MapLibre.PaddingOptions {
    if (largo()) return {top: 80, bottom: 60, left: 420, right: 80};
    const alt = this.ui.get().altura;
    return {top: 80, bottom: ALTURAS[alt === 'alto' ? 'meio' : alt]() + 24, left: 30, right: 70};
  }

  private irParaPredio(id: string): void {
    const p = this.plantas.get(id);
    if (!p) return;
    this.mapa.fitBounds(caixa([anelExterno(p.predio)]), {padding: this.margem(), maxZoom: 19.2, pitch: this.ui.get().tresD ? INCLINACAO : 0, bearing: this.mapa.getBearing(), duration: reduzMovimento ? 0 : 1100});
    this.mapa.once('moveend', () => { if (this.mapa.getZoom() < ZOOM_ENTRA) this.mapa.easeTo({zoom: ZOOM_ENTRA + 0.3, duration: 300}); this.entrar(id); });
  }

  /* Ações dos botões do detalhe. */
  entrarNoSelecionado = (): void => {
    const id = this.selecao?.tipo === 'predio' ? this.selecao.feicao.properties.predio : null;
    if (id) { this.altura('baixo'); this.irParaPredio(id); }
  };

  rotaAteSelecionado = (): void => {
    const sel = this.selecao;
    if (sel?.tipo === 'sala') {
      const p = this.plantas.get(sel.predio)!;
      const f = p.doc.features.find((k) => k.properties.id === sel.id && k.properties.tipo === 'ambiente')!;
      this.abrirRota({tipo: 'sala', predio: sel.predio, id: sel.id, nome: `${f.properties.nome} (${p.nome})`});
    } else if (sel?.tipo === 'predio') this.abrirRota({tipo: 'predio', feicao: sel.feicao, nome: this.nomeDoPredio(sel.feicao)});
    else if (sel?.tipo === 'ponto') this.abrirRota({tipo: 'ponto', lngLat: sel.lngLat, nome: 'Ponto compartilhado'});
  };

  /* ================================================================ busca */

  private montarIndice(): void {
    this.indice = [];
    for (const f of this.campus.features) {
      const p = f.properties;
      if (p.tipo !== 'predio' && p.tipo !== 'quadra') continue;
      const planta: Planta | undefined = p.predio ? this.plantas.get(p.predio) : undefined;
      if (!p.nome && !planta) continue;
      const nome = this.nomeDoPredio(f);
      const alvo: Ponta = {tipo: 'predio', feicao: f, nome};
      this.indice.push({rotulo: nome, extra: planta ? 'Prédio · mapa por dentro' : p.tipo === 'quadra' ? 'Área esportiva' : 'Prédio',
        cor: planta ? 'var(--azul-700)' : '#8a96a6', icone: SVG.predio, peso: planta ? 3 : 1,
        chave: semAcento(`${nome} ${p.nome || ''}`), alvo,
        ir: () => (this.escolhendo ? this.definirPonta(alvo) : this.selecionarPredio(f, true))});
    }
    for (const p of this.plantas.values()) {
      for (const f of p.doc.features) if (f.properties.tipo === 'ambiente' && f.properties.nomeado) this.indice.push({...this.itemSala(p, f), peso: 2});
    }
  }

  private procurar(texto: string, limite = 12): Item[] {
    const termos = semAcento(texto).split(/\s+/).filter((t) => t.length > 1 && !VAZIAS.has(t));
    if (!termos.length) return [];
    const q = semAcento(texto).trim();
    return this.indice.filter((it) => termos.every((t) => it.chave!.includes(t)))
      .map((it) => ({it, s: (semAcento(it.rotulo) === q ? 100 : 0) + (semAcento(it.rotulo).startsWith(q) ? 20 : 0) + (it.peso || 0) * 3 - it.rotulo.length / 20
        - (it.distancia != null ? it.distancia / 200 : 0)}))
      .sort((a, b) => b.s - a.s).slice(0, limite).map((x) => x.it);
  }

  private desenharBusca(): void {
    const {busca, atual} = this.ui.get();
    const escolhendo = this.escolhendo;
    const frase = entenderFrase(busca);
    const extras: Item[] = [];
    if (escolhendo === 'origem') extras.push({rotulo: 'Minha localização', extra: 'Usar o GPS do aparelho', cor: 'var(--azul-500)', icone: SVG.inicio, ir: () => this.usarGps()});
    if (escolhendo) extras.push({rotulo: 'Escolher no mapa', extra: 'Toque no ponto do mapa', cor: '#5f6e80', icone: SVG.pino, ir: () => this.escolherNoMapa()});
    if (frase && !escolhendo) extras.push({rotulo: frase.de ? `De ${frase.de} para ${frase.para}` : `Ir para ${frase.para}`, extra: 'Traçar a rota a pé', cor: 'var(--verde-700)', icone: SVG.reto, ir: () => this.rotaPorFrase(frase)});
    let depois: Nota | undefined;
    if (!busca.trim() && !escolhendo) depois = {classe: 'cp-nota', texto: 'Dica: escreva ou fale "estou na UED e quero ir para a cantina da UAC".'};
    else if (busca.trim() && !this.achados.length && !frase) depois = {classe: 'cp-vazio', texto: 'Nada encontrado. Tente o nome do prédio, da sala ou "banheiro".'};
    this.ui.set({atual, lista: {
      titulo: escolhendo === 'origem' ? 'De onde você sai?' : escolhendo === 'destino' ? 'Para onde você vai?' : busca.trim() ? 'Resultados' : 'Buscar',
      itens: [...extras, ...this.achados], depois, comSelecao: true}});
  }

  focoBusca = (): void => {
    if (this.ui.get().vista !== 'v-lista' || !this.escolhendo) this.mostrarVista('v-lista', {alt: 'alto'});
    else this.altura('alto');
    this.achados = this.procurar(this.ui.get().busca);
    this.desenharBusca();
  };

  digitar = (texto: string): void => {
    this.ui.set({busca: texto, atual: 0});
    this.achados = this.procurar(texto);
    this.desenharBusca();
  };

  teclaBusca = (ev: {key: string; preventDefault(): void}): void => {
    const {lista, atual, busca} = this.ui.get();
    const n = lista.itens.length;
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      this.ui.set({atual: (atual + (ev.key === 'ArrowDown' ? 1 : n - 1)) % Math.max(1, n)});
    } else if (ev.key === 'Enter') {
      ev.preventDefault();
      const frase = entenderFrase(busca);
      if (frase && !this.escolhendo) this.rotaPorFrase(frase);
      else lista.itens[atual]?.ir();
    } else if (ev.key === 'Escape') {
      this.el.busca?.blur();
      this.escolher(null);
      this.sairDaBusca();
      this.voltar();
    }
  };

  limparBusca = (): void => {
    this.el.busca?.focus();
    this.digitar('');
  };

  // Voz: "estou na UED e quero ir para a cantina".
  falar = (): void => {
    const Reconhecer = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Reconhecer) return;
    const r = new Reconhecer();
    r.lang = 'pt-BR';
    this.ui.set({ouvindo: true});
    this.aviso('Fale, por exemplo: "estou na UED e quero ir para a cantina"');
    r.onresult = (ev) => {
      const texto = ev.results[0][0].transcript;
      this.ui.set({busca: texto});
      const frase = entenderFrase(texto);
      if (frase) this.rotaPorFrase(frase);
      else { this.el.busca?.focus(); this.digitar(texto); }
    };
    r.onend = () => this.ui.set({ouvindo: false});
    r.onerror = () => this.aviso('Não consegui ouvir. Tente digitar.');
    r.start();
  };

  private sairDaBusca(): void {
    this.ui.set({busca: ''});
    this.el.busca?.blur();
  }

  voltarDaLista = (): void => {
    const tinha = this.escolhendo;
    this.escolher(null);
    this.sairDaBusca();
    if (tinha) this.mostrarVista('v-rota', {empilhar: false, alt: 'meio'});
    else this.voltar();
  };

  /* ================================================================ rotas */

  private abrirRota(destino: Ponta, origem: Ponta | null = null): void {
    this.sairDaBusca();
    this.limparSelecao();
    const acessivel = this.rotaAtual?.acessivel || false;
    this.rotaAtual = {origem: origem || (this.meuPonto && this.motor.dentroDoCampus(this.meuPonto) ? {tipo: 'ponto', lngLat: this.meuPonto, nome: 'Sua localização'} : null), destino, acessivel};
    this.mostrarVista('v-rota', {alt: 'meio'});
    this.publicarRota();
    if (!this.rotaAtual.origem) this.usarGps(true);
    else this.calcularRota();
  }

  private publicarRota(): void {
    this.ui.set({rota: this.rotaAtual ? {...this.rotaAtual} : null});
  }

  private definirPonta(x: Ponta): void {
    const qual = this.escolhendo || 'destino';
    this.escolher(null);
    this.sairDaBusca();
    this.ui.set({aviso: null});
    if (!this.rotaAtual) this.rotaAtual = {origem: null, destino: null, acessivel: false};
    this.rotaAtual[qual] = x;
    this.historico = this.historico.filter((v) => v !== 'v-lista' && v !== 'v-rota');
    this.mostrarVista('v-rota', {empilhar: false, alt: 'meio'});
    this.publicarRota();
    this.calcularRota();
  }

  escolherPonta = (qual: 'origem' | 'destino'): void => {
    this.escolher(qual);
    this.mostrarVista('v-lista', {alt: 'alto'});
    this.ui.set({busca: ''});
    this.el.busca?.focus();
  };

  private escolherNoMapa(): void {
    this.ui.set({busca: ''});
    this.el.busca?.blur();
    this.altura('baixo');
    this.aviso(this.escolhendo === 'origem' ? 'Toque no mapa onde você está' : 'Toque no mapa para onde quer ir', 0);
  }

  private rotaPorFrase(frase: {de: string | null; para: string}): void {
    const achar = (t: string): Ponta | null => {
      if (/^(aqui|onde estou|minha localiza)/i.test(t)) return this.meuPonto ? {tipo: 'ponto', lngLat: this.meuPonto, nome: 'Sua localização'} : null;
      return this.procurar(t, 1)[0]?.alvo || null;
    };
    const para = achar(frase.para);
    if (!para) { this.aviso(`Não encontrei "${frase.para}".`); return; }
    const de = frase.de ? achar(frase.de) : null;
    if (frase.de && !de) { this.aviso(`Não encontrei "${frase.de}".`); return; }
    this.abrirRota(para, de);
  }

  private calcularRota(): void {
    this.limparDesenhoRota();
    const rota = this.rotaAtual;
    const pedido = ++this.calculo;
    this.ui.set({erroRota: null, calculando: false});
    if (!rota) return;
    rota.resultado = null;
    this.publicarRota();
    const {origem, destino, acessivel} = rota;
    if (!origem || !destino) return;
    this.ui.set({calculando: true});
    this.motor.rota(origem, destino, {acessivel}).then((r) => {
      // Trocou origem, destino ou "sem escadas" enquanto calculava: vale o pedido mais novo.
      if (pedido !== this.calculo || this.rotaAtual !== rota) return;
      this.ui.set({calculando: false});
      if ('erro' in r) { this.ui.set({erroRota: r.erro}); return; }
      rota.resultado = r;
      this.publicarRota();
      this.mostrarResultado(r);
      history.replaceState(null, '', `#rota=${origem.nome === 'Sua localização' ? '' : this.codificar(origem)}|${this.codificar(destino)}${acessivel ? '|a' : ''}`);
    });
  }

  private mostrarResultado(r: Rota): void {
    this.abrirPelaRota(r.predios || []);
    this.desenharRota(true);
    const pts = r.linhas.flatMap((l) => l.geometry.coordinates);
    this.mapa.fitBounds(caixa([pts]), {padding: this.margem(), maxZoom: 19.2, pitch: this.ui.get().tresD ? 45 : 0, bearing: this.mapa.getBearing(), duration: reduzMovimento ? 0 : 900});
  }

  // Passo de troca de andar: tocar abre o prédio já no andar seguinte da rota.
  verPasso = (p: Passo): void => {
    const r = this.rotaAtual?.resultado;
    const predio = p.predio || r?.predioDestino;
    if (p.andar === undefined || !predio) return;
    const andar = p.andar;
    this.irParaPredio(predio);
    this.mapa.once('moveend', () => setTimeout(() => this.trocarAndar(andar), 350));
  };

  private desenharRota(animar = false): void {
    const fonte = this.mapa?.getSource('rota') as MapLibre.GeoJSONSource | undefined;
    if (!fonte) return;
    const r = this.rotaAtual?.resultado;
    const andarAberto = this.dentro ? this.plantas.get(this.dentro)!.andar : 0;
    fonte.setData({type: 'FeatureCollection', features: (r?.linhas || []).map((l) => ({...l,
      // Escada e rampa ligam os andares: aparecem tanto no térreo quanto no andar de cima do prédio.
      properties: {...l.properties, visivel: l.properties.ligacao ? (andarAberto === 0 || this.dentro === l.properties.predio)
        : l.properties.andar === 0 ? andarAberto === 0 : (this.dentro === l.properties.predio && andarAberto === l.properties.andar)}}))});
    this.marcasRota.forEach((m) => m.remove());
    this.marcasRota = [];
    if (!r) return;
    const a = document.createElement('div');
    a.className = 'cp-rota-a';
    const b = document.createElement('div');
    b.className = 'cp-rota-b';
    b.innerHTML = SVG.chegada;
    this.marcasRota.push(new maplibregl.Marker({element: a}).setLngLat(r.linhas[0].geometry.coordinates[0]).addTo(this.mapa));
    this.marcasRota.push(new maplibregl.Marker({element: b, anchor: 'bottom'}).setLngLat(r.linhas.at(-1)!.geometry.coordinates.at(-1)!).addTo(this.mapa));
    if (animar && !reduzMovimento) {
      const t0 = performance.now();
      const passo = (t: number) => {
        const k = Math.min(1, (t - t0) / 1300);
        this.mapa.setPaintProperty('rota', 'line-gradient', gradiente(1 - (1 - k) ** 3));
        if (k < 1) requestAnimationFrame(passo);
      };
      requestAnimationFrame(passo);
    } else this.mapa.setPaintProperty('rota', 'line-gradient', gradiente(1));
  }

  private limparDesenhoRota(): void {
    if (this.mapa?.getSource('campus')) this.abrirPelaRota([]);
    this.marcasRota.forEach((m) => m.remove());
    this.marcasRota = [];
    (this.mapa?.getSource('rota') as MapLibre.GeoJSONSource | undefined)?.setData({type: 'FeatureCollection', features: []});
  }

  private limparRota(): void {
    this.pararNavegacao();
    this.calculo++;
    this.ui.set({calculando: false, erroRota: null});
    if (this.rotaAtual) this.rotaAtual.resultado = null;
    this.publicarRota();
    this.limparDesenhoRota();
  }

  fecharRota = (): void => {
    this.rotaAtual = null;
    this.publicarRota();
    this.inicio();
  };

  trocarPontas = (): void => {
    const r = this.rotaAtual;
    if (!r) return;
    [r.origem, r.destino] = [r.destino, r.origem];
    this.publicarRota();
    this.calcularRota();
  };

  alternarAcessivel = (): void => {
    const r = this.rotaAtual;
    if (!r) return;
    r.acessivel = !r.acessivel;
    this.publicarRota();
    this.calcularRota();
  };

  // Pontas no link: "ued/T-012", "p:lng,lat", "b:osm-r123".
  private codificar(x: Ponta): string {
    if (x.tipo === 'sala') return `${x.predio}/${x.id}`;
    if (x.tipo === 'predio') return `b:${x.feicao.properties.id}`;
    return `p:${x.lngLat.map((v) => v.toFixed(6)).join(',')}`;
  }
  private decodificar(s: string | undefined): Ponta | null {
    if (!s) return null;
    if (s.startsWith('p:')) {
      const [lng, lat] = s.slice(2).split(',').map(Number);
      return Number.isFinite(lng) && Number.isFinite(lat) ? {tipo: 'ponto', lngLat: [lng, lat], nome: 'Ponto compartilhado'} : null;
    }
    if (s.startsWith('b:')) {
      const f = this.campus.features.find((k) => k.properties.id === s.slice(2));
      return f ? {tipo: 'predio', feicao: f, nome: this.nomeDoPredio(f)} : null;
    }
    const [predio, id] = s.split('/');
    const p = this.plantas.get(predio);
    const f = ambienteDe(p, id);
    return p && f ? {tipo: 'sala', predio, id: f.properties.id, nome: `${f.properties.nome} (${p.nome})`} : null;
  }

  /* ---------- navegação: segue o GPS pela rota ---------- */

  iniciarNavegacao = (): void => {
    if (!navigator.geolocation) { this.aviso('Este aparelho não informa a localização.'); return; }
    this.navegando = true;
    this.ui.set({navegando: true});
    this.altura('baixo');
    this.vigiar();
    this.aviso('Siga a linha azul. O mapa acompanha você.');
    if (this.meuPonto) this.mapa.easeTo({center: this.meuPonto, zoom: 19, pitch: this.ui.get().tresD ? 55 : 0, duration: reduzMovimento ? 0 : 800});
  };

  pararNavegacao = (): void => {
    this.navegando = false;
    this.ui.set({navegando: false});
  };

  /* ================================================================ localização */

  private vigiar(quandoAchar?: (p: LngLat | null) => void): void {
    if (quandoAchar) this.esperando.push(quandoAchar);
    if (this.meuPonto && quandoAchar) { this.esperando = []; quandoAchar(this.meuPonto); return; }
    if (this.vigia !== null || !navigator.geolocation) {
      if (!navigator.geolocation) { this.esperando.forEach((f) => f(null)); this.esperando = []; }
      return;
    }
    this.vigia = navigator.geolocation.watchPosition((pos) => {
      const ponto: LngLat = [pos.coords.longitude, pos.coords.latitude];
      this.meuPonto = ponto;
      if (!this.marcaEu) {
        const el = document.createElement('div');
        el.className = 'cp-eu';
        el.setAttribute('aria-label', 'Você está aqui');
        this.marcaEu = new maplibregl.Marker({element: el}).setLngLat(ponto).addTo(this.mapa);
      } else this.marcaEu.setLngLat(ponto);
      this.ui.set({localizado: true});
      const fila = this.esperando;
      this.esperando = [];
      fila.forEach((f) => f(ponto));
      if (this.navegando) {
        this.mapa.easeTo({center: ponto, duration: 600});
        const r = this.rotaAtual?.resultado;
        if (r && metros(ponto, r.linhas.at(-1)!.geometry.coordinates.at(-1)!) < 10) {
          this.pararNavegacao();
          this.aviso(`Você chegou: ${this.rotaAtual?.destino?.nome || ''}`);
        }
      }
    }, () => {
      if (this.vigia !== null) navigator.geolocation.clearWatch(this.vigia);
      this.vigia = null;
      const fila = this.esperando;
      this.esperando = [];
      fila.forEach((f) => f(null));
      this.ui.set({localizado: false});
    }, {enableHighAccuracy: true, maximumAge: 5000, timeout: 15000});
  }

  localizar = (): void => {
    if (!navigator.geolocation) { this.aviso('Este aparelho não informa a localização.'); return; }
    if (!this.meuPonto) this.aviso('Procurando você…', 0);
    this.vigiar((p) => {
      if (!p) { this.aviso('Não deu para pegar a localização. Verifique a permissão do navegador.'); return; }
      this.ui.set({aviso: null});
      if (!this.motor.dentroDoCampus(p)) { this.aviso('Você está fora do campus.'); return; }
      this.mapa.easeTo({center: p, zoom: Math.max(this.mapa.getZoom(), 18), duration: reduzMovimento ? 0 : 800});
    });
  };

  private usarGps(automatico = false): void {
    const continuar = (p: LngLat | null) => {
      this.ui.set({aviso: null});
      if (!p || !this.motor.dentroDoCampus(p)) {
        if (p) this.aviso('Você está fora do campus. Escolha de onde vai sair.');
        else if (!automatico) this.aviso('Não deu para pegar a localização. Escolha de onde vai sair.');
        this.escolher(null);
        this.mostrarVista('v-rota', {empilhar: false, alt: 'meio'});
        this.publicarRota();
        return;
      }
      this.escolher('origem');
      this.definirPonta({tipo: 'ponto', lngLat: p, nome: 'Sua localização'});
    };
    this.sairDaBusca();
    if (!automatico) this.aviso('Procurando você…', 0);
    this.vigiar(continuar);
  }

  /* ---------- compartilhar ---------- */

  private async compartilhar(titulo: string, hash: string): Promise<void> {
    const url = `${location.origin}/#${hash}`;
    try {
      if (navigator.share) { await navigator.share({title: titulo, text: titulo, url}); return; }
      await navigator.clipboard.writeText(url);
      this.aviso('Link copiado. É só colar na conversa.');
    } catch (e) {
      if ((e as Error)?.name !== 'AbortError') this.aviso(url, 10000);
    }
  }

  compartilharLocal = (): void => {
    this.aviso('Procurando você…', 0);
    this.vigiar((p) => {
      this.ui.set({aviso: null});
      if (!p) { this.aviso('Não deu para pegar a localização. Verifique a permissão do navegador.'); return; }
      this.compartilhar('Estou aqui no campus FCTE', `aqui=${p[1].toFixed(6)},${p[0].toFixed(6)}`);
    });
  };

  compartilharSelecao = (): void => {
    const sel = this.selecao;
    if (sel?.tipo === 'sala') {
      const p = this.plantas.get(sel.predio)!;
      const f = p.doc.features.find((k) => k.properties.id === sel.id && k.properties.tipo === 'ambiente')!;
      this.compartilhar(`${f.properties.nome} · ${p.nome}`, `${sel.predio}/${sel.id}`);
    } else if (sel?.tipo === 'predio') {
      this.compartilhar(this.nomeDoPredio(sel.feicao), sel.feicao.properties.predio || `rota=|b:${sel.id}`);
    } else if (sel?.tipo === 'ponto') {
      this.compartilhar('Ponto no campus FCTE', `aqui=${sel.lngLat[1].toFixed(6)},${sel.lngLat[0].toFixed(6)}`);
    }
  };

  compartilharRota = (): void => {
    const r = this.rotaAtual;
    if (!r?.destino) return;
    this.compartilhar(`Rota até ${r.destino.nome}`,
      `rota=${r.origem && r.origem.nome !== 'Sua localização' ? this.codificar(r.origem) : ''}|${this.codificar(r.destino)}${r.acessivel ? '|a' : ''}`);
  };

  /* ================================================================ diversos */

  aviso(texto: string, ms = 4500): void {
    this.ui.set({aviso: texto});
    clearTimeout(this.temporizador);
    if (ms) this.temporizador = setTimeout(() => this.ui.set({aviso: null}), ms);
  }

  visaoGeral = (animar = true): void => {
    if (this.dentro) this.sair(false);
    this.inicio();
    this.mapa.fitBounds(this.caixaInicial(), {padding: largo() ? {top: 60, bottom: 60, left: 420, right: 80} : {top: 70, bottom: ALTURAS.baixo() + 30, left: 16, right: 16},
      bearing: RUMO, pitch: this.ui.get().tresD ? INCLINACAO : 0, duration: animar && !reduzMovimento ? 1200 : 0});
  };

  alternar3D = (): void => {
    const tresD = !this.ui.get().tresD;
    this.ui.set({tresD});
    this.mapa.easeTo({pitch: tresD ? INCLINACAO : 0, duration: reduzMovimento ? 0 : 600});
  };

  private aplicarHash(): boolean {
    const h = decodeURIComponent(location.hash.slice(1));
    if (!h) return false;
    const tresD = this.ui.get().tresD;
    if (h.startsWith('aqui=')) {
      const [lat, lng] = h.slice(5).split(',').map(Number);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
      const el = document.createElement('div');
      el.className = 'cp-rota-b compartilhado';
      el.innerHTML = SVG.pino;
      new maplibregl.Marker({element: el, anchor: 'bottom'}).setLngLat([lng, lat]).addTo(this.mapa);
      this.mapa.jumpTo({center: [lng, lat], zoom: 18.3, bearing: RUMO, pitch: tresD ? INCLINACAO : 0});
      const predio = this.motor.predioEm([lng, lat]);
      this.detalhe({tipo: 'Localização compartilhada', nome: predio ? `Na ${predio.nome}` : 'Neste ponto do campus',
        fatos: [{svg: SVG.pino, texto: 'Enviado por link'}], botoes: {'d-rota': null}});
      this.selecao = {tipo: 'ponto', lngLat: [lng, lat]};
      return true;
    }
    if (h.startsWith('rota=')) {
      const [o, d, a] = h.slice(5).split('|');
      const destino = this.decodificar(d);
      if (!destino) return false;
      this.visaoGeral(false);
      this.rotaAtual = {origem: null, destino: null, acessivel: a === 'a'};
      this.abrirRota(destino, this.decodificar(o));
      return true;
    }
    const [predio, sala] = h.split('/');
    const planta = this.plantas.get(predio);
    if (!planta) return false;
    if (sala) {
      const f = ambienteDe(planta, sala);
      if (f) {
        this.entrar(predio);
        this.selecionarSala(predio, sala);
        this.mapa.jumpTo({center: rotuloDe(f), zoom: 19.3, pitch: tresD ? INCLINACAO : 0, bearing: RUMO, padding: this.margem()});
        this.atualizarSalas();
        return true;
      }
    }
    this.mapa.fitBounds(caixa([anelExterno(planta.predio)]), {padding: this.margem(), bearing: RUMO, pitch: INCLINACAO, duration: 0, maxZoom: 19});
    if (this.mapa.getZoom() < ZOOM_ENTRA) this.mapa.jumpTo({zoom: ZOOM_ENTRA + 0.2});
    this.entrar(predio);
    return true;
  }

  private cliqueNoMapa(ev: MapLibre.MapMouseEvent): void {
    const {mapa, dentro} = this;
    const ponto = ev.lngLat.toArray() as LngLat;
    if (this.escolhendo) {
      const predio = this.motor.predioEm(ponto);
      this.definirPonta({tipo: 'ponto', lngLat: ponto, nome: predio?.nome ? `Ponto na ${predio.nome}` : 'Ponto no mapa'});
      return;
    }
    if (dentro) {
      const detalhe = mapa.queryRenderedFeatures(ev.point, {layers: [`${dentro}-detalhes`, `${dentro}-degraus`]})[0];
      if (detalhe?.properties.ambiente_id) { this.selecionarSala(dentro, detalhe.properties.ambiente_id); return; }
      const trecho = mapa.queryRenderedFeatures(ev.point, {layers: [`${dentro}-rampas`]})[0];
      if (trecho) {
        const p = this.plantas.get(dentro)!;
        const rampa = p.doc.features.find((f) => f.properties.tipo === 'ambiente'
          && f.properties.rampa_id === trecho.properties.rampa_id && f.properties.andar === p.andar);
        if (rampa) { this.selecionarSala(dentro, rampa.properties.id); return; }
      }
      const sala = mapa.queryRenderedFeatures(ev.point, {layers: [`${dentro}-salas`]})[0];
      if (sala) { this.selecionarSala(dentro, sala.properties.id); return; }
    }
    const alvo = mapa.queryRenderedFeatures(ev.point, {layers: ['predios', 'quadra', 'exteriores']})[0];
    if (alvo) {
      const f = alvo.layer.id === 'exteriores'
        ? this.campus.features.find((x) => x.properties.tipo === 'predio' && x.properties.predio === alvo.properties.predio)
        : this.campus.features.find((x) => x.properties.id === alvo.properties.id);
      if (f) { this.selecionarPredio(f); return; }
    }
    const {vista, altura} = this.ui.get();
    if (vista === 'v-detalhe') this.inicio();
    else if (altura !== 'baixo' && vista !== 'v-rota' && !largo()) this.altura('baixo');
  }

  /* ================================================================ início */

  async iniciar(container: HTMLElement): Promise<void> {
    await this.carregar();
    this.altura('baixo');
    const config = this.config;
    const satAttr = config.satellite_attribution || 'Imagem © Esri, Maxar, Earthstar Geographics';
    const [[o, s], [l, n]] = this.caixaCampus();
    const opcoes: MapLibre.MapOptions = {
      container,
      // Com o chão modelado (chao.geojson) o fundo é o cerrado em volta; a foto de
      // satélite só aparece se o modelo não carregar.
      style: this.chao.features.length ? {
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
      bounds: this.caixaInicial(), fitBoundsOptions: {padding: 20},
      bearing: reduzMovimento ? RUMO : 0, pitch: reduzMovimento ? INCLINACAO : 0,
      maxPitch: 70, minZoom: 14, maxZoom: 21,
      maxBounds: [[o - 0.01, s - 0.008], [l + 0.01, n + 0.008]],
      attributionControl: {compact: true}, antialias: true,
      pixelRatio: Math.min(window.devicePixelRatio || 1, 2),
    };
    try { this.mapa = new maplibregl.Map(opcoes); } catch { container.replaceChildren(); this.mapa = new maplibregl.Map({...opcoes, antialias: false}); }
    const mapa = this.mapa;
    mapa.on('error', () => { /* mosaico que falha (offline) não derruba o mapa */ });

    this.montarListaPredios();
    this.montarIndice();
    this.ui.set({pronto: true});

    mapa.on('load', () => {
      this.montarCampus();
      this.montarInteriores();
      instalarRotulosElevados(mapa, {
        id: 'rotulos-elevados', marcadores: () => this.marcasSala,
        altura: (m) => alturaDoRotulo(m.feicao.properties, m.meta,
          this.selecao?.tipo === 'sala' && this.selecao.id === m.sala),
        aoAtualizar: () => evitarSobreposicao(this.marcasSala, this.pesoSala, '.nome'),
      });
      this.montarRota();
      this.montarRotulosPredio();
      if (!this.aplicarHash()) this.visaoGeral(true);
      // Links internos (ex.: "Ver no mapa" do assistente) trocam só o #: abre a sala sem recarregar.
      addEventListener('hashchange', () => { try { this.aplicarHash(); } catch (e) { console.error(e); } });

      let pendente = false;
      mapa.on('move', () => {
        if (pendente) return;
        pendente = true;
        requestAnimationFrame(() => { pendente = false; this.conferirDentro(); });
      });
      mapa.on('zoomend', () => { this.atualizarRotulosPredio(); this.atualizarSalas(); });
      mapa.on('moveend', () => {
        if (this.dentro && !this.marcasSala.length && mapa.getZoom() >= ZOOM_SALAS) this.atualizarSalas();
        requestAnimationFrame(() => { this.sobreposicaoPredios(); this.marcarSalaAtiva(); });
      });
      mapa.on('rotate', () => { if (this.el.bussola) this.el.bussola.style.transform = `rotate(${-mapa.getBearing()}deg)`; });
      mapa.on('click', (ev) => this.cliqueNoMapa(ev));
      for (const camada of ['predios', 'quadra', 'exteriores', ...[...this.plantas.keys()].flatMap((id) => [`${id}-salas`, `${id}-rampas`])]) {
        mapa.on('mouseenter', camada, () => { mapa.getCanvas().style.cursor = 'pointer'; });
        mapa.on('mouseleave', camada, () => { mapa.getCanvas().style.cursor = ''; });
      }
    });

    addEventListener('resize', () => this.altura(this.ui.get().altura));
  }
}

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
