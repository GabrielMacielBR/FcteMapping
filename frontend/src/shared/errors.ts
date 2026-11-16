/* Erros que acontecem no celular chegam ao servidor (CNF-05).
   No máximo 10 por sessão e sem repetir a mesma mensagem. */
interface Detalhes {message: string; source: string; line?: number | null; column?: number | null; stack?: string}

const seen = new Set<string>();
let sent = 0;

function report(details: Detalhes): void {
  const key = `${details.message}|${details.source}|${details.line}`;
  if (sent >= 10 || seen.has(key)) return;
  seen.add(key);
  sent++;
  const body = JSON.stringify({
    ...details,
    page: location.pathname,
    user_agent: navigator.userAgent.slice(0, 300),
    app_version: document.documentElement.dataset.version || '',
  });
  try {
    if (navigator.sendBeacon?.('/api/client-errors', new Blob([body], {type: 'application/json'}))) return;
  } catch { /* cai para fetch */ }
  fetch('/api/client-errors', {method: 'POST', headers: {'Content-Type': 'application/json'}, body, credentials: 'same-origin', keepalive: true}).catch(() => {});
}

export function start(): void {
  window.addEventListener('error', (event) => {
    report({message: String(event.message || 'Erro').slice(0, 1000), source: String(event.filename || '').slice(0, 300),
            line: event.lineno || null, column: event.colno || null, stack: String(event.error?.stack || '').slice(0, 4000)});
  });
  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    report({message: String(reason?.message || reason || 'Promessa rejeitada').slice(0, 1000), source: 'promise',
            stack: String(reason?.stack || '').slice(0, 4000)});
  });
}

export {report};
