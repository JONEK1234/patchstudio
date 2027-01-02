import { ProjectFile } from '../types';
import { sanitizeFilePath } from './patchEngine';
import {
  VisualEditResult,
  VisualImageEditPayload,
  isEditableTextFile,
} from './visualEditTextHelpers';

function normalizeAssetRef(raw: string): string {
  return raw
    .trim()
    .split('?')[0]
    .split('#')[0]
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '');
}

function mimeToExt(mimeType: string, fileName?: string): string {
  const nameExt = fileName?.split('.').pop()?.toLowerCase();
  if (nameExt && /^(png|jpg|jpeg|webp|gif|svg|ico|bmp|avif)$/.test(nameExt)) {
    return nameExt === 'jpeg' ? 'jpg' : nameExt;
  }
  const clean = mimeType.toLowerCase().split(';')[0].trim();
  if (clean === 'image/png') return 'png';
  if (clean === 'image/jpeg' || clean === 'image/jpg') return 'jpg';
  if (clean === 'image/webp') return 'webp';
  if (clean === 'image/gif') return 'gif';
  if (clean === 'image/svg+xml') return 'svg';
  if (clean === 'image/x-icon' || clean === 'image/vnd.microsoft.icon') return 'ico';
  if (clean === 'image/bmp') return 'bmp';
  if (clean === 'image/avif') return 'avif';
  return 'png';
}

function findMatchingAssetIndex(files: ProjectFile[], refCandidates: string[]): number {
  for (const rawRef of refCandidates) {
    if (!rawRef || /^(https?:|data:|blob:|\/\/)/i.test(rawRef.trim())) continue;
    const norm = normalizeAssetRef(rawRef);
    if (!norm) continue;

    let decoded = norm;
    try {
      decoded = decodeURIComponent(norm);
    } catch {
      // ignore
    }

    const candidates = new Set<string>([
      norm.toLowerCase(),
      `public/${norm.toLowerCase()}`,
      decoded.toLowerCase(),
      `public/${decoded.toLowerCase()}`,
    ]);

    const exactIdx = files.findIndex((f) => {
      const fp = normalizeAssetRef(f.path).toLowerCase();
      return candidates.has(fp);
    });
    if (exactIdx !== -1) return exactIdx;

    // Fallback: unique basename match among image assets
    const base = decoded.split('/').pop()?.toLowerCase() || '';
    if (base && /\.(png|jpe?g|webp|gif|svg|ico|bmp|avif)$/i.test(base)) {
      const matches = files
        .map((f, idx) => ({ f, idx }))
        .filter(({ f }) => {
          const fb = f.path.split('/').pop()?.toLowerCase() || '';
          return fb === base && (f.isBinary || f.path.toLowerCase().endsWith('.svg'));
        });
      if (matches.length === 1) return matches[0].idx;
    }
  }
  return -1;
}

function makeUniqueAssetPath(files: ProjectFile[], fileName: string, mimeType: string): string {
  const existing = new Set(files.map((f) => f.path.toLowerCase()));
  const ext = mimeToExt(mimeType, fileName);
  const rawStem = fileName
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24) || 'img';
  const shortId = Math.random().toString(36).slice(2, 6);
  let candidate = sanitizeFilePath(`assets/img_${rawStem}_${shortId}.${ext}`) || `assets/img_${Date.now()}.${ext}`;
  let counter = 2;
  while (existing.has(candidate.toLowerCase())) {
    candidate = `assets/img_${rawStem}_${shortId}_${counter}.${ext}`;
    counter++;
  }
  return candidate;
}

function replaceAllSafe(haystack: string, needle: string, replacement: string): { text: string; count: number } {
  if (!needle) return { text: haystack, count: 0 };
  const parts = haystack.split(needle);
  if (parts.length <= 1) return { text: haystack, count: 0 };
  return { text: parts.join(replacement), count: parts.length - 1 };
}

/**
 * Replaces a clicked image (or CSS background-image) in the real project files:
 * - Overwrites the existing local asset file when found (cleanest for MHTML/ZIP/static/React assets).
 * - Otherwise adds a new asset in assets/ and rewrites matching src/url(...) references across source files.
 */
