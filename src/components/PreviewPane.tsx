import { usePreviewIframeBridge } from '../hooks/usePreviewIframeBridge';
import { PreviewBundleError } from './PreviewBundleError';
import { PreviewConsoleDrawer } from './PreviewConsoleDrawer';
import { PreviewToolbar } from './PreviewToolbar';
import { requestPreviewBundle } from '../utils/previewBundleClient';
import { Loader2, Maximize2, MousePointerClick, Upload, X } from 'lucide-react';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PreviewConsoleEntry, PreviewViewport, ProjectFile } from '../types';
import {
  buildSingleFileHtml,
  buildVitePreviewFallback,
  isReactViteProject,
} from '../utils/bundler';
import { loadProjectIframeStorage } from '../utils/iphoneDownload';
import {
  buildVisualEditorScript,
  VisualImageEditPayload,
  VisualTextEditPayload,
} from '../utils/visualEditEngine';

interface PreviewPaneProps {
  projectId?: string;
  projectName: string;
  files: ProjectFile[];
  refreshKey: number;
  consoleLogs: PreviewConsoleEntry[];
  onRefresh: () => void;
  onLog: (entry: PreviewConsoleEntry) => void;
  onClearLogs: () => void;
  onSendErrorToPrompt: (errorText: string) => void;
  onUploadFiles: (fileList: FileList) => void;
  onOpenHtmlFullscreen?: (fileList: FileList) => void;
  onOpenFullscreen?: (liveHtml?: string) => void;
  activeFilePath?: string;
  onVisualTextEdit?: (payload: VisualTextEditPayload) => void;
  onVisualImageReplace?: (payload: VisualImageEditPayload, file: File) => void;
}

const VIEWPORT_WIDTH: Record<PreviewViewport, string> = {
  desktop: '100%',
  tablet: '768px',
  mobile: '390px',
};

const MAX_VISUAL_IMAGE_BYTES = 6 * 1024 * 1024;

