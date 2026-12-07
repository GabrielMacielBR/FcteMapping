/* 02 · Grade (Figma 38:998): Qual seu curso? · Como trago sua grade? · Sua semana.
   A grade é digitada ou lida do comprovante do SIGAA (print ou PDF): o backend do Coleta repassa
   o arquivo ao RAG do Grupo 09, que devolve as turmas em JSON (app/grade.ts). O arquivo não fica
   guardado; a grade fica no aparelho e, com conta, na tabela `grades`. */
import {useEffect, useRef, useState} from 'react';
import {Botao, BotaoRedondo, Chip, Contador, Folha, Milton, Opcao, Progresso} from '../../ui/componentes.tsx';
import {Icone} from '../../ui/Icone.tsx';
import {CURSOS} from '../dados.ts';
import {irDepoisDaIntro, irPara, voltar} from '../navegacao.ts';
import {CHAVES, gravar, useGuardado} from '../armazem.ts';
import {CHAVE_GRADE, CHAVE_SEMESTRE_GRADE, DIAS, aulasDoComprovante, juntarGrade, lerComprovante, lerGrade, gravarGrade, turmasSemHorario, type AulaGrade} from '../grade.ts';
import {procurarSalas, type SalaIndice} from '../../shared/salas.ts';
import {rumoPost} from '../../shared/rumo.ts';
import {turmasDoPerfil} from '../proativo.ts';

/* Alertas da semana pelo RUmo (Grupo 04, #64, POST /minha-semana): feriado e recesso do calendário
   oficial, intervalo apertado entre aulas e janela para o RU. Vai só código e turma de cada
   disciplina; o RUmo não guarda nada nem manda a um LLM. */
interface InsightSemana {tipo: string; severidade?: string; mensagem?: string; dados?: {mensagem?: string}}
interface DiaSemana {dia: string; data_br: string; tem_aula: boolean; dia_sem_aula: boolean; mensagem_dia_sem_aula: string | null; insights: InsightSemana[];
  calendario?: {feriado?: {nome?: string} | null; status?: string}}
const NUM_DIA_RUMO: Record<string, number> = {'segunda-feira': 1, 'terça-feira': 2, 'quarta-feira': 3, 'quinta-feira': 4, 'sexta-feira': 5, 'sábado': 6};

function useAlertasSemana(grade: AulaGrade[]): {porDia: Map<number, {data: string; textos: string[]}>; fonte: string} {
  const [res, setRes] = useState<{porDia: Map<number, {data: string; textos: string[]}>; fonte: string}>({porDia: new Map(), fonte: ''});
  const chave = grade.map((a) => `${a.codigo}:${a.turma}`).sort().join('|');
  useEffect(() => {
    const turmas = turmasDoPerfil();
    if (!turmas.length) { setRes({porDia: new Map(), fonte: ''}); return; }
    const controle = new AbortController();
    rumoPost<{dias: DiaSemana[]; fonte_ru?: {titulo?: string}}>('minha-semana', {perfil: {turmas}, data: new Date().toLocaleDateString('sv-SE', {timeZone: 'America/Sao_Paulo'})}, controle.signal)
      .then((d) => {
        const porDia = new Map<number, {data: string; textos: string[]}>();
        for (const dia of d.dias || []) {
          const n = NUM_DIA_RUMO[dia.dia];
          if (!n) continue;
          const textos = (dia.insights || []).map((i) => i.mensagem || i.dados?.mensagem || '').filter(Boolean).map((t) => t.replace(/\s*\[\d+\]/g, ''));
          if (dia.dia_sem_aula && dia.mensagem_dia_sem_aula && grade.some((a) => a.dias.includes(n))) textos.unshift(dia.mensagem_dia_sem_aula);
          if (textos.length) porDia.set(n, {data: dia.data_br, textos: [...new Set(textos)]});
        }
        setRes({porDia, fonte: d.fonte_ru?.titulo || ''});
      })
      .catch(() => { /* sem RUmo, a semana continua sem os alertas */ });
    return () => controle.abort();
  }, [chave]);   // eslint-disable-line react-hooks/exhaustive-deps
  return res;
}


function Passo({passo, titulo, subtitulo, children, rodape}: {passo: number; titulo: string; subtitulo?: React.ReactNode; children: React.ReactNode; rodape: React.ReactNode}) {
  return (
    <div className="fluxo">
      <div className="fluxo-topo">
        <BotaoRedondo icone="acoes/voltar" rotulo="Voltar" tamanho={40} onClick={() => voltar('perfil')} />
        <Progresso total={3} atual={passo} />
        <span style={{width: 40}} />
      </div>
      <h1 className="t-h1 fluxo-titulo">{titulo}</h1>
      {subtitulo && <div className="fluxo-intro">{typeof subtitulo === 'string' ? <p className="t-pequeno">{subtitulo}</p> : subtitulo}</div>}
      <div className="fluxo-corpo">{children}</div>
      <div className="fluxo-rodape">{rodape}</div>
    </div>
  );
}

