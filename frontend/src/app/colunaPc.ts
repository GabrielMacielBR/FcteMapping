/* Computador: o painel do mapa (#painel) fica logo abaixo do bloco do topo (busca, cartão do
   tempo/RU e atalhos), que muda de altura. Publica onde o topo termina em --cp-top-fim
   (mapa.css usa no top do painel); antes era um 128px fixo e os atalhos cobriam o painel. */
function acompanhar(topo: Element): void {
  const raiz = document.documentElement.style;
  const medir = () => raiz.setProperty('--cp-top-fim', `${Math.round(topo.getBoundingClientRect().bottom)}px`);
  new ResizeObserver(medir).observe(topo);
  addEventListener('resize', medir);
  medir();
}

const ja = document.querySelector('.cp-top');
if (ja) acompanhar(ja);
else {
  const espera = new MutationObserver(() => {
    const topo = document.querySelector('.cp-top');
    if (!topo) return;
    espera.disconnect();
    acompanhar(topo);
  });
  espera.observe(document.documentElement, {childList: true, subtree: true});
}
