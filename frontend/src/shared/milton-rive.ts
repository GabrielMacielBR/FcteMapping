/* O arquivo do Milton em Rive existe? (Checagem leve: só depois disso o runtime do Rive, 350 KB
   de JS e 2 MB de WebAssembly, é baixado.) */
export const ARQUIVO_MILTON_RIVE = '/assets/milton/milton.riv';
let existe: Promise<boolean> | null = null;
export function temMiltonRive(): Promise<boolean> {
  existe ||= fetch(ARQUIVO_MILTON_RIVE, {method: 'HEAD'})
    .then((r) => r.ok && !/text\/html/.test(r.headers.get('content-type') || ''))
    .catch(() => false);
  return existe;
}