function Curso() {
  const [curso, setCurso] = useGuardado<{nome: string; semestre: number} | null>(CHAVES.curso, null);
  const atual = curso || {nome: '', semestre: 1};
  return (
    <Passo passo={0} titulo="Qual seu curso?" subtitulo="Pra eu achar suas salas e os eventos do seu curso."
      rodape={<><Botao bloco disabled={!atual.nome} onClick={() => irPara('grade/como')}>Continuar</Botao><Botao tipo="texto" onClick={() => irPara('grade/como')}>Pular</Botao></>}>
      <div className="lista-opcoes" role="radiogroup" aria-label="Curso">
        {CURSOS.map((c) => (
          <button key={c} type="button" role="radio" aria-checked={atual.nome === c} className={`opcao opcao--simples ${atual.nome === c ? 'opcao--ativa' : ''}`}
                  onClick={() => setCurso({...atual, nome: c})}>
            <span className="opcao-texto"><strong>{c}</strong></span>
          </button>
        ))}
      </div>
      <Contador rotulo="Semestre" valor={atual.semestre} min={1} max={12} sufixo="º" aoMudar={(v) => setCurso({...atual, semestre: v})} />
    </Passo>
  );
}

// Avisos da última leitura do comprovante, mostrados em "Sua semana".
let avisosDaLeitura: string[] = [];

/** Fotos que não são PNG/JPEG (HEIC do iPhone, WebP) viram JPEG no próprio navegador. */
async function emJpegSePreciso(f: File): Promise<File> {
  if (f.type === 'application/pdf' || f.type === 'image/png' || f.type === 'image/jpeg') return f;
  if (!f.type.startsWith('image/')) return f;
  try {
    const img = await createImageBitmap(f);
    const escala = Math.min(1, 3000 / Math.max(img.width, img.height));
    const tela = document.createElement('canvas');
    tela.width = Math.round(img.width * escala); tela.height = Math.round(img.height * escala);
    tela.getContext('2d')!.drawImage(img, 0, 0, tela.width, tela.height);
    const blob = await new Promise<Blob | null>((ok) => tela.toBlob(ok, 'image/jpeg', .92));
    return blob ? new File([blob], 'grade.jpg', {type: 'image/jpeg'}) : f;
  } catch { return f; }
}

