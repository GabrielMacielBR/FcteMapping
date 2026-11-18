/* Card "RU agora" na folha inicial do mapa: a refeição da vez (ou a próxima), os principais
   pratos e um prato pequeno desenhado; tocar abre a tela /ru. Usa a mesma API da tela
   (/api/ru/cardapio, com cache no servidor). Sem cardápio, o card fica só como atalho. */
import {$} from '../shared/dom.ts';
import {GRUPOS_DESJEJUM, GRUPOS_PRATO, desenharPrato, grupoDe, type Item} from '../ru/prato.ts';

interface Cardapio {data: string; dia_semana: string; refeicao: {id: string; nome: string; inicio: string; fim: string}; cardapio: {itens: Item[]}}

const hoje = () => new Intl.DateTimeFormat('en-CA', {timeZone: 'America/Sao_Paulo'}).format(new Date());

async function preencher(): Promise<void> {
  const cartao = document.getElementById('ru-cartao') as HTMLAnchorElement | null;
  if (!cartao) return;
  try {
    const r = await fetch('/api/ru/cardapio', {credentials: 'same-origin'});
    if (!r.ok) return;
    const d = await r.json() as Cardapio;
    const itens = (d.cardapio?.itens || []).filter((i) => i && typeof i.nome === 'string');
    const quando = d.data === hoje() ? 'hoje' : d.dia_semana.split('-')[0];
    $('ru-cartao-quando').textContent = `${d.refeicao.nome} ${quando} · ${d.refeicao.inicio}–${d.refeicao.fim}`;
    cartao.href = `/ru?data=${encodeURIComponent(d.data)}&refeicao=${encodeURIComponent(d.refeicao.id)}`;
    if (!itens.length) { $('ru-cartao-itens').textContent = 'Cardápio ainda não publicado'; return; }
    const grupos = d.refeicao.id === 'desjejum' ? GRUPOS_DESJEJUM : GRUPOS_PRATO;
    const escolha = Object.fromEntries(grupos.map((g) => [g, itens.find((i) => grupoDe(i.categoria) === g && i.categoria !== 'vegetariano')
      || itens.find((i) => grupoDe(i.categoria) === g) || null]));
    // Prato principal primeiro: é o que a pessoa quer saber.
    const ordem = ['proteina', 'guarnicao', 'feijao', 'salada', 'legume', 'arroz', 'pao', 'complemento', 'fruta'];
    const nomes = ordem.map((g) => escolha[g]?.nome).filter(Boolean).slice(0, 3);
    $('ru-cartao-itens').textContent = nomes.join(' · ');
    $('ru-cartao-prato').innerHTML = desenharPrato({grupos, escolha, extras: []});
    cartao.setAttribute('aria-label', `Cardápio do RU: ${d.refeicao.nome} ${quando}, ${nomes.join(', ')}`);
  } catch { /* offline: o card continua como atalho para /ru */ }
}

preencher();
