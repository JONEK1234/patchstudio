import { Trash2, Wrench } from 'lucide-react';
import { memo } from 'react';
import { PreviewConsoleEntry } from '../types';

interface PreviewConsoleDrawerProps {
  consoleOpen: boolean;
  consoleLogs: PreviewConsoleEntry[];
  latestError?: PreviewConsoleEntry;
  onSendErrorToPrompt: (err: string) => void;
  onClearLogs: () => void;
}

export const PreviewConsoleDrawer = memo(function PreviewConsoleDrawer({
  consoleOpen,
  consoleLogs,
  latestError,
  onSendErrorToPrompt,
  onClearLogs,
}: PreviewConsoleDrawerProps) {
  if (!consoleOpen) return null;
  return (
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
  );
});
