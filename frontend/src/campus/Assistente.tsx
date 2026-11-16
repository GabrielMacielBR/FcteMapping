/* Assistente do campus, em painel sobre o mapa 3D (página inicial).
   Manda a pergunta ao orquestrador (/api/chat) e mostra cada parte da resposta com o selo
   do sistema que respondeu (Grupo 09: mapa; Grupo 04: RUmo) e as fontes dele.
   "Ver no mapa" troca só o # da URL: o controlador do mapa abre o prédio e a sala sem recarregar.
   Tudo que vem do servidor é renderizado como texto pelo React (nunca como HTML). */
import {Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode} from 'react';

const CHAVE = 'campus-fcte-chat-v1';
const MAX_TURNOS = 30;
const LARGO = matchMedia('(min-width:900px)');

interface Fonte {n: number | string; url?: string; titulo?: string; pagina?: number | string; orgao?: string; doc_id?: string}
interface Parte {
  grupo?: string;
  rotulo?: string;
  resposta?: string;
  encontrou_base?: boolean;
  indisponivel?: boolean;
  fontes?: Fonte[];
  alertas?: string[];
  acoes?: {url: string; rotulo: string}[];
}
interface Resposta {partes?: Parte[]; erro?: string; offline?: boolean}
interface Turno {pergunta: string; resposta: Resposta | null}

