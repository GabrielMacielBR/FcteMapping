/* Um pet animado (OpenMascot) num <div>. `gesto` toca uma animação da biblioteca cada vez que
   `vez` muda; `seguir` faz o pet olhar para o ponteiro. Com movimento reduzido, fica parado. */
import {useEffect, useRef} from 'react';
import {carregarPet, carregarPlayer, type PetId} from './index.ts';
import type {MascotPlayer} from './openmascot.js';

const reduzido = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function PetVivo({id, gesto, vez = 0, seguir = true, className = ''}: {id: PetId; gesto?: string; vez?: number; seguir?: boolean; className?: string}) {
  const alvo = useRef<HTMLDivElement>(null);
  const player = useRef<MascotPlayer | null>(null);
  // O gesto pedido antes do bicho terminar de carregar toca assim que ele aparece.
  const pedido = useRef({gesto, vez});
  useEffect(() => { pedido.current = {gesto, vez}; });

  useEffect(() => {
    let vivo = true;
    void Promise.all([carregarPlayer(), carregarPet(id)]).then(([Player, personagem]) => {
      if (!vivo || !alvo.current) return;
      const p = new Player(alvo.current, personagem, {lookAtPointer: seguir && !reduzido(), padding: 6, autoplay: !reduzido()});
      player.current = p;
      // Parado (movimento reduzido), o SVG ainda precisa de um quadro desenhado.
      if (reduzido()) { p.start(); requestAnimationFrame(() => p.stop()); }
      else if (pedido.current.gesto && pedido.current.vez) p.play(pedido.current.gesto);
    });
    return () => { vivo = false; player.current?.destroy(); player.current = null; };
  }, [id, seguir]);

  useEffect(() => {
    if (gesto && vez && player.current && !reduzido()) player.current.play(gesto);
  }, [gesto, vez]);

  return <div ref={alvo} className={`pet-vivo ${className}`} aria-hidden="true" />;
}
