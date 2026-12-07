/* Carro do mapa 3D (estacionados e trânsito): silhueta de hatch compacto extrudada, com capô,
   para-brisa, teto e traseira; vidros escuros em volta da cabine, rodas com calota, faróis e
   lanternas. As cores vão por vértice: a cor de cada instância tinge a lataria (branca aqui) e
   multiplica as outras partes, que por serem escuras continuam escuras. Frente para +z. */
import * as THREE from 'three';

export type Ponto2 = [number, number];

/** Arco da caixa de roda: de c+r até c-r passando por cima (perfil percorrido da frente para trás). */
export function arcoRoda(c: number, r: number, base: number, passos = 7): Ponto2[] {
  const pts: Ponto2[] = [];
  for (let k = 0; k <= passos; k++) { const a = (k / passos) * Math.PI; pts.push([c + r * Math.cos(a), base + r * Math.sin(a)]); }
  return pts;
}

/** Extruda um perfil lateral (z = comprimento, y = altura) na largura, centrado em x. */
export function extrudarPerfil(pts: Ponto2[], largura: number, bisel = .04, curva = 3, passos = 1): THREE.BufferGeometry {
  const forma = new THREE.Shape(pts.map(([z, y]) => new THREE.Vector2(z, y)));
  const fundo = Math.max(.001, largura - 2 * bisel);
  const g = new THREE.ExtrudeGeometry(forma, {depth: fundo, steps: passos, bevelEnabled: bisel > 0, bevelThickness: bisel, bevelSize: bisel * .8, bevelSegments: 3, curveSegments: curva});
  g.translate(0, 0, -fundo / 2);
  g.rotateY(-Math.PI / 2);   // x do perfil (comprimento) vira z; a largura vira x
  return g.index ? g.toNonIndexed() : g;
}

export function pintar(g: THREE.BufferGeometry, cor: string): THREE.BufferGeometry {
  const c = new THREE.Color(cor), arr = new Float32Array(g.attributes.position.count * 3);
  for (let i = 0; i < arr.length; i += 3) { arr[i] = c.r; arr[i + 1] = c.g; arr[i + 2] = c.b; }
  g.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return g;
}

const plano = (g: THREE.BufferGeometry) => (g.index ? g.toNonIndexed() : g);

export function juntarCoresNormais(gs: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const total = gs.reduce((s, g) => s + g.attributes.position.count, 0);
  const pos = new Float32Array(total * 3), nor = new Float32Array(total * 3), cor = new Float32Array(total * 3).fill(1);
  let o = 0;
  for (const g of gs) {
    pos.set(g.attributes.position.array as Float32Array, o * 3);
    nor.set(g.attributes.normal.array as Float32Array, o * 3);
    if (g.attributes.color) cor.set(g.attributes.color.array as Float32Array, o * 3);
    o += g.attributes.position.count;
  }
  const r = new THREE.BufferGeometry();
  r.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  r.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  r.setAttribute('color', new THREE.BufferAttribute(cor, 3));
  return r;
}

let cache: THREE.BufferGeometry | null = null;

/** Geometria do carro genérico (~4,2 m), compartilhada pelos estacionados e pelo trânsito. */
export function geometriaCarro(): THREE.BufferGeometry {
  if (cache) return cache;
  const BASE = .32, LATARIA = '#ffffff', VIDRO = '#3a4552', PRETO = '#26292d';
  // contorno de cima da frente para trás; o fundo volta de trás para a frente, contornando as rodas
  const fundo: Ponto2[] = [[-2.08, BASE], ...arcoRoda(-1.30, .40, BASE).reverse(), ...arcoRoda(1.33, .40, BASE).reverse(), [2.06, BASE]];
  const corpo: Ponto2[] = [[2.08, .40], [2.1, .62], [2.0, .80], [1.15, .96], [-1.75, 1.0], [-2.05, .95], [-2.1, .74], [-2.08, .40], ...fundo];
  const cabine: Ponto2[] = [[1.15, .95], [.40, 1.40], [-.95, 1.45], [-1.62, 1.34], [-1.80, .98]];
  const teto: Ponto2[] = [[.46, 1.39], [-.95, 1.44], [-1.60, 1.33], [-1.58, 1.38], [-.95, 1.50], [.40, 1.45]];
  const partes = [
    pintar(extrudarPerfil(corpo, 1.78, .05), LATARIA),
    pintar(extrudarPerfil(cabine, 1.52, .03), VIDRO),
    pintar(extrudarPerfil(teto, 1.56, .02), LATARIA),
  ];
  for (const z of [1.33, -1.30]) for (const x of [-.78, .78]) {
    partes.push(pintar(plano(new THREE.CylinderGeometry(.31, .31, .22, 10).rotateZ(Math.PI / 2).translate(x, .31, z)), PRETO));
    partes.push(pintar(plano(new THREE.CylinderGeometry(.18, .18, .235, 8).rotateZ(Math.PI / 2).translate(x, .31, z)), '#b8bec6'));
  }
  for (const x of [-.6, .6]) {
    partes.push(pintar(plano(new THREE.BoxGeometry(.4, .12, .06).translate(x, .72, 2.07)), '#fff6dc'));
    partes.push(pintar(plano(new THREE.BoxGeometry(.32, .14, .06).translate(x * 1.08, .84, -2.09)), '#d64a3a'));
  }
  partes.push(pintar(plano(new THREE.BoxGeometry(1.0, .14, .06).translate(0, .52, 2.08)), PRETO));   // grade
  cache = juntarCoresNormais(partes);
  return cache;
}
