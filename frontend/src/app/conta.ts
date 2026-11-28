/* Conta opcional (Figma, Fluxos 36:2): "Login Google só para avaliar e publicar. Autoria e
   moderação, sem expor e-mail". Tudo continua funcionando sem conta; com conta, as
   preferências deste aparelho vão para a tabela `preferencias` e as avaliações para
   `avaliacoes` (RLS: cada pessoa só lê e escreve as próprias linhas).

   O cliente do Supabase só é baixado quando precisa: ao entrar, ao voltar do Google
   (?code=) ou quando já existe uma sessão salva neste aparelho. */
import {useSyncExternalStore} from 'react';
import type {Session, SupabaseClient} from '@supabase/supabase-js';
import {CHAVES, gravar, ler} from './armazem.ts';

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

const CHAVES_SINCRONIZADAS = [CHAVES.curso, CHAVES.ru, CHAVES.interesses, CHAVES.avisos, CHAVES.voz, 'tema'] as const;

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
    if (k in locais) continue;
    if (k === 'tema') { try { localStorage.setItem('tema', String(v)); } catch { /* ok */ } window.temaFcte?.aplicar(String(v)); }
    else if ((CHAVES_SINCRONIZADAS as readonly string[]).includes(k)) gravar(k, v);
  }
  await subirPreferencias();
  await refazerPendente();
}

let espera: ReturnType<typeof setTimeout> | undefined;
async function subirPreferencias(): Promise<void> {
  if (!usuario || !cliente) return;
  const c = await cliente;
  await c.from('preferencias').upsert({user_id: usuario.id, dados: preferenciasLocais(), atualizado_em: new Date().toISOString()});
}
// Cada mudança de preferência no aparelho (armazem.ts avisa) sobe em seguida, se houver conta.
addEventListener('fcte-preferencia', () => {
  if (!usuario) return;
  clearTimeout(espera);
  espera = setTimeout(() => { void subirPreferencias(); }, 1200);
});

/** "Apagar tudo e recomeçar" também apaga as preferências guardadas na conta. */
export async function apagarPreferenciasDaConta(): Promise<void> {
  if (!usuario || !cliente) return;
  const c = await cliente;
  await c.from('preferencias').delete().eq('user_id', usuario.id);
}

/* ---------- avaliações ---------- */

export type AlvoTipo = 'local' | 'sala' | 'ru' | 'evento' | 'disciplina';
export interface NovaAvaliacao {alvo_tipo: AlvoTipo; alvo_id: string; nota: number; marcas?: string[]; comentario?: string}
export interface Pendente {tipo: 'avaliacao'; avaliacao: NovaAvaliacao; depois: string}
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

/** Ao voltar do Google: envia o que ficou esperando o login e abre a tela de "Valeu!". */
async function refazerPendente(): Promise<void> {
  let p: Pendente | null = null;
  try { p = JSON.parse(sessionStorage.getItem(CHAVE_PENDENTE) || 'null'); sessionStorage.removeItem(CHAVE_PENDENTE); } catch { /* ok */ }
  if (p?.tipo !== 'avaliacao') return;
  try {
    const r = await enviarAvaliacao(p.avaliacao);
    gravar('fcte-ultima-avaliacao', r);
  } catch { gravar('fcte-ultima-avaliacao', 'erro'); }
  dispatchEvent(new CustomEvent('fcte-ir', {detail: p.depois}));
}

export interface Resumo {total: number; nota: number | null; ultima: string | null}
/** Resumo público (view avaliacoes_resumo): contagem, nota e data, sem autor. */
export async function resumoDe(alvo_tipo: AlvoTipo, alvo_id: string): Promise<Resumo | null> {
  if (!contaDisponivel) return null;
  const c = await obterCliente();
  const {data, error} = await c.from('avaliacoes_resumo').select('total, nota, ultima').eq('alvo_tipo', alvo_tipo).eq('alvo_id', alvo_id).maybeSingle();
  if (error) return null;
  return data ? {total: data.total, nota: data.nota === null ? null : Number(data.nota), ultima: data.ultima} : {total: 0, nota: null, ultima: null};
}

export interface MinhaAvaliacao {alvo_tipo: AlvoTipo; alvo_id: string; nota: number; criado_em: string}
/** "Suas contribuições": só as da própria pessoa (RLS). */
export async function minhasAvaliacoes(): Promise<MinhaAvaliacao[]> {
  if (!usuario) return [];
  const c = await obterCliente();
  const {data} = await c.from('avaliacoes').select('alvo_tipo, alvo_id, nota, criado_em').order('criado_em', {ascending: false}).limit(50);
  return (data || []) as MinhaAvaliacao[];
}
