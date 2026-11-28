/* Luz e tempo de verdade no mapa do campus.
   - Sol (e lua, à noite) na posição real para a hora atual: sombreamento dos blocos
     (map.setLight), cor do céu (map.setSky) e tinta do chão por fase do dia.
   - À noite os postes, as luminárias dos pátios e as janelas acendem.
   - Tempo atual e previsão do Open-Meteo (sem chave), renovados a cada 10 min e guardados
     no aparelho; sem rede, fica só a luz do sol. Chuva, garoa, neblina e trovoada viram
     efeito no mapa (partículas num canvas por cima, chão molhado, véu de neblina, relâmpago).
   - Chip com o tempo no topo do mapa abre o painel com agora, próximas horas e 7 dias.
   - Prévia: ?clima=chuva|garoa|neblina|nublado|tempestade|limpo|noite e &hora=HH:MM
     (&vel=60 faz o relógio andar 60x mais rápido).
   Contas puras em sol.js. Chamado por campus.js depois de montar as camadas. */

import {FIGMA_DE, imgFigma} from '../ui/figma-urls.ts';
import {posicaoSol, posicaoLua, ambiente, climaDoCodigo, SIMULACOES, horaHoje, rumoDoVento, misturar} from './sol.ts';
import type {Ambiente, Astro, Tempo} from './sol.ts';
import type {MapLibre} from '../shared/maplibre.ts';
import type {Colecao, Feicao, LngLat} from '../shared/tipos.ts';

// Resposta do Open-Meteo e expressões do MapLibre: formatos abertos.
type Json = any;
interface Guardado {quando: number; json: Json}
type TempoSim = Tempo & {simulado?: boolean};
interface EstadoPainel {
  dados: Guardado | null; amb: Ambiente; tempo: TempoSim | null; sol: Astro; quando: Date; simulado: boolean; reativo: boolean;
  sim: {clima: string | null; hora: Date | null; estacao: string | null}; seca: number;
}
interface AcoesPainel {
  simular?: (nome: string | null, hora: string | null) => void;
  estacao?: (e: string | null | undefined) => void;
  reativo?: (ligado: boolean) => void;
}
export type ControleClima = NonNullable<ReturnType<typeof instalarClima>>;

const LAT = -15.989, LON = -48.044;
const URL_TEMPO = 'https://api.open-meteo.com/v1/forecast?latitude=-15.989&longitude=-48.044'
  + '&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,rain,weather_code,cloud_cover,visibility,wind_speed_10m,wind_direction_10m'
  + '&hourly=temperature_2m,precipitation_probability,weather_code'
  + '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset'
  + '&timezone=America%2FSao_Paulo&forecast_days=7';
const CHAVE = 'fcte-clima-v1';
const RENOVAR_MS = 10 * 60e3;
const VELHO_MS = 3 * 3600e3;          // previsão guardada com mais de 3 h não vira efeito no mapa

// Camadas que escurecem/molham por expressão (as do chão ficam sob um véu único, sem recalcular).
const BLOCOS = ['chao-3d', 'viaduto', 'predios', 'predios-telhado', 'exteriores'];
const COR: Record<string, string> = {'fill-extrusion': 'fill-extrusion-color', fill: 'fill-color', line: 'line-color', background: 'background-color'};
const LAMPADA = '#ffe9b0';
const JANELA = '#ffcf7a';
// Peças que são lâmpadas ou vidro (chao3d.js e scripts/modelos_paisagismo.py).
const ACENDE: Record<string, [Json, string, string]> = {
  'chao-3d': [['all', ['==', ['get', 'tipo'], 'poste'], ['==', ['get', 'cor_hex'], '#e9e6d8']], LAMPADA, 'luzes'],
  exteriores: [['all', ['==', ['get', 'parte'], 'detalhe'], ['in', ['get', 'cor_hex'], ['literal', ['#d9dcd8', '#f6f3e8']]]], LAMPADA, 'luzes'],
};
const VIDROS = ['janela', 'vidro'];

const reduzMovimento = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const lerCache = (): Guardado | null => { try { return JSON.parse(localStorage.getItem(CHAVE) || 'null'); } catch { return null; } };
const gravarCache = (v: Guardado) => { try { localStorage.setItem(CHAVE, JSON.stringify(v)); } catch { /* modo privado */ } };

/* ================================================================ pontos de luz */

function metrosPorGrau(lat: number): [number, number] { return [111320 * Math.cos((lat * Math.PI) / 180), 110574]; }

/** Pontos de luz no chão: postes, abrigos, luminárias dos pátios e vidraças. */
export function pontosDeLuz(chao: Colecao | null | undefined, exteriores: Colecao | null | undefined): Colecao {
  const pts: Feicao[] = [];
  const ponto = (c: LngLat, raio: number, forca: number, cor: string, nucleo = false) => pts.push({type: 'Feature',
    properties: {raio, forca, cor, nucleo}, geometry: {type: 'Point', coordinates: c}});
  for (const f of chao?.features || []) {
    const t = f.properties.tipo, c = f.geometry.coordinates;
    // Poço de luz de um poste de rua: ~8 m de raio, suave (com muitos postes, halos fortes se somavam).
    if (t === 'poste') {
      ponto(c, 8, 0.5, '#ffcf85', true);
      // ~5% dos postes têm lâmpada com defeito e piscam à noite (sempre os mesmos, pela posição).
      const h = Math.abs(Math.sin(c[0] * 91731.7 + c[1] * 47123.3) * 10000) % 1;
      if (h < 0.05) pts.at(-1)!.properties.pisca = true;
    }
    else if (t === 'ponto_onibus') ponto(c, 4, 0.6, '#f4f1ff', true);
    else if (t === 'guarita') ponto(c, 9, 0.6, '#ffe2a8', true);
  }
  // Luminárias dos pátios: várias peças empilhadas por luminária; junta pelo centro (~0,5 m).
  const lampadas = new Map<string, LngLat>();
  for (const f of exteriores?.features || []) {
    const p = f.properties;
    const anel: LngLat[] | undefined = f.geometry.type === 'Polygon' ? f.geometry.coordinates[0] : f.geometry.coordinates?.[0]?.[0];
    if (!anel) continue;
    if (p.parte === 'detalhe' && (p.cor_hex === '#d9dcd8' || p.cor_hex === '#f6f3e8')) {
      const n = anel.length - 1 || 1;
      const c: LngLat = [anel.slice(0, n).reduce((s, q) => s + q[0], 0) / n, anel.slice(0, n).reduce((s, q) => s + q[1], 0) / n];
      const chave = `${Math.round(c[0] * 2e5)}:${Math.round(c[1] * 2e5)}`;
      if (!lampadas.has(chave)) lampadas.set(chave, c);
    } else if (VIDROS.includes(p.parte)) {
      // Luz que sai da vidraça: pontos a cada ~6 m ao longo do contorno.
      const [kx, ky] = metrosPorGrau(anel[0][1]);
      for (let i = 0; i + 1 < anel.length; i++) {
        const [a, b] = [anel[i], anel[i + 1]];
        const m = Math.hypot((b[0] - a[0]) * kx, (b[1] - a[1]) * ky);
        if (m < 2) continue;
        const k = Math.ceil(m / 6);
        for (let j = 0; j < k; j++) {
          const t = (j + 0.5) / k;
          ponto([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t], 5, 0.35, JANELA);
        }
      }
    }
  }
  for (const c of lampadas.values()) ponto(c, 6, 0.75, '#ffe2a8', true);
  return {type: 'FeatureCollection', features: pts};
}

