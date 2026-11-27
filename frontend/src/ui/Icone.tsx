/* Ícones ilustrados do Figma (cor da paleta, contorno marrom, borda creme), em src/ui/figma.
   <Icone nome="acoes/buscar" /> ; <Icone nome="badges/ru" tamanho={28} />.
   Decorativos por padrão (alt vazio): o texto ao lado diz o que é. */
const URLS = import.meta.glob('./figma/**/*.svg', {query: '?url', import: 'default', eager: true}) as Record<string, string>;
const MAPA: Record<string, string> = {};
for (const [caminho, url] of Object.entries(URLS)) MAPA[caminho.replace('./figma/', '').replace('.svg', '')] = url;

export const urlIcone = (nome: string): string => MAPA[nome] || '';

export function Icone({nome, tamanho = 24, rotulo = '', className = ''}: {nome: string; tamanho?: number; rotulo?: string; className?: string}) {
  const url = MAPA[nome];
  if (!url) return null;
  return <img className={`icone ${className}`} src={url} width={tamanho} height={tamanho} alt={rotulo} aria-hidden={rotulo ? undefined : true} draggable={false} />;
}
