import { Loader2, Upload } from 'lucide-react';
import { MutableRefObject, memo } from 'react';
import { UploadProgress } from '../utils/smartSelect';

export const AppDragOverlay = memo(function AppDragOverlay() {
  return (
    <div className="fixed inset-0 z-50 pointer-events-none flex items-center justify-center bg-blue-600/20 border-2 border-dashed border-blue-500 m-2 rounded-2xl">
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
  );
});

export const AppUploadProgressModal = memo(function AppUploadProgressModal({
  uploadProgress,
}: {
  uploadProgress: UploadProgress;
}) {
  const widthClass = (() => {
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
  })();

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4"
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
          <div className={`h-full rounded-full bg-blue-600 transition-all duration-150 ${widthClass}`} />
        </div>

        {uploadProgress.currentFile && (
          <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
            {uploadProgress.currentFile}
          </p>
        )}
      </div>
    </div>
  );
});

interface MobilePaneSwitcherProps {
  mobilePane: 'chat' | 'preview' | 'code';
  setMobilePane: (pane: 'chat' | 'preview' | 'code') => void;
  lastChatTapRef: MutableRefObject<number>;
  onResetAll: () => void;
}

export const MobilePaneSwitcher = memo(function MobilePaneSwitcher({
  mobilePane,
  setMobilePane,
  lastChatTapRef,
  onResetAll,
}: MobilePaneSwitcherProps) {
  return (
    <div className="md:hidden h-11 px-3 flex items-stretch gap-4 bg-white dark:bg-[#0F1218] border-b border-slate-200/80 dark:border-[#1E232E] shrink-0">
      {(
        [
          { id: 'chat', label: 'Chat' },
          { id: 'preview', label: 'Anteprima' },
          { id: 'code', label: 'Codice' },
        ] as const
      ).map((item) => {
        const active = mobilePane === item.id;
        return (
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
                  onResetAll();
                  return;
                }
                lastChatTapRef.current = now;
              } else {
                lastChatTapRef.current = 0;
              }
              setMobilePane(item.id);
            }}
            className={`flex-1 relative text-xs font-semibold transition-colors whitespace-nowrap ${
              active
                ? 'text-slate-900 dark:text-white'
                : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            {item.label}
            {active && (
              <span
                aria-hidden="true"
                className="absolute bottom-0 left-3 right-3 h-[2px] rounded-t bg-blue-600 dark:bg-blue-500"
              />
            )}
          </button>
        );
      })}
    </div>
  );
});
