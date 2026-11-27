/* 03 · Mapa dia a dia (Figma 39:1012) e 12 · Sala / sugestão do Milton (73:7741).
   O mapa é o de sempre (campus.ts, DOM com ids); aqui o React só encaixa as partes novas em
   lugares marcados no index.html:
   - #milton-busca: o Milton na barra "Para onde vamos?";
   - #inicio-extra / #hoje-extra: próxima aula, dica e evento do dia (protótipo);
   - #detalhe-extra: nota, dica da turma, fotos e Avaliar no detalhe de sala/banheiro (protótipo);
   - #nav-extra: faixa da instrução no topo e "Chega 9:56 · Encerrar" na rota em andamento (real);
   - cartão de sugestão do Milton sob a busca (protótipo). */
import {useEffect, useState} from 'react';
import {createPortal} from 'react-dom';
import {Botao, Milton} from '../../ui/componentes.tsx';
import {Icone} from '../../ui/Icone.tsx';
import {EVENTOS, PROXIMA_AULA} from '../dados.ts';
import {abrirNoMapa, irPara} from '../navegacao.ts';
import {PROTOTIPO} from '../prototipo.ts';

const el = (id: string) => document.getElementById(id);

function Portal({id, children}: {id: string; children: React.ReactNode}) {
  const alvo = el(id);
  return alvo ? createPortal(children, alvo) : null;
}

/* ---------- próxima aula (início da folha) ---------- */

function ProximaAula() {
  const a = PROXIMA_AULA;
  return (
    <section className="proxima-aula" aria-label="Sua próxima aula">
      <div className="proxima-aula-linha">
        <span className="hora-grande"><strong>{a.hora}</strong><small>{a.falta}</small></span>
        <span className="linha-texto"><small className="t-rotulo">Sua próxima aula</small><strong className="t-h2">{a.nome}</strong><small className="t-pequeno">{a.local} · {a.ape}</small></span>
      </div>
    </section>
  );
}

// No protótipo, a dica do Milton na folha é a da aula (uma dica só, como no Figma).
function DicaDaAula() {
  useEffect(() => {
    const txt = document.querySelector('#v-inicio .mi-cartao .txt');
    if (!txt) return;
    const antes = txt.textContent;
    txt.textContent = PROXIMA_AULA.dica;
    return () => { txt.textContent = antes; };
  }, []);
  return <Botao bloco onClick={() => abrirNoMapa('#rota=|uac')}>Me leva pra aula</Botao>;
}

function EventoDoDia() {
  const e = EVENTOS[0];
  return (
    <button type="button" className="ru-cartao" onClick={() => irPara(`eventos/${e.id}`)}>
      <span className="ru-cartao-prato"><Icone nome="badges/evento" tamanho={28} /></span>
      <span className="ru-cartao-txt"><strong className="ru-cartao-cab">Hackathon</strong><span className="ru-cartao-itens">Hoje 18h · UED</span></span>
    </button>
  );
}

/* ---------- detalhe de sala / banheiro ---------- */

function useDetalhe(): {tipo: string; nome: string} | null {
  const [info, setInfo] = useState<{tipo: string; nome: string} | null>(null);
  useEffect(() => {
    const ler = () => {
      const v = el('v-detalhe');
      setInfo(v && !v.hidden ? {tipo: el('d-tipo')?.textContent || '', nome: el('d-nome')?.textContent || ''} : null);
    };
    const obs = new MutationObserver(ler);
    const v = el('v-detalhe');
    if (v) obs.observe(v, {attributes: true, attributeFilter: ['hidden']});
    for (const id of ['d-tipo', 'd-nome']) {
      const n = el(id);
      if (n) obs.observe(n, {childList: true, characterData: true, subtree: true});
    }
    ler();
    return () => obs.disconnect();
  }, []);
  return info;
}

function FotosSala() {
  return (
    <div className="fotos-sala" aria-label="Fotos da sala">
      <i className="foto f1" /><i className="foto f2" /><i className="foto f3" />
      <button type="button" className="foto-mais" onClick={() => irPara('sala')}><strong>+11</strong><small>fotos</small></button>
    </div>
  );
}

function DetalheExtra({tipo}: {tipo: string}) {
  const sala = /sala|aula|laborat/i.test(tipo);
  const banheiro = /banheiro/i.test(tipo);
  if (!sala && !banheiro) return null;
  return (
    <div className="detalhe-extra">
      <span className="nota-chip"><Icone nome="acoes/estrela" tamanho={14} />{sala ? '4,3' : '4,2'} <small>({sala ? 38 : 24})</small></span>
      <div className="dica"><Milton tamanho={32} seguir={false} /><p>{sala ? 'Sua aula de Cálculo 2 é aqui às 14h. Dica da turma: senta perto da janela, o ar do fundo é fraco.' : 'Geralmente limpo e com papel. À tarde costuma faltar sabonete.'}</p></div>
      {sala && <FotosSala />}
      <div className="botoes-tres">
        <Botao tipo="secundario" onClick={() => irPara(sala ? 'sala' : 'local')}>Avaliações</Botao>
        <Botao tipo="secundario" onClick={() => irPara(sala ? 'avaliar/aula' : 'local')}>Avaliar</Botao>
        <Botao tipo="secundario" onClick={() => irPara('avaliar/foto-sala')}>Tirar foto</Botao>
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
  const minutos = parseInt(el('r-tempo')?.textContent || '0', 10) || 0;
  const chega = new Date(Date.now() + minutos * 60000).toLocaleTimeString('pt-BR', {hour: 'numeric', minute: '2-digit'});
  const destino = el('r-para')?.querySelector('.rotulo')?.textContent || '';
  return (
    <>
      <div className="nav-faixa" role="status" aria-live="polite">
        <Icone nome="acoes/avancar" tamanho={28} />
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

export function MapaExtras({ativo}: {ativo: boolean}) {
  const detalhe = useDetalhe();
  const navegando = useNavegando();
  return (
    <>
      <Portal id="milton-busca"><Milton tamanho={36} /></Portal>
      {PROTOTIPO && <Portal id="inicio-extra"><ProximaAula /></Portal>}
      {PROTOTIPO && <Portal id="inicio-acao"><DicaDaAula /></Portal>}
      {PROTOTIPO && <Portal id="hoje-extra"><EventoDoDia /></Portal>}
      {PROTOTIPO && detalhe && <Portal id="detalhe-extra"><DetalheExtra tipo={`${detalhe.tipo} ${detalhe.nome}`} /></Portal>}
      {navegando && <Portal id="nav-extra"><NavegacaoAtiva /></Portal>}
      {PROTOTIPO && ativo && !navegando && <SugestaoMilton />}
    </>
  );
}

