// Vite injects the exact production asset list and a content revision.
const shell = __SHELL__
const version = 'krikbuzz-shell-' + __REVISION__
self.addEventListener('install', event => {
  event.waitUntil(caches.open(version).then(cache => cache.addAll(shell)))
})
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) {
      if (key.startsWith('krikbuzz-shell-') && key !== version) await caches.delete(key)
    }
    await self.clients.claim()
  })())
})
self.addEventListener('fetch', event => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || request.headers.has('authorization') ||
      url.origin !== self.location.origin || url.search) return
  const path = url.pathname === '/' ? '/index.html' : url.pathname
  if (!shell.includes(path)) return
  event.respondWith(caches.open(version).then(async cache => await cache.match(path) || fetch(request)))
})
