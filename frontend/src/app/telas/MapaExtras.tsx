/* 03 · Mapa dia a dia (Figma 39:1012) e 12 · Sala / sugestão do Milton (73:7741).
   O mapa é o de sempre (campus.ts, DOM com ids); aqui o React só encaixa as partes novas em
   lugares marcados no index.html:
   - #inicio-extra: o cartão do Milton (próxima aula ou convite da grade);
   - #hoje-extra: evento do dia (protótipo);
   - #detalhe-extra: nota real da sala (resumo público) e Avaliações · Avaliar · Tirar foto, com a
     sala clicada (shared/sala-aberta.ts);
   - #nav-extra: faixa da instrução no topo e "Chega 9:56 · Encerrar" na rota em andamento (real);
   - cartão de sugestão do Milton sob a busca (protótipo). */
import {useEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {Botao, CaixaMilton, Folha, Milton} from '../../ui/componentes.tsx';
import {Icone} from '../../ui/Icone.tsx';
import {EVENTOS} from '../dados.ts';
import {useGuardado} from '../armazem.ts';
import {CHAVE_GRADE, DIAS_LONGOS, proximaAula, textoFalta, type AulaGrade} from '../grade.ts';
import {abrirNoMapa, irPara} from '../navegacao.ts';
import {PROTOTIPO} from '../prototipo.ts';
import {detalhesDe, listarEventos, resumoDe, type Resumo} from '../conta.ts';
import {cardapioAgora} from '../../shared/cardapio.ts';
import {idDaSala, lembrarSala, salaDoDetalhe, type SalaAberta} from '../../shared/sala-aberta.ts';
import {tipoDoLugar} from './AvaliarLugar.tsx';
import {MANOBRA} from '../../shared/manobra.ts';
import {useGuia} from '../../pets/usarGuia.ts';
import {guia} from '../../pets/guia.ts';
import {cartaoProativo, dispensarCartao, fonteCurta, semCitacoes, telaDaAcao} from '../proativo.ts';

const el = (id: string) => document.getElementById(id);

function Portal({id, children}: {id: string; children: React.ReactNode}) {
  const alvo = el(id);
  return alvo ? createPortal(children, alvo) : null;
}

/* ---------- próxima aula (início da folha), da grade digitada (app/grade.ts) ---------- */

function useAgora(ms = 30000): Date {
  const [agora, setAgora] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setAgora(new Date()), ms); return () => clearInterval(t); }, [ms]);
  return agora;
}

/* ---------- recados do Milton (28/11) ----------
   O Milton aparece uma vez, grande, e fala um recado de cada vez: a próxima aula (fica enquanto
   for hoje), o convite para contar a grade, o convite para instalar o app. Cada recado entra
   animado, fica alguns segundos (com a barrinha do tempo; o dedo em cima segura) e sai animado;
   o próximo entra no lugar. O último é a recomendação do Milton, que fica; fechando, a folha
   desce até a alça. Visto uma vez, não volta na
   mesma sessão; "Agora não" na instalação guarda por 7 dias. */

interface PedidoInstalar extends Event { prompt(): Promise<void>; userChoice: Promise<{outcome: string}> }
let pedidoInstalar: PedidoInstalar | null = null;
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); pedidoInstalar = e as PedidoInstalar; dispatchEvent(new Event('fcte-instalavel')); });
addEventListener('appinstalled', () => { pedidoInstalar = null; dispatchEvent(new Event('fcte-instalavel')); });
const instalado = () => matchMedia('(display-mode: standalone)').matches || (navigator as {standalone?: boolean}).standalone === true;
const ehIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent);
const CHAVE_INSTALAR = 'fcte-instalar-adiado';

function useInstalavel(): boolean {
  const [pode, setPode] = useState(() => Boolean(pedidoInstalar));
  useEffect(() => { const f = () => setPode(Boolean(pedidoInstalar)); addEventListener('fcte-instalavel', f); return () => removeEventListener('fcte-instalavel', f); }, []);
  if (instalado()) return false;
  let adiado = 0;
  try { adiado = Number(localStorage.getItem(CHAVE_INSTALAR)) || 0; } catch { /* ok */ }
  if (Date.now() - adiado < 7 * 864e5) return false;
  return pode || ehIos();
}

