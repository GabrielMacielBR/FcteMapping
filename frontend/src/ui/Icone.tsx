/* Ícones do app. Ações de interface ("acoes/...") em traço de 2 px na cor do texto
   (icones-linha.ts); o resto são as ilustrações do Figma (badges, clima, prédios, Milton) em
   src/ui/figma. <Icone nome="acoes/buscar" /> ; <Icone nome="badges/ru" tamanho={28} />.
   Decorativos por padrão (alt vazio): o texto ao lado diz o que é. */
import {urlFigma} from './figma-urls.ts';
import {miolo, temIconeLinha} from './icones-linha.ts';

export const urlIcone = urlFigma;

export function Icone({nome, tamanho = 24, rotulo = '', className = ''}: {nome: string; tamanho?: number; rotulo?: string; className?: string}) {
  const acao = nome.startsWith('acoes/') ? nome.slice(6) : '';
  if (acao && temIconeLinha(acao)) {
    return (
      <svg className={`icone ic-linha ${className}`} width={tamanho} height={tamanho} viewBox="0 0 24 24" fill="none" stroke="currentColor"
        strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" role={rotulo ? 'img' : undefined} aria-label={rotulo || undefined}
        aria-hidden={rotulo ? undefined : true} focusable="false" dangerouslySetInnerHTML={{__html: miolo(acao)}} />
    );
  }
  const url = urlFigma(nome);
  if (!url) return null;
  return <img className={`icone ${className}`} src={url} width={tamanho} height={tamanho} alt={rotulo} aria-hidden={rotulo ? undefined : true} draggable={false} />;
}
