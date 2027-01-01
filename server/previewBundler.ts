import { createRequire } from 'node:module';
import path from 'node:path';
import esbuild, { type Plugin } from 'esbuild';

export interface PreviewInputFile {
  path: string;
  content: string;
  isBinary?: boolean;
  mimeType?: string;
}

export interface BundlePreviewResult {
  ok: boolean;
  html?: string;
  error?: string;
  warnings: string[];
  stubbedPackages: string[];
  durationMs: number;
}

const MAX_FILES = 500;
const RUNTIME_REQUIRE = createRequire(import.meta.url);

const IMAGE_EXTS = new Set([
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'svg', 'ico', 'avif', 'bmp',
]);

const CODE_EXTS = ['.tsx', '.ts', '.jsx', '.js', '.mjs', '.cjs'];

const KNOWN_RUNTIME_MAP = new Map<string, string>([
  ['react', RUNTIME_REQUIRE.resolve('react')],
  ['react-dom', RUNTIME_REQUIRE.resolve('react-dom')],
  ['react-dom/client', RUNTIME_REQUIRE.resolve('react-dom/client')],
  ['react/jsx-runtime', RUNTIME_REQUIRE.resolve('react/jsx-runtime')],
  ['react/jsx-dev-runtime', RUNTIME_REQUIRE.resolve('react/jsx-dev-runtime')],
  ['scheduler', RUNTIME_REQUIRE.resolve('scheduler')],
]);

const LUCIDE_RESOLVED_PATH = RUNTIME_REQUIRE.resolve('lucide-react');

function getLucideExports(): Set<string> {
  try {
    // Load the CJS export keys once so we know which icons truly exist in the installed version
    const mod = RUNTIME_REQUIRE('lucide-react') as Record<string, unknown>;
    return new Set(Object.keys(mod));
  } catch {
    return new Set();
  }
}

const LUCIDE_EXPORT_SET = getLucideExports();

function sanitizeVirtualPath(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .trim()
    .split('?')[0]
    .split('#')[0]
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('\0')) return null;
  if (cleaned.split('/').some((seg) => seg === '..' || seg === '.' || seg === '')) return null;
  return cleaned;
}

function isSkippedForBundle(p: string): boolean {
  const lower = p.toLowerCase();
  return (
    /(^|\/)\.aistudio(\/|$)/.test(lower) ||
    /(^|\/)\.tempmediastorage(\/|$)/.test(lower) ||
    /(^|\/)\.system_generated(\/|$)/.test(lower) ||
    /(^|\/)node_modules(\/|$)/.test(lower) ||
    /(^|\/)\.git(\/|$)/.test(lower) ||
    /(^|\/)(dist|build)(\/|$)/.test(lower) ||
    lower.endsWith('.d.ts') ||
    /(^|\/)vite\.config\./.test(lower) ||
    /(^|\/)postcss\.config\./.test(lower) ||
    /(^|\/)tailwind\.config\./.test(lower) ||
    /(^|\/)server\.(ts|js|mjs|cjs)$/.test(lower) ||
    /(^|\/)workbox-[a-z0-9_-]+\.js$/.test(lower) ||
    /(^|\/)registersw\.js$/.test(lower)
  );
}

function getExt(p: string): string {
  const base = p.split('/').pop() || p;
  const idx = base.lastIndexOf('.');
  return idx > 0 ? base.slice(idx + 1).toLowerCase() : '';
}

