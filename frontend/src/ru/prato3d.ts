/* Prato do RU em 3D (Three.js), no estilo cartoon dos modelos de comida do Sketchfab.

   Nada é baixado nem escaneado: cada porção é montada por código a partir do nome do item do
   cardápio do dia ("arroz integral", "feijão preto", "frango grelhado"...). Montinhos com volume
   (arroz, feijão, purê) levam grãos por cima; proteína e legumes são pedaços inteiros. O mesmo
   nome monta sempre a mesma porção (sorteio fixo pelo nome).

   O prato gira devagar sozinho e com o dedo, só na horizontal: o arrasto vertical continua
   rolando a página (touch-action: pan-y). Tocar numa porção chama onTocar(grupo). Sem WebGL,
   montarPrato3D devolve null e a tela fica com o desenho em SVG (prato.ts). */
import * as THREE from 'three';
import {pilhas, sorteio, tem, semAcento, type Item, type Pilha} from './prato.ts';

export interface Opcoes3D {grupos: string[]; escolha: Record<string, Item | null>; extras: Item[]}
export interface Prato3D {atualizar(o: Opcoes3D): void; destacar(grupo: string | null): void; apresentar(atraso?: number): void; destruir(): void}

const ESCALA = 1 / 150;           // 150 px do layout 2D (prato.ts) = 1 unidade
const reduzir = matchMedia('(prefers-reduced-motion: reduce)');

/* ---------- materiais e utilidades ---------- */

const materiais = new Map<string, THREE.MeshStandardMaterial>();
function mat(cor: string, rugosidade = .75, extra: THREE.MeshStandardMaterialParameters = {}): THREE.MeshStandardMaterial {
  const chave = `${cor}|${rugosidade}|${JSON.stringify(extra)}`;
  let m = materiais.get(chave);
  if (!m) { m = new THREE.MeshStandardMaterial({color: cor, roughness: rugosidade, metalness: 0, ...extra}); materiais.set(chave, m); }
  return m;
}

const malha = (g: THREE.BufferGeometry, m: THREE.Material) => {
  const x = new THREE.Mesh(g, m);
  x.castShadow = true;
  x.receiveShadow = true;
  return x;
};

/* Montinho: meia esfera achatada, com a borda irregular (comida servida com a concha). */
function montinho(r: number, h: number, cor: string, rnd: () => number, rugosidade = .8): {obj: THREE.Mesh; altura: (x: number, z: number) => number} {
  const g = new THREE.SphereGeometry(1, 40, 14, 0, Math.PI * 2, 0, Math.PI / 2);
  const ondas = [rnd() * 6, rnd() * 6, rnd() * 6];
  const borda = (a: number) => 1 + .07 * Math.sin(3 * a + ondas[0]) + .05 * Math.sin(5 * a + ondas[1]) + .03 * Math.sin(8 * a + ondas[2]);
  const p = g.attributes.position as THREE.BufferAttribute;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const k = borda(Math.atan2(z, x)) * (1 + .04 * Math.sin(x * 9 + z * 7));
    p.setXYZ(i, x * r * k, y * h * (1 + .06 * Math.sin(x * 11 + z * 5)), z * r * k);
  }
  g.computeVertexNormals();
  const obj = malha(g, mat(cor, rugosidade));
  // Altura da superfície num ponto (x, z) do montinho: para assentar grãos e pedaços por cima.
  const altura = (x: number, z: number) => {
    const d = Math.hypot(x, z) / (r * borda(Math.atan2(z, x)));
    return d >= 1 ? 0 : h * Math.sqrt(1 - d * d);
  };
  return {obj, altura};
}

/* Muitos pedaços iguais (grãos, feijões, folhas) numa malha só: leve até em celular fraco. */
function espalhar(geo: THREE.BufferGeometry, cores: string[], quantos: number, r: number, altura: (x: number, z: number) => number,
                  rnd: () => number, tamanho: [number, number], rugosidade = .7, deitado = true): THREE.InstancedMesh {
  const inst = new THREE.InstancedMesh(geo, mat('#ffffff', rugosidade), quantos);
  inst.castShadow = true;
  inst.receiveShadow = true;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), pos = new THREE.Vector3();
  const cor = new THREE.Color();
  for (let i = 0; i < quantos; i++) {
    const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * r * .92;
    const x = Math.cos(a) * d, z = Math.sin(a) * d;
    pos.set(x, altura(x, z) + tamanho[0] * .2, z);
    e.set(deitado ? (rnd() - .5) * .6 : rnd() * Math.PI, rnd() * Math.PI * 2, deitado ? (rnd() - .5) * .6 : rnd() * Math.PI);
    q.setFromEuler(e);
    const t = tamanho[0] + rnd() * (tamanho[1] - tamanho[0]);
    s.set(t, t, t);
    m.compose(pos, q, s);
    inst.setMatrixAt(i, m);
    inst.setColorAt(i, cor.set(cores[i % cores.length]));
  }
  return inst;
}

const grao = new THREE.SphereGeometry(1, 8, 6).scale(1, .42, .42);          // arroz
const caroco = new THREE.SphereGeometry(1, 10, 8).scale(1, .55, .68);       // feijão, grão de bico
const bolinha = new THREE.SphereGeometry(1, 10, 8);
const cubinho = new THREE.BoxGeometry(1, 1, 1);
const folha = (() => {                                                       // folha de alface curvada
  const g = new THREE.SphereGeometry(1, 12, 8, 0, Math.PI * 2, 0, Math.PI / 3.2).scale(1, .35, .7);
  return g;
})();
const tirinha = new THREE.BoxGeometry(1, .12, .12);                         // cenoura ralada, batata palha
const rodela = new THREE.CylinderGeometry(1, 1, .18, 18);

