/* Sol, lua e tempo: contas puras, sem mapa nem DOM (testadas no Node, tests/test_clima.py).
   - Posição do sol e da lua pelas fórmulas do SunCalc (V. Agafonkin, baseadas em
     Astronomy Answers / Meeus), precisas a uns 0,1° — sobra para sombrear prédios.
   - Fase do dia (noite, aurora, hora dourada, dia, crepúsculo) pela altura do sol.
   - Código de tempo WMO (Open-Meteo) para o efeito no mapa e o texto em português.
   - ambiente(): junta sol, lua e tempo e devolve luz, céu, tinta do chão, luzes acesas,
     neblina e chuva. clima.js só aplica o resultado no mapa. */

export interface Astro {elevacao: number; azimute: number}
export interface Lua extends Astro {fracao: number; fase: number}
export interface Tempo {codigo: number; nuvens?: number | null; vento?: number; rumoVento?: number; visibilidade?: number | null; chuva?: number | null}
export interface Clima {codigo: number; tipo: string; intensidade: number; rotulo: string; chove: boolean; icone: string}
export type Ambiente = ReturnType<typeof ambiente>;

const RAD = Math.PI / 180;
const DIA_MS = 864e5;
const J1970 = 2440588;
const J2000 = 2451545;
const OBLIQUIDADE = RAD * 23.4397;

const diasDesdeJ2000 = (data: Date) => data.valueOf() / DIA_MS - 0.5 + J1970 - J2000;
const ascensaoReta = (l: number, b: number) => Math.atan2(Math.sin(l) * Math.cos(OBLIQUIDADE) - Math.tan(b) * Math.sin(OBLIQUIDADE), Math.cos(l));
const declinacao = (l: number, b: number) => Math.asin(Math.sin(b) * Math.cos(OBLIQUIDADE) + Math.cos(b) * Math.sin(OBLIQUIDADE) * Math.sin(l));
const tempoSideral = (d: number, lw: number) => RAD * (280.16 + 360.9856235 * d) - lw;
// Azimute do SunCalc conta a partir do sul, para oeste; aqui volta a ser a partir do norte, horário.
const azimute = (H: number, phi: number, dec: number) => Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi)) + Math.PI;
const altitude = (H: number, phi: number, dec: number) => Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H));

function coordenadasSol(d: number) {
  const M = RAD * (357.5291 + 0.98560028 * d);
  const C = RAD * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M));
  const L = M + C + RAD * 102.9372 + Math.PI;
  return {dec: declinacao(L, 0), ra: ascensaoReta(L, 0)};
}

function coordenadasLua(d: number) {
  const L = RAD * (218.316 + 13.176396 * d);
  const M = RAD * (134.963 + 13.064993 * d);
  const F = RAD * (93.272 + 13.229350 * d);
  const l = L + RAD * 6.289 * Math.sin(M);
  const b = RAD * 5.128 * Math.sin(F);
  return {ra: ascensaoReta(l, b), dec: declinacao(l, b), dist: 385001 - 20905 * Math.cos(M)};
}

// Refração perto do horizonte (Bennett): o sol "aparece" um pouco antes de nascer de fato.
function refracao(h: number): number {
  const a = Math.max(h, 0);
  return 0.0002967 / Math.tan(a + 0.00312536 / (a + 0.08901179));
}

const graus = (r: number) => r / RAD;
const norm360 = (g: number) => ((g % 360) + 360) % 360;

/** Sol visto de (lat, lon) no instante `data`: {elevacao, azimute} em graus (azimute do norte, horário). */
export function posicaoSol(data: Date, lat: number, lon: number): Astro {
  const lw = RAD * -lon, phi = RAD * lat, d = diasDesdeJ2000(data);
  const c = coordenadasSol(d);
  const H = tempoSideral(d, lw) - c.ra;
  return {elevacao: graus(altitude(H, phi, c.dec)), azimute: norm360(graus(azimute(H, phi, c.dec)))};
}

