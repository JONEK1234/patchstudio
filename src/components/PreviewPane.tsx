import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Loader2,
  Maximize2,
  Monitor,
  MousePointerClick,
  RefreshCw,
  Smartphone,
  Tablet,
  Terminal,
  Trash2,
  Upload,
  Wrench,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PreviewConsoleEntry, PreviewViewport, ProjectFile } from '../types';
import {
  buildSingleFileHtml,
  buildVitePreviewFallback,
  isReactViteProject,
} from '../utils/bundler';
import {
  buildIphoneDownloadBridgeScript,
  loadProjectIframeStorage,
} from '../utils/iphoneDownload';
import {
  buildClientAssetScript,
  prepareFilesForServerBundle,
  PREVIEW_ASSETS_PLACEHOLDER,
} from '../utils/previewAssets';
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

interface BundleResponse {
  ok: boolean;
  html?: string;
  error?: string;
  warnings?: string[];
  stubbedPackages?: string[];
  durationMs?: number;
}

export function PreviewPane({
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
  const editModeRef = useRef(editMode);
  editModeRef.current = editMode;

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
      const payload = {
        projectName,
        skipServerAssets: true,
        files: prepareFilesForServerBundle(files),
      };

      fetch('/api/preview/bundle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal,
      })
        .then(async (res) => {
          const contentType = res.headers.get('content-type') || '';
          const isJson = contentType.includes('application/json');

          if (!res.ok) {
            let serverErr = '';
            if (isJson) {
              try {
                const errData = (await res.json()) as BundleResponse;
                serverErr = errData.error || '';
              } catch {
                // fallback below
              }
            }
            if (controller.signal.aborted) return;
            const isMissingBackend = res.status === 404 || res.status === 405;
            const fallbackMsg =
              res.status === 413
                ? 'Il progetto è troppo grande per la compilazione live. Puoi comunque vedere la Struttura app.'
                : isMissingBackend
                  ? 'Anteprima live React disponibile solo con server attivo (AI Studio). Su Vercel puoi comunque modificare, usare Ponte AI, Studio Codice e pubblicare normalmente.'
                  : `Errore del compilatore live (${res.status}). Puoi comunque vedere la Struttura app.`;
            setBundleState({
              loading: false,
              html: '',
              error: serverErr || fallbackMsg,
              backendUnavailable: isMissingBackend,
              warnings: [],
            });
            if (isMissingBackend) {
              setReactViewMode('structure');
            }
            return;
          }

          if (!isJson) {
            if (controller.signal.aborted) return;
            setBundleState({
              loading: false,
              html: '',
              error:
                'Anteprima live React disponibile solo con server attivo (AI Studio). Su Vercel puoi comunque modificare, usare Ponte AI, Studio Codice e pubblicare normalmente.',
              backendUnavailable: true,
              warnings: [],
            });
            setReactViewMode('structure');
            return;
          }

          const data = (await res.json()) as BundleResponse;
          if (controller.signal.aborted) return;
          if (data.ok && data.html) {
            const clientAssetScript = buildClientAssetScript(files);
            const visualEditorScript = buildVisualEditorScript();
            const iphoneBridgeScript = buildIphoneDownloadBridgeScript({
              hosted: true,
              persistedStorage: projectId ? loadProjectIframeStorage(projectId) : {},
            });
            const combinedScripts = `${iphoneBridgeScript}\n${clientAssetScript}\n${visualEditorScript}`;
            const hydratedHtml = data.html.includes(PREVIEW_ASSETS_PLACEHOLDER)
              ? data.html.replace(PREVIEW_ASSETS_PLACEHOLDER, combinedScripts)
              : data.html.replace(/<\/head>/i, `${combinedScripts}\n</head>`);
            visualEditDirtyRef.current = false;
            setBundleState({
              loading: false,
              html: hydratedHtml,
              error: null,
              warnings: data.warnings || [],
            });
          } else {
            setBundleState({
              loading: false,
              html: '',
              error: data.error || 'Compilazione anteprima non riuscita.',
              warnings: data.warnings || [],
            });
          }
        })
        .catch((err) => {
          if (controller.signal.aborted) return;
          const isAbort = err instanceof Error && err.name === 'AbortError';
          if (isAbort) return;
          setBundleState({
            loading: false,
            html: '',
            error:
              'Anteprima live React disponibile solo con server attivo (AI Studio). Su Vercel puoi comunque modificare, usare Ponte AI, Studio Codice e pubblicare normalmente.',
            backendUnavailable: true,
            warnings: [],
          });
          setReactViewMode('structure');
        });
    }, 200);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [isReactVite, reactViewMode, files, projectName, refreshKey, bundleSyncTick]);

  const staticSrcDoc = useMemo(() => {
    if (!hasFiles) return '';
    if (isReactVite) {
      return buildVitePreviewFallback(files, projectName);
    }
    const persistedStorage = projectId ? loadProjectIframeStorage(projectId) : {};
    return buildSingleFileHtml(files, {
      forPreview: true,
      titleFallback: projectName,
      persistedStorage,
    });
  }, [files, projectName, hasFiles, isReactVite, projectId]);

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
      window.setTimeout(() => {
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

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      const data = event.data as {
        source?: string;
        level?: 'log' | 'warn' | 'error';
        message?: string;
        kind?: 'ready' | 'text' | 'input-value' | 'image-click';
        oldText?: string;
        newText?: string;
        isInputField?: boolean;
        inputName?: string;
        inputPlaceholder?: string;
        inputType?: string;
        inputAttrValue?: string;
        tagName?: string;
        id?: string;
        className?: string;
        occurrenceIndex?: number;
        parentTextSnippet?: string;
        requestId?: string;
        isBackground?: boolean;
        src?: string;
        originalSrc?: string;
        bgCssUrl?: string;
        originalBgCssUrl?: string;
        alt?: string;
      };
      if (!data) return;

      if (data.source === 'patchstudio-visual-edit') {
        if (data.kind === 'ready') {
          sendEditModeToIframe(editModeRef.current);
          return;
        }
        if (
          (data.kind === 'text' || data.kind === 'input-value') &&
          typeof data.oldText === 'string' &&
          typeof data.newText === 'string'
        ) {
          visualEditDirtyRef.current = true;
          setEditCount((c) => c + 1);
          onVisualTextEdit?.({
            oldText: data.oldText,
            newText: data.newText,
            isInputField: data.kind === 'input-value' || Boolean(data.isInputField),
            inputName: data.inputName,
            inputPlaceholder: data.inputPlaceholder,
            inputType: data.inputType,
            inputAttrValue: data.inputAttrValue,
            tagName: data.tagName,
            id: data.id,
            className: data.className,
            occurrenceIndex: data.occurrenceIndex,
            parentTextSnippet: data.parentTextSnippet,
          });
          return;
        }
        if (data.kind === 'image-click' && data.requestId) {
          pendingImagePayloadRef.current = {
            requestId: data.requestId,
            isBackground: Boolean(data.isBackground),
            src: data.src || '',
            originalSrc: data.originalSrc || '',
            bgCssUrl: data.bgCssUrl || '',
            originalBgCssUrl: data.originalBgCssUrl || '',
            alt: data.alt || '',
            tagName: data.tagName,
          };
          imageInputRef.current?.click();
          return;
        }
        return;
      }

      if (data.source !== 'patchstudio-preview' || !data.message) return;
      onLog({
        id: 'log_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        level: data.level || 'log',
        message: data.message,
        timestamp: Date.now(),
      });
      if (data.level === 'error') {
        setConsoleOpen(true);
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [onLog, onVisualTextEdit, sendEditModeToIframe]);

  const handleImageFilePicked = (file: File) => {
    const payload = pendingImagePayloadRef.current;
    pendingImagePayloadRef.current = null;
    if (!payload) return;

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

  const errorCount = consoleLogs.filter((l) => l.level === 'error').length;
  const latestError = [...consoleLogs].reverse().find((l) => l.level === 'error');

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
      <div className="h-10 px-3 flex items-center justify-between gap-2 bg-white dark:bg-[#11141A] border-b border-slate-200 dark:border-[#232833] shrink-0">
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1 bg-slate-100 dark:bg-[#181C24] p-0.5 rounded-md">
            {(
              [
                { id: 'desktop', icon: Monitor, title: 'Desktop' },
                { id: 'tablet', icon: Tablet, title: 'Tablet' },
                { id: 'mobile', icon: Smartphone, title: 'Smartphone' },
              ] as const
            ).map(({ id, icon: Icon, title }) => (
              <button
                key={id}
                type="button"
                onClick={() => setViewport(id)}
                title={title}
                aria-label={title}
                className={`p-1.5 rounded transition-colors ${
                  viewport === id
                    ? 'bg-white dark:bg-[#262D3A] text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
              </button>
            ))}
          </div>

          {isReactVite && (
            <div className="flex items-center gap-0.5 bg-slate-100 dark:bg-[#181C24] p-0.5 rounded-md text-[11px] font-medium">
              <button
                type="button"
                onClick={() => setReactViewMode('live')}
                className={`px-2 py-1 rounded transition-colors ${
                  reactViewMode === 'live'
                    ? 'bg-white dark:bg-[#262D3A] text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Live
              </button>
              <button
                type="button"
                onClick={() => setReactViewMode('structure')}
                className={`px-2 py-1 rounded transition-colors ${
                  reactViewMode === 'structure'
                    ? 'bg-white dark:bg-[#262D3A] text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Struttura
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {canVisualEdit && (
            <button
              type="button"
              onClick={toggleEditMode}
              title="Attiva modifica diretta: clicca su testi o immagini nell'anteprima"
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap ${
                editMode
                  ? 'bg-blue-600 text-white shadow-sm hover:bg-blue-500'
                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1A1F29]'
              }`}
            >
              <MousePointerClick className="w-3.5 h-3.5" />
              <span>{editMode ? 'Modifica attiva' : 'Modifica'}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setConsoleOpen((o) => !o)}
            className={`flex items-center gap-1.5 px-2 py-1 rounded text-[11px] font-medium transition-colors ${
              errorCount > 0
                ? 'text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/40'
                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1A1F29]'
            }`}
          >
            <Terminal className="w-3.5 h-3.5" />
            <span className="tabular-nums">
              {errorCount > 0 ? `${errorCount} errori` : 'Console'}
            </span>
            {consoleOpen ? <ChevronDown className="w-3 h-3" /> : <ChevronUp className="w-3 h-3" />}
          </button>

          {onOpenFullscreen && (
            <button
              type="button"
              onClick={() => onOpenFullscreen(isReactVite && reactViewMode === 'live' ? liveSrcDoc : undefined)}
              title="Apri a schermo intero (perfetto su iPhone)"
              aria-label="Apri a schermo intero"
              className="flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#1A1F29] transition-colors"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Intero</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setFrozenSrcDoc(null);
              visualEditDirtyRef.current = false;
              onRefresh();
            }}
            title="Ricarica anteprima"
            aria-label="Ricarica anteprima"
            className="p-1.5 rounded text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#1A1F29] transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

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
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-white/85 dark:bg-[#0D1118]/90 backdrop-blur-[1px]">
              <Loader2 className="w-5 h-5 text-blue-600 dark:text-blue-400 animate-spin" />
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Avvio anteprima live…
              </span>
            </div>
          )}

          {isReactVite && reactViewMode === 'live' && bundleState.error && !bundleState.loading ? (
            (() => {
              const rawErr = bundleState.error || '';
              const missingPkg = /Could not resolve "([^"]+)"/.exec(rawErr)?.[1];
              const friendlyHint = missingPkg
                ? `Dipendenza mancante nel compilatore: "${missingPkg}". Copia l’errore qui sotto per risolverlo subito.`
                : /413|troppo grande|limite di dimensione/i.test(rawErr)
                  ? 'Il progetto supera la dimensione massima del compilatore live. Puoi comunque usare Struttura app e Studio Codice.'
                  : 'Controlla il dettaglio tecnico qui sotto oppure copialo negli appunti per incollarlo in chat.';
              const diagnosticReport = [
                `[PATCHSTUDIO — ERRORE ANTEPRIMA LIVE]`,
                `Progetto: ${projectName}`,
                `File nel progetto: ${files.length} | Tipo: React/TypeScript/Vite`,
                `Host: ${typeof window !== 'undefined' ? window.location.origin : ''}`,
                `Errore:`,
                rawErr,
                bundleState.warnings.length > 0
                  ? `Avvisi:\n${bundleState.warnings.join('\n')}`
                  : '',
              ]
                .filter(Boolean)
                .join('\n');

              const copyDiagnostic = async () => {
                try {
                  await navigator.clipboard.writeText(diagnosticReport);
                } catch {
                  const ta = document.createElement('textarea');
                  ta.value = diagnosticReport;
                  ta.style.position = 'fixed';
                  ta.style.opacity = '0';
                  document.body.appendChild(ta);
                  ta.focus();
                  ta.select();
                  try {
                    document.execCommand('copy');
                  } finally {
                    document.body.removeChild(ta);
                  }
                }
                setCopiedError(true);
                setTimeout(() => setCopiedError(false), 1800);
              };

              return (
                <div className="h-full overflow-y-auto p-5 sm:p-6 bg-slate-50 dark:bg-[#0D1118] flex items-center justify-center">
                  <div className="max-w-lg w-full rounded-xl border border-amber-200 dark:border-amber-900/60 bg-white dark:bg-[#141923] p-5 space-y-3 shadow-sm">
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
                      <div className="space-y-1.5 min-w-0 flex-1">
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                          Impossibile avviare l’anteprima live
                        </h3>
                        <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                          {friendlyHint}
                        </p>
                        <pre className="text-[11px] font-mono text-rose-700 dark:text-rose-300 whitespace-pre-wrap break-words bg-rose-50 dark:bg-rose-950/30 p-3 rounded-lg border border-rose-200/70 dark:border-rose-900/40 max-h-48 overflow-y-auto">
                          {diagnosticReport}
                        </pre>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => void copyDiagnostic()}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                          copiedError
                            ? 'bg-emerald-600 text-white'
                            : 'bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-100 text-white dark:text-slate-900'
                        }`}
                      >
                        {copiedError ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                        <span>{copiedError ? 'Errore copiato!' : 'Copia errore'}</span>
                      </button>
                      {!bundleState.backendUnavailable && (
                        <button
                          type="button"
                          onClick={() => {
                            void copyDiagnostic();
                            onSendErrorToPrompt(diagnosticReport);
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white transition-colors"
                        >
                          <Wrench className="w-3.5 h-3.5" />
                          <span>Chiedi a Gemini di correggere</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={onRefresh}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-[#2A3344] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1D2432] transition-colors"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Riprova</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setReactViewMode('structure')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-[#2A3344] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1D2432] transition-colors"
                      >
                        Vedi struttura app
                      </button>
                    </div>
                  </div>
                </div>
              );
            })()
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

      {/* Collapsible runtime console */}
      {consoleOpen && (
        <div className="h-44 shrink-0 flex flex-col border-t border-slate-200 dark:border-[#232833] bg-white dark:bg-[#0E1117]">
          <div className="h-9 px-3 flex items-center justify-between border-b border-slate-200 dark:border-[#1E232E]">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300 tabular-nums">
              Console anteprima ({consoleLogs.length})
            </span>
            <div className="flex items-center gap-2">
              {latestError && (
                <button
                  type="button"
                  onClick={() => onSendErrorToPrompt(latestError.message)}
                  className="flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-blue-600 text-white hover:bg-blue-500 transition-colors"
                >
                  <Wrench className="w-3 h-3" />
                  <span>Chiedi a Gemini di correggere</span>
                </button>
              )}
              <button
                type="button"
                onClick={onClearLogs}
                title="Pulisci console"
                className="p-1 rounded text-slate-500 hover:text-slate-900 dark:hover:text-white"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto p-2 space-y-1 font-mono text-[11px]">
            {consoleLogs.length === 0 ? (
              <p className="text-slate-400 p-2">Nessun log o errore rilevato.</p>
            ) : (
              consoleLogs.map((entry) => (
                <div
                  key={entry.id}
                  className={`px-2 py-1 rounded ${
                    entry.level === 'error'
                      ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300'
                      : entry.level === 'warn'
                        ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300'
                        : 'text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <span className="opacity-60 mr-2 uppercase">{entry.level}</span>
                  <span className="break-all">{entry.message}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
