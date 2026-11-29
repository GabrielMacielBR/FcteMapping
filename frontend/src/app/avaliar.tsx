/* Enviar avaliação com a conta opcional (Fluxos 36:2): sem conta, pede o login Google só
   na hora de enviar; volta do Google e envia sozinho. Sem Supabase configurado (build sem
   VITE_SUPABASE_*), o protótipo segue sem enviar nada. */
import {useState} from 'react';
import {Botao, Folha, Milton} from '../ui/componentes.tsx';
import {contaDisponivel, enviarAvaliacao, entrarComGoogle, useConta, type NovaAvaliacao} from './conta.ts';
import {gravar, ler} from './armazem.ts';
import {irPara} from './navegacao.ts';

export const NOTA_DO_ROSTO = {ruim: 1, ok: 3, bom: 5} as const;
export const CHAVE_ULTIMA = 'fcte-ultima-avaliacao';

/** Avaliações guardadas no aparelho quando o site não tem as contas ligadas (Supabase). */
export const CHAVE_LOCAIS = 'fcte-avaliacoes-locais';
export interface AvaliacaoLocal extends NovaAvaliacao {criado_em: string}
export const avaliacoesLocais = () => ler<AvaliacaoLocal[]>(CHAVE_LOCAIS, []);

/** `depois`: tela que abre ao terminar (null: fica onde está e chama `aoConcluir`). */
export function useEnviarAvaliacao(depois: string | null = 'local/obrigado', aoConcluir?: (resultado: string) => void) {
  const {usuario} = useConta();
  const [pedirLogin, setPedirLogin] = useState<NovaAvaliacao | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState('');

  const concluir = (resultado: string, a: NovaAvaliacao) => {
    gravar(CHAVE_ULTIMA, {resultado, alvo_tipo: a.alvo_tipo, alvo_id: a.alvo_id});
    gravar('fcte-ultimo-pedido', new Date().toDateString());
    dispatchEvent(new CustomEvent('milton-humor', {detail: 'feliz'}));
    aoConcluir?.(resultado);
    if (depois) irPara(depois, {substituir: true});
  };
  const enviar = async (a: NovaAvaliacao) => {
    setErro('');
    if (!contaDisponivel) {
      // Sem contas neste site: guarda no aparelho (aparece em Suas contribuições).
      const locais = avaliacoesLocais();
      const hoje = new Date().toDateString();
      if (locais.some((x) => x.alvo_tipo === a.alvo_tipo && x.alvo_id === a.alvo_id && new Date(x.criado_em).toDateString() === hoje)) { concluir('repetida', a); return; }
      gravar(CHAVE_LOCAIS, [{...a, criado_em: new Date().toISOString()}, ...locais].slice(0, 200));
      concluir('local', a);
      return;
    }
    if (!usuario) { setPedirLogin(a); return; }
    setEnviando(true);
    try { concluir(await enviarAvaliacao(a), a); }
    catch { setErro('Não consegui enviar agora. Tenta de novo em instantes.'); }
    finally { setEnviando(false); }
  };
  const folhaLogin = (
    <EntrarGoogle aberta={pedirLogin !== null} aoFechar={() => setPedirLogin(null)}
      aoEntrar={() => { if (pedirLogin) void entrarComGoogle({tipo: 'avaliacao', avaliacao: pedirLogin, depois: depois || 'local/obrigado'}).catch(() => setErro('Não consegui abrir o login do Google.')); }} />
  );
  return {enviar, enviando, erro, folhaLogin};
}

export function EntrarGoogle({aberta, aoFechar, aoEntrar}: {aberta: boolean; aoFechar: () => void; aoEntrar: () => void}) {
  const [aceito, setAceito] = useState(true);
  return (
    <Folha aberta={aberta} aoFechar={aoFechar} rotulo="Só falta entrar">
      <div className="folha-centro">
        <Milton tamanho={48} humor="feliz" />
        <h2 className="t-h1">Só falta entrar</h2>
        <p className="t-pequeno centro">Pra avaliar e publicar, entre com sua conta Google. Seu e-mail não aparece pra ninguém.</p>
      </div>
      <button type="button" className="botao-google" disabled={!aceito} onClick={aoEntrar}>
        <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="#4285F4" d="M21.6 12.2c0-.7-.1-1.4-.2-2H12v3.8h5.4a4.6 4.6 0 0 1-2 3v2.5h3.2c1.9-1.7 3-4.3 3-7.3z"/><path fill="#34A853" d="M12 22c2.7 0 5-.9 6.6-2.4l-3.2-2.5c-.9.6-2 1-3.4 1-2.6 0-4.8-1.8-5.6-4.1H3.1v2.6A10 10 0 0 0 12 22z"/><path fill="#FBBC05" d="M6.4 14c-.2-.6-.3-1.3-.3-2s.1-1.4.3-2V7.4H3.1a10 10 0 0 0 0 9.2z"/><path fill="#EA4335" d="M12 6c1.5 0 2.8.5 3.8 1.5l2.8-2.8A10 10 0 0 0 3.1 7.4L6.4 10C7.2 7.7 9.4 6 12 6z"/></svg>
        Entrar com Google
      </button>
      <label className="aceite"><input type="checkbox" checked={aceito} onChange={(e) => setAceito(e.target.checked)} /> Li e aceito os termos de uso e privacidade</label>
      <Botao tipo="texto" onClick={aoFechar}>Agora não</Botao>
    </Folha>
  );
}
