/* Envio da fila: uma coleta por requisição, na ordem, sem duplicar.
   O client_id vai junto; reenviar a mesma coleta devolve o registro já salvo. */
import * as db from './db.js';

const listeners = new Set();
let flushing = false;
let lastReport = {state: 'idle', sent: 0, failed: 0, remaining: 0, message: ''};

export function onChange(listener) {
  listeners.add(listener);
  listener(lastReport);
  return () => listeners.delete(listener);
}

async function announce(patch) {
  lastReport = {...lastReport, ...patch, counts: await db.counts()};
  for (const listener of listeners) listener(lastReport);
}

export function report() {
  return lastReport;
}

function backoff(attempts) {
  return Math.min(15000 * 2 ** Math.max(0, attempts - 1), 10 * 60 * 1000);
}

function ready(item, force) {
  if (item.state === db.STATES.done) return false;
  if (item.permanent) return false;  // erro de validação: só sai com correção manual
  if (item.state === db.STATES.sending && Date.now() - (item.startedAt || 0) < 120000) return false;
  return force || !item.nextAttempt || item.nextAttempt <= Date.now();
}

async function send(item) {
  const body = new FormData();
  body.append('image', item.photo, item.photoName || 'coleta.jpg');
  body.append('data', JSON.stringify(item.record));
  body.append('analyze', item.analyzeOnSync ? 'true' : 'false');
  const response = await fetch('/api/records', {method: 'POST', body, credentials: 'same-origin'});
  let data = null;
  try { data = await response.json(); } catch { data = null; }
  return {response, data};
}

export async function flush({force = false} = {}) {
  if (flushing) return lastReport;
  if (!force && !navigator.onLine) {
    await announce({state: 'offline', message: 'Sem conexão. A fila continua guardada no celular.'});
    return lastReport;
  }
  flushing = true;
  let sent = 0, failed = 0;
  try {
    const items = (await db.all()).filter((item) => ready(item, force));
    if (!items.length) {
      await announce({state: 'idle', sent: 0, failed: 0, message: ''});
      return lastReport;
    }
    await announce({state: 'sending', sent: 0, failed: 0, remaining: items.length,
                    message: `Enviando ${items.length} coleta(s)…`});
    for (const [index, item] of items.entries()) {
      await db.put({...item, state: db.STATES.sending, startedAt: Date.now(), lastError: ''});
      await announce({state: 'sending', remaining: items.length - index,
                      message: `Enviando ${index + 1} de ${items.length}: ${item.record.name}`});
      try {
        const {response, data} = await send(item);
        if (response.ok) {
          sent++;
          // A foto sai do celular assim que o servidor confirma: libera espaço e reduz risco.
          await db.put({...item, photo: undefined, state: db.STATES.done, savedId: data?.id || null,
                        duplicate: Boolean(data?.duplicate), privacy: data?.privacy || null,
                        analysisError: data?.analysis_error || '', sentAt: new Date().toISOString(),
                        lastError: ''});
        } else if (response.status === 401 || response.status === 403) {
          await db.put({...item, state: db.STATES.failed, attempts: (item.attempts || 0) + 1,
                        nextAttempt: Date.now() + 60000,
                        lastError: 'Sessão expirada ou acesso negado. Recarregue a página e entre novamente.'});
          failed++;
          await announce({state: 'blocked', sent, failed,
                          message: 'Acesso negado pelo servidor. Recarregue a página e entre de novo; a fila continua salva.'});
          return lastReport;
        } else if (response.status >= 400 && response.status < 500 && response.status !== 429) {
          failed++;
          await db.put({...item, state: db.STATES.failed, permanent: true,
                        attempts: (item.attempts || 0) + 1,
                        lastError: data?.detail || `O servidor recusou esta coleta (${response.status}). Corrija e reenvie.`});
        } else {
          failed++;
          const attempts = (item.attempts || 0) + 1;
          await db.put({...item, state: db.STATES.failed, attempts, nextAttempt: Date.now() + backoff(attempts),
                        lastError: data?.detail || `Servidor indisponível (${response.status}). Tentaremos de novo.`});
        }
      } catch (error) {
        failed++;
        const attempts = (item.attempts || 0) + 1;
        await db.put({...item, state: db.STATES.failed, attempts, nextAttempt: Date.now() + backoff(attempts),
                      lastError: 'Falha de conexão durante o envio. A coleta continua na fila.'});
      }
    }
    const counts = await db.counts();
    await announce({
      state: counts.waiting ? 'partial' : 'done', sent, failed, remaining: counts.waiting,
      message: counts.waiting
        ? `${sent} enviada(s), ${counts.waiting} ainda na fila.`
        : `${sent} coleta(s) enviada(s) e salva(s) no servidor.`,
    });
  } finally {
    flushing = false;
  }
  return lastReport;
}

export async function retry(clientId) {
  const item = await db.get(clientId);
  if (!item || item.state === db.STATES.done) return;
  await db.put({...item, state: db.STATES.pending, permanent: false, nextAttempt: 0, lastError: ''});
  return flush({force: true});
}

export async function registerBackgroundSync() {
  try {
    const registration = await navigator.serviceWorker?.ready;
    await registration?.sync?.register('coleta-flush');
  } catch { /* sem Background Sync: o envio acontece quando o app estiver aberto */ }
}

export function start() {
  window.addEventListener('online', () => { flush(); });
  window.addEventListener('offline', () => announce({state: 'offline', message: 'Sem conexão. A fila continua guardada no celular.'}));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) flush(); });
  navigator.serviceWorker?.addEventListener('message', (event) => {
    if (event.data?.type === 'flush-queue') flush();
  });
  setInterval(() => { if (navigator.onLine) flush(); }, 60000);
  flush();
}
