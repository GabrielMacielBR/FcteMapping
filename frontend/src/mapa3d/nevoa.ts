/* Névoa de borda do mapa 3D: nuvens "de jogo" em volta do que está mapeado, para mostrar até
   onde o mapa vai (a do MapLibre, campus/nevoa.ts, refeita aqui). É uma superfície só: anéis
   que crescem a partir do contorno, com domos de nuvem por cima (semente fixa, igual em todo
   aparelho). Desenho cartoon: luz em três faixas (sombra azulada, meio, topo creme), um
   contorno escuro onde a nuvem vira de lado e o miolo do campus limpo. Uma chamada de desenho,
   sem textura; o balanço lento usa o mesmo relógio do vento (só anda quando a cena redesenha). */
import * as THREE from 'three';
import {relevarGeometria} from './relevo.ts';
import {paraLocal} from './geo.ts';
import {CENTRO, CONTORNO} from './borda.ts';

const limitar = (v: number) => Math.max(0, Math.min(1, v));

/** Altura dos domos de nuvem (0..~1) no ponto: um domo elíptico por célula, união dos domos. */
function domos(x: number, y: number, escala: number): number {
  x /= escala; y /= escala;
  const col = Math.floor(x), lin = Math.floor(y);
  let topo = 0;
  for (let j = lin - 1; j <= lin + 1; j++) {
    for (let i = col - 1; i <= col + 1; i++) {
      const h = Math.imul(i, 1597334677) ^ Math.imul(j, 3812015801);
      const semente = Math.imul(h ^ (h >>> 16), 2246822519) >>> 0;
      const dx = (x - i - 0.25 - (semente & 255) / 510) / 0.9;
      const dy = (y - j - 0.25 - ((semente >>> 8) & 255) / 510) / 0.75;
      topo = Math.max(topo, (1 - dx * dx - dy * dy) * (0.65 + (semente >>> 24) / 512));
    }
  }
  return Math.sqrt(topo);
}

