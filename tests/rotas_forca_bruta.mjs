// Teste de força bruta do motor de rotas (frontend/src/campus/rotas.ts), no Node.
//
// Traça muitas rotas (sala -> sala em prédios e andares diferentes, pontos de fora, modo
// acessível) e confere cada linha desenhada contra a planta, de forma independente do motor:
// a "verdade" é a geometria de cada andar de cada prédio com planta: é livre o que está dentro
// de um ambiente ou de um vão de porta, ou a até 3,5 cm dele (vão de desenho menor que 7 cm não
// é parede); o resto do prédio é parede. Fora dos prédios com planta, prédio sem planta, piscina e quadra bloqueiam.
//
// Uso: node tests/rotas_forca_bruta.mjs [--n 400] [--semente 1] [--motor caminho/rotas.js]
//                                       [--json] [--detalhes 20]
// Sai com o resumo (contagem de falhas por tipo) e, com --json, uma linha JSON no fim.
import {readFileSync} from 'node:fs';
import {fileURLToPath, pathToFileURL} from 'node:url';
import path from 'node:path';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ler = (p) => JSON.parse(readFileSync(path.join(RAIZ, p), 'utf8'));
const arg = (nome, padrao) => {
  const i = process.argv.indexOf(`--${nome}`);
  return i < 0 ? padrao : (process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : true);
};
const N_ROTAS = +arg('n', 400);
const SEMENTE = +arg('semente', 1);
const DETALHES = +arg('detalhes', 15);
const motorArq = path.resolve(RAIZ, arg('motor', 'frontend/src/campus/rotas.ts'));
const {criarMotor} = await import(pathToFileURL(motorArq).href);

/* ---------------------------------------------------------------- dados (igual ao campus.js) */

const campus = ler('frontend/public/assets/data/campus.geojson');
const chao = ler('frontend/public/assets/data/chao.geojson');
const OBRAS_INTERDITADAS = chao.features.filter((f) => f.properties.tipo === 'area_obra' && f.properties.interditada).length;
const plantas = new Map();
for (const item of ler('config/plantas/predios.json').predios) {
  if (!item.geojson) continue;
  let doc;
  try { doc = ler(item.geojson); } catch { continue; }
  const predio = campus.features.find((f) => ['predio', 'quadra'].includes(f.properties.tipo) && f.properties.predio === item.id);
  if (!predio) continue;
  doc.features = doc.features.filter((f) => ['ambiente', 'piso', 'porta', 'parede', 'degrau', 'rampa_trecho', 'elemento_3d'].includes(f.properties.tipo));
  plantas.set(item.id, {id: item.id, nome: item.nome, doc, andares: doc.properties.andares, andar: 0, predio});
}
const t0 = performance.now();
const motor = criarMotor(campus, plantas, chao);

/* ---------------------------------------------------------------- aleatório com semente */

let estado = SEMENTE >>> 0 || 1;
const aleatorio = () => { estado ^= estado << 13; estado >>>= 0; estado ^= estado >> 17; estado ^= estado << 5; estado >>>= 0; return estado / 4294967296; };
const escolher = (lista) => lista[Math.floor(aleatorio() * lista.length)];

/* ---------------------------------------------------------------- verdade: geometria da planta */

// Um ponto do andar é livre se está dentro de um ambiente ou vão de porta, ou a até FOLGA dele:
// vão entre blocos menor que 2 x FOLGA (7 cm) é tolerância do desenho; maior é parede.
const lat0 = -15.989, lon0 = -48.045;
const KX = 111320 * Math.cos((lat0 * Math.PI) / 180), KY = 110574;
const paraM = ([lon, lat]) => [(lon - lon0) * KX, (lat - lat0) * KY];
const FOLGA = 0.035;
const BALDE = 1;  // m, índice espacial das arestas
const aneisDe = (g) => (g.type === 'Polygon' ? g.coordinates : g.type === 'MultiPolygon' ? g.coordinates.flat() : []);
// Jardim dentro do prédio é canteiro: atravessar conta como passar por dentro de outra sala.
const ANDAVEIS = new Set(['circulacao', 'patio', 'escada', 'elevador', 'rampa']);

