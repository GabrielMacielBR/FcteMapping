/* Tela /ru: o que tem no RU agora (ou na próxima refeição), montado num prato.

   Uma coluna só, de cima para baixo: dia e refeição (com o horário) no topo; o prato grande no
   meio (3D com Three.js, prato3d.ts; sem WebGL, o desenho em SVG de prato.ts); a lista "No prato"
   (tocar troca o item do grupo, ou tira); os acompanhamentos em chips; e uma barra fixa embaixo
   com "Como chegar ao RU". A escolha fica guardada neste aparelho, por dia e refeição.

   Dados: GET /api/ru/cardapio (backend/ru.py), que consulta o RUmo (Grupo 04). Sem item
   reconhecido, o prato fica vazio e o texto do RUmo aparece nas fontes: a tela não inventa comida.
   URL: ?data=AAAA-MM-DD&refeicao=almoco fixa o que está na tela; ?hora=HH:MM simula outra hora;
   ?exemplo=1 usa o cardápio de demonstração do servidor. */
import {$, el} from '../shared/dom.ts';
import {registrarServiceWorker} from '../shared/sw-registro.ts';
import {miltonSvg} from '../campus/milton.ts';
import {preencherGuia} from '../pets/guia.ts';
import {EXTRAS, GRUPOS_DESJEJUM, GRUPOS_PRATO, NOME_GRUPO, desenharPrato, grupoDe, icone, type Item} from './prato.ts';
import type {Prato3D} from './prato3d.ts';

interface Fonte {n: number; titulo?: string; orgao?: string; pagina?: number | string | null; url?: string}
interface Refeicao {id: string; nome: string; inicio: string; fim: string; servida?: boolean}
interface Resposta {
  unidade: string; titulo: string; predio: string; agora: string; simulado: boolean;
  data: string; dia_semana: string; refeicao: Refeicao; refeicoes: Refeicao[];
  situacao: {estado: string; texto: string; minutos: number | null};
  categorias: Record<string, string>; setores: string[];
  cardapio: {origem: string; itens: Item[]; texto: string; fontes: Fonte[]; alertas: string[]; encontrou_base: boolean;
    indisponivel: boolean; aviso?: string};
  horarios: {aviso: string; fontes: {titulo: string; orgao?: string; url: string}[]};
  links: {mapa: string; rota: string; milton: string};
}

const params = new URLSearchParams(location.search);
const EXEMPLO = params.get('exemplo') === '1';
const estado = {
  data: params.get('data'), refeicao: params.get('refeicao'), hora: params.get('hora'),
  dados: null as Resposta | null,
  escolha: {} as Record<string, number | null>,   // grupo -> índice em cardapio.itens (null: sem)
  extras: new Set<number>(),                      // acompanhamentos no prato
};
let pedido = 0;
let prato3d: Prato3D | null = null;

const DIAS_CURTOS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const hojeISO = () => new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Sao_Paulo'}).format(new Date());
const somarDias = (iso: string, dias: number) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
};
const diaDaSemana = (iso: string) => new Date(`${iso}T12:00:00Z`).getUTCDay();
const ICONE_REFEICAO: Record<string, string> = {
  desjejum: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10h12v4a5 5 0 01-5 5H9a5 5 0 01-5-5z"/><path d="M16 11h1.5a2.5 2.5 0 010 5H16M8 3c-1 1.5 1 2.5 0 4M12 3c-1 1.5 1 2.5 0 4"/></svg>',
  almoco: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4.5"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/></svg>',
  jantar: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z"/></svg>',
};

/* ---------- grupos do cardápio ---------- */

const itens = () => estado.dados?.cardapio.itens || [];
const desjejum = () => estado.dados?.refeicao.id === 'desjejum';
const gruposDoPrato = () => (desjejum() ? GRUPOS_DESJEJUM : GRUPOS_PRATO);

function indicesDo(grupo: string): number[] {
  return itens().map((item, i) => [item, i] as const).filter(([item]) => grupoDe(item.categoria) === grupo).map(([, i]) => i)
    // Proteína: o prato principal vem antes da opção vegetariana.
    .sort((a, b) => Number(itens()[a].categoria === 'vegetariano') - Number(itens()[b].categoria === 'vegetariano'));
}

function indicesExtras(): number[] {
  const doPrato = new Set(gruposDoPrato());
  return itens().map((item, i) => [item, i] as const)
    .filter(([item]) => !doPrato.has(grupoDe(item.categoria)) && (EXTRAS.includes(item.categoria) || !GRUPOS_PRATO.includes(grupoDe(item.categoria))))
    .map(([, i]) => i);
}

