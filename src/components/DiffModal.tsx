import { AlertTriangle, Check, ChevronDown, ChevronRight, Copy, FilePlus2, FileX2, RefreshCw, X } from 'lucide-react';
import { useState } from 'react';
import { PatchPreviewItem } from '../types';

interface DiffModalProps {
  items: PatchPreviewItem[];
  warnings: string[];
  readOnly?: boolean;
  title?: string;
  onClose: () => void;
  onApply: (selectedIds: string[]) => void;
  onCopyRetryPrompt?: (item: PatchPreviewItem) => void;
}

const OP_LABEL = {
  replace: 'Patch chirurgica',
  create: 'Nuovo file',
  overwrite: 'Sovrascrivi',
  delete: 'Elimina',
};

export function DiffModal({
  items,
  warnings,
  readOnly = false,
  title,
  onClose,
  onApply,
  onCopyRetryPrompt,
}: DiffModalProps) {
  const validIds = items.filter((i) => i.status === 'ok').map((i) => i.id);
  const [selectedIds, setSelectedIds] = useState<string[]>(validIds);
  const [expandedIds, setExpandedIds] = useState<string[]>(items.map((i) => i.id));

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const totalAdd = items
    .filter((i) => selectedIds.includes(i.id))
    .reduce((sum, i) => sum + i.additions, 0);
  const totalDel = items
    .filter((i) => selectedIds.includes(i.id))
    .reduce((sum, i) => sum + i.deletions, 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4">
      <div className="w-full max-w-4xl max-h-[88vh] flex flex-col rounded-xl bg-white dark:bg-[#13161C] border border-slate-200 dark:border-[#262C38] shadow-2xl overflow-hidden">
        <div className="px-5 py-4 flex items-center justify-between gap-4 border-b border-slate-200 dark:border-[#232833]">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-white">
              {title || (readOnly ? 'Modifiche applicate' : 'Anteprima modifiche chirurgiche')}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
              {readOnly
                ? `${items.length} file coinvolti`
                : `${selectedIds.length} di ${items.length} operazioni selezionate`}{' '}
              · <span className="text-emerald-600 dark:text-emerald-400">+{totalAdd}</span>{' '}
              <span className="text-rose-600 dark:text-rose-400">-{totalDel}</span> righe
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi anteprima"
            className="p-1.5 rounded-md text-slate-500 hover:bg-slate-100 dark:hover:bg-[#1E232E]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {warnings.length > 0 && (
            <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-800 dark:text-amber-300 space-y-1">
              {warnings.map((w, idx) => (
                <div key={idx} className="flex items-start gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                  <span>{w}</span>
                </div>
              ))}
            </div>
          )}

          {items.map((item) => {
            const expanded = expandedIds.includes(item.id);
            const checked = selectedIds.includes(item.id);
            const isOk = item.status === 'ok';

            return (
              <div
                key={item.id}
                className="rounded-lg border border-slate-200 dark:border-[#252B37] overflow-hidden"
              >
                <div className="px-3.5 py-2.5 flex items-center justify-between gap-3 bg-slate-50 dark:bg-[#181C24]">
                  <div className="flex items-center gap-2.5 min-w-0">
                    {!readOnly && (
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!isOk}
                        onChange={() => toggleSelect(item.id)}
                        className="rounded accent-blue-600 disabled:opacity-40"
                      />
                    )}
                    <button
                      type="button"
                      onClick={() => toggleExpand(item.id)}
                      className="flex items-center gap-2 min-w-0 text-left"
                    >
                      {expanded ? (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      )}
                      {item.operation.type === 'create' ? (
                        <FilePlus2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                      ) : item.operation.type === 'delete' ? (
                        <FileX2 className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                      ) : (
                        <RefreshCw className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                      )}
                      <span className="text-xs font-mono font-medium text-slate-900 dark:text-white truncate">
                        {item.operation.path}
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        · {OP_LABEL[item.operation.type]}
                        {item.fuzzyMatched ? ' (adattamento spazi)' : ''}
                      </span>
                    </button>
                  </div>

                  {isOk ? (
                    <span className="text-xs font-mono tabular-nums whitespace-nowrap shrink-0">
                      <span className="text-emerald-600 dark:text-emerald-400">
                        +{item.additions}
                      </span>{' '}
                      <span className="text-rose-600 dark:text-rose-400">
                        -{item.deletions}
                      </span>
                    </span>
                  ) : (
                    <span className="text-[11px] font-medium text-rose-600 dark:text-rose-400 whitespace-nowrap">
                      Errore
                    </span>
                  )}
                </div>

                {!isOk && item.errorMessage && (
                  <div className="px-4 py-3 text-xs bg-rose-50 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300 border-t border-rose-200 dark:border-rose-900/50 flex flex-wrap items-center justify-between gap-2">
                    <span className="flex-1 min-w-[180px]">{item.errorMessage}</span>
                    {onCopyRetryPrompt && (
                      <button
                        type="button"
                        onClick={() => onCopyRetryPrompt(item)}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[11px] font-semibold bg-white dark:bg-[#1E2430] border border-rose-200 dark:border-rose-800/70 text-rose-700 dark:text-rose-200 hover:bg-rose-100/70 dark:hover:bg-[#272F3F] transition-colors shrink-0"
                      >
                        <Copy className="w-3 h-3" />
                        <span>Copia righe reali per l’AI</span>
                      </button>
                    )}
                  </div>
                )}

                {isOk && expanded && (
                  <div className="overflow-x-auto bg-white dark:bg-[#0C0E12] border-t border-slate-200 dark:border-[#232833] font-mono text-[12px] leading-5">
                    {item.diffLines.map((line, idx) => (
                      <div
                        key={idx}
                        className={`flex px-3 whitespace-pre ${
                          line.type === 'add'
                            ? 'bg-emerald-50 dark:bg-emerald-950/35 text-emerald-900 dark:text-emerald-200'
                            : line.type === 'remove'
                              ? 'bg-rose-50 dark:bg-rose-950/35 text-rose-900 dark:text-rose-200'
                              : 'text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        <span className="w-8 shrink-0 select-none opacity-50 tabular-nums text-right pr-2">
                          {line.oldLineNo ?? ''}
                        </span>
                        <span className="w-8 shrink-0 select-none opacity-50 tabular-nums text-right pr-2">
                          {line.newLineNo ?? ''}
                        </span>
                        <span className="w-4 shrink-0 select-none opacity-70">
                          {line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' '}
                        </span>
                        <span className="flex-1">{line.content}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="px-5 py-3.5 flex items-center justify-end gap-2.5 border-t border-slate-200 dark:border-[#232833] bg-slate-50 dark:bg-[#11141A]">
          <button
            type="button"
            onClick={onClose}
            className={`px-4 py-2 rounded-lg text-xs font-medium transition-colors ${
              readOnly
                ? 'bg-blue-600 hover:bg-blue-500 text-white font-semibold'
                : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200/70 dark:hover:bg-[#1F2530]'
            }`}
          >
            {readOnly ? 'Chiudi' : 'Annulla'}
          </button>
          {!readOnly && (
            <button
              type="button"
              disabled={selectedIds.length === 0}
              onClick={() => onApply(selectedIds)}
              className="flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white transition-colors"
            >
              <Check className="w-3.5 h-3.5" />
              <span>Applica {selectedIds.length} modifiche</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