/* ---------- cada grupo ---------- */

function arroz(nome: string, r: number, rnd: () => number): THREE.Group {
  const g = new THREE.Group();
  const integral = tem(nome, /integral|parboil/);
  const {obj, altura} = montinho(r, r * .46, integral ? '#cdb68c' : '#efe9da', rnd, .9);
  g.add(obj, espalhar(grao, integral ? ['#e2cfa6', '#d6bf92', '#c9ad7c'] : ['#fffdf7', '#f6f1e4', '#ffffff'], 520, r, altura, rnd, [.026, .034]));
  return g;
}

function feijao(nome: string, r: number, rnd: () => number): THREE.Group {
  const g = new THREE.Group();
  const preto = tem(nome, /preto|feijoada|tropeiro/);
  const {obj, altura} = montinho(r, r * .32, preto ? '#1b100d' : '#3f1d10', rnd, .35);
  g.add(obj, espalhar(caroco, preto ? ['#2e1d19', '#22150f', '#3b2722'] : ['#7b3a22', '#6a301b', '#8a4529'], 230, r, altura, rnd, [.034, .042], .4));
  if (tem(nome, /feijoada|linguica|bacon|calabresa/)) g.add(espalhar(rodela, ['#a0523a', '#8f4530'], 10, r * .8, altura, rnd, [.05, .06]));
  return g;
}

function salada(nome: string, r: number, rnd: () => number): THREE.Group {
  const g = new THREE.Group();
  const escuras = tem(nome, /rucula|agriao|acelga|couve/);
  const {obj, altura} = montinho(r * .95, r * .4, escuras ? '#2f6e27' : '#4f9a3a', rnd, .7);
  g.add(obj, espalhar(folha, escuras ? ['#2f6e27', '#3f8a33', '#4c9a3a'] : ['#6dbb4c', '#86cc5a', '#5aa83f', '#9bd36a'], 70, r, altura, rnd, [.09, .13], .6, false));
  if (tem(nome, /tomate|mista|variada/) || !tem(nome, /pepino|beterraba|cenoura|repolho|rucula|agriao/)) {
    for (let i = 0; i < 4; i++) {
      const a = rnd() * Math.PI * 2, d = rnd() * r * .6, x = Math.cos(a) * d, z = Math.sin(a) * d;
      const t = malha(new THREE.CylinderGeometry(.075, .075, .03, 20), [mat('#e2412f', .5), mat('#f6745a', .6), mat('#f6745a', .6)] as unknown as THREE.Material);
      t.position.set(x, altura(x, z) + .02, z);
      t.rotation.set((rnd() - .5) * .8, 0, (rnd() - .5) * .8);
      g.add(t);
    }
  }
  if (tem(nome, /cenoura|mista|variada/)) g.add(espalhar(tirinha, ['#f07f1c', '#f59a3c'], 90, r * .55, altura, rnd, [.07, .1], .7, false));
  if (tem(nome, /pepino/)) g.add(espalhar(rodela, ['#d6ebb0'], 8, r * .7, altura, rnd, [.06, .07]));
  if (tem(nome, /beterraba/)) g.add(espalhar(cubinho, ['#8e1f3f', '#a52a4d'], 30, r * .7, altura, rnd, [.03, .04]));
  if (tem(nome, /repolho roxo|roxo/)) g.add(espalhar(tirinha, ['#7b3f8c', '#9b5aab'], 60, r * .8, altura, rnd, [.08, .1], .7, false));
  return g;
}

/* Filé grelhado: bloco arredondado dourado com as marcas da grelha. */
function grelhado(cor: string, marca: string, w: number, d: number): THREE.Group {
  const g = new THREE.Group();
  const corpo = new THREE.SphereGeometry(1, 24, 12).scale(w, .1, d);
  g.add(malha(corpo, mat(cor, .55)));
  for (let k = -1; k <= 1; k++) {
    const m = malha(new THREE.BoxGeometry(w * 1.4, .012, .022), mat(marca, .8));
    m.position.set(0, .09, k * d * .45);
    m.rotation.y = .5;
    m.scale.x = Math.sqrt(1 - (k * .45) ** 2);
    g.add(m);
  }
  return g;
}

