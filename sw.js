// Cacheia somente o App Shell local. Supabase e CDNs nunca passam pelo cache.
const CACHE = 'gama-shell-v8';
const SHELL = ['./', './index.html', './manifest.json', './css/styles.css',
  ...['config', 'supabaseClient', 'ui', 'theme', 'pwa', 'auth', 'vitrine', 'checkout', 'aluno', 'professor', 'admin'].map((n) => `./js/${n}.js`),
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png',
  ...['teclado', 'violao', 'ukulele', 'violino'].map((n) => `./assets/${n}.jpg`)];
const URLS = new Set(SHELL.map((u) => new URL(u, self.location).href));

self.addEventListener('install', (e) => {
  // allSettled: módulos das próximas fases ainda podem não existir
  e.waitUntil(caches.open(CACHE).then((c) => Promise.allSettled(SHELL.map((u) => c.add(u)))));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k.startsWith('gama-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = e.request.url.split('?')[0];
  if (e.request.method !== 'GET' || !URLS.has(url)) return;
  // Rede primeiro, cache apenas quando estiver sem conexão
  e.respondWith(fetch(e.request).then((res) => {
    if (res.ok) {
      const copia = res.clone();
      e.waitUntil(caches.open(CACHE).then((c) => c.put(url, copia)));
    }
    return res;
  }).catch(async () => (await caches.match(url)) || Response.error()));
});
