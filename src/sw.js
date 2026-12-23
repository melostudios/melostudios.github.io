// Keeps a copy of the studio on the device: an installed studio opens without a network, and a page
// left open keeps the version it started with when a new one is published.
// FILES and VERSION are written by the build (see vite.config.ts).
/* global FILES, VERSION */
const PREFIX = 'melo-studio-'
const NAME = PREFIX + VERSION

/** This version first, then the previous one. The files are the same whoever asks: ignore `Vary`. */
const find = async (request) =>
  (await caches.match(request, { cacheName: NAME, ignoreVary: true })) ?? caches.match(request, { ignoreVary: true })

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(NAME)
      .then((cache) => cache.addAll(FILES.map((url) => new Request(url, { cache: 'reload' }))))
      .then(() => self.skipWaiting()),
  )
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    // The previous version stays for the pages that are still using it.
    const old = (await caches.keys()).filter((key) => key.startsWith(PREFIX) && key !== NAME)
    await Promise.all(old.slice(0, -1).map((key) => caches.delete(key)))
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  const home = new URL('./', self.registration.scope).pathname
  if (request.method !== 'GET' || url.origin !== location.origin) return
  if (request.mode === 'navigate') {
    // Always the latest version when there is a network. Other pages of the site are left alone.
    if (url.pathname !== home && url.pathname !== `${home}index.html`) return
    // The server lets the browser keep the page for a while: ask again, or a new version would come late.
    event.respondWith(fetch(request.url, { cache: 'no-cache' }).catch(async () => (await find('./')) ?? Response.error()))
  } else {
    event.respondWith((async () => (await find(request)) ?? fetch(request))())
  }
})
