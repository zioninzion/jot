// Keeps the phone app, the Bible text, the footnotes and the hymns on the phone. phone.mjs
// fills in the two lists; their names change whenever a file does.
const APP = /*APP*/;
const DATA = /*DATA*/;
self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(APP.name).then((c) => c.addAll(APP.files)));
});
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  // the old Bible text stays until the new one is complete
  for (const k of await caches.keys()) if (k !== APP.name && k.startsWith('app-')) await caches.delete(k);
  await self.clients.claim(); // last: the page then opens itself again, from the new files
})()));
let filling;
async function fill() {
  const c = await caches.open(DATA.name), have = new Set((await c.keys()).map((r) => new URL(r.url).pathname));
  for (const f of DATA.files) if (!have.has(f)) { const r = await fetch(f); if (r.ok) await c.put(f, r); }
  for (const k of await caches.keys()) if (k !== DATA.name && k.startsWith('data-')) await caches.delete(k);
}
self.addEventListener('message', (e) => {
  if (e.data === 'fill') e.waitUntil((filling ||= fill().catch(() => {}).finally(() => { filling = null; })));
});
/** The page itself: the newest one when the Mac answers soon, else the one kept here */
async function page(request, path) {
  const kept = await caches.match(path);
  if (!kept) return fetch(request);
  const fresh = fetch(request).then((r) => (r.ok ? r : kept), () => kept);
  return Promise.race([fresh, new Promise((done) => setTimeout(done, 1500, kept))]);
}
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  e.respondWith(e.request.mode === 'navigate' ? page(e.request, u.pathname) : caches.match(u.pathname).then((hit) => hit || fetch(e.request)));
});