const escolhido = (g: string): Item | null => (estado.escolha[g] ?? null) === null ? null : itens()[estado.escolha[g]!];
const chaveSalva = () => `ru-prato:${estado.dados?.data}:${estado.dados?.refeicao.id}`;

function escolhaInicial(): void {
  estado.escolha = {};
  estado.extras = new Set(indicesExtras());
  for (const g of gruposDoPrato()) estado.escolha[g] = indicesDo(g)[0] ?? null;
  // Prato montado antes neste aparelho: volta igual (pelo nome, que sobrevive à cache).
  try {
    const salvo = JSON.parse(localStorage.getItem(chaveSalva()) || 'null');
    if (!salvo) return;
    for (const g of gruposDoPrato()) {
      if (!(g in (salvo.escolha || {}))) continue;
      const nome = salvo.escolha[g];
      const i = nome === null ? null : itens().findIndex((x) => x.nome === nome);
      if (i === null || (i >= 0 && grupoDe(itens()[i].categoria) === g)) estado.escolha[g] = i;
    }
    if (Array.isArray(salvo.extras)) estado.extras = new Set(indicesExtras().filter((i) => salvo.extras.includes(itens()[i].nome)));
  } catch { /* nada salvo */ }
}

function guardar(): void {
  try {
    localStorage.setItem(chaveSalva(), JSON.stringify({
      escolha: Object.fromEntries(gruposDoPrato().map((g) => [g, escolhido(g)?.nome ?? null])),
      extras: [...estado.extras].map((i) => itens()[i].nome)}));
  } catch { /* modo privado */ }
}

/* ---------- Milton (regras, sem LLM: só o que está no cardápio) ---------- */

function sugestao(): string {
  const d = estado.dados;
  if (!d) return 'Consultando o cardápio…';
  if (!itens().length) {
    return d.cardapio.indisponivel ? 'O RUmo está fora do ar. Assim que ele voltar, eu monto o prato.'
      : d.refeicoes.find((r) => r.id === d.refeicao.id)?.servida === false ? `Não tem ${d.refeicao.nome.toLowerCase()} neste dia.`
        : 'Ainda não há cardápio para esta refeição.';
  }
  if (desjejum()) {
    const falta = GRUPOS_DESJEJUM.find((g) => !escolhido(g) && indicesDo(g).length);
    return falta ? `Que tal ${itens()[indicesDo(falta)[0]].nome.toLowerCase()}?` : 'Café da manhã completo!';
  }
  const prot = escolhido('proteina');
  const salada = indicesDo('salada');
  if (!escolhido('salada') && salada.length) return `Faltou a salada: hoje tem ${itens()[salada[0]].nome.toLowerCase()}.`;
  if (!prot && indicesDo('proteina').length) return `Sem proteína? Hoje tem ${itens()[indicesDo('proteina')[0]].nome.toLowerCase()}.`;
  if (prot?.categoria === 'vegetariano') return `Boa escolha! Opção vegetariana: ${prot.nome.toLowerCase()}.`;
  const veg = indicesDo('proteina').find((i) => itens()[i].categoria === 'vegetariano');
  const base = ['salada', 'proteina', 'feijao', 'arroz'].every((g) => escolhido(g) || !indicesDo(g).length);
  if (base && veg !== undefined) return `Prato equilibrado. Se preferir, a vegetariana é ${itens()[veg].nome.toLowerCase()}.`;
  return base ? 'Prato equilibrado. Bom apetite!' : 'Prato montado. Bom apetite!';
}

function alergenos(): string[] {
  const todos = [...gruposDoPrato().map(escolhido), ...[...estado.extras].map((i) => itens()[i])]
    .filter(Boolean).flatMap((i) => i!.tags || []).filter((t) => !/vegan|vegetar/.test(t));
  return [...new Set(todos)];
}

/* ---------- topo: dia, refeição e situação ---------- */

