import { ProjectFile } from '../types';
import { countLines } from './patchEngine';

function normalizeRef(ref: string): string {
  return ref.replace(/\\/g, '/').replace(/^\.?\//, '').toLowerCase();
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildVitePreviewFallback(files: ProjectFile[], titleFallback: string): string {
  const indexFile = files.find((f) => normalizeRef(f.path) === 'index.html' && !f.isBinary);
  const titleMatch = indexFile?.content.match(/<title[^>]*>([^<]+)<\/title>/i);
  const title = (titleMatch?.[1] || titleFallback).trim();

  const stack = new Set<string>();
  const components: string[] = [];
  const utils: string[] = [];
  const configs: string[] = [];
  const dbFiles: string[] = [];
  const assets: string[] = [];
  let totalLines = 0;

  for (const f of files) {
    const p = normalizeRef(f.path);
    const lower = p.toLowerCase();
    // Skip internal AI workspace artifacts from the fallback summary card
    if (
      /(^|\/)\.(aistudio|tempmediastorage|system_generated|git|cache)(\/|$)|(^|\/)(__macosx|node_modules)(\/|$)/.test(
        lower
      )
    ) {
      continue;
    }
    if (!f.isBinary && f.content) {
      totalLines += countLines(f.content);
    }
    if (lower.endsWith('.tsx') || lower.endsWith('.jsx')) {
      stack.add('React');
      if (/component|modal|bar|panel|card|dialog|view|page/i.test(p) || lower.endsWith('app.tsx')) {
        components.push(p);
      } else {
        utils.push(p);
      }
    } else if (lower.endsWith('.ts') && !lower.includes('vite.config')) {
      stack.add('TypeScript');
      utils.push(p);
    } else if (lower.endsWith('.rules') || /firebase-(blueprint|applet-config|config)\.json$/i.test(lower)) {
      stack.add('Firebase');
      dbFiles.push(p);
    } else if (f.isBinary || /\.(png|jpg|jpeg|webp|svg|ico)$/i.test(lower)) {
      assets.push(p);
    } else if (/(package|tsconfig|vercel|metadata)\.json|vite\.config|\.(env|gitignore)/i.test(lower)) {
      configs.push(p);
    }
    if (lower.includes('vite.config')) stack.add('Vite');
    if (lower.includes('sw.js') || lower.includes('manifest')) stack.add('PWA');
    if (lower.includes('vercel.json')) stack.add('Vercel');
  }

  const pkg = files.find((f) => normalizeRef(f.path) === 'package.json' && !f.isBinary);
  if (pkg) {
    if (pkg.content.includes('tailwindcss')) stack.add('Tailwind CSS');
    if (pkg.content.includes('firebase')) stack.add('Firebase');
    if (pkg.content.includes('lucide-react')) stack.add('Lucide');
    if (pkg.content.includes('vite-plugin-pwa')) stack.add('PWA');
  }

  const renderList = (items: string[], emptyLabel: string) =>
    items.length === 0
      ? `<li class="empty">${escapeHtml(emptyLabel)}</li>`
      : items
          .slice(0, 12)
          .map((item) => `<li><code>${escapeHtml(item)}</code></li>`)
          .join('') +
        (items.length > 12 ? `<li class="more">+${items.length - 12} altri file</li>` : '');

  const stackBadges = Array.from(stack)
    .map((s) => `<span class="badge">${escapeHtml(s)}</span>`)
    .join('');

  return `<!doctype html>
<html lang="it">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  :root { color-scheme: dark light; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 28px 20px;
    font-family: Inter, ui-sans-serif, system-ui, -apple-system, sans-serif;
    background: #0d1118;
    color: #e6ecf5;
    min-height: 100vh;
  }
  .wrap { max-width: 760px; margin: 0 auto; }
  .hero {
    border: 1px solid #243044;
    background: #131924;
    border-radius: 16px;
    padding: 22px;
    margin-bottom: 16px;
  }
  h1 { margin: 0 0 8px; font-size: 22px; letter-spacing: -0.02em; color: #fff; }
  p.lead { margin: 0 0 14px; color: #9db0ca; font-size: 13px; line-height: 1.55; }
  .badges { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 14px; }
  .badge {
    font-size: 11px;
    font-weight: 600;
    padding: 3px 9px;
    border-radius: 999px;
    background: #1a2842;
    color: #7ab3ff;
    border: 1px solid #2b4570;
  }
  .stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; }
  .stat {
    background: #0d121c;
    border: 1px solid #212c3e;
    border-radius: 12px;
    padding: 12px;
  }
  .stat .num { font-size: 18px; font-weight: 700; color: #fff; font-variant-numeric: tabular-nums; }
  .stat .lbl { font-size: 11px; color: #8b9eb8; margin-top: 2px; }
  .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; }
  .card {
    border: 1px solid #232d3f;
    background: #131924;
    border-radius: 14px;
    padding: 14px 16px;
  }
  .card h2 {
    margin: 0 0 10px;
    font-size: 12px;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: #8ba3c7;
  }
  ul { margin: 0; padding: 0; list-style: none; }
  li {
    padding: 4px 0;
    font-size: 12px;
    color: #dbe4f2;
    border-bottom: 1px solid rgba(255,255,255,0.05);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  li:last-child { border-bottom: none; }
  li code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 11px; }
  li.empty, li.more { color: #7e92ad; font-style: italic; }
  .note {
    margin-top: 16px;
    padding: 12px 14px;
    border-radius: 12px;
    border: 1px solid #284266;
    background: #112036;
    font-size: 12px;
    line-height: 1.5;
    color: #b7d2f7;
  }
  @media (prefers-color-scheme: light) {
    body { background: #f4f7fb; color: #162033; }
    .hero, .card { background: #fff; border-color: #dce3ee; }
    h1, .stat .num { color: #0f172a; }
    p.lead, .stat .lbl, .card h2 { color: #52627a; }
    .stat { background: #f8fafd; border-color: #e3e8f0; }
    li { color: #1e293b; border-bottom-color: #eef2f6; }
    .badge { background: #e8f1ff; color: #1d4ed8; border-color: #bfdbfe; }
    .note { background: #eff6ff; border-color: #bfdbfe; color: #1e3a8a; }
  }
</style>
</head>
<body>
  <div class="wrap">
    <div class="hero">
      <h1>${escapeHtml(title)}</h1>
      <p class="lead">
        Progetto React / TypeScript / Vite riconosciuto: questo tipo di app richiede compilazione locale (<code>npm run build</code>) per girare nel browser. Puoi comunque modificarla, ispezionarla con Studio Codice e applicare patch complete qui dentro.
      </p>
      <div class="badges">${stackBadges || '<span class="badge">Web App</span>'}</div>
      <div class="stats">
        <div class="stat"><div class="num">${files.length}</div><div class="lbl">File nel progetto</div></div>
        <div class="stat"><div class="num">${totalLines.toLocaleString('it-IT')}</div><div class="lbl">Righe di codice</div></div>
        <div class="stat"><div class="num">${components.length + utils.length}</div><div class="lbl">Moduli sorgente</div></div>
      </div>
    </div>
    <div class="grid">
      <div class="card">
        <h2>Componenti &amp; UI (${components.length})</h2>
        <ul>${renderList(components, 'Nessun componente trovato')}</ul>
      </div>
      <div class="card">
        <h2>Logica &amp; Utilità (${utils.length})</h2>
        <ul>${renderList(utils, 'Nessun modulo extra')}</ul>
      </div>
      <div class="card">
        <h2>Database &amp; Regole (${dbFiles.length})</h2>
        <ul>${renderList(dbFiles, 'Nessun file DB/regole')}</ul>
      </div>
      <div class="card">
        <h2>Config &amp; Asset (${configs.length + assets.length})</h2>
        <ul>${renderList([...configs, ...assets], 'Nessun asset/config')}</ul>
      </div>
    </div>
    <div class="note">
      Per eseguirla dal vivo, esporta lo <strong>ZIP completo</strong> oppure inviala su <strong>GitHub / Vercel</strong> dalla barra in alto.
    </div>
  </div>
</body>
</html>`;
}
