import { Download, Share, X } from 'lucide-react';
import { useState } from 'react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) return null;

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        title="Installa PatchStudio offline sul dispositivo"
        aria-label="Installa app"
        className="inline-flex items-center gap-1 p-1.5 sm:px-2.5 sm:py-1.5 rounded-md text-xs font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 hover:bg-emerald-100 dark:hover:bg-emerald-950/70 whitespace-nowrap shrink-0 transition-colors"
      >
        <Download className="w-3.5 h-3.5" />
        <span className="hidden lg:inline">Installa</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          title="Installa PatchStudio su iPhone per aprirlo offline"
          aria-label="Installa su iPhone"
          className="inline-flex items-center gap-1 p-1.5 sm:px-2.5 sm:py-1.5 rounded-md text-xs font-medium text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 hover:bg-emerald-100 dark:hover:bg-emerald-950/70 whitespace-nowrap shrink-0 transition-colors"
        >
          <Download className="w-3.5 h-3.5" />
          <span className="hidden lg:inline">Installa</span>
        </button>

        {showIOSGuide && (
          <div
            className="fixed inset-0 z-[95] flex items-center justify-center bg-black/65 backdrop-blur-[2px] p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) setShowIOSGuide(false);
            }}
            role="dialog"
            aria-modal="true"
            aria-label="Installa su iPhone"
          >
            <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#13161C] border border-slate-200 dark:border-[#242A36] p-5 space-y-4 shadow-2xl">
              <div className="flex items-start justify-between gap-2">
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Installa PatchStudio su iPhone
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Chiudi"
                  className="p-1 rounded-md text-slate-400 hover:text-slate-800 dark:hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                Così si apre a schermo intero e funziona anche completamente <strong>offline</strong> (senza internet).
              </p>
              <ol className="space-y-2.5 text-xs text-slate-700 dark:text-slate-200">
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-blue-600 text-white font-semibold flex items-center justify-center shrink-0 text-[11px]">
                    1
                  </span>
                  <span>
                    Tocca il tasto <strong className="inline-flex items-center gap-0.5"><Share className="w-3 h-3 inline" /> Condividi</strong> nella barra di Safari.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-blue-600 text-white font-semibold flex items-center justify-center shrink-0 text-[11px]">
                    2
                  </span>
                  <span>
                    Scorri e tocca <strong>Aggiungi alla schermata Home</strong>.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-emerald-600 text-white font-semibold flex items-center justify-center shrink-0 text-[11px]">
                    3
                  </span>
                  <span>
                    Premi <strong>Aggiungi</strong>: l’icona aprirà l’app a tutto schermo anche offline.
                  </span>
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="w-full py-2.5 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white transition-colors"
              >
                Ho capito
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}