const visto = (id: string) => { try { return sessionStorage.getItem(`fcte-recado-${id}`) === '1'; } catch { return false; } };
const marcarVisto = (id: string) => { try { sessionStorage.setItem(`fcte-recado-${id}`, '1'); } catch { /* ok */ } };
const folhaMudou = () => requestAnimationFrame(() => dispatchEvent(new Event('folha-inicio-mudou')));

interface Recado {id: string; rotulo: string; titulo: string; texto: string; acoes?: React.ReactNode; fixo?: boolean; fechavel?: boolean; humor?: string}

/* A recomendação do Milton (o último recado, que fica): só com dados reais. Um evento de hoje
   ou de amanhã (Supabase), senão o RU aberto ou abrindo na próxima hora (/api/ru/cardapio),
   senão o convite para perguntar. */
interface Recomendacao {rotulo: string; titulo: string; texto: string; ir?: {rotulo: string; tela: string}; chave?: string}
const ZONA = 'America/Sao_Paulo';
const diaLocal = (d: Date) => d.toLocaleDateString('sv-SE', {timeZone: ZONA});
const horaLocal = (iso: string) => new Date(iso).toLocaleTimeString('pt-BR', {timeZone: ZONA, hour: '2-digit', minute: '2-digit'});
const minDoDia = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return (h || 0) * 60 + (m || 0); };

function useRecomendacao(): Recomendacao {
  const [rec, setRec] = useState<Recomendacao | null>(null);
  useEffect(() => {
    let vivo = true;
    (async () => {
      const agora = new Date();
      // 1º) o cartão proativo do RUmo (hora + dia + perfil, com fonte; #65). Dispensado, só amanhã.
      const cartao = await cartaoProativo();
      if (cartao && vivo) {
        const tela = telaDaAcao(cartao.acao_sugerida?.rota);
        setRec({rotulo: `Recomendação ${guia().do}`, titulo: cartao.titulo, texto: `${semCitacoes(cartao.mensagem)}${fonteCurta(cartao) ? ` Fonte: ${fonteCurta(cartao)}.` : ''}`,
          ir: tela && cartao.acao_sugerida ? {rotulo: cartao.acao_sugerida.rotulo, tela} : undefined, chave: cartao.chave_dispensa});
        return;
      }
      try {
        const evs = await listarEventos();
        const hoje = diaLocal(agora), amanha = diaLocal(new Date(Date.now() + 864e5));
        const e = evs.find((x) => new Date(x.fim || x.inicio) > agora && [hoje, amanha].includes(diaLocal(new Date(x.inicio))));
        if (e && vivo) {
          const qual = diaLocal(new Date(e.inicio)) === hoje ? 'Hoje' : 'Amanhã';
          setRec({rotulo: `Recomendação ${guia().do}`, titulo: e.titulo, texto: `${qual}${'sigaa' in e && e.sigaa?.semHora ? '' : `, ${horaLocal(e.inicio)}`}${e.local ? ` · ${e.local}` : ''}`, ir: {rotulo: 'Ver evento', tela: `eventos/${e.id}`}});
          return;
        }
      } catch { /* sem eventos (offline ou sem Supabase): segue */ }
      try {
        const d = await cardapioAgora<{data: string; refeicao: {nome: string; inicio: string; fim: string}; situacao?: {estado: string}; cardapio?: {itens?: {nome: string; categoria?: string}[]}}>();
        if (d) {
          const m = agora.getHours() * 60 + agora.getMinutes();
          const prato = d.cardapio?.itens?.find((i) => /prote|principal/i.test(i.categoria || ''))?.nome;
          const aberto = d.situacao?.estado === 'aberto';
          const logo = d.data === diaLocal(agora) && minDoDia(d.refeicao.inicio) - m > 0 && minDoDia(d.refeicao.inicio) - m <= 75;
          if ((aberto || logo) && vivo) {
            setRec({rotulo: `Recomendação ${guia().do}`, titulo: aberto ? `${d.refeicao.nome} no RU até ${d.refeicao.fim}` : `${d.refeicao.nome} no RU às ${d.refeicao.inicio}`,
              texto: prato ? `Hoje tem ${prato}.` : 'Quer ver o cardápio?', ir: {rotulo: 'Ver cardápio', tela: 'ru'}});
            return;
          }
        }
      } catch { /* offline */ }
      if (vivo) setRec(null);
    })();
    return () => { vivo = false; };
  }, []);
  const h = new Date().getHours();
  return rec || {rotulo: h < 5 ? 'Boa noite!' : h < 12 ? 'Bom dia!' : h < 18 ? 'Boa tarde!' : 'Boa noite!', titulo: 'Pode me perguntar qualquer coisa', texto: 'Lugares, cardápio do RU, eventos, disciplinas e ônibus.'};
}