/** Lua: {elevacao, azimute, fracao (0 nova .. 1 cheia), fase (0..1)}. */
export function posicaoLua(data: Date, lat: number, lon: number): Lua {
  const lw = RAD * -lon, phi = RAD * lat, d = diasDesdeJ2000(data);
  const c = coordenadasLua(d);
  const H = tempoSideral(d, lw) - c.ra;
  let h = altitude(H, phi, c.dec);
  h += refracao(h);
  const s = coordenadasSol(d);
  const distSol = 149598000;
  const ang = Math.acos(Math.sin(s.dec) * Math.sin(c.dec) + Math.cos(s.dec) * Math.cos(c.dec) * Math.cos(s.ra - c.ra));
  const inc = Math.atan2(distSol * Math.sin(ang), c.dist - distSol * Math.cos(ang));
  const lado = Math.atan2(Math.cos(s.dec) * Math.sin(s.ra - c.ra),
    Math.sin(s.dec) * Math.cos(c.dec) - Math.cos(s.dec) * Math.sin(c.dec) * Math.cos(s.ra - c.ra));
  return {elevacao: graus(h), azimute: norm360(graus(azimute(H, phi, c.dec))),
    fracao: (1 + Math.cos(inc)) / 2, fase: 0.5 + 0.5 * inc * (lado < 0 ? -1 : 1) / Math.PI};
}

/** Fase do dia pela altura do sol; `manha` separa aurora de crepúsculo. */
export function faseDoDia(elevacao: number, manha = false): string {
  if (elevacao < -6) return 'noite';
  if (elevacao < 0) return manha ? 'aurora' : 'crepusculo';
  if (elevacao < 8) return 'dourada';
  return 'dia';
}

/* ---------------------------------------------------------------- tempo (WMO) */

// Códigos WMO 4677 usados pelo Open-Meteo. intensidade: 0..1 (chuva, neblina ou nuvem).
const CODIGOS: Record<number, [string, number, string]> = {
  0: ['limpo', 0, 'Céu limpo'],
  1: ['poucas_nuvens', 0.2, 'Predomínio de sol'],
  2: ['parcial', 0.5, 'Parcialmente nublado'],
  3: ['nublado', 1, 'Nublado'],
  45: ['neblina', 0.7, 'Neblina'],
  48: ['neblina', 0.9, 'Neblina com geada'],
  51: ['garoa', 0.2, 'Garoa fraca'], 53: ['garoa', 0.35, 'Garoa'], 55: ['garoa', 0.5, 'Garoa forte'],
  56: ['garoa', 0.3, 'Garoa congelante'], 57: ['garoa', 0.5, 'Garoa congelante forte'],
  61: ['chuva', 0.4, 'Chuva fraca'], 63: ['chuva', 0.65, 'Chuva'], 65: ['chuva', 0.95, 'Chuva forte'],
  66: ['chuva', 0.5, 'Chuva congelante'], 67: ['chuva', 0.9, 'Chuva congelante forte'],
  71: ['neve', 0.3, 'Neve fraca'], 73: ['neve', 0.6, 'Neve'], 75: ['neve', 0.9, 'Neve forte'], 77: ['neve', 0.4, 'Grãos de neve'],
  80: ['pancadas', 0.5, 'Pancadas de chuva'], 81: ['pancadas', 0.75, 'Pancadas de chuva fortes'],
  82: ['pancadas', 1, 'Pancadas de chuva violentas'],
  85: ['neve', 0.5, 'Pancadas de neve'], 86: ['neve', 0.9, 'Pancadas de neve fortes'],
  95: ['tempestade', 0.85, 'Trovoada'], 96: ['tempestade', 0.95, 'Trovoada com granizo'], 99: ['tempestade', 1, 'Trovoada com granizo forte'],
};

/** {tipo, intensidade, rotulo, chove, icone} do código WMO. À noite, "sol" vira "poucas nuvens". */
export function climaDoCodigo(codigo: number, dia = true): Clima {
  const [tipo, intensidade, rotulo] = CODIGOS[codigo] || ['limpo', 0, 'Sem informação'];
  const chove = ['garoa', 'chuva', 'pancadas', 'tempestade'].includes(tipo);
  let texto = rotulo;
  if (!dia && codigo === 1) texto = 'Poucas nuvens';
  const icone = tipo === 'limpo' ? (dia ? 'sol' : 'lua')
    : tipo === 'poucas_nuvens' || tipo === 'parcial' ? (dia ? 'sol-nuvem' : 'lua-nuvem')
    : tipo === 'nublado' ? 'nuvem' : tipo === 'neblina' ? 'neblina'
    : tipo === 'tempestade' ? 'raio' : tipo === 'neve' ? 'neve' : 'chuva';
  return {codigo, tipo, intensidade, rotulo: texto, chove, icone};
}

