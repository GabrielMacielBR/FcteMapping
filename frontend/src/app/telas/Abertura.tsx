/* 01 · Primeira abertura (Figma 38:878): Baixe o app (só protótipo: ainda não há app nas
   lojas), Boas-vindas e Localização. A permissão de localização é real (o mapa usa o GPS). */
import {useState} from 'react';
import {Botao, Milton} from '../../ui/componentes.tsx';
import {Icone} from '../../ui/Icone.tsx';
import fotoMapa from '../../ui/figma/fotos/mapa.jpg';
import {irPara} from '../navegacao.ts';
import {PROTOTIPO} from '../prototipo.ts';
import {CHAVES, gravar} from '../armazem.ts';

function CabecaMapa() {
  return (
    <div className="abertura-mapa" aria-hidden="true">
      <img src={fotoMapa} alt="" />
      <span className="pilula-ao-vivo">FCTE · Gama · ao vivo</span>
      <Icone nome="badges/aula" tamanho={38} className="abertura-pino p1" />
      <Icone nome="badges/ru" tamanho={34} className="abertura-pino p2" />
      <Icone nome="badges/banheiro" tamanho={30} className="abertura-pino p3" />
    </div>
  );
}

const terminar = (destino = '') => { gravar(CHAVES.boasVindas, true); irPara(destino, {substituir: true}); };

function BaixeOApp() {
  const vantagens = [
    {titulo: 'Avisos na hora', texto: 'Próxima aula, fila do RU e eventos'},
    {titulo: 'Funciona sem internet', texto: 'Mapa, rotas e cardápio salvos'},
    {titulo: 'Fala com você', texto: 'Voz andando pelo campus'},
  ];
  return (
    <div className="abertura">
      <CabecaMapa />
      <div className="abertura-corpo">
        <Milton tamanho={84} humor="feliz" />
        <h1 className="t-h1 abertura-titulo">O Milton é melhor no app</h1>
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
  return (
    <div className="abertura">
      <CabecaMapa />
      <div className="abertura-corpo">
        <Milton tamanho={110} humor="feliz" />
        <h1 className="t-h1 abertura-titulo">Oi, eu sou o Milton</h1>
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
  const depois = () => terminar(PROTOTIPO ? 'grade' : '');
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
    <div className="abertura abertura--local">
      <div className="abertura-corpo">
        <div className="mapa-local" aria-hidden="true"><img src={fotoMapa} alt="" /><span className="ponto-voce" /></div>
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

export function Abertura({tela}: {tela: string}) {
  if (tela === 'boas-vindas/local') return <Localizacao />;
  if (tela === 'boas-vindas/app' && PROTOTIPO) return <BaixeOApp />;
  return <BoasVindas />;
}
