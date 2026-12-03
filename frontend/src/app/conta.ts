/* Conta opcional (Figma, Fluxos 36:2): "Login Google só para avaliar e publicar. Autoria e
   moderação, sem expor e-mail". Tudo continua funcionando sem conta; com conta, as
   preferências deste aparelho vão para a tabela `preferencias` e as avaliações para
   `avaliacoes` (RLS: cada pessoa só lê e escreve as próprias linhas).

   O cliente do Supabase só é baixado quando precisa: ao entrar, ao voltar do Google
   (?code=) ou quando já existe uma sessão salva neste aparelho. */
import {useSyncExternalStore} from 'react';
import type {Session, SupabaseClient} from '@supabase/supabase-js';
import {CHAVES, gravar, ler} from './armazem.ts';
import {CHAVE_GRADE, CHAVE_SEMESTRE_GRADE, lerGrade, type AulaGrade} from './grade.ts';
import {eventosDoSigaa, type EventoComSigaa} from './eventos-sigaa.ts';

const URL_BRUTA = (import.meta.env.VITE_SUPABASE_URL as string | undefined)?.trim() || '';
const CHAVE_PUBLICA = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined)?.trim() || '';
const CHAVE_SESSAO = 'fcte-conta';

// Só a origem do projeto (a URL pode ter vindo com /rest/v1/ copiado do painel).
function origemDoProjeto(): string {
  try {
    const u = new URL(URL_BRUTA);
    return u.protocol === 'https:' && u.hostname.endsWith('.supabase.co') ? u.origin : '';
  } catch { return ''; }
}
const ORIGEM = origemDoProjeto();

/** Login disponível neste build (as duas variáveis VITE_ configuradas). */
export const contaDisponivel = Boolean(ORIGEM && CHAVE_PUBLICA);

/* ---------- estado da sessão (para o React) ---------- */

export interface Usuario {id: string; nome: string; inicial: string}
let usuario: Usuario | null = null;
let carregando = false;
const ouvintes = new Set<() => void>();
const avisar = () => { for (const f of ouvintes) f(); };
let foto: {usuario: Usuario | null; carregando: boolean} = {usuario, carregando};
const atualizarFoto = () => { foto = {usuario, carregando}; avisar(); };

export function useConta(): {usuario: Usuario | null; carregando: boolean} {
  return useSyncExternalStore((f) => { ouvintes.add(f); return () => ouvintes.delete(f); }, () => foto);
}

function deSessao(s: Session | null): Usuario | null {
  if (!s?.user) return null;
  const meta = s.user.user_metadata || {};
  const nome = String(meta.full_name || meta.name || '').trim();
  const primeiro = nome.split(/\s+/)[0] || 'Você';
  return {id: s.user.id, nome: primeiro, inicial: (primeiro[0] || 'V').toUpperCase()};
}

/* ---------- cliente ---------- */

let cliente: Promise<SupabaseClient> | null = null;

function obterCliente(): Promise<SupabaseClient> {
  if (!contaDisponivel) return Promise.reject(new Error('Conta indisponível neste site.'));
  cliente ??= import('@supabase/supabase-js').then(({createClient}) => {
    const c = createClient(ORIGEM, CHAVE_PUBLICA, {
      auth: {flowType: 'pkce', persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: CHAVE_SESSAO},
    });
    c.auth.onAuthStateChange((evento, sessao) => {
      const antes = usuario?.id;
      usuario = deSessao(sessao);
      carregando = false;
      atualizarFoto();
      // Fora do callback: chamar o Supabase dentro dele pode travar a troca de sessão.
      if (usuario && usuario.id !== antes && evento !== 'TOKEN_REFRESHED') setTimeout(() => { void aoEntrar(); }, 0);
    });
    return c;
  });
  return cliente;
}

const temSessaoSalva = () => { try { return Boolean(localStorage.getItem(CHAVE_SESSAO)); } catch { return false; } };
const voltandoDoGoogle = () => new URLSearchParams(location.search).has('code');

