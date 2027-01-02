import { assemblePreviewHtml } from './previewHtmlAssembler.ts';
import path from 'node:path';
import esbuild, { type Plugin } from 'esbuild';
import {
  MAX_FILES,
  IMAGE_EXTS,
  CODE_EXTS,
  KNOWN_RUNTIME_MAP,
  LUCIDE_RESOLVED_PATH,
  LUCIDE_EXPORT_SET,
  sanitizeVirtualPath,
  isSkippedForBundle,
  getExt,
  escapeScriptClose,
  escapeHtml,
  stripTailwindDirectivesForBrowser,
  resolveVirtualFile,
  resolveWithExtensions,
  type PreviewInputFile,
  type BundlePreviewResult,
} from './previewHelpers.ts';
import {
  collectNamedImports,
  buildFirebaseShim,
  buildMotionShim,
  buildSafeGenericStub,
  buildPreviewBridgeScript,
} from './previewShims.ts';

export type { PreviewInputFile, BundlePreviewResult };

export async function bundleReactPreview(
  projectName: string,
  rawFiles: PreviewInputFile[],
  options: { skipServerAssets?: boolean } = {}
): Promise<BundlePreviewResult> {
  const started = Date.now();
  const warnings: string[] = [];
  const stubbedSet = new Set<string>();

  if (!Array.isArray(rawFiles) || rawFiles.length === 0) {
    return {
      ok: false,
      error: 'Nessun file presente nel progetto.',
      warnings,
      stubbedPackages: [],
      durationMs: Date.now() - started,
    };
  }

  const fileMap = new Map<string, PreviewInputFile>();
  const cleanFiles: PreviewInputFile[] = [];

  for (const f of rawFiles.slice(0, MAX_FILES)) {
    const cleanPath = sanitizeVirtualPath(f.path);
    if (!cleanPath || typeof f.content !== 'string') continue;
    if (isSkippedForBundle(cleanPath)) continue;
    const entry: PreviewInputFile = {
      path: cleanPath,
      content: f.content,
      isBinary: Boolean(f.isBinary),
      mimeType: f.mimeType,
    };
    fileMap.set(cleanPath, entry);
    cleanFiles.push(entry);
  }

  // Locate index.html and entry script
  const indexFile = fileMap.get('index.html');
  let entryPath: string | null = null;
  let rootId = 'root';

  if (indexFile && !indexFile.isBinary) {
    const scriptMatch = indexFile.content.match(
      /<script[^>]*type=["']module["'][^>]*src=["']([^"']+)["'][^>]*>/i
    );
    if (scriptMatch) {
      entryPath = resolveVirtualFile(scriptMatch[1], 'index.html', fileMap);
    }
    const rootMatch = indexFile.content.match(/<div[^>]*\bid=["']([^"']+)["'][^>]*>\s*<\/div>/i);
    if (rootMatch) {
      rootId = rootMatch[1];
    }
  }

  if (!entryPath) {
    const fallbacks = [
      'src/main.tsx',
      'src/main.ts',
      'src/main.jsx',
      'src/main.js',
      'src/index.tsx',
      'src/index.ts',
      'main.tsx',
      'main.jsx',
      'index.tsx',
    ];
    for (const fb of fallbacks) {
      if (fileMap.has(fb)) {
        entryPath = fb;
        break;
      }
    }
  }

  let syntheticEntry: string | null = null;
  if (!entryPath) {
    const appFallback = ['src/App.tsx', 'src/App.jsx', 'App.tsx', 'App.jsx'].find((p) =>
      fileMap.has(p)
    );
    if (!appFallback) {
      return {
        ok: false,
        error: 'Non ho trovato il file di avvio (es. src/main.tsx o src/App.tsx).',
        warnings,
        stubbedPackages: [],
        durationMs: Date.now() - started,
      };
    }
    syntheticEntry = `
      import React from 'react';
      import { createRoot } from 'react-dom/client';
      import App from './${appFallback}';
      const rootEl = document.getElementById(${JSON.stringify(rootId)}) || document.body.appendChild(document.createElement('div'));
      createRoot(rootEl).render(React.createElement(App));
    `;
  }

  // Collect all CSS files (prioritizing src/index.css or styles referenced from index.html)
  const cssParts: string[] = [];
  let usesTailwind = false;
  const pkgFile = fileMap.get('package.json');
  if (pkgFile && !pkgFile.isBinary && /"tailwindcss"\s*:/.test(pkgFile.content)) {
    usesTailwind = true;
  }

  const orderedCss = cleanFiles
    .filter((f) => !f.isBinary && getExt(f.path) === 'css')
    .sort((a, b) => {
      const aIndex = /(^|\/)(index|globals|main)\.css$/i.test(a.path) ? 0 : 1;
      const bIndex = /(^|\/)(index|globals|main)\.css$/i.test(b.path) ? 0 : 1;
      return aIndex - bIndex || a.path.localeCompare(b.path);
    });

  for (const cf of orderedCss) {
    if (/@import\s+["']tailwindcss/i.test(cf.content)) {
      usesTailwind = true;
    }
    const stripped = stripTailwindDirectivesForBrowser(cf.content);
    if (stripped.trim()) {
      cssParts.push(`/* ${cf.path} */\n${stripped}`);
    }
  }

  // Pre-compute missing lucide-react icons so we can safely stub only unknown icon names
  const requestedLucideIcons = collectNamedImports(cleanFiles, (s) => s === 'lucide-react');
  const missingLucideIcons = Array.from(requestedLucideIcons).filter(
    (name) => !LUCIDE_EXPORT_SET.has(name)
  );

  // Build esbuild strictly in-memory virtual plugin
  const virtualPlugin: Plugin = {
    name: 'patchstudio-virtual-preview',
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => {
        const spec = args.path;

        // Real host runtime entry points (strict allowlist only)
        if (spec === '__ps_entry__') {
          return { path: '__ps_entry__', namespace: 'ps-virtual' };
        }
        if (spec === '__ps_real_lucide__') {
          return { path: LUCIDE_RESOLVED_PATH };
        }

        // Always keep the preview entry point inside the virtual filesystem (never read host disk)
        if (args.kind === 'entry-point') {
          return {
            path: syntheticEntry ? '__ps_entry__' : entryPath!,
            namespace: 'ps-virtual',
          };
        }

        // Allow internal resolution only inside real node_modules files
        if (
          args.namespace === 'file' &&
          args.resolveDir &&
          args.importer &&
          args.importer.includes('node_modules')
        ) {
          return null;
        }

        // Known React runtime packages
        const knownPath = KNOWN_RUNTIME_MAP.get(spec);
        if (knownPath) {
          return { path: knownPath };
        }

        // lucide-react (re-export real icons + safe stubs for any missing icon name)
        if (spec === 'lucide-react') {
          if (missingLucideIcons.length === 0) {
            return { path: LUCIDE_RESOLVED_PATH };
          }
          return { path: 'lucide-react', namespace: 'ps-shim' };
        }

        // Virtual / alias / relative project file lookup
        if (spec.startsWith('./') || spec.startsWith('../') || spec.startsWith('@/') || spec.startsWith('/')) {
          const importerVirtual = args.namespace === 'ps-virtual' ? args.importer : '';
          const resolved = resolveVirtualFile(spec, importerVirtual, fileMap);
          if (resolved) {
            return { path: resolved, namespace: 'ps-virtual' };
          }
          // Missing local asset/module: avoid breaking the whole preview for an optional image/css
          const ext = getExt(spec);
          if (ext === 'css' || IMAGE_EXTS.has(ext)) {
            return { path: spec, namespace: 'ps-missing-asset' };
          }
          return {
            errors: [{ text: `Modulo locale non trovato: "${spec}" (da ${importerVirtual || 'entry'})` }],
          };
        }

        // Built-in safe shims for common browser-app dependencies
        if (spec.startsWith('firebase/') || spec === 'firebase') {
          stubbedSet.add('Firebase');
          return { path: spec, namespace: 'ps-shim' };
        }
        if (spec === 'virtual:pwa-register' || spec === 'virtual:pwa-register/react') {
          stubbedSet.add('PWA');
          return { path: spec, namespace: 'ps-shim' };
        }
        if (spec === 'framer-motion' || spec === 'motion/react' || spec === 'motion') {
          return { path: spec, namespace: 'ps-shim' };
        }
        if (spec === 'clsx' || spec === 'classnames' || spec === 'tailwind-merge') {
          return { path: spec, namespace: 'ps-shim' };
        }

        // Unknown third-party package -> safe non-crashing stub
        const rootPkg = spec.startsWith('@') ? spec.split('/').slice(0, 2).join('/') : spec.split('/')[0];
        stubbedSet.add(rootPkg);
        return { path: spec, namespace: 'ps-shim' };
      });

      build.onLoad({ filter: /.*/, namespace: 'ps-missing-asset' }, (args) => {
        const ext = getExt(args.path);
        if (ext === 'css') return { contents: '', loader: 'js' };
        return {
          contents: `export default (typeof window !== 'undefined' && typeof window.__PS_GET_ASSET__ === 'function' ? window.__PS_GET_ASSET__(${JSON.stringify(args.path)}) : '');`,
          loader: 'js',
        };
      });

      build.onLoad({ filter: /.*/, namespace: 'ps-shim' }, (args) => {
        const spec = args.path;
        if (spec === 'lucide-react') {
          const fallbackExports = missingLucideIcons
            .map(
              (name) =>
                `export const ${name} = (props) => React.createElement('svg', { width: props?.size || 18, height: props?.size || 18, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, className: props?.className || '' });`
            )
            .join('\n');
          return {
            contents: `import React from 'react';\nexport * from '__ps_real_lucide__';\n${fallbackExports}`,
            loader: 'js',
          };
        }
        if (spec === 'clsx' || spec === 'classnames') {
          return {
            contents: `
              function toVal(x) {
                if (typeof x === 'string' || typeof x === 'number') return String(x);
                if (Array.isArray(x)) return x.map(toVal).filter(Boolean).join(' ');
                if (x && typeof x === 'object') return Object.keys(x).filter(k => x[k]).join(' ');
                return '';
              }
              export function clsx(...args) { return args.map(toVal).filter(Boolean).join(' '); }
              export default clsx;
            `,
            loader: 'js',
          };
        }
        if (spec === 'tailwind-merge') {
          return {
            contents: `
              export function twMerge(...args) { return args.flat().filter(Boolean).join(' '); }
              export default twMerge;
            `,
            loader: 'js',
          };
        }
        if (spec === 'virtual:pwa-register' || spec === 'virtual:pwa-register/react') {
          return {
            contents: `
              export function registerSW() { return () => {}; }
              export function useRegisterSW() {
                return { offlineReady: [false, () => {}], needRefresh: [false, () => {}], updateServiceWorker: () => {} };
              }
            `,
            loader: 'js',
          };
        }
        if (spec === 'framer-motion' || spec === 'motion/react' || spec === 'motion') {
          const names = collectNamedImports(cleanFiles, (s) => s === spec);
          return { contents: buildMotionShim(names), loader: 'js' };
        }
        if (spec.startsWith('firebase/') || spec === 'firebase') {
          const names = collectNamedImports(cleanFiles, (s) => s === spec);
          return { contents: buildFirebaseShim(spec, names), loader: 'js' };
        }
        const names = collectNamedImports(cleanFiles, (s) => s === spec);
        return { contents: buildSafeGenericStub(spec, names), loader: 'js' };
      });

      build.onLoad({ filter: /.*/, namespace: 'ps-virtual' }, (args) => {
        if (args.path === '__ps_entry__' && syntheticEntry) {
          return { contents: syntheticEntry, loader: 'tsx' };
        }
        const file = fileMap.get(args.path);
        if (!file) {
          return { errors: [{ text: `File virtuale mancante: ${args.path}` }] };
        }
        const ext = getExt(file.path);
        if (ext === 'css') {
          return { contents: 'export default "";', loader: 'js' };
        }
        if (IMAGE_EXTS.has(ext)) {
          if (file.isBinary && !file.content) {
            return {
              contents: `export default (typeof window !== 'undefined' && typeof window.__PS_GET_ASSET__ === 'function' ? window.__PS_GET_ASSET__(${JSON.stringify(file.path)}) : '');`,
              loader: 'js',
            };
          }
          const url = file.isBinary
            ? file.content
            : ext === 'svg'
              ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(file.content)}`
              : '';
          return {
            contents: `export default (typeof window !== 'undefined' && typeof window.__PS_GET_ASSET__ === 'function' && window.__PS_GET_ASSET__(${JSON.stringify(file.path)})) || ${JSON.stringify(url)};`,
            loader: 'js',
          };
        }
        if (ext === 'json') {
          return { contents: file.content, loader: 'json' };
        }
        const loader =
          ext === 'tsx'
            ? 'tsx'
            : ext === 'ts'
              ? 'ts'
              : ext === 'jsx'
                ? 'jsx'
                : 'js';
        return {
          contents: file.content,
          loader,
        };
      });
    },
  };

  const veidFile = fileMap.get('VEid');
  let veidCode = '';
  let veidIso = '';
  if (veidFile && !veidFile.isBinary) {
    const codeMatch = veidFile.content.match(/Codice VEid:\s*(\d{8,14})/i);
    if (codeMatch) veidCode = codeMatch[1];
    const isoMatch = veidFile.content.match(/(?:Data\/Ora \(ISO\)|Aggiornato il):\s*([^\r\n]+)/i);
    if (isoMatch) veidIso = isoMatch[1].trim();
  }

  try {
    const result = await esbuild.build({
      entryPoints: [syntheticEntry ? '__ps_entry__' : entryPath!],
      bundle: true,
      write: false,
      format: 'iife',
      platform: 'browser',
      target: ['es2020'],
      jsx: 'automatic',
      minify: false,
      sourcemap: false,
      logLevel: 'silent',
      define: {
        'process.env.NODE_ENV': '"production"',
        'import.meta.env': '{}',
        'import.meta.env.DEV': 'false',
        'import.meta.env.PROD': 'true',
        'import.meta.env.MODE': '"preview"',
        __VEID_CODE__: JSON.stringify(veidCode),
        __VEID_ISO__: JSON.stringify(veidIso),
      },
      plugins: [virtualPlugin],
    });

    const jsOutput = result.outputFiles?.[0]?.text || '';
    const html = assemblePreviewHtml({
      projectName,
      indexFile,
      cleanFiles,
      usesTailwind,
      skipServerAssets: Boolean(options.skipServerAssets),
      jsOutput,
      cssParts,
      rootId,
    });

    const stubbedPackages = Array.from(stubbedSet);
    if (stubbedPackages.length > 0) {
      warnings.push(`Modalità locale: simulati ${stubbedPackages.join(', ')}`);
    }

    return {
      ok: true,
      html,
      warnings,
      stubbedPackages,
      durationMs: Date.now() - started,
    };
  } catch (err) {
    const esErr = err as { errors?: Array<{ text: string; location?: { file: string; line: number; column: number } }> };
    const detail =
      Array.isArray(esErr.errors) && esErr.errors.length > 0
        ? esErr.errors
            .slice(0, 4)
            .map((e) => {
              const loc = e.location ? `${e.location.file}:${e.location.line}:${e.location.column} — ` : '';
              return `${loc}${e.text}`;
            })
            .join('\n')
        : err instanceof Error
          ? err.message
          : 'Errore durante la compilazione dell’anteprima.';

    return {
      ok: false,
      error: detail,
      warnings,
      stubbedPackages: Array.from(stubbedSet),
      durationMs: Date.now() - started,
    };
  }
}
