/* Rotas a pé no campus, de fora para dentro dos prédios e entre andares.

   O campus vira uma grade de 50 cm (desenhada num canvas fora da tela) com o chão modelado
   (chao.geojson): calçada e caminho de concreto custam menos, brita e estacionamento um pouco
   mais, rua mais ainda (a rota usa a calçada e só atravessa quando compensa), grama, barro e
   mata mais caro; canteiro, quadra, piscina e prédio sem planta são obstáculo. Nos prédios com
   planta, só corredor, hall, pátio, escada, rampa, elevador e vãos de porta são andáveis;
   salas e paredes bloqueiam. O A* acha o caminho e uma simplificação tira o serrilhado.
   Troca de andar passa por escada, rampa ou elevador da planta (só rampa e elevador no
   modo acessível). Tudo roda no aparelho, sem servidor (num Web Worker, ver rotas.worker.ts). */
import type {Anel, Colecao, Feicao, Geometria, LngLat, Planta} from '../shared/tipos.ts';

type Ponto = [number, number];
type Celula = [number, number];

interface Grade {custo: Float32Array; classe: Uint8Array}

/* Origem ou destino, como a interface descreve. */
export type Alvo =
  | {tipo: 'ponto'; lngLat: LngLat; nome: string}
  | {tipo: 'sala'; predio: string; id: string; nome?: string}
  | {tipo: 'predio'; feicao: Feicao; nome?: string};

export interface Passo {
  icone: string;
  texto: string;
  metros?: number;
  andar?: number;
  predio?: string;
}

export interface Linha {
  type: 'Feature';
  properties: {andar: number; predio: string; ligacao: boolean};
  geometry: {type: 'LineString'; coordinates: LngLat[]};
}

export interface Rota {
  predios: string[];
  metros: number;
  minutos: number;
  passos: Passo[];
  linhas: Linha[];
  origem: LngLat;
  destino: LngLat;
  entrada?: string;
  andarDestino: number;
  predioDestino?: string;
}

export type ResultadoRota = Rota | {erro: string};

interface Ponta {
  andar: number;
  predio: Planta | null;
  plantaDoPredio?: Planta | null | '' | undefined;
  geom?: Geometria;
  ponto: LngLat;
  nome: string;
  andavel?: boolean;
  contorno?: boolean;
  alvoMascara?: Uint8Array;
  centros?: Celula[];
}

interface Par {baixo: Feicao; cima: Feicao; nome: string; categoria: string}

interface Perna {
  andar?: number;
  predio?: Planta | null;
  pontosM?: Ponto[];
  classes?: number[];
  custo?: number;
  ligacao?: boolean;
  troca?: {de: number; para: number; via: Par};
  erro?: string;
}

/* Contexto 2D mínimo que o motor usa: o do navegador ou o Raster (Node). */
interface Contexto2D {
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  lineCap: CanvasLineCap;
  lineJoin: CanvasLineJoin;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  closePath(): void;
  arc(x: number, y: number, r: number, a0: number, a1: number): void;
  fill(regra?: CanvasFillRule): void;
  stroke(): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  getImageData(x: number, y: number, w: number, h: number): {data: Uint8ClampedArray};
}

interface Pincel {
  ctx: Contexto2D;
  poligono: (geom: Geometria, v: number) => void;
  linha: (coords: LngLat[], larguraM: number, v: number) => void;
  contorno: (geom: Geometria, larguraM: number, v: number) => void;
  cor: (v: number) => string;
  W: number;
  H: number;
}

const CELULA = 0.5;            // metros por célula
const MARGEM = 40;             // metros em volta do lote do campus
const VELOCIDADE = 1.2;        // m/s a pé
const TROCA_ANDAR_S = 35;      // tempo de subir/descer um andar

// Classe da célula (canal vermelho) -> custo por metro. 255 = bloqueado.
// O canvas suaviza as bordas: cada valor intermediário vale a classe mais próxima.
const CLASSES = [
  {cod: 0, custo: 2.4},     // grama, chão do lote
  {cod: 30, custo: 2.7},    // barro
  {cod: 45, custo: 4.0},    // mata
  {cod: 60, custo: 1.5},    // brita
  {cod: 80, custo: 1.6},    // estacionamento, praça
  {cod: 110, custo: 2.0},   // rua (atravessar é permitido, andar por ela não compensa)
  {cod: 130, custo: 3.5},   // rodovia: só se não houver outro jeito
  {cod: 150, custo: 1.0},   // calçada, caminho de pedestre
  {cod: 200, custo: 1.0},   // dentro do prédio: corredor, hall, pátio, escada
  {cod: 255, custo: Infinity},
];
const CLASSE: Record<string, number> = {terra: 0, barro: 30, mata: 45, brita: 60, estacionamento: 80, rua: 110, rodovia: 130, calcada: 150, dentro: 200, bloqueio: 255};
const CUSTO = new Float32Array(256);
for (let v = 0; v < 256; v++) {
  CUSTO[v] = CLASSES.reduce((m, c) => (Math.abs(c.cod - v) < Math.abs(m.cod - v) ? c : m)).custo;
}

const ANDAVEL: Record<string, number> = {circulacao: 1, patio: 1, escada: 1, elevador: 1, rampa: 1, jardim: 2.2};
const CONECTORES = ['escada', 'rampa', 'elevador'];
const CONECTORES_ACESSIVEIS = ['rampa', 'elevador'];

/* ---------------------------------------------------------------- projeção local */

