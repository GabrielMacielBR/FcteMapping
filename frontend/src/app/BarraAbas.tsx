/* Barra de abas (28/11, pedido do usuário): uma pílula flutuante na largura toda, ícone e
   nome, a aba ativa num fundo na cor dela. Mapa · RU · Milton · Eventos · Perfil.
   O Milton volta à barra (07/12, pedido do usuário): um botão redondo no meio, um pouco acima
   da pílula, que abre e fecha a conversa de qualquer tela. */
import {Icone} from '../ui/Icone.tsx';
import {Milton} from '../ui/componentes.tsx';
import {irPara, type Aba} from './navegacao.ts';

const ABAS: {id: Aba; rotulo: string; tela: string}[] = [
  {id: 'mapa', rotulo: 'Mapa', tela: ''},
  {id: 'ru', rotulo: 'RU', tela: 'ru'},
  {id: 'milton', rotulo: 'Milton', tela: ''},
  {id: 'eventos', rotulo: 'Eventos', tela: 'eventos'},
  {id: 'perfil', rotulo: 'Perfil', tela: 'perfil'},
];

const COR: Record<string, string> = {mapa: 'var(--aba-mapa)', ru: 'var(--aba-ru)', eventos: 'var(--aba-eventos)', perfil: 'var(--aba-perfil)'};

/** Abre ou fecha a conversa (o painel do chat carrega na primeira vez). */
function alternarMilton(aberta: boolean): void {
  if (aberta) { window.milton?.fechar(); return; }
  void import('../campus/chat.tsx').then(() => window.milton?.abrir());
}

export function BarraAbas({aba, humor, conversa}: {aba: Aba; humor?: string; conversa: boolean}) {
  // O fundo deslizante só marca as abas comuns; o Milton tem o próprio destaque.
  const i = aba === 'milton' ? -1 : ABAS.findIndex((a) => a.id === aba);
  return (
    <nav className="barra-abas barra-abas--milton" aria-label="Seções do app">
      {/* o fundo da aba ativa é um só e desliza até a aba tocada (movimento.css) */}
      <span className="aba-indicador" data-i={i} aria-hidden="true" style={{'--i': Math.max(0, i), '--cor-aba': COR[aba] || COR.mapa} as React.CSSProperties} />
      {ABAS.map((a) => {
        const ativa = a.id === aba;
        if (a.id === 'milton') {
          return (
            <button key="milton" type="button" className={`aba aba-milton ${conversa ? 'ativa' : ''}`}
              aria-label={conversa ? 'Fechar a conversa com o Milton' : 'Conversar com o Milton'} aria-expanded={conversa}
              onClick={() => alternarMilton(conversa)}>
              <span className="aba-milton-bola" data-humor={humor || 'idle'}><Milton tamanho={44} seguir={false} humor={conversa ? 'feliz' : 'neutro'} /></span>
              <span className="aba-rotulo">Milton</span>
            </button>
          );
        }
        const ir = () => {
          // Com a conversa aberta, qualquer aba fecha a conversa.
          if (conversa) window.milton?.fechar();
          // Mapa: tocar de novo fecha o que estiver aberto na folha.
          else if (ativa && a.id === 'mapa') { document.getElementById('detalhe-fechar')?.click(); return; }
          irPara(a.tela);
        };
        return (
          <button key={a.id} type="button" className={`aba aba-${a.id} ${ativa ? 'ativa' : ''}`}
            aria-current={ativa ? 'page' : undefined} onClick={ir}>
            <Icone nome={`abas/${a.id}-${ativa ? 'ativo' : 'inativo'}`} tamanho={26} />
            <span className="aba-rotulo">{a.rotulo}</span>
          </button>
        );
      })}
    </nav>
  );
}
