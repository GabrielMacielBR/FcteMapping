/* Ícone e cor de cada prédio do campus, para as badges no mapa e a lista do painel.
   O tipo sai do id (predio) ou do nome; o que não for reconhecido vira "prédio". */

import type {Props} from '../shared/tipos.ts';
import {FIGMA_DE, imgFigma} from '../ui/figma-urls.ts';

export interface TipoPredio {rotulo: string; cor: string; icone: string}

const svg = (d: string, extra = '') => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"${extra}>${d}</svg>`;

export const TIPOS_PREDIO: Record<string, TipoPredio> = {
  ensino: {rotulo: 'Ensino', cor: '#1767b3', icone: svg('<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11v5c3 2.5 9 2.5 12 0v-5"/><path d="M22 9v6"/>')},
  restaurante: {rotulo: 'Restaurante', cor: '#d9822b', icone: svg('<path d="M7 3v8M5 3v5a2 2 0 004 0V3M7 11v10"/><path d="M17 21V3c-2.2 1.4-3 4-3 7v3h3"/>')},
  laboratorio: {rotulo: 'Laboratório', cor: '#7b4fc9', icone: svg('<path d="M9 3h6M10 3v6L4.5 18.5A1.6 1.6 0 006 21h12a1.6 1.6 0 001.5-2.5L14 9V3"/><path d="M7.5 15h9"/>')},
  oficina: {rotulo: 'Oficina', cor: '#6b7a8c', icone: svg('<path d="M14.7 6.3a4 4 0 00-5.4 5.2L3.6 17.2a1.9 1.9 0 002.7 2.7l5.7-5.7a4 4 0 005.2-5.4l-2.4 2.4-2.3-.4-.4-2.3z"/>')},
  energia: {rotulo: 'Energia', cor: '#e2a400', icone: svg('<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>')},
  foguete: {rotulo: 'Foguetes', cor: '#c8402e', icone: svg('<path d="M12 2c3.5 2.5 5 6 5 10l-2 4H9l-2-4c0-4 1.5-7.5 5-10z"/><circle cx="12" cy="9.5" r="1.8"/><path d="M9 16l-2.5 4M15 16l2.5 4M12 16v5"/>')},
  esporte: {rotulo: 'Esporte', cor: '#1e8a50', icone: svg('<circle cx="12" cy="12" r="9"/><path d="M3.5 9.5c4 1 13 1 17 0M3.5 14.5c4-1 13-1 17 0M12 3c-3 3-3 15 0 18M12 3c3 3 3 15 0 18"/>')},
  container: {rotulo: 'Containers', cor: '#0f8a8a', icone: svg('<path d="M3 7l9-4 9 4v10l-9 4-9-4z"/><path d="M3 7l9 4 9-4M12 11v10M7.5 5v10M16.5 5v10"/>')},
  inovacao: {rotulo: 'Inovação', cor: '#e0533f', icone: svg('<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 00-3.6 10.8c.7.6 1.1 1.4 1.1 2.2h5c0-.8.4-1.6 1.1-2.2A6 6 0 0012 3z"/>')},
  garagem: {rotulo: 'Garagem', cor: '#4c5a6b', icone: svg('<path d="M3 21V9l9-5 9 5v12"/><path d="M7 21v-6h10v6M7 18h10"/>')},
  predio: {rotulo: 'Prédio', cor: '#5a6b80', icone: svg('<path d="M4 21V5l8-2 8 2v16"/><path d="M9 21v-4h6v4M8 8h2M14 8h2M8 12h2M14 12h2"/>')},
};

const REGRAS: [RegExp, string][] = [
  [/^(ued|uac)$|ensino|acad[eê]mic|aula/, 'ensino'],
  [/^ru$|\bru\b|restaurante|refeit/, 'restaurante'],
  [/foguete|rocket/, 'foguete'],
  [/ldtea|energia|subesta|gerador|biog[aá]s|hidrog|solar|el[eé]tric/, 'energia'],
  [/quadra|esport|gin[aá]sio|campo/, 'esporte'],
  [/container/, 'container'],
  [/empresa|j[uú]nior|cocreation|cocria|inova|incubad|salar/, 'inovacao'],
  [/garagem|estaciona/, 'garagem'],
  [/oficina|fundi[cç]|solda|usinag|galp/, 'oficina'],
  [/lab|laborat/, 'laboratorio'],
];

const semAcento = (t: string) => (t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function tipoDoPredio(props: Props = {}): TipoPredio & {tipo: string} {
  const chave = semAcento(`${props.predio || ''}`);
  const nome = semAcento(`${props.nome || ''} ${props.titulo || ''}`);
  const comFigma = (tipo: string) => ({tipo, ...TIPOS_PREDIO[tipo], icone: imgFigma(FIGMA_DE[tipo], 24) || TIPOS_PREDIO[tipo].icone});
  for (const [re, tipo] of REGRAS) if (re.test(chave) || re.test(nome)) return comFigma(tipo);
  if (props.tipo === 'quadra') return comFigma('esporte');
  return comFigma('predio');
}
