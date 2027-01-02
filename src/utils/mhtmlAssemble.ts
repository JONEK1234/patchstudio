import { ProjectFile } from '../types';
import {
  decodeBytesToText,
  decodePartBytes,
  type MhtmlParseResult,
  type MimePart,
} from './mhtmlMime';
import {
  buildSafeAssetPath,
  decodeHtmlEntities,
  escapeStyleClose,
  isHttpUrl,
  isMeaningfullyEmptyCss,
  isPlaceholderImageSrc,
  LAZY_IMAGE_ATTRS,
  makeLookupKeys,
  resolveUrlCandidate,
  sanitizeOfflineHtml,
  stripCssQuotes,
} from './mhtmlUrls';

export interface MhtmlCssItem {
  id: number;
  baseUrl: string;
  rawCss: string;
  rewritten?: string;
}

export interface MhtmlSubFrameEntry {
  id: number;
  part: MimePart;
  rawHtml: string;
  baseUrl: string;
  hasMeaningfulContent: boolean;
  outputPath?: string;
  used: boolean;
}

type SubFrameEntry = MhtmlSubFrameEntry;

export interface MhtmlAssembleContext {
  cssItems: MhtmlCssItem[];
  subFrameMap: Map<string, MhtmlSubFrameEntry>;
  subFrameList: MhtmlSubFrameEntry[];
  mainHtmlPart: MimePart;
  baseUrl: string;
  httpPageBase: string;
  decodedSubject: string;
  fileName: string;
  now: number;
  outputFiles: ProjectFile[];
  usedPaths: Set<string>;
  tinyPlaceholderPaths: Set<string>;
  imageCount: number;
  cssCount: number;
  fontCount: number;
  rewriteCssUrls: (css: string, cssBase: string, defaultQuote?: string) => string;
  resolveCssMapped: (ref: string, contextBase: string) => { id: number; content: string; baseUrl: string } | null;
  resolveAssetMapped: (ref: string, contextBase: string) => string | null;
  isEmptyCssRef: (rawRef: string, contextBase: string) => boolean;
  onProgress?: (label: string) => void;
}

