/* Exibição da rota no mapa do campus (campus.js), em funções puras testáveis no Node:
   - enquadrar(): câmera que cabe a rota inteira na parte visível da tela, já com a
     inclinação e o rumo finais (o fitBounds do MapLibre mede a caixa com a câmera
     atual e, inclinado, descentraliza e corta a rota);
   - estados das pernas (andar aberto em destaque, os outros apagados);
   - faixas 3D para os trechos de andar de cima e as escadas/rampas (uma linha comum
     fica no chão e, inclinada, aparece deslocada do andar);
   - passo -> perna, distância até a rota (navegação) e o link compartilhado. */

import type {Linha, Passo} from './rotas.ts';
import type {Colecao, Feicao, LngLat} from '../shared/tipos.ts';

type P2 = [number, number];
type P3 = [number, number, number?];
export interface Margem {top?: number; bottom?: number; left?: number; right?: number}
export type AlturaDe = (predio: string, andar: number) => number;
export interface Trecho {de: LngLat; para: LngLat; s0: number; m: number; perna: number; rumo: number; andar: number; predio: string; ligacao: boolean}
export interface Percurso {trechos: Trecho[]; total: number}

const CIRCUNFERENCIA = 40075016.686;
// Câmera do MapLibre 4: fov 0,6435 rad => distância até o centro = 1,5 x altura da tela.
const DIST_CAMERA = 0.5 / Math.tan(0.6435011087932844 / 2);

const rad = (g: number) => (g * Math.PI) / 180;
const kx = (lat: number) => 111320 * Math.cos(rad(lat));
const KY = 110574;

/* Câmera que enquadra `pontos` ([lng, lat, alturaM?]) dentro da tela menos `margem`
   ({top, bottom, left, right} em px), com `rumo` e `inclinacao` (graus) finais.
   Devolve {centro: [lng, lat], zoom} para easeTo com padding zero (centro = meio do canvas).
   Com `zoom` fixo, só centraliza (seguir o GPS, um ponto só). */