/* ================================================================ cor dos blocos */

const q = (x: number, passo: number) => Number((Math.round(x / passo) * passo).toFixed(3));
// Cor alvo em passos de 8 por canal: a tinta só muda de fato quando a diferença aparece.
const qCor = (hex: string) => '#' + [1, 3, 5].map((i) => Math.min(255, q(parseInt(hex.slice(i, i + 2), 16), 8)).toString(16).padStart(2, '0')).join('');
const mistura = (orig: Json, alvo: string, f: number): Json => {
  if (f <= 0.001) return orig;
  if (typeof orig === 'string') return misturar(orig, alvo, f);
  return ['interpolate', ['linear'], f, 0, ['to-color', orig], 1, alvo];
};

/**
 * Cor de uma camada de blocos (valor original da pintura) sob o ambiente `a`: tinta da noite,
 * do céu fechado ou da chuva; lâmpadas e vidraças acesas à noite. Valores em passos (3% na
 * tinta, 10% nas luzes) para não recalcular as peças a cada minuto.
 */
export function corDosBlocos(id: string, valor: Json, a: Ambiente): Json {
  const forca = q(a.tinta.forca, 0.03), luzes = q(a.luzes, 0.1), janelas = q(a.janelas, 0.1);
  let expr: Json = mistura(valor, qCor(a.tinta.cor), forca);
  const acende = ACENDE[id];
  if (acende && luzes > 0) expr = ['case', acende[0], mistura(valor, acende[1], luzes), expr];
  if (id === 'exteriores' && janelas > 0) {
    expr = ['case', ['in', ['get', 'parte'], ['literal', VIDROS]], mistura(valor, JANELA, janelas), expr];
  }
  return expr;
}

/* ================================================================ tempo (Open-Meteo) */

function tempoDosDados(d: Json): Tempo | null {
  const c = d?.current;
  if (!c) return null;
  return {codigo: c.weather_code, nuvens: c.cloud_cover, vento: c.wind_speed_10m, rumoVento: c.wind_direction_10m,
    visibilidade: c.visibility, chuva: c.precipitation ?? c.rain ?? 0};
}

// Tempo inventado para a prévia (?clima=...).
function tempoSimulado(nome: string): TempoSim | null {
  const codigo = SIMULACOES[nome];
  if (codigo == null) return null;
  const tipo = climaDoCodigo(codigo).tipo;
  return {codigo, nuvens: ({limpo: 0, poucas_nuvens: 20, parcial: 50} as Record<string, number>)[tipo] ?? 100, vento: tipo === 'tempestade' ? 38 : 14,
    rumoVento: 110, visibilidade: tipo === 'neblina' ? 350 : tipo === 'tempestade' ? 5000 : 12000,
    chuva: ({garoa: 0.4, chuva: codigo === 65 ? 9 : 3, pancadas: 6, tempestade: 12} as Record<string, number>)[tipo] || 0, simulado: true};
}

/* ================================================================ instalação */

/**
 * Liga luz, céu, luzes noturnas e tempo no mapa. Chame depois de montar as camadas do campus.
 * Devolve {atualizar, simular(nome, hora), parar}.
 */
/* Tema escuro do app: mapa azul-noite, como o modo noturno do Waze, mesmo de dia.
   Escurece o chão e os blocos e acende janelas e postes de leve; à noite de verdade
   vale o que for mais escuro. */
/* Quanto de seca (0 = chuvas, 1 = auge da seca) no DF: a seca vai de maio a setembro, com o
   capim mais amarelo em julho-agosto; outubro ainda é transição. */
export function secaDoMes(data: Date | number | string): number {
  const m = Number(new Date(data).toLocaleString('en-US', {month: 'numeric', timeZone: 'America/Sao_Paulo'})) - 1;
  return [0, 0, 0, 0.1, 0.45, 0.8, 1, 1, 0.9, 0.5, 0.15, 0][m] ?? 0;
}

export function modoEscuro(a: Ambiente, escuro = document.documentElement.dataset.theme === 'dark'): Ambiente {
  if (!escuro) return a;
  const forca = Math.max(a.tinta.forca, 0.5);
  return {...a, tinta: {cor: a.tinta.forca >= 0.5 ? a.tinta.cor : '#0b1830', forca},
    luzes: Math.max(a.luzes, 0.3), janelas: Math.max(a.janelas, 0.45)};
}