function pintarTopo(): void {
  const d = estado.dados, hoje = hojeISO(), base = d?.data || estado.data || hoje;
  const dias = Array.from({length: 8}, (_, k) => somarDias(hoje, k - 1));
  $('ru-dias').replaceChildren(...dias.map((x) => {
    const sem = diaDaSemana(x), fds = sem === 0 || sem === 6;
    return el('button', {type: 'button', role: 'tab', class: `ru-dia${fds ? ' fds' : ''}`, 'aria-selected': String(x === base),
      onclick: () => { if (x === base) return; estado.data = x; carregar(); }},
    el('small', {}, x === hoje ? 'Hoje' : DIAS_CURTOS[sem]), el('strong', {}, String(Number(x.slice(8, 10)))));
  }));
  const refeicoes = d?.refeicoes || [];
  $('ru-refeicoes').replaceChildren(...refeicoes.map((r) => {
    const b = el('button', {type: 'button', role: 'tab', class: 'ru-ref', 'aria-selected': String(r.id === d!.refeicao.id),
      onclick: () => { if (r.id === d!.refeicao.id) return; estado.refeicao = r.id; estado.data = d!.data; carregar(); }},
    el('span', {class: 'ru-ref-icone', 'aria-hidden': 'true'}), el('strong', {}, r.nome), el('small', {}, `${r.inicio}–${r.fim}`));
    b.querySelector('.ru-ref-icone')!.innerHTML = ICONE_REFEICAO[r.id] || '';
    return b;
  }));
}

/* ---------- prato, lista e acompanhamentos ---------- */

function pintarPrato(): void {
  const d = estado.dados;
  const grupos = d ? gruposDoPrato() : GRUPOS_PRATO;
  const opcoes = {grupos, escolha: Object.fromEntries(grupos.map((g) => [g, d ? escolhido(g) : null])),
    extras: [...estado.extras].sort((a, b) => a - b).map((i) => itens()[i])};
  if (prato3d) { if (d) prato3d.atualizar(opcoes); }
  else $('ru-prato').innerHTML = desenharPrato({...opcoes, carregando: !d});
}

const etiqueta = (t: string) => el('span', {class: `ru-etq${/vegan|vegetar/.test(t) ? ' verde' : ''}`}, t);

function pintarLista(): void {
  const d = estado.dados;
  if (!d) {
    $('ru-lista').replaceChildren(...Array.from({length: 4}, () => el('li', {class: 'ru-linha ru-linha--esqueleto', 'aria-hidden': 'true'})));
    return;
  }
  const grupos = gruposDoPrato().filter((g) => indicesDo(g).length);
  if (!grupos.length) {
    $('ru-lista').replaceChildren(el('li', {class: 'ru-vazia'}, sugestao()));
    return;
  }
  $('ru-lista').replaceChildren(...grupos.map((g) => {
    const item = escolhido(g), opcoes = indicesDo(g).length;
    const b = el('button', {type: 'button', class: `ru-linha${item ? '' : ' sem'}`,
      'aria-label': `${NOME_GRUPO[g]}: ${item ? item.nome : 'nenhum'}. Trocar`,
      onclick: () => abrirTroca(g), onmouseenter: () => prato3d?.destacar(g), onmouseleave: () => prato3d?.destacar(null),
      onfocus: () => prato3d?.destacar(g), onblur: () => prato3d?.destacar(null)},
    el('span', {class: 'ru-linha-icone'}),
    el('span', {class: 'ru-linha-texto'},
      el('small', {}, item?.categoria === 'vegetariano' ? 'Proteína · vegetariana' : NOME_GRUPO[g]),
      el('strong', {}, item ? item.nome : `Sem ${NOME_GRUPO[g].toLowerCase()}`),
      item?.tags?.length ? el('span', {class: 'ru-etqs'}, ...item.tags.map(etiqueta)) : null),
    el('span', {class: 'ru-linha-trocar'}, opcoes > 1 ? `${opcoes} opções` : 'Trocar',
      el('svg', {viewBox: '0 0 24 24', 'aria-hidden': 'true'})));
    b.querySelector('.ru-linha-icone')!.innerHTML = icone(g, item);
    b.querySelector('.ru-linha-trocar svg')!.outerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
    return el('li', {}, b);
  }));
}

function pintarAcompanhamentos(): void {
  const extras = indicesExtras();
  $('ru-bloco-acomp').hidden = !extras.length;
  $('ru-acomp').replaceChildren(...extras.map((i) => {
    const item = itens()[i], no = estado.extras.has(i);
    const b = el('button', {type: 'button', class: `ru-linha ru-linha--chip${no ? '' : ' sem'}`, 'aria-pressed': String(no),
      onclick: () => { encerrarEntrada(); if (no) estado.extras.delete(i); else estado.extras.add(i); guardar(); atualizar(); }},
    el('span', {class: 'ru-linha-icone'}),
    el('span', {class: 'ru-linha-texto'}, el('small', {}, estado.dados!.categorias[item.categoria] || item.categoria), el('strong', {}, item.nome)),
    el('span', {class: 'ru-check', 'aria-hidden': 'true'}, no ? '✓' : '+'));
    b.querySelector('.ru-linha-icone')!.innerHTML = icone(item.categoria, item);
    return el('li', {}, b);
  }));
}

