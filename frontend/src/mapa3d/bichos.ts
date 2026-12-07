/* Cachorros e gatos do campus: andam pelas calçadas e gramados (passeios vindos do
   construir.worker.ts), param para farejar, os gatos sentam e ficam olhando. Modelos low-poly
   feitos de caixas, no mesmo material toon do mapa. Só se mexem com a câmera perto o bastante
   para vê-los; longe, somem e não gastam quadro. Com "movimento reduzido", ficam parados. */
import * as THREE from 'three';
import {alturaEm} from './relevo.ts';

type Pt = [number, number];
interface Passeio {pts: Pt[]; y: number; caixa: [number, number, number, number]; area: number; centro: Pt}
type Estado = 'andando' | 'parado' | 'sentado';
interface Bicho {
  tipo: 'cachorro' | 'gato'; grupo: THREE.Group; pernas: THREE.Object3D[]; cauda: THREE.Object3D; cabeca: THREE.Object3D;
  passeio: Passeio; pos: Pt; alvo: Pt; velocidade: number; estado: Estado; espera: number; fase: number; rumo: number;
}

const ESCALA = 1.6;            // um pouco maiores que o real, para aparecerem do alto
const VE_ATE = 650;            // distância da câmera (m) até onde os bichos aparecem e andam

export function lerPasseios(dados: Float32Array): Passeio[] {
  const lista: Passeio[] = [];
  for (let i = 0; i < dados.length;) {
    const n = dados[i], y = dados[i + 1], pts: Pt[] = [];
    for (let k = 0; k < n; k++) pts.push([dados[i + 2 + k * 2], dados[i + 3 + k * 2]]);
    i += 2 + n * 2;
    const xs = pts.map((p) => p[0]), zs = pts.map((p) => p[1]);
    let area = 0;
    for (let k = 0; k < n; k++) { const [a, b] = pts[k], [c, d] = pts[(k + 1) % n]; area += a * d - c * b; }
    lista.push({pts, y, caixa: [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)], area: Math.abs(area) / 2,
      centro: [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...zs) + Math.max(...zs)) / 2]});
  }
  return lista;
}

function dentro(pts: Pt[], [x, y]: Pt) {
  let d = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [a, b] = pts[i], [c, e] = pts[j];
    if ((b > y) !== (e > y) && x < (c - a) * (y - b) / (e - b) + a) d = !d;
  }
  return d;
}

let predios: Passeio[] = [];
// Área enorme (o lote do campus): sorteia perto do miolo, não no lote inteiro.
const miolo = (p: Passeio): [Pt?, number?] => (p.area > 20000 ? [[0, 0], 320] : []);
const livre = (q: Pt) => !predios.some((o) => q[0] >= o.caixa[0] && q[0] <= o.caixa[2] && q[1] >= o.caixa[1] && q[1] <= o.caixa[3] && dentro(o.pts, q));

function pontoNoPasseio(p: Passeio, perto?: Pt, raio = 25): Pt | null {
  const [x0, z0, x1, z1] = p.caixa;
  for (let t = 0; t < 40; t++) {
    const q: Pt = perto
      ? [perto[0] + (Math.random() * 2 - 1) * raio, perto[1] + (Math.random() * 2 - 1) * raio]
      : [x0 + Math.random() * (x1 - x0), z0 + Math.random() * (z1 - z0)];
    if (dentro(p.pts, q) && livre(q)) return q;
  }
  return null;
}

/** O caminho reto até o alvo não pode sair do passeio (cantos em L de calçada). */
function caminhoLivre(p: Passeio, a: Pt, b: Pt) {
  for (let k = 1; k < 8; k++) {
    const q: Pt = [a[0] + (b[0] - a[0]) * k / 8, a[1] + (b[1] - a[1]) * k / 8];
    if (!dentro(p.pts, q) || !livre(q)) return false;
  }
  return true;
}

/* ---------------------------------------------------------------- modelos */

