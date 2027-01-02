import { ProjectFile } from '../types';
import {
  escapeRegExp,
  escapeStringForQuote,
  isEditableTextFile,
  normalizeWs,
} from './visualEditTextHelpers';

export interface OpeningTagMatch {
  start: number;
  end: number;
  attrsStart: number;
  attrsEnd: number;
  attrs: string;
  selfClosing: boolean;
}

/**
 * Quote-, comment-, and JSX brace-depth-aware scanner for HTML/JSX opening tags.
 * Never stops prematurely at `=>` or `>` inside `{...}` expressions or quoted strings.
 */
export function findOpeningTags(content: string, tagName: string): OpeningTagMatch[] {
  const results: OpeningTagMatch[] = [];
  const lowerTag = tagName.toLowerCase();
  const len = content.length;
  let i = 0;

  while (i < len) {
    const lt = content.indexOf('<', i);
    if (lt === -1) break;

    // Skip HTML comments <!-- ... -->
    if (content.startsWith('<!--', lt)) {
      const endComment = content.indexOf('-->', lt + 4);
      i = endComment === -1 ? len : endComment + 3;
      continue;
    }

    // Check if tag name matches right after `<`
    const nameStart = lt + 1;
    let nameEnd = nameStart;
    while (nameEnd < len && /[A-Za-z0-9_-]/.test(content[nameEnd])) {
      nameEnd++;
    }
    const foundName = content.slice(nameStart, nameEnd).toLowerCase();
    const nextChar = content[nameEnd] || '';
    const isBoundary =
      nameEnd > nameStart && (nextChar === '' || /[\s/>]/.test(nextChar));

    if (foundName !== lowerTag || !isBoundary) {
      i = lt + 1;
      continue;
    }

    // Scan forward until the genuine closing `>` at braceDepth === 0 and outside quotes/comments
    let pos = nameEnd;
    let braceDepth = 0;
    let quote: '"' | "'" | '`' | null = null;
    const templateBraceStack: number[] = [];
    let foundClose = -1;

    while (pos < len) {
      const ch = content[pos];
      const next = content[pos + 1] || '';

      if (quote) {
        if (ch === '\\') {
          pos += 2;
          continue;
        }
        if (quote === '`' && ch === '$' && next === '{') {
          templateBraceStack.push(braceDepth);
          braceDepth++;
          quote = null;
          pos += 2;
          continue;
        }
        if (ch === quote) {
          quote = null;
        }
        pos++;
        continue;
      }

      // Line/block comments only inside JSX brace expressions
      if (braceDepth > 0) {
        if (ch === '/' && next === '/') {
          const nl = content.indexOf('\n', pos + 2);
          pos = nl === -1 ? len : nl + 1;
          continue;
        }
        if (ch === '/' && next === '*') {
          const endBlock = content.indexOf('*/', pos + 2);
          pos = endBlock === -1 ? len : endBlock + 2;
          continue;
        }
      }

      if (ch === '"' || ch === "'" || ch === '`') {
        quote = ch;
        pos++;
        continue;
      }

      if (ch === '{') {
        braceDepth++;
        pos++;
        continue;
      }

      if (ch === '}') {
        if (braceDepth > 0) {
          braceDepth--;
          if (
            templateBraceStack.length > 0 &&
            templateBraceStack[templateBraceStack.length - 1] === braceDepth
          ) {
            templateBraceStack.pop();
            quote = '`';
          }
        }
        pos++;
        continue;
      }

      if (ch === '>' && braceDepth === 0) {
        foundClose = pos;
        break;
      }

      pos++;
    }

    if (foundClose === -1) {
      break;
    }

    // Check self-closing `/>` right before the closing `>`
    let attrsEnd = foundClose;
    let selfClosing = false;
    let back = foundClose - 1;
    while (back >= nameEnd && /\s/.test(content[back])) back--;
    if (back >= nameEnd && content[back] === '/') {
      selfClosing = true;
      attrsEnd = back;
    }

    results.push({
      start: lt,
      end: foundClose + 1,
      attrsStart: nameEnd,
      attrsEnd,
      attrs: content.slice(nameEnd, attrsEnd),
      selfClosing,
    });

    i = foundClose + 1;
  }

  return results;
}

/**
 * Checks whether an opening tag already defines a `value` or `defaultValue` attribute
 * (quoted string OR JSX expression like `value={tokenInput}`).
 */
export function hasAnyValueAttribute(attrs: string): boolean {
  return /(?:^|\s)(?:value|defaultValue)\s*=/.test(attrs);
}

/**
 * Extracts all variable/constant identifier names used inside a JSX expression string.
 */
