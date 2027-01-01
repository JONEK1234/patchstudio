import { ProjectFile } from '../types';

export const PREVIEW_ASSETS_PLACEHOLDER = '<!--__PS_ASSETS_INJECT__-->';

const IMAGE_EXTS = new Set([
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'ico', 'avif', 'bmp',
]);

function getExt(p: string): string {
  const base = p.split('/').pop() || p;
  const idx = base.lastIndexOf('.');
  return idx > 0 ? base.slice(idx + 1).toLowerCase() : '';
}

function escapeScriptClose(js: string): string {
  return js.replace(/<\/script>/gi, '<\\/script>');
}

function registerPathAliases(
  indexMap: Record<string, number>,
  rawPath: string,
  idx: number
): void {
  const clean = rawPath.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  const variants = new Set<string>([clean, `/${clean}`, `./${clean}`]);

  if (clean.toLowerCase().startsWith('public/')) {
    const stripped = clean.slice('public/'.length);
    variants.add(stripped);
    variants.add(`/${stripped}`);
    variants.add(`./${stripped}`);
  }

  // Register decoded, encoded, and space/underscore variants for resilient lookup
  for (const v of Array.from(variants)) {
    variants.add(v.toLowerCase());
    try {
      const dec = decodeURIComponent(v);
      variants.add(dec);
      variants.add(dec.toLowerCase());
    } catch {
      // ignore malformed URI sequence
    }
    try {
      const enc = encodeURI(v);
      variants.add(enc);
      variants.add(enc.toLowerCase());
    } catch {
      // ignore
    }
    if (v.includes('_')) {
      variants.add(v.replace(/_/g, ' '));
      variants.add(v.replace(/_/g, ' ').toLowerCase());
    }
  }

  for (const key of variants) {
    if (key && indexMap[key] === undefined) {
      indexMap[key] = idx;
    }
  }
}

/**
 * Builds an inline <script> that stores each project image ONCE in memory (indexed deduplication)
 * and rewrites <img>, <source>, <link rel="icon">, and CSS url(...) references at runtime inside
 * the sandboxed preview iframe—without sending multi-MB base64 payloads over HTTP.
 */
