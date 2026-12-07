/* 09 · Perfil (Figma 44:2266): Perfil 1 · Perfil e configurações (60:7429) e
   Perfil 2 · O que o Milton sabe (44:2458); 11 · Suas contribuições (59:6413).
   Fluxos (36:2): tudo o que o Milton aprende fica no aparelho e aparece aqui, onde dá para
   editar e apagar. Real: curso, RU, interesses, tema, voz. Grade, mobilidade, rotina aprendida
   e contribuições são de exemplo (modo protótipo). */
import {useEffect, useState, type CSSProperties, type ReactNode} from 'react';
import {Botao, BotaoRedondo, Folha, Milton} from '../../ui/componentes.tsx';
import {Icone} from '../../ui/Icone.tsx';
import {CONTRIBUICOES as C} from '../dados.ts';
import {irPara, voltar} from '../navegacao.ts';
import {PROTOTIPO, desligarPrototipo} from '../prototipo.ts';
import {CHAVES, gravar, ler, useGuardado} from '../armazem.ts';
import {resumoPerfil, type PerfilRu} from './Ru.tsx';
import {MODO_DEV, MODO_LEVE, definirModoLeve, definirModoAvancado, modoAvancado} from '../../shared/modo.ts';
import {avaliacoesLocais} from '../avaliar.tsx';
import {CHAVE_GRADE, lerGrade} from '../grade.ts';
import {petPorId, type PetId} from '../../pets/index.ts';
import {PetVivo} from '../../pets/PetVivo.tsx';
import {apagarPreferenciasDaConta, contaDisponivel, entrarComGoogle, minhasAvaliacoes, sair, useConta, type MinhaAvaliacao} from '../conta.ts';
import {useGuia} from '../../pets/usarGuia.ts';
import {CHAVE_PERSONA, PERSONAS, aplicarPersona, limparPersona} from '../personas.ts';
import {rumoGet} from '../../shared/rumo.ts';

declare global {
  interface Window {temaFcte?: {atual(): string; preferencia(): string; trocar(): string; aplicar(p?: string): string}}
}

const NOME_TEMA: Record<string, string> = {auto: 'Automático', claro: 'Claro', escuro: 'Escuro'};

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
    setPref(p);
  };
  return [pref, mudar];
}

/* ---------- peças das listas agrupadas ---------- */

function Grupo({titulo, children}: {titulo: string; children: ReactNode}) {
  return (
    <section className="grupo-perfil">
      <h2 className="rotulo-secao">{titulo}</h2>
      <div className="grupo-lista">{children}</div>
    </section>
  );
}

function Item({icone, titulo, texto, onClick, href, valor, chave}: {icone: string; titulo: string; texto?: string; onClick?: () => void; href?: string; valor?: string; chave?: {ligado: boolean; aoMudar: (v: boolean) => void}}) {
  const miolo = (
    <>
      <Icone nome={icone} tamanho={32} />
      <span className="linha-texto"><strong>{titulo}</strong>{texto && <small>{texto}</small>}</span>
      {valor && <span className="item-valor">{valor}</span>}
      {!chave && <Icone nome="acoes/avancar" tamanho={18} className="item-seta" />}
    </>
  );
  if (chave) {
    return (
      <label className="item-perfil">
        <Icone nome={icone} tamanho={32} />
        <span className="linha-texto"><strong>{titulo}</strong>{texto && <small>{texto}</small>}</span>
        <input type="checkbox" role="switch" className="chave" checked={chave.ligado} onChange={(e) => chave.aoMudar(e.target.checked)} />
      </label>
    );
  }
  return href ? <a className="item-perfil" href={href}>{miolo}</a> : <button type="button" className="item-perfil" onClick={onClick}>{miolo}</button>;
}

/* ---------- o pet do pacotinho (Pacotinho.tsx): escolhido uma vez, sem troca ---------- */

function SeuPet() {
  const [id] = useGuardado<PetId | null>(CHAVES.pet, null);
  const pet = petPorId(id);
  if (!pet) {
    return (
      <button type="button" className="perfil-pet perfil-pet--vazio" onClick={() => irPara('pacotinho/perfil')}>
        <span className="linha-texto"><strong>Abrir o pacotinho</strong><small>Escolha um pet do Cerrado pra te acompanhar</small></span>
        <Icone nome="acoes/avancar" tamanho={18} className="item-seta" />
      </button>
    );
  }
  return (
    <section className="perfil-pet" style={{'--fundo': pet.carta.fundo, '--fundo2': pet.carta.fundo2, '--tinta': pet.carta.tinta} as CSSProperties} aria-label="Seu pet">
      <PetVivo key={pet.id} id={pet.id} className="perfil-pet-vivo" />
      <span className="linha-texto"><small>Seu pet</small><strong>{pet.nome}</strong><small>{pet.especie}</small></span>
    </section>
  );
}

