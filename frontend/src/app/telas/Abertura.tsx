/* 01 · Primeira abertura (Figma 38:878): Baixe o app (só protótipo: ainda não há app nas
   lojas), Boas-vindas e Localização. A permissão de localização é real (o mapa usa o GPS). */
import {useEffect, useState} from 'react';
import {MODO_LEVE, definirModoLeve} from '../../shared/modo.ts';
import {Botao, Milton} from '../../ui/componentes.tsx';
import {Icone} from '../../ui/Icone.tsx';
import {irDepoisDaIntro, irPara} from '../navegacao.ts';
import {PROTOTIPO} from '../prototipo.ts';
import {CHAVES, gravar} from '../armazem.ts';
import {useGuia} from '../../pets/usarGuia.ts';

/* O topo mostra o mapa 3D de verdade (a tela é transparente em cima, main.tsx: sobreOMapa) e a
   câmera passeia devagar em volta do campus enquanto a pessoa lê (cena.ts: "mapa-passeio"). */
function CabecaMapa() {
  useEffect(() => {
    dispatchEvent(new CustomEvent('mapa-passeio', {detail: true}));
    return () => { dispatchEvent(new CustomEvent('mapa-passeio', {detail: false})); };
  }, []);
  return <div className="abertura-mapa abertura-mapa--vivo" aria-hidden="true"><span className="pilula-ao-vivo">FCTE · Gama · ao vivo</span></div>;
}

// Sair da introdução direto pro mapa ainda passa pelo pacotinho (o fim do cadastro).
const terminar = () => { gravar(CHAVES.boasVindas, true); irDepoisDaIntro(); };

function BaixeOApp() {
  const vantagens = [
    {titulo: 'Avisos na hora', texto: 'Próxima aula, fila do RU e eventos'},
    {titulo: 'Funciona sem internet', texto: 'Mapa, rotas e cardápio salvos'},
    {titulo: 'Fala com você', texto: 'Voz andando pelo campus'},
  ];
  const g = useGuia();
  return (
    <div className="abertura">
      <CabecaMapa />
      <div className="abertura-corpo">
        <Milton tamanho={84} humor="feliz" petAntes="bia" />
        <h1 className="t-h1 abertura-titulo">{g.O} é melhor no app</h1>
        <ul className="vantagens">
          {vantagens.map((v) => (
            <li key={v.titulo}><span className="check" aria-hidden="true"><svg viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 7.2 5.8 10 11 4.2" /></svg></span><span><strong>{v.titulo}</strong><small>{v.texto}</small></span></li>
          ))}
        </ul>
        <div className="abertura-rodape">
          <div className="lojas">
            <a className="loja" href="#" onClick={(e) => e.preventDefault()} aria-disabled="true"><svg aria-hidden="true" viewBox="0 0 22 22"><path d="M5 3.5v15l13-7.5z" fill="currentColor" /></svg><span><small>Baixar no</small>Google Play</span></a>
            <a className="loja" href="#" onClick={(e) => e.preventDefault()} aria-disabled="true"><svg aria-hidden="true" viewBox="0 0 22 22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="3" width="16" height="16" rx="4" /><path d="M11 6.5v8M7.5 11.5 11 15l3.5-3.5" /></svg><span><small>Baixar na</small>App Store</span></a>
          </div>
          <Botao tipo="texto" onClick={() => irPara('boas-vindas', {substituir: true})}>Continuar no navegador</Botao>
        </div>
      </div>
    </div>
  );
}

function BoasVindas() {
  const tiles = [
    {icone: 'badges/aula', texto: 'Acho sua\nsala'},
    {icone: 'badges/ru', texto: 'Monto seu\nprato'},
    {icone: 'badges/evento', texto: 'Te aviso de\neventos'},
  ];
  const g = useGuia();
  return (
    <div className="abertura">
      <CabecaMapa />
      <div className="abertura-corpo">
        <Milton tamanho={110} humor="feliz" petAntes="bia" />
        <h1 className="t-h1 abertura-titulo">Oi, eu sou {g.o}</h1>
        <p className="t-pequeno centro">Te ajudo a achar salas, comer bem no RU e não perder nada do campus.</p>
        <ul className="tiles">
          {tiles.map((t) => <li key={t.texto}><Icone nome={t.icone} tamanho={40} /><span style={{whiteSpace: 'pre-line'}}>{t.texto}</span></li>)}
        </ul>
        <div className="abertura-rodape">
          <Botao bloco onClick={() => irPara('boas-vindas/local', {substituir: true})}>Vamos lá</Botao>
          <Botao tipo="texto" onClick={() => terminar()}>Já conheço, ir pro mapa</Botao>
        </div>
      </div>
    </div>
  );
}

