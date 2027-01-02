import { ProjectFile, PromptMode } from '../types';
import { redactPlaintextSecrets, scanCf2Payloads } from './cf2Decoder';
import { countLines, estimateTokens } from './patchEngine';
import { findMatchingFile } from './protocolEngine';
import {
  AiBridgeProvider,
  AI_PROVIDERS,
  MAX_FULL_READ_LINES,
  ProjectStackMode,
  buildFileSymbolOutline,
  buildProjectIndex,
  detectProjectStack,
  getLangForFile,
} from './protocolOutline';

function buildBridgeBestPractices(userRequest: string, files: ProjectFile[]): string[] {
  const hints: string[] = [];
  const reqLower = userRequest.toLowerCase();
  const hasDoubleTapHook = files.some((f) => f.path.endsWith('useDoubleTapAction.ts'));
  const hasTokenExample = files.some(
    (f) => !f.isBinary && f.content.includes('DEFAULT_TOKEN_EXAMPLE')
  );
  const hasCf2Decoder = files.some((f) => f.path.endsWith('cf2Decoder.ts'));

  const wantsTapPattern =
    /doppio\s*(?:tap|clic|click|tocco)|double[\s-]?tap|dblclick|disabled|pointer-events|touch|android/.test(
      reqLower
    );
  const wantsTokenPattern =
    /cf2~|token|decrypt|decifr|cifr|esemp|placeholder|\b123\b|default_token/.test(reqLower);

  if (wantsTapPattern || hasDoubleTapHook) {
    hints.push(
      `TAP/DISABILITATI ANDROID: su Android un <button disabled> o un contenitore pointer-events-none blocca i tocchi. Avvolgi il pulsante in un <div> con select-none touch-manipulation fuori da pointer-events-none, metti pointer-events-none sul <button> interno (accessibilità tastiera via e.detail === 0) e ${
        hasDoubleTapHook
          ? 'riusa src/hooks/useDoubleTapAction.ts'
          : 'estrai Pointer Events + useRef in un hook dedicato (soglia anti-scroll + cleanup timer)'
      } invece di mischiare onPointerDown/onClick/dataset.`
    );
  }

  if (wantsTokenPattern || hasTokenExample || hasCf2Decoder) {
    hints.push(
      `TOKEN/ESEMPI CF2~: prima di sostituire un valore d'esempio (es. DEFAULT_TOKEN_EXAMPLE), fai SEARCH:/DEPS: su tutti i file che lo usano, riusa un'unica costante senza duplicare la stringa CF2~ e rimuovi eventuali controlli di submit che rifiutano il valore precompilato (es. cleaned === DEFAULT_TOKEN_EXAMPLE). ${
        hasCf2Decoder ? 'Codifica/decodifica solo via encodeCf2/decodeCf2 in src/utils/cf2Decoder.ts.' : ''
      }`.trim()
    );
  }

  return hints;
}

