/* Névoa cartográfica permanente. O anel foi alinhado à marcação da vista aérea
   usando a UAC, a UED, o RU, o LDTEA, a rotatória de acesso e o viaduto.
   É um limite visual independente da poligonal administrativa e da malha de rotas. */
import maplibregl, {type MapLibre} from '../shared/maplibre.ts';
import type {LngLat} from '../shared/tipos.ts';

const ORIGEM = maplibregl.MercatorCoordinate.fromLngLat([-48.04485, -15.9898]);
const METRO = ORIGEM.meterInMercatorCoordinateUnits();
const CONTORNO: LngLat[] = [
  [-48.0432564, -15.9882037], [-48.0431282, -15.9886603], [-48.0430286, -15.9894473],
  [-48.0430816, -15.9904167], [-48.0431864, -15.9909386], [-48.0434602, -15.9914712],
  [-48.0437326, -15.9917682], [-48.0441371, -15.9919137], [-48.0446001, -15.9916501],
  [-48.0448266, -15.9918284], [-48.0450937, -15.9918525], [-48.0454335, -15.9917309],
  [-48.0458204, -15.9914472], [-48.0461255, -15.9914663], [-48.0463990, -15.9913066],
  [-48.0467937, -15.9909189], [-48.0468544, -15.9905956], [-48.0468178, -15.9900833],
  [-48.0466350, -15.9896626], [-48.0464714, -15.9893646], [-48.0462196, -15.9890867],
  [-48.0459977, -15.9887472], [-48.0457758, -15.9884850], [-48.0451906, -15.9882704],
  [-48.0448696, -15.9880570], [-48.0443923, -15.9879385], [-48.0440789, -15.9879387],
  [-48.0438821, -15.9878182], [-48.0436458, -15.9878140], [-48.0434182, -15.9879581],
];

type Ponto = [x: number, y: number];
type Vertice = [x: number, y: number, altura: number, opacidade: number];
const limitar = (v: number) => Math.max(0, Math.min(1, v));

// Cada célula tem um domo elíptico. A superfície visível é a união dos domos.
// A semente fixa mantém as nuvens no mesmo lugar em todos os aparelhos.
function domos(x: number, y: number, escala: number): number {
  x /= escala;
  y /= escala;
  const col = Math.floor(x), lin = Math.floor(y);
  let topo = 0;
  for (let j = lin - 1; j <= lin + 1; j++) {
    for (let i = col - 1; i <= col + 1; i++) {
      const h = Math.imul(i, 1597334677) ^ Math.imul(j, 3812015801);
      const semente = Math.imul(h ^ (h >>> 16), 2246822519) >>> 0;
      const dx = (x - i - 0.25 - (semente & 255) / 510) / 0.9;
      const dy = (y - j - 0.25 - ((semente >>> 8) & 255) / 510) / 0.75;
      const z = (1 - dx * dx - dy * dy) * (0.65 + (semente >>> 24) / 512);
      topo = Math.max(topo, z);
    }
  }
  return Math.sqrt(topo);
}

function malhaDeNuvens() {
  const cantos = CONTORNO.map((p): Ponto => {
    const c = maplibregl.MercatorCoordinate.fromLngLat(p);
    return [(c.x - ORIGEM.x) / METRO, (c.y - ORIGEM.y) / METRO];
  });
  const borda: Ponto[] = [];
  for (let i = 0; i < cantos.length; i++) {
    const [x, y] = cantos[i], [u, v] = cantos[(i + 1) % cantos.length];
    const n = Math.ceil(Math.hypot(u - x, v - y) / 5);
    for (let j = 0; j < n; j++) borda.push([x + (u - x) * j / n, y + (v - y) * j / n]);
  }
  // O contorno é estrelado em relação à origem. Expandir seus raios mantém o
  // miolo literalmente vazio. Longe do campus as faixas perdem detalhe até o horizonte.
  const distancias = [...Array.from({length: 41}, (_, i) => i * 4),
    168, 178, 190, 205, 225, 250, 280, 320, 380, 480, 650, 1000, 2500, 16000];
  const pontos: Vertice[] = [], normais: [number, number, number][] = [], indices: number[] = [];
  const triangulo = (ia: number, ib: number, ic: number) => {
    const a = pontos[ia], b = pontos[ib], c = pontos[ic];
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const sinal = Math.sign(nz);
    for (const indice of [ia, ib, ic]) {
      normais[indice][0] += sinal * nx;
      normais[indice][1] += sinal * ny;
      normais[indice][2] += sinal * nz;
    }
    indices.push(ia, ib, ic);
  };
  for (const distancia of distancias) {
    const inicio = pontos.length;
    for (const [bx, by] of borda) {
      const raio = Math.hypot(bx, by);
      const x = bx + bx / raio * distancia, y = by + by / raio * distancia;
      const volume = domos(x, y, 49) * 13 + domos(x + 7, y - 11, 23) * 6;
      const recorte = 5 + 5 * Math.sin(bx * 0.15 + by * 0.08) + 4 * Math.cos(by * 0.19 - bx * 0.05);
      const t = limitar((distancia - Math.max(0, recorte)) / 19);
      const alpha = t * t * (3 - 2 * t);
      const detalhe = limitar((420 - distancia) / 200);
      pontos.push([x, y, alpha * (10 + detalhe * (volume - 9)), alpha]);
      normais.push([0, 0, 0]);
    }
    if (inicio > 0) {
      const anterior = inicio - borda.length;
      for (let i = 0; i < borda.length; i++) {
        const j = (i + 1) % borda.length;
        triangulo(anterior + i, inicio + i, inicio + j);
        triangulo(anterior + i, inicio + j, anterior + j);
      }
    }
  }
  const vertices = new Float32Array(pontos.length * 5);
  pontos.forEach(([x, y, z, alpha], i) => {
    const [nx, ny, nz] = normais[i];
    const luz = (-0.65 * nx - 0.50 * ny + 0.57 * nz) / (Math.hypot(nx, ny, nz) || 1);
    vertices.set([x, y, z, limitar(0.10 + luz * 0.68 + z * 0.014), alpha], i * 5);
  });
  return {vertices, indices: new Uint16Array(indices)};
}

