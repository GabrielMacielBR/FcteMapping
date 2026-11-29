/* Ícone de um ambiente para listas e rótulos: o do Figma quando existe (src/ui/figma), senão o
   desenho antigo de ambientes.ts (rampa). Fica fora de ambientes.ts porque os Web Workers usam
   ambientes.ts e não devem carregar as URLs dos ícones. */
import {ICONES} from './ambientes.ts';
import {FIGMA_DE, imgIlustracao} from '../ui/figma-urls.ts';

export function iconeHtml(chave: string | undefined, px = 24): string {
  if (!chave) return '';
  const nome = FIGMA_DE[chave];
  return (nome && imgIlustracao(nome, px)) || ICONES[chave] || '';
}
