import {
  ChevronDown,
  ChevronUp,
  Download,
  FolderOpen,
  Maximize2,
  Minimize2,
  RefreshCw,
  Share2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ProjectFile } from '../types';
import { buildSingleFileHtml } from '../utils/bundler';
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

export function FullscreenHtmlViewer({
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
  const [reloadKey, setReloadKey] = useState(0);
  const [barHidden, setBarHidden] = useState(false);
  const [isNativeFullscreen, setIsNativeFullscreen] = useState(false);

  const canNativeFullscreen =
    typeof document !== 'undefined' &&
    typeof document.documentElement?.requestFullscreen === 'function';

  useEffect(() => {
    if (!open) {
      setBarHidden(false);
      return;
    }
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

  const srcDoc = useMemo(() => {
    if (!open) return '';
    if (overrideHtml && overrideHtml.trim()) return overrideHtml;
    const persistedStorage = loadProjectIframeStorage(projectId);
    return buildSingleFileHtml(files, {
      forPreview: true,
      titleFallback: title,
      persistedStorage,
    });
  }, [open, overrideHtml, files, projectId, title, reloadKey]);

  const exportableHtml = useMemo(() => {
    if (!open) return '';
    return buildSingleFileHtml(files, {
      forPreview: false,
      titleFallback: title,
    });
  }, [open, files, title]);

  if (!open) return null;

  const toggleNativeFullscreen = async () => {
    try {
      if (!document.fullscreenElement && containerRef.current?.requestFullscreen) {
        await containerRef.current.requestFullscreen();
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      // iOS Safari relies on our full-viewport 100dvh fixed container
    }
  };

  const handleDownloadHtml = () => {
    const filename = `${slugify(title)}.html`;
    triggerFileDownload(exportableHtml, filename, 'text/html;charset=utf-8');
    onToast(`Scaricato ${filename}`);
  };

  const handleShareHtml = async () => {
    const filename = `${slugify(title)}.html`;
    const blob = new Blob([exportableHtml], { type: 'text/html;charset=utf-8' });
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
      className="fixed inset-0 z-[80] w-screen h-[100dvh] flex flex-col bg-[#0C0E12]"
    >
      {/* Top bar — collapses into a tiny corner pill so HTML can truly fill 100% of iPhone screen */}
      {!barHidden ? (
        <div className="shrink-0 flex items-center justify-between gap-2 px-3 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] bg-[#11141A]/95 backdrop-blur-md border-b border-[#232833] text-white">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onClose}
              aria-label="Chiudi schermo intero"
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold bg-[#1E2430] hover:bg-[#2A3242] text-white shrink-0 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
              <span>Chiudi</span>
            </button>
            <span className="text-xs font-medium text-slate-200 truncate">{title}</span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {onPickHtmlFiles && (
              <label
                title="Apri un altro file HTML, MHTML o ZIP"
                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium bg-[#181C24] hover:bg-[#232936] border border-[#2A3140] text-slate-200 cursor-pointer transition-colors"
              >
                <FolderOpen className="w-3.5 h-3.5 text-blue-400" />
                <span className="hidden sm:inline">Apri HTML</span>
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
              className="p-1.5 rounded-lg bg-[#181C24] hover:bg-[#232936] border border-[#2A3140] text-slate-200 transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => void handleShareHtml()}
              title="Condividi o salva su File"
              aria-label="Condividi o salva"
              className="p-1.5 rounded-lg bg-[#181C24] hover:bg-[#232936] border border-[#2A3140] text-slate-200 transition-colors"
            >
              <Share2 className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={handleDownloadHtml}
              title="Scarica HTML unico"
              aria-label="Scarica HTML"
              className="p-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
            </button>

            {canNativeFullscreen && (
              <button
                type="button"
                onClick={() => void toggleNativeFullscreen()}
                title={isNativeFullscreen ? 'Esci da schermo intero' : 'Espandi finestra'}
                aria-label="Espandi finestra"
                className="hidden sm:inline-flex p-1.5 rounded-lg bg-[#181C24] hover:bg-[#232936] border border-[#2A3140] text-slate-200 transition-colors"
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
              title="Nascondi barra superiore"
              aria-label="Nascondi barra superiore"
              className="p-1.5 rounded-lg bg-[#181C24] hover:bg-[#232936] border border-[#2A3140] text-slate-300 transition-colors"
            >
              <ChevronUp className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      ) : (
        <div className="fixed right-3 top-[max(0.5rem,env(safe-area-inset-top))] z-[85] flex items-center gap-1 rounded-full bg-[#11141A]/80 backdrop-blur-md border border-white/15 p-1 shadow-lg">
          <button
            type="button"
            onClick={() => setBarHidden(false)}
            aria-label="Mostra barra"
            title="Mostra barra"
            className="p-1.5 rounded-full text-white hover:bg-white/15 transition-colors"
          >
            <ChevronDown className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi"
            title="Chiudi"
            className="p-1.5 rounded-full text-white hover:bg-rose-500/80 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Full-viewport interactive HTML frame with iPhone download & persistent storage bridge */}
      <div className="flex-1 min-h-0 w-full bg-white pb-[env(safe-area-inset-bottom)]">
        <iframe
          key={`fs_${reloadKey}_${projectId}`}
          title={`Schermo intero: ${title}`}
          srcDoc={srcDoc}
          sandbox="allow-scripts allow-forms allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox"
          className="block w-full h-full border-0 bg-white"
        />
      </div>
    </div>
  );
}
