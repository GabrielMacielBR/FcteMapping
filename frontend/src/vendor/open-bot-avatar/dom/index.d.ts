import type {Avatar} from '../index.js';
export interface AvatarMontado {
  update(opcoes: {mood?: string; lookAt?: unknown}): void;
  destroy(): void;
}
export function mountAvatar(el: HTMLElement, opcoes: {definition: Avatar; color?: string; followPointer?: boolean; depth?: number; label?: string}): AvatarMontado;
