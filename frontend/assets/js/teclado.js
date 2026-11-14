/* Teclado do celular: publica a área visível de verdade (visualViewport) em variáveis CSS.
   --vv-altura e --vv-topo: a parte da tela que sobra acima do teclado; --teclado: a altura
   dele. body.teclado-aberto enquanto ele estiver aberto. Sem visualViewport, nada muda. */
(() => {
  const vv = window.visualViewport;
  if (!vv) return;
  const raiz = document.documentElement.style;
  let quadro = 0;
  function medir() {
    quadro = 0;
    const teclado = Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop));
    raiz.setProperty('--vv-altura', `${Math.round(vv.height)}px`);
    raiz.setProperty('--vv-topo', `${Math.round(vv.offsetTop)}px`);
    raiz.setProperty('--teclado', `${teclado}px`);
    document.body?.classList.toggle('teclado-aberto', teclado > 120);
  }
  const pedir = () => { if (!quadro) quadro = requestAnimationFrame(medir); };
  vv.addEventListener('resize', pedir);
  vv.addEventListener('scroll', pedir);
  // Campo focado: garante que ele fique à vista quando o teclado termina de abrir.
  addEventListener('focusin', (e) => {
    if (!e.target.matches?.('input, textarea')) return;
    setTimeout(() => { pedir(); e.target.scrollIntoView?.({block: 'nearest'}); }, 300);
  });
  medir();
})();
