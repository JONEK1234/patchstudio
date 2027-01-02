import type { PreviewInputFile } from './previewHelpers.ts';

export function collectNamedImports(files: PreviewInputFile[], pkgMatch: (spec: string) => boolean): Set<string> {
  const names = new Set<string>();
  const importRegex = /import\s+(?:type\s+)?([\s\S]{1,400}?)\s+from\s+['"]([^'"]+)['"]/g;

  for (const f of files) {
    if (f.isBinary || !/\.(ts|tsx|js|jsx|mjs|cjs)$/i.test(f.path)) continue;
    if (f.content.length > 180_000) continue;
    importRegex.lastIndex = 0;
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

export function buildFirebaseShim(spec: string, requestedNames: Set<string>): string {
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

export function buildMotionShim(requestedNames: Set<string>): string {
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

export function buildSafeGenericStub(spec: string, requestedNames: Set<string>): string {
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

export function buildPreviewBridgeScript(): string {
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

