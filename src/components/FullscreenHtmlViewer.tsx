import {
  ChevronDown,
  ChevronUp,
  Download,
  FolderOpen,
  Maximize2,
  Minimize2,
  Monitor,
  RefreshCw,
  Share2,
  Smartphone,
  X,
} from 'lucide-react';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { ProjectFile } from '../types';
import { buildSingleFileHtml } from '../utils/bundler';
import {
  DESKTOP_VIRTUAL_WIDTH,
  HtmlViewportMode,
  prepareHtmlForViewportMode,
} from '../utils/htmlViewport';
import {
  loadProjectIframeStorage,
  triggerNativeShareFile,
} from '../utils/iphoneDownload';
import { triggerFileDownload } from '../utils/storage';

interface FullscreenHtmlViewerProps {
  open: boolean;
  title: string;
  projectId: string;
  files: ProjectFile[];
  overrideHtml?: string | null;
  onClose: () => void;
  onPickHtmlFiles?: (fileList: FileList) => void;
  onToast: (msg: string) => void;
}

function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'pagina-html'
  );
}

function detectInitialMode(): HtmlViewportMode {
  if (typeof window !== 'undefined' && window.innerWidth < 768) {
    return 'mobile';
  }
  return 'desktop';
}

export const FullscreenHtmlViewer = memo(function FullscreenHtmlViewer({
  open,
  title,
  projectId,
  files,
  overrideHtml,
  onClose,
  onPickHtmlFiles,
  onToast,
}: FullscreenHtmlViewerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [barHidden, setBarHidden] = useState(false);
  const [viewMode, setViewMode] = useState<HtmlViewportMode>(detectInitialMode);
  const [isNativeFullscreen, setIsNativeFullscreen] = useState(false);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });

  const canNativeFullscreen =
    typeof document !== 'undefined' &&
    typeof document.documentElement?.requestFullscreen === 'function';

  useEffect(() => {
    if (!open) {
      setBarHidden(false);
      return;
    }
    setViewMode(detectInitialMode());
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const onFsChange = () => {
      setIsNativeFullscreen(Boolean(document.fullscreenElement));
    };

    window.addEventListener('keydown', onKey);
    document.addEventListener('fullscreenchange', onFsChange);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('fullscreenchange', onFsChange);
      if (document.fullscreenElement) {
        document.exitFullscreen().catch(() => {});
      }
    };
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !stageRef.current || typeof ResizeObserver === 'undefined') return;
    const el = stageRef.current;
    const measure = () => {
      setStageSize({ width: el.clientWidth, height: el.clientHeight });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, barHidden]);

  const baseHtml = useMemo(() => {
    if (!open) return '';
    if (overrideHtml && overrideHtml.trim()) return overrideHtml;
    const persistedStorage = loadProjectIframeStorage(projectId);
    return buildSingleFileHtml(files, {
      forPreview: true,
      titleFallback: title,
      persistedStorage,
    });
  }, [open, overrideHtml, files, projectId, title, reloadKey]);

  const srcDoc = useMemo(() => {
    if (!open || !baseHtml) return '';
    return prepareHtmlForViewportMode(baseHtml, viewMode);
  }, [open, baseHtml, viewMode]);

  const buildExportHtml = () =>
    buildSingleFileHtml(files, {
      forPreview: false,
      titleFallback: title,
    });

  if (!open) return null;

  const isNarrowScreen = stageSize.width > 0 && stageSize.width < 768;
  const shouldScaleDesktop =
    viewMode === 'desktop' && stageSize.width > 0 && stageSize.width < DESKTOP_VIRTUAL_WIDTH;
  const desktopScale = shouldScaleDesktop ? stageSize.width / DESKTOP_VIRTUAL_WIDTH : 1;
  const scaledIframeHeight =
    shouldScaleDesktop && stageSize.height > 0
      ? Math.ceil(stageSize.height / desktopScale)
      : undefined;

  const toggleNativeFullscreen = async () => {
    try {
      if (!document.fullscreenElement && containerRef.current?.requestFullscreen) {
        await containerRef.current.requestFullscreen();
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      // iOS Safari uses our full-viewport 100dvh container
    }
  };

  const handleDownloadHtml = () => {
    const filename = `${slugify(title)}.html`;
    triggerFileDownload(buildExportHtml(), filename, 'text/html;charset=utf-8');
    onToast(`Scaricato ${filename}`);
  };

  const handleShareHtml = async () => {
    const filename = `${slugify(title)}.html`;
    const blob = new Blob([buildExportHtml()], { type: 'text/html;charset=utf-8' });
    const status = await triggerNativeShareFile(blob, filename, 'text/html');
    if (status === 'shared') {
      onToast('HTML condiviso o salvato.');
    } else if (status === 'unsupported') {
      handleDownloadHtml();
    }
  };

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-modal="true"
      aria-label={`Visualizzatore HTML a schermo intero: ${title}`}
      className="fixed inset-0 z-[80] w-screen h-[100dvh] flex flex-col bg-[#0B0E14]"
    >
      {/* Sleek single-row toolbar that hides cleanly for true 100% iPhone screen */}
      {!barHidden ? (
        <div className="shrink-0 flex items-center justify-between gap-2 px-3 pb-2 ps-safe-top bg-[#11151E]/95 backdrop-blur-md border-b border-white/10 text-white">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="Chiudi schermo intero"
              className="inline-flex items-center gap-1 px-2.5 min-h-[34px] rounded-lg text-xs font-medium bg-white/10 hover:bg-white/16 text-white shrink-0 whitespace-nowrap transition-colors"
            >
              <X className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Chiudi</span>
            </button>
            <span className="text-xs font-medium text-slate-200 truncate hidden sm:inline max-w-[180px]">
              {title}
            </span>
          </div>

          {/* Mobile / Desktop browser mode toggle */}
          <div
            className="flex items-center gap-0.5 p-0.5 rounded-lg bg-white/8 border border-white/10 shrink-0"
            role="group"
            aria-label="Modalità visualizzazione"
          >
            <button
              type="button"
              onClick={() => setViewMode('mobile')}
              aria-pressed={viewMode === 'mobile'}
              className={`inline-flex items-center gap-1 px-2.5 py-1 min-h-[30px] rounded-md text-[11px] font-medium whitespace-nowrap transition-colors ${
                viewMode === 'mobile'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>Mobile</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('desktop')}
              aria-pressed={viewMode === 'desktop'}
              className={`inline-flex items-center gap-1 px-2.5 py-1 min-h-[30px] rounded-md text-[11px] font-medium whitespace-nowrap transition-colors ${
                viewMode === 'desktop'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Monitor className="w-3.5 h-3.5" />
              <span>Desktop</span>
            </button>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {onPickHtmlFiles && (
              <label
                title="Apri un altro file HTML, MHTML o ZIP"
                aria-label="Apri HTML"
                className="inline-flex items-center justify-center gap-1 px-2 min-w-[34px] min-h-[34px] rounded-lg text-xs font-medium bg-white/8 hover:bg-white/15 border border-white/10 text-slate-200 cursor-pointer whitespace-nowrap transition-colors"
              >
                <FolderOpen className="w-3.5 h-3.5 text-blue-400" />
                <span className="hidden md:inline">Apri</span>
                <input
                  type="file"
                  accept=".html,.htm,.mhtml,.mht,.zip,text/html,application/zip"
                  onChange={(e) => {
                    if (e.target.files && e.target.files.length > 0) {
                      onPickHtmlFiles(e.target.files);
                      setReloadKey((k) => k + 1);
                    }
                    e.target.value = '';
                  }}
                  className="hidden"
                />
              </label>
            )}

            <button
              type="button"
              onClick={() => setReloadKey((k) => k + 1)}
              title="Ricarica pagina"
              aria-label="Ricarica pagina"
              className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg bg-white/8 hover:bg-white/15 border border-white/10 text-slate-200 transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => void handleShareHtml()}
              title="Condividi o salva su File"
              aria-label="Condividi o salva"
              className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg bg-white/8 hover:bg-white/15 border border-white/10 text-slate-200 transition-colors"
            >
              <Share2 className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={handleDownloadHtml}
              title="Scarica HTML unico"
              aria-label="Scarica HTML"
              className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
            </button>

            {canNativeFullscreen && (
              <button
                type="button"
                onClick={() => void toggleNativeFullscreen()}
                title={isNativeFullscreen ? 'Esci da schermo intero' : 'Espandi finestra'}
                aria-label="Espandi finestra"
                className="hidden sm:flex min-w-[34px] min-h-[34px] items-center justify-center rounded-lg bg-white/8 hover:bg-white/15 border border-white/10 text-slate-200 transition-colors"
              >
                {isNativeFullscreen ? (
                  <Minimize2 className="w-3.5 h-3.5" />
                ) : (
                  <Maximize2 className="w-3.5 h-3.5" />
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => setBarHidden(true)}
              title="Schermo intero totale (nascondi barra)"
              aria-label="Nascondi barra"
              className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg bg-white/8 hover:bg-white/15 border border-white/10 text-slate-200 transition-colors"
            >
              <ChevronUp className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      ) : (
        <div className="fixed right-3 top-[max(0.625rem,env(safe-area-inset-top))] z-[85] flex items-center gap-1 rounded-xl bg-[#11151E]/80 backdrop-blur-md border border-white/15 p-1 shadow-lg">
          <button
            type="button"
            onClick={() => setViewMode((m) => (m === 'mobile' ? 'desktop' : 'mobile'))}
            aria-label={viewMode === 'mobile' ? 'Passa a Desktop' : 'Passa a Mobile'}
            title={viewMode === 'mobile' ? 'Passa a Desktop' : 'Passa a Mobile'}
            className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-white/90 hover:bg-white/15 transition-colors"
          >
            {viewMode === 'mobile' ? (
              <Monitor className="w-4 h-4" />
            ) : (
              <Smartphone className="w-4 h-4" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setBarHidden(false)}
            aria-label="Mostra barra"
            title="Mostra barra"
            className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-white hover:bg-white/15 transition-colors"
          >
            <ChevronDown className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi"
            title="Chiudi"
            className="min-w-[34px] min-h-[34px] flex items-center justify-center rounded-lg text-white hover:bg-rose-500/85 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Adaptive browser stage: crisp edge-to-edge Mobile or scaled full-width Desktop */}
      <div
        ref={stageRef}
        className={`flex-1 min-h-0 w-full overflow-hidden flex items-start justify-center bg-[#0B0E14] pb-[env(safe-area-inset-bottom)] ${
          viewMode === 'mobile' && !isNarrowScreen && !barHidden ? 'p-4' : ''
        }`}
      >
        {shouldScaleDesktop ? (
          <div className="relative w-full h-full overflow-hidden bg-white">
            <iframe
              key={`fs_${reloadKey}_${projectId}_${viewMode}`}
              title={`Schermo intero: ${title}`}
              srcDoc={srcDoc}
              sandbox="allow-scripts allow-forms allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox"
              style={{
                width: `${DESKTOP_VIRTUAL_WIDTH}px`,
                height: scaledIframeHeight ? `${scaledIframeHeight}px` : '100%',
                transform: `scale(${desktopScale})`,
                transformOrigin: 'top left',
              }}
              className="block border-0 bg-white"
            />
          </div>
        ) : (
          <div
            className={`w-full h-full bg-white overflow-hidden ${
              viewMode === 'mobile' && !isNarrowScreen && !barHidden
                ? 'max-w-[402px] rounded-2xl border border-white/15 shadow-2xl'
                : ''
            }`}
          >
            <iframe
              key={`fs_${reloadKey}_${projectId}_${viewMode}`}
              title={`Schermo intero: ${title}`}
              srcDoc={srcDoc}
              sandbox="allow-scripts allow-forms allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox"
              className="block w-full h-full border-0 bg-white"
            />
          </div>
        )}
      </div>
    </div>
  );
});
