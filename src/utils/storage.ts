import { Project } from '../types';
import { createProjectFromTemplate } from './templates';

const PROJECTS_KEY = 'patchstudio_projects_v1';
const ACTIVE_PROJECT_KEY = 'patchstudio_active_project_v1';
const THEME_KEY = 'patchstudio_theme_v1';

const IDB_NAME = 'patchstudio_workspace_db_v1';
const IDB_VERSION = 1;
const IDB_STORE = 'kv';
const IDB_PROJECTS_KEY = 'projects';
const IDB_ACTIVE_KEY = 'activeProjectId';
const LS_MIRROR_MAX_BYTES = 1_500_000;
const MAX_STORED_MESSAGES = 30;
const MAX_HYDRATED_HISTORY_BYTES = 6 * 1024 * 1024;

export interface SaveResult {
  ok: boolean;
  engine: 'indexeddb' | 'localstorage' | 'failed';
}

function isStaleArtifactPath(filePath: string): boolean {
  const lower = (filePath || '').replace(/\\/g, '/').toLowerCase();
  return (
    /(^|\/)\.aistudio(\/|$)/.test(lower) ||
    /(^|\/)\.tempmediastorage(\/|$)/.test(lower) ||
    /(^|\/)\.system_generated(\/|$)/.test(lower) ||
    /(^|\/)__macosx(\/|$)/.test(lower) ||
    /(^|\/)node_modules(\/|$)/.test(lower) ||
    /(^|\/)\.git(\/|$)/.test(lower)
  );
}

function estimateListBytes(list: Array<{ path?: string; content?: string }>): number {
  let total = 0;
  for (let i = 0; i < list.length; i++) {
    total += (list[i]?.path?.length || 0) + (list[i]?.content?.length || 0) + 64;
  }
  return total;
}

function sanitizeProjectForMobile(p: Project): Project {
  const cleanFiles = p.files.filter((f) => f && typeof f.path === 'string' && !isStaleArtifactPath(f.path));
  const filesBytes = estimateListBytes(cleanFiles);
  const maxHistory =
    cleanFiles.length > 40 || filesBytes > 2 * 1024 * 1024
      ? 1
      : cleanFiles.length > 20 || filesBytes > 1 * 1024 * 1024
        ? 2
        : 6;

  const rawHistory = Array.isArray(p.history) ? p.history : [];
  const keptHistory: Project['history'] = [];
  let histBytes = 0;
  for (let i = rawHistory.length - 1; i >= 0 && keptHistory.length < maxHistory; i--) {
    const h = rawHistory[i];
    if (!h || !Array.isArray(h.snapshot) || !Array.isArray(h.previousSnapshot)) continue;
    const itemBytes = estimateListBytes(h.snapshot) + estimateListBytes(h.previousSnapshot);
    if (keptHistory.length > 0 && histBytes + itemBytes > MAX_HYDRATED_HISTORY_BYTES) break;
    histBytes += itemBytes;
    keptHistory.unshift(h);
  }

  const rawMsgs = Array.isArray(p.messages) ? p.messages : [];
  const dedupedMsgs: Project['messages'] = [];
  for (const m of rawMsgs) {
    if (!m || typeof m.text !== 'string') continue;
    const prev = dedupedMsgs[dedupedMsgs.length - 1];
    if (
      prev &&
      prev.role === 'system' &&
      m.role === 'system' &&
      prev.text === m.text &&
      /^Importat[io]\s+\d+\s+file/i.test(m.text)
    ) {
      dedupedMsgs[dedupedMsgs.length - 1] = m;
      continue;
    }
    dedupedMsgs.push(m);
  }
  const cleanMessages = dedupedMsgs.slice(-MAX_STORED_MESSAGES);

  if (
    cleanFiles.length === p.files.length &&
    keptHistory.length === rawHistory.length &&
    cleanMessages.length === rawMsgs.length
  ) {
    return p;
  }
  return { ...p, files: cleanFiles, history: keptHistory, messages: cleanMessages };
}

function filterRealProjects(parsed: unknown): Project[] {
  if (!Array.isArray(parsed) || parsed.length === 0) return [];
  return (parsed as Project[])
    .filter(
      (p) =>
        p &&
        typeof p === 'object' &&
        typeof p.id === 'string' &&
        Array.isArray(p.files) &&
        !(
          p.name === 'Piano Giornaliero' &&
          Array.isArray(p.history) &&
          p.history.length === 0 &&
          p.files.some((f) => f.path === 'data.js')
        )
    )
    .map(sanitizeProjectForMobile);
}

function openWorkspaceDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB non disponibile'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        try {
          db.close();
        } catch {
          // ignore
        }
        dbPromise = null;
      };
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => reject(req.error || new Error('Errore apertura IndexedDB'));
  });
}

let dbPromise: Promise<IDBDatabase> | null = null;
function getDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = openWorkspaceDb().catch((err) => {
      dbPromise = null;
      throw err;
    });
  }
  return dbPromise;
}

function isClosedDbError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: string }).name || '';
  return name === 'InvalidStateError' || name === 'TransactionInactiveError';
}

