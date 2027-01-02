const GITHUB_API_TIMEOUT_MS = 25000;

export function sanitizeRepoFilePath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('\0')) return null;
  if (cleaned.split('/').some((s) => s === '..' || s === '.' || s === '')) return null;
  if (!/^[a-zA-Z0-9._\-/]+$/.test(cleaned)) return null;
  return cleaned;
}

export function isExcludedFromRepoPush(cleanPath: string): boolean {
  const lower = cleanPath.toLowerCase();
  return (
    /(^|\/)assets\/aistudio(\/|$)/.test(lower) ||
    /(^|\/)\.aistudio(\/|$)/.test(lower) ||
    /(^|\/)\.tempmediastorage(\/|$)/.test(lower) ||
    /(^|\/)\.system_generated(\/|$)/.test(lower) ||
    /(^|\/)__macosx(\/|$)/.test(lower) ||
    /(^|\/)node_modules(\/|$)/.test(lower) ||
    /^dist-single(\/|$)/.test(lower) ||
    /^dist(\/|$)/.test(lower)
  );
}

export function utf8ToBase64(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64');
}

export function extractRawBase64(dataUrl: string): string {
  const idx = dataUrl.indexOf(',');
  return idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
}

export function buildVercelConfigJson(): string {
  return JSON.stringify(
    {
      functions: {
        'api/preview/bundle.ts': {
          maxDuration: 30,
          includeFiles: 'node_modules/{react,react-dom,scheduler,lucide-react,esbuild,@esbuild}/**',
        },
      },
      rewrites: [
        {
          source: '/api/(.*)',
          destination: '/api/$1',
        },
        {
          source: '/(.*)',
          destination: '/index.html',
        },
      ],
      headers: [
        {
          source: '/sw.js',
          headers: [
            { key: 'Content-Type', value: 'application/javascript; charset=utf-8' },
            { key: 'Cache-Control', value: 'public, max-age=0, must-revalidate' },
            { key: 'Service-Worker-Allowed', value: '/' },
          ],
        },
        {
          source: '/manifest.json',
          headers: [
            { key: 'Content-Type', value: 'application/manifest+json; charset=utf-8' },
            { key: 'Cache-Control', value: 'public, max-age=0, must-revalidate' },
          ],
        },
        {
          source: '/manifest.webmanifest',
          headers: [
            { key: 'Content-Type', value: 'application/manifest+json; charset=utf-8' },
            { key: 'Cache-Control', value: 'public, max-age=0, must-revalidate' },
          ],
        },
        {
          source: '/pwa-192x192.png',
          headers: [
            { key: 'Content-Type', value: 'image/png' },
            { key: 'Cache-Control', value: 'public, max-age=86400' },
          ],
        },
        {
          source: '/pwa-512x512.png',
          headers: [
            { key: 'Content-Type', value: 'image/png' },
            { key: 'Cache-Control', value: 'public, max-age=86400' },
          ],
        },
        {
          source: '/pwa-maskable-512x512.png',
          headers: [
            { key: 'Content-Type', value: 'image/png' },
            { key: 'Cache-Control', value: 'public, max-age=86400' },
          ],
        },
        {
          source: '/apple-touch-icon.png',
          headers: [
            { key: 'Content-Type', value: 'image/png' },
            { key: 'Cache-Control', value: 'public, max-age=86400' },
          ],
        },
        {
          source: '/icon.svg',
          headers: [
            { key: 'Content-Type', value: 'image/svg+xml' },
            { key: 'Cache-Control', value: 'public, max-age=86400' },
          ],
        },
        {
          source: '/assets/(.*)',
          headers: [
            { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
          ],
        },
      ],
    },
    null,
    2
  );
}

export async function ghApiFetch<T>(token: string, apiPath: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`https://api.github.com${apiPath}`, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'PatchStudio',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers || {}),
    },
  });

  if (!res.ok) {
    let message = `Errore GitHub (${res.status})`;
    try {
      const data = (await res.json()) as { message?: string };
      if (data.message) message = `${data.message} (${res.status})`;
    } catch {
      // keep fallback
    }
    const err = new Error(message) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }

  return res.json() as Promise<T>;
}
