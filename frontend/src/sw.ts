/* Service worker do Campus FCTE: app utilizável sem rede.
   Fotos e coletas ficam no IndexedDB (coleta/db.ts). Quando o sistema acorda o
   service worker (Background Sync), ele mesmo envia a fila, sem precisar
   de aba aberta.

   A lista de arquivos do app (JS/CSS com hash, ícones, GeoJSON do campus) é injetada
   pelo build (vite-plugin-pwa, `self.__WB_MANIFEST`). O nome do cache muda sozinho a
   cada build que altera algum arquivo; APP_VERSION (backend) ainda separa os dados. */

/// <reference lib="webworker" />
export {};

interface Entrada {url: string; revision: string | null}
interface ExtendableMessageEvento extends ExtendableEvent {data: {type?: string; urls?: string[]}; source: Client | ServiceWorker | MessagePort | null}
interface SyncEvento extends ExtendableEvent {tag: string}

declare const self: ServiceWorkerGlobalScope & {__WB_MANIFEST: (string | Entrada)[]};

const MANIFESTO = self.__WB_MANIFEST;

// FNV-1a das revisões: muda quando qualquer arquivo do build muda.
function resumo(texto: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < texto.length; i++) { h ^= texto.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(36);
}

const VERSION = '__APP_VERSION__';
const BUILD = resumo(JSON.stringify(MANIFESTO));
const SHELL = `coleta-shell-${VERSION}-${BUILD}`;
const DATA = `coleta-dados-${VERSION}`;
const TILES = 'coleta-mosaicos';
const TILE_LIMIT = 1600;

// Páginas com HTML próprio (navegar para elas não abre a tela principal).
const PAGES = ['/coleta', '/planta', '/planta/editar'];

// Tudo que o app precisa para abrir sem rede nenhuma: as páginas e os arquivos do build.
const SHELL_FILES = ['/', ...PAGES,
  ...MANIFESTO.map((e) => `/${(typeof e === 'string' ? e : e.url).replace(/^\//, '')}`)];