export function criarMotor(campus: Colecao, plantas: Map<string, Planta>, chao: Colecao | null = null) {
  // A grade cobre o lote do campus inteiro (e a área construída, se for maior).
  const lote: Anel = campus.features.find((f) => f.properties.tipo === 'campus')?.geometry.coordinates[0] || [];
  let [[o, s], [l, n]] = campus.properties!.construido as [LngLat, LngLat];
  for (const [x, y] of lote) { o = Math.min(o, x); l = Math.max(l, x); s = Math.min(s, y); n = Math.max(n, y); }
  const lat0 = (s + n) / 2, lon0 = (o + l) / 2;
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180), ky = 110574;
  const meiaL = ((l - o) * kx) / 2 + MARGEM, meiaA = ((n - s) * ky) / 2 + MARGEM;
  const W = Math.ceil((2 * meiaL) / CELULA), H = Math.ceil((2 * meiaA) / CELULA);
  const paraM = ([lon, lat]: LngLat): Ponto => [(lon - lon0) * kx, (lat - lat0) * ky];
  const deM = ([x, y]: Ponto): LngLat => [lon0 + x / kx, lat0 + y / ky];
  const paraC = ([x, y]: Ponto): Celula => [Math.round((x + meiaL) / CELULA), Math.round((meiaA - y) / CELULA)];
  const deC = (c: number, r: number): Ponto => [c * CELULA - meiaL, meiaA - r * CELULA];
  const grades = new Map<string, Grade>();

  /* ---------- desenho da grade ---------- */

  function desenhar(chave: string, pintar: (p: Pincel) => void): Grade {
    const pronta = grades.get(chave);
    if (pronta) return pronta;
    const ctx = novoContexto(W, H);
    const px = (p: LngLat): Ponto => {
      const [x, y] = paraM(p);
      return [(x + meiaL) / CELULA, (meiaA - y) / CELULA];
    };
    const cor = (v: number) => `rgb(${v},0,0)`;
    const poligono = (geom: Geometria, v: number) => {
      const aneis: Anel[] = geom.type === 'Polygon' ? geom.coordinates : geom.coordinates.flat();
      ctx.beginPath();
      for (const anel of aneis) anel.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](...px(p)));
      ctx.fillStyle = cor(v);
      ctx.fill('evenodd');
    };
    const linha = (coords: LngLat[], larguraM: number, v: number) => {
      ctx.beginPath();
      coords.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](...px(p)));
      ctx.strokeStyle = cor(v);
      ctx.lineWidth = larguraM / CELULA;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
    };
    const contorno = (geom: Geometria, larguraM: number, v: number) => {
      const aneis: Anel[] = geom.type === 'Polygon' ? geom.coordinates : geom.coordinates.flat();
      ctx.beginPath();
      for (const anel of aneis.slice(0, 1)) anel.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](...px(p)));
      ctx.closePath();
      ctx.strokeStyle = cor(v);
      ctx.lineWidth = larguraM / CELULA;
      ctx.lineJoin = 'round';
      ctx.stroke();
    };
    pintar({ctx, poligono, linha, contorno, cor, W, H});
    const dados = ctx.getImageData(0, 0, W, H).data;
    const custo = new Float32Array(W * H);
    const classe = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) { classe[i] = dados[i * 4]; custo[i] = CUSTO[dados[i * 4]]; }
    const grade: Grade = {custo, classe};
    grades.set(chave, grade);
    return grade;
  }

  // Andar 0: o campus inteiro, com os térreos das plantas encaixados nos prédios.
  function gradeTerreo(acessivel: boolean): Grade {
    return desenhar(`0:${acessivel ? 'a' : ''}`, ({ctx, poligono, linha, contorno, cor}) => {
      ctx.fillStyle = cor(CLASSE.terra);
      ctx.fillRect(0, 0, W, H);
      const chaoTipo = (t: string) => (chao?.features || []).filter((f) => f.properties.tipo === t && f.geometry.type === 'Polygon');
      if (chao?.features?.length) {
        for (const [t, v] of [['barro', CLASSE.barro], ['mata', CLASSE.mata], ['brita', CLASSE.brita], ['asfalto', CLASSE.estacionamento]] as const) {
          for (const f of chaoTipo(t)) poligono(f.geometry, v);
        }
      } else {
        for (const f of campus.features) {
          if (['estacionamento', 'praca'].includes(f.properties.tipo)) poligono(f.geometry, CLASSE.estacionamento);
        }
      }
      // Ruas por cima do asfalto: o que sobra de asfalto é pátio de estacionamento.
      for (const f of campus.features) {
        const t = f.properties.tipo;
        if (t === 'rodovia') linha(f.geometry.coordinates, 10, CLASSE.rodovia);
        if (t === 'via') linha(f.geometry.coordinates, 6, CLASSE.rua);
      }
      for (const f of chaoTipo('calcada')) poligono(f.geometry, CLASSE.calcada);
      for (const f of campus.features) if (f.properties.tipo === 'caminho') linha(f.geometry.coordinates, 2.5, CLASSE.calcada);
      for (const f of [...chaoTipo('canteiro'), ...chaoTipo('canteiro_ponta')]) poligono(f.geometry, CLASSE.bloqueio);
      for (const f of campus.features) {
        if (['predio', 'piscina', 'quadra'].includes(f.properties.tipo)) poligono(f.geometry, CLASSE.bloqueio);
      }
      for (const p of plantas.values()) pintarAndar(p, 0, poligono, acessivel, contorno);
    });
  }

  // Andar de cima: só aquele prédio; o resto é vazio.
  function gradeAndar(p: Planta, andar: number, acessivel: boolean): Grade {
    return desenhar(`${p.id}:${andar}:${acessivel ? 'a' : ''}`, ({ctx, poligono, contorno, cor}) => {
      ctx.fillStyle = cor(255);
      ctx.fillRect(0, 0, W, H);
      pintarAndar(p, andar, poligono, acessivel, contorno);
    });
  }

  function pintarAndar(p: Planta, andar: number, poligono: Pincel['poligono'], acessivel: boolean, contorno?: Pincel['contorno']) {
    const doAndar = p.doc.features.filter((f) => f.properties.andar === andar);
    // Primeiro bloqueia a planta inteira (salas, paredes), depois abre o que é andável.
    for (const f of doAndar) if (f.properties.tipo === 'ambiente') poligono(f.geometry, 255);
    for (const f of doAndar) {
      const pr = f.properties;
      if (pr.tipo === 'porta') poligono(f.geometry, 200);
      if (pr.tipo !== 'ambiente' || !(pr.categoria in ANDAVEL)) continue;
      if (acessivel && pr.categoria === 'escada') continue;
      poligono(f.geometry, ANDAVEL[pr.categoria] > 1 ? 50 : 200);
    }
    // A planta não desenha a porta do elevador: uma faixa de 60 cm em volta liga a cabine
    // ao corredor (no modo acessível, a escada em volta dele fica bloqueada).
    if (contorno) {
      for (const f of doAndar) {
        if (f.properties.tipo === 'ambiente' && f.properties.categoria === 'elevador') contorno(f.geometry, 1.2, 200);
      }
    }
  }

  /* ---------- busca de caminho ---------- */

  function maisPerto(grade: Grade, [c, r]: Celula, raioM = 40): Celula | null {
    const lim = Math.ceil(raioM / CELULA);
    const ok = (cc: number, rr: number) => cc >= 0 && rr >= 0 && cc < W && rr < H && grade.custo[rr * W + cc] < Infinity;
    if (ok(c, r)) return [c, r];
    for (let d = 1; d <= lim; d++) {
      let melhor: Celula | null = null, md = Infinity;
      for (let i = -d; i <= d; i++) {
        for (const [cc, rr] of [[c + i, r - d], [c + i, r + d], [c - d, r + i], [c + d, r + i]] as Celula[]) {
          if (ok(cc, rr)) { const dd = i * i; if (dd < md) { md = dd; melhor = [cc, rr]; } }
        }
      }
      if (melhor) return melhor;
    }
    return null;
  }

  // A* em 8 direções; `alvo` é uma máscara de células de chegada.
  function astar(grade: Grade, inicios: Celula[], alvo: Uint8Array, centros: Celula[]): {celulas: Celula[]; custo: number} | null {
    const N = W * H, g = new Float32Array(N).fill(Infinity), de = new Int32Array(N).fill(-1);
    const fechado = new Uint8Array(N);
    const heap: number[] = [], prio: number[] = [];
    const h = (i: number) => {
      if (!centros.length) return 0;
      const c = i % W, r = (i / W) | 0;
      let m = Infinity;
      for (const [cc, rr] of centros) m = Math.min(m, Math.hypot(c - cc, r - rr));
      return m * CELULA * 0.85;
    };
    const push = (i: number, p: number) => {
      heap.push(i); prio.push(p);
      let k = heap.length - 1;
      while (k > 0) {
        const pai = (k - 1) >> 1;
        if (prio[pai] <= prio[k]) break;
        [heap[pai], heap[k]] = [heap[k], heap[pai]]; [prio[pai], prio[k]] = [prio[k], prio[pai]];
        k = pai;
      }
    };
    const pop = () => {
      const topo = heap[0], ult = heap.pop()!, up = prio.pop()!;
      if (heap.length) {
        heap[0] = ult; prio[0] = up;
        let k = 0;
        for (;;) {
          const a = 2 * k + 1, b = a + 1;
          let m = k;
          if (a < heap.length && prio[a] < prio[m]) m = a;
          if (b < heap.length && prio[b] < prio[m]) m = b;
          if (m === k) break;
          [heap[m], heap[k]] = [heap[k], heap[m]]; [prio[m], prio[k]] = [prio[k], prio[m]];
          k = m;
        }
      }
      return topo;
    };
    // Vários pontos de partida (todas as saídas de uma sala) começam juntos.
    for (const [c0, r0] of inicios) {
      const s0 = r0 * W + c0;
      g[s0] = 0;
      push(s0, h(s0));
    }
    const passos = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
    while (heap.length) {
      const i = pop();
      if (fechado[i]) continue;
      fechado[i] = 1;
      if (alvo[i]) {
        const cam: Celula[] = [];
        for (let k = i; k >= 0; k = de[k]) cam.push([k % W, (k / W) | 0]);
        return {celulas: cam.reverse(), custo: g[i]};
      }
      const c = i % W, r = (i / W) | 0;
      for (const [dc, dr, dist] of passos) {
        const cc = c + dc, rr = r + dr;
        if (cc < 0 || rr < 0 || cc >= W || rr >= H) continue;
        const j = rr * W + cc;
        if (fechado[j] || grade.custo[j] === Infinity) continue;
        // Diagonal não corta quina de parede.
        if (dc && dr && (grade.custo[r * W + cc] === Infinity || grade.custo[rr * W + c] === Infinity)) continue;
        const ng = g[i] + dist * CELULA * (grade.custo[i] + grade.custo[j]) / 2;
        if (ng < g[j]) { g[j] = ng; de[j] = i; push(j, ng + h(j)); }
      }
    }
    return null;
  }

  function mascara(grade: Grade, geoms: Geometria[], dilatarM = 0): Uint8Array | null {
    const m = new Uint8Array(W * H);
    const ctx = novoContexto(W, H);
    const px = (p: LngLat): Ponto => { const [x, y] = paraM(p); return [(x + meiaL) / CELULA, (meiaA - y) / CELULA]; };
    ctx.fillStyle = '#fff'; ctx.strokeStyle = '#fff';
    ctx.lineWidth = Math.max(1, (2 * dilatarM) / CELULA); ctx.lineJoin = 'round';
    for (const g of geoms) {
      const aneis: Anel[] | null = g.type === 'Polygon' ? g.coordinates : g.type === 'Point' ? null : g.coordinates.flat();
      if (!aneis) { const [x, y] = px(g.coordinates); ctx.beginPath(); ctx.arc(x, y, Math.max(1.5, dilatarM / CELULA), 0, 7); ctx.fill(); continue; }
      ctx.beginPath();
      for (const anel of aneis.slice(0, 1)) anel.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](...px(p)));
      ctx.closePath();
      ctx.fill();
      if (dilatarM) ctx.stroke();
    }
    const d = ctx.getImageData(0, 0, W, H).data;
    let n = 0;
    for (let i = 0; i < W * H; i++) if (d[i * 4 + 3] > 100 && grade.custo[i] < Infinity) { m[i] = 1; n++; }
    return n ? m : null;
  }

  /* ---------- pontas da rota ---------- */

  // Resolve origem/destino: {tipo:'ponto', lngLat, nome} | {tipo:'sala', predio, id} | {tipo:'predio', feicao}
  function ponta(x: Alvo): Ponta {
    if (x.tipo === 'sala') {
      const p = plantas.get(x.predio)!;
      const f = p.doc.features.find((k) => k.properties.tipo === 'ambiente' && k.properties.id === x.id)!;
      const r = typeof f.properties.rotulo === 'string' ? JSON.parse(f.properties.rotulo) : f.properties.rotulo;
      return {andar: f.properties.andar, predio: p, geom: f.geometry, ponto: r, nome: f.properties.nome,
        andavel: f.properties.categoria in ANDAVEL};
    }
    if (x.tipo === 'predio') {
      const p = x.feicao.properties.predio && plantas.get(x.feicao.properties.predio);
      const anel: Anel = x.feicao.geometry.coordinates[0];
      const xs = anel.map((q) => q[0]), ys = anel.map((q) => q[1]);
      return {andar: 0, predio: null, plantaDoPredio: p, geom: x.feicao.geometry, ponto: [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2] as LngLat,
        nome: p ? p.nome : x.feicao.properties.nome, contorno: true};
    }
    const dentro = [...plantas.values()].find((p) => dentroDe(x.lngLat, p.predio.geometry.coordinates[0]));
    return {andar: 0, predio: dentro || null, geom: {type: 'Point', coordinates: x.lngLat}, ponto: x.lngLat, nome: x.nome || 'Ponto escolhido'};
  }

  function conectores(p: Planta, andar: number, acessivel: boolean): Par[] {
    const tipos = acessivel ? CONECTORES_ACESSIVEIS : CONECTORES;
    const amb = (a: number) => p.doc.features.filter((f) => f.properties.tipo === 'ambiente' && f.properties.andar === a && tipos.includes(f.properties.categoria));
    const centro = (f: Feicao): LngLat => (typeof f.properties.rotulo === 'string' ? JSON.parse(f.properties.rotulo) : f.properties.rotulo);
    const pares: Par[] = [];
    for (const b of amb(0)) {
      const cand = amb(andar).filter((c) => c.properties.categoria === b.properties.categoria)
        .map((c) => ({c, d: dist(paraM(centro(b)), paraM(centro(c)))})).sort((u, v) => u.d - v.d)[0];
      if (cand && cand.d < (b.properties.categoria === 'rampa' ? 25 : 8)) pares.push({baixo: b, cima: cand.c, nome: b.properties.nome, categoria: b.properties.categoria});
    }
    return pares;
  }

  // Trajeto pela escada ou rampa: as peças da planta (degraus e trechos do tabuleiro) em
  // ordem de subida, do pé ao topo. A linha da rota acompanha lances, patamares e voltas.
  function trajetoTroca(p: Planta, par: Par, subindo: boolean): Ponto[] | null {
    const doc = p.doc.features;
    const centroM = (f: Feicao) => {
      const anel: Anel = f.geometry.coordinates[0].slice(0, -1);
      return paraM([anel.reduce((s, q) => s + q[0], 0) / anel.length, anel.reduce((s, q) => s + q[1], 0) / anel.length]);
    };
    let pecas: Feicao[] = [];
    if (par.categoria === 'escada') {
      const id = par.baixo.properties.id;
      pecas = doc.filter((f) => f.properties.tipo === 'degrau' && f.properties.andar === par.baixo.properties.andar
        && f.properties.ambiente_id === id).sort((u, v) => u.properties.subida - v.properties.subida);
    } else if (par.categoria === 'rampa' && par.baixo.properties.rampa_id) {
      const rid = par.baixo.properties.rampa_id;
      pecas = doc.filter((f) => f.properties.tipo === 'rampa_trecho' && f.properties.rampa_id === rid
        && f.properties.andar === par.baixo.properties.andar && !f.properties.modelo_id
        && (!f.properties.parte_escada || f.properties.parte_escada === 'tabuleiro'))
        .sort((u, v) => u.properties.altura_m - v.properties.altura_m);
    }
    if (pecas.length < 2) return null;
    // Peças da mesma altura (pisos de um degrau largo, patamar) viram um ponto só.
    const pts: Ponto[] = [];
    for (const f of pecas) {
      const c = centroM(f);
      if (!pts.length || dist(pts.at(-1)!, c) > 0.25) pts.push(c);
    }
    const linha = simplificar(pts, 0.35);
    return subindo ? linha : linha.reverse();
  }

  /* ---------- montagem da rota ---------- */

  function trecho(grade: Grade, de: Partial<Ponta> & {ponto: LngLat; nome: string}, para: Partial<Ponta> & {nome: string}, andar: number, predio: Planta | null): Perna {
    // Saindo de uma sala: parte das células andáveis coladas nela (as portas), não do
    // ponto livre mais próximo, que pode estar do lado de fora da fachada.
    let inicios: Celula[] = [];
    if (de.geom && de.geom.type !== 'Point' && !de.contorno) {
      const m = mascara(grade, [de.geom], de.andavel ? 0 : 1.6);
      if (m) for (let i = 0; i < m.length; i++) if (m[i]) inicios.push([i % W, (i / W) | 0]);
    }
    if (!inicios.length) {
      const ini = maisPerto(grade, paraC(paraM(de.ponto)));
      if (!ini) return {erro: `Não achei caminho a partir de ${de.nome}.`};
      inicios = [ini];
    }
    let alvo: Uint8Array | null, centros: Celula[];
    if (para.alvoMascara) { alvo = para.alvoMascara; centros = para.centros || []; }
    else if (para.andavel) { alvo = mascara(grade, [para.geom!]); centros = [paraC(paraM(para.ponto!))]; }
    else if (para.contorno) { alvo = mascara(grade, [para.geom!], 4); centros = [paraC(paraM(para.ponto!))]; }
    else { alvo = mascara(grade, [para.geom!], 1.6); centros = [paraC(paraM(para.ponto!))]; }
    if (!alvo) {
      const fim = maisPerto(grade, paraC(paraM(para.ponto!)), 25);
      if (!fim) return {erro: `Não achei como chegar em ${para.nome}.`};
      alvo = new Uint8Array(W * H); alvo[fim[1] * W + fim[0]] = 1; centros = [fim];
    }
    const r = astar(grade, inicios, alvo, centros);
    if (!r) return {erro: `Não há caminho conhecido até ${para.nome}.`};
    const pts = simplificar(r.celulas.map(([c, rr]) => deC(c, rr)), 0.7);
    return {andar, predio, pontosM: pts, classes: pts.map((q) => grade.classe[(paraC(q)[1]) * W + paraC(q)[0]] || 0), custo: r.custo};
  }

  function rota(origem: Alvo, destino: Alvo, {acessivel = false} = {}): ResultadoRota {
    const a = ponta(origem), b = ponta(destino);
    const pernas: Perna[] = [];
    const terreo = gradeTerreo(acessivel);
    const subir = (p: Planta | null, andar: number) => {
      if (!p) return null;
      const pares = conectores(p, andar, acessivel);
      if (!pares.length) return null;
      return pares;
    };
    let atual: Partial<Ponta> & {ponto: LngLat; nome: string} = a;
    // 1) Descer do andar da origem, se for o caso.
    if (a.andar > 0) {
      const pares = subir(a.predio, a.andar);
      if (!pares) return {erro: acessivel ? 'Este andar não tem rampa nem elevador na planta.' : 'Sem escada na planta.'};
      const g = gradeAndar(a.predio!, a.andar, acessivel);
      const mesmo = b.predio === a.predio && b.andar === a.andar;
      if (mesmo) return montar([trecho(g, a, b, a.andar, a.predio)], a, b);
      const t = trecho(g, a, {alvoMascara: mascara(g, pares.map((x) => x.cima.geometry)) || undefined, centros: [], nome: 'escada'}, a.andar, a.predio);
      if (t.erro) return {erro: t.erro};
      pernas.push(t);
      const fim = t.pontosM!.at(-1)!;
      const par = pares.map((x) => ({x, d: dist(fim, paraM(centroDe(x.cima)))})).sort((u, v) => u.d - v.d)[0].x;
      pernas.push({troca: {de: a.andar, para: 0, via: par}});
      const desce = trajetoTroca(a.predio!, par, false);
      if (desce) pernas.push({andar: 0, predio: a.predio, pontosM: desce, ligacao: true});
      atual = {ponto: centroDe(par.baixo), nome: par.nome, andar: 0, predio: a.predio};
    }
    // 2) No térreo, até o destino ou até a escada do prédio do destino.
    if (b.andar > 0) {
      const pares = subir(b.predio, b.andar);
      if (!pares) return {erro: acessivel ? 'O andar do destino não tem rampa nem elevador na planta.' : 'Sem escada na planta.'};
      const t = trecho(terreo, atual, {alvoMascara: mascara(terreo, pares.map((x) => x.baixo.geometry)) || undefined, centros: pares.map((x) => paraC(paraM(centroDe(x.baixo)))), nome: 'escada'}, 0, b.predio);
      if (t.erro) return {erro: t.erro};
      pernas.push(t);
      const fim = t.pontosM!.at(-1)!;
      const par = pares.map((x) => ({x, d: dist(fim, paraM(centroDe(x.baixo)))})).sort((u, v) => u.d - v.d)[0].x;
      const sobe = trajetoTroca(b.predio!, par, true);
      if (sobe) pernas.push({andar: 0, predio: b.predio, pontosM: sobe, ligacao: true});
      pernas.push({troca: {de: 0, para: b.andar, via: par}});
      const g = gradeAndar(b.predio!, b.andar, acessivel);
      const t2 = trecho(g, {ponto: centroDe(par.cima), nome: par.nome}, b, b.andar, b.predio);
      if (t2.erro) return {erro: t2.erro};
      pernas.push(t2);
    } else {
      const t = trecho(terreo, atual, b, 0, b.predio);
      if (t.erro) return {erro: t.erro};
      pernas.push(t);
    }
    return montar(pernas, a, b);
  }

  /* ---------- instruções ---------- */

  function montar(pernas: Perna[], a: Ponta, b: Ponta): ResultadoRota {
    const falha = pernas.find((p) => p.erro);
    if (falha) return {erro: falha.erro!};
    const passos: Passo[] = [];
    let metros = 0, trocas = 0;
    passos.push({icone: 'inicio', texto: a.nome === 'Sua localização' ? 'Saia de onde você está' : `Saia de ${a.nome.split(' · ')[0]}`});
    for (const p of pernas) {
      if (p.troca) {
        trocas++;
        // Subindo a partir do térreo sem ter entrado no prédio (rota foi direto à escada).
        const predioTroca = p.troca.para === 0 ? a.predio : b.predio;
        if (p.troca.de === 0 && predioTroca) {
          const ultimaZona = [...passos].reverse().find((x) => x.icone === 'entrar' || x.icone === 'sair');
          if (a.predio !== predioTroca && (!ultimaZona || ultimaZona.icone === 'sair'
              || !ultimaZona.texto.includes(predioTroca.nome))) {
            passos.push({icone: 'entrar', texto: `Entre na ${predioTroca.nome}`});
          }
        }
        const v = p.troca.via;
        const verbo = p.troca.para > p.troca.de ? 'Suba' : 'Desça';
        // "o Elevador", "a Plataforma Elevatória", "a Escada Central", "a Rampa".
        const artigo = /^(escada|rampa|plataforma)/i.test(v.nome) ? 'a' : 'o';
        const meio = v.categoria === 'elevador' ? `Pegue ${artigo} ${v.nome}` : `${verbo} pel${artigo} ${v.nome}`;
        const predioDaTroca = p.troca.para === 0 ? a.predio : b.predio;
        passos.push({icone: v.categoria, texto: `${meio} até o ${nomeAndar(predioDaTroca, p.troca.para)}${detalheTroca(predioDaTroca, v)}`,
          andar: p.troca.para, predio: predioDaTroca?.id});
        continue;
      }
      metros += comprimento(p.pontosM!);
      if (!p.ligacao) passos.push(...instrucoes(p));
    }
    // Lado da chegada: à esquerda ou à direita de quem anda.
    const ult = pernas.filter((p) => p.pontosM && !p.ligacao).at(-1) as (Perna & {pontosM: Ponto[]}) | undefined;
    let lado = '';
    if (ult && ult.pontosM.length > 1 && b.ponto) {
      const [p1, p2] = ult.pontosM.slice(-2);
      const alvo = paraM(b.ponto);
      const cr = (p2[0] - p1[0]) * (alvo[1] - p2[1]) - (p2[1] - p1[1]) * (alvo[0] - p2[0]);
      if (Math.abs(cr) > 0.5 && dist(p2, alvo) > 1.5) lado = cr > 0 ? ' à esquerda' : ' à direita';
    }
    passos.push({icone: 'chegada', texto: `Chegue em ${b.nome}${lado}`});
    const segundos = metros / VELOCIDADE + trocas * TROCA_ANDAR_S;
    const linhas: Linha[] = pernas.filter((p) => p.pontosM).map((p) => ({
      type: 'Feature', properties: {andar: p.andar ?? 0, predio: p.predio?.id || '', ligacao: !!p.ligacao},
      geometry: {type: 'LineString', coordinates: p.pontosM!.map(deM)},
    }));
    const entrada = passos.find((p) => p.icone === 'entrar');
    const tocados = new Set<string>();
    for (const p of pernas) {
      if (p.predio) tocados.add(p.predio.id);
      for (const q of p.pontosM || []) { const pr = predioEm(deM(q)); if (pr) tocados.add(pr.id); }
    }
    return {predios: [...tocados], metros: Math.round(metros), minutos: Math.max(1, Math.round(segundos / 60)), passos, linhas,
      origem: a.ponto, destino: b.ponto, entrada: entrada?.texto, andarDestino: b.andar, predioDestino: b.predio?.id};
  }

  function instrucoes(p: Perna): Passo[] {
    const out: Passo[] = [];
    const pts = p.pontosM!;
    const classes = p.classes || [];
    const andar = p.andar ?? 0;
    // Zona de cada trecho (dentro de qual prédio, ou fora). Trechos curtos (< 6 m) herdam a
    // zona vizinha: passar rente à fachada não vira "entre/saia".
    const zonas: {pr: Planta | null | undefined; len: number}[] = [];
    for (let i = 1; i < pts.length; i++) {
      const meio = deM([(pts[i - 1][0] + pts[i][0]) / 2, (pts[i - 1][1] + pts[i][1]) / 2]);
      const pr = andar > 0 ? p.predio : (classes[i] >= 175 || classes[i - 1] >= 175 ? predioEm(meio) : null);
      zonas.push({pr, len: dist(pts[i - 1], pts[i])});
    }
    for (let volta = 0; volta < 2; volta++) {
      let i = 0;
      while (i < zonas.length) {
        let j = i, soma = 0;
        while (j < zonas.length && zonas[j].pr === zonas[i].pr) { soma += zonas[j].len; j++; }
        if (soma < 6 && (i > 0 || j < zonas.length)) {
          const viz = i > 0 ? zonas[i - 1].pr : zonas[j]?.pr;
          for (let k = i; k < j; k++) zonas[k].pr = viz;
        }
        i = j;
      }
    }
    // No térreo, fora dos prédios: atravessar rua e estacionamento vira passo próprio.
    const tipoChao = (i: number) => {
      const c = classes[i] || 0;
      if (c >= 175) return 'dentro';
      if (Math.abs(c - CLASSE.rua) < 12 || Math.abs(c - CLASSE.rodovia) < 12) return 'rua';
      if (Math.abs(c - CLASSE.estacionamento) < 12) return 'estacionamento';
      if (Math.abs(c - CLASSE.calcada) < 12) return 'calcada';
      return 'chao';
    };
    let acumulado = 0;
    const flush = (texto: string, icone: string) => {
      if (out.length && acumulado >= 3 && !out.at(-1)!.metros) out.at(-1)!.metros = Math.round(acumulado);
      out.push({icone, texto});
      acumulado = 0;
    };
    for (let i = 1; i < pts.length; i++) {
      const z = zonas[i - 1].pr, antes = i > 1 ? zonas[i - 2].pr : z;
      if (andar === 0 && z !== antes) {
        if (z) {
          const amb = ambienteEm(z, 0, deM(pts[Math.min(i, pts.length - 1)]));
          flush(`Entre na ${z.nome}${amb && amb !== 'Circulação' ? ` ${artigoPor(amb)} ${amb}` : ''}`, 'entrar');
        } else flush(`Saia da ${antes!.nome}`, 'sair');
      }
      if (andar === 0 && !z && i < pts.length - 1) {
        const agora = tipoChao(i), antes2 = tipoChao(i - 1);
        if (agora !== antes2 && agora === 'rua') flush('Atravesse a rua', 'reto');
        else if (agora !== antes2 && agora === 'estacionamento' && dist(pts[i], pts[i + 1]) > 12) flush('Atravesse o estacionamento', 'reto');
        else if (agora !== antes2 && agora === 'calcada' && antes2 !== 'dentro' && dist(pts[i], pts[i + 1]) > 15) flush('Siga pela calçada', 'reto');
      }
      acumulado += zonas[i - 1].len;
      if (i < pts.length - 1) {
        const d1 = [pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]];
        const d2 = [pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]];
        const ang = Math.atan2(d1[0] * d2[1] - d1[1] * d2[0], d1[0] * d2[0] + d1[1] * d2[1]) * 180 / Math.PI;
        if (Math.abs(ang) > 50 && zonas[i - 1].len > 4 && dist(pts[i], pts[i + 1]) > 4) {
          const onde = z ? ambienteEm(z, andar, deM(pts[i])) : null;
          flush(`Vire à ${ang > 0 ? 'esquerda' : 'direita'}${onde && !/circula/i.test(onde) ? ` no ${onde}` : ''}`, ang > 0 ? 'esquerda' : 'direita');
        }
      }
    }
    if (acumulado >= 3) {
      if (out.length && !out.at(-1)!.metros) out.at(-1)!.metros = Math.round(acumulado);
      else out.push({icone: 'reto', texto: 'Siga em frente', metros: Math.round(acumulado)});
    }
    return out;
  }

  // "(24 degraus, com patamar)" para escada; rampa e elevador sem detalhe.
  function detalheTroca(p: Planta | null, v: Par): string {
    if (!p || v.categoria !== 'escada') return '';
    const id = v.baixo.properties.id;
    const pecas = p.doc.features.filter((f) => f.properties.tipo === 'degrau' && f.properties.andar === 0
      && f.properties.ambiente_id === id);
    // Cada lance tem um espelho a mais que os pisos desenhados.
    const pisos = pecas.filter((f) => /^lance/.test(f.properties.parte_escada || ''));
    const lances = new Set(pisos.map((f) => f.properties.parte_escada)).size;
    const patamares = new Set(pecas.map((f) => f.properties.parte_escada).filter((t) => /^patamar(-\d+)?$/.test(t || ''))).size;
    if (!pisos.length) return '';
    return ` (${pisos.length + lances} degraus${patamares ? `, ${patamares > 1 ? `${patamares} patamares` : 'com patamar'}` : ''})`;
  }

  // "pela Entrada", "pela Rampa", "pelo Hall", "pelo Acesso Norte".
  function artigoPor(nome: string): string {
    return /^(entrada|rampa|escada|circula|passarela|portaria|recep|sala|área|area)/i.test(nome) ? 'pela' : 'pelo';
  }

  function predioEm(lngLat: LngLat): Planta | null {
    return [...plantas.values()].find((p) => dentroDe(lngLat, p.predio.geometry.coordinates[0])) || null;
  }

  function ambienteEm(p: Planta | null | undefined, andar: number, lngLat: LngLat): string | null {
    if (!p) return null;
    const f = p.doc.features.find((k) => k.properties.tipo === 'ambiente' && k.properties.andar === andar
      && k.properties.nomeado && dentroDe(lngLat, k.geometry.coordinates[0]));
    return f ? f.properties.nome : null;
  }

  function nomeAndar(p: Planta | null, andar: number): string {
    return (p?.andares || []).find((a) => a.nivel === andar)?.nome || `andar ${andar}`;
  }

  const centroDe = (f: Feicao): LngLat => (typeof f.properties.rotulo === 'string' ? JSON.parse(f.properties.rotulo) : f.properties.rotulo);

  function dentroDoCampus(lngLat: LngLat): boolean {
    const [x, y] = paraM(lngLat);
    return Math.abs(x) < meiaL && Math.abs(y) < meiaA;
  }

  return {rota, dentroDoCampus, predioEm};
}

