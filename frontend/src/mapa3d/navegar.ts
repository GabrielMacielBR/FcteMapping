/* Busca, detalhe, rotas a pé, GPS e botões do mapa no motor Three.js.
   Usa os mesmos painéis do index.html que o campus.ts (MapLibre) usa (#busca, #v-lista,
   #v-detalhe, #v-rota, #v-mira, botões da lateral) e o mesmo motor de rotas (rotas.ts, num
   Web Worker): a lógica do A* não muda de um motor para o outro, só o desenho.
   Links: #rota=origem|destino[|a], #predio, #predio/sala e #aqui=lat,lng. */
import type {Mapa3D, TrechoRota} from './cena.ts';
import {paraLocal} from './geo.ts';
import type {Alvo, Linha, ResultadoRota, Rota} from '../campus/rotas.ts';
import {entenderFrase, lerHashRota, montarHashRota} from '../campus/rotavista.ts';
import {criarGpsCampus} from '../campus/gps.ts';
import {registrarNavegacaoChat} from '../campus/navegacao_chat.ts';
import {infoDe} from '../shared/ambientes.ts';
import {iconeHtml} from '../shared/icone-ambiente.ts';
import {tipoDoPredio} from '../campus/predios_icones.ts';
import {imgFigma} from '../ui/figma-urls.ts';
import {miltonSvg} from '../ui/milton.ts';
import type {Colecao, Feicao, LngLat, Planta} from '../shared/tipos.ts';
import {alturaDoConteudo, alturaFolhaInicio} from '../shared/folha-inicio.ts';
import {PROTOTIPO} from '../app/prototipo.ts';
import {marcarSalaAberta} from '../shared/sala-aberta.ts';
import {dicaDoPredio, preencherDestino} from '../shared/destino.ts';
import {MANOBRA} from '../shared/manobra.ts';
import {guia} from '../pets/guia.ts';

type Ponta = Alvo & {nome: string};
interface Item {
  rotulo: string; extra: string; icone: string; chave: string; limpa: string;
  alvo: Ponta; centro: LngLat; predio: string; sala?: string; andar?: number;
}
type Vista = 'v-inicio' | 'v-lista' | 'v-detalhe' | 'v-rota' | 'v-mira';
interface SpeechRecognitionLike {
  lang: string; start(): void;
  onresult: ((ev: {results: ArrayLike<ArrayLike<{transcript: string}>>}) => void) | null;
  onend: (() => void) | null; onerror: (() => void) | null;
}

