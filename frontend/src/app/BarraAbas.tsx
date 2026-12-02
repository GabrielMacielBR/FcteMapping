/* Barra de abas (28/11, pedido do usuário): uma pílula flutuante na largura toda, ícone e
   nome, a aba ativa num fundo na cor dela. Mapa · RU · Eventos · Perfil. O Milton saiu da barra: ele
   aparece uma vez, grande, num cartão da folha inicial (MapaExtras.tsx), e a conversa abre
   por ele (ou pela busca). */
import {Icone} from '../ui/Icone.tsx';
import {irPara, type Aba} from './navegacao.ts';

const ABAS: {id: Aba; rotulo: string; tela: string}[] = [
  {id: 'mapa', rotulo: 'Mapa', tela: ''},
  {id: 'ru', rotulo: 'RU', tela: 'ru'},
  {id: 'eventos', rotulo: 'Eventos', tela: 'eventos'},
  {id: 'perfil', rotulo: 'Perfil', tela: 'perfil'},
];

const COR: Record<string, string> = {mapa: 'var(--aba-mapa)', ru: 'var(--aba-ru)', eventos: 'var(--aba-eventos)', perfil: 'var(--aba-perfil)'};

export function BarraAbas({aba, conversa}: {aba: Aba; humor?: string; conversa: boolean}) {
  const i = ABAS.findIndex((a) => a.id === aba);
  return (
    <nav className="barra-abas" aria-label="Seções do app">
      {/* o fundo da aba ativa é um só e desliza até a aba tocada (movimento.css) */}
      <span className="aba-indicador" data-i={i} aria-hidden="true" style={{'--i': Math.max(0, i), '--cor-aba': COR[aba] || COR.mapa} as React.CSSProperties} />
      {ABAS.map((a) => {
        const ativa = a.id === aba;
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
