import { ParsedPatchResult, ProjectFile } from '../types';
import {
  inspectCf2Metadata,
  redactPlaintextSecrets,
  scanCf2Payloads,
} from './cf2Decoder';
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
  let nextStep: string | undefined;
  let askUser: string | undefined;
  let insideFence = false;
  const cf2Count = normalized.includes('CF2~') ? scanCf2Payloads(normalized).length : 0;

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

    if (
      insideFence &&
      !/^(?:READ|OUTLINE|DEPS|SEARCH|MAP|CF2_CHECK|CF2_VERIFY|NOTE|NEXT|ASK):/i.test(line)
    ) {
      continue;
    }

    const stopAtDirective = (val: string) =>
      val
        .split(
          /(?=(?:FILE|CREATE|OVERWRITE|PATCH|DELETE|NEXT|ASK|READ|OUTLINE|DEPS|SEARCH|MAP|CF2_CHECK|CF2_VERIFY):|@@FIND@@)/i
        )[0]
        .replace(/^["'`]+|["'`]+$/g, '')
        .trim();

    // NOTE: short explanation for the user
    const noteMatch = /^NOTE:\s*(.+)$/i.exec(line);
    if (noteMatch && !note) {
      const rawNote = stopAtDirective(noteMatch[1]);
      if (rawNote) note = rawNote.slice(0, 260);
      continue;
    }

    // NEXT: suggested follow-up action between the two AIs
    const nextMatch = /^NEXT:\s*(.+)$/i.exec(line);
    if (nextMatch && !nextStep) {
      const rawNext = stopAtDirective(nextMatch[1]);
      if (rawNext) nextStep = rawNext.slice(0, 220);
      continue;
    }

    // ASK: clarifying question from the partner AI to the user
    const askMatch = /^ASK:\s*(.+)$/i.exec(line);
    if (askMatch && !askUser) {
      const rawAsk = stopAtDirective(askMatch[1]);
      if (rawAsk) askUser = rawAsk.slice(0, 260);
      continue;
    }

    // CF2_CHECK: [optional path] — inspect CF2~ metadata without ever revealing plaintext
    const cf2CheckMatch = /^CF2_CHECK:\s*(.*)$/i.exec(line);
    if (cf2CheckMatch) {
      const rawTarget = cf2CheckMatch[1].replace(/[`'"]/g, '').trim();
      const cleanPath = rawTarget ? sanitizeFilePath(rawTarget) || undefined : undefined;
      if (!toolRequests.some((r) => r.type === 'cf2_check' && r.path === cleanPath)) {
        toolRequests.push({ type: 'cf2_check', path: cleanPath });
      }
      continue;
    }

    // CF2_VERIFY: CF2~... — validate checksum/byte structure without returning plaintext
    const cf2VerifyMatch = /^CF2_VERIFY:\s*`?(CF2~[0-9A-Fa-f~:|/\\x]+)`?/i.exec(line);
    if (cf2VerifyMatch) {
      const payload = cf2VerifyMatch[1].trim();
      if (!toolRequests.some((r) => r.type === 'cf2_verify' && r.payload === payload)) {
        toolRequests.push({ type: 'cf2_verify', payload });
      }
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
      nextStep,
      askUser,
      cf2Count: cf2Count || undefined,
      toolRequests,
      patchResult: { operations: [], warnings: [], formatDetected: 'protocol' },
      hasProtocolTags: true,
    };
  }

  return {
    note,
    nextStep,
    askUser,
    cf2Count: cf2Count || undefined,
    toolRequests,
    patchResult,
    hasProtocolTags: Boolean(
      note || nextStep || askUser || toolRequests.length > 0 || patchResult.formatDetected === 'protocol'
    ),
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
  let sawCf2InOutput = false;
  let sawTokenExampleInOutput = false;

  for (const req of requests.slice(0, 12)) {
    if (req.type === 'cf2_verify') {
      const meta = inspectCf2Metadata(req.payload);
      responseSections.push(
        [
          `CF2_VERIFY_RESULT:`,
          `- Preview: ${meta.tokenPreview}`,
          `- Stato: ${meta.status}${meta.reason ? ` (${meta.reason})` : ''}`,
          `- Salt: ${meta.saltHex} | CRC16: ${meta.crcHex} | Byte dati: ${meta.byteCount} | Decoy: ${meta.decoyCount}`,
          `- Sicurezza: il valore decifrato NON viene mai inviato all'AI.`,
        ].join('\n')
      );
      items.push({
        label: `Verifica CF2~ (${meta.crcHex})`,
        detail: meta.status === 'valid' ? `valida · ${meta.byteCount}B` : meta.status === 'malformed' ? 'malformata' : 'seed diverso/errato',
        found: meta.status !== 'malformed',
      });
      summaryParts.push('verificare una stringa CF2~');
      continue;
    }

    if (req.type === 'cf2_check') {
      const targets = req.path
        ? [findMatchingFile(req.path, files)].filter((f): f is ProjectFile => Boolean(f && !f.isBinary))
        : textFiles.filter((f) => !isInternalArtifactPath(f.path) && !isNoiseFilePath(f.path, f.content));
      const reportLines: string[] = [];
      let totalFound = 0;
      for (const tf of targets) {
        if (!tf.content.includes('CF2~')) continue;
        const hits = scanCf2Payloads(tf.content);
        for (const h of hits) {
          totalFound += 1;
          reportLines.push(
            `- ${tf.path}:${h.lineNumber} | ${h.tokenPreview} | ${h.status} | salt=${h.saltHex} crc=${h.crcHex} bytes=${h.byteCount} decoy=${h.decoyCount}`
          );
        }
      }
      if (reportLines.length > 0) {
        sawCf2InOutput = true;
        responseSections.push(
          `CF2_CHECK_RESULT (${totalFound} stringhe trovate; nessun testo in chiaro esposto):\n${reportLines.join('\n')}`
        );
        items.push({
          label: req.path ? `CF2~ in ${req.path}` : 'Scansione CF2~',
          detail: `${totalFound} trovate`,
          found: true,
        });
      } else {
        responseSections.push(
          req.path
            ? `CF2_CHECK_RESULT "${req.path}": nessuna stringa CF2~ trovata.`
            : `CF2_CHECK_RESULT: nessuna stringa CF2~ trovata nel progetto.`
        );
        items.push({
          label: req.path ? `CF2~ in ${req.path}` : 'Scansione CF2~',
          detail: '0 trovate',
          found: false,
        });
      }
      summaryParts.push('controllare le stringhe CF2~');
      continue;
    }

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

    // Handle flattened single-line huge files (e.g. minified mobile copy-paste) safely
    if (total <= 3 && file.content.length > 10000) {
      const preview = file.content.slice(0, 8000);
      responseSections.push(
        `FILE_FLATTENED: ${file.path} (${file.content.length} caratteri su ${total} righe — anteprima primi 8.000 caratteri)\n\`\`\`${lang}\n${preview}\n\`\`\`\n(File compresso su poche righe: modifica con PATCH: mirato o chiedi file completo riformattato.)`
      );
      items.push({
        label: `Anteprima ${file.path}`,
        detail: `${Math.round(file.content.length / 1000)}KB su ${total}r`,
        found: true,
      });
      summaryParts.push(`leggere ${file.path}`);
      continue;
    }

    if (file.content.includes('CF2~')) sawCf2InOutput = true;
    if (file.content.includes('DEFAULT_TOKEN_EXAMPLE')) sawTokenExampleInOutput = true;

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

  const cf2SafetyRule =
    sawCf2InOutput || sawTokenExampleInOutput
      ? `\nREGOLA CF2~: uno o più file contengono stringhe cifrate CF2~ o DEFAULT_TOKEN_EXAMPLE. Preserva le stringhe CF2~ INTERE carattere per carattere (mai troncarle con "..."), riusa la stessa costante senza duplicarla, rimuovi eventuali controlli che rifiutano il valore precompilato al submit e non chiedere mai token in chiaro.`
      : '';

  const rawReplyPrompt = [
    `[PATCHSTUDIO_BRIDGE v3 | Risposta automatica #${round} | Progetto: "${projectName}"]`,
    `Ecco i dati reali che hai richiesto:`,
    ``,
    responseSections.join('\n\n'),
    cf2SafetyRule,
    ``,
    `Richiesta originale dell'utente: ${originalRequest}`,
    ``,
    `Prossimo passo (scegli UNA SOLA opzione, NON mescolare lettura e patch, MANTIENI sempre gli a capo, NON usare MAI <<< o >>>):`,
    `1. Se ti serve ancora ispezionare il progetto, rispondi SOLO con:`,
    `   READ: percorso/file.tsx:1-200  (usa sempre inizio-fine per file > 450 righe)`,
    `   OUTLINE: percorso/file.tsx     (indice numerato delle sezioni)`,
    `   DEPS: percorso/file.tsx        (import e chi usa il file)`,
    `   SEARCH: termine1|termine2      (ricerca rapida nel codice pulito)`,
    `   CF2_CHECK: [percorso/file]     (metadati sicuri delle stringhe CF2~, zero segreti in chiaro)`,
    `   CF2_VERIFY: CF2~...            (verifica struttura/checksum CF2~ senza decifrare)`,
    `   ASK: domanda breve             (solo se devi chiedere una scelta all'utente)`,
    `2. Se hai tutto il codice reale necessario, applica subito:`,
    `   NOTE: frase breve in italiano su cosa hai modificato`,
    `   NEXT: eventuale passo successivo consigliato (opzionale)`,
    `   PATCH: percorso/file`,
    `   \`\`\`text`,
    `   @@FIND@@`,
    `   righe esatte attuali (senza numeri di riga, con normali a capo)`,
    `   @@WITH@@`,
    `   nuove righe (con normali a capo)`,
    `   @@END@@`,
    `   \`\`\``,
    `   (Per file nuovi/riscritture complete o dotfiles usa FILE: percorso/file seguito da blocco codice con tripli backtick.)`,
  ]
    .filter((line) => line !== undefined)
    .join('\n');

  const redacted = redactPlaintextSecrets(rawReplyPrompt);
  const replyPrompt =
    redacted.count > 0
      ? `[SICUREZZA: ${redacted.count} segreto/i in chiaro rimossi automaticamente prima della copia]\n\n${redacted.text}`
      : redacted.text;

  const humanSummary =
    summaryParts.length > 0
      ? `L'AI ha chiesto di ${summaryParts.join(' e ')}.`
      : "L'AI ha chiesto informazioni dal progetto.";

  return {
    replyPrompt,
    humanSummary,
    redactedSecretsCount: redacted.count || undefined,
    items,
  };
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
