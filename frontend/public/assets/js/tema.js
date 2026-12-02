/* Tema claro/escuro, aplicado antes de pintar a página (script comum, não módulo).
   Escolha da pessoa (localStorage 'tema': 'claro' | 'escuro' | 'auto') ou, no automático,
   o tema do aparelho. window.temaFcte.trocar() alterna e avisa com o evento 'tema'. */
(() => {
  const raiz = document.documentElement;
  // Com pet escolhido (pacotinho), o carregamento não mostra o Milton nem por um instante.
  try { if (localStorage.getItem('fcte-pet')) raiz.dataset.pet = ''; } catch { /* ok */ }
  const escuroDoAparelho = matchMedia('(prefers-color-scheme: dark)');
  const ler = () => { try { return localStorage.getItem('tema') || 'auto'; } catch { return 'auto'; } };
  const efetivo = (pref) => (pref === 'auto' ? (escuroDoAparelho.matches ? 'escuro' : 'claro') : pref);
  function aplicar(pref = ler()) {
    const t = efetivo(pref);
    raiz.dataset.theme = t === 'escuro' ? 'dark' : 'light';
    raiz.dataset.temaPref = pref;
    const cor = document.querySelector('meta[name="theme-color"]');
    if (cor) cor.content = t === 'escuro' ? '#0b1420' : '#003366';
    dispatchEvent(new CustomEvent('tema', {detail: {tema: t, preferencia: pref}}));
    return t;
  }
  escuroDoAparelho.addEventListener?.('change', () => { if (ler() === 'auto') aplicar(); });
  window.temaFcte = {
    aplicar,
    atual: () => efetivo(ler()),
    preferencia: ler,
    // auto -> (oposto do aparelho) -> auto...: dois toques voltam a seguir o aparelho.
    trocar() {
      const pref = ler();
      const nova = pref === 'auto' ? (escuroDoAparelho.matches ? 'claro' : 'escuro') : 'auto';
      try { localStorage.setItem('tema', nova); } catch { /* sem armazenamento: vale só agora */ }
      return aplicar(nova);
    },
  };
  aplicar();
})();
