/* Componentes do design system (Figma, página Componentes) em React.
   Estilos em src/ui/ui.css; cores pelos tokens (src/styles/tokens.css). */
import {useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {montarCapivara, type MiltonVivo} from './milton.ts';
import type {Lugar} from '../milton3d/palco.ts';
import {montarMiltonWobnimo} from '../milton3d/wobnimo.ts';
import {temMiltonRive} from '../shared/milton-rive.ts';
import {montarPet} from '../pets/mascote.ts';
import {CHAVES, useGuardado} from '../app/armazem.ts';
import {Icone} from './Icone.tsx';

/* ---------- Milton ---------- */

/* Milton em 3D (src/milton3d) do tamanho 36 px para cima; menor que isso (dicas de 22 a 32 px)
   ou sem WebGL, o desenho 2D animado do Figma. `corpo`: capivara inteira (comemorações,
   carregamento); `global`: recebe o humor e os gestos do app inteiro (o da barra de abas). */
export function Milton({tamanho = 40, humor = 'neutro', seguir = true, rotulo = '', className = '', corpo, global = false, gesto}:
  {tamanho?: number; humor?: string; seguir?: boolean; rotulo?: string; className?: string; corpo?: boolean; global?: boolean; gesto?: string}) {
  const el = useRef<HTMLSpanElement>(null);
  const vivo = useRef<MiltonVivo | Lugar | null>(null);
  const humorAtual = useRef(humor);
  humorAtual.current = humor;
  // O pet escolhido no pacotinho toma o lugar do Milton (pets/mascote.ts).
  const [pet] = useGuardado<string | null>(CHAVES.pet, null);
  useEffect(() => {
    if (!el.current) return;
    const alvo = el.current;
    const meuPet = pet ? montarPet(alvo, {humor, global, interativo: seguir, parado: tamanho < 36}) : null;
    if (meuPet) {
      const lugar: Lugar = {humor: (h: string) => meuPet.humor(h), gesto: (g: string) => meuPet.gesto(g), destruir: () => meuPet.destruir()};
      vivo.current = lugar;
      return () => { vivo.current?.destruir(); vivo.current = null; alvo.replaceChildren(); };
    }
    // Milton no Wobnimo (capivara 3D de pelúcia, src/milton3d/wobnimo.ts); sem WebGL2, o desenho 2D.
    const tres = tamanho >= 28 ? montarMiltonWobnimo(alvo, {humor, global, interativo: seguir}) : null;
    vivo.current = tres || montarCapivara(alvo, {humor, seguir, rotulo});
    // Milton em Rive (2.5D): se /assets/milton/milton.riv existir, ele assume o lugar.
    let ativo = true;
    if (tamanho >= 28) {
      void temMiltonRive().then((sim) => (sim ? import('../milton3d/rive.ts') : null)).then((m) => m && m.montarMiltonRive(alvo, {humor: humorAtual.current, corpo: corpo ?? tamanho >= 96, global})).then((r) => {
        if (!r) return;
        if (!ativo) { r.destruir(); return; }
        vivo.current?.destruir();
        vivo.current = r;
      }).catch(() => {});
    }
    return () => { ativo = false; vivo.current?.destruir(); vivo.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seguir, corpo, global, pet]);
  useEffect(() => { vivo.current?.humor(humor); }, [humor]);
  useEffect(() => { if (gesto && vivo.current && 'gesto' in vivo.current) (vivo.current as Lugar).gesto(gesto as never); }, [gesto]);
  return <span ref={el} className={`milton ${className}`} style={{width: tamanho, height: tamanho}} aria-hidden={rotulo ? undefined : true} />;
}

/* ---------- Botão ---------- */

type BotaoProps = ButtonHTMLAttributes<HTMLButtonElement> & {tipo?: 'primario' | 'secundario' | 'texto'; bloco?: boolean; icone?: string};
export function Botao({tipo = 'primario', bloco = false, icone, className = '', children, ...resto}: BotaoProps) {
  return (
    <button type="button" className={`botao botao--${tipo} ${bloco ? 'botao--bloco' : ''} ${className}`} {...resto}>
      {icone && <Icone nome={icone} tamanho={20} />}
      {children}
    </button>
  );
}

/* ---------- Chip (filtro, sugestão, etiqueta) ---------- */

export function Chip({ativo, onClick, children, className = ''}: {ativo?: boolean; onClick?: () => void; children: ReactNode; className?: string}) {
  if (!onClick) return <span className={`chip ${ativo ? 'chip--ativo' : ''} ${className}`}>{children}</span>;
  return <button type="button" className={`chip ${ativo ? 'chip--ativo' : ''} ${className}`} aria-pressed={ativo} onClick={onClick}>{children}</button>;
}

export function Etiqueta({tom = 'sutil', children}: {tom?: 'sutil' | 'sucesso' | 'alerta' | 'acao'; children: ReactNode}) {
  return <span className={`etiqueta etiqueta--${tom}`}>{children}</span>;
}

/* ---------- Dica do Milton (caixa sutil com o rostinho) ---------- */

export function DicaMilton({children, humor = 'neutro', tamanho = 32, className = ''}: {children: ReactNode; humor?: string; tamanho?: number; className?: string}) {
  return (
    <div className={`dica ${className}`}>
      <Milton tamanho={tamanho} humor={humor} />
      <p>{children}</p>
    </div>
  );
}

/* ---------- Card de resposta (Milton + título + texto + fonte + botão) ---------- */

export function CardResposta({titulo, children, fonte, acao, humor = 'neutro'}: {titulo: string; children?: ReactNode; fonte?: string; acao?: ReactNode; humor?: string}) {
  return (
    <article className="card-resposta">
      <header><Milton tamanho={40} humor={humor} /><h3>{titulo}</h3></header>
      {children && <div className="card-resposta-texto">{children}</div>}
      {fonte && <p className="fonte">Fonte: {fonte}</p>}
      {acao}
    </article>
  );
}

/* ---------- Topo das telas cheias ---------- */

export function Topo({titulo, subtitulo, aoVoltar, direita, milton}: {titulo: string; subtitulo?: string; aoVoltar?: () => void; direita?: ReactNode; milton?: boolean}) {
  return (
    <header className="topo">
      {aoVoltar && <BotaoRedondo icone="acoes/voltar" rotulo="Voltar" onClick={aoVoltar} />}
      {milton && <Milton tamanho={40} />}
      <div className="topo-texto">
        <h1>{titulo}</h1>
        {subtitulo && <p>{subtitulo}</p>}
      </div>
      {direita}
    </header>
  );
}

export function BotaoRedondo({icone, rotulo, onClick, tamanho = 40, className = ''}: {icone: string; rotulo: string; onClick?: () => void; tamanho?: number; className?: string}) {
  return (
    <button type="button" className={`redondo ${className}`} style={{width: tamanho, height: tamanho}} aria-label={rotulo} title={rotulo} onClick={onClick}>
      <Icone nome={icone} tamanho={Math.round(tamanho * .6)} />
    </button>
  );
}

/* ---------- Progresso das entrevistas (pontinhos) ---------- */

export function Progresso({total, atual}: {total: number; atual: number}) {
  return (
    <div className="progresso" role="progressbar" aria-valuemin={1} aria-valuemax={total} aria-valuenow={atual + 1} aria-label={`Passo ${atual + 1} de ${total}`}>
      {Array.from({length: total}, (_, i) => <i key={i} className={i === atual ? 'atual' : i < atual ? 'feito' : ''} />)}
    </div>
  );
}

/* ---------- Opção grande (entrevistas) ---------- */

export function Opcao({icone, figura, titulo, texto, ativo, onClick}: {icone?: string; figura?: string; titulo: string; texto?: string; ativo?: boolean; onClick?: () => void}) {
  return (
    <button type="button" className={`opcao ${ativo ? 'opcao--ativa' : ''}`} aria-pressed={ativo} onClick={onClick}>
      {icone && <span className="opcao-icone"><Icone nome={icone} tamanho={36} /></span>}
      {figura && <span className="opcao-icone"><Icone nome={figura} tamanho={48} /></span>}
      <span className="opcao-texto"><strong>{titulo}</strong>{texto && <small>{texto}</small>}</span>
    </button>
  );
}

/* ---------- Interruptor ---------- */

export function Interruptor({titulo, texto, ligado, aoMudar}: {titulo: string; texto?: string; ligado: boolean; aoMudar: (v: boolean) => void}) {
  return (
    <label className="interruptor">
      <span className="interruptor-texto"><strong>{titulo}</strong>{texto && <small>{texto}</small>}</span>
      <input type="checkbox" role="switch" checked={ligado} onChange={(e) => aoMudar(e.target.checked)} />
    </label>
  );
}

/* ---------- Contador (−  5º  +) ---------- */

export function Contador({rotulo, valor, aoMudar, min = 1, max = 20, sufixo = ''}: {rotulo: string; valor: number; aoMudar: (v: number) => void; min?: number; max?: number; sufixo?: string}) {
  return (
    <div className="contador" role="group" aria-label={rotulo}>
      <button type="button" aria-label="Menos" disabled={valor <= min} onClick={() => aoMudar(valor - 1)}>−</button>
      <span><small>{rotulo}</small><strong aria-live="polite">{valor}{sufixo}</strong></span>
      <button type="button" aria-label="Mais" disabled={valor >= max} onClick={() => aoMudar(valor + 1)}>+</button>
    </div>
  );
}

/* ---------- Estrelas ---------- */

export function Estrelas({valor, aoMudar, tamanho = 18}: {valor: number; aoMudar?: (v: number) => void; tamanho?: number}) {
  if (!aoMudar) {
    return (
      <span className="estrelas" role="img" aria-label={`${valor.toLocaleString('pt-BR')} de 5 estrelas`}>
        {[1, 2, 3, 4, 5].map((i) => <Icone key={i} nome="acoes/estrela" tamanho={tamanho} className={i <= Math.round(valor) ? '' : 'apagada'} />)}
      </span>
    );
  }
  return (
    <span className="estrelas estrelas--editar" role="radiogroup" aria-label="Nota">
      {[1, 2, 3, 4, 5].map((i) => (
        <button key={i} type="button" role="radio" aria-checked={valor === i} aria-label={`${i} ${i === 1 ? 'estrela' : 'estrelas'}`} onClick={() => aoMudar(i)}>
          <Icone nome="acoes/estrela" tamanho={tamanho} className={i <= valor ? '' : 'apagada'} />
        </button>
      ))}
    </span>
  );
}

/* ---------- Rostos de avaliação rápida (Ruim · Ok · Bom) ---------- */

export type Nota3 = 'ruim' | 'ok' | 'bom';
const ROSTOS: {id: Nota3; rotulo: string; humor: string}[] = [
  {id: 'ruim', rotulo: 'Ruim', humor: 'erro'}, {id: 'ok', rotulo: 'Ok', humor: 'neutro'}, {id: 'bom', rotulo: 'Bom', humor: 'feliz'},
];
export function Rostos({valor, aoMudar}: {valor: Nota3 | null; aoMudar: (v: Nota3) => void}) {
  return (
    <div className="rostos" role="radiogroup" aria-label="Como foi">
      {ROSTOS.map((r) => (
        <button key={r.id} type="button" role="radio" aria-checked={valor === r.id} className={valor === r.id ? 'ativo' : ''} onClick={() => aoMudar(r.id)}>
          <Milton tamanho={44} humor={r.humor} seguir={false} />
          <span>{r.rotulo}</span>
        </button>
      ))}
    </div>
  );
}

/* ---------- Folha (bottom sheet sobre a tela) ---------- */

export function Folha({aberta, aoFechar, children, rotulo}: {aberta: boolean; aoFechar: () => void; children: ReactNode; rotulo: string}) {
  const painel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!aberta) return;
    const anterior = document.activeElement as HTMLElement | null;
    // O foco vai para a folha (leitor de tela anuncia o título), sem acender o anel no 1º botão.
    painel.current?.focus({preventScroll: true});
    const tecla = (e: KeyboardEvent) => { if (e.key === 'Escape') aoFechar(); };
    addEventListener('keydown', tecla);
    return () => { removeEventListener('keydown', tecla); anterior?.focus?.({preventScroll: true}); };
  }, [aberta, aoFechar]);
  // Fechar anima (movimento.css: .fechando): a folha fica montada mais um instante, descendo.
  const [montada, setMontada] = useState(aberta);
  const [fechando, setFechando] = useState(false);
  useEffect(() => {
    if (aberta) { setMontada(true); setFechando(false); return; }
    if (!montada) return;
    setFechando(true);
    const t = setTimeout(() => { setMontada(false); setFechando(false); }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 220);
    return () => clearTimeout(t);
  }, [aberta]);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!montada) return null;
  return createPortal(
    <div className={`folha-fundo ${fechando ? 'fechando' : ''}`} onClick={(e) => { if (e.target === e.currentTarget) aoFechar(); }}>
      <div ref={painel} className="folha" role="dialog" aria-modal="true" aria-label={rotulo} tabIndex={-1}>
        <span className="folha-alca" aria-hidden="true" />
        {children}
      </div>
    </div>,
    document.body,
  );
}

