import { RotateCcw } from 'lucide-react';
import { memo } from 'react';
import { PatchHistoryEntry } from '../types';

interface AssistantHistoryViewProps {
  history: PatchHistoryEntry[];
  onRestoreHistory: (historyId: string, toPrevious: boolean) => void;
}

export const AssistantHistoryView = memo(function AssistantHistoryView({
  history,
  onRestoreHistory,
}: AssistantHistoryViewProps) {
  return (
    <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 space-y-2.5">
      <p className="text-xs font-semibold text-slate-900 dark:text-white mb-2">
        Versioni salvate ({history.length})
      </p>
      {history.length === 0 ? (
        <p className="text-xs text-slate-500 dark:text-slate-400 py-8 text-center">
          Ogni creazione o modifica verrà salvata qui così puoi tornare indietro in un clic.
        </p>
      ) : (
        [...history].reverse().map((entry) => (
          <div
            key={entry.id}
            className="p-3 rounded-xl border border-slate-200 dark:border-[#252B37] bg-slate-50 dark:bg-[#161A22] space-y-2"
          >
            <p className="text-xs font-medium text-slate-900 dark:text-white">{entry.label}</p>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums truncate">
              {new Date(entry.timestamp).toLocaleTimeString('it-IT', {
                hour: '2-digit',
                minute: '2-digit',
              })}{' '}
              · {entry.filesChanged.join(', ')}
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onRestoreHistory(entry.id, true)}
                className="flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-white dark:bg-[#222936] border border-slate-200 dark:border-[#303848] text-slate-700 dark:text-slate-200"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Torna prima</span>
              </button>
              <button
                type="button"
                onClick={() => onRestoreHistory(entry.id, false)}
                className="px-2.5 py-1 rounded-md text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/30"
              >
                Ripristina questa
              </button>
            </div>
          </div>
        ))
      )}
    </div>
  );
});
