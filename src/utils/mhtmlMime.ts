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

export interface MimePart {
  headers: Map<string, string>;
  contentType: string;
  mimeType: string;
  charset: string;
  transferEncoding: string;
  contentLocation: string;
  contentId: string;
  rawBody: string; // byte-exact latin1 string
}

export const MIME_TO_EXT: Record<string, string> = {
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
export function bufferToBinaryString(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return chunks.join('');
}

export function binaryStringToBytes(str: string): Uint8Array {
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i++) {
    bytes[i] = str.charCodeAt(i) & 0xff;
  }
  return bytes;
}

export function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(chunks.join(''));
}

export function decodeQuotedPrintableToBytes(raw: string): Uint8Array {
  const unfolded = raw.replace(/=\r?\n|=\r/g, '');
  const len = unfolded.length;
  const out = new Uint8Array(len);
  let writeIdx = 0;

  for (let i = 0; i < len; i++) {
    const ch = unfolded.charCodeAt(i);
    if (ch === 61 /* '=' */ && i + 2 < len) {
      const c1 = unfolded.charCodeAt(i + 1);
      const c2 = unfolded.charCodeAt(i + 2);
      const h1 = c1 >= 48 && c1 <= 57 ? c1 - 48 : c1 >= 65 && c1 <= 70 ? c1 - 55 : c1 >= 97 && c1 <= 102 ? c1 - 87 : -1;
      const h2 = c2 >= 48 && c2 <= 57 ? c2 - 48 : c2 >= 65 && c2 <= 70 ? c2 - 55 : c2 >= 97 && c2 <= 102 ? c2 - 87 : -1;
      if (h1 >= 0 && h2 >= 0) {
        out[writeIdx++] = (h1 << 4) | h2;
        i += 2;
        continue;
      }
    }
    out[writeIdx++] = ch & 0xff;
  }
  return out.subarray(0, writeIdx);
}

export function decodeBase64ToBytes(raw: string): Uint8Array {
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

export function normalizeCharset(raw: string): string {
  const c = raw.trim().toLowerCase().replace(/^["']|["']$/g, '');
  if (!c) return 'utf-8';
  if (c === 'utf8' || c === 'utf-8') return 'utf-8';
  if (c === 'latin1' || c === 'iso8859-1' || c === 'iso-8859-1') return 'iso-8859-1';
  if (c === 'win-1252' || c === 'cp1252' || c === 'windows-1252') return 'windows-1252';
  return c;
}

export function decodeBytesToText(bytes: Uint8Array, charset: string): string {
  const norm = normalizeCharset(charset);
  try {
    return new TextDecoder(norm).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

export function decodePartBytes(part: MimePart): Uint8Array {
  const enc = part.transferEncoding;
  if (enc === 'base64') return decodeBase64ToBytes(part.rawBody);
  if (enc === 'quoted-printable') return decodeQuotedPrintableToBytes(part.rawBody);
  return binaryStringToBytes(part.rawBody);
}

export function decodeMimeEncodedWord(value: string): string {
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

export function parseHeaders(headerBlock: string): Map<string, string> {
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

export function extractHeaderParam(headerVal: string, paramName: string): string {
  const re = new RegExp(`(?:^|;)\\s*${paramName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^;\\s]*))`, 'i');
  const m = re.exec(headerVal);
  if (!m) return '';
  return (m[1] ?? m[2] ?? m[3] ?? '').trim();
}

export function splitHeaderAndBody(raw: string): { headerText: string; bodyText: string } {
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

export function parsePart(rawChunk: string): MimePart | null {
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

