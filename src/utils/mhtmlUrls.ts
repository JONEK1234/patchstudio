import { sniffFontMagic, sniffImageMagic } from './fileSniffer';
import { sanitizeFilePath } from './patchEngine';
import { MIME_TO_EXT, decodeBytesToText, type MimePart } from './mhtmlMime';

export function decodeHtmlEntities(url: string): string {
  return url
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

export function isHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url.trim());
}

export function stripAccidentalRelativePrefix(url: string): string {
  // Some real-world sites emit malformed URLs like "./https://cdn.example.com/a.gif"
  return url.replace(/^(?:\.\/|\.\.\/)+(?=https?:\/\/)/i, '');
}

export function collapsePathnameSlashes(url: string): string {
  if (/^https?:\/\//i.test(url)) {
    return url.replace(/^(https?:\/\/[^/]+)(\/.*)$/i, (_m, origin: string, path: string) => {
      return `${origin}${path.replace(/\/{2,}/g, '/')}`;
    });
  }
  if (url.startsWith('//')) {
    return url.replace(/^(\/\/[^/]+)(\/.*)$/i, (_m, host: string, path: string) => {
      return `${host}${path.replace(/\/{2,}/g, '/')}`;
    });
  }
  return url.replace(/\/{2,}/g, '/');
}

export function extractUrlPathname(url: string): string | null {
  try {
    if (/^https?:\/\//i.test(url)) {
      const u = new URL(url);
      return `${u.pathname}${u.search}`;
    }
    if (url.startsWith('//')) {
      const u = new URL(`https:${url}`);
      return `${u.pathname}${u.search}`;
    }
  } catch {
    return null;
  }
  return null;
}

export function extractSafeBasename(url: string): string | null {
  if (!url || /^cid:/i.test(url) || /^(?:data:|blob:)/i.test(url)) return null;
  try {
    const clean = url.split('#')[0].split('?')[0];
    const base = decodeURIComponent(clean.split('/').pop() || '').trim().toLowerCase();
    if (!base || !base.includes('.')) return null;
    const stem = base.slice(0, base.lastIndexOf('.'));
    if (stem.length < 4) return null;
    if (/^(?:index|blank|spacer|pixel|transparent|placeholder|sprite|icon|logo|default|image|img)$/.test(stem)) {
      return null;
    }
    return base;
  } catch {
    return null;
  }
}

export function stripCssQuotes(raw: string): string {
  let out = decodeHtmlEntities(raw.trim());
  while (
    (out.startsWith('"') && out.endsWith('"')) ||
    (out.startsWith("'") && out.endsWith("'"))
  ) {
    out = out.slice(1, -1).trim();
  }
  return stripAccidentalRelativePrefix(out);
}

