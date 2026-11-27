/* 07 · Avaliações (Figma 41:1608): Resumo do local · Avaliar · Entrar com Google · Obrigado;
   e 11 · Avaliação em tudo (59:6473): Depois do almoço · Depois da aula · Foto da sala.
   Protótipo: ainda não há API de avaliações nem login Google; nada é enviado. */
import {useRef, useState} from 'react';
import {Botao, BotaoRedondo, Chip, Estrelas, Etiqueta, Folha, Milton, Rostos, type Nota3} from '../../ui/componentes.tsx';
import {Icone} from '../../ui/Icone.tsx';
import {LOCAL_EXEMPLO as L} from '../dados.ts';
import {irPara, voltar} from '../navegacao.ts';
import {PROTOTIPO} from '../prototipo.ts';
import {Ru} from './Ru.tsx';

function Marcas({opcoes, iniciais = []}: {opcoes: string[]; iniciais?: string[]}) {
  const [sel, setSel] = useState<string[]>(iniciais);
  return (
    <div className="chips">
      {opcoes.map((o) => <Chip key={o} className="chip-contorno" ativo={sel.includes(o)} onClick={() => setSel(sel.includes(o) ? sel.filter((x) => x !== o) : [...sel, o])}>{o}</Chip>)}
    </div>
  );
}

export function EntrarGoogle({aberta, aoFechar, aoEntrar}: {aberta: boolean; aoFechar: () => void; aoEntrar: () => void}) {
  const [aceito, setAceito] = useState(true);
  return (
    <Folha aberta={aberta} aoFechar={aoFechar} rotulo="Só falta entrar">
      <div className="folha-centro">
        <Milton tamanho={48} humor="feliz" />
        <h2 className="t-h1">Só falta entrar</h2>
        <p className="t-pequeno centro">Pra avaliar e publicar, entre com sua conta Google. Seu e-mail não aparece pra ninguém.</p>
      </div>
      <button type="button" className="botao-google" disabled={!aceito} onClick={aoEntrar}>
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="#4285F4" d="M21.6 12.2c0-.7-.1-1.4-.2-2H12v3.8h5.4a4.6 4.6 0 0 1-2 3v2.5h3.2c1.9-1.7 3-4.3 3-7.3z"/><path fill="#34A853" d="M12 22c2.7 0 5-.9 6.6-2.4l-3.2-2.5c-.9.6-2 1-3.4 1-2.6 0-4.8-1.8-5.6-4.1H3.1v2.6A10 10 0 0 0 12 22z"/><path fill="#FBBC05" d="M6.4 14c-.2-.6-.3-1.3-.3-2s.1-1.4.3-2V7.4H3.1a10 10 0 0 0 0 9.2z"/><path fill="#EA4335" d="M12 6c1.5 0 2.8.5 3.8 1.5l2.8-2.8A10 10 0 0 0 3.1 7.4L6.4 10C7.2 7.7 9.4 6 12 6z"/></svg>
        Entrar com Google
      </button>
      <label className="aceite"><input type="checkbox" checked={aceito} onChange={(e) => setAceito(e.target.checked)} /> Li e aceito os termos de uso e privacidade</label>
      <Botao tipo="texto" onClick={aoFechar}>Agora não</Botao>
    </Folha>
  );
}

function Resumo() {
  const [etapa, setEtapa] = useState<'' | 'avaliar' | 'entrar'>('');
  const [estrelas, setEstrelas] = useState(4);
  return (
    <div className="pagina">
      <header className="topo">
        <BotaoRedondo icone="acoes/voltar" rotulo="Voltar" tamanho={36} onClick={() => voltar('')} />
        <Icone nome={L.icone} tamanho={40} />
        <div className="topo-texto"><h1 className="t-h1">{L.nome}</h1><p>{L.linha}</p></div>
      </header>
      <section className="cartao cartao--grande resumo-local">
        <header className="topo"><Milton tamanho={32} seguir={false} /><div className="topo-texto"><h2 className="t-h2">Resumo de {L.total} avaliações</h2><p className="t-legenda">{L.periodo}</p></div></header>
        <div className="nota-linha"><Estrelas valor={L.nota} /><strong>{L.nota.toLocaleString('pt-BR')}</strong></div>
        <p className="t-corpo">{L.resumo}</p>
        <div className="chips">{L.pros.map((p) => <Etiqueta key={p} tom="sucesso">+ {p}</Etiqueta>)}{L.contras.map((c) => <Etiqueta key={c} tom="alerta">− {c}</Etiqueta>)}</div>
        <p className="fonte">Fonte: avaliações de alunos no app</p>
      </section>
      <h2 className="t-h2">Recentes</h2>
      <ul className="lista-simples">
        {L.recentes.map((r) => <li key={r.quando} className="cartao"><p className="t-legenda">{'★'.repeat(r.nota)}{'☆'.repeat(5 - r.nota)} &nbsp;{r.quando}</p><p className="t-pequeno forte">{r.texto}</p></li>)}
      </ul>
      <div className="rodape-fixo"><Botao bloco onClick={() => setEtapa('avaliar')}>Avaliar</Botao></div>

      <Folha aberta={etapa === 'avaliar'} aoFechar={() => setEtapa('')} rotulo="Como estava agora?">
        <h2 className="t-h1 centro">Como estava agora?</h2>
        <div className="centro-flex"><Estrelas valor={estrelas} aoMudar={setEstrelas} tamanho={34} /></div>
        <Marcas opcoes={L.marcas} iniciais={['Limpo', 'Tinha papel']} />
        <input className="campo" placeholder="Comentário (opcional)" maxLength={280} />
        <Botao bloco onClick={() => setEtapa('entrar')}>Enviar</Botao>
      </Folha>
      <EntrarGoogle aberta={etapa === 'entrar'} aoFechar={() => setEtapa('')} aoEntrar={() => { setEtapa(''); irPara('local/obrigado', {substituir: true}); }} />
    </div>
  );
}

