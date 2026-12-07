/* Componentes do design system (Figma, página Componentes) em React.
   Estilos em src/ui/ui.css; cores pelos tokens (src/styles/tokens.css). */
import {useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {montarPet, type PetMontado} from '../pets/mascote.ts';
import {petPorId, type PetId} from '../pets/index.ts';
import {CHAVES, useGuardado} from '../app/armazem.ts';
import {Icone} from './Icone.tsx';
import {useGuia} from '../pets/usarGuia.ts';

/* ---------- Milton (o guia) ---------- */

/* O guia do app: o pet escolhido no pacotinho (pets/mascote.ts), animado, olhando para o dedo.
   O robô antigo saiu (02/12). Antes da escolha aparece o Milton (a baratinha), ou `petAntes` (a introdução mostra
   um bicho por passo, como prévia do pacotinho). Menor que 36 px, fica parado. `global`: recebe o
   humor e os gestos do app inteiro (milton-humor, milton-gesto). O nome Milton ficou no código. */
export function Milton({tamanho = 40, humor = 'neutro', seguir = true, rotulo = '', className = '', global = false, gesto, petAntes}:
  {tamanho?: number; humor?: string; seguir?: boolean; rotulo?: string; className?: string; corpo?: boolean; global?: boolean; gesto?: string; petAntes?: PetId}) {
  const el = useRef<HTMLSpanElement>(null);
  const vivo = useRef<PetMontado | null>(null);
  const [pet] = useGuardado<string | null>(CHAVES.pet, null);
  const id = petPorId(pet)?.id ?? petAntes;
  useEffect(() => {
    if (!el.current) return;
    const alvo = el.current;
    vivo.current = montarPet(alvo, {humor, global, interativo: seguir, parado: tamanho < 36, ...(id ? {id} : {})});
    return () => { vivo.current?.destruir(); vivo.current = null; alvo.replaceChildren(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seguir, global, id]);
  useEffect(() => { vivo.current?.humor(humor); }, [humor]);
  useEffect(() => { if (gesto) vivo.current?.gesto(gesto); }, [gesto]);
  return <span ref={el} className={`milton ${className}`} style={{width: tamanho, height: tamanho}} role={rotulo ? 'img' : undefined} aria-label={rotulo || undefined} aria-hidden={rotulo ? undefined : true} />;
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
      {fonte && <p className="fonte tecnico">Fonte: {fonte}</p>}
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

export function CaixaMilton({placeholder, aoEnviar, aoFalar, milton = false, topo = false}: {placeholder?: string; aoEnviar: (t: string) => void; aoFalar?: () => void; milton?: boolean; topo?: boolean}) {
  const g = useGuia();
  const dica = (placeholder ?? 'Peça qualquer coisa {ao}…').replace('{ao}', g.ao);
  const campo = useRef<HTMLInputElement>(null);
  return (
    <form className={`caixa-milton ${milton || topo ? 'caixa-milton--rosto' : ''} ${topo ? 'caixa-milton--topo' : ''}`} onSubmit={(e) => {
      e.preventDefault();
      const t = campo.current?.value.trim();
      if (t) { aoEnviar(t); campo.current!.value = ''; }
    }}>
      {(milton || topo) && <Milton tamanho={topo ? 32 : 28} seguir={false} />}
      <input ref={campo} type="text" placeholder={dica} aria-label={dica.replace('…', '')} enterKeyHint="send" autoComplete="off" maxLength={1000} />
      {aoFalar && <BotaoRedondo icone="acoes/microfone" rotulo={`Falar ${g.com}`} onClick={aoFalar} tamanho={topo ? 40 : 42} />}
    </form>
  );
}
