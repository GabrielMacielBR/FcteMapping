/* Easter egg do estacionamento: um Ford Ka hatch 2015 prata, bem mais detalhado que os outros
   carros, parado discretamente numa ponta de fileira. De longe é só mais um carro; de perto ganha
   aura: um halo azul-violeta no chão (como a luz da foto que inspirou) e brilhos subindo devagar.
   À noite acende faróis e lanternas. Placa Mercosul fictícia. Frente para +z, medidas em metros
   (3,89 × 1,70 × 1,52; entre-eixos 2,49). */
import * as THREE from 'three';
import {RoomEnvironment} from 'three/examples/jsm/environments/RoomEnvironment.js';
import {mergeVertices} from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {arcoRoda, extrudarPerfil, type Ponto2} from './carro.ts';

export interface FordKa {grupo: THREE.Group; atualizar(t: number, camera: THREE.Camera): void; noite(valor: number): void; perto: boolean}

function texturaPlaca(): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = 256; c.height = 84;
  const g = c.getContext('2d')!;
  g.fillStyle = '#f4f6f8'; g.fillRect(0, 0, 256, 84);
  g.fillStyle = '#1f4fa3'; g.fillRect(0, 0, 256, 20);
  g.fillStyle = '#ffffff'; g.font = 'bold 13px sans-serif'; g.textAlign = 'center'; g.fillText('BRASIL', 128, 15);
  g.fillStyle = '#16181b'; g.font = 'bold 46px monospace'; g.fillText('FCT2E15', 128, 70);
  g.strokeStyle = '#1b1d20'; g.lineWidth = 4; g.strokeRect(2, 2, 252, 80);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

function texturaHalo(): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d')!;
  const r = g.createRadialGradient(128, 128, 8, 128, 128, 128);
  r.addColorStop(0, 'rgba(150,140,255,.85)'); r.addColorStop(.35, 'rgba(110,100,255,.45)');
  r.addColorStop(.62, 'rgba(90,120,255,.16)'); r.addColorStop(.78, 'rgba(170,190,255,.22)'); r.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = r; g.fillRect(0, 0, 256, 256);
  return new THREE.CanvasTexture(c);
}

function texturaBrilho(): THREE.CanvasTexture {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(.25, 'rgba(210,215,255,.7)'); r.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  g.fillStyle = 'rgba(255,255,255,.9)'; g.fillRect(30, 4, 4, 56); g.fillRect(4, 30, 56, 4);   // estrelinha
  return new THREE.CanvasTexture(c);
}

