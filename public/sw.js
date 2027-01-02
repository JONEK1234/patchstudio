// PatchStudio Service Worker — fast offline-first app shell + legacy Workbox cache cleanup
const CACHE_VERSION = '__PS_CACHE_VERSION__';
const IS_DEV_TEMPLATE = CACHE_VERSION === '__' + 'PS_CACHE_VERSION' + '__';
const CACHE_PREFIX = 'patchstudio-offline-';
const SHELL_CACHE = `${CACHE_PREFIX}shell-${CACHE_VERSION}`;
const RUNTIME_CACHE = `${CACHE_PREFIX}runtime-${CACHE_VERSION}`;
const FONTS_CACHE = `${CACHE_PREFIX}fonts-v1`;
const KEEP_CACHES = IS_DEV_TEMPLATE ? new Set() : new Set([SHELL_CACHE, RUNTIME_CACHE, FONTS_CACHE]);

const DEFAULT_PRECACHE = [
  '/',
  '/index.html',
  '/manifest.json',
  '/icon.svg',
  '/apple-touch-icon.png',
  '/pwa-192x192.png',
  '/pwa-512x512.png',
  '/pwa-maskable-512x512.png',
];

// Replaced at production build time by Vite plugin in vite.config.ts
const BUILD_PRECACHE = /* __PS_PRECACHE_ASSETS__ */ [];

const PRECACHE_URLS = Array.from(
  new Set([
    ...DEFAULT_PRECACHE,
    ...(Array.isArray(BUILD_PRECACHE) ? BUILD_PRECACHE : []),
  ])
);

const NAV_TIMEOUT_MS = 1800;

function isSameOrigin(url) {
  return url.origin === self.location.origin;
}

function isFontRequest(url) {
  return (
    url.hostname === 'fonts.googleapis.com' ||
    url.hostname === 'fonts.gstatic.com'
  );
}

function isManifestRequest(url) {
  return (
    isSameOrigin(url) &&
    (url.pathname === '/manifest.json' || url.pathname === '/manifest.webmanifest')
  );
}

function isHashedAsset(url) {
  return (
    isSameOrigin(url) &&
    url.pathname.startsWith('/assets/') &&
    !url.pathname.startsWith('/assets/aistudio/')
  );
}

function shouldCacheStaticAsset(url, request) {
  if (IS_DEV_TEMPLATE) return false;
  if (!isSameOrigin(url)) return false;
  if (url.pathname.startsWith('/api/')) return false;
  if (url.pathname.startsWith('/src/')) return false;
  if (url.pathname.startsWith('/@')) return false;
  if (url.pathname.startsWith('/node_modules/')) return false;
  if (url.pathname.startsWith('/assets/aistudio/')) return false;
  if (url.pathname === '/sw.js') return false;
  if (isManifestRequest(url)) return false;
  if (request.method !== 'GET') return false;
  return (
    url.pathname.startsWith('/assets/') ||
    /\.(?:png|jpg|jpeg|webp|gif|svg|ico|woff|woff2|ttf)$/i.test(
      url.pathname
    )
  );
}

/**
 * Strips the `redirected` flag from a fetched Response.
 * Chrome & iOS Safari reject Service Worker navigation responses if `res.redirected === true`.
 */
async function cleanResponse(response) {
  if (!response || !response.redirected) return response;
  try {
    const body = await response.clone().arrayBuffer();
    const headers = new Headers(response.headers);
    return new Response(body, {
      status: response.status || 200,
      statusText: response.statusText || 'OK',
      headers,
    });
  } catch {
    return response;
  }
}

const MAX_RUNTIME_CACHE_ENTRIES = 60;

async function trimCache(cache, maxEntries) {
  try {
    const keys = await cache.keys();
    if (keys.length <= maxEntries) return;
    const excess = keys.length - maxEntries;
    for (let i = 0; i < excess; i++) {
      await cache.delete(keys[i]);
    }
  } catch {
    // ignore trim errors
  }
}

