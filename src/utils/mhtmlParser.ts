import { ProjectFile } from '../types';
import { looksLikeHtmlContent, sniffFontMagic, sniffImageMagic } from './fileSniffer';
import { sanitizeFilePath } from './patchEngine';

export interface MhtmlParseResult {
  files: ProjectFile[];
  title: string;
  sourceUrl?: string;
  imageCount: number;
  cssCount: number;
  fontCount: number;
  frameCount: number;
}

interface MimePart {
  headers: Map<string, string>;
  contentType: string;
  mimeType: string;
  charset: string;
  transferEncoding: string;
  contentLocation: string;
  contentId: string;
  rawBody: string; // byte-exact latin1 string
}

const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/pjpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
  'image/x-icon': 'ico',
  'image/vnd.microsoft.icon': 'ico',
  'image/bmp': 'bmp',
  'image/avif': 'avif',
  'image/tiff': 'tiff',
  'image/heic': 'heic',
  'text/css': 'css',
  'text/html': 'html',
  'text/javascript': 'js',
  'application/javascript': 'js',
  'font/woff2': 'woff2',
  'font/woff': 'woff',
  'font/ttf': 'ttf',
  'font/otf': 'otf',
  'application/font-woff2': 'woff2',
  'application/font-woff': 'woff',
  'application/x-font-woff': 'woff',
  'application/x-font-ttf': 'ttf',
  'application/vnd.ms-fontobject': 'eot',
};

export function isMhtmlFileName(name: string): boolean {
  return /\.(mhtml|mht)$/i.test(name.trim());
}

/**
 * Losslessly converts an ArrayBuffer into a 1-byte-per-char Latin-1 string
 * so MIME boundary splitting and quoted-printable byte decoding are exact.
 */
function bufferToBinaryString(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return chunks.join('');
}

function binaryStringToBytes(str: string): Uint8Array {
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    bytes[i] = str.charCodeAt(i) & 0xff;
  }
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(chunks.join(''));
}

function decodeQuotedPrintableToBytes(raw: string): Uint8Array {
  const unfolded = raw.replace(/=\r?\n|=\r/g, '');
  const out: number[] = [];
  const len = unfolded.length;

  for (let i = 0; i < len; i++) {
    const ch = unfolded[i];
    if (ch === '=' && i + 2 < len) {
      const h1 = unfolded[i + 1];
      const h2 = unfolded[i + 2];
      if (/^[0-9A-Fa-f]$/.test(h1) && /^[0-9A-Fa-f]$/.test(h2)) {
        out.push(parseInt(h1 + h2, 16));
        i += 2;
        continue;
      }
    }
    out.push(unfolded.charCodeAt(i) & 0xff);
  }
  return new Uint8Array(out);
}

function decodeBase64ToBytes(raw: string): Uint8Array {
  const cleaned = raw.replace(/\s+/g, '');
  if (!cleaned) return new Uint8Array(0);
  try {
    return binaryStringToBytes(atob(cleaned));
  } catch {
    const padded = cleaned.replace(/[^A-Za-z0-9+/=]/g, '');
    const mod = padded.length % 4;
    const fixed = mod === 0 ? padded : padded + '='.repeat(4 - mod);
    try {
      return binaryStringToBytes(atob(fixed));
    } catch {
      return new Uint8Array(0);
    }
  }
}