/* (29/11) Na recomendação do Milton, a mesma caixa da tela do RU ("Peça qualquer coisa ao
   Milton…", com o microfone): a pergunta vai direto para a conversa. Enquanto ela está à vista,
   a busca de cima some (o cartão do tempo e RU sobe). */
const perguntar = (t: string) => { void import('../../campus/chat.tsx').then(() => window.milton?.perguntar(t)); };
function BuscaEmbaixo() {
  useEffect(() => {
    document.body.classList.add('com-busca-embaixo');
    return () => document.body.classList.remove('com-busca-embaixo');
  }, []);
  return <CaixaMilton aoEnviar={perguntar} aoFalar={() => irPara('milton/ouvindo')} />;
}

function MiltonRecados() {
  const g = useGuia();
  const agora = useAgora();
  const [grade] = useGuardado<AulaGrade[]>(CHAVE_GRADE, []);
  const instalavel = useInstalavel();
  const rec = useRecomendacao();
  const [saiu, setSaiu] = useState<Set<string>>(() => new Set());
  const [saindo, setSaindo] = useState(false);
  const [segurando, setSegurando] = useState(false);
  const h = agora.getHours();
  const oi = h < 5 ? 'Boa noite' : h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite';

  const recados: Recado[] = [];
  const prox = proximaAula(grade, agora);
  if (prox?.hoje && prox.faltaMin <= 180) {
    const {aula} = prox;
    recados.push({
      id: 'aula', fixo: true, rotulo: prox.faltaMin === 0 ? 'Aula agora' : `Próxima aula · ${aula.inicio}, ${textoFalta(prox.faltaMin)}`,
      titulo: aula.nome, texto: aula.local || 'Sala não informada',
      acoes: aula.predio && aula.sala ? <Botao onClick={() => abrirNoMapa(`#rota=|${aula.predio}/${aula.sala}`)}>Me leva pra aula</Botao> : undefined,
    });
  } else if (prox) {
    recados.push({id: 'aula-depois', rotulo: `${oi}!`, titulo: `${prox.aula.nome} ${prox.hoje ? 'mais tarde' : `na ${DIAS_LONGOS[prox.dia]}`}`, texto: `Às ${prox.aula.inicio}${prox.aula.local ? `, ${prox.aula.local}` : ''}. Eu te lembro aqui.`});
  }
  if (!grade.length) {
    recados.push({id: 'grade', rotulo: `${oi}! Sou ${g.o}`, titulo: 'Me conta sua grade?', texto: 'Eu mostro a próxima aula aqui, com a rota pronta.',
      acoes: <Botao onClick={() => irPara('grade')}>Contar a grade</Botao>});
  }
  if (instalavel) {
    const adiar = () => { try { localStorage.setItem(CHAVE_INSTALAR, String(Date.now())); } catch { /* ok */ } };
    recados.push({id: 'instalar', rotulo: `Dica ${g.do}`, titulo: 'Me leva no seu celular?',
      texto: pedidoInstalar ? 'Instala o app: abre direto no mapa, mais rápido e até sem internet.' : 'No Safari, toque em Compartilhar e depois em "Adicionar à Tela de Início".',
      acoes: pedidoInstalar ? <Botao onClick={async () => { const p = pedidoInstalar; if (!p) return; await p.prompt(); const r = await p.userChoice; if (r.outcome !== 'accepted') adiar(); pedidoInstalar = null; dispatchEvent(new Event('fcte-instalavel')); }}>Instalar o app</Botao> : undefined,
      humor: 'feliz'});
  }
  // Por último, a recomendação, que fica (o X tira até a próxima visita).
  recados.push({id: 'recomenda', fixo: true, fechavel: true, rotulo: rec.rotulo, titulo: rec.titulo, texto: rec.texto,
    acoes: rec.ir ? <Botao onClick={() => irPara(rec.ir!.tela)}>{rec.ir.rotulo}</Botao> : undefined});
  const fila = recados.filter((r) => !saiu.has(r.id) && ((r.fixo && !r.fechavel) || !visto(r.id)));
  const atual = fila[0];

  // A folha acompanha: entra um recado, sai um recado.
  useEffect(() => { folhaMudou(); }, [atual?.id]);

  const tirar = (id: string, adiarInstalar = false) => {
    if (adiarInstalar) { try { localStorage.setItem(CHAVE_INSTALAR, String(Date.now())); } catch { /* ok */ } }
    setSaindo(true);
    if (id === 'recomenda' && rec.chave) dispensarCartao(rec.chave);
    setTimeout(() => { marcarVisto(id); setSaiu((s) => new Set(s).add(id)); setSaindo(false); }, 420);
  };

  // Tempo na tela: o recado fixo (aula de hoje) fica; os outros saem sozinhos.
  const DURA = 9000;
  useEffect(() => {
    if (!atual || atual.fixo || segurando || saindo) return;
    const t = setTimeout(() => tirar(atual.id), DURA);
    return () => clearTimeout(t);
  }, [atual?.id, segurando, saindo]);   // eslint-disable-line react-hooks/exhaustive-deps

  if (!atual) return null;
  return (
    <section key={atual.id} className={`milton-cartao milton-cartao--${atual.id} ${saindo ? 'saindo' : ''} ${segurando ? 'segurando' : ''}`} aria-label={`Recado ${g.do}`} aria-live="polite"
      onPointerEnter={() => setSegurando(true)} onPointerLeave={() => setSegurando(false)} onFocus={() => setSegurando(true)} onBlur={() => setSegurando(false)}>
      <button type="button" className="milton-cartao-corpo" aria-label={`Conversar ${g.com}`} onClick={() => irPara('milton')}>
        <Milton tamanho={96} humor={atual.humor || 'neutro'} gesto="acenar" global />
      </button>
      <div className="milton-cartao-balao">
        <small className="milton-cartao-rotulo">{atual.rotulo}</small>
        <strong>{atual.titulo}</strong>
        <small>{atual.texto}</small>
        {atual.id === 'recomenda' ? (
          atual.acoes && <div className="milton-cartao-acoes">{atual.acoes}</div>
        ) : (
          <div className="milton-cartao-acoes">
            {atual.acoes}
            <button type="button" className="link-acao" onClick={() => irPara('milton')}>Perguntar</button>
          </div>
        )}
      </div>
      {(!atual.fixo || atual.fechavel) && <button type="button" className="milton-cartao-fechar" aria-label="Fechar recado" onClick={() => tirar(atual.id, atual.id === 'instalar')}>
        <Icone nome="acoes/fechar" tamanho={18} />
      </button>}
      {atual.id === 'recomenda' && <BuscaEmbaixo />}
      {!atual.fixo && <span className="milton-cartao-tempo" style={{animationDuration: `${DURA}ms`}} aria-hidden="true" />}
      {fila.length > 1 && <span className="milton-cartao-pontos" aria-hidden="true">{fila.map((r, i) => <i key={r.id} className={i === 0 ? 'agora' : ''} />)}</span>}
    </section>
  );
}