export function buildProtocolInitialPrompt(options: {
  projectName: string;
  userRequest: string;
  files: ProjectFile[];
  attachedPaths: string[];
  mode: PromptMode;
  agentOnlyMap?: boolean;
  attachedError?: string;
  targetStack?: ProjectStackMode;
}): string {
  const {
    projectName,
    userRequest,
    files,
    attachedPaths,
    mode,
    agentOnlyMap = false,
    attachedError,
    targetStack = 'auto',
  } = options;

  const effectiveStack: 'vanilla' | 'react-vite' | 'react-pwa-cloud' =
    targetStack === 'auto'
      ? files.length > 0
        ? detectProjectStack(files)
        : 'vanilla'
      : targetStack;

  const errorBlock = attachedError
    ? `\nERRORE RILEVATO IN ANTEPRIMA:\n${attachedError.trim()}\nCorreggi questo errore.\n`
    : '';

  if (mode === 'full' || files.length === 0) {
    if (effectiveStack === 'react-vite' || effectiveStack === 'react-pwa-cloud') {
      const includeCloudPwa = effectiveStack === 'react-pwa-cloud';
      return [
        `[PATCHSTUDIO_BRIDGE v3 | Modalità: CREA APP ${includeCloudPwa ? 'REACT + PWA + CLOUD' : 'REACT + VITE'} | Progetto: "${projectName}"]`,
        `Stai comunicando direttamente con PatchStudio (l'editor automatico dell'utente).`,
        `Crea una web app moderna e modulare in React 19 + TypeScript + Vite + Tailwind CSS v4${
          includeCloudPwa ? ' + Firebase/Firestore (con regole sicure) + PWA installabile + config Vercel' : ''
        }.`,
        ``,
        `ARCHITETTURA OBBLIGATORIA (anti-monolite, facile da manutenere):`,
        `- package.json (dipendenze pulite e script dev/build/preview)`,
        `- tsconfig.json, vite.config.ts, index.html, src/index.css (@import "tailwindcss";)`,
        `- src/types.ts, src/main.tsx, src/App.tsx (solo orchestrazione: mantieni ogni file sotto ~400 righe!)`,
        `- Suddividi UI in src/components/*.tsx e logica/parser in src/utils/*.ts o src/hooks/*.ts`,
        includeCloudPwa
          ? `- Aggiungi anche: firebase-blueprint.json, firestore.rules (con request.auth, mai "if true"), .env.example (nessun segreto reale), vercel.json, public/icon.svg`
          : `- Se utile aggiungi .gitignore e .env.example (mai chiavi segrete nel codice).`,
        ``,
        `REGOLE DI FORMATO OBBLIGATORIE (NON usare simboli <<< o >>>):`,
        `1. Inizia con una riga: NOTE: breve riassunto in italiano di cosa hai creato`,
        `2. Per OGNI file scrivi:`,
        `FILE: percorso/nomefile`,
        `\`\`\`tsx`,
        `(codice completo)`,
        `\`\`\``,
        errorBlock,
        `RICHIESTA DELL'UTENTE:`,
        userRequest.trim() || 'Crea una web app moderna, modulare, responsive (dark/light mode) e curata.',
      ]
        .filter(Boolean)
        .join('\n');
    }

    return [
      `[PATCHSTUDIO_BRIDGE v3 | Modalità: CREA APP | Progetto: "${projectName}"]`,
      `Stai comunicando direttamente con PatchStudio (l'editor automatico dell'utente).`,
      `Crea una web app completa in HTML + CSS + JavaScript puro (senza server, npm o build step).`,
      ``,
      `REGOLE DI FORMATO OBBLIGATORIE (NON usare simboli <<< o >>>):`,
      `1. Inizia con una riga: NOTE: breve riassunto in italiano di cosa hai creato`,
      `2. Dividi il progetto in file puliti (index.html, styles.css, app.js e altri moduli se utili, sotto ~400 righe ciascuno).`,
      `3. Usa percorsi relativi (href="styles.css", src="app.js").`,
      `4. Per OGNI file scrivi:`,
      `FILE: nomefile`,
      `\`\`\`html`,
      `(codice completo)`,
      `\`\`\``,
      errorBlock,
      `RICHIESTA DELL'UTENTE:`,
      userRequest.trim() || 'Crea una web app moderna, interattiva e curata.',
    ]
      .filter(Boolean)
      .join('\n');
  }

  const stackLabel =
    effectiveStack === 'react-pwa-cloud'
      ? 'React + TypeScript + Vite + Cloud/PWA'
      : effectiveStack === 'react-vite'
        ? 'React + TypeScript + Vite'
        : 'HTML + CSS + JS';

  const projectMap = buildProjectIndex(files);
  const includedFiles = agentOnlyMap
    ? []
    : files.filter((f) => !f.isBinary && attachedPaths.includes(f.path));

  const codeBlockSection =
    includedFiles.length > 0
      ? [
          `FILE ALLEGATI (già pronti da leggere):`,
          includedFiles
            .map((f) => {
              const lines = countLines(f.content);
              if (lines > MAX_FULL_READ_LINES) {
                return [
                  `FILE_TOO_LARGE_INDEX: ${f.path} (${lines} righe — inviato indice numerato per non saturare la chat)`,
                  `\`\`\`text\n${buildFileSymbolOutline(f)}\n\`\`\``,
                  `Usa READ: ${f.path}:inizio-fine o SEARCH: simbolo per leggere solo la parte che ti serve.`,
                ].join('\n');
              }
              return `FILE_DATA: ${f.path}\n\`\`\`${getLangForFile(f.path)}\n${f.content.replace(/\n$/, '')}\n\`\`\``;
            })
            .join('\n\n'),
        ].join('\n')
      : `(Nessun file allegato apposta: usa i comandi READ / OUTLINE / SEARCH qui sotto per leggere solo quello che ti serve!)`;

  const cf2RequestHits = userRequest.includes('CF2~') ? scanCf2Payloads(userRequest) : [];
  const cf2FilesHits = files.reduce(
    (acc, f) => (!f.isBinary && f.content.includes('CF2~') ? acc + scanCf2Payloads(f.content).length : acc),
    0
  );
  const cf2Note =
    cf2RequestHits.length > 0 || cf2FilesHits > 0
      ? `SICUREZZA CF2~: PatchStudio gestisce nativamente stringhe cifrate CF2~ (${cf2FilesHits} nel progetto${cf2RequestHits.length > 0 ? `, ${cf2RequestHits.length} nella richiesta` : ''}). Non chiedere mai token in chiaro, usa CF2_CHECK: per controllare i metadati e preserva sempre intatte le stringhe CF2~ esistenti senza troncarle.`
      : `SICUREZZA CF2~: non scrivere né richiedere mai token/chiavi in chiaro nel codice; PatchStudio supporta il formato cifrato CF2~ (usa CF2_CHECK: o src/utils/cf2Decoder.ts).`;

  const bridgeHints = buildBridgeBestPractices(userRequest, files);

  const assembled = [
    `[PATCHSTUDIO_BRIDGE v3 | Modalità: PONTE AUTOMATICO | Stack: ${stackLabel} | Progetto: "${projectName}"]`,
    `Stai parlando direttamente con PatchStudio, che gestisce i file reali dell'utente al posto suo.`,
    `L'utente non sa programmare: fa solo da ponte incollando le tue risposte.`,
    ``,
    `PROJECT_MAP (mappa completa dell'app):`,
    projectMap,
    ``,
    codeBlockSection,
    ``,
    cf2Note,
    ...bridgeHints,
    ``,
    `COME RISPONDERE (scegli UNA SOLA opzione A oppure B, MANTIENI sempre gli a capo, NON usare MAI simboli <<< o >>>):`,
    `A) Se devi esplorare il progetto, controllare CF2~ o leggere file grandi (>450 righe), rispondi SOLO con questi comandi:`,
    `OUTLINE: percorso/file_grande.tsx`,
    `DEPS: percorso/file.tsx`,
    `READ: nomefile.ts`,
    `READ: src/App.tsx:450-650`,
    `SEARCH: funzione1|funzione2`,
    `CF2_CHECK: [percorso/file]`,
    `CF2_VERIFY: CF2~...`,
    `ASK: domanda breve se serve una scelta dell'utente`,
    `(PatchStudio eseguirà i comandi sui file reali e ti risponderà subito in modo sicuro!)`,
    ``,
    `B) Solo se hai già letto il codice reale necessario, scrivi:`,
    `NOTE: una frase chiara in italiano su cosa hai cambiato`,
    `NEXT: eventuale passo successivo consigliato (opzionale)`,
    `PATCH: percorso/nomefile`,
    `\`\`\`text`,
    `@@FIND@@`,
    `righe esatte attuali (senza numeri di riga, con normali a capo)`,
    `@@WITH@@`,
    `nuove righe (con normali a capo)`,
    `@@END@@`,
    `\`\`\``,
    `(Obbligatorio: includi PATCH: percorso/nomefile, metti @@FIND@@, @@WITH@@, @@END@@ ciascuno su una riga separata dentro il blocco e NON schiacciare il codice su una riga sola.)`,
    `(Per file nuovi, dotfiles come .env.example/.gitignore o riscritture ampie usa FILE: percorso/nomefile seguito da tripli backtick.)`,
    `(Su file >250 righe, se modifichi logica complessa + JSX, estrai prima un hook/helper con FILE: e applica una PATCH: corta e mirata.)`,
    `Per eliminare un file usa DELETE: percorso/nomefile`,
    errorBlock,
    `RICHIESTA DELL'UTENTE:`,
    userRequest.trim(),
  ]
    .filter(Boolean)
    .join('\n');

  const redacted = redactPlaintextSecrets(assembled);
  return redacted.count > 0
    ? `[SICUREZZA: ${redacted.count} segreto/i in chiaro rimossi automaticamente]\n\n${redacted.text}`
    : redacted.text;
}

