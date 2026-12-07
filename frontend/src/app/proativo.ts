/* O Milton fala primeiro (Grupo 04, issues #65 e #133): o cartão proativo do RUmo
   (POST /proativo) a partir da hora, do dia e do que a pessoa contou (dieta, alergias, turmas).
   Regras do RUmo, sem LLM: no máximo um cartão, sempre com fonte, nada sensível, dispensável.
   Dispensado, não volta no mesmo dia (a chave do RUmo já traz a data). Sem perfil e sem rede,
   não há cartão e nada quebra. */
import {CHAVES, gravar, ler} from './armazem.ts';
import {lerGrade} from './grade.ts';
import {rumoPost, type CartaoProativo} from '../shared/rumo.ts';
import type {PerfilRu} from './telas/Ru.tsx';

const CHAVE_DISPENSADOS = 'fcte-proativo-dispensados';
const ZONA = 'America/Sao_Paulo';

// Dieta da entrevista do RU -> trilha do cardápio da DRU.
const TRILHA: Record<string, string> = {tudo: 'padrao', vegetariano: 'ovolacto', 'sem-carne': 'ovolacto', vegano: 'vegano'};
// Alergias da entrevista -> alergênicos do cardápio (ícones da DRU).
const ALERGENO: Record<string, string> = {Glúten: 'gluten', Lactose: 'leite', Ovo: 'ovo', Amendoim: 'amendoim', 'Frutos do mar': 'crustaceos', Soja: 'soja'};

/** Só códigos de disciplina e turma: nada de nome, matrícula ou nota (RN-05 do RUmo). */
export function turmasDoPerfil(): {codigo: string; turma: string}[] {
  return (lerGrade() || []).filter((a) => a.codigo).map((a) => ({codigo: a.codigo!, turma: (a.turma || '').replace(/\D/g, '').padStart(2, '0') || '01'}));
}

function dispensados(): string[] {
  const hoje = new Date().toLocaleDateString('sv-SE', {timeZone: ZONA});
  return (ler<string[]>(CHAVE_DISPENSADOS, []) || []).filter((c) => c.endsWith(hoje));
}

export function dispensarCartao(chave: string): void {
  gravar(CHAVE_DISPENSADOS, [...dispensados(), chave].slice(-20));
}

export async function cartaoProativo(): Promise<CartaoProativo | null> {
  const agora = new Date();
  const ru = ler<PerfilRu | null>(CHAVES.ru, null);
  const curso = ler<{nome: string} | null>(CHAVES.curso, null);
  const turmas = turmasDoPerfil();
  try {
    const r = await rumoPost<{cartao: CartaoProativo | null}>('proativo', {
      data: agora.toLocaleDateString('sv-SE', {timeZone: ZONA}),
      hora: agora.toLocaleTimeString('pt-BR', {timeZone: ZONA, hour: '2-digit', minute: '2-digit', hourCycle: 'h23'}),
      trilha: TRILHA[ru?.dieta || 'tudo'] || 'padrao',
      alergenicos_evitar: (ru?.alergias || []).map((a) => ALERGENO[a]).filter(Boolean),
      perfil: turmas.length || curso ? {...(curso ? {curso: curso.nome} : {}), ...(turmas.length ? {turmas} : {})} : null,
      dispensados: dispensados(),
    });
    return r.cartao || null;
  } catch { return null; }
}

/** Para onde leva a ação do cartão, nas telas deste app. */
export function telaDaAcao(rota?: string): string {
  if (!rota) return '';
  if (rota.startsWith('/cardapio')) return 'ru';
  if (rota.startsWith('/semana') || rota.startsWith('/minha-semana')) return 'grade/semana';
  if (rota.startsWith('/fluxo')) return 'fluxo';
  return 'milton';
}

/** "[1][2]" vira nada no balão; a fonte aparece por extenso logo abaixo. */
export const semCitacoes = (t: string) => t.replace(/\s*\[\d+\]/g, '').trim();
export const fonteCurta = (c: CartaoProativo) => [...new Set(c.fontes.map((f) => f.titulo).filter(Boolean))].slice(0, 2).join(' · ');