/* ---------- Perfil 1 ---------- */

function PerfilInicio() {
  const g = useGuia();
  const [tema, mudarTema] = useTema();
  const [escolherTema, setEscolherTema] = useState(false);
  const [curso] = useGuardado<{nome: string; semestre: number} | null>(CHAVES.curso, null);
  const [ru] = useGuardado<PerfilRu | null>(CHAVES.ru, null);
  const [interesses] = useGuardado<string[] | null>(CHAVES.interesses, null);
  const [avisos, setAvisos] = useGuardado(CHAVES.avisos, true);
  const [voz, setVoz] = useGuardado(CHAVES.voz, true);
  const [leve, setLeve] = useState(MODO_LEVE);
  const locais = avaliacoesLocais();
  const cursoCurto = curso ? `${curso.nome.replace('Engenharia', 'Eng.')} · ${curso.semestre}º semestre` : `Conta seu curso ${g.pro}`;
  const {usuario, carregando} = useConta();
  const [erroLogin, setErroLogin] = useState('');
  return (
    <div className="pagina pagina--perfil">
      <header className="perfil-cab">
        <span className="avatar" aria-hidden="true">{usuario ? usuario.inicial : PROTOTIPO && !contaDisponivel ? 'M' : <Icone nome="abas/perfil-inativo" tamanho={30} />}</span>
        <div className="topo-texto"><h1>{usuario ? `Oi, ${usuario.nome}` : 'Seu perfil'}</h1><p>{cursoCurto}</p></div>
        <BotaoRedondo icone="acoes/editar" rotulo="Editar curso e semestre" tamanho={40} className="redondo--limpo" onClick={() => irPara('grade')} />
      </header>
      {PROTOTIPO && <div className="dica dica--legenda"><Milton tamanho={28} seguir={false} /><p>Essa semana aprendi: você prefere a UED e almoça às 12h. Certo?</p></div>}

      <SeuPet />

      <Grupo titulo="Sobre você">
        <Item icone="sistema/grade" titulo="Aulas e grade" texto={lerGrade().length ? `${lerGrade().length} ${lerGrade().length === 1 ? 'disciplina' : 'disciplinas'} na semana` : 'Me conta suas aulas'} onClick={() => irPara('grade/semana')} />
        <Item icone="sistema/grade" titulo="Fluxograma do curso" texto="Pré-requisitos, o que já libera e turmas 2026.2" onClick={() => irPara('fluxo')} />
        <Item icone="badges/ru" titulo="Comida no RU" texto={ru?.feito ? (resumoPerfil(ru) || 'Perfil montado') : 'Me conta como você come'} onClick={() => irPara('ru/entrevista')} />
        {PROTOTIPO && <Item icone="sistema/interesses" titulo="Interesses" texto={(interesses || ['Tecnologia', 'Bolsas e editais', 'Esporte']).map((i) => i.toLowerCase()).join(' · ').replace(/^./, (c) => c.toUpperCase())} onClick={() => irPara('eventos/interesses')} />}
        {PROTOTIPO && <Item icone="badges/onibus" titulo="Como você chega" texto="Ônibus 0.110 · rampas" />}
        {(usuario || locais.length > 0 || (PROTOTIPO && !contaDisponivel)) && <Item icone="acoes/estrela" titulo="Suas contribuições" texto={usuario ? 'O que você avaliou e o que mudou' : locais.length ? `${locais.length} ${locais.length === 1 ? 'avaliação guardada' : 'avaliações guardadas'} neste celular` : `${C.avaliacoes} avaliações · ${C.fotos} fotos · ${C.eventos} eventos`} onClick={() => irPara('perfil/contribuicoes')} />}
      </Grupo>

      {modoAvancado() && <Demonstracao />}

      <Grupo titulo="Configurações">
        {contaDisponivel && (usuario
          ? <Item icone="sistema/privacidade" titulo={`Conta Google · ${usuario.nome}`} texto="Seu e-mail não aparece pra ninguém" valor="Sair" onClick={() => void sair()} />
          : <Item icone="sistema/privacidade" titulo={carregando ? 'Entrando…' : 'Entrar com Google'} texto="Opcional: só pra avaliar e publicar, e guardar suas preferências"
                  onClick={() => { setErroLogin(''); void entrarComGoogle().catch(() => setErroLogin('Não consegui abrir o login do Google.')); }} />)}
        {PROTOTIPO && <Item icone="sistema/avisos" titulo="Avisos" texto="Aula 15 min antes · fila do RU" chave={{ligado: avisos, aoMudar: setAvisos}} />}
        <Item icone="sistema/tema" titulo="Tema" valor={NOME_TEMA[tema] || 'Automático'} onClick={() => setEscolherTema(true)} />
        <Item icone="sistema/voz" titulo="Respostas por voz" chave={{ligado: voz, aoMudar: setVoz}} />
        <Item icone="sistema/leve" titulo="Modo leve" texto="Menos detalhe no mapa, para celular mais fraco" chave={{ligado: leve, aoMudar: (v) => { definirModoLeve(v); setLeve(v); setTimeout(() => location.reload(), 250); }}} />
        <ChaveAvancado />
        <Item icone="sistema/privacidade" titulo={`O que ${g.o} sabe de você`} texto="Ver, editar ou apagar" onClick={() => irPara('perfil/sabe')} />
      </Grupo>

      {MODO_DEV && (
        <Grupo titulo="Desenvolvimento">
          <Item icone="acoes/camera" titulo="Coleta" texto="Fotos e dados do levantamento" href="/coleta" />
          <Item icone="acoes/configuracoes" titulo="Ajustes do mapa" texto="Motor, hora, tempo e botões" onClick={() => { irPara(''); setTimeout(() => document.getElementById('config')?.click(), 60); }} />
        </Grupo>
      )}

      {erroLogin && <p className="t-legenda erro-envio" role="alert">{erroLogin}</p>}
      {PROTOTIPO && <p className="t-legenda centro">Modo protótipo: algumas telas usam dados de exemplo. <button type="button" className="link-acao" onClick={desligarPrototipo}>Sair</button></p>}

      <Folha aberta={escolherTema} aoFechar={() => setEscolherTema(false)} rotulo="Tema">
        <h2 className="t-h1">Tema</h2>
        <div className="grupo-lista" role="radiogroup" aria-label="Tema">
          {Object.entries(NOME_TEMA).map(([id, nome]) => (
            <button key={id} type="button" role="radio" aria-checked={tema === id} className="item-perfil item-opcao" onClick={() => { mudarTema(id); setEscolherTema(false); }}>
              <span className="linha-texto"><strong>{nome}</strong><small>{id === 'auto' ? 'Igual ao celular' : id === 'claro' ? 'Papel creme' : 'Azul profundo'}</small></span>
              <span className={`radio ${tema === id ? 'radio--ligado' : ''}`} aria-hidden="true" />
            </button>
          ))}
        </div>
      </Folha>
    </div>
  );
}