export function enquadrar(pontos: (P3 | number[] | null | undefined)[], {largura, altura, margem = {}, rumo = 0, inclinacao = 0, zoomMin = 0, zoomMax = 22, zoom = null}:
  {largura: number; altura: number; margem?: Margem; rumo?: number; inclinacao?: number; zoomMin?: number; zoomMax?: number; zoom?: number | null}): {centro: LngLat; zoom: number} | null {
  const pts = pontos.filter((p): p is number[] => Number.isFinite(p?.[0]) && Number.isFinite(p?.[1]));
  if (!pts.length || !(largura > 0) || !(altura > 0)) return null;
  // Margens maiores que a tela (celular deitado, folha alta) encolhem na proporção.
  let {top = 0, bottom = 0, left = 0, right = 0} = margem;
  const sobraX = largura - left - right, sobraY = altura - top - bottom;
  if (sobraX < largura * 0.25) { const k = (largura * 0.75) / Math.max(1, left + right); left *= k; right *= k; }
  if (sobraY < altura * 0.25) { const k = (altura * 0.75) / Math.max(1, top + bottom); top *= k; bottom *= k; }
  const areaL = largura - left - right, areaA = altura - top - bottom;
  const alvo = [left + areaL / 2, top + areaA / 2];
  const principal = [largura / 2, altura / 2];

  let o = Infinity, l = -Infinity, s = Infinity, n = -Infinity;
  for (const [x, y] of pts) { o = Math.min(o, x); l = Math.max(l, x); s = Math.min(s, y); n = Math.max(n, y); }
  const lng0 = (o + l) / 2, lat0 = (s + n) / 2;
  const KX = kx(lat0);
  const locais: [number, number, number][] = pts.map(([x, y, h]) => [(x - lng0) * KX, (y - lat0) * KY, h || 0]);

  const b = rad(rumo), f = rad(Math.min(85, Math.max(0, inclinacao)));
  const dir = [Math.cos(b), -Math.sin(b)], cima = [Math.sin(b), Math.cos(b)];
  const sf = Math.sin(f), cf = Math.cos(f);
  const D = DIST_CAMERA * altura;
  const pxPorM = (z: number) => (512 * 2 ** z) / (CIRCUNFERENCIA * Math.cos(rad(lat0)));
  const zoomDe = (escala: number) => Math.log2((escala * CIRCUNFERENCIA * Math.cos(rad(lat0))) / 512);
  const limitar = (escala: number) => pxPorM(Math.min(zoomMax, Math.max(zoomMin, zoomDe(escala))));

  // Ponto (m, relativo ao centro c) -> tela. Mesma conta da câmera em perspectiva do MapLibre.
  const projetar = (c: P2, esc: number, [x, y, h]: [number, number, number]) => {
    const ex = x - c[0], ny = y - c[1];
    const dx = (ex * dir[0] + ny * dir[1]) * esc, dy = -(ex * cima[0] + ny * cima[1]) * esc, hz = h * esc;
    const prof = D - dy * sf - hz * cf;
    return {x: principal[0] + (D * dx) / prof, y: principal[1] + (D * (dy * cf - hz * sf)) / prof, prof};
  };
  // Tela -> chão (deslocamento em m relativo ao centro).
  const noChao = (esc: number, [X, Y]: number[]): P2 => {
    const u = (X - principal[0]) / D, v = (Y - principal[1]) / D;
    const dy = (v * D) / Math.max(1e-3, cf + v * sf), dx = u * (D - dy * sf);
    const m = [dx / esc, dy / esc];
    return [m[0] * dir[0] - m[1] * cima[0], m[0] * dir[1] - m[1] * cima[1]];
  };

  // Começo: caixa girada, sem perspectiva.
  let a1 = Infinity, a2 = -Infinity, b1 = Infinity, b2 = -Infinity;
  for (const [x, y] of locais) {
    const u = x * dir[0] + y * dir[1], v = x * cima[0] + y * cima[1];
    a1 = Math.min(a1, u); a2 = Math.max(a2, u); b1 = Math.min(b1, v); b2 = Math.max(b2, v);
  }
  let esc = zoom != null ? pxPorM(zoom)
    : limitar(Math.min(areaL / Math.max(1, a2 - a1), areaA / Math.max(1, (b2 - b1) * Math.max(cf, 0.3))));
  let c: P2 = [0, 0];
  for (let volta = 0; volta < 60; volta++) {
    const tela = locais.map((p) => projetar(c, esc, p));
    if (tela.some((t) => t.prof < D * 0.15)) { esc = zoom != null ? esc : limitar(esc * 0.6); if (zoom != null) break; continue; }
    let x1 = Infinity, x2 = -Infinity, y1 = Infinity, y2 = -Infinity;
    for (const t of tela) { x1 = Math.min(x1, t.x); x2 = Math.max(x2, t.x); y1 = Math.min(y1, t.y); y2 = Math.max(y2, t.y); }
    const meio: P2 = [(x1 + x2) / 2, (y1 + y2) / 2];
    const erro = Math.hypot(meio[0] - alvo[0], meio[1] - alvo[1]);
    const g1 = noChao(esc, meio), g2 = noChao(esc, alvo);
    c = [c[0] + g1[0] - g2[0], c[1] + g1[1] - g2[1]];
    let razao = 1;
    if (zoom == null) {
      razao = Math.min(areaL / Math.max(1e-6, x2 - x1), areaA / Math.max(1e-6, y2 - y1));
      const nova = limitar(esc * Math.min(2, Math.max(0.5, razao)) ** 0.8);
      razao = nova / esc;
      esc = nova;
    }
    if (erro < 0.5 && Math.abs(razao - 1) < 0.002) break;
  }
  return {centro: [lng0 + c[0] / KX, lat0 + c[1] / KY], zoom: zoomDe(esc)};
}

/* Onde um ponto [lng, lat, alturaM] cai na tela (px) com a câmera {centro, zoom, rumo,
   inclinacao}, como na matriz do MapLibre: translate(0,0,-D) · rotateX(inclinação) ·
   rotateZ(rumo). Usado nos testes para conferir o enquadramento. */
