import {
  Check,
  Copy,
  Download,
  ExternalLink,
  MoreVertical,
  RefreshCw,
  Share,
  Smartphone,
  Wrench,
  X,
} from 'lucide-react';
import { memo, useState } from 'react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton = memo(function PWAInstallButton() {
  const {
    isInstallable,
    isInstalled,
    isIOS,
    isAndroid,
    isInAppBrowser,
    isInIframe,
    isSecure,
    swReady,
    manifestOk,
    install,
    repairPwa,
    checkDiagnostics,
  } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [repairing, setRepairing] = useState(false);
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);

  // Already running as an installed standalone PWA — hide button
  if (isInstalled) return null;

  const handlePrimaryClick = async () => {
    if (isInstallable) {
      await install();
      return;
    }
    setStatusFeedback(null);
    setShowGuide(true);
    void checkDiagnostics();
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

  const handleRepairPwa = async () => {
    setRepairing(true);
    setStatusFeedback(null);
    const res = await repairPwa();
    setRepairing(false);
    setStatusFeedback(res.message);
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
          className="fixed inset-0 z-[95] flex items-center justify-center bg-black/65 p-4"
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

            {(isInAppBrowser || isInIframe || !isSecure) && (
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/50 space-y-1.5">
                <p className="text-xs font-medium text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {isInIframe
                      ? 'Anteprima incorporata: apri fuori in Chrome/Safari.'
                      : !isSecure
                      ? 'Connessione non HTTPS: usa il link Vercel sicuro.'
                      : 'Browser interno rilevato (es. chat/social).'}
                  </span>
                </p>
                <p className="text-[11px] text-amber-700 dark:text-amber-200/90 leading-relaxed">
                  Copia il link Vercel e aprilo direttamente in{' '}
                  <strong>{isIOS ? 'Safari' : 'Chrome'}</strong> per abilitare l’installazione.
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
                    Premi <strong>Aggiungi</strong>: si apre a tutto schermo e più veloce.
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
                    Apri il link Vercel in <strong>{isAndroid ? 'Chrome' : 'Chrome o Edge'}</strong> e tocca{' '}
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
                    Conferma <strong>Installa</strong>: l’app si salva in locale e gira ancora più fluida.
                  </span>
                </li>
              </ol>
            )}

            <div className="grid grid-cols-3 gap-1.5 text-[10px] font-medium pt-0.5">
              <div
                className={`px-2 py-1.5 rounded-lg border text-center ${
                  isSecure
                    ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/50 text-emerald-700 dark:text-emerald-300'
                    : 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/50 text-rose-700 dark:text-rose-300'
                }`}
              >
                HTTPS {isSecure ? 'OK' : 'No'}
              </div>
              <div
                className={`px-2 py-1.5 rounded-lg border text-center ${
                  manifestOk === true
                    ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/50 text-emerald-700 dark:text-emerald-300'
                    : manifestOk === false
                    ? 'bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/50 text-rose-700 dark:text-rose-300'
                    : 'bg-slate-50 dark:bg-[#1C212B] border-slate-200 dark:border-[#2A3140] text-slate-500'
                }`}
              >
                Manifest {manifestOk === true ? 'OK' : manifestOk === false ? 'Errore' : '...'}
              </div>
              <div
                className={`px-2 py-1.5 rounded-lg border text-center ${
                  swReady
                    ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/50 text-emerald-700 dark:text-emerald-300'
                    : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800/50 text-amber-700 dark:text-amber-300'
                }`}
              >
                SW {swReady ? 'Attivo' : 'Attesa'}
              </div>
            </div>

            <div className="flex items-center gap-2 pt-0.5">
              <button
                type="button"
                onClick={() => void handleCopyUrl()}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-medium bg-slate-100 dark:bg-[#1C212B] hover:bg-slate-200 dark:hover:bg-[#252B37] text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-[#2A3140] transition-colors"
              >
                {copiedUrl ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedUrl ? 'Copiato' : 'Copia link'}</span>
              </button>
              <button
                type="button"
                onClick={() => void handleRepairPwa()}
                disabled={repairing}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-xs font-medium bg-slate-100 dark:bg-[#1C212B] hover:bg-slate-200 dark:hover:bg-[#252B37] text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-[#2A3140] disabled:opacity-60 transition-colors"
                title="Pulisce vecchie cache e reinstalla il Service Worker"
              >
                {repairing ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Wrench className="w-3.5 h-3.5" />
                )}
                <span>Ripara PWA</span>
              </button>
            </div>

            {statusFeedback && (
              <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                {statusFeedback}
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
});
