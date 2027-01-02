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
  isInputField?: boolean;
  inputName?: string;
  inputPlaceholder?: string;
  inputType?: string;
  inputAttrValue?: string;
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
  matchType: 'exact-tag' | 'entity-tag' | 'input-attr' | 'string-literal' | 'raw-unique' | 'asset-overwrite' | 'asset-replace' | 'none';
  assetPath?: string;
  message: string;
}

export const SKIP_TEXT_EXT = /\.(lock|lockb|map|min\.js|min\.css|wasm|pdf|zip|woff2?|ttf|otf|eot)$/i;
export const SKIP_BASENAMES = new Set([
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

export function decodeHtmlEntities(input: string): string {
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

export function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function escapeJsxText(text: string): string {
  return text
    .replace(/\{/g, "{'{'}")
    .replace(/\}/g, "{'}'}")
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function escapeStringForQuote(text: string, quote: string): string {
  let out = text.replace(/\\/g, '\\\\');
  if (quote === '"') out = out.replace(/"/g, '\\"');
  else if (quote === "'") out = out.replace(/'/g, "\\'");
  else if (quote === '`') out = out.replace(/`/g, '\\`').replace(/\$\{/g, '\\${');
  out = out.replace(/\r?\n/g, '\\n');
  return out;
}

export function normalizeWs(str: string): string {
  return str.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}

export function isEditableTextFile(file: ProjectFile): boolean {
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

export function getTextFilePriority(path: string, preferredPath?: string): number {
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

export interface TextCandidate {
  start: number;
  end: number;
  fileIndex: number;
  matchType: 'exact-tag' | 'entity-tag' | 'input-attr' | 'string-literal' | 'raw-unique';
  score: number;
  replacement: string;
}

export function scoreContext(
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

export function preserveEdgeWhitespace(originalSegment: string, newText: string): string {
  const lead = originalSegment.match(/^\s*/)?.[0] ?? '';
  const trail = originalSegment.match(/\s*$/)?.[0] ?? '';
  return `${lead}${newText}${trail}`;
}

export function getIgnoredTagRanges(content: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  const re = /<(style|script)\b[^>]*>[\s\S]*?<\/\1>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(content)) !== null) {
    ranges.push([m.index, m.index + m[0].length]);
  }
  return ranges;
}

export function isInsideRanges(pos: number, ranges: Array<[number, number]>): boolean {
  for (let i = 0; i < ranges.length; i++) {
    const [start, end] = ranges[i];
    if (pos >= start && pos < end) return true;
    if (start > pos) break;
  }
  return false;
}

export function findTagTextCandidates(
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

export function findStringLiteralCandidates(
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

export function escapeHtmlAttr(text: string, quote = '"'): string {
  const base = text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
  return quote === "'"
    ? base.replace(/'/g, '&#39;')
    : base.replace(/"/g, '&quot;');
}

export function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function extractAttrValue(attrs: string, attrName: string): { quote: string; value: string; matchStart: number; matchEnd: number; valStart: number; valEnd: number; isJsxExpr: boolean } | null {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|\\{\\s*(["'\`])((?:\\\\.|(?!\\3)[^\\\\\\r\\n])*)\\3\\s*\\})`, 'i');
  const m = re.exec(attrs);
  if (!m) return null;
  if (m[1] !== undefined) {
    const valOffset = m[0].indexOf('"') + 1;
    return {
      quote: '"',
      value: m[1],
      matchStart: m.index,
      matchEnd: m.index + m[0].length,
      valStart: m.index + valOffset,
      valEnd: m.index + valOffset + m[1].length,
      isJsxExpr: false,
    };
  }
  if (m[2] !== undefined) {
    const valOffset = m[0].indexOf("'") + 1;
    return {
      quote: "'",
      value: m[2],
      matchStart: m.index,
      matchEnd: m.index + m[0].length,
      valStart: m.index + valOffset,
      valEnd: m.index + valOffset + m[2].length,
      isJsxExpr: false,
    };
  }
  if (m[4] !== undefined) {
    const q = m[3];
    const braceIdx = m[0].indexOf('{');
    const qIdx = m[0].indexOf(q, braceIdx + 1) + 1;
    return {
      quote: q,
      value: m[4],
      matchStart: m.index,
      matchEnd: m.index + m[0].length,
      valStart: m.index + qIdx,
      valEnd: m.index + qIdx + m[4].length,
      isJsxExpr: true,
    };
  }
  return null;
}

