/* O nome do guia é o do pet: o Milton é a baratinha; quem escolheu outro bicho no pacotinho
   conversa com ele (a Capitu, o Lobato...). Antes da escolha, o guia é o pet padrão (petDoGuia).
   Aqui ficam o nome com artigo e contrações, para os textos do app ("Pergunte pro Milton",
   "Recomendação da Capitu"). O hook do React fica em usarGuia.ts (este arquivo não puxa o React). */
import {CHAVES} from '../app/armazem.ts';
import {petPorId, type PetId} from './index.ts';
import {petDoGuia} from './mascote.ts';

export interface Guia {
  id: PetId; nome: string;
  o: string; O: string; do: string; ao: string; pro: string; com: string;
  /** "Ele" / "Ela" */
  ele: string;
}

const cache = new Map<PetId, Guia>();
export function guia(id: PetId = petDoGuia()): Guia {
  let g = cache.get(id);
  if (g) return g;
  const pet = petPorId(id)!;
  const a = pet.artigo === 'a', n = pet.nome;
  g = {id, nome: n, o: `${pet.artigo} ${n}`, O: `${a ? 'A' : 'O'} ${n}`, do: `${a ? 'da' : 'do'} ${n}`, ao: `${a ? 'à' : 'ao'} ${n}`,
    pro: `${a ? 'pra' : 'pro'} ${n}`, com: `com ${pet.artigo} ${n}`, ele: a ? 'Ela' : 'Ele'};
  cache.set(id, g);
  return g;
}

export const ouvirTrocaDeGuia = (f: () => void) => {
  const h = (e: Event) => { if ((e as CustomEvent<string>).detail === CHAVES.pet) f(); };
  addEventListener('fcte-preferencia', h);
  return () => removeEventListener('fcte-preferencia', h);
};

/** Para o que é montado fora do React: chama `f` agora e a cada troca de pet. */
export function aoTrocarGuia(f: (g: Guia) => void): void {
  f(guia());
  ouvirTrocaDeGuia(() => f(guia()));
}

/** HTML estático: [data-guia="o|do|ao|pro|com|nome"] recebe o texto; [data-guia-aria] é um modelo
    de aria-label com {o}, {com}... ("Falar {com}, guia do campus"). */
export function preencherGuia(raiz: ParentNode = document): void {
  aoTrocarGuia((g) => {
    const valores = g as unknown as Record<string, string>;
    for (const el of raiz.querySelectorAll<HTMLElement>('[data-guia]')) el.textContent = valores[el.dataset.guia!] ?? g.nome;
    for (const el of raiz.querySelectorAll<HTMLElement>('[data-guia-aria]'))
      el.setAttribute('aria-label', el.dataset.guiaAria!.replace(/\{(\w+)\}/g, (_, k: string) => valores[k] ?? g.nome));
  });
}