export function applyVisualImageEdit(
  files: ProjectFile[],
  payload: VisualImageEditPayload,
  newDataUrl: string,
  newFileName: string,
  newMimeType: string,
  newSizeBytes: number
): VisualEditResult {
  const now = Date.now();
  const effectiveMime = newMimeType || 'image/png';
  const refCandidates = [
    payload.originalSrc || '',
    payload.originalBgCssUrl || '',
    payload.bgCssUrl || '',
    payload.src || '',
  ].filter(Boolean);

  // 1) Try overwriting an existing local binary/SVG asset file directly
  const matchedIdx = findMatchingAssetIndex(files, refCandidates);
  if (matchedIdx !== -1) {
    const targetFile = files[matchedIdx];
    const isSvgText = !targetFile.isBinary && targetFile.path.toLowerCase().endsWith('.svg');

    if (isSvgText && effectiveMime === 'image/svg+xml' && newDataUrl.startsWith('data:image/svg+xml')) {
      const comma = newDataUrl.indexOf(',');
      let svgContent = '';
      if (comma !== -1) {
        const meta = newDataUrl.slice(0, comma);
        const body = newDataUrl.slice(comma + 1);
        svgContent = meta.includes(';base64') ? atob(body) : decodeURIComponent(body);
      }
      if (svgContent.trim()) {
        const nextFiles = files.map((f, idx) =>
          idx === matchedIdx
            ? { ...f, content: svgContent, sizeBytes: newSizeBytes, updatedAt: now }
            : f
        );
        return {
          ok: true,
          nextFiles,
          changedPaths: [targetFile.path],
          matchType: 'asset-overwrite',
          assetPath: targetFile.path,
          message: `Immagine sostituita in ${targetFile.path}`,
        };
      }
    }

    // If replacing an existing text SVG with a raster image, add new raster asset and rewrite refs
    if (isSvgText && effectiveMime !== 'image/svg+xml') {
      const newAssetPath = makeUniqueAssetPath(files, newFileName, effectiveMime);
      const oldBase = targetFile.path.replace(/^public\//i, '');
      const changedPaths = [newAssetPath];
      const updated = files.map((f) => {
        if (!isEditableTextFile(f)) return f;
        let next = f.content;
        const variants = [targetFile.path, oldBase, `./${oldBase}`, `/${oldBase}`];
        let touched = false;
        for (const v of variants) {
          const r = replaceAllSafe(next, v, newAssetPath);
          if (r.count > 0) {
            next = r.text;
            touched = true;
          }
        }
        if (touched) {
          changedPaths.push(f.path);
          return {
            ...f,
            content: next,
            sizeBytes: new TextEncoder().encode(next).length,
            updatedAt: now,
          };
        }
        return f;
      });
      updated.push({
        path: newAssetPath,
        content: newDataUrl,
        isBinary: true,
        mimeType: effectiveMime,
        sizeBytes: newSizeBytes,
        updatedAt: now,
      });
      return {
        ok: true,
        nextFiles: updated,
        changedPaths,
        matchType: 'asset-replace',
        assetPath: newAssetPath,
        message: `Immagine sostituita con ${newAssetPath}`,
      };
    }

    const nextFiles = files.map((f, idx) =>
      idx === matchedIdx
        ? {
            ...f,
            content: newDataUrl,
            isBinary: true,
            mimeType: effectiveMime,
            sizeBytes: newSizeBytes,
            updatedAt: now,
          }
        : f
    );

    return {
      ok: true,
      nextFiles,
      changedPaths: [targetFile.path],
      matchType: 'asset-overwrite',
      assetPath: targetFile.path,
      message: `Immagine sostituita in ${targetFile.path}`,
    };
  }

  // 2) External URL or inline data: URL -> save new asset and rewrite references in source files
  const newAssetPath = makeUniqueAssetPath(files, newFileName, effectiveMime);
  const rawTargets = new Set<string>();
  for (const r of refCandidates) {
    const trimmed = r.trim();
    if (!trimmed) continue;
    rawTargets.add(trimmed);
    if (trimmed.includes('&')) {
      rawTargets.add(trimmed.replace(/&/g, '&amp;'));
    }
    if (trimmed.includes('&amp;')) {
      rawTargets.add(trimmed.replace(/&amp;/g, '&'));
    }
  }

  const changedPaths: string[] = [];
  const nextFiles = files.map((f) => {
    if (!isEditableTextFile(f)) return f;
    let next = f.content;
    let touched = false;
    for (const target of rawTargets) {
      if (target.length < 6) continue;
      // Avoid accidental giant base64 equality miss by checking exact target first
      const r = replaceAllSafe(next, target, newAssetPath);
      if (r.count > 0) {
        next = r.text;
        touched = true;
      }
    }
    if (touched) {
      changedPaths.push(f.path);
      return {
        ...f,
        content: next,
        sizeBytes: new TextEncoder().encode(next).length,
        updatedAt: now,
      };
    }
    return f;
  });

  if (changedPaths.length > 0) {
    nextFiles.push({
      path: newAssetPath,
      content: newDataUrl,
      isBinary: true,
      mimeType: effectiveMime,
      sizeBytes: newSizeBytes,
      updatedAt: now,
    });
    return {
      ok: true,
      nextFiles,
      changedPaths: [newAssetPath, ...changedPaths],
      matchType: 'asset-replace',
      assetPath: newAssetPath,
      message: `Immagine sostituita in ${changedPaths[0]}`,
    };
  }

  return {
    ok: false,
    nextFiles: files,
    changedPaths: [],
    matchType: 'none',
    message:
      'Immagine sostituita in anteprima (riferimento non trovato direttamente nei sorgenti).',
  };
}

/**
 * Self-contained inline script injected into live preview iframes to enable
 * click-to-edit text and click-to-replace images for any HTML/MHTML/React/Vite page.
 */
