import { ProjectFile } from '../types';
import { isInternalArtifactPath, isNoiseFilePath } from './smartSelect';

export function stripOuterCodeFence(raw: string): string {
  const lines = raw.split(/\r?\n/);
  if (
    lines.length >= 2 &&
    /^```[\w-]*\s*$/.test(lines[0]) &&
    /^```\s*$/.test(lines[lines.length - 1])
  ) {
    return lines.slice(1, -1).join('\n');
  }
  return raw;
}

/**
 * Normalizes Gemini/ChatGPT copy-paste artifacts where `>>>` gets turned into
 * Markdown blockquote arrows like `> > > REPLACE`.
 */
export function stripLeadingLangLabel(filePath: string, raw: string): string {
  const lower = filePath.toLowerCase();
  let s = raw.replace(/^\s*(?:content_copy|copy code|copia codice|copia|copy)\s*(?:\n|$)/i, '').trimStart();

  // Strip standalone language header line inserted by mobile/web copy (e.g. "json\n{...}" or "markdown\n# ...")
  const lineMatch = /^(json|jsonc|markdown|md|text|txt|plaintext|html|htm|css|scss|sass|less|javascript|js|mjs|cjs|typescript|ts|tsx|jsx|svg|xml|yaml|yml|toml|sql|bash|sh|shell|env|ini|rules|diff)\s*\n+([\s\S]+)$/i.exec(s);
  if (lineMatch) {
    return lineMatch[2];
  }

  // Strip inline language token glued by flattened mobile copy before JSON/HTML/Markdown/code
  if (lower.endsWith('.json')) {
    const m = /^(?:json|jsonc|text|plaintext)\s+(?=[{[])/i.exec(s);
    if (m) s = s.slice(m[0].length);
  } else if (/\.(md|markdown|txt)$/i.test(lower)) {
    const m = /^(?:markdown|md|text|plaintext)\s+(?=[#*>\-a-zA-Z0-9])/i.exec(s);
    if (m) s = s.slice(m[0].length);
  } else if (/\.(html?|svg|xml)$/i.test(lower)) {
    const m = /^(?:html|htm|svg|xml|text)\s+(?=<)/i.exec(s);
    if (m) s = s.slice(m[0].length);
  } else {
    const m = /^(?:javascript|js|mjs|cjs|typescript|ts|tsx|jsx|css|scss|sql|bash|sh)\s+(?=(?:import|export|const|let|var|function|class|interface|type|\/\*|\/\/|@|\.|#|:root|CREATE|SELECT))/i.exec(s);
    if (m) s = s.slice(m[0].length);
  }

  return s;
}

export function normalizeCopiedMarkdown(raw: string): string {
  return raw
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => {
      const trimmed = line.trim();
      // Drop standalone UI copy buttons captured when selecting text on mobile/AI Studio
      if (/^(?:content_copy|copy code|copia codice|download)$/i.test(trimmed)) {
        return '';
      }
      // Turn spaced blockquote markers back into >>> only when followed by known protocol keywords
      if (/^(?:>\s*){3}(?:REPLACE|END)\b/i.test(line)) {
        return line.replace(/^(?:>\s*){3}/, '>>>');
      }
      // Strip leading blockquote prefixes that Gemini adds when copying un-fenced text
      if (/^(?:>\s*)+/.test(line)) {
        return line.replace(/^(?:>\s*)+/, '');
      }
      return line;
    })
    .join('\n');
}

/**
 * Builds a whitespace-collapsed version of `source` plus a map from each collapsed
 * character index back to its original character offset in `source`.
 */
export function buildCollapsedIndexMap(text: string): { collapsed: string; map: number[] } {
  let collapsed = '';
  const map: number[] = [];
  let inSpace = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (/\s/.test(ch)) {
      if (collapsed.length > 0 && !inSpace) {
        collapsed += ' ';
        map.push(i);
        inSpace = true;
      }
    } else {
      collapsed += ch;
      map.push(i);
      inSpace = false;
    }
  }
  if (collapsed.endsWith(' ')) {
    collapsed = collapsed.slice(0, -1);
    map.pop();
  }
  return { collapsed, map };
}

export function findCollapsedSpan(
  source: string,
  search: string
): { start: number; end: number } | null {
  const normSearch = search.replace(/\s+/g, ' ').trim();
  if (normSearch.length < 10) return null;

  const { collapsed, map } = buildCollapsedIndexMap(source);
  const pos = collapsed.indexOf(normSearch);
  if (pos === -1) return null;

  const start = map[pos];
  const lastIdx = pos + normSearch.length - 1;
  const end = lastIdx < map.length ? map[lastIdx] + 1 : source.length;
  return { start, end };
}

export function isNoiseLikePath(path: string): boolean {
  const lower = path.replace(/\\/g, '/').toLowerCase();
  return (
    /(^|\/)\.(aistudio|tempmediastorage|system_generated|git|cache)(\/|$)|(^|\/)(node_modules|dist|build)(\/|$)/.test(
      lower
    ) || /\.(lock|lockb|map|min\.js|min\.css)$/i.test(lower)
  );
}

/**
 * Finds the best matching project file when Gemini outputs @@FIND@@...@@WITH@@...@@END@@
 * without a `PATCH: percorso/file` header (or when the user only copied the patch block).
 */
export function findFileForSearchSnippet(
  search: string,
  currentFiles?: ProjectFile[]
): string | null {
  if (!currentFiles || currentFiles.length === 0) return null;
  const normSearch = search.replace(/\r\n/g, '\n').trim();
  if (normSearch.length < 12) return null;

  const candidates = currentFiles.filter((f) => !f.isBinary && !isNoiseLikePath(f.path));
  const pool = candidates.length > 0 ? candidates : currentFiles.filter((f) => !f.isBinary);

  // 1. Exact substring match (prefer code/ui files)
  const exactHits = pool.filter((f) => f.content.replace(/\r\n/g, '\n').includes(normSearch));
  if (exactHits.length > 0) {
    exactHits.sort((a, b) => Number(/\.(tsx?|jsx?|html|css)$/.test(b.path)) - Number(/\.(tsx?|jsx?|html|css)$/.test(a.path)));
    return exactHits[0].path;
  }

  // 2. Whitespace-collapsed match (handles flattened single-line copy-paste from Gemini!)
  const collapsedHits = pool.filter((f) => findCollapsedSpan(f.content.replace(/\r\n/g, '\n'), normSearch) !== null);
  if (collapsedHits.length > 0) {
    collapsedHits.sort((a, b) => Number(/\.(tsx?|jsx?|html|css)$/.test(b.path)) - Number(/\.(tsx?|jsx?|html|css)$/.test(a.path)));
    return collapsedHits[0].path;
  }

  // 3. Distinctive identifier/signature scoring fallback (handles tiny differences like quotes, semicolons, or renamed local vars)
  const stopWords = new Set([
    'const', 'let', 'var', 'return', 'catch', 'try', 'finally', 'function', 'export', 'import',
    'default', 'async', 'await', 'true', 'false', 'null', 'undefined', 'class', 'interface',
    'type', 'from', 'with', 'this', 'else', 'switch', 'case', 'break', 'continue', 'throw',
    'string', 'number', 'boolean', 'void', 'object', 'array', 'promise', 'error', 'props',
    'state', 'items', 'item', 'data', 'value', 'values', 'index', 'event', 'title', 'content',
  ]);
  const rawTokens = new Set<string>();
  const sigMatches = normSearch.matchAll(/\b([A-Za-z_$][A-Za-z0-9_$]*\s*\([^)]{0,40}\)\s*(?::\s*[A-Za-z0-9_$\[\]<>]+)?)/g);
  for (const m of sigMatches) {
    const fnName = m[1].split('(')[0].trim();
    if (fnName.length >= 4 && !stopWords.has(fnName.toLowerCase())) {
      rawTokens.add(m[1].replace(/\s+/g, ' ').trim());
    }
  }
  const memberMatches = normSearch.matchAll(/\b([A-Z_][A-Z0-9_]{2,}\.[A-Za-z0-9_]{2,}|[a-z][a-zA-Z0-9_]{3,}\.[a-zA-Z0-9_]{3,})\b/g);
  for (const m of memberMatches) {
    if (!/^(?:localStorage|sessionStorage|window|document|console|Math|JSON|Object|Array)\./.test(m[1])) {
      rawTokens.add(m[1]);
    }
  }
  const idMatches = normSearch.matchAll(/\b([A-Za-z_$][A-Za-z0-9_$]{5,})\b/g);
  for (const m of idMatches) {
    if (!stopWords.has(m[1].toLowerCase())) rawTokens.add(m[1]);
  }
  const anchors = Array.from(rawTokens).slice(0, 14);
  if (anchors.length >= 2) {
    const scored = pool
      .map((f) => {
        const fc = f.content;
        let score = 0;
        let hits = 0;
        for (const a of anchors) {
          if (fc.includes(a)) {
            hits++;
            score += a.includes('(') || a.includes('.') ? 3 : 1;
          }
        }
        if (/\.(tsx?|jsx?|html|css)$/.test(f.path)) score += 0.5;
        return { path: f.path, score, hits };
      })
      .filter((x) => x.hits >= 2 && x.score >= 3.5)
      .sort((a, b) => b.score - a.score);

    if (scored.length === 1 || (scored.length >= 2 && scored[0].score >= scored[1].score + 1.5)) {
      return scored[0].path;
    }
  }

  return null;
}

/**
 * Extracts a standalone JS/TS/React module pasted directly into chat (even if flattened
 * onto a single line or wrapped in short introductory/closing prose).
 */
export function extractBareModuleSlice(raw: string): string | null {
  const startMatch = /\bimport\s+(?:type\s+)?(?:\{[^}]*\}|\*\s+as\s+[A-Za-z_$][\w$]*|[A-Za-z_$][\w$]*)\s*(?:,\s*(?:\{[^}]*\}|[A-Za-z_$][\w$]*))?\s+from\s+['"][^'"]+['"]/.exec(
    raw
  );
  if (!startMatch) return null;

  const candidate = raw.slice(startMatch.index).trim();
  // Must also contain an export declaration to avoid matching small prose snippets
  if (!/\bexport\s+(?:default\s+)?(?:const|let|function|class|interface|type)\s+[A-Za-z_$][\w$]*/.test(candidate)) {
    return null;
  }

  // Trim trailing Italian/English prose after the final closing brace/paren/semicolon
  const lastCodeIdx = Math.max(candidate.lastIndexOf('});'), candidate.lastIndexOf('};'), candidate.lastIndexOf('}'));
  if (lastCodeIdx > 40) {
    const tail = candidate.slice(lastCodeIdx);
    const closeLen = tail.startsWith('});') ? 3 : tail.startsWith('};') ? 2 : 1;
    const after = candidate.slice(lastCodeIdx + closeLen).trim();
    if (!after || /\s/.test(after)) {
      return candidate.slice(0, lastCodeIdx + closeLen).trim();
    }
  }
  return candidate;
}

/**
 * Finds a single unambiguous project file matching an exported component/symbol
 * inside a bare pasted TS/TSX/JS/JSX module.
 */
export function findFileForBareComponent(
  moduleCode: string,
  currentFiles?: ProjectFile[]
): string | null {
  if (!currentFiles || currentFiles.length === 0) return null;
  const exportMatches = Array.from(
    moduleCode.matchAll(/\bexport\s+(?:default\s+)?(?:const|function|class)\s+([A-Z][a-zA-Z0-9_]{2,48})\b/g)
  ).map((m) => m[1]);
  if (exportMatches.length === 0) return null;

  const codeFiles = currentFiles.filter(
    (f) => !f.isBinary && !isNoiseLikePath(f.path) && /\.(tsx|ts|jsx|js|mjs)$/i.test(f.path)
  );
  if (codeFiles.length === 0) return null;

  for (const sym of exportMatches) {
    const byName = codeFiles.filter((f) => {
      const base = (f.path.split('/').pop() || f.path).replace(/\.[^.]+$/, '');
      return base === sym;
    });
    if (byName.length === 1) return byName[0].path;

    const declRe = new RegExp(`\\bexport\\s+(?:default\\s+)?(?:const|function|class)\\s+${sym}\\b`);
    const byDecl = codeFiles.filter((f) => declRe.test(f.content));
    if (byDecl.length === 1) return byDecl[0].path;
  }
  return null;
}


