import {
  IMAGE_EXTS,
  escapeHtml,
  escapeScriptClose,
  getExt,
  type PreviewInputFile,
} from './previewHelpers.ts';
import { buildPreviewBridgeScript } from './previewShims.ts';

export function assemblePreviewHtml(params: {
  projectName: string;
  indexFile: PreviewInputFile | undefined;
  cleanFiles: PreviewInputFile[];
  usesTailwind: boolean;
  skipServerAssets: boolean;
  jsOutput: string;
  cssParts: string[];
  rootId: string;
}): string {
  const { projectName, indexFile, cleanFiles, usesTailwind, skipServerAssets, jsOutput, cssParts, rootId } = params;
  const options = { skipServerAssets };
    const titleMatch = indexFile?.content.match(/<title[^>]*>([^<]+)<\/title>/i);
    const title = (titleMatch?.[1] || projectName || 'Anteprima App').trim();

    // Preserve Google Fonts links, icon links, and html/body classes from uploaded index.html
    const fontLinks = indexFile
      ? Array.from(
          indexFile.content.matchAll(/<link[^>]+href=["']https?:\/\/fonts\.(?:googleapis|gstatic)\.com[^"']+["'][^>]*>/gi)
        )
          .map((m) => m[0])
          .join('\n')
      : '';
    const iconLinks = indexFile
      ? Array.from(
          indexFile.content.matchAll(/<link[^>]+rel=["'][^"']*icon[^"']*["'][^>]*>/gi)
        )
          .map((m) => m[0])
          .join('\n')
      : '';
    const htmlClassMatch = indexFile?.content.match(/<html[^>]*class=["']([^"']+)["']/i);
    const bodyClassMatch = indexFile?.content.match(/<body[^>]*class=["']([^"']+)["']/i);

    const tailwindTag = usesTailwind
      ? `<script src="https://cdn.tailwindcss.com"></script>
<script>try{tailwind.config={darkMode:'class'};}catch(e){}</script>`
      : '';

    let assetPatcherScript = '';
    if (!options.skipServerAssets) {
      const assetMap: Record<string, string> = {};
      for (const f of cleanFiles) {
        const ext = getExt(f.path);
        if (!IMAGE_EXTS.has(ext)) continue;
        const url = f.isBinary
          ? f.content
          : ext === 'svg'
            ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(f.content)}`
            : '';
        if (!url) continue;
        assetMap[f.path] = url;
        assetMap['/' + f.path] = url;
        assetMap['./' + f.path] = url;
        if (f.path.startsWith('public/')) {
          const stripped = f.path.slice('public/'.length);
          assetMap[stripped] = url;
          assetMap['/' + stripped] = url;
          assetMap['./' + stripped] = url;
        }
      }

      if (Object.keys(assetMap).length > 0) {
        assetPatcherScript = `<script>
window.__PS_ASSETS__ = ${escapeScriptClose(JSON.stringify(assetMap))};
window.__PS_GET_ASSET__ = function(raw){
  if (!raw) return '';
  var s = String(raw).trim().split('?')[0].split('#')[0].replace(/\\\\/g, '/');
  var k = s.replace(/^\\.\\//, '');
  var noSlash = k.replace(/^\\/+/, '');
  return window.__PS_ASSETS__[s] || window.__PS_ASSETS__[k] || window.__PS_ASSETS__[noSlash] || window.__PS_ASSETS__['/' + noSlash] || '';
};
(function(){
  function fixImg(el){
    if (!el || !el.getAttribute) return;
    var s = el.getAttribute('src');
    if (!s || /^(https?:|data:|blob:)/i.test(s)) return;
    var mapped = window.__PS_GET_ASSET__(s);
    if (mapped) el.setAttribute('src', mapped);
  }
  var mo = new MutationObserver(function(muts){
    muts.forEach(function(m){
      if (m.type === 'attributes' && m.target.tagName === 'IMG') fixImg(m.target);
      m.addedNodes.forEach(function(n){
        if (n.nodeType !== 1) return;
        if (n.tagName === 'IMG') fixImg(n);
        if (n.querySelectorAll) n.querySelectorAll('img').forEach(fixImg);
      });
    });
  });
  function start(){
    document.querySelectorAll('img').forEach(fixImg);
    mo.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
</script>`;
      }
    }

    const html = `<!doctype html>
<html lang="it"${htmlClassMatch ? ` class="${escapeHtml(htmlClassMatch[1])}"` : ''}>
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escapeHtml(title)}</title>
${buildPreviewBridgeScript()}
${fontLinks}
${iconLinks}
${tailwindTag}
<style>
${cssParts.join('\n\n')}
</style>
${assetPatcherScript}
<!--__PS_ASSETS_INJECT__-->
</head>
<body${bodyClassMatch ? ` class="${escapeHtml(bodyClassMatch[1])}"` : ''}>
<div id="${escapeHtml(rootId)}"></div>
<script>
try {
${escapeScriptClose(jsOutput)}
} catch (err) {
  console.error(err);
  var r = document.getElementById(${JSON.stringify(rootId)}) || document.body;
  r.innerHTML = '<div style="padding:20px;font-family:system-ui,sans-serif;background:#1a0f14;color:#fecdd3;min-height:100vh;">' +
    '<h2 style="margin:0 0 8px;font-size:16px;">Errore in esecuzione nell\\u2019anteprima</h2>' +
    '<pre style="white-space:pre-wrap;font-size:12px;opacity:.9;">' + String(err && err.stack ? err.stack : err) + '</pre></div>';
}
</script>
</body>
</html>`;


  return html;
}
