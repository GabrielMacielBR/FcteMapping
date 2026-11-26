/* Prato do RU visto de cima, desenhado em SVG a partir do cardápio (modelo: assets/tela-ru.png).

   O prato é dividido em fatias, uma por grupo (salada, proteína, feijão, arroz, legume,
   guarnição; no café: pão, complemento, fruta), e a comida enche a fatia: grãos de arroz,
   caroços de feijão, folhas e tomate, pedaços de frango grelhado. O desenho sai do nome do item
   ("feijão preto", "frango grelhado"...), com um sorteio fixo pelo nome: o mesmo prato sai sempre
   igual. Acompanhamentos (refresco, sobremesa, molho) ficam em potinhos na borda.
   Nada vem de fora (CSP): só formas e cores. Funções puras, testadas no Node (tests/test_ru.py). */

export interface Item {categoria: string; nome: string; tags?: string[]; fontes?: number[]; rotulo?: string}

/* ---------- utilidades ---------- */

export function semAcento(texto: string): string {
  return texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

export function esc(texto: string): string {
  return String(texto).replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]!));
}

// Sorteio com semente (mulberry32): o mesmo nome desenha sempre o mesmo prato.
export function sorteio(texto: string): () => number {
  let h = 2166136261;
  for (const c of texto) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const n = (v: number) => Math.round(v * 10) / 10;

// Monte irregular (arroz, feijão, purê): círculo com a borda ondulada.
function monte(rnd: () => number, r: number, cor: string, borda: string): string {
  const pontos = 14;
  const raios = Array.from({length: pontos}, () => r * (0.86 + rnd() * 0.16));
  let d = '';
  for (let i = 0; i <= pontos; i++) {
    const a = (i % pontos) / pontos * Math.PI * 2, ra = raios[i % pontos];
    const x = n(Math.cos(a) * ra), y = n(Math.sin(a) * ra);
    if (i === 0) d += `M${x} ${y}`;
    else {
      const am = (i - 0.5) / pontos * Math.PI * 2, rm = (ra + raios[i - 1]) / 2 * 1.04;
      d += `Q${n(Math.cos(am) * rm)} ${n(Math.sin(am) * rm)} ${x} ${y}`;
    }
  }
  return `<path d="${d}Z" fill="${cor}" stroke="${borda}" stroke-width="1.5"/>`;
}

// Pontos espalhados num disco (grãos, folhas, pedaços).
function espalhar(rnd: () => number, quantos: number, raio: number, f: (x: number, y: number, giro: number, i: number) => string): string {
  let s = '';
  for (let i = 0; i < quantos; i++) {
    const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * raio;
    s += f(n(Math.cos(a) * d), n(Math.sin(a) * d), Math.round(rnd() * 180), i);
  }
  return s;
}

export const tem = (nome: string, re: RegExp) => re.test(semAcento(nome));

/* ---------- cada comida (desenhada num disco de raio 50, centro 0,0) ---------- */

function arroz(nome: string, rnd: () => number): string {
  const integral = tem(nome, /integral|parboil/);
  const [base, borda, grao] = integral ? ['#d8c29a', '#bfa575', '#e7d6b4'] : ['#f4efe2', '#ddd3bc', '#fffdf7'];
  return monte(rnd, 46, base, borda)
    + espalhar(rnd, 46, 38, (x, y, g) => `<ellipse cx="${x}" cy="${y}" rx="3.6" ry="1.5" transform="rotate(${g} ${x} ${y})" fill="${grao}" stroke="${borda}" stroke-width=".5"/>`);
}

function feijao(nome: string, rnd: () => number): string {
  const preto = tem(nome, /preto|feijoada/);
  const [caldo, grao] = preto ? ['#2d1f1d', '#1b1212'] : ['#6b3f2a', '#4b2a1c'];
  return monte(rnd, 44, caldo, '#00000033')
    + espalhar(rnd, 30, 34, (x, y, g) => `<ellipse cx="${x}" cy="${y}" rx="5" ry="3.3" transform="rotate(${g} ${x} ${y})" fill="${grao}"/>`
      + `<circle cx="${n(x - 1.4)}" cy="${n(y - 1)}" r=".9" fill="#ffffff55"/>`)
    + (tem(nome, /feijoada|linguica|bacon/) ? espalhar(rnd, 5, 26, (x, y) => `<circle cx="${x}" cy="${y}" r="5" fill="#a0523a"/>`) : '');
}

function grelhado(rnd: () => number, cor: string, marca: string, pedacos: number): string {
  let s = '';
  for (let i = 0; i < pedacos; i++) {
    const a = (i / pedacos) * Math.PI * 2 + rnd(), d = pedacos > 1 ? 18 : 0;
    const x = n(Math.cos(a) * d), y = n(Math.sin(a) * d), g = Math.round(rnd() * 60 - 30);
    const w = pedacos > 1 ? 54 : 72, h = pedacos > 1 ? 36 : 52;
    s += `<g transform="translate(${x} ${y}) rotate(${g})"><rect x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}" rx="${h / 2.4}" fill="${cor}" stroke="#00000022"/>`
      + [-1, 0, 1].map((k) => `<path d="M${-w / 2 + 8} ${k * 9 - 4}l${w - 16} 8" fill="none" stroke="${marca}" stroke-width="3" stroke-linecap="round" opacity=".7"/>`).join('')
      + '</g>';
  }
  return s;
}

function principal(nome: string, rnd: () => number): string {
  if (tem(nome, /\bovo|omelete|fritada/)) {
    return monte(rnd, 44, '#fbfaf5', '#e6e1d3') + '<circle cx="4" cy="-3" r="15" fill="#f5b51b"/><circle cx="-1" cy="-8" r="4" fill="#ffffff88"/>';
  }
  if (tem(nome, /peixe|tilapia|merluza|pescada|file de|atum|sardinha/)) {
    return '<path d="M-44 0C-30-26 26-28 40-4c-12 20-62 30-84 4z" fill="#f1d9b0" stroke="#d6b483" stroke-width="1.5"/>'
      + [-24, -10, 4, 18].map((x) => `<path d="M${x} -16q6 14 0 30" stroke="#d6b483" stroke-width="2" fill="none"/>`).join('')
      + '<circle cx="-6" cy="-4" r="3" fill="#7aa95c"/><circle cx="10" cy="4" r="2.5" fill="#7aa95c"/>';
  }
  if (tem(nome, /strogonoff|estrogonofe|molho|ensopad|cozid|picadinho|guisad|escondidinho|fricasse|xinxim|moqueca/)) {
    const molho = tem(nome, /strogonoff|estrogonofe|fricasse/) ? '#d9a066' : tem(nome, /moqueca|xinxim/) ? '#e08a3c' : '#9b4f2e';
    return monte(rnd, 46, molho, '#00000022')
      + espalhar(rnd, 11, 30, (x, y, g) => `<rect x="${n(x - 6)}" y="${n(y - 5)}" width="12" height="10" rx="3" transform="rotate(${g} ${x} ${y})" fill="${tem(nome, /frango|fricasse|xinxim/) ? '#e9c58a' : '#7a3c22'}"/>`)
      + (tem(nome, /strogonoff|estrogonofe/) ? espalhar(rnd, 6, 30, (x, y) => `<circle cx="${x}" cy="${y}" r="3" fill="#f3e1c5"/>`) : '');
  }
  if (tem(nome, /almondega|bolinho|kafta|hamburguer/)) {
    return monte(rnd, 44, '#b5462e', '#00000022')
      + [[-14, -12], [14, -10], [-10, 14], [16, 14], [0, 0]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="12" fill="#6e3a24"/><circle cx="${x - 3}" cy="${y - 4}" r="3" fill="#ffffff33"/>`).join('');
  }
  if (tem(nome, /frango|galinha|sobrecoxa|coxa|peito|chester|peru/)) {
    if (tem(nome, /coxa|sobrecoxa|assad/)) {
      return [[-14, -6, -20], [16, 8, 30]].map(([x, y, g]) => `<g transform="translate(${x} ${y}) rotate(${g})"><ellipse rx="22" ry="16" fill="#cf8a3e"/><ellipse cx="-4" cy="-4" rx="10" ry="6" fill="#e3a95c"/><rect x="18" y="-4" width="16" height="8" rx="4" fill="#f3e6cf"/></g>`).join('');
    }
    return grelhado(rnd, '#dca35a', '#9b5f24', tem(nome, /isca|tiras|cubos|parmegiana/) ? 3 : 2);
  }
  if (tem(nome, /linguica|salsicha/)) {
    return [-18, 0, 18].map((y) => `<rect x="-36" y="${y - 7}" width="72" height="14" rx="7" fill="#a1462f" transform="rotate(${Math.round(rnd() * 20 - 10)})"/>`).join('');
  }
  if (tem(nome, /suin|porco|lombo|bisteca|pernil|costela/)) return grelhado(rnd, '#c98b62', '#7c4a2c', 2);
  if (tem(nome, /carne|bife|bovin|alcatra|patinho|acem|maminha|cupim|fraldinha|carne de sol|churrasco/)) return grelhado(rnd, '#8c4a2c', '#4e2414', 1);
  return grelhado(rnd, '#a8643c', '#5d3219', 2);
}

function vegetariano(nome: string, rnd: () => number): string {
  if (tem(nome, /grao de bico|homus|falafel/)) return monte(rnd, 44, '#e8c98e', '#c9a568') + espalhar(rnd, 26, 34, (x, y) => `<circle cx="${x}" cy="${y}" r="5" fill="#d9b06b" stroke="#b78e4e" stroke-width=".6"/>`);
  if (tem(nome, /lentilha/)) return monte(rnd, 44, '#8b5a3c', '#00000022') + espalhar(rnd, 60, 36, (x, y) => `<circle cx="${x}" cy="${y}" r="2.3" fill="#6b4029"/>`);
  if (tem(nome, /tofu/)) return espalhar(rnd, 9, 26, (x, y, g) => `<rect x="${n(x - 9)}" y="${n(y - 9)}" width="18" height="18" rx="3" transform="rotate(${g} ${x} ${y})" fill="#f4ecd6" stroke="#d9cba6"/>`);
  if (tem(nome, /ovo|omelete|fritada/)) return principal(nome, rnd);
  if (tem(nome, /soja|pts|proteina|kibe|quibe|hamburguer/)) {
    return monte(rnd, 44, '#a86d3f', '#00000022') + espalhar(rnd, 22, 34, (x, y, g) => `<rect x="${n(x - 5)}" y="${n(y - 4)}" width="10" height="8" rx="3" transform="rotate(${g} ${x} ${y})" fill="#c48a52"/>`)
      + espalhar(rnd, 8, 32, (x, y) => `<circle cx="${x}" cy="${y}" r="2.5" fill="#5c9e3f"/>`);
  }
  return legumes(rnd);
}

function legumes(rnd: () => number): string {
  const cores = ['#e8862f', '#6aa84f', '#f2c94c', '#c0392b', '#8bc34a'];
  return monte(rnd, 44, '#f3e9d2', '#e0d2b0') + espalhar(rnd, 26, 34, (x, y, g, i) => `<rect x="${n(x - 5)}" y="${n(y - 5)}" width="10" height="10" rx="2.5" transform="rotate(${g} ${x} ${y})" fill="${cores[i % cores.length]}"/>`);
}

function guarnicao(nome: string, rnd: () => number): string {
  if (tem(nome, /macarra|espaguete|talharim|penne|parafuso|lasanha|nhoque/)) {
    let s = monte(rnd, 44, '#f0cf73', '#d9b04c');
    for (let i = 0; i < 9; i++) {
      const y = -30 + i * 7.5, a = rnd() * 10;
      s += `<path d="M-34 ${n(y)}c10 ${n(-8 - a)} 20 ${n(8 + a)} 34 0s24 ${n(-8 - a)} 34 0" stroke="#f9e19b" stroke-width="4" fill="none" stroke-linecap="round"/>`;
    }
    return s + (tem(nome, /molho|bolonhesa|sugo/) ? espalhar(rnd, 8, 26, (x, y) => `<circle cx="${x}" cy="${y}" r="7" fill="#c0392b" opacity=".85"/>`) : '');
  }
  if (tem(nome, /farofa|cuscuz/)) return monte(rnd, 44, '#dcb878', '#c49a52') + espalhar(rnd, 90, 38, (x, y, _g, i) => `<circle cx="${x}" cy="${y}" r="1.6" fill="${i % 3 ? '#b88b45' : '#f2dca8'}"/>`);
  if (tem(nome, /pure|creme|escondidinho|quibebe/)) {
    const cor = tem(nome, /abobora|quibebe|cenoura/) ? '#f0a742' : tem(nome, /mandioca|aipim|macaxeira/) ? '#f5ecc8' : '#f4dc8e';
    return monte(rnd, 44, cor, '#00000018') + '<path d="M-26 0a26 26 0 0 1 52 0a18 18 0 0 1-36 0a10 10 0 0 1 20 0" stroke="#ffffff88" stroke-width="3" fill="none"/>';
  }
  if (tem(nome, /batata|fritas|chips|mandioca|aipim|macaxeira|polenta/)) {
    const cor = tem(nome, /doce/) ? '#e8954a' : tem(nome, /polenta/) ? '#f2c94c' : '#f3d27a';
    return espalhar(rnd, 13, 30, (x, y, g) => `<rect x="${n(x - 13)}" y="${n(y - 5)}" width="26" height="10" rx="4" transform="rotate(${g} ${x} ${y})" fill="${cor}" stroke="#c9963e" stroke-width=".8"/>`);
  }
  if (tem(nome, /couve|espinafre|brocolis|vagem|acelga/)) {
    return monte(rnd, 44, '#3f7f35', '#2d5e26') + espalhar(rnd, 26, 34, (x, y, g) => `<path d="M${x} ${y}q6 -6 12 0" transform="rotate(${g} ${x} ${y})" stroke="#79b85a" stroke-width="3" fill="none" stroke-linecap="round"/>`);
  }
  if (tem(nome, /milho/)) return monte(rnd, 44, '#f6e7a8', '#e2cc76') + espalhar(rnd, 50, 36, (x, y) => `<circle cx="${x}" cy="${y}" r="3.4" fill="#f2c230"/>`);
  return legumes(rnd);
}

function salada(nome: string, rnd: () => number): string {
  let s = espalhar(rnd, 24, 36, (x, y, g, i) => `<ellipse cx="${x}" cy="${y}" rx="15" ry="9" transform="rotate(${g} ${x} ${y})" fill="${['#78b856', '#5a9c42', '#9ccc65'][i % 3]}" stroke="#3f7a2f" stroke-width=".6"/>`);
  if (tem(nome, /repolho roxo/)) s += espalhar(rnd, 14, 30, (x, y, g) => `<path d="M${x} ${y}l10 3" transform="rotate(${g} ${x} ${y})" fill="none" stroke="#7b3f8c" stroke-width="3" stroke-linecap="round"/>`);
  if (tem(nome, /cenoura|mista|variada/) || !tem(nome, /alface|folha|rucula|agriao|acelga/)) s += espalhar(rnd, 14, 30, (x, y, g) => `<path d="M${x} ${y}l9 2" transform="rotate(${g} ${x} ${y})" fill="none" stroke="#f08a24" stroke-width="2.6" stroke-linecap="round"/>`);
  if (tem(nome, /pepino/)) s += espalhar(rnd, 4, 24, (x, y) => `<circle cx="${x}" cy="${y}" r="7" fill="#d4e8b0" stroke="#4f8a3a" stroke-width="2"/>`);
  if (tem(nome, /beterraba/)) s += espalhar(rnd, 8, 26, (x, y, g) => `<rect x="${x}" y="${y}" width="7" height="7" rx="1.5" transform="rotate(${g} ${x} ${y})" fill="#8e1f3f"/>`);
  if (tem(nome, /tomate|mista|variada|vinagrete/) || !tem(nome, /pepino|beterraba|cenoura|repolho/)) {
    s += espalhar(rnd, 4, 24, (x, y) => `<circle cx="${x}" cy="${y}" r="8" fill="#e5463b" stroke="#b5302a" stroke-width="1"/><circle cx="${x}" cy="${y}" r="3.5" fill="#f6b7a8"/>`);
  }
  return s;
}

const SUCOS: [RegExp, string][] = [
  [/cafe com leite|pingado/, '#b98a5f'], [/cafe/, '#4a2c1d'], [/achocolatado|chocolate/, '#6b3e26'], [/\bleite\b/, '#f5efe4'],
  [/\bcha\b|mate/, '#c58a3a'], [/uva|acai/, '#5c2550'], [/laranja|tangerina/, '#f5a623'], [/maracuja|abacaxi|manga/, '#f2c94c'],
  [/limao/, '#bcd96a'], [/acerola|morango|melancia|frutas vermelhas|hibisco/, '#d93a45'], [/goiaba|pitanga/, '#ef7f78'],
  [/caju|caja|seriguela/, '#f4b55a'], [/agua/, '#cfe8f5'],
];

function bebida(nome: string): string {
  const cor = SUCOS.find(([re]) => tem(nome, re))?.[1] || '#f0a04b';
  return '<circle r="46" fill="#ffffff" stroke="#c9d3de" stroke-width="2"/>'
    + `<circle r="38" fill="${cor}"/><ellipse cx="-12" cy="-14" rx="12" ry="6" fill="#ffffff55" transform="rotate(-30 -12 -14)"/>`
    + '<circle r="42" fill="none" stroke="#e6ecf2" stroke-width="5"/>';
}

function pote(conteudo: string, cor = '#ffffff'): string {
  return `<circle r="48" fill="${cor}" stroke="#c9d3de" stroke-width="2"/><circle r="40" fill="#f3f6f9"/><g transform="scale(.78)">${conteudo}</g>`;
}

function fruta(nome: string, rnd: () => number): string {
  if (tem(nome, /banana/)) return '<path d="M-36 -10c14 40 58 40 72 6c-18 18-52 16-72-6z" fill="#f7d34a" stroke="#c9a224" stroke-width="2"/><path d="M-38-12l-6-6" stroke="#6d4c1d" stroke-width="4" stroke-linecap="round"/>';
  if (tem(nome, /melancia/)) return '<path d="M-40 10a40 40 0 0 0 80 0z" fill="#3e8e41"/><path d="M-35 10a35 35 0 0 0 70 0z" fill="#e94b4b"/>' + espalhar(rnd, 7, 20, (x, y) => `<ellipse cx="${x}" cy="${n(Math.abs(y) * .6 + 18)}" rx="1.6" ry="2.6" fill="#222"/>`);
  if (tem(nome, /laranja|tangerina|mexerica|ponkan/)) return '<circle r="36" fill="#f39c12"/><circle r="31" fill="#fbc04f"/>' + Array.from({length: 8}, (_, i) => `<path d="M0 0L${n(Math.cos(i * Math.PI / 4) * 30)} ${n(Math.sin(i * Math.PI / 4) * 30)}" stroke="#f6e1a5" stroke-width="2"/>`).join('');
  if (tem(nome, /mamao|papaia|melao/)) return '<path d="M-38 0a38 22 0 0 0 76 0a38 22 0 0 0-76 0z" fill="#f28c38" stroke="#5e8f3a" stroke-width="4"/>' + espalhar(rnd, 10, 10, (x, y) => `<circle cx="${x * 2}" cy="${y}" r="2.4" fill="#2d2d2d"/>`);
  if (tem(nome, /abacaxi/)) return '<rect x="-30" y="-30" width="60" height="60" rx="12" fill="#f6d55c" stroke="#d6a72c" stroke-width="2"/><path d="M-30 0h60M0-30v60" stroke="#e8bd3e" stroke-width="2"/>';
  const cor = tem(nome, /pera|goiaba|limao/) ? '#b5d66a' : tem(nome, /uva/) ? '#6b2d5c' : '#d63031';
  if (tem(nome, /uva/)) return espalhar(rnd, 14, 22, (x, y) => `<circle cx="${x}" cy="${y}" r="9" fill="${cor}" stroke="#4a1d3f"/>`);
  return `<circle r="34" fill="${cor}"/><ellipse cx="-12" cy="-12" rx="9" ry="5" fill="#ffffff55" transform="rotate(-35 -12 -12)"/><path d="M0-34l3-10" stroke="#6d4c1d" stroke-width="4" stroke-linecap="round"/><ellipse cx="10" cy="-40" rx="8" ry="4" fill="#5e9e3a"/>`;
}

function sobremesa(nome: string, rnd: () => number): string {
  if (tem(nome, /banana|maca|laranja|tangerina|mamao|melancia|melao|abacaxi|uva|goiaba|pera|fruta|mexerica/)) return pote(fruta(nome, rnd));
  if (tem(nome, /pudim|flan/)) return pote('<circle r="40" fill="#e7b25f"/><circle r="22" fill="#a65d1f"/><ellipse cx="-14" cy="-16" rx="10" ry="5" fill="#ffffff44"/>');
  if (tem(nome, /gelatina/)) return pote(espalhar(rnd, 7, 22, (x, y, g) => `<rect x="${n(x - 10)}" y="${n(y - 10)}" width="20" height="20" rx="4" transform="rotate(${g} ${x} ${y})" fill="${['#e74c3c', '#27ae60', '#f1c40f'][Math.floor(rnd() * 3)]}" opacity=".85"/>`));
  if (tem(nome, /mousse|creme|doce de leite|brigadeiro|chocolate|arroz doce|canjica/)) {
    const cor = tem(nome, /chocolate|brigadeiro/) ? '#5a3221' : tem(nome, /maracuja/) ? '#f2d16b' : tem(nome, /arroz doce|canjica/) ? '#f6efdc' : '#c88e4f';
    return pote(monte(rnd, 40, cor, '#00000018') + '<path d="M-18-4a18 18 0 0 1 36 0" stroke="#ffffff66" stroke-width="3" fill="none"/>');
  }
  if (tem(nome, /bolo|torta|cuca/)) return pote('<path d="M0 0L40-10A40 40 0 0 1 32 24z" fill="#d79b55" stroke="#a96d2e" stroke-width="2"/><path d="M0 0L40-10" stroke="#fff3df" stroke-width="5"/>');
  if (tem(nome, /pacoca|cocada|pe de moleque|rapadura|doce/)) return pote('<rect x="-26" y="-20" width="52" height="40" rx="6" fill="#d8a86a" stroke="#b07f42" stroke-width="2"/>' + espalhar(rnd, 20, 18, (x, y) => `<circle cx="${x}" cy="${y}" r="1.5" fill="#a77434"/>`));
  return pote(monte(rnd, 38, '#e9c98a', '#00000018'));
}

function pao(nome: string, rnd: () => number): string {
  if (tem(nome, /cuscuz/)) return monte(rnd, 46, '#f3c94b', '#d8a72a') + espalhar(rnd, 60, 36, (x, y) => `<circle cx="${x}" cy="${y}" r="1.5" fill="#e0b134"/>`);
  if (tem(nome, /tapioca|crepioca/)) return '<path d="M-44 0a44 44 0 0 1 88 0z" fill="#fbf8ef" stroke="#e5ddc8" stroke-width="2"/><path d="M-40 0h80" stroke="#e5ddc8" stroke-width="2"/>';
  if (tem(nome, /bisnaguinha/)) return [-22, 0, 22].map((x) => `<ellipse cx="${x}" cy="0" rx="12" ry="22" fill="#d99a52" stroke="#b9772e"/>`).join('');
  if (tem(nome, /forma|integral|torrada|fatia/)) return '<rect x="-36" y="-34" width="72" height="68" rx="16" fill="#e2b06c" stroke="#b9772e" stroke-width="3"/><rect x="-30" y="-28" width="60" height="56" rx="12" fill="#f5e2c0"/>' + (tem(nome, /integral/) ? espalhar(rnd, 20, 22, (x, y) => `<circle cx="${x}" cy="${y}" r="1.4" fill="#a3743c"/>`) : '');
  return '<ellipse rx="44" ry="32" fill="#d9993f" stroke="#a96d2e" stroke-width="2"/><ellipse cx="-8" cy="-10" rx="22" ry="10" fill="#e9b766"/><path d="M-26 0q26-10 52 0" stroke="#a96d2e" stroke-width="3" fill="none" stroke-linecap="round"/>';
}

function complemento(nome: string, rnd: () => number): string {
  if (tem(nome, /queijo|mussarela|minas/)) return '<path d="M-36 20L36 20L24-24z" fill="#f6d365" stroke="#d8ad35" stroke-width="2"/>' + espalhar(rnd, 4, 10, (x, y) => `<circle cx="${n(x + 8)}" cy="${n(y + 4)}" r="3.6" fill="#e6b93a"/>`);
  if (tem(nome, /presunto|peito de peru|mortadela|apresuntado/)) return '<circle r="38" fill="#f1a6a6" stroke="#d47c7c" stroke-width="2"/><circle r="28" fill="#f7c1c1"/>';
  if (tem(nome, /ovo/)) return monte(rnd, 40, '#f8d74b', '#e3b421') + espalhar(rnd, 10, 28, (x, y) => `<circle cx="${x}" cy="${y}" r="5" fill="#fbe788"/>`);
  if (tem(nome, /geleia|mel/)) return pote('<circle r="36" fill="#b2283c"/><ellipse cx="-10" cy="-12" rx="10" ry="5" fill="#ffffff55"/>');
  if (tem(nome, /requeijao|creme/)) return pote('<circle r="36" fill="#fbf6ea"/><path d="M-14-6a14 14 0 0 1 28 0" stroke="#e6dcc6" stroke-width="3" fill="none"/>');
  // Manteiga, margarina e o que não se reconhece: tablete amarelo-claro.
  return '<rect x="-24" y="-16" width="48" height="32" rx="6" fill="#fbe7a1" stroke="#e2c46a" stroke-width="2"/><path d="M-14-6h28" stroke="#ffffff99" stroke-width="3"/>';
}

function molho(nome: string): string {
  const cor = tem(nome, /vinagrete/) ? '#e5463b' : tem(nome, /iogurte|mostarda|mel/) ? '#f2e3a0' : tem(nome, /pesto|ervas|salsa|verde/) ? '#6aa84f' : '#e0c06d';
  return pote(`<circle r="34" fill="${cor}" opacity=".9"/><ellipse cx="-10" cy="-12" rx="8" ry="4" fill="#ffffff66"/>`);
}

function outros(rnd: () => number): string {
  return monte(rnd, 40, '#e6d9c2', '#cbb994') + espalhar(rnd, 8, 26, (x, y) => `<circle cx="${x}" cy="${y}" r="4" fill="#c9a874"/>`);
}

export function ilustracao(categoria: string, nome: string): string {
  const rnd = sorteio(`${categoria}:${semAcento(nome)}`);
  switch (categoria) {
    case 'arroz': return arroz(nome, rnd);
    case 'feijao': return feijao(nome, rnd);
    case 'principal': return principal(nome, rnd);
    case 'vegetariano': return vegetariano(nome, rnd);
    case 'guarnicao': return guarnicao(nome, rnd);
    case 'salada': return salada(nome, rnd);
    case 'molho': return molho(nome);
    case 'sobremesa': return sobremesa(nome, rnd);
    case 'bebida': return bebida(nome);
    case 'pao': return pao(nome, rnd);
    case 'complemento': return complemento(nome, rnd);
    case 'fruta': return fruta(nome, rnd);
    case 'legume': return legume(nome, rnd);
    default: return outros(rnd);
  }
}

/* ---------- legumes (disco de raio 50 e textura da fatia usam o mesmo pedaço) ---------- */

function tipoLegume(nome: string): string {
  if (tem(nome, /brocolis|couve-flor|couve flor/)) return 'brocolis';
  if (tem(nome, /abobrinha|pepino/)) return 'abobrinha';
  if (tem(nome, /vagem/) && !tem(nome, /cenoura/)) return 'vagem';
  if (tem(nome, /couve|espinafre|acelga|repolho/)) return 'couve';
  if (tem(nome, /chuchu/)) return 'chuchu';
  if (tem(nome, /^cenoura|cenoura cozida|cenoura no/) && !tem(nome, /vagem|ervilha/)) return 'cenoura';
  if (tem(nome, /abobora|moranga/)) return 'abobora';
  return 'seleta';
}

function pedacoLegume(tipo: string, x: number, y: number, g: number, i: number): string {
  const t = `transform="rotate(${g} ${x} ${y})"`;
  switch (tipo) {
    case 'brocolis':
      return `<g ${t}><rect x="${n(x - 2.5)}" y="${y}" width="5" height="12" rx="2" fill="#9cc56b"/>`
        + [[-6, -2], [6, -2], [0, -7], [-3, 4], [4, 4]].map(([dx, dy]) => `<circle cx="${n(x + dx)}" cy="${n(y + dy)}" r="6.5" fill="${i % 2 ? '#3f8f34' : '#4fa03f'}"/>`).join('')
        + `<circle cx="${n(x - 2)}" cy="${n(y - 6)}" r="2.2" fill="#7cc35b"/></g>`;
    case 'abobrinha':
      return `<circle cx="${x}" cy="${y}" r="12" fill="#4c8a35"/><circle cx="${x}" cy="${y}" r="10" fill="#e6f0c4"/>`
        + `<circle cx="${x}" cy="${y}" r="4" fill="#d5e3a6"/>`;
    case 'cenoura':
      return `<circle cx="${x}" cy="${y}" r="9" fill="#e8761e"/><circle cx="${x}" cy="${y}" r="5" fill="#f39a45"/>`;
    case 'vagem':
      return `<rect x="${n(x - 14)}" y="${n(y - 3)}" width="28" height="6" rx="3" ${t} fill="${i % 2 ? '#5f9e3a' : '#6fae45'}"/>`;
    case 'couve':
      return `<path d="M${n(x - 12)} ${y}q6 -8 12 0t12 0" ${t} stroke="${i % 2 ? '#2f6e27' : '#3f8a33'}" stroke-width="5" fill="none" stroke-linecap="round"/>`;
    case 'chuchu':
      return `<rect x="${n(x - 7)}" y="${n(y - 7)}" width="14" height="14" rx="3" ${t} fill="#cfe5a8" stroke="#a9c97a"/>`;
    case 'abobora':
      return `<rect x="${n(x - 8)}" y="${n(y - 8)}" width="16" height="16" rx="4" ${t} fill="#f0962e" stroke="#d27a1c"/>`;
    default: {
      const cores = ['#e8761e', '#5f9e3a', '#f2c94c', '#7cc35b', '#e8761e'];
      return i % 4 === 3 ? `<circle cx="${x}" cy="${y}" r="4.5" fill="#6fbf4a"/>`
        : `<rect x="${n(x - 5)}" y="${n(y - 5)}" width="10" height="10" rx="2.5" ${t} fill="${cores[i % cores.length]}"/>`;
    }
  }
}

function legume(nome: string, rnd: () => number): string {
  const tipo = tipoLegume(nome);
  return monte(rnd, 44, tipo === 'couve' ? '#2f6e27' : '#f1ead6', '#00000014')
    + espalhar(rnd, tipo === 'brocolis' ? 6 : 16, 30, (x, y, g, i) => pedacoLegume(tipo, x, y, g, i));
}

/* ---------- grupos e fatias ---------- */

export const GRUPOS_PRATO = ['salada', 'proteina', 'feijao', 'arroz', 'legume', 'guarnicao'];
export const GRUPOS_DESJEJUM = ['pao', 'complemento', 'fruta'];
export const EXTRAS = ['bebida', 'sobremesa', 'molho', 'outros'];
export const NOME_GRUPO: Record<string, string> = {
  salada: 'Salada', proteina: 'Proteína', feijao: 'Feijão', arroz: 'Arroz', legume: 'Legume', guarnicao: 'Guarnição',
  pao: 'Pão', complemento: 'Complemento', fruta: 'Fruta', bebida: 'Bebida', sobremesa: 'Sobremesa', molho: 'Molho', outros: 'Outros',
};
const PESO: Record<string, number> = {salada: 1.3, proteina: 1.15, feijao: 1, arroz: 1.3, legume: .75, guarnicao: .8, pao: 1.2, complemento: 1, fruta: 1};

export function grupoDe(categoria: string): string {
  return categoria === 'principal' || categoria === 'vegetariano' ? 'proteina' : categoria;
}

const C = 200, R_PRATO = 192, R_COMIDA = 152;
// Cada grupo é uma porção (montinho) no prato, como no bandejão: borda irregular, porções que se
// encostam e se sobrepõem um pouco, sem corte reto. A posição sai da fatia que o grupo ocuparia.
interface Fatia {grupo: string; a0: number; a1: number}
export interface Pilha {grupo: string; cx: number; cy: number; r: number; giro: number}
const rad = (g: number) => g * Math.PI / 180;
const ponto = (a: number, r: number): [number, number] => [n(C + Math.cos(rad(a)) * r), n(C + Math.sin(rad(a)) * r)];

// Ângulos em graus, sentido horário, 0 = direita. A salada começa à esquerda, como no modelo.
export function fatias(grupos: string[], inicio = 150): Fatia[] {
  const total = grupos.reduce((s, g) => s + (PESO[g] || 1), 0);
  let a = inicio;
  return grupos.map((grupo) => { const a0 = a; a += (PESO[grupo] || 1) / total * 360; return {grupo, a0, a1: a}; });
}

export function pilhas(grupos: string[]): Pilha[] {
  if (grupos.length === 1) return [{grupo: grupos[0], cx: C, cy: C, r: 112, giro: 0}];
  return fatias(grupos).map((f) => {
    const abertura = f.a1 - f.a0, meio = (f.a0 + f.a1) / 2;
    // Mais perto do centro quando a fatia é larga; raio que cobre a fatia e invade um pouco a vizinha.
    const d = grupos.length === 2 ? 64 : grupos.length === 3 ? 70 : 78;
    const r = Math.max(48, Math.min(160 - d, Math.sin(rad(Math.min(abertura, 150) / 2)) * d * 1.2 + 26));
    const [cx, cy] = ponto(meio, d);
    return {grupo: f.grupo, cx, cy, r: n(r), giro: Math.round(meio)};
  });
}

// Contorno de montinho: círculo com a borda ondulada, sempre o mesmo para a mesma semente.
function contorno(p: Pilha, rnd: () => number, folga = 1): string {
  const pontos = 18;
  const raios = Array.from({length: pontos}, () => p.r * folga * (0.84 + rnd() * 0.2));
  let d = '';
  for (let i = 0; i <= pontos; i++) {
    const a = (i % pontos) / pontos * Math.PI * 2, ra = raios[i % pontos];
    const x = n(p.cx + Math.cos(a) * ra), y = n(p.cy + Math.sin(a) * ra);
    if (i === 0) d += `M${x} ${y}`;
    else {
      const am = (i - .5) / pontos * Math.PI * 2, rm = (ra + raios[i - 1]) / 2 * 1.05;
      d += `Q${n(p.cx + Math.cos(am) * rm)} ${n(p.cy + Math.sin(am) * rm)} ${x} ${y}`;
    }
  }
  return d + 'Z';
}

// Pontos dentro da porção, mais densos no meio (o montinho é mais alto no centro).
function naFatia(rnd: () => number, p: Pilha, densidade: number, _rMin: number, _rMax: number,
                 desenho: (x: number, y: number, giro: number, i: number) => string): string {
  const quantos = Math.max(4, Math.round(densidade * (Math.PI * p.r * p.r) / 13000));
  let s = '';
  for (let i = 0; i < quantos; i++) {
    const a = rnd() * Math.PI * 2, d = Math.pow(rnd(), .62) * p.r * .9;
    s += desenho(n(p.cx + Math.cos(a) * d), n(p.cy + Math.sin(a) * d), Math.round(rnd() * 180), i);
  }
  return s;
}

// Base da porção: sombra no prato e o montinho com a cor do alimento.
const forma = (p: Pilha) => contorno(p, sorteio(`forma:${p.grupo}`), .96);

function fundo(p: Pilha, cor: string): string {
  const forma = contorno(p, sorteio(`fundo:${p.grupo}:${p.cx}:${cor}`), .96);
  return `<path d="${forma}" fill="#001a33" opacity=".12" transform="translate(3 5)"/><path d="${forma}" fill="${cor}"/>`;
}

// Pedaços inteiros (filé, ovo, pão, tomate) amontoados no meio da porção, um por cima do outro.
function pedacos(p: Pilha, quantos: number, escala: number, desenho: string): string {
  quantos = Math.max(1, quantos);
  const rnd = sorteio(`pedacos:${p.grupo}:${p.cx}`);
  let s = '';
  for (let i = 0; i < quantos; i++) {
    const a = (i / quantos) * Math.PI * 2 + rnd() * .8, d = quantos > 1 ? p.r * (.3 + rnd() * .14) : 0;
    const x = n(p.cx + Math.cos(a) * d), y = n(p.cy + Math.sin(a) * d);
    const e = n(escala * p.r / 80);
    s += `<g transform="translate(${x} ${y}) rotate(${Math.round(p.giro + 90 + (rnd() - .5) * 70)}) scale(${e})">`
      + `<g transform="translate(3 5)" opacity=".18" filter="url(#ru-borrao)">${desenho}</g>${desenho}</g>`;
  }
  return s;
}

// Porção menor encostada na principal (cenoura ralada ao lado da salada, como no modelo).
const vizinha = (p: Pilha, angulo: number, fator: number, escala: number): Pilha => ({
  ...p, cx: n(p.cx + Math.cos(rad(angulo)) * p.r * fator), cy: n(p.cy + Math.sin(rad(angulo)) * p.r * fator), r: n(p.r * escala)});

function texturaArroz(nome: string, rnd: () => number, f: Pilha): string {
  const integral = tem(nome, /integral|parboil/);
  const [base, grao, borda] = integral ? ['#cdb68c', '#e3d1ab', '#b59a6c'] : ['#ece5d3', '#fffdf8', '#d6ccb4'];
  return fundo(f, base) + naFatia(rnd, f, 300, 6, R_COMIDA + 2, (x, y, g) =>
    `<ellipse cx="${x}" cy="${y}" rx="5.2" ry="2.8" transform="rotate(${g} ${x} ${y})" fill="${grao}" stroke="${borda}" stroke-width=".6"/>`);
}

function texturaFeijao(nome: string, rnd: () => number, f: Pilha): string {
  const preto = tem(nome, /preto|feijoada|tropeiro/);
  const [caldo, graos] = preto ? ['#1e1311', ['#2e1d19', '#24160f', '#3b2722']] : ['#4a2416', ['#7b3a22', '#6a301b', '#8a4529']];
  return fundo(f, caldo) + naFatia(rnd, f, 95, 8, R_COMIDA, (x, y, g, i) =>
    `<ellipse cx="${x}" cy="${y}" rx="7.6" ry="5.4" transform="rotate(${g} ${x} ${y})" fill="${graos[i % 3]}"/>`
    + `<ellipse cx="${n(x - 2)}" cy="${n(y - 1.8)}" rx="2.4" ry="1.3" fill="#ffffff38"/>`)
    + (tem(nome, /feijoada|linguica|bacon|calabresa/) ? naFatia(rnd, f, 6, 30, 130, (x, y) => `<circle cx="${x}" cy="${y}" r="8" fill="#a0523a" stroke="#7a3826"/>`) : '');
}

function texturaSalada(nome: string, rnd: () => number, f: Pilha): string {
  const verdes = tem(nome, /rucula|agriao|acelga|couve/) ? ['#2f6e27', '#3f8a33', '#4c9a3a'] : ['#5aa83f', '#73bd4f', '#8fcf5f'];
  let s = fundo(f, '#3f8a2f') + naFatia(rnd, f, 55, 4, R_COMIDA + 4, (x, y, g, i) =>
    `<path d="M${n(x - 20)} ${y}q10 -16 20 -10q10 -6 20 10q-10 14 -20 8q-10 6 -20 -8z" transform="rotate(${g} ${x} ${y})" fill="${verdes[i % 3]}" stroke="#2f6e27" stroke-width=".8"/>`
    + `<path d="M${n(x - 14)} ${y}h28" transform="rotate(${g} ${x} ${y})" fill="none" stroke="#c8e6a0" stroke-width="1.2" opacity=".7"/>`);
  const cenoura = tem(nome, /cenoura|mista|variada/);
  if (tem(nome, /repolho roxo|roxo/)) s += naFatia(rnd, f, 30, 20, 140, (x, y, g) => `<path d="M${x} ${y}l14 4" transform="rotate(${g} ${x} ${y})" fill="none" stroke="#7b3f8c" stroke-width="3.5" stroke-linecap="round"/>`);
  else if (tem(nome, /repolho/)) s += naFatia(rnd, f, 30, 20, 140, (x, y, g) => `<path d="M${x} ${y}l14 4" transform="rotate(${g} ${x} ${y})" fill="none" stroke="#e4f1c6" stroke-width="3.5" stroke-linecap="round"/>`);
  if (cenoura) {
    // Cenoura ralada num montinho na ponta externa da fatia, como no modelo.
    const sub = vizinha(f, f.giro + 75, .62, .5);
    s += fundo(sub, '#e66a12') + naFatia(rnd, sub, 260, 40, R_COMIDA, (x, y, g, i) => `<path d="M${x} ${y}l16 3" transform="rotate(${g} ${x} ${y})" fill="none" stroke="${i % 3 ? '#f07f1c' : '#f59a3c'}" stroke-width="3" stroke-linecap="round"/>`);
  }
  if (tem(nome, /pepino/)) s += naFatia(rnd, f, 5, 40, 120, (x, y) => `<circle cx="${x}" cy="${y}" r="12" fill="#4f8a3a"/><circle cx="${x}" cy="${y}" r="10" fill="#e1f0bf"/>`);
  if (tem(nome, /beterraba/)) s += naFatia(rnd, f, 22, 30, 140, (x, y, g) => `<rect x="${x}" y="${y}" width="8" height="8" rx="1.5" transform="rotate(${g} ${x} ${y})" fill="#8e1f3f"/>`);
  if (tem(nome, /tomate|mista|variada|vinagrete/) || !tem(nome, /pepino|beterraba|cenoura|repolho|rucula|agriao/)) {
    const sub = {...f, r: n(f.r * .8)};
    s += pedacos(sub, 3, .62, '<circle r="17" fill="#e2412f" stroke="#b52d20" stroke-width="1.5"/><circle r="12.5" fill="#f2664a"/>'
      + [0, 60, 120, 180, 240, 300].map((g) => `<ellipse cx="7" cy="0" rx="3" ry="1.8" transform="rotate(${g})" fill="#f7d36b"/>`).join('')
      + '<circle r="3" fill="#f7a08a"/>');
  }
  return s;
}

function texturaGuarnicao(nome: string, rnd: () => number, f: Pilha): string {
  if (tem(nome, /macarra|espaguete|talharim|penne|parafuso|nhoque/)) {
    let s = fundo(f, '#e9c45f') + naFatia(rnd, f, 70, 6, R_COMIDA, (x, y, g) =>
      `<path d="M${n(x - 18)} ${y}c6 -9 12 9 18 0s12 -9 18 0" transform="rotate(${g} ${x} ${y})" stroke="#c99a35" stroke-width="6.5" fill="none" stroke-linecap="round"/>`
      + `<path d="M${n(x - 18)} ${y}c6 -9 12 9 18 0s12 -9 18 0" transform="rotate(${g} ${x} ${y})" stroke="#f7df98" stroke-width="4.5" fill="none" stroke-linecap="round"/>`);
    if (tem(nome, /sugo|bolonhesa|tomate/)) s += naFatia(rnd, f, 14, 20, 140, (x, y) => `<circle cx="${x}" cy="${y}" r="9" fill="#c0392b" opacity=".85"/>`);
    if (tem(nome, /alho|oleo|ervas/)) s += naFatia(rnd, f, 20, 10, 145, (x, y) => `<circle cx="${x}" cy="${y}" r="1.8" fill="#4f8a3a"/>`);
    return s;
  }
  if (tem(nome, /farofa|cuscuz/)) return fundo(f, '#d6b06a') + naFatia(rnd, f, 360, 4, R_COMIDA + 2, (x, y, _g, i) => `<circle cx="${x}" cy="${y}" r="2" fill="${i % 3 ? '#b88b45' : '#f2dca8'}"/>`)
    + (tem(nome, /cenoura/) ? naFatia(rnd, f, 40, 10, 145, (x, y, g) => `<path d="M${x} ${y}l7 2" transform="rotate(${g} ${x} ${y})" fill="none" stroke="#f07f1c" stroke-width="2.4" stroke-linecap="round"/>`) : '')
    + (tem(nome, /banana/) ? naFatia(rnd, f, 8, 30, 130, (x, y) => `<circle cx="${x}" cy="${y}" r="7" fill="#f3d36b"/>`) : '');
  if (tem(nome, /pure|creme|escondidinho|quibebe|sufle/)) {
    const cor = tem(nome, /abobora|quibebe|cenoura/) ? '#f0a742' : tem(nome, /mandioca|aipim|macaxeira/) ? '#f5ecc8' : '#f4dc8e';
    return fundo(f, cor) + naFatia(rnd, f, 9, 30, 130, (x, y, g) => `<path d="M${n(x - 16)} ${y}a16 12 0 0 1 32 0" transform="rotate(${g} ${x} ${y})" stroke="#ffffff99" stroke-width="3" fill="none" stroke-linecap="round"/>`);
  }
  if (tem(nome, /palha/)) return fundo(f, '#e9be55') + naFatia(rnd, f, 220, 4, R_COMIDA, (x, y, g) => `<path d="M${x} ${y}l10 2" transform="rotate(${g} ${x} ${y})" fill="none" stroke="${g % 2 ? '#f3d27a' : '#d9a640'}" stroke-width="2.4" stroke-linecap="round"/>`);
  if (tem(nome, /cenoura ralada/)) return fundo(f, '#e66a12') + naFatia(rnd, f, 200, 4, R_COMIDA, (x, y, g, i) => `<path d="M${x} ${y}l16 3" transform="rotate(${g} ${x} ${y})" fill="none" stroke="${i % 3 ? '#f07f1c' : '#f59a3c'}" stroke-width="3" stroke-linecap="round"/>`);
  if (tem(nome, /batata|fritas|chips|mandioca|aipim|macaxeira|polenta|sautee|saute/)) {
    const cor = tem(nome, /doce/) ? '#e8954a' : tem(nome, /polenta/) ? '#f2c94c' : '#f3d27a';
    const cubo = tem(nome, /saute|sautee|cubos|assada|corada/);
    return fundo(f, '#e9e2cf') + naFatia(rnd, f, cubo ? 40 : 34, 8, R_COMIDA - 4, (x, y, g) => cubo
      ? `<rect x="${n(x - 9)}" y="${n(y - 9)}" width="18" height="18" rx="5" transform="rotate(${g} ${x} ${y})" fill="${cor}" stroke="#c9963e"/><circle cx="${n(x - 3)}" cy="${n(y - 3)}" r="1.5" fill="#4f8a3a"/>`
      : `<rect x="${n(x - 16)}" y="${n(y - 5)}" width="32" height="10" rx="4" transform="rotate(${g} ${x} ${y})" fill="${cor}" stroke="#c9963e" stroke-width=".8"/>`);
  }
  if (tem(nome, /milho/)) return fundo(f, '#f6e7a8') + naFatia(rnd, f, 160, 4, R_COMIDA, (x, y) => `<circle cx="${x}" cy="${y}" r="4" fill="#f2c230" stroke="#d9a71e" stroke-width=".6"/>`);
  return texturaLegume(nome, rnd, f);
}

function texturaLegume(nome: string, rnd: () => number, f: Pilha): string {
  const tipo = tipoLegume(nome);
  const base = tipo === 'couve' ? '#2a6022' : tipo === 'brocolis' ? '#2f6e27' : tipo === 'abobrinha' ? '#c9dc9a' : '#efe6cf';
  const densidade = ({brocolis: 26, abobrinha: 22, cenoura: 40, vagem: 50, couve: 110, chuchu: 50, abobora: 44} as Record<string, number>)[tipo] || 90;
  return fundo(f, base) + naFatia(rnd, f, densidade, 6, R_COMIDA - 2, (x, y, g, i) => pedacoLegume(tipo, x, y, g, i));
}

function texturaProteina(item: Item, rnd: () => number, f: Pilha): string {
  const nome = item.nome;
  if (tem(nome, /strogonoff|estrogonofe|ensopad|cozid|picadinho|guisad|fricasse|moqueca|xinxim|ao molho|molho|lentilha|grao de bico|soja|pts|feijoada|chili/)) {
    const molho = tem(nome, /strogonoff|estrogonofe|fricasse/) ? '#d39a5e' : tem(nome, /moqueca|xinxim|curry/) ? '#e08a3c'
      : tem(nome, /lentilha/) ? '#7a4a30' : tem(nome, /grao de bico/) ? '#d9a65a' : '#8f4528';
    const pedaco = tem(nome, /grao de bico/) ? '#e8c98e' : tem(nome, /lentilha/) ? '#5f3722' : tem(nome, /frango|fricasse|xinxim/) ? '#ecc78c' : tem(nome, /soja|pts/) ? '#b8763f' : '#6e3420';
    const redondo = tem(nome, /grao de bico|lentilha/);
    return fundo(f, molho) + naFatia(rnd, f, redondo ? (tem(nome, /lentilha/) ? 260 : 80) : 34, 8, R_COMIDA - 4, (x, y, g) => redondo
      ? `<circle cx="${x}" cy="${y}" r="${tem(nome, /lentilha/) ? 3 : 7}" fill="${pedaco}" stroke="#00000022"/>`
      : `<rect x="${n(x - 10)}" y="${n(y - 8)}" width="20" height="16" rx="5" transform="rotate(${g} ${x} ${y})" fill="${pedaco}"/><rect x="${n(x - 6)}" y="${n(y - 5)}" width="8" height="4" rx="2" transform="rotate(${g} ${x} ${y})" fill="#ffffff22"/>`)
      + (tem(nome, /strogonoff|estrogonofe/) ? naFatia(rnd, f, 10, 20, 140, (x, y) => `<circle cx="${x}" cy="${y}" r="5" fill="#f3e1c5"/>`) : '')
      + naFatia(rnd, f, 12, 10, 145, (x, y) => `<circle cx="${x}" cy="${y}" r="1.8" fill="#4f8a3a"/>`);
  }
  // Pedaços inteiros (grelhado, assado, empanado, ovo, peixe, almôndega, tofu): sobre um fundo claro do prato.
  const desenho = ilustracao(item.categoria === 'vegetariano' ? 'vegetariano' : 'principal', nome);
  const varios = tem(nome, /isca|tiras|almondega|tofu|bolinho|nuggets|cubos/);
  return pedacos(f, varios ? 3 : 3, varios ? 1 : 1.05, desenho);
}

function texturaPeca(categoria: string, nome: string, f: Pilha, quantos: number, escala: number): string {
  return pedacos(f, quantos, escala, ilustracao(categoria, nome));
}

function comidaDaFatia(f: Pilha, item: Item): string {
  const rnd = sorteio(`${f.grupo}:${semAcento(item.nome)}`);
  switch (f.grupo) {
    case 'arroz': return texturaArroz(item.nome, rnd, f);
    case 'feijao': return texturaFeijao(item.nome, rnd, f);
    case 'salada': return texturaSalada(item.nome, rnd, f);
    case 'guarnicao': return texturaGuarnicao(item.nome, rnd, f);
    case 'legume': return texturaLegume(item.nome, rnd, f);
    case 'proteina': return texturaProteina(item, rnd, f);
    case 'pao': return texturaPeca('pao', item.nome, f, 2, 1.25);
    case 'complemento': return texturaPeca('complemento', item.nome, f, 2, 1.05);
    case 'fruta': return texturaPeca('fruta', item.nome, f, 2, 1.1);
    default: return texturaPeca(item.categoria, item.nome, f, 2, 1);
  }
}

/* ---------- ícone (cartões "Troque por" e lista de opções) ---------- */

/* Ícones dos grupos (lista "No prato", troca e chat): desenhos próprios, simples e chapados,
   no estilo do modelo (tigela azul de arroz, feijões, coxa de frango, alface, brócolis, cenoura).
   Cada um varia pelo nome do item: "frango" é coxa, "carne" é bife, "peixe" é filé, "suco de uva"
   é roxo. viewBox -56..56, centro em 0,0. */
const TIGELA = (miolo: string) => `<path d="M-44-4h88c0 26-18 42-44 42S-44 22-44-4z" fill="#2f6fd1"/>`
  + `<path d="M-38 6c3 14 14 24 28 27" stroke="#ffffff55" stroke-width="5" fill="none" stroke-linecap="round"/>${miolo}`
  + `<path d="M-46-4h92" fill="none" stroke="#5b93e6" stroke-width="6" stroke-linecap="round"/>`;

const ICONES: Record<string, (nome: string) => string> = {
  arroz: (nome) => {
    const [cor, grao] = tem(nome, /integral|parboil/) ? ['#d8c29a', '#efe2c4'] : ['#f6f2e8', '#ffffff'];
    return TIGELA(`<path d="M-40-4c4-24 22-34 40-34s36 10 40 34z" fill="${cor}"/>`
      + [[-22, -14], [-8, -24], [8, -22], [22, -12], [-12, -8], [4, -10], [16, -6], [-28, -6]]
        .map(([x, y], i) => `<ellipse cx="${x}" cy="${y}" rx="4.5" ry="2.2" transform="rotate(${i * 37} ${x} ${y})" fill="${grao}" stroke="#d9cfb6" stroke-width=".8"/>`).join(''));
  },
  feijao: (nome) => {
    const [a, b] = tem(nome, /preto|feijoada/) ? ['#2b1b17', '#4a3129'] : ['#8a3f22', '#b0593a'];
    return [[-18, 6, -25], [16, 8, 20], [-2, -12, 5], [2, 22, -10]].map(([x, y, g]) =>
      `<g transform="translate(${x} ${y}) rotate(${g})"><ellipse rx="19" ry="13" fill="${a}"/><ellipse cx="-4" cy="-4" rx="9" ry="5" fill="${b}"/>`
      + '<path d="M-6 4q6 3 12 0" stroke="#ffffff33" stroke-width="2.5" fill="none" stroke-linecap="round"/></g>').join('');
  },
  proteina: (nome) => {
    if (tem(nome, /\bovo|omelete|fritada/)) return '<path d="M-36 2c-6-24 14-38 34-34s40 8 36 30-24 38-44 34-22-12-26-30z" fill="#fff" stroke="#e6e1d3" stroke-width="2"/><circle cx="2" cy="0" r="15" fill="#f5b51b"/><circle cx="-3" cy="-5" r="4" fill="#ffffffaa"/>';
    if (tem(nome, /peixe|tilapia|merluza|pescada|atum|empanad/)) return '<path d="M-40 0c14-24 52-24 62-2-10 22-48 24-62 2z" fill="#f1c98a" stroke="#c99a52" stroke-width="2"/><path d="M22-2l20-14v30z" fill="#e7b46c" stroke="#c99a52" stroke-width="2"/><circle cx="-26" cy="-4" r="3" fill="#5a3a1a"/>';
    if (tem(nome, /almondega|bolinho|kafta|quibe|kibe/)) return [[-16, 8], [16, 8], [0, -14]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="17" fill="#8a4426"/><circle cx="${x - 5}" cy="${y - 6}" r="5" fill="#ffffff33"/>`).join('');
    if (tem(nome, /tofu/)) return [[-16, 6], [14, 10], [0, -14]].map(([x, y]) => `<rect x="${x - 14}" y="${y - 14}" width="28" height="28" rx="5" fill="#f4ecd6" stroke="#d9cba6" stroke-width="2"/>`).join('');
    if (tem(nome, /grao de bico|lentilha|soja|pts|vegetarian|vegan/)) return '<path d="M-6 30C-30 24-36-6-14-28 0-40 20-36 30-24 10-20-2-4-6 30z" fill="#5c9e3f"/><path d="M-6 30C-4 6 6-12 24-22" stroke="#3f7a2f" stroke-width="3" fill="none"/>' + [[18, 18], [30, 6], [26, 28]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="9" fill="#e8c98e" stroke="#c9a568" stroke-width="2"/>`).join('');
    if (tem(nome, /strogonoff|estrogonofe|ensopad|picadinho|guisad|fricasse|moqueca|ao molho/)) return TIGELA('<path d="M-40-4c4-20 22-28 40-28s36 8 40 28z" fill="#c98a52"/>' + [[-18, -12], [2, -18], [18, -10]].map(([x, y]) => `<rect x="${x - 7}" y="${y - 6}" width="14" height="12" rx="4" fill="#7a3c22"/>`).join(''));
    if (tem(nome, /carne|bife|bovin|alcatra|patinho|acem|maminha|cupim|fraldinha|suin|porco|lombo|bisteca/)) return '<path d="M-38-6c0-18 22-28 40-24s38 10 34 30-24 30-46 26-28-16-28-32z" fill="#9b4a2c"/><path d="M-26-2c6-10 22-14 36-10" stroke="#f3d9c4" stroke-width="5" fill="none" stroke-linecap="round"/><path d="M-18 12l30-10M-10 20l30-10" stroke="#5e2614" stroke-width="3" stroke-linecap="round"/>';
    // Frango (e o que não se reconhece): coxa, como no modelo.
    return '<path d="M-30 18c-14-14-8-38 12-44s38 6 36 24c-1 10-8 16-18 20z" fill="#c9703a"/><path d="M-22 6c-4-10 2-22 12-24" stroke="#e39a5c" stroke-width="5" fill="none" stroke-linecap="round"/>'
      + '<path d="M-2 20l22 14" stroke="#f3e6cf" stroke-width="9" stroke-linecap="round"/><circle cx="24" cy="32" r="7" fill="#f3e6cf"/><circle cx="30" cy="27" r="7" fill="#f3e6cf"/>';
  },
  salada: (nome) => {
    const [a, b, c] = tem(nome, /rucula|agriao|acelga|couve/) ? ['#2f6e27', '#3f8a33', '#4c9a3a'] : ['#3f8f34', '#5cae45', '#86cc5a'];
    return `<path d="M0 34c-30 0-40-18-36-34 2-12 12-16 18-14-4-14 6-26 18-24 12-2 22 10 18 24 6-2 16 2 18 14 4 16-6 34-36 34z" fill="${a}"/>`
      + `<path d="M0 30c-20 0-28-14-24-26 4-8 10-8 14-6-2-10 4-18 10-18s12 8 10 18c4-2 10-2 14 6 4 12-4 26-24 26z" fill="${b}"/>`
      + `<path d="M0 26c-10-2-14-12-10-22 4-8 16-8 20 0 4 10 0 20-10 22z" fill="${c}"/><path d="M0 34V-8" stroke="#2d5e26" stroke-width="3" stroke-linecap="round"/>`
      + (tem(nome, /tomate|mista|variada/) ? '<circle cx="24" cy="16" r="11" fill="#e2412f"/><circle cx="24" cy="16" r="6" fill="#f2664a"/>' : '');
  },
  legume: (nome) => {
    if (tem(nome, /^cenoura|cenoura e|cenoura no/)) return '<path d="M-8-22c10-6 22 0 22 10L-26 38c-4 4-10 0-8-6z" fill="#f07f1c"/><path d="M-14 0l10 4M-20 14l10 4" stroke="#c9600e" stroke-width="3" stroke-linecap="round"/><path d="M8-20c0-12 10-18 16-16-2 8-8 12-14 14 8-6 18-4 20 2-8 2-16 2-22 0" fill="#5aa83f"/>';
    if (tem(nome, /abobrinha|pepino|chuchu/)) return [[-16, 8], [16, 8], [0, -16]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="17" fill="#4c8a35"/><circle cx="${x}" cy="${y}" r="13" fill="#e6f0c4"/><circle cx="${x}" cy="${y}" r="5" fill="#d0e09c"/>`).join('');
    if (tem(nome, /couve|espinafre|acelga|repolho/)) return '<path d="M-30 30C-40 0-20-34 14-36c18 20 14 52-44 66z" fill="#2f6e27"/><path d="M-30 30C-14 6 0-14 14-36" stroke="#9cc56b" stroke-width="3" fill="none"/>';
    // Brócolis (e legumes em geral), como no modelo.
    return '<path d="M-6 6h12l4 30H-10z" fill="#8fbf5a"/>'
      + [[-22, -4, 15], [22, -4, 15], [0, -22, 17], [-10, -12, 14], [10, -12, 14], [0, -2, 14]].map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#3f8f34"/>`).join('')
      + [[-24, -8], [18, -10], [-4, -28], [6, -14]].map(([x, y]) => `<circle cx="${x}" cy="${y}" r="4" fill="#6fbf4a"/>`).join('');
  },
  guarnicao: (nome) => {
    if (tem(nome, /macarra|espaguete|talharim|penne|parafuso|nhoque/)) return TIGELA(`<path d="M-40-4c4-22 22-30 40-30s36 8 40 30z" fill="#efc95c"/>`
      + [-24, -12, 0, 12, 24].map((x) => `<path d="M${x - 8} -6c3-10 6-18 8-22s5 12 8 22" stroke="#f9e19b" stroke-width="4" fill="none" stroke-linecap="round"/>`).join('')
      + (tem(nome, /sugo|bolonhesa|tomate/) ? '<circle cx="-6" cy="-18" r="7" fill="#c0392b"/><circle cx="12" cy="-12" r="5" fill="#c0392b"/>' : ''));
    if (tem(nome, /pure|creme|escondidinho|quibebe/)) return TIGELA('<path d="M-38-4c2-14 16-26 38-26s36 12 38 26z" fill="#f4dc8e"/><path d="M-16-12c4-8 26-8 30 0-8-4-18-4-30 0z" fill="#ffffff88"/>');
    if (tem(nome, /farofa|cuscuz/)) return TIGELA('<path d="M-40-4c4-20 22-28 40-28s36 8 40 28z" fill="#d9b574"/>' + Array.from({length: 14}, (_, i) => `<circle cx="${-30 + (i * 37) % 60}" cy="${-8 - (i * 13) % 20}" r="2.5" fill="#b88b45"/>`).join(''));
    if (tem(nome, /batata|fritas|polenta|mandioca|aipim/)) return '<path d="M-26-6h52l-8 42h-36z" fill="#d93a2b"/>' + [-18, -8, 2, 12, 20].map((x, i) => `<rect x="${x - 4}" y="${-36 + (i % 2) * 8}" width="8" height="34" rx="2" fill="#f3cf6e" stroke="#d9a640" transform="rotate(${(i - 2) * 6} ${x} -10)"/>`).join('') + '<path d="M-26-6h52" stroke="#b02a1e" stroke-width="4"/>';
    // Cenoura ralada (e o que não se reconhece), como no modelo.
    return Array.from({length: 26}, (_, i) => {
      const a = i * 2.4, d = 6 + (i * 7) % 26;
      return `<path d="M${(Math.cos(a) * d).toFixed(1)} ${(Math.sin(a) * d * .6 + 8).toFixed(1)}l14 -5" fill="none" stroke="${i % 3 ? '#f07f1c' : '#f59a3c'}" stroke-width="4" stroke-linecap="round" transform="rotate(${(i * 47) % 180} 0 8)"/>`;
    }).join('');
  },
  pao: () => '<path d="M-38 14c-6-26 14-42 38-42s44 16 38 42c-2 10-12 16-38 16s-36-6-38-16z" fill="#d38f3e"/><path d="M-20-12c8 6 8 18 0 26M2-16c8 6 8 22 0 30M22-12c8 6 8 18 0 26" stroke="#f2d7a4" stroke-width="4" fill="none" stroke-linecap="round"/>',
  complemento: (nome) => tem(nome, /queijo|minas|mussarela/)
    ? '<path d="M-36 24L36 24 26-22z" fill="#f6d365" stroke="#d8ad35" stroke-width="2"/><circle cx="8" cy="8" r="5" fill="#e6b93a"/><circle cx="22" cy="14" r="3" fill="#e6b93a"/>'
    : tem(nome, /ovo/) ? ICONES.proteina('ovo') : '<rect x="-30" y="-16" width="60" height="34" rx="6" fill="#fbe7a1" stroke="#e2c46a" stroke-width="2"/><path d="M-20-6h40" stroke="#ffffffaa" stroke-width="4" stroke-linecap="round"/>',
  fruta: (nome) => {
    if (tem(nome, /banana/)) return '<path d="M-38-14c8 40 64 44 76 4-22 22-58 16-76-4z" fill="#f7d34a" stroke="#c9a224" stroke-width="2"/><path d="M-40-16l-6-8" stroke="#6d4c1d" stroke-width="5" stroke-linecap="round"/>';
    if (tem(nome, /laranja|tangerina|mexerica/)) return '<circle r="34" fill="#f39c12"/><circle r="28" fill="#fbc04f"/>' + Array.from({length: 8}, (_, i) => `<path d="M0 0L${(Math.cos(i * Math.PI / 4) * 26).toFixed(1)} ${(Math.sin(i * Math.PI / 4) * 26).toFixed(1)}" stroke="#f6e1a5" stroke-width="2.5"/>`).join('');
    if (tem(nome, /melancia/)) return '<path d="M-40-6a40 40 0 0 0 80 0z" fill="#3e8e41"/><path d="M-34-6a34 34 0 0 0 68 0z" fill="#e94b4b"/><circle cx="-10" cy="6" r="2.5" fill="#222"/><circle cx="8" cy="10" r="2.5" fill="#222"/>';
    if (tem(nome, /mamao|papaia|melao/)) return '<path d="M-40 0a40 24 0 0 0 80 0a40 24 0 0 0-80 0z" fill="#f28c38" stroke="#5e8f3a" stroke-width="4"/><ellipse rx="16" ry="8" fill="#e46f22"/>';
    const cor = tem(nome, /pera|goiaba|limao/) ? '#9ccc65' : tem(nome, /uva/) ? '#6b2d5c' : '#d63031';
    return `<circle cy="6" r="32" fill="${cor}"/><ellipse cx="-12" cy="-6" rx="9" ry="5" fill="#ffffff55" transform="rotate(-35 -12 -6)"/><path d="M0-26l4-12" stroke="#6d4c1d" stroke-width="4" stroke-linecap="round"/><ellipse cx="14" cy="-32" rx="10" ry="5" fill="#5e9e3a"/>`;
  },
  bebida: (nome) => {
    const cor = tem(nome, /cafe com leite|pingado/) ? '#b98a5f' : tem(nome, /cafe/) ? '#4a2c1d' : tem(nome, /achocolatado|chocolate/) ? '#6b3e26'
      : tem(nome, /\bleite\b/) ? '#f5efe4' : tem(nome, /\bcha\b|mate/) ? '#c58a3a' : tem(nome, /uva|acai/) ? '#6a2a5e' : tem(nome, /laranja|tangerina/) ? '#f5a623'
        : tem(nome, /maracuja|abacaxi|manga/) ? '#f2c94c' : tem(nome, /limao/) ? '#bcd96a' : tem(nome, /acerola|morango|melancia|hibisco/) ? '#d93a45'
          : tem(nome, /goiaba|pitanga/) ? '#ef7f78' : tem(nome, /caju|caja/) ? '#f4b55a' : '#f0a04b';
    if (tem(nome, /cafe|\bcha\b|achocolatado|\bleite\b/)) return `<path d="M-30-14h52v18c0 18-12 30-26 30s-26-12-26-30z" fill="#fff" stroke="#c9d3de" stroke-width="2"/><ellipse cx="-4" cy="-14" rx="26" ry="6" fill="${cor}"/><path d="M22-6c14 0 14 18 0 18" stroke="#c9d3de" stroke-width="5" fill="none"/><path d="M-12-26c-4-6 4-8 0-14M2-26c-4-6 4-8 0-14" stroke="#b8c4d0" stroke-width="3" fill="none" stroke-linecap="round"/>`;
    return `<path d="M-24-34h48l-6 66h-36z" fill="#eef4fa" stroke="#c9d3de" stroke-width="2"/><path d="M-21-14h42l-4 44h-34z" fill="${cor}"/><path d="M-14-30l4 56" stroke="#ffffff99" stroke-width="4" stroke-linecap="round"/>`;
  },
  sobremesa: (nome) => {
    if (tem(nome, /banana|maca|laranja|tangerina|mamao|melancia|melao|abacaxi|uva|goiaba|pera|fruta|mexerica/)) return ICONES.fruta(nome);
    if (tem(nome, /pudim|flan/)) return '<path d="M-34 26h68l-10-40h-48z" fill="#e7b25f"/><ellipse cy="-14" rx="24" ry="7" fill="#a65d1f"/><path d="M-24-12c0 8 4 14 2 22M14-12c2 8-2 14 0 20" stroke="#a65d1f" stroke-width="5" fill="none" stroke-linecap="round"/><ellipse cy="26" rx="40" ry="6" fill="#dfe6ee"/>';
    if (tem(nome, /gelatina/)) return [[-16, 10], [14, 12], [0, -14]].map(([x, y]) => `<rect x="${x - 14}" y="${y - 14}" width="28" height="28" rx="6" fill="${tem(nome, /uva/) ? '#7b2d6c' : tem(nome, /limao/) ? '#8bc34a' : '#e74c3c'}" opacity=".9"/><rect x="${x - 9}" y="${y - 10}" width="8" height="5" rx="2" fill="#ffffff66"/>`).join('');
    const cor = tem(nome, /chocolate|brigadeiro/) ? '#5a3221' : tem(nome, /maracuja/) ? '#f2d16b' : tem(nome, /arroz doce|canjica/) ? '#f6efdc' : '#c88e4f';
    return `<path d="M-30-6h60l-8 38h-44z" fill="#eef4fa" stroke="#c9d3de" stroke-width="2"/><path d="M-30-6c2-16 16-24 30-24s28 8 30 24z" fill="${cor}"/><circle cx="6" cy="-30" r="6" fill="#d63031"/>`;
  },
  molho: (nome) => {
    const cor = tem(nome, /vinagrete/) ? '#e5463b' : tem(nome, /iogurte|mostarda|mel/) ? '#f2d16b' : tem(nome, /pesto|ervas|verde/) ? '#6aa84f' : '#e0c06d';
    return `<ellipse cy="10" rx="36" ry="22" fill="#fff" stroke="#c9d3de" stroke-width="2"/><ellipse cy="6" rx="28" ry="14" fill="${cor}"/>`
      + (tem(nome, /vinagrete/) ? '<rect x="-14" y="0" width="7" height="7" fill="#7cc35b"/><rect x="6" y="4" width="7" height="7" fill="#f2d16b"/>' : '<ellipse cx="-8" cy="2" rx="8" ry="3" fill="#ffffff77"/>');
  },
};

export function icone(grupo: string, item: Item | null): string {
  const chave = ICONES[grupo] ? grupo : ICONES[item?.categoria || ''] ? item!.categoria : grupoDe(item?.categoria || grupo);
  const corpo = !item ? '<circle r="30" fill="none" stroke="#b8c4d0" stroke-width="4" stroke-dasharray="8 8"/>'
    : (ICONES[chave] || ICONES.guarnicao)(item.nome);
  return `<svg viewBox="-56 -56 112 112" aria-hidden="true">${corpo}</svg>`;
}

/* ---------- o prato inteiro ---------- */

export interface OpcoesPrato {
  grupos: string[];                         // porções do prato, na ordem do relógio
  escolha: Record<string, Item | null>;     // item de cada grupo (null: lugar vazio)
  extras: Item[];                           // acompanhamentos escolhidos (potinhos na borda)
  selecionado?: string | null;              // grupo tocado
  carregando?: boolean;
  nomes?: boolean;                          // pílulas com o nome em cima de cada porção
}

// Potinhos (refresco, sobremesa, molho) nos cantos, fora da borda, para não cobrir os nomes.
const POTES = [45, 135, -45];
// Quem fica por cima quando as porções se encostam: a proteína por último, como no modelo.
const ORDEM = ['arroz', 'feijao', 'legume', 'guarnicao', 'salada', 'proteina', 'pao', 'complemento', 'fruta'];

/* Nome em cima de cada alimento: pílula pequena de uma linha, no meio do montinho, como as
   etiquetas dos apps que reconhecem a comida na foto (Foodvisor e afins). Fica tudo dentro do prato,
   perto do que nomeia, sem espalhar pela tela. O nome é encurtado no primeiro complemento
   ("Macarrão ao alho e óleo" -> "Macarrão"); o nome inteiro está no cartão "Troque por" e ao tocar.
   Se duas pílulas se encostam, elas se afastam ("nudge", como o avoid-overlap do Washington Post),
   mas sem sair de cima da própria porção. */
const LETRA_NOME = 6.5, ALT_TAG = 22, MAX_LETRAS = 16;

export interface Etiqueta {grupo: string; cx: number; cy: number; r: number; x: number; y: number; w: number; texto: string; cor: string}

export function nomeCurto(nome: string): string {
  if (nome.length <= MAX_LETRAS) return nome;
  const corte = nome.split(/,| ao | à | com | de | e | no | na | com /i)[0].trim();
  if (corte.length >= 4 && corte.length <= MAX_LETRAS) return corte;
  const palavras = nome.split(/\s+/);
  let t = '';
  for (const p of palavras) { if (`${t} ${p}`.trim().length > MAX_LETRAS) break; t = `${t} ${p}`.trim(); }
  return t || `${nome.slice(0, MAX_LETRAS - 1)}…`;
}

export function arrumarEtiquetas(lista: Etiqueta[]): Etiqueta[] {
  for (let volta = 0; volta < 300; volta++) {
    let mexeu = false;
    for (let i = 0; i < lista.length; i++) {
      for (let j = i + 1; j < lista.length; j++) {
        const a = lista[i], b = lista[j];
        const sx = (a.w + b.w) / 2 + 4 - Math.abs(b.x - a.x), sy = ALT_TAG + 4 - Math.abs(b.y - a.y);
        if (sx <= 0 || sy <= 0) continue;
        mexeu = true;
        if (sy <= sx) { const m = sy / 2 + .3, d = b.y >= a.y ? 1 : -1; a.y -= m * d; b.y += m * d; }
        else { const m = sx / 2 + .3, d = b.x >= a.x ? 1 : -1; a.x -= m * d; b.x += m * d; }
      }
    }
    for (const e of lista) {
      // Preso em cima da própria porção.
      const dx = e.x - e.cx, dy = e.y - e.cy, d = Math.hypot(dx, dy), max = e.r * .55;
      if (d > max) { e.x = e.cx + dx / d * max; e.y = e.cy + dy / d * max; }
    }
    if (!mexeu) break;
  }
  return lista.map((e) => ({...e, x: n(e.x), y: n(e.y)}));
}

function desenharEtiqueta(e: Etiqueta): string {
  const x0 = n(e.x - e.w / 2), y0 = n(e.y - ALT_TAG / 2);
  return `<g class="ru-tag" data-grupo="${e.grupo}">`
    + `<rect x="${x0}" y="${y0}" width="${n(e.w)}" height="${ALT_TAG}" rx="${ALT_TAG / 2}" class="ru-tag-fundo"/>`
    + `<circle cx="${n(x0 + 11)}" cy="${e.y}" r="4" fill="${e.cor}"/>`
    + `<text x="${n(x0 + 19)}" y="${n(e.y + 4.2)}" class="ru-tag-nome">${esc(e.texto)}</text></g>`;
}

export const COR_GRUPO: Record<string, string> = {salada: '#5aa83f', proteina: '#c98b4a', feijao: '#7b3a22', arroz: '#c9bfa6', legume: '#3f8f34',
  guarnicao: '#e9b543', pao: '#d9993f', complemento: '#e6b93a', fruta: '#e94b4b'};

export function desenharPrato(o: OpcoesPrato): string {
  const lista = pilhas(o.grupos);
  const ordenadas = [...lista].sort((a, b) => ORDEM.indexOf(a.grupo) - ORDEM.indexOf(b.grupo));
  const etiquetas: Etiqueta[] = [];
  let comida = '', vazios = '';
  for (const p of ordenadas) {
    const item = o.escolha[p.grupo];
    const nomeGrupo = NOME_GRUPO[p.grupo] || p.grupo;
    if (!item) {
      vazios += `<g class="ru-fatia ru-vazio${o.carregando ? ' ru-vazio--carregando' : ''}" data-grupo="${p.grupo}"`
        + (o.carregando ? '>' : ` tabindex="0" role="button" aria-label="${esc(`${nomeGrupo}: sem item. Toque para escolher`)}">`)
        + `<path fill="#f7f9fb" stroke="#b8c4d0" stroke-width="2.5" stroke-dasharray="8 8" d="${forma({...p, r: n(p.r * .82)})}"/>`
        + (o.carregando ? '' : `<text x="${p.cx}" y="${p.cy + 5}">${esc(nomeGrupo)}</text>`) + '</g>';
      continue;
    }
    comida += `<g class="ru-fatia${o.selecionado === p.grupo ? ' ru-fatia--sel' : ''}" data-grupo="${p.grupo}" tabindex="0" role="button"`
      + ` aria-label="${esc(`${nomeGrupo}: ${item.nome}. Toque para trocar`)}">`
      + comidaDaFatia(p, item)
      + `<path class="ru-fatia-borda" fill="none" stroke="transparent" stroke-width="5" d="${forma({...p, r: n(p.r * 1.02)})}"/></g>`;
    const texto = nomeCurto(item.nome);
    // Um pouco para fora do centro do prato: as pílulas não se amontoam no meio.
    const mx = n(p.cx + (p.cx - C) * .18), my = n(p.cy + (p.cy - C) * .18);
    etiquetas.push({grupo: p.grupo, cx: mx, cy: my, r: p.r, x: mx, y: my, w: texto.length * LETRA_NOME + 28, texto, cor: COR_GRUPO[p.grupo] || '#8b9bb0'});
  }
  // Nomes em cima da comida só se pedidos: a tela usa a legenda abaixo do prato.
  const arrumadas = o.carregando || !o.nomes ? [] : arrumarEtiquetas(etiquetas);
  const nomes = arrumadas.map(desenharEtiqueta).join('');
  const potes = o.extras.slice(0, POTES.length).map((item, i) => {
    const [x, y] = ponto(POTES[i], R_PRATO + 30);
    const escala = item.categoria === 'bebida' ? .62 : .55;
    return `<g class="ru-pote" transform="translate(${x} ${y})" aria-hidden="true"><circle r="33" class="ru-pote-fundo"/>`
      + `<g transform="scale(${escala})">${ilustracao(item.categoria, item.nome)}</g></g>`;
  }).join('');
  return `<svg class="ru-svg" viewBox="-16 -16 432 432" text-rendering="geometricPrecision" role="group" aria-label="Prato montado com o cardápio">`
    + '<defs><radialGradient id="ru-g-aba" cx="45%" cy="40%" r="60%"><stop offset="70%" stop-color="#ffffff"/><stop offset="100%" stop-color="#e3e9f0"/></radialGradient>'
    + '<filter id="ru-borrao" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="3"/></filter></defs>'
    + `<circle cx="${C + 6}" cy="${C + 12}" r="${R_PRATO}" fill="#001a33" opacity=".10"/>`
    + `<circle cx="${C}" cy="${C}" r="${R_PRATO}" fill="url(#ru-g-aba)" stroke="#dbe2ea" stroke-width="2"/>`
    + `<circle cx="${C}" cy="${C}" r="${R_COMIDA + 12}" fill="#f4f7fa" stroke="#e6ebf1" stroke-width="3"/>`
    + vazios + comida + potes + `<g class="ru-nomes">${nomes}</g>` + '</svg>';
}