// Simulação pela URL (?clima=...): código WMO equivalente.
export const SIMULACOES: Record<string, number | null> = {
  limpo: 0, sol: 0, poucas: 1, parcial: 2, nublado: 3, neblina: 45, nevoa: 45,
  garoa: 53, chuva: 63, chuvaforte: 65, pancadas: 81, tempestade: 95, noite: null,
};

/** Rumo do vento em palavras (de onde sopra). */
export function rumoDoVento(graus: number): string {
  const nomes = ['N', 'NE', 'L', 'SE', 'S', 'SO', 'O', 'NO'];
  return nomes[Math.round(norm360(graus) / 45) % 8];
}

/* ---------------------------------------------------------------- cores */

const hexRgb = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const rgbHex = (c: number[]) => '#' + c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('');
export const misturar = (a: string, b: string, t: number): string => rgbHex(hexRgb(a).map((v, i) => v + (hexRgb(b)[i] - v) * t));
const limitar = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
/** 0 em `de`, 1 em `ate`, suave entre os dois (de > ate também vale). */
export const suave = (de: number, ate: number, x: number): number => { const t = limitar((x - de) / (ate - de)); return t * t * (3 - 2 * t); };

// Paleta por altura do sol: [elevação, cor da luz, intensidade, céu, horizonte].
type Cor = [number, string, number, string, string];
const PALETA: Cor[] = [
  // À noite a luz continua clara e azulada: quem escurece o campus é a tinta (clima.js),
  // assim janelas e postes acesos ainda conseguem brilhar.
  [-18, '#aab6d8', 0.22, '#050a18', '#101a33'],
  [-8, '#b0badb', 0.25, '#0b1430', '#1f2b4f'],
  [-4, '#c4a9c4', 0.3, '#1d2a55', '#8a5a6e'],
  [-1, '#ff9a6a', 0.35, '#3a5490', '#f08a5d'],
  [2, '#ffad6b', 0.4, '#5b82c4', '#ffb37a'],
  [8, '#ffd5a0', 0.45, '#6fa0dd', '#ffd9b0'],
  [20, '#fff2df', 0.5, '#79acea', '#d7e8f7'],
  [45, '#ffffff', 0.55, '#6aa6ec', '#d4e7f8'],
];

function naPaleta(elev: number): Cor {
  const p = PALETA;
  if (elev <= p[0][0]) return p[0];
  for (let i = 1; i < p.length; i++) {
    if (elev <= p[i][0]) {
      const t = (elev - p[i - 1][0]) / (p[i][0] - p[i - 1][0]);
      const a = p[i - 1], b = p[i];
      return [elev, misturar(a[1], b[1], t), a[2] + (b[2] - a[2]) * t, misturar(a[3], b[3], t), misturar(a[4], b[4], t)];
    }
  }
  return p[p.length - 1];
}

/**
 * Junta sol, lua e tempo num "ambiente" para o mapa.
 * sol/lua: saída de posicaoSol/posicaoLua; tempo: {codigo, nuvens (%), vento (km/h), rumoVento (°),
 * visibilidade (m), chuva (mm/h)} ou null (sem rede: só o sol).
 */
