import { ProjectFile, PromptMode } from '../types';
import { findCollapsedSpan, stripLeadingLangLabel } from './patchNormalize';
import { autoSelectRelevantFiles, isInternalArtifactPath, isNoiseFilePath } from './smartSelect';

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
  let lines = 1;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) lines++;
  }
  return lines;
}

export function getLangForFile(path: string): string {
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


export function formatFlattenedFileContent(filePath: string, rawContent: string): string {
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
export function restoreFlattenedCodeFormatting(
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
          /^(?:(?:useEffect|useState|useMemo|useCallback|useRef|set[A-Z][a-zA-Z0-9_]*)\s*\(|(?:if|for|while|switch|catch)\s*\(|(?:const|let|var|interface|type|class|enum)\s+[a-zA-Z_$[{]|(?:function|export|import)\s+(?:\{|default\b|type\b|\*\s+as\b|[a-zA-Z_$])|return\b(?=\s*(?:\(|;|<|\[|\{|=>))|(?:window|document|localStorage)\.|try\s*\{)/.test(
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