function EventoDoDia() {
  const e = EVENTOS[0];
  return (
    <button type="button" className="ru-cartao" onClick={() => irPara(`eventos/${e.id}`)}>
      <span className="ru-cartao-prato"><Icone nome="badges/evento" tamanho={28} /></span>
      <span className="ru-cartao-txt"><strong className="ru-cartao-cab">{e.titulo.split(' ')[0]}</strong><span className="ru-cartao-itens">{e.quando}</span></span>
    </button>
  );
}

/* ---------- detalhe de sala ---------- */

// A sala aberta na folha (marcada pelos motores em shared/sala-aberta.ts).
function useSalaAberta(): SalaAberta | null {
  const [sala, setSala] = useState<SalaAberta | null>(null);
  useEffect(() => {
    const v = el('v-detalhe');
    const ler = () => setSala(v && !v.hidden ? salaDoDetalhe() : null);
    const obs = new MutationObserver(ler);
    if (v) obs.observe(v, {attributes: true, attributeFilter: ['hidden', 'data-sala']});
    ler();
    return () => obs.disconnect();
  }, []);
  return sala;
}

/* Sala (29/11): as avaliações gerais e as fotos aparecem logo abaixo do nome, sem precisar
   tocar em nada. Nota, quantas avaliações, as marcas mais citadas e o comentário mais recente
   (views públicas do Supabase, sem autor) e as fotos da coleta (/api/records/gallery). Sem
   nada ainda, um convite curto para avaliar ou fotografar. Tocar no bloco abre todas. */
