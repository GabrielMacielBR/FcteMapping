/* Altura da folha recolhida no início (Figma 39:1013): mostra até os cartões do dia (RU e
   evento), sem passar de 55% da tela. Usada pelos dois motores. A altura da barra de abas o
   CSS soma por cima (mapa.css: height = --folha + --abas-h). */
export function alturaFolhaInicio(minimo = 178): number {
  const painel = document.getElementById('painel');
  const corpo = painel?.querySelector<HTMLElement>('.cp-sheet-body');
  const inicio = document.getElementById('v-inicio');
  const fim = inicio && !inicio.hidden ? inicio.querySelector<HTMLElement>('.inicio-trilho') : null;
  if (!painel || !corpo || !fim) return Math.max(minimo, Math.min(300, innerHeight * .38));
  // Sem recado do Milton na vez (28/11): a folha desce até ficar só a alça.
  if (!fim.querySelector('.milton-cartao, .ru-cartao, .proxima-aula')) return 44;
  const topoCorpo = corpo.getBoundingClientRect().top - corpo.scrollTop;
  const ateFim = fim.getBoundingClientRect().bottom - topoCorpo;
  const cabeca = corpo.getBoundingClientRect().top - painel.getBoundingClientRect().top;
  // (29/11) Embaixo do último cartão, um respiro curto até a barra de abas
  // (16 px da caixa até a barra = 12 aqui + 4 entre o fim da folha e o topo da barra).
  return Math.round(Math.max(minimo, Math.min(innerHeight * .55, cabeca + ateFim + 12)));
}

/** Altura que mostra o conteúdo inteiro da vista aberta (destino: Figma 11:454), até `teto` da tela. */
export function alturaDoConteudo(teto = .62): number {
  const painel = document.getElementById('painel');
  const corpo = painel?.querySelector<HTMLElement>('.cp-sheet-body');
  if (!painel || !corpo) return innerHeight * .5;
  const vista = [...corpo.children].find((c) => c instanceof HTMLElement && !c.hidden && c.classList.contains('cp-view')) as HTMLElement | undefined;
  const cabeca = corpo.getBoundingClientRect().top - painel.getBoundingClientRect().top;
  const alto = (vista?.scrollHeight ?? corpo.scrollHeight) + cabeca + 16;
  return Math.round(Math.max(160, Math.min(innerHeight * teto, alto)));
}
