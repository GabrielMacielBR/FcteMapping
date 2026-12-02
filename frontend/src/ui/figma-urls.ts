/* URLs dos ícones exportados do Figma (src/ui/figma), para o React (Icone.tsx) e para o código
   sem React (mapa, listas, clima). Os ícones já vêm coloridos, com contorno e borda creme:
   não precisam de fundo colorido atrás (ver .icone-figma em ui.css). */
// Fora do Vite (testes no Node importando clima.ts), import.meta.glob não existe: fica sem ícones.
import {svgLinha, temIconeLinha} from './icones-linha.ts';

let URLS: Record<string, string> = {};
try { URLS = import.meta.glob('./figma/**/*.svg', {query: '?url', import: 'default', eager: true}) as Record<string, string>; } catch { /* Node */ }
const MAPA: Record<string, string> = {};
for (const [caminho, url] of Object.entries(URLS)) MAPA[caminho.replace('./figma/', '').replace('.svg', '')] = url;

export const urlFigma = (nome: string): string => MAPA[nome] || '';

/** <img> do ícone do Figma como texto HTML (decorativo), ou '' se não existir. */
export function imgFigma(nome: string, px = 24, classe = ''): string {
  // Ações de interface: traço de 2 px na cor do texto (icones-linha.ts).
  if (nome.startsWith('acoes/') && temIconeLinha(nome.slice(6))) return svgLinha(nome.slice(6), px, classe);
  const url = MAPA[nome];
  return url ? `<img class="icone-figma ${classe}" src="${url}" width="${px}" height="${px}" alt="" aria-hidden="true" draggable="false">` : '';
}

/** Sempre a ilustração do Figma (badges de lugar no mapa), mesmo para nomes de ação. */
export function imgIlustracao(nome: string, px = 24, classe = ''): string {
  const url = MAPA[nome];
  return url ? `<img class="icone-figma ${classe}" src="${url}" width="${px}" height="${px}" alt="" aria-hidden="true" draggable="false">` : '';
}

/* Ícones antigos do mapa (shared/ambientes ICONES, clima, prédios) -> ícone do Figma. */
export const FIGMA_DE: Record<string, string> = {
  // ambientes
  wc: 'badges/banheiro', cafe: 'badges/ru', livro: 'badges/aula', sala: 'badges/aula', escada: 'acoes/andares',
  elevador: 'acoes/andares', entrada: 'destaques/local', onibus: 'badges/onibus', evento: 'badges/evento',
  // prédios (predios_icones.ts)
  ensino: 'predios/ensino', restaurante: 'predios/restaurante', laboratorio: 'predios/laboratorio', oficina: 'predios/oficina',
  energia: 'predios/energia', foguete: 'predios/foguetes', esporte: 'predios/esporte', container: 'predios/containers',
  inovacao: 'predios/inovacao', garagem: 'predios/garagem', predio: 'predios/predio',
  // clima
  sol: 'clima/sol', lua: 'clima/lua', 'sol-nuvem': 'clima/sol-e-nuvem', 'lua-nuvem': 'clima/nuvem', nuvem: 'clima/nuvem',
  neblina: 'clima/neblina', chuva: 'clima/chuva', raio: 'clima/tempestade', neve: 'clima/nuvem',
};