export function projetar([lng, lat, h = 0]: P3, {centro, zoom, rumo = 0, inclinacao = 0}: {centro: LngLat; zoom: number; rumo?: number; inclinacao?: number},
  {largura, altura}: {largura: number; altura: number}): P2 {
  const esc = (512 * 2 ** zoom) / (CIRCUNFERENCIA * Math.cos(rad(centro[1])));
  const ex = (lng - centro[0]) * kx(centro[1]), ny = (lat - centro[1]) * KY;
  const b = rad(rumo), f = rad(inclinacao);
  const dx = (ex * Math.cos(b) - ny * Math.sin(b)) * esc, dy = -(ex * Math.sin(b) + ny * Math.cos(b)) * esc;
  const D = DIST_CAMERA * altura, hz = h * esc;
  const prof = D - dy * Math.sin(f) - hz * Math.cos(f);
  return [largura / 2 + (D * dx) / prof, altura / 2 + (D * (dy * Math.cos(f) - hz * Math.sin(f))) / prof];
}

/* Margem visível da tela: painel à esquerda no computador; no celular, a folha de baixo
   (até a altura "meio": com a folha no alto, o mapa aparece quando ela descer). */
export function margemDaTela({largo, alturaTela, folha, topo = 80}: {largo: boolean; alturaTela: number; folha?: number; topo?: number}): Required<Margem> {
  if (largo) return {top: topo, bottom: 60, left: 420, right: 80};
  const visivel = Math.min(folha || 0, Math.round(alturaTela * 0.5));
  return {top: topo, bottom: visivel + 24, left: 30, right: 64};
}

/* Como cada perna aparece: 'ativa' (em destaque) ou 'outra' (apagada).
   Visto de fora, a rota toda fica em destaque. Dentro de um prédio, só o andar aberto. */
export function estadosDasPernas(linhas: Linha[], {dentro = null, andar = 0}: {dentro?: string | null; andar?: number} = {}): ('ativa' | 'outra')[] {
  return linhas.map((l) => {
    const p: Partial<Linha['properties']> = l.properties || {};
    if (!dentro) return 'ativa';
    if (p.ligacao) return p.predio === dentro || andar === 0 ? 'ativa' : 'outra';
    if ((p.andar || 0) === 0) return andar === 0 ? 'ativa' : 'outra';
    return p.predio === dentro && p.andar === andar ? 'ativa' : 'outra';
  });
}

/* Andar de cada ponta de uma perna. Escada e rampa (ligacao) vêm com andar 0 do motor:
   o andar de cima é o da perna vizinha (antes, descendo; depois, subindo). */
export function andaresDasPernas(linhas: Linha[]): [number, number][] {
  return linhas.map((l, i): [number, number] => {
    const p: Partial<Linha['properties']> = l.properties || {};
    if (!p.ligacao) return [p.andar || 0, p.andar || 0];
    const antes = linhas[i - 1]?.properties, depois = linhas[i + 1]?.properties;
    if (antes && !antes.ligacao && antes.andar > 0 && antes.predio === p.predio) return [antes.andar, 0];
    if (depois && !depois.ligacao && depois.andar > 0 && depois.predio === p.predio) return [0, depois.andar];
    return [0, 0];
  });
}

// Perna desenhada em 3D (faixa): andar de cima ou ligação entre andares.
export const pernaEm3D = (l: Linha, [a, b]: [number, number]): boolean => Boolean(l.properties?.ligacao) ? a !== b : (l.properties?.andar || 0) > 0;

/* Pontos com a altura (m) de cada perna, para enquadrar a câmera no andar certo.
   Com `so`, só os da perna de índice `so` (as vizinhas ainda dizem o andar da escada). */
export function pontosComAltura(linhas: Linha[], alturaDe: AlturaDe, so: number | null = null): [number, number, number][] {
  const andares = andaresDasPernas(linhas);
  return linhas.flatMap((l, i): [number, number, number][] => {
    if (so !== null && i !== so) return [];
    const cs = l.geometry.coordinates;
    if (!pernaEm3D(l, andares[i])) return cs.map(([x, y]) => [x, y, 0]);
    const [a, b] = andares[i];
    const h0 = alturaDe(l.properties.predio, a), h1 = alturaDe(l.properties.predio, b);
    return cs.map(([x, y], k) => [x, y, h0 + ((h1 - h0) * k) / Math.max(1, cs.length - 1)]);
  });
}