function proteina(item: Item, r: number, rnd: () => number): THREE.Group {
  const g = new THREE.Group();
  const nome = item.nome;
  // Pratos com molho e grãos: montinho de molho com pedaços.
  if (tem(nome, /strogonoff|estrogonofe|ensopad|cozid|picadinho|guisad|fricasse|moqueca|xinxim|ao molho|lentilha|grao de bico|soja|pts|chili|curry/)) {
    const molho = tem(nome, /strogonoff|estrogonofe|fricasse/) ? '#d39a5e' : tem(nome, /moqueca|xinxim|curry/) ? '#e08a3c'
      : tem(nome, /lentilha/) ? '#7a4a30' : tem(nome, /grao de bico/) ? '#d9a65a' : '#8f4528';
    const {obj, altura} = montinho(r * .95, r * .34, molho, rnd, .3);
    g.add(obj);
    if (tem(nome, /grao de bico/)) g.add(espalhar(bolinha, ['#e8c98e', '#dcb878'], 70, r, altura, rnd, [.03, .036], .6));
    else if (tem(nome, /lentilha/)) g.add(espalhar(caroco, ['#5f3722', '#6e4129'], 220, r, altura, rnd, [.018, .022], .5));
    else g.add(espalhar(cubinho, tem(nome, /frango|fricasse|xinxim/) ? ['#ecc78c', '#e2b878'] : tem(nome, /soja|pts/) ? ['#b8763f', '#a86a36'] : ['#6e3420', '#7d3e26'], 34, r * .8, altura, rnd, [.05, .07], .6, false));
    if (tem(nome, /strogonoff|estrogonofe/)) g.add(espalhar(bolinha, ['#f3e1c5'], 10, r * .8, altura, rnd, [.03, .035]));
    return g;
  }
  if (tem(nome, /\bovo|omelete|fritada/)) {
    const clara = malha(new THREE.CylinderGeometry(r * .7, r * .75, .03, 32), mat('#fbfaf5', .4));
    const gema = malha(new THREE.SphereGeometry(r * .26, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2), mat('#f5b51b', .25));
    clara.position.y = .015;
    gema.position.set(r * .08, .03, -r * .05);
    g.add(clara, gema);
    return g;
  }
  if (tem(nome, /almondega|bolinho|kafta|quibe|kibe/)) {
    const {obj, altura} = montinho(r * .9, r * .16, tem(nome, /sugo|molho/) ? '#b5462e' : '#8f4528', rnd, .3);
    g.add(obj);
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * Math.PI * 2 + rnd(), d = i ? r * .5 : 0, x = Math.cos(a) * d, z = Math.sin(a) * d;
      const b = malha(new THREE.SphereGeometry(.11, 20, 14), mat(tem(nome, /quibe|kibe|abobora/) ? '#b36b2e' : '#6e3a24', .6));
      b.position.set(x, altura(x, z) + .07, z);
      g.add(b);
    }
    return g;
  }
  if (tem(nome, /tofu/)) {
    for (let i = 0; i < 7; i++) {
      const c = malha(new THREE.BoxGeometry(.13, .1, .13), mat(i % 2 ? '#f4ecd6' : '#ead9b0', .6));
      const a = rnd() * Math.PI * 2, d = rnd() * r * .55;
      c.position.set(Math.cos(a) * d, .05 + (i > 4 ? .09 : 0), Math.sin(a) * d);
      c.rotation.y = rnd() * Math.PI;
      g.add(c);
    }
    return g;
  }
  if (tem(nome, /peixe|tilapia|merluza|pescada|file de|atum|empanad/)) {
    const empanado = tem(nome, /empanad|milanesa/);
    for (let i = 0; i < 2; i++) {
      const f = malha(new THREE.SphereGeometry(1, 24, 12).scale(r * .62, .07, r * .3), mat(empanado ? '#d9a04f' : '#f1d9b0', empanado ? .9 : .5));
      f.position.set((i - .5) * r * .2, .06 + i * .07, (i - .5) * r * .55);
      f.rotation.y = .3 + i * .5;
      g.add(f);
    }
    return g;
  }
  if (tem(nome, /coxa|sobrecoxa|assad/) && tem(nome, /frango|coxa|galinha/)) {
    for (let i = 0; i < 2; i++) {
      const c = new THREE.Group();
      c.add(malha(new THREE.SphereGeometry(1, 24, 14).scale(.22, .13, .16), mat('#c9803a', .45)));
      const osso = malha(new THREE.CylinderGeometry(.025, .03, .2, 10), mat('#f3e6cf', .5));
      osso.rotation.z = Math.PI / 2;
      osso.position.x = .27;
      c.add(osso);
      c.position.set((i - .5) * r * .5, .11, (i - .5) * r * .4);
      c.rotation.y = i ? 2.4 : .3;
      g.add(c);
    }
    return g;
  }
  // Grelhado (frango, carne, porco): dois ou três filés empilhados, como no modelo.
  const carne = tem(nome, /carne|bife|bovin|alcatra|patinho|acem|maminha|cupim|fraldinha|churrasco/);
  const porco = tem(nome, /suin|porco|lombo|bisteca|pernil/);
  const [cor, marca] = carne ? ['#8c4a2c', '#3e1a0e'] : porco ? ['#c98b62', '#6c3a1c'] : ['#e0a456', '#8a4f1c'];
  const quantos = tem(nome, /isca|tiras|cubos/) ? 5 : 3;
  for (let i = 0; i < quantos; i++) {
    const f = grelhado(cor, marca, quantos > 3 ? r * .3 : r * .48, quantos > 3 ? r * .14 : r * .3);
    const a = i / quantos * Math.PI * 2 + rnd(), d = r * (quantos > 3 ? .42 : .3);
    f.position.set(Math.cos(a) * d, .07 + i * .045, Math.sin(a) * d);
    f.rotation.set((rnd() - .5) * .25, rnd() * Math.PI, (rnd() - .5) * .25);
    g.add(f);
  }
  return g;
}

