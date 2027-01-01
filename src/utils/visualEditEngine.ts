import { ProjectFile } from '../types';
import { sanitizeFilePath } from './patchEngine';

export interface VisualTextEditPayload {
  oldText: string;
  newText: string;
  tagName?: string;
  id?: string;
  className?: string;
  occurrenceIndex?: number;
  parentTextSnippet?: string;
}

export interface VisualImageEditPayload {
  requestId: string;
  isBackground: boolean;
  src: string;
  originalSrc?: string;
  alt?: string;
  bgCssUrl?: string;
  originalBgCssUrl?: string;
  tagName?: string;
  occurrenceIndex?: number;
}

export interface VisualEditResult {
  ok: boolean;
  nextFiles: ProjectFile[];
  changedPaths: string[];
  matchType: 'exact-tag' | 'entity-tag' | 'string-literal' | 'raw-unique' | 'asset-overwrite' | 'asset-replace' | 'none';
  assetPath?: string;
  message: string;
}

const SKIP_TEXT_EXT = /\.(lock|lockb|map|min\.js|min\.css|wasm|pdf|zip|woff2?|ttf|otf|eot)$/i;
const SKIP_BASENAMES = new Set([
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  'tsconfig.app.json',
  'tsconfig.node.json',
  'vercel.json',
  'bun.lock',
  'bun.lockb',
  'yarn.lock',
  'pnpm-lock.yaml',
  'metadata.json',
  'firebase-blueprint.json',
  'firebase-applet-config.json',
]);

