/* Envio da fila: uma coleta por requisição, na ordem, sem duplicar.
   O client_id vai junto; reenviar a mesma coleta devolve o registro já salvo.
   A página e o service worker enviam com a mesma trava, nunca ao mesmo tempo. */
import * as db from './db.ts';
import type {Counts, QueueItem} from './db.ts';

export interface SyncReport {
  state: string;
  sent: number;
  failed: number;
  remaining: number;
  message: string;
  counts?: Counts;
}
type Listener = (r: SyncReport) => void;
// Resposta "de mentira" quando a coleta já está no servidor e só faltam as fotos extras.
type Resp = Pick<Response, 'ok' | 'status' | 'headers'>;
type Json = any;

// APIs de sincronização em segundo plano (Chrome); fora do lib.dom padrão.
type RegistroComSync = ServiceWorkerRegistration & {
  sync?: {register(tag: string): Promise<void>};
  periodicSync?: {register(tag: string, opcoes: {minInterval: number}): Promise<void>};
};

// O 422 da validação vem como lista ([{msg, loc}]); o resto como texto. Na fila sempre texto.
function motivo(data: Json): string {
  const detail = data?.detail;
  if (Array.isArray(detail)) return detail.map((item: Json) => item?.msg).filter(Boolean).join(' ') || '';
  return typeof detail === 'string' ? detail : '';
}

const listeners = new Set<Listener>();
let flushing = false;
let lastReport: SyncReport = {state: 'idle', sent: 0, failed: 0, remaining: 0, message: ''};
// O Render Free hiberna: o primeiro pedido pode levar quase um minuto.
const SLOW_MS = 6000;
const TIMEOUT_MS = 100000;

export function onChange(listener: Listener): () => boolean {
  listeners.add(listener);
  listener(lastReport);
  return () => listeners.delete(listener);
}

async function announce(patch: Partial<SyncReport>): Promise<void> {
  lastReport = {...lastReport, ...patch, counts: await db.counts()};
  for (const listener of listeners) listener(lastReport);
}

export function report(): SyncReport {
  return lastReport;
}

function backoff(attempts: number): number {
  return Math.min(15000 * 2 ** Math.max(0, attempts - 1), 10 * 60 * 1000);
}

function ready(item: QueueItem, force: boolean): boolean {
  if (item.state === db.STATES.done) return false;
  if (item.permanent) return false;  // erro de validação: só sai com correção manual
  if (item.state === db.STATES.sending && Date.now() - (item.startedAt || 0) < 120000) return false;
  return force || !item.nextAttempt || item.nextAttempt <= Date.now();
}

/* Quantas fotos extras vão junto com a coleta; as demais seguem uma a uma depois. */
export function extrasNoEnvio(item: QueueItem): number {
  return Math.max(0, (item.maxPerRequest ?? 4) - 1);
}

async function send(item: QueueItem, informar = announce): Promise<{response: Resp; data: Json}> {
  const body = new FormData();
  body.append('image', item.photo!, item.photoName || 'coleta.jpg');
  for (const [index, extra] of (item.extraPhotos || []).slice(0, extrasNoEnvio(item)).entries()) {
    body.append('extra_images', extra, `extra-${index + 1}.jpg`);
  }
  body.append('data', JSON.stringify(item.record));
  body.append('analyze', item.analyzeOnSync ? 'true' : 'false');
  const slow = setTimeout(() => {
    void informar({state: 'waking', message: 'O servidor está demorando para responder. Aguarde e mantenha esta tela aberta.'});
  }, SLOW_MS);
  try {
    const response = await fetch('/api/records', {method: 'POST', body, credentials: 'same-origin', signal: AbortSignal.timeout(TIMEOUT_MS)});
    let data = null;
    try { data = await response.json(); } catch { data = null; }
    return {response, data};
  } finally {
    clearTimeout(slow);
  }
}

/* Fotos que não couberam no envio da coleta: uma por requisição, guardando o progresso.
   Devolve null quando todas chegaram, ou {response, data} da que falhou. */
async function sendRest(item: QueueItem, atualizar: (item: QueueItem) => Promise<unknown> = db.put,
                        informar = announce): Promise<{response: Resp | null; data: Json; item: QueueItem}> {
  const extras = item.extraPhotos || [];
  let current = item;
  while ((current.extrasSent || 0) < extras.length) {
    const index = current.extrasSent || 0;
    await informar({state: 'sending', message: `Enviando foto ${index + 2} de ${extras.length + 1}: ${item.record.name}`});
    const body = new FormData();
    body.append('image', extras[index], `extra-${index + 1}.jpg`);
    body.append('key', current.photoKeys?.[index] || `${item.client_id}-${index}`);
    const response = await fetch(`/api/records/${current.savedId}/photos`, {method: 'POST', body, credentials: 'same-origin',
      signal: AbortSignal.timeout(TIMEOUT_MS)});
    let data = null;
    try { data = await response.json(); } catch { data = null; }
    if (!response.ok) return {response, data, item: current};
    current = {...current, extrasSent: index + 1};
    await atualizar(current);
  }
  return {response: null, data: null, item: current};
}