function guarnicao(nome: string, r: number, rnd: () => number): THREE.Group {
  const g = new THREE.Group();
  if (tem(nome, /macarra|espaguete|talharim|penne|parafuso|nhoque/)) {
    const {obj, altura} = montinho(r * .92, r * .38, '#e9c45f', rnd, .5);
    const fio = new THREE.TorusGeometry(1, .09, 6, 18, Math.PI * 1.1);
    g.add(obj, espalhar(fio, ['#f7df98', '#f2d27a', '#fbe7a8'], 120, r, altura, rnd, [.06, .08], .45, false));
    if (tem(nome, /sugo|bolonhesa|tomate/)) g.add(espalhar(bolinha, ['#c0392b', '#b03224'], 18, r * .7, altura, rnd, [.03, .045], .3));
    if (tem(nome, /alho|oleo|ervas|salsa/)) g.add(espalhar(bolinha, ['#4f8a3a'], 30, r * .8, altura, rnd, [.008, .012]));
    return g;
  }
  if (tem(nome, /farofa|cuscuz/)) {
    const {obj, altura} = montinho(r * .9, r * .32, tem(nome, /cuscuz/) ? '#f3c94b' : '#d6b06a', rnd, 1);
    g.add(obj, espalhar(bolinha, ['#b88b45', '#f2dca8', '#c99d58'], 260, r, altura, rnd, [.01, .016], 1));
    if (tem(nome, /cenoura/)) g.add(espalhar(tirinha, ['#f07f1c'], 40, r * .8, altura, rnd, [.04, .05]));
    return g;
  }
  if (tem(nome, /pure|creme|escondidinho|quibebe|sufle/)) {
    const cor = tem(nome, /abobora|quibebe|cenoura/) ? '#f0a742' : tem(nome, /mandioca|aipim|macaxeira/) ? '#f5ecc8' : '#f4dc8e';
    g.add(montinho(r * .9, r * .45, cor, rnd, .45).obj);
    return g;
  }
  if (tem(nome, /palha/)) {
    const {obj, altura} = montinho(r * .85, r * .3, '#e9be55', rnd, .9);
    g.add(obj, espalhar(tirinha, ['#f3d27a', '#e2b04e', '#f7df98'], 260, r, altura, rnd, [.06, .09], .8, false));
    return g;
  }
  if (tem(nome, /batata|fritas|mandioca|aipim|macaxeira|polenta|saute/)) {
    const cubo = tem(nome, /saute|sautee|cubos|assada|corada/);
    const cor = tem(nome, /doce/) ? ['#e8954a', '#d9853c'] : tem(nome, /polenta/) ? ['#f2c94c', '#e6b93a'] : ['#f3d27a', '#e8c062'];
    const geo = cubo ? new THREE.BoxGeometry(1, 1, 1) : new THREE.BoxGeometry(1, .28, .28);
    g.add(espalhar(geo, cor, cubo ? 40 : 34, r * .9, (x, z) => .06 * (1 - Math.hypot(x, z) / r) + .02, rnd, cubo ? [.07, .09] : [.16, .22], .6, false));
    return g;
  }
  return legume(nome, r, rnd);
}

function legume(nome: string, r: number, rnd: () => number): THREE.Group {
  const g = new THREE.Group();
  const base = (x: number, z: number) => .04 * Math.max(0, 1 - Math.hypot(x, z) / r);
  if (tem(nome, /brocolis|couve-flor|couve flor/)) {
    const flor = tem(nome, /couve-flor|couve flor/) ? '#f2ecd9' : '#3f8f34';
    for (let i = 0; i < 7; i++) {
      const b = new THREE.Group();
      const talo = malha(new THREE.CylinderGeometry(.025, .035, .1, 10), mat('#9cc56b', .7));
      talo.position.y = .05;
      b.add(talo);
      for (let k = 0; k < 5; k++) {
        const s = malha(new THREE.SphereGeometry(.045, 12, 10), mat(flor, .9));
        s.position.set(Math.cos(k * 1.3) * .04, .11 + (k % 2) * .02, Math.sin(k * 1.3) * .04);
        b.add(s);
      }
      const a = i / 7 * Math.PI * 2 + rnd(), d = i ? r * .5 : 0;
      b.position.set(Math.cos(a) * d, 0, Math.sin(a) * d);
      b.rotation.set((rnd() - .5) * 1.2, rnd() * 3, (rnd() - .5) * 1.2);
      g.add(b);
    }
    return g;
  }
  if (tem(nome, /abobrinha|pepino/)) {
    const inst = espalhar(rodela, ['#4c8a35'], 14, r * .85, base, rnd, [.06, .07], .5);
    const miolo = espalhar(new THREE.CylinderGeometry(.85, .85, .2, 18), ['#e6f0c4'], 14, r * .85, base, sorteio(`abob:${semAcento(nome)}`), [.06, .07], .6);
    g.add(inst, miolo);
    return g;
  }
  if (tem(nome, /vagem/) && !tem(nome, /cenoura/)) {
    g.add(espalhar(new THREE.CapsuleGeometry(.12, 1, 4, 8).rotateZ(Math.PI / 2), ['#5f9e3a', '#6fae45'], 24, r * .85, base, rnd, [.1, .12], .6));
    return g;
  }
  if (tem(nome, /couve|espinafre|acelga|repolho/)) {
    const {obj, altura} = montinho(r * .9, r * .2, '#2a6022', rnd, .6);
    g.add(obj, espalhar(tirinha, ['#3f8a33', '#2f6e27', '#4c9a3a'], 160, r, altura, rnd, [.08, .11], .6, false));
    return g;
  }
  if (tem(nome, /^cenoura/) && !tem(nome, /vagem|ervilha/)) {
    g.add(espalhar(rodela, ['#e8761e', '#f08a2c'], 22, r * .85, base, rnd, [.045, .055], .5));
    return g;
  }
  if (tem(nome, /chuchu/)) { g.add(espalhar(cubinho, ['#cfe5a8', '#bfd98f'], 34, r * .85, base, rnd, [.06, .075], .6)); return g; }
  if (tem(nome, /abobora|moranga/)) { g.add(espalhar(cubinho, ['#f0962e', '#e48420'], 30, r * .85, base, rnd, [.07, .08], .6)); return g; }
  // Seleta / legumes refogados: cubinhos de cenoura, vagem, milho e ervilha.
  g.add(espalhar(cubinho, ['#e8761e', '#5f9e3a', '#f2c94c', '#e8761e'], 60, r * .85, base, rnd, [.045, .055], .6));
  g.add(espalhar(bolinha, ['#6fbf4a'], 30, r * .85, base, rnd, [.022, .026], .5));
  return g;
}

