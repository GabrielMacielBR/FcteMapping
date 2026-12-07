/* 05 · RU (Figma 19:1307): Seu RU hoje · Cardápio completo; 04 · Entrevista (18:1270).
   Dados reais: GET /api/ru/cardapio (backend/ru.py, RUmo). A entrevista fica guardada neste
   aparelho e monta o prato: tira o que tem alergênico marcado e troca a proteína pela opção
   vegetariana quando a pessoa não come carne. Fila e tempo a pé ainda não têm fonte: só no
   protótipo. */
import {useEffect, useMemo, useRef, useState} from 'react';
import {Botao, BotaoRedondo, CaixaMilton, Chip, Etiqueta, Folha, Milton, Progresso} from '../../ui/componentes.tsx';
import {Icone, urlIcone} from '../../ui/Icone.tsx';
import {EXTRAS, GRUPOS_DESJEJUM, GRUPOS_PRATO, NOME_GRUPO, desenharPrato, grupoDe, type Item} from '../../ru/prato.ts';
import {abrirNoMapa, irPara, voltar} from '../navegacao.ts';
import {CHAVES, gravar, ler, useGuardado} from '../armazem.ts';
import {perguntarAoMilton} from './MiltonTela.tsx';
import type {Prato3D} from '../../ru/prato3d.ts';

/* Prato em 3D (o mesmo do /ru): gira com o dedo; tocar numa porção abre o "Montar do meu jeito".
   Sem WebGL, avisa e a tela volta para o desenho 2D. */
function PratoEm3D({grupos, escolha, extras, aoTocar, semWebGL}: {grupos: string[]; escolha: Record<string, Item | null>; extras: Item[]; aoTocar: () => void; semWebGL: () => void}) {
  const caixa = useRef<HTMLDivElement>(null);
  const prato = useRef<Prato3D | null>(null);
  const tocar = useRef(aoTocar);
  tocar.current = aoTocar;
  const opcoes = useRef({grupos, escolha, extras});
  opcoes.current = {grupos, escolha, extras};
  useEffect(() => {
    let vivo = true;
    import('../../ru/prato3d.ts').then(({montarPrato3D}) => {
      if (!vivo || !caixa.current) return;
      prato.current = montarPrato3D(caixa.current, () => tocar.current());
      if (!prato.current) { semWebGL(); return; }
      prato.current.atualizar(opcoes.current);
      prato.current.apresentar(120);
    }).catch(() => semWebGL());
    return () => { vivo = false; prato.current?.destruir(); prato.current = null; };
  }, []);  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { prato.current?.atualizar({grupos, escolha, extras}); }, [grupos, escolha, extras]);
  // o toque no prato gira/escolhe a porção; não abre o cardápio (o cartão é um link)
  return <div ref={caixa} className="prato-3d" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()} />;
}

const CHAVE_PRATO_MODO = 'fcte-prato-modo';
function usePratoModo(): ['2d' | '3d', (m: '2d' | '3d') => void] {
  const [modo, setModo] = useState<'2d' | '3d'>(() => { try { return localStorage.getItem(CHAVE_PRATO_MODO) === '2d' ? '2d' : '3d'; } catch { return '3d'; } });
  return [modo, (m) => { setModo(m); try { localStorage.setItem(CHAVE_PRATO_MODO, m); } catch { /* modo privado */ } }];
}

interface Refeicao {id: string; nome: string; inicio: string; fim: string}
interface Cardapio {
  data: string; dia_semana: string; refeicao: Refeicao; refeicoes: Refeicao[];
  situacao: {estado: string; texto: string; minutos: number | null};
  cardapio: {itens: Item[]; fontes: {titulo?: string; orgao?: string}[]; indisponivel: boolean; aviso?: string; texto: string};
  links?: {mapa: string; rota: string; milton: string};
}