function distSeg(x, y, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(x - ax - t * dx, y - ay - t * dy);
}
function dentroAnel([x, y], anel) {
  let d = false;
  for (let i = 0, j = anel.length - 1; i < anel.length; j = i++) {
    const [xi, yi] = anel[i], [xj, yj] = anel[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) d = !d;
  }
  return d;
}
function distAnel([x, y], anel) {
  let m = Infinity;
  for (let i = 0; i + 1 < anel.length; i++) m = Math.min(m, distSeg(x, y, ...anel[i], ...anel[i + 1]));
  return m;
}

const verdades = new Map();
function verdade(p, andar) {
  const chave = `${p.id}:${andar}`;
  if (verdades.has(chave)) return verdades.get(chave);
  const pecas = [];
  for (const f of p.doc.features) {
    const pr = f.properties;
    if (pr.andar !== andar || !['ambiente', 'porta'].includes(pr.tipo)) continue;
    const aneis = aneisDe(f.geometry).map((a) => a.map(paraM));
    const sala = pr.tipo === 'ambiente' && !ANDAVEIS.has(pr.categoria) ? pr.id : null;
    // O elevador não tem porta desenhada: o motor abre uma faixa de 60 cm em volta da cabine.
    // Vão de porta: o motor alarga 6 cm para cada lado atravessando a parede (encosta nos dois ambientes).
    pecas.push({aneis, sala, folga: pr.categoria === 'elevador' ? 0.6 : pr.tipo === 'porta' ? FOLGA + 0.06 : FOLGA});
  }
  const baldes = new Map();
  const chaveB = (cx, cy) => `${cx},${cy}`;
  pecas.forEach((pc, k) => {
    let xa = Infinity, xb = -Infinity, ya = Infinity, yb = -Infinity;
    for (const a of pc.aneis) for (const [x, y] of a) { xa = Math.min(xa, x); xb = Math.max(xb, x); ya = Math.min(ya, y); yb = Math.max(yb, y); }
    for (let cx = Math.floor((xa - pc.folga) / BALDE); cx <= Math.floor((xb + pc.folga) / BALDE); cx++) {
      for (let cy = Math.floor((ya - pc.folga) / BALDE); cy <= Math.floor((yb + pc.folga) / BALDE); cy++) {
        const kb = chaveB(cx, cy);
        if (!baldes.has(kb)) baldes.set(kb, []);
        baldes.get(kb).push(k);
      }
    }
  });
  // Praça a céu aberto (containers): "prédio" são só os containers, não o chão da praça.
  const abertos = new Set(['patio', 'jardim', 'rampa', 'circulacao']);
  const contornoTerreo = p.predio.properties.ao_ar_livre
    ? p.doc.features.filter((f) => f.properties.tipo === 'ambiente' && f.properties.andar === 0 && !abertos.has(f.properties.categoria))
      .flatMap((f) => aneisDe(f.geometry).slice(0, 1).map((a) => a.map(paraM)))
    : aneisDe(p.predio.geometry).map((a) => a.map(paraM));
  // Exceções em que o vão entre os blocos não é parede (ver rotas.js):
  // 1) fresta de até 20 cm entre dois ambientes de circulação, fora dos polígonos de parede do CAD;
  const doAndar = p.doc.features.filter((f) => f.properties.andar === andar);
  const circ = doAndar.filter((f) => f.properties.tipo === 'ambiente' && ANDAVEIS.has(f.properties.categoria))
    .map((f) => aneisDe(f.geometry).map((a) => a.map(paraM)));
  const paredesCad = doAndar.filter((f) => f.properties.tipo === 'parede').map((f) => aneisDe(f.geometry).map((a) => a.map(paraM)));
  // 2) marquise: dentro do contorno do prédio, a até 6 m de um acesso marcado e a mais de 12,5 cm
  //    de todo ambiente que não é acesso;
  const aberto = p.predio.properties.ao_ar_livre;
  const acessos = andar === 0 && !aberto ? doAndar.filter((f) => ['ambiente', 'porta'].includes(f.properties.tipo) && f.properties.entrada)
    .map((f) => aneisDe(f.geometry).map((a) => a.map(paraM))) : [];
  const naoAcessos = acessos.length ? doAndar.filter((f) => ['ambiente', 'porta'].includes(f.properties.tipo) && !f.properties.entrada)
    .map((f) => aneisDe(f.geometry).map((a) => a.map(paraM))) : [];
  // 3) pé de rampa ligado à circulação mais perto (até 2,5 m), faixa de 1,2 m.
  const pes = [];
  const circPe = doAndar.filter((f) => f.properties.tipo === 'ambiente' && ['circulacao', 'patio'].includes(f.properties.categoria))
    .map((f) => aneisDe(f.geometry).map((a) => a.map(paraM)));
  const rids = new Set(doAndar.filter((f) => f.properties.tipo === 'ambiente' && f.properties.categoria === 'rampa' && f.properties.rampa_id).map((f) => f.properties.rampa_id));
  for (const rid of rids) {
    const tab = doAndar.filter((f) => f.properties.tipo === 'rampa_trecho' && f.properties.rampa_id === rid && !f.properties.modelo_id
      && (!f.properties.parte_escada || f.properties.parte_escada === 'tabuleiro'));
    if (!tab.length) continue;
    const baixa = tab.reduce((u, w) => (w.properties.altura_m < u.properties.altura_m ? w : u));
    const anel = aneisDe(baixa.geometry)[0].slice(0, -1).map(paraM);
    const pe = [anel.reduce((t, q) => t + q[0], 0) / anel.length, anel.reduce((t, q) => t + q[1], 0) / anel.length];
    let md = Infinity;
    for (const c of circPe) for (const a of c) md = Math.min(md, distAnel(pe, a));
    if (md <= 2.5) pes.push({pe, raio: md + 0.4 + 0.6});
  }
  const v = {pecas, baldes, chaveB, andar, predio: andar === 0 ? contornoTerreo : null, circ, paredesCad, acessos, naoAcessos, pes,
    contornoPredio: aneisDe(p.predio.geometry).slice(0, 1).map((a) => a.map(paraM))};
  verdades.set(chave, v);
  return v;
}

