/* Assistente do campus (Milton), em painel sobre o mapa 3D (página inicial).
   Manda a pergunta ao orquestrador (/api/chat) e mostra cada parte da resposta com o selo
   do sistema que respondeu (Grupo 09: serviços/infraestrutura e mapa; Grupo 04: RUmo).
   "Ver no mapa" troca só o # da URL: o campus.ts abre o prédio e a sala sem recarregar.

   O painel é um componente React (montado no lugar de #assistente-raiz). O que fica fora
   dele (botão flutuante e cartão do Milton, balão de boas-vindas, window.milton) continua
   aqui embaixo e conversa com o painel pela loja `estado`.
   Tudo que vem do servidor é renderizado como texto pelo React (nunca como HTML). A exceção é o
   prato do RU (parte.prato): o SVG é desenhado aqui por src/ru/prato.ts, que escapa os nomes. */
import {Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import {miltonSvg, montarMilton, type Milton} from './milton.ts';
import {EXTRAS as EXTRAS_RU, GRUPOS_DESJEJUM, GRUPOS_PRATO, NOME_GRUPO, desenharPrato, grupoDe, icone, type Item} from '../ru/prato.ts';
import {Loja, useLoja} from './loja.ts';
import {$} from '../shared/dom.ts';
import {modoAvancado} from '../shared/modo.ts';
import {Icone} from '../ui/Icone.tsx';
import {guia} from '../pets/guia.ts';
import {useGuia} from '../pets/usarGuia.ts';
import {ORIGEM_GPS, resolverNavegacao, limparOrigemNavegacaoChat, type PlanoNavegacao, type EscolhasNavegacao, type ResolucaoNavegacao} from './navegacao_chat.ts';
import {duracao, interpretarPedidoDia, type Bloco, type PlanoDia, type Sugestao} from '../app/dia.ts';
import {falaDoDia, prepararDia} from './dia_chat.ts';
import {montarHashRota} from './rotavista.ts';
import {CHAVES, ler} from '../app/armazem.ts';
import {lerGrade} from '../app/grade.ts';

const CHAVE = 'campus-fcte-chat-v1';
const MAX_TURNOS = 30;
const LARGO = matchMedia('(min-width:900px)');

interface Fonte {
  n: number | string; url?: string; titulo?: string; pagina?: number | string; orgao?: string; doc_id?: string;
  secao?: string; versao?: string; chunk_id?: string; trecho?: string;
}
interface Parte {
  grupo?: string; dominio?: string; rotulo?: string; resposta?: string; encontrou_base?: boolean; indisponivel?: boolean;
  fontes?: Fonte[]; alertas?: string[]; acoes?: {url: string; rotulo: string}[];
  request_id?: string; base_version?: string; modelo?: string; backend?: string;
  prato?: PratoRU;
  pergunta?: string;   // a subpergunta que o backend mandou para este grupo
  trace?: TraceRumo;
  navegacao?: PlanoNavegacao;
  navegacao_pendente?: ResolucaoNavegacao['pendencia'];
  navegacao_escolhas?: EscolhasNavegacao;
  dia?: PlanoDia;
}
// Trace do orquestrador do RUmo, resumido pelo backend (consultas_rag.resumir_trace).
interface TraceRumo {
  subperguntas: string[];
  execucoes: {agente: string; subpergunta: string; tempo_s: number | null; trechos: number | null; ferramenta: string; erro: string}[];
  validacao: {agente: string; aprovado: boolean; motivos: string[]}[];
  degradado: boolean; avisos: string[];
}

/** "Como cheguei nisso": agentes, ferramentas e validação factual do RUmo, para quem quiser conferir. */
function TraceDoRumo({trace}: {trace: TraceRumo}) {
  const execucoes = Array.isArray(trace.execucoes) ? trace.execucoes : [];
  const validacao = Array.isArray(trace.validacao) ? trace.validacao : [];
  if (!execucoes.length && !validacao.length) return null;
  return (
    <details className="as-fontes as-trace">
      <summary>Como cheguei nisso</summary>
      {trace.subperguntas?.length > 1 ? <p>{`Dividi em ${trace.subperguntas.length} perguntas: ${trace.subperguntas.map((s) => `“${s}”`).join(' e ')}.`}</p> : null}
      <ol>
        {execucoes.map((e, i) => (
          <li key={i}>
            <strong>{e.agente}</strong>{e.ferramenta ? ` · ferramenta ${e.ferramenta}` : ''}
            {typeof e.trechos === 'number' ? ` · ${e.trechos} ${e.trechos === 1 ? 'trecho' : 'trechos'}` : ''}
            {typeof e.tempo_s === 'number' ? ` · ${e.tempo_s < 0.001 ? '<1' : Math.round(e.tempo_s * 1000)} ms` : ''}
            {e.erro ? ` · falhou: ${e.erro}` : ''}
            {e.subpergunta ? <small>{` “${e.subpergunta}”`}</small> : null}
          </li>
        ))}
      </ol>
      {validacao.map((v, i) => (
        <p key={i}>{`Agente Validador (${v.agente}): ${v.aprovado ? 'aprovou, toda afirmação tem fonte' : 'pediu correção'}`}{v.motivos.length ? ` · ${v.motivos.join('; ')}` : ''}</p>
      ))}
      {trace.degradado ? <p>Respondi em modo reduzido: copiei as frases das fontes, sem redação por IA.</p> : null}
    </details>
  );
}

// Prato do RU que vem junto da resposta do RUmo sobre cardápio (backend/ru.py, prato_do_chat).
interface PratoRU {data: string; dia_semana: string; refeicao: {id: string; nome: string; inicio: string; fim: string}; itens: Item[]; url: string}
interface Resposta {partes?: Parte[]; milton?: {fala: string; humor: string}; erro?: string; offline?: boolean}
interface Turno {pergunta: string; resposta: Resposta | null}

const STATUS: Record<string, string> = {thinking: 'pensando…', offline: 'sem internet', comemorando: 'chegamos!'};

// Três sugestões só (docs/MILTON_PERSONA.md), na tela de abertura: o resto a pessoa descobre conversando.
const SUGESTOES: {icone: string; titulo: string; texto: string; pergunta: string}[] = [
  {icone: 'badges/ru', titulo: 'O que tem no almoço?', texto: 'O cardápio de hoje no prato', pergunta: 'O que tem no almoço hoje?'},
  {icone: 'abas/mapa-ativo', titulo: 'Onde fica uma sala', texto: 'Eu te levo até a porta', pergunta: 'Onde fica o Lab. de Hardware?'},
  {icone: 'badges/onibus', titulo: 'Ônibus pra FCTE', texto: 'Linhas e horários no mapa', pergunta: 'Qual ônibus pego para a FCTE?'},
  {icone: 'sistema/grade', titulo: 'Como vai ser meu dia?', texto: 'Aulas, buracos e trajetos de amanhã', pergunta: 'Como vai ser meu dia amanhã?'},
];

/* ---------- estado compartilhado com o resto da página ---------- */

const estado = new Loja<{aberto: boolean; focar: boolean; humor: string}>({aberto: false, focar: true, humor: 'idle'});
// O painel registra aqui a função de perguntar (window.milton e a busca do mapa usam).
// Até o painel montar, a pergunta (ex.: ?pergunta= na URL) espera na fila.
const ponte: {perguntar: (texto: string) => void; fila: string | null} = {
  fila: null,
  perguntar(texto) { ponte.fila = texto; },
};

/* ---------- utilidades ---------- */

/* Só links do próprio app ("/#ued/T-004", "/planta?...") ou http(s) externos. */
function urlSegura(url: unknown): string | null {
  if (typeof url !== 'string' || !url) return null;
  if (url.startsWith('/') && !url.startsWith('//')) return url;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch { return null; }
}

/** Lista com busca no lugar do <select> nativo: digita parte do nome e toca na opção. */
function EscolherOpcao({titulo, opcoes, desativado, aoEscolher}: {titulo: string; opcoes: {chave: string; rotulo: string}[]; desativado: boolean; aoEscolher: (chave: string) => void}) {
  const [q, setQ] = useState('');
  const norm = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const partes = norm(q).split(/\s+/).filter(Boolean);
  const achadas = (partes.length ? opcoes.filter((o) => partes.every((x) => norm(o.rotulo).includes(x))) : opcoes).slice(0, partes.length ? 8 : 5);
  return (
    <div className="as-escolher">
      <span className="as-escolher-titulo">{titulo}</span>
      {opcoes.length > 6 ? <input className="as-escolher-busca" type="search" value={q} placeholder="Digite o prédio ou a sala" onChange={(e) => setQ(e.target.value)} disabled={desativado} aria-label={titulo} /> : null}
      <ul className="as-escolher-lista">
        {achadas.map((o) => (
          <li key={o.chave}><button type="button" disabled={desativado} onClick={() => aoEscolher(o.chave)}>
            {o.rotulo.split(' · ').map((t, i, a) => (i === a.length - 1 ? <strong key={i}>{t}</strong> : <small key={i}>{t} · </small>))}
          </button></li>
        ))}
        {!achadas.length ? <li className="as-escolher-vazio">Nada com esse nome.</li> : null}
      </ul>
    </div>
  );
}

function Link({url, className, title, rotuloAria, children}: {url?: string; className?: string; title?: string; rotuloAria?: string; children: ReactNode}) {
  const seguro = urlSegura(url);
  if (!seguro) return <span className={className} title={title} aria-label={rotuloAria}>{children}</span>;
  const externo = !seguro.startsWith('/');
  return (
    <a className={className} href={seguro} title={title} aria-label={rotuloAria}
       target={externo ? '_blank' : undefined} rel={externo ? 'noopener noreferrer' : undefined}>{children}</a>
  );
}

function salvar(turnos: Turno[]) {
  try { sessionStorage.setItem(CHAVE, JSON.stringify(turnos.slice(-MAX_TURNOS))); } catch { /* modo privado */ }
}

function carregar(): Turno[] {
  try { return JSON.parse(sessionStorage.getItem(CHAVE) || '[]'); } catch { return []; }
}

/* ---------- texto com **negrito**, listas "- " e citações [n] ---------- */

function inline(texto: string, fontes: Fonte[]): ReactNode[] {
  const nos: ReactNode[] = [];
  const re = /\*\*(.+?)\*\*|\[(\d{1,2})\]/g;
  let ultimo = 0, m: RegExpExecArray | null;
  while ((m = re.exec(texto))) {
    if (m.index > ultimo) nos.push(texto.slice(ultimo, m.index));
    if (m[1] !== undefined) nos.push(<strong key={m.index}>{m[1]}</strong>);
    else {
      const n = m[2];
      const fonte = fontes.find((f) => Number(f.n) === Number(n));
      if (fonte) {
        const titulo = [fonte.titulo, fonte.pagina ? `p. ${fonte.pagina}` : ''].filter(Boolean).join(' · ');
        nos.push(<Link key={m.index} url={fonte.url} className="as-cita" title={titulo} rotuloAria={`Fonte ${n}: ${titulo}`}>{n}</Link>);
      } else nos.push(m[0]);
    }
    ultimo = re.lastIndex;
  }
  if (ultimo < texto.length) nos.push(texto.slice(ultimo));
  return nos;
}

function Blocos({texto, fontes}: {texto?: string; fontes: Fonte[]}) {
  // Linhas "- item" seguidas viram uma lista; o resto, parágrafos.
  const grupos: ({tipo: 'ul'; itens: string[]} | {tipo: 'p'; texto: string})[] = [];
  let lista: {tipo: 'ul'; itens: string[]} | null = null;
  for (const linha of String(texto || '').split('\n')) {
    const item = linha.match(/^\s*[-•*]\s+(.*)$/);
    if (item) {
      if (!lista) { lista = {tipo: 'ul', itens: []}; grupos.push(lista); }
      lista.itens.push(item[1].replace(/^#+\s*/, ''));
    } else if (linha.trim()) {
      lista = null;
      grupos.push({tipo: 'p', texto: linha.replace(/^#+\s*/, '')});
    } else lista = null;
  }
  return <>{grupos.map((g, i) => (g.tipo === 'ul'
    ? <ul key={i}>{g.itens.map((t, k) => <li key={k}>{inline(t, fontes)}</li>)}</ul>
    : <p key={i}>{inline(g.texto, fontes)}</p>))}</>;
}

/* ---------- mensagens ---------- */

// Rostinho do Milton nos balões: o retrato parado do pet (pets/mascote.ts), nunca dado do servidor.
// Do tamanho do balão (antes era gerado com 64 px dentro da caixa de 32: só aparecia a orelha) e
// sem guardar o texto, para trocar junto com o pet e não ficar vazio antes do desenho carregar.
function Avatar() {
  const g = useGuia();
  return <span key={g.id} className="as-av" aria-hidden="true" dangerouslySetInnerHTML={{__html: miltonSvg(32)}} />;
}

/* O prato do dia desenhado na conversa, para ver o que é a comida. Mesmo desenho da tela /ru
   (modo leve), com o primeiro item de cada grupo; "Montar meu prato" abre a tela completa. */
function PratoNoChat({prato}: {prato: PratoRU}) {
  const itens = Array.isArray(prato.itens) ? prato.itens.filter((i) => i && typeof i.nome === 'string') : [];
  if (!itens.length) return null;
  const grupos = prato.refeicao?.id === 'desjejum' ? GRUPOS_DESJEJUM : GRUPOS_PRATO;
  const escolha = Object.fromEntries(grupos.map((g) => [g, itens.find((i) => grupoDe(i.categoria) === g && i.categoria !== 'vegetariano')
    || itens.find((i) => grupoDe(i.categoria) === g) || null]));
  const extras = itens.filter((i) => !grupos.includes(grupoDe(i.categoria)) && (EXTRAS_RU.includes(i.categoria) || !GRUPOS_PRATO.includes(grupoDe(i.categoria))));
  const svg = desenharPrato({grupos, escolha, extras});
  const linhas = [...grupos.filter((g) => escolha[g]).map((g) => [g, escolha[g]!] as const), ...extras.map((i) => [i.categoria, i] as const),
    ...itens.filter((i) => i.categoria === 'vegetariano' && !Object.values(escolha).includes(i)).map((i) => ['proteina', i] as const)];
  const [, mes, dia] = String(prato.data || '').split('-');
  return (
    <figure className="as-prato">
      <figcaption>
        <strong>{prato.refeicao?.nome || 'Refeição'}</strong>
        <span>{`${prato.dia_semana || ''}${dia ? `, ${dia}/${mes}` : ''}${prato.refeicao?.inicio ? ` · ${prato.refeicao.inicio}–${prato.refeicao.fim}` : ''}`}</span>
      </figcaption>
      <div className="as-prato-svg" dangerouslySetInnerHTML={{__html: svg}} />
      <ul className="as-prato-itens">
        {linhas.map(([g, item], i) => (
          <li key={i}>
            <span className="as-prato-ico" dangerouslySetInnerHTML={{__html: icone(g, item)}} />
            <span><small>{item.categoria === 'vegetariano' ? 'Vegetariana' : NOME_GRUPO[g] || g}</small>{item.nome}</span>
          </li>
        ))}
      </ul>
      <Link url={prato.url || '/ru'} className="u-btn u-btn--principal as-prato-btn">Montar meu prato</Link>
    </figure>
  );
}

/* ---------- seu dia (app/dia.ts): aulas, trajetos, buracos e o que fazer neles ----------
   Cada linha é um toque só (a aula abre no mapa, a sugestão e o trajeto abrem a rota, chegada e saída
   abrem o ônibus). As linhas entram com a mola do app (app/movimento.css) quando aparecem ao rolar. */

const ICONE_SUGESTAO: Record<Sugestao['tipo'], string> = {ru: '🍽️', estudo: '📚', lanche: '🥪', descanso: '🌳', evento: '🎟️'};
const aPe = (m?: number | null) => (typeof m === 'number' ? `🚶 ${m} min` : '');
const salaChave = (predio: string, sala: string) => (sala ? `${predio}/${sala}` : predio);
const Seta = ({externa}: {externa?: boolean}) => <span className="as-dia-seta" aria-hidden="true">{externa ? '↗' : '›'}</span>;

/** Revela as linhas do cartão ao entrarem na área visível da conversa, em cascata. */
function useRevelar() {
  const raiz = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = raiz.current;
    if (!el) return;
    const alvos = [...el.querySelectorAll<HTMLElement>('[data-revela]')];
    let obs: IntersectionObserver | null = null;
    const revelar = (lista: HTMLElement[]) => lista.forEach((a, k) => { a.style.setProperty('--k', String(k)); a.classList.add('revelado'); });
    if (!('IntersectionObserver' in window)) { revelar(alvos); return; }
    // Espera a rolagem até o início do cartão terminar: senão tudo passaria pela tela de uma vez.
    const espera = setTimeout(() => {
      obs = new IntersectionObserver((entradas) => {
        const vistos = entradas.filter((e) => e.isIntersecting).map((e) => e.target as HTMLElement)
          .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);
        vistos.forEach((a) => obs?.unobserve(a));
        revelar(vistos);
      }, {root: el.closest('.as-corpo'), threshold: 0.15, rootMargin: '0px 0px -6% 0px'});
      alvos.forEach((a) => obs?.observe(a));
    }, 550);
    return () => { clearTimeout(espera); obs?.disconnect(); };
  }, []);
  return raiz;
}

function SugestaoDia({s, de}: {s: Sugestao; de: string}) {
  const url = s.lugar ? `/#${montarHashRota(de, salaChave(s.lugar.predio, s.lugar.sala))}` : s.url || undefined;
  return (
    <li data-revela="">
      <Link url={url} className={`as-dia-sug as-dia-sug--${s.tipo}`}>
        <span className="as-dia-sug-ico" aria-hidden="true">{ICONE_SUGESTAO[s.tipo]}</span>
        <span className="as-dia-txt"><strong>{s.titulo}</strong><small>{[s.detalhe, aPe(s.minutos)].filter(Boolean).join(' · ')}</small></span>
        {url ? <Seta externa={!url.startsWith('/')} /> : null}
      </Link>
    </li>
  );
}

function DiaNoChat({plano}: {plano: PlanoDia}) {
  const raiz = useRevelar();
  const [, mes, dia] = plano.data.split('-');
  let anterior = '';
  const linhas = plano.blocos.map((b: Bloco, i) => {
    if (b.tipo === 'aula') {
      anterior = salaChave(b.predio, b.sala);
      return (
        <li key={i} className="as-dia-aula" data-revela="">
          <span className="as-dia-hora">{b.inicio}<small>{b.fim}</small></span>
          <Link url={b.predio ? `/#${anterior}` : undefined} className="as-dia-cartao">
            <span className="as-dia-txt"><strong>{b.nome}</strong><small>{b.local}</small></span>
            {b.predio ? <Seta /> : null}
          </Link>
        </li>
      );
    }
    if (b.tipo === 'trajeto') {
      return (
        <li key={i} className="as-dia-trajeto" data-revela="">
          <span className="as-dia-hora" aria-hidden="true" />
          <Link url={`/#${montarHashRota(b.origem, b.destino)}`} className="as-dia-caminho">
            {`🚶 ${typeof b.minutos === 'number' ? `${b.minutos} min` : 'Caminho'} até ${b.para}`}<Seta />
          </Link>
        </li>
      );
    }
    if (b.tipo === 'buraco') {
      const de = anterior;
      return (
        <li key={i} className="as-dia-buraco" data-revela="">
          <span className="as-dia-hora">{b.inicio}<small>{b.fim}</small></span>
          <div className="as-dia-livre">
            <strong>{`Buraco de ${duracao(b.minutos)}`}</strong>
            {b.sugestoes.length ? <ul>{b.sugestoes.map((s, k) => <SugestaoDia key={k} s={s} de={de} />)}</ul> : <small>Dá uma respirada!</small>}
          </div>
        </li>
      );
    }
    const chegada = b.tipo === 'chegada';
    return (
      <li key={i} className="as-dia-ponta" data-revela="">
        <span className="as-dia-hora" aria-hidden="true">{chegada ? '🚌' : '🏠'}</span>
        <Link url={b.onibus} className="as-dia-cartao as-dia-cartao--leve">
          <span className="as-dia-txt">
            <strong>{chegada ? 'Chegada' : `Saída às ${b.hora}`}</strong>
            <small>{chegada
              ? (b.minutos ? `Da ${b.parada} até a 1ª aula: ${b.minutos} min a pé · ônibus` : 'Chegue uns minutinhos antes · ver ônibus')
              : (b.minutos ? `${b.minutos} min a pé até a ${b.parada} · ônibus pra casa` : 'Ver ônibus pra casa')}</small>
          </span>
          <Seta externa />
        </Link>
      </li>
    );
  });
  return (
    <figure className="as-dia" ref={raiz as React.RefObject<HTMLElement & HTMLDivElement>}>
      <figcaption data-revela="">
        <span><strong>{`Seu dia · ${plano.rotulo.charAt(0).toUpperCase()}${plano.rotulo.slice(1)}`}</strong>
          {plano.aulas ? <small>{`${plano.aulas} aula${plano.aulas > 1 ? 's' : ''} · ${plano.buracos ? `${plano.buracos} buraco${plano.buracos > 1 ? 's' : ''}` : 'sem buracos'}`}</small> : null}</span>
        <span className="as-dia-data">{`${plano.diaSemana}, ${dia}/${mes}`}</span>
      </figcaption>
      {linhas.length ? <ol className="as-dia-linha" data-revela="">{linhas}</ol> : null}
      {plano.extrasLivre.length ? <ul className="as-dia-extras">{plano.extrasLivre.map((s, k) => <SugestaoDia key={k} s={s} de="" />)}</ul> : null}
      {plano.semGrade ? <Link url="/?tela=grade" className="u-btn u-btn--principal as-prato-btn">Enviar minha grade</Link> : null}
    </figure>
  );
}

async function prepararNavegacao(p: Parte, escolhas: EscolhasNavegacao = {}): Promise<Parte> {
  if (!p.navegacao || p.navegacao.operacao === 'contar') return p;
  const resultado = await resolverNavegacao(p.navegacao, escolhas);
  return {...p, resposta: resultado.texto, acoes: resultado.acoes || [],
    navegacao_pendente: resultado.pendencia, navegacao_escolhas: escolhas};
}

const PERGUNTA_ESPECIFICA_RU = /vegan|vegetarian|leve|lactose|gl[uú]ten|alerg|carne|frango|peixe|su[ií]n|porco|calori|prote[ií]n|sobremesa|doce|fruta|saud[aá]vel|dieta|pre[cç]o|cust|valor|hor[aá]rio|abre|fecha|sem\s/i;

function CartaoParte({p: inicial, fala}: {p: Parte; fala?: string}) {
  const [p, setParte] = useState(inicial);
  const [escolha, setEscolha] = useState('');
  const [calculando, setCalculando] = useState(false);
  // "O que tem no almoço?": o prato basta. Pergunta com filtro (vegana, mais leve, sem carne,
  // preço...) precisa do texto do RUmo, senão a resposta some e só fica o cardápio.
  const soPrato = !modoAvancado() && Boolean(inicial.prato?.itens?.length) && !PERGUNTA_ESPECIFICA_RU.test(inicial.pergunta || '');
  const longa = !soPrato && !inicial.dia && !modoAvancado() && String(inicial.resposta || '').length > 160;
  const [inteira, setInteira] = useState(false);
  const [usandoGps, setUsandoGps] = useState(false);
  useEffect(() => { setParte(inicial); setEscolha(''); }, [inicial]);
  const continuar = async (valor: string) => {
    if (!valor || !p.navegacao_pendente || calculando) return;
    setCalculando(true);
    setUsandoGps(valor === ORIGEM_GPS);
    try {
      setParte(await prepararNavegacao(p, {...p.navegacao_escolhas, [p.navegacao_pendente.tipo]: valor}));
      setEscolha('');
    } catch { setParte({...p, resposta: 'Não consegui calcular o caminho. Escolha a origem e tente novamente.'}); }
    finally { setCalculando(false); setUsandoGps(false); }
  };
  const trocarOrigem = async () => {
    if (calculando) return;
    limparOrigemNavegacaoChat();
    setCalculando(true);
    setEscolha('');
    try {
      setParte(await prepararNavegacao(p, {destino: p.navegacao_escolhas?.destino}));
    } catch {
      setParte({...p, resposta: 'Não consegui alterar o ponto de partida. Tente novamente.'});
    } finally { setCalculando(false); }
  };
  const fontes = Array.isArray(p.fontes) ? p.fontes : [];
  const classes = ['as-parte', p.grupo];
  if (p.indisponivel) classes.push('fora');
  else if (!p.encontrou_base) classes.push('sem-base');
  const sub = p.grupo === 'grupo09' ? 'Grupo 09' : p.grupo === 'grupo04' ? 'Grupo 04' : '';
  const alertas = Array.isArray(p.alertas) ? p.alertas : [];
  const acoes = (Array.isArray(p.acoes) ? p.acoes : []).slice(0, modoAvancado() ? undefined : 2);
  const registro = [p.request_id ? `Execução: ${p.request_id}` : '', p.base_version ? `Base: ${p.base_version}` : '',
    p.modelo ? `Modelo: ${p.modelo}` : '', p.backend ? `Modo: ${p.backend}` : ''].filter(Boolean).join(' · ');
  return (
    <article className={classes.filter(Boolean).join(' ')}>
      {modoAvancado() ? (
        <div className="as-cab">
          <span className="as-selo">{p.rotulo || 'Assistente'}</span>
          {sub ? <span className="as-sub">{sub}</span> : null}
        </div>
      ) : null}
      {fala ? <p className="as-fala-dentro">{inline(fala, [])}</p> : null}
      {p.prato ? <PratoNoChat prato={p.prato} /> : null}
      {p.dia ? <><div className="as-texto as-dia-fala"><Blocos texto={p.resposta} fontes={fontes} /></div><DiaNoChat plano={p.dia} /></> : null}
      {soPrato || p.dia ? null : <div className={`as-texto${longa && !inteira ? ' as-texto--curto' : ''}`}><Blocos texto={p.resposta} fontes={fontes} /></div>}
      {longa && !inteira ? <button type="button" className="as-ver-mais" onClick={() => setInteira(true)}>Ver mais</button> : null}
      {p.navegacao_pendente ? (
        <form className="as-localizacao" onSubmit={(e) => {
          e.preventDefault();
          void continuar(escolha);
        }}>
          {p.navegacao_pendente.tipo === 'origem' ? (
            <button className="u-btn u-btn--principal" type="button" disabled={calculando}
                    onClick={() => { void continuar(ORIGEM_GPS); }}>
              {usandoGps ? 'Obtendo sua localização…' : 'Usar minha localização'}
            </button>
          ) : null}
          <EscolherOpcao titulo={p.navegacao_pendente.tipo === 'andar' ? 'Em qual andar você está?'
              : p.navegacao_pendente.tipo === 'origem' ? 'Ou escolha de onde vai sair' : 'Para qual ambiente você quer ir?'}
            opcoes={p.navegacao_pendente.opcoes} desativado={calculando} aoEscolher={(chave) => { setEscolha(chave); void continuar(chave); }} />
          {calculando ? <p className="as-calculando">Calculando caminhos…</p> : null}
          <span role="status" aria-live="polite">{calculando ? usandoGps ? 'Aguardando a localização autorizada no navegador.' : 'Comparando os caminhos nas plantas do campus.' : ''}</span>
        </form>
      ) : null}
      {alertas.length ? (
        <p className="as-alerta tecnico">{`Confira na fonte: ${alertas.join(', ')} não aparece${alertas.length > 1 ? 'm' : ''} nos trechos usados.`}</p>
      ) : null}
      {acoes.length ? (
        <div className="as-acoes">
          {acoes.map((a, i) => <Link key={i} url={a.url} className={i === 0 ? 'u-btn u-btn--principal' : 'u-btn'}>{modoAvancado() ? a.rotulo : a.rotulo.replace(/^Ver .+ no mapa$/, 'Ver no mapa')}</Link>)}
        </div>
      ) : null}
      {p.navegacao && ['rota', 'proximidade'].includes(p.navegacao.operacao) && !p.navegacao_pendente ? (
        <div className="as-acoes">
          <button className="u-btn" type="button" disabled={calculando} onClick={() => { void trocarOrigem(); }}>
            Alterar ponto de partida
          </button>
        </div>
      ) : null}
      {fontes.length ? (
        <details className="as-fontes">
          <summary>{`Fonte${fontes.length > 1 ? 's' : ''}: ${[...new Set(fontes.map((f) => String(f.titulo || f.orgao || f.doc_id || 'Fonte')))].slice(0, 2).join(' · ')}${fontes.length > 2 ? ` e mais ${fontes.length - 2}` : ''}`}</summary>
          <ol>
            {fontes.map((f, i) => {
              const extra = [f.orgao, f.pagina ? `p. ${f.pagina}` : '', f.secao, f.versao ? `versão ${f.versao}` : '', f.chunk_id]
                .filter(Boolean).join(' · ');
              return (
                <li key={i} value={Number(f.n) || undefined}>
                  <Link url={f.url}>{f.titulo || f.doc_id || 'Fonte'}</Link>{extra ? ` · ${extra}` : ''}
                  {typeof f.trecho === 'string' && f.trecho ? (
                    <details><summary>Trecho utilizado</summary><p>{f.trecho}</p></details>
                  ) : null}
                </li>
              );
            })}
          </ol>
        </details>
      ) : null}
      {p.trace ? <TraceDoRumo trace={p.trace} /> : null}
      {modoAvancado() && (p.request_id || p.base_version) ? (
        <details className="as-fontes"><summary>Registro da consulta</summary><p>{registro}</p></details>
      ) : null}
    </article>
  );
}

// Falhas da IA (sem servidor, 5xx, origem recusada): mostra o cartão "sem IA". Limite de
// perguntas e demora continuam com a frase própria.
const semIa = (erro: string) => !/muitas perguntas|demorou|segundinhos/i.test(erro);

function MsgResposta({resposta, pergunta}: {resposta: Resposta; pergunta?: string}) {
  return (
    <div className="as-msg bot">
      <Avatar />
      <div className="as-respostas">
        {resposta.milton?.fala && (modoAvancado() || resposta.erro || !resposta.partes?.length) ? (
          <div className="as-bolha-bot as-fala"><p>{inline(resposta.milton.fala, [])}</p></div>
        ) : null}
        {resposta.erro ? (semIa(resposta.erro) ? (
          // Figma 52:2967 (Milton sem IA): diz o que não dá e o que ainda funciona.
          <div className="as-sem-ia">
            <p>Ops, essa eu não consegui agora 😅 Tenta de novo daqui a pouquinho?</p>
            <div className="as-sem-ia-acoes">
              {pergunta ? <button type="button" onClick={() => ponte.perguntar(pergunta)}>Tentar de novo</button> : null}
              <a href="/?tela=ru">Ver cardápio</a>
            </div>
          </div>
        ) : (
          <p className="as-erro">{resposta.erro}</p>
        )) : (resposta.partes || []).map((p, i) => <CartaoParte key={i} p={p} fala={i === 0 && !modoAvancado() ? resposta.milton?.fala : undefined} />)}
      </div>
    </div>
  );
}

/* ---------- carregamento ---------- */

// Carregamento (docs/MILTON_PERSONA.md, humor "pensando"): um ícone do assunto com um anel pulsando,
// a frase do Milton brilhando e trocando sozinha, e uma barrinha de progresso. Sem os três pontinhos.
const ASSUNTOS: {re: RegExp; icone: string; frases: string[]}[] = [
  {re: /meu dia|minha agenda|minhas aulas|tenho aula|que aulas?/i, icone: 'sistema/grade', frases: ['Abrindo sua grade…', 'Montando seu dia…', 'Calculando os trajetos…']},
  {re: /almo[cç]o|jantar|caf[eé]|card[aá]pio|\bru\b|comida|prato|refei[cç]/i, icone: 'badges/ru', frases: ['Espiando a cozinha do RU…', 'Conferindo o cardápio…', 'Hmm, tá cheirando bem…']},
  {re: /onde|sala|lab|banheiro|pr[eé]dio|andar|chegar|rota|perto/i, icone: 'abas/mapa-ativo', frases: ['Procurando no mapa…', 'Andando pelos corredores…', 'Achando o melhor caminho…']},
  {re: /[oô]nibus|bus[aã]o|brt|transporte/i, icone: 'badges/onibus', frases: ['Olhando as linhas…', 'Preparando sua viagem…']},
  {re: /disciplina|mat[eé]ria|pr[eé]-?requisito|matr[ií]cula|turma|fluxo/i, icone: 'sistema/grade', frases: ['Folheando o fluxo do curso…', 'Conferindo as disciplinas…']},
];
const PADRAO = {icone: 'abas/milton-ativo', frases: ['Pensando aqui…', 'Juntando as peças…', 'Já já te respondo…']};
const FRASES_DEMORA = ['Só mais um pouquinho…', 'Tá quase, prometo!', 'Essa tá dando trabalho, mas eu acho!'];

function Pensando({pergunta, demorando}: {pergunta: string; demorando: boolean}) {
  const assunto = ASSUNTOS.find((a) => a.re.test(pergunta)) || PADRAO;
  const frases = demorando ? FRASES_DEMORA : assunto.frases;
  const [i, setI] = useState(0);
  useEffect(() => {
    setI(0);
    const t = setInterval(() => setI((x) => x + 1), 2400);
    return () => clearInterval(t);
  }, [frases]);
  const frase = frases[i % frases.length];
  return (
    <div className="as-carregando" role="status" aria-live="polite">
      <span className="as-carregando-icone" aria-hidden="true"><Icone nome={assunto.icone} tamanho={30} /></span>
      <div className="as-carregando-meio">
        <span id="pensando-texto" key={frase} className="as-carregando-frase">{frase}</span>
        <span className="as-carregando-barra" aria-hidden="true"><i /></span>
      </div>
    </div>
  );
}

/* ---------- envio ---------- */

function historicoPara(turnos: Turno[]) {
  const h: {papel: string; texto: string}[] = [];
  for (const t of turnos.slice(-5)) {
    h.push({papel: 'usuario', texto: t.pergunta.slice(0, 4000)});
    if (t.resposta && !t.resposta.erro) {
      h.push({papel: 'assistente', texto: (t.resposta.partes || []).map((p) => p.resposta).join('\n').slice(0, 4000)});
    }
  }
  return h;
}

const DIAS_RUMO = ['', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];

function contextoLocal(previousRequestId?: string): Record<string, unknown> {
  const ctx: Record<string, unknown> = {};
  if (previousRequestId) ctx.previous_request_id = previousRequestId;
  const curso = ler<{nome?: string} | null>(CHAVES.curso, null);
  if (curso?.nome) ctx.curso = curso.nome;
  const grade = lerGrade() || [];
  const aulas = grade.flatMap((a) =>
    (a.dias || [])
      .filter((d) => d >= 1 && d <= 6)
      .map((d) => ({
        dia: DIAS_RUMO[d],
        horario: a.inicio && a.fim ? `${a.inicio}-${a.fim}` : a.inicio || '',
        codigo: a.codigo || '',
        turma: (a.turma || '').replace(/\D/g, '').padStart(2, '0') || '',
        nome: a.nome || '',
        sala: a.local || a.sala || '',
      })),
  );
  const turmas = grade
    .filter((a) => a.codigo && !(a.dias && a.dias.length && a.inicio))
    .map((a) => ({codigo: a.codigo!, turma: (a.turma || '').replace(/\D/g, '').padStart(2, '0') || '01'}));
  if (aulas.length || turmas.length || curso?.nome) {
    ctx.perfil = {
      ...(curso?.nome ? {curso: curso.nome} : {}),
      ...(turmas.length ? {turmas} : {}),
      ...(aulas.length ? {aulas} : {}),
    };
  }
  const fluxo = ler<{aprovadas?: string[]} | null>('fcte-fluxo', null);
  if (Array.isArray(fluxo?.aprovadas) && fluxo.aprovadas.length) {
    ctx.aprovadas = fluxo.aprovadas.slice(0, 120);
  }
  return ctx;
}

async function consultar(texto: string, turnos: Turno[]): Promise<Resposta> {
  const controller = new AbortController();
  const limite = setTimeout(() => controller.abort(), 180000);
  try {
    // Pergunta de seguimento sobre serviços: o orquestrador continua a mesma consulta.
    const anterior = (turnos.at(-1)?.resposta?.partes || [])
      .find((p) => p.grupo === 'grupo09' && p.dominio === 'servicos_infraestrutura' && p.encontrou_base
        && !p.navegacao
        && typeof p.request_id === 'string' && /^[a-f0-9-]{36}$/i.test(p.request_id));
    const r = await fetch('/api/chat', {
      method: 'POST', credentials: 'same-origin', signal: controller.signal,
      headers: {'Content-Type': 'application/json'},
      // guia: o pet que conversa (o backend responde com o nome dele, "Eu sou a Capitu").
      body: JSON.stringify({mensagem: texto, historico: historicoPara(turnos), guia: guia().id,
        contexto: contextoLocal(anterior?.request_id)}),
    });
    const dados = await r.json().catch(() => ({}));
    if (r.ok && Array.isArray(dados.partes)) {
      dados.partes = await Promise.all(dados.partes.map((p: Parte) => prepararNavegacao(p)));
      return dados;
    }
    if (r.status === 429) return {erro: dados.detail || 'Ufa, muitas perguntas seguidas! Me dá uns segundinhos.'};
    if (dados.offline) return {erro: 'Estou sem conexão com o servidor agora.', offline: true};
    return {erro: typeof dados.detail === 'string' ? dados.detail : 'Não consegui responder agora. Tente de novo.'};
  } catch {
    return controller.signal.aborted ? {erro: 'A consulta demorou demais. Uma chamada iniciada pode ainda consumir cota; aguarde antes de repetir.'}
      : {erro: 'Estou sem conexão com o servidor agora.', offline: true};
  } finally {
    clearTimeout(limite);
  }
}

/* ---------- painel ---------- */

function Assistente() {
  const {aberto, focar, humor: humorAtual} = useLoja(estado);
  const g = useGuia();
  const [turnos, setTurnos] = useState<Turno[]>(carregar);
  const [pendente, setPendente] = useState<string | null>(null);
  const [demorando, setDemorando] = useState(false);
  const [texto, setTexto] = useState('');
  const [aviso, setAviso] = useState('');
  const corpo = useRef<HTMLDivElement>(null);
  const caixa = useRef<HTMLTextAreaElement>(null);
  const topo = useRef<HTMLSpanElement>(null);
  const turnosRef = useRef(turnos);
  turnosRef.current = turnos;
  const ocupado = useRef(false);
  const estadoCarregado = useRef(false);
  const jaAberto = useRef(false);

  const rolarFim = useCallback(() => {
    requestAnimationFrame(() => corpo.current?.scrollTo({top: corpo.current.scrollHeight, behavior: 'smooth'}));
  }, []);
  // Resposta longa (cartão do dia): mostra o começo dela, e o resto aparece conforme a pessoa rola.
  const rolarInicioDaResposta = useCallback(() => {
    requestAnimationFrame(() => {
      const c = corpo.current, msgs = c?.querySelectorAll('.as-msg.bot');
      const ultima = msgs?.[msgs.length - 1] as HTMLElement | undefined;
      if (!c || !ultima) return;
      c.scrollTo({top: c.scrollTop + ultima.getBoundingClientRect().top - c.getBoundingClientRect().top - 56, behavior: 'smooth'});
    });
  }, []);

  const perguntar = useCallback(async (bruto: string) => {
    const pergunta = bruto.trim();
    if (!pergunta || ocupado.current) return;
    // "Tirei foto de um cartaz", "quero publicar um evento": o Milton abre a câmera do cartaz
    // (Foto de evento pelo Milton, 28/11) em vez de mandar a pergunta para a IA.
    if (/(cartaz|panfleto|flyer)|publicar (um |o )?evento|divulgar (um |o )?evento/i.test(pergunta) && /(foto|tirei|fotograf|public|divulg|cartaz)/i.test(pergunta)) {
      const t: Turno = {pergunta, resposta: {partes: [{rotulo: guia().nome, resposta: 'Bora! Abri a câmera do cartaz: enquadra ele que eu leio o título, a data e o local, e você confere antes de publicar.', grupo: '', encontrou_base: true, fontes: []}]} as unknown as Resposta};
      setTurnos((x) => { const n = [...x, t]; salvar(n); return n; });
      fechar();
      dispatchEvent(new CustomEvent('fcte-ir', {detail: 'eventos/cartaz'}));
      return;
    }
    // "Como vai ser meu dia amanhã?": o cartão é montado aqui, com a grade que fica no aparelho.
    const pedidoDia = interpretarPedidoDia(pergunta);
    if (pedidoDia) {
      ocupado.current = true;
      setPendente(pergunta);
      humor('thinking');
      rolarFim();
      let plano: PlanoDia | null = null;
      try { plano = await prepararDia(pedidoDia); } catch { plano = null; }
      const parte: Parte = plano ? {grupo: 'assistente', rotulo: guia().nome, resposta: plano.fala, encontrou_base: true, fontes: [], dia: plano} : {};
      const resposta: Resposta = plano ? {partes: [parte], milton: {fala: '', humor: 'happy'}} : {erro: 'Não consegui montar seu dia agora. Tente de novo.'};
      const novos = [...turnosRef.current, {pergunta, resposta}];
      salvar(novos);
      setTurnos(novos);
      setPendente(null);
      ocupado.current = false;
      humor(plano ? 'happy' : 'confuso', 2600);
      if (plano) rolarInicioDaResposta(); else rolarFim();
      // A fala do guia vem do Gemini, com a personalidade do chat; enquanto isso vale o texto por regras.
      if (plano && !plano.semGrade) {
        const fala = await falaDoDia(plano);
        if (fala) setTurnos((x) => {
          const n = x.map((t) => (t.resposta === resposta ? {...t, resposta: {...resposta, partes: [{...parte, resposta: fala, dia: {...plano!, fala, falaIa: true}}]}} : t));
          salvar(n);
          return n;
        });
      }
      return;
    }
    ocupado.current = true;
    setPendente(pergunta);
    setDemorando(false);
    humor('thinking');
    rolarFim();
    // Modelos gratuitos às vezes demoram: avisa para não parecer travado.
    const lento = setTimeout(() => setDemorando(true), 8000);
    const resposta = await consultar(pergunta, turnosRef.current);
    clearTimeout(lento);
    humor(resposta.erro ? (resposta.offline ? 'offline' : 'confuso') : (resposta.milton?.humor || 'happy'), 2600);
    const novos = [...turnosRef.current, {pergunta, resposta}];
    salvar(novos);
    setTurnos(novos);
    setPendente(null);
    ocupado.current = false;
    rolarFim();
  }, [rolarFim, rolarInicioDaResposta]);

  useEffect(() => {
    ponte.perguntar = (t) => { perguntar(t); };
    if (ponte.fila) { const t = ponte.fila; ponte.fila = null; perguntar(t); }
  }, [perguntar]);

  // Ao abrir: Milton animado no topo, aviso do RUmo (uma vez), rolagem e foco na caixa.
  useEffect(() => {
    if (!aberto) {
      if (jaAberto.current) $('abrir-assistente')?.focus({preventScroll: true});
      return;
    }
    jaAberto.current = true;
    if (topo.current) animar(`milton-topo-${g.id}`, topo.current, {profundidade: 6});
    rolarFim();
    // No celular não abre o teclado sozinho: ele cobre metade da tela e esconde os atalhos.
    // O teclado sobe quando a pessoa toca no campo.
    if (focar && !matchMedia('(pointer: coarse)').matches) caixa.current?.focus({preventScroll: true});
    if (estadoCarregado.current) return;
    (async () => {
      try {
        const r = await fetch('/api/chat/estado', {credentials: 'same-origin'});
        if (!r.ok) return;
        const e = await r.json();
        estadoCarregado.current = true;
        // Só avisa quando falta algo (RU e disciplinas vêm do RUmo); sem jargão técnico.
        setAviso(e.rumo ? '' : 'Cardápio do RU e disciplinas fora do ar agora; o mapa responde normalmente.');
      } catch { /* offline: o rodapé fica vazio */ }
    })();
  }, [aberto, focar, rolarFim]);

  useLayoutEffect(() => {
    const c = caixa.current;
    if (!c) return;
    c.style.height = 'auto';
    c.style.height = `${Math.min(c.scrollHeight, 150)}px`;
  }, [texto]);

  const enviar = () => {
    const t = texto;
    setTexto('');
    perguntar(t);
  };

  /* "Ver no mapa" e citações do mapa: só trocam o #, o mapa move a câmera.
     No celular o painel cobre o mapa, então ele fecha; no computador fica aberto ao lado. */
  const aoClicar = (e: React.MouseEvent) => {
    const a = (e.target as Element).closest('a[href^="/#"]');
    if (!a) return;
    e.preventDefault();
    const alvo = a.getAttribute('href')!.slice(1);
    if (location.hash === alvo) history.replaceState(null, '', location.pathname);  // força o hashchange
    location.hash = alvo;
    if (!LARGO.matches) fechar();
  };

  const conversando = turnos.length > 0 || pendente !== null;

  return (
    <section id="assistente" className="as-painel" data-aba="milton" role="dialog" aria-modal="false" aria-labelledby="as-titulo" hidden={!aberto}
             onKeyDown={(e) => { if (e.key === 'Escape') fechar(); }} onClick={aoClicar}>
      <header className="as-topo" data-humor={humorAtual}>
        <div className="as-titulo topo-texto"><h2 id="as-titulo">{g.nome}</h2><small id="as-status">{STATUS[humorAtual] || 'Seu amigo no campus'}</small></div>
        <span key={g.id} id="milton-topo" ref={topo} className="mi-avatar as-topo-av" aria-hidden="true" />
        <button id="nova" className="as-icone" type="button" aria-label="Começar de novo" title="Começar de novo" hidden={turnos.length === 0}
                onClick={() => { limparOrigemNavegacaoChat(); setTurnos([]); salvar([]); caixa.current?.focus(); }}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.5"/><path d="M4 4v4.5h4.5"/></svg>
        </button>
        <button id="fechar-assistente" className="as-icone" type="button" aria-label={`Fechar a conversa ${g.com}`} onClick={fechar}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
        </button>
      </header>

      <div id="as-corpo" className="as-corpo" ref={corpo}>
        {/* Abertura: o Milton grande, um oi e três atalhos. Some quando a conversa começa. */}
        <section id="boas-vindas" className="as-inicio" aria-label="Como usar" hidden={conversando}>
          <span key={g.id} className="as-inicio-milton" aria-hidden="true" dangerouslySetInnerHTML={{__html: miltonSvg(120)}} />
          <h3 className="as-inicio-titulo">{`Oi! Eu sou ${g.o} 👋`}</h3>
          <p className="as-inicio-texto">Em que posso te ajudar hoje?</p>
          <div className="as-inicio-sugestoes entra-escada" role="list" aria-label="Sugestões">
            {SUGESTOES.map((s) => (
              <button key={s.pergunta} type="button" role="listitem" onClick={() => perguntar(s.pergunta)}>
                <Icone nome={s.icone} tamanho={36} />
                <span className="as-inicio-linha"><strong>{s.titulo}</strong><small>{s.texto}</small></span>
              </button>
            ))}
          </div>
        </section>
        <div id="conversa" className="as-log" role="log" aria-live="polite" aria-label={`Conversa ${g.com}`}>
          {turnos.map((t, i) => (
            <Fragment key={i}>
              <div className="as-msg usuario"><div className="as-bolha">{t.pergunta}</div></div>
              <MsgResposta resposta={t.resposta || {erro: 'Resposta perdida.'}} pergunta={t.pergunta} />
            </Fragment>
          ))}
          {pendente !== null ? (
            <>
              <div className="as-msg usuario"><div className="as-bolha">{pendente}</div></div>
              <div className="as-msg bot" id="pensando">
                <Pensando pergunta={pendente} demorando={demorando} />
              </div>
            </>
          ) : null}
        </div>
      </div>

      <footer className="as-rodape">
        <form id="form" className="as-form" autoComplete="off" onSubmit={(e) => { e.preventDefault(); enviar(); }}>
          <label htmlFor="mensagem" className="as-sr">Sua pergunta {g.pro}</label>
          <textarea id="mensagem" ref={caixa} rows={1} maxLength={1000} placeholder={`Pergunte ${g.pro}…`} enterKeyHint="send" required
                    value={texto} onChange={(e) => setTexto(e.target.value)} onFocus={() => setTimeout(rolarFim, 250)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); enviar(); }
                    }} />
          <button id="enviar" className="as-enviar" type="submit" aria-label="Enviar" disabled={pendente !== null || !texto.trim()}>
            <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3.4 20.4l17.5-7.5a1 1 0 000-1.8L3.4 3.6a1 1 0 00-1.4 1.1L4 11l9 1-9 1-2 6.3a1 1 0 001.4 1.1z"/></svg>
          </button>
        </form>
        <p id="estado" className="as-estado tecnico" role="status">{aviso}</p>
      </footer>
    </section>
  );
}