export const PreviewPane = memo(function PreviewPane({
  projectId,
  projectName,
  files,
  refreshKey,
  consoleLogs,
  onRefresh,
  onLog,
  onClearLogs,
  onSendErrorToPrompt,
  onUploadFiles,
  onOpenHtmlFullscreen,
  onOpenFullscreen,
  activeFilePath,
  onVisualTextEdit,
  onVisualImageReplace,
}: PreviewPaneProps) {
  const [viewport, setViewport] = useState<PreviewViewport>('desktop');
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [reactViewMode, setReactViewMode] = useState<'live' | 'structure'>('live');
  const [editMode, setEditMode] = useState(false);
  const [editCount, setEditCount] = useState(0);
  const [frozenSrcDoc, setFrozenSrcDoc] = useState<string | null>(null);
  const [bundleSyncTick, setBundleSyncTick] = useState(0);
  const [bundleState, setBundleState] = useState<{
    loading: boolean;
    html: string;
    error: string | null;
    backendUnavailable?: boolean;
    warnings: string[];
  }>({ loading: false, html: '', error: null, backendUnavailable: false, warnings: [] });
  const [dismissedNotice, setDismissedNotice] = useState(false);
  const [copiedError, setCopiedError] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const pendingImagePayloadRef = useRef<VisualImageEditPayload | null>(null);
  const visualEditDirtyRef = useRef(false);
  const editExitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copiedErrorTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const editModeRef = useRef(editMode);
  editModeRef.current = editMode;

  useEffect(() => {
    return () => {
      if (editExitTimerRef.current) clearTimeout(editExitTimerRef.current);
      if (copiedErrorTimerRef.current) clearTimeout(copiedErrorTimerRef.current);
    };
  }, []);

  // Clear cached live bundle when switching projects so stale HTML never lingers in RAM
  useEffect(() => {
    abortRef.current?.abort();
    setFrozenSrcDoc(null);
    setEditMode(false);
    setBundleState({ loading: false, html: '', error: null, backendUnavailable: false, warnings: [] });
    visualEditDirtyRef.current = false;
  }, [projectId]);

  const hasFiles = files.length > 0;
  const isReactVite = useMemo(() => hasFiles && isReactViteProject(files), [hasFiles, files]);
  const canVisualEdit = hasFiles && !(isReactVite && reactViewMode === 'structure');

  const sendEditModeToIframe = useCallback((enabled: boolean) => {
    try {
      iframeRef.current?.contentWindow?.postMessage(
        { source: 'patchstudio-host', type: 'set-edit-mode', enabled },
        '*'
      );
    } catch {
      // ignore cross-frame issues during mount
    }
  }, []);

  // Compile React/TS/Vite apps in-memory via /api/preview/bundle
  useEffect(() => {
    if (!isReactVite || reactViewMode !== 'live') return;
    // Keep live preview frozen while visual edit mode is active so scroll & DOM stay intact
    if (editModeRef.current && bundleState.html) return;

    setDismissedNotice(false);
    const controller = new AbortController();
    abortRef.current?.abort();
    abortRef.current = controller;

    setBundleState((prev) => ({ ...prev, loading: true, error: null, backendUnavailable: false }));

    const timer = setTimeout(() => {
      void requestPreviewBundle({
        projectId,
        projectName,
        files,
        signal: controller.signal,
      }).then((result) => {
        if (result.aborted || controller.signal.aborted) return;
        if (!result.error && result.html) {
          visualEditDirtyRef.current = false;
        }
        setBundleState({
          loading: false,
          html: result.html,
          error: result.error,
          backendUnavailable: result.backendUnavailable,
          warnings: result.warnings,
        });
        if (result.backendUnavailable) {
          setReactViewMode('structure');
        }
      });
    }, 420);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [isReactVite, reactViewMode, files, projectName, refreshKey, bundleSyncTick]);

  const staticSrcDoc = useMemo(() => {
    if (!hasFiles) return '';
    if (isReactVite) {
      if (reactViewMode === 'live') return '';
      return buildVitePreviewFallback(files, projectName);
    }
    const persistedStorage = projectId ? loadProjectIframeStorage(projectId) : {};
    return buildSingleFileHtml(files, {
      forPreview: true,
      titleFallback: projectName,
      persistedStorage,
    });
  }, [files, projectName, hasFiles, isReactVite, reactViewMode, projectId]);

  const liveSrcDoc = isReactVite
    ? reactViewMode === 'live'
      ? bundleState.html
      : staticSrcDoc
    : staticSrcDoc;

  const activeSrcDoc = editMode && frozenSrcDoc !== null ? frozenSrcDoc : liveSrcDoc;

  // Reset frozen preview snapshot whenever user triggers an explicit refresh
  useEffect(() => {
    setFrozenSrcDoc(null);
    visualEditDirtyRef.current = false;
  }, [refreshKey, reactViewMode, activeFilePath]);

  // Ensure preview exits edit mode and stays fully empty whenever project files are cleared
  useEffect(() => {
    if (!hasFiles) {
      setEditMode(false);
      setFrozenSrcDoc(null);
      setBundleState({ loading: false, html: '', error: null, warnings: [] });
      visualEditDirtyRef.current = false;
    }
  }, [hasFiles]);

  // Keep iframe visual edit mode synchronized
  useEffect(() => {
    sendEditModeToIframe(editMode && canVisualEdit);
  }, [editMode, canVisualEdit, sendEditModeToIframe]);

  const toggleEditMode = () => {
    if (!editMode) {
      setFrozenSrcDoc(liveSrcDoc);
      setEditCount(0);
      visualEditDirtyRef.current = false;
      setEditMode(true);
    } else {
      // Flush any still-focused text/input edit inside the iframe before clearing frozenSrcDoc
      sendEditModeToIframe(false);
      if (editExitTimerRef.current) clearTimeout(editExitTimerRef.current);
      editExitTimerRef.current = setTimeout(() => {
        editExitTimerRef.current = null;
        const wasDirty = visualEditDirtyRef.current;
        visualEditDirtyRef.current = false;
        setEditMode(false);
        setFrozenSrcDoc(null);
        if (isReactVite && wasDirty) {
          setBundleSyncTick((t) => t + 1);
        }
      }, 60);
    }
  };

  usePreviewIframeBridge({
    iframeRef,
    editModeRef,
    visualEditDirtyRef,
    pendingImagePayloadRef,
    imageInputRef,
    sendEditModeToIframe,
    setEditCount,
    setConsoleOpen,
    onLog,
    onVisualTextEdit,
  });

  const handleImageFilePicked = (file: File) => {
    const payload = pendingImagePayloadRef.current;
    pendingImagePayloadRef.current = null;
    if (!payload) return;
    if (file.size > MAX_VISUAL_IMAGE_BYTES) return;

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) return;
      visualEditDirtyRef.current = true;
      setEditCount((c) => c + 1);
      // Apply immediately inside the iframe for zero-latency visual feedback
      try {
        iframeRef.current?.contentWindow?.postMessage(
          {
            source: 'patchstudio-host',
            type: 'apply-image',
            requestId: payload.requestId,
            dataUrl,
            isBackground: payload.isBackground,
          },
          '*'
        );
      } catch {
        // ignore
      }
      onVisualImageReplace?.(payload, file);
    };
    reader.readAsDataURL(file);
  };

  const { errorCount, latestError } = useMemo(() => {
    let count = 0;
    let latest: PreviewConsoleEntry | undefined;
    for (let i = consoleLogs.length - 1; i >= 0; i--) {
      if (consoleLogs[i].level === 'error') {
        count++;
        if (!latest) latest = consoleLogs[i];
      }
    }
    return { errorCount: count, latestError: latest };
  }, [consoleLogs]);

  if (!hasFiles) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center min-w-0 min-h-0 h-full p-6 bg-slate-50 dark:bg-[#090B0E] text-center">
        <div className="max-w-sm space-y-4">
          <h2 className="text-lg font-semibold text-slate-900 dark:text-white tracking-tight">
            La tua app apparirà qui
          </h2>
          <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
            Scrivi cosa vuoi creare nella chat a sinistra, incolla la risposta di Gemini e la vedrai subito dal vivo. Oppure carica file HTML, pagine offline MHTML/MHT o un progetto ZIP.
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5">
            <label className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-white dark:bg-[#171C25] border border-slate-200 dark:border-[#2A3242] text-slate-800 dark:text-slate-100 hover:border-blue-500 cursor-pointer transition-colors">
              <Upload className="w-4 h-4 text-blue-500" />
              <span>Carica file, MHTML o ZIP</span>
              <input
                type="file"
                multiple
                onChange={(e) => {
                  if (e.target.files && e.target.files.length > 0) {
                    onUploadFiles(e.target.files);
                  }
                  e.target.value = '';
                }}
                className="hidden"
              />
            </label>
            {onOpenHtmlFullscreen && (
              <label className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white cursor-pointer transition-colors">
                <Maximize2 className="w-4 h-4" />
                <span>Apri HTML a schermo intero</span>
                <input
                  type="file"
                  accept=".html,.htm,.mhtml,.mht,.zip,text/html,application/zip"
                  onChange={(e) => {
                    if (e.target.files && e.target.files.length > 0) {
                      onOpenHtmlFullscreen(e.target.files);
                    }
                    e.target.value = '';
                  }}
                  className="hidden"
                />
              </label>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 h-full bg-slate-100 dark:bg-[#090B0E]">
      {/* Preview toolbar */}
      <PreviewToolbar
        viewport={viewport}
        onSelectViewport={setViewport}
        isReactVite={isReactVite}
        reactViewMode={reactViewMode}
        onSelectReactViewMode={setReactViewMode}
        canVisualEdit={canVisualEdit}
        editMode={editMode}
        onToggleEditMode={toggleEditMode}
        consoleOpen={consoleOpen}
        errorCount={errorCount}
        onToggleConsole={() => setConsoleOpen((o) => !o)}
        onOpenFullscreen={
          onOpenFullscreen
            ? () => onOpenFullscreen(isReactVite && reactViewMode === 'live' ? liveSrcDoc : undefined)
            : undefined
        }
        onRefresh={() => {
          setFrozenSrcDoc(null);
          visualEditDirtyRef.current = false;
          onRefresh();
        }}
      />

      {/* Hidden image replacement picker triggered when user clicks an image in visual edit mode */}
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        onChange={(e) => {
          const picked = e.target.files?.[0];
          if (picked) handleImageFilePicked(picked);
          e.target.value = '';
        }}
        className="hidden"
      />

      {/* Contextual hint banner while visual click-to-edit mode is active */}
      {editMode && canVisualEdit && (
        <div className="px-3 py-1.5 bg-blue-50 dark:bg-[#132036] border-b border-blue-200/80 dark:border-[#243B61] flex items-center justify-between gap-2 text-[11px] text-blue-800 dark:text-blue-200 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <MousePointerClick className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
            <span className="truncate">
              Clicca su un testo per modificarlo o su un’immagine per sostituirla. Invio per salvare, Esc per annullare.
            </span>
            {editCount > 0 && (
              <span className="tabular-nums font-semibold text-blue-700 dark:text-blue-300 whitespace-nowrap">
                · {editCount} {editCount === 1 ? 'modifica' : 'modifiche'}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={toggleEditMode}
            className="px-2 py-0.5 rounded font-semibold bg-blue-600 text-white hover:bg-blue-500 transition-colors whitespace-nowrap shrink-0"
          >
            Fine
          </button>
        </div>
      )}

      {/* Calm notice when running on a static host (e.g. Vercel) without live React compiler */}
      {isReactVite &&
        reactViewMode === 'structure' &&
        bundleState.backendUnavailable &&
        !dismissedNotice && (
          <div className="px-3 py-2 bg-blue-50 dark:bg-[#131C2B] border-b border-blue-200/80 dark:border-[#243450] flex items-center justify-between gap-2 text-[11px] text-blue-800 dark:text-blue-200 shrink-0">
            <span className="leading-snug">
              Compilatore live non raggiungibile al momento: qui vedi la struttura dell’app. Puoi comunque modificare, usare Ponte AI, Studio Codice e pubblicare.
            </span>
            <button
              type="button"
              onClick={() => setDismissedNotice(true)}
              aria-label="Chiudi avviso"
              className="opacity-70 hover:opacity-100 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

      {/* Subtle notice when cloud services like Firebase are simulated locally */}
      {isReactVite &&
        reactViewMode === 'live' &&
        !dismissedNotice &&
        !bundleState.error &&
        bundleState.warnings.length > 0 && (
          <div className="px-3 py-1.5 bg-blue-50 dark:bg-[#131C2B] border-b border-blue-200/80 dark:border-[#243450] flex items-center justify-between gap-2 text-[11px] text-blue-800 dark:text-blue-200 shrink-0">
            <span className="truncate">{bundleState.warnings[0]}</span>
            <button
              type="button"
              onClick={() => setDismissedNotice(true)}
              aria-label="Chiudi avviso"
              className="opacity-70 hover:opacity-100 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

      {/* Sandboxed live iframe */}
      <div className="flex-1 min-h-0 flex items-stretch justify-center overflow-hidden p-2 sm:p-3">
        <div
          style={{ width: VIEWPORT_WIDTH[viewport], maxWidth: '100%' }}
          className={`relative h-full min-h-0 bg-white dark:bg-[#0D1118] overflow-hidden ${
            viewport !== 'desktop'
              ? 'rounded-xl border border-slate-300 dark:border-[#2C3341] shadow-xl'
              : 'rounded-lg border border-slate-200 dark:border-[#232833]'
          }`}
        >
          {isReactVite && reactViewMode === 'live' && bundleState.loading && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-white/92 dark:bg-[#0D1118]/92">
              <Loader2 className="w-5 h-5 text-blue-600 dark:text-blue-400 animate-spin" />
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Avvio anteprima live…
              </span>
            </div>
          )}

          {isReactVite && reactViewMode === 'live' && bundleState.error && !bundleState.loading ? (
            <PreviewBundleError
              projectName={projectName}
              fileCount={files.length}
              error={bundleState.error}
              warnings={bundleState.warnings}
              backendUnavailable={bundleState.backendUnavailable}
              onSendErrorToPrompt={onSendErrorToPrompt}
              onRefresh={onRefresh}
              onSwitchToStructure={() => setReactViewMode('structure')}
            />
          ) : (
            <iframe
              ref={iframeRef}
              key={`${refreshKey}_${reactViewMode}_${isReactVite ? 'r' : 'v'}`}
              title={`Anteprima live di ${projectName}`}
              srcDoc={activeSrcDoc}
              sandbox="allow-scripts allow-forms allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox"
              onLoad={() => sendEditModeToIframe(editModeRef.current && canVisualEdit)}
              className="block w-full h-full border-0 bg-white"
            />
          )}
        </div>
      </div>

      <PreviewConsoleDrawer
        consoleOpen={consoleOpen}
        consoleLogs={consoleLogs}
        latestError={latestError}
        onSendErrorToPrompt={onSendErrorToPrompt}
        onClearLogs={onClearLogs}
      />
    </div>
  );
});