/** Chamado uma vez no início do app: retoma a sessão salva ou termina a volta do Google. */
export function iniciarConta(): void {
  if (!contaDisponivel || !(temSessaoSalva() || voltandoDoGoogle())) return;
  carregando = true;
  atualizarFoto();
  void obterCliente().then(async (c) => {
    const {data} = await c.auth.getSession();
    usuario = deSessao(data.session);
    carregando = false;
    atualizarFoto();
    // O ?code= do retorno já foi trocado pela sessão; tira da barra de endereço.
    if (voltandoDoGoogle()) {
      const q = new URLSearchParams(location.search);
      q.delete('code');
      history.replaceState(history.state, '', `${location.pathname}${q.size ? `?${q}` : ''}${location.hash}`);
    }
  }).catch(() => { carregando = false; atualizarFoto(); });
}

/** Vai para o Google e volta para a mesma tela. `pendente` é refeito ao voltar (ex.: enviar a avaliação). */
export async function entrarComGoogle(pendente?: Pendente): Promise<void> {
  if (pendente) { try { sessionStorage.setItem(CHAVE_PENDENTE, JSON.stringify(pendente)); } catch { /* ok */ } }
  const c = await obterCliente();
  const volta = new URL(location.href);
  volta.searchParams.delete('code');
  const {error} = await c.auth.signInWithOAuth({provider: 'google', options: {redirectTo: volta.toString(), queryParams: {prompt: 'select_account'}}});
  if (error) throw error;
}

export async function sair(): Promise<void> {
  if (!cliente) return;
  const c = await cliente;
  await c.auth.signOut();
  usuario = null;
  atualizarFoto();
}

/* ---------- preferências: aparelho <-> conta ---------- */

// O pet do pacotinho (Pacotinho.tsx) vai junto: entrar em outro aparelho traz o mesmo pet.
const CHAVES_SINCRONIZADAS = [CHAVES.curso, CHAVES.ru, CHAVES.interesses, CHAVES.avisos, CHAVES.voz, CHAVES.pet, 'tema'] as const;

function preferenciasLocais(): Record<string, unknown> {
  const dados: Record<string, unknown> = {};
  for (const k of CHAVES_SINCRONIZADAS) {
    const v = k === 'tema' ? (() => { try { return localStorage.getItem('tema'); } catch { return null; } })() : ler<unknown>(k, null);
    if (v !== null && v !== undefined) dados[k] = v;
  }
  return dados;
}

async function aoEntrar(): Promise<void> {
  const c = await obterCliente();
  const id = usuario?.id;
  if (!id) return;
  // Ao entrar: o que já estava na conta preenche o que falta no aparelho; o resto sobe.
  const {data} = await c.from('preferencias').select('dados').eq('user_id', id).maybeSingle();
  const remotas = (data?.dados || {}) as Record<string, unknown>;
  const locais = preferenciasLocais();
  for (const [k, v] of Object.entries(remotas)) {
    // O pet é um só por pessoa: o que já está na conta vence o escolhido neste aparelho.
    if (k === CHAVES.pet && v && v !== locais[k]) { gravar(k, v); continue; }
    if (k in locais) continue;
    if (k === 'tema') { try { localStorage.setItem('tema', String(v)); } catch { /* ok */ } window.temaFcte?.aplicar(String(v)); }
    else if ((CHAVES_SINCRONIZADAS as readonly string[]).includes(k)) gravar(k, v);
  }
  await subirPreferencias();
  await subirPerfil();
  await trazerOuSubirGrade(c, id);
  await refazerPendente();
}

/** Curso e semestre vão para colunas de `perfis` (dá pra consultar, ex.: eventos por curso). */
async function subirPerfil(): Promise<void> {
  if (!usuario || !cliente) return;
  const curso = ler<{nome?: string; semestre?: number} | null>(CHAVES.curso, null);
  if (!curso?.nome) return;
  const semestre = Number(curso.semestre);
  const c = await cliente;
  await c.from('perfis').upsert({id: usuario.id, curso: curso.nome.slice(0, 80), semestre: semestre >= 1 && semestre <= 20 ? Math.round(semestre) : null});
}