/** Modo avançado: mostra fontes, sistema que respondeu e registros nas respostas do Milton. */
function ChaveAvancado() {
  const [ligado, setLigado] = useState(modoAvancado);
  return <Item icone="acoes/configuracoes" titulo="Modo avançado" texto="Mostra fontes e detalhes técnicos das respostas"
    chave={{ligado, aoMudar: (v) => { definirModoAvancado(v); setLigado(modoAvancado()); }}} />;
}

/* ---------- Demonstração: perfis de exemplo e estado do RUmo (Grupo 04, #125 e #132) ---------- */

interface SaudeRumo {status: string; backend: string; busca: string; chunks: number; cardapio?: {status?: string; semana_local?: {inicio: string; fim: string}}}

function useSaudeRumo(): {saude: SaudeRumo | null; erro: boolean} {
  const [estado, setEstado] = useState<{saude: SaudeRumo | null; erro: boolean}>({saude: null, erro: false});
  useEffect(() => {
    let vivo = true;
    rumoGet<SaudeRumo>('saude').then((s) => { if (vivo) setEstado({saude: s, erro: false}); }).catch(() => { if (vivo) setEstado({saude: null, erro: true}); });
    return () => { vivo = false; };
  }, []);
  return estado;
}

const NOME_MODO: Record<string, string> = {extrativo: 'sem IA (frases das fontes)', openai: 'IA por API', hf: 'IA local', ollama: 'IA local'};