function atualizar(): void {
  pintarPrato();
  pintarLista();
  pintarAcompanhamentos();
  $('ru-sugestao-texto').textContent = sugestao();
  const alerg = estado.dados ? alergenos() : [];
  $('ru-alergenos').hidden = !alerg.length;
  $('ru-alergenos').replaceChildren(el('strong', {}, 'Seu prato contém: '), alerg.join(' · '));
}

function pintar(): void {
  const d = estado.dados!;
  document.title = `${d.refeicao.nome} · RU Gama`;
  const avisos = [d.cardapio.aviso, d.cardapio.alertas?.length ? `Confira na fonte: ${d.cardapio.alertas.join(', ')} não aparece nos trechos usados.` : ''].filter(Boolean);
  $('ru-aviso').hidden = !avisos.length;
  $('ru-aviso').textContent = avisos.join(' ');
  $('ru-rota').href = d.links.rota;
  $('ru-mapa').href = d.links.mapa;
  const quando = d.data === hojeISO() ? 'hoje' : `em ${d.data.slice(8, 10)}/${d.data.slice(5, 7)}`;
  $('ru-milton').href = `/?pergunta=${encodeURIComponent(`O que tem no ${d.refeicao.nome.toLowerCase()} do RU ${quando}?`)}`;
  $('ru-fontes').replaceChildren(...d.cardapio.fontes.map((f) => el('li', {value: f.n},
    f.url && /^https?:\/\//.test(f.url) ? el('a', {href: f.url, target: '_blank', rel: 'noopener noreferrer'}, f.titulo || 'Fonte') : (f.titulo || 'Fonte'),
    [f.orgao, f.pagina ? `p. ${f.pagina}` : ''].filter(Boolean).map((t) => ` · ${t}`).join(''))),
  ...d.horarios.fontes.map((f) => el('li', {}, el('a', {href: f.url, target: '_blank', rel: 'noopener noreferrer'}, f.titulo), ` · ${f.orgao || ''} (horários)`)));
  const texto = !itens().length && d.cardapio.encontrou_base ? d.cardapio.texto : '';
  $('ru-texto').hidden = !texto;
  $('ru-texto').replaceChildren(...texto.split('\n').filter((l) => l.trim()).map((l) => el('p', {}, l.replace(/\*\*/g, ''))));
  $('ru-horarios').textContent = d.horarios.aviso;
  // Mesma refeição (atualização dos 5 min): mantém o prato montado; outra: começa do cardápio.
  if (chaveSalva() !== ultimaChave || !itens().every((item, i) => ultimosNomes[i] === item.nome)) escolhaInicial();
  ultimaChave = chaveSalva();
  ultimosNomes = itens().map((i) => i.nome);
  pintarTopo();
  atualizar();
}
let ultimaChave = '';
let ultimosNomes: string[] = [];

/* ---------- folha de troca ---------- */

function abrirTroca(grupo: string): void {
  encerrarEntrada();
  const d = estado.dados;
  if (!d || !indicesDo(grupo).length) return;
  const atual = estado.escolha[grupo] ?? null;
  prato3d?.destacar(grupo);
  const opcao = (i: number | null) => {
    const item = i === null ? null : itens()[i];
    const b = el('button', {type: 'button', class: `ru-linha${atual === i ? ' atual' : ''}`, 'aria-pressed': String(atual === i),
      onclick: () => { estado.escolha[grupo] = i; guardar(); $('ru-folha').close(); atualizar(); }},
    el('span', {class: 'ru-linha-icone'}),
    el('span', {class: 'ru-linha-texto'},
      el('small', {}, item ? (item.categoria === 'vegetariano' ? 'Vegetariana' : d.categorias[item.categoria] || item.categoria) : 'Deixar sem'),
      el('strong', {}, item ? item.nome : `Sem ${NOME_GRUPO[grupo].toLowerCase()}`),
      item?.tags?.length ? el('span', {class: 'ru-etqs'}, ...item.tags.map(etiqueta)) : null),
    el('span', {class: 'ru-check', 'aria-hidden': 'true'}, atual === i ? '✓' : ''));
    b.querySelector('.ru-linha-icone')!.innerHTML = icone(grupo, item);
    return el('li', {}, b);
  };
  $('ru-folha-titulo').textContent = NOME_GRUPO[grupo];
  $('ru-folha-corpo').replaceChildren(el('ul', {class: 'ru-lista'}, ...indicesDo(grupo).map(opcao), opcao(null)));
  $('ru-folha').showModal();
}

