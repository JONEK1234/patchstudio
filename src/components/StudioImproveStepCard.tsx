import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  FileEdit,
  ShieldAlert,
  Sparkles,
  Trash2,
  Wrench,
} from 'lucide-react';
import { memo } from 'react';
import {
  ImprovementActionKind,
  ImprovementStep,
} from '../utils/codeStudio';

interface StudioImproveStepCardProps {
  step: ImprovementStep;
  badge: { label: string; style: string };
  isExpanded: boolean;
  isConfirming: boolean;
  selectedSet: Set<string> | null;
  selectedCount: number;
  copiedId: string | null;
  onToggleExpand: (id: string) => void;
  onSetConfirm: (id: string | null) => void;
  onApplyStep: (kind: ImprovementActionKind, selectedPaths?: string[]) => void;
  onTogglePath: (step: ImprovementStep, path: string) => void;
  onSelectAll: (step: ImprovementStep) => void;
  onClearSelection: (step: ImprovementStep) => void;
  onOpenQuickEdit: (filePath: string, suggestedContent?: string, subtitle?: string) => void;
  onCopyMicroPrompt: (text: string, id: string, label: string) => void;
  onAskAiWithPrompt?: (prompt: string, filePaths?: string[]) => void;
}

export const StudioImproveStepCard = memo(function StudioImproveStepCard({
  step,
  badge,
  isExpanded,
  isConfirming,
  selectedSet,
  selectedCount,
  copiedId,
  onToggleExpand,
  onSetConfirm,
  onApplyStep,
  onTogglePath,
  onSelectAll,
  onClearSelection,
  onOpenQuickEdit,
  onCopyMicroPrompt,
  onAskAiWithPrompt,
}: StudioImproveStepCardProps) {
  return (
              <article
                key={step.id}
                className={`rounded-xl bg-white dark:bg-[#12161E] border overflow-hidden transition-colors ${
                  step.severity === 'high'
                    ? 'border-red-200 dark:border-red-900/50'
                    : 'border-slate-200 dark:border-[#242B38]'
                }`}
              >
                <div className="p-4 sm:p-5 flex flex-col gap-3">
                  {/* Top row */}
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <span className="w-6 h-6 rounded-md bg-slate-100 dark:bg-[#1D2432] text-slate-700 dark:text-slate-200 text-xs font-semibold flex items-center justify-center shrink-0 tabular-nums mt-0.5">
                        {step.order}
                      </span>
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                            {step.title}
                          </h3>
                          <span className={`px-2 py-0.5 rounded-md text-[10px] font-medium border ${badge.style}`}>
                            {badge.label}
                          </span>
                          {step.severity === 'high' && (
                            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-red-600 dark:text-red-400">
                              <ShieldAlert className="w-3.5 h-3.5" />
                              Priorità alta
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                          {step.summary}
                        </p>
                        <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                          Impatto: {step.impactLabel}
                        </div>
                      </div>
                    </div>

                    {/* Action buttons */}
                    <div className="flex flex-wrap items-center gap-2 sm:justify-end shrink-0 pl-9 sm:pl-0">
                      {step.selectablePaths && (
                        <button
                          type="button"
                          onClick={() => onToggleExpand(step.id)}
                          className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-[#2A3344] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1B2230] transition-colors"
                        >
                          {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                          <span>{isExpanded ? 'Nascondi' : `Scegli (${selectedCount})`}</span>
                        </button>
                      )}

                      {step.canAutoApply && !step.requiresConfirm && (
                        <button
                          type="button"
                          disabled={step.selectablePaths && selectedCount === 0}
                          onClick={() => {
                            if (step.requiresConfirm && !isConfirming) {
                              onSetConfirm(step.id);
                            } else {
                              onSetConfirm(null);
                              onApplyStep(step.kind, selectedSet ? Array.from(selectedSet) : undefined);
                            }
                          }}
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>
                            {step.kind === 'harden-gitignore' || step.kind === 'fix-index-html'
                              ? 'Applica ora'
                              : step.selectablePaths && selectedCount < step.targetPaths.length
                                ? `Rimuovi (${selectedCount})`
                                : 'Applica ora'}
                          </span>
                        </button>
                      )}

                      {step.canAutoApply && step.requiresConfirm && !isConfirming && (
                        <button
                          type="button"
                          disabled={step.selectablePaths && selectedCount === 0}
                          onClick={() => onSetConfirm(step.id)}
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Rimuovi ({selectedCount})</span>
                        </button>
                      )}

                      {step.kind === 'firestore-auth-guide' && step.focusFile && (
                        <button
                          type="button"
                          onClick={() =>
                            onOpenQuickEdit(
                              step.focusFile!,
                              step.suggestedContent,
                              'Controlla o modifica le regole prima di salvarle. Ogni accesso richiede request.auth.'
                            )
                          }
                          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-amber-600 hover:bg-amber-500 text-white transition-colors"
                        >
                          <FileEdit className="w-3.5 h-3.5" />
                          <span>Rivedi e applica regole</span>
                        </button>
                      )}

                      {step.microPrompt && (
                        <button
                          type="button"
                          onClick={() =>
                            onCopyMicroPrompt(
                              step.microPrompt!,
                              `micro-${step.id}`,
                              'Mini-prompt'
                            )
                          }
                          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-[#2A3344] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1B2230] transition-colors"
                        >
                          {copiedId === `micro-${step.id}` ? (
                            <Check className="w-3.5 h-3.5" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          <span>Mini-prompt</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Inline confirmation for image deletion */}
                  {isConfirming && (
                    <div className="rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/35 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 text-xs text-amber-900 dark:text-amber-200">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        <span>
                          Confermi di rimuovere <strong>{selectedCount}</strong> immagini? Potrai sempre annullare subito dopo.
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onSetConfirm(null)}
                          className="px-2.5 py-1 rounded-md text-xs font-medium border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 hover:bg-amber-100/70 dark:hover:bg-amber-900/30 transition-colors"
                        >
                          Annulla
                        </button>
                        <button
                          type="button"
                          onClick={() => onApplyStep(step.kind, selectedSet ? Array.from(selectedSet) : undefined)}
                          className="px-2.5 py-1 rounded-md text-xs font-medium bg-red-600 hover:bg-red-500 text-white transition-colors"
                        >
                          Sì, elimina
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Preview bullets for non-selectable steps */}
                  {!step.selectablePaths && !step.largeFiles && step.detailLines.length > 0 && (
                    <div className="pl-9 flex flex-wrap gap-1.5">
                      {step.detailLines.map((line) => (
                        <span
                          key={line}
                          className="px-2 py-0.5 rounded text-[11px] font-mono bg-slate-100 dark:bg-[#191F2B] text-slate-700 dark:text-slate-300"
                        >
                          {line}
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Expandable per-file checklist ("poco poco") */}
                  {step.selectablePaths && isExpanded && selectedSet && (
                    <div className="mt-1 rounded-lg border border-slate-200 dark:border-[#242C3C] bg-slate-50 dark:bg-[#0F131A] overflow-hidden">
                      <div className="px-3 py-2 border-b border-slate-200 dark:border-[#242C3C] flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-medium text-slate-600 dark:text-slate-300">
                          {selectedCount} di {step.targetPaths.length} selezionati
                        </span>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => onSelectAll(step)}
                            className="text-blue-600 dark:text-blue-400 hover:underline"
                          >
                            Tutti
                          </button>
                          <button
                            type="button"
                            onClick={() => onClearSelection(step)}
                            className="text-slate-600 dark:text-slate-400 hover:underline"
                          >
                            Nessuno
                          </button>
                        </div>
                      </div>
                      <div className="max-h-56 overflow-y-auto divide-y divide-slate-200/70 dark:divide-[#1D2432]">
                        {step.targetPaths.map((p) => {
                          const checked = selectedSet.has(p);
                          return (
                            <label
                              key={p}
                              className="px-3 py-2 flex items-center gap-2.5 text-xs font-mono text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#171D28] cursor-pointer"
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => onTogglePath(step, p)}
                                className="rounded border-slate-300 dark:border-slate-600 text-blue-600 focus:ring-blue-500"
                              />
                              <span className="truncate">{p}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Per-file actions for large files (>500 lines) */}
                  {step.largeFiles && step.largeFiles.length > 0 && (
                    <div className="mt-1 rounded-lg border border-slate-200 dark:border-[#242C3C] bg-slate-50 dark:bg-[#0F131A] divide-y divide-slate-200/70 dark:divide-[#1D2432]">
                      {step.largeFiles.map((lf) => (
                        <div
                          key={lf.path}
                          className="px-3 py-2 flex flex-wrap items-center justify-between gap-2"
                        >
                          <div className="min-w-0 flex items-center gap-2">
                            <span className="text-xs font-mono font-medium text-slate-800 dark:text-slate-200 truncate">
                              {lf.path}
                            </span>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
                              {lf.lines.toLocaleString('it-IT')} righe
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() =>
                                onOpenQuickEdit(
                                  lf.path,
                                  undefined,
                                  `Modifica diretta (${lf.lines.toLocaleString('it-IT')} righe)`
                                )
                              }
                              className="flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border border-slate-200 dark:border-[#2A3344] bg-white dark:bg-[#171C26] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1F2735] transition-colors"
                            >
                              <FileEdit className="w-3 h-3" />
                              <span>Modifica</span>
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                onCopyMicroPrompt(
                                  `Snellisci SOLO il file ${lf.path} (${lf.lines} righe) estraendo i blocchi più grandi in moduli piccoli senza cambiare comportamento.`,
                                  `split-${lf.path}`,
                                  'Mini-prompt'
                                )
                              }
                              className="flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium border border-slate-200 dark:border-[#2A3344] bg-white dark:bg-[#171C26] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1F2735] transition-colors"
                            >
                              {copiedId === `split-${lf.path}` ? (
                                <Check className="w-3 h-3" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                              <span>Prompt</span>
                            </button>
                            {onAskAiWithPrompt && (
                              <button
                                type="button"
                                onClick={() =>
                                  onAskAiWithPrompt(
                                    `Snellisci e suddividi ${lf.path} (${lf.lines} righe) in moduli più piccoli senza cambiare il comportamento.`,
                                    [lf.path]
                                  )
                                }
                                className="flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-blue-600 hover:bg-blue-500 text-white transition-colors"
                              >
                                <Sparkles className="w-3 h-3" />
                                <span>Ponte AI</span>
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </article>
  );
});
