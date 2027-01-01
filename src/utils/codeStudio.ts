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

const IMAGE_EXTS = new Set([
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'ico', 'bmp', 'avif',
  'dds', 'psd', 'heic', 'heif', 'tiff', 'tif', 'tga', 'svg',
]);

const RENDERABLE_IMAGE_EXTS = new Set([
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'ico', 'bmp', 'avif', 'svg',
]);

function uniqueList(items: string[], max = 14): string[] {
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

function estimateByteSize(file: ProjectFile): number {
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

function decodeBase64Prefix(dataUrl: string, maxBytes = 128): Uint8Array | null {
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

function parseDdsHeader(dataUrl: string): { width?: number; height?: number; note?: string } {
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

function parseSvgDimensions(content: string): { width?: number; height?: number } {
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

function classifyFile(file: ProjectFile): FileCategory {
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

function extractSymbols(file: ProjectFile): AnalyzedFile['symbols'] {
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

function summarizeFile(category: FileCategory, symbols: AnalyzedFile['symbols'], path: string, lines: number): string {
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

function safeJsonParse(text: string): Record<string, unknown> | null {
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

function fnv1aHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function fingerprintText(text: string): string {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  return `${normalized.length}:${fnv1aHash(normalized)}`;
}

function fingerprintImage(file: ProjectFile, sizeBytes: number): string {
  const raw = file.content || '';
  const sample =
    raw.length <= 2048
      ? raw
      : `${raw.slice(0, 768)}|${raw.slice(Math.floor(raw.length / 2) - 256, Math.floor(raw.length / 2) + 256)}|${raw.slice(-768)}`;
  return `${sizeBytes}:${fnv1aHash(sample)}`;
}

function isPastedAssetDumpPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').toLowerCase();
  return /(^|\/)assets\/aistudio\/.+\.txt$/.test(normalized);
}

function stripRulesComments(code: string): string {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
}

interface RulesMatchBlock {
  path: string;
  ownBody: string;
}

function extractRulesMatchBlocks(cleanRules: string): RulesMatchBlock[] {
  const blocks: RulesMatchBlock[] = [];
  const regex = /\bmatch\s+(\/(?:[^\s{]+|\{[a-zA-Z0-9_=*]+\})+)\s*\{/g;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(cleanRules)) !== null) {
    const matchPath = match[1].trim();
    const startBrace = match.index + match[0].length - 1;
    let depth = 0;
    let endBrace = -1;
    for (let i = startBrace; i < cleanRules.length; i++) {
      if (cleanRules[i] === '{') depth++;
      else if (cleanRules[i] === '}') {
        depth--;
        if (depth === 0) {
          endBrace = i;
          break;
        }
      }
    }
    if (endBrace === -1) continue;
    const inner = cleanRules.slice(startBrace + 1, endBrace);
    // Keep only allow statements belonging directly to this match block (depth 0 inside inner)
    let innerDepth = 0;
    let ownBody = '';
    for (let i = 0; i < inner.length; i++) {
      const ch = inner[i];
      if (ch === '{') {
        innerDepth++;
      } else if (ch === '}') {
        innerDepth = Math.max(0, innerDepth - 1);
      } else if (innerDepth === 0) {
        ownBody += ch;
      }
    }
    if (!/^\/databases\b/i.test(matchPath)) {
      blocks.push({ path: matchPath, ownBody });
    }
  }

  return blocks;
}

function auditFirestoreRules(
  file: ProjectFile,
  allTextFiles: ProjectFile[]
): {
  openRulesDetected: boolean;
  unauthenticatedRulePaths: string[];
  hasCapabilityKeyIssue: boolean;
  issues: AuditIssue[];
} {
  const clean = stripRulesComments(file.content);
  const issues: AuditIssue[] = [];
  const unauthPaths = new Set<string>();
  let openRulesDetected = false;
  let hasCapabilityKeyIssue = false;

  // 1. Parse helper functions to identify which ones enforce request.auth (transitively)
  const helperBodies = new Map<string, string>();
  const fnRegex = /\bfunction\s+([a-zA-Z0-9_]+)\s*\([^)]*\)\s*\{([^}]*)\}/g;
  let fnMatch: RegExpExecArray | null;
  const capabilityHelpers = new Map<string, string[]>();

  while ((fnMatch = fnRegex.exec(clean)) !== null) {
    const fnName = fnMatch[1];
    const fnBody = fnMatch[2];
    helperBodies.set(fnName, fnBody);

    // Detect hardcoded capability-key strings (e.g. == 'long_secret_token') without request.auth
    if (!/\brequest\.auth\b/.test(fnBody)) {
      const literals = Array.from(
        fnBody.matchAll(/==\s*['"]([a-zA-Z0-9_\-:.]{12,})['"]/g)
      ).map((m) => m[1]);
      if (literals.length > 0) {
        capabilityHelpers.set(fnName, literals);
        hasCapabilityKeyIssue = true;
      }
    }
  }

  const authHelpers = new Set<string>();
  for (const [name, body] of helperBodies.entries()) {
    if (/\brequest\.auth\b/.test(body)) authHelpers.add(name);
  }
  for (let pass = 0; pass < 3; pass++) {
    for (const [name, body] of helperBodies.entries()) {
      if (authHelpers.has(name)) continue;
      for (const known of authHelpers) {
        if (new RegExp(`\\b${known}\\s*\\(`).test(body)) {
          authHelpers.add(name);
          break;
        }
      }
    }
  }

  // 2. Check for completely open `if true;`
  if (/\ballow\s+(?:read|write|get|list|create|update|delete|[a-z,\s]+)\s*:\s*if\s+true\s*;/i.test(clean)) {
    openRulesDetected = true;
    issues.push({
      severity: 'high',
      title: 'Regole Firestore completamente aperte',
      detail: 'È stata trovata una regola "if true;" che consente accessi senza autenticazione.',
      file: file.path,
    });
  }

  // 3. Per-match block check for unauthenticated branches (even if other branches use request.auth)
  const blocks = extractRulesMatchBlocks(clean);
  const unauthWriteFound = { value: false };
  for (const block of blocks) {
    const allowRegex = /\ballow\s+([^:;]+?)\s*:\s*if\s+([^;]+);/gi;
    let aMatch: RegExpExecArray | null;
    while ((aMatch = allowRegex.exec(block.ownBody)) !== null) {
      const verbs = aMatch[1].toLowerCase();
      const cond = aMatch[2].trim();
      if (/^false$/i.test(cond)) continue;

      const hasAuth =
        /\brequest\.auth\b/.test(cond) ||
        Array.from(authHelpers).some((h) => new RegExp(`\\b${h}\\s*\\(`).test(cond));

      if (!hasAuth) {
        unauthPaths.add(block.path);
        if (/\b(write|create|update|delete)\b/.test(verbs)) {
          unauthWriteFound.value = true;
        }
      }
    }
  }

  // Check whether hardcoded capability keys are also exposed in client source code
  const exposedInClient: string[] = [];
  if (hasCapabilityKeyIssue) {
    const allLiterals = Array.from(capabilityHelpers.values()).flat();
    for (const tf of allTextFiles) {
      if (tf.path === file.path || isNoiseFilePath(tf.path, tf.content)) continue;
      if (!/\.(ts|tsx|js|jsx|mjs|cjs|html)$/.test(tf.path.toLowerCase())) continue;
      if (allLiterals.some((lit) => tf.content.includes(lit))) {
        exposedInClient.push(tf.path);
      }
    }
  }

  if (hasCapabilityKeyIssue) {
    const helperNames = Array.from(capabilityHelpers.keys()).slice(0, 3).join(', ');
    const pathList = Array.from(unauthPaths).slice(0, 5).join(', ');
    const clientNote =
      exposedInClient.length > 0
        ? ` La stessa chiave compare nel codice client (${exposedInClient.slice(0, 2).join(', ')}).`
        : '';
    issues.push({
      severity: unauthWriteFound.value ? 'high' : 'medium',
      title: 'Accesso Firestore basato su chiave statica senza request.auth',
      detail: `Le regole usano helper con ID fisso (${helperNames})${pathList ? ` sui percorsi ${pathList}` : ''} senza verificare l’utente autenticato.${clientNote} Chi conosce quell’ID può accedere ai dati.`,
      file: file.path,
    });
  } else if (unauthPaths.size > 0 && !openRulesDetected) {
    const pathList = Array.from(unauthPaths).slice(0, 5).join(', ');
    issues.push({
      severity: unauthWriteFound.value ? 'medium' : 'info',
      title: 'Rami Firestore accessibili senza request.auth',
      detail: `Alcune regole (${pathList}) non verificano request.auth né helper autenticati. Verifica se questi percorsi devono essere pubblici.`,
      file: file.path,
    });
  } else if (
    !openRulesDetected &&
    /\ballow\s+(?:write|create|update|delete)/i.test(clean) &&
    !/\brequest\.auth\b/i.test(clean)
  ) {
    issues.push({
      severity: 'medium',
      title: 'Scrittura Firestore senza controllo request.auth',
      detail: 'Le regole permettono scritture ma non compare alcun controllo su request.auth.',
      file: file.path,
    });
  }

  return {
    openRulesDetected,
    unauthenticatedRulePaths: Array.from(unauthPaths),
    hasCapabilityKeyIssue,
    issues,
  };
}

/**
 * Pure local static analyzer for ANY uploaded app, ZIP archive, or active PatchStudio project.
 * Zero external API calls, zero hardcoded project assumptions.
 */
export function analyzeProjectFiles(
  projectName: string,
  files: ProjectFile[]
): ProjectStudyReport {
  const analyzedFiles: AnalyzedFile[] = [];
  const images: ImageAssetInfo[] = [];
  const monoliths: Array<{ path: string; lines: number }> = [];
  const stackSet = new Set<string>();
  const depsSet = new Set<string>();
  const devDepsSet = new Set<string>();
  const audit: AuditIssue[] = [];

  const database: ProjectStudyReport['database'] = {
    hasFirestoreRules: false,
    hasBlueprint: false,
    hasFirebaseConfig: false,
    entities: [],
    rulePaths: [],
    openRulesDetected: false,
    unauthenticatedRulePaths: [],
    hasCapabilityKeyIssue: false,
  };

  let rawTokens = 0;
  let optimizedTokens = 0;
  let totalLines = 0;

  const textFiles = files.filter((f) => !f.isBinary);

  for (const file of files) {
    const category = classifyFile(file);
    const ext = getFileExtension(file.path);
    const sizeBytes = estimateByteSize(file);
    const isBinary = Boolean(file.isBinary);
    const lines = isBinary ? 0 : countLines(file.content);
    const tokens = isBinary ? 0 : estimateTokens(file.content);
    const isNoise = category === 'noise';
    const symbols = extractSymbols(file);

    rawTokens += tokens;
    totalLines += lines;
    if (!isNoise && !isBinary) {
      optimizedTokens += tokens;
    }

    analyzedFiles.push({
      path: file.path,
      category,
      extension: ext || 'file',
      lines,
      sizeBytes,
      tokens,
      isBinary,
      isNoise,
      symbols,
      summary: summarizeFile(category, symbols, file.path, lines),
    });

    const lowerPath = file.path.toLowerCase();
    const baseName = lowerPath.split('/').pop() || lowerPath;

    // Stack detection by file presence
    if (ext === 'tsx' || ext === 'jsx') stackSet.add('React');
    if (ext === 'ts' || ext === 'tsx' || baseName === 'tsconfig.json') stackSet.add('TypeScript');
    if (baseName.startsWith('vite.config')) stackSet.add('Vite');
    if (baseName === 'vercel.json') stackSet.add('Vercel');
    if (baseName === 'sw.js' || baseName === 'manifest.json' || baseName === 'registersw.js') stackSet.add('PWA');
    if (baseName.startsWith('workbox-')) stackSet.add('Workbox');
    if (ext === 'rules') stackSet.add('Firestore Rules');
    if ((baseName === 'server.ts' || baseName === 'server.js') && !isBinary && /express/i.test(file.content)) {
      stackSet.add('Express');
    }

    // Parse package.json
    if (baseName === 'package.json' && !isBinary) {
      const pkg = safeJsonParse(file.content);
      if (pkg) {
        const deps = (pkg.dependencies && typeof pkg.dependencies === 'object'
          ? pkg.dependencies
          : {}) as Record<string, string>;
        const devDeps = (pkg.devDependencies && typeof pkg.devDependencies === 'object'
          ? pkg.devDependencies
          : {}) as Record<string, string>;
        Object.keys(deps).forEach((d) => depsSet.add(d));
        Object.keys(devDeps).forEach((d) => devDepsSet.add(d));

        const all = new Set([...Object.keys(deps), ...Object.keys(devDeps)]);
        if (all.has('react')) stackSet.add('React');
        if (all.has('next')) stackSet.add('Next.js');
        if (all.has('vue')) stackSet.add('Vue');
        if (all.has('svelte')) stackSet.add('Svelte');
        if (all.has('vite')) stackSet.add('Vite');
        if (all.has('typescript')) stackSet.add('TypeScript');
        if (all.has('tailwindcss') || all.has('@tailwindcss/vite')) stackSet.add('Tailwind CSS');
        if (all.has('firebase') || all.has('firebase-admin')) stackSet.add('Firebase');
        if (all.has('express')) stackSet.add('Express');
        if (all.has('lucide-react')) stackSet.add('Lucide');
        if (all.has('framer-motion') || all.has('motion')) stackSet.add('Motion');
        if (all.has('vite-plugin-pwa') || all.has('workbox-window')) stackSet.add('PWA');
      }
    }

    // Parse firebase-blueprint.json
    if (baseName.includes('blueprint') && ext === 'json' && !isBinary) {
      const bp = safeJsonParse(file.content);
      if (bp) {
        database.hasBlueprint = true;
        stackSet.add('Firebase');
        const entities = bp.entities as Record<string, { properties?: Record<string, unknown> }> | undefined;
        if (entities && typeof entities === 'object') {
          for (const [name, def] of Object.entries(entities)) {
            const fields = def && typeof def === 'object' && def.properties && typeof def.properties === 'object'
              ? Object.keys(def.properties).slice(0, 10)
              : [];
            database.entities.push({ name, fields });
          }
        }
      }
    }

    // Parse firebase config
    if (baseName.includes('firebase') && baseName.includes('config') && ext === 'json' && !isBinary) {
      database.hasFirebaseConfig = true;
      stackSet.add('Firebase');
      if (/"apiKey"\s*:\s*"[^"]{12,}"/i.test(file.content)) {
        audit.push({
          severity: 'info',
          title: 'Configurazione Firebase presente',
          detail:
            'Nel file di configurazione compare una apiKey client. Per Firebase web è normale, ma verifica restrizioni dominio e regole di sicurezza sul server.',
          file: file.path,
        });
      }
    }

    // Parse firestore.rules (per-match auth branch + hardcoded capability-key audit)
    if (ext === 'rules' && !isBinary) {
      database.hasFirestoreRules = true;
      database.rulePaths = uniqueList([...database.rulePaths, ...symbols.rulesMatches], 15);
      const rulesAudit = auditFirestoreRules(file, textFiles);
      if (rulesAudit.openRulesDetected) database.openRulesDetected = true;
      if (rulesAudit.hasCapabilityKeyIssue) database.hasCapabilityKeyIssue = true;
      if (rulesAudit.unauthenticatedRulePaths.length > 0) {
        database.unauthenticatedRulePaths = uniqueList([
          ...(database.unauthenticatedRulePaths || []),
          ...rulesAudit.unauthenticatedRulePaths,
        ], 12);
      }
      audit.push(...rulesAudit.issues);
    }

    // Collect monolithic source files to emit ONE grouped summary after the loop
    if (!isBinary && !isNoise && (category === 'code' || category === 'ui') && lines > 500) {
      monoliths.push({ path: file.path, lines });
    }

    // Check potential hardcoded secrets (skip .env.example and placeholders)
    if (!isBinary && !isNoise && !baseName.endsWith('.example') && !baseName.includes('firebase')) {
      const secretMatch = /(?:sk-[a-zA-Z0-9]{20,}|ghp_[a-zA-Z0-9]{20,}|AIza[0-9A-Za-z\-_]{30,})/.exec(
        file.content
      );
      if (secretMatch) {
        audit.push({
          severity: 'high',
          title: 'Possibile chiave API scritta nel codice',
          detail:
            'È stata rilevata una stringa simile a una chiave segreta. Spostala in variabili d’ambiente server prima di condividere il progetto.',
          file: file.path,
        });
      }
    }

    // Check redundant CDN links when bundler stack exists
    if (!isBinary && ext === 'html' && /cdn\.tailwindcss\.com/i.test(file.content) && stackSet.has('Vite')) {
      audit.push({
        severity: 'info',
        title: 'Tailwind da CDN insieme a Vite',
        detail:
          'Il file HTML carica Tailwind da CDN pur essendo presente una configurazione Vite. Verifica se conviene usare solo la build locale.',
        file: file.path,
      });
    }

    // Check CSS import & Tailwind CSS inside CSS files
    if (!isBinary && ext === 'css' && /@import\s+["']tailwindcss["']/i.test(file.content)) {
      stackSet.add('Tailwind CSS');
    }

    // Collect image assets (both binary images and SVGs)
    if (category === 'image') {
      const format = (ext || 'img').toUpperCase();
      const baseOnly = file.path.split('/').pop() || file.path;
      const stem = baseOnly.replace(/\.[^.]+$/, '');
      const referencedBy = textFiles
        .filter((tf) => {
          if (tf.path === file.path || isNoiseFilePath(tf.path, tf.content)) return false;
          const lc = tf.content.toLowerCase();
          return (
            lc.includes(file.path.toLowerCase()) ||
            lc.includes(baseOnly.toLowerCase()) ||
            (stem.length >= 4 && new RegExp(`["'/]${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["'.]`, 'i').test(tf.content))
          );
        })
        .map((tf) => tf.path);

      let width: number | undefined;
      let height: number | undefined;
      let note: string | undefined;
      let dataUrl: string | undefined;

      if (ext === 'svg' && !isBinary) {
        const dims = parseSvgDimensions(file.content);
        width = dims.width;
        height = dims.height;
        note = 'Grafica vettoriale SVG scalabile.';
        if (typeof btoa === 'function') {
          try {
            dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(file.content)}`;
          } catch {
            dataUrl = undefined;
          }
        }
      } else if (ext === 'dds' && isBinary) {
        const dds = parseDdsHeader(file.content);
        width = dds.width;
        height = dds.height;
        note = dds.note;
      } else if (isBinary) {
        if (RENDERABLE_IMAGE_EXTS.has(ext)) {
          dataUrl = file.content;
        } else {
          note = `Formato grafico ${format} rilevato (anteprima non nativa nel browser).`;
        }
      }

      images.push({
        path: file.path,
        format,
        mimeType: file.mimeType || `image/${ext}`,
        sizeBytes,
        width,
        height,
        dataUrl,
        isRenderable: Boolean(dataUrl),
        referencedBy,
        isUnused: referencedBy.length === 0,
        note,
      });
    }
  }

  // Detect exact duplicate text files (prefer real source files over docs/pasted dumps as canonical)
  const rawFileMap = new Map(files.map((f) => [f.path, f]));
  const textCandidates = analyzedFiles
    .filter((af) => !af.isBinary && !af.isNoise && af.sizeBytes >= 80)
    .sort((a, b) => {
      const rank = (af: AnalyzedFile) =>
        isPastedAssetDumpPath(af.path) ? 3 : af.category === 'docs' ? 2 : af.category === 'config' ? 1 : 0;
      return rank(a) - rank(b) || a.path.length - b.path.length || a.path.localeCompare(b.path);
    });

  const seenTextFp = new Map<string, string>();
  const duplicateTextFiles: AnalyzedFile[] = [];
  for (const af of textCandidates) {
    const raw = rawFileMap.get(af.path);
    if (!raw || raw.content.trim().length < 80) continue;
    const fp = fingerprintText(raw.content);
    const prev = seenTextFp.get(fp);
    if (prev) {
      af.duplicateOf = prev;
      af.excludedByDefault = true;
      af.summary = `Duplicato esatto di ${prev}`;
      duplicateTextFiles.push(af);
    } else {
      seenTextFp.set(fp, af.path);
    }
  }

  // Flag unreferenced pasted .txt transcripts under assets/aistudio/ so they don't bloat AI packs
  const pastedDumpFiles: AnalyzedFile[] = [];
  const cleanNonDumpText = textFiles.filter(
    (tf) => !isNoiseFilePath(tf.path, tf.content) && !isPastedAssetDumpPath(tf.path)
  );
  for (const af of analyzedFiles) {
    if (af.isBinary || af.isNoise || af.duplicateOf) continue;
    if (!isPastedAssetDumpPath(af.path)) continue;
    const baseOnly = (af.path.split('/').pop() || af.path).toLowerCase();
    const isReferenced = cleanNonDumpText.some((tf) => tf.content.toLowerCase().includes(baseOnly));
    if (!isReferenced) {
      af.excludedByDefault = true;
      af.summary = 'Nota/allegato .txt non riferito nel codice (escluso di default)';
      pastedDumpFiles.push(af);
    }
  }

  // Detect duplicate images (prefer referenced images, then shortest path)
  const sortedImages = [...images].sort(
    (a, b) =>
      Number(a.isUnused) - Number(b.isUnused) ||
      a.path.length - b.path.length ||
      a.path.localeCompare(b.path)
  );
  const seenImgFp = new Map<string, string>();
  const duplicateImagesList: ImageAssetInfo[] = [];
  for (const img of sortedImages) {
    const raw = rawFileMap.get(img.path);
    if (!raw || img.sizeBytes === 0) continue;
    const fp = fingerprintImage(raw, img.sizeBytes);
    const prev = seenImgFp.get(fp);
    if (prev) {
      img.duplicateOf = prev;
      duplicateImagesList.push(img);
    } else {
      seenImgFp.set(fp, img.path);
    }
  }

  // Emit ONE grouped warning for monolithic source files (>500 lines), sorted largest-to-smallest
  if (monoliths.length > 0) {
    monoliths.sort((a, b) => b.lines - a.lines);
    if (monoliths.length === 1) {
      const m = monoliths[0];
      audit.push({
        severity: 'medium',
        title: `File molto lungo (${m.lines.toLocaleString('it-IT')} righe)`,
        detail:
          'I file sopra 500 righe rendono le modifiche AI più lente e imprecise. Conviene scomporlo in moduli più piccoli.',
        file: m.path,
      });
    } else {
      const top = monoliths
        .slice(0, 8)
        .map((m) => `${m.path} (${m.lines.toLocaleString('it-IT')} righe)`)
        .join(', ');
      const rest = monoliths.length > 8 ? ` e altri ${monoliths.length - 8}` : '';
      audit.push({
        severity: 'medium',
        title: `${monoliths.length} file molto lunghi (>500 righe)`,
        detail: `I file più grandi rallentano e complicano le modifiche AI: ${top}${rest}. Valuta di scomporli in moduli più piccoli.`,
      });
    }
  }

  // Scan code/HTML files for missing local image references
  const existingPathsLower = new Set(files.map((f) => f.path.toLowerCase()));
  const existingBasesLower = new Set(files.map((f) => (f.path.split('/').pop() || f.path).toLowerCase()));
  const missingImageRefs: ProjectStudyReport['missingImageRefs'] = [];
  const seenMissing = new Set<string>();

  for (const tf of textFiles) {
    if (isInternalArtifactPath(tf.path) || isNoiseFilePath(tf.path, tf.content)) continue;
    const isCodeModule = /\.(ts|tsx|js|jsx|mjs|cjs)$/i.test(tf.path);
    const refs = Array.from(
      tf.content.matchAll(/['"`](?!(?:https?:|data:|blob:|\/\/))([^'"`\s<>()]+\.(?:png|jpg|jpeg|webp|gif|svg|ico|avif|dds|bmp))['"`]/gi)
    );
    for (const m of refs) {
      const cleanedExternal = m[1].replace(/^(?:\.\/|\.\.\/)+(?=https?:\/\/)/i, '');
      if (/^(?:https?:|data:|blob:|\/\/)/i.test(cleanedExternal)) continue;
      const rawRef = cleanedExternal.replace(/^\.?\//, '');
      // Skip JS template literals (e.g. img_${id}.png) and wildcard patterns
      if (rawRef.includes('${') || rawRef.includes('*') || rawRef.includes('{{')) continue;
      const lowerRef = rawRef.toLowerCase();
      const baseRef = lowerRef.split('/').pop() || lowerRef;
      // Generated PWA icon names written by code generators (like pwaGenerator.ts) are not missing assets
      if (
        isCodeModule &&
        /^(pwa-192x192\.png|pwa-512x512\.png|pwa-maskable-512x512\.png|apple-touch-icon\.png)$/.test(
          baseRef
        )
      ) {
        continue;
      }
      const publicPrefixed = `public/${lowerRef}`;
      if (
        !existingPathsLower.has(lowerRef) &&
        !existingPathsLower.has(publicPrefixed) &&
        !existingBasesLower.has(baseRef)
      ) {
        const key = `${tf.path}::${rawRef}`;
        if (!seenMissing.has(key) && missingImageRefs.length < 12) {
          seenMissing.add(key);
          missingImageRefs.push({ ref: rawRef, file: tf.path });
        }
      }
    }
  }

  // Noise bloat audit
  const noiseList = analyzedFiles.filter((f) => f.isNoise);
  const savedTokens = Math.max(0, rawTokens - optimizedTokens);
  const savedPercent = rawTokens > 0 ? Math.round((savedTokens / rawTokens) * 100) : 0;

  if (noiseList.length > 0 && savedTokens > 500) {
    audit.unshift({
      severity: savedPercent >= 40 ? 'high' : 'medium',
      title: `${noiseList.length} file generati/lock gonfiano il contesto (-${savedPercent}% pulendoli)`,
      detail: `File come ${noiseList.slice(0, 3).map((n) => n.path).join(', ')} consumano ~${savedTokens.toLocaleString('it-IT')} token senza descrivere la logica dell’app. Studio Codice li esclude automaticamente dal pack AI.`,
    });
  }

  // Duplicate / pasted dump audits
  if (duplicateTextFiles.length > 0) {
    const dupTokens = duplicateTextFiles.reduce((sum, f) => sum + f.tokens, 0);
    audit.push({
      severity: 'info',
      title: `${duplicateTextFiles.length} file di testo duplicati (~${dupTokens.toLocaleString('it-IT')} token)`,
      detail: `Esclusi di default dal pack AI: ${duplicateTextFiles.slice(0, 3).map((d) => d.path).join(', ')}${duplicateTextFiles.length > 3 ? '…' : ''}.`,
    });
  }
  if (pastedDumpFiles.length > 0) {
    const dumpTokens = pastedDumpFiles.reduce((sum, f) => sum + f.tokens, 0);
    audit.push({
      severity: 'info',
      title: `${pastedDumpFiles.length} allegati .txt in assets/aistudio esclusi (~${dumpTokens.toLocaleString('it-IT')} token)`,
      detail: `Non risultano riferiti dal codice e gonfiano il contesto AI: ${pastedDumpFiles.slice(0, 3).map((d) => d.path).join(', ')}${pastedDumpFiles.length > 3 ? '…' : ''}. Puoi comunque riattivarli in Mappa file.`,
    });
  }
  if (duplicateImagesList.length > 0) {
    audit.push({
      severity: 'info',
      title: `${duplicateImagesList.length} immagini duplicate`,
      detail: `Contenuto identico a un altro asset già presente: ${duplicateImagesList.slice(0, 3).map((d) => d.path).join(', ')}${duplicateImagesList.length > 3 ? '…' : ''}.`,
    });
  }

  // Unused / missing image audits
  const unusedImages = images.filter((img) => img.isUnused && !img.duplicateOf);
  if (unusedImages.length > 0) {
    audit.push({
      severity: 'info',
      title: `${unusedImages.length} immagini non riferite nel codice`,
      detail: `Non risultano importate o citate nei file caricati: ${unusedImages.slice(0, 4).map((i) => i.path).join(', ')}.`,
    });
  }
  if (missingImageRefs.length > 0) {
    audit.push({
      severity: 'medium',
      title: `${missingImageRefs.length} riferimenti a immagini mancanti`,
      detail: `Alcuni percorsi citati nel codice non sono presenti nei file caricati (es. ${missingImageRefs.slice(0, 3).map((r) => r.ref).join(', ')}).`,
    });
  }

  // Sort files cleanly: code -> ui -> database -> config -> image -> docs -> noise
  const order: Record<FileCategory, number> = {
    code: 0,
    ui: 1,
    database: 2,
    config: 3,
    image: 4,
    docs: 5,
    noise: 6,
  };
  analyzedFiles.sort((a, b) => order[a.category] - order[b.category] || a.path.localeCompare(b.path));

  const severityOrder: Record<AuditIssue['severity'], number> = {
    high: 0,
    medium: 1,
    info: 2,
  };
  audit.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);

  return {
    projectName,
    analyzedAt: Date.now(),
    files: analyzedFiles,
    images,
    stack: Array.from(stackSet).sort(),
    dependencies: Array.from(depsSet).sort(),
    devDependencies: Array.from(devDepsSet).sort(),
    database,
    audit,
    missingImageRefs,
    stats: {
      totalFiles: analyzedFiles.length,
      cleanFiles: analyzedFiles.filter((f) => !f.isNoise && !f.isBinary).length,
      noiseFiles: noiseList.length,
      imageFiles: images.length,
      duplicateFiles: duplicateTextFiles.length,
      duplicateImages: duplicateImagesList.length,
      totalLines,
      rawTokens,
      optimizedTokens,
      savedTokens,
      savedPercent,
    },
  };
}

/**
 * Returns the recommended set of file paths for a given AI Pack size preset.
 */
export function getPresetIncludedPaths(
  report: ProjectStudyReport,
  preset: PackPreset
): Set<string> {
  const result = new Set<string>();
  const isEntryPath = (path: string) => {
    const p = path.replace(/\\/g, '/').toLowerCase();
    return (
      p === 'index.html' ||
      /^server\.(ts|js|mjs|cjs)$/.test(p) ||
      /^(src\/)?(main|app|types|index)\.(ts|tsx|js|jsx|css)$/.test(p) ||
      /^app\/(layout|page)\.(ts|tsx|js|jsx)$/.test(p) ||
      /^src\/(index|globals|styles)\.css$/.test(p) ||
      /^(vite|tsconfig|next|vercel|tailwind|postcss)\.config\./.test(p) ||
      p === 'package.json' ||
      p === 'tsconfig.json' ||
      p === 'metadata.json'
    );
  };

  for (const af of report.files) {
    if (af.isBinary || af.isNoise || af.excludedByDefault) continue;

    if (preset === 'full') {
      result.add(af.path);
    } else if (preset === 'compact') {
      if ((af.category === 'code' || af.category === 'ui') && af.lines > 600) continue;
      if (af.category === 'docs' && af.extension === 'txt' && af.lines > 200) continue;
      result.add(af.path);
    } else {
      // 'arch': Architecture, config, database rules/schemas, key entry points, small docs
      if (
        af.category === 'config' ||
        af.category === 'database' ||
        isEntryPath(af.path) ||
        (af.category === 'docs' && af.lines <= 300)
      ) {
        result.add(af.path);
      }
    }
  }

  return result;
}

/**
 * Browser-only helper that resolves exact width x height for renderable raster images.
 */
export async function enrichImageDimensions(
  images: ImageAssetInfo[]
): Promise<ImageAssetInfo[]> {
  if (typeof Image === 'undefined') return images;

  const updated = await Promise.all(
    images.map(async (img) => {
      if (img.width && img.height) return img;
      if (!img.dataUrl || !img.isRenderable) return img;
      return await new Promise<ImageAssetInfo>((resolve) => {
        const el = new Image();
        const timer = setTimeout(() => resolve(img), 1500);
        el.onload = () => {
          clearTimeout(timer);
          resolve({
            ...img,
            width: el.naturalWidth || img.width,
            height: el.naturalHeight || img.height,
          });
        };
        el.onerror = () => {
          clearTimeout(timer);
          resolve(img);
        };
        el.src = img.dataUrl!;
      });
    })
  );

  return updated;
}

function getCodeFenceLang(path: string): string {
  const ext = getFileExtension(path);
  if (ext === 'html' || ext === 'htm') return 'html';
  if (ext === 'css' || ext === 'scss' || ext === 'sass' || ext === 'less') return 'css';
  if (ext === 'js' || ext === 'mjs' || ext === 'cjs') return 'javascript';
  if (ext === 'ts') return 'typescript';
  if (ext === 'tsx') return 'tsx';
  if (ext === 'jsx') return 'jsx';
  if (ext === 'json') return 'json';
  if (ext === 'md') return 'markdown';
  if (ext === 'svg') return 'svg';
  if (ext === 'sql') return 'sql';
  return 'text';
}

function formatImageLine(img: ImageAssetInfo): string {
  const dims = img.width && img.height ? `${img.width}×${img.height}px` : 'dimensioni n/d';
  const usage =
    img.referencedBy.length > 0
      ? `usata in: ${img.referencedBy.join(', ')}`
      : 'NON riferita nel codice';
  return `- ${img.path} [${img.format}, ${dims}, ${formatBytes(img.sizeBytes)}] — ${usage}`;
}

/**
 * Generates a full cleaned dossier + source pack ready to paste straight into Google AI Studio
 * so it understands the architecture, images, database, and issues with minimal token waste.
 */
export function buildAiStudioPack(
  report: ProjectStudyReport,
  rawFiles: ProjectFile[],
  userGoal: string,
  includedPaths?: Set<string>
): string {
  const fileMap = new Map(rawFiles.map((f) => [f.path, f]));
  const selected = report.files.filter((af) => {
    if (af.isBinary) return false;
    if (includedPaths) return includedPaths.has(af.path);
    return !af.isNoise && !af.excludedByDefault;
  });

  const sections: string[] = [
    `# Contesto Progetto Pulito: ${report.projectName}`,
    ``,
    `## Sintesi Tecnica`,
    `- Stack rilevato: ${report.stack.length > 0 ? report.stack.join(', ') : 'Web standard'}`,
    `- File sorgente inclusi: ${selected.length} di ${report.stats.totalFiles} (${report.stats.noiseFiles} file generati/rumore esclusi${report.stats.duplicateFiles > 0 ? `, ${report.stats.duplicateFiles} duplicati esclusi` : ''}, risparmio ~${report.stats.savedPercent}% token)`,
    report.dependencies.length > 0
      ? `- Dipendenze principali: ${report.dependencies.slice(0, 20).join(', ')}`
      : '',
  ].filter(Boolean);

  if (report.database.hasBlueprint || report.database.hasFirestoreRules || report.database.hasFirebaseConfig) {
    sections.push(``, `## Database & Regole`);
    if (report.database.entities.length > 0) {
      report.database.entities.forEach((e) => {
        sections.push(
          `- Entità \`${e.name}\`${e.fields.length > 0 ? `: ${e.fields.join(', ')}` : ''}`
        );
      });
    }
    if (report.database.rulePaths.length > 0) {
      sections.push(`- Percorsi regole: ${report.database.rulePaths.join(', ')}`);
    }
    if (report.database.openRulesDetected) {
      sections.push(`- ATTENZIONE: rilevate regole Firestore aperte ("if true;").`);
    }
    if (report.database.hasCapabilityKeyIssue) {
      sections.push(`- ATTENZIONE: rilevati rami Firestore con chiave statica senza request.auth.`);
    }
  }

  if (report.images.length > 0) {
    sections.push(``, `## Immagini & Asset (${report.images.length})`);
    report.images.forEach((img) => sections.push(formatImageLine(img)));
  }

  if (report.audit.length > 0) {
    sections.push(``, `## Diagnosi Salute Codice`);
    report.audit.forEach((issue) => {
      const tag = issue.severity === 'high' ? 'ALTO' : issue.severity === 'medium' ? 'MEDIO' : 'INFO';
      const where = issue.file ? ` (${issue.file})` : '';
      sections.push(`- [${tag}] ${issue.title}${where}: ${issue.detail}`);
    });
  }

  if (userGoal.trim()) {
    sections.push(``, `## Obiettivo Richiesto`, userGoal.trim());
  }

  sections.push(``, `## Sorgenti Puliti (${selected.length} file)`);
  for (const af of selected) {
    const raw = fileMap.get(af.path);
    if (!raw) continue;
    const lang = getCodeFenceLang(af.path);
    sections.push(
      ``,
      `### ${af.path} (${af.lines} righe)`,
      `\`\`\`${lang}`,
      raw.content.replace(/\n$/, ''),
      `\`\`\``
    );
  }

  return sections.join('\n');
}

/**
 * Generates a compact architecture & symbol digest optimized for Gemini Web chat limits.
 */
export function buildGeminiDigestPack(
  report: ProjectStudyReport,
  rawFiles: ProjectFile[],
  userGoal: string
): string {
  const fileMap = new Map(rawFiles.map((f) => [f.path, f]));
  const cleanFiles = report.files.filter((f) => !f.isNoise && !f.isBinary && !f.excludedByDefault);

  const lines: string[] = [
    `[STUDIO CODICE — ${report.projectName}]`,
    `Agisci come architetto senior. Ti invio la mappa pulita del progetto (senza lockfile/file generati: -${report.stats.savedPercent}% token).`,
    ``,
    `STACK: ${report.stack.length > 0 ? report.stack.join(', ') : 'Web standard'}`,
    report.dependencies.length > 0
      ? `DIPENDENZE: ${report.dependencies.slice(0, 18).join(', ')}`
      : '',
    ``,
    `MAPPA FILE (${cleanFiles.length} puliti, ${report.stats.noiseFiles} esclusi):`,
  ].filter((l) => l !== '');

  for (const af of cleanFiles) {
    const extra: string[] = [];
    if (af.symbols.components.length > 0) extra.push(`comp: ${af.symbols.components.slice(0, 5).join(', ')}`);
    if (af.symbols.functions.length > 0) extra.push(`fn: ${af.symbols.functions.slice(0, 6).join(', ')}`);
    if (af.symbols.storageKeys.length > 0) extra.push(`storage: ${af.symbols.storageKeys.join(', ')}`);
    if (af.symbols.rulesMatches.length > 0) extra.push(`rules: ${af.symbols.rulesMatches.join(', ')}`);
    lines.push(
      `- ${af.path} (${af.lines} righe, ${FILE_CATEGORY_META[af.category].shortLabel})${extra.length ? ' -> ' + extra.join(' | ') : ''}`
    );
  }

  if (report.images.length > 0) {
    lines.push(``, `IMMAGINI & ASSET (${report.images.length}):`);
    report.images.forEach((img) => lines.push(formatImageLine(img)));
  }

  if (report.audit.length > 0) {
    lines.push(``, `AVVISI RILEVATI:`);
    report.audit.slice(0, 8).forEach((issue) => {
      lines.push(`- ${issue.title}${issue.file ? ` [${issue.file}]` : ''}: ${issue.detail}`);
    });
  }

  // Include concise snippets only for very small key files (< 80 lines) so Gemini gets immediate grounding
  const tinyKeyFiles = cleanFiles
    .filter((f) => (f.category === 'config' || f.category === 'database') && f.lines > 0 && f.lines <= 70)
    .slice(0, 4);

  if (tinyKeyFiles.length > 0) {
    lines.push(``, `ESTRATTI CONFIG/DB PRINCIPALI:`);
    for (const af of tinyKeyFiles) {
      const raw = fileMap.get(af.path);
      if (!raw) continue;
      lines.push(
        `FILE: ${af.path}`,
        `\`\`\`${getCodeFenceLang(af.path)}`,
        raw.content.replace(/\n$/, ''),
        `\`\`\``
      );
    }
  }

  lines.push(
    ``,
    `RICHIESTA:`,
    userGoal.trim() ||
      'Analizza architettura, file critici e sicurezza. Indica cosa migliorare per primo e quali file conviene modificare.'
  );

  return lines.join('\n');
}

/**
 * Generates a clean standalone Markdown report (.md) for download or archiving.
 */
export function buildMarkdownDossier(report: ProjectStudyReport): string {
  const out: string[] = [
    `# Studio Codice — ${report.projectName}`,
    ``,
    `- Data analisi: ${new Date(report.analyzedAt).toLocaleString('it-IT')}`,
    `- File totali: ${report.stats.totalFiles} (${report.stats.cleanFiles} puliti, ${report.stats.noiseFiles} generati/rumore, ${report.stats.imageFiles} immagini)`,
    `- Righe totali analizzate: ${report.stats.totalLines.toLocaleString('it-IT')}`,
    `- Token grezzi: ~${report.stats.rawTokens.toLocaleString('it-IT')} → Token puliti: ~${report.stats.optimizedTokens.toLocaleString('it-IT')} (**-${report.stats.savedPercent}%**)`,
    `- Stack: ${report.stack.length > 0 ? report.stack.join(', ') : 'Non specificato'}`,
    ``,
    `## Salute & Miglioramenti`,
  ];

  if (report.audit.length === 0) {
    out.push(`Nessuna criticità evidente rilevata.`);
  } else {
    report.audit.forEach((a) => {
      out.push(`- **${a.title}**${a.file ? ` (\`${a.file}\`)` : ''}: ${a.detail}`);
    });
  }

  if (report.images.length > 0) {
    out.push(``, `## Immagini & Asset`);
    report.images.forEach((img) => out.push(formatImageLine(img)));
  }

  out.push(``, `## Mappa Completa dei File`);
  report.files.forEach((f) => {
    out.push(
      `- \`${f.path}\` — ${FILE_CATEGORY_META[f.category].label} · ${f.lines} righe · ${formatBytes(f.sizeBytes)} · ${f.summary}`
    );
  });

  return out.join('\n');
}

export type ImprovementActionKind =
  | 'remove-noise'
  | 'remove-duplicates'
  | 'remove-pasted-txt'
  | 'remove-duplicate-images'
  | 'remove-unused-images'
  | 'harden-gitignore'
  | 'fix-index-html'
  | 'firestore-auth-guide'
  | 'split-large-files';

export interface ImprovementStep {
  id: string;
  kind: ImprovementActionKind;
  order: number;
  title: string;
  summary: string;
  effort: 'automatico' | 'guidato' | 'editor';
  severity: 'high' | 'medium' | 'info';
  impactLabel: string;
  targetPaths: string[];
  canAutoApply: boolean;
  requiresConfirm?: boolean;
  selectablePaths?: boolean;
  detailLines: string[];
  focusFile?: string;
  microPrompt?: string;
  largeFiles?: Array<{ path: string; lines: number; tokens: number }>;
  suggestedContent?: string;
}

export interface ImprovementApplyResult {
  nextFiles: ProjectFile[];
  changedPaths: string[];
  removedPaths: string[];
  summary: string;
}

const RECOMMENDED_GITIGNORE_ENTRIES = [
  'node_modules/',
  'dist/',
  'build/',
  '.env',
  '.env.local',
  '.env.*.local',
  '.aistudio/',
  '.tempMediaStorage/',
  '*.log',
  '.DS_Store',
];

function computeMissingGitignoreEntries(files: ProjectFile[]): {
  filePath: string;
  existingContent: string;
  missing: string[];
  nextContent: string;
} {
  const existing = files.find(
    (f) => f.path.replace(/\\/g, '/').toLowerCase() === '.gitignore' && !f.isBinary
  );
  const existingContent = existing?.content ?? '';
  const presentLines = new Set(
    existingContent
      .split(/\r?\n/)
      .map((l) => l.trim().replace(/\/+$/, ''))
      .filter((l) => l && !l.startsWith('#'))
  );

  const missing = RECOMMENDED_GITIGNORE_ENTRIES.filter((entry) => {
    const clean = entry.replace(/\/+$/, '');
    if (presentLines.has(clean)) return false;
    // Treat .env.* as satisfied if exact pattern or wildcard is already present
    if (clean === '.env.local' && presentLines.has('.env*')) return false;
    return true;
  });

  const blockHeader = '# Aggiunte consigliate da PatchStudio';
  const baseTrimmed = existingContent.replace(/\s+$/, '');
  const nextContent =
    missing.length === 0
      ? existingContent
      : baseTrimmed
        ? `${baseTrimmed}\n\n${blockHeader}\n${missing.join('\n')}\n`
        : `${blockHeader}\n${missing.join('\n')}\n`;

  return {
    filePath: existing?.path || '.gitignore',
    existingContent,
    missing,
    nextContent,
  };
}

function computeIndexHtmlImprovements(files: ProjectFile[]): {
  filePath: string;
  issues: string[];
  nextContent: string;
} | null {
  const indexFile = files.find(
    (f) =>
      f.path.replace(/\\/g, '/').toLowerCase() === 'index.html' &&
      !f.isBinary
  );
  if (!indexFile) return null;

  let html = indexFile.content;
  const issues: string[] = [];

  if (!/<html[^>]*\blang=["'][^"']+["']/i.test(html) && /<html\b/i.test(html)) {
    html = html.replace(/<html\b([^>]*)>/i, '<html lang="it"$1>');
    issues.push('Aggiungi lang="it" al tag <html>');
  }

  const headInjections: string[] = [];
  if (!/<meta[^>]*charset=/i.test(html)) {
    headInjections.push('  <meta charset="UTF-8" />');
    issues.push('Aggiungi <meta charset="UTF-8" />');
  }
  if (!/<meta[^>]*name=["']viewport["']/i.test(html)) {
    headInjections.push(
      '  <meta name="viewport" content="width=device-width, initial-scale=1.0" />'
    );
    issues.push('Aggiungi meta viewport per mobile');
  }
  if (!/<title[^>]*>[^<]+<\/title>/i.test(html)) {
    headInjections.push('  <title>La mia App</title>');
    issues.push('Aggiungi <title> di base');
  }

  if (headInjections.length > 0) {
    if (/<head[^>]*>/i.test(html)) {
      html = html.replace(/<head[^>]*>/i, (match) => `${match}\n${headInjections.join('\n')}`);
    } else if (/<html[^>]*>/i.test(html)) {
      html = html.replace(/<html[^>]*>/i, (match) => `${match}\n<head>\n${headInjections.join('\n')}\n</head>`);
    }
  }

  if (issues.length === 0) return null;
  return {
    filePath: indexFile.path,
    issues,
    nextContent: html,
  };
}

/**
 * Generates a clean, authenticated Firestore rules starter tailored to the detected rule paths.
 * Never overwrites user files automatically — intended for explicit preview & approval.
 */
export function buildSuggestedFirestoreRules(report: ProjectStudyReport): string {
  const uniquePaths = Array.from(
    new Set(
      (report.database.unauthenticatedRulePaths?.length
        ? report.database.unauthenticatedRulePaths
        : report.database.rulePaths
      )
        .map((p) => p.trim())
        .filter((p) => p && !/^\/databases\b/i.test(p))
    )
  );

  const lines: string[] = [
    `rules_version = '2';`,
    `service cloud.firestore {`,
    `  match /databases/{database}/documents {`,
    `    function isSignedIn() {`,
    `      return request.auth != null;`,
    `    }`,
    ``,
    `    function isOwner(ownerId) {`,
    `      return isSignedIn() && request.auth.uid == ownerId;`,
    `    }`,
    ``,
    `    function ownsIncoming() {`,
    `      return isSignedIn() && request.resource.data.ownerId == request.auth.uid;`,
    `    }`,
    ``,
    `    function ownsExisting() {`,
    `      return isSignedIn() && resource.data.ownerId == request.auth.uid;`,
    `    }`,
    ``,
  ];

  if (uniquePaths.length === 0) {
    lines.push(
      `    match /users/{userId} {`,
      `      allow read, write: if isOwner(userId);`,
      `    }`,
      ``
    );
  } else {
    for (const rawPath of uniquePaths.slice(0, 12)) {
      const normalized = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
      if (/\/users\/\{([^}]+)\}$/i.test(normalized)) {
        const param = /\/users\/\{([^}]+)\}$/i.exec(normalized)?.[1] || 'userId';
        lines.push(
          `    match ${normalized} {`,
          `      allow read, write: if isOwner(${param});`,
          `    }`,
          ``
        );
      } else {
        const hasIdParam = /\{[^}]+\}/.test(normalized);
        const matchLine = hasIdParam ? normalized : `${normalized.replace(/\/$/, '')}/{docId}`;
        lines.push(
          `    match ${matchLine} {`,
          `      allow get, list: if ownsExisting();`,
          `      allow create: if ownsIncoming();`,
          `      allow update, delete: if ownsExisting() && request.resource.data.ownerId == resource.data.ownerId;`,
          `    }`,
          ``
        );
      }
    }
  }

  lines.push(
    `    // Blocca tutto ciò che non è esplicitamente autorizzato`,
    `    match /{document=**} {`,
    `      allow read, write: if false;`,
    `    }`,
    `  }`,
    `}`,
    ``
  );

  return lines.join('\n');
}

/**
 * Builds an ordered, actionable, 100% local improvement plan ("poco poco")
 * so users can clean, harden, and improve ANY project right inside Studio Codice.
 */
export function buildImprovementPlan(
  report: ProjectStudyReport,
  rawFiles: ProjectFile[]
): ImprovementStep[] {
  const steps: ImprovementStep[] = [];
  let order = 1;

  // 1. Noise / generated / lock files
  const noiseFiles = report.files.filter((f) => f.isNoise);
  if (noiseFiles.length > 0) {
    const noiseTokens = noiseFiles.reduce((sum, f) => sum + f.tokens, 0);
    const noiseBytes = noiseFiles.reduce((sum, f) => sum + f.sizeBytes, 0);
    steps.push({
      id: 'step-remove-noise',
      kind: 'remove-noise',
      order: order++,
      title: `Rimuovi ${noiseFiles.length} file di rumore o generati`,
      summary:
        'Elimina lockfile, cache interne, bundle buildati e file generati che non contengono la logica della tua app e gonfiano il progetto.',
      effort: 'automatico',
      severity: report.stats.savedPercent >= 25 ? 'high' : 'medium',
      impactLabel: `-${noiseFiles.length} file · -${noiseTokens.toLocaleString('it-IT')} tok · -${formatBytes(noiseBytes)}`,
      targetPaths: noiseFiles.map((f) => f.path),
      canAutoApply: true,
      selectablePaths: true,
      detailLines: noiseFiles.slice(0, 6).map((f) => `${f.path} (${formatBytes(f.sizeBytes)})`),
    });
  }

  // 2. Exact duplicate text files
  const dupText = report.files.filter((f) => !f.isBinary && !f.isNoise && Boolean(f.duplicateOf));
  if (dupText.length > 0) {
    const dupTokens = dupText.reduce((sum, f) => sum + f.tokens, 0);
    steps.push({
      id: 'step-remove-duplicates',
      kind: 'remove-duplicates',
      order: order++,
      title: `Rimuovi ${dupText.length} file di testo duplicati`,
      summary:
        'Questi file hanno contenuto identico a un altro file principale che viene mantenuto intatto.',
      effort: 'automatico',
      severity: 'info',
      impactLabel: `-${dupText.length} file · -${dupTokens.toLocaleString('it-IT')} tok`,
      targetPaths: dupText.map((f) => f.path),
      canAutoApply: true,
      selectablePaths: true,
      detailLines: dupText.slice(0, 6).map((f) => `${f.path} (= ${f.duplicateOf})`),
    });
  }

  // 3. Unreferenced pasted .txt attachments
  const pastedTxt = report.files.filter(
    (f) => !f.isBinary && !f.isNoise && !f.duplicateOf && Boolean(f.excludedByDefault) && isPastedAssetDumpPath(f.path)
  );
  if (pastedTxt.length > 0) {
    const dumpTokens = pastedTxt.reduce((sum, f) => sum + f.tokens, 0);
    steps.push({
      id: 'step-remove-pasted-txt',
      kind: 'remove-pasted-txt',
      order: order++,
      title: `Pulisci ${pastedTxt.length} allegati .txt non usati`,
      summary:
        'Sono appunti o testi incollati in assets/aistudio che il codice non importa mai. Puoi rimuoverli tutti o sceglierne uno alla volta.',
      effort: 'automatico',
      severity: dumpTokens > 5000 ? 'medium' : 'info',
      impactLabel: `-${pastedTxt.length} file · -${dumpTokens.toLocaleString('it-IT')} tok`,
      targetPaths: pastedTxt.map((f) => f.path),
      canAutoApply: true,
      selectablePaths: true,
      detailLines: pastedTxt.slice(0, 6).map((f) => `${f.path} (~${f.tokens.toLocaleString('it-IT')} tok)`),
    });
  }

  // 4. Duplicate images
  const dupImages = report.images.filter((img) => Boolean(img.duplicateOf));
  if (dupImages.length > 0) {
    const bytes = dupImages.reduce((sum, i) => sum + i.sizeBytes, 0);
    steps.push({
      id: 'step-remove-dup-images',
      kind: 'remove-duplicate-images',
      order: order++,
      title: `Rimuovi ${dupImages.length} immagini duplicate`,
      summary:
        'Immagini identiche byte per byte ad altre già presenti. La copia usata nel codice resta al suo posto.',
      effort: 'automatico',
      severity: 'info',
      impactLabel: `-${dupImages.length} img · -${formatBytes(bytes)}`,
      targetPaths: dupImages.map((i) => i.path),
      canAutoApply: true,
      requiresConfirm: true,
      selectablePaths: true,
      detailLines: dupImages.slice(0, 6).map((i) => `${i.path} (= ${i.duplicateOf})`),
    });
  }

  // 5. Unreferenced images
  const unusedImages = report.images.filter((img) => img.isUnused && !img.duplicateOf);
  if (unusedImages.length > 0) {
    const bytes = unusedImages.reduce((sum, i) => sum + i.sizeBytes, 0);
    steps.push({
      id: 'step-remove-unused-images',
      kind: 'remove-unused-images',
      order: order++,
      title: `Rivedi ed elimina ${unusedImages.length} immagini non riferite`,
      summary:
        'Non compaiono citate nel codice sorgente. Controlla nella lista prima di confermare (alcune potrebbero servire per icone esterne o nomi dinamici).',
      effort: 'automatico',
      severity: bytes > 1024 * 1024 ? 'medium' : 'info',
      impactLabel: `-${unusedImages.length} img · -${formatBytes(bytes)}`,
      targetPaths: unusedImages.map((i) => i.path),
      canAutoApply: true,
      requiresConfirm: true,
      selectablePaths: true,
      detailLines: unusedImages.slice(0, 6).map((i) => `${i.path} (${formatBytes(i.sizeBytes)})`),
    });
  }

  // 6. Harden .gitignore
  const gitignorePlan = computeMissingGitignoreEntries(rawFiles);
  if (gitignorePlan.missing.length > 0 && rawFiles.length >= 2) {
    steps.push({
      id: 'step-harden-gitignore',
      kind: 'harden-gitignore',
      order: order++,
      title: 'Completa .gitignore con le esclusioni sicure',
      summary:
        'Evita di caricare per sbaglio chiavi .env, node_modules, cartelle temporanee o build pesanti quando salvi su GitHub.',
      effort: 'automatico',
      severity: 'info',
      impactLabel: `+${gitignorePlan.missing.length} regole in ${gitignorePlan.filePath}`,
      targetPaths: [gitignorePlan.filePath],
      canAutoApply: true,
      focusFile: gitignorePlan.filePath,
      detailLines: gitignorePlan.missing,
    });
  }

  // 7. Safe index.html quick fixes
  const indexPlan = computeIndexHtmlImprovements(rawFiles);
  if (indexPlan) {
    steps.push({
      id: 'step-fix-index-html',
      kind: 'fix-index-html',
      order: order++,
      title: 'Completa i tag essenziali in index.html',
      summary:
        'Aggiunge in modo sicuro lingua, codifica UTF-8, viewport mobile o titolo mancante senza toccare il resto della pagina.',
      effort: 'automatico',
      severity: 'info',
      impactLabel: `${indexPlan.issues.length} correzioni in ${indexPlan.filePath}`,
      targetPaths: [indexPlan.filePath],
      canAutoApply: true,
      focusFile: indexPlan.filePath,
      detailLines: indexPlan.issues,
    });
  }

  // 8. Firestore rules guided hardening (never auto-overwrite silently!)
  if (report.database.openRulesDetected || report.database.hasCapabilityKeyIssue) {
    const rulesFile = report.files.find((f) => f.extension === 'rules' && !f.isBinary);
    const rulesPath = rulesFile?.path || 'firestore.rules';
    steps.push({
      id: 'step-firestore-auth',
      kind: 'firestore-auth-guide',
      order: order++,
      title: 'Rafforza le regole Firestore con request.auth',
      summary:
        'Sono stati rilevati accessi aperti o chiavi statiche senza verifica dell’utente autenticato. Controlla, modifica se serve e applica la bozza sicura qui dentro.',
      effort: 'guidato',
      severity: 'high',
      impactLabel: rulesPath,
      targetPaths: [rulesPath],
      canAutoApply: false,
      focusFile: rulesPath,
      suggestedContent: buildSuggestedFirestoreRules(report),
      detailLines: report.database.unauthenticatedRulePaths?.slice(0, 6) || [],
      microPrompt: `Aggiorna SOLO il file ${rulesPath} per sostituire chiavi statiche o regole aperte con verifiche request.auth e proprietà ownerId. Mantieni invariati i nomi dei campi e spiega in 3 righe cosa cambia nel client.`,
    });
  }

  // 9. Oversized source files (>500 lines) — split/refactor one at a time
  const largeFiles = report.files
    .filter((f) => !f.isBinary && !f.isNoise && (f.category === 'code' || f.category === 'ui') && f.lines > 500)
    .sort((a, b) => b.lines - a.lines);

  if (largeFiles.length > 0) {
    const top = largeFiles[0];
    steps.push({
      id: 'step-split-large',
      kind: 'split-large-files',
      order: order++,
      title: `Snellisci ${largeFiles.length} file troppo lunghi (>500 righe)`,
      summary:
        'Puoi aprirli uno per uno nell’editor rapido qui dentro per rimuovere codice inutile oppure copiare un mini-prompt mirato su un singolo file.',
      effort: 'editor',
      severity: 'medium',
      impactLabel: `Top: ${top.path} (${top.lines.toLocaleString('it-IT')} righe)`,
      targetPaths: largeFiles.map((f) => f.path),
      canAutoApply: false,
      focusFile: top.path,
      largeFiles: largeFiles.slice(0, 12).map((f) => ({
        path: f.path,
        lines: f.lines,
        tokens: f.tokens,
      })),
      detailLines: largeFiles
        .slice(0, 6)
        .map((f) => `${f.path} — ${f.lines.toLocaleString('it-IT')} righe`),
      microPrompt: `Suddividi SOLO il file ${top.path} (${top.lines} righe) in 2 o 3 moduli più leggibili senza cambiare il comportamento visivo o i dati salvati.`,
    });
  }

  return steps;
}

/**
 * Pure deterministic file transformer for Studio Codice safe cleanups and micro-fixes.
 * Never mutates the incoming array or file objects.
 */
export function applyImprovementToFiles(
  files: ProjectFile[],
  kind: ImprovementActionKind,
  selectedPaths?: string[]
): ImprovementApplyResult {
  const now = Date.now();
  const report = analyzeProjectFiles('temp', files);
  const selectedSet = selectedPaths && selectedPaths.length > 0 ? new Set(selectedPaths) : null;

  const removeMatching = (paths: string[], labelPrefix: string): ImprovementApplyResult => {
    const toRemove = new Set(
      selectedSet ? paths.filter((p) => selectedSet.has(p)) : paths
    );
    if (toRemove.size === 0) {
      return {
        nextFiles: files,
        changedPaths: [],
        removedPaths: [],
        summary: 'Nessun file selezionato da rimuovere.',
      };
    }
    const nextFiles = files.filter((f) => !toRemove.has(f.path));
    const removedPaths = Array.from(toRemove);
    return {
      nextFiles,
      changedPaths: removedPaths,
      removedPaths,
      summary: `${labelPrefix}: rimossi ${removedPaths.length} file`,
    };
  };

  if (kind === 'remove-noise') {
    const paths = report.files.filter((f) => f.isNoise).map((f) => f.path);
    return removeMatching(paths, 'Pulizia file di rumore');
  }

  if (kind === 'remove-duplicates') {
    const paths = report.files
      .filter((f) => !f.isBinary && !f.isNoise && Boolean(f.duplicateOf))
      .map((f) => f.path);
    return removeMatching(paths, 'Rimozione duplicati di testo');
  }

  if (kind === 'remove-pasted-txt') {
    const paths = report.files
      .filter(
        (f) =>
          !f.isBinary &&
          !f.isNoise &&
          !f.duplicateOf &&
          Boolean(f.excludedByDefault) &&
          isPastedAssetDumpPath(f.path)
      )
      .map((f) => f.path);
    return removeMatching(paths, 'Pulizia allegati .txt');
  }

  if (kind === 'remove-duplicate-images') {
    const paths = report.images.filter((i) => Boolean(i.duplicateOf)).map((i) => i.path);
    return removeMatching(paths, 'Rimozione immagini duplicate');
  }

  if (kind === 'remove-unused-images') {
    const paths = report.images
      .filter((i) => i.isUnused && !i.duplicateOf)
      .map((i) => i.path);
    return removeMatching(paths, 'Rimozione immagini non riferite');
  }

  if (kind === 'harden-gitignore') {
    const plan = computeMissingGitignoreEntries(files);
    if (plan.missing.length === 0) {
      return {
        nextFiles: files,
        changedPaths: [],
        removedPaths: [],
        summary: '.gitignore già completo.',
      };
    }
    const exists = files.some((f) => f.path === plan.filePath);
    const nextFiles = exists
      ? files.map((f) =>
          f.path === plan.filePath
            ? { ...f, content: plan.nextContent, sizeBytes: plan.nextContent.length, updatedAt: now }
            : f
        )
      : [
          ...files,
          {
            path: plan.filePath,
            content: plan.nextContent,
            sizeBytes: plan.nextContent.length,
            updatedAt: now,
          },
        ];
    return {
      nextFiles,
      changedPaths: [plan.filePath],
      removedPaths: [],
      summary: `Aggiornato ${plan.filePath} (+${plan.missing.length} regole)`,
    };
  }

  if (kind === 'fix-index-html') {
    const plan = computeIndexHtmlImprovements(files);
    if (!plan) {
      return {
        nextFiles: files,
        changedPaths: [],
        removedPaths: [],
        summary: 'index.html è già completo.',
      };
    }
    const nextFiles = files.map((f) =>
      f.path === plan.filePath
        ? { ...f, content: plan.nextContent, sizeBytes: plan.nextContent.length, updatedAt: now }
        : f
    );
    return {
      nextFiles,
      changedPaths: [plan.filePath],
      removedPaths: [],
      summary: `Ottimizzato ${plan.filePath} (${plan.issues.length} correzioni)`,
    };
  }

  return {
    nextFiles: files,
    changedPaths: [],
    removedPaths: [],
    summary: 'Questa azione richiede conferma guidata o modifica manuale.',
  };
}

/**
 * Computes a transparent 0–100 health score that updates live as the user cleans/improves the project.
 */
export function calculateHealthScore(
  report: ProjectStudyReport,
  rawFiles: ProjectFile[]
): { score: number; label: string } {
  if (report.stats.totalFiles === 0) return { score: 0, label: 'Vuoto' };

  let score = 100;
  // Noise files penalty (up to -22)
  if (report.stats.noiseFiles > 0) {
    const ratio = report.stats.noiseFiles / Math.max(1, report.stats.totalFiles);
    score -= Math.min(22, Math.round(ratio * 45) + 4);
  }
  // Duplicates & unreferenced pasted .txt penalty (up to -12)
  const pastedCount = report.files.filter(
    (f) => !f.isBinary && !f.isNoise && !f.duplicateOf && Boolean(f.excludedByDefault) && isPastedAssetDumpPath(f.path)
  ).length;
  score -= Math.min(6, report.stats.duplicateFiles * 2);
  score -= Math.min(8, pastedCount);

  // Unused / duplicate images (up to -10)
  const unusedImgCount = report.images.filter((i) => i.isUnused && !i.duplicateOf).length;
  score -= Math.min(6, unusedImgCount);
  score -= Math.min(4, report.stats.duplicateImages * 2);

  // Security rules issues (heavy penalty)
  if (report.database.openRulesDetected) score -= 24;
  else if (report.database.hasCapabilityKeyIssue) score -= 18;

  // Hardcoded API key warning
  if (report.audit.some((a) => a.title.includes('Possibile chiave API'))) {
    score -= 20;
  }

  // Missing .gitignore or index.html basics (small)
  if (computeMissingGitignoreEntries(rawFiles).missing.length > 0 && rawFiles.length >= 2) {
    score -= 5;
  }
  if (computeIndexHtmlImprovements(rawFiles)) {
    score -= 4;
  }

  // Monolithic files >500 lines (up to -15)
  const largeCount = report.files.filter(
    (f) => !f.isBinary && !f.isNoise && (f.category === 'code' || f.category === 'ui') && f.lines > 500
  ).length;
  score -= Math.min(15, largeCount * 2);

  const clamped = Math.max(5, Math.min(100, score));
  const label =
    clamped >= 90
      ? 'Ottimo'
      : clamped >= 75
        ? 'Buono'
        : clamped >= 55
          ? 'Da rifinire'
          : 'Da migliorare';

  return { score: clamped, label };
}

