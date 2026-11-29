/* 03 · Mapa dia a dia (Figma 39:1012) e 12 · Sala / sugestão do Milton (73:7741).
   O mapa é o de sempre (campus.ts, DOM com ids); aqui o React só encaixa as partes novas em
   lugares marcados no index.html:
   - #milton-busca: o Milton na barra "Para onde vamos?";
   - #inicio-extra / #hoje-extra: próxima aula, dica e evento do dia (protótipo);
   - #detalhe-extra: nota real da sala (resumo público) e Avaliações · Avaliar · Tirar foto, com a
     sala clicada (shared/sala-aberta.ts);
   - #nav-extra: faixa da instrução no topo e "Chega 9:56 · Encerrar" na rota em andamento (real);
   - cartão de sugestão do Milton sob a busca (protótipo). */
import {useEffect, useRef, useState} from 'react';
import {createPortal} from 'react-dom';
import {Botao, Folha, Milton} from '../../ui/componentes.tsx';
import {Icone} from '../../ui/Icone.tsx';
import {EVENTOS} from '../dados.ts';
import {useGuardado} from '../armazem.ts';
import {CHAVE_GRADE, DIAS_LONGOS, proximaAula, textoFalta, type AulaGrade} from '../grade.ts';
import {abrirNoMapa, irPara} from '../navegacao.ts';
import {PROTOTIPO} from '../prototipo.ts';
import {resumoDe, type Resumo} from '../conta.ts';
import {idDaSala, lembrarSala, salaDoDetalhe, type SalaAberta} from '../../shared/sala-aberta.ts';
import {tipoDoLugar} from './AvaliarLugar.tsx';
import {MANOBRA} from '../../shared/manobra.ts';

const el = (id: string) => document.getElementById(id);

function Portal({id, children}: {id: string; children: React.ReactNode}) {
  const alvo = el(id);
  return alvo ? createPortal(children, alvo) : null;
}

/* ---------- próxima aula (início da folha), da grade digitada (app/grade.ts) ---------- */

function useAgora(ms = 30000): Date {
  const [agora, setAgora] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setAgora(new Date()), ms); return () => clearInterval(t); }, [ms]);
  return agora;
}

function ProximaAula() {
  const agora = useAgora();
  const [grade] = useGuardado<AulaGrade[]>(CHAVE_GRADE, []);
  const prox = proximaAula(grade, agora);
  if (!prox) {
    if (grade.length) return null;
    // Sem grade: um convite discreto do Milton (Fluxos: "a grade é perguntada no Mapa").
    return (
      <button type="button" className="convite-grade" onClick={() => irPara('grade')}>
        <Milton tamanho={36} humor="apontando" seguir={false} />
        <span><strong>Me conta sua grade?</strong><small>Eu mostro a próxima aula aqui, com a rota pronta.</small></span>
        <Icone nome="acoes/avancar" tamanho={18} />
      </button>
    );
  }
  const {aula} = prox;
  const quando = prox.hoje ? textoFalta(prox.faltaMin) : DIAS_LONGOS[prox.dia];
  return (
    <section className="proxima-aula" aria-label="Sua próxima aula">
      <div className="proxima-aula-linha">
        <span className="hora-grande"><strong>{aula.inicio}</strong><small>{quando}</small></span>
        <span className="linha-texto"><small className="t-rotulo">{prox.faltaMin === 0 ? 'Aula agora' : 'Sua próxima aula'}</small><strong className="t-h2">{aula.nome}</strong><small className="t-pequeno">{aula.local || 'Sala não informada'}</small></span>
      </div>
      {aula.predio && aula.sala && prox.hoje && prox.faltaMin <= 90 && (
        <Botao bloco onClick={() => abrirNoMapa(`#rota=|${aula.predio}/${aula.sala}`)}>Me leva pra aula</Botao>
      )}
    </section>
  );
}

function EventoDoDia() {
  const e = EVENTOS[0];
  return (
    <button type="button" className="ru-cartao" onClick={() => irPara(`eventos/${e.id}`)}>
      <span className="ru-cartao-prato"><Icone nome="badges/evento" tamanho={28} /></span>
      <span className="ru-cartao-txt"><strong className="ru-cartao-cab">{e.titulo.split(' ')[0]}</strong><span className="ru-cartao-itens">{e.quando}</span></span>
    </button>
  );
}

/* ---------- detalhe de sala ---------- */

// A sala aberta na folha (marcada pelos motores em shared/sala-aberta.ts).
function useSalaAberta(): SalaAberta | null {
  const [sala, setSala] = useState<SalaAberta | null>(null);
  useEffect(() => {
    const v = el('v-detalhe');
    const ler = () => setSala(v && !v.hidden ? salaDoDetalhe() : null);
    const obs = new MutationObserver(ler);
    if (v) obs.observe(v, {attributes: true, attributeFilter: ['hidden', 'data-sala']});
    ler();
    return () => obs.disconnect();
  }, []);
  return sala;
}

