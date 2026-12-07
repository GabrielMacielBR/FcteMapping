/* Cartão "seu dia" no chat: junta a grade (do aparelho), o RU e os eventos, monta a linha do tempo
   (app/dia.ts) e calcula os minutos a pé com o motor de rotas do mapa. A fala do guia vem depois,
   do Gemini (/api/dia/fala), com o texto por regras valendo enquanto isso ou se ele não responder. */
import {lerGrade} from '../app/grade.ts';
import {LUGARES, PARADAS, montarDia, resumoParaFala, type Bloco, type EventoDia, type PlanoDia, type RefeicaoDia} from '../app/dia.ts';
import {minutosAPe} from './navegacao_chat.ts';
import type {Alvo} from './rotas.ts';
import {guia} from '../pets/guia.ts';

const sala = (chave: string): Alvo => { const [predio, id] = chave.split('/'); return id ? {tipo: 'sala', predio, id} : {tipo: 'sala', predio, id: ''}; };
const paradas: Alvo[] = PARADAS.map((p) => ({tipo: 'ponto', lngLat: p.lngLat, nome: p.nome}));

async function ru(data: string): Promise<{refeicoes: RefeicaoDia[]; prato: string}> {
  try {
    const r = await fetch(`/api/ru/cardapio?data=${data}&refeicao=almoco`, {credentials: 'same-origin'});
    if (!r.ok) return {refeicoes: [], prato: ''};
    const d = await r.json() as {refeicoes?: RefeicaoDia[]; cardapio?: {itens?: {categoria: string; nome: string}[]}};
    return {refeicoes: d.refeicoes || [], prato: d.cardapio?.itens?.find((i) => i.categoria === 'principal')?.nome || ''};
  } catch { return {refeicoes: [], prato: ''}; }
}

async function eventos(): Promise<EventoDia[]> {
  try {
    const {listarEventos} = await import('../app/conta.ts');
    return (await listarEventos()).map((e) => ({titulo: e.titulo, inicio: e.inicio, fim: e.fim, local: e.local, url: e.inscricao_url}));
  } catch { return []; }
}

async function menorAte(origens: Alvo[], destino: Alvo): Promise<{minutos: number; i: number} | null> {
  const t = await Promise.all(origens.map((o) => minutosAPe(o, destino)));
  let melhor: {minutos: number; i: number} | null = null;
  t.forEach((m, i) => { if (m !== null && (!melhor || m < melhor.minutos)) melhor = {minutos: m, i}; });
  return melhor;
}

/** Preenche os minutos a pé de cada bloco. Sem mapa carregado, o cartão sai sem os tempos. */
async function tempos(plano: PlanoDia): Promise<void> {
  const aulas = plano.blocos.filter((b): b is Extract<Bloco, {tipo: 'aula'}> => b.tipo === 'aula');
  let anterior: Extract<Bloco, {tipo: 'aula'}> | null = null;
  const tarefas: Promise<void>[] = [];
  for (const b of plano.blocos) {
    if (b.tipo === 'aula') anterior = b;
    if (b.tipo === 'chegada' && aulas[0]?.predio) {
      tarefas.push(menorAte(paradas, sala(`${aulas[0].predio}/${aulas[0].sala}`)).then((m) => { if (m) { b.minutos = m.minutos; b.parada = PARADAS[m.i].nome; } }));
    } else if (b.tipo === 'saida' && anterior?.predio) {
      const de = sala(`${anterior.predio}/${anterior.sala}`);
      tarefas.push(Promise.all(paradas.map((p) => minutosAPe(de, p))).then((t) => {
        const i = t.reduce<number>((m, x, k) => (x !== null && (m < 0 || x < (t[m] as number)) ? k : m), -1);
        if (i >= 0) { b.minutos = t[i]; b.parada = PARADAS[i].nome; }
      }));
    } else if (b.tipo === 'trajeto') {
      tarefas.push(minutosAPe(sala(b.origem), sala(b.destino)).then((m) => { b.minutos = m; }));
    } else if (b.tipo === 'buraco' && anterior?.predio) {
      const de = sala(`${anterior.predio}/${anterior.sala}`);
      for (const s of b.sugestoes) {
        if (s.lugar) tarefas.push(minutosAPe(de, {tipo: 'sala', predio: s.lugar.predio, id: s.lugar.sala}).then((m) => { s.minutos = m; }));
      }
    }
  }
  await Promise.all(tarefas);
}

export async function prepararDia(pedido: {data: string; rotulo: string; dia: number}): Promise<PlanoDia> {
  const [cardapio, lista] = await Promise.all([ru(pedido.data), eventos()]);
  const plano = montarDia({grade: lerGrade(), pedido, refeicoes: cardapio.refeicoes, prato: cardapio.prato, eventos: lista});
  // Os lugares das sugestões existem nas plantas atuais? Se o mapa mudar, a sugestão fica sem rota.
  await tempos(plano);
  return plano;
}

/** Fala do guia escrita pelo Gemini, com a personalidade do chat. null: fica o texto por regras. */
export async function falaDoDia(plano: PlanoDia): Promise<string | null> {
  try {
    const r = await fetch('/api/dia/fala', {method: 'POST', credentials: 'same-origin', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({guia: guia().id, dia: resumoParaFala(plano)})});
    if (r.status !== 200) return null;
    const d = await r.json() as {fala?: string};
    return typeof d.fala === 'string' && d.fala.trim() ? d.fala.trim() : null;
  } catch { return null; }
}

export {LUGARES};
