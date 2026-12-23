const CACHE = 'rff-v2'
const L = 'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/'
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'manifest.json', 'icon.svg', L + 'leaflet.min.js', L + 'leaflet.min.css']
self.addEventListener('install', e => e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())))
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n.startsWith('rff-') && n !== CACHE).map(n => caches.delete(n)))).then(() => clients.claim())))
// Ambil dari jaringan dulu, pakai cache jika offline. Tile peta tidak disimpan.
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url)
  if (e.request.method !== 'GET' || (u.origin !== location.origin && !u.href.startsWith(L))) return
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)) }
    return r
  }).catch(() => caches.match(e.request, { ignoreSearch: true })))
})