const PELAGENS = {
  cachorro: [{corpo: '#c98b4f', detalhe: '#f1dcc0'},   // vira-lata caramelo
    {corpo: '#2f2a28', detalhe: '#7a6a5c'}, {corpo: '#efe8dc', detalhe: '#6b4a32'}, {corpo: '#8a5a3b', detalhe: '#e8d3b5'}],
  gato: [{corpo: '#e79a4f', detalhe: '#f6dcbc'}, {corpo: '#6f6f73', detalhe: '#b9b9bd'},
    {corpo: '#26231f', detalhe: '#f2efe8'}, {corpo: '#f4efe6', detalhe: '#3a3530'}],
};

function caixa(w: number, h: number, d: number, mat: THREE.Material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z);
  return m;
}

function montar(tipo: 'cachorro' | 'gato', materiais: (cor: string) => THREE.Material) {
  const pel = PELAGENS[tipo][Math.floor(Math.random() * PELAGENS[tipo].length)];
  const corpo = materiais(pel.corpo), detalhe = materiais(pel.detalhe), escuro = materiais('#1d1a18');
  const g = new THREE.Group();
  const gato = tipo === 'gato';
  // medidas em metros, com o focinho para +z
  const comp = gato ? .42 : .62, alt = gato ? .2 : .26, larg = gato ? .16 : .22, perna = gato ? .17 : .24;
  g.add(caixa(larg, alt, comp, corpo, 0, perna + alt / 2, 0));
  g.add(caixa(larg * .85, alt * .35, comp * .7, detalhe, 0, perna + alt * .12, 0));     // barriga
  const cabeca = new THREE.Group();
  cabeca.position.set(0, perna + alt * (gato ? .95 : 1.05), comp / 2 + (gato ? .05 : .06));
  const cab = gato ? .16 : .2;
  cabeca.add(caixa(cab, cab * .9, cab, corpo));
  cabeca.add(caixa(cab * .55, cab * .4, cab * .5, detalhe, 0, -cab * .18, cab * .6));   // focinho
  cabeca.add(caixa(cab * .2, cab * .2, cab * .2, escuro, 0, -cab * .06, cab * .88));     // nariz
  if (gato) {
    for (const s of [-1, 1]) cabeca.add(caixa(cab * .28, cab * .4, cab * .12, corpo, s * cab * .3, cab * .6, -cab * .1));
  } else {
    for (const s of [-1, 1]) {
      const orelha = caixa(cab * .22, cab * .5, cab * .3, s < 0 ? corpo : detalhe, s * cab * .5, cab * .2, -cab * .05);
      orelha.rotation.z = s * .5;
      cabeca.add(orelha);
    }
  }
  g.add(cabeca);
  const pernas: THREE.Object3D[] = [];
  for (const [sx, sz] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) {
    const piv = new THREE.Group();
    piv.position.set(sx * larg * .32, perna, sz * comp * .36);
    piv.add(caixa(larg * .26, perna, larg * .26, sz > 0 ? corpo : detalhe, 0, -perna / 2, 0));
    g.add(piv);
    pernas.push(piv);
  }
  const cauda = new THREE.Group();
  cauda.position.set(0, perna + alt * .8, -comp / 2);
  const tam = gato ? .34 : .24;
  const ponta = caixa(.05, .05, tam, gato ? corpo : detalhe, 0, 0, -tam / 2);
  cauda.add(ponta);
  cauda.rotation.x = gato ? -1.1 : -.6;   // gato de rabo em pé
  g.add(cauda);
  g.scale.setScalar(ESCALA);
  return {grupo: g, pernas, cauda, cabeca};
}

/* ---------------------------------------------------------------- comportamento */

