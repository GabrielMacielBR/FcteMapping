/* Eventos de extensão com inscrição aberta no campus Gama, lidos do SIGAA pelo backend
   (GET /api/eventos/sigaa, backend/eventos_sigaa.py). Viram EventoPublico para entrar na mesma
   lista dos eventos publicados pelos alunos, com os campos a mais do SIGAA. */
import type {EventoPublico} from './conta.ts';

interface EventoSigaa {
  id: string; titulo: string; inicio: string | null; fim: string | null; hora_inicio: string | null; hora_fim: string | null;
  turno: string | null; local: string | null; predio: string | null; tipo: string | null; area: string | null;
  carga_horaria: number | null; resumo: string | null; inscricao_fim: string | null; vagas: number | null; vagas_restantes: number | null;
  url: string; url_inscricao: string;
}

export interface ExtraSigaa {
  fonte: 'sigaa'; url: string; url_inscricao: string; inscricao_fim: string | null; vagas_restantes: number | null; vagas: number | null;
  tipo: string | null; area: string | null; carga_horaria: number | null; resumo: string | null; turno: string | null;
  /** "Em cartaz até 08/12" quando o evento dura semanas (ex.: temporada de cinema) */
  periodo: string | null;
  /** o SIGAA não deu horário: mostra só o dia (ou o turno), nunca uma hora inventada */
  semHora: boolean;
}
export type EventoComSigaa = EventoPublico & {sigaa?: ExtraSigaa};

const TEMA: [RegExp, string][] = [[/tecnolog/i, 'Tecnologia'], [/cultur/i, 'Cultura'], [/educa/i, 'Monitoria'], [/esport|sa[uú]de/i, 'Esporte'], [/trabalho|empreend/i, 'Empreender']];
const ddmm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const hoje = () => new Date().toLocaleDateString('sv-SE', {timeZone: 'America/Sao_Paulo'});

function paraEvento(e: EventoSigaa): EventoComSigaa | null {
  if (!e.inicio) return null;
  // Evento longo já em andamento (temporada): aparece como de hoje, com "em cartaz até".
  const longo = e.fim && e.fim !== e.inicio && e.inicio < hoje();
  const dia = longo ? hoje() : e.inicio;
  const inicio = `${dia}T${e.hora_inicio || '08:00'}:00-03:00`;
  const fim = e.hora_fim ? `${longo ? dia : e.fim || dia}T${e.hora_fim}:00-03:00` : null;
  const local = e.local ? (e.predio && !e.local.includes(e.predio) ? `${e.predio} · ${e.local}` : e.local) : 'Campus Gama';
  return {
    id: e.id, titulo: e.titulo, inicio, fim, local, inscricao_url: e.url_inscricao, cartaz: null,
    temas: TEMA.filter(([r]) => r.test(e.area || '')).map(([, t]) => t),
    sigaa: {fonte: 'sigaa', url: e.url, url_inscricao: e.url_inscricao, inscricao_fim: e.inscricao_fim, vagas: e.vagas, vagas_restantes: e.vagas_restantes,
      tipo: e.tipo, area: e.area, carga_horaria: e.carga_horaria, resumo: e.resumo, turno: e.turno,
      periodo: longo && e.fim ? `Em cartaz até ${ddmm(e.fim)}` : null, semHora: !e.hora_inicio},
  };
}

export async function eventosDoSigaa(): Promise<EventoComSigaa[]> {
  const r = await fetch('/api/eventos/sigaa', {credentials: 'same-origin'});
  if (!r.ok) throw new Error(`SIGAA: ${r.status}`);
  const dados = await r.json() as {eventos?: EventoSigaa[]};
  return (dados.eventos || []).map(paraEvento).filter((e): e is EventoComSigaa => e !== null);
}