export interface PerfilRu {objetivo: string; dieta: string; porcao: number; alergias: string[]; refeicoes: string[]; feito: boolean}
const PERFIL_PADRAO: PerfilRu = {objetivo: 'leve', dieta: 'tudo', porcao: 1, alergias: [], refeicoes: ['almoco', 'jantar'], feito: false};
const PORCOES = ['Pequena', 'Normal', 'Grande'];
// Alergias da entrevista -> etiquetas que o backend põe nos itens.
const ALERGENO: Record<string, string> = {Glúten: 'glúten', Lactose: 'leite', Ovo: 'ovo', Amendoim: 'amendoim', 'Frutos do mar': 'frutos do mar', Soja: 'soja'};
const ROTULO_REFEICAO: Record<string, string> = {desjejum: 'Café', almoco: 'Almoço', jantar: 'Jantar'};
const COR_PONTO: Record<string, string> = {salada: 'var(--p-salvia-luz)', proteina: 'var(--p-terracota-sombra)', feijao: '#8a5a3b', arroz: 'var(--p-inativo-luz)',
  legume: 'var(--p-salvia-luz)', guarnicao: 'var(--p-ipe-luz)', pao: 'var(--p-ipe-sombra)', complemento: 'var(--p-rosa-luz)', fruta: 'var(--p-rosa-sombra)'};

/* ---------- dados ---------- */

function useCardapio(refeicao: string | null) {
  const [estado, setEstado] = useState<{dados: Cardapio | null; erro: string; carregando: boolean}>({dados: null, erro: '', carregando: true});
  useEffect(() => {
    let vivo = true;
    setEstado((e) => ({...e, carregando: true, erro: ''}));
    // ?exemplo=1 usa o cardápio de demonstração do servidor (o mesmo da tela /ru).
    const q = new URLSearchParams();
    if (refeicao) q.set('refeicao', refeicao);
    if (new URLSearchParams(location.search).get('exemplo') === '1') q.set('simular', 'true');
    fetch(`/api/ru/cardapio${q.size ? `?${q}` : ''}`, {credentials: 'same-origin'})
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (!vivo) return;
        if (!r.ok) setEstado({dados: null, carregando: false, erro: r.status === 429 ? 'Muitas consultas seguidas. Espere uns segundos.' : 'Não consegui carregar o cardápio.'});
        else {
          setEstado({dados: d as Cardapio, carregando: false, erro: ''});
          // Fica salvo no aparelho: sem internet, a tela do RU e o aviso "Salvo no celular" usam este.
          gravar(CHAVES.ruCache, {...(ler<Record<string, unknown>>(CHAVES.ruCache, {}) || {}), [refeicao || '']: d, salvoEm: Date.now()});
        }
      })
      .catch(() => {
        if (!vivo) return;
        const salvo = ler<Record<string, unknown> | null>(CHAVES.ruCache, null)?.[refeicao || ''] as Cardapio | undefined;
        setEstado(salvo ? {dados: salvo, carregando: false, erro: ''} : {dados: null, carregando: false, erro: 'Sem conexão com o servidor.'});
      });
    return () => { vivo = false; };
  }, [refeicao]);
  return estado;
}

const proibido = (item: Item, p: PerfilRu) => {
  const tags = (item.tags || []).map((t) => t.toLowerCase());
  return p.alergias.some((a) => tags.includes((ALERGENO[a] || a).toLowerCase()));
};

/** Monta o prato do perfil: um item por grupo, respeitando dieta e alergias. */
export function montarPrato(itens: Item[], desjejum: boolean, p: PerfilRu) {
  const grupos = desjejum ? GRUPOS_DESJEJUM : GRUPOS_PRATO;
  const semCarne = p.dieta !== 'tudo';
  const escolha: Record<string, Item | null> = {};
  const tirados: Item[] = [];
  for (const g of grupos) {
    let opcoes = itens.filter((i) => grupoDe(i.categoria) === g);
    if (g === 'proteina') {
      opcoes = opcoes.sort((a, b) => Number(a.categoria === 'vegetariano') - Number(b.categoria === 'vegetariano'));
      if (semCarne) opcoes = opcoes.filter((i) => i.categoria === 'vegetariano' && (p.dieta !== 'vegano' || (i.tags || []).includes('vegano')));
    }
    const boas = opcoes.filter((i) => !proibido(i, p));
    tirados.push(...opcoes.filter((i) => proibido(i, p)));
    escolha[g] = boas[0] || null;
  }
  const extras = itens.filter((i) => EXTRAS.includes(i.categoria) && !proibido(i, p));
  return {grupos, escolha, extras, tirados};
}

