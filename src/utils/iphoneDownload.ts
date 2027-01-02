export interface IncomingDownloadPayload {
  id: string;
  filename: string;
  mimeType: string;
  dataUrl?: string;
  fallbackUrl?: string;
  sizeBytes?: number;
}

const APP_LS_PREFIX = 'patchstudio_app_ls_v1_';
const MAX_APP_LS_BYTES = 512 * 1024;
const BLOB_REVOKE_DELAY_MS = 30_000;

export function isIOSDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iPad|iPhone|iPod/i.test(ua)) return true;
  // iPadOS 13+ reports Macintosh with touch points
  return navigator.platform === 'MacIntel' && (navigator.maxTouchPoints || 0) > 1;
}

export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true
    );
  } catch {
    return false;
  }
}

const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
  'image/avif': 'avif',
  'image/bmp': 'bmp',
  'text/html': 'html',
  'text/css': 'css',
  'text/javascript': 'js',
  'application/javascript': 'js',
  'application/json': 'json',
  'text/plain': 'txt',
  'text/csv': 'csv',
  'application/pdf': 'pdf',
  'application/zip': 'zip',
  'audio/mpeg': 'mp3',
  'audio/wav': 'wav',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
};

const EXT_TO_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  bmp: 'image/bmp',
  html: 'text/html;charset=utf-8',
  htm: 'text/html;charset=utf-8',
  css: 'text/css;charset=utf-8',
  js: 'text/javascript;charset=utf-8',
  json: 'application/json;charset=utf-8',
  txt: 'text/plain;charset=utf-8',
  csv: 'text/csv;charset=utf-8',
  pdf: 'application/pdf',
  zip: 'application/zip',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  mp4: 'video/mp4',
  webm: 'video/webm',
};

export function normalizeDownloadFilename(rawName: string | undefined, mimeType: string): string {
  const cleanMime = (mimeType || '').split(';')[0].trim().toLowerCase();
  const extFromMime = MIME_TO_EXT[cleanMime] || '';
  let name = (rawName || '').trim().replace(/[\\/:*?"<>|]+/g, '_');
  if (!name) {
    name = extFromMime ? `download.${extFromMime}` : 'download.bin';
  } else if (!/\.[a-z0-9]{2,5}$/i.test(name) && extFromMime) {
    name = `${name}.${extFromMime}`;
  }
  return name.slice(0, 120);
}

export function inferMimeType(rawMime: string | undefined, filename: string, dataUrl?: string): string {
  if (rawMime && rawMime.trim()) return rawMime.trim();
  if (dataUrl && dataUrl.startsWith('data:')) {
    const match = /^data:([^;,]+)/i.exec(dataUrl);
    if (match?.[1]) return match[1].trim();
  }
  const ext = filename.split('.').pop()?.toLowerCase() || '';
  return EXT_TO_MIME[ext] || 'application/octet-stream';
}

export function dataUrlToBlob(dataUrl: string, fallbackMime = 'application/octet-stream'): Blob {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) {
    return new Blob([dataUrl], { type: fallbackMime });
  }
  const header = dataUrl.slice(0, commaIdx);
  const body = dataUrl.slice(commaIdx + 1);
  const mimeMatch = /^data:([^;,]+)/i.exec(header);
  const mime = mimeMatch?.[1] || fallbackMime;

  if (/;base64/i.test(header)) {
    const bin = atob(body.replace(/\s+/g, ''));
    const len = bin.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    return new Blob([bytes], { type: mime });
  }
  try {
    return new Blob([decodeURIComponent(body)], { type: mime });
  } catch {
    return new Blob([body], { type: mime });
  }
}

export function triggerBrowserAnchorDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  link.setAttribute('data-ps-native-dl', '1');
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  }, BLOB_REVOKE_DELAY_MS);
}

export async function triggerNativeShareFile(
  blob: Blob,
  filename: string,
  mimeType: string
): Promise<'shared' | 'cancelled' | 'unsupported' | 'failed'> {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
    return 'unsupported';
  }
  const cleanType = (mimeType || blob.type || 'application/octet-stream').split(';')[0].trim();
  let file: File;
  try {
    file = new File([blob], filename, { type: cleanType });
  } catch {
    return 'unsupported';
  }
  if (typeof navigator.canShare === 'function') {
    try {
      if (!navigator.canShare({ files: [file] })) {
        return 'unsupported';
      }
    } catch {
      return 'unsupported';
    }
  }
  try {
    await navigator.share({ files: [file], title: filename });
    return 'shared';
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return 'cancelled';
    }
    return 'failed';
  }
}

export function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function safeJsonForInlineScript(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function loadProjectIframeStorage(projectId: string): Record<string, string> {
  if (!projectId || typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(APP_LS_PREFIX + projectId);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: Record<string, string> = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === 'string') result[k] = v;
    }
    return result;
  } catch {
    return {};
  }
}

export function saveProjectIframeStorageOp(
  projectId: string,
  op: 'set' | 'remove' | 'clear',
  key?: string,
  value?: string
): void {
  if (!projectId || typeof window === 'undefined') return;
  try {
    const fullKey = APP_LS_PREFIX + projectId;
    if (op === 'clear') {
      window.localStorage.removeItem(fullKey);
      return;
    }
    const current = loadProjectIframeStorage(projectId);
    if (op === 'remove' && typeof key === 'string') {
      delete current[key];
    } else if (op === 'set' && typeof key === 'string' && typeof value === 'string') {
      current[key] = value;
    }
    const serialized = JSON.stringify(current);
    if (serialized.length <= MAX_APP_LS_BYTES) {
      window.localStorage.setItem(fullKey, serialized);
    }
  } catch {
    // ignore quota errors
  }
}


export { buildIphoneDownloadBridgeScript } from './iphoneDownloadBridge';
