/* Rotas das telas do app, por ?tela= na própria página do mapa (/).
   O # continua com os links do mapa (prédio, sala, rota) e o backend não precisa de rotas
   novas: /?tela=ru, /?tela=eventos/detalhe, /?tela=milton/ouvindo...
   Sem ?tela= é o mapa. Voltar do navegador volta de tela. */
import {useSyncExternalStore} from 'react';

export type Aba = 'mapa' | 'ru' | 'milton' | 'eventos' | 'perfil';

const ouvintes = new Set<() => void>();
const avisar = () => { for (const f of ouvintes) f(); };
addEventListener('popstate', avisar);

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
  if (raiz === 'contribuicoes' || raiz === 'avisos') return 'perfil';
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