/* Faixas 3D (fill-extrusion) das pernas de andar de cima e das ligações: borda branca
   larga embaixo e faixa azul por cima. Cada peça leva `perna` (índice em linhas) e
   `camada` ('borda' | 'meio'). Ligações sobem em degraus curtos ao longo do percurso. */
export function faixasDaRota(linhas: Linha[], alturaDe: AlturaDe, {largura = 1.6, borda = 0.6, passo = 0.6} = {}): Colecao {
  const andares = andaresDasPernas(linhas);
  const features: Feicao[] = [];
  linhas.forEach((l, perna) => {
    if (!pernaEm3D(l, andares[perna])) return;
    const cs = l.geometry.coordinates;
    if (cs.length < 2) return;
    const [a, b] = andares[perna];
    const lig = Boolean(l.properties.ligacao);
    const h0 = alturaDe(l.properties.predio, a), h1 = alturaDe(l.properties.predio, b);
    // Acima do piso (0,12 m) e do bloco de circulação (0,2 m); na escada, acima dos degraus.
    const folga = lig ? 0.6 : 0.36;
    const lat0 = cs[0][1], KX = kx(lat0);
    const m: P2[] = cs.map(([x, y]) => [(x - cs[0][0]) * KX, (y - lat0) * KY]);
    const ll = ([x, y]: P2): LngLat => [cs[0][0] + x / KX, lat0 + y / KY];
    const total = m.slice(1).reduce((s, q, i) => s + Math.hypot(q[0] - m[i][0], q[1] - m[i][1]), 0) || 1;
    const alturaEm = (d: number) => h0 + ((h1 - h0) * d) / total;
    const pecas: [P2, P2, number][] = [];   // [ponto0, ponto1, alturaDoChão]
    let andado = 0;
    for (let i = 1; i < m.length; i++) {
      const p = m[i - 1], q = m[i];
      const comp = Math.hypot(q[0] - p[0], q[1] - p[1]);
      if (comp < 1e-6) continue;
      const partes = lig && h0 !== h1 ? Math.max(1, Math.ceil(comp / passo)) : 1;
      for (let k = 0; k < partes; k++) {
        const t0 = k / partes, t1 = (k + 1) / partes;
        const u: P2 = [p[0] + (q[0] - p[0]) * t0, p[1] + (q[1] - p[1]) * t0];
        const v: P2 = [p[0] + (q[0] - p[0]) * t1, p[1] + (q[1] - p[1]) * t1];
        pecas.push([u, v, alturaEm(andado + comp * (t0 + t1) / 2)]);
      }
      andado += comp;
    }
    for (const [camada, meia, base, topo] of [['borda', (largura + borda) / 2, 0, 0.08], ['meio', largura / 2, 0.04, 0.14]] as [string, number, number, number][]) {
      for (const [u, v, h] of pecas) {
        const d = [v[0] - u[0], v[1] - u[1]];
        const c = Math.hypot(d[0], d[1]);
        const nx = (-d[1] / c) * meia, ny = (d[0] / c) * meia;
        const anel: P2[] = [[u[0] + nx, u[1] + ny], [v[0] + nx, v[1] + ny], [v[0] - nx, v[1] - ny], [u[0] - nx, u[1] - ny]];
        features.push(peca(anel.map(ll), perna, camada, h + folga + base, h + folga + topo));
      }
      // Juntas redondas em cada vértice (e nas pontas).
      for (let i = 0; i < m.length; i++) {
        const h = alturaEm(m.slice(1, i + 1).reduce((s, q, j) => s + Math.hypot(q[0] - m[j][0], q[1] - m[j][1]), 0));
        const anel: LngLat[] = [];
        for (let k = 0; k < 10; k++) {
          const ang = (k * 2 * Math.PI) / 10;
          anel.push(ll([m[i][0] + meia * Math.cos(ang), m[i][1] + meia * Math.sin(ang)]));
        }
        features.push(peca(anel, perna, camada, h + folga + base, h + folga + topo));
      }
    }
  });
  return {type: 'FeatureCollection', features};
}

