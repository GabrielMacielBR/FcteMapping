/* Login do app: manda usuário e senha para /api/login (cookie de sessão) e volta para a
   página pedida (?volta=/coleta). Já com sessão, segue direto. */
import {$} from '../shared/dom.ts';

const parametros = new URLSearchParams(location.search);
const volta = (() => {
  const v = parametros.get('volta') || '/coleta';
  return v.startsWith('/') && !v.startsWith('//') ? v : '/coleta';
})();

function seguir(destino: string): void {
  document.body.classList.add('saindo');
  setTimeout(() => location.replace(destino), matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 320);
}

async function conferirSessao() {
  try {
    const r = await fetch('/api/sessao', {credentials: 'same-origin'});
    const s = await r.json();
    if (s.usuario || !s.login_exigido) seguir(volta);
  } catch { /* offline: fica no formulário */ }
}

function erro(texto: string): void {
  $('erro').textContent = texto;
  $('erro').hidden = false;
  const c = $('form');
  c.classList.remove('tremendo');
  void c.offsetWidth;
  c.classList.add('tremendo');
}

$('ver-senha').addEventListener('click', () => {
  const ver = $('senha').type === 'password';
  $('senha').type = ver ? 'text' : 'password';
  $('ver-senha').setAttribute('aria-pressed', String(ver));
  $('ver-senha').setAttribute('aria-label', ver ? 'Esconder senha' : 'Mostrar senha');
});

$('form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const usuario = $('usuario').value.trim(), senha = $('senha').value;
  if (!usuario || !senha) { erro('Preencha usuário e senha.'); (usuario ? $('senha') : $('usuario')).focus(); return; }
  $('erro').hidden = true;
  $('botao').classList.add('carregando');
  $('botao').disabled = true;
  try {
    const r = await fetch('/api/login', {method: 'POST', credentials: 'same-origin', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({usuario, senha, volta})});
    const dados = await r.json().catch(() => ({}));
    if (r.ok) { seguir(dados.volta || volta); return; }
    erro(r.status === 429 ? 'Muitas tentativas. Espere um minuto e tente de novo.' : (dados.detail && typeof dados.detail === 'string' ? dados.detail : 'Usuário ou senha incorretos.'));
    $('senha').select();
  } catch {
    erro('Sem conexão com o servidor. Confira a internet e tente de novo.');
  } finally {
    $('botao').classList.remove('carregando');
    $('botao').disabled = false;
  }
});

conferirSessao();
$('usuario').focus({preventScroll: true});
