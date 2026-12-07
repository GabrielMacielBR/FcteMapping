/* Movimento que o CSS sozinho não dá conta (estilos em movimento.css).

   1. Pílula dos seletores (.segmentado, .prato-modo): um fundo só desliza até a opção escolhida,
      como na barra de abas. Mede o botão ativo de verdade (larguras diferentes, filtros que
      rolam) e publica a posição em variáveis CSS no próprio seletor. Sem JS, o botão ativo
      continua pintado como antes.
   2. Imagens que ainda estão baixando aparecem com um fade quando chegam, em vez de pipocar. */

const SELETORES = '.segmentado, .prato-modo';
const ATIVO = ':scope > button.ativo, :scope > button[aria-checked="true"], :scope > button[aria-selected="true"]';

function posicionar(el: HTMLElement): void {
  const ativo = el.querySelector<HTMLElement>(ATIVO);
  if (!ativo || !el.offsetWidth) { el.classList.remove('com-pilula'); return; }
  const s = el.style;
  s.setProperty('--pil-x', `${ativo.offsetLeft}px`);
  s.setProperty('--pil-y', `${ativo.offsetTop}px`);
  s.setProperty('--pil-w', `${ativo.offsetWidth}px`);
  s.setProperty('--pil-h', `${ativo.offsetHeight}px`);
  s.setProperty('--pil-raio', getComputedStyle(ativo).borderTopLeftRadius);
  if (!el.classList.contains('com-pilula')) {
    // Primeira vez: aparece já no lugar; só depois passa a deslizar.
    el.classList.add('com-pilula');
    requestAnimationFrame(() => requestAnimationFrame(() => el.classList.add('pilula-pronta')));
  }
}

let quadro = 0;
function atualizar(): void {
  if (quadro) return;
  quadro = requestAnimationFrame(() => {
    quadro = 0;
    document.querySelectorAll<HTMLElement>(SELETORES).forEach(posicionar);
  });
}

function marcarImagem(img: HTMLImageElement): void {
  if (img.complete || img.dataset.fade) return;
  img.dataset.fade = '1';
  img.classList.add('img-chegando');
  const pronto = () => img.classList.remove('img-chegando');
  img.addEventListener('load', pronto, {once: true});
  img.addEventListener('error', pronto, {once: true});
}

function varrerImagens(raiz: ParentNode): void {
  if (raiz instanceof HTMLImageElement) { marcarImagem(raiz); return; }
  raiz.querySelectorAll?.('img').forEach((i) => marcarImagem(i));
}

new MutationObserver((mudancas) => {
  let seletor = false;
  for (const m of mudancas) {
    if (m.type === 'attributes') { if ((m.target as Element).closest?.(SELETORES)) seletor = true; continue; }
    for (const n of m.addedNodes) {
      if (n.nodeType !== 1) continue;
      varrerImagens(n as Element);
      seletor = true;
    }
  }
  if (seletor) atualizar();
}).observe(document.documentElement, {subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'aria-checked', 'aria-selected']});

addEventListener('resize', atualizar);
document.fonts?.ready.then(atualizar);
varrerImagens(document);
atualizar();
