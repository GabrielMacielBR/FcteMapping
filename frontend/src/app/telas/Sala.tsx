/* 12 · Sala com a folha aberta (Figma 73:7863): Resumo · Fotos · Avaliações · Aulas.
   Protótipo: notas, fotos e aulas são de exemplo (dados.ts). */
import {useState} from 'react';
import {BotaoRedondo, CaixaMilton, Milton} from '../../ui/componentes.tsx';
import {Icone} from '../../ui/Icone.tsx';
import {voltar} from '../navegacao.ts';
import {perguntarAoMilton} from './MiltonTela.tsx';

const METRICAS = [['Iluminação', 4.6], ['Silêncio', 4.2], ['Ar-condicionado', 3.4], ['Tomadas', 2.8]] as const;
const AULAS = [['08:00', 'Cálculo 2', 'Seg e qua'], ['10:00', 'Física 1', 'Ter e qui'], ['14:00', 'Cálculo 2 · turma B', 'Qui']];
const ABAS = ['Resumo', 'Fotos 14', 'Avaliações', 'Aulas'];

export function Barras({itens}: {itens: readonly (readonly [string, number])[]}) {
  return (
    <dl className="barras">
      {itens.map(([nome, v]) => (
        <div key={nome}><dt>{nome}</dt><dd><span className="barra"><i style={{width: `${(v / 5) * 100}%`}} /></span><b>{v.toLocaleString('pt-BR')}</b></dd></div>
      ))}
    </dl>
  );
}

export function Sala() {
  const [aba, setAba] = useState('Resumo');
  return (
    <div className="pagina pagina--folha">
      <header className="sala-cab">
        <BotaoRedondo icone="acoes/voltar" rotulo="Voltar" tamanho={36} onClick={() => voltar('')} />
        <Icone nome="badges/aula" tamanho={40} />
        <span className="linha-texto"><small className="t-rotulo">Sala de aula · UED</small><strong className="t-h1">I-9</strong><small>Térreo · 64 m² · 40 lugares</small></span>
        <span className="nota-chip"><Icone nome="acoes/estrela" tamanho={14} />4,3 <small>(38)</small></span>
      </header>
      <div className="segmentado" role="tablist" aria-label="Sobre a sala">
        {ABAS.map((a) => <button key={a} type="button" role="tab" aria-selected={aba === a} className={aba === a ? 'ativo' : ''} onClick={() => setAba(a)}>{a}</button>)}
      </div>
      {aba === 'Resumo' && (
        <section className="cartao cartao--grande">
          <header className="topo"><Milton tamanho={32} seguir={false} /><div className="topo-texto"><h2 className="t-h2">O que dizem da I-9</h2><p className="t-legenda">Resumo de 38 avaliações e 14 fotos · hoje</p></div></header>
          <p className="t-pequeno forte">Clara e silenciosa, projetor bom. Tomadas só na parede do fundo. Fica cheia na terça de manhã.</p>
          <Barras itens={METRICAS} />
        </section>
      )}
      {(aba === 'Resumo' || aba === 'Fotos 14') && (
        <div className={`fotos-sala ${aba === 'Fotos 14' ? 'fotos-sala--grade' : ''}`}>
          {Array.from({length: aba === 'Fotos 14' ? 9 : 3}, (_, i) => <i key={i} className={`foto f${(i % 3) + 1}`} />)}
        </div>
      )}
      {(aba === 'Resumo' || aba === 'Avaliações') && (
        <ul className="lista-simples">
          <li className="cartao avaliacao-linha"><span className="t-legenda">Estudante de Software · ontem</span><span className="nota-chip"><Icone nome="acoes/estrela" tamanho={12} />5</span></li>
          {aba === 'Avaliações' && <li className="cartao avaliacao-linha"><span className="t-legenda">Estudante de Energia · semana passada</span><span className="nota-chip"><Icone nome="acoes/estrela" tamanho={12} />4</span></li>}
        </ul>
      )}
      {aba === 'Aulas' && (
        <ul className="lista-aulas">
          {AULAS.map(([h, n, d]) => <li key={h + n} className="aula-linha"><span className="hora-badge">{h}</span><span className="linha-texto"><strong>{n}</strong><small>{d}</small></span></li>)}
        </ul>
      )}
      <div className="espaco-flex" />
      <CaixaMilton placeholder="Pergunte sobre esta sala…" aoEnviar={(t) => perguntarAoMilton(`Sobre a sala I-9 da UED: ${t}`)} />
    </div>
  );
}
