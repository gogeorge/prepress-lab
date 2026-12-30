// Keeps the app and its fonts available offline. Built by vite.config.ts.
const CACHE = "studio-__VERSION__";
const FILES = __FILES__;

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: "reload" })))));
});
self.addEventListener("activate", (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("studio-") && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});
// The app asks before switching to a new version, so nobody loses their place.
self.addEventListener("message", (e) => {
  if (e.data === "update") self.skipWaiting();
});
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  // The homepage is not part of the app: without this, going there would open the studio.
  if (/^\/welcome(\/|$)/.test(url.pathname)) return;
  // Hosts add "Vary: Origin", which would hide the stored copy from module scripts and fonts.
  const key = e.request.mode === "navigate" ? "/" : e.request;
  e.respondWith(caches.open(CACHE).then((c) => c.match(key, { ignoreVary: true })).then((hit) => hit ?? fetch(e.request)));
});
