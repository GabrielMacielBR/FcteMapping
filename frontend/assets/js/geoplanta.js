/* Contas de geometria do mapa interno, usadas pelo visualizador e pelo editor.
   Em escala de prédio a Terra é plana: metros viram graus por um fator fixo. */

export const CENTRO_FGA = [-48.0444, -15.9892];

// Rampas e escadas pertencem ao nível de origem, inclusive quando vistas pela chegada.
export function andarDaLigacao() {
  return ['coalesce', ['get', 'andar_origem'], ['max', 0, ['-', ['get', 'andar'], 1]]];
}

export function alturaNoAndar(referencia, peDireito, altura, ligacao = false) {
  const andar = ligacao ? andarDaLigacao() : ['get', 'andar'];
  return ['+', referencia, ['*', andar, peDireito], altura];
}

export function metrosPorGrau(lat) {
  return {x: 111320 * Math.cos((lat * Math.PI) / 180), y: 110574};
}

/* Plano local em metros, girado `angulo` graus (horário) em torno de `origem` [lon, lat]. */
export function plano(origem, angulo = 0) {
  const m = metrosPorGrau(origem[1]);
  const a = (angulo * Math.PI) / 180;
  const cos = Math.cos(a), sin = Math.sin(a);
  return {
    // [lon, lat] -> [x, y] em metros; x para a "direita" do prédio, y para "cima"
    paraLocal([lon, lat]) {
      const e = (lon - origem[0]) * m.x, n = (lat - origem[1]) * m.y;
      return [e * cos - n * sin, e * sin + n * cos];
    },
    paraLonLat([x, y]) {
      const e = x * cos + y * sin, n = -x * sin + y * cos;
      return [origem[0] + e / m.x, origem[1] + n / m.y];
    },
  };
}

/* Cantos da imagem de fundo na ordem que o MapLibre pede: sup.-esq., sup.-dir., inf.-dir., inf.-esq. */
export function cantosFundo(f) {
  const p = plano(f.centro, f.rotacao);
  const w = f.largura_m / 2, h = (f.largura_m * f.proporcao) / 2;
  return [[-w, h], [w, h], [w, -h], [-w, -h]].map((c) => p.paraLonLat(c));
}

export function caixaDe(pontos) {
  let w = 180, s = 90, e = -180, n = -90;
  for (const [x, y] of pontos) {
    w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y);
  }
  return w <= e ? [[w, s], [e, n]] : null;
}

/* Área em m² de um anel [lon, lat] (fórmula do laço no plano local). */
export function areaAnel(anel) {
  const p = plano(anel[0]);
  const pts = anel.map((c) => p.paraLocal(c));
  let soma = 0;
  for (let i = 0; i < pts.length - 1; i++) soma += pts[i][0] * pts[i + 1][1] - pts[i + 1][0] * pts[i][1];
  return Math.abs(soma) / 2;
}
