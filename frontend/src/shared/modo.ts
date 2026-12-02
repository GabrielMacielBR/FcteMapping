/* Modos do app, lidos uma vez ao abrir.
   - Modo leve: desligado por padrão (decisão de 28/11: o mapa 3D roda bem no celular). A pessoa
     liga na primeira abertura ou no Perfil (localStorage "mapa-leve" = "sim").
   - Modo dev: ajustes de desenvolvimento do mapa (motor, simulador de hora e clima, botões) e a
     Coleta no Perfil. Liga com ?dev=1 (fica guardado neste aparelho) e desliga com ?dev=0. */
const ler = (k: string): string | null => { try { return localStorage.getItem(k); } catch { return null; } };
const gravar = (k: string, v: string | null) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* sem armazenamento */ } };

export const CHAVE_LEVE = 'mapa-leve';
export const MODO_LEVE = ler(CHAVE_LEVE) === 'sim';

export function definirModoLeve(sim: boolean): void { gravar(CHAVE_LEVE, sim ? 'sim' : 'nao'); }

const CHAVE_DEV = 'fcte-dev';
export const MODO_DEV = (() => {
  const q = new URLSearchParams(location.search).get('dev');
  if (q === '1') gravar(CHAVE_DEV, '1');
  if (q === '0') { gravar(CHAVE_DEV, null); return false; }
  return ler(CHAVE_DEV) === '1';
})();

if (typeof document !== 'undefined') document.documentElement.toggleAttribute('data-dev', MODO_DEV);
