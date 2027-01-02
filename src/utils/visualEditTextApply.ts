import { ProjectFile } from '../types';
import {
  VisualEditResult,
  VisualTextEditPayload,
  TextCandidate,
  decodeHtmlEntities,
  escapeHtmlAttr,
  escapeHtmlText,
  escapeJsxText,
  escapeStringForQuote,
  extractAttrValue,
  findStringLiteralCandidates,
  findTagTextCandidates,
  getTextFilePriority,
  isEditableTextFile,
  normalizeWs,
} from './visualEditTextHelpers';

import {
  findCrossFileReactInitializer,
  findOpeningTags,
  hasAnyValueAttribute,
} from './jsxTagScanner';

function findInputFieldCandidates(
  allFiles: ProjectFile[],
  fileIndex: number,
  payload: VisualTextEditPayload
): TextCandidate[] {
  const file = allFiles[fileIndex];
  if (!/\.(html|htm|tsx|jsx|vue|svelte)$/i.test(file.path)) return [];
  const isJsx = /\.(tsx|jsx)$/i.test(file.path);
  const content = file.content;
  const targetTag = (payload.tagName || 'input').toLowerCase();
  const candidates: TextCandidate[] = [];

  if (targetTag === 'textarea') {
    const tags = findOpeningTags(content, 'textarea');
    for (const tag of tags) {
      const attrs = tag.attrs;
      const closeIdx = tag.selfClosing ? -1 : content.toLowerCase().indexOf('</textarea', tag.end);
      const inner = closeIdx !== -1 ? content.slice(tag.end, closeIdx) : '';

      let score = 10;
      if (payload.id) {
        const idAttr = extractAttrValue(attrs, 'id');
        if (idAttr && idAttr.value === payload.id) score += 32;
      }
      if (payload.inputName) {
        const nameAttr = extractAttrValue(attrs, 'name');
        if (nameAttr && nameAttr.value === payload.inputName) score += 26;
      }
      if (payload.inputPlaceholder) {
        const phAttr = extractAttrValue(attrs, 'placeholder');
        if (phAttr && decodeHtmlEntities(phAttr.value) === payload.inputPlaceholder) score += 14;
      }
      if (payload.className) {
        const classes = payload.className.split(/\s+/).filter((c) => c.length >= 3 && !c.startsWith('ps-')).slice(0, 4);
        for (const c of classes) if (attrs.includes(c)) score += 3;
      }

      const reactVal = isJsx ? /\b(?:value|defaultValue)\s*=\s*\{\s*([A-Za-z_$][\w$]*)\s*\}/.exec(attrs) : null;
      if (reactVal) {
        const initHit = findCrossFileReactInitializer(allFiles, fileIndex, reactVal[1], payload.oldText, payload.newText);
        if (initHit) {
          candidates.push({
            start: initHit.start,
            end: initHit.end,
            fileIndex: initHit.fileIndex,
            matchType: 'input-attr',
            score: score + initHit.score,
            replacement: initHit.replacement,
          });
        }
        // Never overwrite a controlled value={...} with a duplicate defaultValue
        continue;
      }

      const attrVal = extractAttrValue(attrs, 'value') || extractAttrValue(attrs, 'defaultValue');
      if (attrVal) {
        if (payload.oldText && decodeHtmlEntities(attrVal.value) === payload.oldText) score += 18;
        const repl = attrVal.isJsxExpr
          ? escapeStringForQuote(payload.newText, attrVal.quote)
          : escapeHtmlAttr(payload.newText, attrVal.quote);
        candidates.push({
          start: tag.attrsStart + attrVal.valStart,
          end: tag.attrsStart + attrVal.valEnd,
          fileIndex,
          matchType: 'input-attr',
          score: score + 6,
          replacement: repl,
        });
        continue;
      }

      if (hasAnyValueAttribute(attrs)) continue;
      if (closeIdx === -1) continue;

      if (payload.oldText && normalizeWs(decodeHtmlEntities(inner)) === normalizeWs(payload.oldText)) {
        score += 18;
      }
      const repl = isJsx ? escapeJsxText(payload.newText) : escapeHtmlText(payload.newText);
      candidates.push({
        start: tag.end,
        end: closeIdx,
        fileIndex,
        matchType: 'input-attr',
        score,
        replacement: repl,
      });
    }
    return candidates;
  }

  // <input ...> using brace-, quote-, and comment-aware scanner
  const inputTags = findOpeningTags(content, 'input');
  for (const tag of inputTags) {
    const attrs = tag.attrs;
    const typeAttr = extractAttrValue(attrs, 'type');
    const typeLower = (typeAttr?.value || 'text').toLowerCase();
    if (/^(button|submit|reset|checkbox|radio|file|hidden|image|range|color)$/.test(typeLower)) {
      continue;
    }

    let score = 8;
    if (payload.id) {
      const idAttr = extractAttrValue(attrs, 'id');
      if (idAttr && idAttr.value === payload.id) score += 32;
    }
    if (payload.inputName) {
      const nameAttr = extractAttrValue(attrs, 'name');
      if (nameAttr && nameAttr.value === payload.inputName) score += 26;
    }
    if (payload.inputPlaceholder) {
      const phAttr = extractAttrValue(attrs, 'placeholder');
      if (phAttr && decodeHtmlEntities(phAttr.value) === payload.inputPlaceholder) score += 14;
    }
    if (payload.inputType && typeLower === payload.inputType.toLowerCase()) {
      score += 6;
    }
    if (payload.className) {
      const classes = payload.className.split(/\s+/).filter((c) => c.length >= 3 && !c.startsWith('ps-')).slice(0, 4);
      for (const c of classes) if (attrs.includes(c)) score += 3;
    }

    // 1. Check React controlled value={stateOrProp} / defaultValue={stateOrProp} across all project files
    const reactVal = isJsx ? /\b(?:value|defaultValue)\s*=\s*\{\s*([A-Za-z_$][\w$]*)\s*\}/.exec(attrs) : null;
    if (reactVal) {
      const initHit = findCrossFileReactInitializer(allFiles, fileIndex, reactVal[1], payload.oldText, payload.newText);
      if (initHit) {
        candidates.push({
          start: initHit.start,
          end: initHit.end,
          fileIndex: initHit.fileIndex,
          matchType: 'input-attr',
          score: score + initHit.score,
          replacement: initHit.replacement,
        });
      }
      // Never inject defaultValue="..." onto a controlled React <input value={...} />
      continue;
    }

    // 2. Existing static value / defaultValue attribute
    const valAttr = extractAttrValue(attrs, 'value') || extractAttrValue(attrs, 'defaultValue');
    if (valAttr) {
      const valDecoded = decodeHtmlEntities(valAttr.value);
      if (payload.oldText && valDecoded === payload.oldText) score += 22;
      else if (payload.inputAttrValue && valDecoded === payload.inputAttrValue) score += 18;
      const repl = valAttr.isJsxExpr
        ? escapeStringForQuote(payload.newText, valAttr.quote)
        : escapeHtmlAttr(payload.newText, valAttr.quote);
      candidates.push({
        start: tag.attrsStart + valAttr.valStart,
        end: tag.attrsStart + valAttr.valEnd,
        fileIndex,
        matchType: 'input-attr',
        score: score + 8,
        replacement: repl,
      });
      continue;
    }

    // 3. Safety guard: if any other value={...} / defaultValue={...} expression exists, never duplicate it
    if (hasAnyValueAttribute(attrs)) continue;

    // 4. Genuine uncontrolled input with no value attribute: safely insert right before `>` or `/>`
    if (payload.id || payload.inputName || payload.inputPlaceholder || score >= 14) {
      const attrName = isJsx ? 'defaultValue' : 'value';
      const escaped = escapeHtmlAttr(payload.newText, '"');
      const insertPos = tag.attrsEnd;
      const needsLeadingSpace = attrs.length > 0 && !/\s$/.test(attrs);
      candidates.push({
        start: insertPos,
        end: insertPos,
        fileIndex,
        matchType: 'input-attr',
        score,
        replacement: `${needsLeadingSpace ? ' ' : ''}${attrName}="${escaped}" `,
      });
    }
  }

  return candidates;
}