/* ---------- Milton animado (botão, cartão e topo da conversa) ---------- */

const miltons: Partial<Record<string, Promise<Milton>>> = {};
function animar(id: string, el: HTMLElement | null, opcoes: Parameters<typeof montarMilton>[1]): void {
  if (miltons[id] || !el) return;
  miltons[id] = montarMilton(el, opcoes);
}
/* Humores do Milton: o pet tem uma animação para cada um (src/pets/mascote.ts); "confuso",
   "comemorando" e "offline" ganham também uma animação por cima (classe mi-<humor> no <body>). */
const EXTRAS = ['confuso', 'comemorando', 'offline'];
let voltaHumor: ReturnType<typeof setTimeout> | undefined;
function humor(h: string, ms?: number): void {
  for (const m of Object.values(miltons)) m?.then((x) => x.humor(h, ms));
  for (const e of EXTRAS) document.body.classList.toggle(`mi-${e}`, e === h);
  clearTimeout(voltaHumor);
  if (ms && EXTRAS.includes(h)) voltaHumor = setTimeout(() => document.body.classList.remove(`mi-${h}`), ms);
  estado.set({humor: h});
  dispatchEvent(new CustomEvent('milton-humor', {detail: h}));
}

// Sem internet, o Milton fica "offline" (cinza e quieto) até a conexão voltar. navigator.onLine
// mente no Safari do iOS (diz offline com Wi-Fi ligado), então confirma com /ping, que o service
// worker não serve do cache, antes de deixar o Milton cinza (mesma regra do AvisoOffline).
async function conferirRede(): Promise<void> {
  if (navigator.onLine) return;
  const ok = await fetch('/ping', {cache: 'no-store', signal: AbortSignal.timeout(5000)}).then((r) => r.ok, () => false);
  if (!ok) humor('offline');
}
addEventListener('offline', () => void conferirRede());
addEventListener('online', () => humor('idle'));
void conferirRede();

