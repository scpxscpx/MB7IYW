const SHELL_CACHE = 'mb7iyw-shell-v1';
const VENDOR_CACHE = 'mb7iyw-vendor-v1';
const APP_SHELL = [
  './', './index.html', './manifest.json', './icon.svg',
  './icon-192.png', './icon-512.png', './apple-touch-icon.png', './uk-nodes.json'
];
const VENDOR_ASSETS = [
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css',
  'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
  'https://cdn.jsdelivr.net/npm/satellite.js@6.0.1/dist/satellite.min.js'
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const shell = await caches.open(SHELL_CACHE);
    await shell.addAll(APP_SHELL);
    const vendor = await caches.open(VENDOR_CACHE);
    await Promise.all(VENDOR_ASSETS.map(async url => {
      try {
        const response = await fetch(new Request(url, { mode: 'cors' }));
        if (response.ok && response.type !== 'opaque') await vendor.put(url, response);
      } catch {
        // Vendor caching is best effort; the online app must still install if a CDN is down.
      }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL_CACHE, VENDOR_CACHE]);
    const names = await caches.keys();
    await Promise.all(names
      .filter(name => name.startsWith('mb7iyw-') && !keep.has(name))
      .map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (request.mode === 'navigate' && url.origin === self.location.origin) {
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (response.ok) {
          const cache = await caches.open(SHELL_CACHE);
          await cache.put('./index.html', response.clone());
        }
        return response;
      } catch {
        const cache = await caches.open(SHELL_CACHE);
        return (await cache.match('./index.html')) || cache.match('./');
      }
    })());
    return;
  }

  if (VENDOR_ASSETS.includes(request.url)) {
    event.respondWith((async () => {
      const cache = await caches.open(VENDOR_CACHE);
      const cached = await cache.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok && response.type !== 'opaque') await cache.put(request, response.clone());
      return response;
    })());
    return;
  }

  if (url.origin === self.location.origin) {
    event.respondWith((async () => {
      const cache = await caches.open(SHELL_CACHE);
      try {
        const response = await fetch(request);
        if (response.ok) await cache.put(request, response.clone());
        return response;
      } catch {
        const cached = await cache.match(request);
        if (cached) return cached;
        throw new Error('Offline resource is not cached: ' + url.pathname);
      }
    })());
  }
});