function pao(nome: string, r: number, rnd: () => number): THREE.Group {
  const g = new THREE.Group();
  if (tem(nome, /cuscuz/)) return guarnicao(nome, r, rnd);
  if (tem(nome, /forma|integral|torrada|fatia/)) {
    for (let i = 0; i < 2; i++) {
      const f = malha(new THREE.BoxGeometry(r * .9, .05, r * .85), [mat('#c98a45'), mat('#c98a45'), mat(tem(nome, /integral/) ? '#c9a274' : '#f5e2c0'), mat('#c98a45'), mat('#c98a45'), mat('#c98a45')] as unknown as THREE.Material);
      f.position.set(i * .06, .03 + i * .05, i * .04);
      f.rotation.y = i * .4;
      g.add(f);
    }
    return g;
  }
  for (let i = 0; i < 2; i++) {
    const p = malha(new THREE.SphereGeometry(1, 24, 14).scale(r * .5, r * .28, r * .32), mat('#d38f3e', .7));
    const corte = malha(new THREE.BoxGeometry(r * .7, .015, .03), mat('#f2d7a4', .9));
    corte.position.y = r * .28;
    p.add(corte);
    p.position.set((i - .5) * r * .55, r * .2, (i - .5) * r * .3);
    p.rotation.y = .4 + i;
    g.add(p);
  }
  return g;
}

function complemento(nome: string, r: number, rnd: () => number): THREE.Group {
  const g = new THREE.Group();
  if (tem(nome, /queijo|mussarela|minas/)) {
    const forma = new THREE.Shape([new THREE.Vector2(-.2, -.12), new THREE.Vector2(.2, -.12), new THREE.Vector2(.08, .16)]);
    const q = malha(new THREE.ExtrudeGeometry(forma, {depth: .08, bevelEnabled: true, bevelSize: .01, bevelThickness: .01}).rotateX(-Math.PI / 2), mat('#f6d365', .5));
    q.position.y = .01;
    g.add(q);
  }
  if (tem(nome, /presunto|peito de peru|mortadela/)) {
    const p = malha(new THREE.CylinderGeometry(r * .6, r * .6, .02, 30), mat('#f1a6a6', .6));
    p.position.set(r * .2, .015, r * .1);
    g.add(p);
  }
  if (tem(nome, /ovo/)) return proteina({categoria: 'principal', nome}, r, rnd);
  if (!g.children.length) {
    const m = malha(new THREE.BoxGeometry(.22, .09, .14), mat('#fbe7a1', .5));
    m.position.y = .045;
    g.add(m);
  }
  return g;
}

function fruta(nome: string, r: number): THREE.Group {
  const g = new THREE.Group();
  if (tem(nome, /banana/)) {
    const curva = new THREE.QuadraticBezierCurve3(new THREE.Vector3(-.28, .05, 0), new THREE.Vector3(0, .05, .24), new THREE.Vector3(.28, .05, 0));
    g.add(malha(new THREE.TubeGeometry(curva, 20, .055, 10), mat('#f7d34a', .5)));
    return g;
  }
  if (tem(nome, /melancia/)) {
    const fatia = malha(new THREE.CylinderGeometry(r * .7, r * .7, .07, 24, 1, false, 0, Math.PI / 2.4), mat('#e94b4b', .5));
    fatia.position.y = .04;
    g.add(fatia);
    return g;
  }
  if (tem(nome, /laranja|tangerina|mexerica|ponkan/)) {
    for (let i = 0; i < 2; i++) {
      // Meia laranja com o corte para cima: casca (meia esfera virada) e a polpa por cima.
      const casca = malha(new THREE.SphereGeometry(.13, 24, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), mat('#f39c12', .5));
      const polpa = malha(new THREE.CircleGeometry(.122, 24).rotateX(-Math.PI / 2), mat('#fbc04f', .4));
      casca.position.set((i - .5) * .3, .13, 0);
      polpa.position.set((i - .5) * .3, .131, 0);
      g.add(casca, polpa);
    }
    return g;
  }
  if (tem(nome, /mamao|papaia|melao/)) {
    g.add(malha(new THREE.SphereGeometry(1, 24, 12, 0, Math.PI * 2, 0, Math.PI / 2).scale(.24, .1, .14), mat('#f28c38', .5)));
    return g;
  }
  const cor = tem(nome, /pera|goiaba|limao/) ? '#b5d66a' : tem(nome, /uva/) ? '#6b2d5c' : '#d63031';
  const f = malha(new THREE.SphereGeometry(.14, 24, 16), mat(cor, .35));
  f.position.y = .14;
  g.add(f);
  return g;
}