interface FotoSala {url: string}
async function fotosDaSala(sala: SalaAberta): Promise<FotoSala[]> {
  try {
    const r = await fetch(`/api/records/gallery?building=${encodeURIComponent(sala.predioNome)}`, {credentials: 'same-origin', signal: AbortSignal.timeout(6000)});
    if (!r.ok) return [];
    const lista = await r.json() as {id: string; code: string | null; photo_count: number | null; updated_at?: string; created_at?: string}[];
    const daSala = lista.filter((x) => (x.code || '').toLowerCase() === sala.codigo.toLowerCase() && (x.photo_count || 0) > 0);
    return daSala.flatMap((x) => Array.from({length: Math.min(6, x.photo_count || 0)}, (_, i) => ({url: `/api/records/${x.id}/photo?index=${i}&v=${encodeURIComponent(x.updated_at || x.created_at || '')}`}))).slice(0, 8);
  } catch { return []; }
}

function DetalheExtra({sala}: {sala: SalaAberta}) {
  const id = idDaSala(sala);
  const tipo = tipoDoLugar(sala);
  const [resumo, setResumo] = useState<Resumo | null>(null);
  const [marcas, setMarcas] = useState<{marca: string; vezes: number}[]>([]);
  const [comentario, setComentario] = useState('');
  const [fotos, setFotos] = useState<FotoSala[]>([]);
  const [pronto, setPronto] = useState(false);
  useEffect(() => {
    let vivo = true;
    setResumo(null); setMarcas([]); setComentario(''); setFotos([]); setPronto(false);
    void Promise.all([resumoDe(tipo.alvo, id), detalhesDe(tipo.alvo, id).catch(() => ({marcas: [], recentes: []})), fotosDaSala(sala)]).then(([r, d, f]) => {
      if (!vivo) return;
      setResumo(r); setMarcas(d.marcas.slice(0, 3)); setComentario(d.recentes.find((x) => x.comentario?.trim())?.comentario.trim() || ''); setFotos(f); setPronto(true);
    });
    return () => { vivo = false; };
  }, [tipo.alvo, id]);   // eslint-disable-line react-hooks/exhaustive-deps
  const ir = (tela: string) => { lembrarSala(sala); irPara(tela); };
  const todas = () => ir(tipo.alvo === 'sala' ? `sala/${id}` : `local/${id}`);
  const tem = Boolean(resumo && resumo.total > 0 && resumo.nota !== null);
  if (!pronto) return <div className="sala-resumo sala-resumo--carregando" aria-busy="true"><i /><i /></div>;
  return (
    <section className="sala-resumo" aria-label="Avaliações e fotos">
      {tem ? (
        <button type="button" className="sala-resumo-topo" onClick={todas}>
          <span className="sala-resumo-nota"><Icone nome="acoes/estrela" tamanho={18} /><strong>{resumo!.nota!.toLocaleString('pt-BR', {maximumFractionDigits: 1})}</strong></span>
          <span className="sala-resumo-total">{resumo!.total} {resumo!.total === 1 ? 'avaliação' : 'avaliações'}{fotos.length ? ` · ${fotos.length} ${fotos.length === 1 ? 'foto' : 'fotos'}` : ''}</span>
          <span className="sala-resumo-ver">Ver todas<Icone nome="acoes/avancar" tamanho={16} /></span>
        </button>
      ) : (
        <p className="sala-resumo-vazio"><Icone nome="acoes/estrela" tamanho={18} />Ninguém avaliou {tipo.alvo === 'sala' ? 'esta sala' : 'este lugar'} ainda.{fotos.length ? ` ${fotos.length} ${fotos.length === 1 ? 'foto' : 'fotos'}.` : ''}</p>
      )}
      {marcas.length > 0 && <div className="sala-resumo-marcas">{marcas.map((m) => <span key={m.marca} className="etiqueta etiqueta--sutil">{m.marca}</span>)}</div>}
      {comentario && <q className="sala-resumo-comentario">{comentario.length > 120 ? `${comentario.slice(0, 118)}…` : comentario}</q>}
      {fotos.length > 0 && (
        <div className="sala-resumo-fotos">
          {fotos.map((f, i) => <button key={f.url} type="button" className="sala-resumo-foto" style={{animationDelay: `${i * 40}ms`}} onClick={todas} aria-label={`Foto ${i + 1}`}><img src={f.url} alt="" loading="lazy" /></button>)}
        </div>
      )}
      <div className="sala-resumo-acoes">
        <Botao tipo="secundario" onClick={() => ir(`avaliar/lugar/${id}`)}><Icone nome="acoes/estrela" tamanho={18} />{tem ? 'Avaliar também' : 'Avaliar primeiro'}</Botao>
        <Botao tipo="secundario" onClick={() => ir(`avaliar/foto-sala/${id}`)}><Icone nome="acoes/camera" tamanho={18} />Tirar foto</Botao>
      </div>
    </section>
  );
}

