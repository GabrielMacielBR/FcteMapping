/* O pet escolhido no pacotinho assume o lugar do Milton em todo o app: o componente <Milton>,
   os retratos pequenos (busca, dicas, conversa), o carregamento e o boneco que anda na rota.
   Os humores e gestos que o app já emite (milton-humor, milton-gesto) viram animações da
   biblioteca do OpenMascot. Sem pet escolhido, nada muda (fica o Milton). */
import {CHAVES, ler} from '../app/armazem.ts';
import {carregarPet, carregarPlayer, petPorId, type PetId} from './index.ts';
import type {MascotPlayer} from './openmascot.js';

/** O pet desta pessoa, ou null se ainda não escolheu. */
export const petAtual = (): PetId | null => petPorId(ler<string | null>(CHAVES.pet, null))?.id ?? null;

const reduzido = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

interface Anima {clip: string; loop?: boolean}
/** Humores do app -> animação. Os que duram (pensando, ouvindo...) ficam em laço até o próximo. */
const HUMOR: Record<string, Anima> = {
  neutro: {clip: 'idle'}, idle: {clip: 'idle'},
  feliz: {clip: 'emote-happy'}, happy: {clip: 'emote-happy'}, comemorando: {clip: 'emote-celebrate'},
  pensando: {clip: 'think', loop: true}, thinking: {clip: 'think', loop: true},
  apontando: {clip: 'point-right'}, pointing: {clip: 'point-right'},
  ouvindo: {clip: 'listen', loop: true}, listening: {clip: 'listen', loop: true},
  falando: {clip: 'nod-yes', loop: true}, speaking: {clip: 'nod-yes', loop: true},
  trabalhando: {clip: 'dance-bop', loop: true}, working: {clip: 'dance-bop', loop: true},
  erro: {clip: 'wrong'}, confuso: {clip: 'emote-confused'}, offline: {clip: 'emote-sad'}, triste: {clip: 'emote-sad'},
  surpreso: {clip: 'emote-surprised'}, dormindo: {clip: 'emote-sleepy', loop: true}, sleeping: {clip: 'emote-sleepy', loop: true},
};
/** Gestos do Milton (milton3d/capivara.ts) -> animação. */
const GESTO: Record<string, Anima> = {
  comemorar: {clip: 'emote-celebrate'}, acenar: {clip: 'wave'}, pular: {clip: 'jump'}, apontar: {clip: 'point-right'},
  virar: {clip: 'turn-around'}, sim: {clip: 'nod-yes'}, nao: {clip: 'shake-no'}, andar: {clip: 'dance-hop', loop: true},
};

export interface PetMontado {humor(h: string): void; gesto(g: string): void; destruir(): void}

// O pet da barra/folha inicial (global) responde ao humor e aos gestos do app inteiro.
const globais = new Set<PetMontado>();
addEventListener('milton-humor', (e) => { for (const g of globais) g.humor(String((e as CustomEvent<string>).detail || 'neutro')); });
addEventListener('milton-gesto', (e) => { for (const g of globais) g.gesto(String((e as CustomEvent<string>).detail || '')); });

const carregar = (id: PetId) => Promise.all([carregarPlayer(), carregarPet(id)]);

/** Põe o pet animado dentro de `el`. `parado`: um quadro só (lugares pequenos e listas). */
export function montarPet(el: HTMLElement, {humor = 'neutro', global = false, interativo = true, parado = false}:
  {humor?: string; global?: boolean; interativo?: boolean; parado?: boolean} = {}): PetMontado | null {
  const id = petAtual();
  if (!id) return null;
  let player: MascotPlayer | null = null, vivo = true, atual = humor;
  const quieto = parado || reduzido();
  const tocar = (a: Anima | undefined) => { if (a && player && !quieto) player.play(a.clip, a.loop ? {loop: true} : undefined); };
  el.classList.add('pet-mascote');
  void carregar(id).then(([Player, personagem]) => {
    if (!vivo) return;
    el.replaceChildren();
    player = new Player(el, personagem, {lookAtPointer: interativo && !quieto, padding: 4, autoplay: !quieto});
    if (atual !== 'neutro') tocar(HUMOR[atual]);
  }).catch((e) => console.warn('Pet indisponível', e));
  const api: PetMontado = {
    humor(h) { atual = h; tocar(HUMOR[h] || HUMOR.neutro); },
    gesto(g) { if (g === 'parar') tocar(HUMOR[atual] || HUMOR.neutro); else tocar(GESTO[g]); },
    destruir() { vivo = false; globais.delete(api); player?.destroy(); player = null; el.classList.remove('pet-mascote'); },
  };
  if (global) globais.add(api);
  return api;
}

/* ---------- retrato parado, como texto HTML (busca, dicas e listas montadas fora do React) ---------- */

const retratos = new Map<PetId, string>();
let preparando: Promise<void> | null = null;

function prepararRetrato(id: PetId): Promise<void> {
  preparando ??= carregar(id).then(([Player, personagem]) => {
    const caixa = document.createElement('div');
    caixa.style.cssText = 'position:fixed;left:-10000px;top:0;width:160px;height:160px;pointer-events:none';
    document.body.append(caixa);
    const p = new Player(caixa, personagem, {autoplay: false, padding: 4});
    retratos.set(id, caixa.querySelector('svg')?.outerHTML || '');
    p.destroy(); caixa.remove();
    // Os retratos que já estavam na tela, ainda vazios, ganham o desenho.
    for (const el of document.querySelectorAll<HTMLElement>('.pet-retrato:empty')) el.innerHTML = retratos.get(id) || '';
  }).finally(() => { preparando = null; });
  return preparando;
}

/** Retrato do pet para `innerHTML`, ou null se não há pet (aí vale o retrato do Milton). */
export function retratoPet(tamanho: number): string | null {
  const id = petAtual();
  if (!id) return null;
  const svg = retratos.get(id);
  if (svg === undefined) void prepararRetrato(id);
  return `<span class="pet-retrato" style="width:${tamanho}px;height:${tamanho}px" aria-hidden="true">${svg ?? ''}</span>`;
}

// Escolheu o pet agora (pacotinho): os retratos do Milton que já estavam na tela viram o pet.
addEventListener('fcte-preferencia', (e) => {
  if ((e as CustomEvent<string>).detail !== CHAVES.pet || !petAtual()) return;
  for (const img of document.querySelectorAll<HTMLImageElement>('img.milton-retrato')) {
    const novo = retratoPet(Number(img.getAttribute('width')) || img.clientWidth || 40);
    if (novo) img.outerHTML = novo;
  }
});
