import {
  DiffLine,
  ParsedPatchOperation,
  ParsedPatchResult,
  PatchPreviewItem,
  ProjectFile,
  PromptMode,
  SearchReplaceBlock,
} from '../types';

export function sanitizeFilePath(raw: string): string | null {
  const cleaned = raw
    .trim()
    .replace(/^['"`*]+|['"`*:]+$/g, '')
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '');

  if (!cleaned) return null;
  if (cleaned.includes('\0')) return null;
  if (cleaned.split('/').some((seg) => seg === '..' || seg === '.' || seg === '')) return null;
  if (!/^[a-zA-Z0-9._\-/]+$/.test(cleaned)) return null;
  return cleaned;
}

export function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

export function countLines(text: string): number {
  if (!text) return 0;
  return text.split(/\r?\n/).length;
}

function getLangForFile(path: string): string {
  const lower = path.toLowerCase();
  const base = lower.split('/').pop() || lower;
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'html';
  if (lower.endsWith('.css') || lower.endsWith('.scss') || lower.endsWith('.sass') || lower.endsWith('.less')) return 'css';
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.cjs')) return 'javascript';
  if (lower.endsWith('.ts')) return 'typescript';
  if (lower.endsWith('.tsx')) return 'tsx';
  if (lower.endsWith('.jsx')) return 'jsx';
  if (lower.endsWith('.json')) return 'json';
  if (lower.endsWith('.svg')) return 'svg';
  if (lower.endsWith('.md')) return 'markdown';
  if (lower.endsWith('.sql')) return 'sql';
  if (lower.endsWith('.yml') || lower.endsWith('.yaml')) return 'yaml';
  if (lower.endsWith('.rules')) return 'text';
  if (lower.endsWith('.sh')) return 'bash';
  if (base.startsWith('.env') || base === '.gitignore') return 'text';
  return '';
}

export function buildSmartPrompt(options: {
  projectName: string;
  userRequest: string;
  files: ProjectFile[];
  selectedPaths: string[];
  mode: PromptMode;
  attachedError?: string;
}): string {
  const { projectName, userRequest, files, selectedPaths, mode, attachedError } = options;

  const textFiles = files.filter((f) => !f.isBinary);
  const fileTreeLines = files
    .map((f) =>
      f.isBinary
        ? `- ${f.path} (immagine binaria)`
        : `- ${f.path} (${countLines(f.content)} righe)`
    )
    .join('\n');

  const includedFiles = textFiles.filter((f) => selectedPaths.includes(f.path));

  const filesSection =
    includedFiles.length > 0
      ? includedFiles
          .map((f) => {
            const lang = getLangForFile(f.path);
            return `FILE: ${f.path}\n\`\`\`${lang}\n${f.content.replace(/\n$/, '')}\n\`\`\``;
          })
          .join('\n\n')
      : '(Nessun file completo allegato.)';

  const errorBlock = attachedError
    ? `\nERRORE RILEVATO IN ANTEPRIMA:\n${attachedError.trim()}\nCorreggi questo errore.\n`
    : '';

  if (mode === 'full') {
    return [
      `Devi creare una web app completa in HTML + CSS + JavaScript puro (senza server, npm o build step) chiamata "${projectName}".`,
      `Regole di formato OBLIGATORIE (non usare simboli ">" all'inizio delle righe):`,
      `1. Dividi il progetto in file piccoli e puliti (index.html, styles.css, app.js e moduli extra se utili).`,
      `2. Usa percorsi relativi (es. href="styles.css", src="app.js").`,
      `3. Per OGNI file scrivi una riga "FILE: nomefile" seguita SUBITO da un blocco di codice con triplo backtick.`,
      `4. NON scrivere spiegazioni dentro i blocchi di codice.`,
      ``,
      `Esempio di risposta esatta:`,
      `FILE: index.html`,
      `\`\`\`html`,
      `<!doctype html>...`,
      `\`\`\``,
      ``,
      `FILE: styles.css`,
      `\`\`\`css`,
      `body { ... }`,
      `\`\`\``,
      ``,
      `FILE: app.js`,
      `\`\`\`javascript`,
      `console.log('ok');`,
      `\`\`\``,
      errorBlock,
      `COSA DEVI CREARE:`,
      userRequest.trim() || 'Crea una web app moderna, interattiva e curata.',
    ]
      .filter(Boolean)
      .join('\n');
  }

  if (mode === 'create') {
    return [
      `Stai lavorando sul progetto web "${projectName}".`,
      `File attuali:`,
      fileTreeLines,
      ``,
      `File di riferimento:`,
      filesSection,
      ``,
      `REGOLE DI FORMATO (metti SEMPRE il codice tra tripli backtick, NON usare simboli ">"):`,
      `- Per creare o aggiornare un file completo scrivi:`,
      `FILE: nomefile.js`,
      `\`\`\`javascript`,
      `(contenuto completo)`,
      `\`\`\``,
      `- Per modificare solo poche righe in un file esistente scrivi:`,
      `PATCH: index.html`,
      `\`\`\`text`,
      `@@FIND@@`,
      `righe esatte attuali`,
      `@@WITH@@`,
      `nuove righe`,
      `@@END@@`,
      `\`\`\``,
      errorBlock,
      `RICHIESTA:`,
      userRequest.trim(),
    ]
      .filter(Boolean)
      .join('\n');
  }

  return [
    `Stai modificando il progetto web "${projectName}".`,
    `File attuali nel progetto:`,
    fileTreeLines,
    ``,
    `Contenuto dei file rilevanti:`,
    filesSection,
    ``,
    `REGOLE DI FORMATO IMPORTANTI (NON usare MAI i simboli <<< o >>>):`,
    `- Se cambi solo poche righe di un file, rispondi con:`,
    `PATCH: nomefile`,
    `\`\`\`text`,
    `@@FIND@@`,
    `copia qui le righe esatte attuali dal file`,
    `@@WITH@@`,
    `scrivi qui le nuove righe`,
    `@@END@@`,
    `\`\`\``,
    `- Se invece la modifica è ampia (o vuoi creare una nuova app/file), restituisci direttamente il file completo così:`,
    `FILE: nomefile`,
    `\`\`\`html`,
    `(contenuto completo del file)`,
    `\`\`\``,
    `- Non riscrivere file che non devono cambiare.`,
    `- Se ti serve un altro file dell'elenco sopra che non ti ho incollato, dimmi solo quale nome file mandarti.`,
    errorBlock,
    `MODIFICA RICHIESTA:`,
    userRequest.trim(),
  ]
    .filter(Boolean)
    .join('\n');
}

function stripOuterCodeFence(raw: string): string {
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
function stripLeadingLangLabel(filePath: string, raw: string): string {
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

function normalizeCopiedMarkdown(raw: string): string {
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
function buildCollapsedIndexMap(text: string): { collapsed: string; map: number[] } {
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

function findCollapsedSpan(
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

function isNoiseLikePath(path: string): boolean {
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
function findFileForSearchSnippet(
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

function formatFlattenedFileContent(filePath: string, rawContent: string): string {
  const lower = filePath.toLowerCase();
  const base = lower.split('/').pop() || lower;
  const trimmed = rawContent.trim();
  if (!trimmed) return '';

  // Already multiline? Keep it untouched!
  if (trimmed.includes('\n')) return trimmed;

  // 1. JSON files: exact pretty-print (strip any glued language label first)
  if (lower.endsWith('.json')) {
    const cleanJson = stripLeadingLangLabel(filePath, trimmed);
    try {
      return JSON.stringify(JSON.parse(cleanJson), null, 2);
    } catch {
      return restoreFlattenedCodeFormatting(cleanJson, '');
    }
  }

  // 2. Environment files (.env, .env.example, .env.local)
  if (base.startsWith('.env')) {
    return trimmed
      .replace(/=(?=[A-Z][A-Z0-9_]{2,}=)/g, '=\n')
      .replace(/\s+(?=[A-Z][A-Z0-9_]{2,}=)/g, '\n')
      .trim();
  }

  // 3. HTML / SVG / XML tags
  if (/\.(html?|svg|xml)$/.test(lower)) {
    const lines = trimmed.replace(/>\s*</g, '>\n<').split('\n');
    let depth = 0;
    return lines
      .map((line) => {
        const t = line.trim();
        if (!t) return '';
        if (/^<\//.test(t)) depth = Math.max(0, depth - 1);
        const out = '  '.repeat(depth) + t;
        const opens =
          /^<(?!\/|!|\?)[a-zA-Z]/.test(t) &&
          !/\/>$/.test(t) &&
          !/<\/[a-zA-Z0-9:-]+>$/.test(t) &&
          !/^<(?:meta|link|input|img|br|hr|source|path|rect|circle|line|polygon|polyline|ellipse|area|base|col|embed|param|track|wbr)\b/i.test(t);
        if (opens) depth++;
        return out;
      })
      .filter(Boolean)
      .join('\n');
  }

  // 4. Firestore / Storage security rules (preserve /{wildcard} path segments!)
  if (lower.endsWith('.rules')) {
    let out = '';
    let depth = 0;
    let inQuote: string | null = null;
    let inWildcard = false;
    for (let i = 0; i < trimmed.length; i++) {
      const ch = trimmed[i];
      const prev = trimmed[i - 1] || '';
      const next = trimmed[i + 1] || '';
      if (inQuote) {
        out += ch;
        if (ch === inQuote && prev !== '\\') inQuote = null;
        continue;
      }
      if (ch === "'" || ch === '"') {
        inQuote = ch;
        out += ch;
        continue;
      }
      if (ch === '{' && prev === '/') {
        inWildcard = true;
        out += ch;
        continue;
      }
      if (ch === '}' && inWildcard) {
        inWildcard = false;
        out += ch;
        continue;
      }
      if (ch === '{') {
        out = out.trimEnd() + ' {\n' + '  '.repeat(++depth);
        while (trimmed[i + 1] === ' ') i++;
        continue;
      }
      if (ch === '}') {
        depth = Math.max(0, depth - 1);
        out = out.trimEnd() + '\n' + '  '.repeat(depth) + '}';
        if (next && next !== '\n') {
          out += '\n' + '  '.repeat(depth);
          while (trimmed[i + 1] === ' ') i++;
        }
        continue;
      }
      if (ch === ';') {
        out += ';\n' + '  '.repeat(depth);
        while (trimmed[i + 1] === ' ') i++;
        continue;
      }
      out += ch;
    }
    return out.split('\n').map((l) => l.trimEnd()).join('\n').trim();
  }

  // 5. JS / TS / TSX / JSX / CSS
  return restoreFlattenedCodeFormatting(trimmed, '');
}

/**
 * Restores safe line breaks when a pasted @@WITH@@ replacement was flattened onto 1 line
 * (crucial so `// comments` do NOT comment out the rest of the code!).
 */
function restoreFlattenedCodeFormatting(
  flatCode: string,
  baseIndent: string,
  originalSearch?: string,
  originalSourceSlice?: string
): string {
  let text = flatCode.trim();
  if (!text) return text;

  // If the replacement embeds the flattened original snippet verbatim, keep a placeholder
  // so we restore the exact untouched multiline source code without distorting existing lines!
  const PLACEHOLDER = '__PS_ORIG_BLOCK__';
  let restoredOriginal = false;
  if (originalSearch && originalSourceSlice) {
    const flatOrig = originalSearch.replace(/\s+/g, ' ').trim();
    const flatText = text.replace(/\s+/g, ' ');
    if (flatOrig.length >= 24 && flatText.includes(flatOrig)) {
      const span = findCollapsedSpan(text, flatOrig);
      if (span) {
        text = `${text.slice(0, span.start)}\n${PLACEHOLDER}\n${text.slice(span.end)}`;
        restoredOriginal = true;
      }
    }
  }

  // Break flattened JS/TS/CSS statements safely outside string literals
  const formatSegment = (seg: string): string => {
    let out = '';
    let inQuote: string | null = null;
    let escaped = false;
    let inLineComment = false;
    let depth = 0;
    const indentStr = () => baseIndent + '  '.repeat(Math.max(0, depth));

    for (let i = 0; i < seg.length; i++) {
      const ch = seg[i];
      const next = seg[i + 1] || '';

      if (inLineComment) {
        if (ch === '\n') {
          inLineComment = false;
          out += '\n' + indentStr();
          continue;
        }
        // Heuristic: end a flattened `// comment` only right before clear JS/TS code syntax
        if (
          ch === ' ' &&
          /^(?:(?:useEffect|useState|useMemo|useCallback|useRef|set[A-Z][a-zA-Z0-9_]*)\s*\(|(?:if|for|while|switch|catch)\s*\(|(?:const|let|var)\s+[a-zA-Z_$[{]|(?:function|export|import)\s+(?:\{|default\b|type\b|[a-zA-Z_$])|return\b(?=\s*(?:\(|;|<|\[|\{|=>))|(?:window|document|localStorage)\.|try\s*\{)/.test(
            seg.slice(i + 1)
          )
        ) {
          inLineComment = false;
          out += '\n' + indentStr();
          continue;
        }
        out += ch;
        continue;
      }

      if (inQuote) {
        out += ch;
        if (escaped) {
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === inQuote) {
          inQuote = null;
        }
        continue;
      }

      if (ch === "'" || ch === '"' || ch === '`') {
        inQuote = ch;
        out += ch;
        continue;
      }

      if (ch === '/' && next === '/' && seg[i - 1] !== ':') {
        inLineComment = true;
        out += '//';
        i++;
        continue;
      }

      if (ch === '{') {
        const prevChar = out.slice(-1);
        out = out.trimEnd() + (prevChar === '(' || prevChar === '[' || prevChar === '=' || prevChar === '$' ? '' : ' ') + '{';
        depth++;
        if (next !== '}' && next !== '\n') {
          out += '\n' + indentStr();
          while (seg[i + 1] === ' ') i++;
        }
        continue;
      }

      if (ch === '}') {
        depth = Math.max(0, depth - 1);
        out = out.trimEnd();
        if (!out.endsWith('{')) {
          out += '\n' + indentStr();
        }
        out += '}';
        if (
          next &&
          next !== ',' &&
          next !== ';' &&
          next !== ')' &&
          next !== '\n' &&
          !/^\s*(?:else|catch|finally)\b/.test(seg.slice(i + 1))
        ) {
          out += '\n' + indentStr();
          while (seg[i + 1] === ' ') i++;
        }
        continue;
      }

      if (ch === ';') {
        out += ';';
        if (next && next !== '\n' && next !== '}') {
          out += '\n' + indentStr();
          while (seg[i + 1] === ' ') i++;
        }
        continue;
      }

      out += ch;
    }

    return out
      .split('\n')
      .map((l) => l.trimEnd())
      .join('\n')
      .trimEnd();
  };

  if (restoredOriginal && originalSourceSlice) {
    const [before, after] = text.split(PLACEHOLDER);
    const formattedBefore = before.trim()
      ? `${baseIndent}${formatSegment(before.trim())}\n\n`
      : '';
    const formattedAfter = after && after.trim()
      ? `\n\n${baseIndent}${formatSegment(after.trim())}`
      : '';
    const alignedOriginal = formattedBefore
      ? `${baseIndent}${originalSourceSlice.trimStart()}`
      : originalSourceSlice;
    return `${formattedBefore}${alignedOriginal}${formattedAfter}`;
  }

  return `${baseIndent}${formatSegment(text)}`;
}

export function parsePatchResponse(
  rawInput: string,
  currentFiles?: ProjectFile[]
): ParsedPatchResult {
  const raw = rawInput.replace(/\r\n/g, '\n').trim();
  if (!raw) {
    return {
      operations: [],
      warnings: ['Incolla prima la risposta generata da Gemini o ChatGPT.'],
      formatDetected: 'none',
    };
  }

  const text = normalizeCopiedMarkdown(raw);
  const operations: ParsedPatchOperation[] = [];
  const warnings: string[] = [];
  let opCounter = 0;

  const pushOrMergeReplace = (cleanPath: string, blocks: SearchReplaceBlock[]) => {
    const existing = operations.find((op) => op.type === 'replace' && op.path === cleanPath);
    if (existing && existing.blocks) {
      existing.blocks.push(...blocks);
    } else {
      operations.push({
        id: `op_${++opCounter}`,
        type: 'replace',
        path: cleanPath,
        blocks,
      });
    }
  };

  // Flexible @@FIND@@ ... @@WITH@@ ... @@END@@ extractor (works WITH or WITHOUT newlines!)
  const stripAccidentalLineNums = (code: string): string => {
    const lines = code.split('\n');
    const numberedCount = lines.filter((l) => /^\s*\d+\|\s/.test(l)).length;
    if (lines.length >= 2 && numberedCount >= Math.ceil(lines.length * 0.7)) {
      return lines.map((l) => l.replace(/^\s*\d+\|\s?/, '')).join('\n');
    }
    return code;
  };

  const extractFindBlocks = (body: string): SearchReplaceBlock[] => {
    const blocks: SearchReplaceBlock[] = [];
    const flexRegex = /@@FIND@@[ \t]*\n?([\s\S]*?)\n?[ \t]*@@WITH@@[ \t]*\n?([\s\S]*?)\n?[ \t]*@@END@@/gi;
    let fm: RegExpExecArray | null;
    while ((fm = flexRegex.exec(body)) !== null) {
      const search = stripAccidentalLineNums(fm[1].replace(/^\n+|\n+$/g, ''));
      const replace = stripAccidentalLineNums(fm[2].replace(/^\n+|\n+$/g, ''));
      if (search.trim().length > 0) {
        blocks.push({ search, replace });
      }
    }
    return blocks;
  };

  // 1. NEW BULLETPROOF FORMAT: PATCH: path + @@FIND@@ ... @@WITH@@ ... @@END@@
  const patchSectionRegex =
    /(?:^|\n)(?:#{1,4}\s*|\*{1,2})?PATCH:\s*`?([^\n`*]+)`?(?:\*{1,2})?\s*(?:\n|(?=@@FIND@@))([\s\S]*?)(?=(?:\n(?:#{1,4}\s*|\*{1,2})?(?:PATCH|FILE|DELETE|CREATE|OVERWRITE|NOTE|READ|SEARCH|OUTLINE|MAP):)|$)/gi;
  let patchMatch: RegExpExecArray | null;
  while ((patchMatch = patchSectionRegex.exec(text)) !== null) {
    const cleanPath = sanitizeFilePath(patchMatch[1]);
    if (!cleanPath) continue;
    const body = stripOuterCodeFence(patchMatch[2].trim());
    const blocks = extractFindBlocks(body);

    if (blocks.length > 0) {
      pushOrMergeReplace(cleanPath, blocks);
    } else {
      warnings.push(`PATCH: ${cleanPath} non contiene blocchi @@FIND@@ / @@WITH@@ / @@END@@ completi.`);
    }
  }

  // 1b. Bare @@FIND@@ ... @@WITH@@ ... @@END@@ (when user pasted ONLY the block or Gemini omitted PATCH: path)
  if (operations.length === 0 && /@@FIND@@/i.test(text) && /@@WITH@@/i.test(text) && /@@END@@/i.test(text)) {
    const bareBlocks = extractFindBlocks(stripOuterCodeFence(text));
    if (bareBlocks.length > 0) {
      const matchedPaths = new Map<string, SearchReplaceBlock[]>();
      for (const blk of bareBlocks) {
        const autoPath = findFileForSearchSnippet(blk.search, currentFiles);
        if (autoPath) {
          const list = matchedPaths.get(autoPath) ?? [];
          list.push(blk);
          matchedPaths.set(autoPath, list);
        }
      }
      if (matchedPaths.size > 0) {
        for (const [foundPath, blks] of matchedPaths.entries()) {
          pushOrMergeReplace(foundPath, blks);
        }
        warnings.push(
          `File individuato automaticamente dal codice: ${Array.from(matchedPaths.keys()).join(', ')}.`
        );
      } else {
        warnings.push(
          'Blocco @@FIND@@ rilevato, ma non contiene il nome file ("PATCH: percorso/file") e non è stato trovato nel progetto attivo.'
        );
      }
    }
  }

  // 2. FILE: path (with fenced code block) — supports nested TS/React paths, dotfiles, list markers & copy artifacts
  const matchedFenceRanges: Array<{ start: number; end: number }> = [];
  const fileFenceRegex =
    /(?:^|\n)(?:[-*•]\s+|\d+[.)]\s+)?(?:#{1,4}\s*|\*{1,2})?(?:FILE|CREATE|OVERWRITE):\s*`?([a-zA-Z0-9._\-/]+)`?(?:\*{1,2})?\s*:?[ \t]*\n+(?:[ \t]*(?:json|jsonc|markdown|md|text|txt|html|htm|css|scss|js|mjs|cjs|ts|tsx|jsx|svg|xml|yaml|yml|toml|sql|bash|sh)[ \t]*\n+)?[ \t]*```[a-zA-Z0-9_-]*[ \t]*\n([\s\S]*?)\n[ \t]*```/gi;
  let ffMatch: RegExpExecArray | null;
  while ((ffMatch = fileFenceRegex.exec(text)) !== null) {
    matchedFenceRanges.push({ start: ffMatch.index, end: ffMatch.index + ffMatch[0].length });
    const cleanPath = sanitizeFilePath(ffMatch[1]);
    if (!cleanPath) continue;
    // Accept files with an extension OR known dotfiles/extensionless filenames
    const baseName = cleanPath.split('/').pop() || cleanPath;
    const looksLikeFile =
      baseName.includes('.') ||
      /^(Dockerfile|Makefile|LICENSE|Procfile|README)$/i.test(baseName);
    if (!looksLikeFile) continue;
    const existing = operations.find(
      (op) => (op.type === 'create' || op.type === 'overwrite') && op.path === cleanPath
    );
    if (!existing) {
      operations.push({
        id: `op_${++opCounter}`,
        type: 'overwrite',
        path: cleanPath,
        content: ffMatch[2],
      });
    }
  }

  // 2b. Fenceless / flattened FILE: path ... (handles Gemini Web/mobile/AI Studio copy-paste that strips newlines or ``` backticks!)
  if (/(?:FILE|CREATE|OVERWRITE):\s*[a-zA-Z0-9._\-/]+/i.test(text)) {
    const residualText =
      matchedFenceRanges.length > 0
        ? matchedFenceRanges
            .slice()
            .sort((a, b) => b.start - a.start)
            .reduce(
              (acc, r) => `${acc.slice(0, r.start)}\n${acc.slice(r.end)}`,
              text
            )
        : text;
    const markerRegex =
      /(?<![A-Za-z0-9_'"`])(?:FILE|CREATE|OVERWRITE):\s*`?((?:\.env\.example|\.env\.local|\.env|\.gitignore|\.gitattributes|Dockerfile|Makefile|LICENSE|Procfile|README(?:\.md)?)|[a-zA-Z0-9._\-/]+\.(?:webmanifest|gitignore|example|graphql|postcss|svelte|rules|ipynb|astro|html|htm|scss|sass|less|json|lock|yaml|yml|toml|conf|mjs|cjs|jsx|tsx|css|svg|xml|txt|csv|sql|env|ini|vue|php|py|rb|go|rs|java|kt|md|sh|js|ts))`?/gi;
    const markers: Array<{ keywordStart: number; bodyStart: number; path: string }> = [];
    let mm: RegExpExecArray | null;
    while ((mm = markerRegex.exec(residualText)) !== null) {
      // Extra guard: if preceded immediately by a word or quote, skip false positive inside code strings
      const prevChar = mm.index > 0 ? residualText[mm.index - 1] : '';
      if (prevChar && /[A-Za-z0-9_'"`]/.test(prevChar)) continue;
      const cleanPath = sanitizeFilePath(mm[1]);
      if (!cleanPath) continue;
      if (
        operations.some(
          (op) => (op.type === 'create' || op.type === 'overwrite') && op.path === cleanPath
        )
      ) {
        continue;
      }
      markers.push({
        keywordStart: mm.index,
        bodyStart: mm.index + mm[0].length,
        path: cleanPath,
      });
    }

    if (markers.length > 0) {
      let flattenedCount = 0;
      for (let i = 0; i < markers.length; i++) {
        const cur = markers[i];
        const next = markers[i + 1];
        const rawSlice = residualText.slice(cur.bodyStart, next ? next.keywordStart : residualText.length);
        let body = rawSlice.replace(/^\s*:\s*/, '').replace(/^\n+/, '').replace(/\s+$/, '');
        body = stripOuterCodeFence(body.trim());
        body = stripLeadingLangLabel(cur.path, body);
        if (!body) continue;

        const wasFlattened = !body.includes('\n') && (body.length > 80 || cur.path.toLowerCase().includes('.env'));
        const content = wasFlattened ? formatFlattenedFileContent(cur.path, body) : body;
        if (wasFlattened) flattenedCount++;

        const existing = operations.find(
          (op) => (op.type === 'create' || op.type === 'overwrite') && op.path === cur.path
        );
        if (!existing) {
          operations.push({
            id: `op_${++opCounter}`,
            type: 'overwrite',
            path: cur.path,
            content,
          });
        }
      }
      if (flattenedCount > 0 && operations.length > 0) {
        warnings.push(
          `Rilevati ${operations.length} file incollati senza a capo né blocchi di codice: formattazione ripristinata automaticamente.`
        );
      }
    }
  }

  // 3. DELETE: path
  const deletePlainRegex = /(?:^|\n)(?:<<<)?DELETE:\s*`?([^\n`]+)`?/gi;
  let delMatch: RegExpExecArray | null;
  while ((delMatch = deletePlainRegex.exec(text)) !== null) {
    const cleanPath = sanitizeFilePath(delMatch[1]);
    if (!cleanPath) continue;
    operations.push({
      id: `op_${++opCounter}`,
      type: 'delete',
      path: cleanPath,
    });
  }

  // 4. Legacy <<<CREATE / <<<OVERWRITE ... >>>END
  const createRegex = /<<<(?:CREATE|OVERWRITE|NEW_FILE):\s*([^\n]+)\n([\s\S]*?)>>>END/gi;
  let createMatch: RegExpExecArray | null;
  while ((createMatch = createRegex.exec(text)) !== null) {
    const cleanPath = sanitizeFilePath(createMatch[1]);
    if (!cleanPath) continue;
    const body = stripOuterCodeFence(createMatch[2].replace(/\n$/, ''));
    operations.push({
      id: `op_${++opCounter}`,
      type: 'overwrite',
      path: cleanPath,
      content: body,
    });
  }

  // 5. Legacy <<<FILE: path + <<<SEARCH ... === ... >>>REPLACE (after blockquote normalization)
  const fileSectionRegex =
    /<<<FILE:\s*([^\n]+)\n([\s\S]*?)(?=(?:<<<(?:FILE|CREATE|OVERWRITE|NEW_FILE|DELETE):)|$)/gi;
  let fileMatch: RegExpExecArray | null;
  while ((fileMatch = fileSectionRegex.exec(text)) !== null) {
    const cleanPath = sanitizeFilePath(fileMatch[1]);
    if (!cleanPath) continue;

    const body = fileMatch[2];
    const blocks: SearchReplaceBlock[] = [];
    const srRegex = /<<<{0,2}\s*SEARCH\s*\n([\s\S]*?)\n={3,}\s*\n([\s\S]*?)\n>>>{0,2}\s*REPLACE/gi;
    let srMatch: RegExpExecArray | null;
    while ((srMatch = srRegex.exec(body)) !== null) {
      blocks.push({
        search: srMatch[1],
        replace: srMatch[2],
      });
    }

    if (blocks.length > 0) {
      pushOrMergeReplace(cleanPath, blocks);
    } else {
      warnings.push(
        `Il blocco per "${cleanPath}" è arrivato incompleto o rovinato dal copia-incolla di Gemini.`
      );
    }
  }

  if (operations.length > 0) {
    return { operations, warnings, formatDetected: 'protocol' };
  }

  // 6. Very forgiving fallback: plain markdown code blocks preceded by a filename line
  // e.g. "### src/App.tsx\n```tsx\n...\n```" or "**firestore.rules**\n```text\n...\n```"
  const mdRegex =
    /(?:^|\n)(?:[-*•]\s+|\d+[.)]\s+)?(?:#{1,4}\s*|\*{1,2}|`)?([a-zA-Z0-9._\-/]+\.(?:html|htm|css|scss|js|mjs|cjs|ts|tsx|jsx|json|svg|txt|md|rules|yml|yaml|sql|example|gitignore|env|sh))(?:\*{1,2}|`)?\s*:?[ \t]*\n+(?:[ \t]*(?:json|jsonc|markdown|md|text|txt|html|htm|css|scss|js|mjs|cjs|ts|tsx|jsx|svg|xml|yaml|yml|toml|sql|bash|sh)[ \t]*\n+)?[ \t]*```[a-zA-Z0-9_-]*[ \t]*\n([\s\S]*?)\n[ \t]*```/gi;
  let mdMatch: RegExpExecArray | null;
  while ((mdMatch = mdRegex.exec(text)) !== null) {
    const cleanPath = sanitizeFilePath(mdMatch[1]);
    if (!cleanPath) continue;
    operations.push({
      id: `op_${++opCounter}`,
      type: 'overwrite',
      path: cleanPath,
      content: mdMatch[2],
    });
  }

  // 7. Code block fallback when comment inside line 1 specifies filename: ```tsx\n// src/App.tsx
  if (operations.length === 0) {
    const innerCommentRegex =
      /```(?:html|css|scss|javascript|js|typescript|ts|tsx|jsx|json|svg|sql|yaml|yml|text|bash|sh)?\n(?:<!--\s*|\/\*\s*|\/\/\s*|#\s*)([a-zA-Z0-9._\-/]+\.(?:html|htm|css|scss|js|mjs|cjs|ts|tsx|jsx|json|svg|rules|md|yml|yaml|sql|example|gitignore|env))(?:\s*-->|\s*\*\/)?\s*\n([\s\S]*?)\n```/gi;
    let cm: RegExpExecArray | null;
    while ((cm = innerCommentRegex.exec(text)) !== null) {
      const cleanPath = sanitizeFilePath(cm[1]);
      if (!cleanPath) continue;
      operations.push({
        id: `op_${++opCounter}`,
        type: 'overwrite',
        path: cleanPath,
        content: cm[2],
      });
    }
  }

  // 8. Ultimate fallback: single fenced or bare HTML document (ONLY when no FILE:/PATCH:/@@FIND@@ markers exist!)
  const hasExplicitProtocolMarkers =
    /(?:(?<![A-Za-z0-9_])(?:FILE|CREATE|OVERWRITE|PATCH|DELETE):|@@FIND@@)/i.test(text);
  if (operations.length === 0 && !hasExplicitProtocolMarkers) {
    const fencedHtml = /```(?:html|htm)?\s*\n([\s\S]*?<html[\s\S]*?<\/html>[\s\S]*?)\n```/i.exec(text);
    if (fencedHtml) {
      operations.push({
        id: `op_${++opCounter}`,
        type: 'overwrite',
        path: 'index.html',
        content: fencedHtml[1].trim(),
      });
    } else {
      const bareHtml = /((?:<!doctype\s+html[^>]*>\s*)?<html[\s\S]*?<\/html>)/i.exec(text);
      if (bareHtml) {
        operations.push({
          id: `op_${++opCounter}`,
          type: 'overwrite',
          path: 'index.html',
          content: bareHtml[1].trim(),
        });
      }
    }
  }

  // 8b. Bare package.json paste fallback (JSON object containing dependencies/scripts)
  if (operations.length === 0 && !hasExplicitProtocolMarkers) {
    const candidate = stripLeadingLangLabel('package.json', stripOuterCodeFence(text.trim())).trim();
    if (candidate.startsWith('{') && candidate.endsWith('}')) {
      try {
        const parsed = JSON.parse(candidate) as Record<string, unknown>;
        if (
          parsed &&
          typeof parsed === 'object' &&
          !Array.isArray(parsed) &&
          ('dependencies' in parsed || 'devDependencies' in parsed || 'scripts' in parsed)
        ) {
          operations.push({
            id: `op_${++opCounter}`,
            type: 'overwrite',
            path: 'package.json',
            content: JSON.stringify(parsed, null, 2),
          });
        }
      } catch {
        // not valid JSON
      }
    }
  }

  if (operations.length > 0) {
    warnings.push(
      'Rilevati file completi standard: controlla le modifiche qui sotto prima di applicare.'
    );
    return { operations, warnings, formatDetected: 'markdown' };
  }

  return {
    operations: [],
    warnings: [
      'La risposta incollata non è leggibile (Gemini ha tolto i blocchi di codice o il separatore). Premi "Chiedi file completi" e reinvia su Gemini!',
    ],
    formatDetected: 'none',
  };
}

function findNearestLineHint(srcLines: string[], searchLines: string[]): string | undefined {
  const anchor = searchLines.map((l) => l.trim()).find((l) => l.length >= 10);
  if (!anchor) return undefined;
  const probe = anchor.toLowerCase();
  const hits: number[] = [];
  for (let i = 0; i < srcLines.length; i++) {
    const lineLower = srcLines[i].trim().toLowerCase();
    if (lineLower === probe || (lineLower.length >= 8 && lineLower.includes(probe.slice(0, Math.min(28, probe.length))))) {
      hits.push(i + 1);
      if (hits.length >= 3) break;
    }
  }
  if (hits.length === 0) return undefined;
  return `Righe simili trovate vicino a: ${hits.join(', ')}.`;
}

function applySearchReplaceBlock(
  source: string,
  search: string,
  replace: string
): { result: string; matched: boolean; fuzzy: boolean; hint?: string } {
  const normSource = source.replace(/\r\n/g, '\n');
  const normSearchStr = search.replace(/\r\n/g, '\n');
  const normReplaceStr = replace.replace(/\r\n/g, '\n');

  // 1. Exact substring match
  if (normSource.includes(normSearchStr)) {
    return {
      result: normSource.replace(normSearchStr, normReplaceStr),
      matched: true,
      fuzzy: false,
    };
  }

  const srcLines = normSource.split('\n');
  const searchLines = normSearchStr.split('\n');
  const normSearch = searchLines.map((l) => l.trim());

  if (normSearch.length === 0) {
    return { result: normSource, matched: false, fuzzy: false };
  }

  // 2. Indentation / trailing-whitespace tolerant line match
  for (let i = 0; i <= srcLines.length - normSearch.length; i++) {
    let allMatch = true;
    for (let j = 0; j < normSearch.length; j++) {
      if (srcLines[i + j].trim() !== normSearch[j]) {
        allMatch = false;
        break;
      }
    }
    if (allMatch) {
      const next = [
        ...srcLines.slice(0, i),
        ...normReplaceStr.split('\n'),
        ...srcLines.slice(i + normSearch.length),
      ].join('\n');
      return { result: next, matched: true, fuzzy: true };
    }
  }

  // 3. Blank-line tolerant match (for large TS/React files where AI skips/adds an empty line)
  const searchNonEmpty = normSearch.filter((l) => l.length > 0);
  if (searchNonEmpty.length >= 2) {
    const srcNonEmpty: Array<{ idx: number; text: string }> = [];
    for (let i = 0; i < srcLines.length; i++) {
      const t = srcLines[i].trim();
      if (t.length > 0) srcNonEmpty.push({ idx: i, text: t });
    }
    for (let i = 0; i <= srcNonEmpty.length - searchNonEmpty.length; i++) {
      let ok = true;
      for (let j = 0; j < searchNonEmpty.length; j++) {
        if (srcNonEmpty[i + j].text !== searchNonEmpty[j]) {
          ok = false;
          break;
        }
      }
      if (ok) {
        const startIdx = srcNonEmpty[i].idx;
        const endIdx = srcNonEmpty[i + searchNonEmpty.length - 1].idx;
        const next = [
          ...srcLines.slice(0, startIdx),
          ...normReplaceStr.split('\n'),
          ...srcLines.slice(endIdx + 1),
        ].join('\n');
        return { result: next, matched: true, fuzzy: true };
      }
    }
  }

  // 4. Whitespace-collapsed match (fixes Gemini Web/mobile copy-paste that flattens code onto 1 line)
  const collapsedSpan = findCollapsedSpan(normSource, normSearchStr);
  if (collapsedSpan) {
    const lineStart = normSource.lastIndexOf('\n', collapsedSpan.start - 1) + 1;
    const leadingIndent = normSource.slice(lineStart, collapsedSpan.start).match(/^[ \t]*/)?.[0] || '';
    const originalSlice = normSource.slice(lineStart, collapsedSpan.end);
    const replaceIsFlattened = !normReplaceStr.includes('\n') && normReplaceStr.length > 60;
    const preparedReplace = replaceIsFlattened
      ? restoreFlattenedCodeFormatting(normReplaceStr, leadingIndent, normSearchStr, originalSlice)
      : normReplaceStr;

    const replaceStart = replaceIsFlattened ? lineStart : collapsedSpan.start;
    const next = `${normSource.slice(0, replaceStart)}${preparedReplace}${normSource.slice(collapsedSpan.end)}`;
    return { result: next, matched: true, fuzzy: true };
  }

  return {
    result: normSource,
    matched: false,
    fuzzy: false,
    hint: findNearestLineHint(srcLines, searchLines),
  };
}

export function computeLineDiff(oldText: string, newText: string): {
  lines: DiffLine[];
  additions: number;
  deletions: number;
} {
  const aAll = oldText ? oldText.replace(/\r\n/g, '\n').split('\n') : [];
  const bAll = newText ? newText.replace(/\r\n/g, '\n').split('\n') : [];

  // Trim identical prefix and suffix first so edits inside 6,000+ line files stay fast and exact
  let prefix = 0;
  while (prefix < aAll.length && prefix < bAll.length && aAll[prefix] === bAll[prefix]) {
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < aAll.length - prefix &&
    suffix < bAll.length - prefix &&
    aAll[aAll.length - 1 - suffix] === bAll[bAll.length - 1 - suffix]
  ) {
    suffix++;
  }

  const a = aAll.slice(prefix, aAll.length - suffix);
  const b = bAll.slice(prefix, bAll.length - suffix);

  if (a.length === 0 && b.length === 0) {
    return {
      lines: aAll.slice(0, 6).map((content, idx) => ({
        type: 'context' as const,
        content,
        oldLineNo: idx + 1,
        newLineNo: idx + 1,
      })),
      additions: 0,
      deletions: 0,
    };
  }

  const buildContextBefore = (count = 2): DiffLine[] => {
    const start = Math.max(0, prefix - count);
    const ctx: DiffLine[] = [];
    for (let k = start; k < prefix; k++) {
      ctx.push({
        type: 'context',
        content: aAll[k],
        oldLineNo: k + 1,
        newLineNo: k + 1,
      });
    }
    return ctx;
  };

  const buildContextAfter = (count = 2): DiffLine[] => {
    const ctx: DiffLine[] = [];
    const oldStart = aAll.length - suffix;
    const newStart = bAll.length - suffix;
    const take = Math.min(count, suffix);
    for (let k = 0; k < take; k++) {
      ctx.push({
        type: 'context',
        content: aAll[oldStart + k],
        oldLineNo: oldStart + k + 1,
        newLineNo: newStart + k + 1,
      });
    }
    return ctx;
  };

  // Fallback only if the *changed middle window* itself is huge
  if (a.length * b.length > 250000) {
    const lines: DiffLine[] = [
      ...buildContextBefore(2),
      ...a.slice(0, 60).map((content, idx) => ({
        type: 'remove' as const,
        content,
        oldLineNo: prefix + idx + 1,
      })),
      ...b.slice(0, 60).map((content, idx) => ({
        type: 'add' as const,
        content,
        newLineNo: prefix + idx + 1,
      })),
      ...buildContextAfter(2),
    ];
    return { lines, additions: b.length, deletions: a.length };
  }

  const m = a.length;
  const n = b.length;
  const dp: Int32Array[] = Array.from({ length: m + 1 }, () => new Int32Array(n + 1));

  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      if (a[i] === b[j]) {
        dp[i][j] = dp[i + 1][j + 1] + 1;
      } else {
        dp[i][j] = dp[i + 1][j] >= dp[i][j + 1] ? dp[i + 1][j] : dp[i][j + 1];
      }
    }
  }

  const midRaw: DiffLine[] = [];
  let i = 0;
  let j = 0;
  let additions = 0;
  let deletions = 0;

  while (i < m && j < n) {
    if (a[i] === b[j]) {
      midRaw.push({
        type: 'context',
        content: a[i],
        oldLineNo: prefix + i + 1,
        newLineNo: prefix + j + 1,
      });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      midRaw.push({ type: 'remove', content: a[i], oldLineNo: prefix + i + 1 });
      deletions++;
      i++;
    } else {
      midRaw.push({ type: 'add', content: b[j], newLineNo: prefix + j + 1 });
      additions++;
      j++;
    }
  }

  while (i < m) {
    midRaw.push({ type: 'remove', content: a[i], oldLineNo: prefix + i + 1 });
    deletions++;
    i++;
  }
  while (j < n) {
    midRaw.push({ type: 'add', content: b[j], newLineNo: prefix + j + 1 });
    additions++;
    j++;
  }

  const raw: DiffLine[] = [
    ...buildContextBefore(2),
    ...midRaw,
    ...buildContextAfter(2),
  ];

  const keep = new Uint8Array(raw.length);
  for (let k = 0; k < raw.length; k++) {
    if (raw[k].type !== 'context') {
      for (let d = -2; d <= 2; d++) {
        const idx = k + d;
        if (idx >= 0 && idx < raw.length) keep[idx] = 1;
      }
    }
  }

  const filtered = raw.filter((_, idx) => keep[idx] === 1);
  return { lines: filtered.length > 0 ? filtered : raw.slice(0, 20), additions, deletions };
}

export function buildPatchPreview(
  operations: ParsedPatchOperation[],
  currentFiles: ProjectFile[]
): PatchPreviewItem[] {
  const fileMap = new Map(currentFiles.map((f) => [f.path, f]));

  return operations.map((operation) => {
    const existing = fileMap.get(operation.path);

    if (operation.type === 'delete') {
      if (!existing) {
        return {
          id: operation.id,
          operation,
          status: 'error',
          errorMessage: `Il file "${operation.path}" non esiste nel progetto.`,
          diffLines: [],
          additions: 0,
          deletions: 0,
        };
      }
      const { lines, deletions } = computeLineDiff(existing.content, '');
      return {
        id: operation.id,
        operation,
        status: 'ok',
        diffLines: lines,
        additions: 0,
        deletions,
      };
    }

    if (operation.type === 'create' || operation.type === 'overwrite') {
      const nextContent = operation.content ?? '';
      const oldContent = existing && !existing.isBinary ? existing.content : '';
      const { lines, additions, deletions } = computeLineDiff(oldContent, nextContent);
      return {
        id: operation.id,
        operation,
        status: 'ok',
        nextContent,
        diffLines: lines,
        additions,
        deletions,
      };
    }

    if (!existing) {
      return {
        id: operation.id,
        operation,
        status: 'error',
        errorMessage: `File "${operation.path}" non trovato nel progetto.`,
        diffLines: [],
        additions: 0,
        deletions: 0,
      };
    }

    if (existing.isBinary) {
      return {
        id: operation.id,
        operation,
        status: 'error',
        errorMessage: `Il file "${operation.path}" è binario.`,
        diffLines: [],
        additions: 0,
        deletions: 0,
      };
    }

    let updated = existing.content.replace(/\r\n/g, '\n');
    let anyFuzzy = false;
    const blocks = operation.blocks ?? [];

    for (let idx = 0; idx < blocks.length; idx++) {
      const block = blocks[idx];
      const attempt = applySearchReplaceBlock(updated, block.search, block.replace);
      if (!attempt.matched) {
        const hintSuffix = attempt.hint ? ` ${attempt.hint}` : '';
        return {
          id: operation.id,
          operation,
          status: 'error',
          errorMessage: `Blocco #${idx + 1} non trovato in "${operation.path}".${hintSuffix} Chiedi una rilettura precisa (READ: ${operation.path}:inizio-fine) o i file completi.`,
          diffLines: [],
          additions: 0,
          deletions: 0,
        };
      }
      if (attempt.fuzzy) anyFuzzy = true;
      updated = attempt.result;
    }

    const { lines, additions, deletions } = computeLineDiff(existing.content, updated);
    return {
      id: operation.id,
      operation,
      status: 'ok',
      nextContent: updated,
      diffLines: lines,
      additions,
      deletions,
      fuzzyMatched: anyFuzzy,
    };
  });
}

export function applyPatchItems(
  currentFiles: ProjectFile[],
  items: PatchPreviewItem[]
): { nextFiles: ProjectFile[]; changedPaths: string[] } {
  const fileMap = new Map(currentFiles.map((f) => [f.path, { ...f }]));
  const changedPaths: string[] = [];
  const now = Date.now();

  for (const item of items) {
    if (item.status !== 'ok') continue;
    const { type, path } = item.operation;

    if (type === 'delete') {
      if (fileMap.delete(path)) changedPaths.push(path);
    } else if (type === 'create' || type === 'overwrite' || type === 'replace') {
      const nextContent = item.nextContent ?? '';
      fileMap.set(path, {
        path,
        content: nextContent,
        sizeBytes: new TextEncoder().encode(nextContent).length,
        updatedAt: now,
      });
      changedPaths.push(path);
    }
  }

  const nextFiles = Array.from(fileMap.values()).sort((a, b) => {
    if (a.path === 'index.html') return -1;
    if (b.path === 'index.html') return 1;
    return a.path.localeCompare(b.path);
  });

  return { nextFiles, changedPaths };
}
