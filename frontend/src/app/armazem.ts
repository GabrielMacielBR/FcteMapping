/* Preferências guardadas neste aparelho (localStorage), com try/catch: em aba anônima ou com
   o armazenamento bloqueado, valem só enquanto a página estiver aberta. */
import {useCallback, useState} from 'react';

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
} as const;