/**
 * Applies a direct inline text or input-field edit from the live preview back into the real project source files.
 */
export function applyVisualTextEdit(
  files: ProjectFile[],
  payload: VisualTextEditPayload,
  preferredPath?: string
): VisualEditResult {
  const targetNorm = normalizeWs(payload.oldText);
  const newText = payload.newText.replace(/\r/g, '');
  const newNorm = normalizeWs(newText);

  const isInput = Boolean(
    payload.isInputField ||
      payload.tagName?.toLowerCase() === 'input' ||
      payload.tagName?.toLowerCase() === 'textarea'
  );

  if (isInput ? payload.newText === payload.oldText : !targetNorm || targetNorm === newNorm) {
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

  // 0) Input / textarea edits: update value/defaultValue attribute, textarea content, or React useState/const initializer
  if (isInput) {
    const allInputHits: TextCandidate[] = [];
    for (const { f, idx } of editableIndices) {
      const hits = findInputFieldCandidates(files, idx, payload);
      allInputHits.push(...hits);
    }
    if (allInputHits.length > 0) {
      const maxScore = Math.max(...allInputHits.map((c) => c.score));
      const best = allInputHits.filter((c) => c.score === maxScore);
      const occ = Math.max(0, Math.min(best.length - 1, payload.occurrenceIndex ?? 0));
      const chosen = best[occ];
      const f = files[chosen.fileIndex];
      const updatedContent =
        f.content.slice(0, chosen.start) +
        chosen.replacement +
        f.content.slice(chosen.end);
      const nextFiles = files.map((item, i) =>
        i === chosen.fileIndex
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
        matchType: 'input-attr',
        message: `Valore del campo aggiornato in ${f.path}`,
      };
    }
  }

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

