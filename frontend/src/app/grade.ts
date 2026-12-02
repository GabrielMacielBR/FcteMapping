/* A grade da pessoa (02 · Grade): digitada no app ou lida do comprovante do SIGAA (print ou PDF,
   pelo RAG do Grupo 09). Fica no aparelho e, com conta, na tabela `grades` (app/conta.ts). Serve
   para a próxima aula no mapa, a rota antes da aula e o pedido de avaliação depois dela. */
import {ler, gravar} from './armazem.ts';
import {carregarSalas, type SalaIndice} from '../shared/salas.ts';

export interface AulaGrade {
  id: string;
  nome: string;          // "Estruturas de Dados"
  dias: number[];        // 1 = segunda ... 6 = sábado
  inicio: string;        // "10:00"
  fim: string;           // "11:50"
  predio: string;        // id do prédio ("uac"), vazio se não achou
  sala: string;          // código da sala na planta ("T-007"), vazio se não achou
  local: string;         // como aparece: "UAC · I1"
  codigo?: string;       // código do componente ("FGA0083") quando veio do comprovante
  turma?: string;        // "Turma 01"
}

export const CHAVE_GRADE = 'fcte-grade';
export const CHAVE_SEMESTRE_GRADE = 'fcte-grade-semestre';   // "2025.1", do último comprovante lido
export const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
export const DIAS_LONGOS = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];

export const lerGrade = (): AulaGrade[] => ler<AulaGrade[]>(CHAVE_GRADE, []);
export const gravarGrade = (g: AulaGrade[]) => gravar(CHAVE_GRADE, g);

const minutos = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return (h || 0) * 60 + (m || 0); };
const agoraEmMin = (d: Date) => d.getHours() * 60 + d.getMinutes();

export interface Ocorrencia {aula: AulaGrade; dia: number; inicioMin: number; fimMin: number; faltaMin: number; hoje: boolean}

/** Próxima aula a partir de agora (hoje ou nos próximos 7 dias). Aula em andamento conta (falta 0). */
export function proximaAula(grade = lerGrade(), agora = new Date()): Ocorrencia | null {
  const hoje = agora.getDay(), m = agoraEmMin(agora);
  let melhor: Ocorrencia | null = null;
  for (let k = 0; k < 7; k++) {
    const dia = (hoje + k) % 7;
    for (const aula of grade) {
      if (!aula.dias.includes(dia)) continue;
      const ini = minutos(aula.inicio), fim = minutos(aula.fim || aula.inicio) || ini + 110;
      if (k === 0 && fim <= m) continue;
      const falta = k * 1440 + ini - m;
      if (!melhor || falta < melhor.faltaMin) melhor = {aula, dia, inicioMin: ini, fimMin: fim, faltaMin: Math.max(0, falta), hoje: k === 0};
    }
    if (melhor) break;
  }
  return melhor;
}

/** Aula que acabou há pouco (até `janela` minutos), para o "Como tava a sala?". */
export function aulaQueAcabou(grade = lerGrade(), agora = new Date(), janela = 45): AulaGrade | null {
  const dia = agora.getDay(), m = agoraEmMin(agora);
  return grade.find((a) => a.dias.includes(dia) && a.sala && m - minutos(a.fim) >= 0 && m - minutos(a.fim) <= janela) || null;
}

export function textoFalta(min: number): string {
  if (min <= 0) return 'agora';
  if (min < 60) return `em ${min} min`;
  const h = Math.floor(min / 60), r = min % 60;
  if (min < 1440) return r ? `em ${h}h${String(r).padStart(2, '0')}` : `em ${h}h`;
  return `em ${Math.round(min / 1440)} ${Math.round(min / 1440) === 1 ? 'dia' : 'dias'}`;
}

