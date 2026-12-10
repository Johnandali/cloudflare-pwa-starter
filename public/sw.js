// App shell service worker. Follows the PWA rules in AGENTS.md:
// - Never serve a cached shell in place of a redirect. Navigations go to the
//   network and redirects (Cloudflare Access 302s) are handed straight back.
// - The cache is used only when the network is unreachable.
// - Never intercept /sw.js, /cdn-cgi/*, /api/*, or ?signin= navigations.
// - Precache only public assets; delete old caches only once the new one is filled.
// - Offline and no cached shell: serve /offline.html (never used while online).
const CACHE = "app-name-shell-v3";
const CACHE_PREFIX = "app-name-shell-";

// Public assets only (they are in the Access PWA-assets bypass). Never put "/"
// or other Access-protected paths here.
const PUBLIC_SHELL = [
  "/launch.html",
  "/index.html",
  "/offline.html",
  "/styles.css",
  "/app.js",
  "/session.js",
  "/version.js",
  "/manifest.json",
  "/manifest.webmanifest",
  "/icon-192.png",
  "/icon-512.png",
  "/icon-192-maskable.png",
  "/icon-512-maskable.png",
];
// Without these the new cache cannot run the app offline, so old caches are kept.
const REQUIRED = ["/index.html", "/app.js", "/session.js", "/styles.css"];

function cacheable(response) {
  return response && response.ok && response.type === "basic" && !response.redirected;
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await Promise.all(
        PUBLIC_SHELL.map(async (path) => {
          try {
            const response = await fetch(path, { credentials: "same-origin", cache: "no-store" });
            if (cacheable(response)) await cache.put(path, response);
          } catch {
            // Offline during install: the old cache stays until a later install fills this one.
          }
        })
      );
      // No skipWaiting here: the new worker waits so the app can show its Update
      // button. Tapping Update posts SKIP_WAITING. (For an urgent fix that must reach
      // phones stuck on a broken worker, calling skipWaiting() here is acceptable.)
    })()
  );
});

async function newCacheIsFilled() {
  const cache = await caches.open(CACHE);
  for (const path of REQUIRED) {
    if (!(await cache.match(path))) return false;
  }
  return true;
}

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      if (await newCacheIsFilled()) {
        const keys = await caches.keys();
        await Promise.all(keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE).map((k) => caches.delete(k)));
      }
      await self.clients.claim();
    })()
  );
});

function bypass(request, url) {
  if (request.method !== "GET") return true;
  if (url.origin !== self.location.origin) return true;
  if (url.pathname === "/sw.js") return true;
  if (url.pathname.startsWith("/cdn-cgi/")) return true;
  if (url.pathname.startsWith("/api/")) return true;
  if (request.mode === "navigate" && url.searchParams.has("signin")) return true;
  return false;
}

async function offlineShell() {
  // Offline only. In this template /launch.html and /index.html are the same app
  // shell. If an app's launch page is a different landing page, do not use it here.
  return (
    (await caches.match("/index.html")) || (await caches.match("/launch.html")) || (await caches.match("/offline.html"))
  );
}

async function handleNavigation(request) {
  try {
    // Navigation requests use manual redirect mode, so an Access 302 comes back as an
    // opaqueredirect. Return it untouched; the browser follows it to the login page.
    return await fetch(request);
  } catch (error) {
    if (self.navigator && self.navigator.onLine === false) {
      const shell = await offlineShell();
      if (shell) return shell;
    }
    // Online but the fetch failed: try the network once more, never a cached shell.
    return fetch(request);
  }
}

async function handleAsset(request) {
  try {
    const response = await fetch(request);
    if (cacheable(response)) {
      const copy = response.clone();
      caches.open(CACHE).then((cache) => cache.put(request, copy));
    }
    return response;
  } catch (error) {
    const cached = await caches.match(request);
    if (cached) return cached;
    throw error;
  }
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (bypass(request, url)) return;
  event.respondWith(request.mode === "navigate" ? handleNavigation(request) : handleAsset(request));
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});