export function criarBichos(cena: THREE.Scene, dados: Float32Array | undefined, obstaculos: Float32Array | undefined, gradiente: THREE.Texture) {
  const passeios = lerPasseios(dados || new Float32Array());
  predios = lerPasseios(obstaculos || new Float32Array());
  const grupo = new THREE.Group();
  grupo.name = 'bichos';
  cena.add(grupo);
  const cache = new Map<string, THREE.Material>();
  const material = (cor: string) => {
    let m = cache.get(cor);
    if (!m) { m = new THREE.MeshToonMaterial({color: cor, gradientMap: gradiente}); cache.set(cor, m); }
    return m;
  };
  // Lugares com gente: os passeios mais perto do miolo do campus, um bicho por área.
  const candidatos = passeios.filter((p) => p.area > 20000 || Math.hypot(p.centro[0], p.centro[1]) < 520)
    .sort((a, b) => Math.hypot(a.centro[0], a.centro[1]) - Math.hypot(b.centro[0], b.centro[1]));
  const bichos: Bicho[] = [];
  const quantos = candidatos.length ? 12 : 0;
  for (let i = 0; i < quantos; i++) {
    // espalha pelas áreas; com poucas áreas, mais de um bicho por gramado
    const passeio = candidatos[candidatos.length >= quantos ? Math.floor(i * candidatos.length / quantos) : i % candidatos.length];
    const inicio = pontoNoPasseio(passeio, ...miolo(passeio));
    if (!inicio) continue;
    const tipo = i % 5 === 1 || i % 5 === 3 ? 'gato' : 'cachorro';
    const m = montar(tipo, material);
    m.grupo.position.set(inicio[0], passeio.y + alturaEm(inicio[0], inicio[1]), inicio[1]);
    grupo.add(m.grupo);
    bichos.push({tipo, ...m, passeio, pos: inicio, alvo: inicio, velocidade: 0, estado: 'parado',
      espera: Math.random() * 3, fase: Math.random() * 10, rumo: Math.random() * Math.PI * 2});
  }

  function decidir(b: Bicho) {
    const sorteio = Math.random();
    if (b.tipo === 'gato' && sorteio < .35) { b.estado = 'sentado'; b.espera = 4 + Math.random() * 8; return; }
    if (sorteio < (b.tipo === 'gato' ? .55 : .3)) { b.estado = 'parado'; b.espera = 1 + Math.random() * 3; return; }
    for (let t = 0; t < 8; t++) {
      const alvo = pontoNoPasseio(b.passeio, b.pos, b.tipo === 'gato' ? 12 : 22);
      if (alvo && Math.hypot(alvo[0] - b.pos[0], alvo[1] - b.pos[1]) > 2 && caminhoLivre(b.passeio, b.pos, alvo)) {
        b.alvo = alvo;
        b.estado = 'andando';
        // cachorro às vezes trota; gato anda devagar
        b.velocidade = b.tipo === 'gato' ? .7 + Math.random() * .3 : (Math.random() < .3 ? 2.4 : 1.2) + Math.random() * .3;
        return;
      }
    }
    b.estado = 'parado'; b.espera = 1;
  }

  let visiveis = false;
  function atualizar(dt: number, distanciaCamera: number, parado: boolean) {
    visiveis = bichos.length > 0 && distanciaCamera < VE_ATE;
    grupo.visible = visiveis;
    if (!visiveis || parado) return;
    const s = Math.min(dt, .1);
    for (const b of bichos) {
      b.fase += s;
      if (b.estado !== 'andando') {
        b.espera -= s;
        // parado: abana o rabo e mexe a cabeça; sentado: corpo baixa um pouco
        b.cauda.rotation.y = Math.sin(b.fase * (b.tipo === 'cachorro' ? 14 : 2)) * (b.tipo === 'cachorro' ? .7 : .25);
        b.cabeca.rotation.y = Math.sin(b.fase * .8) * .4;
        const sentar = b.estado === 'sentado' ? 1 : 0;
        b.grupo.rotation.x = THREE.MathUtils.lerp(b.grupo.rotation.x, -.35 * sentar, s * 4);
        for (const p of b.pernas) p.rotation.x = THREE.MathUtils.lerp(p.rotation.x, 0, s * 8);
        if (b.espera <= 0) decidir(b);
        continue;
      }
      b.grupo.rotation.x = THREE.MathUtils.lerp(b.grupo.rotation.x, 0, s * 6);
      const dx = b.alvo[0] - b.pos[0], dz = b.alvo[1] - b.pos[1], d = Math.hypot(dx, dz);
      if (d < .2) { b.estado = 'parado'; b.espera = .5 + Math.random() * 2.5; continue; }
      const passo = Math.min(d, b.velocidade * s);
      b.pos = [b.pos[0] + dx / d * passo, b.pos[1] + dz / d * passo];
      // vira suave para onde vai
      const rumo = Math.atan2(dx, dz);
      let diff = rumo - b.rumo;
      diff = Math.atan2(Math.sin(diff), Math.cos(diff));
      b.rumo += diff * Math.min(1, s * 6);
      b.grupo.rotation.y = b.rumo;
      const ritmo = b.velocidade * (b.tipo === 'gato' ? 7 : 6);
      b.pernas.forEach((p, i) => { p.rotation.x = Math.sin(b.fase * ritmo + (i === 0 || i === 3 ? 0 : Math.PI)) * .6; });
      b.cauda.rotation.y = Math.sin(b.fase * ritmo * .5) * .35;
      b.cabeca.rotation.y = 0;
      b.grupo.position.set(b.pos[0], b.passeio.y + alturaEm(b.pos[0], b.pos[1]) + Math.abs(Math.sin(b.fase * ritmo)) * .03 * ESCALA, b.pos[1]);
    }
  }

  return {atualizar, ativos: () => visiveis, total: bichos.length};
}

