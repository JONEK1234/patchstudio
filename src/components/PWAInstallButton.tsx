import {
  Check,
  Copy,
  Download,
  ExternalLink,
  MoreVertical,
  RefreshCw,
  Share,
  Smartphone,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export function PWAInstallButton() {
  const {
    isInstallable,
    isInstalled,
    isIOS,
    isAndroid,
    isInAppBrowser,
    isInIframe,
    swReady,
    install,
    refreshServiceWorker,
  } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFeedback, setRefreshFeedback] = useState<string | null>(null);

  // Already running as an installed standalone PWA — hide button
  if (isInstalled) return null;

  const handlePrimaryClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (!accepted) {
        // User closed the native dialog — keep guide accessible if they want manual steps
      }
      return;
    }
    setRefreshFeedback(null);
    setShowGuide(true);
  };

  const handleCopyUrl = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleRefreshSw = async () => {
    setRefreshing(true);
    setRefreshFeedback(null);
    const ok = await refreshServiceWorker();
    setRefreshing(false);
    setRefreshFeedback(
      ok
        ? 'Service Worker aggiornato. Ricarica la pagina se il menu non mostra subito "Installa app".'
        : 'Apri il link HTTPS di Vercel direttamente in Chrome o Safari per attivare l’installazione.'
    );
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handlePrimaryClick()}
        title={
          isInstallable
            ? 'Installa PatchStudio sul dispositivo'
            : 'Come installare PatchStudio come app'
        }
        aria-label="Installa app"
        className={`inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${
          isInstallable
            ? 'text-white bg-emerald-600 hover:bg-emerald-500 border-emerald-500'
            : 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/60 hover:bg-emerald-100 dark:hover:bg-emerald-950/70'
        }`}
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span className="hidden sm:inline">Installa</span>
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-[95] flex items-center justify-center bg-black/65 backdrop-blur-[2px] p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowGuide(false);
          }}
          role="dialog"
          aria-modal="true"
          aria-label="Installa PatchStudio"
        >
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#13161C] border border-slate-200 dark:border-[#242A36] p-5 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-emerald-500 shrink-0" />
                <h3 className="text-base font-semibold text-slate-900 dark:text-white">
                  Installa PatchStudio
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label="Chiudi"
                className="p-1 rounded-md text-slate-400 hover:text-slate-800 dark:hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {isInstallable && (
              <button
                type="button"
                onClick={() => {
                  setShowGuide(false);
                  void install();
                }}
                className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
              >
                <Download className="w-4 h-4" />
                <span>Installa ora con 1 clic</span>
              </button>
            )}

            {(isInAppBrowser || isInIframe) && (
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 space-y-2">
                <p className="text-xs font-medium text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {isInIframe
                      ? 'Stai guardando un’anteprima incorporata.'
                      : 'Sei in un browser interno (es. chat/social).'}
                  </span>
                </p>
                <p className="text-[11px] text-amber-700 dark:text-amber-200/90 leading-relaxed">
                  Per installare l’app sulla schermata Home, copia il link di Vercel e aprilo direttamente in{' '}
                  <strong>{isIOS ? 'Safari' : 'Chrome'}</strong>.
                </p>
              </div>
            )}

            {isIOS ? (
              <ol className="space-y-2.5 text-xs text-slate-700 dark:text-slate-200">
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-blue-600 text-white font-semibold flex items-center justify-center shrink-0 text-[11px]">
                    1
                  </span>
                  <span>
                    Apri il link Vercel in <strong>Safari</strong> e tocca{' '}
                    <strong className="inline-flex items-center gap-0.5">
                      <Share className="w-3 h-3 inline" /> Condividi
                    </strong>
                    .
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
                    Premi <strong>Aggiungi</strong>: l’app si apre a tutto schermo anche offline.
                  </span>
                </li>
              </ol>
            ) : (
              <ol className="space-y-2.5 text-xs text-slate-700 dark:text-slate-200">
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-blue-600 text-white font-semibold flex items-center justify-center shrink-0 text-[11px]">
                    1
                  </span>
                  <span>
                    Apri il link Vercel in <strong>{isAndroid ? 'Chrome' : 'Chrome o Edge'}</strong> e tocca il menu{' '}
                    <strong className="inline-flex items-center gap-0.5">
                      <MoreVertical className="w-3 h-3 inline" /> 3 puntini
                    </strong>
                    .
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-blue-600 text-white font-semibold flex items-center justify-center shrink-0 text-[11px]">
                    2
                  </span>
                  <span>
                    Scegli <strong>Installa app</strong> oppure{' '}
                    <strong>Aggiungi alla schermata Home</strong>.
                  </span>
                </li>
                <li className="flex items-start gap-2.5">
                  <span className="w-5 h-5 rounded-full bg-emerald-600 text-white font-semibold flex items-center justify-center shrink-0 text-[11px]">
                    3
                  </span>
                  <span>
                    Conferma <strong>Installa</strong>: verrà creata l’icona app offline sul dispositivo.
                  </span>
                </li>
              </ol>
            )}

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => void handleCopyUrl()}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-medium bg-slate-100 dark:bg-[#1C212B] hover:bg-slate-200 dark:hover:bg-[#252B37] text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-[#2A3140] transition-colors"
              >
                {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedUrl ? 'Link copiato' : 'Copia link'}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleRefreshSw()}
                disabled={refreshing}
                className="inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-medium bg-slate-100 dark:bg-[#1C212B] hover:bg-slate-200 dark:hover:bg-[#252B37] text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-[#2A3140] disabled:opacity-60 transition-colors"
                title={swReady ? 'Service Worker attivo — forza aggiornamento' : 'Attiva Service Worker'}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
                <span>Aggiorna SW</span>
              </button>
            </div>

            {refreshFeedback && (
              <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                {refreshFeedback}
              </p>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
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
