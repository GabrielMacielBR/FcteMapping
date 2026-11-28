/* Ícones ilustrados do Figma (cor da paleta, contorno marrom, borda creme), em src/ui/figma.
   <Icone nome="acoes/buscar" /> ; <Icone nome="badges/ru" tamanho={28} />.
   Decorativos por padrão (alt vazio): o texto ao lado diz o que é. */
import {urlFigma} from './figma-urls.ts';

export const urlIcone = urlFigma;

export function Icone({nome, tamanho = 24, rotulo = '', className = ''}: {nome: string; tamanho?: number; rotulo?: string; className?: string}) {
  const url = urlFigma(nome);
  if (!url) return null;
  return <img className={`icone ${className}`} src={url} width={tamanho} height={tamanho} alt={rotulo} aria-hidden={rotulo ? undefined : true} draggable={false} />;
}
