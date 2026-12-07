/* 06 · Eventos (Figma 40:1257): Interesses · Para você · Detalhe · Foto do cartaz · Milton
   confirma · Publicado; e 11 · "Depois do evento" (59:6237).
   Com o Supabase configurado, as telas reais estão em EventosReais.tsx. Sem ele: no protótipo,
   os eventos de exemplo (dados.ts); no site, o aviso de que ainda não há eventos. */
import {useRef, useState} from 'react';
import {Botao, BotaoRedondo, CaixaMilton, Chip, DicaMilton, Folha, Milton, Rostos, type Nota3} from '../../ui/componentes.tsx';
import {Icone} from '../../ui/Icone.tsx';
import fotoMapa from '../../ui/figma/fotos/mapa.jpg';
import {EVENTOS, INTERESSES, type Evento} from '../dados.ts';
import {irPara, voltar} from '../navegacao.ts';
import {perguntarAoMilton} from './MiltonTela.tsx';
import {PROTOTIPO} from '../prototipo.ts';
import {CHAVES, useGuardado} from '../armazem.ts';
import {NOTA_DO_ROSTO, useEnviarAvaliacao} from '../avaliar.tsx';
import {contaDisponivel} from '../conta.ts';
import {CapaTema, ConfereReal, DetalheReal, FotoCartazReal, InteressesReal, ListaReal, PublicadoReal} from './EventosReais.tsx';
import {useGuia} from '../../pets/usarGuia.ts';

/* cartaz desenhado (o do Figma): formas, sem texto */
export function Cartaz({className = ''}: {className?: string}) {
  return (
    <div className={`cartaz ${className}`} aria-hidden="true">
      <i className="c-sol" /><i className="c-faixa" /><i className="c-linha l1" /><i className="c-linha l2" /><i className="c-traco" /><i className="c-qr" />
    </div>
  );
}

function Interesses() {
  const [escolhidos, setEscolhidos] = useGuardado<string[]>(CHAVES.interesses, ['Tecnologia', 'Bolsas e editais', 'Esporte']);
  const alternar = (i: string) => setEscolhidos(escolhidos.includes(i) ? escolhidos.filter((x) => x !== i) : [...escolhidos, i]);
  return (
    <div className="fluxo fluxo--interesses">
      <Milton tamanho={48} />
      <h1 className="t-h1 fluxo-titulo">Do que você curte?</h1>
      <div className="fluxo-intro">
        <DicaMilton className="dica--legenda" tamanho={28}>Quem é de Software costuma curtir Tecnologia e Robótica. Já sugeri.</DicaMilton>
        <p className="t-pequeno">Assim eu só te mostro o que importa. Marque quantos quiser.</p>
      </div>
      <div className="chips chips-grandes fluxo-corpo">
        {INTERESSES.map((i) => <Chip key={i} className="chip-contorno" ativo={escolhidos.includes(i)} onClick={() => alternar(i)}>{i}</Chip>)}
      </div>
      <div className="fluxo-rodape">
        <Botao bloco onClick={() => irPara('eventos', {substituir: true})}>Ver eventos</Botao>
        <Botao tipo="texto" onClick={() => irPara('eventos', {substituir: true})}>Pular</Botao>
      </div>
    </div>
  );
}

function DataBadge({e}: {e: Evento}) {
  return <span className="data-badge"><strong>{e.dia}</strong><small>{e.mes}</small></span>;
}

function Lista() {
  const [filtro, setFiltro] = useState('Para você');
  const [avaliar, setAvaliar] = useState(false);
  const [interesses] = useGuardado<string[]>(CHAVES.interesses, ['Tecnologia', 'Bolsas e editais', 'Esporte']);
  const [destaque, ...resto] = EVENTOS;
  return (
    <div className="pagina">
      <CaixaMilton topo placeholder="Pergunte dos eventos {ao}…" aoEnviar={perguntarAoMilton} aoFalar={() => irPara('milton/ouvindo')} />
      <header className="topo-pagina">
        <h1 className="t-h1 grande">Eventos</h1>
        <button type="button" className="subtitulo-botao" onClick={() => irPara('eventos/interesses')} aria-label="Mudar meus interesses">
          Para você · {interesses.map((i) => i.toLowerCase()).join(', ') || 'tudo'}</button>
      </header>
      <div className="chips chips--rolar">
        {['Para você', 'Hoje', 'Semana', 'Editais'].map((f) => <Chip key={f} className="chip-contorno chip-filtro" ativo={filtro === f} onClick={() => setFiltro(f)}>{f}</Chip>)}
      </div>
      <button type="button" className="evento-destaque" onClick={() => irPara(`eventos/${destaque.id}`)}>
        <Milton tamanho={44} seguir={false} humor="feliz" />
        <span><small>Esse é a sua cara</small><strong>{destaque.titulo}</strong><span>{destaque.linha}</span></span>
      </button>
      <ul className="lista-eventos">
        {resto.map((e) => (
          <li key={e.id}>
            <button type="button" className="evento-linha" onClick={() => irPara(`eventos/${e.id}`)}>
              <DataBadge e={e} />
              <span className="linha-texto"><strong>{e.titulo}</strong><small>{e.linha}</small><em>{e.tema}</em></span>
            </button>
          </li>
        ))}
      </ul>
      <button type="button" className="link-acao centro" onClick={() => setAvaliar(true)}>Você foi no Hackathon ontem? Conta como foi</button>
      <button type="button" className="fab-publicar" onClick={() => irPara('eventos/cartaz')}><Icone nome="acoes/camera" tamanho={20} />Publicar cartaz</button>
      <AvaliarEvento aberta={avaliar} aoFechar={() => setAvaliar(false)} />
    </div>
  );
}