async function safeCachePut(cache, key, response, trimMax) {
  if (!response || (!response.ok && response.type !== 'opaque')) return;
  try {
    const normalized = response.redirected ? await cleanResponse(response) : response;
    if (normalized && (normalized.ok || normalized.type === 'opaque')) {
      await cache.put(key, normalized);
      if (trimMax) {
        await trimCache(cache, trimMax);
      }
    }
  } catch {
    // Ignore quota or transient storage errors
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      if (IS_DEV_TEMPLATE) {
        await self.skipWaiting();
        return;
      }
      const cache = await caches.open(SHELL_CACHE);
      await Promise.all(
        PRECACHE_URLS.map(async (assetUrl) => {
          try {
            const req = new Request(assetUrl, {
              cache: 'reload',
              credentials: 'same-origin',
            });
            const res = await fetch(req);
            if (res && res.ok && res.status === 200) {
              const cleaned = await cleanResponse(res);
              await safeCachePut(cache, assetUrl, cleaned.clone());
              if (assetUrl === '/' || assetUrl === '/index.html') {
                await safeCachePut(cache, '/', cleaned.clone());
                await safeCachePut(cache, '/index.html', cleaned.clone());
              }
            }
          } catch {
            // Keep installing gracefully even on flaky connections
          }
        })
      );
      await self.skipWaiting();
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      // Remove outdated PatchStudio caches AND any legacy Workbox / font caches
      await Promise.all(
        keys
          .filter((key) => !KEEP_CACHES.has(key))
          .map((key) => caches.delete(key))
      );
      await self.clients.claim();
    })()
  );
});

self.addEventListener('message', (event) => {
  const type = event.data && event.data.type;
  if (type === 'SKIP_WAITING') {
    self.skipWaiting();
  } else if (type === 'CLEAR_CACHES') {
    event.waitUntil(
      (async () => {
        const keys = await caches.keys();
        await Promise.all(keys.map((key) => caches.delete(key)));
      })()
    );
  }
});

