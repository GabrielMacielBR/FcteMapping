/* Barra de abas (Figma, componente "Barra de abas" 4:47): Mapa · RU · Milton (centro, em
   destaque) · Eventos · Perfil. Aba ativa colorida, inativas em tom neutro. */
import {Icone} from '../ui/Icone.tsx';
import {Milton} from '../ui/componentes.tsx';
import {irPara, type Aba} from './navegacao.ts';

const ABAS: {id: Aba; rotulo: string; tela: string}[] = [
  {id: 'mapa', rotulo: 'Mapa', tela: ''},
  {id: 'ru', rotulo: 'RU', tela: 'ru'},
  {id: 'milton', rotulo: 'Milton', tela: 'milton'},
  {id: 'eventos', rotulo: 'Eventos', tela: 'eventos'},
  {id: 'perfil', rotulo: 'Perfil', tela: 'perfil'},
];

export function BarraAbas({aba, humor, conversa}: {aba: Aba; humor: string; conversa: boolean}) {
  return (
    <nav className="barra-abas" aria-label="Seções do app">
      {ABAS.map((a) => {
        const ativa = a.id === aba;
        const ir = () => {
          // Com a conversa aberta: o Milton de novo não faz nada; outra aba fecha a conversa.
          if (conversa) { if (a.id === 'milton') return; window.milton?.fechar(); }
          // Mapa: tocar de novo fecha o que estiver aberto na folha.
          else if (ativa && a.id === 'mapa') { document.getElementById('detalhe-fechar')?.click(); return; }
          irPara(a.tela);
        };
        if (a.id === 'milton') {
          return (
            <button key={a.id} type="button" className={`aba aba-milton ${ativa ? 'ativa' : ''}`} aria-current={ativa ? 'page' : undefined} onClick={ir}>
              <span className="aba-milton-botao"><Milton tamanho={52} humor={humor} /></span>
              <span className="aba-rotulo">Milton</span>
            </button>
          );
        }
        return (
          <button key={a.id} type="button" className={`aba ${ativa ? 'ativa' : ''}`} aria-current={ativa ? 'page' : undefined} onClick={ir}>
            <Icone nome={`abas/${a.id}-${ativa ? 'ativo' : 'inativo'}`} tamanho={30} />
            <span className="aba-rotulo">{a.rotulo}</span>
          </button>
        );
      })}
    </nav>
  );
}
