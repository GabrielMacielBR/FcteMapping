/* Fila local: as coletas vivem aqui até o servidor confirmar o salvamento.
   A foto fica como Blob no IndexedDB, que sobrevive a fechar o app e ficar sem bateria. */
/* Uma coleta na fila. `record` é o JSON que vai para /api/records. */
export interface QueueItem {
  client_id: string;
  state: State;
  createdAt: string;
  record: Record<string, any>;
  photo?: Blob;
  photoName?: string;
  extraPhotos?: Blob[];
  photoKeys?: string[];
  analyzeOnSync?: boolean;
  maxPerRequest?: number;
  attempts?: number;
  nextAttempt?: number;
  startedAt?: number;
  permanent?: boolean;
  lastError?: string;
  savedId?: string | null;
  extrasSent?: number;
  duplicate?: boolean;
  privacy?: unknown;
  analysisError?: string;
  sentAt?: string;
  sentBy?: string;
  serverChecked?: string;
  serverMissing?: string;
}

export interface Counts {pending: number; sending: number; failed: number; done: number; total: number; waiting: number}

const NAME = 'coleta-fcte';
const VERSION = 1;
let connection: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  if (connection) return connection;
  connection = new Promise<IDBDatabase>((resolve, reject) => {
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
      request.result.onclose = () => { connection = null; };
      resolve(request.result);
    };
    request.onerror = () => reject(request.error || new Error('Não foi possível abrir o armazenamento local.'));
    request.onblocked = () => reject(new Error('Outra aba está atualizando o banco local. Feche as demais abas.'));
  }).catch((error) => { connection = null; throw error; });
  return connection;
}

async function run<T>(store: string, mode: IDBTransactionMode, action: (s: IDBObjectStore) => IDBRequest<T> | T): Promise<T> {
  const db = await open();
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction(store, mode);
    let requestError: DOMException | null = null;
    // O erro da requisição propaga até a transação antes de transaction.error existir.
    // Esperar onabort preserva a causa original e evita rejeitar com null.
    transaction.onerror = (event) => {
      const target = event.target;
      if (target instanceof IDBRequest) requestError = target.error;
    };
    transaction.onabort = () => reject(transaction.error || requestError || new Error('Transação cancelada no armazenamento local.'));
    let result: IDBRequest<T> | T;
    try { result = action(transaction.objectStore(store)); }
    catch (error) { transaction.abort(); reject(error); return; }
    transaction.oncomplete = () => resolve(result instanceof IDBRequest ? result.result : result);
  });
}

export const STATES = {pending: 'pending', sending: 'sending', failed: 'failed', done: 'done'} as const;
export type State = typeof STATES[keyof typeof STATES];

export async function available() {
  try { await open(); return true; } catch { return false; }
}

export async function enqueue(item: QueueItem): Promise<IDBValidKey> {
  // File do Android pode depender de um provedor temporário da câmera/galeria.
  // Copiar os bytes antes de abrir a transação produz um Blob independente.
  // Uma foto por vez, sem base64, sem decodificar pixels e sem mudar o conteúdo.
  const copy = async (photo: Blob) => new Blob([await photo.arrayBuffer()], {type: photo.type});
  const photo = item.photo ? await copy(item.photo) : undefined;
  const extraPhotos: Blob[] = [];
  for (const extra of item.extraPhotos || []) extraPhotos.push(await copy(extra));
  return put({...item, photo, extraPhotos});
}

export function storageError(error: unknown): string {
  const name = error && typeof error === 'object' && 'name' in error ? String(error.name) : '';
  if (name === 'QuotaExceededError') return 'O armazenamento reservado ao site está cheio (QuotaExceededError). Envie a fila ou exporte uma cópia antes de liberar espaço.';
  if (name === 'NotReadableError' || name === 'NotFoundError') return `O navegador perdeu o acesso à foto (${name}). Escolha a foto novamente na galeria; os dados do formulário foram mantidos.`;
  if (name === 'InvalidStateError' || name === 'UnknownError' || name === 'AbortError') {
    return `O navegador não concluiu a gravação local (${name}). A coleta ainda não foi confirmada; tente salvar novamente. Se persistir, feche outras abas e reabra o app sem apagar os dados do site.`;
  }
  if (name === 'DataCloneError') return 'O navegador não conseguiu gravar a foto ou os dados no armazenamento local (DataCloneError). Escolha a foto novamente e tente salvar.';
  return error instanceof Error ? `${name || 'Erro'}: ${error.message}` : 'Falha no armazenamento local sem detalhes fornecidos pelo navegador. Tente salvar novamente sem apagar os dados do site.';
}