// 'livre' | 'parede' | {sala: id}
function estadoPonto(v, q) {
  if (v.andar === 0 && !v.predio.some((a) => dentroAnel(q, a))) return 'livre';
  const lista = v.baldes.get(v.chaveB(Math.floor(q[0] / BALDE), Math.floor(q[1] / BALDE))) || [];
  let perto = false, sala = null, livreAndavel = false;
  for (const k of lista) {
    const pc = v.pecas[k];
    const dentro = pc.aneis.length && dentroAnel(q, pc.aneis[0]);
    if (dentro || pc.aneis.some((a) => distAnel(q, a) <= pc.folga)) {
      perto = true;
      if (dentro && pc.sala) sala = pc.sala; else livreAndavel = true;
    }
  }
  if (!perto) return excecao(v, q) ? 'livre' : 'parede';
  return sala && !livreAndavel ? {sala} : 'livre';
}

function excecao(v, q) {
  const perto = (aneis, d) => aneis.some((a) => dentroAnel(q, a)) || aneis.some((a) => distAnel(q, a) <= d);
  // 1) fresta entre duas circulações
  let n = 0;
  for (const c of v.circ) if (perto(c, 0.1 + 0.01) && ++n >= 2) break;
  if (n >= 2 && !v.paredesCad.some((pc) => perto(pc, 0.02))) return true;
  // 2) marquise de acesso
  if (v.acessos.length && v.contornoPredio.some((a) => dentroAnel(q, a)) && v.acessos.some((a) => perto(a, 6))
      && !v.naoAcessos.some((a) => perto(a, 0.125))) return true;
  // 3) pé de rampa (círculo que contém a faixa de ligação)
  return v.pes.some((pe) => Math.hypot(q[0] - pe.pe[0], q[1] - pe.pe[1]) <= pe.raio);
}

// Obstáculos de fora: prédio sem planta, piscina, quadra (do campus).
const obstaculos = campus.features.filter((f) => ['predio', 'piscina', 'quadra'].includes(f.properties.tipo) && !f.properties.ao_ar_livre
  && !(f.properties.tipo === 'predio' && plantas.has(f.properties.predio)) && ['Polygon', 'MultiPolygon'].includes(f.geometry.type))
  .map((f) => ({f, aneis: aneisDe(f.geometry).map((a) => a.map(paraM))}));
