/* Pacotinho do Cerrado: na primeira abertura a pessoa rasga o pacotinho puxando
   a fita de cima, as cinco cartas saem com confete e ela escolhe o pet que a acompanha no app.
   A escolha é para sempre (não tem troca). Fica em CHAVES.pet (este aparelho) e, com conta, sobe para `preferencias` (conta.ts).
   Um toque ou Enter no pacote rasga sozinho; com movimento reduzido tudo acontece sem animação. */
import {useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent as EventoPonteiro} from 'react';
import {Botao} from '../../ui/componentes.tsx';
import {irPara} from '../navegacao.ts';
import {CHAVES, CHAVE_PACOTINHO_DEPOIS, gravar, ler, useGuardado} from '../armazem.ts';
import {PETS, carregarPet, carregarPlayer, petPorId, type PetId} from '../../pets/index.ts';
import {PetVivo} from '../../pets/PetVivo.tsx';
import {confete} from '../confete.ts';
import '../pacotinho.css';

type Fase = 'fechado' | 'abrindo' | 'cartas' | 'escolhido';

const CONFETE = ['#f6c33b', '#ec9a62', '#c0603a', '#6e4a86', '#2f6690', '#2b8ca3', ...PETS.map((p) => p.carta.fundo2), '#fffaf0'];
const reduzido = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const destino = (tela: string) => (tela === 'pacotinho/perfil' ? 'perfil' : ler(CHAVES.boasVindas, false) ? '' : 'boas-vindas');

/* Mesma linguagem dos selos do app (ícones do Figma): cores chapadas, contorno marrom-escuro e
   profundidade em camadas (2.5D), sem degradê. */
const TINTA = '#3b2a1c';
const AZUL = {base: '#4a86b8', sombra: '#356c9a', luz: '#73a9d4', selo: '#2f6690', sulco: '#24507a'};
const Y_PICOTE = 44;
const X0 = 16, X1 = 204;
const CORPO = `M ${X0} ${Y_PICOTE} C 9 110 9 210 ${X0} 274 L ${X1} 274 C 211 210 211 110 ${X1} ${Y_PICOTE} Z`;

/** Borda serrilhada (o picote das pontas), de x0 até x1 (em qualquer sentido) na altura y. */
function serrilha(x0: number, x1: number, y: number, dente: number, direcao: 1 | -1): string {
  const passo = x1 > x0 ? dente : -dente, n = Math.round(Math.abs(x1 - x0) / dente);
  let d = '';
  for (let i = 0; i < n; i++) { const x = x0 + i * passo; d += ` L ${x + passo / 2} ${y + direcao * dente * 0.55} L ${x + passo} ${y}`; }
  return d;
}

const sulcos = (y0: number, y1: number) => Array.from({length: 23}, (_, i) => X0 + 6 + i * 8).map((x) => `M ${x} ${y0} L ${x} ${y1}`).join(' ');

/** A fita de cima: selo serrilhado com sulcos e a etiqueta "puxe". */
const Fita = () => (
  <>
    <path d={`M ${X0} 20${serrilha(X0, X1, 20, 8, -1)} L ${X1} ${Y_PICOTE} L ${X0} ${Y_PICOTE} Z`} fill={AZUL.selo} stroke={TINTA} strokeWidth="2.5" strokeLinejoin="round" />
    <path d={sulcos(25, 40)} stroke={AZUL.sulco} strokeWidth="2" strokeLinecap="round" />
    <g className="pacote-puxe">
      <rect x="24" y="23" width="60" height="18" rx="9" fill="#f6c33b" stroke={TINTA} strokeWidth="2" />
      <text x="54" y="36" textAnchor="middle">puxe →</text>
    </g>
  </>
);

