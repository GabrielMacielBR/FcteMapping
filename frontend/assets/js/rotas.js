/* Rotas a pé no campus, de fora para dentro dos prédios e entre andares.

   O campus vira uma grade de 50 cm (desenhada num canvas fora da tela): caminhos e vias
   custam pouco, chão de terra custa mais, prédio sem planta é obstáculo. Nos prédios com
   planta, só corredor, hall, pátio, escada, rampa, elevador e vãos de porta são andáveis;
   salas e paredes bloqueiam. O A* acha o caminho e uma simplificação tira o serrilhado.
   Troca de andar passa por escada, rampa ou elevador da planta (só rampa e elevador no
   modo acessível). Tudo roda no aparelho, sem servidor. */

const CELULA = 0.5;            // metros por célula
const MARGEM = 70;             // metros em volta da área construída
const VELOCIDADE = 1.2;        // m/s a pé
const TROCA_ANDAR_S = 35;      // tempo de subir/descer um andar

// Classe da célula (canal vermelho) -> custo por metro. 255 = bloqueado.
const CLASSES = [
  {cod: 0, custo: 2.6},     // terreno aberto (terra, grama do cerrado)
  {cod: 50, custo: 1.6},    // estacionamento, praça
  {cod: 100, custo: 1.15},  // via de carro (calçada ao lado)
  {cod: 150, custo: 1.0},   // caminho de pedestre
  {cod: 200, custo: 1.0},   // dentro do prédio: corredor, hall, pátio, escada
  {cod: 255, custo: Infinity},
];
const CUSTO = new Float32Array(256);
for (let v = 0; v < 256; v++) {
  CUSTO[v] = CLASSES.reduce((m, c) => (Math.abs(c.cod - v) < Math.abs(m.cod - v) ? c : m)).custo;
}

const ANDAVEL = {circulacao: 1, patio: 1, escada: 1, elevador: 1, rampa: 1, jardim: 2.2};
const CONECTORES = ['escada', 'rampa', 'elevador'];
const CONECTORES_ACESSIVEIS = ['rampa', 'elevador'];

/* ---------------------------------------------------------------- projeção local */