export function buildClientAssetScript(files: ProjectFile[]): string {
  const dataList: string[] = [];
  const indexMap: Record<string, number> = Object.create(null);

  for (const f of files) {
    const norm = f.path.replace(/\\/g, '/').toLowerCase();
    if (
      /(^|\/)\.aistudio(\/|$)/.test(norm) ||
      /(^|\/)\.tempmediastorage(\/|$)/.test(norm) ||
      /(^|\/)\.system_generated(\/|$)/.test(norm) ||
      /(^|\/)node_modules(\/|$)/.test(norm)
    ) {
      continue;
    }

    const ext = getExt(f.path);
    if (!IMAGE_EXTS.has(ext)) continue;

    let url = '';
    if (f.isBinary && f.content.startsWith('data:')) {
      url = f.content;
    } else if (!f.isBinary && ext === 'svg' && f.content.trim()) {
      url = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(f.content)}`;
    } else if (!f.isBinary && f.content.startsWith('data:')) {
      url = f.content;
    }

    if (!url) continue;

    const idx = dataList.length;
    dataList.push(url);
    registerPathAliases(indexMap, f.path, idx);
  }

  if (dataList.length === 0) {
    return `<script>window.__PS_GET_ASSET__ = function(){ return ''; };</script>`;
  }

  return `<script>
(function(){
  var DATA = ${escapeScriptClose(JSON.stringify(dataList))};
  var IDX = ${escapeScriptClose(JSON.stringify(indexMap))};

  function resolveAsset(raw){
    if (!raw || typeof raw !== 'string') return '';
    var trimmed = raw.trim();
    if (!trimmed || /^(https?:|data:|blob:|mailto:|tel:|#)/i.test(trimmed)) return '';
    var clean = trimmed.split('?')[0].split('#')[0].replace(/\\\\/g, '/');
    var stripped = clean.replace(/^\\.\\//, '').replace(/^\\/+/, '');
    var candidates = [clean, stripped, '/' + stripped, './' + stripped, stripped.toLowerCase(), '/' + stripped.toLowerCase()];
    try {
      var dec = decodeURIComponent(stripped);
      candidates.push(dec, '/' + dec, dec.toLowerCase(), '/' + dec.toLowerCase());
    } catch (e) {}
    if (stripped.indexOf(' ') !== -1) {
      var us = stripped.replace(/\\s+/g, '_');
      candidates.push(us, '/' + us, us.toLowerCase(), '/' + us.toLowerCase());
    }
    for (var i = 0; i < candidates.length; i++) {
      var c = candidates[i];
      if (Object.prototype.hasOwnProperty.call(IDX, c)) {
        return DATA[IDX[c]] || '';
      }
    }
    // Basename fallback only when path looks like a local asset
    if (/\\.(png|jpe?g|webp|gif|svg|ico|avif|bmp)$/i.test(stripped)) {
      var base = stripped.split('/').pop().toLowerCase();
      var keys = Object.keys(IDX);
      for (var j = 0; j < keys.length; j++) {
        var k = keys[j];
        if (k.length >= base.length && (k === base || k.endsWith('/' + base))) {
          return DATA[IDX[k]] || '';
        }
      }
    }
    return '';
  }

  window.__PS_GET_ASSET__ = resolveAsset;
  window.__PS_ASSETS__ = new Proxy({}, {
    get: function(_t, prop){
      return typeof prop === 'string' ? resolveAsset(prop) : '';
    }
  });

  function rewriteCssUrls(css){
    if (!css || css.indexOf('url(') === -1) return css;
    return css.replace(/url\\(\\s*(['"]?)([^'")]+)\\1\\s*\\)/gi, function(full, _q, ref){
      var resolved = resolveAsset(ref);
      return resolved ? 'url("' + resolved + '")' : full;
    });
  }

  var origSetAttr = Element.prototype.setAttribute;
  function applyAttrFix(el, attr){
    if (!el || !el.getAttribute) return;
    var val = el.getAttribute(attr);
    if (!val) return;
    if (attr === 'style') {
      if (val.indexOf('url(') !== -1) {
        var bgMatch = val.match(/url\\(\\s*['"]?([^'")]+)['"]?\\s*\\)/i);
        if (bgMatch && bgMatch[1] && !/^(https?:|data:|blob:)/i.test(bgMatch[1].trim()) && !el.getAttribute('data-ps-orig-bg')) {
          origSetAttr.call(el, 'data-ps-orig-bg', bgMatch[1].trim());
        }
        var nextStyle = rewriteCssUrls(val);
        if (nextStyle !== val) origSetAttr.call(el, 'style', nextStyle);
      }
      return;
    }
    if (attr === 'srcset') {
      var nextSet = val.split(',').map(function(part){
        var p = part.trim();
        var sp = p.split(/\\s+/);
        var u = resolveAsset(sp[0]);
        if (u) sp[0] = u;
        return sp.join(' ');
      }).join(', ');
      if (nextSet !== val) origSetAttr.call(el, 'srcset', nextSet);
      return;
    }
    var mapped = resolveAsset(val);
    if (mapped && mapped !== val) {
      if (attr === 'src' && !el.getAttribute('data-ps-orig-src')) {
        origSetAttr.call(el, 'data-ps-orig-src', val);
      }
      origSetAttr.call(el, attr, mapped);
    }
  }

  function fixEl(el){
    if (!el || el.nodeType !== 1) return;
    var tag = el.tagName;
    if (tag === 'IMG') {
      applyAttrFix(el, 'src');
      applyAttrFix(el, 'srcset');
    } else if (tag === 'SOURCE') {
      applyAttrFix(el, 'src');
      applyAttrFix(el, 'srcset');
    } else if (tag === 'LINK') {
      var rel = (el.getAttribute('rel') || '').toLowerCase();
      if (rel.indexOf('icon') !== -1) applyAttrFix(el, 'href');
    } else if (tag === 'STYLE') {
      var txt = el.textContent || '';
      if (txt.indexOf('url(') !== -1) {
        var nextTxt = rewriteCssUrls(txt);
        if (nextTxt !== txt) el.textContent = nextTxt;
      }
    }
    if (el.getAttribute && el.getAttribute('style')) {
      applyAttrFix(el, 'style');
    }
  }

  // Patch HTMLImageElement.prototype.src so React property assignments resolve immediately
  try {
    var imgProto = window.HTMLImageElement && window.HTMLImageElement.prototype;
    var srcDesc = imgProto && Object.getOwnPropertyDescriptor(imgProto, 'src');
    if (srcDesc && srcDesc.set && srcDesc.get) {
      Object.defineProperty(imgProto, 'src', {
        configurable: true,
        enumerable: srcDesc.enumerable,
        get: function(){ return srcDesc.get.call(this); },
        set: function(v){
          var mapped = typeof v === 'string' ? resolveAsset(v) : '';
          if (mapped && typeof v === 'string' && !this.getAttribute('data-ps-orig-src')) {
            try { origSetAttr.call(this, 'data-ps-orig-src', v); } catch (_e) {}
          }
          return srcDesc.set.call(this, mapped || v);
        }
      });
    }
  } catch (e) {}

  function scanTree(root){
    if (!root) return;
    if (root.nodeType === 1) fixEl(root);
    if (root.querySelectorAll) {
      root.querySelectorAll('img,source,link[rel*="icon"],style,[style*="url("]').forEach(fixEl);
    }
  }

  var mo = new MutationObserver(function(muts){
    for (var i = 0; i < muts.length; i++) {
      var m = muts[i];
      if (m.type === 'attributes') {
        fixEl(m.target);
      } else if (m.addedNodes) {
        for (var j = 0; j < m.addedNodes.length; j++) {
          scanTree(m.addedNodes[j]);
        }
      }
    }
  });

  var observerStarted = false;
  function startObserver(){
    scanTree(document.documentElement);
    if (observerStarted) return;
    observerStarted = true;
    mo.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['src', 'srcset', 'href', 'style']
    });
  }

  startObserver();
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function(){
      scanTree(document.documentElement);
    });
  }
})();
</script>`;
}

/**
 * Strips heavy binary image contents before posting files to /api/preview/bundle,
 * while preserving every file path/metadata so imports resolve cleanly via window.__PS_GET_ASSET__.
 */
export function prepareFilesForServerBundle(files: ProjectFile[]): Array<{
  path: string;
  content: string;
  isBinary: boolean;
  mimeType?: string;
}> {
  const result: Array<{
    path: string;
    content: string;
    isBinary: boolean;
    mimeType?: string;
  }> = [];

  for (const f of files) {
    const lower = f.path.toLowerCase();
    if (
      /(^|\/)\.aistudio(\/|$)/.test(lower) ||
      /(^|\/)\.tempmediastorage(\/|$)/.test(lower) ||
      /(^|\/)\.system_generated(\/|$)/.test(lower) ||
      /(^|\/)node_modules(\/|$)/.test(lower) ||
      /(^|\/)\.git(\/|$)/.test(lower) ||
      /(^|\/)(bun\.lockb?|package-lock\.json|yarn\.lock|pnpm-lock\.yaml)$/.test(lower)
    ) {
      continue;
    }

    const ext = getExt(f.path);
    const isBinaryImage = Boolean(f.isBinary) || (IMAGE_EXTS.has(ext) && ext !== 'svg');
    const isLargeSvg = ext === 'svg' && f.content.length > 60_000;

    if (isBinaryImage || isLargeSvg) {
      result.push({
        path: f.path,
        content: '',
        isBinary: true,
        mimeType: f.mimeType,
      });
    } else {
      result.push({
        path: f.path,
        content: f.content,
        isBinary: Boolean(f.isBinary),
        mimeType: f.mimeType,
      });
    }
  }

  return result;
}