/* ---------- abrir e fechar ---------- */

const botoesAbrir = [$('abrir-assistente'), $('abrir-assistente-2')].filter(Boolean);

function abrir({focar = true} = {}): void {
  if ($('milton-balao')) $('milton-balao').hidden = true;
  document.body.classList.add('assistente-aberto');
  for (const b of botoesAbrir) b.setAttribute('aria-expanded', 'true');
  estado.set({aberto: true, focar});
  dispatchEvent(new CustomEvent('milton-chat', {detail: true}));
}

function fechar(): void {
  document.body.classList.remove('assistente-aberto');
  for (const b of botoesAbrir) b.setAttribute('aria-expanded', 'false');
  estado.set({aberto: false});
  dispatchEvent(new CustomEvent('milton-chat', {detail: false}));
}

for (const b of botoesAbrir) b.addEventListener('click', () => (estado.get().aberto ? fechar() : abrir()));

// O botão aparece com a página; o cartão do painel quando houver tempo livre.
animar('milton-fab', $('milton-fab'), {profundidade: 8});
(window.requestIdleCallback || ((f: () => void) => setTimeout(f, 1200)))(() => animar('milton-cartao', $('milton-cartao'), {profundidade: 6}));

// Balão de boas-vindas só nas primeiras visitas; some sozinho.
(() => {
  const balao = $('milton-balao');
  if (!balao) return;
  let vezes = 0;
  try { vezes = Number(localStorage.getItem('milton-oi') || 0); localStorage.setItem('milton-oi', String(vezes + 1)); } catch { /* ok */ }
  if (vezes >= 3 || new URLSearchParams(location.search).get('pergunta')) return;
  balao.hidden = false;
  balao.addEventListener('click', () => { balao.hidden = true; abrir(); });
  setTimeout(() => { balao.hidden = true; }, 10000);
})();

// Um Milton só na tela: com o cartão do painel à vista, o botão flutuante e o balão saem.
if ('IntersectionObserver' in window && $('abrir-assistente-2')) {
  new IntersectionObserver(([e]) => {
    const visivel = e.isIntersecting && e.intersectionRatio > 0.6;
    document.body.classList.toggle('milton-no-painel', visivel);
    if (visivel && $('milton-balao')) $('milton-balao').hidden = true;
  }, {threshold: [0, 0.6, 1]}).observe($('abrir-assistente-2'));
}

createRoot($('assistente-raiz')).render(<Assistente />);

// Busca do mapa e outros pontos do app falam com o Milton por aqui (AI first).
window.milton = {abrir, fechar, humor, perguntar: (texto) => { abrir({focar: false}); ponte.perguntar(String(texto || '').slice(0, 1000)); }};
// Link "/?pergunta=..." (ex.: vindo do OpenClaw ou de um QR code) já abre o assistente com a pergunta.
const inicial = new URLSearchParams(location.search).get('pergunta');
if (inicial) window.milton.perguntar(inicial);
