/* Cartão "RU" na folha inicial do mapa (Figma: "hoje no campus"): a refeição da vez (ou a
   próxima) e os dois pratos principais; tocar abre a aba RU. Usa a mesma API da tela
   (/api/ru/cardapio, com cache no servidor). Sem cardápio, o cartão fica só como atalho. */
import {$} from '../shared/dom.ts';
import {grupoDe, type Item} from '../ru/prato.ts';
import {urlIcone} from '../ui/Icone.tsx';
import {irPara} from '../app/navegacao.ts';

interface Cardapio {data: string; dia_semana: string; refeicao: {id: string; nome: string; inicio: string; fim: string}; cardapio: {itens: Item[]}}

const hoje = () => new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Sao_Paulo'}).format(new Date());

async function preencher(): Promise<void> {
  const cartao = document.getElementById('ru-cartao') as HTMLAnchorElement | null;
  if (!cartao) return;
  $('ru-cartao-prato').innerHTML = `<img src="${urlIcone('badges/ru')}" width="28" height="28" alt="">`;
  cartao.addEventListener('click', (e) => { e.preventDefault(); irPara('ru'); });
  try {
    const r = await fetch('/api/ru/cardapio', {credentials: 'same-origin'});
    if (!r.ok) return;
    const d = await r.json() as Cardapio;
    const itens = (d.cardapio?.itens || []).filter((i) => i && typeof i.nome === 'string');
    const quando = d.data === hoje() ? '' : ` ${d.dia_semana.split('-')[0]}`;
    $('ru-cartao-quando').textContent = `RU · ${d.refeicao.inicio}${quando}`;
    if (!itens.length) { $('ru-cartao-itens').textContent = `${d.refeicao.nome}: ainda sem cardápio`; return; }
    // Prato principal primeiro: é o que a pessoa quer saber.
    const ordem = ['proteina', 'feijao', 'guarnicao', 'salada', 'pao', 'complemento', 'fruta'];
    const nomes = ordem.map((g) => itens.find((i) => grupoDe(i.categoria) === g && i.categoria !== 'vegetariano')?.nome).filter(Boolean).slice(0, 2);
    $('ru-cartao-itens').textContent = nomes.join(' · ');
    cartao.setAttribute('aria-label', `RU, ${d.refeicao.nome} ${d.refeicao.inicio}: ${nomes.join(', ')}`);
  } catch { /* offline: o cartão continua como atalho para a aba RU */ }
}

preencher();
