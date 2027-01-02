import { ProjectFile } from '../types';
import { looksLikeHtmlContent, sniffFontMagic, sniffImageMagic } from './fileSniffer';
import {
  bufferToBinaryString,
  bytesToBase64,
  decodeBytesToText,
  decodeMimeEncodedWord,
  decodePartBytes,
  extractHeaderParam,
  isMhtmlFileName,
  parsePart,
  splitHeaderAndBody,
  parseHeaders,
  type MhtmlParseResult,
  type MimePart,
} from './mhtmlMime';
import {
  buildSafeAssetPath,
  extractSafeBasename,
  inferExtension,
  isFontPart,
  isHttpUrl,
  isImagePart,
  isMeaningfullyEmptyCss,
  isSvgBytes,
  makeLookupKeys,
  resolveUrlCandidate,
  stripCssQuotes,
} from './mhtmlUrls';
import { assembleMhtmlResult } from './mhtmlAssemble';

export { isMhtmlFileName, type MhtmlParseResult };

export async function parseMhtmlFile(
  file: File,
  onProgress?: (label: string) => void
): Promise<MhtmlParseResult> {
  onProgress?.(`Lettura ${file.name}...`);
  const buffer = await file.arrayBuffer();
  const raw = bufferToBinaryString(buffer);
  const { headerText, bodyText } = splitHeaderAndBody(raw);

  const rootHeaders = parseHeaders(headerText);
  const rootContentType = rootHeaders.get('content-type') || '';
  let boundary = extractHeaderParam(rootContentType, 'boundary');

  if (!boundary) {
    // Fallback: sniff Chrome/Edge/Samsung multipart boundary marker even if root preamble is missing
    const sniff = raw.match(/(?:^|\r?\n)--([^\r\n]{6,120})\r?\nContent-(?:Type|Transfer-Encoding|Location|ID):/i);
    if (sniff) boundary = sniff[1].trim();
  }

  if (!boundary) {
    // Treat as raw HTML if someone saved a plain HTML page without extension or as .mht
    const htmlFallback = decodeBytesToText(new Uint8Array(buffer), 'utf-8');
    if (!looksLikeHtmlContent(htmlFallback) && htmlFallback.trim().length === 0) {
      throw new Error('File vuoto o non leggibile.');
    }
    const titleMatch = htmlFallback.match(/<title[^>]*>([^<]+)<\/title>/i);
    return {
      files: [
        {
          path: 'index.html',
          content: htmlFallback,
          sizeBytes: buffer.byteLength,
          updatedAt: Date.now(),
        },
      ],
      title: (titleMatch?.[1] || file.name.replace(/\.(mhtml|mht)$/i, '')).trim(),
      imageCount: 0,
      cssCount: 0,
      fontCount: 0,
      frameCount: 0,
    };
  }

  onProgress?.('Estrazione risorse della pagina offline...');
  const delimiter = `--${boundary}`;
  const rawSegments = raw.split(delimiter);
  const parts: MimePart[] = [];

  for (let i = 1; i < rawSegments.length; i++) {
    const seg = rawSegments[i];
    if (seg.startsWith('--')) break; // Closing boundary "--boundary--"
    const parsed = parsePart(seg);
    if (parsed) parts.push(parsed);
  }

  // Secondary check in case split on bodyText yields cleaner results
  if (parts.length === 0) {
    const bodySegs = bodyText.split(delimiter);
    for (let i = 1; i < bodySegs.length; i++) {
      const seg = bodySegs[i];
      if (seg.startsWith('--')) break;
      const parsed = parsePart(seg);
      if (parsed) parts.push(parsed);
    }
  }

  if (parts.length === 0) {
    throw new Error('Archivio MHTML vuoto o non valido.');
  }

  const snapshotUrl = (rootHeaders.get('snapshot-content-location') || '').replace(/\s+/g, '').trim();
  const subjectHeader = rootHeaders.get('subject') || '';
  const decodedSubject = subjectHeader ? decodeMimeEncodedWord(subjectHeader) : '';

  // Find the main HTML document part
  const mainHtmlPart =
    (snapshotUrl &&
      parts.find(
        (p) =>
          p.mimeType === 'text/html' &&
          p.contentLocation &&
          p.contentLocation.split('#')[0] === snapshotUrl.split('#')[0]
      )) ||
    parts.find((p) => p.mimeType === 'text/html') ||
    parts.find((p) => p.mimeType === 'application/xhtml+xml');

  if (!mainHtmlPart) {
    throw new Error('Nessuna pagina HTML trovata nell’archivio offline.');
  }

  const baseUrl = isHttpUrl(mainHtmlPart.contentLocation)
    ? mainHtmlPart.contentLocation
    : isHttpUrl(snapshotUrl)
      ? snapshotUrl
      : mainHtmlPart.contentLocation || snapshotUrl || '';
  const httpPageBase = isHttpUrl(baseUrl) ? baseUrl : isHttpUrl(snapshotUrl) ? snapshotUrl : '';
  const now = Date.now();
  const outputFiles: ProjectFile[] = [];
  const usedPaths = new Set<string>(['index.html']);

  const imagePathMap = new Map<string, string>(); // images -> assets/...
  const fontDataUrlMap = new Map<string, string>(); // fonts -> data:...
  const imageBasenameMap = new Map<string, string | null>(); // unique basename fallback
  const fontBasenameMap = new Map<string, string | null>(); // unique basename fallback
  const tinyPlaceholderPaths = new Set<string>(); // 1x1 tracking/lazy GIF/PNG assets
  const cssMap = new Map<string, { id: number; content: string; baseUrl: string }>(); // lookup -> css item
  const cssItems: Array<{ id: number; rawCss: string; baseUrl: string; rewritten: string }> = [];
  const emptyCssLookup = new Set<string>();

  const registerBasename = (map: Map<string, string | null>, loc: string, value: string) => {
    const base = extractSafeBasename(loc);
    if (!base) return;
    if (!map.has(base)) {
      map.set(base, value);
    } else if (map.get(base) !== value) {
      map.set(base, null); // ambiguous collision — do not use fallback
    }
  };

  interface SubFrameEntry {
    id: number;
    part: MimePart;
    rawHtml: string;
    baseUrl: string;
    hasMeaningfulContent: boolean;
    outputPath?: string;
    used: boolean;
  }

  const subFrameMap = new Map<string, SubFrameEntry>();
  const subFrameList: SubFrameEntry[] = [];

  let imageCount = 0;
  let cssCount = 0;
  let fontCount = 0;
  let frameCount = 0;

  // Pass 1: Extract images (to assets/), fonts (to data URLs), stylesheets, and nested HTML sub-frames
  for (const part of parts) {
    if (part === mainHtmlPart) continue;

    // Nested HTML sub-frames (e.g. Chrome MHTML saved <iframe> documents!)
    if (part.mimeType === 'text/html' || part.mimeType === 'application/xhtml+xml') {
      const bytes = decodePartBytes(part);
      const rawHtml = decodeBytesToText(bytes, part.charset);
      if (!rawHtml.trim()) continue;
      const bodyOnly = rawHtml.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1] ?? rawHtml;
      const strippedText = bodyOnly
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
        .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
        .replace(/<[^>]+>/g, '')
        .replace(/\s+/g, '')
        .trim();
      const hasMediaOrUi = /<(?:img|svg|canvas|button|input|textarea|select|iframe)\b/i.test(bodyOnly);
      const entry: SubFrameEntry = {
        id: subFrameList.length + 1,
        part,
        rawHtml,
        baseUrl: isHttpUrl(part.contentLocation) ? part.contentLocation : httpPageBase || baseUrl,
        hasMeaningfulContent: strippedText.length > 0 || hasMediaOrUi,
        used: false,
      };
      subFrameList.push(entry);
      if (part.contentLocation) {
        for (const k of makeLookupKeys(part.contentLocation)) {
          subFrameMap.set(k, entry);
        }
      }
      if (part.contentId) {
        subFrameMap.set(`cid:${part.contentId}`, entry);
        subFrameMap.set(`cid:${part.contentId.toLowerCase()}`, entry);
      }
      continue;
    }

    // CSS stylesheets
    if (part.mimeType === 'text/css') {
      const bytes = decodePartBytes(part);
      const rawCss = decodeBytesToText(bytes, part.charset);
      if (isMeaningfullyEmptyCss(rawCss)) {
        if (part.contentLocation) {
          for (const k of makeLookupKeys(part.contentLocation)) emptyCssLookup.add(k);
        }
        if (part.contentId) {
          emptyCssLookup.add(`cid:${part.contentId}`);
          emptyCssLookup.add(`cid:${part.contentId.toLowerCase()}`);
        }
        continue;
      }
      cssCount++;
      // CRITICAL: Never use cid:css-...@mhtml.blink as baseUrl — fall back to the real HTTP page URL
      // so root-relative url("/img/...") resolves against the original site instead of failing.
      const cssEffectiveBase = isHttpUrl(part.contentLocation)
        ? part.contentLocation
        : httpPageBase || baseUrl;
      const item = {
        id: cssCount,
        rawCss,
        baseUrl: cssEffectiveBase,
        rewritten: rawCss,
      };
      cssItems.push(item);

      const mapEntry = { id: item.id, content: rawCss, baseUrl: item.baseUrl };
      if (part.contentLocation) {
        for (const k of makeLookupKeys(part.contentLocation)) {
          cssMap.set(k, mapEntry);
        }
      }
      if (part.contentId) {
        cssMap.set(`cid:${part.contentId}`, mapEntry);
        cssMap.set(`cid:${part.contentId.toLowerCase()}`, mapEntry);
      }
      continue;
    }

    const bytes = decodePartBytes(part);
    if (bytes.byteLength === 0) continue;

    // Embedded fonts (checked with magic bytes so extensionless Google Fonts / Material Symbols match 100%!)
    if (isFontPart(part, bytes)) {
      fontCount++;
      const fontMagic = sniffFontMagic(bytes);
      const ext = fontMagic?.ext || inferExtension(part, bytes, 'woff2');
      const mime =
        fontMagic?.mime ||
        (part.mimeType.includes('font')
          ? part.mimeType
          : ext === 'woff2'
            ? 'font/woff2'
            : ext === 'woff'
              ? 'font/woff'
              : ext === 'ttf'
                ? 'font/ttf'
                : ext === 'otf'
                  ? 'font/otf'
                  : 'application/octet-stream');
      const dataUrl = `data:${mime};base64,${bytesToBase64(bytes)}`;
      if (part.contentLocation) {
        for (const k of makeLookupKeys(part.contentLocation)) {
          fontDataUrlMap.set(k, dataUrl);
        }
        registerBasename(fontBasenameMap, part.contentLocation, dataUrl);
      }
      if (part.contentId) {
        fontDataUrlMap.set(`cid:${part.contentId}`, dataUrl);
        fontDataUrlMap.set(`cid:${part.contentId.toLowerCase()}`, dataUrl);
      }
      continue;
    }

    // Embedded images (raster + SVG, checked with magic bytes!)
    if (isImagePart(part, bytes)) {
      imageCount++;
      const imgMagic = sniffImageMagic(bytes);
      const isSvg = isSvgBytes(bytes, part.mimeType, part.contentLocation);
      const ext = isSvg ? 'svg' : imgMagic?.ext || inferExtension(part, bytes, 'png');
      const assetPath = buildSafeAssetPath(
        'assets',
        'img',
        imageCount,
        part.contentLocation,
        ext,
        usedPaths
      );

      if (isSvg) {
        const svgText = decodeBytesToText(bytes, part.charset);
        outputFiles.push({
          path: assetPath,
          content: svgText,
          sizeBytes: bytes.byteLength,
          updatedAt: now,
        });
      } else {
        const effectiveMime =
          imgMagic?.mime ||
          (part.mimeType.startsWith('image/')
            ? part.mimeType
            : ext === 'jpg'
              ? 'image/jpeg'
              : ext === 'webp'
                ? 'image/webp'
                : ext === 'gif'
                  ? 'image/gif'
                  : ext === 'ico'
                    ? 'image/x-icon'
                    : 'image/png');
        const dataUrl = `data:${effectiveMime};base64,${bytesToBase64(bytes)}`;
        outputFiles.push({
          path: assetPath,
          content: dataUrl,
          isBinary: true,
          mimeType: effectiveMime,
          sizeBytes: bytes.byteLength,
          updatedAt: now,
        });
      }

      if (!isSvg && bytes.byteLength <= 120 && (ext === 'gif' || ext === 'png' || ext === 'webp')) {
        tinyPlaceholderPaths.add(assetPath);
      }

      if (part.contentLocation) {
        for (const k of makeLookupKeys(part.contentLocation)) {
          imagePathMap.set(k, assetPath);
        }
        registerBasename(imageBasenameMap, part.contentLocation, assetPath);
      }
      if (part.contentId) {
        imagePathMap.set(`cid:${part.contentId}`, assetPath);
        imagePathMap.set(`cid:${part.contentId.toLowerCase()}`, assetPath);
      }
    }
  }

  const resolveAssetMapped = (
    rawRef: string,
    contextBase: string,
    preferFont = false
  ): string | null => {
    const clean = stripCssQuotes(rawRef);
    if (!clean || /^(data:|blob:|javascript:|mailto:|tel:|#)/i.test(clean)) return null;
    const effectiveContext = isHttpUrl(contextBase) ? contextBase : httpPageBase || contextBase;
    const candidates = new Set<string>(makeLookupKeys(clean));
    const resolved = resolveUrlCandidate(clean, effectiveContext);
    for (const k of makeLookupKeys(resolved)) candidates.add(k);

    for (const k of candidates) {
      if (preferFont && fontDataUrlMap.has(k)) return fontDataUrlMap.get(k)!;
      if (imagePathMap.has(k)) return imagePathMap.get(k)!;
      if (fontDataUrlMap.has(k)) return fontDataUrlMap.get(k)!;
    }

    // Unique basename fallback for real-world sites whose CSS urls omit CDN host or prefix
    const base = extractSafeBasename(resolved) || extractSafeBasename(clean);
    if (base) {
      if (preferFont && fontBasenameMap.get(base)) return fontBasenameMap.get(base)!;
      if (imageBasenameMap.get(base)) return imageBasenameMap.get(base)!;
      if (fontBasenameMap.get(base)) return fontBasenameMap.get(base)!;
    }
    return null;
  };

  const resolveCssMapped = (
    rawRef: string,
    contextBase: string
  ): { id: number; content: string; baseUrl: string } | null => {
    const clean = stripCssQuotes(rawRef);
    if (!clean || /^(data:|blob:|javascript:|#)/i.test(clean)) return null;
    const effectiveContext = isHttpUrl(contextBase) ? contextBase : httpPageBase || contextBase;
    const candidates = new Set<string>(makeLookupKeys(clean));
    const resolved = resolveUrlCandidate(clean, effectiveContext);
    for (const k of makeLookupKeys(resolved)) candidates.add(k);

    for (const k of candidates) {
      const hit = cssMap.get(k);
      if (hit) return hit;
    }
    return null;
  };

  const isEmptyCssRef = (rawRef: string, contextBase: string): boolean => {
    if (emptyCssLookup.size === 0) return false;
    const clean = stripCssQuotes(rawRef);
    if (!clean) return false;
    const effectiveContext = isHttpUrl(contextBase) ? contextBase : httpPageBase || contextBase;
    const candidates = makeLookupKeys(clean).concat(
      makeLookupKeys(resolveUrlCandidate(clean, effectiveContext))
    );
    return candidates.some((k) => emptyCssLookup.has(k));
  };

  const rewriteCssUrls = (css: string, cssBaseUrl: string, urlQuote = '"'): string => {
    const httpBase = isHttpUrl(cssBaseUrl) ? cssBaseUrl : httpPageBase;
    return css.replace(/url\(\s*([^)]+?)\s*\)/gi, (full, rawArg: string) => {
      const trimmed = stripCssQuotes(rawArg);
      if (!trimmed || /^(data:|blob:|#)/i.test(trimmed)) return full;
      const mapped = resolveAssetMapped(trimmed, httpBase || cssBaseUrl || baseUrl, true);
      if (mapped) return `url(${urlQuote}${mapped}${urlQuote})`;
      // Clean malformed "./https://..." or resolve un-embedded root-relative "/..." against original site
      if (isHttpUrl(trimmed) && rawArg.includes('./http')) {
        return `url(${urlQuote}${trimmed}${urlQuote})`;
      }
      if (httpBase && trimmed.startsWith('/') && !trimmed.startsWith('//')) {
        const absUrl = resolveUrlCandidate(trimmed, httpBase);
        if (isHttpUrl(absUrl)) return `url(${urlQuote}${absUrl}${urlQuote})`;
      }
      return full;
    });
  };


  return assembleMhtmlResult({
    cssItems, subFrameMap, subFrameList, mainHtmlPart, baseUrl, httpPageBase,
    decodedSubject, fileName: file.name, now, outputFiles, usedPaths,
    tinyPlaceholderPaths, imageCount, cssCount, fontCount,
    rewriteCssUrls, resolveCssMapped, resolveAssetMapped, isEmptyCssRef, onProgress,
  });
}
