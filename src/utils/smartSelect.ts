import JSZip from 'jszip';
import { ProjectFile } from '../types';
import { sniffUploadedFile } from './fileSniffer';
import { isMhtmlFileName, parseMhtmlFile } from './mhtmlParser';
import { sanitizeFilePath } from './patchEngine';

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
    normalized.startsWith('build/') ||
    normalized.includes('/build/')
  ) {
    return true;
  }

  if (NOISE_BASENAMES.has(baseName)) return true;
  if (/^workbox-[a-z0-9_-]+\.js$/i.test(baseName)) return true;
  if (/\.(map|min\.js|min\.css|lock|lockb)$/i.test(baseName)) return true;

  if (baseName === 'sw.js' && content) {
    if (
      /workbox|precacheandroute|skipwaiting|clientsclaim|define\(\['\.\/workbox/i.test(content)
    ) {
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
    (sum, f) => sum + f.content.split(/\r?\n/).length,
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

const TEXT_EXTENSIONS = new Set([
  'html', 'htm', 'css', 'scss', 'sass', 'less',
  'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'vue', 'svelte', 'py',
  'json', 'svg', 'txt', 'md', 'xml', 'csv', 'yml', 'yaml',
  'rules', 'gitignore', 'example', 'env', 'lock', 'toml', 'ini',
  'sql', 'graphql', 'prisma', 'sh', 'bat', 'ps1',
]);

const KNOWN_TEXT_DOTFILES = new Set([
  '.gitignore',
  '.gitattributes',
  '.env',
  '.env.example',
  '.env.local',
  '.eslintrc',
  '.prettierrc',
  '.editorconfig',
  '.npmrc',
  '.nvmrc',
  '.dockerignore',
  'dockerfile',
  'makefile',
  'license',
]);

export const IMAGE_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'ico', 'bmp', 'avif',
  'dds', 'psd', 'heic', 'heif', 'tiff', 'tif', 'tga', 'svg',
]);

const BINARY_IMAGE_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'ico', 'bmp', 'avif',
  'dds', 'psd', 'heic', 'heif', 'tiff', 'tif', 'tga',
]);

export function getFileExtension(name: string): string {
  const base = name.split('/').pop() || name;
  const idx = base.lastIndexOf('.');
  if (idx <= 0) return '';
  return base.slice(idx + 1).toLowerCase();
}

function isTextFileName(name: string): boolean {
  const base = (name.split('/').pop() || name).toLowerCase();
  if (KNOWN_TEXT_DOTFILES.has(base)) return true;
  if (base.startsWith('.env')) return true;
  const ext = getFileExtension(base);
  return TEXT_EXTENSIONS.has(ext);
}

function isBinaryImageFileName(name: string): boolean {
  const ext = getFileExtension(name);
  return BINARY_IMAGE_EXTENSIONS.has(ext);
}

export function getMimeType(name: string): string {
  const ext = getFileExtension(name);
  if (ext === 'png') return 'image/png';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'gif') return 'image/gif';
  if (ext === 'svg') return 'image/svg+xml';
  if (ext === 'ico') return 'image/x-icon';
  if (ext === 'bmp') return 'image/bmp';
  if (ext === 'avif') return 'image/avif';
  if (ext === 'dds') return 'image/vnd-ms.dds';
  if (ext === 'psd') return 'image/vnd.adobe.photoshop';
  if (ext === 'heic' || ext === 'heif') return 'image/heic';
  if (ext === 'tiff' || ext === 'tif') return 'image/tiff';
  if (ext === 'tga') return 'image/x-tga';
  return 'application/octet-stream';
}

function normalizeUploadPath(raw: string): string | null {
  const prepared = raw
    .replace(/\\/g, '/')
    .replace(/\s+/g, '_')
    .replace(/[()[\]{}]/g, '');
  return sanitizeFilePath(prepared);
}

function arrayBufferToDataUrl(buffer: ArrayBuffer, mimeType: string): string {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return `data:${mimeType};base64,${btoa(binary)}`;
}

export interface UploadProgress {
  stage: 'reading' | 'extracting' | 'done';
  current: number;
  total: number;
  currentFile: string;
}