function geometria(): THREE.BufferGeometry {
  const [cx, cz] = paraLocal(CENTRO);
  const cantos = CONTORNO.map((p) => { const [x, z] = paraLocal(p); return [x - cx, z - cz]; });
  const borda: [number, number][] = [];
  for (let i = 0; i < cantos.length; i++) {
    const [x, z] = cantos[i], [u, w] = cantos[(i + 1) % cantos.length];
    const n = Math.ceil(Math.hypot(u - x, w - z) / 5);
    for (let j = 0; j < n; j++) borda.push([x + (u - x) * j / n, z + (w - z) * j / n]);
  }
  // Anéis a partir da borda: densos perto (os domos), cada vez mais espaçados até o horizonte.
  // (Os domos só ficam até ~260 m, onde os anéis ainda são densos; mais longe, amostrados de
  // longe em longe, viravam riscos radiais: lá a névoa é um mar liso até o horizonte.)
  const distancias = [...Array.from({length: 41}, (_, i) => i * 4), ...Array.from({length: 17}, (_, i) => 166 + i * 6), 280, 310, 350, 420, 520, 700, 1000, 2500, 6000];
  const pos: number[] = [], alfa: number[] = [], idx: number[] = [];
  for (const d of distancias) {
    const inicio = pos.length / 3;
    for (const [bx, bz] of borda) {
      const raio = Math.hypot(bx, bz) || 1;
      const x = bx + bx / raio * d, z = bz + bz / raio * d;
      // nuvens fofas: puffs grandes e redondos, com poucos menores por cima (antes os puffs
      // pequenos e altos faziam uma serra de ondinhas)
      const volume = domos(x, z, 72) * 15 + domos(x + 7, z - 11, 34) * 4;
      // borda interna recortada (não é uma linha reta): a névoa "morde" o mapa em ondas
      const recorte = 5 + 5 * Math.sin(bx * 0.15 + bz * 0.08) + 4 * Math.cos(bz * 0.19 - bx * 0.05);
      const t = limitar((d - Math.max(0, recorte)) / 19);
      const a = t * t * (3 - 2 * t);
      const detalhe = limitar((260 - d) / 110);
      // Um rolo de nuvens um pouco mais alto logo na borda (até ~14 m), como a névoa de guerra
      // dos jogos, e depois um mar de nuvens baixo (~6 m). Antes ia a 30 m e parecia serra.
      // (O que fica fora da borda nem é desenhado: borda.ts, visivelNaBorda.)
      const parede = (1 - limitar((d - 10) / 60)) * (1.5 + domos(x - 3, z + 5, 17) * 4);
      pos.push(x + cx, a * (6 + detalhe * (volume * 0.4 - 3.5) + parede), z + cz);
      alfa.push(a);
    }
    if (inicio > 0) {
      const ant = inicio - borda.length;
      for (let i = 0; i < borda.length; i++) {
        const j = (i + 1) % borda.length;
        idx.push(ant + i, inicio + j, inicio + i, ant + i, ant + j, inicio + j);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('alfa', new THREE.Float32BufferAttribute(alfa, 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  // as nuvens seguem o relevo em volta (senão um morro fura a névoa e um vale a deixa flutuando)
  relevarGeometria(g);
  // as normais saem para baixo ou para cima conforme o sentido do contorno: todas para cima
  const n = g.getAttribute('normal');
  for (let i = 0; i < n.count; i++) if (n.getY(i) < 0) n.setXYZ(i, -n.getX(i), -n.getY(i), -n.getZ(i));
  g.computeBoundingSphere();
  return g;
}

export interface Nevoa {malha: THREE.Mesh; tema(escuro: boolean): void}

export function nevoaDaBorda(tempo: {value: number}, tinta: {uTintaCor: {value: THREE.Color}; uTintaForca: {value: number}}): Nevoa {
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: true, fog: true,
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
      escuro: {value: 0}, luzDir: {value: new THREE.Vector3(-0.55, 0.62, -0.56).normalize()},
      centro: {value: new THREE.Vector2(...paraLocal(CENTRO))},
    }]),
    vertexShader: `
      attribute float alfa;
      uniform float uTempo;
      uniform vec2 centro;
      varying float vAlfa; varying vec3 vNormal; varying vec3 vVista; varying float vLonge;
      #include <fog_pars_vertex>
      void main() {
        vAlfa = alfa;
        vec3 p = position;
        // balanço lento das nuvens (só onde já é nuvem): fumaça viva, não um morro parado
        p.y += alfa * (sin(uTempo * 0.35 + p.x * 0.045) + cos(uTempo * 0.28 + p.z * 0.05)) * 0.7;
        vNormal = normalize(normalMatrix * normal);
        vLonge = length(p.xz - centro);
        vec4 mvPosition = modelViewMatrix * vec4(p, 1.0);
        vVista = normalize(-mvPosition.xyz);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `
      uniform float escuro; uniform vec3 luzDir; uniform vec3 uTintaCor; uniform float uTintaForca;
      varying float vAlfa; varying vec3 vNormal; varying vec3 vVista; varying float vLonge;
      #include <common>
      #include <fog_pars_fragment>
      void main() {
        if (vAlfa < 0.01) discard;
        vec3 n = normalize(vNormal);
        vec3 l = normalize((viewMatrix * vec4(luzDir, 0.0)).xyz);
        float luz = dot(n, l) * 0.5 + 0.5;
        // luz macia em degradê (nuvem de algodão): as faixas chapadas e o contorno escuro
        // deixavam a névoa com cara de onda suja
        float faixa = smoothstep(0.25, 0.95, luz);
        vec3 sombra = mix(vec3(0.74, 0.82, 0.92), vec3(0.34, 0.41, 0.56), escuro);
        vec3 topo = mix(vec3(1.0, 0.99, 0.97), vec3(0.80, 0.85, 0.93), escuro);
        vec3 cor = mix(sombra, topo, faixa);
        // borda iluminada por trás (rim light) onde a nuvem vira de lado: fofa, não riscada
        float lado = 1.0 - abs(dot(n, normalize(vVista)));
        cor += smoothstep(0.55, 0.95, lado) * vAlfa * mix(0.10, 0.06, escuro);
        // mesma tinta do clima que o resto do mapa, bem mais leve: de noite a névoa fica
        // azulada, iluminada pela lua, sem virar uma mancha escura
        cor *= mix(vec3(1.0), uTintaCor, uTintaForca * 0.3);
        // Neblina da cena pela distância ao campus (não à câmera): de longe a névoa continua
        // nítida e desenhada; só o mar lá no horizonte se funde com o céu.
        #ifdef USE_FOG
          cor = mix(cor, fogColor, smoothstep(700.0, 3800.0, vLonge));
        #endif
        gl_FragColor = vec4(cor, vAlfa);
      }`,
  });
  material.uniforms.uTempo = tempo;
  material.uniforms.uTintaCor = tinta.uTintaCor;
  material.uniforms.uTintaForca = tinta.uTintaForca;
  const malha = new THREE.Mesh(geometria(), material);
  malha.name = 'nevoa-borda';
  malha.renderOrder = 2;
  malha.frustumCulled = false;
  malha.raycast = () => {};   // não pega toque: o mapa por baixo continua clicável
  return {
    malha,
    tema(escuro) { material.uniforms.escuro.value = escuro ? 1 : 0; },
  };
}