function peca(anel: LngLat[], perna: number, camada: string, base: number, topo: number): Feicao {
  return {type: 'Feature', properties: {perna, camada, base_m: +base.toFixed(3), altura_m: +topo.toFixed(3)},
    geometry: {type: 'Polygon', coordinates: [[...anel, anel[0]]]}};
}

/* Perna de cada passo: as trocas de andar (passos com `andar`) separam as pernas que
   não são ligação; o passo da troca já mostra a perna seguinte (o andar de chegada). */
export function pernaDosPassos(passos: Passo[], linhas: Linha[]): (number | null)[] {
  const andadas = linhas.map((l, i) => (l.properties?.ligacao ? -1 : i)).filter((i) => i >= 0);
  if (!andadas.length) return passos.map(() => null);
  let trecho = 0;
  return passos.map((p, i) => {
    if (p.andar !== undefined && p.andar !== null) trecho++;
    if (i === passos.length - 1 && p.icone === 'chegada') return andadas.at(-1) ?? null;
    return andadas[Math.min(trecho, andadas.length - 1)] ?? null;
  });
}

/* Menor distância (m) de `ponto` até as linhas da rota (todas, vistas de cima). */
export function distanciaAteRota(ponto: LngLat, linhas: Linha[]): number {
  const [x0, y0] = ponto;
  const KX = kx(y0);
  let melhor = Infinity;
  for (const l of linhas) {
    const cs: P2[] = l.geometry.coordinates.map(([x, y]) => [(x - x0) * KX, (y - y0) * KY]);
    if (cs.length === 1) melhor = Math.min(melhor, Math.hypot(...cs[0]));
    for (let i = 1; i < cs.length; i++) {
      const [ax, ay] = cs[i - 1], [bx, by] = cs[i];
      const dx = bx - ax, dy = by - ay;
      const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
      melhor = Math.min(melhor, Math.hypot(ax + dx * t, ay + dy * t));
    }
  }
  return melhor;
}

/* Link da rota: "rota=<origem>|<destino>[|a]". Origem vazia = localização de quem abre.
   Aceita o link com %7C, espaços e lixo no fim sem quebrar a página. */
export function lerHashRota(hash: string | null | undefined): {origem: string | null; destino: string; acessivel: boolean} | null {
  let h = String(hash || '').replace(/^#/, '');
  try { h = decodeURIComponent(h); } catch { /* % solto: usa como veio */ }
  if (!h.startsWith('rota=')) return null;
  const [origem = '', destino = '', extra = ''] = h.slice(5).split('|').map((x) => x.trim());
  if (!destino) return null;
  return {origem: origem || null, destino, acessivel: extra === 'a'};
}

export const montarHashRota = (origem: string | null | undefined, destino: string, acessivel?: boolean): string => `rota=${origem || ''}|${destino}${acessivel ? '|a' : ''}`;

/* ---------------------------------------------------------------- navegação ao longo da rota

   Percurso: as pernas da rota em ordem, com o comprimento acumulado (m). Serve para andar
   pela rota (prévia sem GPS) e para achar onde a pessoa está nela (com GPS). */
export function percursoDaRota(linhas: Linha[]): Percurso {
  const andares = andaresDasPernas(linhas);
  const trechos: Trecho[] = [];
  let total = 0;
  linhas.forEach((l, perna) => {
    const cs = l.geometry.coordinates;
    const [a, b] = andares[perna];
    for (let i = 1; i < cs.length; i++) {
      const p = cs[i - 1], q = cs[i];
      const KX = kx((p[1] + q[1]) / 2);
      const dx = (q[0] - p[0]) * KX, dy = (q[1] - p[1]) * KY;
      const m = Math.hypot(dx, dy);
      if (m < 1e-6) continue;
      const k = (i - 0.5) / Math.max(1, cs.length - 1);
      trechos.push({de: p, para: q, s0: total, m, perna, rumo: rumoDe(dx, dy),
        andar: a === b ? a : (k < 0.5 ? a : b), predio: l.properties?.predio || '', ligacao: Boolean(l.properties?.ligacao)});
      total += m;
    }
  });
  return {trechos, total};
}

// Rumo (graus, 0 = norte, horário) de um deslocamento em metros (leste, norte).
export const rumoDe = (dx: number, dy: number): number => ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;

// Posição a `s` metros do início do percurso.
export function pontoNoPercurso(percurso: Percurso, s: number) {
  const {trechos, total} = percurso;
  if (!trechos.length) return null;
  const alvo = Math.max(0, Math.min(total, s));
  let lo = 0, hi = trechos.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (trechos[mid].s0 <= alvo) lo = mid; else hi = mid - 1; }
  const t = trechos[lo], k = Math.min(1, (alvo - t.s0) / t.m);
  return {lngLat: [t.de[0] + (t.para[0] - t.de[0]) * k, t.de[1] + (t.para[1] - t.de[1]) * k] as LngLat, rumo: t.rumo,
    perna: t.perna, andar: t.andar, predio: t.predio, ligacao: t.ligacao, s: alvo, fim: alvo >= total};
}

