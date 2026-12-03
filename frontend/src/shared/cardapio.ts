/* Cardápio do RU de agora (GET /api/ru/cardapio, sem parâmetros), lido uma vez e dividido entre o
   cartão do RU, a recomendação do Milton e a aba do Milton: antes cada um fazia a própria busca
   ao abrir o app. Guarda por 1 minuto; erro não fica guardado. */
let guardado: {em: number; dados: Promise<unknown | null>} | null = null;

export function cardapioAgora<T = unknown>(): Promise<T | null> {
  if (guardado && Date.now() - guardado.em < 60_000) return guardado.dados as Promise<T | null>;
  const dados = fetch('/api/ru/cardapio', {credentials: 'same-origin'}).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  guardado = {em: Date.now(), dados};
  void dados.then((d) => { if (d === null) guardado = null; });
  return dados as Promise<T | null>;
}
