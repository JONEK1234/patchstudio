import JSZip from 'jszip';
import { Project, ProjectFile } from '../types';
import { buildIphoneDownloadBridgeScript } from './iphoneDownload';
import { countLines } from './patchEngine';
import { buildVitePreviewFallback } from './vitePreviewFallback';
import { buildVisualEditorScript } from './visualEditEngine';

function normalizeRef(ref: string): string {
  return ref
    .trim()
    .split('?')[0]
    .split('#')[0]
    .replace(/^\.\//, '')
    .replace(/^\/+/, '');
}

function escapeScriptClose(js: string): string {
  return js.replace(/<\/script>/gi, '<\\/script>');
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const commaIdx = dataUrl.indexOf(',');
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  const binStr = atob(base64);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }
  return bytes;
}

const PREVIEW_BRIDGE_SCRIPT = `<script>
(function(){
  function createMemStorage(){
    var data = Object.create(null);
    return {
      getItem: function(k){ k = String(k); return Object.prototype.hasOwnProperty.call(data, k) ? data[k] : null; },
      setItem: function(k, v){ data[String(k)] = String(v); },
      removeItem: function(k){ delete data[String(k)]; },
      clear: function(){ data = Object.create(null); },
      key: function(i){ return Object.keys(data)[i] || null; },
      get length(){ return Object.keys(data).length; }
    };
  }
  try { window.localStorage.getItem('__ps_test'); }
  catch (e) {
    try { Object.defineProperty(window, 'localStorage', { value: createMemStorage(), configurable: true }); } catch (_) {}
  }
  try { window.sessionStorage.getItem('__ps_test'); }
  catch (e) {
    try { Object.defineProperty(window, 'sessionStorage', { value: createMemStorage(), configurable: true }); } catch (_) {}
  }
  var __psMsgWindowStart = Date.now();
  var __psMsgCount = 0;
  var __psMsgDropped = 0;
  function send(level, args){
    try {
      var now = Date.now();
      if (now - __psMsgWindowStart > 300) {
        if (__psMsgDropped > 0) {
          var dropped = __psMsgDropped;
          __psMsgDropped = 0;
          parent.postMessage({ source: 'patchstudio-preview', level: 'warn', message: '(' + dropped + ' messaggi rapidi omessi per evitare blocchi)' }, '*');
        }
        __psMsgWindowStart = now;
        __psMsgCount = 0;
      }
      if (__psMsgCount >= 20) {
        __psMsgDropped++;
        return;
      }
      __psMsgCount++;
      var text = Array.prototype.map.call(args, function(a){
        if (a instanceof Error) return a.stack || a.message;
        if (typeof a === 'object' && a !== null) {
          try { return JSON.stringify(a); } catch (e) { return String(a); }
        }
        return String(a);
      }).join(' ');
      if (text.length > 4000) text = text.slice(0, 4000) + ' …[troncato]';
      parent.postMessage({ source: 'patchstudio-preview', level: level, message: text }, '*');
    } catch (e) {}
  }
  var origErr = console.error;
  var origWarn = console.warn;
  var origLog = console.log;
  console.error = function(){ send('error', arguments); return origErr.apply(console, arguments); };
  console.warn = function(){ send('warn', arguments); return origWarn.apply(console, arguments); };
  console.log = function(){ send('log', arguments); return origLog.apply(console, arguments); };
  window.addEventListener('error', function(e){
    send('error', [e.message + (e.lineno ? ' (riga ' + e.lineno + ')' : '')]);
  });
  window.addEventListener('unhandledrejection', function(e){
    send('error', ['Promessa non gestita: ' + (e.reason && e.reason.message ? e.reason.message : String(e.reason))]);
  });
})();
</script>`;