/* ---------- rota em andamento ---------- */

function useNavegando(): boolean {
  const [nav, setNav] = useState(document.body.classList.contains('navegando'));
  useEffect(() => {
    const obs = new MutationObserver(() => setNav(document.body.classList.contains('navegando')));
    obs.observe(document.body, {attributes: true, attributeFilter: ['class']});
    return () => obs.disconnect();
  }, []);
  return nav;
}

function NavegacaoAtiva() {
  const [, setTique] = useState(0);
  useEffect(() => {
    const passos = el('r-passos');
    const obs = new MutationObserver(() => setTique((t) => t + 1));
    if (passos) obs.observe(passos, {subtree: true, attributes: true, childList: true});
    const t = setInterval(() => setTique((x) => x + 1), 15000);
    return () => { obs.disconnect(); clearInterval(t); };
  }, []);
  const passo = (el('r-passos')?.querySelector('.cp-step.atual') || el('r-passos')?.querySelector('.cp-step'));
  const texto = passo?.querySelector('.txt')?.firstChild?.textContent || 'Siga a linha no mapa';
  const metros = passo?.querySelector('.txt small')?.textContent || '';
  // A seta acompanha a manobra do passo (esquerda, direita, entrar, subir...), não fica fixa.
  const tipo = [...(passo?.classList || [])].find((c) => c in MANOBRA) || 'reto';
  const minutos = parseInt(el('r-tempo')?.textContent || '0', 10) || 0;
  const chega = new Date(Date.now() + minutos * 60000).toLocaleTimeString('pt-BR', {hour: 'numeric', minute: '2-digit'});
  const destino = el('r-para')?.querySelector('.rotulo')?.textContent || '';
  return (
    <>
      <div className="nav-faixa" role="status" aria-live="polite">
        <Icone nome={`acoes/${MANOBRA[tipo] || 'seguir-reto'}`} tamanho={30} />
        <span><strong>{metros || 'Agora'}</strong><small>{texto}</small></span>
      </div>
      <button type="button" className="nav-falar" onClick={() => irPara('milton/ouvindo')}>
        <Milton tamanho={40} humor="ouvindo" seguir={false} />
        <span><strong>Pode falar</strong><small>“Tem banheiro no caminho?”</small></span>
      </button>
      <div className="nav-rodape">
        <span><strong className="t-h1">Chega {chega}</strong><small>{el('r-tempo')?.textContent} · {el('r-distancia')?.textContent?.replace(' a pé', '')}{destino ? ` · ${destino}` : ''}</small></span>
        <Botao tipo="secundario" onClick={() => el('r-parar')?.click()}>Encerrar</Botao>
      </div>
    </>
  );
}

/* ---------- sugestão do Milton sob a busca ---------- */

