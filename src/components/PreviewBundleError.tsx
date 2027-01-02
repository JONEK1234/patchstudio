import { AlertTriangle, Check, Copy, RefreshCw, Wrench } from 'lucide-react';
import { memo, useEffect, useRef, useState } from 'react';

interface PreviewBundleErrorProps {
  projectName: string;
  fileCount: number;
  error: string;
  warnings: string[];
  backendUnavailable?: boolean;
  onSendErrorToPrompt: (err: string) => void;
  onRefresh: () => void;
  onSwitchToStructure: () => void;
}

export const PreviewBundleError = memo(function PreviewBundleError({
  projectName,
  fileCount,
  error,
  warnings,
  backendUnavailable,
  onSendErrorToPrompt,
  onRefresh,
  onSwitchToStructure,
}: PreviewBundleErrorProps) {
  const [copiedError, setCopiedError] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };
  }, []);

  const missingPkg = /Could not resolve "([^"]+)"/.exec(error)?.[1];
  const friendlyHint = missingPkg
    ? `Dipendenza mancante nel compilatore: "${missingPkg}". Copia l’errore qui sotto per risolverlo subito.`
    : /413|troppo grande|limite di dimensione/i.test(error)
      ? 'Il progetto supera la dimensione massima del compilatore live. Puoi comunque usare Struttura app e Studio Codice.'
      : 'Controlla il dettaglio tecnico qui sotto oppure copialo negli appunti per incollarlo in chat.';
  const diagnosticReport = [
    '[PATCHSTUDIO — ERRORE ANTEPRIMA LIVE]',
    `Progetto: ${projectName}`,
    `File nel progetto: ${fileCount} | Tipo: React/TypeScript/Vite`,
    `Host: ${typeof window !== 'undefined' ? window.location.origin : ''}`,
    'Errore:',
    error,
    warnings.length > 0 ? `Avvisi:\n${warnings.join('\n')}` : '',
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
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setCopiedError(false);
    }, 1800);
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
          {!backendUnavailable && (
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
            onClick={onSwitchToStructure}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-[#2A3344] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1D2432] transition-colors"
          >
            Vedi struttura app
          </button>
        </div>
      </div>
    </div>
  );
});