function DetalheExtra({sala}: {sala: SalaAberta}) {
  const id = idDaSala(sala);
  const tipo = tipoDoLugar(sala);
  const [resumo, setResumo] = useState<Resumo | null>(null);
  useEffect(() => { setResumo(null); void resumoDe(tipo.alvo, id).then(setResumo); }, [tipo.alvo, id]);
  const ir = (tela: string) => { lembrarSala(sala); irPara(tela); };
  return (
    <div className="detalhe-extra">
      {resumo && resumo.total > 0 && resumo.nota !== null && (
        <span className="nota-chip"><Icone nome="acoes/estrela" tamanho={14} />{resumo.nota.toLocaleString('pt-BR')} <small>({resumo.total})</small></span>
      )}
      <div className="botoes-tres">
        <Botao tipo="secundario" onClick={() => ir(tipo.alvo === 'sala' ? `sala/${id}` : `local/${id}`)}>Avaliações</Botao>
        <Botao tipo="secundario" onClick={() => ir(`avaliar/lugar/${id}`)}>Avaliar</Botao>
        <Botao tipo="secundario" onClick={() => ir(`avaliar/foto-sala/${id}`)}>Tirar foto</Botao>
      </div>
    </div>
  );
}

/* ---------- rota em andamento ---------- */

function useNavegando(): boolean {
  const [nav, setNav] = useState(document.body.classList.contains('navegando'));
  useEffect(() => {
    const obs = new MutationObserver(() => setNav(document.body.classList.contains('navegando')));
    obs.observe(document.body, {attributes: true, attributeFilter: ['class']});
    return () => obs.disconnect();
  }, []);
  return nav;
}

function NavegacaoAtiva() {
  const [, setTique] = useState(0);
  useEffect(() => {
    const passos = el('r-passos');
    const obs = new MutationObserver(() => setTique((t) => t + 1));
    if (passos) obs.observe(passos, {subtree: true, attributes: true, childList: true});
    const t = setInterval(() => setTique((x) => x + 1), 15000);
    return () => { obs.disconnect(); clearInterval(t); };
  }, []);
  const passo = (el('r-passos')?.querySelector('.cp-step.atual') || el('r-passos')?.querySelector('.cp-step'));
  const texto = passo?.querySelector('.txt')?.firstChild?.textContent || 'Siga a linha no mapa';
  const metros = passo?.querySelector('.txt small')?.textContent || '';
  // A seta acompanha a manobra do passo (esquerda, direita, entrar, subir...), não fica fixa.
  const tipo = [...(passo?.classList || [])].find((c) => c in MANOBRA) || 'reto';
  const minutos = parseInt(el('r-tempo')?.textContent || '0', 10) || 0;
  const chega = new Date(Date.now() + minutos * 60000).toLocaleTimeString('pt-BR', {hour: 'numeric', minute: '2-digit'});
  const destino = el('r-para')?.querySelector('.rotulo')?.textContent || '';
  return (
    <>
      <div className="nav-faixa" role="status" aria-live="polite">
        <Icone nome={`acoes/${MANOBRA[tipo] || 'seguir-reto'}`} tamanho={30} />
        <span><strong>{metros || 'Agora'}</strong><small>{texto}</small></span>
      </div>
      <button type="button" className="nav-falar" onClick={() => irPara('milton/ouvindo')}>
        <Milton tamanho={40} humor="ouvindo" seguir={false} />
        <span><strong>Pode falar</strong><small>“Tem banheiro no caminho?”</small></span>
      </button>
      <div className="nav-rodape">
        <span><strong className="t-h1">Chega {chega}</strong><small>{el('r-tempo')?.textContent} · {el('r-distancia')?.textContent?.replace(' a pé', '')}{destino ? ` · ${destino}` : ''}</small></span>
        <Botao tipo="secundario" onClick={() => el('r-parar')?.click()}>Encerrar</Botao>
      </div>
    </>
  );
}

/* ---------- sugestão do Milton sob a busca ---------- */

function SugestaoMilton() {
  const [ver, setVer] = useState(false);
  const [porque, setPorque] = useState(false);
  useEffect(() => {
    let visto = false;
    try { visto = sessionStorage.getItem('fcte-sugestao') === '1'; } catch { /* ok */ }
    if (visto) return;
    const t = setTimeout(() => setVer(true), 3500);
    return () => clearTimeout(t);
  }, []);
  const fechar = () => { setVer(false); try { sessionStorage.setItem('fcte-sugestao', '1'); } catch { /* ok */ } };
  if (!ver) return null;
  const h = new Date().getHours();
  return (
    <aside className="sugestao-mapa" aria-label="Sugestão do Milton">
      <div className="sugestao-mapa-cab">
        <Milton tamanho={40} humor="feliz" />
        <span><small className="t-rotulo">{h < 12 ? 'Bom dia' : h < 18 ? 'Boa tarde' : 'Boa noite'} · pra você</small><strong>Hackathon hoje às 18h no UED</strong>
          <small>Você curtiu 3 eventos de programação e sai da aula às 17h50, ali do lado.</small></span>
      </div>
      <div className="botoes-linha"><Botao onClick={fechar}>Me lembra às 17h50</Botao><Botao tipo="secundario" onClick={fechar}>Agora não</Botao></div>
      <button type="button" className="link-acao" onClick={() => setPorque(!porque)} aria-expanded={porque}>Por que estou vendo isso?</button>
      {porque && <p className="t-legenda">Uso seus interesses e sua grade, que ficam só neste aparelho. Dá pra mudar no Perfil.</p>}
    </aside>
  );
}

