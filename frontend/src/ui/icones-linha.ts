/* Ícones de ação em traço de 2 px (decisão de 28/11, a mesma regra das abas do Figma:
   "contorno de 2 px, só o ativo ganha cor"). Toda ação de interface (voltar, fechar, GPS,
   microfone, buscar, compartilhar, câmera, 3D, bússola...) usa estes; a ilustração do Figma
   fica para o que é conteúdo: badges de lugar e prédio, clima e o Milton.
   Desenhados em 24×24, traço na cor do texto (currentColor), cantos e pontas arredondados. */

const P: Record<string, string> = {
  voltar: '<path d="M15 5l-7 7 7 7"/>',
  avancar: '<path d="M9 5l7 7-7 7"/>',
  fechar: '<path d="M6 6l12 12M18 6L6 18"/>',
  buscar: '<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
  microfone: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0013 0M12 17.5V21"/>',
  'minha-localizacao': '<path d="M20 4L4 11l7 2 2 7z"/>',
  camera: '<path d="M4 8h3l1.6-2.4h6.8L17 8h3v11H4z"/><circle cx="12" cy="13.2" r="3.4"/>',
  compartilhar: '<path d="M12 15V4M8 7.5L12 3.5l4 4"/><path d="M6 11v8.5h12V11"/>',
  '3d': '<path d="M12 3.5l7.5 4.2v8.6L12 20.5l-7.5-4.2V7.7z"/><path d="M4.5 7.7L12 12l7.5-4.3M12 12v8.5"/>',
  bussola: '<circle cx="12" cy="12" r="8.5"/><path d="M12 5.5l2.4 6.5H9.6z" fill="currentColor"/><path d="M9.6 12h4.8L12 18.5z"/>',
  andares: '<path d="M12 4l8.5 4.5L12 13 3.5 8.5z"/><path d="M3.5 12.5L12 17l8.5-4.5M3.5 16.2L12 20.7l8.5-4.5"/>',
  interior: '<path d="M5 20.5V4.5h11v16M3 20.5h18"/><path d="M13 12.5h.01"/>',
  aproximar: '<path d="M12 5v14M5 12h14"/>',
  afastar: '<path d="M5 12h14"/>',
  inverter: '<path d="M8 4v15M4.5 7.5L8 4l3.5 3.5M16 20V5M12.5 16.5L16 20l3.5-3.5"/>',
  'passo-a-passo': '<path d="M9 6.5h11M9 12h11M9 17.5h11"/><circle cx="4.8" cy="6.5" r=".9" fill="currentColor"/><circle cx="4.8" cy="12" r=".9" fill="currentColor"/><circle cx="4.8" cy="17.5" r=".9" fill="currentColor"/>',
  'ver-rota-inteira': '<path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/>',
  notificacao: '<path d="M6 16.5V11a6 6 0 0112 0v5.5l1.5 1.5h-15z"/><path d="M10 20.5a2.2 2.2 0 004 0"/>',
  estrela: '<path d="M12 3.8l2.5 5.2 5.6.7-4.1 3.9 1 5.6-5-2.7-5 2.7 1-5.6-4.1-3.9 5.6-.7z"/>',
  editar: '<path d="M14.5 5.5l4 4L8.5 19.5H4.5v-4z"/><path d="M12.5 7.5l4 4"/>',
  apagar: '<path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13"/>',
  filtro: '<path d="M4 5h16l-6 7.5v6l-4 2v-8z"/>',
  sair: '<path d="M14 4.5h5.5v15H14"/><path d="M10.5 8l-4 4 4 4M6.5 12H15"/>',
  configuracoes: '<circle cx="12" cy="12" r="3"/><path d="M12 3.5v2.3M12 18.2v2.3M3.5 12h2.3M18.2 12h2.3M6 6l1.6 1.6M16.4 16.4L18 18M6 18l1.6-1.6M16.4 7.6L18 6"/>',
  'modo-escuro': '<path d="M19.5 14.5A8 8 0 019.5 4.5a8 8 0 1010 10z"/>',
  mais: '<circle cx="5.5" cy="12" r="1" fill="currentColor"/><circle cx="12" cy="12" r="1" fill="currentColor"/><circle cx="18.5" cy="12" r="1" fill="currentColor"/>',
  enviar: '<path d="M4.5 12l15-7.5-5 15-2.8-6.2z"/><path d="M11.7 13.3l7.8-8.8"/>',
  check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
  // manobras da rota a pé
  'virar-esquerda': '<path d="M16 20v-7a4 4 0 00-4-4H6"/><path d="M9.5 5.5L6 9l3.5 3.5"/>',
  'virar-direita': '<path d="M8 20v-7a4 4 0 014-4h6"/><path d="M14.5 5.5L18 9l-3.5 3.5"/>',
  'seguir-reto': '<path d="M12 20V4.5M7.5 9L12 4.5 16.5 9"/>',
  entrar: '<path d="M14 4.5h5.5v15H14"/><path d="M9.5 8l4 4-4 4M13.5 12H4.5"/>',
  subir: '<path d="M4 19.5h4.5v-4.5H13v-4.5h4.5V6H20"/>',
  chegada: '<path d="M12 21s-6.5-6.2-6.5-11a6.5 6.5 0 0113 0c0 4.8-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
  inicio: '<circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2.5" fill="currentColor"/>',
};

export const temIconeLinha = (nome: string) => nome in P;

/** SVG inline do ícone de traço (texto HTML). */
export function svgLinha(nome: string, px = 24, classe = ''): string {
  const d = P[nome];
  if (!d) return '';
  return `<svg class="ic-linha ${classe}" width="${px}" height="${px}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${d}</svg>`;
}

/** Só o miolo (para o React montar com dangerouslySetInnerHTML). */
export const miolo = (nome: string) => P[nome] || '';