// Onde a pessoa está na rota: trecho mais perto (s, distância em m e rumo do trecho).
export interface Projecao {dist: number; s: number; rumo: number; perna: number; andar: number; predio: string}

export function projecaoNaRota(ponto: LngLat, percurso: Percurso): Projecao | null {
  let melhor: Projecao | null = null;
  for (const t of percurso.trechos) {
    const KX = kx(ponto[1]);
    const ax = (t.de[0] - ponto[0]) * KX, ay = (t.de[1] - ponto[1]) * KY;
    const bx = (t.para[0] - ponto[0]) * KX, by = (t.para[1] - ponto[1]) * KY;
    const dx = bx - ax, dy = by - ay;
    const k = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    const d = Math.hypot(ax + dx * k, ay + dy * k);
    if (!melhor || d < melhor.dist) melhor = {dist: d, s: t.s0 + k * t.m, rumo: t.rumo, perna: t.perna, andar: t.andar, predio: t.predio};
  }
  return melhor;
}

// Gira o rumo da câmera devagar, pelo menor ângulo (evita a tela rodopiar nas curvas).
export function suavizarRumo(atual: number, alvo: number, fator: number): number {
  const d = ((alvo - atual + 540) % 360) - 180;
  return (atual + d * Math.max(0, Math.min(1, fator)) + 360) % 360;
}

/* Frase de rota em português: "estou na UED e quero ir pra cantina", "da LDTEA pra I10",
   "como chego na biblioteca". Usada pela busca dos dois motores de mapa. */
export function entenderFrase(texto: string): {de: string | null; para: string} | null {
  const t = texto.trim();
  const padroes = [
    /^(?:eu\s+)?(?:estou|to|tô|estamos)\s+(?:na|no|em|perto\s+d[aeo])\s+(.+?)\s*,?\s*(?:e\s+)?(?:quero|queria|preciso|vou|gostaria\s+de)\s+(?:ir\s+)?(?:para|pra|pro|até|ao|à|a|na|no)\s+(.+)$/i,
    /^(?:sair\s+)?d[aeo]s?\s+(.+?)\s+(?:para|pra|pro|até|ao|à)\s+(.+)$/i,
    /^(?:como\s+(?:chego|chegar|vou)|quero\s+ir|ir|me\s+leva|leva\s+me)\s+(?:para|pra|pro|até|ao|à|a|na|no)\s+(.+)$/i,
  ];
  const limpa = (s: string) => s.replace(/^(?:a|o|as|os)\s+/i, '').replace(/[?.!]+$/, '').trim();
  for (const [i, re] of padroes.entries()) {
    const m = t.match(re);
    if (m) return i === 2 ? {de: null, para: limpa(m[1])} : {de: limpa(m[1]), para: limpa(m[2])};
  }
  return null;
}
