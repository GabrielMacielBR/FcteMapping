/* Fluxograma do curso e oferta de turmas 2026.2 (Entrega 6 do Grupo 04, issue #134).
   Dados do RUmo, sem LLM: GET /grafo (currículos e grafo de pré-requisitos), POST /grafo/progresso
   (o que já libera) e GET /turmas (oferta pública do SIGAA). Tudo por /api/rumo (backend/rumo.py).
   O que a pessoa marca como cursado fica só neste aparelho; "Cursando" vem da grade (Perfil). Nada
   é presumido: sem marcação, nenhuma disciplina conta como aprovada. */
import {useEffect, useMemo, useState} from 'react';
import {Botao, BotaoRedondo, Etiqueta, Folha, Milton} from '../../ui/componentes.tsx';
import {Icone} from '../../ui/Icone.tsx';
import {CHAVES, ler, useGuardado} from '../armazem.ts';
import {irPara, voltar} from '../navegacao.ts';
import {lerGrade} from '../grade.ts';
import {perguntarAoMilton} from './MiltonTela.tsx';
import {useGuia} from '../../pets/usarGuia.ts';
import {ErroRumo, rumoGet, rumoPost, type CurriculoResumo, type GrafoCompleto, type NoGrafo, type Progresso, type TurmaOferta} from '../../shared/rumo.ts';

export const CHAVE_FLUXO = 'fcte-fluxo';
interface Guardado {curriculo_id: string; aprovadas: string[]}

type Filtro = 'todas' | 'liberadas' | 'cursando' | 'cursadas' | 'gargalos';
const FILTROS: {id: Filtro; rotulo: string}[] = [
  {id: 'todas', rotulo: 'Todas'}, {id: 'liberadas', rotulo: 'Liberadas'}, {id: 'cursando', rotulo: 'Cursando'},
  {id: 'cursadas', rotulo: 'Cursadas'}, {id: 'gargalos', rotulo: 'Gargalos'},
];
type Situacao = 'cursada' | 'cursando' | 'liberada' | 'incerta' | 'bloqueada';
const ROTULO: Record<Situacao, string> = {cursada: 'Cursada', cursando: 'Cursando', liberada: 'Liberada', incerta: 'Confirme no SIGAA', bloqueada: 'Falta pré-requisito'};
const TOM: Record<Situacao, 'sucesso' | 'acao' | 'alerta' | 'sutil'> = {cursada: 'sucesso', cursando: 'acao', liberada: 'acao', incerta: 'alerta', bloqueada: 'sutil'};

interface Aresta {origem: string; destino: string; relacao?: string; incerta?: boolean; alternativas?: string[]; evidencia?: string}

/** Escolhe o currículo: o guardado, senão o vigente do curso do Perfil, senão o primeiro. */
function curriculoInicial(lista: CurriculoResumo[], guardado: string): string {
  if (guardado && lista.some((c) => c.curriculo_id === guardado)) return guardado;
  const curso = ler<{nome: string} | null>(CHAVES.curso, null)?.nome;
  const doCurso = lista.filter((c) => c.curso === curso);
  return (doCurso.find((c) => c.vigencia.ativa) || doCurso[0] || lista.find((c) => c.vigencia.ativa) || lista[0])?.curriculo_id || '';
}

function useCurriculos() {
  const [estado, setEstado] = useState<{lista: CurriculoResumo[]; erro: string}>({lista: [], erro: ''});
  useEffect(() => {
    let vivo = true;
    rumoGet<{curriculos: CurriculoResumo[]}>('grafo')
      .then((d) => { if (vivo) setEstado({lista: d.curriculos || [], erro: ''}); })
      .catch((e: ErroRumo) => { if (vivo) setEstado({lista: [], erro: e.message}); });
    return () => { vivo = false; };
  }, []);
  return estado;
}