export type Motor = ReturnType<typeof criarMotor>;

/* ---------------------------------------------------------------- utilidades */

// Canvas 2D do navegador; sem navegador (testes no Node), o rasterizador abaixo.
function novoContexto(W: number, H: number): Contexto2D {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(W, H).getContext('2d', {willReadFrequently: true})!;
  if (typeof document !== 'undefined') {
    return Object.assign(document.createElement('canvas'), {width: W, height: H}).getContext('2d', {willReadFrequently: true})!;
  }
  return new Raster(W, H);
}

/* Só o pedaço da API do canvas que o motor usa: caminho (moveTo/lineTo/closePath/arc),
   fill par-ímpar, stroke com ponta e emenda redondas, fillRect e getImageData.
   Sem suavização de borda: cada célula vale o centro dela. */
type Caminho = Ponto[] & {fechado?: boolean};

export class Raster implements Contexto2D {
  W: number;
  H: number;
  px: Uint8ClampedArray;
  fillStyle = '#000';
  strokeStyle = '#000';
  lineWidth = 1;
  lineCap: CanvasLineCap = 'butt';
  lineJoin: CanvasLineJoin = 'miter';
  subs: Caminho[] = [];
  atual: Caminho | null = null;

  constructor(W: number, H: number) {
    this.W = W; this.H = H;
    this.px = new Uint8ClampedArray(W * H * 4);
    this.beginPath();
  }
  static cor(c: string): [number, number, number] {
    const m = /^rgb\((\d+),\s*(\d+),\s*(\d+)\)$/.exec(c);
    if (m) return [+m[1], +m[2], +m[3]];
    if (c === '#fff' || c === '#ffffff') return [255, 255, 255];
    return [0, 0, 0];
  }
  beginPath() { this.subs = []; this.atual = null; }
  moveTo(x: number, y: number) { this.atual = [[x, y]]; this.subs.push(this.atual); }
  lineTo(x: number, y: number) { if (!this.atual) this.moveTo(x, y); else this.atual.push([x, y]); }
  closePath() { if (this.atual?.length) { this.atual.fechado = true; } }
  arc(x: number, y: number, r: number) {
    this.moveTo(x + r, y);
    for (let i = 1; i <= 24; i++) this.lineTo(x + r * Math.cos(i * Math.PI / 12), y + r * Math.sin(i * Math.PI / 12));
    this.closePath();
  }
  pintar(i: number, rgb: [number, number, number]) {
    const k = i * 4;
    this.px[k] = rgb[0]; this.px[k + 1] = rgb[1]; this.px[k + 2] = rgb[2]; this.px[k + 3] = 255;
  }
  fillRect(x: number, y: number, w: number, h: number) {
    const rgb = Raster.cor(this.fillStyle);
    for (let r = Math.max(0, y | 0); r < Math.min(this.H, y + h); r++) {
      for (let c = Math.max(0, x | 0); c < Math.min(this.W, x + w); c++) this.pintar(r * this.W + c, rgb);
    }
  }
  fill() {
    const rgb = Raster.cor(this.fillStyle);
    const arestas: [Ponto, Ponto][] = [];
    for (const sub of this.subs) {
      for (let i = 0; i < sub.length; i++) {
        const a = sub[i], b = sub[(i + 1) % sub.length];
        if (a[1] !== b[1]) arestas.push(a[1] < b[1] ? [a, b] : [b, a]);
      }
    }
    if (!arestas.length) return;
    const y0 = Math.max(0, Math.floor(Math.min(...arestas.map((e) => e[0][1]))));
    const y1 = Math.min(this.H - 1, Math.ceil(Math.max(...arestas.map((e) => e[1][1]))));
    for (let r = y0; r <= y1; r++) {
      const yc = r + .5, xs: number[] = [];
      for (const [a, b] of arestas) {
        if (yc >= a[1] && yc < b[1]) xs.push(a[0] + (yc - a[1]) * (b[0] - a[0]) / (b[1] - a[1]));
      }
      xs.sort((u, v) => u - v);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const c0 = Math.max(0, Math.ceil(xs[k] - .5)), c1 = Math.min(this.W - 1, Math.floor(xs[k + 1] - .5));
        for (let c = c0; c <= c1; c++) this.pintar(r * this.W + c, rgb);
      }
    }
  }
  stroke() {
    const rgb = Raster.cor(this.strokeStyle);
    const m = this.lineWidth / 2, m2 = m * m;
    for (const sub of this.subs) {
      const pts: Ponto[] = sub.fechado ? [...sub, sub[0]] : sub;
      for (let i = 0; i < pts.length - (pts.length > 1 ? 1 : 0); i++) {
        const a = pts[i], b = pts[Math.min(i + 1, pts.length - 1)];
        const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy || 1e-9;
        const c0 = Math.max(0, Math.floor(Math.min(a[0], b[0]) - m)), c1 = Math.min(this.W - 1, Math.ceil(Math.max(a[0], b[0]) + m));
        const r0 = Math.max(0, Math.floor(Math.min(a[1], b[1]) - m)), r1 = Math.min(this.H - 1, Math.ceil(Math.max(a[1], b[1]) + m));
        for (let r = r0; r <= r1; r++) {
          for (let c = c0; c <= c1; c++) {
            const px = c + .5 - a[0], py = r + .5 - a[1];
            const t = Math.max(0, Math.min(1, (px * dx + py * dy) / L2));
            const ex = px - t * dx, ey = py - t * dy;
            if (ex * ex + ey * ey <= m2) this.pintar(r * this.W + c, rgb);
          }
        }
      }
    }
  }
  getImageData() { return {data: this.px}; }
}