function Demonstracao() {
  const [persona] = useGuardado<string | null>(CHAVE_PERSONA, null);
  const [aberta, setAberta] = useState(false);
  const [aplicando, setAplicando] = useState('');
  const [erro, setErro] = useState('');
  const {saude, erro: rumoFora} = useSaudeRumo();
  const atual = PERSONAS.find((p) => p.id === persona);
  const escolher = async (id: string) => {
    setErro(''); setAplicando(id);
    try {
      if (id) await aplicarPersona(id); else limparPersona();
      setAberta(false);
    } catch { setErro('Não consegui montar esse perfil agora. Confira a conexão com o RUmo.'); }
    finally { setAplicando(''); }
  };
  const semana = saude?.cardapio?.semana_local;
  return (
    <Grupo titulo="Demonstração">
      <Item icone="abas/perfil-inativo" titulo="Perfil de exemplo" texto={atual ? `Usando ${atual.rotulo}` : 'Três estudantes fictícios, sem dado pessoal'} onClick={() => setAberta(true)} />
      <Item icone="sistema/leve" titulo="RUmo (Grupo 04)"
        texto={saude ? `No ar · ${NOME_MODO[saude.backend] || saude.backend} · busca ${saude.busca} · ${saude.chunks} trechos${semana ? ` · cardápio ${semana.inicio.slice(8)}/${semana.inicio.slice(5, 7)} a ${semana.fim.slice(8)}/${semana.fim.slice(5, 7)}` : ''}`
          : rumoFora ? 'Fora do ar agora: RU e disciplinas no chat ficam indisponíveis' : 'Verificando…'} />
      <Folha aberta={aberta} aoFechar={() => setAberta(false)} rotulo="Perfil de exemplo">
        <h2 className="t-h1">Perfil de exemplo</h2>
        <p className="t-pequeno">Troca curso, comida do RU, grade e fluxograma por um estudante inventado. Serve para mostrar o app sem usar dados seus. Substitui o que você tinha preenchido.</p>
        <div className="grupo-lista" role="radiogroup" aria-label="Perfil de exemplo">
          {PERSONAS.map((p) => (
            <button key={p.id} type="button" role="radio" aria-checked={persona === p.id} disabled={Boolean(aplicando)} className="item-perfil item-opcao" onClick={() => void escolher(p.id)}>
              <span className="linha-texto"><strong>{aplicando === p.id ? 'Montando…' : p.rotulo}</strong><small>{p.descricao}</small></span>
              <span className={`radio ${persona === p.id ? 'radio--ligado' : ''}`} aria-hidden="true" />
            </button>
          ))}
          <button type="button" role="radio" aria-checked={!persona} disabled={Boolean(aplicando)} className="item-perfil item-opcao" onClick={() => void escolher('')}>
            <span className="linha-texto"><strong>Sem perfil (anônimo)</strong><small>Apaga curso, comida, grade e fluxograma. O app fica genérico.</small></span>
            <span className={`radio ${!persona ? 'radio--ligado' : ''}`} aria-hidden="true" />
          </button>
        </div>
        {erro && <p className="t-legenda erro-envio" role="alert">{erro}</p>}
      </Folha>
    </Grupo>
  );
}

/* ---------- Perfil 2 · O que eu sei de você ---------- */

interface Saber {titulo: string; onde: string; apagar: () => void}