export function Fluxo() {
  const {lista, erro: erroLista} = useCurriculos();
  const [guardado, setSalvo] = useGuardado<Guardado | null>(CHAVE_FLUXO, null);
  // Depois de "Apagar tudo" a chave volta como null.
  const salvo: Guardado = {curriculo_id: guardado?.curriculo_id || '', aprovadas: Array.isArray(guardado?.aprovadas) ? guardado!.aprovadas : []};
  const curriculoId = lista.length ? curriculoInicial(lista, salvo.curriculo_id) : '';
  const [grafo, setGrafo] = useState<GrafoCompleto | null>(null);
  const [progresso, setProgresso] = useState<Progresso | null>(null);
  const [erro, setErro] = useState('');
  const [filtro, setFiltro] = useState<Filtro>('todas');
  const [aberta, setAberta] = useState<NoGrafo | null>(null);
  // "Cursando" vem da grade (comprovante ou digitada): só códigos, nada de nota.
  const cursando = useMemo(() => [...new Set((lerGrade() || []).map((a) => a.codigo).filter(Boolean) as string[])], []);

  useEffect(() => {
    if (!curriculoId) return;
    let vivo = true;
    setGrafo(null); setErro('');
    rumoGet<GrafoCompleto>('grafo', {curriculo_id: curriculoId})
      .then((g) => { if (vivo) setGrafo(g); })
      .catch((e: ErroRumo) => { if (vivo) setErro(e.message); });
    return () => { vivo = false; };
  }, [curriculoId]);

  useEffect(() => {
    if (!curriculoId) return;
    const controle = new AbortController();
    const t = setTimeout(() => {
      rumoPost<Progresso>('grafo/progresso', {curriculo_id: curriculoId, aprovadas: salvo.aprovadas, cursando}, controle.signal)
        .then(setProgresso).catch(() => { /* o grafo continua visível sem o progresso */ });
    }, 250);
    return () => { clearTimeout(t); controle.abort(); };
  }, [curriculoId, salvo.aprovadas, cursando]);

  const arestas = (grafo?.arestas || []) as unknown as Aresta[];
  const nomes = useMemo(() => new Map((grafo?.nos || []).map((n) => [n.codigo, n.nome])), [grafo]);
  const situacao = useMemo(() => {
    const s = new Map<string, Situacao>();
    const conj = (l?: NoGrafo[]) => new Set((l || []).map((n) => n.codigo));
    const aprov = conj(progresso?.aprovadas), curs = conj(progresso?.cursando);
    const lib = conj(progresso?.liberadas_confirmadas), inc = conj(progresso?.liberadas_incertas);
    const temPre = new Set(arestas.filter((a) => a.relacao !== 'co_requisito').map((a) => a.destino));
    for (const n of grafo?.nos || []) {
      s.set(n.codigo, aprov.has(n.codigo) ? 'cursada' : curs.has(n.codigo) ? 'cursando' : lib.has(n.codigo) || !temPre.has(n.codigo) ? 'liberada' : inc.has(n.codigo) ? 'incerta' : 'bloqueada');
    }
    return s;
  }, [grafo, progresso, arestas]);
  const gargalos = useMemo(() => new Set((grafo?.gargalos || []).map((g) => g.codigo)), [grafo]);

  const visiveis = (grafo?.nos || []).filter((n) => {
    const st = situacao.get(n.codigo);
    if (filtro === 'liberadas') return st === 'liberada' || st === 'incerta';
    if (filtro === 'cursando') return st === 'cursando';
    if (filtro === 'cursadas') return st === 'cursada';
    if (filtro === 'gargalos') return gargalos.has(n.codigo);
    return true;
  });
  const porSemestre = new Map<number, NoGrafo[]>();
  for (const n of visiveis) porSemestre.set(n.semestre ?? 0, [...(porSemestre.get(n.semestre ?? 0) || []), n]);
  const semestres = [...porSemestre.keys()].sort((a, b) => (a || 99) - (b || 99));

  const alternar = (codigo: string) => {
    const tem = salvo.aprovadas.includes(codigo);
    setSalvo({curriculo_id: curriculoId, aprovadas: tem ? salvo.aprovadas.filter((c) => c !== codigo) : [...salvo.aprovadas, codigo]});
  };
  const trocarCurriculo = (id: string) => setSalvo({curriculo_id: id, aprovadas: id === salvo.curriculo_id ? salvo.aprovadas : []});

  const r = progresso?.resumo;
  const falha = erroLista || erro;
  return (
    <div className="pagina fluxo-tela">
      <header className="topo">
        <BotaoRedondo icone="acoes/voltar" rotulo="Voltar" tamanho={40} onClick={() => voltar('perfil')} />
        <div className="topo-texto"><h1>Fluxograma</h1><p>{grafo ? grafo.curso : 'Pré-requisitos e turmas 2026.2'}</p></div>
      </header>

      {lista.length > 0 && (
        <label className="campo-rotulo">Currículo
          <select className="campo" value={curriculoId} onChange={(e) => trocarCurriculo(e.target.value)}>
            {lista.map((c) => <option key={c.curriculo_id} value={c.curriculo_id}>{`${c.curso} · ${c.vigencia.descricao}`}</option>)}
          </select>
        </label>
      )}

      {falha && (
        <div className="cartao cartao--grande sem-ia" role="alert">
          <header className="topo"><Milton tamanho={40} humor="erro" seguir={false} /><p className="t-pequeno forte">{`Não consegui abrir o fluxograma: ${falha}`}</p></header>
        </div>
      )}
      {!falha && !grafo && <p className="nota-sutil" role="status">Carregando o fluxograma…</p>}

      {grafo && (
        <>
          <section className="cartao cartao--grande progresso-disc" aria-label="Seu progresso">
            <div className="progresso-disc-linha">
              <small>{r ? `${r.concluidas} de ${r.total_disciplinas_matriz} disciplinas` : `${grafo.nos.length} disciplinas`}</small>
              <small className="destaque">{r ? `${Math.round(r.percentual_disciplinas)}%` : ''}</small>
            </div>
            <span className="barra barra--grossa"><i style={{width: `${r?.percentual_disciplinas || 0}%`}} /></span>
            <small className="t-legenda">{r ? `${r.creditos_concluidos} de ${r.creditos_matriz} créditos marcados · ${r.cursando} cursando agora` : ''}</small>
            {!salvo.aprovadas.length && <p className="t-legenda">Toque numa disciplina e marque “Já cursei”. Sem marcação eu não presumo nenhuma aprovação.</p>}
            {(progresso?.destrava_com_cursando?.length || 0) > 0 && (
              <p className="t-pequeno">{`Passando no que você cursa agora, destrava: ${progresso!.destrava_com_cursando.map((n) => n.nome).slice(0, 4).join(', ')}${progresso!.destrava_com_cursando.length > 4 ? '…' : ''}`}</p>
            )}
          </section>

          <div className="segmentado segmentado--pilula fluxo-filtros" role="tablist" aria-label="Filtrar disciplinas">
            {FILTROS.map((f) => <button key={f.id} type="button" role="tab" aria-selected={filtro === f.id} className={filtro === f.id ? 'ativo' : ''} onClick={() => setFiltro(f.id)}>{f.rotulo}</button>)}
          </div>

          {!visiveis.length && <p className="nota-sutil">Nenhuma disciplina neste filtro.</p>}
          {semestres.map((s) => (
            <section key={s} className="dia-grade">
              <h2 className="rotulo-secao">{s ? `${s}º semestre` : 'Sem semestre fixo'}</h2>
              <ul className="lista-aulas">
                {porSemestre.get(s)!.map((n) => {
                  const st = situacao.get(n.codigo) || 'bloqueada';
                  return (
                    <li key={n.codigo}>
                      <button type="button" className={`aula-linha aula-linha--botao fluxo-disc fluxo-${st}`} onClick={() => setAberta(n)}>
                        <span className="hora-badge">{n.codigo}</span>
                        <span className="linha-texto"><strong>{n.nome}</strong><small>{`${n.creditos} créditos${gargalos.has(n.codigo) ? ' · gargalo' : ''}`}</small></span>
                        <Etiqueta tom={TOM[st]}>{ROTULO[st]}</Etiqueta>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
          {grafo.fonte && (
            <p className="fonte">{'Fonte: '}<a href={grafo.fonte.url} target="_blank" rel="noopener noreferrer">{grafo.fonte.titulo}</a>{` · ${grafo.fonte.orgao}. Confira sempre no SIGAA antes da matrícula.`}</p>
          )}
          <p className="nota-sutil">O que você marca fica só neste celular. Dá pra apagar no Perfil.</p>
        </>
      )}

      <Folha aberta={Boolean(aberta)} aoFechar={() => setAberta(null)} rotulo={aberta?.nome || 'Disciplina'}>
        {aberta && <DetalheDisciplina no={aberta} situacao={situacao.get(aberta.codigo) || 'bloqueada'} arestas={arestas} nomes={nomes}
          cursei={salvo.aprovadas.includes(aberta.codigo)} aoAlternar={() => alternar(aberta.codigo)} />}
      </Folha>
    </div>
  );
}

function DetalheDisciplina({no, situacao, arestas, nomes, cursei, aoAlternar}: {
  no: NoGrafo; situacao: Situacao; arestas: Aresta[]; nomes: Map<string, string>; cursei: boolean; aoAlternar: () => void;
}) {
  const guia = useGuia();
  const [turmas, setTurmas] = useState<{lista: TurmaOferta[]; periodo: string; erro: string; carregando: boolean}>({lista: [], periodo: '', erro: '', carregando: true});
  useEffect(() => {
    let vivo = true;
    setTurmas({lista: [], periodo: '', erro: '', carregando: true});
    rumoGet<{turmas: TurmaOferta[]; ano_periodo: string}>('turmas', {codigo: no.codigo})
      .then((d) => { if (vivo) setTurmas({lista: d.turmas || [], periodo: d.ano_periodo, erro: '', carregando: false}); })
      .catch((e: ErroRumo) => { if (vivo) setTurmas({lista: [], periodo: '', erro: e.message, carregando: false}); });
    return () => { vivo = false; };
  }, [no.codigo]);
  const pre = arestas.filter((a) => a.destino === no.codigo);
  const abre = arestas.filter((a) => a.origem === no.codigo);
  const nome = (c: string) => nomes.get(c) || c;
  return (
    <div className="fluxo-detalhe">
      <small className="t-rotulo">{`${no.codigo} · ${no.creditos} créditos${no.semestre ? ` · ${no.semestre}º semestre` : ''}`}</small>
      <h2 className="t-h1">{no.nome}</h2>
      <Etiqueta tom={TOM[situacao]}>{ROTULO[situacao]}</Etiqueta>
      <Botao bloco tipo={cursei ? 'secundario' : 'primario'} onClick={aoAlternar}>{cursei ? 'Desmarcar “já cursei”' : 'Já cursei'}</Botao>

      <h3 className="rotulo-secao">Pré-requisitos</h3>
      {pre.length ? (
        <ul className="lista-simples">
          {pre.map((a, i) => (
            <li key={i} className={`linha ${a.incerta ? 'fluxo-incerta' : ''}`}>
              <span className="linha-texto">
                <strong>{`${nome(a.origem)}${a.alternativas?.length ? ` OU ${a.alternativas.map(nome).join(' OU ')}` : ''}`}</strong>
                <small>{[a.relacao === 'co_requisito' ? 'Co-requisito' : '', a.incerta ? 'Ligação incerta: confirme no SIGAA' : ''].filter(Boolean).join(' · ') || a.origem}</small>
              </span>
            </li>
          ))}
        </ul>
      ) : <p className="t-pequeno">Nenhum pré-requisito no fluxograma oficial.</p>}

      <h3 className="rotulo-secao">Destrava</h3>
      {abre.length ? <p className="t-pequeno">{abre.map((a) => nome(a.destino)).join(' · ')}</p> : <p className="t-pequeno">Nenhuma disciplina depende desta.</p>}

      <h3 className="rotulo-secao">{`Turmas ${turmas.periodo || '2026.2'}`}</h3>
      {turmas.carregando && <p className="t-legenda" role="status">Procurando turmas…</p>}
      {turmas.erro && <p className="t-legenda">{turmas.erro}</p>}
      {!turmas.carregando && !turmas.erro && !turmas.lista.length && <p className="t-pequeno">Sem turma ofertada neste semestre na consulta pública do SIGAA.</p>}
      {turmas.lista.length > 0 && (
        <ul className="lista-simples">
          {turmas.lista.map((t) => (
            <li key={t.turma} className="linha">
              <Icone nome="sistema/grade" tamanho={28} />
              <span className="linha-texto">
                <strong>{`Turma ${t.turma}`}</strong>
                <small>{[t.aulas.map((a) => `${a.dia.slice(0, 3)} ${a.inicio || ''}–${a.fim || ''}`).join(', '), t.local || t.salas.join(', ')].filter(Boolean).join(' · ')}</small>
              </span>
            </li>
          ))}
        </ul>
      )}
      <Botao tipo="texto" onClick={() => { irPara(''); perguntarAoMilton(`Quais os pré-requisitos de ${no.nome} (${no.codigo})?`); }}>{`Perguntar ${guia.ao}`}</Botao>
    </div>
  );
}