function yieldToUi(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/**
 * Imports ANY uploaded files (HTML, MHTML/MHT offline pages — even without extension!,
 * CSS, JS, TS/TSX, JSON, rules, dotfiles, SVG, all image formats including DDS, or full .zip projects)
 * cleanly into ProjectFile objects using magic-byte and content sniffing.
 */
export async function importUploadedFiles(
  fileList: FileList | File[],
  onProgress?: (progress: UploadProgress) => void
): Promise<{ imported: ProjectFile[]; skipped: string[]; summary?: string }> {
  const list = Array.from(fileList);
  const imported: ProjectFile[] = [];
  const skipped: string[] = [];
  const mhtmlSummaries: string[] = [];
  let htmlNormalizedCount = 0;
  const now = Date.now();

  if (list.length > 0) {
    onProgress?.({
      stage: 'reading',
      current: 0,
      total: list.length,
      currentFile: list[0].name,
    });
    await yieldToUi();
  }

  for (let fileIdx = 0; fileIdx < list.length; fileIdx++) {
    const file = list[fileIdx];
    const lowerName = file.name.toLowerCase();

    // Sniff real file content/magic bytes so extensionless downloads open immediately!
    let sniff: Awaited<ReturnType<typeof sniffUploadedFile>> = { kind: 'unknown' };
    try {
      sniff = await sniffUploadedFile(file);
    } catch {
      sniff = { kind: 'unknown' };
    }

    // Extract .zip projects directly into modular files (even without .zip extension!)
    if (lowerName.endsWith('.zip') || sniff.kind === 'zip') {
      try {
        onProgress?.({
          stage: 'reading',
          current: 0,
          total: 1,
          currentFile: `Apertura ${file.name}...`,
        });
        await yieldToUi();

        const zip = await JSZip.loadAsync(file);
        const rawEntries = Object.keys(zip.files).filter((key) => {
          const entry = zip.files[key];
          if (entry.dir) return false;
          if (isInternalArtifactPath(key)) {
            return false;
          }
          return true;
        });

        // Strip common top-level wrapper folder (e.g., "my-app/index.html" -> "index.html")
        const firstSegments = rawEntries.map((k) => k.split('/')[0]);
        const hasCommonRoot =
          rawEntries.length > 0 &&
          rawEntries.every((k) => k.includes('/')) &&
          new Set(firstSegments).size === 1;
        const prefixToStrip = hasCommonRoot ? firstSegments[0] + '/' : '';

        onProgress?.({
          stage: 'extracting',
          current: 0,
          total: Math.max(1, rawEntries.length),
          currentFile: rawEntries[0] || file.name,
        });
        await yieldToUi();

        for (let i = 0; i < rawEntries.length; i++) {
          const entryPath = rawEntries[i];
          const relative = prefixToStrip ? entryPath.slice(prefixToStrip.length) : entryPath;
          const clean = normalizeUploadPath(relative);

          if (i === 0 || i === rawEntries.length - 1 || i % 4 === 0) {
            onProgress?.({
              stage: 'extracting',
              current: i + 1,
              total: rawEntries.length,
              currentFile: clean || relative,
            });
          }
          if (i > 0 && i % 10 === 0) {
            await yieldToUi();
          }

          if (!clean) {
            skipped.push(entryPath);
            continue;
          }
          const zipObj = zip.files[entryPath];
          if (isTextFileName(clean)) {
            const content = await zipObj.async('string');
            const sizeBytes = new TextEncoder().encode(content).length;
            imported.push({ path: clean, content, sizeBytes, updatedAt: now });
          } else if (isBinaryImageFileName(clean)) {
            const buf = await zipObj.async('arraybuffer');
            const mimeType = getMimeType(clean);
            imported.push({
              path: clean,
              content: arrayBufferToDataUrl(buf, mimeType),
              isBinary: true,
              mimeType,
              sizeBytes: buf.byteLength,
              updatedAt: now,
            });
          } else {
            skipped.push(clean);
          }
        }
      } catch {
        skipped.push(file.name);
      }
      continue;
    }

    // Extract browser-saved offline web pages (.mhtml / .mht — even without extension!)
    if (isMhtmlFileName(file.name) || sniff.kind === 'mhtml') {
      try {
        onProgress?.({
          stage: 'reading',
          current: fileIdx + 1,
          total: list.length,
          currentFile: `Riconoscimento pagina offline ${file.name}...`,
        });
        await yieldToUi();

        const parsed = await parseMhtmlFile(file, (label) => {
          onProgress?.({
            stage: 'extracting',
            current: fileIdx + 1,
            total: list.length,
            currentFile: label,
          });
        });

        for (const f of parsed.files) {
          imported.push(f);
        }
        const partsInfo: string[] = [];
        if (parsed.frameCount > 0) {
          partsInfo.push(
            parsed.frameCount === 1
              ? '1 pagina interna estratta'
              : `${parsed.frameCount} pagine interne estratte`
          );
        }
        if (parsed.cssCount > 0) partsInfo.push(`${parsed.cssCount} stili inclusi`);
        if (parsed.imageCount > 0) partsInfo.push(`${parsed.imageCount} immagini`);
        if (parsed.fontCount > 0) partsInfo.push(`${parsed.fontCount} font`);
        mhtmlSummaries.push(
          partsInfo.length > 0
            ? `Pagina offline aperta in HTML (${partsInfo.join(', ')})`
            : 'Pagina offline aperta in HTML'
        );
      } catch {
        skipped.push(file.name);
      }
      continue;
    }

    onProgress?.({
      stage: 'extracting',
      current: fileIdx + 1,
      total: list.length,
      currentFile: file.name,
    });
    if (fileIdx > 0 && fileIdx % 8 === 0) {
      await yieldToUi();
    }

    let cleanPath = normalizeUploadPath(file.name);
    if (!cleanPath) {
      if (sniff.kind === 'html') {
        cleanPath = 'index.html';
      } else if (sniff.kind === 'image' && sniff.detectedExt) {
        cleanPath = `image_${fileIdx + 1}.${sniff.detectedExt}`;
      } else if (sniff.kind === 'svg') {
        cleanPath = `icon_${fileIdx + 1}.svg`;
      } else {
        skipped.push(file.name);
        continue;
      }
    }

    // Handle binary images (by extension, MIME, OR magic bytes even with no extension!)
    if (
      isBinaryImageFileName(cleanPath) ||
      (file.type.startsWith('image/') && !cleanPath.toLowerCase().endsWith('.svg')) ||
      sniff.kind === 'image'
    ) {
      const buf = await file.arrayBuffer();
      const mimeType =
        getMimeType(cleanPath) !== 'application/octet-stream'
          ? getMimeType(cleanPath)
          : sniff.detectedMime || file.type || 'application/octet-stream';
      if (!getFileExtension(cleanPath) && sniff.detectedExt) {
        cleanPath = `${cleanPath}.${sniff.detectedExt}`;
      }
      imported.push({
        path: cleanPath,
        content: arrayBufferToDataUrl(buf, mimeType),
        isBinary: true,
        mimeType,
        sizeBytes: buf.byteLength,
        updatedAt: now,
      });
    } else if (sniff.kind === 'svg' || lowerName.endsWith('.svg')) {
      const content = await file.text();
      if (!cleanPath.toLowerCase().endsWith('.svg')) {
        cleanPath = `${cleanPath.replace(/\.[^.]+$/, '')}.svg`;
      }
      imported.push({
        path: cleanPath,
        content,
        sizeBytes: file.size,
        updatedAt: now,
      });
    } else if (sniff.kind === 'html' || /\.(html?|xhtml|shtml)$/i.test(lowerName)) {
      const content = await file.text();
      const hasHtmlExt = /\.(html?|xhtml|shtml)$/i.test(cleanPath);
      const alreadyHasIndex = imported.some((f) => f.path.toLowerCase() === 'index.html');
      let targetPath = cleanPath;
      if (lowerName.endsWith('.htm') || lowerName.endsWith('.xhtml') || lowerName.endsWith('.shtml')) {
        targetPath = cleanPath.replace(/\.(htm|xhtml|shtml)$/i, '.html');
      } else if (!hasHtmlExt) {
        // Extensionless downloaded HTML page -> open right away as index.html!
        targetPath =
          !alreadyHasIndex && list.length === 1
            ? 'index.html'
            : `${cleanPath.replace(/\.[^.]+$/, '') || 'pagina'}.html`;
        htmlNormalizedCount++;
      }
      if (!alreadyHasIndex && list.length === 1 && targetPath !== 'index.html' && !hasHtmlExt) {
        targetPath = 'index.html';
      }
      imported.push({
        path: targetPath,
        content,
        sizeBytes: file.size,
        updatedAt: now,
      });
    } else if (isTextFileName(cleanPath) || file.type.startsWith('text/') || sniff.kind === 'text') {
      if (file.size <= 10 * 1024 * 1024) {
        const content = await file.text();
        imported.push({
          path: cleanPath,
          content,
          sizeBytes: file.size,
          updatedAt: now,
        });
      } else {
        skipped.push(file.name);
      }
    } else {
      // Unknown binary file larger than limit -> skip safely
      if (file.size <= 500 * 1024) {
        const content = await file.text();
        imported.push({ path: cleanPath, content, sizeBytes: file.size, updatedAt: now });
      } else {
        skipped.push(file.name);
      }
    }
  }

  onProgress?.({
    stage: 'done',
    current: imported.length,
    total: imported.length,
    currentFile: '',
  });

  const summary =
    mhtmlSummaries.length === 1 && list.length === 1
      ? `${mhtmlSummaries[0]}.`
      : mhtmlSummaries.length > 0
        ? `${mhtmlSummaries[0]} (+ altri file).`
        : htmlNormalizedCount > 0
          ? 'Pagina HTML riconosciuta automaticamente e aperta subito!'
          : undefined;

  return { imported, skipped, summary };
}