export function criarMotor(campus, plantas) {
  const [[o, s], [l, n]] = campus.properties.construido;
  const lat0 = (s + n) / 2, lon0 = (o + l) / 2;
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180), ky = 110574;
  const meiaL = ((l - o) * kx) / 2 + MARGEM, meiaA = ((n - s) * ky) / 2 + MARGEM;
  const W = Math.ceil((2 * meiaL) / CELULA), H = Math.ceil((2 * meiaA) / CELULA);
  const paraM = ([lon, lat]) => [(lon - lon0) * kx, (lat - lat0) * ky];
  const deM = ([x, y]) => [lon0 + x / kx, lat0 + y / ky];
  const paraC = ([x, y]) => [Math.round((x + meiaL) / CELULA), Math.round((meiaA - y) / CELULA)];
  const deC = (c, r) => [c * CELULA - meiaL, meiaA - r * CELULA];
  const grades = new Map();

  /* ---------- desenho da grade ---------- */

  function desenhar(chave, pintar) {
    if (grades.has(chave)) return grades.get(chave);
    const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(W, H)
      : Object.assign(document.createElement('canvas'), {width: W, height: H});
    const ctx = canvas.getContext('2d', {willReadFrequently: true});
    const px = (p) => {
      const [x, y] = paraM(p);
      return [(x + meiaL) / CELULA, (meiaA - y) / CELULA];
    };
    const cor = (v) => `rgb(${v},0,0)`;
    const poligono = (geom, v) => {
      const aneis = geom.type === 'Polygon' ? geom.coordinates : geom.coordinates.flat();
      ctx.beginPath();
      for (const anel of aneis) anel.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](...px(p)));
      ctx.fillStyle = cor(v);
      ctx.fill('evenodd');
    };
    const linha = (coords, larguraM, v) => {
      ctx.beginPath();
      coords.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](...px(p)));
      ctx.strokeStyle = cor(v);
      ctx.lineWidth = larguraM / CELULA;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.stroke();
    };
    pintar({ctx, poligono, linha, cor, W, H});
    const dados = ctx.getImageData(0, 0, W, H).data;
    const custo = new Float32Array(W * H);
    const classe = new Uint8Array(W * H);
    for (let i = 0; i < W * H; i++) { classe[i] = dados[i * 4]; custo[i] = CUSTO[dados[i * 4]]; }
    const grade = {custo, classe};
    grades.set(chave, grade);
    return grade;
  }

  // Andar 0: o campus inteiro, com os térreos das plantas encaixados nos prédios.
  function gradeTerreo(acessivel) {
    return desenhar(`0:${acessivel ? 'a' : ''}`, ({ctx, poligono, linha, cor}) => {
      ctx.fillStyle = cor(0);
      ctx.fillRect(0, 0, W, H);
      for (const f of campus.features) {
        const t = f.properties.tipo;
        if (t === 'estacionamento' || t === 'praca' || t === 'quadra') poligono(f.geometry, 50);
      }
      for (const f of campus.features) {
        const t = f.properties.tipo;
        if (t === 'via') linha(f.geometry.coordinates, 7, 100);
        if (t === 'caminho') linha(f.geometry.coordinates, 2.5, 150);
      }
      for (const f of campus.features) {
        if (f.properties.tipo === 'predio' || f.properties.tipo === 'piscina') poligono(f.geometry, 255);
      }
      for (const p of plantas.values()) pintarAndar(p, 0, poligono, acessivel);
    });
  }

  // Andar de cima: só aquele prédio; o resto é vazio.
  function gradeAndar(p, andar, acessivel) {
    return desenhar(`${p.id}:${andar}:${acessivel ? 'a' : ''}`, ({ctx, poligono, cor}) => {
      ctx.fillStyle = cor(255);
      ctx.fillRect(0, 0, W, H);
      pintarAndar(p, andar, poligono, acessivel);
    });
  }

  function pintarAndar(p, andar, poligono, acessivel) {
    const doAndar = p.doc.features.filter((f) => f.properties.andar === andar);
    // Primeiro bloqueia a planta inteira (salas, paredes), depois abre o que é andável.
    for (const f of doAndar) if (f.properties.tipo === 'ambiente') poligono(f.geometry, 255);
    for (const f of doAndar) {
      const pr = f.properties;
      if (pr.tipo === 'porta') poligono(f.geometry, 200);
      if (pr.tipo !== 'ambiente' || !(pr.categoria in ANDAVEL)) continue;
      if (acessivel && pr.categoria === 'escada') continue;
      poligono(f.geometry, ANDAVEL[pr.categoria] > 1 ? 50 : 200);
    }
  }

  /* ---------- busca de caminho ---------- */

  function maisPerto(grade, [c, r], raioM = 40) {
    const lim = Math.ceil(raioM / CELULA);
    const ok = (cc, rr) => cc >= 0 && rr >= 0 && cc < W && rr < H && grade.custo[rr * W + cc] < Infinity;
    if (ok(c, r)) return [c, r];
    for (let d = 1; d <= lim; d++) {
      let melhor = null, md = Infinity;
      for (let i = -d; i <= d; i++) {
        for (const [cc, rr] of [[c + i, r - d], [c + i, r + d], [c - d, r + i], [c + d, r + i]]) {
          if (ok(cc, rr)) { const dd = i * i; if (dd < md) { md = dd; melhor = [cc, rr]; } }
        }
      }
      if (melhor) return melhor;
    }
    return null;
  }

  // A* em 8 direções; `alvo` é uma máscara de células de chegada.
  function astar(grade, inicios, alvo, centros) {
    const N = W * H, g = new Float32Array(N).fill(Infinity), de = new Int32Array(N).fill(-1);
    const fechado = new Uint8Array(N);
    const heap = [], prio = [];
    const h = (i) => {
      if (!centros.length) return 0;
      const c = i % W, r = (i / W) | 0;
      let m = Infinity;
      for (const [cc, rr] of centros) m = Math.min(m, Math.hypot(c - cc, r - rr));
      return m * CELULA * 0.85;
    };
    const push = (i, p) => {
      heap.push(i); prio.push(p);
      let k = heap.length - 1;
      while (k > 0) {
        const pai = (k - 1) >> 1;
        if (prio[pai] <= prio[k]) break;
        [heap[pai], heap[k]] = [heap[k], heap[pai]]; [prio[pai], prio[k]] = [prio[k], prio[pai]];
        k = pai;
      }
    };
    const pop = () => {
      const topo = heap[0], ult = heap.pop(), up = prio.pop();
      if (heap.length) {
        heap[0] = ult; prio[0] = up;
        let k = 0;
        for (;;) {
          const a = 2 * k + 1, b = a + 1;
          let m = k;
          if (a < heap.length && prio[a] < prio[m]) m = a;
          if (b < heap.length && prio[b] < prio[m]) m = b;
          if (m === k) break;
          [heap[m], heap[k]] = [heap[k], heap[m]]; [prio[m], prio[k]] = [prio[k], prio[m]];
          k = m;
        }
      }
      return topo;
    };
    // Vários pontos de partida (todas as saídas de uma sala) começam juntos.
    for (const [c0, r0] of inicios) {
      const s0 = r0 * W + c0;
      g[s0] = 0;
      push(s0, h(s0));
    }
    const passos = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, Math.SQRT2], [1, -1, Math.SQRT2], [-1, 1, Math.SQRT2], [-1, -1, Math.SQRT2]];
    while (heap.length) {
      const i = pop();
      if (fechado[i]) continue;
      fechado[i] = 1;
      if (alvo[i]) {
        const cam = [];
        for (let k = i; k >= 0; k = de[k]) cam.push([k % W, (k / W) | 0]);
        return {celulas: cam.reverse(), custo: g[i]};
      }
      const c = i % W, r = (i / W) | 0;
      for (const [dc, dr, dist] of passos) {
        const cc = c + dc, rr = r + dr;
        if (cc < 0 || rr < 0 || cc >= W || rr >= H) continue;
        const j = rr * W + cc;
        if (fechado[j] || grade.custo[j] === Infinity) continue;
        // Diagonal não corta quina de parede.
        if (dc && dr && (grade.custo[r * W + cc] === Infinity || grade.custo[rr * W + c] === Infinity)) continue;
        const ng = g[i] + dist * CELULA * (grade.custo[i] + grade.custo[j]) / 2;
        if (ng < g[j]) { g[j] = ng; de[j] = i; push(j, ng + h(j)); }
      }
    }
    return null;
  }

  function mascara(grade, geoms, dilatarM = 0) {
    const m = new Uint8Array(W * H);
    const canvas = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(W, H)
      : Object.assign(document.createElement('canvas'), {width: W, height: H});
    const ctx = canvas.getContext('2d', {willReadFrequently: true});
    const px = (p) => { const [x, y] = paraM(p); return [(x + meiaL) / CELULA, (meiaA - y) / CELULA]; };
    ctx.fillStyle = '#fff'; ctx.strokeStyle = '#fff';
    ctx.lineWidth = Math.max(1, (2 * dilatarM) / CELULA); ctx.lineJoin = 'round';
    for (const g of geoms) {
      const aneis = g.type === 'Polygon' ? g.coordinates : g.type === 'Point' ? null : g.coordinates.flat();
      if (!aneis) { const [x, y] = px(g.coordinates); ctx.beginPath(); ctx.arc(x, y, Math.max(1.5, dilatarM / CELULA), 0, 7); ctx.fill(); continue; }
      ctx.beginPath();
      for (const anel of aneis.slice(0, 1)) anel.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](...px(p)));
      ctx.closePath();
      ctx.fill();
      if (dilatarM) ctx.stroke();
    }
    const d = ctx.getImageData(0, 0, W, H).data;
    let n = 0;
    for (let i = 0; i < W * H; i++) if (d[i * 4 + 3] > 100 && grade.custo[i] < Infinity) { m[i] = 1; n++; }
    return n ? m : null;
  }

  /* ---------- pontas da rota ---------- */

  // Resolve origem/destino: {tipo:'ponto', lngLat, nome} | {tipo:'sala', predio, id} | {tipo:'predio', feicao}
  function ponta(x) {
    if (x.tipo === 'sala') {
      const p = plantas.get(x.predio);
      const f = p.doc.features.find((k) => k.properties.tipo === 'ambiente' && k.properties.id === x.id);
      const r = typeof f.properties.rotulo === 'string' ? JSON.parse(f.properties.rotulo) : f.properties.rotulo;
      return {andar: f.properties.andar, predio: p, geom: f.geometry, ponto: r, nome: f.properties.nome,
        andavel: f.properties.categoria in ANDAVEL};
    }
    if (x.tipo === 'predio') {
      const p = x.feicao.properties.predio && plantas.get(x.feicao.properties.predio);
      const anel = x.feicao.geometry.coordinates[0];
      const xs = anel.map((q) => q[0]), ys = anel.map((q) => q[1]);
      return {andar: 0, predio: null, plantaDoPredio: p, geom: x.feicao.geometry, ponto: [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2],
        nome: p ? p.nome : x.feicao.properties.nome, contorno: true};
    }
    const dentro = [...plantas.values()].find((p) => dentroDe(x.lngLat, p.predio.geometry.coordinates[0]));
    return {andar: 0, predio: dentro || null, geom: {type: 'Point', coordinates: x.lngLat}, ponto: x.lngLat, nome: x.nome || 'Ponto escolhido'};
  }

  function conectores(p, andar, acessivel) {
    const tipos = acessivel ? CONECTORES_ACESSIVEIS : CONECTORES;
    const amb = (a) => p.doc.features.filter((f) => f.properties.tipo === 'ambiente' && f.properties.andar === a && tipos.includes(f.properties.categoria));
    const centro = (f) => (typeof f.properties.rotulo === 'string' ? JSON.parse(f.properties.rotulo) : f.properties.rotulo);
    const pares = [];
    for (const b of amb(0)) {
      const cand = amb(andar).filter((c) => c.properties.categoria === b.properties.categoria)
        .map((c) => ({c, d: dist(paraM(centro(b)), paraM(centro(c)))})).sort((u, v) => u.d - v.d)[0];
      if (cand && cand.d < (b.properties.categoria === 'rampa' ? 25 : 8)) pares.push({baixo: b, cima: cand.c, nome: b.properties.nome, categoria: b.properties.categoria});
    }
    return pares;
  }

  /* ---------- montagem da rota ---------- */

  function trecho(grade, de, para, andar, predio) {
    // Saindo de uma sala: parte das células andáveis coladas nela (as portas), não do
    // ponto livre mais próximo, que pode estar do lado de fora da fachada.
    let inicios = [];
    if (de.geom && de.geom.type !== 'Point' && !de.contorno) {
      const m = mascara(grade, [de.geom], de.andavel ? 0 : 1.6);
      if (m) for (let i = 0; i < m.length; i++) if (m[i]) inicios.push([i % W, (i / W) | 0]);
    }
    if (!inicios.length) {
      const ini = maisPerto(grade, paraC(paraM(de.ponto)));
      if (!ini) return {erro: `Não achei caminho a partir de ${de.nome}.`};
      inicios = [ini];
    }
    let alvo, centros;
    if (para.alvoMascara) { alvo = para.alvoMascara; centros = para.centros || []; }
    else if (para.andavel) { alvo = mascara(grade, [para.geom]); centros = [paraC(paraM(para.ponto))]; }
    else if (para.contorno) { alvo = mascara(grade, [para.geom], 4); centros = [paraC(paraM(para.ponto))]; }
    else { alvo = mascara(grade, [para.geom], 1.6); centros = [paraC(paraM(para.ponto))]; }
    if (!alvo) {
      const fim = maisPerto(grade, paraC(paraM(para.ponto)), 25);
      if (!fim) return {erro: `Não achei como chegar em ${para.nome}.`};
      alvo = new Uint8Array(W * H); alvo[fim[1] * W + fim[0]] = 1; centros = [fim];
    }
    const r = astar(grade, inicios, alvo, centros);
    if (!r) return {erro: `Não há caminho conhecido até ${para.nome}.`};
    const pts = simplificar(r.celulas.map(([c, rr]) => deC(c, rr)), 0.7);
    return {andar, predio, pontosM: pts, classes: pts.map((q) => grade.classe[(paraC(q)[1]) * W + paraC(q)[0]] || 0), custo: r.custo};
  }

  function rota(origem, destino, {acessivel = false} = {}) {
    const a = ponta(origem), b = ponta(destino);
    const pernas = [];
    const terreo = gradeTerreo(acessivel);
    const subir = (p, andar) => {
      const pares = conectores(p, andar, acessivel);
      if (!pares.length) return null;
      return pares;
    };
    let atual = a;
    // 1) Descer do andar da origem, se for o caso.
    if (a.andar > 0) {
      const pares = subir(a.predio, a.andar);
      if (!pares) return {erro: acessivel ? 'Este andar não tem rampa nem elevador na planta.' : 'Sem escada na planta.'};
      const g = gradeAndar(a.predio, a.andar, acessivel);
      const mesmo = b.predio === a.predio && b.andar === a.andar;
      if (mesmo) return montar([trecho(g, a, b, a.andar, a.predio)], a, b);
      const t = trecho(g, a, {alvoMascara: mascara(g, pares.map((x) => x.cima.geometry)), centros: [], nome: 'escada'}, a.andar, a.predio);
      if (t.erro) return t;
      pernas.push(t);
      const fim = t.pontosM.at(-1);
      const par = pares.map((x) => ({x, d: dist(fim, paraM(centroDe(x.cima)))})).sort((u, v) => u.d - v.d)[0].x;
      pernas.push({troca: {de: a.andar, para: 0, via: par}});
      atual = {ponto: centroDe(par.baixo), nome: par.nome, andar: 0, predio: a.predio};
    }
    // 2) No térreo, até o destino ou até a escada do prédio do destino.
    if (b.andar > 0) {
      const pares = subir(b.predio, b.andar);
      if (!pares) return {erro: acessivel ? 'O andar do destino não tem rampa nem elevador na planta.' : 'Sem escada na planta.'};
      const t = trecho(terreo, atual, {alvoMascara: mascara(terreo, pares.map((x) => x.baixo.geometry)), centros: pares.map((x) => paraC(paraM(centroDe(x.baixo)))), nome: 'escada'}, 0, b.predio);
      if (t.erro) return t;
      pernas.push(t);
      const fim = t.pontosM.at(-1);
      const par = pares.map((x) => ({x, d: dist(fim, paraM(centroDe(x.baixo)))})).sort((u, v) => u.d - v.d)[0].x;
      pernas.push({troca: {de: 0, para: b.andar, via: par}});
      const g = gradeAndar(b.predio, b.andar, acessivel);
      const t2 = trecho(g, {ponto: centroDe(par.cima), nome: par.nome}, b, b.andar, b.predio);
      if (t2.erro) return t2;
      pernas.push(t2);
    } else {
      const t = trecho(terreo, atual, b, 0, b.predio);
      if (t.erro) return t;
      pernas.push(t);
    }
    return montar(pernas, a, b);
  }

  /* ---------- instruções ---------- */

  function montar(pernas, a, b) {
    if (pernas.some((p) => p.erro)) return pernas.find((p) => p.erro);
    const passos = [];
    let metros = 0, trocas = 0;
    passos.push({icone: 'inicio', texto: a.nome === 'Sua localização' ? 'Saia de onde você está' : `Saia de ${a.nome.split(' · ')[0]}`});
    for (const p of pernas) {
      if (p.troca) {
        trocas++;
        const v = p.troca.via;
        const verbo = p.troca.para > p.troca.de ? 'Suba' : 'Desça';
        // "o Elevador", "a Plataforma Elevatória", "a Escada Central", "a Rampa".
        const artigo = /^(escada|rampa|plataforma)/i.test(v.nome) ? 'a' : 'o';
        const meio = v.categoria === 'elevador' ? `Pegue ${artigo} ${v.nome}` : `${verbo} pel${artigo} ${v.nome}`;
        const predioDaTroca = p.troca.para === 0 ? a.predio : b.predio;
        passos.push({icone: v.categoria, texto: `${meio} até o ${nomeAndar(predioDaTroca, p.troca.para)}`, andar: p.troca.para,
          predio: predioDaTroca?.id});
        continue;
      }
      metros += comprimento(p.pontosM);
      passos.push(...instrucoes(p));
    }
    // Lado da chegada: à esquerda ou à direita de quem anda.
    const ult = pernas.filter((p) => p.pontosM).at(-1);
    let lado = '';
    if (ult && ult.pontosM.length > 1 && b.ponto) {
      const [p1, p2] = ult.pontosM.slice(-2);
      const alvo = paraM(b.ponto);
      const cr = (p2[0] - p1[0]) * (alvo[1] - p2[1]) - (p2[1] - p1[1]) * (alvo[0] - p2[0]);
      if (Math.abs(cr) > 0.5 && dist(p2, alvo) > 1.5) lado = cr > 0 ? ' à esquerda' : ' à direita';
    }
    passos.push({icone: 'chegada', texto: `Chegue em ${b.nome}${lado}`});
    const segundos = metros / VELOCIDADE + trocas * TROCA_ANDAR_S;
    const linhas = pernas.filter((p) => p.pontosM).map((p) => ({
      type: 'Feature', properties: {andar: p.andar, predio: p.predio?.id || ''},
      geometry: {type: 'LineString', coordinates: p.pontosM.map(deM)},
    }));
    const entrada = passos.find((p) => p.icone === 'entrar');
    const tocados = new Set();
    for (const p of pernas) {
      if (p.predio) tocados.add(p.predio.id);
      for (const q of p.pontosM || []) { const pr = predioEm(deM(q)); if (pr) tocados.add(pr.id); }
    }
    return {predios: [...tocados], metros: Math.round(metros), minutos: Math.max(1, Math.round(segundos / 60)), passos, linhas,
      origem: a.ponto, destino: b.ponto, entrada: entrada?.texto, andarDestino: b.andar, predioDestino: b.predio?.id};
  }

  function instrucoes(p) {
    const out = [];
    const pts = p.pontosM;
    // Zona de cada trecho (dentro de qual prédio, ou fora). Trechos curtos (< 6 m) herdam a
    // zona vizinha: passar rente à fachada não vira "entre/saia".
    const zonas = [];
    for (let i = 1; i < pts.length; i++) {
      const meio = deM([(pts[i - 1][0] + pts[i][0]) / 2, (pts[i - 1][1] + pts[i][1]) / 2]);
      const pr = p.andar > 0 ? p.predio : (p.classes[i] >= 175 || p.classes[i - 1] >= 175 ? predioEm(meio) : null);
      zonas.push({pr, len: dist(pts[i - 1], pts[i])});
    }
    for (let volta = 0; volta < 2; volta++) {
      let i = 0;
      while (i < zonas.length) {
        let j = i, soma = 0;
        while (j < zonas.length && zonas[j].pr === zonas[i].pr) { soma += zonas[j].len; j++; }
        if (soma < 6 && (i > 0 || j < zonas.length)) {
          const viz = i > 0 ? zonas[i - 1].pr : zonas[j]?.pr;
          for (let k = i; k < j; k++) zonas[k].pr = viz;
        }
        i = j;
      }
    }
    let acumulado = 0;
    const flush = (texto, icone) => {
      if (out.length && acumulado >= 3 && !out.at(-1).metros) out.at(-1).metros = Math.round(acumulado);
      out.push({icone, texto});
      acumulado = 0;
    };
    for (let i = 1; i < pts.length; i++) {
      const z = zonas[i - 1].pr, antes = i > 1 ? zonas[i - 2].pr : z;
      if (p.andar === 0 && z !== antes) {
        if (z) {
          const amb = ambienteEm(z, 0, deM(pts[Math.min(i, pts.length - 1)]));
          flush(`Entre na ${z.nome}${amb && amb !== 'Circulação' ? ` pelo ${amb}` : ''}`, 'entrar');
        } else flush(`Saia da ${antes.nome}`, 'sair');
      }
      acumulado += zonas[i - 1].len;
      if (i < pts.length - 1) {
        const d1 = [pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]];
        const d2 = [pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]];
        const ang = Math.atan2(d1[0] * d2[1] - d1[1] * d2[0], d1[0] * d2[0] + d1[1] * d2[1]) * 180 / Math.PI;
        if (Math.abs(ang) > 50 && zonas[i - 1].len > 4 && dist(pts[i], pts[i + 1]) > 4) {
          const onde = z ? ambienteEm(z, p.andar, deM(pts[i])) : null;
          flush(`Vire à ${ang > 0 ? 'esquerda' : 'direita'}${onde && !/circula/i.test(onde) ? ` no ${onde}` : ''}`, ang > 0 ? 'esquerda' : 'direita');
        }
      }
    }
    if (acumulado >= 3) {
      if (out.length && !out.at(-1).metros) out.at(-1).metros = Math.round(acumulado);
      else out.push({icone: 'reto', texto: 'Siga em frente', metros: Math.round(acumulado)});
    }
    return out;
  }

  function predioEm(lngLat) {
    return [...plantas.values()].find((p) => dentroDe(lngLat, p.predio.geometry.coordinates[0])) || null;
  }

  function ambienteEm(p, andar, lngLat) {
    if (!p) return null;
    const f = p.doc.features.find((k) => k.properties.tipo === 'ambiente' && k.properties.andar === andar
      && k.properties.nomeado && dentroDe(lngLat, k.geometry.coordinates[0]));
    return f ? f.properties.nome : null;
  }

  function nomeAndar(p, andar) {
    return (p?.andares || []).find((a) => a.nivel === andar)?.nome || `andar ${andar}`;
  }

  const centroDe = (f) => (typeof f.properties.rotulo === 'string' ? JSON.parse(f.properties.rotulo) : f.properties.rotulo);

  function dentroDoCampus(lngLat) {
    const [x, y] = paraM(lngLat);
    return Math.abs(x) < meiaL && Math.abs(y) < meiaA;
  }

  return {rota, dentroDoCampus, predioEm};
}

