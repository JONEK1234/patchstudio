import { ParsedPatchResult, ProjectFile, PromptMode } from '../types';
import { countLines, estimateTokens, parsePatchResponse, sanitizeFilePath } from './patchEngine';
import { isInternalArtifactPath, getFileExtension, isNoiseFilePath } from './smartSelect';

export type ProjectStackMode = 'auto' | 'vanilla' | 'react-vite' | 'react-pwa-cloud';

export type GeminiToolRequest =
  | { type: 'read'; path: string; startLine?: number; endLine?: number }
  | { type: 'outline'; path: string }
  | { type: 'deps'; path: string }
  | { type: 'search'; query: string }
  | { type: 'map' };

const MAX_FULL_READ_LINES = 450;
const MAX_SLICE_LINES = 400;

export interface ParsedProtocolMessage {
  note?: string;
  toolRequests: GeminiToolRequest[];
  patchResult: ParsedPatchResult;
  hasProtocolTags: boolean;
}

export interface ExecutedToolResult {
  replyPrompt: string;
  humanSummary: string;
  items: Array<{
    label: string;
    detail: string;
    found: boolean;
  }>;
}

export type AiBridgeProvider = 'gemini' | 'aistudio' | 'chatgpt' | 'claude';

export const AI_PROVIDERS: Record<
  AiBridgeProvider,
  { name: string; url: string }
> = {
  gemini: { name: 'Gemini', url: 'https://gemini.google.com/app' },
  aistudio: { name: 'AI Studio', url: 'https://aistudio.google.com/prompts/new_chat' },
  chatgpt: { name: 'ChatGPT', url: 'https://chatgpt.com/' },
  claude: { name: 'Claude', url: 'https://claude.ai/new' },
};

export function detectProjectStack(files: ProjectFile[]): 'vanilla' | 'react-vite' | 'react-pwa-cloud' {
  const hasReact = files.some((f) => /\.(tsx|jsx)$/i.test(f.path));
  const hasVite = files.some((f) => /(^|\/)vite\.config\.(ts|js|mjs)$/i.test(f.path));
  const hasPkgReact = files.some(
    (f) => f.path.toLowerCase().endsWith('package.json') && !f.isBinary && /"react"\s*:/.test(f.content)
  );
  if (!hasReact && !hasVite && !hasPkgReact) {
    return 'vanilla';
  }
  const hasCloudOrPwa = files.some((f) => {
    const lower = f.path.toLowerCase();
    return (
      lower.endsWith('.rules') ||
      lower.includes('firebase-blueprint') ||
      lower.includes('firebase-applet-config') ||
      lower.endsWith('sw.js') ||
      lower.endsWith('manifest.json')
    );
  });
  return hasCloudOrPwa ? 'react-pwa-cloud' : 'react-vite';
}

function getLangForFile(path: string): string {
  const lower = path.toLowerCase();
  const base = lower.split('/').pop() || lower;
  const ext = getFileExtension(path);
  if (ext === 'html' || ext === 'htm') return 'html';
  if (ext === 'css' || ext === 'scss' || ext === 'sass' || ext === 'less') return 'css';
  if (ext === 'js' || ext === 'mjs' || ext === 'cjs') return 'javascript';
  if (ext === 'ts') return 'typescript';
  if (ext === 'tsx') return 'tsx';
  if (ext === 'jsx') return 'jsx';
  if (ext === 'json') return 'json';
  if (ext === 'svg') return 'svg';
  if (ext === 'md') return 'markdown';
  if (ext === 'sql') return 'sql';
  if (ext === 'yml' || ext === 'yaml') return 'yaml';
  if (ext === 'rules') return 'text';
  if (ext === 'sh') return 'bash';
  if (base.startsWith('.env') || base === '.gitignore') return 'text';
  return '';
}

function uniqueSample(items: string[], max = 10): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const clean = item.trim().replace(/\s+/g, ' ');
    if (!clean || clean.length > 44 || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= max) break;
  }
  return out;
}