function grupo3D(grupo: string, item: Item, r: number): THREE.Group {
  const rnd = sorteio(`3d:${grupo}:${semAcento(item.nome)}`);
  switch (grupo) {
    case 'arroz': return arroz(item.nome, r, rnd);
    case 'feijao': return feijao(item.nome, r, rnd);
    case 'salada': return salada(item.nome, r, rnd);
    case 'proteina': return proteina(item, r, rnd);
    case 'guarnicao': return guarnicao(item.nome, r, rnd);
    case 'legume': return legume(item.nome, r, rnd);
    case 'pao': return pao(item.nome, r, rnd);
    case 'complemento': return complemento(item.nome, r, rnd);
    case 'fruta': return fruta(item.nome, r);
    default: return guarnicao(item.nome, r, rnd);
  }
}

/* Copo, tigelinha de sobremesa e potinho de molho, na mesa ao lado do prato. */
const SUCOS: [RegExp, string][] = [[/cafe com leite|pingado/, '#b98a5f'], [/cafe/, '#4a2c1d'], [/achocolatado|chocolate/, '#6b3e26'],
  [/\bleite\b/, '#f5efe4'], [/\bcha\b|mate/, '#c58a3a'], [/uva|acai/, '#5c2550'], [/laranja|tangerina/, '#f5a623'],
  [/maracuja|abacaxi|manga/, '#f2c94c'], [/limao/, '#bcd96a'], [/acerola|morango|melancia|hibisco/, '#d93a45'],
  [/goiaba|pitanga/, '#ef7f78'], [/caju|caja/, '#f4b55a']];

function extra3D(item: Item): THREE.Group {
  const g = new THREE.Group();
  if (item.categoria === 'bebida') {
    const quente = tem(item.nome, /cafe|cha\b|achocolatado|leite/);
    if (quente) {
      const xic = malha(new THREE.CylinderGeometry(.17, .13, .2, 28, 1, true), mat('#ffffff', .3, {side: THREE.DoubleSide}));
      xic.position.y = .1;
      const alca = malha(new THREE.TorusGeometry(.06, .018, 8, 16), mat('#ffffff', .3));
      alca.position.set(.19, .11, 0);
      g.add(xic, alca);
    } else {
      const copo = new THREE.Mesh(new THREE.CylinderGeometry(.15, .12, .42, 28, 1, true),
        new THREE.MeshPhysicalMaterial({color: '#ffffff', roughness: .05, transmission: 0, transparent: true, opacity: .28, side: THREE.DoubleSide}));
      copo.position.y = .21;
      g.add(copo);
    }
    const cor = SUCOS.find(([re]) => tem(item.nome, re))?.[1] || '#f0a04b';
    const liquido = malha(new THREE.CylinderGeometry(quente ? .155 : .14, quente ? .13 : .118, quente ? .15 : .32, 28), mat(cor, .2));
    liquido.position.y = quente ? .085 : .165;
    g.add(liquido);
    return g;
  }
  const r = item.categoria === 'molho' ? .14 : .2;
  const tigela = new THREE.LatheGeometry([new THREE.Vector2(0, 0), new THREE.Vector2(r * .6, 0), new THREE.Vector2(r, r * .7), new THREE.Vector2(r * 1.04, r * .72)], 32);
  g.add(malha(tigela, mat('#ffffff', .3, {side: THREE.DoubleSide})));
  const nome = item.nome;
  let cor = '#e9c98a';
  if (item.categoria === 'molho') cor = tem(nome, /vinagrete/) ? '#e5463b' : tem(nome, /mostarda|mel|iogurte/) ? '#f2e3a0' : '#e0c06d';
  else if (tem(nome, /pudim|flan/)) cor = '#c47a2c';
  else if (tem(nome, /gelatina/)) cor = tem(nome, /uva/) ? '#7b2d6c' : tem(nome, /limao/) ? '#9bd36a' : '#e74c3c';
  else if (tem(nome, /chocolate|brigadeiro/)) cor = '#5a3221';
  else if (tem(nome, /maracuja/)) cor = '#f2d16b';
  else if (tem(nome, /doce de leite/)) cor = '#c88e4f';
  else if (tem(nome, /arroz doce|canjica/)) cor = '#f6efdc';
  if (tem(nome, /banana|maca|laranja|tangerina|mamao|melancia|melao|abacaxi|uva|goiaba|pera|fruta|mexerica/) && item.categoria === 'sobremesa') {
    const f = fruta(nome, .3);
    f.scale.setScalar(.8);
    f.position.y = .08;
    g.add(f);
    return g;
  }
  const conteudo = malha(new THREE.SphereGeometry(r * .92, 24, 10, 0, Math.PI * 2, 0, Math.PI / 2).scale(1, .45, 1), mat(cor, tem(nome, /gelatina|pudim/) ? .15 : .5));
  conteudo.position.y = r * .55;
  g.add(conteudo);
  return g;
}

/* ---------- cena ---------- */

function pratoBranco(): THREE.Mesh {
  const perfil = [[0, 0], [1.02, 0], [1.1, .025], [1.2, .07], [1.29, .095], [1.31, .085], [1.26, .065], [1.14, .02], [1.0, -.03], [0, -.03]]
    .map(([x, y]) => new THREE.Vector2(x, y));
  const p = new THREE.Mesh(new THREE.LatheGeometry(perfil, 96), new THREE.MeshStandardMaterial({color: '#fbfcfd', roughness: .28, metalness: 0, side: THREE.DoubleSide}));
  p.receiveShadow = true;
  p.castShadow = true;
  return p;
}

// Copos e tigelinhas na mesa, encostados no prato, na frente (onde a câmera alcança em qualquer tela).
const LUGARES_EXTRAS: [number, number][] = [[1.38, .92], [-1.38, .92], [1.45, -.62]];
const MEIA_LARGURA = 1.72;   // metade da largura da cena (prato + copos), para caber na tela
const assinatura = (o: Opcoes3D) => JSON.stringify([o.grupos, o.grupos.map((g) => o.escolha[g]?.nome ?? null), o.extras.map((e) => e.nome)]);

