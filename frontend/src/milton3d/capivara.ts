/* Milton em 3D, segunda versão (28/11, pedido: "mais assim, peludinho"): uma capivara de
   pelúcia, original do projeto. Corpo e cabeça fundidos em forma de pera, focinho grande e
   marrom, olhos pequenos e brilhantes, orelhas redondinhas, patinhas escuras na frente da
   barriga segurando uma bolinha e pés com dedinhos. Pelo de verdade por camadas (shell fur): a
   mesma forma repetida um pouco maior a cada camada, cada uma deixando passar só os "fios" de
   uma textura de ruído; dá o aspecto aveludado sem modelo externo. Luz macia, sem contorno.
   Humores: neutro, feliz, pensando, apontando, erro, ouvindo, dormindo.
   Gestos: pular, acenar, apontar, comemorar, virar, sim, nao, andar, parar. */
import * as THREE from 'three';
import {RoundedBoxGeometry} from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

export type Humor = 'neutro' | 'feliz' | 'pensando' | 'apontando' | 'erro' | 'ouvindo' | 'dormindo';
export type Gesto = 'pular' | 'acenar' | 'apontar' | 'comemorar' | 'virar' | 'sim' | 'nao' | 'andar' | 'parar';

const COR = {
  pelo: '#c48d5a', peloClaro: '#d9ab78', focinho: '#a2734e', pata: '#4f3426', olho: '#1d1410',
  orelhaDentro: '#8c6047', bochecha: '#e0918a', fone: '#f3d27a', foneEsc: '#d9ae4e', gota: '#9ccbe3', luz: '#fbf6ec', bola: ['#e8457f', '#f3d27a', '#3bb3d6'],
};

/* ---------------- pelo (shell fur) ---------------- */

let ruido: THREE.DataTexture | null = null;
function texturaDosFios(): THREE.DataTexture {
  if (ruido) return ruido;
  const n = 128, d = new Uint8Array(n * n * 4);
  let semente = 7;
  const aleat = () => { semente = (semente * 16807) % 2147483647; return semente / 2147483647; };
  for (let i = 0; i < n * n; i++) {
    const v = Math.floor(aleat() * 255);
    d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; d[i * 4 + 3] = 255;
  }
  ruido = new THREE.DataTexture(d, n, n, THREE.RGBAFormat);
  ruido.wrapS = ruido.wrapT = THREE.RepeatWrapping;
  ruido.magFilter = ruido.minFilter = THREE.NearestFilter;
  ruido.needsUpdate = true;
  return ruido;
}

const materiais = new Map<string, THREE.Material>();
/** Camada `k` de `total` do pelo (0 = pele, opaca). `fios`: repetição da textura (densidade). */
function materialPelo(cor: string, k: number, total: number, comprimento: number, fios: [number, number]): THREE.Material {
  const chave = `pelo${cor}${k}/${total}/${comprimento}/${fios}`;
  const pronto = materiais.get(chave);
  if (pronto) return pronto;
  const f = k / Math.max(1, total);
  const m = new THREE.MeshStandardMaterial({color: cor, roughness: .92, metalness: 0});
  m.onBeforeCompile = (s) => {
    s.uniforms.uDesloc = {value: f * comprimento};
    s.uniforms.uLimiar = {value: k === 0 ? -1 : .25 + f * .7};
    s.uniforms.uRaiz = {value: .72 + f * .28};
    s.uniforms.uFios = {value: new THREE.Vector2(...fios)};
    s.uniforms.uRuido = {value: texturaDosFios()};
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uDesloc;\nvarying vec2 vUvPelo;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed += normal * uDesloc + vec3(0.0, -0.35, 0.0) * uDesloc * uDesloc * 6.0;\nvUvPelo = uv;');
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uLimiar;\nuniform float uRaiz;\nuniform vec2 uFios;\nuniform sampler2D uRuido;\nvarying vec2 vUvPelo;')
      .replace('#include <color_fragment>', '#include <color_fragment>\nif (uLimiar >= 0.0 && texture2D(uRuido, vUvPelo * uFios).r < uLimiar) discard;\ndiffuseColor.rgb *= uRaiz;');
  };
  m.customProgramCacheKey = () => chave;
  materiais.set(chave, m);
  return m;
}