function dist(a: Ponto, b: Ponto): number { return Math.hypot(a[0] - b[0], a[1] - b[1]); }

function comprimento(pts: Ponto[]): number {
  let m = 0;
  for (let i = 1; i < pts.length; i++) m += dist(pts[i - 1], pts[i]);
  return m;
}

export function dentroDe([x, y]: Ponto, anel: Anel): boolean {
  let d = false;
  for (let i = 0, j = anel.length - 1; i < anel.length; j = i++) {
    const [xi, yi] = anel[i], [xj, yj] = anel[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) d = !d;
  }
  return d;
}

// Ramer–Douglas–Peucker: tira o serrilhado da grade sem cortar canto de parede (tolerância baixa).
function simplificar(pts: Ponto[], tol: number): Ponto[] {
  if (pts.length < 3) return pts;
  const manter = new Uint8Array(pts.length);
  manter[0] = manter[pts.length - 1] = 1;
  const pilha: [number, number][] = [[0, pts.length - 1]];
  while (pilha.length) {
    const [i, j] = pilha.pop()!;
    const [ax, ay] = pts[i], [bx, by] = pts[j];
    const L = Math.hypot(bx - ax, by - ay) || 1;
    let m = -1, k = -1;
    for (let t = i + 1; t < j; t++) {
      const d = Math.abs((bx - ax) * (ay - pts[t][1]) - (ax - pts[t][0]) * (by - ay)) / L;
      if (d > m) { m = d; k = t; }
    }
    if (m > tol) { manter[k] = 1; pilha.push([i, k], [k, j]); }
  }
  return pts.filter((_, i) => manter[i]);
}