const $ = (id: string) => document.getElementById(id) as HTMLElement;
const semAcento = (t: string) => (t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const limpar = (t: string) => semAcento(t).replace(/[^a-z0-9]/g, '');
const LARGO = matchMedia('(min-width: 900px)');
const distTexto = (m: number) => (m < 1000 ? `${Math.max(5, Math.round(m / 5) * 5)} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`);
const metros = ([a, b]: LngLat, [c, d]: LngLat) => Math.hypot((c - a) * 111320 * Math.cos((b * Math.PI) / 180), (d - b) * 110574);

function anelDe(f: Feicao): LngLat[] {
  const g = f.geometry as {type: string; coordinates: unknown};
  if (g.type === 'Polygon') return (g.coordinates as LngLat[][])[0];
  if (g.type === 'MultiPolygon') return (g.coordinates as LngLat[][][])[0][0];
  return [];
}
const centroDe = (anel: LngLat[]): LngLat => {
  const xs = anel.map((p) => p[0]), ys = anel.map((p) => p[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
};

/* Atalhos (os mesmos do mapa MapLibre). */
const ATALHOS: {nome: string; cats: string[]; filtro?: RegExp; icone: string}[] = [
  {nome: 'Banheiros', cats: ['banheiro'], icone: 'wc'},
  {nome: 'Lanche e copa', cats: ['convivencia'], icone: 'cafe'},
  {nome: 'Salas de aula', cats: ['sala'], filtro: /aula/i, icone: 'sala'},
  {nome: 'Laboratórios', cats: ['laboratorio'], icone: 'laboratorio'},
  {nome: 'Escadas', cats: ['escada'], icone: 'escada'},
  {nome: 'Acessível', cats: ['elevador', 'rampa'], icone: 'elevador'},
];

/* Ícone de cada passo da rota (do Figma; rampa sem ícone no Figma fica com o desenho antigo). */
function iconePasso(icone: string): string {
  return imgFigma(`acoes/${MANOBRA[icone] || 'seguir-reto'}`, 22);
}

export function instalarNavegacao(mapa: Mapa3D, focarSala: (predio: string, codigo: string) => void): {abrirPredio: (id: string) => boolean} {
  let campus: Colecao | null = null;
  const plantas = new Map<string, Planta>();
  let predioNaFicha: Item | null = null;   // prédio da ficha aberta (preencherPredio)
  let indice: Item[] = [];
  let escolhendo: 'origem' | 'destino' | null = null;
  let rota: {origem: Ponta | null; destino: Ponta | null; acessivel: boolean; resultado: Rota | null} | null = null;
  let historico: Vista[] = [];
  let navegando = false, vez = 0;

  /* ---------------------------------------------------------------- folha (painel) */
  const VISTAS: Vista[] = ['v-inicio', 'v-lista', 'v-detalhe', 'v-rota', 'v-mira'];
  // Recolhida, a folha mostra o início inteiro (Figma 39:1013: próxima aula, dica, botão e os
  // cartões do dia), até 55% da tela; o resto rola.
  const alturaInicio = () => alturaFolhaInicio(120);
  type Altura = 'mini' | 'baixo' | 'meio' | 'alto';
  // mini: só a alça aparece e o mapa fica livre (arrastando para baixo ou tocando na alça).
  const ALTURA_PX: Record<Altura, () => number> = {mini: () => 52, baixo: () => alturaInicio(), meio: () => innerHeight * .5, alto: () => innerHeight - 170};
  function altura(nome: Altura) {
    const painel = $('painel');
    painel.dataset.altura = nome;
    painel.style.removeProperty('height');
    if (LARGO.matches) { document.documentElement.style.removeProperty('--folha'); return; }
    document.documentElement.style.setProperty('--folha', `${Math.round(ALTURA_PX[nome]())}px`);
    document.body.classList.toggle('folha-aberta', nome === 'meio' || nome === 'alto');
    document.body.classList.toggle('folha-recolhida', nome === 'mini');
    $('alca').setAttribute('aria-label', nome === 'mini' ? 'Abrir o painel' : 'Recolher o painel');
    $('alca').setAttribute('aria-expanded', String(nome !== 'mini'));
  }

  // Os recados do Milton entram e saem do início: a folha recolhida acompanha a altura.
  // Sem recado nenhum, folha meio aberta no início não mostra nada: desce até a alça. Vale ao
  // voltar de outra tela (ex.: a Grade) e quando o cartão muda de tamanho.
  const ajustarInicio = () => {
    if ($('v-inicio').hidden || document.body.classList.contains('app-tela-aberta') || $('painel').classList.contains('arrastando')) return;
    const alt = $('painel').dataset.altura;
    const vazio = !document.querySelector('#v-inicio .milton-cartao, #v-inicio .ru-cartao, #v-inicio .proxima-aula');
    if (alt === 'baixo' || (vazio && alt === 'meio')) altura('baixo');
  };
  addEventListener('folha-inicio-mudou', ajustarInicio);
  addEventListener('popstate', () => setTimeout(ajustarInicio, 60));
  new MutationObserver(() => setTimeout(ajustarInicio, 60)).observe(document.body, {attributes: true, attributeFilter: ['class']});
  {
    const extra = document.getElementById('inicio-extra');
    if (extra && 'ResizeObserver' in window) new ResizeObserver(() => ajustarInicio()).observe(extra);
  }

  // Quem abre a ficha de sala (interiores.ts) muda o data-altura direto: a folha só fica
  // "recolhida" (conteúdo escondido) enquanto estiver mesmo em 'mini'.
  new MutationObserver(() => {
    const mini = $('painel').dataset.altura === 'mini';
    document.body.classList.toggle('folha-recolhida', mini);
    $('alca').setAttribute('aria-expanded', String(!mini));
  }).observe($('painel'), {attributes: true, attributeFilter: ['data-altura']});

  /* Alça da folha: arrasta (acompanha o dedo e encaixa na altura mais perto) ou toca
     (recolhe para ver o mapa / volta). Teclado: Enter e espaço fazem o mesmo que o toque. */
  {
    const alca = $('alca'), painel = $('painel');
    alca.setAttribute('role', 'button');
    alca.tabIndex = 0;
    alca.removeAttribute('aria-hidden');
    alca.setAttribute('aria-controls', 'painel');
    let y0 = 0, h0 = 0, ativo = false, moveu = false;
    const atual = () => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--folha')) || ALTURA_PX.baixo();
    const alternar = () => altura(painel.dataset.altura === 'mini' ? 'baixo' : 'mini');
    alca.addEventListener('pointerdown', (ev) => {
      if (LARGO.matches) return;
      ativo = true; moveu = false; y0 = ev.clientY; h0 = atual();
      painel.classList.add('arrastando');
      alca.setPointerCapture(ev.pointerId);
    });
    alca.addEventListener('pointermove', (ev) => {
      if (!ativo) return;
      const dy = y0 - ev.clientY;
      if (Math.abs(dy) > 6) moveu = true;
      if (!moveu) return;
      const h = Math.max(ALTURA_PX.mini(), Math.min(ALTURA_PX.alto(), h0 + dy));
      document.documentElement.style.setProperty('--folha', `${Math.round(h)}px`);
    });
    const soltar = (ev: PointerEvent) => {
      if (!ativo) return;
      ativo = false;
      painel.classList.remove('arrastando');
      if (alca.hasPointerCapture(ev.pointerId)) alca.releasePointerCapture(ev.pointerId);
      if (!moveu) { alternar(); return; }
      // Encaixa na altura mais perto; um puxão rápido para baixo recolhe.
      const h = atual();
      const desceu = h < h0 - 40;
      const nomes = (Object.keys(ALTURA_PX) as Altura[]);
      let alvo = nomes.reduce((a, b) => (Math.abs(ALTURA_PX[b]() - h) < Math.abs(ALTURA_PX[a]() - h) ? b : a));
      if (desceu && alvo === 'baixo' && h < ALTURA_PX.baixo() - 40) alvo = 'mini';
      altura(alvo);
    };
    alca.addEventListener('pointerup', soltar);
    alca.addEventListener('pointercancel', soltar);
    alca.addEventListener('keydown', (ev) => { if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); alternar(); } });
  }
  // O início ganha conteúdo depois (React: próxima aula, cartões do dia): a folha acompanha.
  new ResizeObserver(() => {
    if ($('painel').dataset.altura === 'baixo' && !$('v-inicio').hidden && !$('painel').classList.contains('arrastando')) altura('baixo');
  }).observe($('v-inicio'));
  /* Meia-tela do tamanho do que mostra (28/11: a da rota sobrava espaço vazio): destino, rota e
     lista ficam na altura do conteúdo, até 62% da tela; o mapa fica com o resto. */
  const ajustar = () => {
    const painel = $('painel');
    if (LARGO.matches || painel.dataset.altura !== 'meio' || painel.classList.contains('arrastando') || document.body.classList.contains('buscando')) return;
    document.documentElement.style.setProperty('--folha', `${alturaDoConteudo()}px`);
  };
  const vigiaAltura = new ResizeObserver(() => requestAnimationFrame(ajustar));
  for (const v of ['v-detalhe', 'v-rota', 'v-mira']) vigiaAltura.observe($(v));
  function mostrar(v: Vista, alt?: 'baixo' | 'meio' | 'alto', empilhar = true) {
    const atual = VISTAS.find((x) => !$(x).hidden);
    if (empilhar && atual && atual !== v && atual !== 'v-lista') historico.push(atual);
    // Direção da entrada (movimento.css): para a frente vem da direita; voltando, da esquerda.
    $('painel').dataset.dir = empilhar && v !== 'v-inicio' ? 'frente' : 'tras';
    for (const x of VISTAS) $(x).hidden = x !== v;
    $('painel').querySelector('.cp-sheet-body')!.scrollTop = 0;
    // Figma 52:2833 (Busca): os resultados viram uma tela própria, com voltar ao lado do campo.
    const buscando = v === 'v-lista' && !LARGO.matches;
    document.body.classList.toggle('buscando', buscando);
    $('busca-voltar').hidden = !buscando;
    if (alt) altura(alt);
    if (alt === 'meio') requestAnimationFrame(ajustar);
    if (buscando) {
      const topo = document.querySelector('.cp-top .cp-search')!.getBoundingClientRect().bottom + 12;
      document.documentElement.style.setProperty('--folha', `${Math.round(innerHeight - topo)}px`);
    }
  }
  function voltarVista() {
    const anterior = historico.pop();
    if (!anterior || anterior === 'v-inicio') { inicio(); return; }
    mostrar(anterior, 'meio', false);
  }
  function inicio() {
    historico = [];
    mapa.destacarPredio(null);
    escolhendo = null;
    mostrar('v-inicio', 'baixo', false);
    for (const b of $('atalhos').querySelectorAll('button')) b.setAttribute('aria-pressed', 'false');
  }

  function aviso(texto: string, ms = 3500) {
    const el = $('aviso');
    el.textContent = texto;
    el.hidden = false;
    clearTimeout(Number(el.dataset.t));
    el.dataset.t = String(setTimeout(() => { el.hidden = true; }, ms));
  }

  /* ---------------------------------------------------------------- dados e índice */
  const json = (u: string) => fetch(u, {credentials: 'same-origin'}).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`${u}: ${r.status}`))));
  let rotasProntas: (() => void) | null = null;
  const esperaRotas = new Promise<void>((ok) => { rotasProntas = ok; });
  let worker: Worker | null = null;
  const pedidos = new Map<number, (r: ResultadoRota | null) => void>();
  let seq = 0;

  function nomeAndar(p: Planta, nivel: number) {
    return p.andares.find((a) => a.nivel === nivel)?.nome || (nivel === 0 ? 'Térreo' : `${nivel}º andar`);
  }
  function alturaPiso(predio: string, andar: number) {
    const props = (plantas.get(predio)?.doc as {properties?: {referencia_vertical_m?: number; pe_direito?: number}} | undefined)?.properties;
    if (!predio || !props) return .05;
    return (props.referencia_vertical_m ?? 0) + andar * (props.pe_direito ?? 4.1) + .12;
  }

  function montarIndice() {
    const itens: Item[] = [];
    for (const f of campus?.features || []) {
      const p = f.properties;
      if (!['predio', 'quadra'].includes(String(p.tipo)) || !(p.nome || p.predio)) continue;
      const planta = p.predio ? plantas.get(String(p.predio)) : undefined;
      const tipo = tipoDoPredio({...p, nome: `${p.nome || ''} ${planta?.titulo || ''}`});
      const rotulo = planta ? `${planta.nome}${planta.titulo ? ` · ${planta.titulo}` : ''}` : String(p.nome || p.predio);
      const anel = anelDe(f);
      itens.push({rotulo, extra: planta ? `${planta.andares.length} ${planta.andares.length === 1 ? 'andar' : 'andares'}` : tipo.rotulo,
        icone: tipo.icone, chave: semAcento(`${rotulo} ${p.nome || ''} ${p.predio || ''} ${tipo.rotulo}`), limpa: limpar(`${rotulo} ${p.predio || ''}`),
        alvo: {tipo: 'predio', feicao: f, nome: planta?.nome || String(p.nome || p.predio)}, centro: centroDe(anel), predio: String(p.predio || p.id || '')});
    }
    for (const pl of plantas.values()) {
      for (const f of pl.doc.features) {
        const s = f.properties;
        if (s.tipo !== 'ambiente' || !s.nomeado) continue;
        const info = infoDe(s);
        const centro = (s.rotulo as LngLat) || centroDe(anelDe(f));
        itens.push({rotulo: String(s.nome), extra: `${pl.nome} · ${nomeAndar(pl, Number(s.andar))}`, icone: iconeHtml(info.icone),
          chave: semAcento(`${s.nome} ${info.um} ${s.id} ${pl.nome} ${pl.titulo || ''}`), limpa: limpar(`${s.nome} ${s.id}`),
          alvo: {tipo: 'sala', predio: pl.id, id: String(s.id), nome: `${s.nome} (${pl.nome})`}, centro, predio: pl.id, sala: String(s.id), andar: Number(s.andar)});
      }
    }
    indice = itens;
  }

  function procurar(q: string): Item[] {
    const t = semAcento(q).trim();
    if (!t) return [];
    const partes = t.split(/\s+/), qLimpa = limpar(q);
    const achados = indice.filter((it) => partes.every((p) => it.chave.includes(p) || it.limpa.includes(limpar(p))));
    const nota = (it: Item) => {
      const r = limpar(it.rotulo);
      return (r === qLimpa ? 0 : r.startsWith(qLimpa) ? 1 : r.includes(qLimpa) ? 2 : 3) + (it.sala ? .5 : 0);
    };
    return achados.sort((a, b) => nota(a) - nota(b) || a.rotulo.length - b.rotulo.length).slice(0, 40);
  }

  async function carregar() {
    const [c, lista] = await Promise.all([
      json('/assets/data/campus.geojson'), json('/api/plantas').catch(() => []),
    ]) as [Colecao, {id: string; nome: string; titulo?: string; ambientes: number}[]];
    campus = c;
    montarIndice();
    montarListaPredios();
    const docs = await Promise.all(lista.filter((p) => p.ambientes > 0).map(async (meta) => {
      try {
        const doc = await json(`/api/plantas/${encodeURIComponent(meta.id)}`) as Colecao & {properties: {andares: {nivel: number; nome: string}[]}};
        const predio = c.features.find((f) => ['predio', 'quadra'].includes(String(f.properties.tipo)) && f.properties.predio === meta.id);
        if (!predio) return null;
        doc.features = doc.features.filter((f) => ['ambiente', 'piso', 'porta', 'parede', 'degrau', 'rampa_trecho', 'elemento_3d'].includes(String(f.properties.tipo)));
        return {id: meta.id, nome: meta.nome, titulo: meta.titulo, doc, andares: doc.properties.andares, andar: doc.properties.andares[0]?.nivel ?? 0, predio} as Planta;
      } catch { return null; }
    }));
    for (const p of docs) if (p) plantas.set(p.id, p);
    montarIndice();
    montarListaPredios();
    // A ficha de um prédio já estava aberta antes das plantas chegarem: refaz com andares e "Ver por dentro".
    const aberto = predioNaFicha;
    if (aberto && plantas.has(aberto.predio) && !$('v-detalhe').hidden && $('d-nome').textContent === aberto.rotulo) {
      preencherPredio(indice.find((x) => x.alvo.tipo === 'predio' && x.predio === aberto.predio) || aberto);
      if (!LARGO.matches) document.documentElement.style.setProperty('--folha', `${alturaDoConteudo()}px`);
    }
    // motor de rotas num Worker (o A* não trava o mapa)
    try {
      worker = new Worker(new URL('../campus/rotas_worker.ts', import.meta.url), {type: 'module'});
      worker.onmessage = ({data}) => {
        if (data.tipo === 'pronto') rotasProntas?.();
        if (data.tipo === 'rota') { pedidos.get(data.id)?.(data.r); pedidos.delete(data.id); }
      };
      worker.onerror = () => { for (const f of pedidos.values()) f(null); pedidos.clear(); };
      worker.postMessage({tipo: 'iniciar', campus: c, chaoUrl: '/assets/data/chao.geojson', plantas: [...plantas.values()].map(({id, nome, titulo, doc, andares, predio}) => ({id, nome, titulo, doc, andares, andar: 0, predio}))});
    } catch (e) { console.warn('rotas sem Worker', e); }
    registrarChat();
    aplicarHash();
    void marcarEventos();
  }

  /* Eventos da semana com local num prédio do campus: vão para o cartão do topo (revezando com
     o RU); tocar abre o evento. */
  async function marcarEventos() {
    const eventos: {id: string; titulo: string; local: string; inicio?: string; sigaa?: {semHora?: boolean; turno?: string | null}}[] = [];
    try {
      const conta = await import('../app/conta.ts');
      eventos.push(...(await conta.listarEventos()));   // alunos (se houver Supabase) + SIGAA
    } catch { /* sem eventos publicados */ }
    if (PROTOTIPO) {
      const {EVENTOS} = await import('../app/dados.ts');
      eventos.push(...EVENTOS.filter((e) => /UED|UAC|Ginásio|RU/i.test(e.onde)).map((e) => ({id: e.id, titulo: e.titulo.split(' · ')[0], local: e.onde})));
    }
    const semana = Date.now() + 7 * 864e5;
    // Um pino por prédio: com vários eventos no mesmo lugar (ex.: auditório da UAC), o primeiro
    // e "+N"; tocar abre a lista de Eventos. Antes os pinos ficavam empilhados no mesmo ponto.
    const porPredio = new Map<Item, typeof eventos>();
    for (const e of eventos) {
      if (e.inicio && (new Date(e.inicio).getTime() > semana || new Date(e.inicio).getTime() < Date.now() - 864e5)) continue;
      const lugar = semAcento(e.local.split(/[·,]/)[0]).replace(/ginasio/, 'quadra');
      const it = indice.find((x) => x.alvo.tipo === 'predio' && (semAcento(x.rotulo).startsWith(lugar) || x.chave.includes(lugar)));
      if (it) porPredio.set(it, [...(porPredio.get(it) || []), e]);
    }
    // Sem pino flutuando sobre o mapa (cobria prédios e nomes): os eventos da semana revezam
    // com o RU no cartão do topo, com o local escrito por extenso.
    const {mostrarEventosNoTopo} = await import('../shared/hoje-rodizio.ts');
    mostrarEventosNoTopo([...porPredio.entries()].flatMap(([it, lista]) => lista.map((e) => ({...e, local: e.local || it.rotulo}))),
      (destino) => dispatchEvent(new CustomEvent('fcte-ir', {detail: destino})));
  }

  /* O Milton (chat.tsx) pergunta ao mapa e pede para mostrar a rota: mesma ponte do campus.ts. */
  const dentro = ([x, y]: LngLat, anel: LngLat[]) => {
    let d = false;
    for (let i = 0, j = anel.length - 1; i < anel.length; j = i++) {
      const [a, b] = anel[i], [c, e] = anel[j];
      if ((b > y) !== (e > y) && x < ((c - a) * (y - b)) / (e - b) + a) d = !d;
    }
    return d;
  };
  function registrarChat() {
    const limite = campus?.features.find((f) => f.properties.tipo === 'campus');
    registrarNavegacaoChat({
      existe: (l) => {
        const f = plantas.get(l.predio_id)?.doc.features.find((x) => x.properties.tipo === 'ambiente' && String(x.properties.id) === l.ambiente_id);
        return Boolean(f && f.properties.andar === l.andar && f.properties.nome === l.nome);
      },
      origens: () => [...plantas.values()].flatMap((p) => p.doc.features
        .filter((f) => f.properties.tipo === 'ambiente' && f.properties.nomeado && f.properties.id && !['jardim', 'outro'].includes(String(f.properties.categoria)))
        .map((f) => ({chave: `${p.id}/${f.properties.id}`, predio: p.id, rotulo: `${p.nome} · ${nomeAndar(p, Number(f.properties.andar))} · ${f.properties.nome} (${f.properties.id})`})))
        .sort((a, b) => a.rotulo.localeCompare(b.rotulo)),
      gps: () => gps.obter(),
      andares: (id) => plantas.get(id)?.andares || [],
      dentroDoCampus: (p) => (limite ? dentro(p, anelDe(limite)) : true),
      predioEm: (p) => {
        const f = campus?.features.find((x) => ['predio', 'quadra'].includes(String(x.properties.tipo)) && dentro(p, anelDe(x)));
        return f ? {id: String(f.properties.predio || f.properties.id), nome: String(f.properties.nome || ''), aoArLivre: Boolean(f.properties.ao_ar_livre)} : null;
      },
      rota: (origem, destino, acessivel) => pedirRota({...origem, nome: origem.nome || 'Partida'} as Ponta, {...destino, nome: destino.nome || 'Destino'} as Ponta, acessivel),
      exibir: (origem, destino, r, acessivel) => {
        rota = {origem: {...origem, nome: origem.nome || 'Partida'} as Ponta, destino: {...destino, nome: destino.nome || 'Destino'} as Ponta, acessivel, resultado: r};
        ($('r-acessivel-chk') as HTMLInputElement).checked = acessivel;
        window.milton?.fechar();
        mostrar('v-rota', 'meio');
        atualizarCampos();
        mostrarResultado(r);
      },
    });
  }

  function pedirRota(origem: Ponta, destino: Ponta, acessivel: boolean): Promise<ResultadoRota | null> {
    return esperaRotas.then(() => new Promise((ok) => {
      const id = ++seq;
      pedidos.set(id, ok);
      worker!.postMessage({tipo: 'rota', id, origem, destino, acessivel});
      setTimeout(() => { if (pedidos.has(id)) { pedidos.delete(id); ok({erro: 'A rota demorou demais. Tente de novo.'}); } }, 25000);
    }));
  }

  /* ---------------------------------------------------------------- listas */
  function botaoItem(rotulo: string, extra: string, icone: string, ir: () => void): HTMLLIElement {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'cp-item';
    b.setAttribute('role', 'option');
    b.innerHTML = `<span class="ico">${icone || imgFigma('destaques/local', 24)}</span>`;
    const txt = document.createElement('span');
    txt.className = 'txt';
    const forte = document.createElement('strong'), peq = document.createElement('small');
    forte.textContent = rotulo; peq.textContent = extra;
    txt.append(forte, peq);
    b.append(txt);
    b.insertAdjacentHTML('beforeend', imgFigma('acoes/avancar', 18, 'seta'));
    b.addEventListener('click', ir);
    li.append(b);
    return li;
  }

  function montarListaPredios() {
    const ul = $('lista-predios');
    const comPlanta = indice.filter((it) => it.alvo.tipo === 'predio' && plantas.has(it.predio));
    ul.replaceChildren(...comPlanta.map((it) => {
      const pl = plantas.get(it.predio)!;
      const n = pl.doc.features.filter((f) => f.properties.tipo === 'ambiente' && f.properties.nomeado).length;
      return botaoItem(it.rotulo, `${it.extra} · ${n} ambientes`, it.icone, () => escolher(it));
    }));
  }

  function mostrarLista(titulo: string, itens: Item[], pergunta = '') {
    $('lista-titulo').textContent = titulo === 'Resultados'
      ? (!itens.length && pergunta ? `${guia().nome} responde` : `${new Set(itens.map((i) => `${i.rotulo}|${i.extra}`)).size} ${itens.length === 1 ? 'resultado' : 'resultados'}`)
      : titulo;
    const lis: HTMLLIElement[] = [];
    // Busca (Figma 52:2833): mais perto primeiro e "2 min a pé" quando há GPS; o mesmo nome no
    // mesmo prédio e andar vira uma linha só ("Sanitário Feminino · UAC · Térreo · 2 aqui").
    const comDist = itens.map((it) => ({it, m: meuPonto ? Math.round(distanciaM(meuPonto, it.centro) * 1.25) : null}));
    if (meuPonto && titulo !== 'Resultados') comDist.sort((a, b) => (a.m ?? 0) - (b.m ?? 0));
    const grupos = new Map<string, {it: Item; m: number | null; n: number}>();
    for (const x of comDist) {
      const chave = `${x.it.rotulo}|${x.it.extra}`;
      const g = grupos.get(chave);
      if (g) { g.n++; if (x.m !== null && (g.m === null || x.m < g.m)) { g.m = x.m; g.it = x.it; } }
      else grupos.set(chave, {...x, n: 1});
    }
    for (const {it, m, n} of grupos.values()) {
      const extra = [it.extra, m !== null ? `${Math.max(1, Math.round(m / 75))} min a pé` : '', n > 1 ? `${n} aqui` : ''].filter(Boolean).join(' · ');
      lis.push(botaoItem(it.rotulo, extra, it.icone, () => escolher(it)));
    }
    // Como no Figma (Busca): "Perguntar ao Milton" no fim; sozinho quando nada bate.
    // (29/11) O Milton responde também sobre RU, eventos, disciplinas e transporte: quando a
    // busca é uma pergunta ou fala disso, perguntar a ele vem primeiro.
    if (pergunta && !escolhendo) {
      const assunto = /\?|^(o que|oq|quando|qual|quais|quanto|como|tem |que horas|cad[eê])|\b(ru|card[aá]pio|almo[cç]o|jantar|caf[eé]|comida|evento|palestra|hackathon|disciplina|mat[eé]ria|aula|prova|professor|[oô]nibus|transporte|circular|metr[oô]|carona|hor[aá]rio)\b/i.test(pergunta.trim());
      const li = botaoItem(`Perguntar ${guia().pro}: “${pergunta.length > 48 ? `${pergunta.slice(0, 46)}…` : pergunta}”`,
        assunto ? 'Lugares, RU, eventos, disciplinas e transporte' : `${guia().ele} responde e te leva até lá`,
        miltonSvg(32, assunto ? 'pensando' : 'neutro'), () => { sairDaBusca(); inicio(); perguntarMilton(pergunta); });
      li.classList.add('cp-perguntar');
      if (assunto) lis.unshift(li); else lis.push(li);
    }
    if (!lis.length) {
      const li = document.createElement('li');
      li.className = 'cp-vazio';
      li.textContent = plantas.size ? 'Nada encontrado com esse nome.' : 'Carregando as plantas dos prédios…';
      lis.push(li);
    }
    $('resultados').replaceChildren(...lis);
    // Filtros do Figma (Acessível · Aberto agora · Mais bem avaliado): sem horário nem notas
    // reais ainda, só no modo protótipo.
    const filtros = $('busca-filtros');
    filtros.hidden = !(PROTOTIPO && titulo === 'Resultados' && itens.length > 0);
    if (!filtros.hidden && !filtros.childElementCount) {
      for (const nome of ['Acessível', 'Aberto agora', 'Mais bem avaliado']) {
        const f = document.createElement('button');
        f.type = 'button'; f.textContent = nome; f.setAttribute('aria-pressed', 'false');
        f.addEventListener('click', () => f.setAttribute('aria-pressed', String(f.getAttribute('aria-pressed') !== 'true')));
        filtros.append(f);
      }
    }
    mostrar('v-lista', 'alto');
  }

  /* ---------------------------------------------------------------- busca */
  const campo = $('busca') as HTMLInputElement;
  function sairDaBusca() {
    campo.value = '';
    $('limpar').hidden = true;
    campo.blur();
  }
  campo.addEventListener('input', () => {
    const q = campo.value;
    $('limpar').hidden = !q;
    if (!q.trim()) {
      if (escolhendo) listaDeEscolha(); else if (!$('v-lista').hidden) inicio();
      return;
    }
    const titulo = escolhendo === 'origem' ? 'De onde você vai sair?' : escolhendo === 'destino' ? 'Para onde você vai?' : 'Resultados';
    const frase = escolhendo ? null : entenderFrase(q);
    mostrarLista(titulo, frase ? [] : procurar(q), q.trim().length > 2 ? q.trim() : '');
    if (frase) {
      const li = botaoItem(frase.de ? `De ${frase.de} para ${frase.para}` : `Ir para ${frase.para}`, 'Traçar a rota a pé', imgFigma('acoes/passo-a-passo', 24), () => rotaPorFrase(frase));
      $('resultados').prepend(li);
    }
  });
  campo.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); $('resultados').querySelector<HTMLButtonElement>('button')?.click(); }
    if (e.key === 'Escape') { sairDaBusca(); voltarVista(); }
  });
  campo.addEventListener('focus', () => { if (campo.value.trim()) altura('alto'); });
  $('limpar').addEventListener('click', () => { campo.value = ''; $('limpar').hidden = true; campo.focus(); campo.dispatchEvent(new Event('input')); });
  $('busca-voltar').addEventListener('click', () => $('lista-voltar').click());
  $('lista-voltar').addEventListener('click', () => { sairDaBusca(); if (escolhendo) { escolhendo = null; mostrar('v-rota', 'meio', false); } else voltarVista(); });

  /* "da LDTEA pra I10", "estou na UED e quero ir pra cantina": abre a rota já com as duas pontas. */
  function rotaPorFrase(frase: {de: string | null; para: string}) {
    const achar = (t: string): Ponta | null => {
      if (/^(aqui|onde estou|minha localiza)/i.test(t)) return meuPonto ? {tipo: 'ponto', lngLat: meuPonto, nome: 'Sua localização'} : null;
      return procurar(t)[0]?.alvo || null;
    };
    const para = achar(frase.para);
    if (!para) { aviso(`Não achei "${frase.para}". Tenta pelo nome ou código da sala?`, 4500); return; }
    const de = frase.de ? achar(frase.de) : null;
    if (frase.de && !de) { aviso(`Não achei "${frase.de}". Tenta pelo nome ou código da sala?`, 4500); return; }
    sairDaBusca();
    abrirRota(para, de);
  }

  /* Voz: "estou na UED e quero ir para a cantina" (reconhecimento de fala do navegador). */
  const Reconhecer = (window as unknown as {SpeechRecognition?: new () => SpeechRecognitionLike; webkitSpeechRecognition?: new () => SpeechRecognitionLike}).SpeechRecognition
    || (window as unknown as {webkitSpeechRecognition?: new () => SpeechRecognitionLike}).webkitSpeechRecognition;
  if (Reconhecer) {
    const mic = $('falar');
    mic.hidden = false;
    mic.addEventListener('click', () => {
      const r = new Reconhecer();
      r.lang = 'pt-BR';
      mic.setAttribute('aria-pressed', 'true');
      aviso('Fale, por exemplo: "estou na UED e quero ir para a cantina"');
      r.onresult = (ev) => {
        campo.value = ev.results[0][0].transcript;
        const frase = entenderFrase(campo.value);
        if (frase) rotaPorFrase(frase);
        else if (!procurar(campo.value).length) { const t = campo.value; sairDaBusca(); perguntarMilton(t); }
        else { campo.focus(); campo.dispatchEvent(new Event('input')); }
      };
      r.onend = () => mic.setAttribute('aria-pressed', 'false');
      r.onerror = () => aviso('Não consegui ouvir. Tente digitar.');
      r.start();
    });
  }

  function perguntarMilton(t: string) { void import('../campus/chat.tsx').then(() => window.milton?.perguntar(t)); }

  /* ---------------------------------------------------------------- atalhos */
  const atalhos = $('atalhos');
  atalhos.replaceChildren(...ATALHOS.map((a) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'u-chip';
    b.setAttribute('aria-pressed', 'false');
    b.innerHTML = `<span class="bola">${iconeHtml(a.icone)}</span>`;
    b.append(a.nome);
    b.addEventListener('click', () => {
      for (const x of atalhos.querySelectorAll('button')) x.setAttribute('aria-pressed', String(x === b));
      const itens = indice.filter((it) => {
        if (!it.sala) return false;
        const f = plantas.get(it.predio)?.doc.features.find((x) => String(x.properties.id) === it.sala);
        return f && a.cats.includes(String(f.properties.categoria)) && (!a.filtro || a.filtro.test(it.rotulo));
      });
      mostrarLista(a.nome, itens);
    });
    return b;
  }));

  /* ---------------------------------------------------------------- detalhe */
  const distanciaM = (a: LngLat, b: LngLat) => { const [ax, az] = paraLocal(a), [bx, bz] = paraLocal(b); return Math.hypot(ax - bx, az - bz); };
  function escolher(it: Item) {
    if (escolhendo) { definirPonta(it.alvo); return; }
    sairDaBusca();
    abrirDetalhe(it);
  }
  function abrirDetalhe(it: Item) {
    if (it.sala) {
      // A ficha da sala é aberta pelo interior, sem passar por mostrar(): sai do modo busca aqui.
      document.body.classList.remove('buscando');
      $('busca-voltar').hidden = true;
      // A lista sai da frente na hora (a folha desce): a pessoa vê a câmera indo até a sala, e a
      // ficha abre sozinha quando o prédio carrega (interiores.ts).
      for (const x of VISTAS) $(x).hidden = x !== 'v-inicio';
      altura('mini');
      // Sala: a câmera entra no prédio e o interior (interiores.ts) abre a ficha da sala.
      mapa.irPara({centro: it.centro, zoom: 19.4, duracao: 900});
      focarSala(it.predio, it.sala);
      return;
    }
    const f = it.alvo.tipo === 'predio' ? it.alvo.feicao : null;
    // só o nome deste prédio fica no mapa enquanto a folha dele está aberta (interiores.ts)
    dispatchEvent(new CustomEvent('mapa-foco', {detail: it.predio}));
    marcarSalaAberta(null);   // prédio: o detalhe não é de sala
    mapa.abrirInterior(null);
    preencherPredio(it);
    mostrar('v-detalhe', 'meio');
    if (!LARGO.matches) document.documentElement.style.setProperty('--folha', `${alturaDoConteudo()}px`);
    mapa.destacarPredio(it.predio);
    const anel = f ? anelDe(f) : [it.centro];
    mapa.enquadrar(anel.map(([x, y]) => [x, y, 0]), {duracao: 900});
  }
  /** Ficha do prédio (nome, fatos, dica, botões). Separada do escolher() para poder ser refeita
      quando as plantas chegam: quem abre a ficha nos primeiros segundos ganha o "Ver por dentro"
      assim que a planta do prédio carrega, sem a câmera se mexer de novo. */
  function preencherPredio(it: Item) {
    predioNaFicha = it;
    const f = it.alvo.tipo === 'predio' ? it.alvo.feicao : null;
    const pl = plantas.get(it.predio);
    const tipo = tipoDoPredio({...(f?.properties || {}), nome: it.rotulo});
    // Uma linha só, como no Figma: "3 min a pé · 220 m · 2 andares".
    const partes: string[] = [];
    if (meuPonto) {
      const m = Math.round(distanciaM(meuPonto, it.centro) * 1.25);
      partes.push(`${Math.max(1, Math.round(m / 75))} min a pé`, m >= 1000 ? `${(m / 1000).toLocaleString('pt-BR', {maximumFractionDigits: 1})} km` : `${m} m`);
    }
    const nomeados = pl ? pl.doc.features.filter((x) => x.properties.tipo === 'ambiente' && x.properties.nomeado) : [];
    if (pl) partes.push(`${pl.andares.length} ${pl.andares.length === 1 ? 'andar' : 'andares'}`);
    if (pl && !meuPonto) partes.push(`${nomeados.length} ${nomeados.length === 1 ? 'ambiente' : 'ambientes'}`);
    if (!partes.length) partes.push(tipo.rotulo);
    const nomeCurto = pl?.nome || it.rotulo.split(' · ')[0];
    preencherDestino({
      tipo: 'predio', rotuloTipo: tipo.rotulo, nome: it.rotulo, fatos: partes, badge: tipo.icone, cor: tipo.cor,
      dica: pl ? dicaDoPredio(nomeCurto, new Set(nomeados.map((x) => String(x.properties.categoria))), pl.andares.length) : '',
      principal: {rotulo: 'Me leva lá', ir: () => abrirRota(it.alvo)},
      entrar: pl ? {ir: () => verPorDentro(it.predio, it.centro)} : undefined,
      milton: {ir: () => perguntarMilton(`O que tem na ${nomeCurto}?`)},
      cardapio: it.predio === 'ru',
      enviar: {ir: () => compartilhar(`${it.rotulo} no mapa do campus`, `#${it.predio}`)},
    });
  }
  /** "Ver por dentro": a câmera entra e o interior abre (só sob pedido, decisão de 28/11). */
  function verPorDentro(predio: string, centro: LngLat) {
    mapa.abrirInterior(predio);
    mapa.irPara({centro, zoom: 19.2, inclinacao: 52, duracao: 900});
    inicio();
    // A folha desce até a alça: o interior fica livre para tocar nas salas.
    if (!LARGO.matches) altura('mini');
  }
  /** Toque num prédio (no mapa ou no rótulo): abre o destino dele. */
  function abrirPredio(id: string): boolean {
    const it = indice.find((x) => x.alvo.tipo === 'predio' && (x.predio === id || String(x.alvo.tipo === 'predio' && x.alvo.feicao.properties.id) === id));
    if (!it) return false;
    sairDaBusca();
    abrirDetalhe(it);
    return true;
  }
  $('detalhe-voltar').addEventListener('click', () => voltarVista());
  $('detalhe-fechar').addEventListener('click', () => inicio());
  // Ficha de sala do interior (interiores.ts): "Me leva lá" chega aqui por evento.
  addEventListener('mapa3d-rota', (e) => abrirRota((e as CustomEvent<Ponta>).detail));

  function compartilhar(titulo: string, hash: string) {
    const url = `${location.origin}/?motor=three${hash}`;
    if (navigator.share) void navigator.share({title: titulo, url}).catch(() => {});
    else void navigator.clipboard?.writeText(url).then(() => aviso('Link copiado.'));
  }

  /* ---------------------------------------------------------------- GPS */
  let meuPonto: LngLat | null = null, vigia: number | null = null;
  const marcaEu = document.createElement('div');
  marcaEu.className = 'tres-eu';
  marcaEu.setAttribute('aria-label', 'Você está aqui');
  const gps = criarGpsCampus(() => navigator.geolocation, ({ponto}) => {
    meuPonto = ponto;
    mapa.marcador('eu', [ponto[0], ponto[1], .3], marcaEu);
    if (navegando && seguirGps) {
      mapa.marcador('previa', [ponto[0], ponto[1], .3], miltonDaRota());
      seguirPosicao(ponto);
      conferirRota(ponto);
      if (rota?.resultado) acompanharAndar(trechoMaisPerto(ponto, rota.resultado));
    }
  });
  /* Saiu do caminho (mais de 15 m em duas leituras seguidas): refaz a rota a partir daqui,
     como no mapa MapLibre. Chegou a menos de 10 m do fim: encerra. */
  let foraDaRota = 0, ultimoRecalculo = 0;
  function distanciaAteRota(p: LngLat, r: Rota): number {
    const [px, pz] = paraLocal(p);
    let min = Infinity;
    for (const l of r.linhas as Linha[]) {
      const c = l.geometry.coordinates.map((x) => paraLocal(x));
      for (let i = 1; i < c.length; i++) {
        const [ax, az] = c[i - 1], [bx, bz] = c[i];
        const dx = bx - ax, dz = bz - az, t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / ((dx * dx + dz * dz) || 1)));
        min = Math.min(min, Math.hypot(px - (ax + dx * t), pz - (az + dz * t)));
      }
    }
    return min;
  }
  function conferirRota(p: LngLat) {
    const r = rota?.resultado;
    if (!r || !rota) return;
    if (metros(p, r.destino) < 10) { chegou(); return; }
    foraDaRota = distanciaAteRota(p, r) > 15 ? foraDaRota + 1 : 0;
    if (foraDaRota < 2 || Date.now() - ultimoRecalculo < 8000) return;
    foraDaRota = 0;
    ultimoRecalculo = Date.now();
    rota.origem = {tipo: 'ponto', lngLat: p, nome: 'Sua localização'};
    atualizarCampos();
    aviso('Você saiu do caminho. Refazendo a rota…', 2500);
    const vez0 = vez;
    void pedirRota(rota.origem, rota.destino!, rota.acessivel).then((res) => {
      if (!rota || vez0 !== vez || !res || 'erro' in res || !res.linhas?.length) return;
      rota.resultado = res;
      const {trechos} = trechosDa(res);
      mapa.rota(trechos);
      $('r-tempo').textContent = `${res.minutos} min`;
      $('r-distancia').textContent = `${distTexto(res.metros)} a pé${rota.acessivel ? ' · sem escadas' : ''}`;
    });
  }
  function vigiar() {
    if (vigia !== null || !navigator.geolocation) return;
    vigia = navigator.geolocation.watchPosition((p) => gps.registrar(p), () => {}, {enableHighAccuracy: true, maximumAge: 4000});
  }
  async function localizar() {
    $('localizar').setAttribute('aria-pressed', 'true');
    const l = await gps.obter();
    if (!l) { aviso('Não consegui sua localização. Confira a permissão do navegador.'); $('localizar').setAttribute('aria-pressed', 'false'); return null; }
    vigiar();
    mapa.irPara({centro: l.ponto, zoom: Math.max(mapa.zoom(), 18), duracao: 800});
    return l.ponto;
  }
  async function usarGps() {
    const p = await localizar();
    if (p) definirPonta({tipo: 'ponto', lngLat: p, nome: 'Sua localização'}, 'origem');
  }

  /* ---------------------------------------------------------------- rota */
  const codificar = (x: Ponta) => (x.tipo === 'sala' ? `${x.predio}/${x.id}` : x.tipo === 'predio' ? `b:${x.feicao.properties.id}` : `p:${x.lngLat.map((v) => v.toFixed(6)).join(',')}`);
  function decodificar(s: string | null): Ponta | null {
    if (!s) return null;
    if (s.startsWith('p:')) {
      const [lng, lat] = s.slice(2).split(',').map(Number);
      return Number.isFinite(lng) && Number.isFinite(lat) ? {tipo: 'ponto', lngLat: [lng, lat], nome: 'Ponto compartilhado'} : null;
    }
    if (s.startsWith('b:')) {
      const f = campus?.features.find((k) => k.properties.id === s.slice(2));
      return f ? {tipo: 'predio', feicao: f, nome: String(plantas.get(String(f.properties.predio))?.nome || f.properties.nome)} : null;
    }
    const [predio, id] = s.split('/');
    if (id) {
      const it = indice.find((x) => x.predio === predio && x.sala === id);
      return it ? it.alvo : null;
    }
    const it = indice.find((x) => x.alvo.tipo === 'predio' && x.predio === predio);
    return it ? it.alvo : null;
  }

  function abrirRota(destino: Ponta | null, origem: Ponta | null = null) {
    const gpsNoCampus = meuPonto && metros(meuPonto, mapa.centro()) < 1500;
    rota = {origem: origem || (gpsNoCampus ? {tipo: 'ponto', lngLat: meuPonto!, nome: 'Sua localização'} : null), destino, acessivel: false, resultado: null};
    ($('r-acessivel-chk') as HTMLInputElement).checked = false;
    mostrar('v-rota', 'meio');
    atualizarCampos();
    calcular();
  }
  function atualizarCampos() {
    if (!rota) return;
    $('r-de').querySelector('.rotulo')!.textContent = rota.origem?.nome || 'Escolha o ponto de partida';
    $('r-de').classList.toggle('vazio', !rota.origem);
    $('r-para').querySelector('.rotulo')!.textContent = rota.destino?.nome || 'Escolha o destino';
    $('r-para').classList.toggle('vazio', !rota.destino);
    $('r-rapidos').hidden = true;   // menu do "De": só abre ao tocar no campo
  }
  function definirPonta(x: Ponta, qual: 'origem' | 'destino' | null = escolhendo) {
    const lado = qual || 'destino';
    escolhendo = null;
    sairDaBusca();
    campo.placeholder = 'Para onde vamos?';
    if (!rota) rota = {origem: null, destino: null, acessivel: false, resultado: null};
    rota[lado] = x;
    mostrar('v-rota', 'meio', false);
    atualizarCampos();
    calcular();
  }
  const PRINCIPAIS = ['ued', 'uac', 'ldtea', 'ru'];
  /** Prédios para tocar direto (os quatro grandes primeiro), sem precisar digitar. */
  function sugestoesDePredio(): Item[] {
    return indice.filter((it) => it.alvo.tipo === 'predio' && it.predio)
      .sort((a, b) => ((PRINCIPAIS.indexOf(a.predio) + 1 || 99) - (PRINCIPAIS.indexOf(b.predio) + 1 || 99)) || a.rotulo.localeCompare(b.rotulo));
  }
  function listaDeEscolha() {
    const titulo = escolhendo === 'origem' ? 'De onde você vai sair?' : 'Para onde você vai?';
    mostrarLista(titulo, sugestoesDePredio());
    const dica = document.createElement('li');
    dica.className = 'cp-vazio dica-escolha';
    dica.textContent = 'Toque num prédio ou digite o nome da sala na busca lá em cima.';
    $('resultados').prepend(dica);
  }
  function escolherCampo(qual: 'origem' | 'destino') {
    escolhendo = qual;
    campo.value = '';
    $('limpar').hidden = true;
    campo.placeholder = qual === 'origem' ? 'Digite de onde vai sair' : 'Digite para onde vai';
    listaDeEscolha();
    if (LARGO.matches) campo.focus();   // no celular não abre o teclado sozinho: a lista já dá para tocar
  }
  campo.addEventListener('blur', () => { setTimeout(() => { if (!escolhendo) campo.placeholder = 'Para onde vamos?'; }, 200); });

  function trechosDa(r: Rota): {trechos: TrechoRota[]; pontos: [number, number, number][]; onde: {predio: string; andar: number}[]} {
    const trechos: TrechoRota[] = [], pontos: [number, number, number][] = [], onde: {predio: string; andar: number}[] = [];
    for (const l of r.linhas as Linha[]) {
      const y = alturaPiso(l.properties.predio, l.properties.andar);
      const t: TrechoRota = l.geometry.coordinates.map((c) => {
        const [x, z] = paraLocal(c);
        pontos.push([c[0], c[1], y]);
        onde.push({predio: l.properties.predio, andar: l.properties.andar});
        return [x, y, z];
      });
      trechos.push(t);
    }
    return {trechos, pontos, onde};
  }
  /* Andar acompanha a rota: entrando num prédio ou trocando de andar (escada, rampa,
     elevador), o interior mostra o piso daquele trecho. */
  let andarAtual = '';
  function acompanharAndar(o: {predio: string; andar: number} | undefined) {
    if (!o || !o.predio) { andarAtual = ''; return; }
    const chave = `${o.predio}:${o.andar}`;
    if (chave === andarAtual) return;
    andarAtual = chave;
    mapa.andar(o.predio, o.andar);
  }
  function trechoMaisPerto(p: LngLat, r: Rota) {
    const {pontos, onde} = trechosDa(r);
    let melhor = 0, min = Infinity;
    for (let i = 0; i < pontos.length; i++) {
      const d = metros(p, [pontos[i][0], pontos[i][1]]);
      if (d < min) { min = d; melhor = i; }
    }
    return onde[melhor];
  }
  function pino(classe: string, icone: string) {
    const el = document.createElement('div');
    el.className = `tres-pino ${classe}`;
    el.innerHTML = icone;
    return el;
  }
  const pinoA = pino('origem', '');

  function limparRota() {
    vez++;
    pararNavegacao();
    mapa.rota(null);
    mapa.marcador('origem', null);
    mapa.marcador('destino', null);
    mapa.destino3d(null);
    for (const id of ['r-resumo', 'r-acoes', 'r-calculando', 'r-erro', 'r-milton', 'r-ver-passos']) $(id).hidden = true;
    $('r-passos').replaceChildren();
  }
  function calcular() {
    const minha = ++vez;
    if (!rota) return;
    const {origem, destino, acessivel} = rota;
    rota.resultado = null;
    // 'r-ver-passos' também: senão o link da rota anterior fica na tela junto com o erro.
    for (const id of ['r-resumo', 'r-acoes', 'r-erro', 'r-milton', 'r-ver-passos']) $(id).hidden = true;
    $('r-passos').replaceChildren();
    if (!origem || !destino) { mapa.rota(null); $('r-calculando').hidden = true; return; }
    $('r-calculando').hidden = false;
    void pedirRota(origem, destino, acessivel).then((res) => {
      if (minha !== vez || !rota) return;
      $('r-calculando').hidden = true;
      if (!res || 'erro' in res || !res.linhas?.length) {
        // Canteiro interditado: trocar a partida não resolve, a mensagem do motor já basta.
        const obra = Boolean(res && 'erro' in res && (res as {detalhe?: string}).detalhe === 'obra');
        $('r-erro').textContent = `${(res && 'erro' in res && res.erro) || 'Não consegui calcular essa rota.'}${obra ? '' : ` Tente outro ponto de partida ou pergunte ${guia().ao}.`}`;
        $('r-erro').hidden = false;
        mapa.rota(null);
        return;
      }
      rota.resultado = res;
      mostrarResultado(res);
      history.replaceState(null, '', `${location.pathname}${location.search}#${montarHashRota(origem.nome === 'Sua localização' ? '' : codificar(origem), codificar(destino), acessivel)}`);
    });
  }
  function mostrarResultado(r: Rota) {
    $('r-tempo').textContent = `${r.minutos} min`;
    $('r-distancia').textContent = `${distTexto(r.metros)} a pé${rota?.acessivel ? ' · sem escadas' : ''}`;
    $('r-resumo').hidden = false;
    $('r-acoes').hidden = false;
    $('r-iniciar').hidden = navegando;
    $('r-parar').hidden = !navegando;
    $('r-seguir').hidden = true;
    $('r-milton').hidden = false;
    // Passo a passo recolhido: a meia-tela fica pequena e o mapa mostra a rota (28/11).
    const verPassos = $('r-ver-passos');
    verPassos.hidden = false;
    $('r-passos').hidden = true;
    verPassos.setAttribute('aria-expanded', 'false');
    verPassos.textContent = `Ver os ${r.passos.length} passos`;
    $('r-passos').replaceChildren(...r.passos.map((p, i) => {
      const li = document.createElement('li');
      li.className = `cp-step ${p.icone}${i === r.passos.length - 1 ? ' fim' : ''}`;
      li.innerHTML = `<span class="ico">${iconePasso(p.icone)}</span>`;
      const txt = document.createElement('span');
      txt.className = 'txt';
      txt.append(p.texto);
      if (p.metros) { const m = document.createElement('small'); m.textContent = distTexto(p.metros); txt.append(m); }
      li.append(txt);
      return li;
    }));
    const {trechos, pontos} = trechosDa(r);
    mapa.rota(trechos);
    const a = pontos[0], b = pontos[pontos.length - 1];
    if (a) mapa.marcador('origem', a, pinoA);
    mapa.destino3d(b || null);
    mapa.destacarPredio(null);
    mapa.enquadrar(pontos, {duracao: 900});
  }

  $('r-ver-passos').addEventListener('click', () => {
    const abrir = $('r-passos').hidden;
    $('r-passos').hidden = !abrir;
    $('r-ver-passos').setAttribute('aria-expanded', String(abrir));
    $('r-ver-passos').textContent = abrir ? 'Esconder os passos' : `Ver os ${$('r-passos').childElementCount} passos`;
  });
  $('r-de').addEventListener('click', () => {
    const opcoes = $('r-rapidos');
    opcoes.hidden = !opcoes.hidden;
    $('r-de').setAttribute('aria-expanded', String(!opcoes.hidden));
    if (!opcoes.hidden) opcoes.scrollIntoView({block: 'nearest', behavior: 'smooth'});
  });
  $('r-para').addEventListener('click', () => escolherCampo('destino'));
  $('r-aqui').addEventListener('click', () => { $('r-rapidos').hidden = true; void usarGps(); });
  $('r-trocar').addEventListener('click', () => {
    if (!rota) return;
    [rota.origem, rota.destino] = [rota.destino, rota.origem];
    atualizarCampos(); calcular();
  });
  $('r-acessivel-chk').addEventListener('change', (e) => { if (rota) { rota.acessivel = (e.target as HTMLInputElement).checked; calcular(); } });
  $('rota-fechar').addEventListener('click', () => { rota = null; limparRota(); history.replaceState(null, '', `${location.pathname}${location.search}`); inicio(); });
  $('r-ver').addEventListener('click', () => { if (rota?.resultado) mapa.enquadrar(trechosDa(rota.resultado).pontos); });
  $('r-compartilhar').addEventListener('click', () => {
    if (!rota?.origem || !rota.destino) return;
    compartilhar(`Rota até ${rota.destino.nome}`, `#${montarHashRota(rota.origem.nome === 'Sua localização' ? codificar({...rota.origem}) : codificar(rota.origem), codificar(rota.destino), rota.acessivel)}`);
  });
  $('r-milton').addEventListener('click', () => { if (rota?.destino) perguntarMilton(`Tenho uma dúvida no caminho até ${rota.destino.nome}`); });

  /* ---- marcar no mapa (mira) ---- */
  // Partida: GPS ou escolher na busca (um prédio ou uma sala).
  $('r-no-mapa').addEventListener('click', () => { $('r-rapidos').hidden = true; escolherCampo('origem'); });
  const fecharMira = () => { document.body.classList.remove('mirando'); $('mira').hidden = true; };
  $('mira-cancelar').addEventListener('click', () => { fecharMira(); mostrar('v-rota', 'meio', false); });
  $('mira-gps').addEventListener('click', () => { fecharMira(); void usarGps(); });
  $('mira-confirmar').addEventListener('click', () => {
    fecharMira();
    definirPonta({tipo: 'ponto', lngLat: mapa.centro(), nome: 'Ponto no mapa'}, 'origem');
  });

  /* ---- seguir a rota ---- */
  let seguirGps = false, previa = 0;
  function seguirPosicao(p: LngLat) { mapa.irPara({centro: p, zoom: 19.2, inclinacao: 58, duracao: 600}); }
  function marcarPasso(percorrido: number) {
    const r = rota?.resultado;
    if (!r) return;
    let soma = 0, atual = r.passos.length - 1;
    for (let i = 0; i < r.passos.length; i++) { soma += r.passos[i].metros || 0; if (soma >= percorrido) { atual = i; break; } }
    $('r-passos').querySelectorAll('.cp-step').forEach((x, i) => { x.classList.toggle('atual', i === atual); x.toggleAttribute('aria-current', i === atual); });
  }
  /** O Milton que anda na rota: um Wobnimo pequeno num marcador do mapa (criado uma vez). */
  let elMiltonRota: HTMLElement | null = null;
  function miltonDaRota(): HTMLElement {
    if (elMiltonRota) return elMiltonRota;
    // (29/11) Quem anda na rota é um ponto (como o "você está aqui"), não o Milton: o boneco
    // andando por cima das etiquetas ficava estranho.
    elMiltonRota = document.createElement('div');
    elMiltonRota.className = 'tres-ponto-rota';
    return elMiltonRota;
  }
  /** Chegou: o Milton comemora no mapa, confete e o aviso. */
  function chegou() {
    const fim = rota?.resultado ? trechosDa(rota.resultado).pontos.at(-1) : null;
    pararNavegacao();
    if (fim) {
      const el = miltonDaRota();
      mapa.marcador('previa', fim, el);
      setTimeout(() => mapa.marcador('previa', null), 2600);
    }
    dispatchEvent(new CustomEvent('milton-gesto', {detail: 'comemorar'}));
    dispatchEvent(new CustomEvent('milton-humor', {detail: 'feliz'}));
    void import('../app/confete.ts').then((m) => m.estourarConfete(innerWidth / 2, innerHeight * .4));
    aviso(`Chegamos! ${rota?.destino?.nome || ''}`, 5000);
  }
  function pararNavegacao() {
    navegando = false;
    seguirGps = false;
    cancelAnimationFrame(previa);
    document.body.classList.remove('navegando');
    mapa.marcador('previa', null);
    $('r-iniciar').hidden = false;
    $('r-parar').hidden = true;
  }
  $('r-iniciar').addEventListener('click', () => {
    const r = rota?.resultado;
    if (!r) return;
    navegando = true;
    document.body.classList.add('navegando');
    $('r-iniciar').hidden = true;
    $('r-parar').hidden = false;
    marcarPasso(0);
    if (rota!.origem?.nome === 'Sua localização' && navigator.geolocation) {
      seguirGps = true;
      vigiar();
      if (meuPonto) seguirPosicao(meuPonto);
      aviso('Siga a linha azul. O mapa acompanha você.');
      return;
    }
    // Sem GPS: prévia andando pela linha (6x a velocidade de caminhada).
    const {pontos, onde} = trechosDa(r);
    andarAtual = '';
    const acum = [0];
    for (let i = 1; i < pontos.length; i++) acum.push(acum[i - 1] + metros([pontos[i - 1][0], pontos[i - 1][1]], [pontos[i][0], pontos[i][1]]));
    const total = acum[acum.length - 1] || 1;
    const t0 = performance.now();
    let ultimaCamera = 0;
    const passo = (agora: number) => {
      if (!navegando) return;
      const s = Math.min(total, ((agora - t0) / 1000) * 1.3 * 6);
      let i = acum.findIndex((v) => v >= s);
      if (i <= 0) i = 1;
      const k = (s - acum[i - 1]) / ((acum[i] - acum[i - 1]) || 1);
      const a = pontos[i - 1], b = pontos[i];
      const p: [number, number, number] = [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k + .4];
      // O Milton (Wobnimo) vai andando pela rota; a câmera acompanha.
      mapa.marcador('previa', p, miltonDaRota());
      marcarPasso(s);
      acompanharAndar(onde[k < .5 ? i - 1 : i]);
      if (agora - ultimaCamera > 650) { ultimaCamera = agora; seguirPosicao([p[0], p[1]]); }
      if (s >= total) { chegou(); return; }
      previa = requestAnimationFrame(passo);
    };
    previa = requestAnimationFrame(passo);
    aviso('Mostrando o trajeto a pé, passo a passo.');
  });
  $('r-parar').addEventListener('click', pararNavegacao);

  /* ---------------------------------------------------------------- botões do mapa */
  $('bussola').addEventListener('click', () => mapa.vistaInicial());
  const bussolaIco = $('bussola').querySelector<HTMLElement>('img, svg');
  // Só escreve quando o rumo muda e o mapa está à vista (antes: 4 escritas de estilo por segundo sempre).
  let rumoMostrado = NaN;
  setInterval(() => {
    if (!bussolaIco || document.hidden || document.body.hasAttribute('data-mapa-encoberto')) return;
    const rumo = Math.round(mapa.rumo() * 2) / 2;
    if (rumo === rumoMostrado) return;
    rumoMostrado = rumo;
    bussolaIco.style.transform = `rotate(${-rumo}deg)`;
  }, 250);
  const tresD = $('perspectiva');
  tresD.addEventListener('click', () => {
    const plano = mapa.inclinacao() > 12;
    mapa.irPara({inclinacao: plano ? 1 : 50, duracao: 700});
    tresD.setAttribute('aria-pressed', String(!plano));
  });
  const interiorBtn = $('interiores');
  let comInterior = true;
  try { comInterior = localStorage.getItem('mapa-interiores') !== 'nao'; } catch { /* ok */ }
  interiorBtn.setAttribute('aria-pressed', String(comInterior));
  mapa.interior(comInterior);
  interiorBtn.addEventListener('click', () => {
    comInterior = !comInterior;
    interiorBtn.setAttribute('aria-pressed', String(comInterior));
    mapa.interior(comInterior);
    try { localStorage.setItem('mapa-interiores', comInterior ? 'sim' : 'nao'); } catch { /* ok */ }
    aviso(comInterior ? 'Interior dos prédios ligado ao aproximar.' : 'Interior dos prédios desligado.', 2200);
  });
  const temaBtn = $('tema');
  const marcarTema = () => {
    const escuro = document.documentElement.dataset.theme === 'dark';
    temaBtn.setAttribute('aria-pressed', String(escuro));
    temaBtn.setAttribute('aria-label', escuro ? 'Modo claro' : 'Modo escuro');
    temaBtn.title = escuro ? 'Modo claro' : 'Modo escuro';
  };
  marcarTema();
  addEventListener('tema', marcarTema);
  temaBtn.addEventListener('click', () => { window.temaFcte?.trocar(); });
  $('localizar').addEventListener('click', () => { void localizar(); });
  $('compartilhar-local').addEventListener('click', async () => {
    const p = meuPonto || (await gps.obter())?.ponto;
    if (!p) { aviso('Não consegui sua localização.'); return; }
    compartilhar('Estou aqui no campus', `#aqui=${p[1].toFixed(6)},${p[0].toFixed(6)}`);
  });

  /* ---------------------------------------------------------------- links (#...) */
  function aplicarHash() {
    let h = location.hash.slice(1);
    try { h = decodeURIComponent(h); } catch { /* ok */ }
    if (!h || !campus) return;
    if (h.startsWith('rota=')) {
      const link = lerHashRota(h);
      const destino = link && decodificar(link.destino);
      if (!destino) { aviso('Esse destino não existe mais no mapa. Me pergunta pelo nome que eu procuro.', 6000); return; }
      abrirRota(destino, decodificar(link!.origem));
      if (link!.acessivel && rota) { rota.acessivel = true; ($('r-acessivel-chk') as HTMLInputElement).checked = true; calcular(); }
      return;
    }
    if (h.startsWith('aqui=')) {
      const [lat, lng] = h.slice(5).split(',').map(Number);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) return;
      mapa.marcador('compartilhado', [lng, lat, .3], pino('destino', imgFigma('destaques/local', 36)));
      mapa.irPara({centro: [lng, lat], zoom: 18.3, duracao: 800});
      return;
    }
    const [predio, sala] = h.split('/');
    const it = sala ? indice.find((x) => x.predio === predio && x.sala === sala) : indice.find((x) => x.alvo.tipo === 'predio' && x.predio === predio);
    if (it) abrirDetalhe(it);
  }
  addEventListener('hashchange', aplicarHash);

  void carregar().catch((e) => { console.error('mapa3d navegação', e); aviso('Não consegui carregar a busca e as rotas. Recarregue a página.'); });
  return {abrirPredio};
}