function extractIdentifiers(expr: string): string[] {
  const STOP = new Set([
    'true', 'false', 'null', 'undefined', 'new', 'typeof', 'void',
    'string', 'number', 'boolean', 'any', 'unknown', 'this', 'props',
    'window', 'document', 'String', 'Number', 'Boolean', 'Object', 'Array',
  ]);
  const out: string[] = [];
  const seen = new Set<string>();
  const re = /\b([A-Za-z_$][\w$]*)\b/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(expr)) !== null) {
    const id = m[1];
    // Skip property access after dot (e.g. `freshCache?.activeToken`)
    const prevChar = expr[m.index - 1] || '';
    if (prevChar === '.') continue;
    if (STOP.has(id) || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function findBalancedParenInner(content: string, openIdx: number): string | null {
  let depth = 0;
  let quote: '"' | "'" | '`' | null = null;
  for (let i = openIdx; i < content.length; i++) {
    const ch = content[i];
    if (quote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) return content.slice(openIdx + 1, i);
    }
  }
  return null;
}

function findConstStringMatch(
  content: string,
  constName: string,
  oldText: string,
  newText: string
): { start: number; end: number; replacement: string; score: number } | null {
  const constRe = new RegExp(
    `\\b(?:export\\s+)?(?:const|let|var)\\s+${escapeRegExp(constName)}\\s*(?::[^=]+)?=\\s*(["'\`])((?:\\\\.|(?!\\1)[^\\\\\\r\\n])*)\\1`
  );
  const cm = constRe.exec(content);
  if (!cm) return null;
  const q = cm[1];
  const inner = cm[2];
  if (!oldText || inner === oldText || normalizeWs(inner) === normalizeWs(oldText)) {
    const qPos = cm[0].indexOf(q) + 1;
    return {
      start: cm.index + qPos,
      end: cm.index + qPos + inner.length,
      replacement: escapeStringForQuote(newText, q),
      score: inner === oldText ? 44 : 40,
    };
  }
  return null;
}

export interface CrossFileInitHit {
  fileIndex: number;
  start: number;
  end: number;
  replacement: string;
  score: number;
}

/**
 * Resolves a React controlled input initializer across the same file AND across
 * parent hooks/helpers (e.g. `value={tokenInput}` -> `useState(cache?.x || DEFAULT_TOKEN_EXAMPLE)`
 * -> `export const DEFAULT_TOKEN_EXAMPLE = '123'`).
 */
export function findCrossFileReactInitializer(
  files: ProjectFile[],
  originFileIndex: number,
  stateOrPropName: string,
  oldText: string,
  newText: string
): CrossFileInitHit | null {
  const escapedVar = escapeRegExp(stateOrPropName);
  const useStateStartRe = new RegExp(
    `\\bconst\\s*\\[\\s*${escapedVar}\\s*,[^\\]]*\\]\\s*=\\s*useState(?:<[^>]+>)?\\(`
  );

  // Order search: origin file first, then other editable TS/JS/TSX/JSX files
  const candidateFiles = files
    .map((f, idx) => ({ f, idx }))
    .filter(({ f }) => isEditableTextFile(f) && /\.(tsx|jsx|ts|js|mjs|cjs)$/i.test(f.path))
    .sort((a, b) => (a.idx === originFileIndex ? -1 : b.idx === originFileIndex ? 1 : 0));

  const fallbackConstNames: string[] = [];

  for (const { f, idx } of candidateFiles) {
    const directHit = findConstStringMatch(f.content, stateOrPropName, oldText, newText);
    if (directHit) {
      return { fileIndex: idx, ...directHit };
    }

    const stMatch = useStateStartRe.exec(f.content);
    if (!stMatch) continue;
    const openIdx = stMatch.index + stMatch[0].length - 1;
    const initExpr = findBalancedParenInner(f.content, openIdx);
    if (!initExpr) continue;

    // Direct literal inside useState('123')
    const litMatch = /^\s*(["'`])((?:\\.|(?!\1)[^\\\r\n])*)\1\s*$/.exec(initExpr);
    if (litMatch) {
      const q = litMatch[1];
      const inner = litMatch[2];
      if (!oldText || inner === oldText || normalizeWs(inner) === normalizeWs(oldText)) {
        const innerOffset = initExpr.indexOf(q) + 1;
        return {
          fileIndex: idx,
          start: openIdx + 1 + innerOffset,
          end: openIdx + 1 + innerOffset + inner.length,
          replacement: escapeStringForQuote(newText, q),
          score: idx === originFileIndex ? 46 : 42,
        };
      }
    }

    // Collect referenced identifiers (e.g. `freshCache?.activeToken || DEFAULT_TOKEN_EXAMPLE`)
    for (const id of extractIdentifiers(initExpr)) {
      const sameFileConst = findConstStringMatch(f.content, id, oldText, newText);
      if (sameFileConst) {
        return { fileIndex: idx, ...sameFileConst };
      }
      if (!fallbackConstNames.includes(id)) {
        fallbackConstNames.push(id);
      }
    }
  }

  // Search other files for any constant referenced by the useState initializer
  if (fallbackConstNames.length > 0) {
    for (const constName of fallbackConstNames) {
      for (const { f, idx } of candidateFiles) {
        const hit = findConstStringMatch(f.content, constName, oldText, newText);
        if (hit) {
          return { fileIndex: idx, ...hit };
        }
      }
    }
  }

  return null;
}
