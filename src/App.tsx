import { Code2, Columns2, Download, Eye, Loader2, Upload } from 'lucide-react';
import { DragEvent, Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AssistantPanel } from './components/AssistantPanel';
import { CodeEditor } from './components/CodeEditor';
import { DiffModal } from './components/DiffModal';
import { FileExplorer } from './components/FileExplorer';
import { FullscreenHtmlViewer } from './components/FullscreenHtmlViewer';
import { MobileSaveSheet } from './components/MobileSaveSheet';
import { PreviewPane } from './components/PreviewPane';
import { ProjectManagerModal } from './components/ProjectManagerModal';
import { TopBar } from './components/TopBar';
import { useOnlineStatus } from './hooks/useOnlineStatus';

const loadGitHubView = () => import('./components/GitHubView');
const loadExportView = () => import('./components/ExportView');

const CodeStudioView = lazy(() =>
  import('./components/CodeStudioView').then((m) => ({ default: m.CodeStudioView }))
);
const ExportView = lazy(() =>
  loadExportView().then((m) => ({ default: m.ExportView }))
);
const GitHubView = lazy(() =>
  loadGitHubView().then((m) => ({ default: m.GitHubView }))
);
const PwaView = lazy(() =>
  import('./components/PwaView').then((m) => ({ default: m.PwaView }))
);
const SnippetsView = lazy(() =>
  import('./components/SnippetsView').then((m) => ({ default: m.SnippetsView }))
);
import {
  EditorSplitMode,
  GitHubConfig,
  PWAConfig,
  PatchHistoryEntry,
  PatchPreviewItem,
  PreviewConsoleEntry,
  Project,
  ProjectFile,
  ProjectTemplateId,
  PromptMode,
  WorkspaceSection,
} from './types';
import { buildSingleFileHtml } from './utils/bundler';
import {
  applyPatchItems,
  buildPatchPreview,
  computeLineDiff,
  parsePatchResponse,
} from './utils/patchEngine';
import { buildPatchRetryPrompt } from './utils/protocolEngine';
import { UploadProgress, importUploadedFiles } from './utils/smartSelect';
import { applyPwaToFiles } from './utils/pwaGenerator';
import {
  flushPendingSaves,
  loadProjects,
  loadProjectsFromStorage,
  loadTheme,
  scheduleSaveProjects,
  saveTheme,
  triggerFileDownload,
} from './utils/storage';
import { createProjectFromTemplate } from './utils/templates';
import {
  applyVisualImageEdit,
  applyVisualTextEdit,
  VisualImageEditPayload,
  VisualTextEditPayload,
} from './utils/visualEditEngine';
import {
  dataUrlToBlob,
  IncomingDownloadPayload,
  inferMimeType,
  isIOSDevice,
  normalizeDownloadFilename,
  saveProjectIframeStorageOp,
  triggerBrowserAnchorDownload,
} from './utils/iphoneDownload';

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'progetto'
  );
}