function ComoTrazer() {
  const [modo, setModo] = useState<'digitar' | 'foto' | 'doc'>('digitar');
  const [lendo, setLendo] = useState(false);
  const [erro, setErro] = useState('');
  const entrada = useRef<HTMLInputElement>(null);
  const cancelar = useRef<AbortController | null>(null);
  useEffect(() => () => cancelar.current?.abort(), []);

  async function enviar(arquivo: File | undefined) {
    if (!arquivo) return;
    setErro('');
    if (arquivo.size > 8 * 1024 * 1024) { setErro('O arquivo passa de 8 MB. Mande um print ou o PDF do SIGAA.'); return; }
    setLendo(true);
    cancelar.current = new AbortController();
    try {
      const grade = await lerComprovante(await emJpegSePreciso(arquivo), cancelar.current.signal);
      const aulas = await aulasDoComprovante(grade);
      if (!aulas.length) { setErro('Não achei nenhuma aula com horário nesse arquivo. Confira se é o comprovante de matrícula ou digite a grade.'); return; }
      if (grade.semestre) gravar(CHAVE_SEMESTRE_GRADE, grade.semestre);
      gravarGrade(juntarGrade(lerGrade(), aulas));
      const semHora = turmasSemHorario(grade);
      const semSala = aulas.filter((a) => !a.sala).map((a) => a.nome);
      avisosDaLeitura = [
        `Li ${aulas.length === 1 ? '1 aula' : `${aulas.length} aulas`} do comprovante${grade.semestre ? ` de ${grade.semestre}` : ''}. Confira os horários e as salas.`,
        ...(semHora.length ? [`Sem horário no comprovante: ${semHora.join(', ')}.`] : []),
        ...(semSala.length ? [`Não achei no mapa a sala de ${[...new Set(semSala)].join(', ')}. Toque na aula para escolher.`] : []),
      ];
      irPara('grade/semana');
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setErro((e as Error).message);
    } finally {
      setLendo(false);
      if (entrada.current) entrada.current.value = '';
    }
  }

  const continuar = () => {
    if (modo === 'digitar') { avisosDaLeitura = []; irPara('grade/semana'); return; }
    entrada.current?.click();
  };
  return (
    <Passo passo={1} titulo="Como trago sua grade?" subtitulo="Com ela eu aviso da próxima aula e já deixo a rota pronta."
           rodape={<><Botao bloco disabled={lendo} onClick={continuar}>{lendo ? 'Lendo o comprovante…' : modo === 'digitar' ? 'Continuar' : modo === 'foto' ? 'Escolher imagem' : 'Escolher PDF'}</Botao>
             <Botao tipo="texto" onClick={() => { cancelar.current?.abort(); irDepoisDaIntro(); }}>Agora não</Botao></>}>
      {/* LGPD: o que acontece com o arquivo aparece antes de escolher, não depois (#132). */}
      {modo !== 'digitar' && <p className="nota-sutil aviso-privacidade" role="note"><strong>Antes de escolher o arquivo: </strong>prefira o comprovante de matrícula, não o histórico. Ele é lido e descartado na hora, sem ficar guardado no servidor. Fico só com disciplina, turma, horário e sala; nome, matrícula, CPF e notas são ignorados.</p>}
      <div className="lista-opcoes">
        <Opcao figura="grade/digitar" titulo="Digitar disciplinas" texto="Nome, dias, horário e sala. Eu acho a sala no mapa." ativo={modo === 'digitar'} onClick={() => setModo('digitar')} />
        <Opcao figura="grade/foto" titulo="Foto ou print" texto="Print do comprovante de matrícula do SIGAA." ativo={modo === 'foto'} onClick={() => setModo('foto')} />
        <Opcao figura="grade/documento" titulo="Enviar documento" texto="Comprovante de matrícula em PDF, baixado do SIGAA." ativo={modo === 'doc'} onClick={() => setModo('doc')} />
      </div>
      <input ref={entrada} type="file" hidden accept={modo === 'doc' ? 'application/pdf,.pdf' : 'image/*'}
             onChange={(e) => { void enviar(e.target.files?.[0]); }} />
      {lendo && <p className="nota-sutil" role="status">Lendo as tabelas do comprovante. Pode levar até um minuto.</p>}
      {erro && <p className="t-legenda erro-envio" role="alert">{erro}</p>}
      {modo === 'digitar' && <p className="nota-sutil">A grade fica neste celular e, se você entrar com a conta, na sua conta. Dá pra ver e apagar no Perfil.</p>}
    </Passo>
  );
}

const novaAula = (): AulaGrade => ({id: Math.random().toString(36).slice(2, 9), nome: '', dias: [], inicio: '08:00', fim: '09:50', predio: '', sala: '', local: ''});

/** Folha de editar uma aula: nome, dias, horário e a sala (procurada nas plantas). */
function EditarAula({aula, aoSalvar, aoApagar, aoFechar}: {aula: AulaGrade; aoSalvar: (a: AulaGrade) => void; aoApagar?: () => void; aoFechar: () => void}) {
  const [a, setA] = useState(aula);
  const [busca, setBusca] = useState(aula.local);
  const [achadas, setAchadas] = useState<SalaIndice[]>([]);
  useEffect(() => {
    let vivo = true;
    if (!busca.trim() || busca === a.local) { setAchadas([]); return; }
    void procurarSalas(busca, 6).then((r) => { if (vivo) setAchadas(r); });
    return () => { vivo = false; };
  }, [busca, a.local]);
  const pronta = a.nome.trim() && a.dias.length && a.inicio;
  return (
    <Folha aberta aoFechar={aoFechar} rotulo="Aula">
      <h2 className="t-h1">{aula.nome ? 'Editar aula' : 'Nova aula'}</h2>
      <label className="campo-rotulo">Disciplina
        <input className="campo" value={a.nome} placeholder="Ex.: Estruturas de Dados" maxLength={80} autoFocus onChange={(e) => setA({...a, nome: e.target.value})} />
      </label>
      <div className="campo-rotulo" role="group" aria-label="Dias">Dias
        <div className="chips">{[1, 2, 3, 4, 5, 6].map((d) => (
          <Chip key={d} className="chip-contorno" ativo={a.dias.includes(d)} onClick={() => setA({...a, dias: a.dias.includes(d) ? a.dias.filter((x) => x !== d) : [...a.dias, d].sort()})}>{DIAS[d]}</Chip>
        ))}</div>
      </div>
      <div className="campos-dupla">
        <label className="campo-rotulo">Começa<input className="campo" type="time" value={a.inicio} onChange={(e) => setA({...a, inicio: e.target.value})} /></label>
        <label className="campo-rotulo">Termina<input className="campo" type="time" value={a.fim} onChange={(e) => setA({...a, fim: e.target.value})} /></label>
      </div>
      <label className="campo-rotulo">Sala
        <input className="campo" value={busca} placeholder="Ex.: I1, sala 12, LAB 3" onChange={(e) => { setBusca(e.target.value); setA({...a, local: e.target.value, predio: '', sala: ''}); }} />
      </label>
      {achadas.length > 0 && (
        <ul className="sugestoes-sala" role="listbox" aria-label="Salas encontradas">
          {achadas.map((s) => (
            <li key={s.predio + s.codigo}><button type="button" role="option" aria-selected={a.sala === s.codigo && a.predio === s.predio}
              onClick={() => { const local = `${s.predioNome} · ${s.nome}`; setA({...a, predio: s.predio, sala: s.codigo, local}); setBusca(local); setAchadas([]); }}>
              <strong>{s.nome}</strong><small>{s.predioNome} · {s.andar}</small></button></li>
          ))}
        </ul>
      )}
      {a.local && !a.sala && <p className="t-legenda">Não achei no mapa ainda. Fica com o nome que você escreveu.</p>}
      <Botao bloco disabled={!pronta} onClick={() => aoSalvar(a)}>Salvar</Botao>
      {aoApagar && <Botao tipo="texto" onClick={aoApagar}>Apagar esta aula</Botao>}
    </Folha>
  );
}

