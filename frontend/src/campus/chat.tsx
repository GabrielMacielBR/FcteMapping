/* Assistente do campus (Milton), em painel sobre o mapa 3D (página inicial).
   Manda a pergunta ao orquestrador (/api/chat) e mostra cada parte da resposta com o selo
   do sistema que respondeu (Grupo 09: serviços/infraestrutura e mapa; Grupo 04: RUmo).
   "Ver no mapa" troca só o # da URL: o campus.ts abre o prédio e a sala sem recarregar.

   O painel é um componente React (montado no lugar de #assistente-raiz). O que fica fora
   dele (botão flutuante e cartão do Milton, balão de boas-vindas, window.milton) continua
   aqui embaixo e conversa com o painel pela loja `estado`.
   Tudo que vem do servidor é renderizado como texto pelo React (nunca como HTML). */
import {Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import {miltonSvg, montarMilton, type Milton} from './milton.ts';
import {Loja, useLoja} from './loja.ts';
import {$} from '../shared/dom.ts';
import {ORIGEM_GPS, gpsParaTransporte, resolverNavegacao, type PlanoNavegacao, type EscolhasNavegacao, type ResolucaoNavegacao} from './navegacao_chat.ts';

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
  navegacao?: PlanoNavegacao;
  navegacao_pendente?: ResolucaoNavegacao['pendencia'];
  navegacao_escolhas?: EscolhasNavegacao;
  transporte?: {data: string};
  atribuicao?: string;
  consultado_em?: string;
}
interface Resposta {partes?: Parte[]; milton?: {fala: string; humor: string}; erro?: string; offline?: boolean}
interface Turno {pergunta: string; resposta: Resposta | null}

const STATUS: Record<string, string> = {thinking: 'pensando…', confuso: 'hmm…', offline: 'sem internet', comemorando: 'chegamos!'};

