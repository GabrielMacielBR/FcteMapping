/* Tipos mínimos do open-bot-avatar (JS vendorizado, MIT) usados pelo Milton. */
export type Avatar = Record<string, unknown>;
export function validateAvatar(definicao: unknown): {ok: true; value: Avatar} | {ok: false; error?: unknown};
export function renderAvatarSvg(definicao: Avatar, opcoes: {color?: string; size?: number; motion?: string; depth?: number}): string;