function AvaliarEvento({aberta, aoFechar}: {aberta: boolean; aoFechar: () => void}) {
  const [nota, setNota] = useState<Nota3 | null>('bom');
  const [indica, setIndica] = useState<boolean | null>(true);
  const {enviar, enviando, folhaLogin} = useEnviarAvaliacao();
  return (
    <>
    <Folha aberta={aberta} aoFechar={aoFechar} rotulo="Como foi o Hackathon?">
      <div><h2 className="t-h1">Como foi o Hackathon?</h2><p className="t-pequeno">Você marcou que ia · ontem 18h</p></div>
      <Rostos valor={nota} aoMudar={setNota} />
      <div className="linha-pergunta">
        <p className="t-pequeno">Indicaria pra quem curte tecnologia?</p>
        <Chip ativo={indica === true} onClick={() => setIndica(true)}>Sim</Chip>
        <Chip ativo={indica === false} onClick={() => setIndica(false)}>Não</Chip>
      </div>
      <Botao bloco disabled={!nota || enviando} onClick={() => { if (!nota) return; aoFechar();
        void enviar({alvo_tipo: 'evento', alvo_id: 'hackathon', nota: NOTA_DO_ROSTO[nota], marcas: indica === null ? [] : [indica ? 'indicaria' : 'não indicaria']}); }}>Enviar</Botao>
    </Folha>
    {folhaLogin}
    </>
  );
}

function Detalhe({e}: {e: Evento}) {
  const g = useGuia();
  const [lembrete, setLembrete] = useState(true);
  const [vou, setVou] = useState(false);
  return (
    <div className="pagina pagina--sem-margem">
      <div className="evento-capa"><CapaTema temas={e.interesses.length ? e.interesses : [e.tema]} /><BotaoRedondo icone="acoes/voltar" rotulo="Voltar" tamanho={36} className="sobre-capa" onClick={() => voltar('eventos')} /></div>
      <div className="pagina-miolo">
        <h1 className="t-h1">{e.titulo.replace(' · hoje 18h', '')}</h1>
        <dl className="tabela-info">
          <div><dt>Quando</dt><dd>{e.quando}</dd></div>
          <div><dt>Onde</dt><dd>{e.onde}</dd></div>
          <div><dt>Quem vai</dt><dd>{e.quem}</dd></div>
        </dl>
        <DicaMilton className="dica--legenda" tamanho={28}>{e.motivo}</DicaMilton>
        <div className="botoes-dupla">
          <Botao onClick={() => setVou(!vou)} aria-pressed={vou}>{vou ? 'Vou ✓' : 'Quero ir'}</Botao>
          <Botao tipo="secundario" onClick={() => irPara('')}>Ver no mapa</Botao>
        </div>
        {lembrete && (
          <div className="cartao lembrete">
            <Milton tamanho={32} seguir={false} />
            <span><strong>Quer lembrete às 17h30?</strong><small>Lembretes de eventos chegam pelo app.</small></span>
            <button type="button" className="botao-escuro">Baixar</button>
            <button type="button" className="fechar-x" aria-label="Dispensar" onClick={() => setLembrete(false)}>×</button>
          </div>
        )}
        <p className="t-legenda rodape-evento"><span>Publicado por um aluno · conferido {g.o.startsWith("a ") ? "pela" : "pelo"} {g.nome}</span><button type="button" className="link-acao">Denunciar</button></p>
      </div>
    </div>
  );
}