function OQueSei() {
  const [, setTique] = useState(0);
  const atualizar = () => setTique((t) => t + 1);
  const apagarChave = (chave: string) => () => { try { localStorage.removeItem(chave); } catch { /* ok */ } gravar(chave, null); atualizar(); };
  const curso = ler<{nome: string; semestre: number} | null>(CHAVES.curso, null);
  const ru = ler<PerfilRu | null>(CHAVES.ru, null);
  const interesses = ler<string[] | null>(CHAVES.interesses, null);
  const [aprendidos, setAprendidos] = useState(PROTOTIPO ? [
    {titulo: 'Almoça por volta das 12h', onde: 'Aprendi pelo uso · você confirmou'},
    {titulo: 'Prefere rampas a escadas', onde: 'Aprendi pelo uso · você confirmou'},
  ] : []);
  const contou: Saber[] = [];
  if (curso) contou.push({titulo: `${curso.nome.replace('Engenharia', 'Eng.')}, ${curso.semestre}º semestre`, onde: 'No Mapa', apagar: apagarChave(CHAVES.curso)});
  if (ru?.feito) contou.push({titulo: (resumoPerfil(ru) || 'Perfil do RU').replace(/^./, (c) => c.toUpperCase()), onde: 'No RU', apagar: apagarChave(CHAVES.ru)});
  const grade = lerGrade();
  if (grade.length) contou.push({titulo: `Grade: ${grade.length} ${grade.length === 1 ? 'disciplina' : 'disciplinas'}`, onde: 'No Mapa', apagar: apagarChave(CHAVE_GRADE)});
  if (interesses?.length) contou.push({titulo: interesses.join(', '), onde: 'Em Eventos', apagar: apagarChave(CHAVES.interesses)});
  const [confirmar, setConfirmar] = useState(false);
  const apagarTudo = () => {
    try { for (const k of Object.keys(localStorage)) if (k.startsWith('fcte-') && k !== 'fcte-prototipo' && k !== CHAVES.pet) localStorage.removeItem(k); } catch { /* ok */ }
    // O pet fica: escolheu, é dele (não vira um jeito de trocar).
    for (const k of Object.values(CHAVES)) if (k !== CHAVES.pet) gravar(k, null);
    void apagarPreferenciasDaConta();
    setAprendidos([]);
    setConfirmar(false);
    atualizar();
  };
  const vazio = !contou.length && !aprendidos.length;
  return (
    <div className="pagina pagina--perfil">
      <header className="topo">
        <BotaoRedondo icone="acoes/voltar" rotulo="Voltar" tamanho={40} onClick={() => voltar('perfil')} />
        <Milton tamanho={44} seguir={false} />
        <div className="topo-texto"><h1 className="titulo-perfil">O que eu sei de você</h1><p>Tudo fica no seu celular</p></div>
      </header>
      {vazio && <div className="dica"><Milton tamanho={32} seguir={false} /><p>Ainda não sei nada de você. O que você me contar aparece aqui, e dá pra apagar quando quiser.</p></div>}
      {contou.length > 0 && (
        <section className="saber-grupo">
          <h2 className="rotulo-secao">Você me contou</h2>
          {contou.map((s) => <LinhaSaber key={s.titulo} {...s} />)}
        </section>
      )}
      {aprendidos.length > 0 && (
        <section className="saber-grupo">
          <h2 className="rotulo-secao">Aprendi pelo uso</h2>
          {aprendidos.map((s) => <LinhaSaber key={s.titulo} {...s} aprendido apagar={() => setAprendidos(aprendidos.filter((x) => x.titulo !== s.titulo))} />)}
        </section>
      )}
      <div className="espaco-flex" />
      {!vazio && <button type="button" className="link-acao apagar-tudo" onClick={() => setConfirmar(true)}>Apagar tudo e recomeçar</button>}
      <Folha aberta={confirmar} aoFechar={() => setConfirmar(false)} rotulo="Apagar tudo">
        <h2 className="t-h1">Apagar tudo?</h2>
        <p className="t-pequeno">Curso, perfil do RU, interesses e o que eu aprendi (menos o seu pet) saem deste aparelho{contaDisponivel ? ' e da sua conta' : ''}. Não dá pra desfazer.</p>
        <Botao bloco onClick={apagarTudo}>Apagar tudo</Botao>
        <Botao tipo="texto" onClick={() => setConfirmar(false)}>Cancelar</Botao>
      </Folha>
    </div>
  );
}

function LinhaSaber({titulo, onde, apagar, aprendido}: Saber & {aprendido?: boolean}) {
  return (
    <div className="linha-saber">
      <span className="linha-texto"><strong>{titulo}</strong><small className={aprendido ? 'aprendido' : ''}>{onde}</small></span>
      <button type="button" className="link-acao link-apagar" onClick={apagar} aria-label={`Apagar: ${titulo}`}>Apagar</button>
    </div>
  );
}

/* ---------- 11 · Suas contribuições ---------- */

const NOME_ALVO: Record<string, string> = {local: 'Lugar', sala: 'Sala', ru: 'RU', evento: 'Evento', disciplina: 'Disciplina'};