/* ---------- montar do meu jeito (Grupo 04, #58 e #63) ---------- */

// Um item por compartimento da bandeja (radio) e no máximo 2 extras: os limites da bandeja do RU.
export const MAX_EXTRAS = 2;
const CHAVE_MANUAL = 'fcte-ru-prato-manual';
interface Manual {chave: string; escolha: Record<string, string | null>; extras: string[] | null}

/** Troca manual por cima do prato sugerido; só vale para a mesma refeição do mesmo dia. */
export function aplicarManual(prato: ReturnType<typeof montarPrato>, itens: Item[], m: Manual | null, chave: string) {
  if (!m || m.chave !== chave) return {...prato, extras: prato.extras.slice(0, MAX_EXTRAS), manual: false};
  const porNome = (n: string | null | undefined) => (n ? itens.find((i) => i.nome === n) || null : null);
  const escolha = {...prato.escolha};
  for (const g of prato.grupos) if (g in m.escolha) escolha[g] = porNome(m.escolha[g]);
  const extras = m.extras ? m.extras.map(porNome).filter((i): i is Item => !!i).slice(0, MAX_EXTRAS) : prato.extras.slice(0, MAX_EXTRAS);
  return {...prato, escolha, extras, manual: true};
}

/** O que o leitor de tela lê: compartimento por compartimento. */
export function descreverPrato(grupos: string[], escolha: Record<string, Item | null>, extras: Item[]) {
  const partes = grupos.map((g) => `${NOME_GRUPO[g] || g}: ${escolha[g]?.nome || 'vazio'}`);
  if (extras.length) partes.push(`Extras: ${extras.map((i) => i.nome).join(', ')}`);
  return partes.join('; ');
}

function MontarPrato({aberta, aoFechar, grupos, itens, escolha, extras, perfil, aoSalvar, aoRestaurar}: {
  aberta: boolean; aoFechar: () => void; grupos: string[]; itens: Item[]; escolha: Record<string, Item | null>; extras: Item[];
  perfil: PerfilRu; aoSalvar: (escolha: Record<string, string | null>, extras: string[]) => void; aoRestaurar: () => void;
}) {
  const [sel, setSel] = useState<Record<string, string | null>>({});
  const [ext, setExt] = useState<string[]>([]);
  useEffect(() => {
    if (!aberta) return;
    setSel(Object.fromEntries(grupos.map((g) => [g, escolha[g]?.nome || null])));
    setExt(extras.map((i) => i.nome));
  }, [aberta]);
  const alerta = (i: Item) => (i.tags || []).find((t) => perfil.alergias.some((a) => (ALERGENO[a] || a).toLowerCase() === t.toLowerCase()));
  const opcoesExtras = itens.filter((i) => EXTRAS.includes(i.categoria));
  const rotuloItem = (i: Item) => <>{i.nome}{alerta(i) && <Etiqueta tom="alerta">tem {alerta(i)}</Etiqueta>}</>;
  return (
    <Folha aberta={aberta} aoFechar={aoFechar} rotulo="Montar meu prato">
      <h2 className="t-h2">Montar meu prato</h2>
      <p className="t-pequeno">Um item por compartimento, como na bandeja do RU. Só aparece o que está no cardápio de hoje.</p>
      {grupos.map((g) => {
        const opcoes = itens.filter((i) => grupoDe(i.categoria) === g);
        if (!opcoes.length) return null;
        return (
          <fieldset key={g} className="montar-grupo">
            <legend>{NOME_GRUPO[g] || g}</legend>
            {opcoes.map((i) => (
              <label key={i.nome} className="montar-opcao">
                <input type="radio" name={`prato-${g}`} checked={sel[g] === i.nome} onChange={() => setSel({...sel, [g]: i.nome})} />
                <span>{rotuloItem(i)}</span>
              </label>
            ))}
            <label className="montar-opcao"><input type="radio" name={`prato-${g}`} checked={!sel[g]} onChange={() => setSel({...sel, [g]: null})} /><span>Sem {(NOME_GRUPO[g] || g).toLowerCase()}</span></label>
          </fieldset>
        );
      })}
      {opcoesExtras.length > 0 && (
        <fieldset className="montar-grupo">
          <legend>Extras (até {MAX_EXTRAS})</legend>
          {opcoesExtras.map((i) => {
            const marcado = ext.includes(i.nome);
            return (
              <label key={i.nome} className="montar-opcao">
                <input type="checkbox" checked={marcado} disabled={!marcado && ext.length >= MAX_EXTRAS}
                       onChange={() => setExt(marcado ? ext.filter((n) => n !== i.nome) : [...ext, i.nome])} />
                <span>{rotuloItem(i)}</span>
              </label>
            );
          })}
        </fieldset>
      )}
      <p className="t-legenda">As trilhas vegetarianas não são sem lactose nem sem glúten: confira as etiquetas de cada item.</p>
      <Botao bloco onClick={() => { aoSalvar(sel, ext); aoFechar(); }}>Usar este prato</Botao>
      <Botao tipo="texto" onClick={() => { aoRestaurar(); aoFechar(); }}>Voltar para o prato sugerido</Botao>
    </Folha>
  );
}