/** Malha peluda: a forma base + `camadas` cascas com os fios. */
function peludo(geo: THREE.BufferGeometry, cor: string, camadas: number, comprimento = .06, fios: [number, number] = [70, 40]): THREE.Group {
  const g = new THREE.Group();
  for (let k = 0; k <= camadas; k++) {
    const m = new THREE.Mesh(geo, materialPelo(cor, k, camadas, comprimento, fios));
    m.renderOrder = k;
    g.add(m);
  }
  return g;
}

function liso(cor: string, rugosidade = .8, extra: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
  const k = `liso${cor}${rugosidade}${JSON.stringify(extra)}`;
  if (!materiais.has(k)) materiais.set(k, new THREE.MeshStandardMaterial({color: cor, roughness: rugosidade, ...extra}));
  return materiais.get(k) as THREE.MeshStandardMaterial;
}
const ESFERA = new THREE.SphereGeometry(1, 40, 28);
const ESFERA_P = new THREE.SphereGeometry(1, 20, 14);
function bola(cor: string | THREE.Material, r: [number, number, number], pos: [number, number, number], geo = ESFERA_P) {
  const m = new THREE.Mesh(geo, typeof cor === 'string' ? liso(cor) : cor);
  m.scale.set(...r);
  m.position.set(...pos);
  return m;
}

/* ---------------- interface ---------------- */

export interface Capivara {
  grupo: THREE.Group;
  alvo: THREE.Vector3;
  altura: number;
  humor(h: Humor | string): void;
  gesto(g: Gesto): void;
  olhar(x: number, y: number): void;
  atualizar(t: number, dt: number): void;
  ocupado(): boolean;
  destruir(): void;
}

export const HUMORES: Record<string, Humor> = {
  idle: 'neutro', neutro: 'neutro', thinking: 'pensando', pensando: 'pensando', happy: 'feliz', feliz: 'feliz', comemorando: 'feliz',
  confuso: 'erro', offline: 'erro', erro: 'erro', listening: 'ouvindo', ouvindo: 'ouvindo', pointing: 'apontando', apontando: 'apontando',
  dormindo: 'dormindo', sleeping: 'dormindo',
};

/** `corpo`: enquadra o corpo inteiro (senão a câmera fica na cabeça); `camadas`: fios do pelo
    (menos em Miltons pequenos, onde não aparecem). */
