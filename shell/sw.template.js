/*
 * Portal Shell service worker template.
 *
 * tools/build_client.py injects the deployment cache version, precache list,
 * app name and pack id. Authenticated /v1/* responses are never cached.
 */
const VERSION = "__CACHE_VERSION__";
const APP_NAME = "__APP_NAME__";
const PACK_ID = "__PACK_ID__";
const PRECACHE_PATHS = __PRECACHE_PATHS__;
const PRECACHE = PRECACHE_PATHS.map((path) => new Request(path, { cache: "reload" }));

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      .then((cache) => cache.addAll(PRECACHE))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== VERSION && key.startsWith("portal-shell-"))
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

function isPrivate(pathname) {
  return pathname.startsWith("/v1/") || pathname.startsWith("/healthz");
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (isPrivate(url.pathname)) return;

  if (request.mode === "navigate" && url.pathname.startsWith("/app/")) {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request);
          if (response.ok) {
            const copy = response.clone();
            const cache = await caches.open(VERSION);
            await cache.put("/app/", copy);
          }
          return response;
        } catch {
          const cached = await caches.match("/app/");
          return cached || Response.error();
        }
      })(),
    );
    return;
  }

  if (url.pathname.startsWith("/app/")) {
    event.respondWith(
      caches.match(request).then(
        (cached) =>
          cached ||
          fetch(request).then((response) => {
            if (response.ok) {
              const copy = response.clone();
              caches.open(VERSION).then((cache) => cache.put(request, copy));
            }
            return response;
          }),
      ),
    );
  }
});

function safeDeepLink(value) {
  try {
    const target = new URL(value || "/app/", self.location.origin);
    if (target.origin !== self.location.origin) return "/app/";
    if (!target.pathname.startsWith("/app/")) return "/app/";
    return `${target.pathname}${target.search}`;
  } catch (error) {
    return "/app/";
  }
}

self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch (error) {
    payload = { title: APP_NAME, body: event.data ? event.data.text() : "" };
  }
  const title = payload.title || APP_NAME;
  const body = payload.body || "New item available.";
  const link = safeDeepLink(payload.url);
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: "/app/icons/icon-192.png",
      badge: "/app/icons/icon-192.png",
      tag: payload.tag || PACK_ID,
      data: { url: link },
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const link = safeDeepLink(event.notification.data && event.notification.data.url);
  const target = new URL(link, self.location.origin).href;
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      const existing = clients.find((client) => client.url === target);
      if (existing) return existing.focus();
      return self.clients.openWindow(target);
    }),
  );
});
