import JSZip from 'jszip';
import { ProjectFile } from '../types';
import { sniffUploadedFile } from './fileSniffer';
import { isMhtmlFileName, parseMhtmlFile } from './mhtmlParser';
import { sanitizeFilePath } from './patchEngine';
import { isInternalArtifactPath, isNoiseFilePath } from './smartSelect';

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

const SHARED_ENCODER = new TextEncoder();
const MAX_ZIP_ENTRIES = 600;
const MAX_SINGLE_FILE_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_IMPORT_BYTES = 35 * 1024 * 1024;

function arrayBufferToDataUrl(buffer: ArrayBuffer, mimeType: string): string {
  const bytes = new Uint8Array(buffer);
  const chunks: string[] = [];
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + chunk)));
  }
  return `data:${mimeType};base64,${btoa(chunks.join(''))}`;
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
  let totalImportedBytes = 0;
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

        const limitedEntries = rawEntries.slice(0, MAX_ZIP_ENTRIES);
        if (rawEntries.length > MAX_ZIP_ENTRIES) {
          for (const extra of rawEntries.slice(MAX_ZIP_ENTRIES)) {
            skipped.push(`${extra} (limite ${MAX_ZIP_ENTRIES} file)`);
          }
        }

        onProgress?.({
          stage: 'extracting',
          current: 0,
          total: Math.max(1, limitedEntries.length),
          currentFile: limitedEntries[0] || file.name,
        });
        await yieldToUi();

        for (let i = 0; i < limitedEntries.length; i++) {
          const entryPath = limitedEntries[i];
          const relative = prefixToStrip ? entryPath.slice(prefixToStrip.length) : entryPath;
          const clean = normalizeUploadPath(relative);

          if (i === 0 || i === limitedEntries.length - 1 || i % 4 === 0) {
            onProgress?.({
              stage: 'extracting',
              current: i + 1,
              total: limitedEntries.length,
              currentFile: clean || relative,
            });
          }
          if (i > 0 && i % 5 === 0) {
            await yieldToUi();
          }

          if (!clean) {
            skipped.push(entryPath);
            continue;
          }
          if (totalImportedBytes >= MAX_TOTAL_IMPORT_BYTES) {
            skipped.push(`${clean} (limite memoria 35 MB)`);
            continue;
          }
          const zipObj = zip.files[entryPath];
          if (isTextFileName(clean)) {
            const content = await zipObj.async('string');
            const sizeBytes = SHARED_ENCODER.encode(content).length;
            if (sizeBytes > MAX_SINGLE_FILE_BYTES || totalImportedBytes + sizeBytes > MAX_TOTAL_IMPORT_BYTES) {
              skipped.push(`${clean} (troppo grande)`);
              continue;
            }
            totalImportedBytes += sizeBytes;
            imported.push({ path: clean, content, sizeBytes, updatedAt: now });
          } else if (isBinaryImageFileName(clean)) {
            const buf = await zipObj.async('arraybuffer');
            if (buf.byteLength > MAX_SINGLE_FILE_BYTES || totalImportedBytes + buf.byteLength > MAX_TOTAL_IMPORT_BYTES) {
              skipped.push(`${clean} (troppo grande)`);
              continue;
            }
            totalImportedBytes += buf.byteLength;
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
      if (file.size > MAX_SINGLE_FILE_BYTES || totalImportedBytes + file.size > MAX_TOTAL_IMPORT_BYTES) {
        skipped.push(`${file.name} (troppo grande)`);
        continue;
      }
      const buf = await file.arrayBuffer();
      totalImportedBytes += buf.byteLength;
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