/** O verso das cartas: a patinha do rótulo do pacote, num selo amarelo. */
const VersoPatinha = () => (
  <svg viewBox="0 0 80 80" aria-hidden="true">
    <circle cx="40" cy="40" r="34" fill="#f9dc8b" stroke={TINTA} strokeWidth="3" />
    <path d="M 40 40 C 52 40 59 49 59 56 C 59 62 53 64 40 64 C 27 64 21 62 21 56 C 21 49 28 40 40 40 Z" fill={TINTA} />
    <ellipse cx="24.5" cy="34" rx="5" ry="6.4" fill={TINTA} transform="rotate(-20 24.5 34)" />
    <ellipse cx="35" cy="26" rx="5.3" ry="6.8" fill={TINTA} transform="rotate(-6 35 26)" />
    <ellipse cx="45" cy="26" rx="5.3" ry="6.8" fill={TINTA} transform="rotate(6 45 26)" />
    <ellipse cx="55.5" cy="34" rx="5" ry="6.4" fill={TINTA} transform="rotate(20 55.5 34)" />
  </svg>
);

function ArtePacote({progresso}: {progresso: number}) {
  // O rasgo avança da esquerda pra direita: o pedaço solto descola girando no ponto do corte.
  const corte = X0 - 4 + progresso * (X1 - X0 + 12);
  return (
    <svg className="pacote-arte" viewBox="0 0 220 304" aria-hidden="true">
      <defs>
        <clipPath id="pac-corpo"><path d={CORPO} /></clipPath>
        <clipPath id="pac-preso"><rect x={corte} y="0" width="240" height={Y_PICOTE + 2} /></clipPath>
        <clipPath id="pac-solto"><rect x="-20" y="0" width={corte + 20} height={Y_PICOTE + 2} /></clipPath>
      </defs>

      {/* selo de baixo */}
      <path d={`M ${X0} 272 L ${X1} 272 L ${X1} 294${serrilha(X1, X0, 294, 8, 1)} Z`} fill={AZUL.selo} stroke={TINTA} strokeWidth="2.5" strokeLinejoin="round" />
      <path d={sulcos(277, 291)} stroke={AZUL.sulco} strokeWidth="2" strokeLinecap="round" />

      {/* corpo: almofadinha com luz à esquerda e sombra à direita, chapadas */}
      <g clipPath="url(#pac-corpo)">
        <rect x="0" y={Y_PICOTE} width="220" height="232" fill={AZUL.base} />
        <path d={`M 172 ${Y_PICOTE} L 220 ${Y_PICOTE} L 220 274 L 172 274 C 180 210 180 110 172 ${Y_PICOTE} Z`} fill={AZUL.sombra} />
        <path d={`M 24 ${Y_PICOTE + 8} C 19 110 19 210 24 266 L 33 266 C 28 210 28 110 33 ${Y_PICOTE + 8} Z`} fill={AZUL.luz} />
        <path className="pacote-reflexo" d="M -70 300 L -30 300 L 40 30 L 0 30 Z" fill="#fff" opacity=".13" />
      </g>
      <path d={CORPO} fill="none" stroke={TINTA} strokeWidth="2.5" strokeLinejoin="round" />

      {/* rótulo de papel creme, descolado do pacote (camada da frente) */}
      <g className="pacote-camada" style={{'--d': 1} as CSSProperties}>
        <rect x="45" y="80" width="138" height="146" rx="20" fill={TINTA} opacity=".22" />
        <rect x="40" y="74" width="140" height="146" rx="20" fill="#fbf6ec" stroke={TINTA} strokeWidth="2.5" />
        <circle cx="110" cy="122" r="31" fill="#f9dc8b" stroke={TINTA} strokeWidth="2.5" />
        {/* patinha */}
        <path d="M 110 122 C 121 122 128 130 128 137 C 128 143 122 145 110 145 C 98 145 92 143 92 137 C 92 130 99 122 110 122 Z" fill={TINTA} />
        <ellipse cx="96" cy="117" rx="4.6" ry="5.8" fill={TINTA} transform="rotate(-20 96 117)" />
        <ellipse cx="105.5" cy="110" rx="4.8" ry="6.2" fill={TINTA} transform="rotate(-6 105.5 110)" />
        <ellipse cx="115" cy="110" rx="4.8" ry="6.2" fill={TINTA} transform="rotate(6 115 110)" />
        <ellipse cx="124" cy="117" rx="4.6" ry="5.8" fill={TINTA} transform="rotate(20 124 117)" />
        <text x="110" y="184" textAnchor="middle" className="pacote-titulo">Pacotinho</text>
        <text x="110" y="205" textAnchor="middle" className="pacote-sub">5 pets · escolha 1</text>
      </g>

      {/* cinco selinhos misteriosos (camada mais à frente) */}
      <g className="pacote-camada" style={{'--d': 2} as CSSProperties}>
        {PETS.map((pet, i) => {
          const x = 62 + i * 24;
          return (
            <g key={pet.id}>
              <circle cx={x + 2} cy="250.5" r="10.5" fill={TINTA} opacity=".22" />
              <circle cx={x} cy="248" r="10.5" fill={pet.carta.fundo2} stroke={TINTA} strokeWidth="2" />
              <text x={x} y="252.5" textAnchor="middle" className="pacote-misterio">?</text>
            </g>
          );
        })}
      </g>

      {/* picote: por onde a fita sai */}
      <line x1={X0 + 3} y1={Y_PICOTE} x2={X1 - 3} y2={Y_PICOTE} stroke="#fbf6ec" strokeWidth="2" strokeDasharray="5 4" />

      {/* a fita: a parte ainda presa e a parte que já descolou */}
      <g clipPath="url(#pac-preso)"><Fita /></g>
      <g className="pacote-fita-voa">
        <g transform={`rotate(${(progresso * 24).toFixed(2)} ${corte} ${Y_PICOTE}) translate(0 ${(-progresso * 5).toFixed(2)})`}>
          <g clipPath="url(#pac-solto)"><Fita /></g>
        </g>
      </g>
    </svg>
  );
}