/* ---------------------------------------------------------------- utilidades */

function dist(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1]); }

function comprimento(pts) {
  let m = 0;
  for (let i = 1; i < pts.length; i++) m += dist(pts[i - 1], pts[i]);
  return m;
}

export function dentroDe([x, y], anel) {
  let d = false;
  for (let i = 0, j = anel.length - 1; i < anel.length; j = i++) {
    const [xi, yi] = anel[i], [xj, yj] = anel[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) d = !d;
  }
  return d;
}

// Ramer–Douglas–Peucker: tira o serrilhado da grade sem cortar canto de parede (tolerância baixa).
function simplificar(pts, tol) {
  if (pts.length < 3) return pts;
  const manter = new Uint8Array(pts.length);
  manter[0] = manter[pts.length - 1] = 1;
  const pilha = [[0, pts.length - 1]];
  while (pilha.length) {
    const [i, j] = pilha.pop();
    const [ax, ay] = pts[i], [bx, by] = pts[j];
    const L = Math.hypot(bx - ax, by - ay) || 1;
    let m = -1, k = -1;
    for (let t = i + 1; t < j; t++) {
      const d = Math.abs((bx - ax) * (ay - pts[t][1]) - (ax - pts[t][0]) * (by - ay)) / L;
      if (d > m) { m = d; k = t; }
    }
    if (m > tol) { manter[k] = 1; pilha.push([i, k], [k, j]); }
  }
  return pts.filter((_, i) => manter[i]);
}
