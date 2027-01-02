import { ParsedPatchResult, ProjectFile } from '../types';
import {
  countLines,
  parsePatchResponse,
  sanitizeFilePath,
} from './patchEngine';
import { isInternalArtifactPath, isNoiseFilePath } from './smartSelect';
import {
  MAX_FULL_READ_LINES,
  MAX_SLICE_LINES,
  buildFileSymbolOutline,
  buildProjectIndex,
  detectProjectStack,
  getLangForFile,
  normalizeGeminiCopy,
  stripOuterFences,
  uniqueSample,
  type AiBridgeProvider,
  type ExecutedToolResult,
  type GeminiToolRequest,
  type ParsedProtocolMessage,
  type ProjectStackMode,
} from './protocolOutline';


/**
 * Parses Gemini's reply in the 2-way PatchStudio ↔ Gemini protocol.
 * Detects READ:, SEARCH:, MAP:, NOTE:, and delegates PATCH:/FILE:/DELETE: to patchEngine.
 */
export function parseGeminiProtocolMessage(
  rawInput: string,
  currentFiles?: ProjectFile[]
): ParsedProtocolMessage {
  const raw = rawInput.trim();
  if (!raw) {
    return {
      toolRequests: [],
      hasProtocolTags: false,
      patchResult: {
        operations: [],
        warnings: ['Incolla prima la risposta copiata dall’AI.'],
        formatDetected: 'none',
      },
    };
  }

  const normalized = normalizeGeminiCopy(raw);
  const lines = normalized.split('\n');
  const toolRequests: GeminiToolRequest[] = [];
  let note: string | undefined;
  let insideFence = false;

  for (const rawLine of lines) {
    if (/^```/.test(rawLine.trim())) {
      insideFence = !insideFence;
      continue;
    }

    // Ignore lines inside code blocks unless the ENTIRE reply is wrapped in a single code block
    const line = rawLine
      .trim()
      .replace(/^\d+[.)]\s+/, '')
      .replace(/^[-*•]\s+/, '')
      .replace(/^#{1,4}\s+/, '')
      .replace(/^\*{1,2}|\*{1,2}$/g, '')
      .trim();

    if (insideFence && !/^(?:READ|OUTLINE|DEPS|SEARCH|MAP|NOTE):/i.test(line)) {
      continue;
    }

    // NOTE: short explanation for the user (stop before glued FILE:/PATCH:/@@FIND@@ if Gemini flattened newlines)
    const noteMatch = /^NOTE:\s*(.+)$/i.exec(line);
    if (noteMatch && !note) {
      const rawNote = noteMatch[1]
        .split(/(?=(?:FILE|CREATE|OVERWRITE|PATCH|DELETE):|@@FIND@@)/i)[0]
        .replace(/^["'`]+|["'`]+$/g, '')
        .trim();
      if (rawNote) note = rawNote.slice(0, 260);
      continue;
    }

    // MAP: request project index again
    if (/^MAP:\s*$/i.test(line)) {
      if (!toolRequests.some((r) => r.type === 'map')) {
        toolRequests.push({ type: 'map' });
      }
      continue;
    }

    // OUTLINE: file.tsx — numbered symbol index for large files
    const outlineMatch = /^OUTLINE:\s*`?([^`\n]+?)`?(?:\s*\(.*\))?$/i.exec(line);
    if (outlineMatch) {
      const cleanPath = sanitizeFilePath(outlineMatch[1]);
      if (cleanPath && !toolRequests.some((r) => r.type === 'outline' && r.path === cleanPath)) {
        toolRequests.push({ type: 'outline', path: cleanPath });
      }
      continue;
    }

    // DEPS: file.tsx — show imports & reverse dependents (importedBy)
    const depsMatch = /^DEPS:\s*`?([^`\n]+?)`?(?:\s*\(.*\))?$/i.exec(line);
    if (depsMatch) {
      const cleanPath = sanitizeFilePath(depsMatch[1]);
      if (cleanPath && !toolRequests.some((r) => r.type === 'deps' && r.path === cleanPath)) {
        toolRequests.push({ type: 'deps', path: cleanPath });
      }
      continue;
    }

    // SEARCH: keyword (or a|b OR pattern) across the whole project
    const searchMatch = /^SEARCH:\s*(.+)$/i.exec(line);
    if (searchMatch) {
      const query = searchMatch[1].replace(/^[`"'«“]+|[`"'»”]+$/g, '').trim();
      if (query.length >= 2) {
        toolRequests.push({ type: 'search', query });
      }
      continue;
    }

    // READ: file.js or READ: file.js:10-120
    const readMatch = /^READ:\s*`?([^`\n]+?)`?(?:\s*\(.*\))?$/i.exec(line);
    if (readMatch) {
      const target = readMatch[1].trim();
      const rangeMatch = /^(.+?):(\d+)(?:\s*-\s*(\d+))?$/.exec(target);
      const rawPath = rangeMatch ? rangeMatch[1] : target;
      const cleanPath = sanitizeFilePath(rawPath);
      if (cleanPath) {
        const startLine = rangeMatch ? Math.max(1, parseInt(rangeMatch[2], 10)) : undefined;
        const endLine =
          rangeMatch && rangeMatch[3]
            ? Math.max(startLine || 1, parseInt(rangeMatch[3], 10))
            : startLine
              ? startLine + 120
              : undefined;

        // Avoid duplicate identical reads
        const exists = toolRequests.some(
          (r) =>
            r.type === 'read' &&
            r.path === cleanPath &&
            r.startLine === startLine &&
            r.endLine === endLine
        );
        if (!exists) {
          toolRequests.push({ type: 'read', path: cleanPath, startLine, endLine });
        }
      }
    }
  }

  // Only run patch parsing if there are likely patch/file blocks or no pure tool requests
  const hasEditMarkers = /(?<![A-Za-z0-9_])(?:PATCH|FILE|CREATE|OVERWRITE|DELETE|<<<FILE|<<<CREATE|<<<OVERWRITE):|@@FIND@@|```|<html/i.test(
    stripOuterFences(normalized)
  );
  const patchResult: ParsedPatchResult =
    toolRequests.length > 0 && !hasEditMarkers
      ? { operations: [], warnings: [], formatDetected: 'protocol' }
      : parsePatchResponse(raw, currentFiles);

  // Guard against false code-block parsing of a single ```text\nREAD: app.js\n``` block
  if (
    toolRequests.length > 0 &&
    patchResult.formatDetected === 'markdown' &&
    patchResult.operations.every((op) => op.path === 'index.html' && !op.content?.includes('<html'))
  ) {
    return {
      note,
      toolRequests,
      patchResult: { operations: [], warnings: [], formatDetected: 'protocol' },
      hasProtocolTags: true,
    };
  }

  return {
    note,
    toolRequests,
    patchResult,
    hasProtocolTags: Boolean(note || toolRequests.length > 0 || patchResult.formatDetected === 'protocol'),
  };
}

function addLineNumbers(text: string, startAt = 1): string {
  return text
    .split(/\r?\n/)
    .map((line, i) => `${startAt + i}| ${line}`)
    .join('\n');
}

export function findMatchingFile(path: string, files: ProjectFile[]): ProjectFile | undefined {
  const lower = path.toLowerCase();
  return (
    files.find((f) => f.path === path) ||
    files.find((f) => f.path.toLowerCase() === lower) ||
    files.find((f) => f.path.toLowerCase().endsWith('/' + lower))
  );
}

/**
 * Actually executes Gemini's READ / SEARCH / MAP tool requests against the real local project files
 * and builds the automatic protocol response ready to copy straight back to Gemini.
 */
export function executeGeminiToolRequests(options: {
  projectName: string;
  originalRequest: string;
  requests: GeminiToolRequest[];
  files: ProjectFile[];
  round: number;
}): ExecutedToolResult {
  const { projectName, originalRequest, requests, files, round } = options;
  const textFiles = files.filter((f) => !f.isBinary);
  const responseSections: string[] = [];
  const items: ExecutedToolResult['items'] = [];
  const summaryParts: string[] = [];

  for (const req of requests.slice(0, 8)) {
    if (req.type === 'map') {
      responseSections.push(`PROJECT_MAP:\n${buildProjectIndex(files)}`);
      items.push({ label: 'Mappa progetto', detail: `${files.length} file`, found: true });
      summaryParts.push('la mappa del progetto');
      continue;
    }

    if (req.type === 'search') {
      const terms = req.query
        .split('|')
        .map((t) => t.trim().toLowerCase())
        .filter((t) => t.length >= 2);
      const effectiveTerms = terms.length > 0 ? terms : [req.query.toLowerCase()];
      const hits: string[] = [];
      let totalMatches = 0;

      // Prefer non-noise source files so searches never drown in lockfiles or .aistudio artifacts
      const cleanTextFiles = textFiles.filter(
        (f) => !isInternalArtifactPath(f.path) && !isNoiseFilePath(f.path, f.content)
      );
      const searchPool = cleanTextFiles.length > 0 ? cleanTextFiles : textFiles;

      for (const file of searchPool) {
        const lines = file.content.split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
          const lineLower = lines[i].toLowerCase();
          if (effectiveTerms.some((t) => lineLower.includes(t))) {
            totalMatches++;
            if (hits.length < 20) {
              const from = Math.max(0, i - 2);
              const to = Math.min(lines.length - 1, i + 2);
              const snippet = lines
                .slice(from, to + 1)
                .map((l, idx) => `${from + idx + 1}| ${l}`)
                .join('\n');
              hits.push(`[${file.path}:${i + 1}]\n${snippet}`);
            }
          }
        }
      }

      if (hits.length > 0) {
        responseSections.push(
          `SEARCH_RESULT "${req.query}" (${totalMatches} occorrenze):\n\`\`\`text\n${hits.join('\n---\n')}\n\`\`\``
        );
        items.push({
          label: `Cerca "${req.query}"`,
          detail: `${totalMatches} risultati`,
          found: true,
        });
      } else {
        responseSections.push(
          `SEARCH_RESULT "${req.query}": nessuna occorrenza trovata nel progetto.`
        );
        items.push({
          label: `Cerca "${req.query}"`,
          detail: '0 risultati',
          found: false,
        });
      }
      summaryParts.push(`cercare "${req.query}"`);
      continue;
    }

    if (req.type === 'deps') {
      const file = findMatchingFile(req.path, files);
      if (!file) {
        responseSections.push(`DEPS_ERROR "${req.path}": file non trovato.`);
        items.push({ label: `Dipendenze ${req.path}`, detail: 'non trovato', found: false });
        summaryParts.push(`controllare le dipendenze di ${req.path} (non trovato)`);
        continue;
      }
      const imports = uniqueSample(
        [
          ...Array.from(file.content.matchAll(/from\s+['"]([^'"]{1,80})['"]/g)).map((m) => m[1]),
          ...Array.from(file.content.matchAll(/require\(\s*['"]([^'"]{1,80})['"]\s*\)/g)).map((m) => m[1]),
          ...Array.from(file.content.matchAll(/(?:src|href)=['"]([^'"]{1,80})['"]/gi)).map((m) => m[1]),
        ],
        25
      );
      const baseName = (file.path.split('/').pop() || file.path).toLowerCase();
      const stem = baseName.replace(/\.[^.]+$/, '');
      const importedBy = textFiles
        .filter((tf) => {
          if (tf.path === file.path || isInternalArtifactPath(tf.path) || isNoiseFilePath(tf.path, tf.content)) {
            return false;
          }
          const lc = tf.content.toLowerCase();
          if (lc.includes(file.path.toLowerCase()) || lc.includes(baseName)) return true;
          if (stem.length >= 3 && new RegExp(`['"/]${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"]`).test(lc)) {
            return true;
          }
          return false;
        })
        .map((tf) => tf.path)
        .slice(0, 20);

      responseSections.push(
        [
          `DEPS_DATA: ${file.path}`,
          `- Importa / usa (${imports.length}): ${imports.length > 0 ? imports.join(', ') : 'nessuno'}`,
          `- Usato da (${importedBy.length}): ${importedBy.length > 0 ? importedBy.join(', ') : 'nessun altro file'}`,
        ].join('\n')
      );
      items.push({
        label: `Dipendenze ${file.path}`,
        detail: `${imports.length} in · ${importedBy.length} out`,
        found: true,
      });
      summaryParts.push(`controllare le dipendenze di ${file.path}`);
      continue;
    }

    if (req.type === 'outline') {
      const file = findMatchingFile(req.path, files);
      if (!file) {
        responseSections.push(`OUTLINE_ERROR "${req.path}": file non trovato.`);
        items.push({ label: `Indice ${req.path}`, detail: 'non trovato', found: false });
        summaryParts.push(`vedere l’indice di ${req.path} (non trovato)`);
        continue;
      }
      const total = file.isBinary ? 0 : countLines(file.content);
      const outline = buildFileSymbolOutline(file);
      responseSections.push(
        `OUTLINE_DATA: ${file.path} (${total} righe totali)\n\`\`\`text\n${outline}\n\`\`\`\nUsa READ: ${file.path}:inizio-fine per leggere solo le righe che ti servono.`
      );
      items.push({ label: `Indice ${file.path}`, detail: `${total} righe`, found: true });
      summaryParts.push(`vedere l’indice di ${file.path}`);
      continue;
    }

    // READ
    const file = findMatchingFile(req.path, files);
    if (!file) {
      responseSections.push(
        `READ_ERROR "${req.path}": file non trovato. Usa uno dei percorsi in PROJECT_MAP.`
      );
      items.push({ label: `Leggi ${req.path}`, detail: 'non trovato', found: false });
      summaryParts.push(`leggere ${req.path} (non trovato)`);
      continue;
    }

    if (file.isBinary) {
      responseSections.push(`READ_RESULT "${file.path}": file immagine binario (non testuale).`);
      items.push({ label: `Leggi ${file.path}`, detail: 'immagine binaria', found: true });
      continue;
    }

    const allLines = file.content.split(/\r?\n/);
    const total = allLines.length;
    const lang = getLangForFile(file.path);

    // Smart large-file protection: never dump 6,000+ lines into clipboard when no range was requested
    if (!req.startLine && total > MAX_FULL_READ_LINES) {
      const outline = buildFileSymbolOutline(file);
      const headEnd = Math.min(150, total);
      const head = allLines.slice(0, headEnd).join('\n');
      responseSections.push(
        [
          `FILE_TOO_LARGE: ${file.path} ha ${total} righe (troppo grande da inviare tutto insieme).`,
          `Ecco l'indice numerato dei simboli/sezioni:`,
          `\`\`\`text\n${outline}\n\`\`\``,
          `Prime ${headEnd} righe (${file.path}:1-${headEnd}):`,
          `\`\`\`${lang}\n${addLineNumbers(head, 1)}\n\`\`\``,
          `Per leggere una parte precisa rispondi con READ: ${file.path}:inizio-fine (max ${MAX_SLICE_LINES} righe per blocco) oppure SEARCH: parola.`,
        ].join('\n')
      );
      items.push({
        label: `Indice + testa ${file.path}`,
        detail: `${total} righe -> smart`,
        found: true,
      });
      summaryParts.push(`leggere la struttura di ${file.path}`);
      continue;
    }

    const hasExplicitRange = Boolean(req.startLine);
    const start = hasExplicitRange ? Math.min(total, Math.max(1, req.startLine!)) : 1;
    const rawEnd = hasExplicitRange
      ? Math.min(total, Math.max(start, req.endLine ?? start + 150))
      : total;
    const capped = hasExplicitRange && rawEnd - start + 1 > MAX_SLICE_LINES;
    const end = capped ? start + MAX_SLICE_LINES - 1 : rawEnd;
    const sliced = allLines.slice(start - 1, end).join('\n');
    const isSliced = start > 1 || end < total;

    // Keep raw exact code when sending whole file so Gemini can copy exact @@FIND@@ lines!
    const header = isSliced
      ? `FILE_DATA: ${file.path} (righe ${start}-${end} di ${total}${capped ? ' — troncato a 400 righe' : ''})`
      : `FILE_DATA: ${file.path} (${total} righe complete)`;

    responseSections.push(
      `${header}\n\`\`\`${lang}\n${isSliced ? addLineNumbers(sliced, start) : sliced}\n\`\`\``
    );
    items.push({
      label: isSliced ? `Leggi ${file.path} (${start}-${end})` : `Leggi ${file.path}`,
      detail: `${end - start + 1} righe`,
      found: true,
    });
    summaryParts.push(`leggere ${file.path}`);
  }

  const replyPrompt = [
    `[PATCHSTUDIO_BRIDGE v2 | Risposta automatica #${round} | Progetto: "${projectName}"]`,
    `Ecco i dati reali che hai richiesto:`,
    ``,
    responseSections.join('\n\n'),
    ``,
    `Richiesta originale dell'utente: ${originalRequest}`,
    ``,
    `Prossimo passo (scegli UNA SOLA opzione, NON mescolare mai lettura e patch, NON usare MAI <<< o >>>):`,
    `1. Se ti serve ancora un file, una dipendenza o una ricerca prima di modificare, rispondi SOLO con:`,
    `   READ: percorso/file.tsx:1-200  (usa sempre inizio-fine per file > 450 righe)`,
    `   OUTLINE: percorso/file.tsx     (indice numerato delle sezioni di file grandi)`,
    `   DEPS: percorso/file.tsx        (vedi cosa importa e chi lo importa)`,
    `   SEARCH: termine1|termine2      (ricerca rapida nel progetto pulito)`,
    `   (NON scrivere blocchi @@FIND@@ o commenti segnaposto mentre chiedi un READ:.)`,
    `2. Se ora hai letto tutto il codice reale necessario, applica subito:`,
    `   NOTE: frase breve in italiano su cosa hai modificato`,
    `   - Per poche righe (metti OGNI tag PATCH, @@FIND@@, @@WITH@@, @@END@@ su una riga separata dentro il blocco e MANTIENI gli a capo del codice):`,
    `   PATCH: percorso/file`,
    `   \`\`\`text`,
    `   @@FIND@@`,
    `   righe esatte attuali (senza numeri di riga, con i normali a capo)`,
    `   @@WITH@@`,
    `   nuove righe (con i normali a capo)`,
    `   @@END@@`,
    `   \`\`\``,
    `   (NON mettere mai @@FIND@@, @@WITH@@, @@END@@ o commenti // sulla stessa riga del codice. Non inventare mai righe segnaposto.)`,
    `   - Per file nuovi o riscritture complete (anche dotfiles come .env.example o .gitignore):`,
    `   FILE: percorso/file`,
    `   \`\`\`tsx`,
    `   (codice completo)`,
    `   \`\`\``,
  ].join('\n');

  const humanSummary =
    summaryParts.length > 0
      ? `Gemini ha chiesto di ${summaryParts.join(' e ')}.`
      : 'Gemini ha chiesto informazioni dal progetto.';

  return { replyPrompt, humanSummary, items };
}

/**
 * Builds the initial PatchStudio → Gemini bridge message.
 * Always includes the live project index so Gemini itself can inspect & navigate huge apps.
 */

export {
  AI_PROVIDERS,
  buildFileSymbolOutline,
  buildProjectIndex,
  detectProjectStack,
  type AiBridgeProvider,
  type ExecutedToolResult,
  type GeminiToolRequest,
  type ParsedProtocolMessage,
  type ProjectStackMode,
} from './protocolOutline';
export {
  GEMINI_SAFE_MSG_CHARS,
  buildPatchRetryPrompt,
  buildProtocolInitialPrompt,
  buildTxtAttachmentCompanionMessage,
  buildTxtFilename,
  splitPromptIntoMessages,
  type PromptChunk,
} from './protocolPrompts';