function SugestaoMilton() {
  const g = useGuia();
  const [ver, setVer] = useState(false);
  const [porque, setPorque] = useState(false);
  useEffect(() => {
    let visto = false;
    try { visto = sessionStorage.getItem('fcte-sugestao') === '1'; } catch { /* ok */ }
    if (visto) return;
    const t = setTimeout(() => setVer(true), 3500);
    return () => clearTimeout(t);
  }, []);
  const fechar = () => { setVer(false); try { sessionStorage.setItem('fcte-sugestao', '1'); } catch { /* ok */ } };
  if (!ver) return null;
  const h = new Date().getHours();
  return (
    <aside className="sugestao-mapa" aria-label={`Sugestão ${g.do}`}>
      <div className="sugestao-mapa-cab">
        <Milton tamanho={40} humor="feliz" />
        <span><small className="t-rotulo">{h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'} · pra você</small><strong>Hackathon hoje às 18h no UED</strong>
          <small>Você curtiu 3 eventos de programação e sai da aula às 17h50, ali do lado.</small></span>
      </div>
      <div className="botoes-linha"><Botao onClick={fechar}>Me lembra às 17h50</Botao><Botao tipo="secundario" onClick={fechar}>Agora não</Botao></div>
      <button type="button" className="link-acao" onClick={() => setPorque(!porque)} aria-expanded={porque}>Por que estou vendo isso?</button>
      {porque && <p className="t-legenda">Uso seus interesses e sua grade, que ficam só neste aparelho. Dá pra mudar no Perfil.</p>}
    </aside>
  );
}

/* ---------- câmera da busca: cartaz, sala ou prato (28/11) ---------- */

type Foto = 'cartaz' | 'sala' | 'prato';
function palpiteDaFoto(): Foto {
  // Palpite do Milton sem IA: hora do almoço/jantar = prato; sala aberta no mapa = sala; senão cartaz.
  const m = new Date().getHours() * 60 + new Date().getMinutes();
  if ((m >= 660 && m <= 870) || (m >= 1050 && m <= 1170)) return 'prato';
  if (salaDoDetalhe()) return 'sala';
  return 'cartaz';
}

function CameraBusca() {
  const entrada = useRef<HTMLInputElement>(null);
  const [foto, setFoto] = useState('');
  const [tipo, setTipo] = useState<Foto>('cartaz');
  useEffect(() => {
    const b = el('camera-busca');
    const abrir = () => entrada.current?.click();
    b?.addEventListener('click', abrir);
    return () => b?.removeEventListener('click', abrir);
  }, []);
  const seguir = () => {
    const url = foto;
    setFoto('');
    if (tipo === 'cartaz') { void import('./EventosReais.tsx').then((m) => { m.definirFotoDoCartaz(url); irPara('eventos/confere'); }); return; }
    if (tipo === 'prato') { irPara('avaliar/almoco'); return; }
    const sala = salaDoDetalhe();
    if (sala) { lembrarSala(sala); irPara(`avaliar/lugar/${idDaSala(sala)}`); }
    else irPara('avaliar/foto-sala');
  };
  const OPCOES: {id: Foto; titulo: string; texto: string; icone: string}[] = [
    {id: 'cartaz', titulo: 'Cartaz de evento', texto: 'Leio título, data e local e você publica', icone: 'badges/evento'},
    {id: 'sala', titulo: 'Foto de sala', texto: 'Atualiza o mapa: projetor, tomadas, cadeiras', icone: 'badges/aula'},
    {id: 'prato', titulo: 'Prato do RU', texto: 'Mostra como veio de verdade hoje', icone: 'badges/ru'},
  ];
  return (
    <>
      <input ref={entrada} type="file" accept="image/*" capture="environment" hidden
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; setTipo(palpiteDaFoto()); setFoto(URL.createObjectURL(f)); }} />
      <Folha aberta={Boolean(foto)} aoFechar={() => { URL.revokeObjectURL(foto); setFoto(''); }} rotulo="O que é essa foto?">
        <header className="topo"><Milton tamanho={40} humor="pensando" seguir={false} /><div className="topo-texto"><h2 className="t-h1">O que é essa foto?</h2><p>Acho que é {OPCOES.find((o) => o.id === tipo)!.titulo.toLowerCase()}. Confere?</p></div></header>
        {foto && <img className="foto-previa" src={foto} alt="Foto tirada agora" />}
        <div className="lista-opcoes" role="radiogroup" aria-label="Tipo da foto">
          {OPCOES.map((o) => (
            <button key={o.id} type="button" role="radio" aria-checked={tipo === o.id} className={`opcao ${tipo === o.id ? 'opcao--ativa' : ''}`} onClick={() => setTipo(o.id)}>
              <span className="opcao-icone"><Icone nome={o.icone} tamanho={36} /></span>
              <span className="opcao-texto"><strong>{o.titulo}</strong><small>{o.texto}</small></span>
            </button>
          ))}
        </div>
        <Botao bloco onClick={seguir}>Continuar</Botao>
      </Folha>
    </>
  );
}

