/* Registra o service worker (src/sw.ts, servido em /sw.js) para o app abrir sem rede. */
export async function registrarServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return null;
  try {
    return await navigator.serviceWorker.register('/sw.js', {scope: '/'});
  } catch {
    return null;  // o app funciona, só não offline
  }
}