function Obrigado() {
  return (
    <div className="pagina centro-vertical">
      <Milton tamanho={88} humor="feliz" />
      <h1 className="t-h1 grande">Valeu!</h1>
      <p className="t-pequeno centro">Sua avaliação entra no resumo e ajuda quem passa por lá hoje.</p>
      <Etiqueta tom="sucesso">+1 no resumo · 25 avaliações</Etiqueta>
      <div className="rodape-fixo"><Botao bloco onClick={() => irPara('', {substituir: true})}>Voltar ao mapa</Botao></div>
    </div>
  );
}

function DepoisDoAlmoco() {
  const [nota, setNota] = useState<Nota3 | null>('bom');
  const fechar = () => voltar('ru');
  return (
    <>
      <Ru tela="ru" />
      <Folha aberta aoFechar={fechar} rotulo="Como tava o almoço?">
        <h2 className="t-h1">Como tava o almoço?</h2>
        <Rostos valor={nota} aoMudar={setNota} />
        <p className="t-legenda">Quer contar mais? (opcional)</p>
        <Marcas opcoes={['Frango macio', 'Feijão salgado', 'Porção boa', 'Fila rápida']} iniciais={['Frango macio', 'Porção boa']} />
        <button type="button" className="linha linha--sutil"><Icone nome="acoes/camera" tamanho={24} /><span className="linha-texto"><small>Foto do prato: mostra pra galera como veio de verdade</small></span></button>
        <Botao bloco onClick={() => irPara('local/obrigado', {substituir: true})}>Enviar</Botao>
        <p className="t-legenda centro">Leva 5 segundos · entra no resumo do RU</p>
      </Folha>
    </>
  );
}

function DepoisDaAula() {
  const [nota, setNota] = useState<Nota3 | null>('ok');
  return (
    <Folha aberta aoFechar={() => voltar('')} rotulo="Como tava a sala 12?">
      <header className="topo"><Milton tamanho={32} seguir={false} /><div className="topo-texto"><h2 className="t-h1">Como tava a sala 12?</h2><p>UED · Cálculo 2 acabou agora</p></div></header>
      <Rostos valor={nota} aoMudar={setNota} />
      <Marcas opcoes={['Ar funcionando', 'Projetor falhou', 'Poucas tomadas', 'Cadeiras ruins', 'Barulho']} iniciais={['Ar funcionando', 'Projetor falhou']} />
      <button type="button" className="cartao-foto" onClick={() => irPara('avaliar/foto-sala')}>
        <span><strong>Tira uma foto da sala?</strong><small>Atualiza o mapa e mostra se tem projetor e tomadas.</small></span>
        <em>Abrir câmera</em>
      </button>
      <Botao bloco onClick={() => irPara('local/obrigado', {substituir: true})}>Enviar</Botao>
      <p className="t-legenda centro">Pergunto no máximo 1 vez por dia · <button type="button" className="link-acao" onClick={() => voltar('')}>Pular</button></p>
    </Folha>
  );
}

function FotoDaSala() {
  const arquivo = useRef<HTMLInputElement>(null);
  return (
    <div className="camera">
      <BotaoRedondo icone="acoes/fechar" rotulo="Fechar" tamanho={36} className="camera-fechar" onClick={() => voltar('')} />
      <p className="camera-pilula"><Milton tamanho={22} seguir={false} />Enquadra a frente da sala</p>
      <div className="camera-quadro camera-quadro--sala" aria-hidden="true">
        <i className="sala-projetor" /><i className="sala-quadro" /><i className="sala-tela" />
        <span className="sala-carteiras"><i /><i /><i /><i /></span>
        <span className="detectado d1">Quadro ✓</span><span className="detectado d2">Projetor ✓</span><span className="detectado d3">Tomada ✓</span>
        <i className="canto a" /><i className="canto b" /><i className="canto c" /><i className="canto d" />
      </div>
      <p className="camera-nota">Só a sala. Eu borro rostos antes de salvar.</p>
      <input ref={arquivo} type="file" accept="image/*" capture="environment" hidden onChange={() => irPara('local/obrigado', {substituir: true})} />
      <button type="button" className="obturador" aria-label="Tirar foto da sala" onClick={() => arquivo.current?.click()} />
    </div>
  );
}

export function Avaliacoes({tela}: {tela: string}) {
  if (!PROTOTIPO) {
    return (
      <div className="pagina centro-vertical">
        <Milton tamanho={72} humor="pensando" />
        <h1 className="t-h1">Avaliações chegam em breve</h1>
        <p className="t-pequeno centro">Logo dá pra contar como estava o banheiro, a sala e o almoço, e eu resumo pra todo mundo.</p>
        <Botao onClick={() => irPara('', {substituir: true})}>Voltar ao mapa</Botao>
      </div>
    );
  }
  switch (tela) {
    case 'local/obrigado': return <Obrigado />;
    case 'avaliar/almoco': return <DepoisDoAlmoco />;
    case 'avaliar/aula': return <DepoisDaAula />;
    case 'avaliar/foto-sala': return <FotoDaSala />;
    default: return <Resumo />;
  }
}
