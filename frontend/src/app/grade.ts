/* A grade da pessoa, digitada no app (02 · Grade) e guardada só no aparelho (Fluxos 36:2:
   "tudo fica no aparelho e aparece em Perfil"). Serve para a próxima aula no mapa, a rota antes
   da aula e o pedido de avaliação depois dela (11 · Avaliação em tudo). */
import {ler, gravar} from './armazem.ts';

export interface AulaGrade {
  id: string;
  nome: string;          // "Estruturas de Dados"
  dias: number[];        // 1 = segunda ... 6 = sábado
  inicio: string;        // "10:00"
  fim: string;           // "11:50"
  predio: string;        // id do prédio ("uac"), vazio se não achou
  sala: string;          // código da sala na planta ("T-007"), vazio se não achou
  local: string;         // como aparece: "UAC · I1"
}

export const CHAVE_GRADE = 'fcte-grade';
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
