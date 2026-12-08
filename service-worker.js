const CACHE_PREFIX = "pc-remote-app-";
const CACHE_NAME = `${CACHE_PREFIX}2.0.2`;
const APP_SHELL = [
  "./index.html",
  "./manifest.webmanifest",
  "./assets/css/base.css",
  "./assets/css/themes.css",
  "./assets/js/main.js",
  "./assets/js/model.js",
  "./assets/js/sync.js",
  "./assets/js/demo.js",
  "./icons/icon-180.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
];
const ROOT = new URL(self.registration.scope);
const SHELL_URLS = new Set(APP_SHELL.map((path) => new URL(path, ROOT).href));

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_NAME)
    .then((cache) => cache.addAll([...SHELL_URLS].map((url) => new Request(url, { cache: "reload" }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
      .map((key) => caches.delete(key))))
    .then(() => self.clients.claim()));
});

self.addEventListener("message", (event) => {
  if (event.data?.type === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  const index = new URL("./index.html", ROOT).href;
  const navigation = request.mode === "navigate" && url.origin === ROOT.origin &&
    (url.pathname === ROOT.pathname || url.pathname === new URL(index).pathname);
  // 保存するのは画面のファイルだけ。私書箱への要求はブラウザーから直接送る。
  if (!navigation && !SHELL_URLS.has(url.href)) return;
  const cacheKey = navigation ? index : url.href;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE_NAME);
    try {
      const response = await fetch(request.url, { cache: "no-cache", credentials: "same-origin" });
      if (response.ok) {
        try { await cache.put(cacheKey, response.clone()); } catch { /* 保存できなくても画面は表示する。 */ }
      }
      return response;
    } catch {
      return await cache.match(cacheKey) || Response.error();
    }
  })());
});
