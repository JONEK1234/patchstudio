import { ProjectFile } from '../types';
import { countLines } from './patchEngine';

const CSS_KEYWORDS = [
  'colore', 'colori', 'sfondo', 'background', 'tema', 'scuro', 'chiaro', 'dark', 'light',
  'font', 'carattere', 'testo', 'grande', 'piccolo', 'dimensione', 'spazio', 'margine',
  'padding', 'bordo', 'arrotonda', 'ombra', 'animazione', 'hover', 'responsive', 'telefono',
  'mobile', 'grafica', 'stile', 'style', 'css', 'design', 'layout', 'griglia', 'grid',
  'centra', 'allinea', 'bella', 'bello', 'moderno', 'moderna', 'visivo', 'alto', 'largo',
];

const HTML_KEYWORDS = [
  'titolo', 'header', 'footer', 'menu', 'barra', 'navbar', 'pagina', 'sezione', 'pulsante',
  'bottone', 'button', 'form', 'modulo', 'campo', 'input', 'ricerca', 'tabella', 'lista',
  'scheda', 'card', 'icona', 'logo', 'immagine', 'foto', 'scritta', 'testo', 'html', 'struttura',
  'home', 'hero', 'modale', 'popup', 'tab', 'link',
];

const JS_KEYWORDS = [
  'clic', 'click', 'funziona', 'funzione', 'logica', 'javascript', 'js', 'calcola', 'salva',
  'localstorage', 'punti', 'punteggio', 'score', 'livello', 'timer', 'cronometro', 'gioco',
  'game', 'errore', 'bug', 'fix', 'sistema', 'correggi', 'aggiungi', 'rimuovi', 'elimina',
  'filtro', 'filtra', 'cerca', 'ordina', 'suono', 'audio', 'tastiera', 'tasto', 'movimento',
  'fisica', 'canvas', 'disegna', 'grafico', 'notifica', 'reset', 'avvia', 'ferma', 'pausa',
  'evento', 'animazione', 'spawn', 'risorse', 'inventario', 'nemico', 'personaggio',
];

const STOPWORDS = new Set([
  'che', 'chi', 'con', 'come', 'cosa', 'cose', 'cui', 'dai', 'dal', 'dalla', 'dalle', 'degli',
  'dei', 'del', 'della', 'delle', 'dello', 'dentro', 'deve', 'devi', 'devo', 'dove', 'dopo',
  'ecco', 'era', 'fare', 'fai', 'fatto', 'fra', 'gli', 'hai', 'hanno', 'loro', 'lui', 'ma',
  'meglio', 'meno', 'metti', 'mie', 'mio', 'molto', 'negli', 'nei', 'nel', 'nella', 'nelle',
  'nello', 'non', 'nostro', 'nuovo', 'nuova', 'ogni', 'oppure', 'ora', 'per', 'pero', 'però',
  'più', 'piu', 'poi', 'prima', 'puoi', 'puo', 'può', 'quale', 'quali', 'quando', 'quasi',
  'quella', 'quelle', 'quello', 'quest', 'questa', 'queste', 'questi', 'questo', 'qui',
  'sarà', 'senza', 'siamo', 'solo', 'sono', 'sopra', 'sotto', 'sta', 'stai', 'stato',
  'subito', 'sul', 'sulla', 'sulle', 'sullo', 'suo', 'tua', 'tuo', 'tutta', 'tutte', 'tutti',
  'tutto', 'una', 'uno', 'vado', 'vai', 'vedere', 'vedi', 'voglio', 'vuoi', 'cambia', 'cambiami',
  'modifica', 'modificare', 'sistema', 'sistemare', 'aggiungi', 'togli', 'rimuovi', 'rendi',
  'make', 'change', 'update', 'add', 'remove', 'fix', 'the', 'and', 'for', 'with', 'that', 'this',
  'from', 'into', 'when', 'where', 'have', 'want', 'need', 'can', 'file', 'files', 'app',
]);

function extractTokens(text: string): string[] {
  const unique = new Set<string>();
  text
    .toLowerCase()
    .replace(/[^a-z0-9àèéìòù_\-.]/g, ' ')
    .split(/\s+/)
    .forEach((w) => {
      if (w.length >= 3 && !STOPWORDS.has(w)) {
        unique.add(w);
      }
    });
  return Array.from(unique);
}

const NOISE_BASENAMES = new Set([
  'bun.lock',
  'bun.lockb',
  'package-lock.json',
  'yarn.lock',
  'pnpm-lock.yaml',
  'composer.lock',
  'cargo.lock',
  'poetry.lock',
  'registersw.js',
]);

/**
 * Detects internal AI workspace, IDE, cache, or dependency directories that
 * should never be treated as app source files or real image assets.
 */
export function isInternalArtifactPath(path: string): boolean {
  const normalized = path.replace(/\\/g, '/').toLowerCase();
  return (
    /(^|\/)\.aistudio(\/|$)/.test(normalized) ||
    /(^|\/)\.tempmediastorage(\/|$)/.test(normalized) ||
    /(^|\/)\.system_generated(\/|$)/.test(normalized) ||
    /(^|\/)__macosx(\/|$)/.test(normalized) ||
    /(^|\/)node_modules(\/|$)/.test(normalized) ||
    /(^|\/)\.git(\/|$)/.test(normalized) ||
    /(^|\/)coverage(\/|$)/.test(normalized) ||
    /(^|\/)\.cache(\/|$)/.test(normalized) ||
    /(^|\/)\.next(\/|$)/.test(normalized) ||
    /(^|\/)\.vercel(\/|$)/.test(normalized)
  );
}