function Contribuicoes() {
  const {usuario} = useConta();
  const [minhas, setMinhas] = useState<MinhaAvaliacao[] | null>(null);
  useEffect(() => { if (usuario) void minhasAvaliacoes().then(setMinhas); }, [usuario]);
  if (usuario) {
    const lista = minhas || [];
    return (
      <div className="pagina pagina--perfil">
        <header className="topo">
          <BotaoRedondo icone="acoes/voltar" rotulo="Voltar" tamanho={40} onClick={() => voltar('perfil')} />
          <Milton tamanho={48} humor="feliz" />
          <div className="topo-texto"><h1 className="titulo-perfil">Suas contribuições</h1><p>{minhas === null ? 'Carregando…' : `${lista.length} ${lista.length === 1 ? 'avaliação' : 'avaliações'}`}</p></div>
        </header>
        {minhas !== null && !lista.length && <div className="dica"><Milton tamanho={32} seguir={false} /><p>Você ainda não avaliou nada. Depois do almoço ou de uma aula eu te pergunto, e aparece aqui.</p></div>}
        <ul className="lista-simples">
          {lista.map((m) => (
            <li key={m.alvo_tipo + m.alvo_id + m.criado_em} className="cartao mudanca">
              <strong>{NOME_ALVO[m.alvo_tipo] || m.alvo_tipo} · {m.alvo_id.replace(/[-/]/g, ' ')}</strong>
              <p>Nota {m.nota} de 5 · {new Date(m.criado_em).toLocaleDateString('pt-BR', {day: 'numeric', month: 'short'})}</p>
            </li>
          ))}
        </ul>
      </div>
    );
  }
  const locais = avaliacoesLocais();
  if (locais.length || !PROTOTIPO) {
    return (
      <div className="pagina pagina--perfil">
        <header className="topo">
          <BotaoRedondo icone="acoes/voltar" rotulo="Voltar" tamanho={40} onClick={() => voltar('perfil')} />
          <Milton tamanho={48} humor="feliz" />
          <div className="topo-texto"><h1 className="titulo-perfil">Suas contribuições</h1><p>{locais.length} {locais.length === 1 ? 'avaliação' : 'avaliações'} neste celular</p></div>
        </header>
        {!locais.length && <div className="dica"><Milton tamanho={32} seguir={false} /><p>Você ainda não avaliou nada. Depois do almoço ou de uma aula eu te pergunto, e aparece aqui.</p></div>}
        <ul className="lista-simples">
          {locais.map((m) => (
            <li key={m.alvo_tipo + m.alvo_id + m.criado_em} className="cartao mudanca">
              <strong>{NOME_ALVO[m.alvo_tipo] || m.alvo_tipo} · {m.alvo_id.replace(/^almoco-/, 'almoço ').replace(/[-/]/g, ' ')}</strong>
              <p>{m.nota >= 4 ? 'Bom' : m.nota >= 2.5 ? 'Ok' : 'Ruim'}{m.marcas?.length ? ` · ${m.marcas.join(', ').toLowerCase()}` : ''} · {new Date(m.criado_em).toLocaleDateString('pt-BR', {day: 'numeric', month: 'short'})}</p>
            </li>
          ))}
        </ul>
      </div>
    );
  }
  return (
    <div className="pagina pagina--perfil">
      <header className="topo">
        <BotaoRedondo icone="acoes/voltar" rotulo="Voltar" tamanho={40} onClick={() => voltar('perfil')} />
        <Milton tamanho={48} humor="feliz" />
        <div className="topo-texto"><h1 className="titulo-perfil">Suas contribuições</h1><p>Você ajudou {C.ajudou} pessoas este mês</p></div>
      </header>
      <div className="numeros">
        <div className="numero"><strong>{C.avaliacoes}</strong><small>avaliações</small></div>
        <div className="numero"><strong>{C.fotos}</strong><small>fotos de salas</small></div>
        <div className="numero"><strong>{C.eventos}</strong><small>eventos</small></div>
      </div>
      <h2 className="t-h2">O que mudou por sua causa</h2>
      <ul className="lista-simples">
        {C.mudancas.map((m) => <li key={m.titulo} className="cartao mudanca"><strong>{m.titulo}</strong><p>{m.texto}</p></li>)}
      </ul>
    </div>
  );
}

export function Perfil({tela}: {tela: string}) {
  if (tela === 'perfil/sabe') return <OQueSei />;
  if (tela === 'perfil/contribuicoes') return <Contribuicoes />;
  return <PerfilInicio />;
}
