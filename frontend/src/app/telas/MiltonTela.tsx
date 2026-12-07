/* 08 · Milton (Figma 42:1794): Para você agora · Conversa · Ouvindo; 10 · Milton sem IA.
   A conversa é o painel do chat (src/campus/chat.tsx, /api/chat), com o visual novo. Aqui fica
   a tela inicial da aba e a escuta por voz (Web Speech API do navegador, pt-BR).
   Real: cardápio do RU e o estado da IA (/api/chat/estado). Aula, ônibus, evento e a sugestão
   amarela são de exemplo (modo protótipo). */
import {useEffect, useRef, useState} from 'react';
import {Botao, BotaoRedondo, CaixaMilton, Chip, Milton} from '../../ui/componentes.tsx';
import {Icone} from '../../ui/Icone.tsx';
import {useGuia} from '../../pets/usarGuia.ts';
import {GRUPOS_PRATO, grupoDe, type Item} from '../../ru/prato.ts';
import {EVENTOS, ONIBUS} from '../dados.ts';
import {abrirNoMapa, irPara, voltar} from '../navegacao.ts';
import {PROTOTIPO} from '../prototipo.ts';
import {DIAS_LONGOS, proximaAula, textoFalta} from '../grade.ts';
import {ler} from '../armazem.ts';
import {cardapioAgora} from '../../shared/cardapio.ts';
import {cartaoProativo, dispensarCartao, fonteCurta, semCitacoes, telaDaAcao} from '../proativo.ts';
import type {CartaoProativo} from '../../shared/rumo.ts';
import '../../shared/modo.ts';

/** Manda a pergunta ao chat do Milton (carrega o painel se ainda não carregou). */
export function perguntarAoMilton(texto: string): void {
  void import('../../campus/chat.tsx').then(() => window.milton?.perguntar(texto));
}
export function abrirConversa(): void {
  void import('../../campus/chat.tsx').then(() => window.milton?.abrir());
}

// Poucas na tela (persona, seção 7): três sugestões, trocando a cada dia.
const SUGESTOES = ['Onde fica o Lab. de Hardware?', 'Banheiro no térreo da UED', 'O que tem no almoço hoje?', 'Qual ônibus pego para a FCTE?'];
const MAX_CARDS = 3;
function sugestoesDoDia(): string[] {
  const d = new Date().getDate();
  return [0, 1, 2].map((i) => SUGESTOES[(d + i) % SUGESTOES.length]);
}

