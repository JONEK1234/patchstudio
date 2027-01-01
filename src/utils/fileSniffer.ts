export type SniffedFileKind =
  | 'zip'
  | 'mhtml'
  | 'html'
  | 'svg'
  | 'image'
  | 'text'
  | 'unknown';

export interface SniffResult {
  kind: SniffedFileKind;
  detectedExt?: string;
  detectedMime?: string;
}

const PEEK_BYTES = 16 * 1024;

function bytesToLatin1(bytes: Uint8Array): string {
  const chunks: string[] = [];
  const step = 0x4000;
  for (let i = 0; i < bytes.length; i += step) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + step)));
  }
  return chunks.join('');
}

function bytesToUtf8(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return bytesToLatin1(bytes);
  }
}

export function sniffImageMagic(bytes: Uint8Array): { ext: string; mime: string } | null {
  if (bytes.length < 4) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return { ext: 'png', mime: 'image/png' };
  }

  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }

  // GIF: GIF87a / GIF89a
  if (
    bytes.length >= 6 &&
    bytes[0] === 0x47 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x38
  ) {
    return { ext: 'gif', mime: 'image/gif' };
  }

  // WEBP: RIFF....WEBP
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return { ext: 'webp', mime: 'image/webp' };
  }

  // BMP: BM
  if (bytes[0] === 0x42 && bytes[1] === 0x4d) {
    return { ext: 'bmp', mime: 'image/bmp' };
  }

  // ICO: 00 00 01 00
  if (bytes[0] === 0x00 && bytes[1] === 0x00 && bytes[2] === 0x01 && bytes[3] === 0x00) {
    return { ext: 'ico', mime: 'image/x-icon' };
  }

  // TIFF: II*\0 or MM\0*
  if (
    (bytes[0] === 0x49 && bytes[1] === 0x49 && bytes[2] === 0x2a && bytes[3] === 0x00) ||
    (bytes[0] === 0x4d && bytes[1] === 0x4d && bytes[2] === 0x00 && bytes[3] === 0x2a)
  ) {
    return { ext: 'tiff', mime: 'image/tiff' };
  }

  // AVIF / HEIC: ....ftyp(avif|avis|heic|heix|mif1)
  if (bytes.length >= 12 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    const brand = String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]).toLowerCase();
    if (brand === 'avif' || brand === 'avis') return { ext: 'avif', mime: 'image/avif' };
    if (brand === 'heic' || brand === 'heix' || brand === 'mif1' || brand === 'hevc') {
      return { ext: 'heic', mime: 'image/heic' };
    }
  }

  return null;
}

export function sniffFontMagic(bytes: Uint8Array): { ext: string; mime: string } | null {
  if (bytes.length < 4) return null;

  // WOFF2: 'wOF2'
  if (bytes[0] === 0x77 && bytes[1] === 0x4f && bytes[2] === 0x46 && bytes[3] === 0x32) {
    return { ext: 'woff2', mime: 'font/woff2' };
  }

  // WOFF: 'wOFF'
  if (bytes[0] === 0x77 && bytes[1] === 0x4f && bytes[2] === 0x46 && bytes[3] === 0x46) {
    return { ext: 'woff', mime: 'font/woff' };
  }

  // TrueType: 00 01 00 00 or 'true'
  if (
    (bytes[0] === 0x00 && bytes[1] === 0x01 && bytes[2] === 0x00 && bytes[3] === 0x00) ||
    (bytes[0] === 0x74 && bytes[1] === 0x72 && bytes[2] === 0x75 && bytes[3] === 0x65)
  ) {
    return { ext: 'ttf', mime: 'font/ttf' };
  }

  // OpenType: 'OTTO'
  if (bytes[0] === 0x4f && bytes[1] === 0x54 && bytes[2] === 0x54 && bytes[3] === 0x4f) {
    return { ext: 'otf', mime: 'font/otf' };
  }

  return null;
}

function isZipMagic(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  return (
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) ||
      (bytes[2] === 0x05 && bytes[3] === 0x06) ||
      (bytes[2] === 0x07 && bytes[3] === 0x08))
  );
}

export function looksLikeMhtmlHeader(headText: string): boolean {
  if (!headText) return false;
  const sample = headText.slice(0, PEEK_BYTES);

  // Classic Chrome / Edge / Brave / Opera / Samsung Internet MHTML headers
  if (/^from:\s*<saved by\b/im.test(sample)) return true;
  if (/^snapshot-content-location:\s*\S+/im.test(sample)) return true;
  if (/content-type:\s*multipart\/related\b/i.test(sample)) return true;

  // MIME-Version combined with boundary or MIME part headers
  if (/^mime-version:\s*1\.0/im.test(sample)) {
    if (/boundary\s*=/i.test(sample)) return true;
    if (/^content-location:\s*\S+/im.test(sample) && /^content-transfer-encoding:/im.test(sample)) {
      return true;
    }
    if (/content-type:\s*text\/html/i.test(sample) && /content-transfer-encoding:/i.test(sample)) {
      return true;
    }
  }

  // Direct multipart boundary followed by MIME part headers (even without root preamble)
  if (/(?:^|\r?\n)--[^\r\n]{6,120}\r?\nContent-(?:Type|Transfer-Encoding|Location|ID):/i.test(sample)) {
    return true;
  }

  return false;
}