/* Alternativa online quando o celular recusa a fila local. Não consulta nem grava
   IndexedDB. O chamador mantém item em memória entre tentativas: IDs e progresso
   das fotos extras são os mesmos, inclusive após resposta perdida. */
export async function sendDirect(item: QueueItem, progresso: (texto: string) => void): Promise<void> {
  if (!navigator.onLine) throw new Error('Sem conexão para enviar diretamente.');
  const informar = async (patch: Partial<SyncReport>) => { if (patch.message) progresso(patch.message); };
  if (!item.savedId) {
    const {response, data} = await send(item, informar);
    if (!response.ok) throw new Error(motivo(data) || `O servidor recusou o envio (${response.status}).`);
    if (typeof data?.id !== 'string' || !data.id) throw new Error('O servidor não confirmou o identificador da coleta.');
    Object.assign(item, {savedId: data.id, duplicate: Boolean(data.duplicate), privacy: data.privacy || null,
      analysisError: data.analysis_error || '', extrasSent: Math.min(extrasNoEnvio(item), (item.extraPhotos || []).length)});
  }
  const rest = await sendRest(item, async (next) => { Object.assign(item, next); }, informar);
  if (rest.response) throw new Error(motivo(rest.data) || `O servidor recusou uma foto adicional (${rest.response.status}).`);
  item.state = db.STATES.done;
}

/* Roda com a trava: se outra aba ou o service worker já está enviando, não faz nada. */
async function withLock(task: () => Promise<void>): Promise<void | null> {
  if (!navigator.locks) return task();
  return navigator.locks.request('coleta-flush', {ifAvailable: true}, (lock) => (lock ? task() : null));
}

export async function flush({force = false} = {}): Promise<SyncReport> {
  if (flushing) return lastReport;
  if (!force && !navigator.onLine) {
    await announce({state: 'offline', message: 'Sem conexão. A fila continua guardada no celular.'});
    return lastReport;
  }
  flushing = true;
  try {
    await withLock(() => run(force));
  } finally {
    flushing = false;
  }
  return lastReport;
}

async function run(force: boolean): Promise<void> {
  let sent = 0, failed = 0;
  const ids = await db.ids(true);
  if (!ids.length) {
    await announce({state: 'idle', sent: 0, failed: 0, message: ''});
    return;
  }
  await announce({state: 'sending', sent: 0, failed: 0, remaining: ids.length, message: `Conferindo ${ids.length} coleta(s) na fila…`});
  for (const [index, id] of ids.entries()) {
    const original = await db.get(id);
    if (!original || !ready(original, force)) continue;
    let item = original;
    await db.put({...item, state: db.STATES.sending, startedAt: Date.now(), lastError: ''});
    await announce({state: 'sending', remaining: ids.length - index,
                    message: `Enviando ${index + 1} de ${ids.length}: ${item.record.name}`});
    try {
      let {response, data}: {response: Resp; data: Json} = item.savedId
        ? {response: {ok: true, status: 200, headers: new Headers()}, data: {id: item.savedId}} : await send(item);
      if (response.ok && !item.savedId) {
        // A coleta chegou: daqui em diante só faltam as fotos extras (se houver).
        item = {...item, savedId: data?.id || null, duplicate: Boolean(data?.duplicate), privacy: data?.privacy || null,
                analysisError: data?.analysis_error || '',
                extrasSent: Math.min(extrasNoEnvio(item), (item.extraPhotos || []).length)};
        await db.put({...item, state: db.STATES.sending});
      }
      if (response.ok && item.savedId) {
        const rest = await sendRest(item);
        item = rest.item;
        if (rest.response) ({response, data} = rest as {response: Resp; data: Json});
      }
      if (response.ok) {
        sent++;
        // As fotos saem do celular assim que o servidor confirma: libera espaço e reduz risco.
        await db.put({...item, photo: undefined, extraPhotos: undefined, state: db.STATES.done,
                      sentAt: new Date().toISOString(), lastError: ''});
        await db.setting('lastSync', new Date().toISOString());
      } else if (response.status === 401 || response.status === 403) {
        failed++;
        await db.put({...item, state: db.STATES.failed, attempts: (item.attempts || 0) + 1, nextAttempt: Date.now() + 60000,
                      lastError: motivo(data) || 'O servidor recusou o envio. Confira a configuração do serviço; a fila continua salva.'});
        await announce({state: 'blocked', sent, failed,
                        message: 'O servidor recusou o envio. A fila continua salva; tente novamente após conferir o serviço.'});
        return;
      } else if (response.status >= 400 && response.status < 500 && response.status !== 429 && response.status !== 408) {
        failed++;
        await db.put({...item, state: db.STATES.failed, permanent: true, attempts: (item.attempts || 0) + 1,
                      lastError: motivo(data) || `O servidor recusou esta coleta (${response.status}). Corrija e reenvie.`});
      } else {
        failed++;
        const attempts = (item.attempts || 0) + 1;
        const retryAfter = Number(response.headers.get('Retry-After')) * 1000;
        await db.put({...item, state: db.STATES.failed, attempts,
                      nextAttempt: Date.now() + (retryAfter > 0 ? retryAfter : backoff(attempts)),
                      lastError: motivo(data) || `Servidor indisponível (${response.status}). Tentaremos de novo.`});
        if (response.status === 429) break;  // limite de envios: espera em vez de insistir
      }
    } catch (error) {
      failed++;
      const attempts = (item.attempts || 0) + 1;
      const timedOut = (error as Error)?.name === 'TimeoutError';
      await db.put({...item, state: db.STATES.failed, attempts, nextAttempt: Date.now() + (timedOut ? 15000 : backoff(attempts)),
                    lastError: timedOut ? 'O servidor demorou demais (provavelmente acordando). Tentaremos de novo em instantes.'
                      : 'Falha de conexão durante o envio. A coleta continua na fila.'});
    }
  }
  const counts = await db.counts();
  await announce({
    state: counts.waiting ? 'partial' : 'done', sent, failed, remaining: counts.waiting,
    message: counts.waiting ? `${sent} enviada(s), ${counts.waiting} ainda na fila.` : `${sent} coleta(s) enviada(s) e salva(s) no servidor.`,
  });
}

