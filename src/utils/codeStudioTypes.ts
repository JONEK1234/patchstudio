import { ProjectFile } from '../types';
import { countLines, estimateTokens } from './patchEngine';
import { getFileExtension, isInternalArtifactPath, isNoiseFilePath } from './smartSelect';

export type PackPreset = 'arch' | 'compact' | 'full';

export type FileCategory =
  | 'code'
  | 'ui'
  | 'config'
  | 'database'
  | 'image'
  | 'docs'
  | 'noise';

export const FILE_CATEGORY_META: Record<
  FileCategory,
  { label: string; shortLabel: string; description: string }
> = {
  code: {
    label: 'Codice sorgente',
    shortLabel: 'Codice',
    description: 'Logica applicativa, componenti e script principali.',
  },
  ui: {
    label: 'Interfaccia & Stili',
    shortLabel: 'UI & CSS',
    description: 'Pagine HTML, fogli di stile e file di presentazione.',
  },
  database: {
    label: 'Database & Sicurezza',
    shortLabel: 'DB & Regole',
    description: 'Schemi dati, regole di accesso e configurazioni backend.',
  },
  config: {
    label: 'Configurazione & Build',
    shortLabel: 'Config',
    description: 'Manifest, dipendenze, TypeScript, deploy e variabili d’esempio.',
  },
  image: {
    label: 'Immagini & Grafica',
    shortLabel: 'Immagini',
    description: 'Asset raster, vettoriali e texture (inclusi DDS/PSD/WEBP).',
  },
  docs: {
    label: 'Documentazione',
    shortLabel: 'Docs',
    description: 'Note, README e guide del progetto.',
  },
  noise: {
    label: 'Rumore / File generati',
    shortLabel: 'Rumore',
    description: 'Lockfile e bundle generati che sprecano contesto nelle AI.',
  },
};

export interface AnalyzedFile {
  path: string;
  category: FileCategory;
  extension: string;
  lines: number;
  sizeBytes: number;
  tokens: number;
  isBinary: boolean;
  isNoise: boolean;
  duplicateOf?: string;
  excludedByDefault?: boolean;
  symbols: {
    components: string[];
    functions: string[];
    hooks: string[];
    imports: string[];
    exports: string[];
    storageKeys: string[];
    ids: string[];
    cssVars: string[];
    rulesMatches: string[];
  };
  summary: string;
}

export interface ImageAssetInfo {
  path: string;
  format: string;
  mimeType: string;
  sizeBytes: number;
  width?: number;
  height?: number;
  dataUrl?: string;
  isRenderable: boolean;
  referencedBy: string[];
  isUnused: boolean;
  duplicateOf?: string;
  note?: string;
}

export interface AuditIssue {
  severity: 'high' | 'medium' | 'info';
  title: string;
  detail: string;
  file?: string;
}

export interface DatabaseEntitySummary {
  name: string;
  fields: string[];
}

export interface ProjectStudyReport {
  projectName: string;
  analyzedAt: number;
  files: AnalyzedFile[];
  images: ImageAssetInfo[];
  stack: string[];
  dependencies: string[];
  devDependencies: string[];
  database: {
    hasFirestoreRules: boolean;
    hasBlueprint: boolean;
    hasFirebaseConfig: boolean;
    entities: DatabaseEntitySummary[];
    rulePaths: string[];
    openRulesDetected: boolean;
    unauthenticatedRulePaths?: string[];
    hasCapabilityKeyIssue?: boolean;
  };
  audit: AuditIssue[];
  missingImageRefs: Array<{ ref: string; file: string }>;
  stats: {
    totalFiles: number;
    cleanFiles: number;
    noiseFiles: number;
    imageFiles: number;
    duplicateFiles: number;
    duplicateImages: number;
    totalLines: number;
    rawTokens: number;
    optimizedTokens: number;
    savedTokens: number;
    savedPercent: number;
  };
}

export const IMAGE_EXTS = new Set([
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'ico', 'bmp', 'avif',
  'dds', 'psd', 'heic', 'heif', 'tiff', 'tif', 'tga', 'svg',
]);

export const RENDERABLE_IMAGE_EXTS = new Set([
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'ico', 'bmp', 'avif', 'svg',
]);

export function uniqueList(items: string[], max = 14): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const clean = item.trim();
    if (!clean || clean.length > 60 || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= max) break;
  }
  return out;
}