/* ---------- Linha de lista com ícone ---------- */

export function Linha({icone, milton, titulo, texto, direita, onClick, href}: {icone?: string; milton?: boolean; titulo: ReactNode; texto?: ReactNode; direita?: ReactNode; onClick?: () => void; href?: string}) {
  const miolo = (
    <>
      {icone && <Icone nome={icone} tamanho={32} />}
      {milton && <Milton tamanho={32} seguir={false} />}
      <span className="linha-texto"><strong>{titulo}</strong>{texto && <small>{texto}</small>}</span>
      {direita}
    </>
  );
  if (href) return <a className="linha" href={href}>{miolo}</a>;
  if (onClick) return <button type="button" className="linha" onClick={onClick}>{miolo}</button>;
  return <div className="linha">{miolo}</div>;
}

/* ---------- Caixa "Peça qualquer coisa ao Milton…" ---------- */

export function CaixaMilton({placeholder = 'Peça qualquer coisa ao Milton…', aoEnviar, aoFalar, milton = false}: {placeholder?: string; aoEnviar: (t: string) => void; aoFalar?: () => void; milton?: boolean}) {
  const campo = useRef<HTMLInputElement>(null);
  return (
    <form className={`caixa-milton ${milton ? 'caixa-milton--rosto' : ''}`} onSubmit={(e) => {
      e.preventDefault();
      const t = campo.current?.value.trim();
      if (t) { aoEnviar(t); campo.current!.value = ''; }
    }}>
      {milton && <Milton tamanho={28} seguir={false} />}
      <input ref={campo} type="text" placeholder={placeholder} aria-label={placeholder.replace('…', '')} enterKeyHint="send" autoComplete="off" maxLength={1000} />
      {aoFalar && <BotaoRedondo icone="acoes/microfone" rotulo="Falar com o Milton" onClick={aoFalar} tamanho={42} />}
    </form>
  );
}
