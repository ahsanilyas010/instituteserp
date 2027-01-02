// Lets a teacher open their classes without a connection. Only the teacher pages are kept, and
// signing out removes them. Everything else always comes from the network.
const PAGES = 'teach-pages-v1', FILES = 'teach-files-v1'
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k !== PAGES && k !== FILES) await caches.delete(k)
  await self.clients.claim()
})()))
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url)
  if (e.request.method !== 'GET' || url.origin !== location.origin) return
  if (url.pathname.startsWith('/_next/static/')) {
    e.respondWith((async () => (await caches.match(e.request)) ?? fetch(e.request))())
  } else if (e.request.mode === 'navigate' && (url.pathname === '/teach' || url.pathname.startsWith('/teach/'))) {
    e.respondWith((async () => {
      const cache = await caches.open(PAGES)
      try {
        const r = await fetch(e.request, { signal: AbortSignal.timeout(8000) })
        if (r.ok && !r.redirected) await cache.put(url.pathname, r.clone())
        return r
      } catch (err) {
        const kept = await cache.match(url.pathname) // the page itself says which day its list is from
        if (kept) return kept
        throw err
      }
    })())
  } else if (e.request.mode === 'navigate' && url.pathname === '/') {
    // the installed app opens at "/": without a connection, go to the kept class list
    e.respondWith(fetch(e.request).catch(async () => (await (await caches.open(PAGES)).match('/teach')) ? Response.redirect('/teach') : Response.error()))
  }
})