/**
 * Flags generated/lock/vendored/internal-artifact files that bloat AI context windows without adding app logic.
 */
export function isNoiseFilePath(path: string, content?: string): boolean {
  const normalized = path.replace(/\\/g, '/').toLowerCase();
  const baseName = normalized.split('/').pop() || normalized;

  if (
    isInternalArtifactPath(normalized) ||
    normalized.startsWith('dist/') ||
    normalized.includes('/dist/') ||
    normalized.startsWith('dist-single/') ||
    normalized.includes('/dist-single/') ||
    normalized.startsWith('build/') ||
    normalized.includes('/build/')
  ) {
    return true;
  }

  if (NOISE_BASENAMES.has(baseName)) return true;
  if (/^workbox-[a-z0-9_-]+\.js$/i.test(baseName)) return true;
  if (/\.(map|min\.js|min\.css|lock|lockb)$/i.test(baseName)) return true;

  if (baseName === 'sw.js' && content) {
    const isGeneratedWorkbox =
      /\bworkbox\.[a-z]|\bprecacheandroute\s*\(|\bclientsclaim\s*\(|define\(\['\.\/workbox|importscripts\([^)]*workbox|__wb_manifest/i.test(
        content
      );
    const isMinifiedHuge =
      content.length > 4000 && content.length / Math.max(1, countLines(content)) > 260;
    if (isGeneratedWorkbox || isMinifiedHuge) {
      return true;
    }
  }

  return false;
}

/**
 * Automatically picks ONLY the most relevant project files for the user's request
 * using fast local search (filename, intent keywords, and exact code content hits)
 * so Gemini immediately knows where to look without manual checkbox selection.
 */
export function autoSelectRelevantFiles(
  requestText: string,
  files: ProjectFile[]
): string[] {
  const reqLower = requestText.toLowerCase();
  const textFiles = files.filter((f) => {
    if (f.isBinary) return false;
    const baseName = f.path.toLowerCase().split('/').pop() || f.path.toLowerCase();
    if (isNoiseFilePath(f.path, f.content) && !reqLower.includes(baseName)) {
      return false;
    }
    return true;
  });
  if (textFiles.length === 0) return [];

  // For small projects (<= 3 files or <= 380 total lines), include everything for 100% accuracy
  const totalLines = textFiles.reduce(
    (sum, f) => sum + countLines(f.content),
    0
  );
  if (textFiles.length <= 3 || totalLines <= 380) {
    return textFiles.map((f) => f.path);
  }

  const tokens = extractTokens(reqLower);

  // Extract quoted text like "Taglia albero" or 'Salva' for exact UI label matching
  const quotedPhrases = Array.from(
    reqLower.matchAll(/["'«“]([^"'»”]{3,40})["'»”]/g)
  ).map((m) => m[1].trim());

  const scored = textFiles.map((file) => {
    const pathLower = file.path.toLowerCase();
    const contentLower = file.content.toLowerCase();
    let score = 0;

    // 1. Direct filename mention
    const baseName = pathLower.split('/').pop() || pathLower;
    const stem = baseName.replace(/\.[^.]+$/, '');
    if (reqLower.includes(pathLower) || reqLower.includes(baseName)) score += 40;
    else if (stem.length >= 3 && reqLower.includes(stem)) score += 18;

    // 2. Quoted exact phrase match inside file content (finds exact button/title/text)
    quotedPhrases.forEach((phrase) => {
      if (contentLower.includes(phrase)) score += 28;
    });

    // 3. Intent keyword scoring by file extension
    if (/\.(css|scss|sass|less)$/.test(pathLower)) {
      CSS_KEYWORDS.forEach((kw) => {
        if (reqLower.includes(kw)) score += 4;
      });
    }
    if (/\.(html|htm)$/.test(pathLower)) {
      HTML_KEYWORDS.forEach((kw) => {
        if (reqLower.includes(kw)) score += 3;
      });
      if (pathLower === 'index.html') score += 2;
    }
    if (/\.(js|mjs|cjs|ts|tsx|jsx|vue|svelte)$/.test(pathLower)) {
      JS_KEYWORDS.forEach((kw) => {
        if (reqLower.includes(kw)) score += 4;
      });
    }
    if (/\.(rules|sql|prisma|graphql)$/.test(pathLower) || /firebase|firestore/.test(pathLower)) {
      if (/database|db|regole|rules|sicurezza|permess|auth|login|utente|firebase|firestore|salva|cloud/.test(reqLower)) {
        score += 12;
      }
    }

    // 4. Meaningful content hit matching (finds IDs, classes, functions, labels referenced by user)
    tokens.forEach((tok) => {
      if (contentLower.includes(tok)) {
        const isCodeLike = /[_.-]/.test(tok) || tok.length >= 7;
        score += isCodeLike ? 9 : 6;
      }
    });

    return { path: file.path, score };
  });

  scored.sort((a, b) => b.score - a.score);
  const matched = scored.filter((s) => s.score >= 6).slice(0, 5).map((s) => s.path);

  if (matched.length > 0) {
    if (!matched.includes('index.html') && textFiles.some((f) => f.path === 'index.html')) {
      if (matched.length < 5) matched.push('index.html');
    }
    return matched;
  }

  return textFiles.slice(0, 3).map((f) => f.path);
}

export {
  IMAGE_EXTENSIONS,
  getFileExtension,
  getMimeType,
  importUploadedFiles,
  type UploadProgress,
} from './fileUpload';
