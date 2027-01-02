import { MutableRefObject, useEffect } from 'react';
import { Project } from '../types';
import {
  IncomingDownloadPayload,
  dataUrlToBlob,
  inferMimeType,
  isIOSDevice,
  normalizeDownloadFilename,
  saveProjectIframeStorageOp,
  triggerBrowserAnchorDownload,
} from '../utils/iphoneDownload';
import {
  flushPendingSaves,
  loadProjectsFromStorage,
  scheduleSaveProjects,
  saveTheme,
} from '../utils/storage';

interface UseAppBridgeEffectsArgs {
  theme: 'dark' | 'light';
  projects: Project[];
  activeProjectId: string;
  isHydrated: boolean;
  setIsHydrated: (v: boolean) => void;
  setProjects: (projects: Project[]) => void;
  setActiveProjectId: (id: string) => void;
  saveWarningShownRef: MutableRefObject<boolean>;
  activeProjectIdRef: MutableRefObject<string>;
  setPendingDownload: (payload: IncomingDownloadPayload | null) => void;
  showToast: (msg: string) => void;
  prefetchers: Array<() => Promise<unknown>>;
}

export function useAppBridgeEffects({
  theme,
  projects,
  activeProjectId,
  isHydrated,
  setIsHydrated,
  setProjects,
  setActiveProjectId,
  saveWarningShownRef,
  activeProjectIdRef,
  setPendingDownload,
  showToast,
  prefetchers,
}: UseAppBridgeEffectsArgs): void {
  // Sync theme class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    saveTheme(theme);
  }, [theme]);

  // Hydrate full workspace (including large ZIP projects, images & history) from IndexedDB on startup
  useEffect(() => {
    let cancelled = false;
    void loadProjectsFromStorage().then((loaded) => {
      if (cancelled) return;
      if (loaded.source !== 'fresh' && loaded.projects.length > 0) {
        setProjects(loaded.projects);
        setActiveProjectId(loaded.activeId);
      }
      setIsHydrated(true);
    });
    return () => {
      cancelled = true;
    };
  }, [setActiveProjectId, setIsHydrated, setProjects]);

  // Prefetch commonly used tabs during idle time so switching to Pubblica/Scarica is instant
  useEffect(() => {
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    const prefetch = () => {
      for (const load of prefetchers) {
        void load().catch(() => {});
      }
    };
    if (typeof win.requestIdleCallback === 'function') {
      const id = win.requestIdleCallback(prefetch);
      return () => {
        if (typeof win.cancelIdleCallback === 'function') win.cancelIdleCallback(id);
      };
    }
    const timer = globalThis.setTimeout(prefetch, 1200);
    return () => globalThis.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Global bridge for iframe downloads ("Scarica foto" / blobs / <a download>) and persistent sandboxed localStorage
  useEffect(() => {
    const handleIframeMessage = (event: MessageEvent) => {
      const data = event.data as {
        source?: string;
        op?: 'set' | 'remove' | 'clear';
        key?: string;
        value?: string;
        filename?: string;
        mimeType?: string;
        dataUrl?: string;
        fallbackUrl?: string;
        sizeBytes?: number;
      } | null;
      if (!data || typeof data !== 'object') return;

      if (data.source === 'patchstudio-app-storage') {
        if (data.op === 'set' || data.op === 'remove' || data.op === 'clear') {
          saveProjectIframeStorageOp(activeProjectIdRef.current, data.op, data.key, data.value);
        }
        return;
      }

      if (data.source !== 'patchstudio-download') return;

      const mimeType = inferMimeType(data.mimeType, data.filename || '', data.dataUrl);
      const filename = normalizeDownloadFilename(data.filename, mimeType);
      const hasDataUrl = typeof data.dataUrl === 'string' && data.dataUrl.startsWith('data:');

      if (isIOSDevice() || !hasDataUrl) {
        setPendingDownload({
          id: `dl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          filename,
          mimeType,
          dataUrl: hasDataUrl ? data.dataUrl : undefined,
          fallbackUrl: typeof data.fallbackUrl === 'string' ? data.fallbackUrl : undefined,
          sizeBytes: typeof data.sizeBytes === 'number' ? data.sizeBytes : undefined,
        });
        return;
      }

      try {
        const blob = dataUrlToBlob(data.dataUrl!, mimeType);
        triggerBrowserAnchorDownload(blob, filename);
        showToast(`Download avviato: ${filename}`);
      } catch {
        setPendingDownload({
          id: `dl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          filename,
          mimeType,
          dataUrl: data.dataUrl,
          sizeBytes: data.sizeBytes,
        });
      }
    };

    window.addEventListener('message', handleIframeMessage);
    return () => window.removeEventListener('message', handleIframeMessage);
  }, [activeProjectIdRef, setPendingDownload, showToast]);

  // Persist projects safely to IndexedDB (+ small localStorage mirror) only AFTER hydration
  useEffect(() => {
    if (!isHydrated) return;
    scheduleSaveProjects(projects, activeProjectId, (res) => {
      if (!res.ok && !saveWarningShownRef.current) {
        saveWarningShownRef.current = true;
        showToast('Spazio browser quasi pieno: scarica un backup JSON dalla sezione Scarica.');
      } else if (res.ok) {
        saveWarningShownRef.current = false;
      }
    });
  }, [projects, activeProjectId, isHydrated, saveWarningShownRef, showToast]);

  // Flush queued saves before tab switch / browser close / refresh
  useEffect(() => {
    const flushNow = () => {
      void flushPendingSaves();
    };
    window.addEventListener('pagehide', flushNow);
    window.addEventListener('beforeunload', flushNow);
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushNow();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flushNow);
      window.removeEventListener('beforeunload', flushNow);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);
}
