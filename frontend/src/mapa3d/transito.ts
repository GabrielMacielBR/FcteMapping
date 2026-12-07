/* Trânsito do mapa 3D: carros na rodovia (duas faixas por pista, no sentido do tráfego), nas
   vias do campus e no viaduto (ida e volta), e os ônibus do BRT no corredor de concreto do
   canteiro central: amarelos e articulados (carro da frente + sanfona + carro de trás, que
   dobra nas curvas), parando no terminal. Rotas vindas do construir.worker.ts
   (transito-rotas.ts). Cada faixa anda numa velocidade só, então ninguém atravessa ninguém.
   Com "movimento reduzido" ficam parados onde estão. */
import * as THREE from 'three';
import {alturaEm} from './relevo.ts';
import {geometriaCarro} from './carro.ts';
import {TIPO_ROTA} from './transito-rotas.ts';

type V3 = THREE.Vector3;
interface Rota {pts: V3[]; s: number[]; total: number}
interface Veiculo {rota: Rota; faixa: number; s: number; vel: number; ida: boolean; ping: boolean; cor: number}
interface Onibus {rota: Rota; faixa: number; s: number; ida: boolean; espera: number; parou: boolean}

const CORES = ['#f3d27a', '#eda9a6', '#9ccbe3', '#f4efe6', '#b9aedc', '#e79a76', '#a9c98f', '#5e6a7a', '#e8e4da', '#c94f45', '#3f5d7d'];
const AMARELO_BRT = '#f2b705';
const COMP_FRENTE = 12, COMP_TRAS = 6.6, JUNTA = 1.2;   // BRT articulado: ~18,6 m
const VEL_ONIBUS = 12, ESPERA_TERMINAL = 8, FAIXA_BRT = 5;

function rota(pts: V3[]): Rota {
  const s = [0];
  for (let i = 1; i < pts.length; i++) s.push(s[i - 1] + pts[i].distanceTo(pts[i - 1]));
  return {pts, s, total: s.at(-1)!};
}

/** Ponto e direção na distância `d` da rota, deslocado `lado` metros para a direita do sentido. */
function ponto(r: Rota, d: number, lado: number, ida: boolean, saida: V3, dir: V3) {
  const dd = Math.max(0, Math.min(r.total, ida ? d : r.total - d));
  let lo = 0, hi = r.s.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (r.s[m] <= dd) lo = m; else hi = m; }
  const a = r.pts[lo], b = r.pts[hi], seg = r.s[hi] - r.s[lo] || 1;
  saida.lerpVectors(a, b, (dd - r.s[lo]) / seg);
  dir.subVectors(b, a).normalize();
  if (!ida) dir.negate();
  // direita do sentido (x leste, z sul): (-dz, dx)
  const nx = -dir.z, nz = dir.x, l = Math.hypot(nx, nz) || 1;
  saida.x += (nx / l) * lado; saida.z += (nz / l) * lado;
}

function caixa(l: number, a: number, c: number, y: number, z = 0) {
  return new THREE.BoxGeometry(l, a, c).translate(0, y, z).toNonIndexed();
}
function juntar(gs: THREE.BufferGeometry[]) {
  const g = new THREE.BufferGeometry();
  const pos: number[] = [], nor: number[] = [];
  for (const x of gs) { pos.push(...x.getAttribute('position').array); nor.push(...x.getAttribute('normal').array); }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return g;
}