export async function retry(clientId: string): Promise<SyncReport | undefined> {
  const item = await db.get(clientId);
  if (!item || item.state === db.STATES.done) return;
  await db.put({...item, state: db.STATES.pending, permanent: false, nextAttempt: 0, lastError: ''});
  return flush({force: true});
}

/* Pergunta ao servidor quais coletas da fila ele já tem (OFF-06). */
export async function checkServer() {
  const ids = await db.ids();
  if (!ids.length) return {checked: 0, confirmed: 0, recovered: 0, missing: 0};
  const response = await fetch('/api/records/status', {
    method: 'POST', headers: {'Content-Type': 'application/json'}, credentials: 'same-origin',
    body: JSON.stringify({client_ids: ids}), signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) throw new Error(`O servidor respondeu ${response.status}.`);
  const {found, checked_at: checkedAt} = await response.json();
  let confirmed = 0, recovered = 0, missing = 0;
  for (const id of ids) {
    const item = await db.get(id);
    if (!item) continue;
    const serverId = found[item.client_id];
    if (serverId && item.state !== db.STATES.done) {
      // Chegou ao servidor mas o celular não soube (envio interrompido): marca como enviada.
      recovered++;
      await db.put({...item, photo: undefined, extraPhotos: undefined, state: db.STATES.done, savedId: serverId,
                    sentAt: checkedAt, lastError: '', serverChecked: checkedAt});
    } else if (serverId) {
      confirmed++;
      await db.put({...item, serverChecked: checkedAt});
    } else if (item.state === db.STATES.done) {
      // Enviada, mas não está mais lá: apagada por alguém ou pelo prazo de guarda.
      missing++;
      await db.put({...item, serverMissing: checkedAt});
    }
  }
  await db.setting('lastCheck', checkedAt);
  return {checked: ids.length, confirmed, recovered, missing};
}

export async function registerBackgroundSync() {
  try {
    const registration = await navigator.serviceWorker?.ready as RegistroComSync | undefined;
    await registration?.sync?.register('coleta-flush');
  } catch { /* sem Background Sync: o envio acontece quando o app estiver aberto */ }
  try {
    // Chrome com o app instalado: tenta de tempos em tempos mesmo sem abrir.
    const registration = await navigator.serviceWorker?.ready as RegistroComSync | undefined;
    if (registration?.periodicSync) {
      const permission = await navigator.permissions?.query({name: 'periodic-background-sync' as PermissionName}).catch(() => null);
      if (!permission || permission.state === 'granted') await registration.periodicSync.register('coleta-flush', {minInterval: 15 * 60 * 1000});
    }
  } catch { /* opcional */ }
}

/* Acorda o servidor assim que o app abre, antes de alguém precisar dele. */
export function wake() {
  fetch('/ping', {cache: 'no-store'}).catch(() => {});
}

export function start() {
  window.addEventListener('online', () => { flush(); });
  window.addEventListener('offline', () => announce({state: 'offline', message: 'Sem conexão. A fila continua guardada no celular.'}));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) flush(); });
  navigator.serviceWorker?.addEventListener('message', (event) => {
    if (event.data?.type === 'flush-queue') flush();
    if (event.data?.type === 'queue-changed') announce({state: 'done', message: event.data.message || ''});
  });
  setInterval(() => { if (navigator.onLine) flush(); }, 60000);
  wake();
  flush();
}