// Respostas pequenas que valem guardar para o app abrir configurado offline.
const DATA_PATHS = ['/health', '/api/chat/estado', '/api/buildings', '/api/buildings/catalog', '/api/suggestions', '/api/form', '/api/consent'];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    // addAll falha por inteiro se um arquivo faltar (ex.: /coleta pede senha); aqui cada um é independente.
    await Promise.all(SHELL_FILES.map(async (file) => {
      try {
        const response = await fetch(file, {cache: 'reload', credentials: 'same-origin'});
        if (response.ok) await cache.put(file, response);
      } catch { /* sem rede na instalação: o fetch seguinte tenta de novo */ }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL, DATA, TILES]);
    await Promise.all((await caches.keys()).filter((key) => !keep.has(key)).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

async function trimTiles(): Promise<void> {
  const cache = await caches.open(TILES);
  const keys = await cache.keys();
  // Cache.keys devolve na ordem de inserção: remove os mais antigos primeiro.
  for (const request of keys.slice(0, Math.max(0, keys.length - TILE_LIMIT))) await cache.delete(request);
}

async function cacheTile(request: Request): Promise<Response> {
  const cache = await caches.open(TILES);
  const hit = await cache.match(request);
  if (hit) return hit;
  const response = await fetch(request);
  // Resposta opaca de outro domínio também serve para desenhar o mapa.
  if (response.ok || response.type === 'opaque') {
    await cache.put(request, response.clone());
    trimTiles();
  }
  return response;
}

async function shellFirst(request: Request): Promise<Response> {
  const cache = await caches.open(SHELL);
  const hit = await cache.match(request, {ignoreSearch: true});
  const fresh = fetch(request).then(async (response) => {
    if (response.ok) await cache.put(request, response.clone());
    return response;
  }).catch(() => null);
  return hit || (await fresh) || new Response('Offline', {status: 503});
}

async function dataFirst(request: Request): Promise<Response> {
  const cache = await caches.open(DATA);
  try {
    const response = await fetch(request);
    if (response.ok) await cache.put(request, response.clone());
    return response;
  } catch {
    const hit = await cache.match(request);
    if (hit) {
      // O app precisa saber que está vendo a última cópia conhecida, não o estado atual.
      const headers = new Headers(hit.headers);
      headers.set('X-Offline-Cache', 'true');
      return new Response(await hit.blob(), {status: hit.status, headers});
    }
    return new Response(JSON.stringify({detail: 'Sem conexão e sem cópia local.', offline: true}),
                        {status: 503, headers: {'Content-Type': 'application/json'}});
  }
}

self.addEventListener('fetch', (event) => {
  const {request} = event;
  if (request.method !== 'GET') return;  // envios da fila nunca passam por cache
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) {
    if (request.destination === 'image') event.respondWith(cacheTile(request).catch(() => Response.error()));
    return;
  }
  if (url.pathname.startsWith('/tiles/')) {
    event.respondWith(cacheTile(request).catch(() => Response.error()));
    return;
  }
  if (request.mode === 'navigate') {
    // Cada página tem a sua cópia; o resto cai no mapa do campus (tela inicial).
    // Link antigo da coleta (/?predio=..&sala=..): o servidor redireciona, mas com o app instalado
    // a resposta vem daqui, então a cópia certa é a da coleta (o app.ts lê a sala da própria URL).
    const legado = url.pathname === '/' && (url.searchParams.has('predio') || url.searchParams.has('sala'));
    const page = legado ? '/coleta' : PAGES.includes(url.pathname) ? url.pathname : '/';
    event.respondWith(shellFirst(new Request(page, {credentials: 'same-origin'})));
    return;
  }
  // Mapas internos e plantas de fundo: rede primeiro, última cópia quando offline.
  if (DATA_PATHS.includes(url.pathname) || url.pathname.startsWith('/api/plantas') || url.pathname === '/api/propostas') {
    event.respondWith(dataFirst(request));
    return;
  }
  if (url.pathname === '/sw.js' || url.pathname === '/ping' || url.pathname.startsWith('/api/')) return;
  event.respondWith(shellFirst(request));
});

type Origem = ExtendableMessageEvento['source'];

async function prefetchTiles(urls: string[], source: Origem): Promise<void> {
  const cache = await caches.open(TILES);
  let done = 0, saved = 0;
  for (const url of urls.slice(0, 400)) {
    try {
      if (!(await cache.match(url))) {
        const response = await fetch(url, {mode: 'no-cors'});
        if (response.ok || response.type === 'opaque') { await cache.put(url, response); saved++; }
        // Respeita o provedor de mosaicos: um de cada vez, com pausa.
        await new Promise((resolve) => setTimeout(resolve, 120));
      }
    } catch { /* um mosaico ausente não interrompe o restante */ }
    done++;
    if (done % 10 === 0) source?.postMessage({type: 'tiles-progress', done, total: Math.min(urls.length, 400)});
  }
  await trimTiles();
  source?.postMessage({type: 'tiles-done', done, saved, total: Math.min(urls.length, 400)});
}

self.addEventListener('message', (evento) => {
  const event = evento as unknown as ExtendableMessageEvento;
  const data = event.data || {};
  if (data.type === 'prefetch-tiles') event.waitUntil(prefetchTiles(data.urls || [], event.source));
  if (data.type === 'clear-tiles') event.waitUntil(caches.delete(TILES).then(() => event.source?.postMessage({type: 'tiles-cleared'})));
  if (data.type === 'tile-count') {
    event.waitUntil(caches.open(TILES).then((cache) => cache.keys())
      .then((keys) => event.source?.postMessage({type: 'tile-count', count: keys.length, limit: TILE_LIMIT})));
  }
});

/* ---------- envio da fila em segundo plano ---------- */

// Mesmo formato de coleta/db.ts (QueueItem); aqui só o que o envio usa.
interface ItemFila {
  client_id: string;
  state: string;
  record: unknown;
  photo?: Blob;
  photoName?: string;
  extraPhotos?: Blob[];
  analyzeOnSync?: boolean;
  maxPerRequest?: number;
  permanent?: boolean;
  startedAt?: number;
  nextAttempt?: number;
  savedId?: string | null;
}

function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('coleta-fcte', 1);
    request.onupgradeneeded = () => {
      // O app ainda não criou o banco: cria igual a db.ts.
      const db = request.result;
      if (!db.objectStoreNames.contains('queue')) {
        const queue = db.createObjectStore('queue', {keyPath: 'client_id'});
        queue.createIndex('state', 'state');
        queue.createIndex('createdAt', 'createdAt');
      }
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv', {keyPath: 'key'});
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function tx<T>(db: IDBDatabase, store: string, mode: IDBTransactionMode, action: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(store, mode);
    const result = action(transaction.objectStore(store));
    transaction.oncomplete = () => resolve(result.result);
    transaction.onerror = () => reject(transaction.error);
  });
}

