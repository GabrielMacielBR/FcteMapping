/* Modo protótipo: as telas do Figma que ainda não têm backend (grade, eventos, avaliações,
   perfil, notificações, disciplina, próxima aula) usam dados de exemplo (dados.ts).
   No site público elas não aparecem, para ninguém ler dado inventado como real.
   Liga sozinho no `npm run dev`; no site, com ?prototipo=1 (fica guardado neste aparelho)
   e desliga com ?prototipo=0. */
const CHAVE = 'fcte-prototipo';

function ler(): boolean {
  const q = new URLSearchParams(location.search).get('prototipo');
  try {
    if (q === '1') localStorage.setItem(CHAVE, '1');
    if (q === '0') localStorage.removeItem(CHAVE);
    if (q === '0') return false;
    return import.meta.env.DEV || q === '1' || localStorage.getItem(CHAVE) === '1';
  } catch {
    return import.meta.env.DEV || q === '1';
  }
}

export const PROTOTIPO = ler();

export function desligarPrototipo(): void {
  try { localStorage.removeItem(CHAVE); } catch { /* ok */ }
  location.search = '?prototipo=0';
}