const SUGESTOES = [
  'Qual ônibus pego amanhã para a FCTE?',
  'Onde fica o Lab. de Hardware?',
  'Banheiro no térreo da UED',
  'O que tem no almoço hoje?',
  'Quanto custa o RU?',
  'Pré-requisitos de Testes de Software',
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

// Rostinho do Milton nos balões: um SVG parado (gerado pelo open-bot-avatar, nunca dado do servidor).
let rostinho: string | null = null;
function Avatar() {
  if (rostinho === null) rostinho = miltonSvg(64);
  return <span className="as-av" aria-hidden="true" dangerouslySetInnerHTML={{__html: rostinho}} />;
}

async function prepararNavegacao(p: Parte, escolhas: EscolhasNavegacao = {}): Promise<Parte> {
  if (!p.navegacao || p.navegacao.operacao === 'contar') return p;
  const resultado = await resolverNavegacao(p.navegacao, escolhas);
  return {...p, resposta: resultado.texto, acoes: resultado.acoes || [],
    navegacao_pendente: resultado.pendencia, navegacao_escolhas: escolhas};
}

function CartaoParte({p: inicial}: {p: Parte}) {
  const [p, setParte] = useState(inicial);
  const [escolha, setEscolha] = useState('');
  const [calculando, setCalculando] = useState(false);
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
  const fontes = Array.isArray(p.fontes) ? p.fontes : [];
  const classes = ['as-parte', p.grupo];
  if (p.indisponivel) classes.push('fora');
  else if (!p.encontrou_base) classes.push('sem-base');
  const sub = p.grupo === 'grupo09' ? 'Grupo 09' : p.grupo === 'grupo04' ? 'Grupo 04' : '';
  const alertas = Array.isArray(p.alertas) ? p.alertas : [];
  const acoes = Array.isArray(p.acoes) ? p.acoes : [];
  const registro = [p.request_id ? `Execução: ${p.request_id}` : '', p.base_version ? `Base: ${p.base_version}` : '',
    p.modelo ? `Modelo: ${p.modelo}` : '', p.backend ? `Modo: ${p.backend}` : ''].filter(Boolean).join(' · ');
  return (
    <article className={classes.filter(Boolean).join(' ')}>
      <div className="as-cab">
        <span className="as-selo">{p.rotulo || 'Assistente'}</span>
        {sub ? <span className="as-sub">{sub}</span> : null}
      </div>
      <div className="as-texto"><Blocos texto={p.resposta} fontes={fontes} /></div>
      {p.transporte ? <ConsultaTransporte dataInicial={p.transporte.data}
        aoResponder={(resultado) => setParte({...resultado, transporte: p.transporte})} /> : null}
      {p.atribuicao ? (
        <p className="as-atribuicao">Dados: SEMOB/DFTrans. Caminhada: <Link url="https://www.openstreetmap.org/copyright">© OpenStreetMap contributors</Link>
          {' / '}<Link url="https://routing.openstreetmap.de/about.html">FOSSGIS</Link>.
          {' '}<Link url="https://www.openstreetmap.org/fixthemap">Informar erro no mapa</Link>.
          {p.consultado_em ? ` Consulta: ${new Date(p.consultado_em).toLocaleString('pt-BR')}.` : ''}
        </p>
      ) : null}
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
          <label>
            {p.navegacao_pendente.tipo === 'origem' ? 'De onde você vai sair?' : 'Para qual ambiente você quer ir?'}
            <select value={escolha} onChange={(e) => setEscolha(e.target.value)} disabled={calculando}>
              <option value="">Selecione o prédio, andar e ambiente</option>
              {p.navegacao_pendente.opcoes.map((o) => <option key={o.chave} value={o.chave}>{o.rotulo}</option>)}
            </select>
          </label>
          <button className="u-btn u-btn--principal" type="submit" disabled={!escolha || calculando}>
            {calculando ? 'Calculando caminhos…' : 'Continuar e calcular rota'}
          </button>
          <span role="status" aria-live="polite">{calculando ? usandoGps ? 'Aguardando a localização autorizada no navegador.' : 'Comparando os caminhos nas plantas do campus.' : ''}</span>
        </form>
      ) : null}
      {alertas.length ? (
        <p className="as-alerta">{`Confira na fonte: ${alertas.join(', ')} não aparece${alertas.length > 1 ? 'm' : ''} nos trechos usados.`}</p>
      ) : null}
      {acoes.length ? (
        <div className="as-acoes">
          {acoes.map((a, i) => <Link key={i} url={a.url} className={i === 0 ? 'u-btn u-btn--principal' : 'u-btn'}>{a.rotulo}</Link>)}
        </div>
      ) : null}
      {fontes.length ? (
        <details className="as-fontes">
          <summary>{`Fontes (${fontes.length})`}</summary>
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
      {p.request_id || p.base_version ? (
        <details className="as-fontes"><summary>Registro da consulta</summary><p>{registro}</p></details>
      ) : null}
    </article>
  );
}

function ConsultaTransporte({dataInicial, aoResponder}: {dataInicial: string; aoResponder: (p: Parte) => void}) {
  const [data, setData] = useState(dataInicial);
  const [codigo, setCodigo] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState('');
  const controlador = useRef<AbortController | null>(null);
  useEffect(() => () => controlador.current?.abort(), []);
  async function consultar(gps: boolean) {
    if (ocupado || !data) return;
    setOcupado(true);
    const controller = new AbortController();
    controlador.current = controller;
    let limite: ReturnType<typeof setTimeout> | undefined;
    try {
      const pedido: {data: string; codigo_parada?: string; origem?: {latitude: number; longitude: number}} = {data};
      if (gps) {
        setAviso('Obtendo sua localização. Autorize o GPS no navegador, mesmo fora do campus.');
        const leitura = await gpsParaTransporte();
        if (controller.signal.aborted) return;
        if (!leitura) throw new Error('Não consegui obter o GPS. Confira a permissão do navegador ou informe o código da parada.');
        pedido.origem = {longitude: leitura.ponto[0], latitude: leitura.ponto[1]};
        setAviso(`Localização obtida (precisão de cerca de ${Math.round(leitura.precisao)} m). Consultando linhas, percursos e horários…`);
      } else {
        if (!/^\d{1,8}$/.test(codigo.trim())) throw new Error('Informe apenas os números do código da parada.');
        pedido.codigo_parada = codigo.trim();
        setAviso('Consultando linhas, percursos e horários dessa parada…');
      }
      limite = setTimeout(() => controller.abort(), 85000);
      const response = await fetch('/api/transporte/planejar', {method: 'POST', signal: controller.signal,
        headers: {'Content-Type': 'application/json'}, body: JSON.stringify(pedido)});
      if (!response.ok) throw new Error(response.status === 429 ? 'Muitas consultas seguidas. Aguarde um pouco e tente novamente.' : 'Não consegui consultar os ônibus. Tente novamente.');
      const resultado = await response.json() as Parte;
      if (resultado.grupo !== 'transporte' || typeof resultado.resposta !== 'string') throw new Error('O serviço retornou uma resposta inesperada. Tente novamente.');
      aoResponder(resultado);
      setAviso(resultado.indisponivel ? 'A consulta falhou no serviço de transporte. Você pode tentar novamente ou usar o planejamento externo.'
        : resultado.encontrou_base ? 'Alternativas encontradas. Confira as fontes e os avisos acima.'
        : 'Não foi confirmada uma linha direta nessa busca. Consulte as alternativas externas.');
    } catch (error) {
      if (!controller.signal.aborted || limite) setAviso(controller.signal.aborted
        ? 'A consulta demorou demais. Tente novamente ou use o planejamento externo.'
        : error instanceof Error ? error.message : 'Não consegui consultar os ônibus agora.');
    } finally {
      clearTimeout(limite);
      if (controlador.current === controller) { controlador.current = null; setOcupado(false); }
    }
  }
  return <form className="as-localizacao as-transporte" onSubmit={(e) => { e.preventDefault(); void consultar(false); }}>
    <label>Data da viagem<input type="date" value={data} onChange={(e) => setData(e.target.value)} required disabled={ocupado} /></label>
    <button type="button" className="u-btn u-btn--principal" disabled={ocupado || !data} onClick={() => { void consultar(true); }}>
      {ocupado ? 'Consultando…' : 'Usar minha localização e buscar ônibus'}
    </button>
    <label>Ou use o código numérico da parada<input type="text" inputMode="numeric" pattern="[0-9]{1,8}" maxLength={8}
      placeholder="Ex.: 1856" value={codigo} onChange={(e) => setCodigo(e.target.value)} disabled={ocupado} /></label>
    <button type="submit" className="u-btn" disabled={ocupado || !data || !/^\d{1,8}$/.test(codigo.trim())}>Consultar essa parada</button>
    <span role="status" aria-live="polite">{aviso}</span>
    <small>Linhas diretas e tabela programada. O GPS só é consultado ao tocar no botão; a origem é enviada ao servidor e ao serviço de caminhada, sem ser salva no histórico do chat.</small>
  </form>;
}

function MsgResposta({resposta}: {resposta: Resposta}) {
  return (
    <div className="as-msg bot">
      <Avatar />
      <div className="as-respostas">
        {resposta.milton?.fala ? (
          <div className="as-bolha-bot as-fala"><p>{inline(resposta.milton.fala, [])}</p></div>
        ) : null}
        {resposta.erro ? (
          <p className="as-erro">
            {resposta.erro}
            {resposta.offline ? <> O mapa e a <a href="/coleta">coleta</a> continuam funcionando sem internet.</> : null}
          </p>
        ) : (resposta.partes || []).map((p, i) => <CartaoParte key={i} p={p} />)}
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
      body: JSON.stringify({mensagem: texto, historico: historicoPara(turnos),
        contexto: anterior ? {previous_request_id: anterior.request_id} : {}}),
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

  const perguntar = useCallback(async (bruto: string) => {
    const pergunta = bruto.trim();
    if (!pergunta || ocupado.current) return;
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
  }, [rolarFim]);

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
    if (topo.current) animar('milton-topo', topo.current, {profundidade: 6});
    rolarFim();
    if (focar) caixa.current?.focus({preventScroll: true});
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
    <section id="assistente" className="as-painel" role="dialog" aria-modal="false" aria-labelledby="as-titulo" hidden={!aberto}
             onKeyDown={(e) => { if (e.key === 'Escape') fechar(); }} onClick={aoClicar}>
      <header className="as-topo" data-humor={humorAtual}>
        <span id="milton-topo" ref={topo} className="mi-avatar as-topo-av" aria-hidden="true" />
        <div className="as-titulo"><h2 id="as-titulo">Milton</h2><small id="as-status">{STATUS[humorAtual] || 'Seu guia no campus'}</small></div>
        <button id="nova" className="as-icone" type="button" aria-label="Começar de novo" title="Começar de novo" hidden={turnos.length === 0}
                onClick={() => { setTurnos([]); salvar([]); caixa.current?.focus(); }}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.5"/><path d="M4 4v4.5h4.5"/></svg>
        </button>
        <button id="fechar-assistente" className="as-icone" type="button" aria-label="Fechar a conversa com o Milton" onClick={fechar}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
        </button>
      </header>

      <div id="as-corpo" className="as-corpo" ref={corpo}>
        <section id="boas-vindas" className="as-boas-vindas" aria-label="Como usar" hidden={conversando}>
          <div className="as-msg bot">
            <Avatar />
            <div className="as-bolha-bot">
              <p><strong>E aí! Eu sou o Milton.</strong> Conheço cada canto do campus: salas, laboratórios, banheiros, o RU e as disciplinas.</p>
              <p>Pergunta do seu jeito que eu te levo até lá.</p>
            </div>
          </div>
        </section>
        <div id="conversa" className="as-log" role="log" aria-live="polite" aria-label="Conversa com o Milton">
          {turnos.map((t, i) => (
            <Fragment key={i}>
              <div className="as-msg usuario"><div className="as-bolha">{t.pergunta}</div></div>
              <MsgResposta resposta={t.resposta || {erro: 'Resposta perdida.'}} />
            </Fragment>
          ))}
          {pendente !== null ? (
            <>
              <div className="as-msg usuario"><div className="as-bolha">{pendente}</div></div>
              <div className="as-msg bot" id="pensando">
                <Avatar />
                <div className="as-pensando">
                  <span className="as-pontos" aria-hidden="true"><i /><i /><i /></span>
                  <span id="pensando-texto">{demorando ? 'Só mais um pouquinho… tô procurando aqui.' : 'Deixa eu ver…'}</span>
                </div>
              </div>
            </>
          ) : null}
        </div>
      </div>

      <footer className="as-rodape">
        <div className="as-sugestoes" role="list" aria-label="Sugestões">
          {SUGESTOES.map((s) => <button key={s} type="button" role="listitem" onClick={() => perguntar(s)}>{s}</button>)}
        </div>
        <form id="form" className="as-form" autoComplete="off" onSubmit={(e) => { e.preventDefault(); enviar(); }}>
          <label htmlFor="mensagem" className="as-sr">Sua pergunta para o Milton</label>
          <textarea id="mensagem" ref={caixa} rows={1} maxLength={1000} placeholder="Pergunte pro Milton…" enterKeyHint="send" required
                    value={texto} onChange={(e) => setTexto(e.target.value)} onFocus={() => setTimeout(rolarFim, 250)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); enviar(); }
                    }} />
          <button id="enviar" className="as-enviar" type="submit" aria-label="Enviar" disabled={pendente !== null || !texto.trim()}>
            <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3.4 20.4l17.5-7.5a1 1 0 000-1.8L3.4 3.6a1 1 0 00-1.4 1.1L4 11l9 1-9 1-2 6.3a1 1 0 001.4 1.1z"/></svg>
          </button>
        </form>
        <p id="estado" className="as-estado" role="status">{aviso}</p>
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
/* Humores do Milton. O avatar só tem idle, thinking e happy; "confuso", "comemorando" e
   "offline" são uma animação por cima (classe mi-<humor> no <body>, ver chat.css). */