export function criarCapivara({corpo = false, camadas = 12}: {corpo?: boolean; camadas?: number} = {}): Capivara {
  const grupo = new THREE.Group();
  const raiz = new THREE.Group();
  grupo.add(raiz);

  /* corpo em pera (barriga larga embaixo) */
  const tronco = new THREE.Group();
  raiz.add(tronco);
  const barriga = peludo(ESFERA, COR.pelo, camadas, .055, [64, 36]);
  barriga.scale.set(.98, 1.02, .88);
  barriga.position.y = -1.05;
  tronco.add(barriga);
  const peito = peludo(ESFERA, COR.peloClaro, Math.max(2, camadas >> 1), .04, [64, 36]);
  peito.scale.set(.62, .7, .42);
  peito.position.set(0, -1.02, .5);
  tronco.add(peito);

  /* cabeça: quase retangular, larga e com cantos suaves (capivara não tem cabeça oval), pousada
     na frente do corpo; o focinho é a continuação dela, com a frente alta e achatada ("nariz
     romano"). Olhos pequenos e estreitos no alto das laterais; narinas em fenda no alto da frente. */
  const cabeca = new THREE.Group();
  cabeca.position.set(0, .02, .1);
  raiz.add(cabeca);
  // fofura: cabeça mais redonda (cantos bem suaves), ainda mais larga que alta
  const CAIXA_CABECA = new RoundedBoxGeometry(1.24, 1.04, 1.06, 8, .5);
  const cranio = peludo(CAIXA_CABECA, COR.pelo, camadas, .045, [46, 46]);
  cabeca.add(cranio);
  const focinho = new THREE.Group();
  focinho.position.set(0, -.16, .52);
  cabeca.add(focinho);
  const ponte = peludo(new RoundedBoxGeometry(.66, .58, .44, 6, .27), COR.focinho, Math.max(2, camadas >> 1), .022, [40, 40]);
  ponte.position.y = -.06;
  focinho.add(ponte);
  // ponte do nariz: liga a testa ao focinho (sem ela, o focinho parecia uma máscara colada)
  const testa = peludo(new RoundedBoxGeometry(.5, .4, .44, 5, .2), COR.focinho, Math.max(2, camadas >> 1), .022, [30, 30]);
  testa.position.set(0, .2, -.1);
  testa.rotation.x = -.35;
  focinho.add(testa);
  // Sem almofada oval no nariz (isso é focinho de porco): na capivara as narinas são fendas
  // no próprio pelo, no alto da frente do focinho, um pouco afastadas.
  const narinas: THREE.Mesh[] = [];
  for (const s of [-1, 1]) {
    // narinas: fendas curtas, quase horizontais, nas pontas do rinário (não buracos de frente)
    // narinas: dois pontinhos ovais retos (inclinadas pareciam sobrancelhas bravas)
    const n = bola(liso('#5a3a2a', .6), [.035, .022, .02], [s * .12, .1, .235]);
    focinho.add(n);
    narinas.push(n);
  }
  // boquinha: um sorriso pequeno e macio
  const boca = new THREE.Mesh(new THREE.TorusGeometry(.07, .015, 8, 20, Math.PI), liso('#5a3a2a', .6));
  boca.rotation.z = Math.PI;
  boca.position.set(0, -.05, .235);
  focinho.add(boca);
  const bocaAberta = bola(liso('#7a3a30', .6), [.065, .05, .03], [0, -.1, .23]);
  bocaAberta.visible = false;
  focinho.add(bocaAberta);
  const olhos: THREE.Group[] = [];
  const fechados: THREE.Mesh[] = [];
  for (const s of [-1, 1]) {
    const o = new THREE.Group();
    // olhos de pelúcia: maiores, mais para a frente e com brilho grande
    o.position.set(s * .34, .2, .52);
    o.rotation.y = s * .42;
    o.add(bola(liso(COR.olho, .1, {metalness: .1}), [.1, .115, .06], [0, 0, 0]),
      bola(liso('#ffffff', .2, {emissive: '#ffffff', emissiveIntensity: .9}), [.034, .034, .02], [.03, .045, .05]),
      bola(liso('#ffffff', .2, {emissive: '#ffffff', emissiveIntensity: .9}), [.014, .014, .01], [-.03, -.04, .05]));
    cabeca.add(o);
    olhos.push(o);
    const arco = new THREE.Mesh(new THREE.TorusGeometry(.055, .016, 6, 14, Math.PI), liso(COR.olho, .5));
    arco.position.copy(o.position);
    arco.rotation.y = s * .42;
    arco.visible = false;
    cabeca.add(arco);
    fechados.push(arco);
  }
  const bochechas: THREE.Mesh[] = [];
  for (const s of [-1, 1]) {
    const b = bola(liso(COR.bochecha, 1, {transparent: true, opacity: .45}).clone(), [.11, .07, .03], [s * .44, -.08, .5]);
    b.rotation.y = s * .6;
    b.visible = false;
    cabeca.add(b);
    bochechas.push(b);
  }
  // orelhas redondinhas no alto, um pouco para trás
  const orelhas: THREE.Group[] = [];
  for (const s of [-1, 1]) {
    const pivo = new THREE.Group();
    pivo.position.set(s * .44, .5, -.24);
    pivo.rotation.z = s * -.35;
    const fora = peludo(ESFERA_P, COR.pelo, Math.max(2, camadas >> 2), .02, [30, 16]);
    fora.scale.set(.16, .18, .08);
    fora.position.y = .1;
    pivo.add(fora, bola(COR.orelhaDentro, [.1, .12, .04], [0, .1, .05]));
    cabeca.add(pivo);
    orelhas.push(pivo);
  }
  // acessórios dos humores
  const fone = new THREE.Group();
  {
    const arco = new THREE.Mesh(new THREE.TorusGeometry(.78, .05, 10, 32, Math.PI), liso(COR.fone, .4));
    arco.position.y = .05;
    arco.scale.set(1, 1.05, 1);
    fone.add(arco);
    for (const s of [-1, 1]) {
      const concha = new THREE.Mesh(new THREE.CylinderGeometry(.19, .19, .14, 24).rotateZ(Math.PI / 2), liso(COR.foneEsc, .4));
      concha.position.set(s * .78, 0, 0);
      fone.add(concha);
    }
    const mic = new THREE.Mesh(new THREE.CylinderGeometry(.02, .02, .5, 8).rotateX(Math.PI / 2.3), liso(COR.olho, .5));
    mic.position.set(-.62, -.28, .34);
    fone.add(mic);
    fone.visible = false;
    cabeca.add(fone);
  }
  const gota = new THREE.Group();
  {
    const vidro = liso(COR.gota, .2, {transparent: true, opacity: .9});
    const p = new THREE.Mesh(new THREE.ConeGeometry(.07, .12, 14), vidro);
    p.position.y = .09;
    gota.add(bola(vidro, [.075, .085, .075], [0, 0, 0]), p);
    gota.position.set(.6, .45, .3);
    gota.visible = false;
    cabeca.add(gota);
  }
  const bolhas: THREE.Mesh[] = [];
  for (let i = 0; i < 3; i++) {
    const b = bola(liso(COR.luz, .3), [.06, .06, .06], [0, 0, 0]);
    b.visible = false;
    cabeca.add(b);
    bolhas.push(b);
  }
  const zzz: THREE.Mesh[] = [];
  for (let i = 0; i < 2; i++) {
    const z = new THREE.Mesh(new THREE.TorusGeometry(.06 + i * .025, .018, 4, 4), liso(COR.luz, .3));
    z.visible = false;
    cabeca.add(z);
    zzz.push(z);
  }

  /* braços (patinhas escuras na frente da barriga) e pés com dedinhos */
  const bracos: THREE.Group[] = [];
  for (const s of [-1, 1]) {
    const ombro = new THREE.Group();
    ombro.position.set(s * .5, -.6, .6);
    const braco = peludo(ESFERA_P, COR.pelo, Math.max(2, camadas >> 1), .03, [30, 18]);
    braco.scale.set(.17, .26, .17);
    braco.position.set(-s * .06, -.18, .12);
    const mao = bola(liso(COR.pata, .75), [.13, .1, .12], [-s * .2, -.4, .32]);
    for (let d = -1; d <= 1; d++) mao.add(bola(liso(COR.pata, .75), [.32, .38, .4], [d * .55, -.2, .75]));
    ombro.add(braco, mao);
    raiz.add(ombro);
    bracos.push(ombro);
  }
  // a bolinha colorida que ele segura (some quando acena, aponta ou pensa)
  const brinquedo = new THREE.Group();
  {
    const b = new THREE.Mesh(new THREE.SphereGeometry(.13, 24, 16), liso(COR.bola[0], .35));
    const f1 = new THREE.Mesh(new THREE.TorusGeometry(.12, .035, 8, 28), liso(COR.bola[1], .35));
    const f2 = new THREE.Mesh(new THREE.TorusGeometry(.1, .03, 8, 28), liso(COR.bola[2], .35));
    f1.rotation.x = f2.rotation.x = Math.PI / 2;
    f1.position.y = -.02; f2.position.y = -.07;
    brinquedo.add(b, f1, f2);
    brinquedo.position.set(0, -.98, 1.0);
    brinquedo.rotation.z = .3;
    raiz.add(brinquedo);
  }
  const pernas: THREE.Group[] = [];
  for (const s of [-1, 1]) {
    const quadril = new THREE.Group();
    quadril.position.set(s * .46, -1.78, .3);
    const pe = bola(liso(COR.pata, .75), [.22, .1, .26], [0, -.12, .16]);
    for (let d = -1; d <= 1; d++) pe.add(bola(liso(COR.pata, .75), [.28, .55, .3], [d * .55, -.1, .85]));
    quadril.add(pe);
    raiz.add(quadril);
    pernas.push(quadril);
  }
  const sombra = new THREE.Mesh(new THREE.CircleGeometry(1, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({color: '#000000', transparent: true, opacity: .2, depthWrite: false}));
  sombra.scale.set(1.05, 1, .85);
  sombra.position.y = -1.99;
  grupo.add(sombra);

  /* ---------------- estado e animação ---------------- */
  let humorAtual: Humor = 'neutro';
  let gestoAtual: Gesto | null = null, gestoT0 = 0, andando = false;
  let olharX = 0, olharY = 0, olharAlvoX = 0, olharAlvoY = 0;
  let piscaEm = 1.5 + Math.random() * 2, piscando = 0, orelhaEm = 2 + Math.random() * 3;
  let agora = 0, trocaT0 = -1, pulo = 0;

  function aplicarHumor(h: Humor) {
    humorAtual = h;
    trocaT0 = agora;
    const feliz = h === 'feliz', dorme = h === 'dormindo';
    olhos.forEach((o) => { o.visible = !feliz && !dorme; });
    fechados.forEach((f) => { f.visible = feliz || dorme; f.rotation.z = dorme ? Math.PI : 0; });
    bochechas.forEach((b) => { b.visible = h !== 'erro'; (b.material as THREE.MeshStandardMaterial).opacity = feliz ? .6 : .32; });
    bocaAberta.visible = feliz;
    boca.visible = !feliz;
    boca.scale.set(1, h === 'erro' ? -.7 : h === 'pensando' ? .35 : 1, 1);
    fone.visible = h === 'ouvindo';
    gota.visible = h === 'erro';
    bolhas.forEach((b) => { b.visible = h === 'pensando'; });
    zzz.forEach((z) => { z.visible = dorme; });
  }
  aplicarHumor('neutro');
  const ease = (k: number) => 1 - (1 - k) ** 3;

  function atualizar(t: number, dt: number) {
    agora = t;
    const resp = Math.sin(t * 2.1) * .012;
    tronco.scale.set(1 + resp, 1 - resp * .6, 1 + resp);
    olharX += (olharAlvoX - olharX) * Math.min(1, dt * 5);
    olharY += (olharAlvoY - olharY) * Math.min(1, dt * 5);
    let virar = olharX * .45, inclinar = -olharY * .2, lado = 0;
    piscaEm -= dt;
    if (piscaEm <= 0 && humorAtual !== 'feliz' && humorAtual !== 'dormindo') { piscando = .15; piscaEm = 2.4 + Math.random() * 3.4; }
    if (piscando > 0) piscando -= dt;
    const fechar = piscando > 0 ? Math.sin((1 - piscando / .15) * Math.PI) : 0;
    olhos.forEach((o) => { o.scale.y = 1 - fechar * .92; });
    orelhaEm -= dt;
    const tremor = orelhaEm < 0 && orelhaEm > -.4 ? Math.sin((-orelhaEm / .4) * Math.PI * 3) * .35 : 0;
    if (orelhaEm < -.4) orelhaEm = 2.5 + Math.random() * 4;
    orelhas.forEach((o, i) => {
      const s = i ? 1 : -1, baixa = humorAtual === 'erro' || humorAtual === 'dormindo' ? .7 : 0;
      o.rotation.z = s * -(.35 - baixa) + (i ? tremor : 0);
    });
    // nariz fungando de vez em quando (capivara cheira tudo)
    const fungada = Math.max(0, Math.sin(t * 7)) * (Math.sin(t * .7) > .6 ? .025 : 0);
    focinho.scale.set(1 + fungada, 1 - fungada * .5, 1);
    if (humorAtual === 'pensando') {
      bolhas.forEach((b, i) => { const k = (t * .45 + i / 3) % 1; b.position.set(.55 + k * .3 + i * .05, .55 + k * .7, .2); b.scale.setScalar((.06 + i * .03) * (.5 + k * .8)); });
      virar += .2; inclinar -= .1; lado = .12;
    }
    if (humorAtual === 'apontando') lado = .16;
    if (humorAtual === 'ouvindo') lado = Math.sin(t * 1.6) * .1;
    if (humorAtual === 'erro') gota.position.y = .45 - ((t * .5) % 1) * .2;
    if (humorAtual === 'dormindo') {
      zzz.forEach((z, i) => { const k = (t * .3 + i * .5) % 1; z.position.set(.55 + k * .35, .55 + k * .55, .2); z.scale.setScalar(.6 + k); });
      inclinar += .14 + Math.sin(t * 1.2) * .04;
    }
    if (humorAtual === 'feliz') bocaAberta.scale.y = .055 * (1 + Math.sin(t * 3) * .1);
    const kt = trocaT0 >= 0 ? (t - trocaT0) / .35 : 1;
    let puloY = kt < 1 ? Math.sin(kt * Math.PI) * .07 : 0;
    let giro = 0, acenar = 0, apontar = 0, aceno = 0, sim = 0, nao = 0;
    if (gestoAtual) {
      const g = t - gestoT0;
      const dur: Record<string, number> = {pular: .55, acenar: 1.4, apontar: 1.6, comemorar: 1.7, virar: .7, sim: .8, nao: .8};
      const k = Math.min(1, g / (dur[gestoAtual] || 1));
      if (gestoAtual === 'pular') puloY += Math.sin(k * Math.PI) * .32;
      if (gestoAtual === 'comemorar') { puloY += Math.abs(Math.sin(k * Math.PI * 2)) * .42; giro = ease(k) * Math.PI * 2; acenar = Math.sin(k * Math.PI); }
      if (gestoAtual === 'acenar') aceno = Math.sin(k * Math.PI);
      if (gestoAtual === 'apontar') { apontar = Math.sin(Math.min(1, k * 1.6) * Math.PI / 2) * (1 - Math.max(0, (k - .75) / .25)); lado += apontar * .15; }
      if (gestoAtual === 'virar') giro = Math.sin(k * Math.PI) * .55;
      if (gestoAtual === 'sim') sim = Math.sin(k * Math.PI * 4) * .16 * (1 - k);
      if (gestoAtual === 'nao') nao = Math.sin(k * Math.PI * 4) * .28 * (1 - k);
      if (k >= 1) gestoAtual = null;
    }
    pulo += (puloY - pulo) * Math.min(1, dt * 18);
    raiz.position.y = pulo;
    raiz.rotation.y = giro;
    cabeca.rotation.set(inclinar + sim, virar + nao, lado);
    const passo = andando ? Math.sin(t * 9) : 0;
    pernas.forEach((p, i) => { p.position.z = .3 + (i ? 1 : -1) * passo * .14; p.position.y = -1.78 + Math.max(0, (i ? 1 : -1) * passo) * .08; });
    raiz.position.y += andando ? Math.abs(Math.cos(t * 9)) * .05 : 0;
    raiz.rotation.z = andando ? Math.sin(t * 9) * .05 : 0;
    brinquedo.visible = !aceno && !apontar && !acenar && humorAtual !== 'pensando';
    bracos.forEach((b, i) => {
      const s = i ? 1 : -1;
      let z = 0, x = andando ? (i ? -1 : 1) * passo * .35 : 0;
      if (i === 1 && aceno) { z = -aceno * 2.2; x = -.4 * aceno + Math.sin(t * 14) * .2 * aceno; }
      if (i === 1 && apontar) { z = -apontar * 1.1; x = -apontar * 1.2; }
      if (acenar) { z = s * -acenar * 2.4; x = -.5 * acenar; }
      if (humorAtual === 'pensando' && i === 0 && !gestoAtual) { x = -1.4; z = -.5; }
      b.rotation.set(x, 0, z);
    });
  }

  return {
    grupo,
    alvo: new THREE.Vector3(0, corpo ? -.85 : .08, 0),
    altura: corpo ? 2.9 : 1.6,
    humor(h) { const n = HUMORES[h] || (h as Humor); if (n !== humorAtual) aplicarHumor(n); },
    gesto(g) {
      if (g === 'andar') { andando = true; return; }
      if (g === 'parar') { andando = false; return; }
      gestoAtual = g; gestoT0 = agora;
    },
    olhar(x, y) { olharAlvoX = Math.max(-1, Math.min(1, x)); olharAlvoY = Math.max(-1, Math.min(1, y)); },
    atualizar,
    ocupado: () => Boolean(gestoAtual) || andando || agora - trocaT0 < .5 || Math.abs(olharAlvoX - olharX) > .01,
    destruir() {
      // geometrias compartilhadas (ESFERA, ESFERA_P) ficam; as próprias saem
      grupo.traverse((o) => { const g = (o as THREE.Mesh).geometry; if (g && g !== ESFERA && g !== ESFERA_P) g.dispose(); });
    },
  };
}

/** Luz de estúdio macia: céu quente, luz principal de cima à esquerda, preenchimento e contraluz
    (separa o pelo do fundo escuro). */
export function luzesDoMilton(cena: THREE.Scene): void {
  cena.add(new THREE.HemisphereLight('#fff4e6', '#5e4330', 1.6));
  const chave = new THREE.DirectionalLight('#fff0dc', 2.4);
  chave.position.set(-2.5, 3.5, 4);
  const enche = new THREE.DirectionalLight('#ffe6cc', .7);
  enche.position.set(3, 1, 3);
  const contra = new THREE.DirectionalLight('#e8f0ff', 1.6);
  contra.position.set(1, 3, -4);
  cena.add(chave, enche, contra);
}

/** Mini-campus redondo (gramado, calçada, árvores e prediozinhos) para a tela de carregamento. */
export function miniCampus(): THREE.Group {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(new THREE.SphereGeometry(2.2, 40, 28), liso('#9fbb6c', .9)));
  const faixa = new THREE.Mesh(new THREE.TorusGeometry(2.2, .16, 8, 64), liso('#e7dfcd', .9));
  faixa.rotation.y = Math.PI / 2;
  g.add(faixa);
  const coisas: [string, number, number, number][] = [
    ['arvore', .5, .9, .0], ['arvore', 1.4, -.8, .3], ['predio', 2.2, .7, 0], ['arvore', 3.0, .6, .2], ['predio', 3.9, -.75, .1],
    ['arvore', 4.6, -.9, .2], ['predio', 5.4, .8, .1], ['arvore', 5.9, .5, 0],
  ];
  for (const [tipo, ang, lado, gir] of coisas) {
    const pivo = new THREE.Group();
    pivo.rotation.x = ang;
    const obj = new THREE.Group();
    if (tipo === 'arvore') {
      const tronco = new THREE.Mesh(new THREE.CylinderGeometry(.05, .07, .3, 8), liso('#835E3A'));
      tronco.position.y = .15;
      const copa = new THREE.Mesh(new THREE.IcosahedronGeometry(.28, 1), liso('#5f8f4e', .9));
      copa.position.y = .45;
      obj.add(tronco, copa);
    } else {
      const altura = .35 + ((ang * 37) % 1) * .25;
      const bloco = new THREE.Mesh(new RoundedBoxGeometry(.55, altura, .45, 2, .05), liso('#e9dcc3'));
      bloco.position.y = altura / 2;
      const teto = new THREE.Mesh(new RoundedBoxGeometry(.6, .06, .5, 2, .02), liso('#2f6690', .6));
      teto.position.y = altura + .02;
      obj.add(bloco, teto);
    }
    obj.position.set(lado, 2.18, 0);
    obj.rotation.y = gir;
    pivo.add(obj);
    g.add(pivo);
  }
  return g;
}