export function isReactViteProject(files: ProjectFile[]): boolean {
  const hasTsxOrJsx = files.some((f) => /\.(tsx|jsx)$/i.test(f.path));
  const hasViteConfig = files.some((f) => /(^|\/)vite\.config\.(ts|js|mjs)$/i.test(f.path));
  const indexFile = files.find((f) => normalizeRef(f.path) === 'index.html' && !f.isBinary);
  const referencesTsModule = indexFile
    ? /<script[^>]*src=["'][^"']*\.(tsx|jsx|ts)["']/i.test(indexFile.content)
    : false;
  return referencesTsModule || (hasTsxOrJsx && hasViteConfig) || (hasTsxOrJsx && !indexFile);
}

export { buildVitePreviewFallback } from './vitePreviewFallback';

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function buildHtmlDocumentAssets(
  rawHtml: string,
  files: ProjectFile[],
  lookup: (rawRef: string) => ProjectFile | undefined,
  resolveAssetDataUrl: (ref: string) => string | null,
  forPreview: boolean,
  visitedFrames: Set<string>,
  depth: number
): string {
  let html = rawHtml;

  // Inline local <link rel="stylesheet" href="...">
  html = html.replace(
    /<link\s+[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["'][^>]*>/gi,
    (fullMatch, href: string) => {
      if (/^(https?:|data:|\/\/)/i.test(href)) return fullMatch;
      const target = lookup(href);
      if (!target || target.isBinary) return fullMatch;
      return `<style data-inlined="${normalizeRef(href)}">\n${target.content}\n</style>`;
    }
  );
  // Also handle href before rel attribute
  html = html.replace(
    /<link\s+[^>]*href=["']([^"']+)["'][^>]*rel=["']stylesheet["'][^>]*>/gi,
    (fullMatch, href: string) => {
      if (/^(https?:|data:|\/\/)/i.test(href)) return fullMatch;
      const target = lookup(href);
      if (!target || target.isBinary) return fullMatch;
      return `<style data-inlined="${normalizeRef(href)}">\n${target.content}\n</style>`;
    }
  );

  // Inline local <script ... src="..."></script>
  html = html.replace(
    /<script([^>]*)\ssrc=["']([^"']+)["']([^>]*)>\s*<\/script>/gi,
    (fullMatch, preAttrs: string, src: string, postAttrs: string) => {
      if (/^(https?:|data:|\/\/)/i.test(src)) return fullMatch;
      const target = lookup(src);
      if (!target || target.isBinary) return fullMatch;
      const combinedAttrs = `${preAttrs} ${postAttrs}`.trim();
      const isModule = /\btype=["']module["']/i.test(combinedAttrs);
      const typeAttr = isModule ? ' type="module"' : '';
      return `<script${typeAttr} data-inlined="${normalizeRef(src)}">\n${escapeScriptClose(target.content)}\n</script>`;
    }
  );

  // Inline local url(...) safely inside double/single-quoted inline style attributes first
  html = html.replace(
    /\bstyle=(["'])([\s\S]*?)\1/gi,
    (fullMatch, quote: string, styleBody: string) => {
      if (!/url\(/i.test(styleBody)) return fullMatch;
      const innerQuote = quote === '"' ? "'" : '"';
      let origBg = '';
      const rewritten = styleBody.replace(
        /url\(\s*(['"]?)([^'")?#]+\.(?:png|jpg|jpeg|webp|gif|svg|ico|avif|bmp)(?:[?#][^'")]+)?)\1\s*\)/gi,
        (uMatch, _q: string, ref: string) => {
          const dataUrl = resolveAssetDataUrl(ref);
          if (!dataUrl) return uMatch;
          if (!origBg) origBg = ref;
          return `url(${innerQuote}${dataUrl}${innerQuote})`;
        }
      );
      if (rewritten === styleBody) return fullMatch;
      if (forPreview && origBg) {
        return `data-ps-orig-bg="${origBg.replace(/"/g, '&quot;')}" style=${quote}${rewritten}${quote}`;
      }
      return `style=${quote}${rewritten}${quote}`;
    }
  );

  html = html.replace(
    /(src|href)=["']([^"'?#]+\.(?:png|jpg|jpeg|webp|gif|svg|ico|avif|bmp)(?:[?#][^"']*)?)["']/gi,
    (fullMatch, attr: string, ref: string) => {
      const dataUrl = resolveAssetDataUrl(ref);
      if (!dataUrl) return fullMatch;
      if (forPreview && attr.toLowerCase() === 'src') {
        return `data-ps-orig-src="${ref.replace(/"/g, '&quot;')}" ${attr}="${dataUrl}"`;
      }
      return `${attr}="${dataUrl}"`;
    }
  );

  html = html.replace(
    /url\(\s*(['"]?)([^'")?#]+\.(?:png|jpg|jpeg|webp|gif|svg|ico|avif|bmp)(?:[?#][^'")]+)?)\1\s*\)/gi,
    (fullMatch, _q: string, ref: string) => {
      const dataUrl = resolveAssetDataUrl(ref);
      return dataUrl ? `url("${dataUrl}")` : fullMatch;
    }
  );

  // Recursively inline local sub-frame HTML files (e.g. extracted MHTML nested iframes) into srcdoc
  if (depth < 4) {
    html = html.replace(
      /<iframe\b([^>]*)>([\s\S]*?)<\/iframe>/gi,
      (fullMatch, rawAttrs: string) => {
        const frameRefMatch =
          rawAttrs.match(/\bdata-ps-frame=["']([^"']+)["']/i) ||
          rawAttrs.match(/\bsrc=["']([^"']+)["']/i);
        if (!frameRefMatch) return fullMatch;
        const ref = frameRefMatch[1].trim();
        if (/^(https?:|data:|blob:|javascript:|about:|\/\/)/i.test(ref)) return fullMatch;
        const normRef = normalizeRef(ref);
        if (!normRef || visitedFrames.has(normRef.toLowerCase())) return fullMatch;
        const target = lookup(normRef);
        if (!target || target.isBinary || !/\.html?$/i.test(target.path)) return fullMatch;

        const nextVisited = new Set(visitedFrames);
        nextVisited.add(normRef.toLowerCase());
        let frameHtml = buildHtmlDocumentAssets(
          target.content,
          files,
          lookup,
          resolveAssetDataUrl,
          forPreview,
          nextVisited,
          depth + 1
        );

        if (forPreview) {
          const visualEditorScript = buildVisualEditorScript();
          const dlBridge = buildIphoneDownloadBridgeScript({ hosted: true });
          frameHtml = frameHtml.replace(/<link[^>]*rel=["']manifest["'][^>]*>/gi, '');
          if (/<head[^>]*>/i.test(frameHtml)) {
            frameHtml = frameHtml.replace(
              /<head[^>]*>/i,
              (m) => `${m}\n${dlBridge}\n${visualEditorScript}`
            );
          } else {
            frameHtml = `${dlBridge}\n${visualEditorScript}\n${frameHtml}`;
          }
        } else {
          const standaloneBridge = buildIphoneDownloadBridgeScript({ hosted: false });
          if (/<head[^>]*>/i.test(frameHtml)) {
            frameHtml = frameHtml.replace(/<head[^>]*>/i, (m) => `${m}\n${standaloneBridge}`);
          } else {
            frameHtml = `${standaloneBridge}\n${frameHtml}`;
          }
        }

        // Remove dead relative src / existing srcdoc and ensure nested preview frame allows scripts/downloads/popups
        let nextAttrs = rawAttrs
          .replace(/\s+src=["'][^"']*["']/gi, '')
          .replace(/\s+srcdoc=["'][\s\S]*?["']/gi, '');
        if (forPreview) {
          nextAttrs = nextAttrs.replace(/\s+sandbox(?:=["'][^"']*["'])?/gi, '');
          nextAttrs +=
            ' sandbox="allow-scripts allow-forms allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox"';
        }
        return `<iframe${nextAttrs} srcdoc="${escapeHtmlAttr(frameHtml)}"></iframe>`;
      }
    );
  }

  return html;
}

export function buildSingleFileHtml(
  files: ProjectFile[],
  options: {
    forPreview?: boolean;
    titleFallback?: string;
    persistedStorage?: Record<string, string>;
  } = {}
): string {
  const { forPreview = false, titleFallback = 'App Exportata', persistedStorage } = options;

  if (forPreview && isReactViteProject(files)) {
    return buildVitePreviewFallback(files, titleFallback);
  }

  const fileMap = new Map<string, ProjectFile>();
  files.forEach((f) => {
    const norm = normalizeRef(f.path);
    fileMap.set(norm, f);
    if (norm.startsWith('public/')) {
      fileMap.set(norm.slice('public/'.length), f);
    }
  });

  const lookup = (rawRef: string): ProjectFile | undefined => {
    const norm = normalizeRef(rawRef);
    return fileMap.get(norm) ?? fileMap.get(`public/${norm}`);
  };

  const indexFile =
    fileMap.get('index.html') ??
    files.find((f) => f.path.toLowerCase().endsWith('.html') && !f.isBinary);

  const initialHtml = indexFile
    ? indexFile.content
    : `<!doctype html><html lang="it"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${titleFallback}</title></head><body><p>Aggiungi un file <code>index.html</code> per vedere l'anteprima.</p></body></html>`;

  // Inline local binary images / svg icons inside src/href (supports ?query/#hash and public/ assets)
  const resolveAssetDataUrl = (ref: string): string | null => {
    if (/^(https?:|data:|blob:|\/\/)/i.test(ref)) return null;
    const norm = normalizeRef(ref);
    let target = lookup(norm);
    if (!target) {
      try {
        target = lookup(decodeURIComponent(norm));
      } catch {
        // ignore
      }
    }
    if (!target) {
      const lower = norm.toLowerCase();
      target = files.find((f) => {
        const fp = normalizeRef(f.path).toLowerCase();
        return fp === lower || fp === `public/${lower}`;
      });
    }
    if (!target) return null;
    if (target.isBinary && target.content.startsWith('data:')) {
      return target.content;
    }
    if (!target.isBinary && target.path.toLowerCase().endsWith('.svg')) {
      return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(target.content)}`;
    }
    return null;
  };

  const visited = new Set<string>();
  if (indexFile) visited.add(normalizeRef(indexFile.path).toLowerCase());

  let html = buildHtmlDocumentAssets(
    initialHtml,
    files,
    lookup,
    resolveAssetDataUrl,
    forPreview,
    visited,
    0
  );

  // In preview mode, strip manifest/service-worker registration to avoid noisy sandboxed iframe errors
  if (forPreview) {
    const visualEditorScript = buildVisualEditorScript();
    const iphoneBridgeScript = buildIphoneDownloadBridgeScript({
      hosted: true,
      persistedStorage: persistedStorage || {},
    });
    html = html.replace(/<link[^>]*rel=["']manifest["'][^>]*>/gi, '');
    html = html.replace(
      /navigator\.serviceWorker\.register\([^)]*\)/gi,
      'Promise.resolve()'
    );
    if (/<head[^>]*>/i.test(html)) {
      html = html.replace(
        /<head[^>]*>/i,
        (m) => `${m}\n${iphoneBridgeScript}\n${PREVIEW_BRIDGE_SCRIPT}\n${visualEditorScript}`
      );
    } else {
      html = `${iphoneBridgeScript}\n${PREVIEW_BRIDGE_SCRIPT}\n${visualEditorScript}\n${html}`;
    }
  } else {
    // Strip broken relative manifest reference when exporting pure single-file HTML
    // and inject standalone iPhone download bridge so "Scarica foto" & downloads work on iOS Safari.
    const standaloneBridge = buildIphoneDownloadBridgeScript({ hosted: false });
    html = html.replace(/<link[^>]*rel=["']manifest["'][^>]*>\s*/gi, '');
    if (/<head[^>]*>/i.test(html)) {
      html = html.replace(/<head[^>]*>/i, (m) => `${m}\n${standaloneBridge}`);
    } else {
      html = `${standaloneBridge}\n${html}`;
    }
  }

  return html;
}

export function buildVercelConfigJson(): string {
  return JSON.stringify(
    {
      rewrites: [
        { source: '/api/(.*)', destination: '/api/$1' },
        { source: '/(.*)', destination: '/index.html' },
      ],
      headers: [
        {
          source: '/sw.js',
          headers: [
            { key: 'Content-Type', value: 'application/javascript; charset=utf-8' },
            { key: 'Cache-Control', value: 'public, max-age=0, must-revalidate' },
            { key: 'Service-Worker-Allowed', value: '/' },
          ],
        },
        {
          source: '/manifest.json',
          headers: [
            { key: 'Content-Type', value: 'application/manifest+json; charset=utf-8' },
            { key: 'Cache-Control', value: 'public, max-age=0, must-revalidate' },
          ],
        },
        {
          source: '/manifest.webmanifest',
          headers: [
            { key: 'Content-Type', value: 'application/manifest+json; charset=utf-8' },
            { key: 'Cache-Control', value: 'public, max-age=0, must-revalidate' },
          ],
        },
        {
          source: '/pwa-192x192.png',
          headers: [
            { key: 'Content-Type', value: 'image/png' },
            { key: 'Cache-Control', value: 'public, max-age=86400' },
          ],
        },
        {
          source: '/pwa-512x512.png',
          headers: [
            { key: 'Content-Type', value: 'image/png' },
            { key: 'Cache-Control', value: 'public, max-age=86400' },
          ],
        },
        {
          source: '/pwa-maskable-512x512.png',
          headers: [
            { key: 'Content-Type', value: 'image/png' },
            { key: 'Cache-Control', value: 'public, max-age=86400' },
          ],
        },
        {
          source: '/apple-touch-icon.png',
          headers: [
            { key: 'Content-Type', value: 'image/png' },
            { key: 'Cache-Control', value: 'public, max-age=86400' },
          ],
        },
        {
          source: '/icon.svg',
          headers: [
            { key: 'Content-Type', value: 'image/svg+xml' },
            { key: 'Cache-Control', value: 'public, max-age=86400' },
          ],
        },
        {
          source: '/assets/(.*)',
          headers: [
            { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
          ],
        },
      ],
    },
    null,
    2
  );
}

export async function buildProjectZipBlob(
  project: Project,
  options: { includeVercelJson?: boolean } = {}
): Promise<Blob> {
  const zip = new JSZip();

  for (const file of project.files) {
    if (file.isBinary && file.content.startsWith('data:')) {
      zip.file(file.path, dataUrlToUint8Array(file.content));
    } else {
      zip.file(file.path, file.content);
    }
  }

  // Ensure Vercel/static hosts always find index.html at root
  const hasRootIndex = project.files.some((f) => f.path.toLowerCase() === 'index.html');
  if (!hasRootIndex) {
    const candidateHtml =
      project.files.find((f) => !f.isBinary && !f.path.includes('/') && /\.html?$/i.test(f.path)) ||
      project.files.find((f) => !f.isBinary && /(^|\/)index\.html?$/i.test(f.path)) ||
      project.files.find((f) => !f.isBinary && /\.html?$/i.test(f.path));
    if (candidateHtml) {
      zip.file('index.html', candidateHtml.content);
    }
  }

  if (options.includeVercelJson && !project.files.some((f) => f.path === 'vercel.json')) {
    zip.file('vercel.json', buildVercelConfigJson());
  }

  return zip.generateAsync({ type: 'blob' });
}