function idbGet<T>(key: string, allowRetry = true): Promise<T | undefined> {
  return getDb()
    .then(
      (db) =>
        new Promise<T | undefined>((resolve, reject) => {
          const tx = db.transaction(IDB_STORE, 'readonly');
          const store = tx.objectStore(IDB_STORE);
          const req = store.get(key);
          req.onsuccess = () => resolve(req.result as T | undefined);
          req.onerror = () => reject(req.error);
        })
    )
    .catch((err) => {
      if (allowRetry && isClosedDbError(err)) {
        dbPromise = null;
        return idbGet<T>(key, false);
      }
      throw err;
    });
}

function idbPutMany(entries: Array<[string, unknown]>, allowRetry = true): Promise<void> {
  return getDb()
    .then(
      (db) =>
        new Promise<void>((resolve, reject) => {
          const tx = db.transaction(IDB_STORE, 'readwrite');
          const store = tx.objectStore(IDB_STORE);
          for (const [k, v] of entries) {
            store.put(v, k);
          }
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error || new Error('Errore scrittura IndexedDB'));
          tx.onabort = () => reject(tx.error || new Error('Scrittura IndexedDB annullata'));
        })
    )
    .catch((err) => {
      if (allowRetry && isClosedDbError(err)) {
        dbPromise = null;
        return idbPutMany(entries, false);
      }
      throw err;
    });
}

export function loadProjects(): { projects: Project[]; activeId: string } {
  try {
    const raw = localStorage.getItem(PROJECTS_KEY);
    if (raw) {
      const realProjects = filterRealProjects(JSON.parse(raw));
      if (realProjects.length > 0) {
        const storedActive = localStorage.getItem(ACTIVE_PROJECT_KEY);
        const validActive =
          storedActive && realProjects.some((p) => p.id === storedActive)
            ? storedActive
            : realProjects[0].id;
        return { projects: realProjects, activeId: validActive };
      }
    }
  } catch {
    // fallback to clean empty canvas while IndexedDB hydrates
  }

  const fresh = createProjectFromTemplate('blank', 'Nuova App');
  return { projects: [fresh], activeId: fresh.id };
}

/**
 * Loads the complete saved workspace (including large ZIP projects, images,
 * and patch history snapshots) from IndexedDB, migrating from localStorage if needed.
 */
export async function loadProjectsFromStorage(): Promise<{
  projects: Project[];
  activeId: string;
  source: 'indexeddb' | 'localstorage' | 'fresh';
}> {
  try {
    const [storedProjects, storedActive] = await Promise.all([
      idbGet<Project[]>(IDB_PROJECTS_KEY),
      idbGet<string>(IDB_ACTIVE_KEY),
    ]);
    const real = filterRealProjects(storedProjects);
    if (real.length > 0) {
      const validActive =
        storedActive && real.some((p) => p.id === storedActive)
          ? storedActive
          : real[0].id;
      return { projects: real, activeId: validActive, source: 'indexeddb' };
    }
  } catch {
    // Fall back to localStorage below
  }

  try {
    const raw = localStorage.getItem(PROJECTS_KEY);
    if (raw) {
      const real = filterRealProjects(JSON.parse(raw));
      if (real.length > 0) {
        const storedActive = localStorage.getItem(ACTIVE_PROJECT_KEY);
        const validActive =
          storedActive && real.some((p) => p.id === storedActive)
            ? storedActive
            : real[0].id;
        // Migrate existing localStorage projects into IndexedDB transparently
        void idbPutMany([
          [IDB_PROJECTS_KEY, real],
          [IDB_ACTIVE_KEY, validActive],
        ]).catch(() => {});
        return { projects: real, activeId: validActive, source: 'localstorage' };
      }
    }
  } catch {
    // ignore corrupted localStorage
  }

  const fresh = createProjectFromTemplate('blank', 'Nuova App');
  return { projects: [fresh], activeId: fresh.id, source: 'fresh' };
}

let writeQueue: Promise<SaveResult> = Promise.resolve({ ok: true, engine: 'indexeddb' });
let pendingTimer: ReturnType<typeof setTimeout> | null = null;
let pendingPayload: {
  projects: Project[];
  activeId: string;
  onResult?: (res: SaveResult) => void;
} | null = null;

function estimateProjectsBytes(projects: Project[]): number {
  let total = 0;
  for (const p of projects) {
    if (!p) continue;
    if (Array.isArray(p.files)) {
      for (const f of p.files) {
        total += (f?.path?.length || 0) + (f?.content?.length || 0) + 64;
        if (total > LS_MIRROR_MAX_BYTES) return total;
      }
    }
    if (Array.isArray(p.history)) {
      for (const h of p.history) {
        if (!h) continue;
        if (Array.isArray(h.snapshot)) {
          for (const f of h.snapshot) {
            total += (f?.path?.length || 0) + (f?.content?.length || 0) + 64;
            if (total > LS_MIRROR_MAX_BYTES) return total;
          }
        }
        if (Array.isArray(h.previousSnapshot)) {
          for (const f of h.previousSnapshot) {
            total += (f?.path?.length || 0) + (f?.content?.length || 0) + 64;
            if (total > LS_MIRROR_MAX_BYTES) return total;
          }
        }
      }
    }
    if (Array.isArray(p.messages)) {
      for (const m of p.messages) {
        total += (m?.text?.length || 0) + 128;
        if (total > LS_MIRROR_MAX_BYTES) return total;
      }
    }
  }
  return total;
}

