/* Barra de abas (28/11, pedido do usuário): uma pílula flutuante na largura toda, ícone e
   nome, a aba ativa num fundo na cor dela. Mapa · RU · Milton · Eventos · Perfil.
   O Milton é uma aba como as outras (07/12): tocar abre a conversa; tocar de novo, ou em outra
   aba, fecha. */
import {Milton} from '../ui/componentes.tsx';
import {useGuia} from '../pets/usarGuia.ts';
import {Icone} from '../ui/Icone.tsx';
import {irPara, type Aba} from './navegacao.ts';

const ABAS: {id: Aba; rotulo: string; tela: string}[] = [
  {id: 'mapa', rotulo: 'Mapa', tela: ''},
  {id: 'ru', rotulo: 'RU', tela: 'ru'},
  {id: 'milton', rotulo: 'Milton', tela: ''},
  {id: 'eventos', rotulo: 'Eventos', tela: 'eventos'},
  {id: 'perfil', rotulo: 'Perfil', tela: 'perfil'},
];

const COR: Record<string, string> = {mapa: 'var(--aba-mapa)', ru: 'var(--aba-ru)', milton: 'var(--aba-milton)', eventos: 'var(--aba-eventos)', perfil: 'var(--aba-perfil)'};

/** Abre a conversa (o painel do chat carrega na primeira vez). */
function abrirMilton(): void {
  void import('../campus/chat.tsx').then(() => window.milton?.abrir());
}

export function BarraAbas({aba, conversa}: {aba: Aba; humor?: string; conversa: boolean}) {
  const i = ABAS.findIndex((a) => a.id === aba);
  const g = useGuia();   // a aba do chat é o pet escolhido (Milton, Capitu, Lobato...)
  return (
    <nav className="barra-abas barra-abas--cinco" aria-label="Seções do app">
      {/* o fundo da aba ativa é um só e desliza até a aba tocada (movimento.css) */}
      <span className="aba-indicador" data-i={i} aria-hidden="true" style={{'--i': Math.max(0, i), '--cor-aba': COR[aba] || COR.mapa} as React.CSSProperties} />
      {ABAS.map((a) => {
        const ativa = a.id === aba;
        const ir = () => {
          if (a.id === 'milton') { if (conversa) window.milton?.fechar(); else abrirMilton(); return; }
          // Com a conversa aberta, qualquer aba fecha a conversa.
          if (conversa) window.milton?.fechar();
          // Mapa: tocar de novo fecha o que estiver aberto na folha.
          else if (ativa && a.id === 'mapa') { document.getElementById('detalhe-fechar')?.click(); return; }
          irPara(a.tela);
        };
        return (
          <button key={a.id} type="button" className={`aba aba-${a.id} ${ativa ? 'ativa' : ''}`}
            aria-current={ativa ? 'page' : undefined} aria-expanded={a.id === 'milton' ? conversa : undefined} onClick={ir}>
            {a.id === 'milton'
              ? <span key={g.id} className={`aba-pet ${conversa ? 'aba-pet--ativo' : ''}`}><Milton tamanho={28} seguir={false} /></span>
              : <Icone nome={`abas/${a.id}-${ativa ? 'ativo' : 'inativo'}`} tamanho={26} />}
            <span className="aba-rotulo">{a.id === 'milton' ? g.nome : a.rotulo}</span>
          </button>
        );
      })}
    </nav>
  );
}
