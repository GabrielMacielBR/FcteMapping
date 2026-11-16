/* Interface da página inicial: topo, botões do mapa, folha inferior (busca, atalhos, prédios,
   detalhe e rota) e o assistente. O mapa em si fica no CampusMapa (controle.ts). */
import {useEffect, useRef, useState, type PointerEvent as PointerEventReact} from 'react';
import {ICONES} from '../shared/ambientes.ts';
import {ATALHOS, distTexto, type Botao, type CampusMapa, type Item, type Nota} from './controle.ts';
import type {Passo} from './rotas.ts';
import {useLoja} from './loja.ts';
import {SVG} from './icones.ts';
import {Assistente} from './Assistente.tsx';

/* SVG constante (icones.ts / ambientes.ts) dentro de um elemento, como o código antigo fazia. */
function Html({html, className, style}: {html: string; className?: string; style?: React.CSSProperties}) {
  return <span className={className} style={style} dangerouslySetInnerHTML={{__html: html}} />;
}

const Voltar = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>
);
const Fechar = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
);
const Compartilhar = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><circle cx="18" cy="5.5" r="2.5"/><circle cx="6" cy="12" r="2.5"/><circle cx="18" cy="18.5" r="2.5"/><path d="M8.2 10.8l7.6-4.1M8.2 13.2l7.6 4.1"/></svg>
);
const Camera = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.4"/></svg>
);
const Balao = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 01-11.6 7.1L4 20.5l1.4-4.9A8 8 0 1121 12z"/><path d="M9 11h.01M12 11h.01M15 11h.01" strokeWidth="2.6"/></svg>
);

function ItemLista({it, selecionado}: {it: Item; selecionado?: boolean}) {
  return (
    <button type="button" className="cp-item" role="option" aria-selected={selecionado} onClick={() => it.ir()}>
      <Html className="ico" style={{background: it.cor}} html={it.icone || SVG.pino} />
      <span className="txt">
        <strong>{it.rotulo}</strong>
        <small>{it.extra + (it.distancia != null ? ` · ${distTexto(it.distancia)}` : '')}</small>
      </span>
      <svg className="seta" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M9 5l7 7-7 7"/></svg>
    </button>
  );
}

const NotaLi = ({nota}: {nota?: Nota}) => (nota ? <li className={nota.classe}>{nota.texto}</li> : null);

function PassoRota({p, ultimo, aoTocar}: {p: Passo; ultimo: boolean; aoTocar?: () => void}) {
  const icone = SVG[p.icone] || ICONES[p.icone] || SVG.reto;
  const tocavel = Boolean(aoTocar);
  return (
    <li className={`cp-step ${p.icone}${ultimo ? ' fim' : ''}`}
        {...(tocavel ? {tabIndex: 0, role: 'button', title: 'Ver este andar no mapa', onClick: aoTocar,
          onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); aoTocar!(); } }} : {})}>
      <Html className="ico" html={icone} />
      <span className="txt">{p.texto}{p.metros ? <small>{distTexto(p.metros)}</small> : null}</span>
    </li>
  );
}