/* ---------- telas ---------- */

function Abas({refeicoes, atual, aoEscolher}: {refeicoes: Refeicao[]; atual: string; aoEscolher: (id: string) => void}) {
  const lista = refeicoes.length ? refeicoes : [{id: 'desjejum'}, {id: 'almoco'}, {id: 'jantar'}] as Refeicao[];
  return (
    <div className="segmentado" role="tablist" aria-label="Refeição">
      {lista.map((r) => (
        <button key={r.id} type="button" role="tab" aria-selected={r.id === atual} className={r.id === atual ? 'ativo' : ''} onClick={() => aoEscolher(r.id)}>
          {ROTULO_REFEICAO[r.id] || r.nome}
        </button>
      ))}
    </div>
  );
}

export function resumoPerfil(p: PerfilRu): string {
  const partes = [];
  if (p.objetivo === 'leve') partes.push('leve');
  if (p.dieta !== 'tudo') partes.push(p.dieta === 'sem-carne' ? 'sem carne' : p.dieta);
  for (const a of p.alergias) partes.push(`sem ${a.toLowerCase()}`);
  return partes.join(' · ');
}

const diaCurto = (d: Cardapio) => {
  const [a, m, dia] = d.data.split('-').map(Number);
  const nome = new Date(Date.UTC(a, m - 1, dia, 12)).toLocaleDateString('pt-BR', {weekday: 'short', timeZone: 'UTC'}).replace('.', '');
  const hoje = new Date().toLocaleDateString('sv-SE', {timeZone: 'America/Sao_Paulo'});
  // O cardápio de outro dia (o RU fechado hoje) aparece como "Próximo: seg, 30", sem parecer o de hoje.
  return `${d.data === hoje ? 'Hoje' : 'Próximo'}: ${nome}, ${dia}`;
};

