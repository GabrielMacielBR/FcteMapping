/* Rotas a pé no campus, de fora para dentro dos prédios e entre andares.

   O campus vira uma grade de 50 cm (desenhada num canvas fora da tela) com o chão modelado
   (chao.geojson): calçada e caminho de concreto custam menos, brita e estacionamento um pouco
   mais, rua mais ainda (a rota usa a calçada e só atravessa quando compensa), grama, barro e
   mata mais caro; canteiro, quadra, piscina e prédio sem planta são obstáculo. Nos prédios com
   planta, corredor, hall, pátio, escada, rampa e elevador são andáveis; sala, laboratório,
   banheiro etc. também, mas caros (a rota só corta uma sala quando é o único jeito de chegar).

   As paredes da planta são o vão entre os blocos dos ambientes (10–15 cm), finas demais para a
   grade de 50 cm. Por isso cada andar de prédio tem também uma grade fina de 5 cm (só parede e
   vão de porta): um passo da grade grossa que cruza parede é proibido, e uma célula com o
   centro em cima da parede fica bloqueada. Assim a rota só passa de um ambiente para o outro
   pelas portas, e só entra no prédio por onde a planta é aberta.

   O A* acha o caminho de menor custo, com um custo extra perto de parede e obstáculo (a linha
   corre pelo meio do corredor e da porta). Depois a linha é "esticada": um trecho reto só
   substitui o caminho da grade se não cruza parede nem célula bloqueada, não pisa num chão mais
   caro e não chega mais perto da parede do que o caminho original (linha de visada).

   Troca de andar passa por escada, rampa ou elevador da planta (só rampa e elevador no modo
   acessível); quando há mais de uma, vence a de menor custo total (origem -> conector ->
   destino). Tudo roda no aparelho, sem servidor (num Web Worker, ver rotas_worker.ts). */
import type {Anel, Colecao, Feicao, Geometria, LngLat, Planta} from '../shared/tipos.ts';

type Ponto = [number, number];       // metros no plano local, ou pixel/célula
type Px = (q: LngLat) => Ponto;

/* Origem ou destino, como a interface descreve. */
export type Alvo =
  | {tipo: 'ponto'; lngLat: LngLat; nome?: string; predio?: string; andar?: number}
  | {tipo: 'sala'; predio: string; id: string; nome?: string}
  | {tipo: 'predio'; feicao: Feicao; nome?: string};

export interface Passo {icone: string; texto: string; metros?: number; andar?: number; predio?: string}
export interface Linha {
  type: 'Feature';
  properties: {andar: number; predio: string; ligacao: boolean};
  geometry: {type: 'LineString'; coordinates: LngLat[]};
}
export interface Rota {
  predios: string[]; metros: number; minutos: number; passos: Passo[]; linhas: Linha[];
  origem: LngLat; destino: LngLat; entrada?: string; andarDestino: number; predioDestino?: string; semAcesso?: string;
}
export type ResultadoRota = Rota | {erro: string; detalhe?: string};

/* Grade fina (5 cm) das paredes de um andar. */
interface Fina {c0: number; r0: number; c1: number; r1: number; fw: number; fh: number; m: Uint8Array; marquise: Uint8Array | null}
/* Grade grossa (50 cm): custo e classe de cada célula, mais o que o A* precisa. */
interface Grade {
  custo: Float32Array; classe: Uint8Array; finas: Fina[];
  arestas: Uint8Array; folga: Float32Array; ef: Float32Array; comp: Int32Array; tamanho: number[];
}
interface Ponta {
  andar: number; predio: Planta | null; plantaDoPredio?: Planta | null | ''; geom: Geometria; ponto: LngLat; nome: string;
  andavel?: boolean; sala?: boolean; contorno?: boolean; pontual?: boolean; erro?: undefined;
  entradas?: Geometria[];   // prédio como ponta: acessos do térreo (a rota sai/chega só por eles)
}
interface Par {baixo: Feicao; cima: Feicao; nome: string; categoria: string; trajeto?: Ponto[] | null}
interface Opcao {celulas?: number[]; pontual?: Ponto; semPorta?: boolean}
interface Fonte {celulas: number[]; g0: number}
interface Destino {celulas: number[]; termo?: number}
interface Caminho {celulas: number[]; custo: number; custoCaminho: number; alvo: number; fonte: number}
type Chao = Record<string, number>;
interface Perna {
  andar?: number; predio?: Planta | null; pontosM?: Ponto[]; classes?: number[]; chaos?: Chao[]; ligacao?: boolean;
  troca?: {de: number; para: number; via: Par}; erro?: string;
}
interface Pincel {
  ctx: Contexto2D;
  poligono: (geom: Geometria, v: number, bordaM?: number) => void;
  linha: (coords: LngLat[], larguraM: number, v: number) => void;
  contorno: (geom: Geometria, larguraM: number, v: number) => void;
  cor: (v: number) => string;
  W: number; H: number;
}

const CELULA = 0.5;            // metros por célula
const FINO = 0.05;             // metros por pixel da grade das paredes
const SUB = Math.round(CELULA / FINO);
const MARGEM = 40;             // metros em volta do lote do campus
const VELOCIDADE = 1.2;        // m/s a pé
const TROCA_ANDAR_S = 35;      // tempo de subir/descer um andar
const TROCA_CUSTO = TROCA_ANDAR_S * VELOCIDADE;  // o mesmo tempo, em metros de calçada
const ESPERA_ELEVADOR_S = 30;  // espera do elevador (só pesa fora do modo acessível)
const FOLGA_R = 1.25;          // até onde a parede "empurra" a rota para o meio (m)
const FOLGA_CUSTO = 0.6;       // custo extra por metro colado na parede
const FOLGA_MAX = 0.75;        // a linha esticada não precisa ficar mais longe que isso da parede

// Classe da célula (canal vermelho) -> custo por metro. 255 = bloqueado.
// O canvas suaviza as bordas: cada valor intermediário vale a classe mais próxima.
const CLASSES = [
  {cod: 0, custo: 2.4},     // grama, chão do lote
  {cod: 30, custo: 2.7},    // barro, jardim interno
  {cod: 45, custo: 4.0},    // mata
  {cod: 60, custo: 1.5},    // brita
  {cod: 80, custo: 1.6},    // estacionamento, praça
  {cod: 110, custo: 2.0},   // rua (atravessar é permitido, andar por ela não compensa)
  {cod: 130, custo: 3.5},   // rodovia: só se não houver outro jeito
  {cod: 150, custo: 1.0},   // calçada, caminho de pedestre
  {cod: 200, custo: 1.0},   // dentro do prédio: corredor, hall, pátio, escada
  {cod: 228, custo: 12.0},  // dentro de sala, laboratório, banheiro (só se não houver outro jeito)
  {cod: 255, custo: Infinity},
];
const CLASSE: Record<string, number> = {terra: 0, barro: 30, mata: 45, brita: 60, estacionamento: 80, rua: 110, rodovia: 130, calcada: 150, dentro: 200, sala: 228, bloqueio: 255};
const CUSTO = new Float32Array(256);
for (let v = 0; v < 256; v++) {
  CUSTO[v] = CLASSES.reduce((m, c) => (Math.abs(c.cod - v) < Math.abs(m.cod - v) ? c : m)).custo;
}
const CUSTO_MIN = Math.min(...CLASSES.map((c) => c.custo));  // para a heurística do A* (admissível)

// Jardim dentro do prédio é canteiro (os da rampa da UED, os do pátio da UAC): não se anda nele.
const ANDAVEL: Record<string, number> = {circulacao: 1, patio: 1, escada: 1, elevador: 1, rampa: 1};
const OBSTACULO_INTERNO = new Set(['vazio', 'jardim']);
const CONECTORES = ['escada', 'rampa', 'elevador'];
const CONECTORES_ACESSIVEIS = ['rampa', 'elevador'];
// Vizinhos: [dc, dr, distância, bit da aresta, deslocamento da célula dona da aresta]
// A aresta E (bit 1), S (2), SE (4) e SW (8) é guardada na célula de onde sai; as opostas, no vizinho.
const BIT_E = 1, BIT_S = 2, BIT_SE = 4, BIT_SW = 8;
const VIZ = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];

/* ---------------------------------------------------------------- projeção local */