// A câmera do MapLibre usa coordenadas Mercator globais. Aplicar a origem em
// precisão dupla antes de enviar a matriz à GPU evita tremor ao aproximar.
function matrizLocal(m: ArrayLike<number>): Float32Array {
  const local = new Float32Array(16);
  for (let i = 0; i < 12; i++) local[i] = m[i] * METRO;
  for (let i = 0; i < 4; i++) local[12 + i] = m[i] * ORIGEM.x + m[4 + i] * ORIGEM.y + m[12 + i];
  return local;
}

/** Uma malha estática, uma chamada de desenho, sem textura remota ou loop de animação. */
export function nevoaDoEntorno(): MapLibre.CustomLayerInterface {
  let programa: WebGLProgram | null = null, buffer: WebGLBuffer | null = null;
  let elementos: WebGLBuffer | null = null, quantidade = 0;
  let matriz: WebGLUniformLocation | null, escuro: WebGLUniformLocation | null;
  return {
    id: 'nevoa-entorno', type: 'custom', renderingMode: '3d',
    onAdd(_mapa, gl) {
      const p = gl.createProgram();
      if (!p) return;
      const fontes: [number, string][] = [
        [gl.VERTEX_SHADER, `attribute vec3 pos; attribute vec2 tomAlpha;
          uniform mat4 matriz; varying vec2 tinta;
          void main() { tinta = tomAlpha; gl_Position = matriz * vec4(pos, 1.0); }`],
        [gl.FRAGMENT_SHADER, `precision mediump float; varying vec2 tinta; uniform float escuro;
          void main() {
            if (tinta.y < 0.005) discard;
            vec3 base = mix(vec3(.53,.65,.70), vec3(.19,.29,.38), escuro);
            vec3 topo = mix(vec3(.92,.95,.93), vec3(.48,.60,.68), escuro);
            float luz = .50*smoothstep(.24,.46,tinta.x) + .34*smoothstep(.49,.64,tinta.x)
                      + .16*smoothstep(.67,.80,tinta.x);
            gl_FragColor = vec4(mix(base, topo, luz) * tinta.y, tinta.y);
          }`],
      ];
      for (const [tipo, codigo] of fontes) {
        const shader = gl.createShader(tipo);
        if (!shader) { gl.deleteProgram(p); return; }
        gl.shaderSource(shader, codigo); gl.compileShader(shader);
        gl.attachShader(p, shader); gl.deleteShader(shader);
      }
      gl.bindAttribLocation(p, 0, 'pos'); gl.bindAttribLocation(p, 1, 'tomAlpha'); gl.linkProgram(p);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
        console.warn('Névoa do entorno:', gl.getProgramInfoLog(p)); gl.deleteProgram(p); return;
      }
      programa = p;
      matriz = gl.getUniformLocation(p, 'matriz'); escuro = gl.getUniformLocation(p, 'escuro');
      const malha = malhaDeNuvens();
      quantidade = malha.indices.length;
      buffer = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, malha.vertices, gl.STATIC_DRAW);
      elementos = gl.createBuffer(); gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, elementos);
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, malha.indices, gl.STATIC_DRAW);
    },
    render(gl, m) {
      if (!programa || !buffer || !elementos) return;
      gl.useProgram(programa);
      gl.uniformMatrix4fv(matriz, false, matrizLocal(m));
      gl.uniform1f(escuro, Math.min(1, (window.climaFcte?.ambiente?.tinta.forca ?? 0) * 1.25));
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 20, 0);
      gl.enableVertexAttribArray(1); gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 20, 12);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, elementos);
      gl.drawElements(gl.TRIANGLES, quantidade, gl.UNSIGNED_SHORT, 0);
      gl.disableVertexAttribArray(1);
    },
    onRemove(_mapa, gl) { gl.deleteBuffer(buffer); gl.deleteBuffer(elementos); gl.deleteProgram(programa); },
  };
}
