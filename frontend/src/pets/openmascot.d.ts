/* Tipos mínimos do OpenMascot (MIT, openmascot.js empacotado aqui): só o que o app usa. */
export interface Personagem {id: string; name: string; svg: string; [outros: string]: unknown}
export interface OpcoesPlayer {lookAtPointer?: boolean; padding?: number; autoplay?: boolean; speed?: number}
export class MascotPlayer {
  constructor(alvo: HTMLElement, personagem: Personagem, opcoes?: OpcoesPlayer);
  start(): void;
  stop(): void;
  play(clip: string, opcoes?: unknown): void;
  trackPointer(ligado: boolean): void;
  destroy(): void;
}
export const library: Record<string, unknown>;