function RuHoje() {
  const [perfil] = useGuardado<PerfilRu>(CHAVES.ru, PERFIL_PADRAO);
  // Cardápio primeiro (28/11): a entrevista de comida vira um convite do Milton, nunca uma
  // tela cheia ao tocar na aba.
  const [refeicao, setRefeicao] = useState<string | null>(null);
  const {dados, erro, carregando} = useCardapio(refeicao);
  const itens = useMemo(() => (dados?.cardapio.itens || []).filter((i) => i && typeof i.nome === 'string'), [dados]);
  const desjejum = dados?.refeicao.id === 'desjejum';
  const sugerido = useMemo(() => montarPrato(itens, desjejum, perfil), [itens, desjejum, perfil]);
  const chaveManual = dados ? `${dados.data}|${dados.refeicao.id}` : '';
  const [manual, setManual] = useGuardado<Manual | null>(CHAVE_MANUAL, null);
  const prato = useMemo(() => aplicarManual(sugerido, itens, manual, chaveManual), [sugerido, itens, manual, chaveManual]);
  const [montando, setMontando] = useState(false);
  const [modoPrato, setModoPrato] = usePratoModo();
  const descricao = descreverPrato(prato.grupos, prato.escolha, prato.extras);
  const nomes = ['proteina', 'feijao', 'legume', 'salada', 'arroz', 'pao', 'complemento', 'fruta']
    .map((g) => prato.escolha[g]?.nome).filter(Boolean).slice(0, 3) as string[];
  const titulo = nomes.map((n, i) => (i ? n.toLowerCase() : n).split(/ (ao|à|com|de|e) /)[0]).join(', ').replace(/, ([^,]*)$/, ' e $1');
  const etiquetas = [...new Set(Object.values(prato.escolha).flatMap((i) => i?.tags || []))].filter((t) => !/vegan|vegetar/.test(t)).slice(0, 2);
  const combina = perfil.feito && itens.length > 0 && Object.values(prato.escolha).some(Boolean);
  const nota = prato.tirados.length
    ? `Tirei ${prato.tirados.map((i) => `${i.nome.split(' ')[0].toLowerCase()} (${(i.tags || []).find((t) => perfil.alergias.some((a) => (ALERGENO[a] || a) === t)) || 'você marcou'})`).join(', ')} do seu prato.`
    : prato.manual ? 'Prato montado por você.'
    : perfil.feito ? 'Montei o prato com o que você me contou.' : 'Me conta como você come que eu monto o prato pra você.';

  return (
    <div className="pagina">
      <CaixaMilton topo placeholder="Pergunte do RU {ao}…" aoEnviar={perguntarAoMilton} aoFalar={() => irPara('milton/ouvindo')} />
      <header className="topo">
        <div className="topo-texto">
          <h1>Seu RU hoje</h1>
          <p>{dados ? diaCurto(dados) : 'Restaurante Universitário'}{perfil.feito && resumoPerfil(perfil) ? ` · ${resumoPerfil(perfil)}` : ''}</p>
        </div>
        <Milton tamanho={48} humor={carregando ? 'pensando' : erro ? 'erro' : 'neutro'} />
      </header>
      <Abas refeicoes={dados?.refeicoes || []} atual={dados?.refeicao.id || refeicao || 'almoco'} aoEscolher={setRefeicao} />

      {erro ? (
        <div className="cartao cartao--grande vazio-pequeno"><p className="t-pequeno">{erro}</p><Botao tipo="secundario" onClick={() => setRefeicao(refeicao === null ? '' : null)}>Tentar de novo</Botao></div>
      ) : (
        // Figma 19:1308: o cartão do prato abre o cardápio completo (52:2490).
        <article className="cartao cartao--grande prato-do-dia" aria-busy={carregando} role="link" tabIndex={0} aria-label={itens.length ? `Seu prato. ${descricao}. Abrir o cardápio completo` : 'Ver o cardápio completo'}
                 onClick={() => irPara(`ru/cardapio${refeicao ? `/${refeicao}` : ''}`)}
                 onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); irPara(`ru/cardapio${refeicao ? `/${refeicao}` : ''}`); } }}>
          {itens.length > 0
            ? <div className={`prato-imagem prato-imagem--${modoPrato}`}>
                {modoPrato === '3d'
                  ? <PratoEm3D grupos={prato.grupos} escolha={prato.escolha} extras={prato.extras} aoTocar={() => setMontando(true)} semWebGL={() => setModoPrato('2d')} />
                  : <div className="prato-2d" aria-hidden="true" dangerouslySetInnerHTML={{__html: desenharPrato({grupos: prato.grupos, escolha: prato.escolha, extras: prato.extras})}} />}
                <div className="prato-modo" role="radiogroup" aria-label="Ver o prato em" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                  {(['2d', '3d'] as const).map((m) => (
                    <button key={m} type="button" role="radio" aria-checked={modoPrato === m} onClick={() => setModoPrato(m)}>{m.toUpperCase()}</button>
                  ))}
                </div>
              </div>
            : <div className="prato-imagem prato-imagem--vazio" aria-hidden="true">{carregando ? <span className="prato-carregando" /> : <Milton tamanho={72} humor="pensando" seguir={false} />}</div>}
          <div className="prato-conteudo">
            {itens.length > 0 ? (
              <>
                <div className="chips">
                  {combina && <Etiqueta tom="sucesso">✓ Combina com você</Etiqueta>}
                  {etiquetas.map((t) => <Etiqueta key={t}>tem {t}</Etiqueta>)}
                </div>
                <h2 className="t-h2">{titulo || 'Prato do dia'}</h2>
                <p className="t-pequeno">{nota}</p>
              </>
            ) : (
              <>
                <h2 className="t-h2">{carregando ? 'Vendo o cardápio…' : 'Cardápio ainda não publicado'}</h2>
                {!carregando && <p className="t-pequeno">{dados?.cardapio.aviso || 'O RU ainda não publicou esta refeição. Tento de novo mais tarde.'}</p>}
              </>
            )}
          </div>
        </article>
      )}

      {itens.length > 0 && !erro && (
        <>
          <Botao tipo="secundario" onClick={() => setMontando(true)}>Montar do meu jeito</Botao>
          <MontarPrato aberta={montando} aoFechar={() => setMontando(false)} grupos={prato.grupos} itens={itens}
            escolha={prato.escolha} extras={prato.extras} perfil={perfil}
            aoSalvar={(escolha, extras) => setManual({chave: chaveManual, escolha, extras})} aoRestaurar={() => setManual(null)} />
        </>
      )}

      {!perfil.feito && (
        <button type="button" className="convite-grade convite-ru" onClick={() => irPara('ru/entrevista')}>
          <Icone nome="badges/ru" tamanho={36} />
          <span><strong>Monto o prato pra você?</strong><small>4 perguntas rápidas: objetivo, como você come, alergias e refeições.</small></span>
          <Icone nome="acoes/avancar" tamanho={18} />
        </button>
      )}

      {dados && (
        <div className="tiles-info">
          <div className="tile-info"><small>ABRE</small><strong>{dados.refeicao.inicio}–{dados.refeicao.fim}</strong></div>
          <div className="tile-info"><small>AGORA</small><strong>{dados.situacao.estado === 'aberto' ? 'Aberto' : dados.situacao.estado === 'fechado' ? 'Fechado' : dados.situacao.texto.split(/[.,·(]/)[0].trim().replace(/(\d+) h (\d+)/, '$1h$2')}</strong></div>
          <button type="button" className="tile-info" onClick={() => abrirNoMapa(dados.links?.rota || '#rota=|ru')}><small>A PÉ</small><strong>Ver rota</strong></button>
        </div>
      )}

      <div className="chips chips--rolar">
        {/* O rótulo é curto; a pergunta enviada diz que é do RU (o roteador por regras precisa da pista). */}
        {([['Algo mais leve', 'Tem algo mais leve no RU hoje?'], ['Tem opção vegana?', 'Tem opção vegana no RU hoje?'], ['Quanto custa o RU?', 'Quanto custa o RU?']] as const)
          .map(([rotulo, pergunta]) => <Chip key={rotulo} onClick={() => perguntarAoMilton(pergunta)}>{rotulo}</Chip>)}
      </div>
    </div>
  );
}