/* ---------- câmera da busca: cartaz, sala ou prato (28/11) ---------- */

type Foto = 'cartaz' | 'sala' | 'prato';
function palpiteDaFoto(): Foto {
  // Palpite do Milton sem IA: hora do almoço/jantar = prato; sala aberta no mapa = sala; senão cartaz.
  const m = new Date().getHours() * 60 + new Date().getMinutes();
  if ((m >= 660 && m <= 870) || (m >= 1050 && m <= 1170)) return 'prato';
  if (salaDoDetalhe()) return 'sala';
  return 'cartaz';
}

function CameraBusca() {
  const entrada = useRef<HTMLInputElement>(null);
  const [foto, setFoto] = useState('');
  const [tipo, setTipo] = useState<Foto>('cartaz');
  useEffect(() => {
    const b = el('camera-busca');
    const abrir = () => entrada.current?.click();
    b?.addEventListener('click', abrir);
    return () => b?.removeEventListener('click', abrir);
  }, []);
  const seguir = () => {
    const url = foto;
    setFoto('');
    if (tipo === 'cartaz') { void import('./EventosReais.tsx').then((m) => { m.definirFotoDoCartaz(url); irPara('eventos/confere'); }); return; }
    if (tipo === 'prato') { irPara('avaliar/almoco'); return; }
    const sala = salaDoDetalhe();
    if (sala) { lembrarSala(sala); irPara(`avaliar/lugar/${idDaSala(sala)}`); }
    else irPara('avaliar/foto-sala');
  };
  const OPCOES: {id: Foto; titulo: string; texto: string; icone: string}[] = [
    {id: 'cartaz', titulo: 'Cartaz de evento', texto: 'Leio título, data e local e você publica', icone: 'badges/evento'},
    {id: 'sala', titulo: 'Foto de sala', texto: 'Atualiza o mapa: projetor, tomadas, cadeiras', icone: 'badges/aula'},
    {id: 'prato', titulo: 'Prato do RU', texto: 'Mostra como veio de verdade hoje', icone: 'badges/ru'},
  ];
  return (
    <>
      <input ref={entrada} type="file" accept="image/*" capture="environment" hidden
        onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; setTipo(palpiteDaFoto()); setFoto(URL.createObjectURL(f)); }} />
      <Folha aberta={Boolean(foto)} aoFechar={() => { URL.revokeObjectURL(foto); setFoto(''); }} rotulo="O que é essa foto?">
        <header className="topo"><Milton tamanho={40} humor="pensando" seguir={false} /><div className="topo-texto"><h2 className="t-h1">O que é essa foto?</h2><p>Acho que é {OPCOES.find((o) => o.id === tipo)!.titulo.toLowerCase()}. Confere?</p></div></header>
        {foto && <img className="foto-previa" src={foto} alt="Foto tirada agora" />}
        <div className="lista-opcoes" role="radiogroup" aria-label="Tipo da foto">
          {OPCOES.map((o) => (
            <button key={o.id} type="button" role="radio" aria-checked={tipo === o.id} className={`opcao ${tipo === o.id ? 'opcao--ativa' : ''}`} onClick={() => setTipo(o.id)}>
              <span className="opcao-icone"><Icone nome={o.icone} tamanho={36} /></span>
              <span className="opcao-texto"><strong>{o.titulo}</strong><small>{o.texto}</small></span>
            </button>
          ))}
        </div>
        <Botao bloco onClick={seguir}>Continuar</Botao>
      </Folha>
    </>
  );
}

export function MapaExtras({ativo}: {ativo: boolean}) {
  const sala = useSalaAberta();
  const navegando = useNavegando();
  return (
    <>
      <Portal id="milton-busca"><Milton tamanho={36} /></Portal>
      <Portal id="inicio-extra"><ProximaAula /></Portal>
      {PROTOTIPO && <Portal id="hoje-extra"><EventoDoDia /></Portal>}
      {sala && <Portal id="detalhe-extra"><DetalheExtra key={idDaSala(sala)} sala={sala} /></Portal>}
      {navegando && <Portal id="nav-extra"><NavegacaoAtiva /></Portal>}
      <CameraBusca />
      {PROTOTIPO && ativo && !navegando && <SugestaoMilton />}
    </>
  );
}

