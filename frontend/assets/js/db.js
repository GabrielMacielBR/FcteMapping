/* Fila local: as coletas vivem aqui até o servidor confirmar o salvamento.
   A foto fica como Blob no IndexedDB, que sobrevive a fechar o app e ficar sem bateria. */
const NAME = 'coleta-fcte';
const VERSION = 1;
let connection = null;

function open() {
  if (connection) return connection;
  connection = new Promise((resolve, reject) => {
    const request = indexedDB.open(NAME, VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains('queue')) {
        const queue = db.createObjectStore('queue', {keyPath: 'client_id'});
        queue.createIndex('state', 'state');
        queue.createIndex('createdAt', 'createdAt');
      }
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv', {keyPath: 'key'});
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => { request.result.close(); connection = null; };
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
    request.onblocked = () => reject(new Error('Outra aba está atualizando o banco local. Feche as demais abas.'));
  }).catch((error) => { connection = null; throw error; });
  return connection;
}

async function run(store, mode, action) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, mode);
    const result = action(transaction.objectStore(store));
    transaction.oncomplete = () => resolve(result instanceof IDBRequest ? result.result : result);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error || new Error('Transação cancelada.'));
  });
}

export const STATES = {pending: 'pending', sending: 'sending', failed: 'failed', done: 'done'};

export async function available() {
  try { await open(); return true; } catch { return false; }
}

export function enqueue(item) {
  return run('queue', 'readwrite', (store) => store.put(item));
}

export function put(item) {
  return run('queue', 'readwrite', (store) => store.put(item));
}

export function get(clientId) {
  return run('queue', 'readonly', (store) => store.get(clientId));
}

export function remove(clientId) {
  return run('queue', 'readwrite', (store) => store.delete(clientId));
}

export function all() {
  return run('queue', 'readonly', (store) => store.index('createdAt').getAll());
}

export async function counts() {
  const items = await all();
  const tally = {pending: 0, sending: 0, failed: 0, done: 0, total: items.length};
  for (const item of items) tally[item.state] = (tally[item.state] || 0) + 1;
  tally.waiting = tally.pending + tally.sending + tally.failed;
  return tally;
}

export async function clearDone() {
  const items = await all();
  await Promise.all(items.filter((item) => item.state === STATES.done).map((item) => remove(item.client_id)));
  return items.filter((item) => item.state === STATES.done).length;
}

export async function setting(key, value) {
  if (value === undefined) {
    const row = await run('kv', 'readonly', (store) => store.get(key));
    return row ? row.value : undefined;
  }
  await run('kv', 'readwrite', (store) => store.put({key, value}));
  return value;
}

/* ---------- espaço no aparelho ---------- */

/* Pede ao navegador para não apagar a fila sozinho quando faltar espaço. */
export async function persist() {
  try { return await navigator.storage?.persist?.() ?? false; } catch { return false; }
}

/* {usage, quota, free, ratio, persisted} em bytes, ou null sem suporte. */
export async function storage() {
  try {
    const estimate = await navigator.storage?.estimate?.();
    if (!estimate?.quota) return null;
    const persisted = await navigator.storage.persisted?.().catch(() => false);
    return {usage: estimate.usage || 0, quota: estimate.quota, free: estimate.quota - (estimate.usage || 0),
            ratio: (estimate.usage || 0) / estimate.quota, persisted: Boolean(persisted)};
  } catch { return null; }
}

/* ---------- cópia de segurança da fila ---------- */

function toDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function fromDataUrl(url) {
  const response = await fetch(url);
  return response.blob();
}

/* Arquivo JSON com as coletas ainda não enviadas, fotos incluídas. */
export async function exportQueue() {
  const items = (await all()).filter((item) => item.state !== STATES.done && item.photo);
  const packed = [];
  for (const item of items) {
    packed.push({...item, state: STATES.pending, permanent: false, nextAttempt: 0,
                 photo: await toDataUrl(item.photo),
                 extraPhotos: await Promise.all((item.extraPhotos || []).map(toDataUrl))});
  }
  const body = JSON.stringify({format: 'coleta-fcte-fila', version: 1, exported_at: new Date().toISOString(), items: packed});
  return {blob: new Blob([body], {type: 'application/json'}), count: packed.length};
}

/* Junta um arquivo exportado à fila. Coleta que já existe aqui não é duplicada. */
export async function importQueue(file) {
  const data = JSON.parse(await file.text());
  if (data?.format !== 'coleta-fcte-fila' || !Array.isArray(data.items)) throw new Error('Arquivo não é uma cópia da fila da Coleta FCTE.');
  let added = 0, skipped = 0;
  for (const item of data.items) {
    if (!item?.client_id || !item.record || typeof item.photo !== 'string' || !item.photo.startsWith('data:image/')) { skipped++; continue; }
    if (await get(item.client_id)) { skipped++; continue; }
    await put({...item, photo: await fromDataUrl(item.photo),
               extraPhotos: await Promise.all((item.extraPhotos || []).filter((u) => typeof u === 'string' && u.startsWith('data:image/')).map(fromDataUrl)),
               state: STATES.pending, attempts: 0, lastError: ''});
    added++;
  }
  return {added, skipped};
}