export function instalarClima(mapa: MapLibre.Map, {chao = null, exteriores = null, topo = document.querySelector('.cp-top')}:
  {chao?: Colecao | null; exteriores?: Colecao | null; topo?: Element | null} = {}) {
  const busca = new URLSearchParams(location.search);
  const sim: {clima: string | null; hora: string | null; vel: number; estacao?: string | null} = {clima: busca.get('clima'), hora: busca.get('hora'), vel: Math.max(1, Number(busca.get('vel')) || 1)};
  if (sim.clima === 'desligado') return null;
  const inicioSim = Date.now();
  let horaBase = horaHoje(sim.hora) || (sim.clima === 'noite' ? horaHoje('22:00') : null);
  const agora = () => (horaBase ? new Date(horaBase.getTime() + (Date.now() - inicioSim) * sim.vel)
    : new Date(Date.now() + (sim.vel > 1 ? (Date.now() - inicioSim) * (sim.vel - 1) : 0)));

  let dados = lerCache();                    // {quando, json}
  // Configuração: o mapa reage ao tempo e à hora? Desligado, fica num dia claro fixo (a previsão segue no painel).
  let reativo = (() => { try { return localStorage.getItem('clima-reativo') !== 'nao'; } catch { return true; } })();
  let amb: Ambiente | null = null;
  const aplicado = new Map<string, string>();                // camada -> JSON da última pintura (evita recalcular à toa)
  const originais = new Map<string, {prop: string; valor: Json}>();

  /* ---------- camadas do mapa ---------- */
  const existe = (id: string) => Boolean(mapa.getLayer(id));
  for (const id of BLOCOS) {
    if (!existe(id)) continue;
    const prop = COR[mapa.getLayer(id)!.type];
    const valor = mapa.getPaintProperty(id, prop);
    if (valor == null || JSON.stringify(valor).includes('"zoom"')) continue;
    originais.set(id, {prop, valor});
  }
  // Véu único sobre o chão (fundo, satélite, gramado, vias, calçadas): escurece sem recalcular os dados.
  const acima = ['chao-3d', 'predios', 'exteriores'].find(existe);
  mapa.addLayer({id: 'clima-veu', type: 'background',
    paint: {'background-color': '#0a1222', 'background-opacity': 0,
      'background-color-transition': {duration: 1200}, 'background-opacity-transition': {duration: 1200}} as Json}, acima);
  mapa.addSource('clima-luzes', {type: 'geojson', data: pontosDeLuz(chao, exteriores) as GeoJSON.FeatureCollection});
  // Raio em metros no chão: px por metro dobra a cada nível de zoom.
  const pxm = (z: number) => (512 * 2 ** z) / (40075016 * Math.cos((LAT * Math.PI) / 180));
  const raio = (k: number, minimo: number): Json => ['interpolate', ['exponential', 2], ['zoom'],
    14, ['max', minimo, ['*', ['get', 'raio'], k * pxm(14)]], 22, ['max', minimo, ['*', ['get', 'raio'], k * pxm(22)]]];
  const semPisca: Json = ['!=', ['get', 'pisca'], true];
  mapa.addLayer({id: 'clima-luzes', type: 'circle', source: 'clima-luzes', minzoom: 15, filter: semPisca,
    paint: {'circle-color': ['get', 'cor'], 'circle-radius': raio(1, 2), 'circle-blur': 1,
      'circle-opacity': 0, 'circle-pitch-alignment': 'map', 'circle-pitch-scale': 'map',
      'circle-opacity-transition': {duration: 1500}} as Json}, acima);
  // Postes que piscam: as mesmas luzes, em camadas próprias sem transição (o pisca é seco).
  mapa.addLayer({id: 'clima-pisca', type: 'circle', source: 'clima-luzes', minzoom: 15, filter: ['==', ['get', 'pisca'], true],
    paint: {'circle-color': ['get', 'cor'], 'circle-radius': raio(1, 2), 'circle-blur': 1, 'circle-opacity': 0,
      'circle-pitch-alignment': 'map', 'circle-pitch-scale': 'map', 'circle-opacity-transition': {duration: 0}} as Json}, acima);
  mapa.addLayer({id: 'clima-lampadas', type: 'circle', source: 'clima-luzes', minzoom: 16, filter: ['all', ['==', ['get', 'nucleo'], true], semPisca],
    paint: {'circle-color': '#fff6dc', 'circle-radius': raio(0.06, 1.2), 'circle-blur': 0.6,
      'circle-opacity': 0, 'circle-pitch-alignment': 'map', 'circle-pitch-scale': 'map',
      'circle-opacity-transition': {duration: 1500}} as Json}, acima);

  // Estação do DF: na seca (jun-set) o capim e os gramados amarelam (cor de palha do cerrado).
  const VERDES: Record<string, string> = {'#a4b47e': '#c9b47c', '#94ad6c': '#b7a874'};
  const chaoOriginal: Record<string, {prop: string; valor: Json}> = {};
  for (const [id, prop] of [['chao', 'fill-color'], ['fundo', 'background-color'], ['chao-canteiro', mapa.getLayer('chao-canteiro')?.type === 'fill' ? 'fill-color' : 'fill-extrusion-color']]) {
    if (existe(id)) chaoOriginal[id] = {prop, valor: mapa.getPaintProperty(id, prop)};
  }
  function pintarEstacao(seca: number): void {
    for (const [id, {prop, valor}] of Object.entries(chaoOriginal)) {
      let json = JSON.stringify(valor);
      for (const [verde, palha] of Object.entries(VERDES)) json = json.split(verde).join(misturar(verde, palha, q(seca, 0.05)));
      pintar(id, prop, JSON.parse(json));
    }
  }

  const pintar = (id: string, prop: string, valor: Json) => {
    const chave = JSON.stringify(valor);
    if (aplicado.get(`${id}|${prop}`) === chave) return;
    aplicado.set(`${id}|${prop}`, chave);
    try { mapa.setPaintProperty(id, prop, valor); } catch (e) { console.warn('clima:', id, e); }
  };
  function pintarMapa(a: Ambiente): void {
    try { mapa.setLight(a.luz as MapLibre.LightSpecification); } catch { /* estilo ainda trocando */ }
    try { mapa.setSky(a.ceu as MapLibre.SkySpecification); } catch { /* versão sem céu */ }
    pintar('clima-veu', 'background-color', a.tinta.cor);
    pintar('clima-veu', 'background-opacity', q(a.tinta.forca, 0.01));
    pintar('clima-luzes', 'circle-opacity', ['*', ['get', 'forca'], q(a.luzes * 0.6, 0.05)]);
    pintar('clima-lampadas', 'circle-opacity', q(a.luzes * 0.85, 0.05));
    luzAgora = q(a.luzes * 0.6, 0.05) * 0.5;
    for (const [id, {prop, valor}] of originais) pintar(id, prop, corDosBlocos(id, valor, a));
  }

  /* ---------- efeitos sobre o mapa: chuva, neblina, relâmpago ---------- */
  const tela = document.createElement('canvas');
  tela.className = 'cl-chuva';
  tela.hidden = true;
  tela.setAttribute('aria-hidden', 'true');
  const veuNeblina = document.createElement('div');
  veuNeblina.className = 'cl-neblina';
  veuNeblina.setAttribute('aria-hidden', 'true');
  const clarao = document.createElement('div');
  clarao.className = 'cl-clarao';
  clarao.setAttribute('aria-hidden', 'true');
  const mapaEl = mapa.getContainer();
  mapaEl.after(tela, veuNeblina, clarao);

  const chuva = criarChuva(tela, mapa);
  let timerRaio: ReturnType<typeof setTimeout> | undefined;
  function agendarRaio() {
    clearTimeout(timerRaio);
    if (!amb?.raios || reduzMovimento || document.hidden) return;
    timerRaio = setTimeout(() => {
      clarao.classList.remove('cl-clarao--ativo');
      void clarao.offsetWidth;            // reinicia a animação
      clarao.classList.add('cl-clarao--ativo');
      try {
        const luz = amb!.luz as MapLibre.LightSpecification;
        mapa.setLight({...luz, color: '#eef2ff', intensity: 0.75});
        setTimeout(() => { try { mapa.setLight(luz); } catch { /* ok */ } }, 180);
      } catch { /* ok */ }
      agendarRaio();
    }, 5000 + Math.random() * 14000);
  }

  let comEfeitos = (() => { try { return localStorage.getItem('clima-efeitos') !== 'nao'; } catch { return true; } })();
  let comPisca = (() => { try { return localStorage.getItem('clima-pisca') !== 'nao'; } catch { return true; } })();
  function efeitos(a: Ambiente): void {
    if (!comEfeitos) a = {...a, neblina: 0, chuva: 0, raios: false};
    const pitch = mapa.getPitch();
    const nevoa = a.neblina * (0.45 + 0.45 * Math.min(1, pitch / 60));
    veuNeblina.style.setProperty('--cl-neblina', a.ceu['fog-color']);
    veuNeblina.style.opacity = nevoa.toFixed(3);
    chuva.definir({intensidade: a.chuva, vento: a.vento, noite: a.noite});
    agendarRaio();
  }

  /* ---------- postes piscando (campus vivo) ---------- */
  let luzAgora = 0, timerPisca: ReturnType<typeof setTimeout> | undefined;
  function piscar() {
    clearTimeout(timerPisca);
    if (!luzAgora || reduzMovimento || document.hidden || !comPisca) {
      try { mapa.setPaintProperty('clima-pisca', 'circle-opacity', luzAgora); } catch { /* ok */ }
      timerPisca = setTimeout(piscar, 5000);
      return;
    }
    // Rajada curta e irregular (lâmpada falhando) e depois acesa por uns segundos.
    const passos: [number, number][] = Array.from({length: 3 + Math.floor(Math.random() * 6)}, () => [Math.random() < 0.55 ? 0.08 : 1, 60 + Math.random() * 180]);
    let i = 0;
    const um = () => {
      if (i >= passos.length) {
        try { mapa.setPaintProperty('clima-pisca', 'circle-opacity', luzAgora); } catch { /* ok */ }
        timerPisca = setTimeout(piscar, 2500 + Math.random() * 9000);
        return;
      }
      const [k, ms] = passos[i++];
      try { mapa.setPaintProperty('clima-pisca', 'circle-opacity', luzAgora * k); } catch { /* ok */ }
      timerPisca = setTimeout(um, ms);
    };
    um();
  }

  /* ---------- chip e painel ---------- */
  const ui = criarPainel(topo ?? null, {
    simular: (nome, hora) => controle.simular(nome, hora),
    estacao: (e) => { sim.estacao = e || null; atualizar(); },
    reativo: (ligado) => { reativo = ligado; try { localStorage.setItem('clima-reativo', ligado ? 'sim' : 'nao'); } catch { /* ok */ } atualizar(); },
  });

  /* ---------- ciclo ---------- */
  function atualizar() {
    const quando = agora();
    const sol = posicaoSol(quando, LAT, LON);
    const lua = posicaoLua(quando, LAT, LON);
    const fresco = Boolean(dados && Date.now() - dados.quando < VELHO_MS);
    const simulado = sim.clima && sim.clima !== 'noite' ? tempoSimulado(sim.clima) : null;
    const tempo: TempoSim | null = simulado || (fresco ? tempoDosDados(dados!.json) : null);
    if (reativo || simulado || horaBase) amb = modoEscuro(ambiente({sol, lua, tempo}));
    else {
      // Sem reação: meio-dia de céu limpo (a hora e o tempo reais ficam só no painel).
      const meioDia = new Date(quando); meioDia.setUTCHours(15, 0, 0, 0);
      amb = modoEscuro(ambiente({sol: posicaoSol(meioDia, LAT, LON), lua, tempo: null}));
    }
    pintarMapa(amb);
    efeitos(amb);
    const seca = sim.estacao === 'seca' ? 1 : sim.estacao === 'chuva' ? 0 : (reativo || simulado || horaBase ? secaDoMes(quando) : 0);
    pintarEstacao(seca);
    ui.mostrar({dados, amb, tempo, sol, quando, simulado: Boolean(simulado || horaBase || sim.vel > 1 || sim.estacao), reativo,
      sim: {clima: sim.clima, hora: horaBase, estacao: sim.estacao || null}, seca});
    document.documentElement.dataset.clima = `${amb.fase} ${amb.clima.tipo}`;
  }

  async function buscar() {
    if (sim.clima && sim.clima !== 'noite' && dados) return;
    if (dados && Date.now() - dados.quando < RENOVAR_MS - 5000) return;
    if (navigator.onLine === false) return;
    try {
      const resposta = await fetch(URL_TEMPO, {cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer'});
      if (!resposta.ok) throw new Error(`HTTP ${resposta.status}`);
      const json = await resposta.json();
      if (!json?.current) throw new Error('resposta sem tempo atual');
      dados = {quando: Date.now(), json};
      gravarCache(dados);
      ui.erro(null);
    } catch (e) {
      ui.erro(dados ? 'Sem conexão: mostrando a última previsão salva.' : 'Previsão indisponível agora.');
      console.info('clima: previsão indisponível', (e as Error)?.message || e);
    }
    atualizar();
  }

  atualizar();
  buscar();
  piscar();
  // Tema escuro do app (tema.js): o mapa entra no modo noturno do Waze na hora.
  addEventListener('tema', () => atualizar());
  const relogio = setInterval(atualizar, sim.vel > 1 ? 1000 : 60e3);
  const renovar = setInterval(buscar, RENOVAR_MS);
  const aoVisivel = () => { if (!document.hidden) { buscar(); atualizar(); } else clearTimeout(timerRaio); };
  document.addEventListener('visibilitychange', aoVisivel);
  addEventListener('online', buscar);
  mapa.on('pitchend', () => amb && efeitos(amb));

  const controle = {
    atualizar,
    simular(nome: string | null = null, hora: string | null = null) {
      sim.clima = nome || null; horaBase = horaHoje(hora) || (nome === 'noite' ? horaHoje('22:00') : null);
      buscar(); atualizar();
    },
    parar() {
      clearInterval(relogio); clearInterval(renovar); clearTimeout(timerRaio); clearTimeout(timerPisca); chuva.parar();
      document.removeEventListener('visibilitychange', aoVisivel);
    },
    get ambiente() { return amb; },
    // Configurações (painel de configurações do app).
    get reativo() { return reativo; },
    definirReativo(ligado: boolean) { reativo = Boolean(ligado); try { localStorage.setItem('clima-reativo', reativo ? 'sim' : 'nao'); } catch { /* ok */ } atualizar(); },
    get efeitos() { return comEfeitos; },
    definirEfeitos(ligado: boolean) { comEfeitos = Boolean(ligado); try { localStorage.setItem('clima-efeitos', comEfeitos ? 'sim' : 'nao'); } catch { /* ok */ } atualizar(); },
    get pisca() { return comPisca; },
    definirPisca(ligado: boolean) { comPisca = Boolean(ligado); try { localStorage.setItem('clima-pisca', comPisca ? 'sim' : 'nao'); } catch { /* ok */ } piscar(); },
    definirEstacao(e: string | null) { sim.estacao = e || null; atualizar(); },
    get simulacao() { return {clima: sim.clima, hora: horaBase, estacao: sim.estacao || null}; },
  };
  return controle;
}

/* ================================================================ chuva (canvas) */

interface Gota {x: number; y: number; v: number; c: number}
interface Respingo {x: number; y: number; r: number; vida: number}
interface EstadoChuva {intensidade: number; vento: {kmh: number; rumo: number}; noite: number}

function criarChuva(tela: HTMLCanvasElement, mapa: MapLibre.Map) {
  const ctx = tela.getContext('2d')!;
  let gotas: Gota[] = [], respingos: Respingo[] = [], quadro: number | null = null, ultimo = 0;
  let estado: EstadoChuva = {intensidade: 0, vento: {kmh: 0, rumo: 0}, noite: 0};
  let largura = 0, alturaTela = 0, escala = 1;

  function medir() {
    escala = Math.min(window.devicePixelRatio || 1, 1.5);
    largura = tela.clientWidth; alturaTela = tela.clientHeight;
    tela.width = Math.round(largura * escala); tela.height = Math.round(alturaTela * escala);
    ctx.setTransform(escala, 0, 0, escala, 0, 0);
  }

  function quantas() {
    const area = largura * alturaTela;
    const teto = largura < 700 ? 260 : 650;   // celular: menos partículas
    return Math.round(Math.min(teto, (area / 2200) * (0.25 + estado.intensidade)) * (estado.intensidade > 0 ? 1 : 0));
  }

  const nova = (y: number | null = null): Gota => ({x: Math.random() * (largura + 200) - 100, y: y ?? Math.random() * alturaTela,
    v: 0.75 + Math.random() * 0.5, c: 0.6 + Math.random() * 0.8});

  // Inclinação na tela: o vento sopra PARA rumo+180°, girado pelo rumo do mapa.
  function inclinacao() {
    const para = ((estado.vento.rumo + 180 - mapa.getBearing()) * Math.PI) / 180;
    return Math.sin(para) * Math.min(0.7, estado.vento.kmh / 45);
  }

  function desenhar(dt: number): void {
    ctx.clearRect(0, 0, largura, alturaTela);
    const garoa = estado.intensidade < 0.4;
    const vel = (garoa ? 520 : 1050) * (dt / 1000);
    const comp = garoa ? 9 : 17 + estado.intensidade * 10;
    const incl = inclinacao();
    const alfa = (garoa ? 0.32 : 0.38) - estado.noite * 0.12;
    ctx.strokeStyle = `rgba(${estado.noite > 0.5 ? '170,185,210' : '215,225,238'},${alfa.toFixed(2)})`;
    ctx.lineWidth = garoa ? 1 : 1.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (const g of gotas) {
      const dy = comp * g.c, dx = dy * incl;
      ctx.moveTo(g.x, g.y); ctx.lineTo(g.x + dx, g.y + dy);
      if (dt) {
        g.y += vel * g.v; g.x += vel * g.v * incl;
        if (g.y > alturaTela) {
          if (!garoa && respingos.length < 60 && Math.random() < 0.35) respingos.push({x: g.x, y: alturaTela * (0.35 + Math.random() * 0.65), r: 0, vida: 1});
          Object.assign(g, nova(-dy - Math.random() * 40));
        }
      }
    }
    ctx.stroke();
    // Respingos: anéis pequenos que somem rápido.
    if (respingos.length) {
      ctx.lineWidth = 1;
      ctx.strokeStyle = `rgba(220,230,240,${(0.25 - estado.noite * 0.1).toFixed(2)})`;
      ctx.beginPath();
      for (const r of respingos) { r.r += dt * 0.012; r.vida -= dt / 380; ctx.moveTo(r.x + r.r, r.y); ctx.ellipse(r.x, r.y, r.r, r.r * 0.4, 0, 0, Math.PI * 2); }
      ctx.stroke();
      respingos = respingos.filter((r) => r.vida > 0);
    }
  }

  function passo(t: number): void {
    const dt = Math.min(50, ultimo ? t - ultimo : 16);
    ultimo = t;
    desenhar(dt);
    quadro = requestAnimationFrame(passo);
  }

  function parar() { if (quadro) cancelAnimationFrame(quadro); quadro = null; ultimo = 0; }

  function reiniciar() {
    parar();
    const ativo = estado.intensidade > 0;
    tela.hidden = !ativo;
    if (!ativo) { gotas = []; respingos = []; return; }
    if (document.hidden || document.body.hasAttribute('data-mapa-encoberto')) return;
    medir();
    const n = quantas();
    while (gotas.length < n) gotas.push(nova());
    gotas.length = n;
    if (reduzMovimento) desenhar(0);           // chuva parada: só o desenho das gotas
    else quadro = requestAnimationFrame(passo);
  }

  addEventListener('resize', () => estado.intensidade > 0 && reiniciar());
  document.addEventListener('visibilitychange', () => (document.hidden ? parar() : reiniciar()));
  addEventListener('mapa-visibilidade', reiniciar);
  mapa.on('rotateend', () => reduzMovimento && estado.intensidade > 0 && desenhar(0));

  return {
    definir(novo: EstadoChuva) {
      const mudou = Math.abs(novo.intensidade - estado.intensidade) > 0.01 || (novo.intensidade > 0) !== (estado.intensidade > 0);
      estado = novo;
      if (mudou || (novo.intensidade > 0 && !quadro && !reduzMovimento)) reiniciar();
    },
    parar,
  };
}

/* ================================================================ chip e painel */

const ICONES: Record<string, string> = {
  sol: '<svg viewBox="0 0 24 24" fill="none" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4.2" fill="#f5b82e" stroke="#e39b12"/><path stroke="#e39b12" d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/></svg>',
  lua: '<svg viewBox="0 0 24 24"><path d="M19.5 14.5A8 8 0 019.5 4.5a8 8 0 1010 10z" fill="#c9d4ec" stroke="#8c9cc2" stroke-width="1.6" stroke-linejoin="round"/></svg>',
  'sol-nuvem': '<svg viewBox="0 0 24 24" stroke-linecap="round"><circle cx="9" cy="9" r="3.6" fill="#f5b82e" stroke="#e39b12" stroke-width="1.6"/><path stroke="#e39b12" stroke-width="1.8" d="M9 2.2v1.6M2.2 9h1.6M4.2 4.2l1.1 1.1M13.8 4.2l-1.1 1.1"/><path d="M8 20h9.5a3.5 3.5 0 00.4-7 5 5 0 00-9.6 1.2A3 3 0 008 20z" fill="#f4f6f9" stroke="#8b98a8" stroke-width="1.6" stroke-linejoin="round"/></svg>',
  'lua-nuvem': '<svg viewBox="0 0 24 24"><path d="M14 9.5A6 6 0 016.5 2.6 6 6 0 1014 9.5z" fill="#c9d4ec" stroke="#8c9cc2" stroke-width="1.4" stroke-linejoin="round"/><path d="M8 20h9.5a3.5 3.5 0 00.4-7 5 5 0 00-9.6 1.2A3 3 0 008 20z" fill="#e8ecf2" stroke="#7d8a9c" stroke-width="1.6" stroke-linejoin="round"/></svg>',
  nuvem: '<svg viewBox="0 0 24 24"><path d="M6.5 19h11a4 4 0 00.5-8 6 6 0 00-11.4 1.6A3.3 3.3 0 006.5 19z" fill="#e4e8ee" stroke="#7d8a9c" stroke-width="1.7" stroke-linejoin="round"/></svg>',
  neblina: '<svg viewBox="0 0 24 24" fill="none" stroke="#8592a3" stroke-width="2" stroke-linecap="round"><path d="M6.5 12.5h11a3.5 3.5 0 00-1.2-6.8A5.5 5.5 0 006 7.5" stroke-width="1.7"/><path d="M3.5 15.5h17M5.5 18.5h13M7.5 21.5h9"/></svg>',
  chuva: '<svg viewBox="0 0 24 24" stroke-linecap="round"><path d="M6.5 14.5h11a4 4 0 00.5-8 6 6 0 00-11.4 1.6 3.3 3.3 0 00-.1 6.4z" fill="#dfe4eb" stroke="#6f7d90" stroke-width="1.7" stroke-linejoin="round"/><path stroke="#2f7fd1" stroke-width="2" d="M8 17.5l-1 2.5M12.5 17.5l-1 2.5M17 17.5l-1 2.5"/></svg>',
  raio: '<svg viewBox="0 0 24 24" stroke-linejoin="round"><path d="M6.5 14h11a4 4 0 00.5-8 6 6 0 00-11.4 1.6A3.3 3.3 0 006.5 14z" fill="#b9c2ce" stroke="#5d6b7d" stroke-width="1.7"/><path d="M12.5 12.5l-3 5h3l-1.5 4.5 4.5-6h-3l1.5-3.5z" fill="#f5b82e" stroke="#c98a0b" stroke-width="1"/></svg>',
  neve: '<svg viewBox="0 0 24 24" fill="none" stroke="#6f8fb3" stroke-width="1.8" stroke-linecap="round"><path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9"/></svg>',
};
// Ícones do Figma (Clima); o desenho antigo só se faltar algum.
const ICONE = (nome: string) => imgFigma(FIGMA_DE[nome] || 'clima/nuvem', 30) || ICONES[nome] || ICONES.nuvem;

const graus = (t: number | null | undefined) => (t == null || Number.isNaN(t) ? '–' : `${Math.round(t)}°`);
const hhmm = (iso: string | null | undefined) => (iso || '').slice(11, 16);
const DIAS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
function diaSemana(iso: string, i: number): string {
  if (i === 0) return 'Hoje';
  if (i === 1) return 'Amanhã';
  const [a, m, d] = iso.split('-').map(Number);
  return DIAS[new Date(Date.UTC(a, m - 1, d)).getUTCDay()];
}
function el(tag: string, cls?: string | null, html?: string | null): HTMLElement {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (html != null) e.innerHTML = html;
  return e;
}
const ESCAPES: Record<string, string> = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'};
const escapar = (t: unknown) => String(t).replace(/[&<>"]/g, (c) => ESCAPES[c]);

const hhmmDe = (h: number) => `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;

function criarPainel(topo: Element | null, acoes: AcoesPainel = {}) {
  const chip = el('button', 'cl-chip') as HTMLButtonElement;
  chip.type = 'button';
  chip.id = 'clima-chip';
  chip.setAttribute('aria-expanded', 'false');
  chip.setAttribute('aria-controls', 'clima-painel');
  chip.setAttribute('aria-haspopup', 'dialog');
  chip.innerHTML = '<span class="cl-chip-ico" aria-hidden="true"></span><strong class="cl-chip-temp"></strong><span class="cl-chip-txt"></span>';
  const painel = el('section', 'cl-painel');
  painel.id = 'clima-painel';
  painel.hidden = true;
  painel.setAttribute('role', 'dialog');
  painel.setAttribute('aria-labelledby', 'clima-titulo');
  (topo || document.body).append(chip);
  document.body.append(painel);
  let erro: string | null = null, ultimo: EstadoPainel | null = null;

  const abrir = (sim: boolean) => {
    painel.hidden = !sim;
    chip.setAttribute('aria-expanded', String(sim));
    if (sim) { render(); painel.querySelector<HTMLElement>('.cl-fechar')?.focus(); }
  };
  chip.addEventListener('click', () => abrir(Boolean(painel.hidden)));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !painel.hidden) { abrir(false); chip.focus(); } });
  document.addEventListener('pointerdown', (e) => {
    if (!painel.hidden && !painel.contains(e.target as Node) && !chip.contains(e.target as Node)) abrir(false);
  });

  function render() {
    if (!ultimo) return;
    const {dados, amb, tempo, simulado} = ultimo;
    const d = dados?.json;
    const c = d?.current;
    const real = c && !tempo?.simulado;
    const clima = amb.clima;
    const partes: string[] = [];
    partes.push(`<header class="cl-head">
      <h2 id="clima-titulo" class="cl-titulo">Tempo no campus</h2>
      <button class="cl-fechar" type="button" aria-label="Fechar o tempo"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
    </header>`);
    const temp = real ? graus(c.temperature_2m) : '';
    partes.push(`<div class="cl-agora">
      <span class="cl-agora-ico" aria-hidden="true">${ICONE(clima.icone)}</span>
      <div><strong class="cl-agora-temp">${temp || escapar(clima.rotulo)}</strong>
      ${temp ? `<span class="cl-agora-txt">${escapar(clima.rotulo)}</span>` : ''}
      ${real ? `<small>Sensação de ${graus(c.apparent_temperature)}</small>` : ''}</div>
    </div>`);
    if (simulado) partes.push('<p class="cl-aviso">Simulação ligada: o mapa mostra outra hora ou outro tempo, não o agora.</p>');
    if (erro) partes.push(`<p class="cl-aviso">${escapar(erro)}</p>`);
    if (c) {
      const vento = `${Math.round(c.wind_speed_10m)} km/h ${rumoDoVento(c.wind_direction_10m)}`;
      partes.push(`<dl class="cl-fatos">
        <div><dt>Umidade</dt><dd>${Math.round(c.relative_humidity_2m)}%</dd></div>
        <div><dt>Vento</dt><dd>${vento}</dd></div>
        <div><dt>Chuva agora</dt><dd>${String(Math.round((c.precipitation || 0) * 10) / 10).replace('.', ',')} mm</dd></div>
        <div><dt>Nuvens</dt><dd>${Math.round(c.cloud_cover)}%</dd></div>
      </dl>`);
      // Próximas 24 horas a partir da hora atual.
      const h = d.hourly;
      const inicio = Math.max(0, h.time.findIndex((t: string) => t >= c.time.slice(0, 13)));
      const horas = h.time.slice(inicio, inicio + 24).map((t: string, i: number) => {
        const k = inicio + i;
        const hora = Number(t.slice(11, 13));
        const ic = climaDoCodigo(h.weather_code[k], hora >= 6 && hora < 18);
        const prob = h.precipitation_probability?.[k];
        return `<li><span class="cl-h">${i === 0 ? 'Agora' : `${hora}h`}</span><span class="cl-ico" role="img" aria-label="${escapar(ic.rotulo)}">${ICONE(ic.icone)}</span>
          <strong>${graus(h.temperature_2m[k])}</strong><small class="cl-prob">${prob ? `${prob}%` : ''}</small></li>`;
      }).join('');
      partes.push(`<h3 class="cl-sub">Próximas horas</h3><ol class="cl-horas" aria-label="Previsão por hora">${horas}</ol>`);
      const dd = d.daily;
      const dias = dd.time.map((t: string, i: number) => {
        const ic = climaDoCodigo(dd.weather_code[i]);
        return `<li><span class="cl-dia">${diaSemana(t, i)}</span>
          <span class="cl-ico" role="img" aria-label="${escapar(ic.rotulo)}">${ICONE(ic.icone)}</span>
          <small class="cl-prob">${dd.precipitation_probability_max?.[i] ? `${dd.precipitation_probability_max[i]}%` : ''}</small>
          <span class="cl-temps"><span class="cl-min">${graus(dd.temperature_2m_min[i])}</span> <strong>${graus(dd.temperature_2m_max[i])}</strong></span>
          <small class="cl-solar" aria-label="Nascer do sol ${hhmm(dd.sunrise[i])}, pôr do sol ${hhmm(dd.sunset[i])}">↑${hhmm(dd.sunrise[i])} ↓${hhmm(dd.sunset[i])}</small></li>`;
      }).join('');
      partes.push(`<h3 class="cl-sub">Próximos 7 dias</h3><ol class="cl-dias" aria-label="Previsão para 7 dias">${dias}</ol>`);
      const quando = new Date(dados!.quando).toLocaleTimeString('pt-BR', {hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo'});
      partes.push(`<p class="cl-fonte">Atualizado às ${quando} · Dados <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo</a> (CC BY 4.0)</p>`);
    } else if (!erro) {
      partes.push('<p class="cl-aviso">Buscando a previsão…</p>');
    }
    // Simulação (para mostrar como o campus reage) e a chave de reação ao tempo.
    const simHora = ultimo.sim?.hora;
    const atual = ultimo;
    const horaAtual = simHora ? simHora.getHours() + simHora.getMinutes() / 60
      : Number(new Date().toLocaleString('en-US', {hour: 'numeric', hour12: false, timeZone: 'America/Sao_Paulo'})) % 24;
    const opcoes = [['', 'Real'], ['limpo', 'Limpo'], ['nublado', 'Nublado'], ['chuva', 'Chuva'], ['tempestade', 'Tempestade'], ['neblina', 'Neblina'], ['garoa', 'Garoa']];
    partes.push(`<h3 class="cl-sub">Ver o campus em outra hora e tempo</h3>
      <div class="cl-sim">
        <label class="cl-sim-hora"><span>Hora: <strong id="cl-sim-hora-txt">${hhmmDe(horaAtual)}</strong></span>
          <input id="cl-sim-hora" type="range" min="0" max="23.75" step="0.25" value="${horaAtual.toFixed(2)}" aria-label="Hora simulada"></label>
        <div class="cl-sim-clima" role="group" aria-label="Tempo simulado">${opcoes.map(([v, r]) =>
          `<button type="button" data-clima="${v}" aria-pressed="${String((atual.sim?.clima || '') === v)}">${r}</button>`).join('')}</div>
        <div class="cl-sim-clima cl-sim-estacao" role="group" aria-label="Estação">${[['', 'Estação real'], ['chuva', 'Chuvas (verde)'], ['seca', 'Seca (capim amarelo)']].map(([v, r]) =>
          `<button type="button" data-estacao="${v}" aria-pressed="${String((atual.sim?.estacao || '') === v)}">${r}</button>`).join('')}</div>
        <button type="button" class="cl-sim-voltar" ${simulado ? '' : 'hidden'}>Voltar ao agora</button>
      </div>
      <label class="cl-chave"><input id="cl-reativo" type="checkbox" ${atual.reativo ? 'checked' : ''}>
        <span><strong>O mapa reage ao tempo e à hora</strong><small>Luz do sol, noite com postes acesos, chuva e neblina reais</small></span></label>`);
    painel.innerHTML = partes.join('');
    painel.querySelector('.cl-fechar')!.addEventListener('click', () => { abrir(false); chip.focus(); });
    const faixa = painel.querySelector<HTMLInputElement>('#cl-sim-hora')!;
    const climaSim = () => painel.querySelector<HTMLElement>('.cl-sim-clima:not(.cl-sim-estacao) [aria-pressed=true]')?.dataset.clima || null;
    faixa?.addEventListener('input', () => { painel.querySelector('#cl-sim-hora-txt')!.textContent = hhmmDe(Number(faixa.value)); });
    faixa?.addEventListener('change', () => acoes.simular?.(climaSim(), hhmmDe(Number(faixa.value))));
    painel.querySelectorAll<HTMLElement>('.cl-sim-estacao button').forEach((b) => b.addEventListener('click', () => acoes.estacao?.(b.dataset.estacao)));
    painel.querySelectorAll<HTMLElement>('.cl-sim-clima:not(.cl-sim-estacao) button').forEach((b) => b.addEventListener('click', () => {
      acoes.simular?.(b.dataset.clima || null, atual.sim?.hora ? hhmmDe(Number(faixa.value)) : null);
    }));
    painel.querySelector('.cl-sim-voltar')?.addEventListener('click', () => { acoes.estacao?.(null); acoes.simular?.(null, null); });
    painel.querySelector('#cl-reativo')?.addEventListener('change', (e) => acoes.reativo?.((e.target as HTMLInputElement).checked));
  }

  return {
    mostrar(estado: EstadoPainel) {
      ultimo = estado;
      const {dados, amb, tempo, simulado} = estado;
      const c = dados?.json?.current;
      const real = c && !tempo?.simulado;
      chip.querySelector('.cl-chip-ico')!.innerHTML = ICONE(amb.clima.icone);
      chip.querySelector('.cl-chip-temp')!.textContent = real ? graus(c.temperature_2m) : '';
      const texto = tempo ? amb.clima.rotulo : ({noite: 'Noite', aurora: 'Amanhecer', crepusculo: 'Anoitecer', dourada: 'Sol baixo', dia: 'Dia'} as Record<string, string>)[amb.fase];
      chip.querySelector('.cl-chip-txt')!.textContent = texto;
      chip.classList.toggle('cl-chip--sim', simulado);
      chip.setAttribute('aria-label', `Tempo no campus: ${real ? `${Math.round(c.temperature_2m)} graus, ` : ''}${texto}${simulado ? ' (simulação)' : ''}. Abrir previsão`);
      if (!painel.hidden) render();
    },
    erro(texto: string | null) { erro = texto; if (!painel.hidden) render(); },
  };
}