let espera: ReturnType<typeof setTimeout> | undefined;
async function subirPreferencias(): Promise<void> {
  if (!usuario || !cliente) return;
  const c = await cliente;
  await c.from('preferencias').upsert({user_id: usuario.id, dados: preferenciasLocais(), atualizado_em: new Date().toISOString()});
}
// Cada mudança de preferência no aparelho (armazem.ts avisa) sobe em seguida, se houver conta.
let esperaPerfil: ReturnType<typeof setTimeout> | undefined;
addEventListener('fcte-preferencia', (e) => {
  if (!usuario) return;
  clearTimeout(espera);
  espera = setTimeout(() => { void subirPreferencias(); }, 1200);
  if ((e as CustomEvent<string>).detail === CHAVES.curso) {
    clearTimeout(esperaPerfil);
    esperaPerfil = setTimeout(() => { void subirPerfil(); }, 1200);
  }
});

/* ---------- grade: aparelho <-> tabela `grades` ---------- */

// Só o que a grade do app usa: nada de nome, matrícula ou o arquivo do comprovante.
const aulaLimpa = (a: AulaGrade): AulaGrade => ({
  id: String(a.id).slice(0, 40), nome: String(a.nome).slice(0, 80), dias: (a.dias || []).filter((d) => d >= 1 && d <= 6).slice(0, 6),
  inicio: String(a.inicio).slice(0, 5), fim: String(a.fim || '').slice(0, 5), predio: String(a.predio || '').slice(0, 60),
  sala: String(a.sala || '').slice(0, 40), local: String(a.local || '').slice(0, 80),
  ...(a.codigo ? {codigo: String(a.codigo).slice(0, 12)} : {}), ...(a.turma ? {turma: String(a.turma).slice(0, 20)} : {}),
});

async function subirGrade(): Promise<void> {
  if (!usuario || !cliente) return;
  const c = await cliente;
  const aulas = (lerGrade() || []).slice(0, 60).map(aulaLimpa);
  if (!aulas.length) { await c.from('grades').delete().eq('user_id', usuario.id); return; }
  const semestre = ler<string | null>(CHAVE_SEMESTRE_GRADE, null);
  await c.from('grades').upsert({
    user_id: usuario.id, aulas, origem: aulas.some((a) => a.codigo) ? 'comprovante' : 'digitada',
    semestre: semestre && /^\d{4}\.[1-3]$/.test(semestre) ? semestre : null, atualizado_em: new Date().toISOString(),
  });
}

/** Ao entrar: aparelho sem grade recebe a da conta; aparelho com grade manda a sua. */
async function trazerOuSubirGrade(c: SupabaseClient, id: string): Promise<void> {
  if (lerGrade()?.length) { await subirGrade(); return; }
  const {data} = await c.from('grades').select('aulas, semestre').eq('user_id', id).maybeSingle();
  const aulas = Array.isArray(data?.aulas) ? (data.aulas as AulaGrade[]).map(aulaLimpa) : [];
  if (!aulas.length) return;
  if (data?.semestre) gravar(CHAVE_SEMESTRE_GRADE, data.semestre);
  gravar(CHAVE_GRADE, aulas);
}

let esperaGrade: ReturnType<typeof setTimeout> | undefined;
addEventListener('fcte-preferencia', (e) => {
  if (!usuario || (e as CustomEvent<string>).detail !== CHAVE_GRADE) return;
  clearTimeout(esperaGrade);
  esperaGrade = setTimeout(() => { void subirGrade(); }, 1200);
});

/** "Apagar tudo e recomeçar" também apaga as preferências e a grade guardadas na conta. */
export async function apagarPreferenciasDaConta(): Promise<void> {
  if (!usuario || !cliente) return;
  const c = await cliente;
  // O pet não é apagado (escolha sem troca): a linha fica só com ele.
  const pet = ler<string | null>(CHAVES.pet, null);
  const prefs = pet
    ? c.from('preferencias').upsert({user_id: usuario.id, dados: {[CHAVES.pet]: pet}, atualizado_em: new Date().toISOString()})
    : c.from('preferencias').delete().eq('user_id', usuario.id);
  await Promise.all([prefs, c.from('grades').delete().eq('user_id', usuario.id)]);
}

