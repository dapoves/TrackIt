// Security-first service worker for TrackIt.
// Caches ONLY the static application shell — never /api/*, Supabase, or authenticated data.

const CACHE_NAME = "trackit-shell-v4";
const SHELL_ASSETS = [
  "/",
  "/index.html",
  "/manifest.webmanifest",
  "/icons/icon.svg",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/banners/trade_republic.svg",
  "/banners/trading212.svg",
  "/banners/revolut.svg",
  "/banners/revolut_x.svg",
  "/banners/interactive_brokers.svg",
  "/logos/trade_republic.svg",
  "/logos/trading212.svg",
  "/logos/revolut.svg",
  "/logos/revolut_x.svg",
  "/logos/interactive_brokers.svg",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(SHELL_ASSETS))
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
            .filter((key) => key !== CACHE_NAME)
            .map((key) => caches.delete(key)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;

  if (request.method !== "GET") return;
  if (request.headers.has("authorization")) return;

  const url = new URL(request.url);

  // Never intercept cross-origin requests (Supabase, fonts, external APIs).
  if (url.origin !== self.location.origin) return;

  // Never cache API endpoints or the service worker script itself.
  if (url.pathname.startsWith("/api/") || url.pathname === "/sw.js") return;

  // Navigation requests: network-first, falling back to cached shell when offline.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok && response.type === "basic") {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put("/index.html", copy);
            });
          }
          return response;
        })
        .catch(() =>
          caches
            .match("/index.html")
            .then((cached) => cached || caches.match("/")),
        ),
    );
    return;
  }

  // Hashed Vite build assets: cache-first.
  if (url.pathname.startsWith("/assets/")) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response.ok && response.type === "basic") {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => {
              cache.put(request, copy);
            });
          }
          return response;
        });
      }),
    );
    return;
  }

  // Icons, banners, logos and manifest: stale-while-revalidate.
  if (
    url.pathname.startsWith("/icons/") ||
    url.pathname.startsWith("/banners/") ||
    url.pathname.startsWith("/logos/") ||
    url.pathname === "/manifest.webmanifest"
  ) {
    event.respondWith(
      caches.match(request).then((cached) => {
        const networkFetch = fetch(request)
          .then((response) => {
            if (response.ok && response.type === "basic") {
              const copy = response.clone();
              caches.open(CACHE_NAME).then((cache) => {
                cache.put(request, copy);
              });
            }
            return response;
          })
          .catch(() => cached);
        return cached || networkFetch;
      }),
    );
  }
});
