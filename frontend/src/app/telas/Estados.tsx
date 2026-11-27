/* 10 · Estados e avisos (Figma 52:3315): Sem internet (real, navigator.onLine) e Notificações
   (prévia dos avisos que o app vai mandar; protótipo). "Milton sem IA" fica na aba do Milton. */
import {useEffect, useState} from 'react';
import {Milton} from '../../ui/componentes.tsx';
import {urlIcone} from '../../ui/Icone.tsx';
import {NOTIFICACOES} from '../dados.ts';
import {irPara, voltar} from '../navegacao.ts';

export function AvisoOffline() {
  const [online, setOnline] = useState(navigator.onLine);
  const [fechado, setFechado] = useState(false);
  useEffect(() => {
    const on = () => { setOnline(true); setFechado(false); };
    const off = () => setOnline(false);
    addEventListener('online', on);
    addEventListener('offline', off);
    return () => { removeEventListener('online', on); removeEventListener('offline', off); };
  }, []);
  if (online || fechado) return null;
  return (
    <div className="aviso-offline" role="status">
      <Milton tamanho={36} humor="erro" seguir={false} />
      <span><strong>Sem internet</strong><small>Mapa, rotas e respostas salvas continuam funcionando.</small></span>
      <button type="button" className="fechar-x" aria-label="Fechar aviso" onClick={() => setFechado(true)}>×</button>
    </div>
  );
}

export function Notificacoes() {
  const [agora, setAgora] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setAgora(new Date()), 20000); return () => clearInterval(t); }, []);
  const hora = agora.toLocaleTimeString('pt-BR', {hour: 'numeric', minute: '2-digit'});
  const dia = agora.toLocaleDateString('pt-BR', {weekday: 'long', day: 'numeric', month: 'long'});
  return (
    <div className="tela-bloqueio" style={{backgroundImage: `url(${urlIcone('cena/noite')})`}}>
      <button type="button" className="redondo bloqueio-voltar" aria-label="Voltar" onClick={() => voltar('perfil')}><img src={urlIcone('acoes/voltar')} width={22} height={22} alt="" /></button>
      <div className="relogio"><strong>{hora}</strong><span>{dia}</span></div>
      <p className="t-legenda bloqueio-legenda">Assim chegam os avisos do Milton</p>
      <ul className="notificacoes">
        {NOTIFICACOES.map((n) => (
          <li key={n.titulo}>
            <button type="button" className="notificacao" onClick={() => irPara(n.tela)}>
              <Milton tamanho={40} seguir={false} />
              <span><small><b>MILTON</b> agora</small><strong>{n.titulo}</strong><span>{n.texto}</span></span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
