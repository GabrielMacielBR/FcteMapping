/* Folha do lugar tocado (Figma 11:454 Destino e 73:7742 Sala · meia-tela), igual nos dois
   motores. Preenche o #v-detalhe do index.html: badge do lugar, nome, uma linha de dados, a dica
   do Milton, a ação principal e as secundárias. Quem chama decide o que cada botão faz. */
import {miltonSvg} from '../ui/milton.ts';

export interface Acao {rotulo?: string; ir: () => void}

export interface Destino {
  tipo: 'predio' | 'sala';
  rotuloTipo: string;          // "Ensino", "Sala de aula · UED"
  nome: string;
  fatos: string[];             // uma linha: "3 min a pé · 220 m · 2 andares"
  badge: string;               // HTML do ícone (badge ilustrado do Figma)
  cor?: string;                // cor da pastilha
  dica?: string;               // a dica do Milton (uma frase); vazia esconde
  principal: Acao & {rotulo: string};
  entrar?: Acao;               // "Ver por dentro" (prédio com planta)
  ficha?: Acao;                // "Abrir ficha" (sala: folha aberta)
  milton?: Acao;               // "Perguntar" (abre a conversa)
  cardapio?: boolean;          // RU: atalho para o cardápio
  enviar?: Acao;               // "Enviar" (link do lugar)
}

const $ = (id: string) => document.getElementById(id) as HTMLElement;

function ligar(id: string, acao: Acao | undefined) {
  const b = $(id);
  if (!b) return;
  b.hidden = !acao;
  (b as HTMLButtonElement).onclick = acao ? (e) => { e.preventDefault(); acao.ir(); } : null;
  if (acao?.rotulo) b.querySelector('.rotulo')!.textContent = acao.rotulo;
}

export function preencherDestino(d: Destino): void {
  const v = $('v-detalhe');
  if (!v) return;
  v.dataset.tipo = d.tipo;
  $('d-tipo').textContent = d.rotuloTipo;
  $('d-rotulo').textContent = d.rotuloTipo;
  $('d-nome').textContent = d.nome;
  const linha = document.createElement('li');
  linha.textContent = d.fatos.filter(Boolean).join(' · ');
  $('d-fatos').replaceChildren(linha);
  const av = $('d-avatar');
  av.innerHTML = d.badge;
  av.style.setProperty('--tipo', d.cor || 'var(--aba-mapa)');
  const dica = $('d-dica');
  dica.hidden = !d.dica;
  if (d.dica) {
    $('d-dica-texto').textContent = d.dica;
    const rosto = $('d-dica-milton');
    if (!rosto.childElementCount) rosto.innerHTML = miltonSvg(28, 'apontando');
  }
  $('d-nota-chip').hidden = true;
  ligar('d-rota', d.principal);
  ligar('d-entrar', d.entrar);
  ligar('d-ficha', d.ficha);
  ligar('d-milton', d.milton);
  ligar('d-compartilhar', d.enviar);
  const rostoBtn = $('d-milton-rosto');
  if (rostoBtn && !rostoBtn.childElementCount) rostoBtn.innerHTML = miltonSvg(22, 'neutro');
  $('d-cardapio').hidden = !d.cardapio;
  // O Milton da barra aponta para a folha que abriu e volta ao normal.
  dispatchEvent(new CustomEvent('milton-humor', {detail: 'apontando'}));
  dispatchEvent(new CustomEvent('milton-gesto', {detail: 'apontar'}));
  clearTimeout(Number(v.dataset.tHumor));
  v.dataset.tHumor = String(setTimeout(() => dispatchEvent(new CustomEvent('milton-humor', {detail: 'neutro'})), 2600));
}

/** Dica do Milton para um prédio, a partir do que a planta tem de verdade. */
export function dicaDoPredio(nome: string, categorias: Set<string>, andares: number): string {
  const tem: string[] = [];
  if (categorias.has('banheiro')) tem.push('banheiro');
  if (categorias.has('convivencia')) tem.push('cantina ou copa');
  if (categorias.has('elevador')) tem.push('elevador');
  else if (categorias.has('rampa')) tem.push('rampa');
  if (!tem.length) return andares > 1 ? `${nome} tem ${andares} andares. Toque em Ver por dentro para escolher a sala.` : '';
  const lista = tem.length > 1 ? `${tem.slice(0, -1).join(', ')} e ${tem.at(-1)}` : tem[0];
  return `Tem ${lista} aqui dentro.${andares > 1 ? ` São ${andares} andares.` : ''}`;
}