function CardapioCompleto({refeicao}: {refeicao: string | null}) {
  const [atual, setAtual] = useState<string | null>(refeicao);
  const {dados, erro, carregando} = useCardapio(atual);
  const itens = (dados?.cardapio.itens || []).filter((i) => i && typeof i.nome === 'string');
  const grupos: {grupo: string; itens: Item[]}[] = [];
  for (const i of itens) {
    const g = EXTRAS.includes(i.categoria) ? 'acompanha' : grupoDe(i.categoria);
    const achado = grupos.find((x) => x.grupo === g);
    if (achado) achado.itens.push(i); else grupos.push({grupo: g, itens: [i]});
  }
  return (
    <div className="pagina">
      <header className="topo">
        <BotaoRedondo icone="acoes/voltar" rotulo="Voltar" onClick={() => voltar('ru')} />
        <div className="topo-texto"><h1 className="t-h1">Cardápio de hoje</h1><p>{dados ? `${dados.refeicao.nome} · ${dados.refeicao.inicio}–${dados.refeicao.fim}` : '…'}</p></div>
      </header>
      <Abas refeicoes={dados?.refeicoes || []} atual={dados?.refeicao.id || atual || 'almoco'} aoEscolher={setAtual} />
      {erro && <p className="t-pequeno">{erro}</p>}
      {!erro && (
        <ul className="cardapio" aria-busy={carregando}>
          {!itens.length && !carregando && <li className="cardapio-item"><span className="linha-texto"><strong>Ainda não publicado</strong></span></li>}
          {grupos.map(({grupo, itens: lista}) => (
            <li key={grupo} className="cardapio-item">
              <i className="ponto" style={{background: COR_PONTO[grupo] || 'var(--p-inativo-luz)'}} aria-hidden="true" />
              <span className="linha-texto">
                <small className="t-rotulo">{grupo === 'acompanha' ? 'Acompanha' : NOME_GRUPO[grupo] || grupo}</small>
                <strong className="cardapio-nome">{grupo === 'acompanha' ? lista.map((i) => i.nome).join(' · ') : lista[0].nome}</strong>
                {grupo !== 'acompanha' && lista.slice(1).map((i) => <small key={i.nome}>ou {i.nome.toLowerCase()}{i.categoria === 'vegetariano' ? ' (veg.)' : ''}</small>)}
                {(lista[0].tags || []).filter((t) => !/vegan|vegetar/.test(t)).map((t) => <small key={t} className="aviso-tag">contém {t}</small>)}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="t-legenda">O cardápio pode mudar sem aviso, tá?</p>
      <p className="fonte tecnico">Fonte: RUmo (Grupo 04), a partir da DRU/UnB.</p>
      <a className="link-acao" href={dados ? `/ru?data=${dados.data}&refeicao=${dados.refeicao.id}` : '/ru'}>Ver no prato 3D</a>
    </div>
  );
}

/* ---------- entrevista ---------- */

function Entrevista() {
  const [salvo, salvar] = useGuardado<PerfilRu>(CHAVES.ru, PERFIL_PADRAO);
  const [p, setP] = useState<PerfilRu>(salvo);
  const [passo, setPasso] = useState(0);
  const [outra, setOutra] = useState<string | null>(null);
  const mudar = (parte: Partial<PerfilRu>) => setP({...p, ...parte});
  const avancar = () => setPasso(passo + 1);
  const terminar = () => { salvar({...p, feito: true}); setPasso(4); };

  if (passo === 4) {
    const resumo = [p.objetivo === 'leve' ? 'Mais leve' : p.objetivo === 'massa' ? 'Mais massa' : p.objetivo === 'bem' ? 'Comer bem' : 'Praticidade',
      ...p.alergias.map((a) => `Sem ${a.toLowerCase()}`), p.refeicoes.map((r) => ROTULO_REFEICAO[r].toLowerCase()).join(' e ').replace(/^./, (c) => c.toUpperCase())].filter(Boolean);
    return (
      <div className="fluxo fluxo-fim">
        <div className="fluxo-fim-miolo">
          <Milton tamanho={96} humor="feliz" />
          <h1 className="fluxo-fim-titulo">Tudo certo!</h1>
          <div className="chips centro-flex">{resumo.map((r) => <Chip key={r} className="chip-resumo">{r}</Chip>)}</div>
        </div>
        <div className="fluxo-rodape"><Botao bloco onClick={() => irPara('ru', {substituir: true})}>Ver meu RU</Botao></div>
      </div>
    );
  }

  // No protótipo, os palpites do Figma (como se o Milton já conhecesse a pessoa); no site,
  // frases que não fingem saber nada dela.
  // Frases que não fingem saber nada da pessoa (antes, no protótipo, "você comentou de glúten,
  // já marquei" aparecia com nada marcado).
  const PALPITES = [
    'Deixei "mais leve" marcado. Troca se quiser.',
    'Marquei "de tudo". Confere?',
    'Se tiver alguma, eu tiro do seu prato e te aviso.',
    'Almoço e jantar costumam bater com os horários de aula.',
  ];
  const TITULOS = ['Qual seu objetivo?', 'Como você come?', 'Alguma alergia?', 'Quais refeições?'];
  const tile = (id: string, rotulo: string, icone: string, campo: 'objetivo' | 'dieta') => (
    <button key={id} type="button" role="radio" aria-checked={p[campo] === id} className={`tile-opcao ${p[campo] === id ? 'ativo' : ''}`} onClick={() => mudar({[campo]: id})}>
      <img src={urlIcone(`ru/${icone}`)} width={56} height={56} alt="" /><span>{rotulo}</span>
    </button>
  );

  return (
    <div className="fluxo">
      <div className="fluxo-topo">
        <BotaoRedondo icone="acoes/voltar" rotulo="Voltar" tamanho={40} onClick={() => (passo ? setPasso(passo - 1) : voltar('ru'))} />
        <Progresso total={4} atual={passo} />
        <span style={{width: 40}} />
      </div>
      <h1 className="t-h1 fluxo-titulo">{TITULOS[passo]}</h1>
      <div className="fluxo-intro"><div className="dica dica--legenda"><Milton tamanho={28} seguir={false} /><p>{PALPITES[passo]}</p></div></div>
      <div className="fluxo-corpo">
        {passo === 0 && <div className="grade-tiles" role="radiogroup" aria-label="Objetivo">
          {tile('leve', 'Mais leve', 'mais-leve', 'objetivo')}{tile('massa', 'Mais massa', 'mais-massa', 'objetivo')}
          {tile('bem', 'Comer bem', 'comer-bem', 'objetivo')}{tile('pratico', 'Praticidade', 'praticidade', 'objetivo')}
        </div>}
        {passo === 1 && <>
          <div className="grade-tiles" role="radiogroup" aria-label="Como você come">
            {tile('tudo', 'De tudo', 'de-tudo', 'dieta')}{tile('vegetariano', 'Vegetariano', 'vegetariano', 'dieta')}
            {tile('vegano', 'Vegano', 'vegano', 'dieta')}{tile('sem-carne', 'Sem carne', 'sem-carne', 'dieta')}
          </div>
          <div className="contador" role="group" aria-label="Porção">
            <button type="button" aria-label="Menos" disabled={p.porcao <= 0} onClick={() => mudar({porcao: p.porcao - 1})}>−</button>
            <span><small>Porção</small><strong aria-live="polite">{PORCOES[p.porcao]}</strong></span>
            <button type="button" aria-label="Mais" disabled={p.porcao >= 2} onClick={() => mudar({porcao: p.porcao + 1})}>+</button>
          </div>
        </>}
        {passo === 2 && <div className="chips chips-grandes">
          {[...new Set([...Object.keys(ALERGENO), ...p.alergias])].map((a) => <Chip key={a} className="chip-contorno" ativo={p.alergias.includes(a)}
            onClick={() => mudar({alergias: p.alergias.includes(a) ? p.alergias.filter((x) => x !== a) : [...p.alergias, a]})}>{a}</Chip>)}
          {outra === null
            ? <Chip className="chip-contorno" onClick={() => setOutra('')}>+ Outra</Chip>
            : <form className="chip-campo" onSubmit={(e) => { e.preventDefault(); const t = outra.trim(); if (t && !p.alergias.includes(t)) mudar({alergias: [...p.alergias, t]}); setOutra(null); }}>
                <input autoFocus value={outra} maxLength={30} placeholder="Qual?" aria-label="Outra alergia" onChange={(e) => setOutra(e.target.value)} onBlur={(e) => e.currentTarget.form?.requestSubmit()} />
              </form>}
        </div>}
        {passo === 3 && <div className="lista-opcoes">
          {([['desjejum', 'Café', 'cafe'], ['almoco', 'Almoço', 'almoco'], ['jantar', 'Jantar', 'jantar']] as const).map(([id, rotulo, icone]) => (
            <label key={id} className="refeicao-linha">
              <img src={urlIcone(`ru/${icone}`)} width={56} height={56} alt="" />
              <strong>{rotulo}</strong>
              <input type="checkbox" role="switch" checked={p.refeicoes.includes(id)}
                     onChange={(e) => mudar({refeicoes: e.target.checked ? [...p.refeicoes, id] : p.refeicoes.filter((x) => x !== id)})} />
            </label>
          ))}
        </div>}
      </div>
      <div className="fluxo-rodape">
        <Botao bloco onClick={passo === 3 ? terminar : avancar}>{passo === 3 ? 'Pronto' : 'Continuar'}</Botao>
        {passo === 2 && <Botao tipo="texto" onClick={() => { mudar({alergias: []}); avancar(); }}>Não tenho</Botao>}
      </div>
    </div>
  );
}

export function Ru({tela}: {tela: string}) {
  const [, sub, extra] = tela.split('/');
  if (sub === 'entrevista') return <Entrevista />;
  if (sub === 'cardapio') return <CardapioCompleto refeicao={extra || null} />;
  return <RuHoje />;
}

