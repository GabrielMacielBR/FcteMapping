/* Teclado do celular: publica a área visível de verdade (visualViewport) em variáveis CSS.
   --vv-altura e --vv-topo: a parte da tela que sobra acima do teclado; --teclado: a altura
   dele. body.teclado-aberto enquanto ele estiver aberto. Sem visualViewport, nada muda. */
(() => {
  const vv = window.visualViewport;
  if (!vv) return;
  const raiz = document.documentElement.style;
  let quadro = 0;
  // Com interactive-widget=resizes-content, o iOS recente encolhe a página junto com o teclado
  // (innerHeight cai igual ao visualViewport), então innerHeight - vv.height dá 0. Compara também
  // com a maior altura visível já vista (zera ao girar a tela), e só com um campo de texto focado.
  let alturaCheia = 0;
  const toque = matchMedia('(pointer: coarse)').matches;
  screen.orientation?.addEventListener('change', () => { alturaCheia = 0; pedir(); });
  const campoFocado = () => !!document.activeElement?.matches?.('input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=button]):not([type=submit]), textarea, [contenteditable=""], [contenteditable=true]');
  function medir() {
    quadro = 0;
    if (!campoFocado()) alturaCheia = Math.max(alturaCheia, vv.height + vv.offsetTop, innerHeight);
    const pelaJanela = innerHeight - vv.height - vv.offsetTop;
    const pelaAltura = campoFocado() ? alturaCheia - vv.height - vv.offsetTop : 0;
    // --teclado é só o que o teclado cobre da página (para empurrar folhas fixas); se a página já
    // encolheu, ele é 0 e não empurra duas vezes. A classe vale nos dois casos.
    const cobre = Math.max(0, Math.round(pelaJanela));
    raiz.setProperty('--vv-altura', `${Math.round(vv.height)}px`);
    raiz.setProperty('--vv-topo', `${Math.round(vv.offsetTop)}px`);
    raiz.setProperty('--teclado', `${cobre}px`);
    // Tela de toque + campo de texto focado = teclado na tela, mesmo quando as medidas não mostram.
    const toqueComCampo = toque && campoFocado();
    document.body?.classList.toggle('teclado-aberto', toqueComCampo || Math.max(pelaJanela, pelaAltura) > 120);
  }
  const pedir = () => { if (!quadro) quadro = requestAnimationFrame(medir); };
  vv.addEventListener('resize', pedir);
  vv.addEventListener('scroll', pedir);
  // Campo focado: garante que ele fique à vista quando o teclado termina de abrir.
  addEventListener('focusout', () => setTimeout(pedir, 50));
  addEventListener('focusin', pedir);
  addEventListener('resize', pedir);
  addEventListener('focusin', (e) => {
    if (!e.target.matches?.('input, textarea')) return;
    setTimeout(() => { pedir(); e.target.scrollIntoView?.({block: 'nearest'}); }, 300);
  });
  medir();
})();