function Localizacao() {
  const [pedindo, setPedindo] = useState(false);
  const depois = () => irPara('boas-vindas/tema', {substituir: true});
  const permitir = () => {
    if (!('geolocation' in navigator)) { depois(); return; }
    setPedindo(true);
    navigator.geolocation.getCurrentPosition(
      () => { gravar(CHAVES.localizacao, true); depois(); },
      () => { gravar(CHAVES.localizacao, false); depois(); },
      {enableHighAccuracy: true, timeout: 15000},
    );
  };
  return (
    <div className="abertura">
      <CabecaMapa />
      <div className="abertura-corpo">
        <Milton tamanho={72} humor="apontando" petAntes="guara" />
        <h1 className="t-h1 abertura-titulo">Posso usar sua localização?</h1>
        <p className="t-pequeno centro">Pra te guiar no campus e avisar quando sua aula estiver perto.</p>
        <div className="aviso-privacidade"><Icone nome="sistema/privacidade" tamanho={26} /><p>Fica só no seu celular. Dá pra desligar no Perfil.</p></div>
        <div className="abertura-rodape">
          <Botao bloco onClick={permitir} disabled={pedindo}>{pedindo ? 'Esperando o celular…' : 'Permitir'}</Botao>
          <Botao tipo="texto" onClick={depois}>Agora não</Botao>
        </div>
      </div>
    </div>
  );
}

/* Tema na primeira abertura (28/11): segue o celular por padrão, troca na hora. */
function Tema() {
  const [pref, setPref] = useState(() => window.temaFcte?.preferencia() || 'auto');
  const escolher = (p: string) => { try { localStorage.setItem('tema', p); } catch { /* ok */ } window.temaFcte?.aplicar(p); setPref(p); };
  const OPCOES = [['auto', 'Igual ao celular', 'Muda sozinho com o sistema'], ['claro', 'Claro', 'Papel creme, bom no sol'], ['escuro', 'Escuro', 'Azul profundo, bom à noite']];
  return (
    <div className="abertura">
      <CabecaMapa />
      <div className="abertura-corpo">
        <Milton tamanho={64} humor="feliz" petAntes="tami" />
        <h1 className="t-h1 abertura-titulo">Claro ou escuro?</h1>
        <div className="lista-opcoes abertura-opcoes" role="radiogroup" aria-label="Tema">
          {OPCOES.map(([id, titulo, texto]) => (
            <button key={id} type="button" role="radio" aria-checked={pref === id} className={`opcao ${pref === id ? 'opcao--ativa' : ''}`} onClick={() => escolher(id)}>
              <span className={`amostra-tema amostra-tema--${id}`} aria-hidden="true" />
              <span className="opcao-texto"><strong>{titulo}</strong><small>{texto}</small></span>
            </button>
          ))}
        </div>
        <p className="t-legenda centro">Dá pra trocar depois no Perfil.</p>
        <div className="abertura-rodape"><Botao bloco onClick={() => irPara('boas-vindas/leve', {substituir: true})}>Continuar</Botao></div>
      </div>
    </div>
  );
}

/* Modo leve na primeira abertura (desligado por padrão). Ligar recarrega o mapa no fim. */
function Leve() {
  const [leve, setLeve] = useState(MODO_LEVE);
  const fim = () => {
    definirModoLeve(leve);
    gravar(CHAVES.boasVindas, true);
    if (leve !== MODO_LEVE) { location.replace(PROTOTIPO ? '/?tela=grade' : '/?tela=grade'); return; }
    irPara('grade', {substituir: true});
  };
  return (
    <div className="abertura">
      <CabecaMapa />
      <div className="abertura-corpo">
        <Milton tamanho={64} humor="pensando" petAntes="bolinha" />
        <h1 className="t-h1 abertura-titulo">O mapa tá rodando liso?</h1>
        <p className="t-pequeno centro">Se o celular estiver travando, o modo leve tira sombras e detalhes do 3D.</p>
        <div className="lista-opcoes abertura-opcoes" role="radiogroup" aria-label="Modo do mapa">
          <button type="button" role="radio" aria-checked={!leve} className={`opcao ${!leve ? 'opcao--ativa' : ''}`} onClick={() => setLeve(false)}>
            <span className="opcao-texto"><strong>Tá liso, deixa completo</strong><small>Sombras, luzes e o mapa inteiro animado</small></span>
          </button>
          <button type="button" role="radio" aria-checked={leve} className={`opcao ${leve ? 'opcao--ativa' : ''}`} onClick={() => setLeve(true)}>
            <span className="opcao-texto"><strong>Tá travando, usa o leve</strong><small>Menos detalhe, mais rápido</small></span>
          </button>
        </div>
        <div className="abertura-rodape"><Botao bloco onClick={fim}>Continuar</Botao><Botao tipo="texto" onClick={() => { gravar(CHAVES.boasVindas, true); irDepoisDaIntro(); }}>Pular e ir pro mapa</Botao></div>
      </div>
    </div>
  );
}

export function Abertura({tela}: {tela: string}) {
  if (tela === 'boas-vindas/local') return <Localizacao />;
  if (tela === 'boas-vindas/tema') return <Tema />;
  if (tela === 'boas-vindas/leve') return <Leve />;
  if (tela === 'boas-vindas/app' && PROTOTIPO) return <BaixeOApp />;
  return <BoasVindas />;
}
