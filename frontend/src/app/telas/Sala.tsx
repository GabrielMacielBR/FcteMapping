/* 12 · Sala com a folha aberta (Figma 73:7863).
   - sala/<prédio>/<sala>: a sala clicada no mapa, só com dado real (resumo público das
     avaliações: contagem, nota e data; sem autor nem texto, por privacidade).
   - sala (sem nada): a I-9 de exemplo do Figma, só no modo protótipo. */
import {useEffect, useRef, useState} from 'react';
import {Botao, CaixaMilton, Milton} from '../../ui/componentes.tsx';
import {Icone} from '../../ui/Icone.tsx';
import {irPara, voltar} from '../navegacao.ts';
import {PROTOTIPO} from '../prototipo.ts';
import {contaDisponivel, resumoDe, type Resumo} from '../conta.ts';
import {idDaSala, lembrarSala, salaDaRota, type SalaAberta} from '../../shared/sala-aberta.ts';
import {perguntarAoMilton} from './MiltonTela.tsx';

/* Alça da folha da sala: toque fecha; arrastar para baixo leva a folha junto e, passando de
   90 px, fecha e volta ao mapa. Área de toque de 44 px (a barrinha sozinha era pequena demais). */
function AlcaFechar() {
  const ref = useRef<HTMLButtonElement>(null);
  const estado = useRef({y0: 0, dy: 0, ativo: false});
  const folha = () => ref.current?.closest<HTMLElement>('.sala-folha') || null;
  const fechar = () => irPara('', {substituir: true});
  return (
    <button ref={ref} type="button" className="folha-alca-botao" aria-label="Fechar a ficha da sala"
      onPointerDown={(e) => { estado.current = {y0: e.clientY, dy: 0, ativo: true}; e.currentTarget.setPointerCapture(e.pointerId); const f = folha(); if (f) f.style.transition = 'none'; }}
      onPointerMove={(e) => {
        const st = estado.current;
        if (!st.ativo) return;
        st.dy = Math.max(0, e.clientY - st.y0);
        const f = folha(); if (f) f.style.transform = `translateY(${st.dy}px)`;
      }}
      onPointerUp={() => {
        const st = estado.current; st.ativo = false;
        const f = folha();
        if (st.dy > 90 || st.dy < 6) { fechar(); return; }
        if (f) { f.style.transition = 'transform .2s ease-out'; f.style.transform = ''; }
      }}
      onPointerCancel={() => { estado.current.ativo = false; const f = folha(); if (f) { f.style.transform = ''; f.style.transition = ''; } }}
      onKeyDown={(e) => { if (e.key === 'Escape') fechar(); }}>
      <span />
    </button>
  );
}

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

function SalaExemplo() {
  const [aba, setAba] = useState('Resumo');
  return (
    <div className="pagina pagina--folha sala-folha">
      {/* Folha aberta sobre o mapa (Figma 73:7863): a alça fecha e volta para o mapa. */}
      <AlcaFechar />
      <header className="sala-cab">
        <Icone nome="badges/aula" tamanho={42} />
        <span className="linha-texto"><small className="sala-rotulo">Sala de aula · UED</small><strong className="sala-nome">I-9</strong><small>Térreo · 64 m² · 40 lugares</small></span>
        <span className="nota-chip"><Icone nome="acoes/estrela" tamanho={14} />4,3 <small>(38)</small></span>
      </header>
      <div className="segmentado segmentado--pilula" role="tablist" aria-label="Sobre a sala">
        {ABAS.map((a) => <button key={a} type="button" role="tab" aria-selected={aba === a} className={aba === a ? 'ativo' : ''} onClick={() => setAba(a)}>{a}</button>)}
      </div>
      {aba === 'Resumo' && (
        <section className="resumo-milton">
          <header><Milton tamanho={32} seguir={false} /><span><strong>O que dizem da I-9</strong><small>Resumo de 38 avaliações e 14 fotos · hoje</small></span></header>
          <p>Clara e silenciosa, projetor bom. Tomadas só na parede do fundo. Fica cheia na terça de manhã.</p>
          <Barras itens={METRICAS} />
        </section>
      )}
      {(aba === 'Resumo' || aba === 'Fotos 14') && (
        <div className={`fotos-sala ${aba === 'Fotos 14' ? 'fotos-sala--grade' : 'fotos-sala--tres'}`}>
          {Array.from({length: aba === 'Fotos 14' ? 9 : 3}, (_, i) => <i key={i} className={`foto f${(i % 3) + 1}`} />)}
        </div>
      )}
      {(aba === 'Resumo' || aba === 'Avaliações') && (
        <ul className="lista-simples">
          <li className="avaliacao-cartao">
            <span className="avaliacao-cab"><b>Estudante de Software · ontem</b><span className="nota-chip"><Icone nome="acoes/estrela" tamanho={14} />5</span></span>
            <p>Cadeiras novas e wi-fi pegou bem. Leva casaco, o ar é forte na frente.</p>
          </li>
          {aba === 'Avaliações' && (
            <li className="avaliacao-cartao">
              <span className="avaliacao-cab"><b>Estudante de Energia · semana passada</b><span className="nota-chip"><Icone nome="acoes/estrela" tamanho={14} />4</span></span>
              <p>Boa pra prova, mas as tomadas do fundo estão soltas.</p>
            </li>
          )}
        </ul>
      )}
      {aba === 'Aulas' && (
        <ul className="lista-aulas">
          {AULAS.map(([h, n, d]) => <li key={h + n} className="aula-linha"><span className="hora-badge">{h}</span><span className="linha-texto"><strong>{n}</strong><small>{d}</small></span></li>)}
        </ul>
      )}
      <div className="espaco-flex" />
      <div className="sala-pergunte">
        <CaixaMilton milton placeholder="Pergunte sobre esta sala…" aoEnviar={(t) => perguntarAoMilton(`Sobre a sala I-9 da UED: ${t}`)} aoFalar={() => irPara('milton/ouvindo')} />
      </div>
    </div>
  );
}