export function montarPrato3D(caixa: HTMLElement, onTocar: (grupo: string) => void): Prato3D | null {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({antialias: true, alpha: true, powerPreference: 'low-power'});
  } catch {
    return null;
  }
  renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  const tela = renderer.domElement;
  tela.className = 'ru-3d-tela';
  tela.setAttribute('role', 'img');
  tela.setAttribute('aria-label', 'Prato montado em 3D com o cardápio');
  caixa.append(tela);

  const cena = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(28, 1, .1, 50);

  cena.add(new THREE.HemisphereLight('#ffffff', '#c9d6e6', 1.25));
  const sol = new THREE.DirectionalLight('#fff6e8', 2.3);
  sol.position.set(-2.2, 5, 2.6);
  sol.castShadow = true;
  sol.shadow.mapSize.set(1024, 1024);
  Object.assign(sol.shadow.camera, {left: -2.6, right: 2.6, top: 2.6, bottom: -2.6, near: .5, far: 12});
  sol.shadow.radius = 6;
  sol.shadow.bias = -.0008;
  cena.add(sol);
  const mesa = new THREE.Mesh(new THREE.CircleGeometry(4, 48).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({opacity: .16}));
  mesa.position.y = -.031;
  mesa.receiveShadow = true;
  cena.add(mesa);

  const giro = new THREE.Group();     // prato e comida: giram juntos
  giro.add(pratoBranco());
  cena.add(giro);
  const comida = new THREE.Group();
  giro.add(comida);
  const mesaExtras = new THREE.Group();
  cena.add(mesaExtras);

  let porcoes: {grupo: string; obj: THREE.Group; nasce: number; base: number}[] = [];
  let ultima = '', destaque: string | null = null, sobre: string | null = null;
  let impulso = 0;
  let angulo = -.35, velocidade = reduzir.matches ? 0 : .12, arrastando = false, xAntes = 0, moveu = 0;

  function limpar(g: THREE.Object3D): void {
    const compartilhadas: THREE.BufferGeometry[] = [grao, caroco, bolinha, cubinho, folha, tirinha, rodela];
    g.traverse((o) => { const geo = (o as THREE.Mesh).geometry; if (geo && !compartilhadas.includes(geo)) geo.dispose(); });
    g.removeFromParent();
  }

  function atualizar(o: Opcoes3D): void {
    const ass = assinatura(o);
    if (ass === ultima) return;
    ultima = ass;
    porcoes.forEach((p) => limpar(p.obj));
    [...mesaExtras.children].forEach(limpar);
    porcoes = [];
    const lista: Pilha[] = pilhas(o.grupos);
    // Proteína por último (por cima das outras), como no modelo.
    const ordem = ['arroz', 'feijao', 'legume', 'guarnicao', 'salada', 'proteina', 'pao', 'complemento', 'fruta'];
    const agora = performance.now();
    lista.sort((a, b) => ordem.indexOf(a.grupo) - ordem.indexOf(b.grupo)).forEach((p, i) => {
      const item = o.escolha[p.grupo];
      if (!item) return;
      const r = p.r * ESCALA * 1.05;
      const obj = grupo3D(p.grupo, item, r);
      obj.position.set((p.cx - 200) * ESCALA, .0, (p.cy - 200) * ESCALA);
      obj.userData.grupo = p.grupo;
      obj.traverse((x) => { x.userData.grupo = p.grupo; });
      obj.scale.setScalar(.001);
      comida.add(obj);
      porcoes.push({grupo: p.grupo, obj, nasce: agora + i * 140, base: 0});
    });
    o.extras.slice(0, LUGARES_EXTRAS.length).forEach((item, i) => {
      const e = extra3D(item);
      e.position.set(LUGARES_EXTRAS[i][0], -.03, LUGARES_EXTRAS[i][1]);
      e.scale.setScalar(.001);
      e.userData.nasce = agora + (porcoes.length + i) * 90;
      mesaExtras.add(e);
    });
    acordar();
  }

  /* ---------- toque, arrasto e destaque ---------- */

  const raio = new THREE.Raycaster(), ponteiro = new THREE.Vector2();
  function grupoEm(ev: PointerEvent): string | null {
    const caixaTela = tela.getBoundingClientRect();
    ponteiro.set((ev.clientX - caixaTela.left) / caixaTela.width * 2 - 1, -((ev.clientY - caixaTela.top) / caixaTela.height) * 2 + 1);
    raio.setFromCamera(ponteiro, camera);
    const acerto = raio.intersectObjects(comida.children, true)[0];
    return (acerto?.object.userData.grupo as string) || null;
  }

  tela.addEventListener('pointerdown', (ev) => { arrastando = true; xAntes = ev.clientX; moveu = 0; acordar(); });
  addEventListener('pointerup', (ev) => {
    if (!arrastando) return;
    arrastando = false;
    if (moveu < 6 && ev.target === tela) { const g = grupoEm(ev); if (g) onTocar(g); }
  });
  tela.addEventListener('pointermove', (ev) => {
    if (arrastando) {
      const dx = ev.clientX - xAntes;
      xAntes = ev.clientX;
      moveu += Math.abs(dx);
      angulo += dx * .012;
      acordar();
      return;
    }
    if (ev.pointerType === 'mouse') {
      const g = grupoEm(ev);
      if (g !== sobre) { sobre = g; tela.style.cursor = g ? 'pointer' : 'grab'; acordar(); }
    }
  });
  tela.addEventListener('pointerleave', () => { sobre = null; acordar(); });

  /* ---------- tamanho e laço de desenho ---------- */

  // O tamanho vem do CSS (.ru-mesa tem proporção fixa); aqui só se lê. Antes a altura era
  // definida pelo JS: a barra de rolagem aparecia, a largura mudava e o prato piscava em laço.
  let medidas = '';
  function medir(): void {
    const w = Math.round(caixa.clientWidth), h = Math.round(caixa.clientHeight);
    if (!w || !h || `${w}x${h}` === medidas) return;
    medidas = `${w}x${h}`;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // Distância que faz a cena inteira (prato e copos) caber na largura, em qualquer tela.
    const meioH = Math.atan(Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.aspect);
    const dist = Math.max(5.4, MEIA_LARGURA / Math.tan(meioH) + .9);
    const dir = new THREE.Vector3(0, .8, .6).normalize();
    camera.position.copy(dir.multiplyScalar(dist));
    camera.lookAt(0, -.05, .25);
    camera.updateProjectionMatrix();
    acordar();
  }
  const observaTamanho = new ResizeObserver(medir);
  observaTamanho.observe(caixa);

  let rodando = false, visivel = true, antes = performance.now();
  const salto = (t: number) => { const s = 1.70158; return 1 + (s + 1) * (t - 1) ** 3 + s * (t - 1) ** 2; };  // easeOutBack
  // Quique de comida caindo no prato (easeOutBounce).
  const quique = (t: number) => { const n1 = 7.5625, d1 = 2.75;
    if (t < 1 / d1) return n1 * t * t;
    if (t < 2 / d1) return n1 * (t -= 1.5 / d1) * t + .75;
    if (t < 2.5 / d1) return n1 * (t -= 2.25 / d1) * t + .9375;
    return n1 * (t -= 2.625 / d1) * t + .984375; };

  function quadro(agora: number): void {
    const dt = Math.min(.05, (agora - antes) / 1000);
    antes = agora;
    if (!arrastando) angulo += (velocidade + impulso) * dt;
    impulso *= Math.pow(.18, dt);
    if (impulso < .01) impulso = 0;
    giro.rotation.y = angulo;
    let animando = velocidade > 0 || arrastando || impulso > 0;
    for (const p of porcoes) {
      // Servindo: cada porção cai do alto e quica no prato, uma depois da outra.
      const t = Math.min(1, Math.max(0, (agora - p.nasce) / 760));
      const alvo = p.grupo === destaque || p.grupo === sobre ? 1.08 : 1;
      if (agora < p.nasce) { p.obj.visible = false; animando = true; continue; }
      p.obj.visible = true;
      const atual = t < 1 ? .55 + .45 * Math.min(1, t * 2.2) : p.obj.scale.x + (alvo - p.obj.scale.x) * .2;
      p.obj.scale.setScalar(atual);
      p.obj.position.y = t < 1 ? (1 - quique(t)) * 1.1
        : p.grupo === destaque || p.grupo === sobre ? p.obj.position.y + (.06 - p.obj.position.y) * .2 : p.obj.position.y * .8;
      if (t < 1 || Math.abs(atual - alvo) > .002 || Math.abs(p.obj.position.y) > .002 && p.grupo !== destaque && p.grupo !== sobre) animando = true;
    }
    for (const e of mesaExtras.children) {
      const t = Math.min(1, Math.max(0, (agora - (e.userData.nasce as number)) / 520));
      e.visible = agora >= (e.userData.nasce as number);
      e.scale.setScalar(Math.max(.001, salto(t)));
      if (t < 1) animando = true;
    }
    renderer.render(cena, camera);
    if (!animando || !visivel || document.hidden) { renderer.setAnimationLoop(null); rodando = false; }
  }

  function acordar(): void {
    if (rodando || !visivel || document.hidden) return;
    rodando = true;
    antes = performance.now();
    renderer.setAnimationLoop(quadro);
  }

  const observaTela = new IntersectionObserver(([e]) => { visivel = e.isIntersecting; if (visivel) acordar(); });
  observaTela.observe(tela);
  const aoVoltar = () => { if (!document.hidden) acordar(); };
  document.addEventListener('visibilitychange', aoVoltar);
  const aoMudarMovimento = () => { velocidade = reduzir.matches ? 0 : .12; acordar(); };
  reduzir.addEventListener('change', aoMudarMovimento);
  medir();

  return {
    atualizar,
    destacar(g) { destaque = g; acordar(); },
    apresentar(atraso = 0) {
      const agora = performance.now() + atraso;
      porcoes.forEach((p, i) => { p.nasce = agora + i * 140; p.obj.scale.setScalar(.001); });
      mesaExtras.children.forEach((e, i) => { e.userData.nasce = agora + (porcoes.length + i) * 140; e.scale.setScalar(.001); });
      // O prato entra girando e desacelera até o giro lento de sempre.
      impulso = reduzir.matches ? 0 : 2.6;
      acordar();
    },
    destruir() {
      renderer.setAnimationLoop(null);
      observaTamanho.disconnect();
      observaTela.disconnect();
      document.removeEventListener('visibilitychange', aoVoltar);
      reduzir.removeEventListener('change', aoMudarMovimento);
      porcoes.forEach((p) => limpar(p.obj));
      renderer.dispose();
      tela.remove();
    },
  };
}