export function looksLikeHtmlContent(text: string): boolean {
  const cleaned = text.replace(/^\uFEFF/, '').trimStart();
  if (!cleaned) return false;
  const lower = cleaned.slice(0, 4096).toLowerCase();

  if (lower.startsWith('<!doctype html')) return true;
  if (/^<html[\s>]/i.test(cleaned)) return true;
  if (/^<!--[\s\S]*?-->\s*(?:<!doctype\s+html|<html|<head|<body)/i.test(cleaned)) return true;
  if (/^<\?xml[\s\S]*?<html[\s>]/i.test(cleaned)) return true;
  if (/<head[\s>]/i.test(lower) && /<body[\s>]/i.test(lower)) return true;
  if (/<meta\s[^>]*charset=/i.test(lower) && /<(?:title|link|style|div|main|section)[\s>]/i.test(lower)) {
    return true;
  }
  return false;
}

export function looksLikeSvgContent(text: string): boolean {
  const cleaned = text.replace(/^\uFEFF/, '').trimStart();
  if (!cleaned) return false;
  if (/^<svg[\s>]/i.test(cleaned)) return true;
  if (/^<\?xml[\s\S]{0,400}<svg[\s>]/i.test(cleaned)) return true;
  return false;
}

function isProbablyTextBytes(bytes: Uint8Array): boolean {
  if (bytes.length === 0) return true;
  let suspicious = 0;
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b === 0) return false; // NUL byte almost always indicates binary
    if (b < 0x09 || (b > 0x0d && b < 0x20 && b !== 0x1b)) {
      suspicious++;
    }
  }
  return suspicious / bytes.length < 0.05;
}

/**
 * Inspects file magic bytes, MIME type, and leading text so extensionless or
 * misnamed downloads from mobile/desktop browsers open immediately in the right format.
 */
export async function sniffUploadedFile(file: File): Promise<SniffResult> {
  const lowerMime = (file.type || '').toLowerCase();
  const lowerName = file.name.toLowerCase();

  const slice = file.slice(0, PEEK_BYTES);
  const buffer = await slice.arrayBuffer();
  const bytes = new Uint8Array(buffer);

  // 1. Check ZIP archive magic bytes
  if (
    lowerName.endsWith('.zip') ||
    lowerMime === 'application/zip' ||
    lowerMime === 'application/x-zip-compressed' ||
    isZipMagic(bytes)
  ) {
    return { kind: 'zip', detectedExt: 'zip', detectedMime: 'application/zip' };
  }

  // 2. Check raster image magic bytes (PNG, JPG, GIF, WEBP, BMP, ICO, TIFF, AVIF, HEIC)
  const imgMagic = sniffImageMagic(bytes);
  if (imgMagic) {
    return { kind: 'image', detectedExt: imgMagic.ext, detectedMime: imgMagic.mime };
  }

  // 3. Check MIME/MHTML archive headers BEFORE plain HTML (MHTML contains text/html inside!)
  const headLatin1 = bytesToLatin1(bytes);
  if (
    /\.(mhtml|mht)$/i.test(lowerName) ||
    lowerMime === 'multipart/related' ||
    lowerMime === 'message/rfc822' ||
    lowerMime === 'application/x-mimearchive' ||
    lowerMime === 'application/vnd.ms-mhtml' ||
    looksLikeMhtmlHeader(headLatin1)
  ) {
    return { kind: 'mhtml', detectedExt: 'mhtml', detectedMime: 'multipart/related' };
  }

  // 4. Text-based format inspection
  if (isProbablyTextBytes(bytes)) {
    const headUtf8 = bytesToUtf8(bytes);

    if (lowerName.endsWith('.svg') || lowerMime === 'image/svg+xml' || looksLikeSvgContent(headUtf8)) {
      return { kind: 'svg', detectedExt: 'svg', detectedMime: 'image/svg+xml' };
    }

    if (
      /\.(html?|xhtml|shtml)$/i.test(lowerName) ||
      lowerMime === 'text/html' ||
      lowerMime === 'application/xhtml+xml' ||
      looksLikeHtmlContent(headUtf8)
    ) {
      return { kind: 'html', detectedExt: 'html', detectedMime: 'text/html' };
    }

    return { kind: 'text', detectedMime: file.type || 'text/plain' };
  }

  if (lowerMime.startsWith('image/') && !lowerMime.includes('svg')) {
    return { kind: 'image', detectedMime: lowerMime };
  }

  return { kind: 'unknown' };
}