/* ---------------------------------------------------------------- flores */

const CORES_FLOR = ['#f2c94c', '#f4a7c0', '#fbf6ec', '#b79be0', '#f28c6b'];   // ipê amarelo, rosa, branco, lilás, coral

/** Tufos de flores nos gramados do miolo do campus: uma InstancedMesh só, estática. */
export function criarFlores(cena: THREE.Scene, dados: Float32Array | undefined, obstaculos: Float32Array | undefined, gradiente: THREE.Texture) {
  const gramados = lerPasseios(dados || new Float32Array()).filter((p) => p.area > 20000 || Math.hypot(p.centro[0], p.centro[1]) < 700);
  if (!predios.length) predios = lerPasseios(obstaculos || new Float32Array());
  if (!gramados.length) return null;
  const total = gramados.reduce((a, p) => a + p.area, 0);
  const pontos: Pt[] = [], ys: number[] = [];
  for (const g of gramados) {
    // ~1 tufo a cada 60 m², em pequenos grupos (canteiro espontâneo)
    const grupos = g.area > 20000 ? 160 : Math.max(1, Math.round(g.area / 600));
    for (let k = 0; k < grupos && pontos.length < 3000; k++) {
      const centro = pontoNoPasseio(g, ...miolo(g));
      if (!centro) continue;
      for (let f = 0; f < 14; f++) {
        const q = pontoNoPasseio(g, centro, 1.8);
        if (q) { pontos.push(q); ys.push(g.y); }
      }
    }
  }
  if (!pontos.length || !total) return null;
  const geo = new THREE.OctahedronGeometry(.22, 0);
  geo.scale(1, .7, 1);
  const malha = new THREE.InstancedMesh(geo, new THREE.MeshToonMaterial({gradientMap: gradiente}), pontos.length);
  const m = new THREE.Matrix4(), cor = new THREE.Color(), q = new THREE.Quaternion(), e = new THREE.Euler();
  pontos.forEach(([x, z], i) => {
    const s = .7 + Math.random() * .7;
    e.set(0, Math.random() * Math.PI, 0);
    m.compose(new THREE.Vector3(x, ys[i] + alturaEm(x, z) + .14 * s, z), q.setFromEuler(e), new THREE.Vector3(s, s, s));
    malha.setMatrixAt(i, m);
    malha.setColorAt(i, cor.set(CORES_FLOR[(i / 14 | 0) % CORES_FLOR.length]));
  });
  malha.instanceMatrix.needsUpdate = true;
  malha.name = 'flores';
  cena.add(malha);
  return malha;
}