export function put(item: QueueItem): Promise<IDBValidKey> {
  return run('queue', 'readwrite', (store) => store.put(item));
}

export function get(clientId: string): Promise<QueueItem | undefined> {
  return run('queue', 'readonly', (store) => store.get(clientId));
}

export function remove(clientId: string): Promise<undefined> {
  return run('queue', 'readwrite', (store) => store.delete(clientId));
}

export function all(): Promise<QueueItem[]> {
  return run('queue', 'readonly', (store) => store.index('createdAt').getAll());
}

/* Percorre a fila por chave; só a coleta em envio precisa trazer os Blobs. */
export async function ids(waitingOnly = false): Promise<string[]> {
  const requests = await run('queue', 'readonly', (store) => ({
    ordered: store.index('createdAt').getAllKeys(),
    waiting: waitingOnly ? [STATES.pending, STATES.sending, STATES.failed]
      .map((state) => store.index('state').getAllKeys(state)) : [],
  }));
  if (!waitingOnly) return requests.ordered.result.map(String);
  const waiting = new Set(requests.waiting.flatMap((request) => request.result));
  return requests.ordered.result.filter((id) => waiting.has(id)).map(String);
}

export async function counts(): Promise<Counts> {
  const requests = await run('queue', 'readonly', (store) => Object.fromEntries(
    Object.values(STATES).map((state) => [state, store.index('state').count(state)]),
  ) as Record<State, IDBRequest<number>>);
  const tally: Counts = {pending: 0, sending: 0, failed: 0, done: 0, total: 0, waiting: 0};
  for (const state of Object.values(STATES)) tally[state] = requests[state].result;
  tally.waiting = tally.pending + tally.sending + tally.failed;
  tally.total = tally.waiting + tally.done;
  return tally;
}

export async function clearDone() {
  const items = await all();
  await Promise.all(items.filter((item) => item.state === STATES.done).map((item) => remove(item.client_id)));
  return items.filter((item) => item.state === STATES.done).length;
}

export async function setting(key: string, value?: any): Promise<any> {
  if (value === undefined) {
    const row = await run<{value: unknown} | undefined>('kv', 'readonly', (store) => store.get(key));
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

function toDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function fromDataUrl(url: string): Promise<Blob> {
  const response = await fetch(url);
  return response.blob();
}

/* Arquivo JSON com as coletas ainda não enviadas, fotos incluídas. */
export async function exportQueue() {
  const items = (await all()).filter((item) => item.state !== STATES.done && item.photo);
  const packed: Record<string, unknown>[] = [];
  for (const item of items) {
    packed.push({...item, state: STATES.pending, permanent: false, nextAttempt: 0,
                 photo: await toDataUrl(item.photo!),
                 extraPhotos: await Promise.all((item.extraPhotos || []).map(toDataUrl))});
  }
  const body = JSON.stringify({format: 'coleta-fcte-fila', version: 1, exported_at: new Date().toISOString(), items: packed});
  return {blob: new Blob([body], {type: 'application/json'}), count: packed.length};
}

/* Junta um arquivo exportado à fila. Coleta que já existe aqui não é duplicada. */
export async function importQueue(file: File): Promise<{added: number; skipped: number}> {
  const data = JSON.parse(await file.text());
  if (data?.format !== 'coleta-fcte-fila' || !Array.isArray(data.items)) throw new Error('Arquivo não é uma cópia da fila da Coleta FCTE.');
  let added = 0, skipped = 0;
  for (const item of data.items) {
    if (!item?.client_id || !item.record || typeof item.photo !== 'string' || !item.photo.startsWith('data:image/')) { skipped++; continue; }
    if (await get(item.client_id)) { skipped++; continue; }
    await put({...item, photo: await fromDataUrl(item.photo),
               extraPhotos: await Promise.all((item.extraPhotos || []).filter((u: unknown): u is string => typeof u === 'string' && u.startsWith('data:image/')).map(fromDataUrl)),
               state: STATES.pending, attempts: 0, lastError: ''});
    added++;
  }
  return {added, skipped};
}