export function estimateByteSize(file: ProjectFile): number {
  if (typeof file.sizeBytes === 'number' && file.sizeBytes >= 0) {
    return file.sizeBytes;
  }
  if (file.isBinary && file.content.startsWith('data:')) {
    const comma = file.content.indexOf(',');
    if (comma > 0) {
      const b64 = file.content.slice(comma + 1);
      return Math.floor((b64.length * 3) / 4);
    }
  }
  return file.content.length;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function decodeBase64Prefix(dataUrl: string, maxBytes = 128): Uint8Array | null {
  try {
    const comma = dataUrl.indexOf(',');
    const b64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
    const neededChars = Math.ceil((maxBytes * 4) / 3) + 4;
    const slice = b64.slice(0, neededChars);
    const padLen = (4 - (slice.length % 4)) % 4;
    const padded = slice + '='.repeat(padLen);
    if (typeof atob === 'function') {
      const bin = atob(padded);
      const out = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    }
    return null;
  } catch {
    return null;
  }
}

export function parseDdsHeader(dataUrl: string): { width?: number; height?: number; note?: string } {
  const bytes = decodeBase64Prefix(dataUrl, 32);
  if (!bytes || bytes.length < 20) {
    return { note: 'File texture DDS binario.' };
  }
  const magic = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
  if (magic !== 'DDS ') {
    return { note: 'Estensione .dds (intestazione non standard).' };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const height = view.getUint32(12, true);
  const width = view.getUint32(16, true);
  if (width > 0 && height > 0 && width <= 65536 && height <= 65536) {
    return { width, height, note: 'Texture DirectDraw Surface (DDS).' };
  }
  return { note: 'Texture DirectDraw Surface (DDS).' };
}

export function parseSvgDimensions(content: string): { width?: number; height?: number } {
  const viewBox = /viewBox=["']\s*[-\d.]+\s+[-\d.]+\s+([\d.]+)\s+([\d.]+)\s*["']/i.exec(content);
  if (viewBox) {
    return {
      width: Math.round(parseFloat(viewBox[1])),
      height: Math.round(parseFloat(viewBox[2])),
    };
  }
  const w = /\bwidth=["']([\d.]+)(?:px)?["']/i.exec(content);
  const h = /\bheight=["']([\d.]+)(?:px)?["']/i.exec(content);
  if (w && h) {
    return {
      width: Math.round(parseFloat(w[1])),
      height: Math.round(parseFloat(h[1])),
    };
  }
  return {};
}

export function classifyFile(file: ProjectFile): FileCategory {
  const normalized = file.path.replace(/\\/g, '/').toLowerCase();
  const base = normalized.split('/').pop() || normalized;
  const ext = getFileExtension(base);

  // Exclude internal AI artifacts, caches, dependencies, and build outputs even if they contain images
  if (
    isInternalArtifactPath(normalized) ||
    normalized.startsWith('dist/') ||
    normalized.includes('/dist/') ||
    normalized.startsWith('build/') ||
    normalized.includes('/build/')
  ) {
    return 'noise';
  }
  if (file.isBinary || IMAGE_EXTS.has(ext)) {
    return 'image';
  }
  if (isNoiseFilePath(file.path, file.content)) {
    return 'noise';
  }
  if (
    ext === 'rules' ||
    ext === 'sql' ||
    ext === 'prisma' ||
    ext === 'graphql' ||
    /firebase-(?:blueprint|applet-config|config)\.json$/i.test(base) ||
    base === 'firebase.json'
  ) {
    return 'database';
  }
  if (
    ext === 'md' ||
    ext === 'txt' ||
    base === 'license' ||
    base === 'readme'
  ) {
    return 'docs';
  }
  if (
    ext === 'json' ||
    ext === 'yml' ||
    ext === 'yaml' ||
    ext === 'toml' ||
    ext === 'ini' ||
    ext === 'example' ||
    ext === 'gitignore' ||
    base.startsWith('.env') ||
    base.startsWith('.') ||
    /^(vite|tsconfig|vercel|netlify|postcss|tailwind|eslint|prettier|next)\.config\./i.test(base) ||
    base === 'package.json' ||
    base === 'tsconfig.json' ||
    base === 'vercel.json' ||
    base === 'metadata.json'
  ) {
    return 'config';
  }
  if (ext === 'html' || ext === 'htm' || ext === 'css' || ext === 'scss' || ext === 'sass' || ext === 'less') {
    return 'ui';
  }
  return 'code';
}

export function extractSymbols(file: ProjectFile): AnalyzedFile['symbols'] {
  const empty: AnalyzedFile['symbols'] = {
    components: [],
    functions: [],
    hooks: [],
    imports: [],
    exports: [],
    storageKeys: [],
    ids: [],
    cssVars: [],
    rulesMatches: [],
  };
  if (file.isBinary) return empty;

  const text = file.content;
  const lower = file.path.toLowerCase();

  if (/\.(js|mjs|cjs|ts|tsx|jsx|vue|svelte)$/.test(lower)) {
    empty.components = uniqueList([
      ...Array.from(text.matchAll(/export\s+(?:default\s+)?function\s+([A-Z][a-zA-Z0-9_]{1,36})/g)).map((m) => m[1]),
      ...Array.from(text.matchAll(/(?:export\s+)?const\s+([A-Z][a-zA-Z0-9_]{1,36})\s*[:=]\s*(?:React\.)?(?:memo\(|forwardRef\(|\([^)]*\)\s*(?::\s*[^=]+)?=>)/g)).map((m) => m[1]),
    ], 12);

    empty.functions = uniqueList([
      ...Array.from(text.matchAll(/(?:export\s+)?(?:async\s+)?function\s+([a-z][a-zA-Z0-9_$]{1,36})/g)).map((m) => m[1]),
      ...Array.from(text.matchAll(/(?:export\s+)?const\s+([a-z][a-zA-Z0-9_$]{1,36})\s*=\s*(?:async\s*)?(?:\([^)]*\)|[a-zA-Z0-9_$]+)\s*=>/g)).map((m) => m[1]),
      ...Array.from(text.matchAll(/(?:export\s+)?class\s+([a-zA-Z0-9_$]{2,36})/g)).map((m) => m[1]),
    ], 14);

    empty.hooks = uniqueList(
      Array.from(text.matchAll(/\b(use(?:State|Effect|Memo|Callback|Ref|Reducer|Context|Id|LayoutEffect|[A-Z][a-zA-Z0-9_]+))\s*\(/g)).map((m) => m[1]),
      10
    );

    empty.imports = uniqueList(
      Array.from(text.matchAll(/from\s+['"]([^'"]{1,50})['"]/g)).map((m) => m[1]),
      14
    );

    empty.exports = uniqueList([
      ...Array.from(text.matchAll(/export\s+(?:default\s+)?(?:function|const|class|interface|type)\s+([a-zA-Z0-9_$]{2,36})/g)).map((m) => m[1]),
    ], 12);

    empty.storageKeys = uniqueList(
      Array.from(text.matchAll(/localStorage\.(?:get|set)Item\(\s*['"`]([^'"`]{2,48})['"`]/g)).map((m) => m[1]),
      8
    );

    empty.ids = uniqueList(
      Array.from(text.matchAll(/getElementById\(\s*['"]([a-zA-Z0-9_-]{2,36})['"]\s*\)/g)).map((m) => `#${m[1]}`),
      10
    );
  } else if (lower.endsWith('.html') || lower.endsWith('.htm')) {
    empty.ids = uniqueList(
      Array.from(text.matchAll(/\bid=["']([a-zA-Z0-9_-]{2,36})["']/g)).map((m) => `#${m[1]}`),
      14
    );
  } else if (/\.(css|scss|sass|less)$/.test(lower)) {
    empty.cssVars = uniqueList(
      Array.from(text.matchAll(/(--[a-zA-Z0-9_-]{2,32})\s*:/g)).map((m) => m[1]),
      12
    );
  } else if (lower.endsWith('.rules')) {
    empty.rulesMatches = uniqueList(
      Array.from(text.matchAll(/match\s+(\/[^\s{]+)/g)).map((m) => m[1]),
      12
    );
  }

  return empty;
}

export function summarizeFile(category: FileCategory, symbols: AnalyzedFile['symbols'], path: string, lines: number): string {
  if (category === 'image') {
    const ext = getFileExtension(path).toUpperCase() || 'IMG';
    return `Asset grafico (${ext})`;
  }
  if (category === 'noise') {
    return 'File generato/lock escluso di default dal pack AI';
  }
  const parts: string[] = [];
  if (symbols.components.length > 0) {
    parts.push(`${symbols.components.length} componenti (${symbols.components.slice(0, 3).join(', ')})`);
  }
  if (symbols.functions.length > 0) {
    parts.push(`${symbols.functions.length} funzioni`);
  }
  if (symbols.rulesMatches.length > 0) {
    parts.push(`${symbols.rulesMatches.length} regole percorsi`);
  }
  if (symbols.ids.length > 0) {
    parts.push(`${symbols.ids.length} ID DOM`);
  }
  if (symbols.cssVars.length > 0) {
    parts.push(`${symbols.cssVars.length} variabili CSS`);
  }
  if (symbols.storageKeys.length > 0) {
    parts.push(`${symbols.storageKeys.length} chiavi storage`);
  }
  if (parts.length > 0) return parts.join(' · ');
  return `${lines} righe`;
}

export function safeJsonParse(text: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

export function fnv1aHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function fingerprintText(text: string): string {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  return `${normalized.length}:${fnv1aHash(normalized)}`;
}

export function fingerprintImage(file: ProjectFile, sizeBytes: number): string {
  const raw = file.content || '';
  const sample =
    raw.length <= 2048
      ? raw
      : `${raw.slice(0, 768)}|${raw.slice(Math.floor(raw.length / 2) - 256, Math.floor(raw.length / 2) + 256)}|${raw.slice(-768)}`;
  return `${sizeBytes}:${fnv1aHash(sample)}`;
}

export function isPastedAssetDumpPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').toLowerCase();
  return /(^|\/)assets\/aistudio\/.+\.txt$/.test(normalized);
}