export function App({ctl}: {ctl: CampusMapa}) {
  const ui = useLoja(ctl.ui);
  const mapaRef = useRef<HTMLDivElement>(null);
  const [assistente, setAssistente] = useState(() => new URLSearchParams(location.search).has('pergunta'));
  const [arrastando, setArrastando] = useState(false);
  const gesto = useRef({ativo: false, moveu: false, y0: 0, h0: 0});

  useEffect(() => {
    ctl.iniciar(mapaRef.current!).catch((e) => {
      console.error(e);
      ctl.aviso('Não foi possível abrir o mapa do campus. A coleta continua em /coleta.', 0);
    });
  }, [ctl]);

  useEffect(() => { document.body.classList.toggle('assistente-aberto', assistente); }, [assistente]);

  /* Alça: arrasta entre baixo, meio e alto; toque simples alterna baixo/meio. */
  const alca = {
    onPointerDown(ev: PointerEventReact<HTMLDivElement>) {
      if (!ctl.podeArrastar()) return;
      gesto.current = {ativo: true, moveu: false, y0: ev.clientY, h0: ctl.el.painel!.getBoundingClientRect().height};
      setArrastando(true);
      ev.currentTarget.setPointerCapture(ev.pointerId);
    },
    onPointerMove(ev: PointerEventReact<HTMLDivElement>) {
      const g = gesto.current;
      if (!g.ativo) return;
      const dy = g.y0 - ev.clientY;
      if (Math.abs(dy) > 4) g.moveu = true;
      ctl.arrastar(g.h0 + dy);
    },
    onPointerUp(ev: PointerEventReact<HTMLDivElement>) {
      const g = gesto.current;
      if (!g.ativo) return;
      g.ativo = false;
      setArrastando(false);
      ctl.soltar(g.moveu, g.y0 > ev.clientY);
    },
  };

  const d = ui.detalhe;
  const tem = (b: Botao) => Boolean(d && b in d.botoes);
  const href = (b: Botao, padrao: string) => d?.botoes[b]?.href || padrao;
  const rota = ui.rota;
  const resultado = rota?.resultado;
  const dentro = ui.dentro;

  return (
    <>
      <div id="mapa" ref={mapaRef} className="cp-map" aria-label="Mapa 3D do campus" />

      {/* Marca e, dentro de um prédio, o prédio aberto com os andares. */}
      <header className="cp-top">
        <a className="cp-brand" href="/" aria-label="Campus FCTE, voltar ao início">
          <span className="cp-mark" aria-hidden="true">
            <svg viewBox="0 0 32 32"><rect width="32" height="32" rx="9" fill="#003366"/><path d="M9 21.5V12l7-3.8 7 3.8v9.5" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinejoin="round"/><path d="M13.2 21.5v-5h5.6v5" fill="none" stroke="#7fd3a3" strokeWidth="2.4" strokeLinejoin="round"/></svg>
          </span>
          <span className="cp-brand-txt"><strong>Campus FCTE</strong><small>UnB · Gama</small></span>
        </a>
        <nav id="dentro" className="cp-inside" aria-label="Prédio aberto" hidden={!dentro}>
          <button id="sair" className="cp-inside-back" type="button" aria-label="Sair do prédio e voltar ao campus" onClick={() => ctl.sair(true)}>
            <Voltar />
          </button>
          <strong id="dentro-nome" className="cp-inside-name">{dentro?.nome}</strong>
          <div id="andares" className="cp-floors" role="group" aria-label="Andar" hidden={!dentro || dentro.andares.length < 2}>
            {dentro?.andares.map((a) => (
              <button key={a.nivel} type="button" data-nivel={a.nivel} aria-pressed={a.nivel === dentro.andar} onClick={() => ctl.trocarAndar(a.nivel)}>{a.nome}</button>
            ))}
          </div>
        </nav>
        {/* Assistente (AI first): pergunta em linguagem natural, responde com o mapa (Grupo 09) e o RUmo (Grupo 04). */}
        <button id="abrir-assistente" className="as-abrir" type="button" aria-controls="assistente" aria-expanded={assistente}
                onClick={() => setAssistente((v) => !v)}>
          <Balao /><span>Perguntar</span>
        </button>
      </header>

      {/* Controles do mapa, à direita. */}
      <div className="cp-fabs" aria-label="Controles do mapa">
        <button id="bussola" className="u-fab" type="button" aria-label="Norte e vista do campus inteiro" title="Ver o campus inteiro" onClick={() => ctl.visaoGeral(true)}>
          <svg ref={(el) => { ctl.el.bussola = el; }} viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5l4.2 9.5H7.8z" fill="#c8402e"/><path d="M12 21.5L7.8 12h8.4z" fill="currentColor"/></svg>
        </button>
        <button id="perspectiva" className="u-fab" type="button" aria-pressed={ui.tresD} aria-label="Alternar 3D e vista de cima" title="3D ou vista de cima" onClick={ctl.alternar3D}>
          {ui.tresD ? '3D' : '2D'}
        </button>
        <button id="localizar" className="u-fab" type="button" aria-pressed={ui.localizado} aria-label="Mostrar onde estou" title="Onde estou" onClick={ctl.localizar}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="3.6" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="7.5"/><path d="M12 1.8v2.7M12 19.5v2.7M1.8 12h2.7M19.5 12h2.7"/></svg>
        </button>
      </div>

      {/* Ação principal do projeto: coletar. Fica sempre à mão, como o "reportar" do Waze. */}
      <a id="coletar" className="cp-collect" href="/coleta" aria-label="Coletar fotos e dados">
        <Camera />
        <span>Coletar</span>
      </a>

      <p id="aviso" className="cp-toast" role="status" hidden={!ui.aviso}>{ui.aviso}</p>

      {/* Folha inferior (painel à esquerda no computador): busca, atalhos, prédios e detalhe. */}
      <section id="painel" ref={(el) => { ctl.el.painel = el; }} className={`cp-sheet${arrastando ? ' arrastando' : ''}`}
               data-altura={ui.altura} aria-label="Busca e informações">
        <div id="alca" className="cp-grip" aria-hidden="true" {...alca} onPointerCancel={alca.onPointerUp}><span /></div>

        <div className="cp-search">
          <svg className="cp-search-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>
          <input id="busca" ref={(el) => { ctl.el.busca = el; }} type="search" placeholder="Para onde? Prédio, sala, banheiro…" autoComplete="off" enterKeyHint="search"
                 role="combobox" aria-expanded={ui.vista === 'v-lista'} aria-controls="resultados" aria-autocomplete="list" aria-label="Buscar prédio, sala ou serviço"
                 value={ui.busca} onChange={(e) => ctl.digitar(e.target.value)} onFocus={ctl.focoBusca} onKeyDown={ctl.teclaBusca} />
          <button id="falar" className="cp-search-mic" type="button" aria-label="Falar para onde quer ir" aria-pressed={ui.ouvindo} hidden={!ui.podeFalar} onClick={ctl.falar}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0013 0M12 17.5V21"/></svg>
          </button>
          <button id="limpar" className="cp-search-clear" type="button" aria-label="Limpar busca" hidden={!ui.busca} onClick={ctl.limparBusca}>
            <Fechar />
          </button>
        </div>

        <div className="cp-sheet-body" ref={(el) => { ctl.el.corpo = el; }}>
          {/* Início: atalhos e prédios */}
          <div id="v-inicio" className="cp-view" hidden={ui.vista !== 'v-inicio'}>
            <button id="abrir-assistente-2" className="as-atalho" type="button" aria-controls="assistente" aria-expanded={assistente}
                    onClick={() => setAssistente((v) => !v)}>
              <span className="ico" aria-hidden="true"><Balao /></span>
              <span className="txt"><strong>Pergunte ao assistente</strong><small>Onde fica uma sala, o que tem no RU hoje, pré-requisitos…</small></span>
            </button>
            <div id="atalhos" className="cp-quick" role="group" aria-label="Encontrar no campus">
              {ATALHOS.map((a, i) => (
                <button key={a.nome} type="button" className="u-chip" data-cats={a.cats.join(',')} aria-pressed={ui.atalho === i} onClick={() => ctl.abrirAtalho(i)}>
                  <Html className="bola" style={{background: a.cor}} html={a.icone ? ICONES[a.icone] : SVG.pino} />
                  {a.nome}
                </button>
              ))}
            </div>
            <button id="compartilhar-local" className="cp-share-me" type="button" onClick={ctl.compartilharLocal}>
              <span className="ico" aria-hidden="true"><Compartilhar /></span>
              <span className="txt"><strong>Compartilhar onde estou</strong><small>Manda um link com seu ponto no campus</small></span>
            </button>
            <h3 className="cp-h">Prédios com mapa por dentro</h3>
            <ul id="lista-predios" className="cp-list">
              {ui.predios.map((it) => <li key={it.rotulo}><ItemLista it={it} /></li>)}
            </ul>
            <p className="cp-foot">Outros prédios aparecem no mapa. Toque num deles para ver os dados.</p>
          </div>

          {/* Resultados da busca ou de um atalho */}
          <div id="v-lista" className="cp-view" hidden={ui.vista !== 'v-lista'}>
            <div className="cp-view-head">
              <button id="lista-voltar" className="cp-back" type="button" aria-label="Voltar" onClick={ctl.voltarDaLista}><Voltar /></button>
              <h3 id="lista-titulo" className="cp-h">{ui.lista.titulo}</h3>
            </div>
            <ul id="resultados" className="cp-list" role="listbox" aria-label="Resultados">
              <NotaLi nota={ui.lista.antes} />
              {ui.lista.itens.map((it, i) => (
                <li key={`${i}-${it.rotulo}-${it.extra}`}><ItemLista it={it} selecionado={ui.lista.comSelecao ? i === ui.atual : undefined} /></li>
              ))}
              <NotaLi nota={ui.lista.depois} />
            </ul>
          </div>

          {/* Detalhe de um prédio ou de uma sala */}
          <article id="v-detalhe" className="cp-view" hidden={ui.vista !== 'v-detalhe'} aria-labelledby="d-nome">
            <div className="cp-view-head">
              <button id="detalhe-voltar" className="cp-back" type="button" aria-label="Voltar" onClick={ctl.voltar}><Voltar /></button>
              <span id="d-tipo" className="u-tag" style={{background: d?.cor || undefined}}>{d?.tipo}</span>
              <button id="detalhe-fechar" className="cp-back cp-close" type="button" aria-label="Fechar" onClick={ctl.inicio}><Fechar /></button>
            </div>
            <h2 id="d-nome" className="cp-title">{d?.nome}</h2>
            <ul id="d-fatos" className="cp-facts">
              {d?.fatos.map((f, i) => <li key={i}><Html style={{display: 'contents'}} html={f.svg} />{f.texto}</li>)}
            </ul>
            <div className="cp-actions">
              <button id="d-rota" className="u-btn u-btn--principal u-btn--bloco" type="button" hidden={!tem('d-rota')} onClick={ctl.rotaAteSelecionado}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 19c3-1 4-5 7-7s4 0 7-7"/><circle cx="5" cy="19" r="2" fill="currentColor"/><path d="M15 5h4v4"/></svg>
                <span className="rotulo">Como chegar</span>
              </button>
              <div className="cp-actions-row">
                <button id="d-entrar" className="u-btn" type="button" hidden={!tem('d-entrar')} onClick={ctl.entrarNoSelecionado}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" aria-hidden="true"><path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/></svg>
                  <span className="rotulo">Ver por dentro</span>
                </button>
                <a id="d-fotografar" className="u-btn" href={href('d-fotografar', '/coleta')} hidden={!tem('d-fotografar')}>
                  <Camera /><span className="rotulo">Fotografar</span>
                </a>
                <a id="d-coletar" className="u-btn" href={href('d-coletar', '/coleta')} hidden={!tem('d-coletar')}>
                  <Camera /><span className="rotulo">Coletar aqui</span>
                </a>
                <button id="d-compartilhar" className="u-btn" type="button" hidden={!tem('d-compartilhar')} aria-label="Compartilhar" onClick={ctl.compartilharSelecao}>
                  <Compartilhar /><span className="rotulo">Enviar</span>
                </button>
              </div>
              <a id="d-ficha" className="u-btn u-btn--fantasma u-btn--bloco" href={href('d-ficha', '/planta')} hidden={!tem('d-ficha')}>
                <span className="rotulo">{d?.botoes['d-ficha']?.texto}</span>
              </a>
            </div>
            <p id="d-nota" className="cp-foot" hidden={!d?.nota}>{d?.nota}</p>
          </article>

          {/* Rota a pé */}
          <div id="v-rota" className="cp-view" hidden={ui.vista !== 'v-rota'}>
            <div className="cp-view-head">
              <h3 className="cp-h">Rota a pé</h3>
              <button id="rota-fechar" className="cp-back cp-close" type="button" aria-label="Fechar a rota" onClick={ctl.fecharRota}><Fechar /></button>
            </div>
            <div className="cp-route-ends">
              <div className="cp-route-line" aria-hidden="true"><span className="a" /><i /><span className="b" /></div>
              <div className="cp-route-fields">
                <button id="r-de" className={`cp-route-field${rota?.origem ? '' : ' vazio'}`} type="button" onClick={() => ctl.escolherPonta('origem')}>
                  <small>De</small><span className="rotulo">{rota?.origem?.nome || 'Escolha o ponto de partida'}</span>
                </button>
                <button id="r-para" className={`cp-route-field${rota?.destino ? '' : ' vazio'}`} type="button" onClick={() => ctl.escolherPonta('destino')}>
                  <small>Para</small><span className="rotulo">{rota?.destino?.nome || 'Escolha o destino'}</span>
                </button>
              </div>
              <button id="r-trocar" className="cp-back" type="button" aria-label="Inverter origem e destino" onClick={ctl.trocarPontas}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M8 4v16M4 8l4-4 4 4M16 20V4M12 16l4 4 4-4"/></svg>
              </button>
            </div>
            <button id="r-acessivel" className="u-chip cp-route-a11y" type="button" aria-pressed={Boolean(rota?.acessivel)} onClick={ctl.alternarAcessivel}>
              <span className="bola" style={{background: '#d98a1e'}}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><circle cx="10" cy="4" r="1.8" fill="currentColor"/><path d="M10 7v6h5l3 5"/><path d="M14 17a5 5 0 11-6-6"/></svg></span>
              Sem escadas
            </button>
            <p id="r-calculando" className="cp-nota" hidden={!ui.calculando}>Calculando a rota…</p>
            <p id="r-erro" className="cp-erro" role="alert" hidden={!ui.erroRota}>{ui.erroRota}</p>
            <div id="r-resumo" className="cp-route-sum" hidden={!resultado}>
              <strong id="r-tempo">{resultado ? `${resultado.minutos} min` : ''}</strong>
              <span id="r-distancia">{resultado ? `${distTexto(resultado.metros)} a pé${rota?.acessivel ? ' · sem escadas' : ''}` : ''}</span>
            </div>
            <div id="r-acoes" className="cp-actions-row" hidden={!resultado}>
              <button id="r-iniciar" className="u-btn u-btn--principal" type="button" hidden={ui.navegando} onClick={ctl.iniciarNavegacao}>
                <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2L4.5 20.3l.7.7L12 18l6.8 3 .7-.7z"/></svg>
                Iniciar
              </button>
              <button id="r-parar" className="u-btn" type="button" hidden={!ui.navegando} onClick={ctl.pararNavegacao}>Parar</button>
              <button id="r-compartilhar" className="u-btn" type="button" onClick={ctl.compartilharRota}>
                <Compartilhar />
                Enviar rota
              </button>
            </div>
            <ol id="r-passos" className="cp-steps" aria-label="Passo a passo">
              {resultado?.passos.map((p, i) => (
                <PassoRota key={i} p={p} ultimo={i === resultado.passos.length - 1}
                           aoTocar={p.andar !== undefined && (p.predio || resultado.predioDestino) ? () => ctl.verPasso(p) : undefined} />
              ))}
            </ol>
          </div>
        </div>
      </section>

      <Assistente aberto={assistente} fechar={() => setAssistente(false)} abrir={() => setAssistente(true)} />
    </>
  );
}