function extractFileOutline(file: ProjectFile): string {
  if (file.isBinary) {
    const ext = getFileExtension(file.path).toUpperCase() || 'BIN';
    return `immagine ${ext}`;
  }
  const text = file.content;
  const lower = file.path.toLowerCase();
  const hints: string[] = [];

  if (lower.endsWith('.html') || lower.endsWith('.htm')) {
    const title = /<title[^>]*>([^<]{1,60})<\/title>/i.exec(text)?.[1];
    if (title) hints.push(`titolo="${title.trim()}"`);

    const ids = uniqueSample(
      Array.from(text.matchAll(/\bid=["']([a-zA-Z0-9_-]{2,32})["']/g)).map((m) => `#${m[1]}`),
      10
    );
    if (ids.length > 0) hints.push(`id: ${ids.join(', ')}`);

    const btns = uniqueSample(
      Array.from(text.matchAll(/<button[^>]*>([^<]{2,30})<\/button>/gi)).map((m) => m[1]),
      6
    );
    if (btns.length > 0) hints.push(`bottoni: ${btns.map((b) => `"${b}"`).join(', ')}`);
  } else if (/\.(css|scss|sass|less)$/.test(lower)) {
    const vars = uniqueSample(
      Array.from(text.matchAll(/(--[a-zA-Z0-9_-]{2,28})\s*:/g)).map((m) => m[1]),
      8
    );
    if (vars.length > 0) hints.push(`var: ${vars.join(', ')}`);

    const selectors = uniqueSample(
      Array.from(text.matchAll(/(?:^|\n)\s*([.#][a-zA-Z0-9_-]{2,30})\s*[{,]/g)).map((m) => m[1]),
      10
    );
    if (selectors.length > 0) hints.push(`selettori: ${selectors.join(', ')}`);
  } else if (/\.(js|mjs|cjs|ts|tsx|jsx|vue|svelte)$/.test(lower)) {
    const components = uniqueSample(
      [
        ...Array.from(text.matchAll(/export\s+(?:default\s+)?function\s+([A-Z][a-zA-Z0-9_]{1,32})/g)).map((m) => m[1]),
        ...Array.from(text.matchAll(/(?:export\s+)?const\s+([A-Z][a-zA-Z0-9_]{1,32})\s*[:=]\s*(?:React\.)?(?:memo\(|forwardRef\(|\([^)]*\)\s*(?::\s*[^=]+)?=>)/g)).map((m) => m[1]),
      ],
      8
    );
    if (components.length > 0) hints.push(`componenti: ${components.join(', ')}`);

    const fns = uniqueSample(
      [
        ...Array.from(text.matchAll(/(?:export\s+)?(?:async\s+)?function\s+([a-z][a-zA-Z0-9_$]{1,32})/g)).map((m) => m[1]),
        ...Array.from(text.matchAll(/(?:export\s+)?class\s+([a-zA-Z0-9_$]{2,32})/g)).map((m) => `class ${m[1]}`),
        ...Array.from(text.matchAll(/(?:export\s+)?const\s+([a-z][a-zA-Z0-9_$]{1,32})\s*=\s*(?:async\s*)?(?:\([^)]*\)|[a-zA-Z0-9_$]+)\s*=>/g)).map((m) => m[1]),
      ],
      10
    );
    if (fns.length > 0) hints.push(`funzioni: ${fns.join(', ')}`);

    const hooks = uniqueSample(
      Array.from(text.matchAll(/\b(use(?:State|Effect|Memo|Callback|Ref|Reducer|Context|Id|[A-Z][a-zA-Z0-9_]+))\s*\(/g)).map((m) => m[1]),
      6
    );
    if (hooks.length > 0) hints.push(`hooks: ${hooks.join(', ')}`);

    const storageKeys = uniqueSample(
      Array.from(text.matchAll(/localStorage\.(?:get|set)Item\(\s*['"`]([^'"`]{2,40})['"`]/g)).map((m) => m[1]),
      5
    );
    if (storageKeys.length > 0) hints.push(`storage: ${storageKeys.join(', ')}`);

    const domIds = uniqueSample(
      Array.from(text.matchAll(/getElementById\(\s*['"]([a-zA-Z0-9_-]{2,32})['"]\s*\)/g)).map((m) => `#${m[1]}`),
      8
    );
    if (domIds.length > 0) hints.push(`usa: ${domIds.join(', ')}`);

    const routes = uniqueSample(
      Array.from(text.matchAll(/\b(?:app|router)\.(?:get|post|put|patch|delete)\(\s*['"]([^'"]{1,38})['"]/g)).map((m) => m[1]),
      6
    );
    if (routes.length > 0) hints.push(`route: ${routes.join(', ')}`);

    const types = uniqueSample(
      Array.from(text.matchAll(/export\s+(?:interface|type|enum)\s+([A-Z][a-zA-Z0-9_]{1,32})/g)).map((m) => m[1]),
      6
    );
    if (types.length > 0) hints.push(`tipi: ${types.join(', ')}`);
  } else if (lower.endsWith('.rules')) {
    const matches = uniqueSample(
      Array.from(text.matchAll(/match\s+(\/[^\s{]+)/g)).map((m) => m[1]),
      10
    );
    if (matches.length > 0) hints.push(`regole: ${matches.join(', ')}`);
  } else if (lower.endsWith('.json')) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        if (lower.includes('blueprint') && parsed.entities && typeof parsed.entities === 'object') {
          hints.push(`entità: ${Object.keys(parsed.entities).slice(0, 10).join(', ')}`);
        } else if (lower.endsWith('package.json') && parsed.dependencies) {
          hints.push(`dipendenze: ${Object.keys(parsed.dependencies).slice(0, 8).join(', ')}`);
        } else {
          const keys = Object.keys(parsed).slice(0, 10);
          if (keys.length > 0) hints.push(`chiavi: ${keys.join(', ')}`);
        }
      }
    } catch {
      // Ignore invalid JSON
    }
  }

  return hints.join(' | ');
}

/**
 * Generates a compact structural map of the entire project so Gemini can inspect
 * large apps without receiving every single line of code up front.
 */
export function buildProjectIndex(files: ProjectFile[]): string {
  if (files.length === 0) return '(Progetto vuoto — nessun file presente.)';

  const activeFiles: ProjectFile[] = [];
  const noiseFiles: ProjectFile[] = [];
  const pastedDumpFiles: ProjectFile[] = [];

  for (const file of files) {
    const normalized = file.path.replace(/\\/g, '/').toLowerCase();
    if (isInternalArtifactPath(file.path) || (!file.isBinary && isNoiseFilePath(file.path, file.content))) {
      noiseFiles.push(file);
    } else if (!file.isBinary && /(^|\/)assets\/aistudio\/.+\.txt$/.test(normalized)) {
      pastedDumpFiles.push(file);
    } else {
      activeFiles.push(file);
    }
  }

  // On large apps (>35 real files), keep each map line crisp so Gemini never truncates the prompt
  const isLargeProject = activeFiles.length > 35;
  const activeImages = activeFiles.filter((f) => f.isBinary);
  const activeTexts = activeFiles.filter((f) => !f.isBinary);

  const lines = activeTexts.map((file) => {
    const lineCount = countLines(file.content);
    if (isLargeProject) {
      const quickComp = uniqueSample(
        [
          ...Array.from(file.content.matchAll(/export\s+(?:default\s+)?function\s+([A-Z][a-zA-Z0-9_]{1,32})/g)).map((m) => m[1]),
          ...Array.from(file.content.matchAll(/(?:export\s+)?(?:async\s+)?function\s+([a-z][a-zA-Z0-9_$]{1,32})/g)).map((m) => m[1]),
        ],
        3
      );
      return quickComp.length > 0
        ? `- ${file.path} (${lineCount}r) [${quickComp.join(', ')}]`
        : `- ${file.path} (${lineCount}r)`;
    }
    const outline = extractFileOutline(file);
    return outline
      ? `- ${file.path} (${lineCount} righe) -> ${outline}`
      : `- ${file.path} (${lineCount} righe)`;
  });

  if (activeImages.length <= 12) {
    for (const img of activeImages) {
      const ext = getFileExtension(img.path).toUpperCase() || 'BIN';
      lines.push(`- ${img.path} [img ${ext}]`);
    }
  } else {
    const sampleImgs = activeImages.slice(0, 6).map((f) => f.path).join(', ');
    lines.push(
      `- [${activeImages.length} immagini del progetto: ${sampleImgs} +${activeImages.length - 6}]`
    );
  }

  if (pastedDumpFiles.length > 0) {
    lines.push(
      `- [Esclusi ${pastedDumpFiles.length} allegati .txt non riferiti — leggibili con READ se necessario]`
    );
  }

  if (noiseFiles.length > 0) {
    const sample = noiseFiles.slice(0, 4).map((f) => f.path).join(', ');
    const extra = noiseFiles.length > 4 ? ` +${noiseFiles.length - 4}` : '';
    lines.push(
      `- [Esclusi ${noiseFiles.length} file generati/lock: ${sample}${extra}]`
    );
  }

  return lines.join('\n');
}

/**
 * Generates a numbered table of contents (symbols, types, components, hooks, sections)
 * for large source files so Gemini can jump straight to exact line ranges via READ: file:start-end.
 */
export function buildFileSymbolOutline(file: ProjectFile, maxEntries = 85): string {
  if (file.isBinary) return '(file binario)';
  const lines = file.content.split(/\r?\n/);
  const entries: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const t = raw.trim();
    if (!t) continue;
    const lineNo = i + 1;

    const isImportant =
      /^(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s+[a-zA-Z0-9_$]+/.test(t) ||
      /^(?:export\s+)?class\s+[a-zA-Z0-9_$]+/.test(t) ||
      /^(?:export\s+)?(?:interface|type|enum)\s+[a-zA-Z0-9_$]+/.test(t) ||
      /^(?:export\s+)?const\s+[A-Z][a-zA-Z0-9_]*\s*[:=]\s*(?:React\.)?(?:memo\(|forwardRef\(|\([^)]*\)\s*(?::\s*[^=]+)?=>)/.test(t) ||
      /^(?:export\s+)?const\s+(?:handle[A-Z]|use[A-Z])[a-zA-Z0-9_]*\s*=/.test(t) ||
      /^(?:match\s+\/[^\s{]+|allow\s+)/.test(t) ||
      /^(?:app|router)\.(?:get|post|put|patch|delete)\(\s*['"]/.test(t) ||
      /^return\s*\(\s*$/.test(t) ||
      /^\/\/\s*={3,}|^\/\*\s*={3,}|^\{\/\*\s*[^*]{3,45}\s*\*\/\}/.test(t) ||
      /^<(?:section|header|main|footer|nav|dialog|form)\b[^>]*(?:id|aria-label)=/i.test(t);

    if (isImportant) {
      const compact = t.length > 88 ? `${t.slice(0, 85)}...` : t;
      entries.push(`${lineNo}| ${compact}`);
      if (entries.length >= maxEntries) {
        entries.push(`... (altre sezioni presenti; usa SEARCH: per trovare simboli specifici)`);
        break;
      }
    }
  }

  if (entries.length === 0) {
    return `(Nessun simbolo principale rilevato su ${lines.length} righe. Usa READ: ${file.path}:1-200 o SEARCH:.)`;
  }
  return entries.join('\n');
}

function stripOuterFences(text: string): string {
  const lines = text.split(/\r?\n/);
  if (
    lines.length >= 2 &&
    /^```[\w-]*\s*$/.test(lines[0]) &&
    /^```\s*$/.test(lines[lines.length - 1])
  ) {
    return lines.slice(1, -1).join('\n');
  }
  return text;
}

function normalizeGeminiCopy(raw: string): string {
  const unquoted = raw
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.replace(/^(?:>\s*)+/, (match) => {
      // Preserve legacy >>>REPLACE / >>>END handling in patchEngine
      const after = line.slice(match.length);
      if (/^(?:REPLACE|END)\b/i.test(after) && (match.match(/>/g)?.length ?? 0) >= 3) {
        return '>>>';
      }
      return '';
    }))
    .join('\n');

  // Recover uppercase protocol directives glued onto the end of a line by mobile/web copy
  // (e.g. "...Gemini!READ: src/utils/githubSync.ts:1-263" or "@@END@@READ: ...")
  return unquoted.replace(
    /([^\n\sA-Za-z0-9_])((?:READ|OUTLINE|DEPS|SEARCH|MAP|PATCH|FILE|CREATE|OVERWRITE|DELETE|NOTE):\s*)/g,
    '$1\n$2'
  );
}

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

function findMatchingFile(path: string, files: ProjectFile[]): ProjectFile | undefined {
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
        `[PATCHSTUDIO_BRIDGE v2 | Modalità: CREA APP ${includeCloudPwa ? 'REACT + PWA + CLOUD' : 'REACT + VITE'} | Progetto: "${projectName}"]`,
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
      `[PATCHSTUDIO_BRIDGE v2 | Modalità: CREA APP | Progetto: "${projectName}"]`,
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

  return [
    `[PATCHSTUDIO_BRIDGE v2 | Modalità: PONTE AUTOMATICO | Stack: ${stackLabel} | Progetto: "${projectName}"]`,
    `Stai parlando direttamente con PatchStudio, che gestisce i file reali dell'utente al posto suo.`,
    `L'utente non sa programmare: fa solo da ponte incollando le tue risposte.`,
    ``,
    `PROJECT_MAP (mappa completa dell'app):`,
    projectMap,
    ``,
    codeBlockSection,
    ``,
    `COME RISPONDERE (scegli UNA SOLA opzione A oppure B, NON usare MAI simboli <<< o >>>):`,
    `A) Se devi leggere altri file, capire chi usa un modulo o esplorare file grandi (>450 righe), rispondi SOLO con questi comandi (senza @@FIND@@ o codice segnaposto):`,
    `OUTLINE: percorso/file_grande.tsx`,
    `DEPS: percorso/file.tsx`,
    `READ: nomefile.ts`,
    `READ: src/App.tsx:450-650`,
    `SEARCH: funzione1|funzione2`,
    `(PatchStudio eseguirà la ricerca sui file reali e ti risponderà subito con i dati!)`,
    ``,
    `B) Solo se hai già letto il codice reale necessario, scrivi:`,
    `NOTE: una frase chiara in italiano su cosa hai cambiato`,
    `PATCH: percorso/nomefile`,
    `\`\`\`text`,
    `@@FIND@@`,
    `righe esatte attuali (senza numeri di riga, con normali a capo)`,
    `@@WITH@@`,
    `nuove righe (con normali a capo)`,
    `@@END@@`,
    `\`\`\``,
    `(Obbligatorio: includi sempre PATCH: percorso/nomefile, metti @@FIND@@, @@WITH@@, @@END@@ ciascuno su una riga separata dentro il blocco e MANTIENI gli a capo del codice. NON scrivere mai commenti segnaposto tipo "// sostituisci con...".)`,
    `(Oppure per file nuovi, dotfiles come .env.example/.gitignore o riscritture ampie usa FILE: percorso/nomefile seguito da un blocco di codice con tripli backtick.)`,
    `Se un file è molto lungo e aggiungi nuove funzioni/UI, preferisci estrarle in un nuovo modulo in src/components/ o src/utils/.`,
    `Per eliminare un file usa DELETE: percorso/nomefile`,
    errorBlock,
    `RICHIESTA DELL'UTENTE:`,
    userRequest.trim(),
  ]
    .filter(Boolean)
    .join('\n');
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
      `[PATCHSTUDIO_BRIDGE v2 | Correzione patch | Progetto: "${projectName}"]`,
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

  return [
    `[PATCHSTUDIO_BRIDGE v2 | Correzione patch fallita | Progetto: "${projectName}"]`,
    `La modifica precedente su "${file.path}" non ha trovato corrispondenza esatta.`,
    errorMessage ? `Dettaglio errore: ${errorMessage}` : '',
    ``,
    bodySection,
    ``,
    `Rinvia la modifica includendo PATCH: ${file.path} e mettendo @@FIND@@, @@WITH@@, @@END@@ ciascuno su una riga separata dentro \`\`\`text (senza numeri di riga).`,
    `Se preferisci riscrivere una parte ampia di un file nuovo/modulo, usa FILE: ${file.path} (o un nuovo file).`,
    `Inizia con NOTE: breve descrizione in italiano.`,
  ]
    .filter(Boolean)
    .join('\n');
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