export default function App() {
  const [initial] = useState(() => loadProjects());
  const [projects, setProjects] = useState<Project[]>(initial.projects);
  const [activeProjectId, setActiveProjectId] = useState<string>(initial.activeId);
  const [isHydrated, setIsHydrated] = useState<boolean>(false);
  const saveWarningShownRef = useRef<boolean>(false);
  const [theme, setTheme] = useState<'dark' | 'light'>(() => loadTheme());

  const [activeSection, setActiveSection] = useState<WorkspaceSection>('editor');
  const [splitMode, setSplitMode] = useState<EditorSplitMode>('preview');
  const [mobilePane, setMobilePane] = useState<'chat' | 'preview' | 'code'>('chat');
  const [selectedFilePath, setSelectedFilePath] = useState<string>('index.html');
  const [previewRefreshKey, setPreviewRefreshKey] = useState<number>(0);
  const [consoleLogs, setConsoleLogs] = useState<PreviewConsoleEntry[]>([]);
  const [attachedError, setAttachedError] = useState<string>('');

  const [projectModal, setProjectModal] = useState<'switch' | 'create' | null>(null);
  const [pendingPatch, setPendingPatch] = useState<{
    items: PatchPreviewItem[];
    warnings: string[];
    label: string;
    mode: PromptMode;
    readOnly?: boolean;
    title?: string;
  } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [prefillBridge, setPrefillBridge] = useState<{
    id: number;
    text: string;
    filePaths?: string[];
  } | null>(null);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<UploadProgress | null>(null);
  const [fullscreenState, setFullscreenState] = useState<{
    open: boolean;
    overrideHtml: string | null;
    overrideFiles: ProjectFile[] | null;
    overrideTitle: string | null;
  }>({ open: false, overrideHtml: null, overrideFiles: null, overrideTitle: null });
  const [pendingDownload, setPendingDownload] = useState<IncomingDownloadPayload | null>(null);
  const isOnline = useOnlineStatus();
  const dragCounterRef = useRef(0);
  const lastChatTapRef = useRef(0);
  const activeProjectIdRef = useRef(activeProjectId);
  activeProjectIdRef.current =
    fullscreenState.open && fullscreenState.overrideTitle
      ? `ext_${slugify(fullscreenState.overrideTitle)}`
      : activeProjectId;

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? projects[0],
    [projects, activeProjectId]
  );

  const activeFile = useMemo(
    () =>
      activeProject.files.find((f) => f.path === selectedFilePath) ??
      activeProject.files[0],
    [activeProject.files, selectedFilePath]
  );

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 2800);
  }, []);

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
  }, []);

  // Prefetch commonly used tabs during idle time so switching to Pubblica/Scarica is instant
  useEffect(() => {
    const win = window as Window & {
      requestIdleCallback?: (cb: () => void) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    const prefetch = () => {
      void loadGitHubView().catch(() => {});
      void loadExportView().catch(() => {});
    };
    if (typeof win.requestIdleCallback === 'function') {
      const id = win.requestIdleCallback(prefetch);
      return () => {
        if (typeof win.cancelIdleCallback === 'function') win.cancelIdleCallback(id);
      };
    }
    const timer = globalThis.setTimeout(prefetch, 1200);
    return () => globalThis.clearTimeout(timer);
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

      // On iPhone/iPad, open the native-feeling Save Sheet so fresh-gesture Share ("Salva in Foto / File")
      // and top-level <a download> always succeed even when originating inside a sandboxed iframe.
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
  }, [showToast]);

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
  }, [projects, activeProjectId, isHydrated, showToast]);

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

  // Ensure selected file exists when switching projects
  useEffect(() => {
    if (!activeProject.files.some((f) => f.path === selectedFilePath)) {
      setSelectedFilePath(activeProject.files[0]?.path || 'index.html');
    }
  }, [activeProject, selectedFilePath]);

  const updateActiveProject = useCallback(
    (updater: (project: Project) => Project) => {
      setProjects((prev) =>
        prev.map((p) =>
          p.id === activeProjectId ? updater({ ...p, updatedAt: Date.now() }) : p
        )
      );
    },
    [activeProjectId]
  );

  const handleChangeFileContent = (path: string, content: string) => {
    updateActiveProject((proj) => ({
      ...proj,
      files: proj.files.map((f) =>
        f.path === path ? { ...f, content, updatedAt: Date.now() } : f
      ),
    }));
  };

  const handleVisualTextEdit = useCallback(
    (payload: VisualTextEditPayload) => {
      const result = applyVisualTextEdit(activeProject.files, payload, selectedFilePath);
      if (!result.ok) {
        showToast(result.message);
        return;
      }

      const previousSnapshot = activeProject.files.map((f) => ({ ...f }));
      const shortOld = payload.oldText.trim().slice(0, 22);
      const shortNew = payload.newText.trim().slice(0, 22);
      const historyEntry: PatchHistoryEntry = {
        id: 'hist_vtext_' + Date.now(),
        timestamp: Date.now(),
        label: `Testo: "${shortOld}" → "${shortNew}"`,
        summary: `Modifica visiva in ${result.changedPaths.join(', ')}`,
        filesChanged: result.changedPaths,
        snapshot: result.nextFiles.map((f) => ({ ...f })),
        previousSnapshot,
      };

      updateActiveProject((proj) => ({
        ...proj,
        files: result.nextFiles,
        history: [...proj.history.slice(-24), historyEntry],
      }));
      showToast(result.message);
    },
    [activeProject.files, selectedFilePath, showToast, updateActiveProject]
  );

  const handleVisualImageReplace = useCallback(
    (payload: VisualImageEditPayload, file: File) => {
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = typeof reader.result === 'string' ? reader.result : '';
        if (!dataUrl) return;
        const result = applyVisualImageEdit(
          activeProject.files,
          payload,
          dataUrl,
          file.name,
          file.type || 'image/png',
          file.size
        );
        if (!result.ok) {
          showToast(result.message);
          return;
        }

        const previousSnapshot = activeProject.files.map((f) => ({ ...f }));
        const historyEntry: PatchHistoryEntry = {
          id: 'hist_vimg_' + Date.now(),
          timestamp: Date.now(),
          label: `Immagine sostituita (${file.name})`,
          summary: `Modifica visiva in ${result.changedPaths[0]}`,
          filesChanged: result.changedPaths,
          snapshot: result.nextFiles.map((f) => ({ ...f })),
          previousSnapshot,
        };

        updateActiveProject((proj) => ({
          ...proj,
          files: result.nextFiles,
          history: [...proj.history.slice(-24), historyEntry],
        }));
        showToast(result.message);
      };
      reader.readAsDataURL(file);
    },
    [activeProject.files, showToast, updateActiveProject]
  );

  const handleReplaceBinaryFile = useCallback(
    (path: string, file: File) => {
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = typeof reader.result === 'string' ? reader.result : '';
        if (!dataUrl) return;
        const now = Date.now();
        const previousSnapshot = activeProject.files.map((f) => ({ ...f }));
        const nextFiles = activeProject.files.map((f) =>
          f.path === path
            ? {
                ...f,
                content: dataUrl,
                isBinary: true,
                mimeType: file.type || f.mimeType || 'image/png',
                sizeBytes: file.size,
                updatedAt: now,
              }
            : f
        );
        const historyEntry: PatchHistoryEntry = {
          id: 'hist_bin_' + now,
          timestamp: now,
          label: `Sostituita immagine ${path}`,
          summary: file.name,
          filesChanged: [path],
          snapshot: nextFiles.map((f) => ({ ...f })),
          previousSnapshot,
        };
        updateActiveProject((proj) => ({
          ...proj,
          files: nextFiles,
          history: [...proj.history.slice(-24), historyEntry],
        }));
        setPreviewRefreshKey((k) => k + 1);
        showToast(`Immagine aggiornata in ${path}`);
      };
      reader.readAsDataURL(file);
    },
    [activeProject.files, showToast, updateActiveProject]
  );

  const handleCreateFile = (path: string) => {
    const defaultContent = path.endsWith('.css')
      ? `/* ${path} */\n`
      : path.endsWith('.js') || path.endsWith('.mjs')
        ? `// ${path}\n`
        : path.endsWith('.json')
          ? `{\n  \n}\n`
          : '';

    updateActiveProject((proj) => ({
      ...proj,
      files: [...proj.files, { path, content: defaultContent, updatedAt: Date.now() }].sort(
        (a, b) => (a.path === 'index.html' ? -1 : b.path === 'index.html' ? 1 : a.path.localeCompare(b.path))
      ),
    }));
    setSelectedFilePath(path);
    showToast(`Creato ${path}`);
  };

  const handleRenameFile = (oldPath: string, newPath: string) => {
    updateActiveProject((proj) => ({
      ...proj,
      files: proj.files.map((f) =>
        f.path === oldPath ? { ...f, path: newPath, updatedAt: Date.now() } : f
      ),
    }));
    if (selectedFilePath === oldPath) {
      setSelectedFilePath(newPath);
    }
    showToast(`Rinominato in ${newPath}`);
  };

  const handleDeleteFile = (path: string) => {
    updateActiveProject((proj) => {
      const nextFiles = proj.files.filter((f) => f.path !== path);
      return { ...proj, files: nextFiles };
    });
    if (selectedFilePath === path) {
      setSelectedFilePath('index.html');
    }
    showToast(`Eliminato ${path}`);
  };

  const commitPatchItems = useCallback(
    (itemsToApply: PatchPreviewItem[], label: string, mode: PromptMode, note?: string) => {
      const wasEmpty = activeProject.files.length === 0;
      const previousSnapshot = activeProject.files.map((f) => ({ ...f }));
      const { nextFiles, changedPaths } = applyPatchItems(activeProject.files, itemsToApply);
      if (changedPaths.length === 0) {
        showToast('Nessuna modifica applicata.');
        setPendingPatch(null);
        return;
      }

      const historyEntry: PatchHistoryEntry = {
        id: 'hist_' + Date.now(),
        timestamp: Date.now(),
        label: note ? note.slice(0, 70) : label,
        summary: `${changedPaths.length} file aggiornati`,
        filesChanged: changedPaths,
        snapshot: nextFiles.map((f) => ({ ...f })),
        previousSnapshot,
      };

      updateActiveProject((proj) => ({
        ...proj,
        files: nextFiles,
        history: [...proj.history.slice(-24), historyEntry],
        messages: [
          ...proj.messages,
          {
            id: 'msg_' + Date.now(),
            role: 'assistant',
            text:
              note && note.trim()
                ? note.trim()
                : wasEmpty
                  ? `Creata app "${label}" (${changedPaths.length} file).`
                  : `Applicata modifica "${label}" (${changedPaths.length} file).`,
            timestamp: Date.now(),
            appliedFiles: changedPaths,
            historyId: historyEntry.id,
            mode,
          },
        ],
      }));

      if (changedPaths.length > 0 && nextFiles.some((f) => f.path === changedPaths[0])) {
        setSelectedFilePath(changedPaths.includes('index.html') ? 'index.html' : changedPaths[0]);
      }
      if (wasEmpty || mode === 'full') {
        setMobilePane('preview');
      }
      setPendingPatch(null);
      setAttachedError('');
      setConsoleLogs([]);
      setPreviewRefreshKey((k) => k + 1);
      const fileHint =
        changedPaths.length <= 2
          ? ` (${changedPaths.join(', ')})`
          : '';
      showToast(
        wasEmpty
          ? `App creata con ${changedPaths.length} file!`
          : `Modifica applicata a ${changedPaths.length} file${fileHint}.`
      );
    },
    [activeProject.files, showToast, updateActiveProject]
  );

  const handleInspectPatch = (
    rawResponse: string,
    userRequest: string,
    mode: PromptMode,
    options?: { autoApply?: boolean; note?: string }
  ): boolean => {
    const parsed = parsePatchResponse(rawResponse, activeProject.files);
    if (parsed.operations.length === 0) {
      showToast(parsed.warnings[0] || 'Risposta non riconosciuta.');
      return false;
    }

    const items = buildPatchPreview(parsed.operations, activeProject.files);
    const label =
      userRequest.trim().slice(0, 60) ||
      (mode === 'full' ? 'Generazione progetto' : 'Patch chirurgica');

    const allOk = items.length > 0 && items.every((item) => item.status === 'ok');
    const isNoOp =
      allOk &&
      items.every(
        (item) =>
          item.operation.type !== 'delete' &&
          item.additions === 0 &&
          item.deletions === 0
      );
    if (isNoOp) {
      showToast('Nessun cambiamento reale: il codice era già identico nel progetto.');
      setPendingPatch(null);
      return false;
    }
    if (options?.autoApply && allOk) {
      commitPatchItems(items, label, mode, options.note);
      return true;
    }

    setPendingPatch({
      items,
      warnings: parsed.warnings,
      label,
      mode,
      readOnly: false,
    });
    return true;
  };

  const handleApplyPatch = (selectedIds: string[]) => {
    if (!pendingPatch || pendingPatch.readOnly) return;
    const toApply = pendingPatch.items.filter((i) => selectedIds.includes(i.id));
    if (toApply.length === 0) return;
    commitPatchItems(toApply, pendingPatch.label, pendingPatch.mode);
  };

  const handleOpenLastDiff = (historyId: string) => {
    const entry = activeProject.history.find((h) => h.id === historyId);
    if (!entry) return;

    const prevMap = new Map(entry.previousSnapshot.map((f) => [f.path, f]));
    const nextMap = new Map(entry.snapshot.map((f) => [f.path, f]));

    const items: PatchPreviewItem[] = entry.filesChanged.map((path, idx) => {
      const prevFile = prevMap.get(path);
      const nextFile = nextMap.get(path);
      const isBinary = Boolean(prevFile?.isBinary || nextFile?.isBinary);

      if (!nextFile) {
        const diff = !isBinary
          ? computeLineDiff(prevFile?.content ?? '', '')
          : { lines: [], additions: 0, deletions: 0 };
        return {
          id: `hist_diff_${idx}`,
          operation: { id: `hist_op_${idx}`, type: 'delete', path },
          status: 'ok',
          diffLines: diff.lines,
          additions: 0,
          deletions: diff.deletions,
        };
      }

      if (isBinary) {
        return {
          id: `hist_diff_${idx}`,
          operation: { id: `hist_op_${idx}`, type: prevFile ? 'overwrite' : 'create', path },
          status: 'ok',
          diffLines: [{ type: 'context', content: '(file binario / immagine)' }],
          additions: 0,
          deletions: 0,
        };
      }

      const diff = computeLineDiff(prevFile?.content ?? '', nextFile.content);
      return {
        id: `hist_diff_${idx}`,
        operation: {
          id: `hist_op_${idx}`,
          type: prevFile ? 'replace' : 'create',
          path,
        },
        status: 'ok',
        diffLines: diff.lines,
        additions: diff.additions,
        deletions: diff.deletions,
      };
    });

    setPendingPatch({
      items,
      warnings: [],
      label: entry.label,
      mode: 'patch',
      readOnly: true,
      title: `Modifiche: ${entry.label}`,
    });
  };

  const handleUploadFiles = useCallback(
    async (fileList: FileList) => {
      if (!fileList || fileList.length === 0) return;
      const firstFileName = fileList[0]?.name || 'file';
      setUploadProgress({
        stage: 'reading',
        current: 0,
        total: fileList.length,
        currentFile: firstFileName,
      });

      let imported: ProjectFile[] = [];
      let skipped: string[] = [];
      let summary: string | undefined;
      try {
        const result = await importUploadedFiles(fileList, (progress) => {
          setUploadProgress(progress);
        });
        imported = result.imported;
        skipped = result.skipped;
        summary = result.summary;
      } catch {
        setUploadProgress(null);
        showToast('Errore durante la lettura dei file caricati.');
        return;
      } finally {
        setUploadProgress(null);
      }

      if (imported.length === 0) {
        showToast(
          skipped.length > 0
            ? `Nessun file compatibile (${skipped.slice(0, 2).join(', ')}).`
            : 'Nessun file caricato.'
        );
        return;
      }

      const previousSnapshot = activeProject.files.map((f) => ({ ...f }));
      const fileMap = new Map(activeProject.files.map((f) => [f.path, { ...f }]));
      const changedPaths: string[] = [];

      for (const file of imported) {
        fileMap.set(file.path, file);
        if (!changedPaths.includes(file.path)) {
          changedPaths.push(file.path);
        }
      }

      const nextFiles = Array.from(fileMap.values()).sort((a, b) =>
        a.path === 'index.html'
          ? -1
          : b.path === 'index.html'
            ? 1
            : a.path.localeCompare(b.path)
      );

      const historyEntry: PatchHistoryEntry = {
        id: 'hist_upload_' + Date.now(),
        timestamp: Date.now(),
        label:
          changedPaths.length === 1
            ? `Caricato ${changedPaths[0]}`
            : `Caricati ${changedPaths.length} file`,
        summary: `${changedPaths.length} file importati`,
        filesChanged: changedPaths,
        snapshot: nextFiles.map((f) => ({ ...f })),
        previousSnapshot,
      };

      updateActiveProject((proj) => ({
        ...proj,
        files: nextFiles,
        history: [...proj.history.slice(-24), historyEntry],
        messages: [
          ...proj.messages,
          {
            id: 'msg_upload_' + Date.now(),
            role: 'system',
            text:
              changedPaths.length === 1
                ? `Importato "${changedPaths[0]}". Ora puoi chiedermi cosa cambiare.`
                : `Importati ${changedPaths.length} file. Ora puoi chiedermi cosa cambiare.`,
            timestamp: Date.now(),
            appliedFiles: changedPaths,
            historyId: historyEntry.id,
          },
        ],
      }));

      setSelectedFilePath(
        nextFiles.some((f) => f.path === 'index.html')
          ? 'index.html'
          : changedPaths[0] || nextFiles[0]?.path || 'index.html'
      );
      setConsoleLogs([]);
      setPreviewRefreshKey((k) => k + 1);
      setMobilePane('preview');
      showToast(
        summary
          ? skipped.length > 0
            ? `${summary} (${skipped.length} saltati).`
            : summary
          : skipped.length > 0
            ? `Caricati ${changedPaths.length} file (${skipped.length} saltati).`
            : `Caricati ${changedPaths.length} file!`
      );
    },
    [activeProject.files, showToast, updateActiveProject]
  );

  // Opens an external HTML / MHTML / ZIP directly in the iPhone-ready fullscreen viewer
  // without altering or overwriting the user's currently active project.
  const handleOpenHtmlFilesFullscreen = useCallback(
    async (fileList: FileList) => {
      if (!fileList || fileList.length === 0) return;
      const pickedName = fileList[0]?.name || 'pagina.html';
      setUploadProgress({
        stage: 'reading',
        current: 0,
        total: fileList.length,
        currentFile: pickedName,
      });
      try {
        const result = await importUploadedFiles(fileList, (progress) => {
          setUploadProgress(progress);
        });
        if (result.imported.length === 0) {
          showToast('Nessun file HTML/MHTML/ZIP compatibile trovato.');
          return;
        }
        const displayTitle = pickedName.replace(/\.(html?|mhtml?|zip)$/i, '') || 'Pagina HTML';
        setFullscreenState({
          open: true,
          overrideHtml: null,
          overrideFiles: result.imported,
          overrideTitle: displayTitle,
        });
      } catch {
        showToast('Impossibile aprire il file HTML selezionato.');
      } finally {
        setUploadProgress(null);
      }
    },
    [showToast]
  );

  const handleDragEnter = (e: DragEvent<HTMLDivElement>) => {
    if (activeSection === 'studio') return;
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragCounterRef.current += 1;
    setIsDraggingFiles(true);
  };

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    if (activeSection === 'studio') return;
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
  };

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (activeSection === 'studio') return;
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1);
    if (dragCounterRef.current === 0) {
      setIsDraggingFiles(false);
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    if (activeSection === 'studio') return;
    if (!e.dataTransfer?.files || e.dataTransfer.files.length === 0) return;
    e.preventDefault();
    dragCounterRef.current = 0;
    setIsDraggingFiles(false);
    void handleUploadFiles(e.dataTransfer.files);
  };

  const handleRestoreHistory = (historyId: string, toPrevious: boolean) => {
    const entry = activeProject.history.find((h) => h.id === historyId);
    if (!entry) return;
    const restored = (toPrevious ? entry.previousSnapshot : entry.snapshot).map((f) => ({
      ...f,
    }));

    updateActiveProject((proj) => ({
      ...proj,
      files: restored,
      messages: [
        ...proj.messages,
        {
          id: 'msg_restore_' + Date.now(),
          role: 'system',
          text: toPrevious
            ? `Annullata modifica "${entry.label}".`
            : `Ripristinato stato "${entry.label}".`,
          timestamp: Date.now(),
        },
      ],
    }));

    setConsoleLogs([]);
    setPreviewRefreshKey((k) => k + 1);
    showToast(toPrevious ? 'Modifica annullata.' : 'Versione ripristinata.');
  };

  const handleUpdatePwaConfig = (pwa: PWAConfig) => {
    updateActiveProject((proj) => ({ ...proj, pwa }));
  };

  const handleApplyPwaFiles = async (pwa: PWAConfig) => {
    const previousSnapshot = activeProject.files.map((f) => ({ ...f }));
    const { nextFiles } = await applyPwaToFiles(activeProject.files, pwa);
    const historyEntry: PatchHistoryEntry = {
      id: 'hist_pwa_' + Date.now(),
      timestamp: Date.now(),
      label: 'Configurazione PWA e icone',
      summary: 'Aggiunti manifest.json, sw.js e icone PNG',
      filesChanged: [
        'index.html',
        'manifest.json',
        'sw.js',
        'pwa-192x192.png',
        'pwa-512x512.png',
        'pwa-maskable-512x512.png',
        'apple-touch-icon.png',
      ],
      snapshot: nextFiles.map((f) => ({ ...f })),
      previousSnapshot,
    };

    updateActiveProject((proj) => ({
      ...proj,
      pwa,
      files: nextFiles,
      history: [...proj.history.slice(-24), historyEntry],
      messages: [
        ...proj.messages,
        {
          id: 'msg_pwa_' + Date.now(),
          role: 'system',
          text: 'File PWA generati e collegati in index.html.',
          timestamp: Date.now(),
          appliedFiles: ['manifest.json', 'sw.js', 'icone PNG'],
          historyId: historyEntry.id,
        },
      ],
    }));
    showToast('File PWA applicati al progetto.');
  };

  const handleUpdateGitHubConfig = useCallback(
    (github: GitHubConfig) => {
      updateActiveProject((proj) => ({ ...proj, github }));
    },
    [updateActiveProject]
  );

  const handleOpenProjectsModal = useCallback(() => setProjectModal('switch'), []);
  const handleOpenCreateModal = useCallback(() => setProjectModal('create'), []);
  const handleToggleTheme = useCallback(
    () => setTheme((t) => (t === 'dark' ? 'light' : 'dark')),
    []
  );
  const handleReloadApp = useCallback(() => {
    void flushPendingSaves().finally(() => window.location.reload());
  }, []);

  const handleApplyGeneratedFiles = useCallback(
    (filesToUpsert: Array<{ path: string; content: string }>, label: string) => {
      if (filesToUpsert.length === 0) return;
      const now = Date.now();
      const previousSnapshot = activeProject.files.map((f) => ({ ...f }));
      const fileMap = new Map(activeProject.files.map((f) => [f.path, { ...f }]));
      const changedPaths: string[] = [];

      for (const item of filesToUpsert) {
        fileMap.set(item.path, {
          path: item.path,
          content: item.content,
          updatedAt: now,
        });
        changedPaths.push(item.path);
      }

      const nextFiles = Array.from(fileMap.values()).sort((a, b) =>
        a.path === 'index.html'
          ? -1
          : b.path === 'index.html'
            ? 1
            : a.path.localeCompare(b.path)
      );

      const historyEntry: PatchHistoryEntry = {
        id: 'hist_cf2_' + now,
        timestamp: now,
        label: label.slice(0, 70),
        summary: `${changedPaths.length} file aggiornati`,
        filesChanged: changedPaths,
        snapshot: nextFiles.map((f) => ({ ...f })),
        previousSnapshot,
      };

      updateActiveProject((proj) => ({
        ...proj,
        files: nextFiles,
        history: [...proj.history.slice(-24), historyEntry],
        messages: [
          ...proj.messages,
          {
            id: 'msg_cf2_' + now,
            role: 'system',
            text: `${label} (${changedPaths.join(', ')}).`,
            timestamp: now,
            appliedFiles: changedPaths,
            historyId: historyEntry.id,
          },
        ],
      }));
      showToast(label);
    },
    [activeProject.files, showToast, updateActiveProject]
  );

  const handleCreateProject = (
    templateId: ProjectTemplateId,
    name: string,
    description: string
  ) => {
    const next = createProjectFromTemplate(templateId, name, description);
    setProjects((prev) => [next, ...prev]);
    setActiveProjectId(next.id);
    setSelectedFilePath('index.html');
    setConsoleLogs([]);
    setActiveSection('editor');
    showToast(`Progetto "${next.name}" creato.`);
  };

  const handleDuplicateProject = (id: string) => {
    const source = projects.find((p) => p.id === id);
    if (!source) return;
    const now = Date.now();
    const copy: Project = {
      ...JSON.parse(JSON.stringify(source)),
      id: 'proj_' + now + '_' + Math.random().toString(36).slice(2, 6),
      name: `${source.name} (copia)`,
      createdAt: now,
      updatedAt: now,
    };
    setProjects((prev) => [copy, ...prev]);
    setActiveProjectId(copy.id);
    showToast('Progetto duplicato.');
  };

  const handleDeleteProject = (id: string) => {
    const remaining = projects.filter((p) => p.id !== id);
    if (remaining.length === 0) {
      const fresh = createProjectFromTemplate('blank', 'Nuova App');
      setProjects([fresh]);
      setActiveProjectId(fresh.id);
      setSelectedFilePath('index.html');
      setConsoleLogs([]);
      setAttachedError('');
      setPendingPatch(null);
      setActiveSection('editor');
      setMobilePane('chat');
      showToast('Progetto eliminato. Spazio pulito pronto.');
      return;
    }
    setProjects(remaining);
    if (activeProjectId === id) {
      setActiveProjectId(remaining[0].id);
      setSelectedFilePath(remaining[0].files[0]?.path || 'index.html');
      setConsoleLogs([]);
      setAttachedError('');
      setPendingPatch(null);
    }
    showToast('Progetto eliminato.');
  };

  const handleDeleteAllProjects = (toastMsg = 'Tutti i progetti eliminati.') => {
    const fresh = createProjectFromTemplate('blank', 'Nuova App');
    setProjects([fresh]);
    setActiveProjectId(fresh.id);
    scheduleSaveProjects([fresh], fresh.id, undefined, true);
    setSelectedFilePath('index.html');
    setConsoleLogs([]);
    setAttachedError('');
    setPendingPatch(null);
    setPrefillBridge(null);
    setProjectModal(null);
    setPreviewRefreshKey((k) => k + 1);
    setActiveSection('editor');
    setMobilePane('chat');
    showToast(toastMsg);
  };

  const handleImportProjects = (imported: Project[]) => {
    setProjects((prev) => {
      const existingIds = new Set(prev.map((p) => p.id));
      const merged = [...prev];
      imported.forEach((p) => {
        if (!p || !Array.isArray(p.files)) return;
        const nextId = existingIds.has(p.id)
          ? 'proj_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6)
          : p.id;
        merged.unshift({ ...p, id: nextId });
      });
      return merged;
    });
  };

  const findMatchingProject = useCallback(
    (name: string, files: ProjectFile[]): Project | undefined => {
      const targetName = (name || '').trim().toLowerCase();
      // 1. Exact project name match (prefer one with GitHub link)
      const byName = projects
        .filter((p) => p.name.trim().toLowerCase() === targetName && targetName.length > 0)
        .sort((a, b) => (b.github.lastPushedAt || 0) - (a.github.lastPushedAt || 0));
      if (byName.length > 0) return byName[0];

      // 2. Non-generic package.json "name" match
      const extractPkgName = (list: ProjectFile[]): string => {
        const pkg = list.find((f) => !f.isBinary && f.path.toLowerCase() === 'package.json');
        if (!pkg) return '';
        try {
          const parsed = JSON.parse(pkg.content) as { name?: unknown };
          const raw = typeof parsed.name === 'string' ? parsed.name.trim().toLowerCase() : '';
          if (!raw || /^(app|my-app|vite-project|react-example|project|starter)$/.test(raw)) {
            return '';
          }
          return raw;
        } catch {
          return '';
        }
      };

      const incomingPkgName = extractPkgName(files);
      if (incomingPkgName) {
        const byPkg = projects
          .filter((p) => extractPkgName(p.files) === incomingPkgName)
          .sort((a, b) => (b.github.lastPushedAt || 0) - (a.github.lastPushedAt || 0));
        if (byPkg.length > 0) return byPkg[0];
      }

      // 3. Strong source-file fingerprint overlap (e.g. modified ZIP renamed to something-v2.zip)
      const codePaths = (list: ProjectFile[]): Set<string> =>
        new Set(
          list
            .filter(
              (f) =>
                !f.isBinary &&
                /^(src|server|api)\/|^index\.html$/i.test(f.path.replace(/\\/g, '/'))
            )
            .map((f) => f.path.replace(/\\/g, '/').toLowerCase())
        );

      const incomingPaths = codePaths(files);
      if (incomingPaths.size >= 5) {
        let bestProj: Project | undefined;
        let bestScore = 0;
        for (const p of projects) {
          const pPaths = codePaths(p.files);
          if (pPaths.size < 5) continue;
          let shared = 0;
          for (const path of incomingPaths) {
            if (pPaths.has(path)) shared++;
          }
          const minSize = Math.min(incomingPaths.size, pPaths.size);
          const ratio = shared / minSize;
          if (shared >= 5 && ratio >= 0.6) {
            const score = ratio * 100 + (p.github.lastPushedAt ? 20 : 0) + (p.github.repo ? 10 : 0);
            if (score > bestScore) {
              bestScore = score;
              bestProj = p;
            }
          }
        }
        if (bestProj) return bestProj;
      }

      return undefined;
    },
    [projects]
  );

  const handleImportProjectFromStudio = (
    name: string,
    files: ProjectFile[],
    reuseExisting = false
  ) => {
    const sortedFiles = [...files].sort((a, b) =>
      a.path === 'index.html'
        ? -1
        : b.path === 'index.html'
          ? 1
          : a.path.localeCompare(b.path)
    );
    const existing = reuseExisting ? findMatchingProject(name, files) : undefined;

    if (existing) {
      const maxHistory = sortedFiles.length > 30 ? 2 : 12;
      const previousSnapshot = existing.files.map((f) => ({ ...f }));
      const historyEntry: PatchHistoryEntry = {
        id: 'hist_studio_' + Date.now(),
        timestamp: Date.now(),
        label: 'Modifica applicata da Studio Codice',
        summary: `${sortedFiles.length} file aggiornati`,
        filesChanged: sortedFiles.slice(0, 12).map((f) => f.path),
        snapshot: sortedFiles.map((f) => ({ ...f })),
        previousSnapshot,
      };
      setProjects((prev) =>
        prev.map((p) =>
          p.id === existing.id
            ? {
                ...p,
                files: sortedFiles,
                updatedAt: Date.now(),
                history: [...p.history.slice(-maxHistory), historyEntry],
              }
            : p
        )
      );
      setActiveProjectId(existing.id);
      setSelectedFilePath(
        sortedFiles.some((f) => f.path === 'index.html')
          ? 'index.html'
          : sortedFiles[0]?.path || 'index.html'
      );
      setConsoleLogs([]);
      setPreviewRefreshKey((k) => k + 1);
      setActiveSection('editor');
      setMobilePane('preview');
      showToast(`Modifica applicata: anteprima di "${existing.name}" aggiornata.`);
      return;
    }

    const next = createProjectFromTemplate('blank', name || 'Progetto importato');
    const hydrated: Project = {
      ...next,
      files: sortedFiles,
      messages: [
        {
          id: 'msg_studio_' + Date.now(),
          role: 'system',
          text: `Importati ${sortedFiles.length} file da Studio Codice. Ora puoi chiedere modifiche qui.`,
          timestamp: Date.now(),
          appliedFiles: sortedFiles.slice(0, 8).map((f) => f.path),
        },
      ],
    };
    setProjects((prev) => [hydrated, ...prev]);
    setActiveProjectId(hydrated.id);
    setSelectedFilePath(
      sortedFiles.some((f) => f.path === 'index.html')
        ? 'index.html'
        : sortedFiles[0]?.path || 'index.html'
    );
    setConsoleLogs([]);
    setPreviewRefreshKey((k) => k + 1);
    setActiveSection('editor');
    setMobilePane('preview');
    showToast(`"${hydrated.name}" aperto nell’anteprima (${sortedFiles.length} file).`);
  };

  const handleGoToGitHubFromStudio = (
    name: string,
    files: ProjectFile[],
    isActiveSource: boolean
  ) => {
    if (isActiveSource) {
      setActiveSection('github');
      showToast('Pronto per aggiornare la stessa repository su GitHub.');
      return;
    }

    // Reuse an existing project matching by name, package.json name, or source-file overlap
    // so uploading a renamed modified ZIP still updates the exact same GitHub repository
    const existing = findMatchingProject(name, files);
    const sortedFiles = [...files].sort((a, b) =>
      a.path === 'index.html'
        ? -1
        : b.path === 'index.html'
          ? 1
          : a.path.localeCompare(b.path)
    );
    if (existing) {
      setProjects((prev) =>
        prev.map((p) =>
          p.id === existing.id
            ? { ...p, files: sortedFiles, updatedAt: Date.now() }
            : p
        )
      );
      setActiveProjectId(existing.id);
      setActiveSection('github');
      showToast(
        existing.github.repo
          ? `"${existing.name}" aggiornato: pronto per push su ${existing.github.owner ? `${existing.github.owner}/` : ''}${existing.github.repo}.`
          : `"${existing.name}" aggiornato e pronto per il push sullo stesso link GitHub.`
      );
      return;
    }

    const next = createProjectFromTemplate('blank', name || 'Progetto potenziato');
    const hydrated: Project = { ...next, files: sortedFiles };
    setProjects((prev) => [hydrated, ...prev]);
    setActiveProjectId(hydrated.id);
    setActiveSection('github');
    showToast(`"${hydrated.name}" pronto da pubblicare su GitHub.`);
  };

  const handleUpdateActiveProjectFilesFromStudio = useCallback(
    (
      nextFiles: ProjectFile[],
      label: string,
      changedPaths: string[],
      openPreview = false
    ) => {
      const previousSnapshot = activeProject.files.map((f) => ({ ...f }));
      const sortedFiles = [...nextFiles].sort((a, b) =>
        a.path === 'index.html'
          ? -1
          : b.path === 'index.html'
            ? 1
            : a.path.localeCompare(b.path)
      );

      const historyEntry: PatchHistoryEntry = {
        id: 'hist_studio_' + Date.now(),
        timestamp: Date.now(),
        label: label.slice(0, 70),
        summary: `${changedPaths.length} file aggiornati da Studio Codice`,
        filesChanged: changedPaths,
        snapshot: sortedFiles.map((f) => ({ ...f })),
        previousSnapshot,
      };

      updateActiveProject((proj) => ({
        ...proj,
        files: sortedFiles,
        history: [...proj.history.slice(-24), historyEntry],
        messages: [
          ...proj.messages,
          {
            id: 'msg_studio_fix_' + Date.now(),
            role: 'system',
            text: `Studio Codice: ${label}`,
            timestamp: Date.now(),
            appliedFiles: changedPaths.slice(0, 10),
            historyId: historyEntry.id,
          },
        ],
      }));

      setConsoleLogs([]);
      setPreviewRefreshKey((k) => k + 1);
      if (openPreview) {
        const firstExisting = changedPaths.find((p) =>
          sortedFiles.some((f) => f.path === p)
        );
        if (firstExisting) {
          setSelectedFilePath(firstExisting);
        }
        setActiveSection('editor');
        setMobilePane('preview');
      }
      showToast(
        openPreview
          ? `${label} — anteprima aggiornata!`
          : label
      );
    },
    [activeProject.files, showToast, updateActiveProject]
  );

  const handleAskAiWithPrompt = useCallback(
    (
      prompt: string,
      filePaths?: string[],
      sourceFiles?: { name: string; files: ProjectFile[] }
    ) => {
      if (sourceFiles && sourceFiles.files.length > 0) {
        handleImportProjectFromStudio(sourceFiles.name, sourceFiles.files);
      } else {
        setActiveSection('editor');
      }
      setMobilePane('chat');
      setPrefillBridge({
        id: Date.now(),
        text: prompt,
        filePaths,
      });
    },
    [handleImportProjectFromStudio]
  );

  const handleCopyRetryPrompt = useCallback(
    async (item: PatchPreviewItem) => {
      const attemptedFind = item.operation.blocks?.[0]?.search;
      const retryPrompt = buildPatchRetryPrompt({
        projectName: activeProject.name,
        filePath: item.operation.path,
        errorMessage: item.errorMessage,
        files: activeProject.files,
        attemptedFind,
      });
      try {
        await navigator.clipboard.writeText(retryPrompt);
        showToast('Righe reali copiate! Incollale nell’AI per riprovare.');
      } catch {
        setPrefillBridge({
          id: Date.now(),
          text: `Correggi la modifica su ${item.operation.path}: ${item.errorMessage || ''}`,
          filePaths: [item.operation.path],
        });
        showToast('Copia manuale richiesta: file allegato in Ponte AI.');
      }
    },
    [activeProject.files, activeProject.name, showToast]
  );

  const handleQuickExportHtml = () => {
    const html = buildSingleFileHtml(activeProject.files, {
      forPreview: false,
      titleFallback: activeProject.name,
    });
    triggerFileDownload(
      html,
      `${slugify(activeProject.name)}.html`,
      'text/html;charset=utf-8'
    );
    showToast(`Scaricato ${slugify(activeProject.name)}.html`);
  };

  const handleLog = useCallback((entry: PreviewConsoleEntry) => {
    setConsoleLogs((prev) => [...prev.slice(-49), entry]);
  }, []);

  return (
    <div
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative h-screen flex flex-col overflow-hidden bg-[#F6F7F9] dark:bg-[#0C0E12] text-slate-900 dark:text-[#E6E9EF]"
    >
      <TopBar
        project={activeProject}
        activeSection={activeSection}
        theme={theme}
        onSelectSection={setActiveSection}
        onOpenProjects={handleOpenProjectsModal}
        onNewProject={handleOpenCreateModal}
        onToggleTheme={handleToggleTheme}
        onReloadApp={handleReloadApp}
      />

      {activeSection === 'editor' && (
        <main className="flex-1 flex flex-col min-h-0 overflow-hidden">
          {/* Mobile single-pane switcher (prevents squished/blank preview on narrow screens) */}
          <div className="md:hidden h-10 px-3 flex items-center gap-1 bg-slate-50 dark:bg-[#11141A] border-b border-slate-200 dark:border-[#232833] shrink-0">
            {(
              [
                { id: 'chat', label: 'Chat' },
                { id: 'preview', label: 'Anteprima' },
                { id: 'code', label: 'Codice' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                title={
                  item.id === 'chat'
                    ? 'Doppio tocco: azzera tutti i progetti e svuota l’anteprima'
                    : undefined
                }
                onClick={() => {
                  if (item.id === 'chat') {
                    const now = Date.now();
                    const elapsed = now - lastChatTapRef.current;
                    if (mobilePane === 'chat' && elapsed > 40 && elapsed < 420) {
                      lastChatTapRef.current = 0;
                      handleDeleteAllProjects('Tutto azzerato: anteprima e progetti puliti.');
                      return;
                    }
                    lastChatTapRef.current = now;
                  } else {
                    lastChatTapRef.current = 0;
                  }
                  setMobilePane(item.id);
                }}
                className={`flex-1 py-1.5 rounded-md text-xs font-medium transition-colors ${
                  mobilePane === item.id
                    ? 'bg-white dark:bg-[#252C39] text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="flex-1 flex flex-col md:flex-row min-h-0 overflow-hidden">
            <div
              className={`${
                mobilePane === 'chat' ? 'flex' : 'hidden'
              } md:flex flex-1 md:flex-none min-h-0 overflow-hidden`}
            >
              <AssistantPanel
                project={activeProject}
                attachedError={attachedError}
                onClearAttachedError={() => setAttachedError('')}
                onInspectPatch={handleInspectPatch}
                onOpenLastDiff={handleOpenLastDiff}
                onRestoreHistory={handleRestoreHistory}
                onUploadFiles={handleUploadFiles}
                prefillRequest={prefillBridge}
                onConsumePrefill={() => setPrefillBridge(null)}
              />
            </div>

            <div
              className={`${
                mobilePane === 'chat' ? 'hidden md:flex' : 'flex'
              } flex-1 flex-col min-w-0 min-h-0 overflow-hidden`}
            >
              {/* Workspace view bar (desktop/tablet) */}
              <div className="hidden md:flex h-10 px-3 items-center justify-between gap-2 bg-slate-50 dark:bg-[#11141A] border-b border-slate-200 dark:border-[#232833] shrink-0">
                <div className="flex items-center gap-1 p-0.5 rounded-md bg-slate-200/70 dark:bg-[#181C24]">
                  {(
                    [
                      { id: 'preview', label: 'Anteprima', icon: Eye },
                      { id: 'code', label: 'Codice', icon: Code2 },
                      { id: 'split', label: 'Diviso', icon: Columns2 },
                    ] as const
                  ).map(({ id, label, icon: Icon }) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setSplitMode(id)}
                      className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-medium whitespace-nowrap transition-colors ${
                        splitMode === id
                          ? 'bg-white dark:bg-[#262D3A] text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <Icon className="w-3 h-3" />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={handleQuickExportHtml}
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-[#1D232E] whitespace-nowrap transition-colors"
                  title="Scarica subito come unico file HTML"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>HTML unico</span>
                </button>
              </div>

              {/* Editor & Live Preview panes */}
              <div className="flex-1 flex min-w-0 min-h-0 overflow-hidden">
                <div
                  className={`${
                    mobilePane === 'code' ? 'flex' : 'hidden'
                  } ${
                    splitMode !== 'preview' ? 'md:flex' : 'md:hidden'
                  } min-w-0 min-h-0 flex-1 ${
                    splitMode === 'split'
                      ? 'md:border-r border-slate-200 dark:border-[#232833]'
                      : ''
                  }`}
                >
                  <FileExplorer
                    files={activeProject.files}
                    selectedPath={activeFile?.path || ''}
                    onSelectFile={setSelectedFilePath}
                    onCreateFile={handleCreateFile}
                    onRenameFile={handleRenameFile}
                    onDeleteFile={handleDeleteFile}
                    onUploadFiles={handleUploadFiles}
                    onAskAiForFile={(path) => {
                      setMobilePane('chat');
                      setPrefillBridge({
                        id: Date.now(),
                        text: `Modifica ${path}: `,
                        filePaths: [path],
                      });
                    }}
                  />
                  <CodeEditor
                    file={activeFile}
                    onChangeContent={handleChangeFileContent}
                    onReplaceBinaryFile={handleReplaceBinaryFile}
                  />
                </div>

                <div
                  className={`${
                    mobilePane === 'preview' ? 'flex' : 'hidden'
                  } ${
                    splitMode !== 'code' ? 'md:flex' : 'md:hidden'
                  } flex-1 min-w-0 min-h-0`}
                >
                  <PreviewPane
                    projectId={activeProject.id}
                    projectName={activeProject.name}
                    files={activeProject.files}
                    refreshKey={previewRefreshKey}
                    consoleLogs={consoleLogs}
                    onRefresh={() => {
                      setConsoleLogs([]);
                      setPreviewRefreshKey((k) => k + 1);
                    }}
                    onLog={handleLog}
                    onClearLogs={() => setConsoleLogs([])}
                    onSendErrorToPrompt={(err) => {
                      setAttachedError(err);
                      setMobilePane('chat');
                      showToast('Errore allegato al prompt.');
                    }}
                    onUploadFiles={handleUploadFiles}
                    onOpenHtmlFullscreen={(fileList) => {
                      void handleOpenHtmlFilesFullscreen(fileList);
                    }}
                    onOpenFullscreen={(liveHtml) => {
                      setFullscreenState({
                        open: true,
                        overrideHtml: liveHtml || null,
                        overrideFiles: null,
                        overrideTitle: null,
                      });
                    }}
                    activeFilePath={activeFile?.path}
                    onVisualTextEdit={handleVisualTextEdit}
                    onVisualImageReplace={handleVisualImageReplace}
                  />
                </div>
              </div>
            </div>
          </div>
        </main>
      )}

      {activeSection !== 'editor' && (
        <Suspense
          fallback={
            <div className="flex-1 min-h-0 flex items-center justify-center bg-slate-50 dark:bg-[#0C0E12] text-slate-500 dark:text-slate-400">
              <Loader2 className="w-5 h-5 animate-spin mr-2 text-blue-500" />
              <span className="text-xs font-medium">Caricamento sezione...</span>
            </div>
          }
        >
          {activeSection === 'studio' && (
            <CodeStudioView
              project={activeProject}
              onImportAsProject={handleImportProjectFromStudio}
              onUpdateActiveProjectFiles={handleUpdateActiveProjectFilesFromStudio}
              onShowToast={showToast}
              onAskAiWithPrompt={handleAskAiWithPrompt}
              onGoToGitHub={handleGoToGitHubFromStudio}
            />
          )}

          {activeSection === 'snippets' && (
            <SnippetsView
              project={activeProject}
              onInsertFiles={handleApplyGeneratedFiles}
              onShowToast={showToast}
            />
          )}

          {activeSection === 'pwa' && (
            <PwaView
              project={activeProject}
              onUpdatePwaConfig={handleUpdatePwaConfig}
              onApplyPwaFiles={handleApplyPwaFiles}
            />
          )}

          {activeSection === 'github' && (
            <GitHubView
              project={activeProject}
              onUpdateGitHubConfig={handleUpdateGitHubConfig}
              onApplyProjectFiles={handleApplyGeneratedFiles}
            />
          )}

          {activeSection === 'export' && (
            <ExportView
              project={activeProject}
              allProjects={projects}
              onImportProjects={handleImportProjects}
              onOpenFullscreen={() =>
                setFullscreenState({
                  open: true,
                  overrideHtml: null,
                  overrideFiles: null,
                  overrideTitle: null,
                })
              }
              onOpenHtmlFullscreen={(fileList) => {
                void handleOpenHtmlFilesFullscreen(fileList);
              }}
            />
          )}
        </Suspense>
      )}

      {pendingPatch && (
        <DiffModal
          items={pendingPatch.items}
          warnings={pendingPatch.warnings}
          readOnly={pendingPatch.readOnly}
          title={pendingPatch.title}
          onClose={() => setPendingPatch(null)}
          onApply={handleApplyPatch}
          onCopyRetryPrompt={(item) => {
            void handleCopyRetryPrompt(item);
          }}
        />
      )}

      {isDraggingFiles && (
        <div className="fixed inset-0 z-50 pointer-events-none flex items-center justify-center bg-blue-600/15 backdrop-blur-[2px] border-2 border-dashed border-blue-500 m-2 rounded-2xl">
          <div className="flex flex-col items-center gap-2 px-6 py-5 rounded-2xl bg-white dark:bg-[#131720] shadow-xl border border-slate-200 dark:border-[#2A3242]">
            <Upload className="w-7 h-7 text-blue-600 dark:text-blue-400" />
            <p className="text-sm font-semibold text-slate-900 dark:text-white">
              Rilascia file o ZIP qui per caricarli
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              HTML, pagine offline MHTML/MHT (anche senza estensione), CSS, JS, JSON, immagini o ZIP
            </p>
          </div>
        </div>
      )}

      {projectModal && (
        <ProjectManagerModal
          mode={projectModal}
          projects={projects}
          activeProjectId={activeProjectId}
          onClose={() => setProjectModal(null)}
          onSelectProject={(id) => {
            setActiveProjectId(id);
            setConsoleLogs([]);
            setAttachedError('');
          }}
          onCreateProject={handleCreateProject}
          onDuplicateProject={handleDuplicateProject}
          onDeleteProject={handleDeleteProject}
          onDeleteAllProjects={handleDeleteAllProjects}
        />
      )}

      {uploadProgress && (
        <div
          role="status"
          aria-live="polite"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 backdrop-blur-[2px] p-4"
        >
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#131822] border border-slate-200 dark:border-[#2A3344] shadow-2xl p-5 space-y-3">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                <Loader2 className="w-5 h-5 animate-spin" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-slate-900 dark:text-white">
                  {uploadProgress.stage === 'reading'
                    ? 'Apertura file in corso...'
                    : 'Caricamento progetto in corso...'}
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                  {uploadProgress.total > 0 && uploadProgress.current > 0
                    ? `${uploadProgress.current} di ${uploadProgress.total} file elaborati`
                    : 'Preparazione archivio...'}
                </p>
              </div>
            </div>

            <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-[#202736] overflow-hidden">
              <div
                className={`h-full rounded-full bg-blue-600 transition-all duration-150 ${(() => {
                  if (uploadProgress.total <= 0 || uploadProgress.current <= 0) return 'w-[12%] animate-pulse';
                  const pct = Math.round((uploadProgress.current / uploadProgress.total) * 100);
                  if (pct >= 95) return 'w-full';
                  if (pct >= 85) return 'w-[88%]';
                  if (pct >= 75) return 'w-3/4';
                  if (pct >= 60) return 'w-3/5';
                  if (pct >= 45) return 'w-1/2';
                  if (pct >= 30) return 'w-1/3';
                  if (pct >= 15) return 'w-1/5';
                  return 'w-[12%]';
                })()}`}
              />
            </div>

            {uploadProgress.currentFile && (
              <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
                {uploadProgress.currentFile}
              </p>
            )}
          </div>
        </div>
      )}

      <FullscreenHtmlViewer
        open={fullscreenState.open}
        title={fullscreenState.overrideTitle || activeProject.name}
        projectId={
          fullscreenState.overrideTitle
            ? `ext_${slugify(fullscreenState.overrideTitle)}`
            : activeProject.id
        }
        files={fullscreenState.overrideFiles || activeProject.files}
        overrideHtml={fullscreenState.overrideHtml}
        onClose={() =>
          setFullscreenState({
            open: false,
            overrideHtml: null,
            overrideFiles: null,
            overrideTitle: null,
          })
        }
        onPickHtmlFiles={(fileList) => {
          void handleOpenHtmlFilesFullscreen(fileList);
        }}
        onToast={showToast}
      />

      <MobileSaveSheet
        payload={pendingDownload}
        onClose={() => setPendingDownload(null)}
        onToast={showToast}
      />

      {!isOnline && (
        <div
          role="status"
          className="fixed bottom-4 left-4 z-50 flex items-center gap-2 px-3 py-1.5 rounded-lg bg-amber-600 text-white text-[11px] font-medium shadow-lg"
        >
          <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
          <span>Modalità offline attiva — dati locali disponibili</span>
        </div>
      )}

      {toast && (
        <div
          role="status"
          className="fixed bottom-4 right-4 z-50 px-4 py-2.5 rounded-lg bg-slate-900 dark:bg-white text-white dark:text-slate-900 text-xs font-medium shadow-lg"
        >
          {toast}
        </div>
      )}
    </div>
  );
}