export function resolveUrlCandidate(rawRef: string, baseUrl: string): string {
  const decoded = stripCssQuotes(rawRef);
  if (!decoded || /^(data:|blob:|javascript:|mailto:|tel:|#)/i.test(decoded)) {
    return decoded;
  }
  if (/^cid:/i.test(decoded)) return decoded;
  if (/^https?:\/\//i.test(decoded)) return decoded;
  if (decoded.startsWith('//')) {
    try {
      const proto = isHttpUrl(baseUrl) ? new URL(baseUrl).protocol : 'https:';
      return `${proto}${decoded}`;
    } catch {
      return `https:${decoded}`;
    }
  }
  if (isHttpUrl(baseUrl)) {
    try {
      return new URL(decoded, baseUrl).href;
    } catch {
      return decoded;
    }
  }
  return decoded;
}

export function makeLookupKeys(url: string): string[] {
  const keys = new Set<string>();
  const clean = stripCssQuotes(url);
  if (!clean) return [];

  const addVariants = (candidate: string) => {
    if (!candidate) return;
    keys.add(candidate);
    keys.add(candidate.toLowerCase());
    const collapsed = collapsePathnameSlashes(candidate);
    if (collapsed !== candidate) {
      keys.add(collapsed);
      keys.add(collapsed.toLowerCase());
    }
  };

  addVariants(clean);

  const noHash = clean.split('#')[0];
  addVariants(noHash);

  try {
    const dec = decodeURI(noHash);
    addVariants(dec);
  } catch {
    // ignore malformed URI
  }

  // Protocol-agnostic keys (matches http:// vs https:// vs //)
  if (/^https?:\/\//i.test(noHash)) {
    const protoLess = noHash.replace(/^https?:\/\//i, '//');
    addVariants(protoLess);
  } else if (noHash.startsWith('//')) {
    addVariants(`https:${noHash}`);
    addVariants(`http:${noHash}`);
  }

  // Pathname keys for HTTP(S) URLs so root-relative CSS url("/img/...") matches even when CSS came from cid:
  const pathnameWithQuery = extractUrlPathname(noHash);
  if (pathnameWithQuery && pathnameWithQuery.length > 1 && pathnameWithQuery !== '/') {
    addVariants(pathnameWithQuery);
    if (pathnameWithQuery.startsWith('/')) {
      addVariants(pathnameWithQuery.slice(1));
    }
    const pathnameOnly = pathnameWithQuery.split('?')[0];
    if (pathnameOnly && pathnameOnly.length > 1 && pathnameOnly !== '/') {
      const hasFileExt = /\.[a-z0-9]{2,6}$/i.test(pathnameOnly);
      const hasDepth = pathnameOnly.split('/').filter(Boolean).length >= 2;
      if (hasFileExt && hasDepth) {
        addVariants(pathnameOnly);
        addVariants(pathnameOnly.slice(1));
      }
    }
  }

  return Array.from(keys);
}

export function inferExtension(part: MimePart, bytes?: Uint8Array, fallback = 'bin'): string {
  if (bytes) {
    const fontMagic = sniffFontMagic(bytes);
    if (fontMagic) return fontMagic.ext;
    const imgMagic = sniffImageMagic(bytes);
    if (imgMagic) return imgMagic.ext;
  }
  const fromMime = MIME_TO_EXT[part.mimeType];
  if (fromMime) return fromMime;
  if (part.contentLocation) {
    const clean = part.contentLocation.split('?')[0].split('#')[0];
    const base = clean.split('/').pop() || '';
    const dot = base.lastIndexOf('.');
    if (dot > 0) {
      const ext = base.slice(dot + 1).toLowerCase();
      if (/^[a-z0-9]{2,5}$/.test(ext)) return ext;
    }
  }
  return fallback;
}

export function buildSafeAssetPath(
  folder: string,
  prefix: string,
  index: number,
  location: string,
  ext: string,
  usedPaths: Set<string>
): string {
  let stem = '';
  if (location && !/^cid:/i.test(location)) {
    try {
      const cleanLoc = location.split('?')[0].split('#')[0];
      const rawBase = decodeURIComponent(cleanLoc.split('/').pop() || '');
      const noExt = rawBase.replace(/\.[a-z0-9]{1,6}$/i, '');
      stem = noExt
        .toLowerCase()
        .replace(/[^a-z0-9_-]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 28);
    } catch {
      stem = '';
    }
  }
  const baseName = stem ? `${stem}_${index}` : `${prefix}_${index}`;
  let candidate = `${folder}/${baseName}.${ext}`;
  let dedupe = 2;
  while (usedPaths.has(candidate)) {
    candidate = `${folder}/${baseName}_${dedupe}.${ext}`;
    dedupe++;
  }
  usedPaths.add(candidate);
  return sanitizeFilePath(candidate) || `${folder}/${prefix}_${index}.${ext}`;
}

export function isSvgBytes(bytes: Uint8Array, mime: string, location: string): boolean {
  if (mime === 'image/svg+xml') return true;
  if (/\.svg(?:[?#]|$)/i.test(location)) return true;
  if (bytes.byteLength > 0 && bytes.byteLength < 2 * 1024 * 1024) {
    const head = decodeBytesToText(bytes.subarray(0, 256), 'utf-8').trimStart();
    if (/^<svg[\s>]/i.test(head) || /^<\?xml[\s\S]{0,180}<svg[\s>]/i.test(head)) return true;
  }
  return false;
}

export function isImagePart(part: MimePart, bytes: Uint8Array): boolean {
  if (part.mimeType.startsWith('image/')) return true;
  if (sniffImageMagic(bytes)) return true;
  if (isSvgBytes(bytes, part.mimeType, part.contentLocation)) return true;
  if (
    part.mimeType === 'application/octet-stream' &&
    /\.(png|jpe?g|webp|gif|svg|ico|bmp|avif|heic|tiff)(?:[?#]|$)/i.test(part.contentLocation)
  ) {
    return true;
  }
  return false;
}

export function isFontPart(part: MimePart, bytes: Uint8Array): boolean {
  if (sniffFontMagic(bytes)) return true;
  if (
    part.mimeType.startsWith('font/') ||
    part.mimeType.includes('font-woff') ||
    part.mimeType.includes('font-ttf') ||
    part.mimeType.includes('font-otf') ||
    part.mimeType === 'application/vnd.ms-fontobject'
  ) {
    return true;
  }
  return /\.(woff2?|ttf|otf|eot)(?:[?#]|$)/i.test(part.contentLocation);
}

export function escapeStyleClose(css: string): string {
  return css.replace(/<\/style>/gi, '<\\/style>');
}

export function isMeaningfullyEmptyCss(css: string): boolean {
  const stripped = css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@charset\s+[^;]+;/gi, '')
    .trim();
  return stripped.length === 0;
}

export const LAZY_IMAGE_ATTRS = [
  'data-pagespeed-lazy-src',
  'data-lazy-src',
  'data-src',
  'data-original',
  'data-hi-res-src',
  'data-echo',
  'data-unveil',
  'data-image',
];

export function isPlaceholderImageSrc(
  rawSrc: string,
  tinyPlaceholderPaths: Set<string>
): boolean {
  const src = rawSrc.trim();
  if (!src) return true;
  if (tinyPlaceholderPaths.has(src)) return true;
  if (/^data:image\/gif;base64,R0lGODlhAQAB/i.test(src)) return true;
  if (/^data:image\/svg\+xml[^,]*,\s*(?:%3Csvg[^>]*%3E\s*%3C\/svg%3E|<svg[^>]*>\s*<\/svg>)/i.test(src)) {
    return true;
  }
  if (/(?:^|\/)(?:blank|spacer|pixel|transparent|1x1|placeholder|1_jibnmqyl)[^/]*\.(?:gif|png|webp|svg)(?:[?#]|$)/i.test(src)) {
    return true;
  }
  return false;
}

/**
 * Strips offline-incompatible executable scripts and security/redirect tags from MHTML
 * snapshots so frameworks like Angular/React don't overwrite or blank the captured DOM.
 */
export function sanitizeOfflineHtml(html: string): string {
  let out = html;
  // Remove executable <script> tags (preserve harmless JSON-LD structured data if needed)
  out = out.replace(
    /<script\b([^>]*)>[\s\S]*?<\/script>/gi,
    (full, attrs: string) => {
      if (/type=["']application\/ld\+json["']/i.test(attrs)) return full;
      return '';
    }
  );
  // Remove self-closing script / preload script / modulepreload / refresh / CSP tags
  out = out.replace(/<script\b[^>]*\/>/gi, '');
  out = out.replace(/<meta\s+[^>]*http-equiv=["'](?:Content-Security-Policy|refresh)["'][^>]*>/gi, '');
  out = out.replace(/<link\b[^>]*rel=["'](?:modulepreload|manifest|prefetch)["'][^>]*>/gi, '');
  out = out.replace(/<link\b[^>]*as=["']script["'][^>]*>/gi, '');
  return out;
}

/**
 * Parses a browser-saved offline .mhtml / .mht archive (Chrome, Edge, Opera, Brave, Samsung Internet)
 * — including extensionless downloads — into a clean, immediately viewable index.html with all CSS
 * inlined in exact cascade order and all embedded images extracted cleanly into assets/*.
 */
