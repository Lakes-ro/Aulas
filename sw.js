// Cacheia somente o App Shell local. Supabase e CDNs nunca passam pelo cache.
const CACHE = 'gama-shell-v11';
const SHELL = ['./', './index.html', './manifest.json', './css/styles.css',
  ...['config', 'supabaseClient', 'ui', 'theme', 'pwa', 'auth', 'vitrine', 'checkout', 'aluno', 'professor', 'admin', 'notificacoes'].map((n) => `./js/${n}.js`),
  './icons/icon-192.png', './icons/icon-512.png', './icons/apple-touch-icon.png',
  ...['hero', 'teclado', 'violao', 'ukulele', 'violino'].map((n) => `./assets/${n}.jpg`)];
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

// Aviso com o app fechado (enviado pela Edge Function "enviar-push").
// Todo push precisa mostrar uma notificação (o iPhone cancela a inscrição se não mostrar).
// O som e a vibração são os do próprio sistema; "tag" evita avisar duas vezes a mesma notificação.
self.addEventListener('push', (e) => {
  let n = {};
  try { n = e.data.json(); } catch { n = { titulo: 'Gama Class', corpo: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(n.titulo || 'Gama Class', {
    body: n.corpo || '',
    icon: './icons/icon-192.png',
    badge: './icons/icon-192.png',
    tag: n.id || undefined,
    data: { destino: n.destino || '' },
    vibrate: [200, 100, 200, 100, 350],
  }));
});

self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const destino = (e.notification.data && e.notification.data.destino) || '';
  e.waitUntil((async () => {
    const janelas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const aberta = janelas.find((j) => 'focus' in j);
    if (aberta) {
      await aberta.focus();
      aberta.postMessage({ tipo: 'ir', destino });
      return;
    }
    await self.clients.openWindow(`./#ir=${encodeURIComponent(destino)}`);
  })());
});
