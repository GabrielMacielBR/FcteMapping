/* Tipos de ambiente: nome, cor e altura do bloco no 3D, ícone do rótulo.
   Usado pelo mapa interno (planta) e pelo mapa do campus, para a
   mesma sala aparecer igual nos dois. */
import {FIGMA_DE, imgFigma} from '../ui/figma-urls.ts';
import type {Props} from './tipos.ts';

export interface Categoria {
  nome: string;
  um: string;
  cor: string;
  altura: number;
  icone?: string;
}

// Altura em metros: salas sobem como blocos, corredor e jardim ficam rentes ao piso.
// Ícone: todo lugar com função tem badge do Figma (figma-urls.ts); áreas abertas (DISCRETOS) ficam só com o nome.
export const CATEGORIAS: Record<string, Categoria> = {
  sala:        {nome: 'Salas', um: 'Sala',          cor: '#f2d39c', altura: 2.4, icone: 'sala'},
  laboratorio: {nome: 'Laboratórios', um: 'Laboratório',   cor: '#a3c4ec', altura: 2.4, icone: 'laboratorio'},
  banheiro:    {nome: 'Banheiros', um: 'Banheiro',      cor: '#7ccdbd', altura: 2.4, icone: 'wc'},
  // Escada fica rente ao piso: os degraus sobem por cima dela (camada 'degraus').
  escada:      {nome: 'Escadas', um: 'Escada',        cor: '#f29a6c', altura: 0.2, icone: 'escada'},
  elevador:    {nome: 'Elevador', um: 'Elevador',       cor: '#e2706f', altura: 2.8, icone: 'elevador'},
  rampa:       {nome: 'Rampas', um: 'Rampa',            cor: '#f6c177', altura: 0.7, icone: 'rampa'},
  convivencia: {nome: 'Cantina e copa', um: 'Convivência', cor: '#f3a8bf', altura: 2.4, icone: 'cafe'},
  servico:     {nome: 'Apoio técnico', um: 'Apoio técnico',  cor: '#cbc3dc', altura: 2.4, icone: 'oficina'},
  circulacao:  {nome: 'Circulação', um: 'Circulação',     cor: '#fbf8f1', altura: 0.2},
  jardim:      {nome: 'Jardins', um: 'Jardim',        cor: '#a8d08d', altura: 0.45},
  patio:       {nome: 'Pátios', um: 'Pátio',         cor: '#e7dfcd', altura: 0.2},
  // Espaço fechado sem carimbo na planta: bloco cinza até alguém dar nome.
  outro:       {nome: 'A validar', um: 'Ambiente a validar', cor: '#d4d0c8', altura: 2.4, icone: 'predio'},
};
export const DISCRETOS = new Set(['circulacao', 'jardim', 'patio']);

// A seleção muda a cor do piso sem elevar corredores sobre rampas ou escadas.
export function elevacaoSelecao(): unknown[] {
  return ['case', ['all', ['boolean', ['feature-state', 'sel'], false], ['!', ['has', 'altura_m']],
    ['!', ['in', ['get', 'categoria'], ['literal', [...DISCRETOS, 'rampa', 'escada']]]]], 0.8, 0];
}

// Mesma cota dos blocos 3D, incluindo o andar e o realce da seleção.
export function alturaDoRotulo(p: Props, meta: Props, selecionado = false): number {
  const topo = p.rampa_id ? CATEGORIAS.circulacao.altura
    : (p.altura_m ?? infoDe(p).altura);
  const realce = selecionado && p.altura_m == null
    && ![...DISCRETOS, 'rampa', 'escada'].includes(p.categoria) ? .8 : 0;
  return (meta.referencia_vertical_m || 0) + p.andar * (meta.pe_direito || 4.1)
    + .12 + topo + realce;
}

/** Ícone de um ambiente: o do Figma quando existe (src/ui/figma), senão o desenho antigo (rampa). */
export function iconeHtml(chave: string | undefined, px = 24): string {
  if (!chave) return '';
  const nome = FIGMA_DE[chave];
  return (nome && imgFigma(nome, px)) || ICONES[chave] || '';
}

export const ICONES: Record<string, string> = {
  livro: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5.5C9 3.5 5.5 3.5 2 5v14c3.5-1.5 7-1.5 10 .5 3-2 6.5-2 10-.5V5c-3.5-1.5-7-1.5-10 .5zM12 5.5v14M5 8h4M5 11h4M15 8h4M15 11h4"/></svg>',
  wc: '<svg viewBox="0 0 24 24" fill="currentColor"><circle cx="7" cy="4.5" r="2"/><path d="M5 8h4l1 7H8.6l-.4 6H5.8l-.4-6H4z"/><circle cx="17" cy="4.5" r="2"/><path d="M15.2 8h3.6l2.2 8h-2.3l-.5 5h-2.4l-.5-5H13z"/></svg>',
  escada: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linejoin="round"><path d="M3 20h5v-5h5v-5h5V5h3"/></svg>',
  elevador: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 3l4 5H4zM8 21l-4-5h8z"/><rect x="14" y="4" width="7" height="16" rx="1.5" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
  rampa: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="4" r="1.8" fill="currentColor"/><path d="M10 7v6h5l3 5"/><path d="M14 17a5 5 0 11-6-6"/><path d="M3 21l18-6"/></svg>',
  entrada: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 4h5v16h-5"/><path d="M3 12h11M10 8l4 4-4 4"/></svg>',
  cafe: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 9h12v5a5 5 0 01-5 5H9a5 5 0 01-5-5z"/><path d="M16 11h2a2.5 2.5 0 010 5h-2.5M8 3v3M12 3v3"/></svg>',
};


// Hall de acesso é a entrada do prédio: ganha ícone de entrada.
export function infoDe(p: Props): Categoria {
  const info = CATEGORIAS[p.categoria] || CATEGORIAS.outro;
  if (/^biblioteca\b/i.test(p.nome || '')) return {...info, cor: '#8063a5', icone: 'livro'};
  if (p.categoria === 'circulacao' && /acesso/i.test(p.nome || '')) return {...info, cor: '#9fd1c0', icone: 'entrada'};
  return info;
}
