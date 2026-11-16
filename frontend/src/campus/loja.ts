/* Estado observável mínimo: o controlador do mapa escreve, o React lê (useSyncExternalStore). */
import {useSyncExternalStore} from 'react';

export class Loja<T extends object> {
  private estado: T;
  private readonly ouvintes = new Set<() => void>();

  constructor(inicial: T) {
    this.estado = inicial;
  }

  get = (): T => this.estado;

  set(parcial: Partial<T> | ((atual: T) => Partial<T>)): void {
    const mudanca = typeof parcial === 'function' ? parcial(this.estado) : parcial;
    this.estado = {...this.estado, ...mudanca};
    for (const ouvinte of this.ouvintes) ouvinte();
  }

  assinar = (ouvinte: () => void): (() => void) => {
    this.ouvintes.add(ouvinte);
    return () => { this.ouvintes.delete(ouvinte); };
  };
}

export function useLoja<T extends object>(loja: Loja<T>): T {
  return useSyncExternalStore(loja.assinar, loja.get, loja.get);
}