async function backgroundFlush(): Promise<number> {
  const db = await idb();
  const items = (await tx<ItemFila[]>(db, 'queue', 'readonly', (store) => store.index('createdAt').getAll()))
    .filter((item) => item.state !== 'done' && !item.permanent && item.photo
      && !(item.state === 'sending' && Date.now() - (item.startedAt || 0) < 120000)
      && (!item.nextAttempt || item.nextAttempt <= Date.now())
      // Coleta com mais fotos do que cabe num envio, ou já meio enviada: fica para a página (sync.ts).
      && !item.savedId && (item.extraPhotos || []).length <= Math.max(0, (item.maxPerRequest ?? 4) - 1));
  let sent = 0;
  for (const item of items) {
    const body = new FormData();
    body.append('image', item.photo!, item.photoName || 'coleta.jpg');
    for (const [index, extra] of (item.extraPhotos || []).entries()) body.append('extra_images', extra, `extra-${index + 1}.jpg`);
    body.append('data', JSON.stringify(item.record));
    body.append('analyze', item.analyzeOnSync ? 'true' : 'false');
    let response: Response;
    try {
      response = await fetch('/api/records', {method: 'POST', body, credentials: 'same-origin'});
    } catch {
      break;  // sem rede: o sistema chama de novo depois
    }
    if (response.status === 401 || response.status === 403 || response.status === 429) break;  // a página resolve
    if (!response.ok) continue;  // erro de validação ou servidor: a página mostra e tenta de novo
    const data = await response.json().catch(() => null);
    sent++;
    await tx(db, 'queue', 'readwrite', (store) => store.put({...item, photo: undefined, extraPhotos: undefined, state: 'done',
      savedId: data?.id || null, duplicate: Boolean(data?.duplicate), privacy: data?.privacy || null,
      analysisError: data?.analysis_error || '', sentAt: new Date().toISOString(), lastError: '', sentBy: 'segundo-plano'}));
    await tx(db, 'kv', 'readwrite', (store) => store.put({key: 'lastSync', value: new Date().toISOString()}));
  }
  db.close();
  if (sent) {
    for (const client of await self.clients.matchAll({includeUncontrolled: true})) {
      client.postMessage({type: 'queue-changed', message: `${sent} coleta(s) enviada(s) em segundo plano.`});
    }
  }
  return sent;
}

async function flushWithLock(): Promise<number> {
  // Mesma trava da página: nunca enviam ao mesmo tempo.
  const locks = self.navigator?.locks;
  if (locks) return locks.request('coleta-flush', {ifAvailable: true}, (lock) => (lock ? backgroundFlush() : 0));
  return backgroundFlush();
}

for (const tipo of ['sync', 'periodicsync']) {
  self.addEventListener(tipo, (evento) => {
    const event = evento as SyncEvento;
    if (event.tag === 'coleta-flush') event.waitUntil(flushWithLock());
  });
}
