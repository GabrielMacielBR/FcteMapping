/* 10 · Estados e avisos (Figma 52:3315): Sem internet (real, navigator.onLine) e Notificações
   (prévia dos avisos que o app vai mandar; protótipo). "Milton sem IA" fica na aba do Milton. */
import {useEffect, useState} from 'react';
import {Milton} from '../../ui/componentes.tsx';
import {urlIcone} from '../../ui/Icone.tsx';
import {NOTIFICACOES, PROXIMA_AULA} from '../dados.ts';
import {abrirNoMapa, irPara, voltar} from '../navegacao.ts';
import {PROTOTIPO} from '../prototipo.ts';
import {CHAVES, ler} from '../armazem.ts';
import {useGuia} from '../../pets/usarGuia.ts';

/* navigator.onLine sozinho mente no Safari do iOS (diz offline com o Wi-Fi ligado, logo depois
   de a página carregar da rede). Só avisa "sem internet" se o próprio servidor não responder. */
async function servidorResponde(): Promise<boolean> {
  try {
    // /ping: o service worker não responde do cache (sw.ts), então só dá certo com rede de verdade.
    const r = await fetch('/ping', {cache: 'no-store', signal: AbortSignal.timeout(5000)});
    return r.ok;
  } catch { return false; }
}

export function AvisoOffline() {
  const [online, setOnline] = useState(true);
  const [fechado, setFechado] = useState(false);
  useEffect(() => {
    let vivo = true;
    let espera: ReturnType<typeof setTimeout> | undefined;
    const conferir = async () => {
      clearTimeout(espera);
      const ok = navigator.onLine || await servidorResponde();
      if (!vivo) return;
      setOnline(ok);
      if (ok) setFechado(false);
      else espera = setTimeout(() => void conferir(), 15000);   // volta sozinho quando a rede volta
    };
    const on = () => void conferir();
    const off = () => void conferir();
    void conferir();
    addEventListener('online', on);
    addEventListener('offline', off);
    return () => { vivo = false; clearTimeout(espera); removeEventListener('online', on); removeEventListener('offline', off); };
  }, []);
  useEffect(() => { document.body.classList.toggle('sem-internet', !online); }, [online]);
  if (online || fechado) return null;
  // Figma 52:2918: o aviso entra no lugar da busca e a folha mostra o que está salvo no celular.
  const cache = ler<{salvoEm?: number} | null>(CHAVES.ruCache, null);
  const salvoEm = cache?.salvoEm ? new Date(cache.salvoEm) : null;
  const hojeSalvo = salvoEm && salvoEm.toDateString() === new Date().toDateString();
  return (
    <>
      <div className="aviso-offline" role="status">
        <Milton tamanho={36} humor="erro" seguir={false} />
        <span><strong>Sem internet</strong><small>Mapa, rotas e respostas salvas continuam funcionando.</small></span>
        <button type="button" className="fechar-x" aria-label="Fechar aviso" onClick={() => setFechado(true)}>×</button>
      </div>
      <section className="salvo-celular" aria-label="Salvo no celular">
        <p className="t-legenda">Salvo no celular</p>
        {PROTOTIPO && <button type="button" className="salvo-item" onClick={() => abrirNoMapa('#rota=|uac')}><strong>{PROXIMA_AULA.nome} · {PROXIMA_AULA.hora}</strong><small>{PROXIMA_AULA.local} · rota salva</small></button>}
        {hojeSalvo && <button type="button" className="salvo-item" onClick={() => irPara('ru')}><strong>Cardápio de hoje</strong><small>Atualizado às {salvoEm!.getHours()}h{String(salvoEm!.getMinutes()).padStart(2, '0')}</small></button>}
        <button type="button" className="salvo-item" onClick={() => irPara('')}><strong>Mapa do campus</strong><small>Prédios, salas e rotas a pé</small></button>
      </section>
    </>
  );
}

export function Notificacoes() {
  const g = useGuia();
  const [agora, setAgora] = useState(() => new Date());
  useEffect(() => { const t = setInterval(() => setAgora(new Date()), 20000); return () => clearInterval(t); }, []);
  const hora = agora.toLocaleTimeString('pt-BR', {hour: 'numeric', minute: '2-digit'});
  const dia = agora.toLocaleDateString('pt-BR', {weekday: 'long', day: 'numeric', month: 'long'});
  return (
    <div className="tela-bloqueio" style={{backgroundImage: `url(${urlIcone('cena/noite')})`}}>
      <button type="button" className="redondo bloqueio-voltar" aria-label="Voltar" onClick={() => voltar('perfil')}><img src={urlIcone('acoes/voltar')} width={22} height={22} alt="" /></button>
      <div className="relogio"><strong>{hora}</strong><span>{dia}</span></div>
      <p className="t-legenda bloqueio-legenda">Assim chegam os avisos {g.do}</p>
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