export function assembleMhtmlResult(ctx: MhtmlAssembleContext): MhtmlParseResult {
  const {
    cssItems, subFrameMap, subFrameList, mainHtmlPart, baseUrl, httpPageBase,
    decodedSubject, now, outputFiles, usedPaths, tinyPlaceholderPaths, cssCount, fontCount,
    rewriteCssUrls, resolveCssMapped, resolveAssetMapped, isEmptyCssRef, onProgress,
  } = ctx;
  let imageCount = ctx.imageCount;
  const file = { name: ctx.fileName };
  let frameCount = 0;

  // Pass 2: Rewrite url(...) and @import inside each stylesheet in-memory
  const rewrittenById = new Map<number, string>();
  const usedCssIds = new Set<number>();

  for (const item of cssItems) {
    let css = rewriteCssUrls(item.rawCss, item.baseUrl, '"');
    // Inline nested @import rules pointing to embedded stylesheets
    css = css.replace(
      /@import\s+(?:url\(\s*([^)]+?)\s*\)|(["'])([^"']+)\2)\s*([^;]*);/gi,
      (full, urlArg: string | undefined, _q: string | undefined, strArg: string | undefined, media: string) => {
        const ref = urlArg || strArg || '';
        const target = resolveCssMapped(ref, item.baseUrl);
        if (!target || target.id === item.id) return full;
        usedCssIds.add(target.id);
        const importedCss = rewriteCssUrls(target.content, target.baseUrl, '"');
        const mediaTrim = (media || '').trim();
        return mediaTrim ? `@media ${mediaTrim} {\n${importedCss}\n}` : importedCss;
      }
    );
    item.rewritten = escapeStyleClose(css);
    rewrittenById.set(item.id, item.rewritten);
  }

  // Pass 3: Recursively decode, sanitize, inline CSS/images/fonts, and wire nested sub-frame HTML files
  const resolveSubFrame = (rawRef: string, contextBase: string): SubFrameEntry | null => {
    const clean = stripCssQuotes(rawRef);
    if (!clean || /^(data:|blob:|javascript:|about:|#)/i.test(clean)) return null;
    const candidates = new Set<string>(makeLookupKeys(clean));
    const resolved = resolveUrlCandidate(clean, contextBase);
    for (const k of makeLookupKeys(resolved)) candidates.add(k);
    for (const k of candidates) {
      const hit = subFrameMap.get(k);
      if (hit) return hit;
    }
    return null;
  };

  const isHiddenIframeTag = (attrs: string): boolean => {
    if (/\b(?:hidden|inert)\b/i.test(attrs)) return true;
    if (/\bstyle=["'][^"']*(?:display\s*:\s*none|visibility\s*:\s*hidden)[^"']*["']/i.test(attrs)) {
      return true;
    }
    const wMatch = attrs.match(/\bwidth=["']?(\d+)(?:px)?["']?/i);
    const hMatch = attrs.match(/\bheight=["']?(\d+)(?:px)?["']?/i);
    if ((wMatch && Number(wMatch[1]) <= 2) || (hMatch && Number(hMatch[1]) <= 2)) {
      return true;
    }
    return false;
  };

  const processHtmlDocument = (
    rawDocHtml: string,
    docBaseUrl: string,
    depth: number
  ): string => {
    let doc = rawDocHtml;

    const baseTagMatch = doc.match(/<base\s+[^>]*href=["']([^"']+)["'][^>]*>/i);
    const rawEffectiveBase = baseTagMatch ? resolveUrlCandidate(baseTagMatch[1], docBaseUrl) : docBaseUrl;
    const effectiveBase = isHttpUrl(rawEffectiveBase) ? rawEffectiveBase : httpPageBase || rawEffectiveBase;
    doc = doc.replace(/<base\s+[^>]*>/gi, '');

    // Strip dead offline scripts/CSP/refresh/manifest tags so captured pages render faithfully
    doc = sanitizeOfflineHtml(doc);

    // Replace matched <link rel="stylesheet"> tags IN-PLACE with <style> blocks to preserve exact cascade order
    doc = doc.replace(/<link\b[^>]*>/gi, (tag) => {
      const hrefMatch = tag.match(/\bhref=["']([^"']+)["']/i);
      if (!hrefMatch) return tag;
      const rawHref = hrefMatch[1];

      if (/\brel=["'][^"']*stylesheet[^"']*["']/i.test(tag)) {
        if (isEmptyCssRef(rawHref, effectiveBase)) return '';
        const cssMatch = resolveCssMapped(rawHref, effectiveBase);
        if (cssMatch) {
          usedCssIds.add(cssMatch.id);
          const cssBody = rewrittenById.get(cssMatch.id) ?? cssMatch.content;
          const mediaMatch = tag.match(/\bmedia=["']([^"']+)["']/i);
          const mediaAttr =
            mediaMatch && mediaMatch[1].trim() && mediaMatch[1].trim().toLowerCase() !== 'all'
              ? ` media="${mediaMatch[1].trim()}"`
              : '';
          return `<style data-mhtml-css="${cssMatch.id}"${mediaAttr}>\n${cssBody}\n</style>`;
        }
        return tag;
      }

      if (/\brel=["'][^"']*icon[^"']*["']/i.test(tag)) {
        const mappedIcon = resolveAssetMapped(rawHref, effectiveBase);
        if (mappedIcon) {
          return tag
            .replace(/\bhref=["'][^"']+["']/i, `href="${mappedIcon}"`)
            .replace(/\s+integrity=["'][^"']*["']/gi, '')
            .replace(/\s+crossorigin(?:=["'][^"']*["'])?/gi, '');
        }
      }
      return tag;
    });

    // Rewrite src / lazy image attrs / poster / xlink:href pointing to embedded assets or root-relative URLs
    doc = doc.replace(
      /\b(src|data-pagespeed-lazy-src|data-lazy-src|data-src|data-original|data-hi-res-src|data-echo|data-unveil|data-image|poster|xlink:href)=(["'])([^"']+)\2/gi,
      (full, attr: string, quote: string, val: string) => {
        const cleanedVal = stripCssQuotes(val);
        const mapped = resolveAssetMapped(cleanedVal, effectiveBase);
        if (mapped) return `${attr}=${quote}${mapped}${quote}`;
        if (isHttpUrl(cleanedVal) && cleanedVal !== val) {
          return `${attr}=${quote}${cleanedVal}${quote}`;
        }
        if (isHttpUrl(effectiveBase) && cleanedVal.startsWith('/') && !cleanedVal.startsWith('//')) {
          const absUrl = resolveUrlCandidate(cleanedVal, effectiveBase);
          if (isHttpUrl(absUrl)) return `${attr}=${quote}${absUrl}${quote}`;
        }
        return full;
      }
    );

    // Promote real lazy-loaded image URLs over 1x1 transparent GIF/placeholder src and disable lazy loading
    doc = doc.replace(/<img\b([^>]*)>/gi, (_full, rawAttrs: string) => {
      let attrs = rawAttrs.replace(/\s+loading=["']lazy["']/gi, '');
      const srcMatch = attrs.match(/\bsrc=(["'])([^"']*)\1/i);
      const currentSrc = srcMatch ? srcMatch[2].trim() : '';

      if (!srcMatch || isPlaceholderImageSrc(currentSrc, tinyPlaceholderPaths)) {
        let promotedUrl = '';
        for (const lazyAttr of LAZY_IMAGE_ATTRS) {
          const re = new RegExp(`\\b${lazyAttr}=(["'])([^"']+)\\1`, 'i');
          const m = attrs.match(re);
          if (!m) continue;
          const candidate = stripCssQuotes(m[2]);
          if (!candidate || isPlaceholderImageSrc(candidate, tinyPlaceholderPaths)) continue;
          const mapped = resolveAssetMapped(candidate, effectiveBase);
          if (mapped && !tinyPlaceholderPaths.has(mapped)) {
            promotedUrl = mapped;
            break;
          }
          const resolved = resolveUrlCandidate(candidate, effectiveBase);
          if (resolved && !isPlaceholderImageSrc(resolved, tinyPlaceholderPaths)) {
            promotedUrl = resolved;
            break;
          }
        }

        if (promotedUrl) {
          if (srcMatch) {
            attrs = attrs.replace(/\bsrc=(["'])([^"']*)\1/i, `src="${promotedUrl}"`);
          } else {
            attrs = `${attrs} src="${promotedUrl}"`;
          }
        }
      }

      return `<img${attrs}>`;
    });

    // Rewrite srcset attributes cleanly
    doc = doc.replace(
      /\bsrcset=(["'])([^"']+)\1/gi,
      (full, quote: string, val: string) => {
        const entries = val
          .split(',')
          .map((part) => part.trim())
          .filter(Boolean);
        let anyMapped = false;
        const rewrittenEntries = entries.map((entry) => {
          const spaceIdx = entry.search(/\s/);
          const urlPart = spaceIdx >= 0 ? entry.slice(0, spaceIdx) : entry;
          const descriptor = spaceIdx >= 0 ? entry.slice(spaceIdx) : '';
          const mapped = resolveAssetMapped(urlPart, effectiveBase);
          if (mapped) {
            anyMapped = true;
            return `${mapped}${descriptor}`;
          }
          return entry;
        });
        if (!anyMapped) return full;
        return `srcset=${quote}${rewrittenEntries.join(', ')}${quote}`;
      }
    );

    // Rewrite inline <style> blocks url(...)
    doc = doc.replace(
      /(<style\b[^>]*>)([\s\S]*?)(<\/style>)/gi,
      (full, open: string, body: string, close: string) => {
        if (open.includes('data-mhtml-css=')) return full;
        return `${open}${rewriteCssUrls(body, effectiveBase, '"')}${close}`;
      }
    );

    // Rewrite inline style="...url(...)..." (supports &quot; encoded URLs without breaking quotes!)
    doc = doc.replace(
      /\bstyle=(["'])([\s\S]*?)\1/gi,
      (full, quote: string, styleBody: string) => {
        if (!/url\(/i.test(styleBody)) return full;
        const innerQuote = quote === '"' ? "'" : '"';
        return `style=${quote}${rewriteCssUrls(styleBody, effectiveBase, innerQuote)}${quote}`;
      }
    );

    // Extract & connect nested <iframe> documents stored as separate text/html parts inside the MHTML!
    if (depth < 4 && subFrameList.length > 0) {
      const materializeSubFrame = (entry: SubFrameEntry): string => {
        if (entry.outputPath) return entry.outputPath;
        entry.used = true;
        frameCount++;
        const framePath = buildSafeAssetPath(
          'assets',
          'frame',
          entry.id,
          entry.part.contentLocation,
          'html',
          usedPaths
        );
        entry.outputPath = framePath;
        const frameContent = processHtmlDocument(entry.rawHtml, entry.baseUrl, depth + 1);
        outputFiles.push({
          path: framePath,
          content: frameContent,
          sizeBytes: new TextEncoder().encode(frameContent).length,
          updatedAt: now,
        });
        return framePath;
      };

      const replaceIframeWithEntry = (rawAttrs: string, entry: SubFrameEntry): string => {
        const framePath = materializeSubFrame(entry);
        const cleanedAttrs = rawAttrs
          .replace(/\s+src=["'][^"']*["']/gi, '')
          .replace(/\s+srcdoc=["'][\s\S]*?["']/gi, '')
          .replace(/\s+data-ps-frame=["'][^"']*["']/gi, '');
        return `<iframe${cleanedAttrs} data-ps-frame="${framePath}" src="${framePath}"></iframe>`;
      };

      // Pass A: Exact match by src / cid: / Content-Location
      doc = doc.replace(
        /<iframe\b([^>]*)>([\s\S]*?)<\/iframe>/gi,
        (full, rawAttrs: string) => {
          const srcMatch = rawAttrs.match(/\bsrc=["']([^"']+)["']/i);
          if (!srcMatch) return full;
          const match = resolveSubFrame(srcMatch[1], effectiveBase);
          if (!match) return full;
          return replaceIframeWithEntry(rawAttrs, match);
        }
      );

      // Pass B: Smart fallback for visible unmatched <iframe> tags when unused non-empty sub-frames remain
      doc = doc.replace(
        /<iframe\b([^>]*)>([\s\S]*?)<\/iframe>/gi,
        (full, rawAttrs: string) => {
          if (/\bdata-ps-frame=/i.test(rawAttrs)) return full;
          if (isHiddenIframeTag(rawAttrs)) return full;
          const nextUnused = subFrameList.find((f) => !f.used && f.hasMeaningfulContent);
          if (!nextUnused) return full;
          return replaceIframeWithEntry(rawAttrs, nextUnused);
        }
      );
    }

    return doc;
  };

  onProgress?.('Ricomposizione pagina HTML e contenuti interni...');
  const rawMainHtml = decodeBytesToText(decodePartBytes(mainHtmlPart), mainHtmlPart.charset);
  let html = processHtmlDocument(rawMainHtml, baseUrl, 0);

  // Append only stylesheets that were genuinely referenced by neither index.html nor any nested sub-frame
  const unmatchedCss = cssItems.filter((c) => !usedCssIds.has(c.id));
  if (unmatchedCss.length > 0) {
    const extraTags = unmatchedCss
      .map((c) => `<style data-mhtml-extra="${c.id}">\n${c.rewritten}\n</style>`)
      .join('\n');
    if (/<\/head>/i.test(html)) {
      html = html.replace(/<\/head>/i, `${extraTags}\n</head>`);
    } else {
      html = `${extraTags}\n${html}`;
    }
  }

  // Prune tiny 1x1 placeholder assets that are no longer referenced after lazy-image promotion
  let finalOutputFiles = outputFiles;
  if (tinyPlaceholderPaths.size > 0) {
    const combinedDocs = [
      html,
      ...outputFiles.filter((f) => f.path.endsWith('.html')).map((f) => f.content),
    ].join('\n');
    const unusedPlaceholders = new Set<string>();
    for (const p of tinyPlaceholderPaths) {
      if (!combinedDocs.includes(p)) unusedPlaceholders.add(p);
    }
    if (unusedPlaceholders.size > 0) {
      finalOutputFiles = outputFiles.filter((f) => !unusedPlaceholders.has(f.path));
      imageCount = Math.max(0, imageCount - unusedPlaceholders.size);
    }
  }

  const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  const title = (
    titleMatch?.[1] ||
    decodedSubject ||
    file.name.replace(/\.(mhtml|mht)$/i, '')
  ).trim();

  const indexFile: ProjectFile = {
    path: 'index.html',
    content: html,
    sizeBytes: new TextEncoder().encode(html).length,
    updatedAt: now,
  };

  return {
    files: [indexFile, ...finalOutputFiles],
    title,
    sourceUrl: baseUrl || undefined,
    imageCount,
    cssCount,
    fontCount,
    frameCount,
  };
}
