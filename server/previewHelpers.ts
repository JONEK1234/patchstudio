import { createRequire } from 'node:module';
import path from 'node:path';

export interface PreviewInputFile {
  path: string;
  content: string;
  isBinary?: boolean;
  mimeType?: string;
}

export interface BundlePreviewResult {
  ok: boolean;
  html?: string;
  error?: string;
  warnings: string[];
  stubbedPackages: string[];
  durationMs: number;
}

export const MAX_FILES = 500;
const RUNTIME_REQUIRE = createRequire(import.meta.url);

export const IMAGE_EXTS = new Set([
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'ico', 'avif', 'bmp',
]);

export const CODE_EXTS = ['.tsx', '.ts', '.jsx', '.js', '.mjs', '.cjs'];

export const KNOWN_RUNTIME_MAP = new Map<string, string>([
  ['react', RUNTIME_REQUIRE.resolve('react')],
  ['react-dom', RUNTIME_REQUIRE.resolve('react-dom')],
  ['react-dom/client', RUNTIME_REQUIRE.resolve('react-dom/client')],
  ['react/jsx-runtime', RUNTIME_REQUIRE.resolve('react/jsx-runtime')],
  ['react/jsx-dev-runtime', RUNTIME_REQUIRE.resolve('react/jsx-dev-runtime')],
  ['scheduler', RUNTIME_REQUIRE.resolve('scheduler')],
]);

export const LUCIDE_RESOLVED_PATH = RUNTIME_REQUIRE.resolve('lucide-react');

function getLucideExports(): Set<string> {
  try {
    // Load the CJS export keys once so we know which icons truly exist in the installed version
    const mod = RUNTIME_REQUIRE('lucide-react') as Record<string, unknown>;
    return new Set(Object.keys(mod));
  } catch {
    return new Set();
  }
}

export const LUCIDE_EXPORT_SET = getLucideExports();

export function sanitizeVirtualPath(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .trim()
    .split('?')[0]
    .split('#')[0]
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('\0')) return null;
  if (cleaned.split('/').some((seg) => seg === '..' || seg === '.' || seg === '')) return null;
  return cleaned;
}

export function isSkippedForBundle(p: string): boolean {
  const lower = p.toLowerCase();
  return (
    /(^|\/)\.aistudio(\/|$)/.test(lower) ||
    /(^|\/)\.tempmediastorage(\/|$)/.test(lower) ||
    /(^|\/)\.system_generated(\/|$)/.test(lower) ||
    /(^|\/)node_modules(\/|$)/.test(lower) ||
    /(^|\/)\.git(\/|$)/.test(lower) ||
    /(^|\/)(dist|build)(\/|$)/.test(lower) ||
    lower.endsWith('.d.ts') ||
    /(^|\/)vite\.config\./.test(lower) ||
    /(^|\/)postcss\.config\./.test(lower) ||
    /(^|\/)tailwind\.config\./.test(lower) ||
    /(^|\/)server\.(ts|js|mjs|cjs)$/.test(lower) ||
    /(^|\/)workbox-[a-z0-9_-]+\.js$/.test(lower) ||
    /(^|\/)registersw\.js$/.test(lower)
  );
}

export function getExt(p: string): string {
  const base = p.split('/').pop() || p;
  const idx = base.lastIndexOf('.');
  return idx > 0 ? base.slice(idx + 1).toLowerCase() : '';
}

export function escapeScriptClose(js: string): string {
  return js.replace(/<\/script>/gi, '<\\/script>');
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function stripTailwindDirectivesForBrowser(css: string): string {
  return css
    .replace(/@import\s+["']tailwindcss["']\s*;/gi, '')
    .replace(/@import\s+["']tailwindcss\/[^"']+["']\s*;/gi, '')
    .replace(/@custom-variant\s+[^;]+;/gi, '')
    .replace(/@source\s+[^;]+;/gi, '')
    .replace(/@plugin\s+[^;]+;/gi, '')
    .replace(/@theme(?:\s+inline)?\s*\{/gi, ':root {');
}

/**
 * Resolves a relative/alias specifier against the in-memory virtual project files.
 */
export function resolveVirtualFile(
  specifier: string,
  importerPath: string,
  fileMap: Map<string, PreviewInputFile>
): string | null {
  const cleanSpec = specifier.split('?')[0].split('#')[0];
  let candidate: string;

  if (cleanSpec.startsWith('@/')) {
    candidate = cleanSpec.slice(2);
    if (!fileMap.has(candidate) && !fileMap.has(`src/${candidate}`)) {
      // Vite templates often map @/ to repo root or src/
      const srcTry = resolveWithExtensions(`src/${candidate}`, fileMap);
      if (srcTry) return srcTry;
    }
  } else if (cleanSpec.startsWith('/')) {
    candidate = cleanSpec.replace(/^\/+/, '');
    if (candidate.startsWith('public/')) {
      candidate = candidate.slice('public/'.length);
    }
  } else if (cleanSpec.startsWith('./') || cleanSpec.startsWith('../')) {
    const dir = importerPath ? path.posix.dirname(importerPath) : '';
    candidate = path.posix.normalize(dir ? path.posix.join(dir, cleanSpec) : cleanSpec);
  } else {
    return null;
  }

  return resolveWithExtensions(candidate, fileMap);
}

export function resolveWithExtensions(
  base: string,
  fileMap: Map<string, PreviewInputFile>
): string | null {
  const cleaned = sanitizeVirtualPath(base);
  if (!cleaned) return null;

  const tryKeys = [
    cleaned,
    `public/${cleaned}`,
    ...CODE_EXTS.map((ext) => `${cleaned}${ext}`),
    ...CODE_EXTS.map((ext) => `${cleaned}/index${ext}`),
    `${cleaned}.json`,
  ];

  for (const key of tryKeys) {
    if (fileMap.has(key)) return key;
  }

  // Case-insensitive fallback for mismatched import casing
  const lowerTarget = cleaned.toLowerCase();
  for (const existing of fileMap.keys()) {
    const el = existing.toLowerCase();
    if (el === lowerTarget || el === `public/${lowerTarget}`) return existing;
    for (const ext of CODE_EXTS) {
      if (el === `${lowerTarget}${ext}` || el === `${lowerTarget}/index${ext}`) return existing;
    }
  }

  return null;
}

/**
 * Scans project code to collect named imports requested from a specific bare package
 * so our safe fallback stubs can export exact matching symbols without breaking static ES imports.
 */