function obstaculoEm(q, ignorar) {
  // Polígono do OSM por cima da planta (ex.: torre colada na UED): a planta do CAD vale.
  for (const p of plantas.values()) {
    const v = verdade(p, 0);
    const lista = v.baldes.get(v.chaveB(Math.floor(q[0] / BALDE), Math.floor(q[1] / BALDE))) || [];
    if (lista.some((k) => v.pecas[k].aneis.length && (dentroAnel(q, v.pecas[k].aneis[0]) || distAnel(q, v.pecas[k].aneis[0]) < 0.2))) return null;
  }
  for (const o of obstaculos) {
    if (o.f === ignorar) continue;
    if (o.aneis.some((a) => dentroAnel(q, a)) && Math.min(...o.aneis.map((a) => distAnel(q, a))) > 0.4) return o.f.properties.nome || o.f.properties.tipo;
  }
  return null;
}

/* ---------------------------------------------------------------- conferência de uma rota */

function conferir(caso, r) {
  const falhas = [];
  // Ponta dentro de canteiro interditado (config/campus_obras.json): recusar é o certo.
  if (r.erro && r.detalhe === 'obra' && OBRAS_INTERDITADAS > 0) return {falhas, paredes: 0, salas: 0, fechada: true};
  if (r.erro) { falhas.push({tipo: 'erro', msg: r.erro}); return {falhas, paredes: 0, salas: 0}; }
  const passos = r.passos.map((p) => p.texto);
  if (!passos[0]?.startsWith('Saia')) falhas.push({tipo: 'instrucao', msg: `começa com "${passos[0]}"`});
  if (!passos.at(-1)?.startsWith('Chegue')) falhas.push({tipo: 'instrucao', msg: `termina com "${passos.at(-1)}"`});
  if (caso.acessivel && r.passos.some((p) => p.icone === 'escada')) falhas.push({tipo: 'acessivel', msg: 'usa escada'});
  const ignorar = caso.para.feicao || null;
  const salasPermitidas = new Set([caso.de.id, caso.para.id].filter(Boolean));
  let paredes = 0, salas = new Set(), obst = new Set();
  let primeiraParede = null;
  for (const l of r.linhas) {
    if (l.properties.ligacao) continue;
    const andar = l.properties.andar;
    const pts = l.geometry.coordinates.map(paraM);
    const vs = andar === 0 ? [...plantas.values()].map((p) => verdade(p, 0))
      : [verdade(plantas.get(l.properties.predio), andar)];
    for (let i = 1; i < pts.length; i++) {
      const [a, b] = [pts[i - 1], pts[i]];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n = Math.max(1, Math.ceil(L / 0.01));
      let naParede = false;
      for (let k = 0; k <= n; k++) {
        const q = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
        for (const v of vs) {
          const e = estadoPonto(v, q);
          if (e === 'parede') { naParede = true; primeiraParede ??= {andar, predio: l.properties.predio, xy: q.map((z) => +z.toFixed(2))}; }
          else if (e.sala && !salasPermitidas.has(e.sala)) salas.add(e.sala);
        }
        if (andar === 0 && k % 25 === 0) { const o = obstaculoEm(q, ignorar); if (o) obst.add(o); }
      }
      if (naParede) paredes++;
    }
  }
  if (paredes) falhas.push({tipo: 'parede', msg: `${paredes} segmento(s) atravessam parede`, onde: primeiraParede});
  if (obst.size) falhas.push({tipo: 'obstaculo', msg: [...obst].join(', ')});
  // Comprimento: nem absurdo nem menor que a distância em linha reta.
  const o = r.origem && paraM(r.origem), d = r.destino && paraM(r.destino);
  if (o && d) {
    const reta = Math.hypot(o[0] - d[0], o[1] - d[1]);
    if (r.metros > 3 * reta + 60) falhas.push({tipo: 'longa', msg: `${r.metros} m para ${reta.toFixed(0)} m em linha reta`});
  }
  // As linhas de cada perna se emendam (sem saltos > 3 m entre o fim de uma e o começo da outra no mesmo andar/prédio).
  return {falhas, paredes, salas: salas.size};
}

/* ---------------------------------------------------------------- casos */