/** Recado do Milton em uma frase só, sem jargão do cardápio ("na trilha padrão"). */
function recadoCurto(texto: string): string {
  const limpo = semCitacoes(texto).replace(/\s*na trilha (padr[ãa]o|ovolacto|vegana?)\b/gi, '').replace(/\s*\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
  const frases = limpo.match(/[^.!?]+[.!?]?/g) || [limpo];
  // A última frase costuma ser a novidade ("Hoje tem…"); a primeira repete o título.
  const escolhida = (frases.length > 1 ? frases[frases.length - 1] : frases[0]).trim();
  return escolhida.length > 110 ? `${escolhida.slice(0, 108).replace(/\s+\S*$/, '')}…` : escolhida;
}

function saudacao(): string {
  const h = Number(new Intl.DateTimeFormat('pt-BR', {hour: 'numeric', hourCycle: 'h23', timeZone: 'America/Sao_Paulo'}).format(new Date()));
  return h < 5 ? 'Boa noite!' : h < 12 ? 'Bom dia!' : h < 18 ? 'Boa tarde!' : 'Boa noite!';
}

function CardAgora({rotulo, titulo, texto, icone, acao, onClick}: {rotulo: string; titulo: string; texto: string; icone: string; acao: string; onClick: () => void}) {
  return (
    <button type="button" className="card-agora" onClick={onClick}>
      <Icone nome={icone} tamanho={36} />
      <span className="linha-texto"><small className="t-rotulo">{rotulo}</small><strong>{titulo}</strong><small>{texto}</small></span>
      <em>{acao}</em>
    </button>
  );
}

interface RuAgora {titulo: string; quando: string; texto: string}
function useRuAgora(): RuAgora | null {
  const [ru, setRu] = useState<RuAgora | null>(null);
  useEffect(() => {
    let vivo = true;
    cardapioAgora<{refeicao: {nome: string; inicio: string; fim: string}; situacao?: {estado: string}; data?: string; cardapio?: {itens?: Item[]}}>().then((d) => {
      if (!vivo || !d) return;
      const itens: Item[] = (d.cardapio?.itens || []).filter((i: Item) => i && typeof i.nome === 'string');
      const nomes = ['proteina', 'feijao', 'legume'].map((g) => itens.find((i) => grupoDe(i.categoria) === g && GRUPOS_PRATO.includes(g))?.nome).filter(Boolean) as string[];
      setRu({
        quando: `RU · ${d.refeicao.inicio}`,
        titulo: nomes.length ? nomes.map((n, i) => (i ? n.toLowerCase() : n).split(/ (ao|à|com|de) /)[0]).join(', ').replace(/, ([^,]*)$/, ' e $1') : `${d.refeicao.nome}: cardápio não publicado`,
        texto: `${d.refeicao.nome} · ${d.refeicao.inicio}–${d.refeicao.fim}`,
      });
    }).catch(() => {});
    return () => { vivo = false; };
  }, []);
  return ru;
}

function useIaNoAr(): boolean | null {
  const [ok, setOk] = useState<boolean | null>(null);
  useEffect(() => {
    fetch('/api/chat/estado', {credentials: 'same-origin'}).then((r) => (r.ok ? r.json() : null)).then((e) => setOk(e ? Boolean(e.llm) : null)).catch(() => setOk(null));
  }, []);
  return ok;
}

export function SemIa() {
  return (
    <div className="cartao cartao--grande sem-ia" role="status">
      <header className="topo"><Milton tamanho={40} humor="erro" seguir={false} /><p className="t-pequeno forte">Minha parte de IA está fora do ar agora. Perguntas abertas eu não consigo responder.</p></header>
      <div className="ainda-funciona"><strong>Ainda funciona:</strong><p>Achar salas e rotas · cardápio do RU · ônibus</p></div>
      <div className="chips">
        <Chip onClick={() => { irPara(''); setTimeout(() => document.getElementById('busca')?.focus(), 80); }}>Onde fica…</Chip>
        <Chip onClick={() => irPara('ru/cardapio')}>Cardápio</Chip>
      </div>
    </div>
  );
}

/** O cartão que o Milton puxa sozinho (RUmo /proativo): um só, com fonte, dispensável até amanhã. */
function CartaoDoMilton() {
  const guia = useGuia();
  const [cartao, setCartao] = useState<CartaoProativo | null>(null);
  useEffect(() => { let vivo = true; void cartaoProativo().then((c) => { if (vivo) setCartao(c); }); return () => { vivo = false; }; }, []);
  if (!cartao) return null;
  const tela = telaDaAcao(cartao.acao_sugerida?.rota);
  const fechar = () => { dispensarCartao(cartao.chave_dispensa); setCartao(null); };
  return (
    <section className="sugestao-milton entra" aria-label={`Recado ${guia.do}`}>
      <div className="dica"><Milton tamanho={28} seguir={false} /><p><strong>{cartao.titulo}</strong><br />{recadoCurto(cartao.mensagem)}</p></div>
      {fonteCurta(cartao) && <p className="fonte tecnico">{`Fonte: ${fonteCurta(cartao)}`}</p>}
      <div className="botoes-linha">
        {tela && cartao.acao_sugerida && <Botao onClick={() => irPara(tela)}>{cartao.acao_sugerida.rotulo}</Botao>}
        {cartao.dispensavel && <Botao tipo="secundario" onClick={fechar}>Agora não</Botao>}
      </div>
    </section>
  );
}

function Inicio() {
  const ru = useRuAgora();
  const ia = useIaNoAr();
  const [sugestao, setSugestao] = useState(true);
  const evento = EVENTOS[0];
  const aula = proximaAula();
  const m = new Date().getHours() * 60 + new Date().getMinutes();
  const almocoAgora = m >= 760 && m <= 900 && ler<string>('fcte-ultimo-pedido', '') !== new Date().toDateString();
  const vou = ler<{id: string; fim: string; titulo: string}[]>('fcte-eventos-vou-lista', []).filter((e) => new Date(e.fim).getTime() > Date.now()).slice(0, 2);
  return (
    <div className="pagina">
      <header className="topo">
        <Milton tamanho={40} humor="feliz" />
        <div className="topo-texto"><h1>{saudacao()}</h1><p>Separei umas coisinhas pra você 😉</p></div>
        <BotaoRedondo icone="acoes/passo-a-passo" rotulo="Ver a conversa" tamanho={40} onClick={abrirConversa} />
      </header>
      {ia === false && <SemIa />}
      <CartaoDoMilton />
      <div className="lista-agora entra-escada">{[

        aula ? <CardAgora key="aula" rotulo={aula.hoje ? (aula.faltaMin === 0 ? 'Agora' : `Hoje ${textoFalta(aula.faltaMin)}`) : DIAS_LONGOS[aula.dia]} titulo={aula.aula.nome} texto={`${aula.aula.local || 'Sala não informada'} · ${aula.aula.inicio}`} icone="badges/aula"
            acao={aula.aula.predio && aula.aula.sala ? 'Rota' : 'Ver'} onClick={() => (aula.aula.predio && aula.aula.sala ? abrirNoMapa(`#rota=|${aula.aula.predio}/${aula.aula.sala}`) : irPara('grade/semana'))} />
          : <CardAgora key="grade" rotulo="Grade" titulo="Me conta suas aulas" texto="Eu aviso da próxima e deixo a rota pronta" icone="sistema/grade" acao="Contar" onClick={() => irPara('grade')} />,
        almocoAgora && <CardAgora key="almoco" rotulo="RU · hoje" titulo="Como tava o almoço?" texto="Um toque e entra no resumo de todo mundo" icone="badges/ru" acao="Contar" onClick={() => irPara('avaliar/almoco')} />,
        ...vou.map((e) => <CardAgora key={e.id} rotulo="Você vai" titulo={e.titulo} texto={new Date(e.fim).toLocaleString('pt-BR', {weekday: 'short', hour: '2-digit', minute: '2-digit'})} icone="badges/evento" acao="Ver" onClick={() => irPara(`eventos/${e.id}`)} />),
        ru && <CardAgora key="ru" rotulo={ru.quando} titulo={ru.titulo} texto={ru.texto} icone="badges/ru" acao="Ver" onClick={() => irPara('ru')} />,
        PROTOTIPO && <CardAgora key="onibus" rotulo="Ônibus" titulo={`${ONIBUS.linha} ${ONIBUS.falta}`} texto={ONIBUS.texto} icone="badges/onibus" acao="Ver" onClick={() => perguntarAoMilton('Qual o próximo ônibus da FCTE?')} />,
        PROTOTIPO && <CardAgora key="evento" rotulo="Hoje 18h" titulo="Hackathon FCTE" texto="Tecnologia · 32 vão" icone="badges/evento" acao="Quero ir" onClick={() => irPara(`eventos/${evento.id}`)} />,
      ].filter(Boolean).slice(0, MAX_CARDS)}</div>
      {PROTOTIPO && sugestao && (
        <div className="sugestao-milton entra entra--atraso">
          <div className="dica"><Milton tamanho={28} seguir={false} /><p>Notei que você almoça às 12h. Quer aviso quando a fila estiver curta?</p></div>
          <div className="botoes-linha"><Botao onClick={() => setSugestao(false)}>Quero</Botao><Botao tipo="secundario" onClick={() => setSugestao(false)}>Não</Botao></div>
        </div>
      )}
      {!PROTOTIPO && (
        <section className="perguntas-prontas" aria-label="Perguntas prontas">
          <p className="t-rotulo">Pergunte, por exemplo</p>
          <div className="chips entra-escada">{sugestoesDoDia().map((s) => <Chip key={s} onClick={() => perguntarAoMilton(s)}>{s}</Chip>)}</div>
        </section>
      )}
      <div className="espaco-flex" />
      <CaixaMilton placeholder="Peça qualquer coisa…" aoEnviar={perguntarAoMilton} aoFalar={() => irPara('milton/ouvindo')} />
    </div>
  );
}

/* ---------- Ouvindo (voz) ---------- */

type Reconhecedor = {lang: string; interimResults: boolean; continuous: boolean; start(): void; stop(): void; abort(): void;
  onresult: ((e: {results: ArrayLike<ArrayLike<{transcript: string}> & {isFinal: boolean}>}) => void) | null; onerror: ((e: {error: string}) => void) | null; onend: (() => void) | null};

function Ouvindo() {
  const [texto, setTexto] = useState('');
  const [erro, setErro] = useState('');
  const rec = useRef<Reconhecedor | null>(null);
  const final = useRef('');
  useEffect(() => {
    const W = window as unknown as {SpeechRecognition?: new () => Reconhecedor; webkitSpeechRecognition?: new () => Reconhecedor};
    const Classe = W.SpeechRecognition || W.webkitSpeechRecognition;
    if (!Classe) { setErro('Este navegador não me deixa ouvir. Digita a pergunta que eu respondo.'); return; }
    const r = new Classe();
    r.lang = 'pt-BR'; r.interimResults = true; r.continuous = false;
    r.onresult = (e) => {
      let t = '';
      for (let i = 0; i < e.results.length; i++) { t += e.results[i][0].transcript; if (e.results[i].isFinal) final.current = t; }
      setTexto(t);
    };
    r.onerror = (e) => setErro(e.error === 'not-allowed' ? 'Preciso da permissão do microfone pra te ouvir.' : 'Não consegui te ouvir. Tenta de novo?');
    r.onend = () => {
      const t = final.current.trim();
      if (t) { irPara('milton', {substituir: true}); perguntarAoMilton(t); }
    };
    rec.current = r;
    try { r.start(); } catch { setErro('Não consegui abrir o microfone.'); }
    return () => { r.onend = null; try { r.abort(); } catch { /* ok */ } };
  }, []);
  return (
    <div className="ouvindo" role="dialog" aria-label="Ouvindo">
      <Milton tamanho={140} humor={erro ? 'erro' : 'ouvindo'} />
      <div className={`ondas ${erro ? 'paradas' : ''}`} aria-hidden="true">{Array.from({length: 13}, (_, i) => <i key={i} style={{animationDelay: `${(i % 5) * .12}s`}} />)}</div>
      <p className="ouvindo-texto" aria-live="polite">{erro || (texto ? `“${texto}…”` : 'Pode falar…')}</p>
      <p className="ouvindo-legenda">{erro ? '' : 'Ouvindo · fala que eu respondo curto'}</p>
      <button type="button" className="ouvindo-fechar" aria-label="Parar de ouvir" onClick={() => { rec.current?.abort(); voltar('milton'); }}>
        <Icone nome="acoes/fechar" tamanho={22} />
      </button>
    </div>
  );
}

export function MiltonTela({tela}: {tela: string}) {
  if (tela === 'milton/ouvindo') return <Ouvindo />;
  return <Inicio />;
}