function normalizeCharset(raw: string): string {
  const c = raw.trim().toLowerCase().replace(/^["']|["']$/g, '');
  if (!c) return 'utf-8';
  if (c === 'utf8' || c === 'utf-8') return 'utf-8';
  if (c === 'latin1' || c === 'iso8859-1' || c === 'iso-8859-1') return 'iso-8859-1';
  if (c === 'win-1252' || c === 'cp1252' || c === 'windows-1252') return 'windows-1252';
  return c;
}

function decodeBytesToText(bytes: Uint8Array, charset: string): string {
  const norm = normalizeCharset(charset);
  try {
    return new TextDecoder(norm).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

function decodePartBytes(part: MimePart): Uint8Array {
  const enc = part.transferEncoding;
  if (enc === 'base64') return decodeBase64ToBytes(part.rawBody);
  if (enc === 'quoted-printable') return decodeQuotedPrintableToBytes(part.rawBody);
  return binaryStringToBytes(part.rawBody);
}

function decodeMimeEncodedWord(value: string): string {
  return value.replace(
    /=\?([^?]+)\?([BbQq])\?([^?]+)\?=/g,
    (_m, charset: string, encoding: string, encoded: string) => {
      try {
        if (encoding.toUpperCase() === 'B') {
          return decodeBytesToText(decodeBase64ToBytes(encoded), charset);
        }
        const qNorm = encoded.replace(/_/g, ' ');
        return decodeBytesToText(decodeQuotedPrintableToBytes(qNorm), charset);
      } catch {
        return encoded;
      }
    }
  );
}

function parseHeaders(headerBlock: string): Map<string, string> {
  const map = new Map<string, string>();
  const lines = headerBlock.split(/\r?\n/);
  let lastKey = '';

  for (const line of lines) {
    if ((line.startsWith(' ') || line.startsWith('\t')) && lastKey) {
      map.set(lastKey, (map.get(lastKey) || '') + ' ' + line.trim());
      continue;
    }
    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) continue;
    const key = line.slice(0, colonIdx).trim().toLowerCase();
    const val = line.slice(colonIdx + 1).trim();
    map.set(key, val);
    lastKey = key;
  }

  return map;
}

function extractHeaderParam(headerVal: string, paramName: string): string {
  const re = new RegExp(`(?:^|;)\\s*${paramName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^;\\s]*))`, 'i');
  const m = re.exec(headerVal);
  if (!m) return '';
  return (m[1] ?? m[2] ?? m[3] ?? '').trim();
}

function splitHeaderAndBody(raw: string): { headerText: string; bodyText: string } {
  const crlf = raw.indexOf('\r\n\r\n');
  const lf = raw.indexOf('\n\n');
  if (crlf !== -1 && (lf === -1 || crlf < lf)) {
    return { headerText: raw.slice(0, crlf), bodyText: raw.slice(crlf + 4) };
  }
  if (lf !== -1) {
    return { headerText: raw.slice(0, lf), bodyText: raw.slice(lf + 2) };
  }
  return { headerText: '', bodyText: raw };
}

function parsePart(rawChunk: string): MimePart | null {
  const trimmed = rawChunk.replace(/^\r?\n/, '');
  if (!trimmed.trim()) return null;
  const { headerText, bodyText } = splitHeaderAndBody(trimmed);
  if (!headerText) return null;

  const headers = parseHeaders(headerText);
  const contentType = headers.get('content-type') || 'text/plain';
  const mimeType = contentType.split(';')[0].trim().toLowerCase();
  const charset = extractHeaderParam(contentType, 'charset') || 'utf-8';
  const transferEncoding = (headers.get('content-transfer-encoding') || '7bit')
    .trim()
    .toLowerCase();
  const contentLocation = (headers.get('content-location') || '').replace(/\s+/g, '').trim();
  const rawCid = (headers.get('content-id') || '').trim();
  const contentId = rawCid.replace(/^<|>$/g, '').trim();

  const rawBody = bodyText.replace(/\r?\n$/, '');

  return {
    headers,
    contentType,
    mimeType,
    charset,
    transferEncoding,
    contentLocation,
    contentId,
    rawBody,
  };
}

function decodeHtmlEntities(url: string): string {
  return url
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&#x27;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>');
}

function isHttpUrl(url: string): boolean {
  return /^https?:\/\//i.test(url.trim());
}

function stripAccidentalRelativePrefix(url: string): string {
  // Some real-world sites emit malformed URLs like "./https://cdn.example.com/a.gif"
  return url.replace(/^(?:\.\/|\.\.\/)+(?=https?:\/\/)/i, '');
}

function collapsePathnameSlashes(url: string): string {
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

function extractUrlPathname(url: string): string | null {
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

function extractSafeBasename(url: string): string | null {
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

function stripCssQuotes(raw: string): string {
  let out = decodeHtmlEntities(raw.trim());
  while (
    (out.startsWith('"') && out.endsWith('"')) ||
    (out.startsWith("'") && out.endsWith("'"))
  ) {
    out = out.slice(1, -1).trim();
  }
  return stripAccidentalRelativePrefix(out);
}

function resolveUrlCandidate(rawRef: string, baseUrl: string): string {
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

function makeLookupKeys(url: string): string[] {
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

function inferExtension(part: MimePart, bytes?: Uint8Array, fallback = 'bin'): string {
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

function buildSafeAssetPath(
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

function isSvgBytes(bytes: Uint8Array, mime: string, location: string): boolean {
  if (mime === 'image/svg+xml') return true;
  if (/\.svg(?:[?#]|$)/i.test(location)) return true;
  if (bytes.byteLength > 0 && bytes.byteLength < 2 * 1024 * 1024) {
    const head = decodeBytesToText(bytes.subarray(0, 256), 'utf-8').trimStart();
    if (/^<svg[\s>]/i.test(head) || /^<\?xml[\s\S]{0,180}<svg[\s>]/i.test(head)) return true;
  }
  return false;
}

function isImagePart(part: MimePart, bytes: Uint8Array): boolean {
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

function isFontPart(part: MimePart, bytes: Uint8Array): boolean {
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

function escapeStyleClose(css: string): string {
  return css.replace(/<\/style>/gi, '<\\/style>');
}

function isMeaningfullyEmptyCss(css: string): boolean {
  const stripped = css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/@charset\s+[^;]+;/gi, '')
    .trim();
  return stripped.length === 0;
}

const LAZY_IMAGE_ATTRS = [
  'data-pagespeed-lazy-src',
  'data-lazy-src',
  'data-src',
  'data-original',
  'data-hi-res-src',
  'data-echo',
  'data-unveil',
  'data-image',
];

function isPlaceholderImageSrc(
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
function sanitizeOfflineHtml(html: string): string {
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
export async function parseMhtmlFile(
  file: File,
  onProgress?: (label: string) => void
): Promise<MhtmlParseResult> {
  onProgress?.(`Lettura ${file.name}...`);
  const buffer = await file.arrayBuffer();
  const raw = bufferToBinaryString(buffer);
  const { headerText, bodyText } = splitHeaderAndBody(raw);

  const rootHeaders = parseHeaders(headerText);
  const rootContentType = rootHeaders.get('content-type') || '';
  let boundary = extractHeaderParam(rootContentType, 'boundary');

  if (!boundary) {
    // Fallback: sniff Chrome/Edge/Samsung multipart boundary marker even if root preamble is missing
    const sniff = raw.match(/(?:^|\r?\n)--([^\r\n]{6,120})\r?\nContent-(?:Type|Transfer-Encoding|Location|ID):/i);
    if (sniff) boundary = sniff[1].trim();
  }

  if (!boundary) {
    // Treat as raw HTML if someone saved a plain HTML page without extension or as .mht
    const htmlFallback = decodeBytesToText(new Uint8Array(buffer), 'utf-8');
    if (!looksLikeHtmlContent(htmlFallback) && htmlFallback.trim().length === 0) {
      throw new Error('File vuoto o non leggibile.');
    }
    const titleMatch = htmlFallback.match(/<title[^>]*>([^<]+)<\/title>/i);
    return {
      files: [
        {
          path: 'index.html',
          content: htmlFallback,
          sizeBytes: buffer.byteLength,
          updatedAt: Date.now(),
        },
      ],
      title: (titleMatch?.[1] || file.name.replace(/\.(mhtml|mht)$/i, '')).trim(),
      imageCount: 0,
      cssCount: 0,
      fontCount: 0,
      frameCount: 0,
    };
  }

  onProgress?.('Estrazione risorse della pagina offline...');
  const delimiter = `--${boundary}`;
  const rawSegments = raw.split(delimiter);
  const parts: MimePart[] = [];

  for (let i = 1; i < rawSegments.length; i++) {
    const seg = rawSegments[i];
    if (seg.startsWith('--')) break; // Closing boundary "--boundary--"
    const parsed = parsePart(seg);
    if (parsed) parts.push(parsed);
  }

  // Secondary check in case split on bodyText yields cleaner results
  if (parts.length === 0) {
    const bodySegs = bodyText.split(delimiter);
    for (let i = 1; i < bodySegs.length; i++) {
      const seg = bodySegs[i];
      if (seg.startsWith('--')) break;
      const parsed = parsePart(seg);
      if (parsed) parts.push(parsed);
    }
  }

  if (parts.length === 0) {
    throw new Error('Archivio MHTML vuoto o non valido.');
  }

  const snapshotUrl = (rootHeaders.get('snapshot-content-location') || '').replace(/\s+/g, '').trim();
  const subjectHeader = rootHeaders.get('subject') || '';
  const decodedSubject = subjectHeader ? decodeMimeEncodedWord(subjectHeader) : '';

  // Find the main HTML document part
  const mainHtmlPart =
    (snapshotUrl &&
      parts.find(
        (p) =>
          p.mimeType === 'text/html' &&
          p.contentLocation &&
          p.contentLocation.split('#')[0] === snapshotUrl.split('#')[0]
      )) ||
    parts.find((p) => p.mimeType === 'text/html') ||
    parts.find((p) => p.mimeType === 'application/xhtml+xml');

  if (!mainHtmlPart) {
    throw new Error('Nessuna pagina HTML trovata nell’archivio offline.');
  }

  const baseUrl = isHttpUrl(mainHtmlPart.contentLocation)
    ? mainHtmlPart.contentLocation
    : isHttpUrl(snapshotUrl)
      ? snapshotUrl
      : mainHtmlPart.contentLocation || snapshotUrl || '';
  const httpPageBase = isHttpUrl(baseUrl) ? baseUrl : isHttpUrl(snapshotUrl) ? snapshotUrl : '';
  const now = Date.now();
  const outputFiles: ProjectFile[] = [];
  const usedPaths = new Set<string>(['index.html']);

  const imagePathMap = new Map<string, string>(); // images -> assets/...
  const fontDataUrlMap = new Map<string, string>(); // fonts -> data:...
  const imageBasenameMap = new Map<string, string | null>(); // unique basename fallback
  const fontBasenameMap = new Map<string, string | null>(); // unique basename fallback
  const tinyPlaceholderPaths = new Set<string>(); // 1x1 tracking/lazy GIF/PNG assets
  const cssMap = new Map<string, { id: number; content: string; baseUrl: string }>(); // lookup -> css item
  const cssItems: Array<{ id: number; rawCss: string; baseUrl: string; rewritten: string }> = [];
  const emptyCssLookup = new Set<string>();

  const registerBasename = (map: Map<string, string | null>, loc: string, value: string) => {
    const base = extractSafeBasename(loc);
    if (!base) return;
    if (!map.has(base)) {
      map.set(base, value);
    } else if (map.get(base) !== value) {
      map.set(base, null); // ambiguous collision — do not use fallback
    }
  };

  interface SubFrameEntry {
    id: number;
    part: MimePart;
    rawHtml: string;
    baseUrl: string;
    hasMeaningfulContent: boolean;
    outputPath?: string;
    used: boolean;
  }

  const subFrameMap = new Map<string, SubFrameEntry>();
  const subFrameList: SubFrameEntry[] = [];

  let imageCount = 0;
  let cssCount = 0;
  let fontCount = 0;
  let frameCount = 0;

  // Pass 1: Extract images (to assets/), fonts (to data URLs), stylesheets, and nested HTML sub-frames
  for (const part of parts) {
    if (part === mainHtmlPart) continue;

    // Nested HTML sub-frames (e.g. Chrome MHTML saved <iframe> documents!)
    if (part.mimeType === 'text/html' || part.mimeType === 'application/xhtml+xml') {
      const bytes = decodePartBytes(part);
      const rawHtml = decodeBytesToText(bytes, part.charset);
      if (!rawHtml.trim()) continue;
      const bodyOnly = rawHtml.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1] ?? rawHtml;
      const strippedText = bodyOnly
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
        .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
        .replace(/<[^>]+>/g, '')
        .replace(/\s+/g, '')
        .trim();
      const hasMediaOrUi = /<(?:img|svg|canvas|button|input|textarea|select|iframe)\b/i.test(bodyOnly);
      const entry: SubFrameEntry = {
        id: subFrameList.length + 1,
        part,
        rawHtml,
        baseUrl: isHttpUrl(part.contentLocation) ? part.contentLocation : httpPageBase || baseUrl,
        hasMeaningfulContent: strippedText.length > 0 || hasMediaOrUi,
        used: false,
      };
      subFrameList.push(entry);
      if (part.contentLocation) {
        for (const k of makeLookupKeys(part.contentLocation)) {
          subFrameMap.set(k, entry);
        }
      }
      if (part.contentId) {
        subFrameMap.set(`cid:${part.contentId}`, entry);
        subFrameMap.set(`cid:${part.contentId.toLowerCase()}`, entry);
      }
      continue;
    }

    // CSS stylesheets
    if (part.mimeType === 'text/css') {
      const bytes = decodePartBytes(part);
      const rawCss = decodeBytesToText(bytes, part.charset);
      if (isMeaningfullyEmptyCss(rawCss)) {
        if (part.contentLocation) {
          for (const k of makeLookupKeys(part.contentLocation)) emptyCssLookup.add(k);
        }
        if (part.contentId) {
          emptyCssLookup.add(`cid:${part.contentId}`);
          emptyCssLookup.add(`cid:${part.contentId.toLowerCase()}`);
        }
        continue;
      }
      cssCount++;
      // CRITICAL: Never use cid:css-...@mhtml.blink as baseUrl — fall back to the real HTTP page URL
      // so root-relative url("/img/...") resolves against the original site instead of failing.
      const cssEffectiveBase = isHttpUrl(part.contentLocation)
        ? part.contentLocation
        : httpPageBase || baseUrl;
      const item = {
        id: cssCount,
        rawCss,
        baseUrl: cssEffectiveBase,
        rewritten: rawCss,
      };
      cssItems.push(item);

      const mapEntry = { id: item.id, content: rawCss, baseUrl: item.baseUrl };
      if (part.contentLocation) {
        for (const k of makeLookupKeys(part.contentLocation)) {
          cssMap.set(k, mapEntry);
        }
      }
      if (part.contentId) {
        cssMap.set(`cid:${part.contentId}`, mapEntry);
        cssMap.set(`cid:${part.contentId.toLowerCase()}`, mapEntry);
      }
      continue;
    }

    const bytes = decodePartBytes(part);
    if (bytes.byteLength === 0) continue;

    // Embedded fonts (checked with magic bytes so extensionless Google Fonts / Material Symbols match 100%!)
    if (isFontPart(part, bytes)) {
      fontCount++;
      const fontMagic = sniffFontMagic(bytes);
      const ext = fontMagic?.ext || inferExtension(part, bytes, 'woff2');
      const mime =
        fontMagic?.mime ||
        (part.mimeType.includes('font')
          ? part.mimeType
          : ext === 'woff2'
            ? 'font/woff2'
            : ext === 'woff'
              ? 'font/woff'
              : ext === 'ttf'
                ? 'font/ttf'
                : ext === 'otf'
                  ? 'font/otf'
                  : 'application/octet-stream');
      const dataUrl = `data:${mime};base64,${bytesToBase64(bytes)}`;
      if (part.contentLocation) {
        for (const k of makeLookupKeys(part.contentLocation)) {
          fontDataUrlMap.set(k, dataUrl);
        }
        registerBasename(fontBasenameMap, part.contentLocation, dataUrl);
      }
      if (part.contentId) {
        fontDataUrlMap.set(`cid:${part.contentId}`, dataUrl);
        fontDataUrlMap.set(`cid:${part.contentId.toLowerCase()}`, dataUrl);
      }
      continue;
    }

    // Embedded images (raster + SVG, checked with magic bytes!)
    if (isImagePart(part, bytes)) {
      imageCount++;
      const imgMagic = sniffImageMagic(bytes);
      const isSvg = isSvgBytes(bytes, part.mimeType, part.contentLocation);
      const ext = isSvg ? 'svg' : imgMagic?.ext || inferExtension(part, bytes, 'png');
      const assetPath = buildSafeAssetPath(
        'assets',
        'img',
        imageCount,
        part.contentLocation,
        ext,
        usedPaths
      );

      if (isSvg) {
        const svgText = decodeBytesToText(bytes, part.charset);
        outputFiles.push({
          path: assetPath,
          content: svgText,
          sizeBytes: bytes.byteLength,
          updatedAt: now,
        });
      } else {
        const effectiveMime =
          imgMagic?.mime ||
          (part.mimeType.startsWith('image/')
            ? part.mimeType
            : ext === 'jpg'
              ? 'image/jpeg'
              : ext === 'webp'
                ? 'image/webp'
                : ext === 'gif'
                  ? 'image/gif'
                  : ext === 'ico'
                    ? 'image/x-icon'
                    : 'image/png');
        const dataUrl = `data:${effectiveMime};base64,${bytesToBase64(bytes)}`;
        outputFiles.push({
          path: assetPath,
          content: dataUrl,
          isBinary: true,
          mimeType: effectiveMime,
          sizeBytes: bytes.byteLength,
          updatedAt: now,
        });
      }

      if (!isSvg && bytes.byteLength <= 120 && (ext === 'gif' || ext === 'png' || ext === 'webp')) {
        tinyPlaceholderPaths.add(assetPath);
      }

      if (part.contentLocation) {
        for (const k of makeLookupKeys(part.contentLocation)) {
          imagePathMap.set(k, assetPath);
        }
        registerBasename(imageBasenameMap, part.contentLocation, assetPath);
      }
      if (part.contentId) {
        imagePathMap.set(`cid:${part.contentId}`, assetPath);
        imagePathMap.set(`cid:${part.contentId.toLowerCase()}`, assetPath);
      }
    }
  }

  const resolveAssetMapped = (
    rawRef: string,
    contextBase: string,
    preferFont = false
  ): string | null => {
    const clean = stripCssQuotes(rawRef);
    if (!clean || /^(data:|blob:|javascript:|mailto:|tel:|#)/i.test(clean)) return null;
    const effectiveContext = isHttpUrl(contextBase) ? contextBase : httpPageBase || contextBase;
    const candidates = new Set<string>(makeLookupKeys(clean));
    const resolved = resolveUrlCandidate(clean, effectiveContext);
    for (const k of makeLookupKeys(resolved)) candidates.add(k);

    for (const k of candidates) {
      if (preferFont && fontDataUrlMap.has(k)) return fontDataUrlMap.get(k)!;
      if (imagePathMap.has(k)) return imagePathMap.get(k)!;
      if (fontDataUrlMap.has(k)) return fontDataUrlMap.get(k)!;
    }

    // Unique basename fallback for real-world sites whose CSS urls omit CDN host or prefix
    const base = extractSafeBasename(resolved) || extractSafeBasename(clean);
    if (base) {
      if (preferFont && fontBasenameMap.get(base)) return fontBasenameMap.get(base)!;
      if (imageBasenameMap.get(base)) return imageBasenameMap.get(base)!;
      if (fontBasenameMap.get(base)) return fontBasenameMap.get(base)!;
    }
    return null;
  };

  const resolveCssMapped = (
    rawRef: string,
    contextBase: string
  ): { id: number; content: string; baseUrl: string } | null => {
    const clean = stripCssQuotes(rawRef);
    if (!clean || /^(data:|blob:|javascript:|#)/i.test(clean)) return null;
    const effectiveContext = isHttpUrl(contextBase) ? contextBase : httpPageBase || contextBase;
    const candidates = new Set<string>(makeLookupKeys(clean));
    const resolved = resolveUrlCandidate(clean, effectiveContext);
    for (const k of makeLookupKeys(resolved)) candidates.add(k);

    for (const k of candidates) {
      const hit = cssMap.get(k);
      if (hit) return hit;
    }
    return null;
  };

  const isEmptyCssRef = (rawRef: string, contextBase: string): boolean => {
    if (emptyCssLookup.size === 0) return false;
    const clean = stripCssQuotes(rawRef);
    if (!clean) return false;
    const effectiveContext = isHttpUrl(contextBase) ? contextBase : httpPageBase || contextBase;
    const candidates = makeLookupKeys(clean).concat(
      makeLookupKeys(resolveUrlCandidate(clean, effectiveContext))
    );
    return candidates.some((k) => emptyCssLookup.has(k));
  };

  const rewriteCssUrls = (css: string, cssBaseUrl: string, urlQuote = '"'): string => {
    const httpBase = isHttpUrl(cssBaseUrl) ? cssBaseUrl : httpPageBase;
    return css.replace(/url\(\s*([^)]+?)\s*\)/gi, (full, rawArg: string) => {
      const trimmed = stripCssQuotes(rawArg);
      if (!trimmed || /^(data:|blob:|#)/i.test(trimmed)) return full;
      const mapped = resolveAssetMapped(trimmed, httpBase || cssBaseUrl || baseUrl, true);
      if (mapped) return `url(${urlQuote}${mapped}${urlQuote})`;
      // Clean malformed "./https://..." or resolve un-embedded root-relative "/..." against original site
      if (isHttpUrl(trimmed) && rawArg.includes('./http')) {
        return `url(${urlQuote}${trimmed}${urlQuote})`;
      }
      if (httpBase && trimmed.startsWith('/') && !trimmed.startsWith('//')) {
        const absUrl = resolveUrlCandidate(trimmed, httpBase);
        if (isHttpUrl(absUrl)) return `url(${urlQuote}${absUrl}${urlQuote})`;
      }
      return full;
    });
  };

  // Pass 2: Rewrite url(...) and @import inside each stylesheet in-memory
  const rewrittenById = new Map<number, string>();
  const usedCssIds = new Set<number>();

  for (const item of cssItems) {
    let css = rewriteCssUrls(item.rawCss, item.baseUrl, '"');
    // Inline nested @import rules pointing to embedded stylesheets
    css = css.replace(
      /@import\s+(?:url\(\s*([^)]+?)\s*\)|(["'])([^"']+)\2)\s*([^;]*);/gi,
      (full, urlArg: string | undefined, _q: string | undefined, strArg: string | undefined, media: string) => {
        const ref = urlArg || strArg || '';
        const target = resolveCssMapped(ref, item.baseUrl);
        if (!target || target.id === item.id) return full;
        usedCssIds.add(target.id);
        const importedCss = rewriteCssUrls(target.content, target.baseUrl, '"');
        const mediaTrim = (media || '').trim();
        return mediaTrim ? `@media ${mediaTrim} {\n${importedCss}\n}` : importedCss;
      }
    );
    item.rewritten = escapeStyleClose(css);
    rewrittenById.set(item.id, item.rewritten);
  }

  // Pass 3: Recursively decode, sanitize, inline CSS/images/fonts, and wire nested sub-frame HTML files
  const resolveSubFrame = (rawRef: string, contextBase: string): SubFrameEntry | null => {
    const clean = stripCssQuotes(rawRef);
    if (!clean || /^(data:|blob:|javascript:|about:|#)/i.test(clean)) return null;
    const candidates = new Set<string>(makeLookupKeys(clean));
    const resolved = resolveUrlCandidate(clean, contextBase);
    for (const k of makeLookupKeys(resolved)) candidates.add(k);
    for (const k of candidates) {
      const hit = subFrameMap.get(k);
      if (hit) return hit;
    }
    return null;
  };

  const isHiddenIframeTag = (attrs: string): boolean => {
    if (/\b(?:hidden|inert)\b/i.test(attrs)) return true;
    if (/\bstyle=["'][^"']*(?:display\s*:\s*none|visibility\s*:\s*hidden)[^"']*["']/i.test(attrs)) {
      return true;
    }
    const wMatch = attrs.match(/\bwidth=["']?(\d+)(?:px)?["']?/i);
    const hMatch = attrs.match(/\bheight=["']?(\d+)(?:px)?["']?/i);
    if ((wMatch && Number(wMatch[1]) <= 2) || (hMatch && Number(hMatch[1]) <= 2)) {
      return true;
    }
    return false;
  };

  const processHtmlDocument = (
    rawDocHtml: string,
    docBaseUrl: string,
    depth: number
  ): string => {
    let doc = rawDocHtml;

    const baseTagMatch = doc.match(/<base\s+[^>]*href=["']([^"']+)["'][^>]*>/i);
    const rawEffectiveBase = baseTagMatch ? resolveUrlCandidate(baseTagMatch[1], docBaseUrl) : docBaseUrl;
    const effectiveBase = isHttpUrl(rawEffectiveBase) ? rawEffectiveBase : httpPageBase || rawEffectiveBase;
    doc = doc.replace(/<base\s+[^>]*>/gi, '');

    // Strip dead offline scripts/CSP/refresh/manifest tags so captured pages render faithfully
    doc = sanitizeOfflineHtml(doc);

    // Replace matched <link rel="stylesheet"> tags IN-PLACE with <style> blocks to preserve exact cascade order
    doc = doc.replace(/<link\b[^>]*>/gi, (tag) => {
      const hrefMatch = tag.match(/\bhref=["']([^"']+)["']/i);
      if (!hrefMatch) return tag;
      const rawHref = hrefMatch[1];

      if (/\brel=["'][^"']*stylesheet[^"']*["']/i.test(tag)) {
        if (isEmptyCssRef(rawHref, effectiveBase)) return '';
        const cssMatch = resolveCssMapped(rawHref, effectiveBase);
        if (cssMatch) {
          usedCssIds.add(cssMatch.id);
          const cssBody = rewrittenById.get(cssMatch.id) ?? cssMatch.content;
          const mediaMatch = tag.match(/\bmedia=["']([^"']+)["']/i);
          const mediaAttr =
            mediaMatch && mediaMatch[1].trim() && mediaMatch[1].trim().toLowerCase() !== 'all'
              ? ` media="${mediaMatch[1].trim()}"`
              : '';
          return `<style data-mhtml-css="${cssMatch.id}"${mediaAttr}>\n${cssBody}\n</style>`;
        }
        return tag;
      }

      if (/\brel=["'][^"']*icon[^"']*["']/i.test(tag)) {
        const mappedIcon = resolveAssetMapped(rawHref, effectiveBase);
        if (mappedIcon) {
          return tag
            .replace(/\bhref=["'][^"']+["']/i, `href="${mappedIcon}"`)
            .replace(/\s+integrity=["'][^"']*["']/gi, '')
            .replace(/\s+crossorigin(?:=["'][^"']*["'])?/gi, '');
        }
      }
      return tag;
    });

    // Rewrite src / lazy image attrs / poster / xlink:href pointing to embedded assets or root-relative URLs
    doc = doc.replace(
      /\b(src|data-pagespeed-lazy-src|data-lazy-src|data-src|data-original|data-hi-res-src|data-echo|data-unveil|data-image|poster|xlink:href)=(["'])([^"']+)\2/gi,
      (full, attr: string, quote: string, val: string) => {
        const cleanedVal = stripCssQuotes(val);
        const mapped = resolveAssetMapped(cleanedVal, effectiveBase);
        if (mapped) return `${attr}=${quote}${mapped}${quote}`;
        if (isHttpUrl(cleanedVal) && cleanedVal !== val) {
          return `${attr}=${quote}${cleanedVal}${quote}`;
        }
        if (isHttpUrl(effectiveBase) && cleanedVal.startsWith('/') && !cleanedVal.startsWith('//')) {
          const absUrl = resolveUrlCandidate(cleanedVal, effectiveBase);
          if (isHttpUrl(absUrl)) return `${attr}=${quote}${absUrl}${quote}`;
        }
        return full;
      }
    );

    // Promote real lazy-loaded image URLs over 1x1 transparent GIF/placeholder src and disable lazy loading
    doc = doc.replace(/<img\b([^>]*)>/gi, (_full, rawAttrs: string) => {
      let attrs = rawAttrs.replace(/\s+loading=["']lazy["']/gi, '');
      const srcMatch = attrs.match(/\bsrc=(["'])([^"']*)\1/i);
      const currentSrc = srcMatch ? srcMatch[2].trim() : '';

      if (!srcMatch || isPlaceholderImageSrc(currentSrc, tinyPlaceholderPaths)) {
        let promotedUrl = '';
        for (const lazyAttr of LAZY_IMAGE_ATTRS) {
          const re = new RegExp(`\\b${lazyAttr}=(["'])([^"']+)\\1`, 'i');
          const m = attrs.match(re);
          if (!m) continue;
          const candidate = stripCssQuotes(m[2]);
          if (!candidate || isPlaceholderImageSrc(candidate, tinyPlaceholderPaths)) continue;
          const mapped = resolveAssetMapped(candidate, effectiveBase);
          if (mapped && !tinyPlaceholderPaths.has(mapped)) {
            promotedUrl = mapped;
            break;
          }
          const resolved = resolveUrlCandidate(candidate, effectiveBase);
          if (resolved && !isPlaceholderImageSrc(resolved, tinyPlaceholderPaths)) {
            promotedUrl = resolved;
            break;
          }
        }

        if (promotedUrl) {
          if (srcMatch) {
            attrs = attrs.replace(/\bsrc=(["'])([^"']*)\1/i, `src="${promotedUrl}"`);
          } else {
            attrs = `${attrs} src="${promotedUrl}"`;
          }
        }
      }

      return `<img${attrs}>`;
    });

    // Rewrite srcset attributes cleanly
    doc = doc.replace(
      /\bsrcset=(["'])([^"']+)\1/gi,
      (full, quote: string, val: string) => {
        const entries = val
          .split(',')
          .map((part) => part.trim())
          .filter(Boolean);
        let anyMapped = false;
        const rewrittenEntries = entries.map((entry) => {
          const spaceIdx = entry.search(/\s/);
          const urlPart = spaceIdx >= 0 ? entry.slice(0, spaceIdx) : entry;
          const descriptor = spaceIdx >= 0 ? entry.slice(spaceIdx) : '';
          const mapped = resolveAssetMapped(urlPart, effectiveBase);
          if (mapped) {
            anyMapped = true;
            return `${mapped}${descriptor}`;
          }
          return entry;
        });
        if (!anyMapped) return full;
        return `srcset=${quote}${rewrittenEntries.join(', ')}${quote}`;
      }
    );

    // Rewrite inline <style> blocks url(...)
    doc = doc.replace(
      /(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi,
      (full, open: string, body: string, close: string) => {
        if (open.includes('data-mhtml-css=')) return full;
        return `${open}${rewriteCssUrls(body, effectiveBase, '"')}${close}`;
      }
    );

    // Rewrite inline style="...url(...)..." (supports &quot; encoded URLs without breaking quotes!)
    doc = doc.replace(
      /\bstyle=(["'])([\s\S]*?)\1/gi,
      (full, quote: string, styleBody: string) => {
        if (!/url\(/i.test(styleBody)) return full;
        const innerQuote = quote === '"' ? "'" : '"';
        return `style=${quote}${rewriteCssUrls(styleBody, effectiveBase, innerQuote)}${quote}`;
      }
    );

    // Extract & connect nested <iframe> documents stored as separate text/html parts inside the MHTML!
    if (depth < 4 && subFrameList.length > 0) {
      const materializeSubFrame = (entry: SubFrameEntry): string => {
        if (entry.outputPath) return entry.outputPath;
        entry.used = true;
        frameCount++;
        const framePath = buildSafeAssetPath(
          'assets',
          'frame',
          entry.id,
          entry.part.contentLocation,
          'html',
          usedPaths
        );
        entry.outputPath = framePath;
        const frameContent = processHtmlDocument(entry.rawHtml, entry.baseUrl, depth + 1);
        outputFiles.push({
          path: framePath,
          content: frameContent,
          sizeBytes: new TextEncoder().encode(frameContent).length,
          updatedAt: now,
        });
        return framePath;
      };

      const replaceIframeWithEntry = (rawAttrs: string, entry: SubFrameEntry): string => {
        const framePath = materializeSubFrame(entry);
        const cleanedAttrs = rawAttrs
          .replace(/\s+src=["'][^"']*["']/gi, '')
          .replace(/\s+srcdoc=["'][\s\S]*?["']/gi, '')
          .replace(/\s+data-ps-frame=["'][^"']*["']/gi, '');
        return `<iframe${cleanedAttrs} data-ps-frame="${framePath}" src="${framePath}"></iframe>`;
      };

      // Pass A: Exact match by src / cid: / Content-Location
      doc = doc.replace(
        /<iframe\b([^>]*)>([\s\S]*?)<\/iframe>/gi,
        (full, rawAttrs: string) => {
          const srcMatch = rawAttrs.match(/\bsrc=["']([^"']+)["']/i);
          if (!srcMatch) return full;
          const match = resolveSubFrame(srcMatch[1], effectiveBase);
          if (!match) return full;
          return replaceIframeWithEntry(rawAttrs, match);
        }
      );

      // Pass B: Smart fallback for visible unmatched <iframe> tags when unused non-empty sub-frames remain
      doc = doc.replace(
        /<iframe\b([^>]*)>([\s\S]*?)<\/iframe>/gi,
        (full, rawAttrs: string) => {
          if (/\bdata-ps-frame=/i.test(rawAttrs)) return full;
          if (isHiddenIframeTag(rawAttrs)) return full;
          const nextUnused = subFrameList.find((f) => !f.used && f.hasMeaningfulContent);
          if (!nextUnused) return full;
          return replaceIframeWithEntry(rawAttrs, nextUnused);
        }
      );
    }

    return doc;
  };

  onProgress?.('Ricomposizione pagina HTML e contenuti interni...');
  const rawMainHtml = decodeBytesToText(decodePartBytes(mainHtmlPart), mainHtmlPart.charset);
  let html = processHtmlDocument(rawMainHtml, baseUrl, 0);

  // Append only stylesheets that were genuinely referenced by neither index.html nor any nested sub-frame
  const unmatchedCss = cssItems.filter((c) => !usedCssIds.has(c.id));
  if (unmatchedCss.length > 0) {
    const extraTags = unmatchedCss
      .map((c) => `<style data-mhtml-extra="${c.id}">\n${c.rewritten}\n</style>`)
      .join('\n');
    if (/<\/head>/i.test(html)) {
      html = html.replace(/<\/head>/i, `${extraTags}\n</head>`);
    } else {
      html = `${extraTags}\n${html}`;
    }
  }

  // Prune tiny 1x1 placeholder assets that are no longer referenced after lazy-image promotion
  let finalOutputFiles = outputFiles;
  if (tinyPlaceholderPaths.size > 0) {
    const combinedDocs = [
      html,
      ...outputFiles.filter((f) => f.path.endsWith('.html')).map((f) => f.content),
    ].join('\n');
    const unusedPlaceholders = new Set<string>();
    for (const p of tinyPlaceholderPaths) {
      if (!combinedDocs.includes(p)) unusedPlaceholders.add(p);
    }
    if (unusedPlaceholders.size > 0) {
      finalOutputFiles = outputFiles.filter((f) => !unusedPlaceholders.has(f.path));
      imageCount = Math.max(0, imageCount - unusedPlaceholders.size);
    }
  }

  const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  const title = (
    titleMatch?.[1] ||
    decodedSubject ||
    file.name.replace(/\.(mhtml|mht)$/i, '')
  ).trim();

  const indexFile: ProjectFile = {
    path: 'index.html',
    content: html,
    sizeBytes: new TextEncoder().encode(html).length,
    updatedAt: now,
  };

  return {
    files: [indexFile, ...finalOutputFiles],
    title,
    sourceUrl: baseUrl || undefined,
    imageCount,
    cssCount,
    fontCount,
    frameCount,
  };
}