/* ---------- dados ---------- */

/* silencioso: atualização dos 5 minutos. Não tampa o prato nem apaga a lista; só troca o que
   mudou quando a resposta chega (senão a tela piscava sozinha). */
async function carregar(silencioso = false): Promise<void> {
  const meu = ++pedido;
  if (!silencioso) {
    estado.dados = null;
    document.body.classList.add('ru-tampado');
    document.body.classList.remove('ru-servindo');
    $('ru-aviso').hidden = true;
    $('ru-sugestao-texto').textContent = 'Consultando o cardápio…';
    pintarTopo();
    atualizar();
  }
  const q = new URLSearchParams();
  if (estado.data) q.set('data', estado.data);
  if (estado.refeicao) q.set('refeicao', estado.refeicao);
  if (estado.hora) q.set('hora', estado.hora);
  const url = new URLSearchParams(q);
  if (EXEMPLO) { url.set('exemplo', '1'); q.set('simular', 'true'); }
  history.replaceState(null, '', `${location.pathname}${url.size ? `?${url}` : ''}`);
  try {
    const r = await fetch(`/api/ru/cardapio${q.size ? `?${q}` : ''}`, {credentials: 'same-origin'});
    const dados = await r.json().catch(() => ({}));
    if (meu !== pedido) return;
    if (!r.ok) {
      if (silencioso) return;
      falhou(r.status === 429 ? 'Muitas consultas seguidas. Espere alguns segundos.'
        : dados.offline ? 'Sem conexão e sem cardápio guardado.' : typeof dados.detail === 'string' ? dados.detail : 'Não consegui carregar o cardápio.');
      return;
    }
    estado.dados = dados as Resposta;
    if (r.headers.get('X-Offline-Cache') === 'true') estado.dados.cardapio.aviso = 'Sem internet: esta é a última cópia guardada.';
    const nova = chaveSalva() !== ultimaChave;
    // A tampa só sobe com o prato certo pronto: no F5 o 3D ainda pode estar baixando.
    await Promise.race([modoPronto, new Promise((ok) => setTimeout(ok, 2500))]);
    if (meu !== pedido) return;
    pintar();
    if (nova) apresentar(); else document.body.classList.remove('ru-tampado');
  } catch {
    if (meu === pedido && !silencioso) falhou('Sem conexão com o servidor.');
  }
}

function falhou(texto: string): void {
  document.body.classList.remove('ru-tampado');
  $('ru-sugestao-texto').textContent = texto;
  $('ru-lista').replaceChildren(el('li', {class: 'ru-vazia'}, texto, ' ', el('button', {class: 'u-btn', type: 'button', onclick: () => carregar()}, 'Tentar de novo')));
}

/* ---------- abertura: a tampa sobe, a comida cai no prato, sai vapor ---------- */

let fimAbertura: ReturnType<typeof setTimeout> | undefined;
let fimEntrada: ReturnType<typeof setTimeout> | undefined;
let modoPronto: Promise<void> = Promise.resolve();
const QUENTE = /arroz|feij|frango|carne|peixe|strogonoff|sopa|cafe|cha\b|leite|pure|macarr/i;

function apresentar(): void {
  const corpo = document.body;
  corpo.classList.remove('ru-servindo', 'ru-entrando');
  void corpo.offsetWidth;   // reinicia as animações de CSS
  corpo.classList.remove('ru-tampado');
  corpo.classList.add('ru-servindo', 'ru-entrando');
  corpo.classList.toggle('ru-quente', itens().some((i) => QUENTE.test(i.nome.normalize('NFD').replace(/[\u0300-\u036f]/g, ''))));
  prato3d?.apresentar(420);
  clearTimeout(fimAbertura);
  fimAbertura = setTimeout(() => corpo.classList.remove('ru-servindo'), 4200);
  clearTimeout(fimEntrada);
  fimEntrada = setTimeout(() => corpo.classList.remove('ru-entrando'), 2400);
}