function escapeScriptClose(js: string): string {
  return js.replace(/<\/script>/gi, '<\\/script>');
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function stripTailwindDirectivesForBrowser(css: string): string {
  return css
    .replace(/@import\s+["']tailwindcss["']\s*;/gi, '')
    .replace(/@import\s+["']tailwindcss\/[^"']+["']\s*;/gi, '')
    .replace(/@custom-variant\s+[^;]+;/gi, '')
    .replace(/@source\s+[^;]+;/gi, '')
    .replace(/@plugin\s+[^;]+;/gi, '')
    .replace(/@theme(?:\s+inline)?\s*\{/gi, ':root {');
}

/**
 * Resolves a relative/alias specifier against the in-memory virtual project files.
 */
function resolveVirtualFile(
  specifier: string,
  importerPath: string,
  fileMap: Map<string, PreviewInputFile>
): string | null {
  const cleanSpec = specifier.split('?')[0].split('#')[0];
  let candidate: string;

  if (cleanSpec.startsWith('@/')) {
    candidate = cleanSpec.slice(2);
    if (!fileMap.has(candidate) && !fileMap.has(`src/${candidate}`)) {
      // Vite templates often map @/ to repo root or src/
      const srcTry = resolveWithExtensions(`src/${candidate}`, fileMap);
      if (srcTry) return srcTry;
    }
  } else if (cleanSpec.startsWith('/')) {
    candidate = cleanSpec.replace(/^\/+/, '');
    if (candidate.startsWith('public/')) {
      candidate = candidate.slice('public/'.length);
    }
  } else if (cleanSpec.startsWith('./') || cleanSpec.startsWith('../')) {
    const dir = importerPath ? path.posix.dirname(importerPath) : '';
    candidate = path.posix.normalize(dir ? path.posix.join(dir, cleanSpec) : cleanSpec);
  } else {
    return null;
  }

  return resolveWithExtensions(candidate, fileMap);
}

function resolveWithExtensions(
  base: string,
  fileMap: Map<string, PreviewInputFile>
): string | null {
  const cleaned = sanitizeVirtualPath(base);
  if (!cleaned) return null;

  const tryKeys = [
    cleaned,
    `public/${cleaned}`,
    ...CODE_EXTS.map((ext) => `${cleaned}${ext}`),
    ...CODE_EXTS.map((ext) => `${cleaned}/index${ext}`),
    `${cleaned}.json`,
  ];

  for (const key of tryKeys) {
    if (fileMap.has(key)) return key;
  }

  // Case-insensitive fallback for mismatched import casing
  const lowerTarget = cleaned.toLowerCase();
  for (const existing of fileMap.keys()) {
    const el = existing.toLowerCase();
    if (el === lowerTarget || el === `public/${lowerTarget}`) return existing;
    for (const ext of CODE_EXTS) {
      if (el === `${lowerTarget}${ext}` || el === `${lowerTarget}/index${ext}`) return existing;
    }
  }

  return null;
}

/**
 * Scans project code to collect named imports requested from a specific bare package
 * so our safe fallback stubs can export exact matching symbols without breaking static ES imports.
 */
function collectNamedImports(files: PreviewInputFile[], pkgMatch: (spec: string) => boolean): Set<string> {
  const names = new Set<string>();
  const importRegex = /import\s+(?:type\s+)?([\s\S]*?)\s+from\s+['"]([^'"]+)['"]/g;

  for (const f of files) {
    if (f.isBinary || !/\.(ts|tsx|js|jsx|mjs|cjs)$/i.test(f.path)) continue;
    let m: RegExpExecArray | null;
    while ((m = importRegex.exec(f.content)) !== null) {
      const spec = m[2];
      if (!pkgMatch(spec)) continue;
      const clause = m[1].trim();
      if (clause.startsWith('type ')) continue;
      const braceMatch = /\{([\s\S]*?)\}/.exec(clause);
      if (braceMatch) {
        const inner = braceMatch[1];
        inner.split(',').forEach((part) => {
          const clean = part.trim();
          if (!clean || /^type\s+/.test(clean)) return;
          const orig = clean.split(/\s+as\s+/)[0].trim();
          if (/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(orig)) {
            names.add(orig);
          }
        });
      }
    }
  }
  return names;
}

function buildFirebaseShim(spec: string, requestedNames: Set<string>): string {
  if (spec === 'firebase/app') {
    const base = `
      const __apps = [];
      export function initializeApp(cfg) { const a = { name: '[DEFAULT]', options: cfg || {} }; if (!__apps.length) __apps.push(a); return a; }
      export function getApps() { return __apps.slice(); }
      export function getApp() { return __apps[0] || initializeApp({}); }
      export function deleteApp() { return Promise.resolve(); }
    `;
    const known = new Set(['initializeApp', 'getApps', 'getApp', 'deleteApp']);
    const extras = Array.from(requestedNames)
      .filter((n) => !known.has(n))
      .map((n) => `export const ${n} = () => ({});`)
      .join('\n');
    return `${base}\n${extras}\nexport default { initializeApp, getApps, getApp };`;
  }

  if (spec === 'firebase/auth') {
    const base = `
      const __mockAuth = { currentUser: null, languageCode: 'it', settings: {} };
      export function getAuth() { return __mockAuth; }
      export function initializeAuth() { return __mockAuth; }
      export class GoogleAuthProvider { setCustomParameters() {} addScope() {} }
      export class EmailAuthProvider {}
      export function onAuthStateChanged(_auth, cb) {
        const t = setTimeout(() => { try { cb(null); } catch {} }, 0);
        return () => clearTimeout(t);
      }
      export function onIdTokenChanged(_auth, cb) {
        const t = setTimeout(() => { try { cb(null); } catch {} }, 0);
        return () => clearTimeout(t);
      }
      export function signInWithPopup() { return Promise.reject(new Error('Login Google non disponibile nell’anteprima locale.')); }
      export function signInWithRedirect() { return Promise.resolve(); }
      export function signInAnonymously() { return Promise.resolve({ user: null }); }
      export function signInWithEmailAndPassword() { return Promise.reject(new Error('Login non disponibile nell’anteprima locale.')); }
      export function createUserWithEmailAndPassword() { return Promise.reject(new Error('Registrazione non disponibile nell’anteprima locale.')); }
      export function signOut() { return Promise.resolve(); }
      export function setPersistence() { return Promise.resolve(); }
      export const browserLocalPersistence = {};
      export const browserSessionPersistence = {};
      export function getRedirectResult() { return Promise.resolve(null); }
      export function sendPasswordResetEmail() { return Promise.resolve(); }
    `;
    const known = new Set([
      'getAuth', 'initializeAuth', 'GoogleAuthProvider', 'EmailAuthProvider',
      'onAuthStateChanged', 'onIdTokenChanged', 'signInWithPopup', 'signInWithRedirect',
      'signInAnonymously', 'signInWithEmailAndPassword', 'createUserWithEmailAndPassword',
      'signOut', 'setPersistence', 'browserLocalPersistence', 'browserSessionPersistence',
      'getRedirectResult', 'sendPasswordResetEmail',
    ]);
    const extras = Array.from(requestedNames)
      .filter((n) => !known.has(n))
      .map((n) => `export const ${n} = (..._a) => Promise.resolve(null);`)
      .join('\n');
    return `${base}\n${extras}\nexport default { getAuth };`;
  }

  if (spec === 'firebase/firestore' || spec === 'firebase/firestore/lite') {
    const base = `
      const __emptySnap = {
        exists: () => false,
        data: () => undefined,
        id: 'preview-doc',
        docs: [],
        empty: true,
        size: 0,
        forEach: () => {},
        docChanges: () => [],
        metadata: { fromCache: true, hasPendingWrites: false },
      };
      export class Timestamp {
        constructor(seconds, nanoseconds = 0) { this.seconds = seconds; this.nanoseconds = nanoseconds; }
        toDate() { return new Date(this.seconds * 1000); }
        toMillis() { return this.seconds * 1000; }
        static now() { return new Timestamp(Math.floor(Date.now() / 1000), 0); }
        static fromDate(d) { return new Timestamp(Math.floor(d.getTime() / 1000), 0); }
        static fromMillis(ms) { return new Timestamp(Math.floor(ms / 1000), 0); }
      }
      export const getFirestore = () => ({ __previewFirestore: true });
      export const initializeFirestore = () => ({ __previewFirestore: true });
      export const persistentLocalCache = () => ({});
      export const persistentMultipleTabManager = () => ({});
      export const memoryLocalCache = () => ({});
      export const collection = (...args) => ({ type: 'collection', path: args.slice(1).join('/') });
      export const collectionGroup = (_db, id) => ({ type: 'collectionGroup', id });
      export const doc = (...args) => ({ type: 'doc', id: String(args[args.length - 1] || 'doc'), path: args.slice(1).join('/') });
      export const query = (ref) => ({ type: 'query', ref });
      export const where = (...args) => ({ type: 'where', args });
      export const orderBy = (...args) => ({ type: 'orderBy', args });
      export const limit = (n) => ({ type: 'limit', n });
      export const startAfter = () => ({});
      export const getDoc = () => Promise.resolve(__emptySnap);
      export const getDocFromServer = () => Promise.resolve(__emptySnap);
      export const getDocFromCache = () => Promise.resolve(__emptySnap);
      export const getDocs = () => Promise.resolve(__emptySnap);
      export const getDocsFromServer = () => Promise.resolve(__emptySnap);
      export const getDocsFromCache = () => Promise.resolve(__emptySnap);
      export const setDoc = () => Promise.resolve();
      export const updateDoc = () => Promise.resolve();
      export const deleteDoc = () => Promise.resolve();
      export const addDoc = () => Promise.resolve({ id: 'preview_' + Date.now() });
      export const onSnapshot = (_ref, _onNext) => () => {};
      export const serverTimestamp = () => new Date().toISOString();
      export const increment = (n) => n;
      export const arrayUnion = (...items) => items;
      export const arrayRemove = () => [];
      export const deleteField = () => undefined;
      export const enableIndexedDbPersistence = () => Promise.resolve();
      export const enableMultiTabIndexedDbPersistence = () => Promise.resolve();
      export const writeBatch = () => ({ set: () => {}, update: () => {}, delete: () => {}, commit: () => Promise.resolve() });
      export const runTransaction = async (_db, fn) => fn({ get: async () => __emptySnap, set: () => {}, update: () => {}, delete: () => {} });
    `;
    const known = new Set([
      'Timestamp', 'getFirestore', 'initializeFirestore', 'persistentLocalCache',
      'persistentMultipleTabManager', 'memoryLocalCache', 'collection', 'collectionGroup',
      'doc', 'query', 'where', 'orderBy', 'limit', 'startAfter', 'getDoc', 'getDocFromServer',
      'getDocFromCache', 'getDocs', 'getDocsFromServer', 'getDocsFromCache', 'setDoc', 'updateDoc', 'deleteDoc', 'addDoc', 'onSnapshot',
      'serverTimestamp', 'increment', 'arrayUnion', 'arrayRemove', 'deleteField',
      'enableIndexedDbPersistence', 'enableMultiTabIndexedDbPersistence', 'writeBatch', 'runTransaction',
    ]);
    const extras = Array.from(requestedNames)
      .filter((n) => !known.has(n))
      .map((n) => `export const ${n} = (..._a) => Promise.resolve(undefined);`)
      .join('\n');
    return `${base}\n${extras}\nexport default { getFirestore };`;
  }

  // Generic firebase sub-package (storage, analytics, functions, etc.)
  const extras = Array.from(requestedNames)
    .map((n) => `export const ${n} = (..._a) => Promise.resolve(null);`)
    .join('\n');
  return `${extras}\nexport default {};`;
}

function buildMotionShim(requestedNames: Set<string>): string {
  const known = new Set(['motion', 'AnimatePresence', 'MotionConfig', 'useScroll', 'useTransform', 'useSpring', 'useAnimation', 'useInView', 'useReducedMotion', 'LayoutGroup']);
  const extras = Array.from(requestedNames)
    .filter((n) => !known.has(n))
    .map((n) => `export const ${n} = (..._a) => ({});`)
    .join('\n');
  return `
    import React from 'react';
    const STRIP = new Set(['initial','animate','exit','transition','variants','whileHover','whileTap','whileFocus','whileInView','whileDrag','drag','dragConstraints','dragElastic','layout','layoutId','viewport','onAnimationComplete','onAnimationStart']);
    const stripProps = (props) => {
      const out = {};
      for (const k in props) {
        if (!STRIP.has(k)) out[k] = props[k];
      }
      return out;
    };
    export const motion = new Proxy({}, {
      get(_t, tag) {
        return React.forwardRef((props, ref) => React.createElement(String(tag), { ...stripProps(props), ref }, props.children));
      }
    });
    export function AnimatePresence({ children }) { return React.createElement(React.Fragment, null, children); }
    export function MotionConfig({ children }) { return React.createElement(React.Fragment, null, children); }
    export function LayoutGroup({ children }) { return React.createElement(React.Fragment, null, children); }
    export function useScroll() { return { scrollY: { get: () => 0 }, scrollYProgress: { get: () => 0 } }; }
    export function useTransform(v) { return v; }
    export function useSpring(v) { return v; }
    export function useAnimation() { return { start: () => Promise.resolve(), stop: () => {}, set: () => {} }; }
    export function useInView() { return true; }
    export function useReducedMotion() { return false; }
    ${extras}
    export default motion;
  `;
}

function buildSafeGenericStub(spec: string, requestedNames: Set<string>): string {
  const safeVal = `
    function __noop() { return undefined; }
    const __proxy = new Proxy(__noop, {
      get(_t, prop) {
        if (prop === 'then') return undefined;
        if (prop === Symbol.toPrimitive) return () => '';
        if (prop === 'default') return __proxy;
        return __proxy;
      },
      apply() { return null; },
      construct() { return __proxy; }
    });
  `;
  const exportsList = Array.from(requestedNames)
    .map((n) =>
      /^[A-Z]/.test(n)
        ? `export const ${n} = ({ children, ..._rest }) => children ?? null;`
        : `export const ${n} = __proxy;`
    )
    .join('\n');
  return `// Stub anteprima locale per "${spec}"\n${safeVal}\n${exportsList}\nexport default __proxy;`;
}

function buildPreviewBridgeScript(): string {
  return `<script>
(function(){
  // Safe in-memory storage fallback for sandboxed srcDoc iframes (prevents SecurityError)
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
  if (typeof navigator !== 'undefined' && !navigator.serviceWorker) {
    try {
      Object.defineProperty(navigator, 'serviceWorker', {
        value: {
          register: function(){ return Promise.resolve({ unregister: function(){ return Promise.resolve(true); } }); },
          ready: new Promise(function(){}),
          getRegistrations: function(){ return Promise.resolve([]); },
          addEventListener: function(){},
          removeEventListener: function(){}
        },
        configurable: true
      });
    } catch (_) {}
  }

  function send(level, args){
    try {
      var text = Array.prototype.map.call(args, function(a){
        if (a instanceof Error) return a.stack || a.message;
        if (typeof a === 'object' && a !== null) {
          try { return JSON.stringify(a); } catch (e) { return String(a); }
        }
        return String(a);
      }).join(' ');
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
}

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
      },
      plugins: [virtualPlugin],
    });

    const jsOutput = result.outputFiles?.[0]?.text || '';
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
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  start();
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
