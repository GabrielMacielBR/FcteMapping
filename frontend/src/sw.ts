/* Service worker da Coleta FCTE: app utilizável sem rede.
   Fotos e coletas ficam no IndexedDB (coleta/db.ts). Quando o sistema acorda o
   service worker (Background Sync), ele mesmo envia a fila, sem precisar
   de aba aberta.

   Páginas, JS, CSS e mapas vêm sempre da rede primeiro (o servidor responde
   304 quando nada mudou) e a cópia guardada só entra sem rede ou com rede
   travada. Assim um deploy novo aparece no próximo carregamento, sem aba
   anônima. A versão abaixo muda sozinha a cada deploy (backend/web.py) e o
   activate apaga os caches das versões antigas.

   Tipado como script (não módulo): os testes rodam o código no Node (tests/test_service_worker.py). */

/// <reference lib="webworker" />
const sw = self as unknown as ServiceWorkerGlobalScope;

interface ExtendableMessageEvento extends ExtendableEvent {data: {type?: string; urls?: string[]}; source: Client | ServiceWorker | MessagePort | null}
interface SyncEvento extends ExtendableEvent {tag: string}
// Mesmo formato de coleta/db.ts (QueueItem); aqui só o que o envio usa.
interface ItemFila {
  client_id: string; state: string; record: unknown; photo?: Blob; photoName?: string; extraPhotos?: Blob[];
  analyzeOnSync?: boolean; maxPerRequest?: number; permanent?: boolean; startedAt?: number; nextAttempt?: number; savedId?: string | null;
}
const VERSION = '__APP_VERSION__';
const SHELL = `coleta-shell-${VERSION}`;
// Última cópia das respostas da API (mapas internos, catálogo): sobrevive aos deploys,
// para quem está sem rede não perder os mapas só porque o app mudou de versão.
const DATA = 'coleta-dados';
const TILES = 'coleta-mosaicos';
const TILE_LIMIT = 1600;
// Rede lenta demais com cópia guardada: usa a cópia (e a resposta nova ainda atualiza o cache).
const NETWORK_TIMEOUT = 6000;

// Tudo que o app precisa para abrir sem rede nenhuma: as páginas, os arquivos do build (JS e
// CSS com hash, injetados pelo vite-plugin-pwa) e os de public/ que as páginas pedem sem passar
// pelo empacotador (tema e teclado rodam antes de pintar; fonte, ícones e mapas do campus).
const PUBLICOS = [
  '/manifest.webmanifest',
  '/assets/js/tema.js',
  '/assets/js/teclado.js',
  '/assets/fonts/InterVariable.woff2',
  '/assets/icons/icon-192.png',
  '/assets/icons/icon-512.png',
  '/assets/data/campus.geojson',
  '/assets/data/exteriores.geojson',
  '/assets/data/chao.geojson',
  '/assets/data/viaduto.geojson',
];
const DO_BUILD = (self.__WB_MANIFEST || []).map((e) => `/${(typeof e === 'string' ? e : e.url).replace(/^\//, '')}`);
const SHELL_FILES = ['/', '/coleta', '/entrar', '/planta', '/planta/editar', '/ru', ...PUBLICOS, ...DO_BUILD];

// Páginas do app. Outras navegações (/docs, downloads de /api/export.*) vão direto à rede.
const PAGES = ['/', '/entrar', '/coleta', '/planta', '/planta/editar', '/ru'];

// Respostas pequenas que valem guardar para o app abrir configurado offline.
// /api/ru/cardapio: sem rede, a tela do RU mostra o último cardápio visto (com aviso).
const DATA_PATHS = ['/health', '/api/chat/estado', '/api/buildings', '/api/buildings/catalog', '/api/suggestions', '/api/form', '/api/consent', '/api/ru/cardapio', '/api/eventos/sigaa'];

sw.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    // addAll falha por inteiro se um arquivo faltar; aqui cada um é independente.
    // 'no-cache' revalida com o servidor: arquivo igual volta como 304, sem baixar de novo.
    await Promise.all(SHELL_FILES.map(async (file) => {
      try {
        const response = await fetch(file, {cache: 'no-cache', credentials: 'same-origin'});
        if (response.ok && !response.redirected) await cache.put(file, response);
      } catch { /* sem rede na instalação: o fetch seguinte tenta de novo */ }
    }));
    await sw.skipWaiting();
  })());
});

sw.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL, DATA, TILES]);
    await Promise.all((await caches.keys()).filter((key) => !keep.has(key)).map((key) => caches.delete(key)));
    await sw.clients.claim();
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

function offline(): Response {
  return new Response('Sem conexão e sem cópia guardada deste arquivo.', {
    status: 503, headers: {'Content-Type': 'text/plain; charset=utf-8'}});
}

