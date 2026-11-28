/* 02 · Grade (Figma 38:998): Qual seu curso? · Como trago sua grade? · Confere sua quinta?
   Protótipo: a leitura do comprovante ainda não existe no coleta; a grade lida é de exemplo. */
import {useState} from 'react';
import {Botao, BotaoRedondo, Contador, DicaMilton, Milton, Opcao, Progresso} from '../../ui/componentes.tsx';
import {CURSOS, GRADE_QUINTA} from '../dados.ts';
import {irPara, voltar} from '../navegacao.ts';
import {CHAVES, useGuardado} from '../armazem.ts';

function Passo({passo, titulo, subtitulo, children, rodape}: {passo: number; titulo: string; subtitulo?: React.ReactNode; children: React.ReactNode; rodape: React.ReactNode}) {
  return (
    <div className="fluxo">
      <div className="fluxo-topo">
        <BotaoRedondo icone="acoes/voltar" rotulo="Voltar" tamanho={40} onClick={() => voltar('perfil')} />
        <Progresso total={3} atual={passo} />
        <span style={{width: 40}} />
      </div>
      <h1 className="t-h1 fluxo-titulo">{titulo}</h1>
      {subtitulo && <div className="fluxo-intro">{typeof subtitulo === 'string' ? <p className="t-pequeno">{subtitulo}</p> : subtitulo}</div>}
      <div className="fluxo-corpo">{children}</div>
      <div className="fluxo-rodape">{rodape}</div>
    </div>
  );
}

function Curso() {
  const [curso, setCurso] = useGuardado(CHAVES.curso, {nome: CURSOS[0], semestre: 5});
  return (
    <Passo passo={0} titulo="Qual seu curso?" rodape={<Botao bloco onClick={() => irPara('grade/como')}>Continuar</Botao>}
           subtitulo={<>
             <DicaMilton className="dica--legenda" tamanho={28}>Pelo seu e-mail da UnB, parece Eng. de Software. Já marquei.</DicaMilton>
             <p className="t-pequeno">Pra eu achar suas salas e os eventos do seu curso.</p>
           </>}>
      <div className="lista-opcoes" role="radiogroup" aria-label="Curso">
        {CURSOS.map((c) => (
          <button key={c} type="button" role="radio" aria-checked={curso.nome === c} className={`opcao opcao--simples ${curso.nome === c ? 'opcao--ativa' : ''}`}
                  onClick={() => setCurso({...curso, nome: c})}>
            <span className="opcao-texto"><strong>{c}</strong></span>
          </button>
        ))}
      </div>
      <Contador rotulo="Semestre" valor={curso.semestre} min={1} max={12} sufixo="º" aoMudar={(v) => setCurso({...curso, semestre: v})} />
    </Passo>
  );
}

function ComoTrazer() {
  const [modo, setModo] = useState('foto');
  return (
    <Passo passo={1} titulo="Como trago sua grade?" subtitulo="Com ela eu aviso da próxima aula e já deixo a rota pronta."
           rodape={<><Botao bloco onClick={() => irPara('grade/confere')}>Continuar</Botao><Botao tipo="texto" onClick={() => irPara('', {substituir: true})}>Agora não</Botao></>}>
      <div className="lista-opcoes">
        <Opcao figura="grade/foto" titulo="Foto ou print" texto="Print ou foto da tela do SIGAA." ativo={modo === 'foto'} onClick={() => setModo('foto')} />
        <Opcao figura="grade/documento" titulo="Enviar documento" texto="Histórico, comprovante de matrícula ou qualquer PDF com a grade." ativo={modo === 'doc'} onClick={() => setModo('doc')} />
        <Opcao figura="grade/digitar" titulo="Digitar disciplinas" texto="Eu completo salas e horários." ativo={modo === 'digitar'} onClick={() => setModo('digitar')} />
      </div>
      <p className="nota-sutil">Eu só pego disciplinas, turmas e horários. Notas e dados pessoais do documento são descartados e o arquivo não fica salvo.</p>
    </Passo>
  );
}

function Confere() {
  return (
    <Passo passo={2} titulo="Confere sua quinta?" subtitulo="Li a foto. Toque para corrigir o que estiver errado."
           rodape={<Botao bloco onClick={() => irPara('', {substituir: true})}>Tá certo</Botao>}>
      <ul className="lista-aulas">
        {GRADE_QUINTA.map((a) => (
          <li key={a.hora} className="aula-linha">
            <span className="hora-badge">{a.hora}</span>
            <span className="linha-texto"><strong>{a.nome}</strong><small>{a.local}</small></span>
            <button type="button" className="link-acao">Editar</button>
          </li>
        ))}
      </ul>
      <div className="nota-milton"><Milton tamanho={36} seguir={false} /><p>Vou te avisar 15 min antes, com a rota pronta.</p></div>
    </Passo>
  );
}

export function Grade({tela}: {tela: string}) {
  if (tela === 'grade/como') return <ComoTrazer />;
  if (tela === 'grade/confere') return <Confere />;
  return <Curso />;
}