/**
 * Generates a surgical correction prompt with the real nearest lines from a file
 * when an AI-produced PATCH block fails to match inside DiffModal.
 */
export function buildPatchRetryPrompt(options: {
  projectName: string;
  filePath: string;
  errorMessage?: string;
  files: ProjectFile[];
  attemptedFind?: string;
}): string {
  const { projectName, filePath, errorMessage, files, attemptedFind } = options;
  const file = findMatchingFile(filePath, files);
  if (!file || file.isBinary) {
    return [
      `[PATCHSTUDIO_BRIDGE v3 | Correzione patch | Progetto: "${projectName}"]`,
      `Il file "${filePath}" non è stato trovato. Usa uno dei percorsi in questa mappa:`,
      buildProjectIndex(files),
    ].join('\n');
  }

  const lines = file.content.split(/\r?\n/);
  const total = lines.length;
  const lang = getLangForFile(file.path);

  // Extract target line hint from errorMessage if present (e.g. "riga ~412")
  const hintMatch = /riga\s*~?(\d+)/i.exec(errorMessage || '');
  let centerLine = hintMatch ? Math.max(1, Math.min(total, parseInt(hintMatch[1], 10))) : 0;

  // Otherwise try locating the first informative line of attemptedFind
  if (!centerLine && attemptedFind) {
    const tokens = attemptedFind
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length >= 6);
    if (tokens.length > 0) {
      let bestScore = 0;
      for (let i = 0; i < total; i++) {
        const cur = lines[i].trim();
        if (!cur) continue;
        let score = 0;
        if (cur === tokens[0]) score = 100;
        else if (cur.includes(tokens[0].slice(0, 18))) score = 50;
        else if (tokens[0].includes(cur.slice(0, 18)) && cur.length >= 10) score = 40;
        if (score > bestScore) {
          bestScore = score;
          centerLine = i + 1;
        }
      }
    }
  }

  let bodySection: string;
  if (total <= 220) {
    bodySection = `Contenuto attuale completo di ${file.path} (${total} righe):\n\`\`\`${lang}\n${file.content.replace(/\n$/, '')}\n\`\`\``;
  } else if (centerLine > 0) {
    const start = Math.max(1, centerLine - 35);
    const end = Math.min(total, centerLine + 35);
    const slice = lines.slice(start - 1, end).join('\n');
    bodySection = `Estratto esatto reale di ${file.path} (righe ${start}-${end} di ${total}):\n\`\`\`${lang}\n${slice}\n\`\`\``;
  } else {
    bodySection = `Il file ${file.path} ha ${total} righe. Ecco l'indice numerato per orientarti:\n\`\`\`text\n${buildFileSymbolOutline(file)}\n\`\`\`\nChiedi READ: ${file.path}:inizio-fine prima di riprovare.`;
  }

  const assembledRetry = [
    `[PATCHSTUDIO_BRIDGE v3 | Correzione patch fallita | Progetto: "${projectName}"]`,
    `La modifica precedente su "${file.path}" non ha trovato corrispondenza esatta.`,
    errorMessage ? `Dettaglio errore: ${errorMessage}` : '',
    ``,
    bodySection,
    ``,
    `Rinvia la modifica includendo PATCH: ${file.path} e mettendo @@FIND@@, @@WITH@@, @@END@@ ciascuno su una riga separata dentro \`\`\`text (senza numeri di riga, mantenendo gli a capo).`,
    `Se preferisci riscrivere una parte ampia di un file nuovo/modulo, usa FILE: ${file.path} (o estrai la logica in un hook dedicato con FILE: e invia una PATCH: breve).`,
    `Inizia con NOTE: breve descrizione in italiano.`,
  ]
    .filter(Boolean)
    .join('\n');
  return redactPlaintextSecrets(assembledRetry).text;
}

