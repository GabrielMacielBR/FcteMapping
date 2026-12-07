/* Rotas das telas do app, por ?tela= na própria página do mapa (/).
   O # continua com os links do mapa (prédio, sala, rota) e o backend não precisa de rotas
   novas: /?tela=ru, /?tela=eventos/detalhe, /?tela=milton/ouvindo...
   Sem ?tela= é o mapa. Voltar do navegador volta de tela. */
import {useSyncExternalStore} from 'react';
import {flushSync} from 'react-dom';
import {CHAVES, CHAVE_PACOTINHO_DEPOIS, ler} from './armazem.ts';

export type Aba = 'mapa' | 'ru' | 'milton' | 'eventos' | 'perfil';

const ouvintes = new Set<() => void>();
const avisarJa = () => { for (const f of ouvintes) f(); };

/* Transição entre telas (29/11): View Transitions do navegador. A tela (.app-tela) tem nome
   próprio e anda sozinha por cima do mapa, que fica parado. O tipo vai em html[data-vt]:
   abrir (sobe do mapa), fechar (desce para o mapa), aba (troca suave), avancar e voltar
   (desliza para o lado). Sem suporte ou com movimento reduzido, troca direto. */
type Passo = 'abrir' | 'fechar' | 'aba' | 'avancar' | 'voltar';
let anterior = telaAtual();
function passoEntre(de: string, para: string, voltando: boolean): Passo {
  if (!de) return 'abrir';
  if (!para) return 'fechar';
  if (voltando) return 'voltar';
  if (para.startsWith(`${de}/`)) return 'avancar';
  if (de.startsWith(`${para}/`)) return 'voltar';
  return !de.includes('/') && !para.includes('/') ? 'aba' : 'avancar';
}
function avisar(voltando = false) {
  const para = telaAtual(), de = anterior;
  anterior = para;
  const doc = document as Document & {startViewTransition?: (f: () => void) => {finished: Promise<void>; ready: Promise<void>}};
  // Aba escondida: o navegador aborta a transição (InvalidStateError); troca direto.
  if (de === para || document.hidden || !doc.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) { avisarJa(); return; }
  document.documentElement.dataset.vt = passoEntre(de, para, voltando);
  const limpar = () => { delete document.documentElement.dataset.vt; };
  try {
    const t = doc.startViewTransition(() => flushSync(avisarJa));
    // Transição pulada (outra começou, aba escondida) rejeita `ready`: a tela já trocou, só limpa.
    t.ready.catch(() => {});
    t.finished.then(limpar, limpar);
  } catch { limpar(); avisarJa(); }
}
addEventListener('popstate', () => avisar(true));

export function telaAtual(): string {
  return new URLSearchParams(location.search).get('tela') || '';
}

function urlPara(tela: string): string {
  const q = new URLSearchParams(location.search);
  if (tela) q.set('tela', tela); else q.delete('tela');
  q.delete('pergunta');
  const busca = q.toString();
  // O # do mapa só faz sentido no mapa; nas outras telas ele sai.
  return `${location.pathname}${busca ? `?${busca}` : ''}${tela ? '' : location.hash}`;
}

export function irPara(tela: string, {substituir = false} = {}): void {
  if (tela === telaAtual()) return;
  const url = urlPara(tela);
  if (substituir) history.replaceState(history.state, '', url);
  else history.pushState({tela}, '', url);
  avisar();
  document.querySelector<HTMLElement>('.app-tela')?.scrollTo?.({top: 0});
}

/** Volta uma tela; sem histórico do app, vai para `padrao`. */
export function voltar(padrao = ''): void {
  if (history.state && typeof history.state === 'object' && 'tela' in history.state) history.back();
  else irPara(padrao, {substituir: true});
}

export function useTela(): string {
  return useSyncExternalStore((f) => { ouvintes.add(f); return () => ouvintes.delete(f); }, telaAtual);
}

export function abaDe(tela: string): Aba {
  const raiz = tela.split('/')[0];
  if (tela === 'avaliar/almoco') return 'ru';
  if (raiz === 'grade') return 'mapa';
  if (raiz === 'ru' || raiz === 'milton' || raiz === 'eventos' || raiz === 'perfil') return raiz;
  // Disciplina e sala são do mapa no Figma (12 · Sala/disciplina, ação azul).
  if (raiz === 'disciplina') return 'mapa';
  if (raiz === 'contribuicoes' || raiz === 'avisos' || raiz === 'fluxo') return 'perfil';
  if (raiz === 'avaliar' || raiz === 'local' || raiz === 'sala') return 'mapa';
  return 'mapa';
}

/** Volta ao mapa e abre um link dele (#predio, #predio/sala, #rota=|destino). */
export function abrirNoMapa(hash: string): void {
  irPara('');
  const alvo = hash.replace(/^\/?#/, '');
  if (location.hash.slice(1) === alvo) history.replaceState(history.state, '', `${location.pathname}${location.search}`);
  location.hash = alvo;
}

/** Ainda sem pet e sem "agora não" nesta sessão: o pacotinho (telas/Pacotinho.tsx) está esperando. */
export function pacotinhoPendente(): boolean {
  if (ler(CHAVES.pet, null)) return false;
  try { return !sessionStorage.getItem(CHAVE_PACOTINHO_DEPOIS); } catch { return true; }
}

/** Fim da introdução (boas-vindas, preferências e grade): o pacotinho fecha o cadastro antes do mapa. */
export function irDepoisDaIntro(): void {
  irPara(pacotinhoPendente() ? 'pacotinho' : '', {substituir: true});
}
