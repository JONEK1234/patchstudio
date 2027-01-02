import { ParsedPatchResult, ProjectFile, PromptMode } from '../types';
import { scanCf2Payloads } from './cf2Decoder';
import { countLines, estimateTokens, parsePatchResponse, sanitizeFilePath } from './patchEngine';
import { isInternalArtifactPath, getFileExtension, isNoiseFilePath } from './smartSelect';

export type ProjectStackMode = 'auto' | 'vanilla' | 'react-vite' | 'react-pwa-cloud';

export type GeminiToolRequest =
  | { type: 'read'; path: string; startLine?: number; endLine?: number }
  | { type: 'outline'; path: string }
  | { type: 'deps'; path: string }
  | { type: 'search'; query: string }
  | { type: 'cf2_check'; path?: string }
  | { type: 'cf2_verify'; payload: string }
  | { type: 'map' };

export const MAX_FULL_READ_LINES = 450;
export const MAX_SLICE_LINES = 400;

export interface ParsedProtocolMessage {
  note?: string;
  nextStep?: string;
  askUser?: string;
  cf2Count?: number;
  toolRequests: GeminiToolRequest[];
  patchResult: ParsedPatchResult;
  hasProtocolTags: boolean;
}

export interface ExecutedToolResult {
  replyPrompt: string;
  humanSummary: string;
  redactedSecretsCount?: number;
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

export function getLangForFile(path: string): string {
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

export function uniqueSample(items: string[], max = 10): string[] {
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

  if (text.includes('CF2~')) {
    const cf2Hits = scanCf2Payloads(text);
    if (cf2Hits.length > 0) {
      hints.push(`CF2~: ${cf2Hits.length} cifrat${cf2Hits.length === 1 ? 'a' : 'e'}`);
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
    const cf2Tag = file.content.includes('CF2~')
      ? (() => {
          const hits = scanCf2Payloads(file.content);
          return hits.length > 0 ? ` [CF2~:${hits.length}]` : '';
        })()
      : '';
    if (isLargeProject) {
      const quickComp = uniqueSample(
        [
          ...Array.from(file.content.matchAll(/export\s+(?:default\s+)?function\s+([A-Z][a-zA-Z0-9_]{1,32})/g)).map((m) => m[1]),
          ...Array.from(file.content.matchAll(/(?:export\s+)?(?:async\s+)?function\s+([a-z][a-zA-Z0-9_$]{1,32})/g)).map((m) => m[1]),
        ],
        3
      );
      return quickComp.length > 0
        ? `- ${file.path} (${lineCount}r) [${quickComp.join(', ')}]${cf2Tag}`
        : `- ${file.path} (${lineCount}r)${cf2Tag}`;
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

    const isCf2Line = /CF2~[0-9A-Fa-f]+~[0-9A-Fa-f]+::/.test(t);
    const isImportant =
      isCf2Line ||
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
      const sanitized = isCf2Line
        ? t.replace(/CF2~[0-9A-Fa-f]{1,8}~[0-9A-Fa-f]{1,4}::[0-9x|~\\/]+/g, '[CF2~_CIFRATO]')
        : t;
      const compact = sanitized.length > 88 ? `${sanitized.slice(0, 85)}...` : sanitized;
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


export function stripOuterFences(text: string): string {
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

export function normalizeGeminiCopy(raw: string): string {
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
    /([^\n\sA-Za-z0-9_])((?:READ|OUTLINE|DEPS|SEARCH|MAP|CF2_CHECK|CF2_VERIFY|PATCH|FILE|CREATE|OVERWRITE|DELETE|NOTE|NEXT|ASK):\s*)/g,
    '$1\n$2'
  );
}

