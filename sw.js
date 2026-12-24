// Keeps the app shell on the phone so it opens instantly and offline; API calls always go to the network.
const CACHE = 'jarvis-v52';
const SHELL = ['./', 'index.html', 'app.js', 'home.js', 'live.js', 'scan.js', 'hear.js', 'free.js', 'biz.js', 'watch.js', 'meet.js', 'interp.js', 'vault.js', 'play.js', 'msgs.js', 'darwin.js', 'house.js', 'tv.js', 'tvrules.js', 'pilot.js', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  // Network first, so a new version shows up; the cache answers when offline.
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); return r; })
    .catch(() => caches.match(e.request).then(r => r || caches.match('index.html'))));
});