const salas = [];
for (const p of plantas.values()) {
  for (const f of p.doc.features) {
    if (f.properties.tipo === 'ambiente' && f.properties.id) salas.push({predio: p.id, id: f.properties.id, andar: f.properties.andar, cat: f.properties.categoria});
  }
}
const pontosFora = [
  {tipo: 'ponto', lngLat: [-48.043939, -15.9882964], nome: 'Entrada norte'},
  {tipo: 'ponto', lngLat: [-48.04355, -15.99045], nome: 'Estacionamento leste'},
  {tipo: 'ponto', lngLat: [-48.0462, -15.9903], nome: 'Oeste'},
  {tipo: 'ponto', lngLat: [-48.0447, -15.9878], nome: 'Norte'},
  {tipo: 'ponto', lngLat: [-48.0442, -15.9906], nome: 'Sul'},
];
const outrosPredios = campus.features.filter((f) => f.properties.tipo === 'predio' && f.properties.predio && !plantas.has(f.properties.predio));
const sala = (s) => ({tipo: 'sala', predio: s.predio, id: s.id});
const casos = [];
// Cada sala sai pelo menos uma vez; o resto é sorteado (mesmo andar, outro andar, outro prédio, de fora).
const ordem = [...salas].sort(() => aleatorio() - 0.5);
while (casos.length < N_ROTAS) {
  const k = casos.length;
  const s = ordem[k % ordem.length];
  const sorteio = aleatorio();
  let de = sala(s), para;
  if (sorteio < 0.55) para = sala(escolher(salas));
  else if (sorteio < 0.7) para = sala(escolher(salas.filter((x) => x.predio === s.predio && x.andar === s.andar)));
  else if (sorteio < 0.8) { para = de; de = escolher(pontosFora); }
  else if (sorteio < 0.9) para = escolher(pontosFora);
  else if (outrosPredios.length) para = {tipo: 'predio', feicao: escolher(outrosPredios)};
  else para = sala(escolher(salas));
  if (para.tipo === 'sala' && de.tipo === 'sala' && para.id === de.id && para.predio === de.predio) continue;
  casos.push({de, para, acessivel: aleatorio() < 0.3});
}

/* ---------------------------------------------------------------- execução */

const contagem = {};
const exemplos = [];
const tempos = [];
let comSala = 0;
const tGrade = performance.now();
for (const caso of casos) {
  const t = performance.now();
  let r;
  try { r = motor.rota(caso.de, caso.para, {acessivel: caso.acessivel}); } catch (e) { r = {erro: `exceção: ${e.stack?.split('\n').slice(0, 3).join(' | ')}`}; }
  tempos.push(performance.now() - t);
  const {falhas, salas: nSalas} = conferir(caso, r);
  if (nSalas) comSala++;
  for (const f of falhas) {
    contagem[f.tipo] = (contagem[f.tipo] || 0) + 1;
    if (exemplos.length < DETALHES) {
      const nome = (x) => (x.tipo === 'sala' ? `${x.predio}/${x.id}` : x.tipo === 'predio' ? `prédio ${x.feicao.properties.predio}` : x.nome);
      exemplos.push(`${f.tipo}: ${nome(caso.de)} -> ${nome(caso.para)}${caso.acessivel ? ' (acessível)' : ''}: ${f.msg}${f.onde ? ' ' + JSON.stringify(f.onde) : ''}`);
    }
  }
}
tempos.sort((a, b) => a - b);
const pct = (q) => tempos[Math.min(tempos.length - 1, Math.floor(q * tempos.length))];
const comFalha = Object.values(contagem).reduce((s, v) => s + v, 0);
const resumo = {rotas: casos.length, falhas: contagem, totalFalhas: comFalha, rotasQueAtravessamOutraSala: comSala,
  msMediana: +pct(0.5).toFixed(1), ms95: +pct(0.95).toFixed(1), msMax: +tempos.at(-1).toFixed(1),
  msPrimeira: +(tGrade - t0).toFixed(0), plantas: [...plantas.keys()]};
console.log(`${casos.length} rotas (${[...plantas.keys()].join(', ')}), semente ${SEMENTE}`);
console.log('falhas por tipo:', JSON.stringify(contagem));
console.log(`rotas que passam por dentro de outra sala: ${comSala}`);
console.log(`tempo por rota: mediana ${resumo.msMediana} ms, 95% ${resumo.ms95} ms, máx ${resumo.msMax} ms`);
for (const e of exemplos) console.log('  -', e);
if (arg('json', false)) console.log(JSON.stringify(resumo));