// Rede primeiro; a cópia do cache só sem rede, com erro 5xx (servidor acordando) ou rede travada.
async function networkFirst(event: FetchEvent, request: Request, key: Request | string = request): Promise<Response> {
  const fresh = fetch(request);
  // Guarda em segundo plano (o clone sai antes de a página ler a resposta), sem atrasar a página.
  event.waitUntil(fresh.then((response) => {
    // Resposta redirecionada não pode servir uma navegação depois: não guarda.
    if (!response.ok || response.type !== 'basic' || response.redirected) return null;
    const copy = response.clone();
    return caches.open(SHELL).then((cache) => cache.put(key, copy));
  }).catch(() => null));
  const hit = await caches.open(SHELL).then((cache) => cache.match(key, {ignoreSearch: true}));
  if (!hit) return fresh.catch(() => offline());
  // Código do app (JS/CSS) nunca sai do cache só porque o servidor está lento: misturar
  // versões rodava o motor de rotas antigo com a página nova. Só sem rede nenhuma.
  if (/\.(js|mjs|css|geojson)$/.test(new URL(request.url || String(key), sw.location.href).pathname)) {
    try { const r = await fresh; if (r.status < 500) return r; } catch { /* sem rede */ }
    return hit;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const slow = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), NETWORK_TIMEOUT); });
  try {
    const response = await Promise.race([fresh, slow]);
    // 401 precisa chegar ao navegador (pede a senha); 404 também é resposta de verdade.
    if (response && response.status < 500) return response;
  } catch { /* sem rede */ } finally {
    clearTimeout(timer);
  }
  return hit;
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

sw.addEventListener('fetch', (event) => {
  const {request} = event;
  if (request.method !== 'GET') return;  // envios da fila nunca passam por cache
  const url = new URL(request.url);
  if (url.origin !== sw.location.origin) {
    // De fora só mosaicos (imagem). APIs de terceiros (clima etc.) nunca são guardadas.
    if (request.destination === 'image') event.respondWith(cacheTile(request).catch(() => Response.error()));
    return;
  }
  if (url.pathname.startsWith('/tiles/')) {
    event.respondWith(cacheTile(request).catch(() => Response.error()));
    return;
  }
  if (request.mode === 'navigate') {
    if (!PAGES.includes(url.pathname)) return;  // /docs, downloads da exportação etc.
    if (url.pathname === '/' && (url.searchParams.has('predio') || url.searchParams.has('sala'))) {
      // Link antigo da coleta (/?predio=..&sala=..): o servidor redireciona; sem rede, redireciona aqui.
      event.respondWith(fetch(request).catch(() => Response.redirect(new URL(`/coleta${url.search}`, url.origin).href, 302)));
      return;
    }
    // Cada página tem a sua cópia, sem o ?predio=... da URL.
    event.respondWith(networkFirst(event, request, url.pathname));
    return;
  }
  // Mapas internos e plantas de fundo: rede primeiro, última cópia quando offline.
  if (DATA_PATHS.includes(url.pathname) || url.pathname.startsWith('/api/plantas') || url.pathname === '/api/propostas') {
    event.respondWith(dataFirst(request));
    return;
  }
  if (url.pathname === '/sw.js' || url.pathname === '/ping' || url.pathname.startsWith('/api/')) return;
  if (!url.pathname.startsWith('/assets/') && !url.pathname.startsWith('/static/') && !PAGES.includes(url.pathname)
      && url.pathname !== '/manifest.webmanifest') return;
  event.respondWith(networkFirst(event, request));
});

async function prefetchTiles(urls: string[], source: ExtendableMessageEvento['source']): Promise<void> {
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

sw.addEventListener('message', (evento) => {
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
  const ids = await tx(db, 'queue', 'readonly', (store) => store.index('createdAt').getAllKeys());
  let sent = 0;
  for (const id of ids) {
    const item = await tx<ItemFila | undefined>(db, 'queue', 'readonly', (store) => store.get(id));
    if (!item || item.state === 'done' || item.permanent || !item.photo
      || (item.state === 'sending' && Date.now() - (item.startedAt || 0) < 120000)
      || (item.nextAttempt && item.nextAttempt > Date.now())
      // Coleta com mais fotos do que cabe num envio, ou já meio enviada: fica para a página (sync.ts).
      || item.savedId || (item.extraPhotos || []).length > Math.max(0, (item.maxPerRequest ?? 4) - 1)) continue;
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
    for (const client of await sw.clients.matchAll({includeUncontrolled: true})) {
      client.postMessage({type: 'queue-changed', message: `${sent} coleta(s) enviada(s) em segundo plano.`});
    }
  }
  return sent;
}

async function flushWithLock(): Promise<number> {
  // Mesma trava da página: nunca enviam ao mesmo tempo.
  if (sw.navigator?.locks) return sw.navigator.locks.request('coleta-flush', {ifAvailable: true}, (lock) => (lock ? backgroundFlush() : 0));
  return backgroundFlush();
}

for (const tipo of ['sync', 'periodicsync']) {
  sw.addEventListener(tipo, (evento) => {
    const event = evento as SyncEvento;
    if (event.tag === 'coleta-flush') event.waitUntil(flushWithLock());
  });
}
