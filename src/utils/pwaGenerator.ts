import { PWAConfig, ProjectFile } from '../types';

export interface GeneratedIconSet {
  icon192: string;
  icon512: string;
  maskable512: string;
  apple180: string;
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Impossibile leggere immagine icona'));
    img.src = src;
  });
}

function drawRoundedIcon(
  ctx: CanvasRenderingContext2D,
  size: number,
  bgColor: string,
  text: string
): void {
  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = bgColor || '#2563EB';
  ctx.fillRect(0, 0, size, size);

  // Subtle geometric inner highlight
  const grad = ctx.createLinearGradient(0, 0, size, size);
  grad.addColorStop(0, 'rgba(255,255,255,0.16)');
  grad.addColorStop(1, 'rgba(0,0,0,0.18)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const initials = (text.trim().slice(0, 2) || 'A').toUpperCase();
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `700 ${Math.round(size * 0.4)}px system-ui, -apple-system, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(initials, size / 2, size / 2 + size * 0.02);
}

async function renderIconVariant(
  size: number,
  options: {
    sourceDataUrl: string | null;
    bgColor: string;
    themeColor: string;
    fallbackText: string;
    paddingPercent: number;
  }
): Promise<string> {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas non supportato nel browser');

  const padPx = Math.round((size * Math.max(0, Math.min(30, options.paddingPercent))) / 100);
  const innerSize = size - padPx * 2;

  ctx.fillStyle = options.bgColor || options.themeColor || '#0F172A';
  ctx.fillRect(0, 0, size, size);

  if (options.sourceDataUrl) {
    const img = await loadImage(options.sourceDataUrl);
    // Cover-fit inside inner zone preserving aspect ratio
    const scale = Math.max(innerSize / img.width, innerSize / img.height);
    const drawW = img.width * scale;
    const drawH = img.height * scale;
    const dx = padPx + (innerSize - drawW) / 2;
    const dy = padPx + (innerSize - drawH) / 2;

    if (padPx > 0) {
      // Clip safe zone subtly with rounded rectangle for maskable aesthetics
      const r = Math.round(innerSize * 0.18);
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(padPx, padPx, innerSize, innerSize, r);
      ctx.clip();
      ctx.drawImage(img, dx, dy, drawW, drawH);
      ctx.restore();
    } else {
      ctx.drawImage(img, dx, dy, drawW, drawH);
    }
  } else {
    drawRoundedIcon(ctx, size, options.themeColor, options.fallbackText);
  }

  return canvas.toDataURL('image/png');
}

export async function generatePwaIcons(config: PWAConfig): Promise<GeneratedIconSet> {
  const base = {
    sourceDataUrl: config.sourceIconDataUrl,
    bgColor: config.backgroundColor,
    themeColor: config.themeColor,
    fallbackText: config.shortName || config.name || 'AP',
  };

  const [icon192, icon512, maskable512, apple180] = await Promise.all([
    renderIconVariant(192, { ...base, paddingPercent: 0 }),
    renderIconVariant(512, { ...base, paddingPercent: 0 }),
    renderIconVariant(512, { ...base, paddingPercent: config.maskablePaddingPercent }),
    renderIconVariant(180, { ...base, paddingPercent: 0 }),
  ]);

  return { icon192, icon512, maskable512, apple180 };
}

export function buildManifestJson(config: PWAConfig): string {
  const shortName = (config.shortName || config.name || 'App').trim().slice(0, 12);
  const startUrl = config.startUrl && config.startUrl !== './' ? config.startUrl : '/';
  const scope = config.scope && config.scope !== './' ? config.scope : '/';
  const manifest = {
    id: startUrl,
    name: config.name.trim() || 'La Mia App',
    short_name: shortName,
    description: config.description.trim() || 'Applicazione web installabile creata con PatchStudio.',
    start_url: startUrl,
    scope,
    display: config.display || 'standalone',
    theme_color: config.themeColor || '#2563EB',
    background_color: config.backgroundColor || '#0F172A',
    prefer_related_applications: false,
    icons: [
      {
        src: '/pwa-192x192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/pwa-512x512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/pwa-maskable-512x512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  };

  return JSON.stringify(manifest, null, 2);
}

export function buildServiceWorkerJs(projectFiles: ProjectFile[]): string {
  const cacheAssets = [
    '/',
    '/index.html',
    '/manifest.json',
    '/pwa-192x192.png',
    '/pwa-512x512.png',
    '/pwa-maskable-512x512.png',
    '/apple-touch-icon.png',
  ];
  projectFiles.forEach((f) => {
    if (
      !f.isBinary &&
      (f.path.endsWith('.css') || f.path.endsWith('.js')) &&
      f.path !== 'sw.js'
    ) {
      cacheAssets.push(`/${f.path.replace(/^\/+/, '')}`);
    }
  });
  const uniqueAssets = Array.from(new Set(cacheAssets));

  return `const CACHE_NAME = 'patchstudio-pwa-v2';
const ASSETS = ${JSON.stringify(uniqueAssets, null, 2)};

async function cleanResponse(res) {
  if (!res || !res.redirected) return res;
  try {
    const body = await res.clone().arrayBuffer();
    return new Response(body, {
      status: res.status || 200,
      statusText: res.statusText || 'OK',
      headers: new Headers(res.headers),
    });
  } catch {
    return res;
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      await Promise.all(
        ASSETS.map(async (url) => {
          try {
            const res = await fetch(new Request(url, { cache: 'reload', credentials: 'same-origin' }));
            if (res && res.ok) {
              const cleaned = await cleanResponse(res);
              await cache.put(url, cleaned);
            }
          } catch {}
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
      await Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)));
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const req = event.request;
  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (req.mode === 'navigate' || url.pathname === '/manifest.json') {
    event.respondWith(
      fetch(req)
        .then(async (res) => {
          if (res && res.ok) {
            const cleaned = await cleanResponse(res);
            const cache = await caches.open(CACHE_NAME);
            cache.put(req, cleaned.clone()).catch(() => {});
            return cleaned;
          }
          return res;
        })
        .catch(async () => {
          const cache = await caches.open(CACHE_NAME);
          const hit = (await cache.match(req)) || (await cache.match('/')) || (await cache.match('/index.html'));
          return hit ? cleanResponse(hit) : new Response('Offline', { status: 503 });
        })
    );
    return;
  }
  event.respondWith(
    caches.match(req).then((cached) => {
      return cached || fetch(req).then(async (res) => {
        if (res && res.status === 200 && res.type === 'basic') {
          const cleaned = await cleanResponse(res);
          const cache = await caches.open(CACHE_NAME);
          cache.put(req, cleaned.clone()).catch(() => {});
          return cleaned;
        }
        return res;
      });
    })
  );
});
`;
}

export function injectPwaIntoIndexHtml(html: string, config: PWAConfig): string {
  const shortName = (config.shortName || config.name || 'App').trim().slice(0, 12);
  let next = html;

  // Remove previously injected PatchStudio PWA block to keep updates idempotent
  next = next.replace(/\s*<!-- PATCHSTUDIO_PWA_START -->[\s\S]*?<!-- PATCHSTUDIO_PWA_END -->\s*/gi, '\n');
  next = next.replace(/\s*<!-- PATCHSTUDIO_PWA_SW_START -->[\s\S]*?<!-- PATCHSTUDIO_PWA_SW_END -->\s*/gi, '\n');

  const headBlock = `    <!-- PATCHSTUDIO_PWA_START -->
    <link rel="manifest" href="/manifest.json" crossorigin="use-credentials" />
    <meta name="theme-color" content="${config.themeColor}" />
    <meta name="mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-capable" content="yes" />
    <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
    <meta name="apple-mobile-web-app-title" content="${shortName}" />
    <link rel="apple-touch-icon" sizes="180x180" href="/apple-touch-icon.png" />
    <link rel="icon" type="image/png" sizes="192x192" href="/pwa-192x192.png" />
    <link rel="icon" type="image/png" sizes="512x512" href="/pwa-512x512.png" />
    <!-- PATCHSTUDIO_PWA_END -->`;

  const swBlock = `    <!-- PATCHSTUDIO_PWA_SW_START -->
    <script>
      if (location.protocol.startsWith('http')) {
        var registerPwaSw = function () {
          try {
            if ('serviceWorker' in navigator && navigator.serviceWorker) {
              navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' }).catch(function () {});
            }
          } catch (e) {}
        };
        if (document.readyState === 'complete') {
          registerPwaSw();
        } else {
          window.addEventListener('load', registerPwaSw, { once: true });
        }
      }
    </script>
    <!-- PATCHSTUDIO_PWA_SW_END -->`;

  if (/<\/head>/i.test(next)) {
    next = next.replace(/<\/head>/i, `${headBlock}\n  </head>`);
  } else {
    next = `${headBlock}\n${next}`;
  }

  if (/<\/body>/i.test(next)) {
    next = next.replace(/<\/body>/i, `${swBlock}\n  </body>`);
  } else {
    next = `${next}\n${swBlock}`;
  }

  return next;
}

export async function applyPwaToFiles(
  currentFiles: ProjectFile[],
  config: PWAConfig
): Promise<{ nextFiles: ProjectFile[]; icons: GeneratedIconSet }> {
  const icons = await generatePwaIcons(config);
  const now = Date.now();
  const fileMap = new Map(currentFiles.map((f) => [f.path, { ...f }]));

  const indexEntry = fileMap.get('index.html');
  if (indexEntry && !indexEntry.isBinary) {
    fileMap.set('index.html', {
      ...indexEntry,
      content: injectPwaIntoIndexHtml(indexEntry.content, config),
      updatedAt: now,
    });
  }

  fileMap.set('manifest.json', {
    path: 'manifest.json',
    content: buildManifestJson(config),
    updatedAt: now,
  });

  fileMap.set('sw.js', {
    path: 'sw.js',
    content: buildServiceWorkerJs(Array.from(fileMap.values())),
    updatedAt: now,
  });

  fileMap.set('pwa-192x192.png', {
    path: 'pwa-192x192.png',
    content: icons.icon192,
    isBinary: true,
    mimeType: 'image/png',
    updatedAt: now,
  });

  fileMap.set('pwa-512x512.png', {
    path: 'pwa-512x512.png',
    content: icons.icon512,
    isBinary: true,
    mimeType: 'image/png',
    updatedAt: now,
  });

  fileMap.set('pwa-maskable-512x512.png', {
    path: 'pwa-maskable-512x512.png',
    content: icons.maskable512,
    isBinary: true,
    mimeType: 'image/png',
    updatedAt: now,
  });

  fileMap.set('apple-touch-icon.png', {
    path: 'apple-touch-icon.png',
    content: icons.apple180,
    isBinary: true,
    mimeType: 'image/png',
    updatedAt: now,
  });

  const nextFiles = Array.from(fileMap.values()).sort((a, b) => {
    if (a.path === 'index.html') return -1;
    if (b.path === 'index.html') return 1;
    return a.path.localeCompare(b.path);
  });

  return { nextFiles, icons };
}

export const INSTALL_BUTTON_SNIPPET = `<!-- Aggiungi questo pulsante installazione PWA nel tuo index.html -->
<button id="pwaInstallBtn" hidden style="padding:10px 16px;border:none;border-radius:8px;background:#2563EB;color:#fff;font-weight:600;cursor:pointer;">
  Installa App
</button>
<script>
  let deferredPwaPrompt = null;
  const pwaBtn = document.getElementById('pwaInstallBtn');
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPwaPrompt = e;
    if (pwaBtn) pwaBtn.hidden = false;
  });
  if (pwaBtn) {
    pwaBtn.addEventListener('click', async () => {
      if (!deferredPwaPrompt) return;
      deferredPwaPrompt.prompt();
      await deferredPwaPrompt.userChoice;
      deferredPwaPrompt = null;
      pwaBtn.hidden = true;
    });
  }
</script>`;
