// Offline shell. One version = one cache, filled once at install and never changed afterwards:
// files of different versions must not meet on the device. Raise VERSION here and in js/app.js for every release.
const VERSION = 7;
const CACHE = "markernitsa-v" + VERSION;
const SHELL = [
  "./", "index.html", "manifest.webmanifest", "css/app.css",
  "js/app.js", "js/ui.js", "js/store.js", "js/color.js", "js/match.js", "js/legend.js", "js/images.js", "js/viewer.js", "js/pictures.js",
  "data/library.json", "icons/icon-192.png", "icons/icon-512.png", "icons/apple-touch-icon.png",
];

/** GitHub Pages lets browsers reuse files for 10 minutes: past that cache, or a new version gets filled with old files. */
async function fillCache() {
  const cache = await caches.open(CACHE);
  await Promise.all(SHELL.map(async (path) => {
    const res = await fetch(`${path}?v=${VERSION}`, { cache: "reload" });
    if (!res.ok) throw new Error(`${path}: ${res.status}`);
    await cache.put(path, res);
  }));
}

self.addEventListener("install", (event) => {
  event.waitUntil(fillCache().then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET" || new URL(req.url).origin !== location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(req.mode === "navigate" ? "./" : req, { ignoreSearch: true });
    // the only file that may be fresher than its version: the «Обновить библиотеку» button asks for it with cache: "reload"
    const wantsFresh = req.cache === "reload" && new URL(req.url).pathname.endsWith("/data/library.json");
    if (cached && !wantsFresh) return cached;
    const fresh = await fetch(req).catch(() => null);
    return fresh || cached || new Response("Нет связи", { status: 503 });
  })());
});