export function criarTransito(cena: THREE.Scene, rotasF?: Float32Array, corredorF?: Float32Array, gradiente?: THREE.Texture, estacionados?: Float32Array) {
  // Carros parados na beira das vias (chao.geojson): uma faixa que passa por cima de algum fica sem trânsito.
  const parados: [number, number][] = [];
  for (let i = 0; estacionados && i < estacionados.length; i += 3) parados.push([estacionados[i], estacionados[i + 1]]);
  const tp = new THREE.Vector3(), td = new THREE.Vector3();
  const faixaLivre = (r: Rota, lado: number, ida: boolean) => {
    for (let d = 0; d <= r.total; d += 2) {
      ponto(r, d, lado, ida, tp, td);
      for (const [x, z] of parados) if (Math.abs(x - tp.x) < 3.2 && Math.abs(z - tp.z) < 3.2) return false;
    }
    return true;
  };
  const toon = (cor: string) => new THREE.MeshToonMaterial({color: cor, gradientMap: gradiente});
  const rotas: {tipo: number; r: Rota}[] = [];
  for (let i = 0; rotasF && i < rotasF.length;) {
    const n = rotasF[i], tipo = rotasF[i + 1], pts: V3[] = [];
    for (let k = 0; k < n; k++) {
      const x = rotasF[i + 2 + k * 3], z = rotasF[i + 4 + k * 3];
      pts.push(new THREE.Vector3(x, rotasF[i + 3 + k * 3] + alturaEm(x, z), z));
    }
    i += 2 + n * 3;
    if (n > 1) rotas.push({tipo, r: rota(pts)});
  }

  // Carros: espaçamento por faixa; a mesma velocidade na faixa inteira.
  const carros: Veiculo[] = [];
  let cor = 0;
  for (const {tipo, r} of rotas) {
    // Rodovia: fluxo forte, duas faixas no mesmo sentido. Viaduto: um carro por mão de vez em quando.
    // Dentro do campus o movimento é bem menor: só as vias longas, um carro por mão, e nunca numa
    // faixa com carro estacionado em cima.
    if (tipo === TIPO_ROTA.via && r.total < 200) continue;
    const faixas = tipo === TIPO_ROTA.rodovia
      ? [{lado: -1.8, vel: 19, ida: true, gap: 70}, {lado: 1.8, vel: 15, ida: true, gap: 55}]
      : tipo === TIPO_ROTA.viaduto
        ? [{lado: 1.7, vel: 10, ida: true, gap: 160}, {lado: 1.7, vel: 10, ida: false, gap: 160}]
        : [{lado: 1.7, vel: 7, ida: true, gap: Infinity}, {lado: 1.7, vel: 7, ida: false, gap: Infinity}];
    for (const f of faixas) {
      if (tipo !== TIPO_ROTA.rodovia && !faixaLivre(r, f.lado, f.ida)) continue;
      const n = Math.max(1, Math.round(r.total / f.gap));
      const passo = r.total / n, inicio = Math.random() * passo;
      for (let k = 0; k < n; k++) {
        carros.push({rota: r, faixa: f.lado, s: (inicio + k * passo) % r.total, vel: f.vel, ida: f.ida, ping: tipo !== TIPO_ROTA.rodovia, cor: cor++ % CORES.length});
      }
    }
  }

  // Ônibus do BRT no eixo do corredor.
  const onibus: Onibus[] = [];
  let terminal = -1, corredor: Rota | null = null;
  if (corredorF && corredorF.length > 5) {
    terminal = corredorF[0];
    const pts: V3[] = [];
    for (let i = 1; i < corredorF.length; i += 2) pts.push(new THREE.Vector3(corredorF[i], .1 + alturaEm(corredorF[i], corredorF[i + 1]), corredorF[i + 1]));
    corredor = rota(pts);
    const r = corredor;
    // dois por sentido, em pontos opostos do corredor
    for (const ida of [true, false]) for (const f of [.15, .65]) onibus.push({rota: r, faixa: FAIXA_BRT, s: r.total * (ida ? f : f + .1), ida, espera: 0, parou: false});
  }

  // Malhas
  // mesmo modelo dos estacionados (carro.ts): frente para +z, que o lookAt aponta no sentido do tráfego
  const matCarro = toon('#ffffff');
  matCarro.vertexColors = true;
  const mCarros = new THREE.InstancedMesh(geometriaCarro(), matCarro, Math.max(1, carros.length));
  carros.forEach((c, i) => mCarros.setColorAt(i, new THREE.Color(CORES[c.cor])));
  mCarros.count = carros.length;
  mCarros.castShadow = true;
  // BRT: carroceria amarela, faixa de vidro escura, teto claro; o de trás menor; a sanfona escura.
  const frente = juntar([caixa(2.55, 2.7, COMP_FRENTE, 1.65), caixa(2.6, .85, COMP_FRENTE - 1.4, 2.25, -.3), caixa(2.62, 1.2, .2, 2.0, COMP_FRENTE / 2)]);
  const tras = juntar([caixa(2.55, 2.7, COMP_TRAS, 1.65), caixa(2.6, .85, COMP_TRAS - .8, 2.25)]);
  const nO = Math.max(1, onibus.length);
  const mFrente = new THREE.InstancedMesh(frente, toon('#ffffff'), nO), mTras = new THREE.InstancedMesh(tras, toon('#ffffff'), nO);
  const mSanfona = new THREE.InstancedMesh(caixa(2.3, 2.4, JUNTA, 1.55), toon('#3a3d42'), nO);
  // as três partes de cada geometria têm o mesmo número de vértices por caixa: pinta por vértice
  for (const [m, partes] of [[mFrente, [AMARELO_BRT, '#26313d', '#26313d']], [mTras, [AMARELO_BRT, '#26313d']]] as const) {
    const g = m.geometry, n = g.getAttribute('position').count, porCaixa = 36, cores: number[] = [];
    for (let v = 0; v < n; v++) { const c = new THREE.Color(partes[Math.min(partes.length - 1, Math.floor(v / porCaixa))]); cores.push(c.r, c.g, c.b); }
    g.setAttribute('color', new THREE.Float32BufferAttribute(cores, 3));
    (m.material as THREE.MeshToonMaterial).vertexColors = true;
  }
  for (const m of [mFrente, mTras, mSanfona]) { m.count = onibus.length; m.castShadow = true; }
  cena.add(mCarros, mFrente, mTras, mSanfona);

  const o = new THREE.Object3D(), p = new THREE.Vector3(), d = new THREE.Vector3(), q = new THREE.Vector3(), alvo = new THREE.Vector3();
  const pousar = (m: THREE.InstancedMesh, i: number, pos: V3, dir: V3, escala = 1) => {
    o.position.copy(pos);
    o.scale.setScalar(Math.max(.001, escala));
    o.lookAt(alvo.copy(pos).add(dir));
    o.updateMatrix();
    m.setMatrixAt(i, o.matrix);
  };

  function desenhar() {
    // via e viaduto: o carro aparece e some aos poucos nas pontas da rota (sem pular)
    carros.forEach((c, i) => {
      ponto(c.rota, c.s, c.faixa, c.ida, p, d);
      pousar(mCarros, i, p, d, c.ping ? Math.min(1, c.s / 8, (c.rota.total - c.s) / 8) : 1);
    });
    onibus.forEach((b, i) => {
      // frente: o centro fica meia carroceria atrás do nariz; o de trás segue o caminho (dobra na curva)
      const nariz = b.s;
      ponto(b.rota, nariz - COMP_FRENTE / 2, b.faixa, b.ida, p, d);
      ponto(b.rota, nariz, b.faixa, b.ida, q, alvo); d.subVectors(q, p).normalize();
      pousar(mFrente, i, p, d);
      const junta = nariz - COMP_FRENTE - JUNTA / 2;
      ponto(b.rota, junta, b.faixa, b.ida, p, d); pousar(mSanfona, i, p, d);
      ponto(b.rota, junta - JUNTA / 2 - COMP_TRAS / 2, b.faixa, b.ida, p, d);
      ponto(b.rota, junta, b.faixa, b.ida, q, alvo); d.subVectors(q, p).normalize();
      pousar(mTras, i, p, d);
    });
    for (const m of [mCarros, mFrente, mTras, mSanfona]) m.instanceMatrix.needsUpdate = true;
  }
  desenhar();

  return {
    ativos: () => carros.length + onibus.length > 0,
    atualizar(dt: number, parado: boolean) {
      if (parado || !dt) return;
      const t = Math.min(dt, .1);
      for (const c of carros) {
        c.s += c.vel * t;
        // no fim da rota recomeça do início, na mesma mão (não cai em cima de quem vem na outra)
        if (c.s > c.rota.total) c.s -= c.rota.total;
      }
      for (const b of onibus) {
        if (b.espera > 0) { b.espera -= t; continue; }
        const antes = b.s;
        b.s += VEL_ONIBUS * t;
        // para no terminal (o nariz na ponta da plataforma, no sentido em que vem)
        const parada = terminal < 0 ? -1 : (b.ida ? terminal + 40 : b.rota.total - terminal + 40);
        if (!b.parou && parada > 0 && antes < parada && b.s >= parada) { b.s = parada; b.espera = ESPERA_TERMINAL; b.parou = true; }
        if (b.s > b.rota.total + COMP_FRENTE + COMP_TRAS) { b.s = 0; b.parou = false; }
      }
      desenhar();
    },
  };
}