export function criarMotor(campus: Colecao, plantas: Map<string, Planta>, chao: Colecao | null = null) {
  // A grade cobre o lote do campus inteiro (e a área construída, se for maior).
  const lote: Anel = campus.features.find((f) => f.properties.tipo === 'campus')?.geometry.coordinates[0] || [];
  let [[o, s], [l, n]] = campus.properties!.construido as [LngLat, LngLat];
  for (const [x, y] of lote) { o = Math.min(o, x); l = Math.max(l, x); s = Math.min(s, y); n = Math.max(n, y); }
  const lat0 = (s + n) / 2, lon0 = (o + l) / 2;
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180), ky = 110574;
  const meiaL = ((l - o) * kx) / 2 + MARGEM, meiaA = ((n - s) * ky) / 2 + MARGEM;
  const W = Math.ceil((2 * meiaL) / CELULA), H = Math.ceil((2 * meiaA) / CELULA), N = W * H;
  const paraM = ([lon, lat]: LngLat): Ponto => [(lon - lon0) * kx, (lat - lat0) * ky];
  const deM = ([x, y]: Ponto): LngLat => [lon0 + x / kx, lat0 + y / ky];
  // A célula (c, r) cobre o quadrado [c, c+1) x [r, r+1) do canvas; o centro é o ponto que o
  // canvas amostra. (Antes o centro era o canto, e a linha saía 25 cm deslocada da grade.)
  const paraC = ([x, y]: Ponto): Ponto => [Math.floor((x + meiaL) / CELULA), Math.floor((meiaA - y) / CELULA)];
  const deC = (c: number, r: number): Ponto => [(c + 0.5) * CELULA - meiaL, meiaA - (r + 0.5) * CELULA];
  const dentroGrade = (c: number, r: number) => c >= 0 && r >= 0 && c < W && r < H;
  const grades = new Map<string, Grade>();
  const finas = new Map<string, Fina | null>();

  /* ---------- paredes: grade fina de cada andar de cada prédio ---------- */

  // 1 = parede (dentro do prédio, fora de todo ambiente e de todo vão de porta).
  function paredesDe(p: Planta, andar: number): Fina | null {
    const chave = `${p.id}:${andar}`;
    if (finas.has(chave)) return finas.get(chave)!;
    const doAndar = p.doc.features.filter((f) => f.properties.andar === andar);
    const geoms = doAndar.filter((f) => f.properties.tipo === 'ambiente' || f.properties.tipo === 'piso').map((f) => f.geometry);
    if (andar === 0) geoms.push(p.predio.geometry);
    let xa = Infinity, xb = -Infinity, ya = Infinity, yb = -Infinity;
    for (const g of geoms) for (const anel of aneisDe(g)) for (const q of anel) {
      const [x, y] = paraM(q);
      xa = Math.min(xa, x); xb = Math.max(xb, x); ya = Math.min(ya, y); yb = Math.max(yb, y);
    }
    if (!(xa < xb)) { finas.set(chave, null); return null; }
    // Alinhada com a grade grossa: o pixel (fx0, fy0) é o canto de uma célula.
    const c0 = Math.max(0, Math.floor((xa - 1 + meiaL) / CELULA)), c1 = Math.min(W, Math.ceil((xb + 1 + meiaL) / CELULA));
    const r0 = Math.max(0, Math.floor((meiaA - yb - 1) / CELULA)), r1 = Math.min(H, Math.ceil((meiaA - ya + 1) / CELULA));
    const fw = (c1 - c0) * SUB, fh = (r1 - r0) * SUB;
    const ctx = novoContexto(fw, fh);
    const px: Px = (q) => { const [x, y] = paraM(q); return [(x + meiaL) / FINO - c0 * SUB, (meiaA - y) / FINO - r0 * SUB]; };
    const caminho = (g: Geometria, fechar: boolean) => {
      ctx.beginPath();
      for (const anel of aneisDe(g)) { anel.forEach((q, i) => ctx[i ? 'lineTo' : 'moveTo'](...px(q))); if (fechar) ctx.closePath(); }
    };
    ctx.fillStyle = 'rgb(0,0,0)';
    ctx.fillRect(0, 0, fw, fh);
    ctx.fillStyle = 'rgb(255,0,0)';
    // Dentro do prédio = contorno do OSM somado ao piso da própria planta: onde a planta do CAD
    // passa um pouco para fora do contorno do OSM, as paredes dela continuam valendo.
    // O piso entra recuado 50 cm da borda (a fachada e as entradas seguem o contorno do OSM).
    const aberta = andar === 0 && p.predio.properties.ao_ar_livre;
    if (aberta) {
      // Praça a céu aberto: "dentro" são só os containers (com a parede em volta), não a praça.
      ctx.strokeStyle = 'rgb(255,0,0)'; ctx.lineWidth = 0.3 / FINO; ctx.lineJoin = 'round';
      for (const f of doAndar) {
        if (f.properties.tipo !== 'ambiente' || ABERTOS_PARA_FORA.has(f.properties.categoria) || f.properties.categoria === 'circulacao') continue;
        caminho(f.geometry, true); ctx.fill('evenodd'); ctx.stroke();
      }
    } else if (andar === 0) {
      const pisos = doAndar.filter((f) => f.properties.tipo === 'piso');
      for (const f of pisos) { caminho(f.geometry, true); ctx.fill('evenodd'); }
      ctx.strokeStyle = 'rgb(0,0,0)'; ctx.lineWidth = 1.0 / FINO; ctx.lineJoin = 'round';
      for (const f of pisos) { caminho(f.geometry, true); ctx.stroke(); }
      ctx.fillStyle = 'rgb(255,0,0)';
      // Só o anel externo: o pátio interno (furo no OSM) é coberto pela planta (jardim, passeio)
      // e a borda do jardim rebaixado também é "parede" para a rota.
      const externos: Anel[] = p.predio.geometry.type === 'Polygon' ? [p.predio.geometry.coordinates[0]] : p.predio.geometry.coordinates.map((pl: Anel[]) => pl[0]);
      ctx.beginPath();
      for (const anel of externos) { anel.forEach((q, i) => ctx[i ? 'lineTo' : 'moveTo'](...px(q))); ctx.closePath(); }
      ctx.fill('nonzero');
    } else ctx.fillRect(0, 0, fw, fh);
    ctx.fillStyle = 'rgb(0,0,0)'; ctx.strokeStyle = 'rgb(0,0,0)';
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    for (const f of doAndar) {
      const t = f.properties.tipo;
      if (t !== 'ambiente' && t !== 'porta') continue;
      caminho(f.geometry, true); ctx.fill('evenodd');
      // Vão de porta (retângulo fino): engrossa 6 cm para cada lado, só atravessando a parede
      // (para encostar nos dois ambientes), sem esticar o vão para dentro do batente.
      if (t === 'porta') {
        const anel = aneisDe(f.geometry)[0].map(px);
        if (anel.length >= 5) {
          const [p0, p1, p2, p3] = anel;
          const l01 = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]), l12 = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
          const meio = (u: Ponto, v: Ponto): Ponto => [(u[0] + v[0]) / 2, (u[1] + v[1]) / 2];
          const [a, b] = l01 < l12 ? [meio(p0, p1), meio(p2, p3)] : [meio(p1, p2), meio(p3, p0)];
          ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b);
          ctx.lineCap = 'butt'; ctx.lineWidth = Math.min(l01, l12) + 0.12 / FINO; ctx.stroke(); ctx.lineCap = 'round';
        }
      }
    }
    // A planta não desenha a porta do elevador: uma faixa de 60 cm em volta liga a cabine.
    for (const f of doAndar) {
      if (f.properties.tipo === 'ambiente' && f.properties.categoria === 'elevador') { caminho(f.geometry, true); ctx.lineWidth = 1.2 / FINO; ctx.stroke(); }
    }
    const dados = ctx.getImageData(0, 0, fw, fh).data;
    const m = new Uint8Array(fw * fh);
    for (let i = 0; i < fw * fh; i++) m[i] = dados[i * 4] > 127 ? 1 : 0;
    abrirFrestas(doAndar, m, fw, fh, px);
    for (const [a, b] of pesDeRampa(p, andar)) {
      const c = novoContexto(fw, fh);
      c.fillStyle = 'rgb(0,0,0)'; c.fillRect(0, 0, fw, fh);
      c.strokeStyle = 'rgb(255,0,0)'; c.lineWidth = PE_RAMPA_L / FINO; c.lineCap = 'round';
      c.beginPath(); c.moveTo(...px(a)); c.lineTo(...px(b)); c.stroke();
      const d = c.getImageData(0, 0, fw, fh).data;
      for (let i = 0; i < fw * fh; i++) if (d[i * 4] > 127) m[i] = 0;
    }
    const marquise = andar === 0 && !aberta ? abrirMarquise(doAndar, m, fw, fh, px, p.predio.geometry) : null;
    // Parede em diagonal vira escadinha de pixels que só se tocam na quina: fecha a quina
    // (parede ligada em 4 direções), senão uma linha passaria entre dois pixels.
    for (let r = 0; r + 1 < fh; r++) {
      for (let c = 0; c + 1 < fw; c++) {
        const i = r * fw + c;
        const a = m[i], b = m[i + 1], d = m[i + fw], e = m[i + fw + 1];
        if (a && e && !b && !d) m[i + 1] = 2;
        else if (b && d && !a && !e) m[i] = 2;
      }
    }
    for (let i = 0; i < fw * fh; i++) if (m[i]) m[i] = 1;
    if (andar === 0 && !aberta) fecharFachada(doAndar, m, fw, fh, caminho, px);
    // 2 = a até 10 cm da parede: a linha esticada não passa raspando no batente.
    for (let volta = 0; volta < 2; volta++) {
      const v = volta ? 3 : 2, antes = volta ? 2 : 1;
      for (let r = 0; r < fh; r++) {
        for (let c = 0; c < fw; c++) {
          const i = r * fw + c;
          if (m[i]) continue;
          if ((c > 0 && m[i - 1] && m[i - 1] <= antes) || (c + 1 < fw && m[i + 1] && m[i + 1] <= antes)
            || (r > 0 && m[i - fw] && m[i - fw] <= antes) || (r + 1 < fh && m[i + fw] && m[i + fw] <= antes)) m[i] = v;
        }
      }
    }
    const fina: Fina = {c0, r0, c1, r1, fw, fh, m, marquise};
    finas.set(chave, fina);
    return fina;
  }

  /* Pé de rampa cercado de canteiro: a rampa oeste da UED começa na ponta do corredor, mas a
     planta põe uma ponta de jardim entre as duas e não desenha a passagem. Liga o pé (peça mais
     baixa do tabuleiro) ao ponto mais perto da circulação, se estiver a até 2,5 m.
     Devolve pares [pé, ponto da circulação] em lon/lat. */
  const PE_RAMPA_L = 1.2, PE_RAMPA_MAX = 2.5;
  const pesCache = new Map<string, [LngLat, LngLat][]>();
  function pesDeRampa(p: Planta, andar: number): [LngLat, LngLat][] {
    const chave = `${p.id}:${andar}`;
    if (pesCache.has(chave)) return pesCache.get(chave)!;
    const out: [LngLat, LngLat][] = [];
    const doAndar = p.doc.features.filter((f) => f.properties.andar === andar);
    const circ = doAndar.filter((f) => f.properties.tipo === 'ambiente' && ['circulacao', 'patio'].includes(f.properties.categoria));
    const ids = new Set(doAndar.filter((f) => f.properties.tipo === 'ambiente' && f.properties.categoria === 'rampa' && f.properties.rampa_id).map((f) => f.properties.rampa_id));
    for (const rid of ids) {
      const pecas = doAndar.filter((f) => f.properties.tipo === 'rampa_trecho' && f.properties.rampa_id === rid && !f.properties.modelo_id
        && (!f.properties.parte_escada || f.properties.parte_escada === 'tabuleiro'));
      if (!pecas.length) continue;
      const baixa = pecas.reduce((u, v) => (v.properties.altura_m < u.properties.altura_m ? v : u));
      const pe = paraM(centroAnel(baixa.geometry));
      let melhor: Ponto | null = null, md = PE_RAMPA_MAX;
      for (const f of circ) {
        for (const anel of aneisDe(f.geometry)) {
          for (let i = 0; i + 1 < anel.length; i++) {
            const a = paraM(anel[i]), b = paraM(anel[i + 1]);
            const dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy || 1e-9;
            const t = Math.max(0, Math.min(1, ((pe[0] - a[0]) * dx + (pe[1] - a[1]) * dy) / L2));
            const q: Ponto = [a[0] + t * dx, a[1] + t * dy], dd = dist(pe, q);
            if (dd < md) { md = dd; melhor = q; }
          }
        }
      }
      if (!melhor) continue;
      // Entra 40 cm na circulação, para cobrir o vão da parede.
      const u: Ponto = [(melhor[0] - pe[0]) / (md || 1), (melhor[1] - pe[1]) / (md || 1)];
      out.push([deM(pe), deM([melhor[0] + u[0] * 0.4, melhor[1] + u[1] * 0.4])]);
    }
    pesCache.set(chave, out);
    return out;
  }

  // Máscara 0/1 (fw x fh) das geometrias pintadas, cheias e com traço de `larguraM` em volta.
  function mascara(fw: number, fh: number, px: Px, geoms: Geometria[], larguraM = 0): Uint8Array {
    const c = novoContexto(fw, fh);
    c.fillStyle = 'rgb(0,0,0)'; c.fillRect(0, 0, fw, fh);
    c.fillStyle = 'rgb(255,0,0)'; c.strokeStyle = 'rgb(255,0,0)';
    c.lineJoin = 'round'; c.lineCap = 'round';
    for (const g of geoms) {
      c.beginPath();
      for (const anel of aneisDe(g)) { anel.forEach((q, i) => c[i ? 'lineTo' : 'moveTo'](...px(q))); c.closePath(); }
      c.fill('evenodd');
      if (larguraM) { c.lineWidth = larguraM / FINO; c.stroke(); }
    }
    const d = c.getImageData(0, 0, fw, fh).data;
    const r = new Uint8Array(fw * fh);
    for (let i = 0; i < fw * fh; i++) r[i] = d[i * 4] > 127 ? 1 : 0;
    return r;
  }

  /* Fresta de desenho não é parede: a planta do CAD separa hall, corredor, escada e pátio por um
     traço fino (troca de piso, linha de vidro), e o vão de 2 a 18 cm entre os dois blocos virava
     parede na grade fina. Entre dois ambientes de circulação, um vão de até 20 cm sem polígono de
     parede do CAD (tipo "parede") é passagem. Sala continua só pela porta. */
  const LIGA_FRESTA = new Set(['circulacao', 'patio', 'escada', 'elevador', 'rampa']);
  const FRESTA_R = 2;  // pixels (10 cm) para cada lado
  function abrirFrestas(doAndar: Feicao[], m: Uint8Array, fw: number, fh: number, px: Px): void {
    const andaveis = doAndar.filter((f) => f.properties.tipo === 'ambiente' && LIGA_FRESTA.has(f.properties.categoria));
    if (andaveis.length < 2 || andaveis.length > 250) return;
    // Rótulo de cada ambiente no canal vermelho, com verde = 255 - vermelho: pixel de borda
    // suavizado pelo canvas (misturado com o fundo preto) não soma 255 e é descartado.
    const c = novoContexto(fw, fh);
    c.fillStyle = 'rgb(0,0,0)'; c.fillRect(0, 0, fw, fh);
    andaveis.forEach((f, k) => {
      c.fillStyle = `rgb(${k + 1},${254 - k},0)`;
      c.beginPath();
      for (const anel of aneisDe(f.geometry)) { anel.forEach((q, i) => c[i ? 'lineTo' : 'moveTo'](...px(q))); c.closePath(); }
      c.fill('evenodd');
    });
    const d = c.getImageData(0, 0, fw, fh).data;
    const rot = new Uint8Array(fw * fh);
    for (let i = 0; i < fw * fh; i++) { const r = d[i * 4]; if (r && r + d[i * 4 + 1] === 255) rot[i] = r; }
    const real = mascara(fw, fh, px, doAndar.filter((f) => f.properties.tipo === 'parede').map((f) => f.geometry), 0.04);
    const abrir: number[] = [];
    for (let y = 0; y < fh; y++) {
      for (let x = 0; x < fw; x++) {
        const i = y * fw + x;
        if (m[i] !== 1 || real[i]) continue;
        let a = 0, b = 0;
        for (let dy = -FRESTA_R; dy <= FRESTA_R && !b; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= fh) continue;
          for (let dx = -FRESTA_R; dx <= FRESTA_R; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= fw || dx * dx + dy * dy > FRESTA_R * FRESTA_R) continue;
            const v = rot[yy * fw + xx];
            if (!v) continue;
            if (!a) a = v; else if (v !== a) { b = v; break; }
          }
        }
        if (b) abrir.push(i);
      }
    }
    for (const i of abrir) m[i] = 0;
  }

  /* Marquise de entrada: a parte do contorno do prédio (OSM) que a planta não cobre, em frente a
     um acesso marcado ("entrada"), é chão coberto que liga a porta à calçada (entrada recuada do
     Hall Sul e área coberta do Hall Norte, na UED). Fora da planta, até 6 m do acesso, e longe
     (12,5 cm) de todo ambiente que não é acesso. Devolve a máscara (a grade grossa vira calçada). */
  function abrirMarquise(doAndar: Feicao[], m: Uint8Array, fw: number, fh: number, px: Px, contornoPredio: Geometria): Uint8Array | null {
    const amb = doAndar.filter((f) => f.properties.tipo === 'ambiente' || f.properties.tipo === 'porta');
    const acessos = amb.filter((f) => f.properties.entrada);
    if (!acessos.length) return null;
    const perto = mascara(fw, fh, px, acessos.map((f) => f.geometry), 12);
    const outros = mascara(fw, fh, px, amb.filter((f) => !f.properties.entrada).map((f) => f.geometry), 0.25);
    const dentroPlanta = mascara(fw, fh, px, amb.map((f) => f.geometry));
    const externos: Geometria[] = contornoPredio.type === 'Polygon' ? [{type: 'Polygon', coordinates: [contornoPredio.coordinates[0]]}]
      : contornoPredio.coordinates.map((pl: Anel[]) => ({type: 'Polygon', coordinates: [pl[0]]}));
    const noPredio = mascara(fw, fh, px, externos);
    const res = new Uint8Array(fw * fh);
    let n = 0;
    for (let i = 0; i < fw * fh; i++) {
      if (m[i] === 1 && perto[i] && noPredio[i] && !outros[i]) {
        m[i] = 0;
        if (!dentroPlanta[i]) { res[i] = 1; n++; }
      }
    }
    return n ? res : null;
  }

  /* Fachada fechada no térreo: as plantas do PDF não desenham porta na fachada, e o corredor
     encostado nela ficava aberto para fora em toda a extensão (a rota entrava pela janela).
     Uma faixa de 35 cm na borda externa da planta vira parede, menos nos acessos: ambiente com
     "entrada" (hall de acesso marcado na config), pátio, jardim e rampa (abertos) e vão de porta. */
  const ABERTOS_PARA_FORA = new Set(['patio', 'jardim', 'rampa']);
  function fecharFachada(doAndar: Feicao[], m: Uint8Array, fw: number, fh: number, _caminho: unknown, px: Px): void {
    const pecas = doAndar.filter((f) => f.properties.tipo === 'ambiente' || f.properties.tipo === 'porta');
    if (!pecas.length) return;
    const pintar = (lista: Feicao[], larguraM: number) => {
      const c = novoContexto(fw, fh);
      c.fillStyle = 'rgb(0,0,0)'; c.fillRect(0, 0, fw, fh);
      c.fillStyle = 'rgb(255,0,0)'; c.strokeStyle = 'rgb(255,0,0)';
      c.lineWidth = larguraM / FINO; c.lineJoin = 'round'; c.lineCap = 'round';
      for (const f of lista) {
        c.beginPath();
        for (const anel of aneisDe(f.geometry)) { anel.forEach((q, i) => c[i ? 'lineTo' : 'moveTo'](...px(q))); c.closePath(); }
        c.fill('evenodd'); c.stroke();
      }
      const d = c.getImageData(0, 0, fw, fh).data;
      const r = new Uint8Array(fw * fh);
      for (let i = 0; i < fw * fh; i++) r[i] = d[i * 4] > 127 ? 1 : 0;
      return r;
    };
    // Planta com os vãos de parede fechados (traço de 25 cm): o que sobra é o lado de fora.
    const planta = pintar(pecas, 0.25);
    // Abre para fora: acesso marcado ("entrada"), vão de porta interno e, nos prédios sem
    // "entrada_unica", pátio, jardim e rampa. Porta "externa" lida do PDF só abre em planta feita
    // à mão (na UED e na UAC elas são basculantes e janelas, não porta).
    const unica = pecas.some((f) => f.properties.entrada_unica);
    const comLista = pecas.some((f) => f.properties.entrada);
    const abre = (f: Feicao) => {
      const p = f.properties;
      if (p.entrada) return true;
      // Prédio com entrada única (UED, UAC): só os acessos cadastrados abrem a fachada.
      if (unica) return false;
      if (p.tipo === 'porta') return !(comLista && p.externa);
      return !unica && ABERTOS_PARA_FORA.has(p.categoria);
    };
    const abertos = pintar(pecas.filter(abre), 0.5);
    // Dilata o "fora" 35 cm (quadrado, em duas passadas separáveis).
    const R = Math.round(0.35 / FINO);
    const fora = new Uint8Array(fw * fh);
    for (let i = 0; i < fw * fh; i++) fora[i] = planta[i] ? 0 : 1;
    const tmp = new Uint8Array(fw * fh);
    for (let y = 0; y < fh; y++) {
      let ult = -1e9;
      for (let x = 0; x < fw; x++) { if (fora[y * fw + x]) ult = x; tmp[y * fw + x] = x - ult <= R ? 1 : 0; }
      ult = 1e9;
      for (let x = fw - 1; x >= 0; x--) { if (fora[y * fw + x]) ult = x; if (ult - x <= R) tmp[y * fw + x] = 1; }
    }
    const perto = new Uint8Array(fw * fh);
    for (let x = 0; x < fw; x++) {
      let ult = -1e9;
      for (let y = 0; y < fh; y++) { if (tmp[y * fw + x]) ult = y; perto[y * fw + x] = y - ult <= R ? 1 : 0; }
      ult = 1e9;
      for (let y = fh - 1; y >= 0; y--) { if (tmp[y * fw + x]) ult = y; if (ult - y <= R) perto[y * fw + x] = 1; }
    }
    for (let i = 0; i < fw * fh; i++) if (planta[i] && perto[i] && !abertos[i]) m[i] = 1;
  }

  // Ponto (em metros) em cima de parede? Com `rente`, também a até 10 cm dela.
  function naParede(finasG: Fina[], x: number, y: number, rente = false): boolean {
    for (const f of finasG) {
      const fx = Math.floor((x + meiaL) / FINO) - f.c0 * SUB, fy = Math.floor((meiaA - y) / FINO) - f.r0 * SUB;
      // Prédios vizinhos têm caixas que se sobrepõem: confere todas (antes parava na primeira).
      if (fx >= 0 && fy >= 0 && fx < f.fw && fy < f.fh) { const v = f.m[fy * f.fw + fx]; if (v === 1 || (rente && v > 1)) return true; }
    }
    return false;
  }

  /* ---------- desenho da grade ---------- */

  function desenhar(chave: string, pintar: (p: Pincel) => void, finasG: Fina[]): Grade {
    if (grades.has(chave)) return grades.get(chave)!;
    const ctx = novoContexto(W, H);
    const px: Px = (p) => {
      const [x, y] = paraM(p);
      return [(x + meiaL) / CELULA, (meiaA - y) / CELULA];
    };
    const cor = (v: number) => `rgb(${v},0,0)`;
    const poligono = (geom: Geometria, v: number, bordaM = 0) => {
      ctx.beginPath();
      for (const anel of aneisDe(geom)) { anel.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](...px(p))); ctx.closePath(); }
      ctx.fillStyle = cor(v);
      ctx.fill('evenodd');
      if (bordaM) { ctx.strokeStyle = cor(v); ctx.lineWidth = bordaM / CELULA; ctx.lineJoin = 'round'; ctx.stroke(); }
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
      ctx.beginPath();
      for (const anel of aneisDe(geom).slice(0, 1)) anel.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](...px(p)));
      ctx.closePath();
      ctx.strokeStyle = cor(v);
      ctx.lineWidth = larguraM / CELULA;
      ctx.lineJoin = 'round';
      ctx.stroke();
    };
    pintar({ctx, poligono, linha, contorno, cor, W, H});
    const dados = ctx.getImageData(0, 0, W, H).data;
    const custo = new Float32Array(N);
    const classe = new Uint8Array(N);
    for (let i = 0; i < N; i++) { classe[i] = dados[i * 4]; custo[i] = CUSTO[dados[i * 4]]; }
    // Marquise de entrada (fora da planta, dentro do contorno do prédio): calçada coberta.
    for (const f of finasG) {
      if (!f.marquise) continue;
      for (let r = f.r0; r < f.r1; r++) {
        for (let c = f.c0; c < f.c1; c++) {
          const fx = (c - f.c0) * SUB + (SUB >> 1), fy = (r - f.r0) * SUB + (SUB >> 1);
          if (f.marquise[fy * f.fw + fx]) { const i = r * W + c; classe[i] = CLASSE.calcada; custo[i] = CUSTO[CLASSE.calcada]; }
        }
      }
    }
    const grade = {custo, classe, finas: finasG} as Grade;
    prepararParedes(grade);
    prepararFolga(grade);
    prepararComponentes(grade);
    grades.set(chave, grade);
    return grade;
  }

  // Célula com o centro em cima da parede fica bloqueada; passo que cruza parede, proibido.
  function prepararParedes(grade: Grade): void {
    const {custo, finas: fs} = grade;
    const arestas = new Uint8Array(N);
    grade.arestas = arestas;
    for (const f of fs) {
      for (let r = f.r0; r < f.r1; r++) {
        for (let c = f.c0; c < f.c1; c++) {
          const fx = (c - f.c0) * SUB + (SUB >> 1), fy = (r - f.r0) * SUB + (SUB >> 1);
          if (f.m[fy * f.fw + fx] === 1) custo[r * W + c] = Infinity;
        }
      }
      // Cada passo é amostrado a cada 2,5 cm (metade do pixel fino): parede de 10 cm não escapa.
      const cruza = (c: number, r: number, dc: number, dr: number) => {
        const ax = (c - f.c0) * SUB + SUB / 2, ay = (r - f.r0) * SUB + SUB / 2;
        const passos = (dc && dr ? 2 : 1) * SUB * 2;
        for (let k = 1; k < passos; k++) {
          const fx = Math.floor(ax + (dc * SUB * k) / passos), fy = Math.floor(ay + (dr * SUB * k) / passos);
          if (fx < 0 || fy < 0 || fx >= f.fw || fy >= f.fh) continue;
          if (f.m[fy * f.fw + fx] === 1) return true;
        }
        return false;
      };
      for (let r = f.r0; r < f.r1; r++) {
        for (let c = f.c0; c < f.c1; c++) {
          const i = r * W + c;
          if (custo[i] === Infinity) continue;
          let b = 0;
          if (c + 1 < W && custo[i + 1] < Infinity && cruza(c, r, 1, 0)) b |= BIT_E;
          if (r + 1 < H && custo[i + W] < Infinity && cruza(c, r, 0, 1)) b |= BIT_S;
          if (c + 1 < W && r + 1 < H && custo[i + W + 1] < Infinity && cruza(c, r, 1, 1)) b |= BIT_SE;
          if (c > 0 && r + 1 < H && custo[i + W - 1] < Infinity && cruza(c, r, -1, 1)) b |= BIT_SW;
          arestas[i] |= b;
        }
      }
    }
  }

  // Pode dar o passo (dc, dr) a partir da célula i? (sem parede, sem cortar quina)
  function passoLivre(grade: Grade, i: number, c: number, r: number, dc: number, dr: number): boolean {
    const cc = c + dc, rr = r + dr;
    if (cc < 0 || rr < 0 || cc >= W || rr >= H) return false;
    const {custo, arestas} = grade, j = rr * W + cc;
    if (custo[j] === Infinity) return false;
    if (dc && dr && (custo[r * W + cc] === Infinity || custo[rr * W + c] === Infinity)) return false;
    let dono: number, bit: number;
    if (dr === 0) { dono = dc > 0 ? i : j; bit = BIT_E; }
    else if (dc === 0) { dono = dr > 0 ? i : j; bit = BIT_S; }
    else if (dc === dr) { dono = dr > 0 ? i : j; bit = BIT_SE; }
    else { dono = dr > 0 ? i : j; bit = BIT_SW; }
    return !(arestas[dono] & bit);
  }

  // Distância (m) até a parede ou obstáculo mais perto, e o custo efetivo com a folga.
  function prepararFolga(grade: Grade): void {
    const {custo, arestas} = grade;
    const d = new Float32Array(N).fill(1e9);
    for (let i = 0; i < N; i++) {
      if (custo[i] === Infinity) d[i] = -CELULA / 2;
      else if (arestas[i]) d[i] = CELULA / 2;
    }
    // Quem é dono de aresta de parede vizinha também encosta na parede.
    for (let i = 0; i < N; i++) {
      const a = arestas[i];
      if (!a) continue;
      if (a & BIT_E) d[i + 1] = Math.min(d[i + 1], CELULA / 2);
      if (a & BIT_S) d[i + W] = Math.min(d[i + W], CELULA / 2);
      if (a & BIT_SE) d[i + W + 1] = Math.min(d[i + W + 1], CELULA / 2);
      if (a & BIT_SW) d[i + W - 1] = Math.min(d[i + W - 1], CELULA / 2);
    }
    const a1 = CELULA, a2 = CELULA * Math.SQRT2;
    for (let r = 0; r < H; r++) {
      for (let c = 0; c < W; c++) {
        const i = r * W + c;
        let v = d[i];
        if (c > 0) v = Math.min(v, d[i - 1] + a1);
        if (r > 0) {
          v = Math.min(v, d[i - W] + a1);
          if (c > 0) v = Math.min(v, d[i - W - 1] + a2);
          if (c + 1 < W) v = Math.min(v, d[i - W + 1] + a2);
        }
        d[i] = v;
      }
    }
    for (let r = H - 1; r >= 0; r--) {
      for (let c = W - 1; c >= 0; c--) {
        const i = r * W + c;
        let v = d[i];
        if (c + 1 < W) v = Math.min(v, d[i + 1] + a1);
        if (r + 1 < H) {
          v = Math.min(v, d[i + W] + a1);
          if (c + 1 < W) v = Math.min(v, d[i + W + 1] + a2);
          if (c > 0) v = Math.min(v, d[i + W - 1] + a2);
        }
        d[i] = v;
      }
    }
    const ef = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const extra = d[i] < FOLGA_R ? FOLGA_CUSTO * (1 - Math.max(0, d[i]) / FOLGA_R) : 0;
      ef[i] = custo[i] + extra;
    }
    grade.folga = d;
    grade.ef = ef;
  }

  // Pedaços ligados da grade (para não procurar caminho entre lugares sem ligação).
  function prepararComponentes(grade: Grade): void {
    const comp = new Int32Array(N).fill(-1), tam: number[] = [];
    const fila = new Int32Array(N);
    let nc = 0;
    for (let s = 0; s < N; s++) {
      if (comp[s] >= 0 || grade.custo[s] === Infinity) continue;
      let ini = 0, fim = 0;
      fila[fim++] = s; comp[s] = nc;
      while (ini < fim) {
        const i = fila[ini++], c = i % W, r = (i / W) | 0;
        for (const [dc, dr] of VIZ) {
          if (!passoLivre(grade, i, c, r, dc, dr)) continue;
          const j = (r + dr) * W + c + dc;
          if (comp[j] < 0) { comp[j] = nc; fila[fim++] = j; }
        }
      }
      tam.push(fim); nc++;
    }
    grade.comp = comp;
    grade.tamanho = tam;
  }

  // Andar 0: o campus inteiro, com os térreos das plantas encaixados nos prédios.
  function gradeTerreo(acessivel: boolean): Grade {
    const fs = [...plantas.values()].map((p) => paredesDe(p, 0)).filter((f): f is Fina => Boolean(f));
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
        // Praça a céu aberto com planta (containers): só os containers bloqueiam (vêm da planta).
        if (['predio', 'piscina', 'quadra'].includes(f.properties.tipo) && !f.properties.ao_ar_livre) poligono(f.geometry, CLASSE.bloqueio);
      }
      for (const p of plantas.values()) pintarAndar(p, 0, poligono, acessivel, contorno, linha);
      // O canteiro não deve virar atalho, mesmo quando cobre um antigo estacionamento.
      for (const f of chaoTipo('area_obra')) if (f.properties.interditada) poligono(f.geometry, CLASSE.bloqueio);
    }, fs);
  }

  // Andar de cima: só aquele prédio; o resto é vazio.
  function gradeAndar(p: Planta, andar: number, acessivel: boolean): Grade {
    const f = paredesDe(p, andar);
    return desenhar(`${p.id}:${andar}:${acessivel ? 'a' : ''}`, ({ctx, poligono, contorno, linha, cor}) => {
      ctx.fillStyle = cor(255);
      ctx.fillRect(0, 0, W, H);
      pintarAndar(p, andar, poligono, acessivel, contorno, linha);
    }, f ? [f] : []);
  }

  function pintarAndar(p: Planta, andar: number, poligono: Pincel['poligono'], acessivel: boolean, contorno?: Pincel['contorno'], linha: Pincel['linha'] | null = null): void {
    const doAndar = p.doc.features.filter((f) => f.properties.andar === andar);
    const amb = doAndar.filter((f) => f.properties.tipo === 'ambiente');
    // Cada ambiente é pintado com 30 cm de borda: cobre o vão da parede (quem barra a passagem
    // é a grade fina). Salas primeiro, o andável por cima, as portas por último.
    for (const f of amb) if (!(f.properties.categoria in ANDAVEL)) poligono(f.geometry, CLASSE.sala, 0.3);
    for (const f of amb) {
      const cat = f.properties.categoria;
      if (!(cat in ANDAVEL) || (acessivel && cat === 'escada')) continue;
      poligono(f.geometry, ANDAVEL[cat] > 1 ? CLASSE.barro : CLASSE.dentro, 0.3);
    }
    if (acessivel) for (const f of amb) if (f.properties.categoria === 'escada') poligono(f.geometry, CLASSE.bloqueio);
    for (const f of amb) if (OBSTACULO_INTERNO.has(f.properties.categoria)) poligono(f.geometry, CLASSE.bloqueio);
    for (const f of doAndar) if (f.properties.tipo === 'porta') poligono(f.geometry, CLASSE.dentro, 0.3);
    if (linha) for (const [a, b] of pesDeRampa(p, andar)) linha([a, b], PE_RAMPA_L, CLASSE.dentro);
    // A planta não desenha a porta do elevador: uma faixa de 60 cm em volta liga a cabine
    // ao corredor (no modo acessível, a escada em volta dele fica bloqueada).
    if (contorno) {
      for (const f of amb) if (f.properties.categoria === 'elevador') contorno(f.geometry, 1.2, CLASSE.dentro);
    }
  }

  /* ---------- busca de caminho ---------- */

  // Célula livre mais perto de (c, r), dentro do raio; `aceita(i)` filtra (ex.: o pedaço certo da grade).
  function maisPerto(grade: Grade, [c, r]: Ponto, raioM = 40, aceita: ((i: number) => boolean) | null = null): Ponto | null {
    const lim = Math.ceil(raioM / CELULA);
    const ok = (cc: number, rr: number) => dentroGrade(cc, rr) && grade.custo[rr * W + cc] < Infinity && (!aceita || aceita(rr * W + cc));
    if (ok(c, r)) return [c, r];
    let melhor: Ponto | null = null, md = Infinity;
    for (let d = 1; d <= lim; d++) {
      if (melhor && (d - 1) * (d - 1) > md) break;
      for (let i = -d; i <= d; i++) {
        for (const [cc, rr] of [[c + i, r - d], [c + i, r + d], [c - d, r + i], [c + d, r + i]] as Ponto[]) {
          if (ok(cc, rr)) { const dd = (cc - c) ** 2 + (rr - r) ** 2; if (dd < md) { md = dd; melhor = [cc, rr]; } }
        }
      }
    }
    return melhor;
  }

  // Memória do A*, reaproveitada entre buscas (marca de geração em vez de limpar tudo).
  const mem = {g: new Float64Array(N), de: new Int32Array(N), marca: new Uint32Array(N), fechado: new Uint32Array(N), ger: 0,
    heapI: new Int32Array(1 << 16), heapP: new Float64Array(1 << 16), alvo: new Int32Array(N).fill(-1)};

  /* A* em 8 direções, com várias saídas e várias chegadas.
     fontes: [{celulas: [i...], g0}] -- todas começam juntas, cada uma com seu custo inicial.
     alvos:  [{celulas: [i...], termo}] -- chegar num alvo custa ainda `termo` (o resto da rota).
     Devolve o caminho de menor custo total, com qual fonte e qual alvo ele usa. */
  function astar(grade: Grade, fontes: Fonte[], alvos: Destino[]): Caminho | null {
    const {ef, custo} = grade;
    const ger = ++mem.ger;
    if (ger === 0xffffffff) { mem.marca.fill(0); mem.fechado.fill(0); mem.ger = 1; }
    const {g, de, marca, fechado, alvo} = mem;
    let heapI = mem.heapI, heapP = mem.heapP, tamHeap = 0;
    // Heurística: distância até o círculo que contém cada alvo, mais o termo daquele alvo.
    const circ = alvos.map((a) => {
      let sc = 0, sr = 0;
      for (const i of a.celulas) { sc += i % W; sr += (i / W) | 0; }
      const cc = sc / a.celulas.length, rc = sr / a.celulas.length;
      let raio = 0;
      for (const i of a.celulas) raio = Math.max(raio, Math.hypot(i % W - cc, ((i / W) | 0) - rc));
      return [cc, rc, raio + 1e-6, a.termo || 0];
    });
    const h = (i: number) => {
      const c = i % W, r = (i / W) | 0;
      let m = Infinity;
      for (const [cc, rc, raio, t] of circ) m = Math.min(m, Math.max(0, Math.hypot(c - cc, r - rc) - raio) * CELULA * CUSTO_MIN + t);
      return m;
    };
    const push = (i: number, p: number) => {
      if (tamHeap === heapI.length) {
        const ni = new Int32Array(heapI.length * 2), np = new Float64Array(heapI.length * 2);
        ni.set(heapI); np.set(heapP); heapI = mem.heapI = ni; heapP = mem.heapP = np;
      }
      let k = tamHeap++;
      while (k > 0) {
        const pai = (k - 1) >> 1;
        if (heapP[pai] <= p) break;
        heapI[k] = heapI[pai]; heapP[k] = heapP[pai]; k = pai;
      }
      heapI[k] = i; heapP[k] = p;
    };
    const pop = () => {
      const topo = heapI[0];
      const ui = heapI[--tamHeap], up = heapP[tamHeap];
      let k = 0;
      for (;;) {
        const a = 2 * k + 1;
        if (a >= tamHeap) break;
        const m = a + 1 < tamHeap && heapP[a + 1] < heapP[a] ? a + 1 : a;
        if (heapP[m] >= up) break;
        heapI[k] = heapI[m]; heapP[k] = heapP[m]; k = m;
      }
      heapI[k] = ui; heapP[k] = up;
      return topo;
    };
    const marcados: number[] = [];
    alvos.forEach((a, k) => { for (const i of a.celulas) { if (alvo[i] < 0) marcados.push(i); if (alvo[i] < 0 || (alvos[alvo[i]].termo || 0) > (a.termo || 0)) alvo[i] = k; } });
    const fonteDe = new Map<number, number>();
    fontes.forEach((f, k) => {
      for (const i of f.celulas) {
        if (custo[i] === Infinity) continue;
        if (marca[i] === ger && g[i] <= f.g0) continue;
        marca[i] = ger; g[i] = f.g0; de[i] = -1; fonteDe.set(i, k);
        push(i, f.g0 + h(i));
      }
    });
    let melhor = Infinity, melhorI = -1;
    while (tamHeap) {
      const f = heapP[0];
      if (f >= melhor) break;
      const i = pop();
      if (fechado[i] === ger) continue;
      fechado[i] = ger;
      if (alvo[i] >= 0) {
        const tot = g[i] + (alvos[alvo[i]].termo || 0);
        if (tot < melhor) { melhor = tot; melhorI = i; }
        continue;
      }
      const c = i % W, r = (i / W) | 0, gi = g[i], ei = ef[i];
      for (const [dc, dr, dist] of VIZ) {
        if (!passoLivre(grade, i, c, r, dc, dr)) continue;
        const j = (r + dr) * W + c + dc;
        if (fechado[j] === ger) continue;
        const ng = gi + dist * CELULA * (ei + ef[j]) / 2;
        if (marca[j] !== ger || ng < g[j]) { marca[j] = ger; g[j] = ng; de[j] = i; push(j, ng + h(j)); }
      }
    }
    const k = melhorI >= 0 ? alvo[melhorI] : -1;
    for (const i of marcados) alvo[i] = -1;
    if (melhorI < 0) return null;
    const cam: number[] = [];
    let ini = melhorI;
    for (let q = melhorI; q >= 0; q = de[q]) { cam.push(q); ini = q; }
    cam.reverse();
    return {celulas: cam, custo: melhor, custoCaminho: g[melhorI], alvo: k, fonte: fonteDe.get(ini) ?? 0};
  }

  // Células (índices) da grade dentro das geometrias, já só as livres; dilatarM alarga a borda.
  function celulasDe(grade: Grade, geoms: Geometria[], dilatarM = 0): number[] {
    const ctx = novoContexto(W, H);
    const px: Px = (p) => { const [x, y] = paraM(p); return [(x + meiaL) / CELULA, (meiaA - y) / CELULA]; };
    ctx.fillStyle = '#fff'; ctx.strokeStyle = '#fff';
    ctx.lineWidth = Math.max(1, (2 * dilatarM) / CELULA); ctx.lineJoin = 'round';
    let caixa = [Infinity, Infinity, -Infinity, -Infinity];
    const abarca = ([x, y]: Ponto, m: number) => { caixa = [Math.min(caixa[0], x - m), Math.min(caixa[1], y - m), Math.max(caixa[2], x + m), Math.max(caixa[3], y + m)]; };
    for (const g of geoms) {
      if (g.type === 'Point') {
        const [x, y] = px(g.coordinates), raio = Math.max(1.5, dilatarM / CELULA);
        ctx.beginPath(); ctx.arc(x, y, raio, 0, 7); ctx.fill(); abarca([x, y], raio + 1); continue;
      }
      ctx.beginPath();
      for (const anel of aneisDe(g).slice(0, 1)) anel.forEach((p, i) => { const q = px(p); abarca(q, dilatarM / CELULA + 1); ctx[i ? 'lineTo' : 'moveTo'](...q); });
      ctx.closePath();
      ctx.fill();
      if (dilatarM) ctx.stroke();
    }
    const d = ctx.getImageData(0, 0, W, H).data;
    const out: number[] = [];
    const c0 = Math.max(0, Math.floor(caixa[0])), c1 = Math.min(W - 1, Math.ceil(caixa[2]));
    const r0 = Math.max(0, Math.floor(caixa[1])), r1 = Math.min(H - 1, Math.ceil(caixa[3]));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) {
      const i = r * W + c;
      if (d[i * 4 + 3] > 100 && grade.custo[i] < Infinity) out.push(i);
    }
    return out;
  }

  // Células de um círculo (centro em metros) que estão em `base`.
  function perto(base: number[], centroM: Ponto, raioM: number): number[] {
    const [c, r] = paraC(centroM);
    return base.filter((i) => Math.hypot(i % W - c - 0.0, ((i / W) | 0) - r) * CELULA <= raioM);
  }

  /* ---------- pontas da rota ---------- */

  // Resolve origem/destino: {tipo:'ponto', lngLat, nome} | {tipo:'sala', predio, id} | {tipo:'predio', feicao}
  function ponta(x: Alvo): Ponta | {erro: string} {
    if (x.tipo === 'sala') {
      const p = plantas.get(x.predio);
      const f = p?.doc.features.find((k) => k.properties.tipo === 'ambiente' && k.properties.id === x.id);
      if (!f) return {erro: 'Sala não encontrada na planta.'};
      const r = typeof f.properties.rotulo === 'string' ? JSON.parse(f.properties.rotulo) : f.properties.rotulo;
      return {andar: f.properties.andar, predio: p!, geom: f.geometry, ponto: r || centroAnel(f.geometry), nome: f.properties.nome || x.id,
        andavel: f.properties.categoria in ANDAVEL, sala: true};
    }
    if (x.tipo === 'predio') {
      const p: Planta | undefined = x.feicao.properties.predio ? plantas.get(x.feicao.properties.predio) : undefined;
      const anel = aneisDe(x.feicao.geometry)[0];
      const xs = anel.map((q) => q[0]), ys = anel.map((q) => q[1]);
      // Sair de um prédio ou chegar nele é pelos acessos cadastrados (ambiente ou porta com
      // "entrada" no térreo), não pelo lado do contorno que estiver mais perto.
      const entradas = p ? p.doc.features.filter((f) => f.properties.andar === 0 && f.properties.entrada
        && (f.properties.tipo === 'ambiente' || f.properties.tipo === 'porta')).map((f) => f.geometry) : [];
      return {andar: 0, predio: null, plantaDoPredio: p, geom: x.feicao.geometry, ponto: [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2] as LngLat,
        nome: p ? p.nome : x.feicao.properties.nome || 'Prédio', contorno: true, entradas};
    }
    const dentro = [...plantas.values()].find((p) => dentroDe(x.lngLat, p.predio.geometry.coordinates[0]));
    if (x.andar !== undefined && (!dentro || dentro.id !== x.predio || !dentro.andares.some((a) => a.nivel === x.andar))) {
      return {erro: 'O andar informado não corresponde ao prédio desta localização.'};
    }
    return {andar: x.andar ?? 0, predio: dentro || null, geom: {type: 'Point', coordinates: x.lngLat}, ponto: x.lngLat, nome: x.nome || 'Ponto escolhido', pontual: true};
  }

  /* Opções de células de uma ponta na grade, da melhor para a pior:
     sala/ambiente: as células dela (a rota sai/chega pela porta); se a sala não tem porta na
       planta (fica isolada), as células livres em volta dela (até 1,6 m), de preferência fora de sala;
     prédio com acessos cadastrados: só as entradas (o pedaço delas e 1,5 m em volta, para pegar a
       calçada); prédio sem acessos: a volta dele (4 m); ponto: a célula livre mais perto. */
  function opcoesDe(grade: Grade, x: Ponta): Opcao[] {
    if (x.pontual) return [{pontual: paraC(paraM(x.ponto))}];
    if (x.contorno) {
      const volta = [{celulas: celulasDe(grade, [x.geom], 4)}];
      if (!x.entradas?.length) return volta;
      const pelasEntradas = celulasDe(grade, x.entradas, 1.5).filter((i) => grade.custo[i] !== Infinity);
      return pelasEntradas.length ? [{celulas: pelasEntradas}, ...volta] : volta;
    }
    const dentro = celulasDe(grade, [x.geom]);
    const dentroSet = new Set(dentro);
    const volta = celulasDe(grade, [x.geom], 1.6).filter((i) => !dentroSet.has(i));
    const fora = volta.filter((i) => grade.custo[i] <= 2.7);
    // Sala cercada de outras e sem porta na planta: o chão andável mais perto, até 4 m.
    const longe = celulasDe(grade, [x.geom], 4).filter((i) => !dentroSet.has(i) && grade.custo[i] <= 2.7);
    const ate4 = longe.length ? longe : celulasDe(grade, [x.geom], 4).filter((i) => !dentroSet.has(i));
    return [{celulas: dentro}, {celulas: fora, semPorta: true}, {celulas: volta, semPorta: true}, {celulas: ate4, semPorta: true}];
  }

  // Escolhe as células de saída e de chegada que estão no mesmo pedaço ligado da grade.
  function casar(grade: Grade, opA: Opcao[], opB: Opcao[]): {de: number[]; para: number[]; semOrigem?: boolean; semDestino?: boolean} | null {
    const {comp, tamanho} = grade;
    const comps = (cel: number[]) => new Set(cel.map((i) => comp[i]));
    const resolver = (op: Opcao, outras?: Set<number> | null): number[] => {
      if (!op.pontual) return op.celulas || [];
      // Ponto: a célula mais perto que esteja ligada ao outro lado (ou a um pedaço grande).
      const aceita = outras ? (i: number) => outras.has(comp[i]) : (i: number) => tamanho[comp[i]] > 400;
      const m = maisPerto(grade, op.pontual, 60, aceita) || maisPerto(grade, op.pontual, 60);
      return m ? [m[1] * W + m[0]] : [];
    };
    for (const a of opA) {
      for (const b of opB) {
        let ca: number[], cb: number[];
        if (a.pontual && b.pontual) { cb = resolver(b, null); ca = resolver(a, comps(cb)); }
        else if (a.pontual) { cb = resolver(b); ca = resolver(a, comps(cb)); }
        else { ca = resolver(a); cb = resolver(b, comps(ca)); }
        const ok = comps(ca);
        const cbOk = cb.filter((i) => ok.has(comp[i]));
        if (!cbOk.length) continue;
        const okB = comps(cbOk);
        return {de: ca.filter((i) => okB.has(comp[i])), para: cbOk, semOrigem: a.semPorta, semDestino: b.semPorta};
      }
    }
    return null;
  }

  // Sala que a planta não liga ao resto do andar: o chão ligado à escada/elevador mais perto dela.
  function pertoNoPedaco(grade: Grade, celulasRef: number[], x: Ponta): Opcao[] | null {
    const ok = new Set(celulasRef.map((i) => grade.comp[i]));
    const m = maisPerto(grade, paraC(paraM(x.ponto)), 80, (i) => ok.has(grade.comp[i]));
    return m ? [{celulas: [m[1] * W + m[0]]}] : null;
  }

  function conectores(p: Planta, andar: number, acessivel: boolean): Par[] {
    const tipos = acessivel ? CONECTORES_ACESSIVEIS : CONECTORES;
    const amb = (a: number) => p.doc.features.filter((f) => f.properties.tipo === 'ambiente' && f.properties.andar === a && tipos.includes(f.properties.categoria));
    const pares: Par[] = [];
    for (const b of amb(0)) {
      const mesma = amb(andar).filter((c) => c.properties.categoria === b.properties.categoria);
      // Rampa com o mesmo rampa_id nos dois andares é o par certo; senão, a mais perto.
      let cima: Feicao | undefined = b.properties.rampa_id && mesma.find((c) => c.properties.rampa_id === b.properties.rampa_id);
      if (!cima) {
        const cand = mesma.map((c) => ({c, d: dist(paraM(centroDe(b)), paraM(centroDe(c)))})).sort((u, v) => u.d - v.d)[0];
        if (cand && cand.d < (b.properties.categoria === 'rampa' ? 25 : 8)) cima = cand.c;
      }
      if (cima) pares.push({baixo: b, cima, nome: b.properties.nome, categoria: b.properties.categoria});
    }
    return pares;
  }

  // Trajeto pela escada ou rampa: as peças da planta (degraus e trechos do tabuleiro) em
  // ordem de subida, do pé ao topo. A linha da rota acompanha lances, patamares e voltas.
  function trajetoTroca(p: Planta, par: Par): Ponto[] | null {
    if (par.trajeto !== undefined) return par.trajeto;
    const doc = p.doc.features;
    const centroM = (f: Feicao) => paraM(centroAnel(f.geometry));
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
    par.trajeto = null;
    if (pecas.length < 2) return null;
    // Peças da mesma altura (pisos de um degrau largo, patamar) viram um ponto só.
    const pts: Ponto[] = [];
    for (const f of pecas) {
      const c = centroM(f);
      if (!pts.length || dist(pts.at(-1)!, c) > 0.25) pts.push(c);
    }
    par.trajeto = simplificarRDP(pts, 0.35);
    return par.trajeto;
  }

  /* Custo de trocar de andar, em metros de calçada. Escada e elevador: o tempo fixo de um andar.
     Rampa: o percurso dela (a da UED tem uns 60 m em três lances); antes valia o mesmo que a
     escada, e a rota preferia uma rampa comprida a uma escada logo ao lado. */
  function custoTroca(p: Planta, par: Par, acessivel: boolean): number {
    // Fora do modo acessível, o elevador soma a espera: com escada perto, vai de escada.
    if (par.categoria === 'elevador') return TROCA_CUSTO + (acessivel ? 0 : ESPERA_ELEVADOR_S * VELOCIDADE);
    if (par.categoria !== 'rampa') return TROCA_CUSTO;
    const traj = trajetoTroca(p, par);
    return traj ? Math.max(TROCA_CUSTO * 0.5, comprimento(traj) * 1.05) : TROCA_CUSTO;
  }

  // Onde se pega o conector em cada andar: perto do pé (térreo) ou do topo (em cima) da escada
  // ou rampa; elevador, a cabine e a faixa em volta.
  function bocaDe(grade: Grade, p: Planta, par: Par, emCima: boolean): number[] {
    const f = emCima ? par.cima : par.baixo;
    const todas = celulasDe(grade, [f.geometry], f.properties.categoria === 'elevador' ? 0.8 : 0.3);
    const traj = trajetoTroca(p, par);
    if (!traj || !todas.length) return todas;
    const ponto = emCima ? traj.at(-1)! : traj[0];
    for (const raio of [1.5, 3, 6]) {
      const c = perto(todas, ponto, raio);
      if (c.length) return c;
    }
    return todas;
  }

  /* ---------- montagem da rota ---------- */

  // Uma perna desenhada a partir do caminho da grade.
  function perna(grade: Grade, celulas: number[], andar: number, predio: Planta | null): Perna {
    const pts = esticar(grade, celulas);
    const classeEm = (q: Ponto) => { const [c, r] = paraC(q); return dentroGrade(c, r) ? grade.classe[r * W + c] || 0 : 0; };
    // Chão de cada trecho, amostrado a cada 50 cm: uma reta longa que cruza a rua no meio
    // também vira "Atravesse a rua" (antes só os vértices contavam).
    const chaos: Chao[] = [];
    for (let i = 1; i < pts.length; i++) {
      const L = dist(pts[i - 1], pts[i]), n = Math.max(1, Math.ceil(L / 0.5));
      const conta: Chao = {rua: 0, estacionamento: 0, calcada: 0, dentro: 0, chao: 0};
      for (let k = 0; k <= n; k++) conta[tipoDaClasse(classeEm([pts[i - 1][0] + ((pts[i][0] - pts[i - 1][0]) * k) / n, pts[i - 1][1] + ((pts[i][1] - pts[i - 1][1]) * k) / n]))]++;
      for (const t in conta) conta[t] /= n + 1;
      chaos.push(conta);
    }
    return {andar, predio, pontosM: pts, classes: pts.map(classeEm), chaos};
  }

  // Busca de A a B no mesmo andar. Devolve {r, perna} ou {erro}.
  function trecho(grade: Grade, a: Ponta, b: Ponta, andar: number, predio: Planta | null): {erro: string} | {erro?: undefined; r: Caminho; perna: Perna; semAcesso?: string} {
    const par = casar(grade, opcoesDe(grade, a), opcoesDe(grade, b));
    if (!par) return {erro: `Não há caminho conhecido até ${b.nome}.`};
    const r = astar(grade, [{celulas: par.de, g0: 0}], [{celulas: par.para, termo: 0}]);
    if (!r) return {erro: `Não há caminho conhecido até ${b.nome}.`};
    return {r, perna: perna(grade, r.celulas, andar, predio),
      semAcesso: par.semOrigem ? a.nome : par.semDestino ? b.nome : undefined};
  }

  function rota(origem: Alvo, destino: Alvo, {acessivel = false} = {}): ResultadoRota {
    const pa = ponta(origem), pb = ponta(destino);
    if ('erro' in pa && pa.erro) return {erro: pa.erro};
    if ('erro' in pb && pb.erro) return {erro: pb.erro};
    const a = pa as Ponta, b = pb as Ponta;
    // Ponta dentro de canteiro interditado (config/campus_obras.json): o motor não acharia
    // caminho de qualquer jeito; diz o motivo em vez de "não há caminho conhecido".
    for (const [p, sentido] of [[a, 'a partir de lá'], [b, 'até lá']] as const) {
      const obra = obraEm(p.ponto);
      if (obra) return {erro: `${p.nome} está numa área fechada para obras (${obra.properties.nome || 'canteiro'}). Não dá para traçar rota ${sentido} agora.`, detalhe: 'obra'};
    }
    const terreo = gradeTerreo(acessivel);
    // Mesmo andar de cima do mesmo prédio: direto (se o andar não for dividido).
    if (a.andar > 0 && b.predio === a.predio && b.andar === a.andar) {
      const t = trecho(gradeAndar(a.predio!, a.andar, acessivel), a, b, a.andar, a.predio);
      if ('perna' in t) return montar([t.perna], a, b, t.semAcesso);
    }
    if (a.andar === 0 && b.andar === 0) {
      const t = trecho(terreo, a, b, 0, b.predio);
      return 'perna' in t ? montar([t.perna], a, b, t.semAcesso) : {erro: t.erro};
    }
    const semConector = acessivel ? 'não tem rampa nem elevador na planta' : 'não tem escada na planta';
    let semAcesso: string | null = null;   // sala que a planta não liga ao andar: a rota chega o mais perto possível

    // 1) Andar da origem até cada conector (custo de cada um).
    // nivel: 0 = o conector alcança a sala; 1 = sala sem porta na planta, chega a até 4 m dela;
    // 2 = o pedaço do andar onde o conector chega não tem a sala (vai só até o ponto mais perto).
    interface Lado {par: Par; r: Caminho; grade: Grade; celulasTerreo: number[]; semAcesso?: string; nivel: number}
    /* Só os conectores do melhor nível. Antes, uma rampa que sobe para um pedaço do andar sem
       ligação com a sala (UAC: rampa -> Hall do Auditório) entrava como "aproximada" e, por ser
       mais barata no térreo, ganhava das escadas e da plataforma que chegam de verdade: a rota
       travava no topo da rampa, a 20-50 m da sala. */
    const melhores = (lados: Lado[]) => {
      const n = Math.min(...lados.map((s) => s.nivel));
      return lados.filter((s) => s.nivel === n);
    };
    let saidas: Lado[] | null = null;
    if (a.andar > 0) {
      const pA = a.predio!;
      const g = gradeAndar(pA, a.andar, acessivel);
      const pares = conectores(pA, a.andar, acessivel);
      if (!pares.length) return {erro: `O andar da origem ${semConector}.`};
      saidas = [];
      for (const par of pares) {
        const boca = bocaDe(g, pA, par, true);
        if (!boca.length) continue;
        let c = casar(g, opcoesDe(g, a), [{celulas: boca}]);
        let aproximada = false;
        if (!c) { const perto = pertoNoPedaco(g, boca, a); if (perto) { c = casar(g, perto, [{celulas: boca}]); aproximada = Boolean(c); } }
        if (!c) continue;
        const r = astar(g, [{celulas: c.de, g0: 0}], [{celulas: c.para, termo: 0}]);
        if (r) saidas.push({par, r, grade: g, celulasTerreo: bocaDe(terreo, pA, par, false),
          semAcesso: aproximada || c.semOrigem ? a.nome : undefined, nivel: aproximada ? 2 : c.semOrigem ? 1 : 0});
      }
      saidas = saidas.filter((s) => s.celulasTerreo.length);
      if (saidas.length) saidas = melhores(saidas);
      if (!saidas.length) return {erro: `Não há caminho até a ${acessivel ? 'rampa ou elevador' : 'escada'} a partir de ${a.nome}.`};
    }
    // 2) De cada conector até o destino, no andar do destino.
    let chegadas: Lado[] | null = null;
    if (b.andar > 0) {
      const pB = b.predio!;
      const g = gradeAndar(pB, b.andar, acessivel);
      const pares = conectores(pB, b.andar, acessivel);
      if (!pares.length) return {erro: `O andar do destino ${semConector}.`};
      chegadas = [];
      for (const par of pares) {
        const boca = bocaDe(g, pB, par, true);
        if (!boca.length) continue;
        let c = casar(g, [{celulas: boca}], opcoesDe(g, b));
        let aproximada = false;
        if (!c) { const perto = pertoNoPedaco(g, boca, b); if (perto) { c = casar(g, [{celulas: boca}], perto); aproximada = Boolean(c); } }
        if (!c) continue;
        const r = astar(g, [{celulas: c.de, g0: 0}], [{celulas: c.para, termo: 0}]);
        if (r) chegadas.push({par, r, grade: g, celulasTerreo: bocaDe(terreo, pB, par, false),
          semAcesso: aproximada || c.semDestino ? b.nome : undefined, nivel: aproximada ? 2 : c.semDestino ? 1 : 0});
      }
      chegadas = chegadas.filter((s) => s.celulasTerreo.length);
      if (chegadas.length) chegadas = melhores(chegadas);
      if (!chegadas.length) return {erro: `Não há caminho da ${acessivel ? 'rampa ou elevador' : 'escada'} até ${b.nome}.`};
    }
    // 3) No térreo: de qualquer saída (com o custo já gasto) a qualquer chegada (com o que falta).
    let fontes: Fonte[] | undefined, alvos: Destino[] | undefined;
    if (saidas) fontes = saidas.map((s) => ({celulas: s.celulasTerreo, g0: s.r.custo + custoTroca(a.predio!, s.par, acessivel)}));
    if (chegadas) alvos = chegadas.map((s) => ({celulas: s.celulasTerreo, termo: s.r.custo + custoTroca(b.predio!, s.par, acessivel)}));
    if (!fontes || !alvos) {
      // Uma das pontas está no térreo: ela entra como saída (ou chegada) única.
      const opPonta = opcoesDe(terreo, fontes ? b : a);
      const lado = (fontes || alvos)!.map((x) => ({celulas: x.celulas}));
      const c = fontes ? casar(terreo, lado, opPonta) : casar(terreo, opPonta, lado);
      if (!c) return {erro: `Não há caminho conhecido até ${b.nome}.`};
      if (c.semOrigem) semAcesso = a.nome;
      if (c.semDestino) semAcesso = b.nome;
      if (fontes) alvos = [{celulas: c.para, termo: 0}];
      else fontes = [{celulas: c.de, g0: 0}];
    }
    // Pedaços ligados: só valem saídas que alcançam alguma chegada.
    const compsAlvo = new Set(alvos!.flatMap((x) => x.celulas.map((i) => terreo.comp[i])));
    const fontesOk = fontes!.map((f) => ({...f, celulas: f.celulas.filter((i) => compsAlvo.has(terreo.comp[i]))}));
    const r = fontesOk.some((f) => f.celulas.length) ? astar(terreo, fontesOk, alvos!) : null;
    if (!r) return {erro: `Não há caminho conhecido até ${b.nome}.`};

    const pernas: Perna[] = [];
    if (saidas) {
      const s = saidas[r.fonte];
      semAcesso ||= s.semAcesso || null;
      pernas.push(perna(s.grade, s.r.celulas, a.andar, a.predio));
      pernas.push({troca: {de: a.andar, para: 0, via: s.par}});
      const traj = trajetoTroca(a.predio!, s.par);
      if (traj) pernas.push({andar: 0, predio: a.predio, pontosM: [...traj].reverse(), ligacao: true});
    }
    pernas.push(perna(terreo, r.celulas, 0, b.predio));
    if (chegadas) {
      const s = chegadas[r.alvo];
      semAcesso ||= s.semAcesso || null;
      const traj = trajetoTroca(b.predio!, s.par);
      if (traj) pernas.push({andar: 0, predio: b.predio, pontosM: traj, ligacao: true});
      pernas.push({troca: {de: 0, para: b.andar, via: s.par}});
      pernas.push(perna(s.grade, s.r.celulas, b.andar, b.predio));
    }
    return montar(pernas, a, b, semAcesso || undefined);
  }

  /* ---------- linha esticada ---------- */

  // Ponto livre (fora de parede e de célula bloqueada)? Usado também pelos testes.
  function livre(grade: Grade, [x, y]: Ponto): boolean {
    const [c, r] = paraC([x, y]);
    if (!dentroGrade(c, r) || grade.custo[r * W + c] === Infinity) return false;
    return !naParede(grade.finas, x, y);
  }

  // Folga (distância à parede) no ponto, interpolada entre os centros das células.
  function folgaEm(grade: Grade, [x, y]: Ponto): number {
    const fc = (x + meiaL) / CELULA - 0.5, fr = (meiaA - y) / CELULA - 0.5;
    const c = Math.floor(fc), r = Math.floor(fr), tc = fc - c, tr = fr - r;
    const v = (cc: number, rr: number) => (dentroGrade(cc, rr) ? Math.max(0, grade.folga[rr * W + cc]) : 0);
    return (v(c, r) * (1 - tc) + v(c + 1, r) * tc) * (1 - tr) + (v(c, r + 1) * (1 - tc) + v(c + 1, r + 1) * tc) * tr;
  }

  // O segmento a-b pode substituir o caminho da grade? Sem parede, sem célula bloqueada,
  // sem chão mais caro que `custoMax` e sem chegar mais perto da parede que `folgaMin`.
  function visada(grade: Grade, a: Ponto, b: Ponto, custoMax: number, folgaMin: number): boolean {
    const L = dist(a, b);
    const n = Math.max(1, Math.ceil(L / (FINO / 2)));
    const comParede = grade.finas.length > 0;
    for (let k = 1; k < n; k++) {
      const q: Ponto = [a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n];
      const [c, r] = paraC(q);
      if (!dentroGrade(c, r)) return false;
      const i = r * W + c;
      if (grade.custo[i] > custoMax + 1e-6) return false;
      // Longe das pontas (que são centros de célula da grade), o trecho reto não raspa na parede.
      const rente = k * FINO / 2 > 0.15 && (n - k) * FINO / 2 > 0.15;
      // Sempre na grade fina: parede entre dois ambientes andáveis não bloqueia célula grossa
      // nenhuma (a folga ali é grande), e era por aí que a linha cortava a parede.
      if (comParede && naParede(grade.finas, q[0], q[1], rente)) return false;
      if (k % 4 === 0 && folgaEm(grade, q) < folgaMin - 0.2) return false;
    }
    return true;
  }

  // Estica o caminho da grade em segmentos retos (linha de visada), sem atravessar nada.
  function esticar(grade: Grade, celulas: number[]): Ponto[] {
    const pts = celulas.map((i) => deC(i % W, (i / W) | 0));
    if (pts.length < 3) return pts;
    const custoC = celulas.map((i) => grade.custo[i]);
    const folgaC = pts.map((q) => Math.min(FOLGA_MAX, folgaEm(grade, q)));
    const out = [pts[0]];
    let i = 0;
    while (i < pts.length - 1) {
      let melhor = i + 1, cmax = Math.max(custoC[i], custoC[i + 1]), fmin = Math.min(folgaC[i], folgaC[i + 1]);
      for (let k = i + 2; k < pts.length; k++) {
        cmax = Math.max(cmax, custoC[k]);
        fmin = Math.min(fmin, folgaC[k]);
        if (visada(grade, pts[i], pts[k], cmax, fmin)) melhor = k;
        else if (k - melhor > 12) break;
      }
      out.push(pts[melhor]);
      i = melhor;
    }
    return out;
  }

  /* ---------- instruções ---------- */

  function montar(pernas: Perna[], a: Ponta, b: Ponta, semAcesso?: string): ResultadoRota {
    const falha = pernas.find((p) => p.erro);
    if (falha) return {erro: falha.erro!};
    const passos: Passo[] = [];
    let metros = 0, trocas = 0;
    passos.push({icone: 'inicio', texto: a.nome === 'Sua localização' ? 'Saia de onde você está' : `Saia de ${a.nome.split(' · ')[0]}`});
    for (const p of pernas) {
      if (p.troca) {
        // Rampa: o percurso já entra nos metros (perna de ligação); escada e elevador, tempo fixo.
        if (p.troca.via.categoria !== 'rampa' || !trajetoTroca((p.troca.para === 0 ? a.predio : b.predio)!, p.troca.via)) trocas++;
        // Subindo a partir do térreo sem ter entrado no prédio (rota foi direto à escada).
        const predioTroca = p.troca.para === 0 ? a.predio : b.predio;
        if (p.troca.de === 0 && predioTroca) {
          const ultimaZona = [...passos].reverse().find((x) => x.icone === 'entrar' || x.icone === 'sair');
          if (a.predio !== predioTroca && (!ultimaZona || ultimaZona.icone === 'sair'
              || !ultimaZona.texto.includes(predioTroca.nome))) {
            passos.push({icone: 'entrar', texto: `Entre ${em(predioTroca.nome)}`});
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
    if (semAcesso) {
      passos.splice(passos.length - 1, 0, {icone: 'reto', texto: `A planta não mostra um acesso completo a ${semAcesso.split(' · ')[0]}: a rota vai até o ponto acessível mais próximo`});
    }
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
      origem: a.ponto, destino: b.ponto, entrada: entrada?.texto, andarDestino: b.andar, predioDestino: b.predio?.id,
      ...(semAcesso ? {semAcesso} : {})};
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
    // Chão predominante do trecho que começa no ponto i (das amostras de perna()).
    const tipoChao = (i: number) => {
      const c = p.chaos?.[i];
      if (!c) return tipoDaClasse(classes[i] || 0);
      if (c.rua > 0.04) return 'rua';
      const [melhor] = Object.entries(c).sort((u, v) => v[1] - u[1]);
      return melhor[0];
    };
    let acumulado = 0;
    const flush = (texto: string, icone: string) => {
      // A mesma instrução logo em seguida (duas faixas da mesma rua) vira uma só.
      if (out.length && out.at(-1)!.texto === texto && acumulado < 15) return;
      if (out.length && acumulado >= 3 && !out.at(-1)!.metros) out.at(-1)!.metros = Math.round(acumulado);
      out.push({icone, texto});
      acumulado = 0;
    };
    for (let i = 1; i < pts.length; i++) {
      const z = zonas[i - 1].pr, antes = i > 1 ? zonas[i - 2].pr : z;
      if (andar === 0 && z !== antes) {
        if (z) {
          const amb = ambienteEm(z, 0, deM(pts[Math.min(i, pts.length - 1)]));
          flush(`Entre ${em(z.nome)}${amb && amb !== 'Circulação' ? ` ${artigoPor(amb)} ${amb}` : ''}`, 'entrar');
        } else flush(`Saia ${de(antes!.nome)}`, 'sair');
      }
      if (andar === 0 && !z) {
        const agora = tipoChao(i - 1), antes2 = i > 1 ? tipoChao(i - 2) : 'dentro';
        if (agora !== antes2 && agora === 'rua') flush('Atravesse a rua', 'reto');
        else if (agora !== antes2 && agora === 'estacionamento' && zonas[i - 1].len > 12) flush('Atravesse o estacionamento', 'reto');
        else if (agora !== antes2 && agora === 'calcada' && zonas[i - 1].len > 15) flush('Siga pela calçada', 'reto');
        else if (agora !== antes2 && agora === 'chao' && zonas[i - 1].len > 25) flush('Siga pelo gramado', 'reto');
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

  const obrasInterditadas = (chao?.features || []).filter((f) => f.properties.tipo === 'area_obra' && f.properties.interditada && f.geometry.type === 'Polygon');
  function obraEm(lngLat: LngLat): Feicao | undefined {
    return obrasInterditadas.find((f) => dentroDe(lngLat, aneisDe(f.geometry)[0]));
  }

  function dentroDoCampus(lngLat: LngLat): boolean {
    const [x, y] = paraM(lngLat);
    return Math.abs(x) < meiaL && Math.abs(y) < meiaA;
  }

  // Para os testes (tests/rotas_forca_bruta.mjs): as grades e o teste de ponto livre.
  const _debug = {
    grade: (predioId: string, andar: number, acessivel = false) => (andar === 0 ? gradeTerreo(acessivel) : gradeAndar(plantas.get(predioId)!, andar, acessivel)),
    livre: (grade: Grade, lngLat: LngLat) => livre(grade, paraM(lngLat)),
    parede: (predioId: string, andar: number, lngLat: LngLat) => { const f = paredesDe(plantas.get(predioId)!, andar); if (!f) return null; const [x, y] = paraM(lngLat);
      const fx = Math.floor((x + meiaL) / FINO) - f.c0 * SUB, fy = Math.floor((meiaA - y) / FINO) - f.r0 * SUB; return f.m[fy * f.fw + fx]; },
    paraM, deM, W, H, CELULA,
  };

  return {rota, dentroDoCampus, predioEm, _debug};
}

export type Motor = ReturnType<typeof criarMotor>;

/* Contexto 2D mínimo que o motor usa (o Raster abaixo). */
interface Contexto2D {
  fillStyle: string; strokeStyle: string; lineWidth: number; lineCap: string; lineJoin: string;
  beginPath(): void; moveTo(x: number, y: number): void; lineTo(x: number, y: number): void; closePath(): void;
  arc(x: number, y: number, r: number, a0?: number, a1?: number): void;
  fill(regra?: string): void; stroke(): void; fillRect(x: number, y: number, w: number, h: number): void;
  getImageData(x: number, y: number, w: number, h: number): {data: Uint8ClampedArray};
}

/* ---------------------------------------------------------------- utilidades */

// Canvas 2D do navegador; sem navegador (testes no Node), o rasterizador abaixo.
// Sempre o rasterizador próprio (sem suavização de borda), no navegador e nos testes. O canvas
// do navegador suaviza as bordas: a borda de um canteiro (bloqueado) virava um valor
// intermediário lido como "sala" (passável) e a rota escapava por frestas dos jardins da rampa
// da UED, coisa que os testes no Node (sem canvas) não viam.
function novoContexto(W: number, H: number): Contexto2D {
  return new Raster(W, H);
}

/* Só o pedaço da API do canvas que o motor usa: caminho (moveTo/lineTo/closePath/arc),
   fill par-ímpar, stroke com ponta e emenda redondas, fillRect e getImageData.
   Sem suavização de borda: cada célula vale o centro dela. */
type Sub = Ponto[] & {fechado?: boolean};

export class Raster implements Contexto2D {
  W: number;
  H: number;
  px: Uint8ClampedArray;
  fillStyle = '#000';
  strokeStyle = '#000';
  lineWidth = 1;
  lineCap = 'butt';
  lineJoin = 'miter';
  subs: Sub[] = [];
  atual: Sub | null = null;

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
            const t0 = (px * dx + py * dy) / L2;
            if (this.lineCap === 'butt' && !sub.fechado && (t0 < 0 || t0 > 1)) continue;
            const t = Math.max(0, Math.min(1, t0));
            const ex = px - t * dx, ey = py - t * dy;
            if (ex * ex + ey * ey <= m2) this.pintar(r * this.W + c, rgb);
          }
        }
      }
    }
  }
  getImageData() { return {data: this.px}; }
}