export function ambiente({sol, lua = null, tempo = null}: {sol: Astro; lua?: Lua | null; tempo?: Tempo | null}) {
  const elev = sol.elevacao;
  const clima = tempo ? climaDoCodigo(tempo.codigo, elev > -0.8) : climaDoCodigo(0, elev > -0.8);
  const nuvens = tempo ? limitar((tempo.nuvens ?? clima.intensidade * 100) / 100) : 0;
  const chove = tempo ? clima.chove : false;
  const neblinaCod = clima.tipo === 'neblina' ? clima.intensidade : 0;
  // Visibilidade baixa também vira neblina (chuva forte, garoa de madrugada).
  const neblinaVis = tempo?.visibilidade != null ? suave(6000, 600, tempo.visibilidade) * 0.8 : 0;
  const neblina = Math.max(neblinaCod, neblinaVis);
  const chuva = chove ? Math.max(clima.intensidade, tempo?.chuva ? limitar(tempo.chuva / 8) : 0) : 0;
  // Céu fechado: chuva e tempestade também escurecem.
  const encoberto = limitar(Math.max(nuvens * (clima.tipo === 'parcial' ? 0.5 : clima.tipo === 'poucas_nuvens' ? 0.2 : 1),
    chove ? 0.7 + 0.3 * chuva : 0, neblina * 0.8));

  const noite = suave(2, -8, elev);                        // 0 de dia, 1 noite fechada
  const dourada = suave(-3, 1.5, elev) * suave(12, 3, elev) * (1 - encoberto * 0.8);
  const [, corSol, intSol, ceuSol, horizonteSol] = naPaleta(elev);

  // Luz: de dia, o sol; à noite, a lua (se acima do horizonte), fraca e azulada.
  let posicao: number[], cor = corSol, intensidade = intSol;
  if (elev > -4 || !lua || lua.elevacao < 0) {
    posicao = [1.15, sol.azimute, limitar(90 - Math.max(elev, 4), 8, 86)];
  } else {
    posicao = [1.15, lua.azimute, limitar(90 - Math.max(lua.elevacao, 6), 10, 84)];
    intensidade = 0.18 + 0.14 * lua.fracao;
  }
  // Céu encoberto: luz difusa, sem cor e com pouco contraste (sombra quase some).
  cor = misturar(cor, elev > 0 ? '#e6e9ee' : '#b3bbcc', encoberto * 0.75);
  intensidade = intensidade * (1 - encoberto * 0.45);
  if (encoberto > 0.5) posicao = [posicao[0], posicao[1], Math.min(posicao[2], 25)];

  // Céu e horizonte: cinza com nuvens, branco-acinzentado com neblina.
  const cinzaCeu = misturar('#9aa3ad', '#1a1f29', noite);
  const cinzaHorizonte = misturar('#c3c8cd', '#262c36', noite);
  let ceu = misturar(ceuSol, cinzaCeu, encoberto * 0.85);
  let horizonte = misturar(horizonteSol, cinzaHorizonte, encoberto * 0.85);
  const corNeblina = misturar('#d9dde1', '#3a414c', noite);
  ceu = misturar(ceu, corNeblina, neblina * 0.8);
  horizonte = misturar(horizonte, corNeblina, neblina);

  // Tinta do chão e dos blocos (cores originais misturadas com um alvo): noite, nuvem, chuva, neblina, ouro.
  const componentes = ([
    [noite * 0.8, '#0a1222'],
    [encoberto * 0.22 * (1 - noite), '#6f777f'],
    [chuva * 0.25, '#23282e'],
    [neblina * 0.35 * (1 - noite * 0.6), '#cfd4d8'],
    [dourada * 0.16, '#ff8a3d'],
  ] as [number, string][]).filter(([w]) => w > 0.001);
  let resto = 1, soma = 0;
  let rgb = [0, 0, 0];
  for (const [w, c] of componentes) {
    resto *= 1 - w; soma += w;
    rgb = rgb.map((v, i) => v + hexRgb(c)[i] * w);
  }
  const tinta = soma ? {cor: rgbHex(rgb.map((v) => v / soma)), forca: 1 - resto} : {cor: '#000000', forca: 0};

  // Postes acendem com a fotocélula: sol abaixo de ~-4°, ou antes se o dia estiver escuro.
  const escurecer = encoberto * 4 + neblina * 3;
  const luzes = suave(1 + escurecer, -4 + escurecer * 0.5, elev);
  const janelas = Math.max(luzes, suave(6, -2, elev) * 0.6 * encoberto);

  return {
    fase: faseDoDia(elev, sol.azimute < 180), clima, noite, dourada, encoberto, neblina, chuva,
    luz: {anchor: 'map', position: posicao.map((v) => Math.round(v * 100) / 100), color: cor, intensity: Math.round(intensidade * 1000) / 1000},
    ceu: {
      'sky-color': ceu, 'horizon-color': horizonte, 'fog-color': misturar(horizonte, corNeblina, neblina),
      'sky-horizon-blend': 0.5 + 0.4 * neblina, 'horizon-fog-blend': 0.5 + 0.5 * neblina,
      'fog-ground-blend': 0.5 - 0.4 * neblina, 'atmosphere-blend': 0,
    },
    tinta, luzes, janelas,
    raios: clima.tipo === 'tempestade',
    vento: tempo ? {kmh: tempo.vento || 0, rumo: tempo.rumoVento || 0} : {kmh: 0, rumo: 0},
  };
}

/** Hora "HH:MM" de hoje no fuso de Brasília (UTC-3, sem horário de verão desde 2019). */
export function horaHoje(texto: string | null | undefined, agora = new Date()): Date | null {
  const m = /^(\d{1,2})(?::(\d{2}))?$/.exec(texto || '');
  if (!m) return null;
  const local = new Date(agora.getTime() - 3 * 3600e3);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), Number(m[1]) + 3, Number(m[2] || 0)));
}