const SUGESTOES = [
  'Onde fica o Lab. de Hardware?',
  'Onde tem banheiro no térreo da UED?',
  'Quanto um estudante de graduação paga no almoço do RU?',
  'O que tem no almoço hoje?',
  'Quais os pré-requisitos de Testes de Software?',
];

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
  const saida: ReactNode[] = [];
  let lista: ReactNode[] | null = null;
  String(texto || '').split('\n').forEach((linha, i) => {
    const item = linha.match(/^\s*[-•*]\s+(.*)$/);
    if (item) {
      if (!lista) { lista = []; saida.push(<ul key={i}>{lista}</ul>); }
      lista.push(<li key={i}>{inline(item[1].replace(/^#+\s*/, ''), fontes)}</li>);
    } else if (linha.trim()) {
      lista = null;
      saida.push(<p key={i}>{inline(linha.replace(/^#+\s*/, ''), fontes)}</p>);
    } else lista = null;
  });
  return <>{saida}</>;
}

/* ---------- mensagens ---------- */

function CartaoParte({p}: {p: Parte}) {
  const fontes = Array.isArray(p.fontes) ? p.fontes : [];
  const classes = ['as-parte', p.grupo];
  if (p.indisponivel) classes.push('fora');
  else if (!p.encontrou_base) classes.push('sem-base');
  const sub = p.grupo === 'grupo09' ? 'Grupo 09' : p.grupo === 'grupo04' ? 'Grupo 04' : '';
  const alertas = Array.isArray(p.alertas) ? p.alertas : [];
  const acoes = Array.isArray(p.acoes) ? p.acoes : [];
  return (
    <article className={classes.filter(Boolean).join(' ')}>
      <div className="as-cab">
        <span className="as-selo">{p.rotulo || 'Assistente'}</span>
        {sub ? <span className="as-sub">{sub}</span> : null}
      </div>
      <div className="as-texto"><Blocos texto={p.resposta} fontes={fontes} /></div>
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
              const extra = [f.orgao, f.pagina ? `p. ${f.pagina}` : ''].filter(Boolean).join(' · ');
              return (
                <li key={i} value={Number(f.n) || undefined}>
                  <Link url={f.url}>{f.titulo || f.doc_id || 'Fonte'}</Link>{extra ? ` · ${extra}` : ''}
                </li>
              );
            })}
          </ol>
        </details>
      ) : null}
    </article>
  );
}

function MsgResposta({resposta}: {resposta: Resposta}) {
  return (
    <div className="as-msg bot">
      {resposta.erro ? (
        <p className="as-erro">
          {resposta.erro}
          {resposta.offline ? <> O mapa e a <a href="/coleta">coleta</a> continuam funcionando sem internet.</> : null}
        </p>
      ) : (resposta.partes || []).map((p, i) => <CartaoParte key={i} p={p} />)}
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

async function consultar(texto: string, historico: ReturnType<typeof historicoPara>): Promise<Resposta> {
  try {
    const r = await fetch('/api/chat', {
      method: 'POST', credentials: 'same-origin',
      headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({mensagem: texto, historico}),
    });
    const dados = await r.json().catch(() => ({}));
    if (r.ok && Array.isArray(dados.partes)) return dados;
    if (r.status === 429) return {erro: dados.detail || 'Muitas perguntas seguidas. Espere alguns segundos.'};
    if (dados.offline) return {erro: 'Sem conexão com o servidor.', offline: true};
    return {erro: typeof dados.detail === 'string' ? dados.detail : 'Não consegui responder agora. Tente de novo.'};
  } catch {
    return {erro: 'Sem conexão com o servidor.', offline: true};
  }
}

/* ---------- painel ---------- */

export function Assistente({aberto, fechar, abrir}: {aberto: boolean; fechar: () => void; abrir: () => void}) {
  const [turnos, setTurnos] = useState<Turno[]>(carregar);
  const [pendente, setPendente] = useState<string | null>(null);
  const [demorando, setDemorando] = useState(false);
  const [texto, setTexto] = useState('');
  const [estado, setEstado] = useState('');
  const corpo = useRef<HTMLDivElement>(null);
  const caixa = useRef<HTMLTextAreaElement>(null);
  const turnosRef = useRef(turnos);
  turnosRef.current = turnos;
  const ocupado = pendente !== null;
  const jaAberto = useRef(false);

  const rolarFim = useCallback(() => {
    requestAnimationFrame(() => corpo.current?.scrollTo({top: corpo.current.scrollHeight, behavior: 'smooth'}));
  }, []);

  const perguntar = useCallback(async (bruto: string) => {
    const pergunta = bruto.trim();
    if (!pergunta || pendente !== null) return;
    const hist = historicoPara(turnosRef.current);
    setPendente(pergunta);
    setDemorando(false);
    rolarFim();
    // Modelos gratuitos às vezes demoram: avisa para não parecer travado.
    const aviso = setTimeout(() => setDemorando(true), 8000);
    const resposta = await consultar(pergunta, hist);
    clearTimeout(aviso);
    const novos = [...turnosRef.current, {pergunta, resposta}];
    salvar(novos);
    setTurnos(novos);
    setPendente(null);
    rolarFim();
  }, [pendente, rolarFim]);

  // Estado do LLM e do RUmo: só na primeira vez que o painel abre.
  useEffect(() => {
    if (!aberto) return;
    rolarFim();
    if (estado) return;
    (async () => {
      try {
        const r = await fetch('/api/chat/estado', {credentials: 'same-origin'});
        if (!r.ok) return;
        const e = await r.json();
        const partes = [e.llm ? 'Respostas redigidas por IA' : 'Sem IA ligada: respostas montadas direto dos dados',
          e.rumo ? 'RUmo conectado' : 'RUmo desligado'];
        setEstado(`${partes.join(' · ')}. Confira sempre as fontes.`);
      } catch { /* offline: o rodapé fica vazio */ }
    })();
  }, [aberto, estado, rolarFim]);

  // Foco: ao abrir vai para a caixa de texto; ao fechar volta para o botão "Perguntar".
  useEffect(() => {
    if (aberto) {
      if (!new URLSearchParams(location.search).has('pergunta') || jaAberto.current) caixa.current?.focus({preventScroll: true});
      jaAberto.current = true;
    } else if (jaAberto.current) {
      document.getElementById('abrir-assistente')?.focus({preventScroll: true});
    }
  }, [aberto]);

  // Link "/?pergunta=..." (ex.: vindo do OpenClaw ou de um QR code) já abre o assistente com a pergunta.
  useEffect(() => {
    const inicial = new URLSearchParams(location.search).get('pergunta');
    if (inicial) { abrir(); perguntar(inicial.slice(0, 1000)); }
    // Só na abertura da página.
  }, []);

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

  const vazio = turnos.length === 0 && !ocupado;

  return (
    <section id="assistente" className="as-painel" role="dialog" aria-modal="false" aria-labelledby="as-titulo" hidden={!aberto}
             onKeyDown={(e) => { if (e.key === 'Escape') fechar(); }} onClick={aoClicar}>
      <header className="as-topo">
        <span className="as-logo" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 01-11.6 7.1L4 20.5l1.4-4.9A8 8 0 1121 12z"/><path d="M9 11h.01M12 11h.01M15 11h.01" strokeWidth="2.6"/></svg>
        </span>
        <div className="as-titulo"><h2 id="as-titulo">Assistente do campus</h2><small>Mapa da FCTE · RUmo</small></div>
        <button id="nova" className="as-icone" type="button" aria-label="Nova conversa" title="Nova conversa" hidden={turnos.length === 0}
                onClick={() => { setTurnos([]); salvar([]); caixa.current?.focus(); }}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
        </button>
        <button id="fechar-assistente" className="as-icone" type="button" aria-label="Fechar o assistente" onClick={fechar}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
        </button>
      </header>

      <div id="as-corpo" className="as-corpo" ref={corpo}>
        <section id="boas-vindas" className="as-boas-vindas" aria-label="Como usar" hidden={!vazio}>
          <p className="as-lead">Pergunte do seu jeito. Cada resposta diz <strong>quem</strong> respondeu e <strong>de onde</strong> veio.</p>
          <div className="as-sistemas">
            <div className="as-sistema g09"><span className="as-selo">Mapa da FCTE</span><span>Salas, laboratórios, banheiros e prédios. Grupo 09.</span></div>
            <div className="as-sistema g04"><span className="as-selo">RUmo</span><span>RU e disciplinas, com documentos oficiais da UnB. Grupo 04.</span></div>
          </div>
          <p className="as-label" id="sugestoes-titulo">Experimente</p>
          <div className="as-sugestoes" role="list" aria-labelledby="sugestoes-titulo">
            {SUGESTOES.map((s) => <button key={s} type="button" role="listitem" onClick={() => perguntar(s)}>{s}</button>)}
          </div>
        </section>
        <div id="conversa" className="as-log" role="log" aria-live="polite" aria-label="Conversa">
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
                <div className="as-pensando">
                  <span className="as-pontos" aria-hidden="true"><i /><i /><i /></span>
                  <span id="pensando-texto">{demorando ? 'Ainda consultando… modelos gratuitos às vezes demoram um pouco.' : 'Consultando o mapa e o RUmo…'}</span>
                </div>
              </div>
            </>
          ) : null}
        </div>
      </div>

      <footer className="as-rodape">
        <form id="form" className="as-form" autoComplete="off" onSubmit={(e) => { e.preventDefault(); enviar(); }}>
          <label htmlFor="mensagem" className="as-sr">Sua pergunta</label>
          <textarea id="mensagem" ref={caixa} rows={1} maxLength={1000} placeholder="Pergunte sobre o campus…" enterKeyHint="send" required
                    value={texto} onChange={(e) => setTexto(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); enviar(); }
                    }} />
          <button id="enviar" className="as-enviar" type="submit" aria-label="Enviar pergunta" disabled={ocupado || !texto.trim()}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>
          </button>
        </form>
        <p id="estado" className="as-estado" role="status">{estado}</p>
      </footer>
    </section>
  );
}