export function criarFordKa(renderer: THREE.WebGLRenderer, tingir: (m: THREE.Material) => void): FordKa {
  const grupo = new THREE.Group();
  grupo.name = 'ford-ka-2015';
  // Reflexo do metal: um ambiente de estúdio só para os materiais do Ka (a cena continua toon).
  const pmrem = new THREE.PMREMGenerator(renderer);
  const ambiente = pmrem.fromScene(new RoomEnvironment(), .04).texture;
  pmrem.dispose();

  const m = {
    lataria: new THREE.MeshPhysicalMaterial({color: '#a7adb4', metalness: .62, roughness: .36, clearcoat: .8, clearcoatRoughness: .18, envMap: ambiente, envMapIntensity: .55}),
    vidro: new THREE.MeshPhysicalMaterial({color: '#151b22', metalness: .3, roughness: .06, clearcoat: 1, envMap: ambiente, envMapIntensity: 1.4}),
    plastico: new THREE.MeshStandardMaterial({color: '#131517', roughness: .62, envMap: ambiente, envMapIntensity: .3}),
    pneu: new THREE.MeshStandardMaterial({color: '#141618', roughness: .92}),
    calota: new THREE.MeshStandardMaterial({color: '#cfd3d8', metalness: .9, roughness: .22, envMap: ambiente}),
    cromo: new THREE.MeshStandardMaterial({color: '#e3e6ea', metalness: 1, roughness: .12, envMap: ambiente}),
    farol: new THREE.MeshStandardMaterial({color: '#dfe6ec', metalness: .2, roughness: .05, emissive: '#fff1cf', emissiveIntensity: .15, envMap: ambiente}),
    lanterna: new THREE.MeshStandardMaterial({color: '#8d1414', roughness: .2, emissive: '#ff2a18', emissiveIntensity: .12, envMap: ambiente}),
    selo: new THREE.MeshStandardMaterial({color: '#1d3f8f', metalness: .4, roughness: .25, envMap: ambiente}),
    placa: new THREE.MeshBasicMaterial({map: texturaPlaca()}),
  };
  for (const mat of Object.values(m)) tingir(mat);

  const peca = (g: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0) => {
    const malha = new THREE.Mesh(g, mat);
    malha.position.set(x, y, z); malha.castShadow = true; malha.receiveShadow = true;
    grupo.add(malha); return malha;
  };

  // ---------------------------------------------------------------- lataria
  // O Ka é redondinho: contorno lateral em curva (spline), planta que afina nas pontas, vidros que se
  // inclinam para dentro e teto abaulado. Todas as peças passam pela mesma deformação, então encaixam.
  const suave = (pts: Ponto2[], n = 56): Ponto2[] => new THREE.SplineCurve(pts.map(([z, y]) => new THREE.Vector2(z, y))).getPoints(n).map((v) => [v.x, v.y] as Ponto2);
  const arredondar = (g: THREE.BufferGeometry) => {
    const p = g.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < p.count; i++) {
      let x = p.getX(i), y = p.getY(i);
      const z = p.getZ(i);
      const ponta = THREE.MathUtils.smoothstep(Math.min(1, Math.abs(z) / 1.98), .5, 1);
      const alto = THREE.MathUtils.clamp((y - .95) / .6, 0, 1), baixo = THREE.MathUtils.clamp((.48 - y) / .18, 0, 1);
      x *= (1 - .2 * ponta * ponta) * (1 - .17 * alto) * (1 - .05 * baixo);   // cantos, vidros e saia
      const lado = Math.min(1, Math.abs(x) / .85);
      y -= .08 * lado * lado * alto;                                              // teto abaulado
      if (y > .6) y -= .06 * lado * lado * ponta;                                 // capô e tampa caem nas quinas
      p.setXYZ(i, x, y, z);
    }
    g.deleteAttribute('normal'); g.deleteAttribute('uv');
    const liso = mergeVertices(g, 1e-4);                                          // normais suaves: a luz escorrega
    liso.computeVertexNormals();
    return liso;
  };
  const casca = (pts: Ponto2[], largura: number, bisel: number) => arredondar(extrudarPerfil(pts, largura, bisel, 6, 10));
  const BASE = .30;
  const fundo: Ponto2[] = [[-1.92, BASE], ...arcoRoda(-1.25, .37, BASE, 12).reverse(), ...arcoRoda(1.24, .37, BASE, 12).reverse(), [1.92, BASE]];
  // frente baixa e curta, capô em cunha, linha de cintura subindo para trás (o "kinetic design")
  const corpo: Ponto2[] = [...suave([[1.92, .34], [1.965, .5], [1.96, .66], [1.86, .80], [1.55, .88], [1.15, .93], [.98, .955],
    [-.4, 1.0], [-1.30, 1.05], [-1.74, 1.08], [-1.9, 1.04], [-1.955, .86], [-1.975, .58], [-1.94, .38]]), ...fundo];
  peca(casca(corpo, 1.70, .09), m.lataria);
  // cabine de vidro (para-brisa, laterais, vidro traseiro), um pouco mais estreita que a lataria
  const cabine: Ponto2[] = [...suave([[.99, .95], [.62, 1.2], [.2, 1.43], [-.35, 1.505], [-1.05, 1.515], [-1.5, 1.465], [-1.72, 1.27], [-1.88, 1.05]], 40),
    [-1.30, 1.035], [-.4, .985]];
  peca(casca(cabine, 1.52, .06), m.vidro);
  // teto, colunas A e C na cor da lataria; coluna B preta (detalhe do Ka)
  peca(casca([...suave([[.27, 1.425], [-.35, 1.5], [-1.05, 1.51], [-1.47, 1.465]], 24), ...suave([[-1.45, 1.53], [-1.05, 1.57], [-.35, 1.56], [.2, 1.49]], 24)], 1.57, .03), m.lataria);
  peca(casca([[.99, .95], [.9, .955], [.17, 1.44], [.27, 1.43]], 1.545, .02), m.lataria);
  peca(casca([[-1.12, 1.03], [-1.37, 1.47], [-1.58, 1.39], [-1.72, 1.06]], 1.545, .02), m.lataria);
  peca(new THREE.BoxGeometry(1.36, .46, .09), m.plastico, 0, 1.22, -.32);   // coluna B
  // aerofólio sobre o vidro traseiro e antena no teto
  const aero = peca(new THREE.BoxGeometry(1.2, .05, .2), m.lataria, 0, 1.53, -1.52); aero.rotation.x = -.18;
  const antena = peca(new THREE.CylinderGeometry(.006, .012, .42, 5).translate(0, .21, 0), m.plastico, 0, 1.55, -1.18); antena.rotation.x = -.55;

  // ---------------------------------------------------------------- frente
  peca(new THREE.BoxGeometry(1.02, .24, .08), m.plastico, 0, .5, 1.94);          // grade trapezoidal grande
  for (let k = -3; k <= 3; k++) peca(new THREE.BoxGeometry(.012, .2, .02), m.cromo, k * .13, .5, 1.985);
  peca(new THREE.BoxGeometry(.66, .05, .05), m.plastico, 0, .73, 1.93);          // grade superior fina
  const selo = peca(new THREE.CylinderGeometry(.075, .075, .02, 16), m.selo, 0, .73, 1.965); selo.rotation.x = Math.PI / 2; selo.scale.set(1, 1, .5);
  for (const lado of [-1, 1]) {
    const farol = peca(new THREE.BoxGeometry(.38, .1, .3), m.farol, lado * .5, .77, 1.76);
    farol.rotation.set(-.12, lado * -.42, lado * .1);                              // farol puxado para a lateral
    peca(new THREE.CylinderGeometry(.06, .06, .04, 12).rotateX(Math.PI / 2), m.cromo, lado * .56, .42, 1.93);   // neblina
    peca(new THREE.BoxGeometry(.035, .16, .2), m.plastico, lado * .76, .36, 1.6);  // canto do para-choque
    // retrovisor (carcaça na cor do carro, braço preto)
    peca(new THREE.BoxGeometry(.05, .05, .1), m.plastico, lado * .87, 1.0, .82);
    peca(new THREE.BoxGeometry(.11, .12, .2), m.lataria, lado * .95, 1.05, .78);
    // linhas das portas, soleira e maçanetas
    for (const z of [.95, -.05, -.98]) peca(new THREE.BoxGeometry(.012, .52, .012), m.plastico, lado * .851, .72, z);
    peca(new THREE.BoxGeometry(.02, .05, 2.2), m.plastico, lado * .85, .36, 0);
    for (const z of [.08, -.86]) peca(new THREE.BoxGeometry(.03, .03, .14), m.cromo, lado * .862, .9, z);
    // lanterna vertical na coluna traseira
    const lanterna = peca(new THREE.BoxGeometry(.13, .3, .1), m.lanterna, lado * .63, .98, -1.89);
    lanterna.rotation.y = lado * .25;
  }
  peca(new THREE.BoxGeometry(1.5, .16, .05), m.plastico, 0, .4, -1.965);         // para-choque traseiro
  // placas (fictícias)
  peca(new THREE.PlaneGeometry(.4, .13), m.placa, 0, .44, 1.99);
  const placaT = peca(new THREE.PlaneGeometry(.4, .13), m.placa, 0, .66, -1.985); placaT.rotation.y = Math.PI;

  // ---------------------------------------------------------------- rodas com calota
  for (const z of [1.24, -1.25]) for (const lado of [-1, 1]) {
    peca(new THREE.CylinderGeometry(.29, .29, .19, 22).rotateZ(Math.PI / 2), m.pneu, lado * .73, .29, z);
    peca(new THREE.CylinderGeometry(.2, .2, .02, 20).rotateZ(Math.PI / 2), m.calota, lado * .83, .29, z);
    for (let k = 0; k < 8; k++) {                                                   // raios da calota
      const raio = peca(new THREE.BoxGeometry(.012, .13, .035), m.plastico, lado * .842, .29, z);
      raio.rotation.x = (k / 8) * Math.PI * 2;
      raio.position.y += Math.cos(raio.rotation.x) * .1; raio.position.z += Math.sin(raio.rotation.x) * .1;
    }
    peca(new THREE.CylinderGeometry(.05, .05, .025, 12).rotateZ(Math.PI / 2), m.cromo, lado * .845, .29, z);
  }

  // ---------------------------------------------------------------- aura
  const matHalo = new THREE.MeshBasicMaterial({map: texturaHalo(), transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4});
  const halo = new THREE.Mesh(new THREE.PlaneGeometry(9, 9).rotateX(-Math.PI / 2), matHalo);
  halo.position.y = .12; halo.renderOrder = 3; grupo.add(halo);
  const N = 30, pos = new Float32Array(N * 3), vel: number[] = [];
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2 * 3.1, r = 1.4 + ((i * 37) % 17) / 9;
    pos.set([Math.cos(a) * r, ((i * 53) % 25) / 10, Math.sin(a) * r * 1.3], i * 3); vel.push(.18 + ((i * 29) % 11) / 40);
  }
  const geoBrilho = new THREE.BufferGeometry(); geoBrilho.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const matBrilho = new THREE.PointsMaterial({map: texturaBrilho(), size: .34, color: '#dfe2ff', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0});
  const brilhos = new THREE.Points(geoBrilho, matBrilho); grupo.add(brilhos);
  // fachos dos faróis à noite
  const matFacho = new THREE.MeshBasicMaterial({color: '#fff2d2', transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0, side: THREE.DoubleSide});
  for (const lado of [-1, 1]) {
    const facho = new THREE.Mesh(new THREE.ConeGeometry(1.1, 6, 16, 1, true).rotateX(-Math.PI / 2).translate(0, 0, 3), matFacho);
    facho.position.set(lado * .56, .72, 1.95); facho.rotation.x = .06; grupo.add(facho);
  }

  let noite = 0, ultimo = 0;
  const alvo = new THREE.Vector3();
  const ka: FordKa = {
    grupo, perto: false,
    noite(valor) {
      noite = valor;
      m.farol.emissiveIntensity = .15 + valor * 2.4;
      m.lanterna.emissiveIntensity = .12 + valor * 1.6;
    },
    atualizar(t, camera) {
      grupo.getWorldPosition(alvo);
      const d = camera.position.distanceTo(alvo);
      const f = THREE.MathUtils.clamp((150 - d) / 100, 0, 1);   // discreto de longe, com aura de perto
      ka.perto = f > 0;
      const dt = ultimo ? Math.min(.1, t - ultimo) : 0; ultimo = t;
      matHalo.opacity = Math.min(1, f * (.75 + .2 * Math.sin(t * 1.3)) * (1 + noite * .5));
      matBrilho.opacity = f * (.55 + .3 * Math.sin(t * 2.7));
      matFacho.opacity = f * noite * .1;
      halo.rotation.y = t * .08;
      if (f > 0 && dt) {
        for (let i = 0; i < N; i++) {
          let y = pos[i * 3 + 1] + vel[i] * dt;
          if (y > 2.8) y = 0;
          pos[i * 3 + 1] = y;
        }
        geoBrilho.attributes.position.needsUpdate = true;
      }
    },
  };
  return ka;
}
