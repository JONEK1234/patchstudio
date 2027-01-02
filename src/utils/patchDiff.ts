import {
  DiffLine,
  ParsedPatchOperation,
  ParsedPatchResult,
  PatchPreviewItem,
  ProjectFile,
} from '../types';
import { restoreFlattenedCodeFormatting, sanitizeFilePath } from './patchFormat';
import { buildCollapsedIndexMap, findCollapsedSpan } from './patchNormalize';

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