async function networkWithTimeout(request, timeoutMs) {
  let timer = null;
  try {
    const controller = new AbortController();
    const timeoutPromise = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error('network-timeout'));
      }, timeoutMs);
    });
    const fetchPromise = fetch(request, { signal: controller.signal });
    return await Promise.race([fetchPromise, timeoutPromise]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

async function handleManifestRequest(request) {
  const shellCache = await caches.open(SHELL_CACHE);
  try {
    const networkResponse = await networkWithTimeout(request, NAV_TIMEOUT_MS);
    if (networkResponse && networkResponse.ok && networkResponse.status === 200) {
      const cleaned = await cleanResponse(networkResponse);
      await safeCachePut(shellCache, '/manifest.json', cleaned.clone());
      return cleaned;
    }
  } catch {
    // Offline fallback
  }
  const cached =
    (await shellCache.match('/manifest.json')) ||
    (await shellCache.match(request));
  if (cached) return cleanResponse(cached);
  return new Response('{}', {
    status: 503,
    headers: { 'Content-Type': 'application/manifest+json; charset=utf-8' },
  });
}

async function handleNavigationRequest(request) {
  const shellCache = await caches.open(SHELL_CACHE);
  const runtimeCache = await caches.open(RUNTIME_CACHE);

  const cached =
    (await shellCache.match('/index.html')) ||
    (await shellCache.match('/')) ||
    (await runtimeCache.match(request));

  // If we already have a cached app shell, serve it quickly when network is slow
  try {
    const networkResponse = await networkWithTimeout(request, NAV_TIMEOUT_MS);
    if (networkResponse && networkResponse.ok && networkResponse.status === 200) {
      const cleaned = await cleanResponse(networkResponse);
      await safeCachePut(shellCache, '/', cleaned.clone());
      await safeCachePut(shellCache, '/index.html', cleaned.clone());
      await safeCachePut(runtimeCache, request, cleaned.clone(), MAX_RUNTIME_CACHE_ENTRIES);
      return cleaned;
    }
  } catch {
    // Offline or slow connection — return cached app shell immediately
  }

  if (cached) {
    return cleanResponse(cached);
  }

  return new Response(
    '<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>PatchStudio Offline</title></head><body style="font-family:system-ui,-apple-system,sans-serif;background:#0C0E12;color:#E6E9EF;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px;text-align:center"><div><h1 style="margin:0 0 8px">PatchStudio</h1><p style="color:#94A3B8;font-size:14px">Sei offline. Riapri l’app una volta con connessione per completare la cache locale.</p></div></body></html>',
    {
      status: 503,
      headers: { 'Content-Type': 'text/html; charset=utf-8' },
    }
  );
}

async function handleImmutableAsset(request) {
  const shellCache = await caches.open(SHELL_CACHE);
  const fromShell = await shellCache.match(request);
  if (fromShell) return fromShell;

  const runtimeCache = await caches.open(RUNTIME_CACHE);
  const fromRuntime = await runtimeCache.match(request);
  if (fromRuntime) return fromRuntime;

  const networkResponse = await fetch(request);
  if (networkResponse && networkResponse.ok && networkResponse.status === 200) {
    await safeCachePut(runtimeCache, request, networkResponse.clone(), MAX_RUNTIME_CACHE_ENTRIES);
  }
  return networkResponse;
}

async function handleCacheFirstWithRevalidate(request, cacheName) {
  const shellCache = await caches.open(SHELL_CACHE);
  const fromShell = await shellCache.match(request);
  const cache = await caches.open(cacheName);
  const cached = fromShell || (await cache.match(request));
  if (cached) {
    return cached;
  }

  const networkResponse = await fetch(request);
  if (networkResponse && (networkResponse.ok || networkResponse.type === 'opaque')) {
    await safeCachePut(
      cache,
      request,
      networkResponse.clone(),
      cacheName === RUNTIME_CACHE ? MAX_RUNTIME_CACHE_ENTRIES : undefined
    );
  }
  return networkResponse;
}

self.addEventListener('fetch', (event) => {
  if (IS_DEV_TEMPLATE) return;
  const { request } = event;
  if (request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  // Never intercept /api/ with cache
  if (isSameOrigin(url) && url.pathname.startsWith('/api/')) {
    event.respondWith(
      fetch(request).catch(
        () =>
          new Response(
            JSON.stringify({
              ok: false,
              offline: true,
              error: 'Connessione internet assente: funzione disponibile solo online.',
            }),
            {
              status: 503,
              headers: { 'Content-Type': 'application/json; charset=utf-8' },
            }
          )
      )
    );
    return;
  }

  // Web App Manifest: NetworkFirst so PWA updates take effect immediately
  if (isManifestRequest(url)) {
    event.respondWith(handleManifestRequest(request));
    return;
  }

  // App navigations (opening the Vercel link or launching from Home Screen)
  if (request.mode === 'navigate' && isSameOrigin(url)) {
    event.respondWith(handleNavigationRequest(request));
    return;
  }

  // Immutable hashed Vite bundles: pure CacheFirst (zero redundant background fetches = zero lag)
  if (isHashedAsset(url)) {
    event.respondWith(
      handleImmutableAsset(request).catch(() => new Response('', { status: 504 }))
    );
    return;
  }

  // Google Fonts: CacheFirst
  if (isFontRequest(url)) {
    event.respondWith(
      handleCacheFirstWithRevalidate(request, FONTS_CACHE).catch(
        () => new Response('', { status: 504 })
      )
    );
    return;
  }

  // Other static icons/files
  if (shouldCacheStaticAsset(url, request)) {
    event.respondWith(
      handleCacheFirstWithRevalidate(request, RUNTIME_CACHE).catch(
        () => new Response('', { status: 504 })
      )
    );
  }
});
