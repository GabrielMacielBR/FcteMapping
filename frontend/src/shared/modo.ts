/* Modos do app, lidos uma vez ao abrir.
   - Modo leve: desligado por padrão (decisão de 28/11: o mapa 3D roda bem no celular). A pessoa
     liga na primeira abertura ou no Perfil (localStorage "mapa-leve" = "sim").
   - Modo dev: ajustes de desenvolvimento do mapa (motor, simulador de hora e clima, botões) e a
     Coleta no Perfil. Liga com ?dev=1 (fica guardado neste aparelho) e desliga com ?dev=0.
   - Modo avançado: mostra o lado técnico das respostas do Milton (fontes, sistema que respondeu,
     registro da consulta). Desligado, o Milton fica leve e amigável (docs/MILTON_PERSONA.md).
     Liga no Perfil ou junto com o modo dev. Muda na hora: o CSS esconde tudo que tem a classe
     `.tecnico` enquanto <html> não tiver o atributo data-avancado. */
import '../styles/milton-amigavel.css';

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

const CHAVE_AVANCADO = 'fcte-avancado';

export function modoAvancado(): boolean {
  return MODO_DEV || ler(CHAVE_AVANCADO) === '1';
}

export function definirModoAvancado(sim: boolean): void {
  gravar(CHAVE_AVANCADO, sim ? '1' : null);
  aplicarAvancado();
  dispatchEvent(new CustomEvent('fcte-avancado', {detail: modoAvancado()}));
}

function aplicarAvancado(): void {
  if (typeof document !== 'undefined') document.documentElement.toggleAttribute('data-avancado', modoAvancado());
}
aplicarAvancado();
