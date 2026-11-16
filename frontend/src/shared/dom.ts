/* Acesso ao DOM das páginas imperativas (coleta, planta, editor).

   `$` devolve o elemento como `El`: a interseção dos tipos de elemento que essas páginas
   usam por id (campo, lista, botão, imagem, diálogo...). Assim `.value`, `.checked`,
   `.showModal()` e afins são verificados pelo nome sem um cast em cada linha. Um id que não
   existe ainda quebra em tempo de execução, como antes. */
export type El = HTMLElement & HTMLInputElement & HTMLTextAreaElement & HTMLButtonElement & HTMLAnchorElement
  & HTMLImageElement & HTMLDialogElement & HTMLFormElement & HTMLVideoElement & HTMLDetailsElement & HTMLOutputElement;

export const $ = (id: string): El => document.getElementById(id) as El;

/* JSON vindo do servidor (/api/...): formato definido em backend/schemas.py. */
export type Json = any;

type Filho = Node | string | null | undefined | false | Filho[];
type Atributos = Record<string, string | number | boolean | null | undefined | ((ev: Event) => void)>;

/* Cria um elemento: `class`, atributos e `on<evento>`. Texto entra sempre como texto. */
export function el(tag: string, props: Atributos = {}, ...children: Filho[]): El {
  const node = document.createElement(tag) as El;
  for (const [key, value] of Object.entries(props)) {
    if (key === 'class') node.className = String(value);
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
    else if (value !== undefined && value !== null && value !== false) node.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of (children as unknown[]).flat(Infinity) as (Node | string | null | undefined | false)[]) {
    if (child !== null && child !== undefined && child !== false) node.append(child);
  }
  return node;
}

/* Mensagem de um erro capturado (catch recebe `unknown`). */
export const msg = (erro: unknown): string => (erro instanceof Error ? erro.message : String(erro));
