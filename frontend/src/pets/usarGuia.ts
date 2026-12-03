/* Guia atual para o React: re-renderiza quando a pessoa escolhe outro pet (pets/guia.ts). */
import {useSyncExternalStore} from 'react';
import {guia, ouvirTrocaDeGuia, type Guia} from './guia.ts';
import {petDoGuia} from './mascote.ts';
import type {PetId} from './index.ts';

export function useGuia(id?: PetId): Guia {
  const atual = useSyncExternalStore(ouvirTrocaDeGuia, petDoGuia);
  return guia(id ?? atual);
}