/* ---------- avaliações ---------- */

export type AlvoTipo = 'local' | 'sala' | 'ru' | 'evento' | 'disciplina';
export interface NovaAvaliacao {alvo_tipo: AlvoTipo; alvo_id: string; nota: number; marcas?: string[]; comentario?: string}
export type Pendente =
  | {tipo: 'avaliacao'; avaliacao: NovaAvaliacao; depois: string}
  | {tipo: 'evento'; evento: NovoEvento; depois: string}
  | {tipo: 'denuncia'; evento_id: string; motivo: string; depois: string};
const CHAVE_PENDENTE = 'fcte-pendente';

export async function enviarAvaliacao(a: NovaAvaliacao): Promise<'ok' | 'repetida'> {
  const c = await obterCliente();
  const {error} = await c.from('avaliacoes').insert({
    alvo_tipo: a.alvo_tipo, alvo_id: a.alvo_id.slice(0, 120), nota: Math.max(1, Math.min(5, Math.round(a.nota))),
    marcas: (a.marcas || []).slice(0, 8), comentario: a.comentario?.trim().slice(0, 280) || null,
  });
  if (error?.code === '23505') return 'repetida';   // 1 por lugar por dia (índice único)
  if (error) throw error;
  return 'ok';
}

/** Ao voltar do Google: faz o que ficou esperando o login (avaliar, publicar, denunciar). */
async function refazerPendente(): Promise<void> {
  let p: Pendente | null = null;
  try { p = JSON.parse(sessionStorage.getItem(CHAVE_PENDENTE) || 'null'); sessionStorage.removeItem(CHAVE_PENDENTE); } catch { /* ok */ }
  if (!p) return;
  if (p.tipo === 'avaliacao') {
    const a = p.avaliacao;
    let resultado = 'erro';
    try { resultado = await enviarAvaliacao(a); } catch { /* fica 'erro' */ }
    gravar('fcte-ultima-avaliacao', {resultado, alvo_tipo: a.alvo_tipo, alvo_id: a.alvo_id});
  } else if (p.tipo === 'evento') {
    try { gravar(CHAVE_ULTIMO_EVENTO, {ok: true, ...p.evento, id: await publicarEvento(p.evento)}); }
    catch { gravar(CHAVE_ULTIMO_EVENTO, {ok: false, ...p.evento}); }
  } else if (p.tipo === 'denuncia') {
    try { await denunciarEvento(p.evento_id, p.motivo); } catch { /* ok */ }
  }
  dispatchEvent(new CustomEvent('fcte-ir', {detail: p.depois}));
}

/* ---------- eventos ---------- */

export interface NovoEvento {titulo: string; inicio: string; fim: string | null; local: string; inscricao_url: string | null; temas: string[]}
export interface EventoPublico extends NovoEvento {id: string; cartaz: string | null}
export const CHAVE_ULTIMO_EVENTO = 'fcte-ultimo-evento';

/** Lista pública (view eventos_publicos, sem autor). Não precisa de conta. Ao abrir o app, o
    pino no mapa e a recomendação pediam a mesma lista juntos: fica guardada por 1 minuto
    (publicar ou denunciar limpa).
   Junto vêm os eventos de extensão com inscrição aberta no SIGAA (app/eventos-sigaa.ts); se uma
   das fontes falhar, a outra aparece sozinha. */
let eventosGuardados: {em: number; lista: Promise<EventoComSigaa[]>} | null = null;
export function listarEventos(): Promise<EventoComSigaa[]> {
  if (eventosGuardados && Date.now() - eventosGuardados.em < 60_000) return eventosGuardados.lista;
  const lista = (async () => {
    const [alunos, sigaa] = await Promise.allSettled([
      (async () => {
        if (!contaDisponivel) return [] as EventoPublico[];
        const c = await obterCliente();
        const {data, error} = await c.from('eventos_publicos').select('id, titulo, inicio, fim, local, inscricao_url, temas, cartaz').order('inicio').limit(60);
        if (error) throw error;
        return (data || []) as EventoPublico[];
      })(),
      eventosDoSigaa(),
    ]);
    if (alunos.status === 'rejected' && sigaa.status === 'rejected') throw alunos.reason;
    const todos: EventoComSigaa[] = [...(alunos.status === 'fulfilled' ? alunos.value : []), ...(sigaa.status === 'fulfilled' ? sigaa.value : [])];
    return todos.sort((a, b) => a.inicio.localeCompare(b.inicio));
  })();
  eventosGuardados = {em: Date.now(), lista};
  lista.catch(() => { eventosGuardados = null; });
  return lista;
}
const esquecerEventos = () => { eventosGuardados = null; };

