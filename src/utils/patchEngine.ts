import {
  ParsedPatchOperation,
  ParsedPatchResult,
  ProjectFile,
  SearchReplaceBlock,
} from '../types';
import { countLines, formatFlattenedFileContent, restoreFlattenedCodeFormatting, sanitizeFilePath } from './patchFormat';
import {
  buildCollapsedIndexMap,
  extractBareModuleSlice,
  findCollapsedSpan,
  findFileForBareComponent,
  findFileForSearchSnippet,
  isNoiseLikePath,
  normalizeCopiedMarkdown,
  stripLeadingLangLabel,
  stripOuterCodeFence,
} from './patchNormalize';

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
    /(?:^|\n)(?:#{1,4}\s*|\*{1,2})?PATCH:\s*`?([^\n`*]+)`?(?:\*{1,2})?\s*(?:\n|(?=@@FIND@@))([\s\S]*?)(?=(?:\n(?:#{1,4}\s*|\*{1,2})?(?:PATCH|FILE|DELETE|CREATE|OVERWRITE|NOTE|NEXT|ASK|READ|SEARCH|OUTLINE|DEPS|MAP|CF2_CHECK|CF2_VERIFY):)|$)/gi;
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

  // 8c. Bare pasted TS/TSX/JS/JSX component/module (including single-line flattened copies)
  if (operations.length === 0 && !hasExplicitProtocolMarkers) {
    const bareModule = extractBareModuleSlice(stripOuterCodeFence(text.trim()));
    if (bareModule) {
      const matchedPath = findFileForBareComponent(bareModule, currentFiles);
      if (matchedPath) {
        const wasFlattened = !bareModule.includes('\n') && bareModule.length > 120;
        const formatted = wasFlattened
          ? formatFlattenedFileContent(matchedPath, bareModule)
          : bareModule;
        operations.push({
          id: `op_${++opCounter}`,
          type: 'overwrite',
          path: matchedPath,
          content: formatted,
        });
        warnings.push(
          wasFlattened
            ? `Modulo "${matchedPath}" riconosciuto automaticamente e riformattato da riga singola: controlla il diff prima di applicare.`
            : `Modulo "${matchedPath}" riconosciuto automaticamente dal nome esportato: controlla il diff prima di applicare.`
        );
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


export { buildSmartPrompt, countLines, estimateTokens, sanitizeFilePath } from './patchFormat';
export { applyPatchItems, buildPatchPreview, computeLineDiff } from './patchDiff';