const MOVIMENTO: Record<string, string> = {confuso: 'idle', comemorando: 'happy', offline: 'idle'};
const EXTRAS = ['confuso', 'comemorando', 'offline'];
let voltaHumor: ReturnType<typeof setTimeout> | undefined;
function humor(h: string, ms?: number): void {
  const movimento = MOVIMENTO[h] || h;
  for (const m of Object.values(miltons)) m?.then((x) => x.humor(movimento, ms));
  for (const e of EXTRAS) document.body.classList.toggle(`mi-${e}`, e === h);
  clearTimeout(voltaHumor);
  if (ms && EXTRAS.includes(h)) voltaHumor = setTimeout(() => document.body.classList.remove(`mi-${h}`), ms);
  estado.set({humor: h});
}

// Sem internet, o Milton fica "offline" (cinza e quieto) até a conexão voltar.
addEventListener('offline', () => humor('offline'));
addEventListener('online', () => humor('idle'));
if (!navigator.onLine) humor('offline');

/* ---------- abrir e fechar ---------- */

const botoesAbrir = [$('abrir-assistente'), $('abrir-assistente-2')].filter(Boolean);

function abrir({focar = true} = {}): void {
  if ($('milton-balao')) $('milton-balao').hidden = true;
  document.body.classList.add('assistente-aberto');
  for (const b of botoesAbrir) b.setAttribute('aria-expanded', 'true');
  estado.set({aberto: true, focar});
}

function fechar(): void {
  document.body.classList.remove('assistente-aberto');
  for (const b of botoesAbrir) b.setAttribute('aria-expanded', 'false');
  estado.set({aberto: false});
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