function SalaReal({sala}: {sala: SalaAberta}) {
  const id = idDaSala(sala);
  const [resumo, setResumo] = useState<Resumo | null | undefined>(undefined);
  useEffect(() => { setResumo(undefined); void resumoDe('sala', id).then(setResumo).catch(() => setResumo(null)); }, [id]);
  const fatos = [sala.andar, sala.area ? `${sala.area} m²` : ''].filter(Boolean).join(' · ');
  const tem = resumo && resumo.total > 0 && resumo.nota !== null;
  const quando = resumo?.ultima ? new Date(resumo.ultima).toLocaleDateString('pt-BR', {day: 'numeric', month: 'short'}) : '';
  return (
    <div className="pagina pagina--folha sala-folha">
      <AlcaFechar />
      <header className="sala-cab">
        <Icone nome="badges/aula" tamanho={42} />
        <span className="linha-texto"><small className="sala-rotulo">{sala.categoria} · {sala.predioNome}</small><strong className="sala-nome">{sala.nome}</strong>{fatos && <small>{fatos}</small>}</span>
        {tem && <span className="nota-chip"><Icone nome="acoes/estrela" tamanho={14} />{resumo!.nota!.toLocaleString('pt-BR')} <small>({resumo!.total})</small></span>}
      </header>
      <section className="resumo-milton">
        <header><Milton tamanho={32} seguir={false} humor={resumo === undefined ? 'pensando' : 'neutro'} /><span>
          <strong>O que dizem {sala.nome.match(/^(sala|lab)/i) ? 'da' : 'de'} {sala.nome}</strong>
          <small>{resumo === undefined ? 'Vendo as avaliações…' : tem ? `${resumo!.total} ${resumo!.total === 1 ? 'avaliação' : 'avaliações'} · última em ${quando}` : 'Ninguém avaliou ainda'}</small>
        </span></header>
        <p>{resumo === undefined ? '' : !contaDisponivel ? 'As avaliações ainda não estão ligadas neste site.'
          : tem ? `Nota média ${resumo!.nota!.toLocaleString('pt-BR')} de 5. Eu mostro só o resumo; quem avaliou não aparece.`
          : 'Seja a primeira pessoa a contar como é essa sala: ar, projetor, tomadas, barulho.'}</p>
      </section>
      <div className="botoes-dupla">
        <Botao onClick={() => { lembrarSala(sala); irPara(`local/${id}/avaliar`); }}>Avaliar</Botao>
        <Botao tipo="secundario" onClick={() => { lembrarSala(sala); irPara(`local/${id}`); }}>Ver avaliações</Botao>
      </div>
      <div className="espaco-flex" />
      <div className="sala-pergunte">
        <CaixaMilton milton placeholder="Pergunte sobre esta sala…" aoEnviar={(t) => perguntarAoMilton(`Sobre ${sala.nome} da ${sala.predioNome}: ${t}`)} aoFalar={() => irPara('milton/ouvindo')} />
      </div>
    </div>
  );
}

export function Sala({tela}: {tela: string}) {
  const partes = tela.split('/');
  const sala = salaDaRota(partes[1], partes.slice(2).join('/'));
  if (sala) return <SalaReal sala={sala} />;
  if (PROTOTIPO) return <SalaExemplo />;
  return <SemSala />;
}

// Fora do protótipo, /?tela=sala sem sala nenhuma não tem o que mostrar: volta ao mapa.
function SemSala() {
  useEffect(() => { voltar(''); }, []);
  return null;
}