function FotoCartaz() {
  const arquivo = useRef<HTMLInputElement>(null);
  return (
    <div className="camera">
      <BotaoRedondo icone="acoes/fechar" rotulo="Fechar" tamanho={36} className="camera-fechar" onClick={() => voltar('eventos')} />
      <p className="camera-pilula"><Milton tamanho={22} seguir={false} />Enquadra o cartaz que eu leio</p>
      <div className="camera-quadro"><Cartaz className="cartaz--torto" /><i className="canto a" /><i className="canto b" /><i className="canto c" /><i className="canto d" /></div>
      <input ref={arquivo} type="file" accept="image/*" capture="environment" hidden onChange={() => irPara('eventos/confere', {substituir: true})} />
      <button type="button" className="obturador" aria-label="Tirar foto do cartaz" onClick={() => arquivo.current?.click()} />
    </div>
  );
}

function Confere() {
  const linhas = [['Título', 'Hackathon FCTE'], ['Data', 'Hoje, 27/11'], ['Hora', '18h às 23h'], ['Local', 'UED · auditório']];
  return (
    <div className="fluxo">
      <header className="topo topo--confere"><BotaoRedondo icone="acoes/voltar" rotulo="Voltar" tamanho={40} onClick={() => voltar('eventos')} /><Milton tamanho={48} humor="feliz" /><div className="topo-texto"><h1 className="t-h1">Li o cartaz!</h1><p>Confere antes de publicar</p></div></header>
      <div className="cartaz-mini"><Cartaz /></div>
      <dl className="tabela-info tabela-info--check">
        {linhas.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd><span aria-label="conferido">✓</span></div>)}
        <div><dt>Inscrição</dt><dd className="alerta">Não achei o link no cartaz</dd><button type="button" className="link-acao">Adicionar</button></div>
      </dl>
      <p className="nota-sucesso">✓ Conferi: nada ofensivo, data e local existem no campus.</p>
      <div className="fluxo-rodape">
        <div className="botoes-dupla"><Botao onClick={() => irPara('eventos/publicado', {substituir: true})}>Publicar</Botao><Botao tipo="secundario" onClick={() => voltar('eventos')}>Corrigir</Botao></div>
        <p className="t-legenda centro">Para publicar, entre com Google. Seu e-mail não aparece.</p>
      </div>
    </div>
  );
}

function Publicado() {
  return (
    <div className="pagina publicado">
      <Milton tamanho={96} humor="feliz" />
      <h1 className="publicado-titulo">Publicado!</h1>
      <p className="publicado-texto">O Hackathon FCTE já aparece em Eventos e no mapa. Aviso quem curte tecnologia.</p>
      <div className="mapa-mini"><img src={fotoMapa} alt="" /><span className="mapa-mini-pino"><Icone nome="badges/evento" tamanho={36} /><small>Hackathon · hoje 18h</small></span></div>
      <div className="espaco-flex" />
      <div className="botoes-dupla"><Botao onClick={() => irPara('')}>Ver no mapa</Botao><Botao tipo="secundario"
        onClick={() => { void navigator.share?.({title: 'Hackathon FCTE', url: location.origin}).catch(() => {}); }}>Compartilhar</Botao></div>
    </div>
  );
}

function SemEventos() {
  return (
    <div className="pagina">
      <CaixaMilton topo placeholder="Pergunte dos eventos {ao}…" aoEnviar={perguntarAoMilton} aoFalar={() => irPara('milton/ouvindo')} />
      <header className="topo-pagina"><h1 className="t-h1 grande">Eventos</h1><p className="t-pequeno">Do campus, pra você</p></header>
      <div className="vazio">
        <Milton tamanho={72} humor="pensando" />
        <h2 className="t-h2">Ainda não tenho eventos publicados</h2>
        <p className="t-pequeno centro">Em breve os alunos vão poder publicar cartazes e eu te aviso do que combina com você.</p>
      </div>
    </div>
  );
}

export function Eventos({tela}: {tela: string}) {
  const sub = tela.split('/')[1] || '';
  // Com o Supabase configurado, tudo é real (lista, detalhe, publicar, denunciar).
  if (contaDisponivel) {
    if (sub === 'interesses') return <InteressesReal />;
    if (sub === 'cartaz') return <FotoCartazReal />;
    if (sub === 'confere') return <ConfereReal />;
    if (sub === 'publicado') return <PublicadoReal />;
    if (sub) return <DetalheReal id={sub} />;
    return <ListaReal />;
  }
  if (!PROTOTIPO) return <SemEventos />;
  if (sub === 'interesses') return <Interesses />;
  if (sub === 'cartaz') return <FotoCartaz />;
  if (sub === 'confere') return <Confere />;
  if (sub === 'publicado') return <Publicado />;
  const e = EVENTOS.find((x) => x.id === sub);
  if (e) return <Detalhe e={e} />;
  return <Lista />;
}
