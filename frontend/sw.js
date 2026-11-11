/* Service worker da Coleta FCTE: app utilizável sem rede.
   Não guarda fotos nem coletas aqui — isso fica no IndexedDB, em db.js. */
const VERSION = '__APP_VERSION__';
const SHELL = `coleta-shell-${VERSION}`;
const DATA = `coleta-dados-${VERSION}`;
const TILES = 'coleta-mosaicos';
const TILE_LIMIT = 1600;

// Tudo que o app precisa para abrir sem rede nenhuma.
const SHELL_FILES = [
  '/',
  '/manifest.webmanifest',
  '/assets/css/style.css',
  '/assets/js/app.js',
  '/assets/js/db.js',
  '/assets/js/sync.js',
  '/assets/vendor/leaflet/leaflet.js',
  '/assets/vendor/leaflet/leaflet.css',
  '/assets/vendor/leaflet/images/marker-icon.png',
  '/assets/vendor/leaflet/images/marker-icon-2x.png',
  '/assets/vendor/leaflet/images/marker-shadow.png',
  '/assets/vendor/leaflet/images/layers.png',
  '/assets/vendor/leaflet/images/layers-2x.png',
  '/assets/icons/icon-192.png',
  '/assets/icons/icon-512.png',
];

// Respostas pequenas que valem guardar para o app abrir configurado offline.
const DATA_PATHS = ['/health', '/api/buildings', '/api/suggestions'];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    // addAll falha por inteiro se um arquivo faltar; aqui cada um é independente.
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

async function trimTiles() {
  const cache = await caches.open(TILES);
  const keys = await cache.keys();
  // Cache.keys devolve na ordem de inserção: remove os mais antigos primeiro.
  for (const request of keys.slice(0, Math.max(0, keys.length - TILE_LIMIT))) await cache.delete(request);
}

async function cacheTile(request) {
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

async function shellFirst(request) {
  const cache = await caches.open(SHELL);
  const hit = await cache.match(request, {ignoreSearch: true});
  const fresh = fetch(request).then(async (response) => {
    if (response.ok) await cache.put(request, response.clone());
    return response;
  }).catch(() => null);
  return hit || (await fresh) || new Response('Offline', {status: 503});
}

async function dataFirst(request) {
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
  if (request.mode === 'navigate') {
    event.respondWith(shellFirst(new Request('/', {credentials: 'same-origin'})));
    return;
  }
  if (DATA_PATHS.includes(url.pathname)) {
    event.respondWith(dataFirst(request));
    return;
  }
  if (url.pathname === '/sw.js' || url.pathname.startsWith('/api/')) return;
  event.respondWith(shellFirst(request));
});

async function prefetchTiles(urls, source) {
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

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'prefetch-tiles') event.waitUntil(prefetchTiles(data.urls || [], event.source));
  if (data.type === 'clear-tiles') event.waitUntil(caches.delete(TILES).then(() => event.source?.postMessage({type: 'tiles-cleared'})));
  if (data.type === 'tile-count') {
    event.waitUntil(caches.open(TILES).then((cache) => cache.keys())
      .then((keys) => event.source?.postMessage({type: 'tile-count', count: keys.length, limit: TILE_LIMIT})));
  }
});

// A sincronização em segundo plano apenas acorda as abas abertas: o envio
// acontece na página, que é quem tem as credenciais da sessão.
self.addEventListener('sync', (event) => {
  if (event.tag !== 'coleta-flush') return;
  event.waitUntil((async () => {
    for (const client of await self.clients.matchAll({includeUncontrolled: true})) {
      client.postMessage({type: 'flush-queue'});
    }
  })());
});
