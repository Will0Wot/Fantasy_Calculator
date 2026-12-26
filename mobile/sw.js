/* The phone app's offline worker. The app itself is kept on the phone (it only changes when a new version is
   built, and then this file changes too); the day's numbers come from the network when there is one and from
   the phone when there isn't; ESPN is never cached here (the app keeps the box scores it needs). */
const VERSION = "__VERSION__";
const SHELL = __SHELL__;
const APP = "tc-app-" + VERSION, DATA = "tc-data";

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(APP).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: "reload" }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith("tc-app-") && k !== APP)
    .map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== self.location.origin) return;
  const day = (url.pathname.match(/\/((?:snapshot|trade)\.json)$/) || [])[1];
  if (day) {
    e.respondWith(fetch(req).then((r) => {
      if (r.ok) { const copy = r.clone(); caches.open(DATA).then((c) => c.put(day, copy)); }
      return r;
    }).catch(() => caches.open(DATA).then((c) => c.match(day)).then((r) => r || Response.error())));
    return;
  }
  const nav = req.mode === "navigate";
  e.respondWith(caches.open(APP).then((c) => c.match(req, { ignoreSearch: nav })).then((hit) => hit || fetch(req).catch(() =>
    nav ? caches.open(APP).then((c) => c.match("./")) : Response.error())));
});
