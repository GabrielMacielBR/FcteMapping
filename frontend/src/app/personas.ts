/* Perfis fictícios para demonstração (Grupo 04, issue #125 e Entrega 6 #132).
   Os mesmos três perfis do RUmo (rag/web/rumo-personas.js): turmas reais da oferta pública
   2026.2 da FCTE, combinadas numa "pessoa" inventada. Nenhum tem nome, matrícula, CPF ou nota.
   Aplicar um perfil só grava neste aparelho o que a pessoa preencheria à mão; "Sem perfil"
   apaga tudo e o app volta ao comportamento genérico. */
import {CHAVES, gravar} from './armazem.ts';
import {gravarGrade, type AulaGrade} from './grade.ts';
import {CHAVE_FLUXO} from './telas/Fluxo.tsx';
import {carregarSalas} from '../shared/salas.ts';
import {rumoGet, type GrafoCompleto, type TurmaOferta} from '../shared/rumo.ts';
import type {PerfilRu} from './telas/Ru.tsx';

export const CHAVE_PERSONA = 'fcte-persona';

interface Persona {
  id: string; rotulo: string; descricao: string;
  curso: {nome: string; semestre: number}; curriculo: string;
  dieta: PerfilRu['dieta']; alergias: string[];
  turmas: {codigo: string; turma: string}[];
  /** Marca como cursadas as disciplinas até este semestre do fluxograma (0 = nenhuma). */
  cursadasAte: number;
}

export const PERSONAS: Persona[] = [
  {id: 'completo', rotulo: 'A · perfil completo', descricao: 'Eng. de Software, 6º semestre, vegana, sem leite e soja. Grade cheia: intervalo apertado na segunda e janela de almoço na terça.',
    curso: {nome: 'Engenharia de Software', semestre: 6}, curriculo: 'software-2024-2', dieta: 'vegano', alergias: ['Lactose', 'Soja'],
    turmas: [{codigo: 'FGA0208', turma: '01'}, {codigo: 'FGA0124', turma: '01'}, {codigo: 'FGA0314', turma: '01'}, {codigo: 'FGA0060', turma: '02'}, {codigo: 'FGA0315', turma: '02'}],
    cursadasAte: 5},
  {id: 'so-comprovante', rotulo: 'B · só comprovante', descricao: 'Eng. de Energia, 4º semestre, come de tudo. Sem histórico; quinta e sexta sem aula.',
    curso: {nome: 'Engenharia de Energia', semestre: 4}, curriculo: '', dieta: 'tudo', alergias: [],
    turmas: [{codigo: 'FGA0104', turma: '01'}, {codigo: 'FGA0119', turma: '01'}, {codigo: 'FGA0120', turma: '02'}],
    cursadasAte: 0},
  {id: 'sem-documentos', rotulo: 'C · sem documentos', descricao: 'Eng. Aeroespacial, vegetariana, sem glúten. Sem grade: semana vazia e fluxograma em modo exploração.',
    curso: {nome: 'Engenharia Aeroespacial', semestre: 1}, curriculo: '', dieta: 'vegetariano', alergias: ['Glúten'],
    turmas: [], cursadasAte: 0},
];

const DIA: Record<string, number> = {segunda: 1, terca: 2, 'terça': 2, quarta: 3, quinta: 4, sexta: 5, sabado: 6, 'sábado': 6};
const normal = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

/** Turmas da persona viram aulas com os horários da oferta pública (GET /turmas). */
async function aulasDa(p: Persona): Promise<AulaGrade[]> {
  const salas = await carregarSalas().catch(() => []);
  const aulas: AulaGrade[] = [];
  for (const {codigo, turma} of p.turmas) {
    const oferta = await rumoGet<{turmas: TurmaOferta[]}>('turmas', {codigo}).catch(() => ({turmas: [] as TurmaOferta[]}));
    const t = oferta.turmas.find((x) => x.turma === turma) || oferta.turmas[0];
    if (!t) continue;
    const codSala = t.salas[0] || '';
    const sala = salas.find((s) => normal(s.codigo) === normal(codSala) || normal(s.nome) === normal(codSala));
    const porHorario = new Map<string, number[]>();
    for (const a of t.aulas) {
      const d = DIA[normal(a.dia)];
      if (!d || !a.inicio) continue;
      const k = `${a.inicio}-${a.fim || a.inicio}`;
      porHorario.set(k, [...(porHorario.get(k) || []), d]);
    }
    for (const [k, dias] of porHorario) {
      const [inicio, fim] = k.split('-');
      aulas.push({id: `${codigo}-${k}`.toLowerCase().replace(/[^a-z0-9-]/g, ''), nome: t.nome.slice(0, 80), dias: [...new Set(dias)].sort(), inicio, fim,
        predio: sala?.predio || '', sala: sala?.codigo || '', local: sala ? `${sala.predioNome} · ${sala.nome}` : (t.local || codSala).replace(/^FCTE\s*-\s*/i, ''),
        codigo, turma: `Turma ${t.turma}`});
    }
  }
  return aulas;
}

export async function aplicarPersona(id: string): Promise<void> {
  const p = PERSONAS.find((x) => x.id === id);
  if (!p) throw new Error(`Perfil desconhecido: ${id}`);
  gravar(CHAVES.curso, p.curso);
  gravar(CHAVES.ru, {objetivo: 'leve', dieta: p.dieta, porcao: 1, alergias: p.alergias, refeicoes: ['almoco', 'jantar'], feito: true} satisfies PerfilRu);
  gravarGrade(await aulasDa(p));
  let aprovadas: string[] = [];
  if (p.curriculo && p.cursadasAte) {
    const g = await rumoGet<GrafoCompleto>('grafo', {curriculo_id: p.curriculo}).catch(() => null);
    aprovadas = (g?.nos || []).filter((n) => n.semestre && n.semestre <= p.cursadasAte).map((n) => n.codigo);
  }
  gravar(CHAVE_FLUXO, {curriculo_id: p.curriculo, aprovadas});
  gravar(CHAVE_PERSONA, p.id);
}

/** "Sem perfil": volta ao app genérico, sem nada guardado sobre a pessoa. */
export function limparPersona(): void {
  gravar(CHAVES.curso, null);
  gravar(CHAVES.ru, null);
  gravarGrade([]);
  gravar(CHAVE_FLUXO, {curriculo_id: '', aprovadas: []});
  gravar(CHAVE_PERSONA, null);
}