export const horaDe = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`;

/* ---------- comprovante do SIGAA (POST /api/grade/importar) ---------- */

type Dia = 'seg' | 'ter' | 'qua' | 'qui' | 'sex' | 'sab';
interface TurmaImportada {
  codigoComponente: string; nomeComponente?: string | null; turma?: string | null;
  encontros: {dia: Dia; inicio: string; fim: string}[];
  localTextoOriginal?: string | null;
  locaisDeclarados: {textoOriginal: string; situacao?: string; codigo?: string | null}[];
  localizacoes: {textoOriginal: string; predio: string; andar?: string | null; ambienteId?: string | null; precisao: 'ambiente' | 'predio'}[];
  pendencias: {codigo: string; mensagem: string}[];
}
export interface GradeImportada {semestre?: string | null; origem: string; turmas: TurmaImportada[]; pendencias: {codigo: string; mensagem: string}[]; reserva?: boolean}

const NUM_DIA: Record<Dia, number> = {seg: 1, ter: 2, qua: 3, qui: 4, sex: 5, sab: 6};
const normal = (t: string) => (t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** Manda o arquivo ao backend do Coleta, que repassa ao RAG. O arquivo não fica guardado em lugar nenhum. */
export async function lerComprovante(arquivo: File, sinal?: AbortSignal): Promise<GradeImportada> {
  const corpo = new FormData();
  corpo.append('arquivo', arquivo);
  let r: Response;
  try {
    r = await fetch('/api/grade/importar', {method: 'POST', body: corpo, credentials: 'same-origin', signal: sinal});
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new Error('Sem conexão com o servidor. Tente de novo.');
  }
  const dados = await r.json().catch(() => null) as {grade?: GradeImportada; detail?: unknown} | null;
  if (!r.ok || !dados?.grade) throw new Error(typeof dados?.detail === 'string' ? dados.detail : 'Não consegui ler o comprovante agora.');
  return dados.grade;
}

/** Turmas do comprovante viram aulas: encontros com o mesmo horário juntam os dias; a sala vem
    da localização que o RAG achou no mapa (ambienteId = código da sala na planta). */
export async function aulasDoComprovante(g: GradeImportada): Promise<AulaGrade[]> {
  const salas = await carregarSalas().catch(() => [] as SalaIndice[]);
  const aulas: AulaGrade[] = [];
  for (const t of g.turmas) {
    const loc = t.localizacoes.find((l) => l.precisao === 'ambiente' && l.ambienteId) || t.localizacoes[0];
    let sala: SalaIndice | undefined;
    if (loc?.ambienteId) {
      const candidatas = salas.filter((s) => s.codigo === loc.ambienteId);
      sala = candidatas.find((s) => normal(s.predioNome) === normal(loc.predio) || normal(s.predio) === normal(loc.predio)) || (candidatas.length === 1 ? candidatas[0] : undefined);
    }
    const predio = sala?.predio || (loc ? salas.find((s) => normal(s.predioNome) === normal(loc.predio))?.predio || '' : '');
    const declarado = t.locaisDeclarados[0]?.textoOriginal || t.localTextoOriginal || '';
    const local = sala ? `${sala.predioNome} · ${sala.nome}` : loc ? `${loc.predio} · ${loc.textoOriginal}` : declarado.replace(/^FCTE\s*-\s*/i, '');
    const horarios = new Map<string, number[]>();
    for (const e of t.encontros) {
      const k = `${e.inicio}-${e.fim}`;
      horarios.set(k, [...(horarios.get(k) || []), NUM_DIA[e.dia]]);
    }
    for (const [k, dias] of horarios) {
      const [inicio, fim] = k.split('-');
      aulas.push({
        id: `${t.codigoComponente}-${k}`.toLowerCase().replace(/[^a-z0-9-]/g, ''),
        nome: (t.nomeComponente || t.codigoComponente).slice(0, 80), dias: [...new Set(dias)].sort(), inicio, fim,
        predio, sala: sala?.codigo || '', local: local.slice(0, 80), codigo: t.codigoComponente, turma: t.turma || undefined,
      });
    }
  }
  return aulas;
}

/** Turmas sem horário no comprovante (ex.: "a definir"): ficam de fora da semana, mas a pessoa é avisada. */
export const turmasSemHorario = (g: GradeImportada) => g.turmas.filter((t) => !t.encontros.length).map((t) => t.nomeComponente || t.codigoComponente);

/** Nova leitura troca as aulas que vieram de comprovante e mantém as digitadas à mão. */
export const juntarGrade = (atual: AulaGrade[], importadas: AulaGrade[]) => [...atual.filter((a) => !a.codigo), ...importadas];