function Semana() {
  const [gradeBruta, setGrade] = useGuardado<AulaGrade[]>(CHAVE_GRADE, []);
  const grade = gradeBruta || [];
  const alertas = useAlertasSemana(grade);
  const [editando, setEditando] = useState<AulaGrade | null>(null);
  const salvar = (a: AulaGrade) => { setGrade(grade.some((x) => x.id === a.id) ? grade.map((x) => (x.id === a.id ? a : x)) : [...grade, a]); setEditando(null); };
  const porDia = [1, 2, 3, 4, 5, 6].map((d) => ({d, aulas: grade.filter((a) => a.dias.includes(d)).sort((x, y) => x.inicio.localeCompare(y.inicio))})).filter((x) => x.aulas.length);
  return (
    <Passo passo={2} titulo="Sua semana" subtitulo={grade.length ? 'Toque numa aula para corrigir.' : 'Adicione as disciplinas do semestre. Leva um minuto.'}
      rodape={<Botao bloco onClick={irDepoisDaIntro}>{grade.length ? 'Pronto' : 'Fazer depois'}</Botao>}>
      {avisosDaLeitura.map((t) => <p key={t} className="nota-sutil">{t}</p>)}
      {porDia.map(({d, aulas}) => (
        <section key={d} className="dia-grade">
          <h2 className="rotulo-secao">{DIAS[d]}</h2>
          {alertas.porDia.get(d)?.textos.map((t) => <p key={t} className="nota-sutil alerta-semana">{t}</p>)}
          <ul className="lista-aulas">
            {aulas.map((a) => (
              <li key={a.id + d}>
                <button type="button" className="aula-linha aula-linha--botao" onClick={() => setEditando(a)}>
                  <span className="hora-badge">{a.inicio}</span>
                  <span className="linha-texto"><strong>{a.nome}</strong><small>{a.local || 'Sala não informada'}</small></span>
                  <Icone nome="acoes/editar" tamanho={18} className="item-seta" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <Botao tipo="secundario" bloco icone="acoes/aproximar" onClick={() => setEditando(novaAula())}>Adicionar aula</Botao>
      {alertas.porDia.size > 0 && <p className="fonte">{`Alertas do RUmo (Grupo 04) com o calendário 2026.2 e os horários do RU${alertas.fonte ? ` · ${alertas.fonte}` : ''}.`}</p>}
      {grade.length > 0 && <div className="nota-milton"><Milton tamanho={36} seguir={false} petAntes="bia" /><p>Mostro a próxima aula no mapa, com a rota pronta.</p></div>}
      {editando && <EditarAula aula={editando} aoFechar={() => setEditando(null)} aoSalvar={salvar}
        aoApagar={grade.some((x) => x.id === editando.id) ? () => { setGrade(grade.filter((x) => x.id !== editando.id)); setEditando(null); } : undefined} />}
    </Passo>
  );
}

export function Grade({tela}: {tela: string}) {
  if (tela === 'grade/como') return <ComoTrazer />;
  if (tela === 'grade/semana' || tela === 'grade/confere') return <Semana />;
  return <Curso />;
}
