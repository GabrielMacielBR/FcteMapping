/* Preferências guardadas neste aparelho (localStorage), com try/catch: em aba anônima ou com
   o armazenamento bloqueado, valem só enquanto a página estiver aberta. */
import {useCallback, useEffect, useState} from 'react';

const memoria = new Map<string, unknown>();

export function ler<T>(chave: string, padrao: T): T {
  try {
    const v = localStorage.getItem(chave);
    return v === null ? (memoria.has(chave) ? memoria.get(chave) as T : padrao) : JSON.parse(v) as T;
  } catch {
    return memoria.has(chave) ? memoria.get(chave) as T : padrao;
  }
}

export function gravar<T>(chave: string, valor: T): void {
  memoria.set(chave, valor);
  try { localStorage.setItem(chave, JSON.stringify(valor)); } catch { /* fica na memória */ }
  // conta.ts sobe as preferências para a conta, se a pessoa entrou.
  dispatchEvent(new CustomEvent('fcte-preferencia', {detail: chave}));
}

export function useGuardado<T>(chave: string, padrao: T): [T, (v: T) => void] {
  const [valor, setValor] = useState<T>(() => ler(chave, padrao));
  const mudar = useCallback((v: T) => { gravar(chave, v); setValor(v); }, [chave]);
  // Outra tela gravou a mesma chave (ex.: a Grade, com o mapa montado por baixo): relê.
  useEffect(() => {
    const reler = (e: Event) => { if ((e as CustomEvent<string>).detail === chave) setValor(ler(chave, padrao)); };
    const outraAba = (e: StorageEvent) => { if (e.key === chave) setValor(ler(chave, padrao)); };
    addEventListener('fcte-preferencia', reler);
    addEventListener('storage', outraAba);
    return () => { removeEventListener('fcte-preferencia', reler); removeEventListener('storage', outraAba); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chave]);
  return [valor, mudar];
}

export const CHAVES = {
  boasVindas: 'fcte-boas-vindas',
  curso: 'fcte-curso',
  interesses: 'fcte-interesses',
  ru: 'fcte-ru-perfil',
  ruPerguntado: 'fcte-ru-perguntado',
  avisos: 'fcte-avisos',
  voz: 'fcte-voz',
  ruCache: 'fcte-ru-cache',
  eventosPerguntado: 'fcte-eventos-perguntado',
  eventosVou: 'fcte-eventos-vou',
  localizacao: 'fcte-localizacao',
  pet: 'fcte-pet',
} as const;

/** "Agora não" no pacotinho: não abre de novo nesta sessão (sessionStorage; volta na próxima, até escolher). */
export const CHAVE_PACOTINHO_DEPOIS = 'fcte-pacotinho-depois';
