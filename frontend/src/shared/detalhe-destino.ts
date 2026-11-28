/* Folha do destino (Figma 11:454): "Detalhes" mostra as outras ações (perguntar ao Milton,
   ver por dentro, enviar, cardápio); cada destino novo abre recolhido. Vale para os dois motores. */
export function instalarDetalhesDestino(aoAbrir?: () => void): void {
  const botao = document.getElementById('d-detalhes');
  const mais = document.getElementById('d-mais');
  const nome = document.getElementById('d-nome');
  if (!botao || !mais || !nome) return;
  const abrir = (sim: boolean) => {
    mais.hidden = !sim;
    botao.setAttribute('aria-expanded', String(sim));
    botao.querySelector('.rotulo')!.textContent = sim ? 'Menos' : 'Detalhes';
  };
  abrir(false);
  botao.addEventListener('click', () => {
    const sim = Boolean(mais.hidden);
    abrir(sim);
    if (sim) aoAbrir?.();
  });
  new MutationObserver(() => abrir(false)).observe(nome, {childList: true, characterData: true, subtree: true});
}