// Classe da grade -> tipo de chão das instruções.
// Artigo do prédio: "na UED", "no RU", "do LDTEA", "da Quadra".
export function femininoPredio(nome: string | null | undefined): boolean {
  return /^(U[A-Z]{1,3}\b|quadra|pra[cç]a|oficina|subesta|garagem|empresa|casa|cantina|unidade|biblioteca|faculdade)/i.test(String(nome || '').trim());
}
const em = (nome: string) => `${femininoPredio(nome) ? 'na' : 'no'} ${nome}`;
const de = (nome: string) => `${femininoPredio(nome) ? 'da' : 'do'} ${nome}`;

function tipoDaClasse(c: number): string {
  if (c >= 175) return 'dentro';
  if (Math.abs(c - 110) < 12 || Math.abs(c - 130) < 12) return 'rua';
  if (Math.abs(c - 80) < 12) return 'estacionamento';
  if (Math.abs(c - 150) < 12) return 'calcada';
  return 'chao';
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

function aneisDe(g: Geometria | null | undefined): Anel[] {
  if (!g) return [];
  if (g.type === 'Polygon') return g.coordinates;
  if (g.type === 'MultiPolygon') return g.coordinates.flat();
  return [];
}

function centroAnel(g: Geometria): LngLat {
  const anel = aneisDe(g)[0].slice(0, -1);
  return [anel.reduce((s, q) => s + q[0], 0) / anel.length, anel.reduce((s, q) => s + q[1], 0) / anel.length];
}

// Ramer–Douglas–Peucker: só para a linha da escada e da rampa (peças da planta, sem grade).
function simplificarRDP(pts: Ponto[], tol: number): Ponto[] {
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