export function Pacotinho({tela}: {tela: string}) {
  const [pet] = useGuardado<PetId | null>(CHAVES.pet, null);
  // Do Perfil só chega quem ainda não escolheu ("Agora não"): volta pra lá no fim.
  const doPerfil = tela === 'pacotinho/perfil';
  const [fase, setFase] = useState<Fase>('fechado');
  const [progresso, setProgresso] = useState(0);
  const [escolha, setEscolha] = useState<PetId | null>(null);
  const [toques, setToques] = useState(0);
  // Enquanto as cartas voam para fora do pacote, a fileira não corta nada (sem rolagem).
  const [voando, setVoando] = useState(true);
  const pacote = useRef<HTMLButtonElement>(null);
  const lista = useRef<HTMLUListElement>(null);
  const papel = useRef<HTMLCanvasElement>(null);
  const centro = useRef({x: 0, y: 0});
  const arraste = useRef<{x0: number; largura: number; moveu: boolean} | null>(null);

  // Baixa os bichos enquanto a pessoa olha o pacote fechado.
  useEffect(() => { void carregarPlayer(); for (const p of PETS) void carregarPet(p.id); }, []);

  // Já tem pet (escolheu antes, ou a conta trouxe de outro aparelho): não tem pacotinho de novo.
  useEffect(() => {
    if (pet && fase === 'fechado') irPara(destino(tela), {substituir: true});
  }, [pet, fase, tela]);

  const abrir = () => {
    if (fase !== 'fechado') return;
    const r = pacote.current?.getBoundingClientRect();
    if (r) centro.current = {x: r.left + r.width / 2, y: r.top + r.height * 0.45};
    setProgresso(1);
    setFase('abrindo');
    setTimeout(() => {
      setFase('cartas');
      // saem do pacote (0,8 s) e viram uma a uma: a fileira só volta a rolar depois da última
      setTimeout(() => setVoando(false), reduzido() ? 0 : 2100);
      if (papel.current) confete(papel.current, centro.current, CONFETE);
    }, reduzido() ? 0 : 560);
  };

  // Toque, clique ou Enter: a fita se rasga sozinha da esquerda pra direita.
  const rasgarSozinho = () => {
    if (fase !== 'fechado' || reduzido()) { abrir(); return; }
    const t0 = performance.now();
    const passo = (agora: number) => {
      const p = Math.min(1, (agora - t0) / 620), suave = p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2;
      setProgresso(suave);
      if (p < 1) requestAnimationFrame(passo); else abrir();
    };
    requestAnimationFrame(passo);
  };

  const pegarFita = (e: EventoPonteiro<HTMLButtonElement>) => {
    if (fase !== 'fechado') return;
    const r = e.currentTarget.getBoundingClientRect();
    // só a faixa de cima do pacote é a fita
    if (e.clientY - r.top > r.height * 0.2) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    arraste.current = {x0: e.clientX, largura: r.width, moveu: false};
    endireitarPacote();
  };
  const puxarFita = (e: EventoPonteiro<HTMLButtonElement>) => {
    const a = arraste.current;
    if (!a) return;
    if (Math.abs(e.clientX - a.x0) > 6) a.moveu = true;
    const p = Math.max(0, Math.min(1, (e.clientX - a.x0) / (a.largura * 0.72)));
    setProgresso(p);
    if (p >= 1) { arraste.current = null; abrir(); }
  };
  const soltarFita = () => {
    const a = arraste.current;
    if (!a) return;
    arraste.current = null;
    if (progresso >= 0.75) { abrir(); return; }
    // soltou cedo: a fita volta pro lugar
    setProgresso(0);
  };
  // 2.5D: com o mouse, o pacote vira um pouco na direção dele e as camadas da frente andam mais.
  const virarPacote = (e: EventoPonteiro<HTMLDivElement>) => {
    const el = pacote.current;
    if (e.pointerType !== 'mouse' || !el || fase !== 'fechado' || arraste.current || reduzido()) return;
    const r = el.getBoundingClientRect();
    const px = Math.max(-1, Math.min(1, (e.clientX - (r.left + r.width / 2)) / (innerWidth / 2)));
    const py = Math.max(-1, Math.min(1, (e.clientY - (r.top + r.height / 2)) / (innerHeight / 2)));
    el.style.setProperty('--px', px.toFixed(3));
    el.style.setProperty('--py', py.toFixed(3));
  };
  function endireitarPacote() { pacote.current?.style.removeProperty('--px'); pacote.current?.style.removeProperty('--py'); }
  // Clique sem arrastar (inclusive Enter/Espaço) rasga sozinho.
  const clicarPacote = () => { if (!arraste.current?.moveu && progresso === 0) rasgarSozinho(); };

  // As cartas nascem do meio do pacote: cada uma guarda o caminho até a posição final.
  useLayoutEffect(() => {
    if (fase !== 'cartas' || !lista.current) return;
    for (const li of Array.from(lista.current.children) as HTMLElement[]) {
      const r = li.getBoundingClientRect();
      li.style.setProperty('--dx', `${centro.current.x - (r.left + r.width / 2)}px`);
      li.style.setProperty('--dy', `${centro.current.y - (r.top + r.height / 2)}px`);
    }
  }, [fase]);

  const inclinar = (e: EventoPonteiro<HTMLButtonElement>) => {
    if (e.pointerType !== 'mouse') return;
    const el = e.currentTarget, r = el.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    el.style.setProperty('--mx', `${(x * 100).toFixed(1)}%`);
    el.style.setProperty('--my', `${(y * 100).toFixed(1)}%`);
    el.style.setProperty('--rx', `${((0.5 - y) * 14).toFixed(2)}deg`);
    el.style.setProperty('--ry', `${((x - 0.5) * 18).toFixed(2)}deg`);
  };
  const endireitar = (e: EventoPonteiro<HTMLButtonElement>) => { for (const v of ['--mx', '--my', '--rx', '--ry']) e.currentTarget.style.removeProperty(v); };

  const confirmar = () => {
    if (!escolha) return;
    gravar(CHAVES.pet, escolha);
    setFase('escolhido');
    if (papel.current) confete(papel.current, {x: innerWidth / 2, y: innerHeight * 0.38}, CONFETE, 140);
  };
  const depois = () => {
    if (doPerfil) { irPara('perfil', {substituir: true}); return; }
    try { sessionStorage.setItem(CHAVE_PACOTINHO_DEPOIS, '1'); } catch { /* ok */ }
    irPara(destino(tela), {substituir: true});
  };

  const escolhido = petPorId(escolha);
  return (
    <div className={`pacotinho pacotinho--${fase}`} onPointerMove={virarPacote} onPointerLeave={endireitarPacote}>
      {fase !== 'escolhido' && (
        <header className="pacotinho-cab">
          <h1 className="t-h1">{fase === 'cartas' ? 'Escolha seu pet' : 'Chegou um pacotinho!'}</h1>
          <p>{fase === 'cartas' ? 'Ele te acompanha no app. Escolha com carinho: não dá pra trocar depois.' : 'Puxe a fita de cima pra abrir.'}</p>
        </header>
      )}

      <div className="pacotinho-palco">
        {fase !== 'escolhido' && (
          <div className="pacote-lugar">
            <button ref={pacote} type="button" className="pacote" aria-label="Abrir o pacotinho" disabled={fase !== 'fechado'}
              onPointerDown={pegarFita} onPointerMove={puxarFita} onPointerUp={soltarFita} onPointerCancel={soltarFita} onClick={clicarPacote}>
              <ArtePacote progresso={progresso} />
            </button>
            <span className="pacote-chao" aria-hidden="true" />
          </div>
        )}

        {fase === 'cartas' && (
          <ul ref={lista} className={`cartas ${voando ? 'cartas--voando' : ''}`} aria-label="Pets do pacotinho">
            {PETS.map((p, i) => (
              <li key={p.id} style={{'--i': i, '--fundo': p.carta.fundo, '--fundo2': p.carta.fundo2, '--tinta': p.carta.tinta} as CSSProperties}>
                <button type="button" className="carta" aria-pressed={escolha === p.id} aria-label={`${p.nome}, ${p.especie}. ${p.frase}`}
                  onClick={() => { setEscolha(p.id); setToques((t) => t + 1); }} onPointerMove={inclinar} onPointerLeave={endireitar}>
                  <span className="carta-giro">
                    <span className="carta-face carta-frente">
                      <span className="carta-topo"><span className="carta-num">Nº {String(i + 1).padStart(2, '0')}</span><span className="carta-de">de 05</span></span>
                      <span className="carta-arte"><PetVivo id={p.id} gesto="emote-happy" vez={escolha === p.id ? toques : 0} /></span>
                      <span className="carta-rotulo">
                        <span className="carta-nome">{p.nome}</span>
                        <span className="carta-especie">{p.especie}</span>
                        <span className="carta-frase">{p.frase}</span>
                      </span>
                      <span className="carta-holo" aria-hidden="true" />
                    </span>
                    <span className="carta-face carta-verso" aria-hidden="true"><VersoPatinha /></span>
                  </span>
                  {escolha === p.id && (
                    <span className="carta-check" aria-hidden="true"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M3.5 8.4 6.6 11.4 12.6 4.8" /></svg></span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}

        {fase === 'escolhido' && escolhido && (
          <div className="pacotinho-final" style={{'--fundo': escolhido.carta.fundo, '--fundo2': escolhido.carta.fundo2} as CSSProperties}>
            <div className="pacotinho-final-pet"><PetVivo id={escolhido.id} gesto="emote-celebrate" vez={1} /></div>
            <h1 className="t-h1">{escolhido.nome} vai com você!</h1>
            <p>{escolhido.especie} · {escolhido.frase}</p>
          </div>
        )}
      </div>

      <footer className="pacotinho-rodape">
        {fase === 'cartas' && <Botao bloco disabled={!escolha} onClick={confirmar}>{escolhido ? `Escolher ${escolhido.nome}` : 'Toque numa carta'}</Botao>}
        {fase === 'escolhido' && <Botao bloco onClick={() => irPara(destino(tela), {substituir: true})}>{doPerfil ? 'Voltar pro perfil' : 'Bora'}</Botao>}
        {fase !== 'escolhido' && <Botao tipo="texto" onClick={depois}>{doPerfil ? 'Cancelar' : 'Agora não'}</Botao>}
      </footer>
      <p className="pacotinho-aviso" aria-live="polite">{fase === 'cartas' ? 'Pacotinho aberto: cinco pets para escolher.' : fase === 'escolhido' && escolhido ? `${escolhido.nome} é seu pet.` : ''}</p>
      <canvas ref={papel} className="pacotinho-confete" aria-hidden="true" />
    </div>
  );
}