const NAMED_ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&#x27;': "'",
  '&apos;': "'",
  '&nbsp;': ' ',
  '&copy;': '©',
  '&reg;': '®',
  '&trade;': '™',
  '&euro;': '€',
  '&pound;': '£',
  '&ndash;': '–',
  '&mdash;': '—',
  '&hellip;': '…',
  '&lsquo;': '‘',
  '&rsquo;': '’',
  '&ldquo;': '“',
  '&rdquo;': '”',
  '&laquo;': '«',
  '&raquo;': '»',
  '&deg;': '°',
  '&middot;': '·',
  '&bull;': '•',
  '&agrave;': 'à',
  '&egrave;': 'è',
  '&eacute;': 'é',
  '&igrave;': 'ì',
  '&ograve;': 'ò',
  '&ugrave;': 'ù',
  '&Agrave;': 'À',
  '&Egrave;': 'È',
  '&Eacute;': 'É',
  '&Igrave;': 'Ì',
  '&Ograve;': 'Ò',
  '&Ugrave;': 'Ù',
  '&aacute;': 'á',
  '&iacute;': 'í',
  '&oacute;': 'ó',
  '&uacute;': 'ú',
  '&ccedil;': 'ç',
  '&ntilde;': 'ñ',
  '&szlig;': 'ß',
  '&uuml;': 'ü',
  '&ouml;': 'ö',
  '&auml;': 'ä',
};

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex: string) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _m;
    })
    .replace(/&#(\d+);/g, (_m, dec: string) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _m;
    })
    .replace(/&[a-zA-Z0-9#]+;/g, (ent) => NAMED_ENTITIES[ent] ?? ent);
}

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeJsxText(text: string): string {
  return text
    .replace(/\{/g, "{'{'}")
    .replace(/\}/g, "{'}'}")
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeStringForQuote(text: string, quote: string): string {
  let out = text.replace(/\\/g, '\\\\');
  if (quote === '"') out = out.replace(/"/g, '\\"');
  else if (quote === "'") out = out.replace(/'/g, "\\'");
  else if (quote === '`') out = out.replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
  out = out.replace(/\r?\n/g, '\\n');
  return out;
}

function normalizeWs(str: string): string {
  return str.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}

function isEditableTextFile(file: ProjectFile): boolean {
  if (file.isBinary) return false;
  const norm = file.path.replace(/\\/g, '/').toLowerCase();
  if (
    /(^|\/)(\.aistudio|\.tempmediastorage|\.system_generated|node_modules|\.git|dist|build)(\/|$)/.test(
      norm
    )
  ) {
    return false;
  }
  const base = norm.split('/').pop() || norm;
  if (SKIP_BASENAMES.has(base)) return false;
  if (base === 'sw.js' && /workbox|precacheandroute/i.test(file.content)) return false;
  if (SKIP_TEXT_EXT.test(base)) return false;
  return true;
}

function getTextFilePriority(path: string, preferredPath?: string): number {
  const norm = path.replace(/\\/g, '/').toLowerCase();
  if (preferredPath && norm === preferredPath.replace(/\\/g, '/').toLowerCase()) return 0;
  if (norm === 'index.html') return 1;
  if (/\.(html|htm)$/.test(norm)) return 2;
  if (/\.(tsx|jsx|vue|svelte)$/.test(norm)) return 3;
  if (/\.(ts|js|mjs|cjs)$/.test(norm)) return 4;
  if (/\.(json|md|txt|xml|svg)$/.test(norm)) return 5;
  if (/\.(css|scss|sass|less)$/.test(norm)) return 6;
  return 7;
}

interface TextCandidate {
  start: number;
  end: number;
  fileIndex: number;
  matchType: 'exact-tag' | 'entity-tag' | 'string-literal' | 'raw-unique';
  score: number;
  replacement: string;
}

function scoreContext(
  content: string,
  start: number,
  end: number,
  payload: VisualTextEditPayload
): number {
  let score = 0;
  const before = content.slice(Math.max(0, start - 220), start);
  const after = content.slice(end, Math.min(content.length, end + 120));
  const around = before + after;

  if (payload.tagName) {
    const tagLower = payload.tagName.toLowerCase();
    const openRe = new RegExp(`<${tagLower}\\b[^>]*>$`, 'i');
    if (openRe.test(before.trimEnd())) score += 8;
    const closeRe = new RegExp(`^\\s*</${tagLower}\\b`, 'i');
    if (closeRe.test(after)) score += 6;
  }

  if (payload.id) {
    const escapedId = payload.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\bid\\s*=\\s*["']${escapedId}["']`, 'i').test(before)) {
      score += 18;
    }
  }

  if (payload.className) {
    const classes = payload.className
      .split(/\s+/)
      .filter((c) => c.length >= 3 && !c.startsWith('ps-'))
      .slice(0, 4);
    for (const cls of classes) {
      if (before.includes(cls)) score += 3;
    }
  }

  if (payload.parentTextSnippet) {
    const snippetTokens = normalizeWs(payload.parentTextSnippet)
      .toLowerCase()
      .split(' ')
      .filter((w) => w.length >= 4 && w !== normalizeWs(payload.oldText).toLowerCase())
      .slice(0, 5);
    const aroundLower = around.toLowerCase();
    for (const tok of snippetTokens) {
      if (aroundLower.includes(tok)) score += 2;
    }
  }

  return score;
}

function preserveEdgeWhitespace(originalSegment: string, newText: string): string {
  const lead = originalSegment.match(/^\s*/)?.[0] ?? '';
  const trail = originalSegment.match(/\s*$/)?.[0] ?? '';
  return `${lead}${newText}${trail}`;
}

function getIgnoredTagRanges(content: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  const re = /<(style|script)\b[^>]*>[\s\S]*?<\/\1>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) {
    ranges.push([m.index, m.index + m[0].length]);
  }
  return ranges;
}

function isInsideRanges(pos: number, ranges: Array<[number, number]>): boolean {
  for (let i = 0; i < ranges.length; i++) {
    const [start, end] = ranges[i];
    if (pos >= start && pos < end) return true;
    if (start > pos) break;
  }
  return false;
}

function findTagTextCandidates(
  file: ProjectFile,
  fileIndex: number,
  targetNorm: string,
  newText: string,
  payload: VisualTextEditPayload
): TextCandidate[] {
  const isJsx = /\.(tsx|jsx)$/i.test(file.path);
  const content = file.content;
  const ignoredRanges = isJsx ? [] : getIgnoredTagRanges(content);
  const candidates: TextCandidate[] = [];
  const tagTextRe = />([^<]+)</g;

  let m: RegExpExecArray | null;
  while ((m = tagTextRe.exec(content)) !== null) {
    if (ignoredRanges.length > 0 && isInsideRanges(m.index, ignoredRanges)) continue;
    const rawInside = m[1];
    if (!rawInside || !rawInside.trim()) continue;
    // Skip JS/TS comparison snippets like "a > b && c < d"
    if (isJsx && /(&&|\|\||=>|===|!==|\breturn\b|\bconst\b|\blet\b)/.test(rawInside)) {
      continue;
    }

    const rawNorm = normalizeWs(rawInside);
    const decodedNorm = normalizeWs(decodeHtmlEntities(rawInside));

    const isExact = rawNorm === targetNorm;
    const isEntity = !isExact && decodedNorm === targetNorm;
    if (!isExact && !isEntity) continue;

    const start = m.index + 1;
    const end = start + rawInside.length;
    const escapedNew = isJsx ? escapeJsxText(newText) : escapeHtmlText(newText);
    const replacement = preserveEdgeWhitespace(rawInside, escapedNew);

    candidates.push({
      start,
      end,
      fileIndex,
      matchType: isExact ? 'exact-tag' : 'entity-tag',
      score: scoreContext(content, start, end, payload) + (isExact ? 5 : 4),
      replacement,
    });
  }

  return candidates;
}

function findStringLiteralCandidates(
  file: ProjectFile,
  fileIndex: number,
  targetNorm: string,
  newText: string,
  payload: VisualTextEditPayload
): TextCandidate[] {
  if (!/\.(tsx|jsx|ts|js|mjs|cjs|json|vue|svelte)$/i.test(file.path)) return [];
  const content = file.content;
  const candidates: TextCandidate[] = [];
  const strRe = /(["'`])((?:\\.|(?!\1)[^\\\r\n])*)\1/g;

  let m: RegExpExecArray | null;
  while ((m = strRe.exec(content)) !== null) {
    const quote = m[1];
    const inner = m[2];
    if (!inner || inner.length > 500) continue;

    const unescaped = inner
      .replace(/\\n/g, ' ')
      .replace(/\\t/g, ' ')
      .replace(/\\"/g, '"')
      .replace(/\\'/g, "'")
      .replace(/\\`/g, '`')
      .replace(/\\\\/g, '\\');

    const innerNorm = normalizeWs(unescaped);
    const decodedNorm = normalizeWs(decodeHtmlEntities(unescaped));
    if (innerNorm !== targetNorm && decodedNorm !== targetNorm) continue;

    const start = m.index + 1;
    const end = start + inner.length;
    // Skip import paths, className/id attributes if possible
    const before = content.slice(Math.max(0, start - 32), start);
    if (/\b(?:import|from|require|className|class|id|href|src|data-[a-z-]+)\s*[:=]?\s*$/.test(before)) {
      continue;
    }

    candidates.push({
      start,
      end,
      fileIndex,
      matchType: 'string-literal',
      score: scoreContext(content, start, end, payload),
      replacement: escapeStringForQuote(newText, quote),
    });
  }

  return candidates;
}

/**
 * Applies a direct inline text edit from the live preview back into the real project source files.
 */
export function applyVisualTextEdit(
  files: ProjectFile[],
  payload: VisualTextEditPayload,
  preferredPath?: string
): VisualEditResult {
  const targetNorm = normalizeWs(payload.oldText);
  const newText = payload.newText.replace(/\r/g, '');
  const newNorm = normalizeWs(newText);

  if (!targetNorm || targetNorm === newNorm) {
    return {
      ok: false,
      nextFiles: files,
      changedPaths: [],
      matchType: 'none',
      message: 'Nessun cambiamento rilevato.',
    };
  }

  const editableIndices = files
    .map((f, idx) => ({ f, idx }))
    .filter(({ f }) => isEditableTextFile(f))
    .sort((a, b) => {
      const pa = getTextFilePriority(a.f.path, preferredPath);
      const pb = getTextFilePriority(b.f.path, preferredPath);
      if (pa !== pb) return pa - pb;
      return a.f.path.localeCompare(b.f.path);
    });

  // 1) Try HTML/JSX tag text matches first across prioritized files
  for (const { f, idx } of editableIndices) {
    const tagHits = findTagTextCandidates(f, idx, targetNorm, newText, payload);
    if (tagHits.length === 0) continue;

    let chosen: TextCandidate;
    if (tagHits.length === 1) {
      chosen = tagHits[0];
    } else {
      const maxScore = Math.max(...tagHits.map((c) => c.score));
      const best = tagHits.filter((c) => c.score === maxScore);
      if (best.length === 1) {
        chosen = best[0];
      } else {
        const occ = Math.max(0, Math.min(best.length - 1, payload.occurrenceIndex ?? 0));
        chosen = best[occ];
      }
    }

    const updatedContent =
      f.content.slice(0, chosen.start) +
      chosen.replacement +
      f.content.slice(chosen.end);

    const nextFiles = files.map((item, i) =>
      i === idx
        ? {
            ...item,
            content: updatedContent,
            sizeBytes: new TextEncoder().encode(updatedContent).length,
            updatedAt: Date.now(),
          }
        : item
    );

    return {
      ok: true,
      nextFiles,
      changedPaths: [f.path],
      matchType: chosen.matchType,
      message: `Testo aggiornato in ${f.path}`,
    };
  }

  // 2) Try JS/TS/JSON string literal matches
  for (const { f, idx } of editableIndices) {
    const strHits = findStringLiteralCandidates(f, idx, targetNorm, newText, payload);
    if (strHits.length === 0) continue;

    const maxScore = Math.max(...strHits.map((c) => c.score));
    const best = strHits.filter((c) => c.score === maxScore);
    const occ = Math.max(0, Math.min(best.length - 1, payload.occurrenceIndex ?? 0));
    const chosen = best[occ];

    const updatedContent =
      f.content.slice(0, chosen.start) +
      chosen.replacement +
      f.content.slice(chosen.end);

    const nextFiles = files.map((item, i) =>
      i === idx
        ? {
            ...item,
            content: updatedContent,
            sizeBytes: new TextEncoder().encode(updatedContent).length,
            updatedAt: Date.now(),
          }
        : item
    );

    return {
      ok: true,
      nextFiles,
      changedPaths: [f.path],
      matchType: 'string-literal',
      message: `Testo aggiornato in ${f.path}`,
    };
  }

  // 3) Fallback: unique exact raw substring in a file (only when oldText >= 3 chars)
  if (payload.oldText.trim().length >= 3) {
    const trimmedOld = payload.oldText.trim();
    for (const { f, idx } of editableIndices) {
      const first = f.content.indexOf(trimmedOld);
      if (first === -1) continue;
      const second = f.content.indexOf(trimmedOld, first + trimmedOld.length);
      if (second !== -1) continue;

      const isHtml = /\.(html|htm|svg|vue|svelte)$/i.test(f.path);
      const safeNew = isHtml ? escapeHtmlText(newText) : newText;
      const updatedContent =
        f.content.slice(0, first) +
        safeNew +
        f.content.slice(first + trimmedOld.length);

      const nextFiles = files.map((item, i) =>
        i === idx
          ? {
              ...item,
              content: updatedContent,
              sizeBytes: new TextEncoder().encode(updatedContent).length,
              updatedAt: Date.now(),
            }
          : item
      );

      return {
        ok: true,
        nextFiles,
        changedPaths: [f.path],
        matchType: 'raw-unique',
        message: `Testo aggiornato in ${f.path}`,
      };
    }
  }

  return {
    ok: false,
    nextFiles: files,
    changedPaths: [],
    matchType: 'none',
    message:
      'Testo aggiornato solo in anteprima (potrebbe essere generato dinamicamente da script o dati esterni).',
  };
}

function normalizeAssetRef(raw: string): string {
  return raw
    .trim()
    .split('?')[0]
    .split('#')[0]
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '');
}

function mimeToExt(mimeType: string, fileName?: string): string {
  const nameExt = fileName?.split('.').pop()?.toLowerCase();
  if (nameExt && /^(png|jpg|jpeg|webp|gif|svg|ico|bmp|avif)$/.test(nameExt)) {
    return nameExt === 'jpeg' ? 'jpg' : nameExt;
  }
  const clean = mimeType.toLowerCase().split(';')[0].trim();
  if (clean === 'image/png') return 'png';
  if (clean === 'image/jpeg' || clean === 'image/jpg') return 'jpg';
  if (clean === 'image/webp') return 'webp';
  if (clean === 'image/gif') return 'gif';
  if (clean === 'image/svg+xml') return 'svg';
  if (clean === 'image/x-icon' || clean === 'image/vnd.microsoft.icon') return 'ico';
  if (clean === 'image/bmp') return 'bmp';
  if (clean === 'image/avif') return 'avif';
  return 'png';
}

function findMatchingAssetIndex(files: ProjectFile[], refCandidates: string[]): number {
  for (const rawRef of refCandidates) {
    if (!rawRef || /^(https?:|data:|blob:|\/\/)/i.test(rawRef.trim())) continue;
    const norm = normalizeAssetRef(rawRef);
    if (!norm) continue;

    let decoded = norm;
    try {
      decoded = decodeURIComponent(norm);
    } catch {
      // ignore
    }

    const candidates = new Set<string>([
      norm.toLowerCase(),
      `public/${norm.toLowerCase()}`,
      decoded.toLowerCase(),
      `public/${decoded.toLowerCase()}`,
    ]);

    const exactIdx = files.findIndex((f) => {
      const fp = normalizeAssetRef(f.path).toLowerCase();
      return candidates.has(fp);
    });
    if (exactIdx !== -1) return exactIdx;

    // Fallback: unique basename match among image assets
    const base = decoded.split('/').pop()?.toLowerCase() || '';
    if (base && /\.(png|jpe?g|webp|gif|svg|ico|bmp|avif)$/i.test(base)) {
      const matches = files
        .map((f, idx) => ({ f, idx }))
        .filter(({ f }) => {
          const fb = f.path.split('/').pop()?.toLowerCase() || '';
          return fb === base && (f.isBinary || f.path.toLowerCase().endsWith('.svg'));
        });
      if (matches.length === 1) return matches[0].idx;
    }
  }
  return -1;
}

function makeUniqueAssetPath(files: ProjectFile[], fileName: string, mimeType: string): string {
  const existing = new Set(files.map((f) => f.path.toLowerCase()));
  const ext = mimeToExt(mimeType, fileName);
  const rawStem = fileName
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24) || 'img';
  const shortId = Math.random().toString(36).slice(2, 6);
  let candidate = sanitizeFilePath(`assets/img_${rawStem}_${shortId}.${ext}`) || `assets/img_${Date.now()}.${ext}`;
  let counter = 2;
  while (existing.has(candidate.toLowerCase())) {
    candidate = `assets/img_${rawStem}_${shortId}_${counter}.${ext}`;
    counter++;
  }
  return candidate;
}

function replaceAllSafe(haystack: string, needle: string, replacement: string): { text: string; count: number } {
  if (!needle) return { text: haystack, count: 0 };
  const parts = haystack.split(needle);
  if (parts.length <= 1) return { text: haystack, count: 0 };
  return { text: parts.join(replacement), count: parts.length - 1 };
}

/**
 * Replaces a clicked image (or CSS background-image) in the real project files:
 * - Overwrites the existing local asset file when found (cleanest for MHTML/ZIP/static/React assets).
 * - Otherwise adds a new asset in assets/ and rewrites matching src/url(...) references across source files.
 */
export function applyVisualImageEdit(
  files: ProjectFile[],
  payload: VisualImageEditPayload,
  newDataUrl: string,
  newFileName: string,
  newMimeType: string,
  newSizeBytes: number
): VisualEditResult {
  const now = Date.now();
  const effectiveMime = newMimeType || 'image/png';
  const refCandidates = [
    payload.originalSrc || '',
    payload.originalBgCssUrl || '',
    payload.bgCssUrl || '',
    payload.src || '',
  ].filter(Boolean);

  // 1) Try overwriting an existing local binary/SVG asset file directly
  const matchedIdx = findMatchingAssetIndex(files, refCandidates);
  if (matchedIdx !== -1) {
    const targetFile = files[matchedIdx];
    const isSvgText = !targetFile.isBinary && targetFile.path.toLowerCase().endsWith('.svg');

    if (isSvgText && effectiveMime === 'image/svg+xml' && newDataUrl.startsWith('data:image/svg+xml')) {
      const comma = newDataUrl.indexOf(',');
      let svgContent = '';
      if (comma !== -1) {
        const meta = newDataUrl.slice(0, comma);
        const body = newDataUrl.slice(comma + 1);
        svgContent = meta.includes(';base64') ? atob(body) : decodeURIComponent(body);
      }
      if (svgContent.trim()) {
        const nextFiles = files.map((f, idx) =>
          idx === matchedIdx
            ? { ...f, content: svgContent, sizeBytes: newSizeBytes, updatedAt: now }
            : f
        );
        return {
          ok: true,
          nextFiles,
          changedPaths: [targetFile.path],
          matchType: 'asset-overwrite',
          assetPath: targetFile.path,
          message: `Immagine sostituita in ${targetFile.path}`,
        };
      }
    }

    // If replacing an existing text SVG with a raster image, add new raster asset and rewrite refs
    if (isSvgText && effectiveMime !== 'image/svg+xml') {
      const newAssetPath = makeUniqueAssetPath(files, newFileName, effectiveMime);
      const oldBase = targetFile.path.replace(/^public\//i, '');
      const changedPaths = [newAssetPath];
      const updated = files.map((f) => {
        if (!isEditableTextFile(f)) return f;
        let next = f.content;
        const variants = [targetFile.path, oldBase, `./${oldBase}`, `/${oldBase}`];
        let touched = false;
        for (const v of variants) {
          const r = replaceAllSafe(next, v, newAssetPath);
          if (r.count > 0) {
            next = r.text;
            touched = true;
          }
        }
        if (touched) {
          changedPaths.push(f.path);
          return {
            ...f,
            content: next,
            sizeBytes: new TextEncoder().encode(next).length,
            updatedAt: now,
          };
        }
        return f;
      });
      updated.push({
        path: newAssetPath,
        content: newDataUrl,
        isBinary: true,
        mimeType: effectiveMime,
        sizeBytes: newSizeBytes,
        updatedAt: now,
      });
      return {
        ok: true,
        nextFiles: updated,
        changedPaths,
        matchType: 'asset-replace',
        assetPath: newAssetPath,
        message: `Immagine sostituita con ${newAssetPath}`,
      };
    }

    const nextFiles = files.map((f, idx) =>
      idx === matchedIdx
        ? {
            ...f,
            content: newDataUrl,
            isBinary: true,
            mimeType: effectiveMime,
            sizeBytes: newSizeBytes,
            updatedAt: now,
          }
        : f
    );

    return {
      ok: true,
      nextFiles,
      changedPaths: [targetFile.path],
      matchType: 'asset-overwrite',
      assetPath: targetFile.path,
      message: `Immagine sostituita in ${targetFile.path}`,
    };
  }

  // 2) External URL or inline data: URL -> save new asset and rewrite references in source files
  const newAssetPath = makeUniqueAssetPath(files, newFileName, effectiveMime);
  const rawTargets = new Set<string>();
  for (const r of refCandidates) {
    const trimmed = r.trim();
    if (!trimmed) continue;
    rawTargets.add(trimmed);
    if (trimmed.includes('&')) {
      rawTargets.add(trimmed.replace(/&/g, '&amp;'));
    }
    if (trimmed.includes('&amp;')) {
      rawTargets.add(trimmed.replace(/&amp;/g, '&'));
    }
  }

  const changedPaths: string[] = [];
  const nextFiles = files.map((f) => {
    if (!isEditableTextFile(f)) return f;
    let next = f.content;
    let touched = false;
    for (const target of rawTargets) {
      if (target.length < 6) continue;
      // Avoid accidental giant base64 equality miss by checking exact target first
      const r = replaceAllSafe(next, target, newAssetPath);
      if (r.count > 0) {
        next = r.text;
        touched = true;
      }
    }
    if (touched) {
      changedPaths.push(f.path);
      return {
        ...f,
        content: next,
        sizeBytes: new TextEncoder().encode(next).length,
        updatedAt: now,
      };
    }
    return f;
  });

  if (changedPaths.length > 0) {
    nextFiles.push({
      path: newAssetPath,
      content: newDataUrl,
      isBinary: true,
      mimeType: effectiveMime,
      sizeBytes: newSizeBytes,
      updatedAt: now,
    });
    return {
      ok: true,
      nextFiles,
      changedPaths: [newAssetPath, ...changedPaths],
      matchType: 'asset-replace',
      assetPath: newAssetPath,
      message: `Immagine sostituita in ${changedPaths[0]}`,
    };
  }

  return {
    ok: false,
    nextFiles: files,
    changedPaths: [],
    matchType: 'none',
    message:
      'Immagine sostituita in anteprima (riferimento non trovato direttamente nei sorgenti).',
  };
}

/**
 * Self-contained inline script injected into live preview iframes to enable
 * click-to-edit text and click-to-replace images for any HTML/MHTML/React/Vite page.
 */
export function buildVisualEditorScript(): string {
  return `<script data-ps-visual-editor="1">
(function(){
  if (window.__PS_VISUAL_EDITOR_INSTALLED__) return;
  window.__PS_VISUAL_EDITOR_INSTALLED__ = true;

  var editMode = false;
  var activeTextEl = null;
  var activeTextOld = '';
  var activeTextMeta = null;
  var hoveredEl = null;
  var pendingImages = new Map();
  var reqCounter = 0;

  var NON_TEXT_TAGS = {
    SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEMPLATE: 1, META: 1, LINK: 1, HEAD: 1,
    HTML: 1, BODY: 1, INPUT: 1, TEXTAREA: 1, SELECT: 1, OPTION: 1, CANVAS: 1,
    VIDEO: 1, AUDIO: 1, IFRAME: 1, SVG: 1, PATH: 1, CIRCLE: 1, RECT: 1,
    LINE: 1, POLYGON: 1, POLYLINE: 1, ELLIPSE: 1, G: 1, DEFS: 1, USE: 1,
    HR: 1, BR: 1, IMG: 1
  };

  var MULTILINE_TAGS = {
    P: 1, LI: 1, BLOCKQUOTE: 1, PRE: 1, FIGCAPTION: 1, DD: 1, TD: 1, TH: 1, DIV: 1
  };

  var styleEl = document.createElement('style');
  styleEl.setAttribute('data-ps-visual-editor-style', '1');
  styleEl.textContent = [
    '[data-ps-edit-mode="on"],',
    '[data-ps-edit-mode="on"] * {',
    '  user-select: text !important;',
    '  -webkit-user-select: text !important;',
    '}',
    '[data-ps-edit-mode="on"] [data-ps-hover="text"] {',
    '  outline: 2px dashed #3b82f6 !important;',
    '  outline-offset: 2px !important;',
    '  cursor: text !important;',
    '  border-radius: 3px;',
    '}',
    '[data-ps-edit-mode="on"] [data-ps-hover="image"] {',
    '  outline: 2.5px solid #10b981 !important;',
    '  outline-offset: 2px !important;',
    '  cursor: pointer !important;',
    '  filter: brightness(0.95) !important;',
    '}',
    '[data-ps-edit-mode="on"] [data-ps-editing="1"] {',
    '  outline: 2px solid #2563eb !important;',
    '  outline-offset: 2px !important;',
    '  background-color: rgba(59, 130, 246, 0.08) !important;',
    '  min-width: 12px;',
    '}',
    '[data-ps-edit-mode="on"] a,',
    '[data-ps-edit-mode="on"] button {',
    '  cursor: text !important;',
    '}'
  ].join('\\n');

  function mountStyle(){
    if (!styleEl.parentNode) {
      (document.head || document.documentElement).appendChild(styleEl);
    }
  }
  mountStyle();

  function normalizeWs(s){
    return String(s || '').replace(/\\u00a0/g, ' ').replace(/\\s+/g, ' ').trim();
  }

  function extractCssUrl(bgVal){
    if (!bgVal || bgVal === 'none') return '';
    var m = bgVal.match(/url\\(\\s*['"]?([^'")]+)['"]?\\s*\\)/i);
    return m ? m[1] : '';
  }

  function findBackgroundImageEl(target){
    var el = target && target.nodeType === 1 ? target : (target && target.parentElement);
    var depth = 0;
    while (el && el !== document.body && el !== document.documentElement && depth < 3) {
      if (el.tagName !== 'HTML' && el.tagName !== 'BODY') {
        try {
          var cs = window.getComputedStyle(el);
          var url = extractCssUrl(cs.backgroundImage);
          if (url && !/^data:image\\/svg\\+xml.*gradient/i.test(url)) {
            return { el: el, bgUrl: url };
          }
        } catch (e) {}
      }
      el = el.parentElement;
      depth++;
    }
    return null;
  }

  function isEditableTextEl(el){
    if (!el || el.nodeType !== 1) return false;
    if (NON_TEXT_TAGS[el.tagName]) return false;
    // Prefer leaf elements or elements with meaningful direct text nodes
    var directText = '';
    for (var i = 0; i < el.childNodes.length; i++) {
      var n = el.childNodes[i];
      if (n.nodeType === 3) directText += n.textContent || '';
    }
    if (normalizeWs(directText).length > 0) {
      // Avoid grabbing huge container divs that wrap many child blocks
      var hasBlockChild = el.querySelector && el.querySelector('div,section,article,main,header,footer,ul,ol,table,form');
      if (!hasBlockChild || el.childElementCount <= 2) {
        return true;
      }
    }
    // Also allow empty-ish inline formatting tags only if they have short total text and no child elements
    if (el.childElementCount === 0 && normalizeWs(el.textContent).length > 0) {
      return true;
    }
    return false;
  }

  function resolveTarget(rawTarget){
    var el = rawTarget && rawTarget.nodeType === 1 ? rawTarget : (rawTarget && rawTarget.parentElement);
    if (!el || el === document.documentElement || el === document.body) return null;

    if (el.tagName === 'IMG') {
      return { kind: 'image', el: el, isBackground: false, bgUrl: '' };
    }
    if (el.tagName === 'PICTURE') {
      var innerImg = el.querySelector('img');
      if (innerImg) return { kind: 'image', el: innerImg, isBackground: false, bgUrl: '' };
    }

    // Check if user clicked inside a text element
    var cur = el;
    var depth = 0;
    while (cur && cur !== document.body && cur !== document.documentElement && depth < 4) {
      if (cur.tagName === 'IMG') {
        return { kind: 'image', el: cur, isBackground: false, bgUrl: '' };
      }
      if (isEditableTextEl(cur)) {
        return { kind: 'text', el: cur, isBackground: false, bgUrl: '' };
      }
      cur = cur.parentElement;
      depth++;
    }

    // Otherwise check CSS background-image on element or immediate ancestor
    var bgHit = findBackgroundImageEl(el);
    if (bgHit) {
      return { kind: 'image', el: bgHit.el, isBackground: true, bgUrl: bgHit.bgUrl };
    }
    return null;
  }

  function clearHover(){
    if (hoveredEl) {
      hoveredEl.removeAttribute('data-ps-hover');
      hoveredEl = null;
    }
  }

  function computeOccurrenceIndex(el, text){
    var norm = normalizeWs(text);
    var all = document.querySelectorAll(el.tagName);
    var idx = 0;
    for (var i = 0; i < all.length; i++) {
      var cand = all[i];
      if (cand === el) return idx;
      if (normalizeWs(cand.textContent) === norm) idx++;
    }
    return 0;
  }

  function commitActiveText(cancel){
    if (!activeTextEl) return;
    var el = activeTextEl;
    var oldText = activeTextOld;
    var meta = activeTextMeta;
    activeTextEl = null;
    activeTextOld = '';
    activeTextMeta = null;

    el.removeAttribute('data-ps-editing');
    el.removeAttribute('contenteditable');
    if (meta && meta.hadTabIndex === false) {
      el.removeAttribute('tabindex');
    }

    var newText = el.innerText !== undefined ? el.innerText : (el.textContent || '');
    if (cancel) {
      el.textContent = oldText;
      return;
    }

    if (normalizeWs(newText) !== normalizeWs(oldText)) {
      try {
        parent.postMessage({
          source: 'patchstudio-visual-edit',
          kind: 'text',
          oldText: oldText,
          newText: newText,
          tagName: meta ? meta.tagName : el.tagName.toLowerCase(),
          id: meta ? meta.id : '',
          className: meta ? meta.className : '',
          occurrenceIndex: meta ? meta.occurrenceIndex : 0,
          parentTextSnippet: meta ? meta.parentTextSnippet : ''
        }, '*');
      } catch (e) {}
    }
  }

  function startTextEdit(el){
    if (activeTextEl === el) return;
    if (activeTextEl) commitActiveText(false);

    var oldText = el.innerText !== undefined ? el.innerText : (el.textContent || '');
    var parentEl = el.parentElement;
    activeTextEl = el;
    activeTextOld = oldText;
    activeTextMeta = {
      tagName: el.tagName.toLowerCase(),
      id: el.id || '',
      className: typeof el.className === 'string' ? el.className : '',
      occurrenceIndex: computeOccurrenceIndex(el, oldText),
      parentTextSnippet: parentEl ? normalizeWs(parentEl.textContent).slice(0, 140) : '',
      hadTabIndex: el.hasAttribute('tabindex')
    };

    try {
      el.setAttribute('contenteditable', 'plaintext-only');
    } catch (e) {
      el.setAttribute('contenteditable', 'true');
    }
    el.setAttribute('data-ps-editing', '1');
    el.focus();

    try {
      var range = document.createRange();
      range.selectNodeContents(el);
      var sel = window.getSelection();
      if (sel) {
        sel.removeAllRanges();
        sel.addRange(range);
      }
    } catch (e) {}
  }

  document.addEventListener('mousemove', function(e){
    if (!editMode) return;
    if (activeTextEl && activeTextEl.contains(e.target)) {
      clearHover();
      return;
    }
    var resolved = resolveTarget(e.target);
    if (!resolved) {
      clearHover();
      return;
    }
    if (hoveredEl !== resolved.el) {
      clearHover();
      hoveredEl = resolved.el;
      hoveredEl.setAttribute('data-ps-hover', resolved.kind);
    }
  }, true);

  document.addEventListener('mouseleave', function(){
    clearHover();
  }, true);

  document.addEventListener('click', function(e){
    if (!editMode) return;
    if (activeTextEl && activeTextEl.contains(e.target)) {
      e.stopPropagation();
      return;
    }
    var resolved = resolveTarget(e.target);
    if (!resolved) return;

    e.preventDefault();
    e.stopPropagation();
    if (typeof e.stopImmediatePropagation === 'function') e.stopImmediatePropagation();

    if (resolved.kind === 'image') {
      if (activeTextEl) commitActiveText(false);
      var el = resolved.el;
      var requestId = 'imgreq_' + Date.now() + '_' + (++reqCounter);
      pendingImages.set(requestId, { el: el, isBackground: resolved.isBackground });
      var src = resolved.isBackground ? '' : (el.getAttribute('src') || el.currentSrc || '');
      var origSrc = resolved.isBackground ? '' : (el.getAttribute('data-ps-orig-src') || '');
      var origBg = resolved.isBackground ? (el.getAttribute('data-ps-orig-bg') || '') : '';

      try {
        parent.postMessage({
          source: 'patchstudio-visual-edit',
          kind: 'image-click',
          requestId: requestId,
          isBackground: resolved.isBackground,
          src: src,
          originalSrc: origSrc,
          bgCssUrl: resolved.bgUrl,
          originalBgCssUrl: origBg,
          alt: el.getAttribute('alt') || '',
          tagName: el.tagName.toLowerCase()
        }, '*');
      } catch (err) {}
    } else if (resolved.kind === 'text') {
      clearHover();
      startTextEdit(resolved.el);
    }
  }, true);

  document.addEventListener('keydown', function(e){
    if (!activeTextEl) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      commitActiveText(true);
    } else if (e.key === 'Enter' && !e.shiftKey) {
      if (!MULTILINE_TAGS[activeTextEl.tagName]) {
        e.preventDefault();
        e.stopPropagation();
        commitActiveText(false);
      }
    }
  }, true);

  document.addEventListener('blur', function(e){
    if (activeTextEl && e.target === activeTextEl) {
      commitActiveText(false);
    }
  }, true);

  document.addEventListener('submit', function(e){
    if (!editMode) return;
    e.preventDefault();
    e.stopPropagation();
  }, true);

  function broadcastToChildFrames(msg){
    var frames = document.querySelectorAll('iframe');
    for (var i = 0; i < frames.length; i++) {
      try {
        if (frames[i].contentWindow) {
          frames[i].contentWindow.postMessage(msg, '*');
        }
      } catch (e) {}
    }
  }

  window.addEventListener('message', function(event){
    var data = event.data;
    if (!data) return;

    // Relay visual edit events emitted from nested sub-frame iframes up to PatchStudio host
    if (data.source === 'patchstudio-visual-edit' && event.source !== window && event.source !== window.parent) {
      if (data.kind === 'ready') {
        try {
          event.source.postMessage({ source: 'patchstudio-host', type: 'set-edit-mode', enabled: editMode }, '*');
        } catch (e) {}
        return;
      }
      try {
        parent.postMessage(data, '*');
      } catch (e) {}
      return;
    }

    if (data.source !== 'patchstudio-host') return;
    if (data.type === 'set-edit-mode') {
      editMode = Boolean(data.enabled);
      mountStyle();
      document.documentElement.setAttribute('data-ps-edit-mode', editMode ? 'on' : 'off');
      if (!editMode) {
        clearHover();
        if (activeTextEl) commitActiveText(false);
      }
      broadcastToChildFrames(data);
    } else if (data.type === 'apply-image') {
      var entry = pendingImages.get(data.requestId);
      if (entry && entry.el) {
        if (entry.isBackground) {
          entry.el.style.backgroundImage = 'url("' + data.dataUrl + '")';
        } else {
          entry.el.removeAttribute('srcset');
          entry.el.setAttribute('src', data.dataUrl);
        }
        pendingImages.delete(data.requestId);
      } else {
        broadcastToChildFrames(data);
      }
    }
  });

  try {
    parent.postMessage({ source: 'patchstudio-visual-edit', kind: 'ready' }, '*');
  } catch (e) {}
})();
</script>`;
}