/** Publica com a conta da pessoa (RLS: user_id = auth.uid()). Quem errar some com 3 denúncias. */
export async function publicarEvento(e: NovoEvento): Promise<string> {
  const c = await obterCliente();
  const {data, error} = await c.from('eventos').insert({
    titulo: e.titulo.trim().slice(0, 120), inicio: e.inicio, fim: e.fim, local: e.local.trim().slice(0, 120),
    inscricao_url: e.inscricao_url, temas: e.temas.slice(0, 6), moderacao: 'publicada',
  }).select('id').single();
  if (error) throw error;
  esquecerEventos();
  return data.id as string;
}

export async function denunciarEvento(evento_id: string, motivo: string): Promise<void> {
  const c = await obterCliente();
  const {error} = await c.from('denuncias').insert({alvo_tipo: 'evento', alvo_id: evento_id, motivo: motivo.slice(0, 280)});
  if (error && error.code !== '23505') throw error;   // denunciar duas vezes não é erro
  esquecerEventos();
}

/** Guarda a ação e vai para o Google; volta e conclui sozinho (refazerPendente). */
export async function entrarEFazer(p: Pendente): Promise<void> { await entrarComGoogle(p); }

export interface Resumo {total: number; nota: number | null; ultima: string | null}
/** Resumo público (view avaliacoes_resumo): contagem, nota e data, sem autor. */
export async function resumoDe(alvo_tipo: AlvoTipo, alvo_id: string): Promise<Resumo | null> {
  if (!contaDisponivel) return null;
  const c = await obterCliente();
  const {data, error} = await c.from('avaliacoes_resumo').select('total, nota, ultima').eq('alvo_tipo', alvo_tipo).eq('alvo_id', alvo_id).maybeSingle();
  if (error) return null;
  return data ? {total: data.total, nota: data.nota === null ? null : Number(data.nota), ultima: data.ultima} : {total: 0, nota: null, ultima: null};
}

export interface Recente {id: string; nota: number; comentario: string; criado_em: string}
/** Marcas mais citadas nos últimos 30 dias e comentários recentes (views públicas, sem autor). */
export async function detalhesDe(alvo_tipo: AlvoTipo, alvo_id: string): Promise<{marcas: {marca: string; vezes: number}[]; recentes: Recente[]}> {
  if (!contaDisponivel) return {marcas: [], recentes: []};
  const c = await obterCliente();
  const [m, r] = await Promise.all([
    c.from('avaliacoes_marcas').select('marca, vezes').eq('alvo_tipo', alvo_tipo).eq('alvo_id', alvo_id).order('vezes', {ascending: false}).limit(6),
    c.from('avaliacoes_recentes').select('id, nota, comentario, criado_em').eq('alvo_tipo', alvo_tipo).eq('alvo_id', alvo_id).order('criado_em', {ascending: false}).limit(5),
  ]);
  return {marcas: (m.data || []) as {marca: string; vezes: number}[], recentes: (r.data || []) as Recente[]};
}

export interface MinhaAvaliacao {alvo_tipo: AlvoTipo; alvo_id: string; nota: number; criado_em: string}
/** "Suas contribuições": só as da própria pessoa (RLS). */
export async function minhasAvaliacoes(): Promise<MinhaAvaliacao[]> {
  if (!usuario) return [];
  const c = await obterCliente();
  const {data} = await c.from('avaliacoes').select('alvo_tipo, alvo_id, nota, criado_em').order('criado_em', {ascending: false}).limit(50);
  return (data || []) as MinhaAvaliacao[];
}