/* ---------- linha do dia: "Sábado, 28 · 21° nublado" (o tempo vem do chip do clima.ts) ---------- */

function InicioDia() {
  const agora = useAgora(60000);
  const [tempo, setTempo] = useState<{ico: string; temp: string; txt: string} | null>(null);
  useEffect(() => {
    const ler = () => {
      const c = document.querySelector('.cl-chip');
      if (!c) return;
      setTempo({ico: c.querySelector('.cl-chip-ico')?.innerHTML || '', temp: c.querySelector('.cl-chip-temp')?.textContent || '', txt: (c.querySelector('.cl-chip-txt')?.textContent || '').toLowerCase()});
    };
    ler();
    const t = setInterval(ler, 20000);
    addEventListener('clima-pronto', ler);
    const b = el('inicio-dia');
    const abrir = () => (document.querySelector('.cl-chip') as HTMLButtonElement | null)?.click();
    b?.addEventListener('click', abrir);
    return () => { clearInterval(t); removeEventListener('clima-pronto', ler); b?.removeEventListener('click', abrir); };
  }, []);
  const dia = agora.toLocaleDateString('pt-BR', {weekday: 'long', day: 'numeric'}).replace(/^./, (c) => c.toUpperCase());
  return (
    <>
      <span className="inicio-dia-ico" aria-hidden="true" dangerouslySetInnerHTML={{__html: tempo?.ico || ''}} />
      <span className="inicio-dia-txt">
        <strong>{tempo?.temp || '—'}</strong>
        <small>{tempo?.txt ? tempo.txt.replace(/^./, (c) => c.toUpperCase()) : 'Tempo no campus'}</small>
        <small className="inicio-dia-dia">{dia}</small>
      </span>
    </>
  );
}

/* ---------- câmera e microfone num botão só (28/11) ---------- */

function BotaoFalarFoto() {
  const [aberto, setAberto] = useState(false);
  const [temVoz, setTemVoz] = useState(false);
  useEffect(() => {
    const b = el('busca-mais');
    const alternar = (e: Event) => { e.stopPropagation(); setTemVoz(!el('falar')?.hidden); setAberto((x) => !x); };
    const fechar = () => setAberto(false);
    b?.addEventListener('click', alternar);
    addEventListener('click', fechar);
    return () => { b?.removeEventListener('click', alternar); removeEventListener('click', fechar); };
  }, []);
  useEffect(() => { el('busca-mais')?.setAttribute('aria-expanded', String(aberto)); }, [aberto]);
  if (!aberto) return null;
  return createPortal(
    <div className="busca-menu" role="menu" onClick={(e) => e.stopPropagation()}>
      {temVoz && <button type="button" role="menuitem" onClick={() => { setAberto(false); el('falar')?.click(); }}><Icone nome="acoes/microfone" tamanho={22} /><span><strong>Falar</strong><small>"Quero ir pra cantina da UED"</small></span></button>}
      <button type="button" role="menuitem" onClick={() => { setAberto(false); el('camera-busca')?.click(); }}><Icone nome="acoes/camera" tamanho={22} /><span><strong>Tirar foto</strong><small>Cartaz, sala ou prato do RU</small></span></button>
    </div>,
    document.querySelector('.cp-top') || document.body,
  );
}

export function MapaExtras({ativo}: {ativo: boolean}) {
  const sala = useSalaAberta();
  const navegando = useNavegando();
  return (
    <>
      <Portal id="inicio-extra"><MiltonRecados /></Portal>
      {PROTOTIPO && <Portal id="hoje-extra"><EventoDoDia /></Portal>}
      {sala && <Portal id="detalhe-extra"><DetalheExtra key={idDaSala(sala)} sala={sala} /></Portal>}
      {navegando && <Portal id="nav-extra"><NavegacaoAtiva /></Portal>}
      <CameraBusca />
      <Portal id="inicio-dia"><InicioDia /></Portal>
      <BotaoFalarFoto />
      {PROTOTIPO && ativo && !navegando && <SugestaoMilton />}
    </>
  );
}

