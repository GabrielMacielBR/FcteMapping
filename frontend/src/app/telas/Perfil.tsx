/* Perfil: 11 · Suas contribuições (Figma 59:6413) e os ajustes do app (ícones de Sistema).
   Real: tema, perfil do RU, localização, coleta de fotos. Contribuições, grade, interesses,
   avisos e disciplina usam dados de exemplo (modo protótipo). */
import {useEffect, useState} from 'react';
import {Milton} from '../../ui/componentes.tsx';
import {Icone} from '../../ui/Icone.tsx';
import {CONTRIBUICOES as C, DISCIPLINA} from '../dados.ts';
import {irPara} from '../navegacao.ts';
import {PROTOTIPO, desligarPrototipo} from '../prototipo.ts';

declare global {
  interface Window {temaFcte?: {atual(): string; preferencia(): string; trocar(): string; aplicar(p?: string): string}}
}

function Ajuste({icone, titulo, texto, onClick, href, direita}: {icone: string; titulo: string; texto: string; onClick?: () => void; href?: string; direita?: React.ReactNode}) {
  const miolo = <><Icone nome={icone} tamanho={36} /><span className="linha-texto"><strong>{titulo}</strong><small>{texto}</small></span>{direita ?? <Icone nome="acoes/avancar" tamanho={18} />}</>;
  return href ? <a className="linha" href={href}>{miolo}</a> : <button type="button" className="linha" onClick={onClick}>{miolo}</button>;
}

function useTema(): [string, (p: string) => void] {
  const [pref, setPref] = useState(() => window.temaFcte?.preferencia() || 'auto');
  useEffect(() => {
    const f = (e: Event) => setPref((e as CustomEvent<{preferencia: string}>).detail.preferencia);
    addEventListener('tema', f);
    return () => removeEventListener('tema', f);
  }, []);
  const mudar = (p: string) => {
    try { localStorage.setItem('tema', p); } catch { /* ok */ }
    window.temaFcte?.aplicar(p);
  };
  return [pref, mudar];
}

function Contribuicoes() {
  return (
    <section className="contribuicoes" aria-labelledby="contrib-titulo">
      <header className="topo"><Milton tamanho={40} humor="feliz" /><div className="topo-texto"><h2 id="contrib-titulo" className="t-h1">Suas contribuições</h2><p>Você ajudou {C.ajudou} pessoas este mês</p></div></header>
      <div className="numeros">
        <div className="numero"><strong>{C.avaliacoes}</strong><small>avaliações</small></div>
        <div className="numero"><strong>{C.fotos}</strong><small>fotos de salas</small></div>
        <div className="numero"><strong>{C.eventos}</strong><small>eventos</small></div>
      </div>
      <h3 className="t-h2">O que mudou por sua causa</h3>
      <ul className="lista-simples">
        {C.mudancas.map((m) => <li key={m.titulo} className="cartao"><strong className="t-pequeno forte">{m.titulo}</strong><p className="t-legenda">{m.texto}</p></li>)}
      </ul>
    </section>
  );
}

export function Perfil() {
  const [tema, mudarTema] = useTema();
  const TEMAS = [['auto', 'Automático'], ['claro', 'Claro'], ['escuro', 'Escuro']];
  return (
    <div className="pagina">
      {PROTOTIPO ? <Contribuicoes /> : (
        <header className="topo"><Milton tamanho={40} /><div className="topo-texto"><h1>Perfil</h1><p>Seus ajustes ficam só neste aparelho</p></div></header>
      )}

      <h2 className="t-h2">Ajustes</h2>
      <div className="lista-ajustes">
        <div className="linha linha--tema">
          <Icone nome="sistema/tema" tamanho={36} />
          <span className="linha-texto"><strong>Tema</strong><small>Claro, escuro ou igual ao celular</small></span>
          <div className="segmentado segmentado--mini" role="radiogroup" aria-label="Tema">
            {TEMAS.map(([id, rotulo]) => <button key={id} type="button" role="radio" aria-checked={tema === id} className={tema === id ? 'ativo' : ''} onClick={() => mudarTema(id)}>{rotulo}</button>)}
          </div>
        </div>
        <Ajuste icone="badges/ru" titulo="Meu RU" texto="Objetivo, alergias e refeições" onClick={() => irPara('ru/entrevista')} />
        {PROTOTIPO && <Ajuste icone="sistema/grade" titulo="Minha grade" texto="Aulas, salas e avisos 15 min antes" onClick={() => irPara('grade')} />}
        {PROTOTIPO && <Ajuste icone="badges/aula" titulo={DISCIPLINA.nome} texto="O que a turma diz, materiais e provas" onClick={() => irPara('disciplina')} />}
        {PROTOTIPO && <Ajuste icone="sistema/interesses" titulo="Interesses" texto="O que aparece em Eventos" onClick={() => irPara('eventos/interesses')} />}
        {PROTOTIPO && <Ajuste icone="sistema/avisos" titulo="Avisos" texto="Aula, fila do RU e eventos" onClick={() => irPara('avisos')} />}
        <Ajuste icone="sistema/voz" titulo="Voz do Milton" texto="Falar em vez de digitar" onClick={() => irPara('milton/ouvindo')} />
        <Ajuste icone="sistema/privacidade" titulo="Privacidade" texto="Localização fica só no seu celular" onClick={() => document.getElementById('config')?.click()} />
        <Ajuste icone="acoes/camera" titulo="Coletar fotos e dados" texto="Ajude a mapear o campus" href="/coleta" />
        <Ajuste icone="acoes/configuracoes" titulo="Mais ajustes do mapa" texto="3D, interiores, unidades" onClick={() => { irPara(''); setTimeout(() => document.getElementById('config')?.click(), 60); }} />
      </div>
      {PROTOTIPO && (
        <p className="t-legenda centro">Modo protótipo: algumas telas usam dados de exemplo. <button type="button" className="link-acao" onClick={desligarPrototipo}>Sair</button></p>
      )}
    </div>
  );
}
