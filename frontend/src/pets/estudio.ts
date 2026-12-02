/* Estúdio dos pets (novomascotes.html, só no `npm run dev`): cada bicho com os gestos da biblioteca. */
import {PETS, carregarPet, carregarPlayer} from './index.ts';

const GESTOS: Record<string, string> = {idle: 'Descansar', wave: 'Acenar', listen: 'Ouvir', think: 'Pensar', 'emote-happy': 'Feliz',
  'emote-celebrate': 'Comemorar', 'emote-inlove': 'Apaixonado', 'emote-sad': 'Triste', 'emote-surprised': 'Surpresa',
  'emote-sleepy': 'Cochilar', 'dance-bop': 'Dançar'};

const main = document.querySelector('main')!;
const Player = await carregarPlayer();
for (const pet of PETS) {
  const h = document.createElement('h1'); h.textContent = pet.nome;
  const p = document.createElement('p'); p.textContent = `${pet.especie}. ${pet.frase}`;
  const palco = document.createElement('div'); palco.className = 'palco-bicho';
  const poses = document.createElement('div'); poses.className = 'poses-bicho'; poses.setAttribute('role', 'group');
  main.append(h, p, palco, poses);
  const player = new Player(palco, await carregarPet(pet.id), {lookAtPointer: true, padding: 8});
  for (const [clip, rotulo] of Object.entries(GESTOS)) {
    const b = document.createElement('button'); b.textContent = rotulo; b.onclick = () => player.play(clip); poses.append(b);
  }
}
