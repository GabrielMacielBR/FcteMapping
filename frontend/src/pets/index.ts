/* Os pets do Cerrado (OpenMascot, no esquema do Pip): o catálogo do pacotinho e da tela de perfil.
   Os desenhos ficam carregados sob demanda (carregarPet), fora do pacote principal do app. */
import type {Personagem} from './openmascot.js';

export type PetId = 'capi' | 'bia' | 'guara' | 'tami' | 'bolinha';

export interface Pet {
  id: PetId; nome: string; especie: string; frase: string;
  /** cores da carta: fundo e tinta (texto e detalhes) */
  carta: {fundo: string; fundo2: string; tinta: string};
}

export const PETS: readonly Pet[] = [
  {id: 'capi', nome: 'Capi', especie: 'Capivara', frase: 'Tranquila, topa tudo e conhece cada lago do campus.', carta: {fundo: '#f3d8b4', fundo2: '#e7b37f', tinta: '#5e3a26'}},
  {id: 'bia', nome: 'Bia', especie: 'Baratinha', frase: 'Sobrevive a qualquer semana de provas.', carta: {fundo: '#ead2c4', fundo2: '#c99581', tinta: '#4a2a20'}},
  {id: 'guara', nome: 'Guará', especie: 'Lobo-guará', frase: 'Pernas compridas pra chegar na aula a tempo.', carta: {fundo: '#f8d2b0', fundo2: '#ec9a62', tinta: '#5c2810'}},
  {id: 'tami', nome: 'Tami', especie: 'Tamanduá-bandeira', frase: 'Focinho certeiro pra achar qualquer sala.', carta: {fundo: '#e4ddd0', fundo2: '#b9ab95', tinta: '#3a302a'}},
  {id: 'bolinha', nome: 'Bolinha', especie: 'Tatu-bola', frase: 'Pequeno, redondo e com a casca dura.', carta: {fundo: '#f1dfb9', fundo2: '#d7b27a', tinta: '#5a3d26'}},
];

export const petPorId = (id: string | null | undefined): Pet | undefined => PETS.find((p) => p.id === id);

const MODULOS: Record<PetId, () => Promise<{default: Personagem}>> = {
  capi: () => import('./capi.js'),
  bia: () => import('./bia.js'),
  guara: () => import('./guara.js'),
  tami: () => import('./tamandua.js'),
  bolinha: () => import('./tatu.js'),
};

export const carregarPet = (id: PetId): Promise<Personagem> => MODULOS[id]().then((m) => m.default);
export const carregarPlayer = () => import('./openmascot.js').then((m) => m.MascotPlayer);