/* Qualquer toque da pessoa encerra a entrada da lista: senão a lista redesenhada pela troca
   esperaria de novo o atraso da abertura e "sumiria" por um segundo. */
function encerrarEntrada(): void {
  clearTimeout(fimEntrada);
  document.body.classList.remove('ru-entrando');
}

/* ---------- modo 3D ou leve ---------- */
// 3D: Three.js (prato3d.ts), baixado só quando pedido. Leve: o desenho em SVG, sem WebGL nem
// download extra, para celular simples ou internet fraca. A escolha fica guardada no aparelho.

const MODO = 'ru-modo';
const temWebGL = (() => { try { return !!document.createElement('canvas').getContext('webgl2'); } catch { return false; } })();
let modo: '3d' | 'leve' = (() => {
  const salvo = localStorage.getItem(MODO);
  if (salvo === '3d' || salvo === 'leve') return salvo;
  const fraco = (navigator as Navigator & {deviceMemory?: number}).deviceMemory;
  return !temWebGL || (fraco !== undefined && fraco <= 2) ? 'leve' : '3d';
})();

async function aplicarModo(novo: '3d' | 'leve', guardarEscolha = false): Promise<void> {
  modo = novo;
  if (guardarEscolha) { try { localStorage.setItem(MODO, novo); } catch { /* modo privado */ } encerrarEntrada(); }
  $('ru-modo-3d').setAttribute('aria-checked', String(novo === '3d'));
  $('ru-modo-leve').setAttribute('aria-checked', String(novo === 'leve'));
  if (novo === 'leve') {
    prato3d?.destruir();
    prato3d = null;
    $('ru-prato3d').hidden = true;
    $('ru-prato').hidden = false;
    pintarPrato();
    if (guardarEscolha && estado.dados) apresentar();
    return;
  }
  if (!prato3d) {
    try {
      const {montarPrato3D} = await import('./prato3d.ts');
      if (modo !== '3d') return;   // trocou de novo enquanto baixava
      prato3d = montarPrato3D($('ru-prato3d'), (g) => abrirTroca(g));
    } catch (e) {
      console.warn('Prato 3D indisponível, fica o modo leve:', e);
    }
  }
  if (!prato3d) { $('ru-modo-3d').disabled = true; void aplicarModo('leve'); return; }
  $('ru-prato3d').hidden = false;
  $('ru-prato').hidden = true;
  if (estado.dados && !document.body.classList.contains('ru-tampado')) { pintarPrato(); if (guardarEscolha) apresentar(); }
}

/* ---------- eventos ---------- */

$('ru-folha-fechar').addEventListener('click', () => $('ru-folha').close());
$('ru-folha').addEventListener('click', (ev) => { if (ev.target === $('ru-folha')) $('ru-folha').close(); });
$('ru-folha').addEventListener('close', () => prato3d?.destacar(null));
$('ru-prato').addEventListener('click', (ev) => {
  const g = (ev.target as Element).closest<SVGGElement>('.ru-fatia, .ru-tag')?.dataset.grupo;
  if (g) abrirTroca(g);
});
$('ru-prato').addEventListener('keydown', (ev) => {
  const g = (ev.target as Element).closest<SVGGElement>('.ru-fatia')?.dataset.grupo;
  if (g && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); abrirTroca(g); }
});
$('ru-milton-av').innerHTML = miltonSvg(40);
$('ru-modo-3d').addEventListener('click', () => { if (modo !== '3d') void aplicarModo('3d', true); });
$('ru-modo-leve').addEventListener('click', () => { if (modo !== 'leve') void aplicarModo('leve', true); });
if (!temWebGL) { $('ru-modo-3d').disabled = true; $('ru-modo-3d').title = 'Este aparelho não tem 3D (WebGL)'; }

// Na refeição da vez, a situação ("abre em 12 min") se atualiza a cada 5 minutos. O cardápio
// vem da cache do servidor (não gasta consulta ao RUmo) e o prato montado é mantido.
setInterval(() => {
  if (estado.data || estado.refeicao || estado.hora || document.visibilityState !== 'visible' || $('ru-folha').open) return;
  carregar(true);
}, 5 * 60 * 1000);

// O prato do modo escolhido já fica no lugar (escondido pela tampa) antes dos dados chegarem.
$('ru-prato').hidden = modo === '3d';
$('ru-prato3d').hidden = modo !== '3d';
modoPronto = aplicarModo(modo);
carregar();
registrarServiceWorker();
preencherGuia();