function writeToLocalStorageMirror(projects: Project[], activeId: string): boolean {
  try {
    if (estimateProjectsBytes(projects) > LS_MIRROR_MAX_BYTES) {
      // Skip synchronous JSON.stringify on oversized workspaces so mobile browsers never spike RAM
      return false;
    }
    const json = JSON.stringify(projects);
    if (json.length > LS_MIRROR_MAX_BYTES) {
      return false;
    }
    localStorage.setItem(PROJECTS_KEY, json);
    localStorage.setItem(ACTIVE_PROJECT_KEY, activeId);
    return true;
  } catch {
    return false;
  }
}

export function saveProjects(projects: Project[], activeId: string): boolean {
  return writeToLocalStorageMirror(projects, activeId);
}

async function performSaveNow(projects: Project[], activeId: string): Promise<SaveResult> {
  let idbOk = false;
  try {
    await idbPutMany([
      [IDB_PROJECTS_KEY, projects],
      [IDB_ACTIVE_KEY, activeId],
    ]);
    idbOk = true;
  } catch {
    idbOk = false;
  }

  const lsOk = writeToLocalStorageMirror(projects, activeId);
  if (idbOk) {
    // Clear stale oversized localStorage snapshot only when IndexedDB holds the full copy
    if (!lsOk) {
      try {
        localStorage.removeItem(PROJECTS_KEY);
        localStorage.setItem(ACTIVE_PROJECT_KEY, activeId);
      } catch {
        // ignore
      }
    }
    return { ok: true, engine: 'indexeddb' };
  }
  if (lsOk) {
    return { ok: true, engine: 'localstorage' };
  }
  return { ok: false, engine: 'failed' };
}

/**
 * Queues a resilient save to IndexedDB (hundreds of MB quota) + small localStorage mirror.
 * Preserves large ZIP projects, images, and undo/retry history across reloads and updates.
 */
export function scheduleSaveProjects(
  projects: Project[],
  activeId: string,
  onResult?: (res: SaveResult) => void,
  immediate = false
): void {
  pendingPayload = { projects, activeId, onResult };
  if (pendingTimer) {
    clearTimeout(pendingTimer);
    pendingTimer = null;
  }

  const run = () => {
    const payload = pendingPayload;
    pendingPayload = null;
    if (!payload) return;
    writeQueue = writeQueue
      .catch(() => ({ ok: false, engine: 'failed' as const }))
      .then(() => performSaveNow(payload.projects, payload.activeId))
      .then((res) => {
        payload.onResult?.(res);
        return res;
      });
  };

  if (immediate) {
    run();
  } else {
    pendingTimer = setTimeout(run, 450);
  }
}

/**
 * Flushes any queued project saves before a manual reload / page hide.
 */
export async function flushPendingSaves(timeoutMs = 700): Promise<void> {
  if (pendingTimer) {
    clearTimeout(pendingTimer);
    pendingTimer = null;
  }
  if (pendingPayload) {
    const payload = pendingPayload;
    pendingPayload = null;
    writeQueue = writeQueue
      .catch(() => ({ ok: false, engine: 'failed' as const }))
      .then(() => performSaveNow(payload.projects, payload.activeId))
      .then((res) => {
        payload.onResult?.(res);
        return res;
      });
  }
  await Promise.race([
    writeQueue.catch(() => {}),
    new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
  ]);
}

export function loadTheme(): 'dark' | 'light' {
  try {
    const stored = localStorage.getItem(THEME_KEY);
    if (stored === 'light' || stored === 'dark') return stored;
  } catch {
    // default dark IDE aesthetic
  }
  return 'dark';
}

export function saveTheme(theme: 'dark' | 'light'): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // ignore storage errors
  }
}

export function triggerFileDownload(
  content: string | Blob,
  filename: string,
  mimeType = 'text/plain;charset=utf-8'
): void {
  const blob = content instanceof Blob ? content : new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  link.setAttribute('data-ps-native-dl', '1');
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  // Keep blob URL alive longer so iOS Safari completes async download writes reliably
  setTimeout(() => {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  }, 30_000);
}

export function exportWorkspaceJson(projects: Project[]): void {
  const payload = {
    app: 'PatchStudio',
    exportedAt: new Date().toISOString(),
    projects,
  };
  const isLarge = estimateProjectsBytes(projects) > 1_000_000;
  const json = isLarge ? JSON.stringify(payload) : JSON.stringify(payload, null, 2);
  triggerFileDownload(
    json,
    `patchstudio-backup-${new Date().toISOString().slice(0, 10)}.json`,
    'application/json;charset=utf-8'
  );
}