/**
 * Comfortable character limit per single pasted message in Gemini Web / chat AIs
 * so messages never fail with "testo troppo lungo" or get silently truncated.
 */
export const GEMINI_SAFE_MSG_CHARS = 14000;

export interface PromptChunk {
  index: number;
  total: number;
  title: string;
  content: string;
  charCount: number;
  estTokens: number;
}

/**
 * Splits a long prompt into ordered, self-contained messages safe to paste one by one
 * into Gemini Web. Prefers semantic file/section boundaries and closes/reopens fenced
 * code blocks whenever a very large block must be split across consecutive messages.
 */
export function splitPromptIntoMessages(
  fullPrompt: string,
  maxChars = GEMINI_SAFE_MSG_CHARS
): PromptChunk[] {
  const clean = fullPrompt.trim();
  if (!clean) return [];

  if (clean.length <= maxChars) {
    return [
      {
        index: 1,
        total: 1,
        title: 'Messaggio unico',
        content: clean,
        charCount: clean.length,
        estTokens: estimateTokens(clean),
      },
    ];
  }

  // Reserve room for part header/footer instructions
  const bodyBudget = Math.max(4000, maxChars - 360);

  // Split into natural lines while tracking open fenced code blocks cleanly
  const lines = clean.split('\n');
  const rawBodies: string[] = [];
  let buf: string[] = [];
  let bufLen = 0;
  let openFenceLang: string | null = null;

  const isGoodBreakLine = (line: string) =>
    line.trim() === '' ||
    /^(?:FILE_DATA:|FILE_TOO_LARGE|###\s|##\s|RICHIESTA DELL'UTENTE:|COME RISPONDERE|PROJECT_MAP)/.test(
      line.trim()
    );

  const flushBuffer = () => {
    if (buf.length === 0) return;
    let body = buf.join('\n').trimEnd();
    if (openFenceLang !== null) {
      body += '\n```';
    }
    if (body.trim()) {
      rawBodies.push(body);
    }
    buf = [];
    bufLen = 0;
    if (openFenceLang !== null) {
      const reopen = `\`\`\`${openFenceLang}`;
      buf.push(reopen);
      bufLen = reopen.length + 1;
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineCost = line.length + 1;

    // If a single line is absurdly long (e.g. minified bundle), hard-slice it safely
    if (lineCost > bodyBudget) {
      if (buf.length > 0) flushBuffer();
      for (let pos = 0; pos < line.length; pos += bodyBudget - 200) {
        const piece = line.slice(pos, pos + bodyBudget - 200);
        rawBodies.push(piece);
      }
      continue;
    }

    // Look ahead slightly to flush cleanly at a file/section boundary once above 78% full
    if (bufLen + lineCost > bodyBudget && buf.length > 0) {
      let bestBreak = -1;
      const minKeep = Math.max(1, Math.floor(buf.length * 0.55));
      for (let j = buf.length - 1; j >= minKeep; j--) {
        if (isGoodBreakLine(buf[j])) {
          bestBreak = j;
          break;
        }
      }

      if (bestBreak > 0) {
        // Compute fence state strictly up to bestBreak
        let tempFence: string | null = null;
        for (let k = 0; k < bestBreak; k++) {
          const fm = /^```([^\s`]*)/.exec(buf[k].trim());
          if (fm) tempFence = tempFence === null ? fm[1] : null;
        }
        const head = buf.slice(0, bestBreak);
        const tail = buf.slice(bestBreak);
        let headText = head.join('\n').trimEnd();
        if (tempFence !== null) headText += '\n```';
        if (headText.trim()) rawBodies.push(headText);

        buf = [];
        bufLen = 0;
        if (tempFence !== null) {
          const reopen = `\`\`\`${tempFence}`;
          buf.push(reopen);
          bufLen = reopen.length + 1;
        }
        for (const tLine of tail) {
          buf.push(tLine);
          bufLen += tLine.length + 1;
        }
        openFenceLang = tempFence;
        for (const tLine of tail) {
          const fm = /^```([^\s`]*)/.exec(tLine.trim());
          if (fm) openFenceLang = openFenceLang === null ? fm[1] : null;
        }
      } else {
        flushBuffer();
      }
    }

    buf.push(line);
    bufLen += lineCost;

    const fenceMatch = /^```([^\s`]*)/.exec(line.trim());
    if (fenceMatch) {
      openFenceLang = openFenceLang === null ? fenceMatch[1] : null;
    }
  }

  if (buf.length > 0) {
    const finalBody = buf.join('\n').trim();
    if (finalBody && finalBody !== '```') {
      rawBodies.push(finalBody);
    }
  }

  const total = rawBodies.length;
  return rawBodies.map((body, idx) => {
    const partNum = idx + 1;
    const isFinal = partNum === total;
    const content = isFinal
      ? [
          `[PATCHSTUDIO_BRIDGE — PARTE ${partNum} di ${total} (FINALE) | Ora puoi elaborare tutto e rispondere!]`,
          `Hai ricevuto tutte le ${total} parti del messaggio. Usa il contesto completo e segui le istruzioni qui sotto.`,
          ``,
          body,
        ].join('\n')
      : [
          `[PATCHSTUDIO_BRIDGE — PARTE ${partNum} di ${total} | NON rispondere ancora con codice]`,
          `Memorizza questa parte (${partNum}/${total}) e rispondi SOLO: "OK, ricevuta parte ${partNum} di ${total}". Attendi la parte ${partNum + 1}.`,
          ``,
          body,
          ``,
          `[FINE PARTE ${partNum} di ${total} — ATTENDI LA PARTE SUCCESSIVA]`,
        ].join('\n');

    return {
      index: partNum,
      total,
      title: isFinal ? `Parte ${partNum}/${total} (finale)` : `Parte ${partNum}/${total}`,
      content,
      charCount: content.length,
      estTokens: estimateTokens(content),
    };
  });
}

export function buildTxtFilename(projectName: string, prefix = 'patchstudio-gemini'): string {
  const slug =
    projectName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'progetto';
  return `${prefix}-${slug}.txt`;
}

export function buildTxtAttachmentCompanionMessage(
  aiName: string,
  filename: string,
  userRequest: string
): string {
  return [
    `Ho allegato il file di testo "${filename}" con la mappa reale del progetto, i file rilevanti e il protocollo PatchStudio.`,
    `Leggilo tutto con attenzione prima di rispondere e segui esattamente le istruzioni scritte dentro il file.`,
    userRequest.trim() ? `Richiesta principale: ${userRequest.trim()}` : '',
    `(Quando sei pronto, rispondi in modo che io possa incollare subito la tua risposta in PatchStudio — senza usare simboli <<< o >>> per ${aiName}.)`,
  ]
    .filter(Boolean)
    .join('\n');
}

