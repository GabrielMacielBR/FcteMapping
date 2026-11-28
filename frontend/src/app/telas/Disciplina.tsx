/* 12 · Disciplina com RAG (Figma 73:8067) e 11 · Disciplina resumo (59:6170).
   Protótipo: conteúdo, materiais e respostas de exemplo. A caixa de pergunta manda para o
   Milton de verdade (/api/chat), com o nome da disciplina na pergunta. */
import {useState} from 'react';
import {BotaoRedondo, CaixaMilton, Chip, Etiqueta, Milton} from '../../ui/componentes.tsx';
import {Icone} from '../../ui/Icone.tsx';
import {DISCIPLINA as D} from '../dados.ts';
import {irPara, voltar} from '../navegacao.ts';
import {perguntarAoMilton} from './MiltonTela.tsx';
import {Barras} from './Sala.tsx';

const ABAS = ['Conteúdo', 'Materiais', 'Avaliações'];

export function Disciplina() {
  const [aba, setAba] = useState('Conteúdo');
  const pct = Math.round((D.semana / D.semanas) * 100);
  const perguntar = (t: string) => perguntarAoMilton(`Na disciplina ${D.nome}: ${t}`);
  return (
    <div className="pagina">
      <header className="disc-cab">
        <BotaoRedondo icone="acoes/voltar" rotulo="Voltar" tamanho={36} onClick={() => voltar('perfil')} />
        <small className="t-rotulo">Disciplina · FGA0030</small>
        <span className="nota-chip"><Icone nome="acoes/estrela" tamanho={14} />4,1 <small>(38)</small></span>
      </header>
      <div><h1 className="t-h1 grande">{D.nome} 2</h1><p className="t-pequeno">{D.linha} · Turma A</p></div>

      <section className="cartao cartao--grande progresso-disc">
        <div className="progresso-disc-linha"><small>Semana {D.semana} de {D.semanas}</small><small className="destaque">{pct}%</small></div>
        <span className="barra barra--grossa"><i style={{width: `${pct}%`}} /></span>
        <strong className="t-h2">Agora: Árvores AVL e rotações</strong>
        <div className="chips"><Chip className="chip-contorno">Lista 5 · sex</Chip><Chip className="chip-contorno">Prova 2 · em 12 dias</Chip></div>
      </section>

      <div className="segmentado segmentado--pilula disc-abas" role="tablist" aria-label="Disciplina">
        {ABAS.map((a) => <button key={a} type="button" role="tab" aria-selected={aba === a} className={aba === a ? 'ativo' : ''} onClick={() => setAba(a)}>{a}</button>)}
      </div>

      {aba === 'Conteúdo' && (
        <ul className="cartao topicos">
          {['Listas, pilhas e filas', 'Árvores binárias de busca', 'Árvores AVL e rotações', 'Heaps e filas de prioridade', 'Tabelas hash'].map((t, i) => (
            <li key={t} className={i < 2 ? 'feito' : i === 2 ? 'agora' : ''}><i aria-hidden="true" />{t}</li>
          ))}
        </ul>
      )}
      {aba === 'Materiais' && (
        <ul className="lista-simples">
          {D.materiais.map((m) => <li key={m.nome} className="linha"><Icone nome="sistema/grade" tamanho={28} /><span className="linha-texto"><strong>{m.nome}</strong><small>{m.tipo}</small></span></li>)}
        </ul>
      )}
      {aba === 'Avaliações' && (
        <section className="cartao cartao--grande">
          <header className="topo"><Milton tamanho={32} seguir={false} /><div className="topo-texto"><h2 className="t-h2">O que a turma diz</h2><p className="t-legenda">{D.turma.total} avaliações anônimas · {D.turma.periodos}</p></div></header>
          <p className="t-pequeno forte">{D.turma.resumo}</p>
          <Barras itens={D.turma.barras.map((b) => [b.nome, b.valor * 5] as const)} />
          <div className="chips">{D.turma.pros.map((p) => <Etiqueta key={p} tom="sucesso">+ {p}</Etiqueta>)}{D.turma.contras.map((c) => <Etiqueta key={c} tom="alerta">− {c}</Etiqueta>)}</div>
          <p className="fonte">Avaliações anônimas, moderadas. Sem comentários sobre pessoas.</p>
          <p className="nota-sutil">Você avalia no fim do semestre. Eu te lembro.</p>
        </section>
      )}

      <section className="cartao cartao--grande qa">
        <p className="bolha-aluno">O que cai na prova 2?</p>
        <div className="qa-resposta"><Milton tamanho={32} seguir={false} /><p className="t-pequeno forte">AVL, heaps e hash. Vale 35% da nota e costuma seguir as listas 4 e 5.</p></div>
        <div className="chips"><Chip className="chip-contorno">Plano de ensino · p. 3</Chip><Chip className="chip-contorno">Listas 4 e 5</Chip></div>
      </section>
      <div className="espaco-flex" />
      <div className="disc-pergunte">
        <CaixaMilton milton placeholder="Pergunte sobre a disciplina…" aoEnviar={perguntar} aoFalar={() => irPara('milton/ouvindo')} />
      </div>
    </div>
  );
}
