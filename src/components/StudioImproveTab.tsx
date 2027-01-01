import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  FileEdit,
  FolderOpen,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Wrench,
} from 'lucide-react';
import { useState } from 'react';
import {
  ImprovementActionKind,
  ImprovementStep,
  ProjectStudyReport,
} from '../utils/codeStudio';

export interface SessionActionLog {
  id: string;
  label: string;
  timestamp: number;
}

interface StudioImproveTabProps {
  sourceMode: 'external' | 'active';
  projectName: string;
  report: ProjectStudyReport;
  steps: ImprovementStep[];
  healthScore: { score: number; label: string };
  canUndo: boolean;
  sessionLog: SessionActionLog[];
  isExportingZip: boolean;
  onUndo: () => void;
  onApplyStep: (kind: ImprovementActionKind, selectedPaths?: string[]) => void;
  onDownloadCleanZip: () => void;
  onSaveExternalToProject?: () => void;
  onOpenQuickEdit: (filePath: string, suggestedContent?: string, subtitle?: string) => void;
  onCopyMicroPrompt: (text: string, id: string, label: string) => void;
  onAskAiWithPrompt?: (prompt: string, filePaths?: string[]) => void;
  copiedId: string | null;
}

function getScoreColor(score: number): string {
  if (score >= 85) return 'text-emerald-600 dark:text-emerald-400';
  if (score >= 65) return 'text-blue-600 dark:text-blue-400';
  if (score >= 45) return 'text-amber-600 dark:text-amber-400';
  return 'text-red-600 dark:text-red-400';
}

function getBarColor(score: number): string {
  if (score >= 85) return 'bg-emerald-500';
  if (score >= 65) return 'bg-blue-500';
  if (score >= 45) return 'bg-amber-500';
  return 'bg-red-500';
}

function getEffortBadge(effort: ImprovementStep['effort']): { label: string; style: string } {
  if (effort === 'automatico') {
    return {
      label: '1 clic qui',
      style: 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900/60',
    };
  }
  if (effort === 'guidato') {
    return {
      label: 'Guidato',
      style: 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900/60',
    };
  }
  return {
    label: 'File per file',
    style: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-900/60',
  };
}

export function StudioImproveTab({
  sourceMode,
  projectName,
  report,
  steps,
  healthScore,
  canUndo,
  sessionLog,
  isExportingZip,
  onUndo,
  onApplyStep,
  onDownloadCleanZip,
  onSaveExternalToProject,
  onOpenQuickEdit,
  onCopyMicroPrompt,
  onAskAiWithPrompt,
  copiedId,
}: StudioImproveTabProps) {
  const [expandedStepId, setExpandedStepId] = useState<string | null>(null);
  const [confirmStepId, setConfirmStepId] = useState<string | null>(null);
  const [selections, setSelections] = useState<Record<string, Set<string>>>({});

  const autoSteps = steps.filter((s) => s.canAutoApply && !s.requiresConfirm);

  const getSelectedSet = (step: ImprovementStep): Set<string> => {
    const existing = selections[step.id];
    if (!existing) return new Set(step.targetPaths);
    const valid = new Set(step.targetPaths.filter((p) => existing.has(p)));
    return valid;
  };

  const togglePath = (step: ImprovementStep, path: string) => {
    setSelections((prev) => {
      const current = new Set(prev[step.id] ?? step.targetPaths);
      if (current.has(path)) current.delete(path);
      else current.add(path);
      return { ...prev, [step.id]: current };
    });
  };

  const setAllPaths = (step: ImprovementStep, selectAll: boolean) => {
    setSelections((prev) => ({
      ...prev,
      [step.id]: selectAll ? new Set(step.targetPaths) : new Set(),
    }));
  };

  const handleApplySafeClick = (step: ImprovementStep) => {
    if (step.selectablePaths) {
      const picked = Array.from(getSelectedSet(step));
      if (picked.length === 0) return;
      onApplyStep(step.kind, picked);
    } else {
      onApplyStep(step.kind);
    }
    setConfirmStepId(null);
  };

  return (
    <div className="space-y-4">
      {/* Health & Action Bar */}
      <section className="rounded-xl p-5 bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38] space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="space-y-1.5 flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2.5">
              <Wrench className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Migliora “{projectName}” passo dopo passo
              </h2>
              <span className="text-xs text-slate-500 dark:text-slate-400">
                (funziona subito qui, senza Google AI Studio)
              </span>
            </div>

            <div className="flex items-center gap-3 pt-1 max-w-md">
              <div className="flex-1 h-2.5 rounded-full bg-slate-200 dark:bg-[#1E2533] overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${getBarColor(healthScore.score)} ${
                    healthScore.score >= 95
                      ? 'w-full'
                      : healthScore.score >= 90
                        ? 'w-[92%]'
                        : healthScore.score >= 85
                          ? 'w-[86%]'
                          : healthScore.score >= 80
                            ? 'w-4/5'
                            : healthScore.score >= 75
                              ? 'w-3/4'
                              : healthScore.score >= 70
                                ? 'w-[70%]'
                                : healthScore.score >= 65
                                  ? 'w-2/3'
                                  : healthScore.score >= 60
                                    ? 'w-3/5'
                                    : healthScore.score >= 55
                                      ? 'w-[55%]'
                                      : healthScore.score >= 50
                                        ? 'w-1/2'
                                        : healthScore.score >= 40
                                          ? 'w-2/5'
                                          : healthScore.score >= 30
                                            ? 'w-[30%]'
                                            : healthScore.score >= 20
                                              ? 'w-1/5'
                                              : 'w-[10%]'
                  }`}
                />
              </div>
              <span className={`text-sm font-semibold tabular-nums whitespace-nowrap ${getScoreColor(healthScore.score)}`}>
                {healthScore.score}/100 · {healthScore.label}
              </span>
            </div>

            <p className="text-xs text-slate-600 dark:text-slate-400">
              {sourceMode === 'external'
                ? 'Ogni modifica si applica subito alla copia aperta qui: quando hai finito scarica lo ZIP pulito o salvala nel progetto attivo.'
                : 'Ogni passo aggiorna subito il progetto attivo e salva un punto di ripristino nella cronologia.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {canUndo && (
              <button
                type="button"
                onClick={onUndo}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-[#2C3546] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1B2230] transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Annulla ultimo</span>
              </button>
            )}

            {sourceMode === 'external' && onSaveExternalToProject && (
              <button
                type="button"
                onClick={onSaveExternalToProject}
                className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-950/50 transition-colors"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>Apri nell’editor</span>
              </button>
            )}

            <button
              type="button"
              onClick={onDownloadCleanZip}
              disabled={isExportingZip || report.stats.totalFiles === 0}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{isExportingZip ? 'Preparo ZIP...' : 'Scarica ZIP pulito'}</span>
            </button>
          </div>
        </div>

        {/* Optional quick note showing safe batch size */}
        {autoSteps.length >= 2 && (
          <div className="pt-3 border-t border-slate-100 dark:border-[#1E2532] flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-slate-600 dark:text-slate-400">
              Ci sono <strong>{autoSteps.length} pulizie sicure</strong> pronte da applicare subito una alla volta (o scegli i singoli file dentro ogni scheda).
            </span>
          </div>
        )}
      </section>

      {/* Empty / All clean state */}
      {steps.length === 0 ? (
        <section className="rounded-xl p-10 text-center bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38] space-y-2">
          <CheckCircle2 className="w-9 h-9 text-emerald-500 mx-auto" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
            Progetto pulito e ordinato!
          </h3>
          <p className="text-xs text-slate-600 dark:text-slate-400 max-w-md mx-auto">
            Nessuna pulizia o correzione rapida rimasta. Puoi scaricare lo ZIP pulito qui sopra o continuare a modificare i file dalla Mappa file.
          </p>
        </section>
      ) : (
        <div className="space-y-3">
          {steps.map((step) => {
            const badge = getEffortBadge(step.effort);
            const isExpanded = expandedStepId === step.id;
            const isConfirming = confirmStepId === step.id;
            const selectedSet = step.selectablePaths ? getSelectedSet(step) : null;
            const selectedCount = selectedSet ? selectedSet.size : step.targetPaths.length;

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
                          onClick={() => setExpandedStepId(isExpanded ? null : step.id)}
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
                          onClick={() => handleApplySafeClick(step)}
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
                          onClick={() => setConfirmStepId(step.id)}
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
                          onClick={() => setConfirmStepId(null)}
                          className="px-2.5 py-1 rounded-md text-xs font-medium border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 hover:bg-amber-100/70 dark:hover:bg-amber-900/30 transition-colors"
                        >
                          Annulla
                        </button>
                        <button
                          type="button"
                          onClick={() => handleApplySafeClick(step)}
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
                            onClick={() => setAllPaths(step, true)}
                            className="text-blue-600 dark:text-blue-400 hover:underline"
                          >
                            Tutti
                          </button>
                          <button
                            type="button"
                            onClick={() => setAllPaths(step, false)}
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
                                onChange={() => togglePath(step, p)}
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
          })}
        </div>
      )}

      {/* Session change log */}
      {sessionLog.length > 0 && (
        <section className="rounded-xl p-4 bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38] space-y-2">
          <h3 className="text-xs font-semibold text-slate-800 dark:text-slate-200">
            Miglioramenti applicati in questa sessione ({sessionLog.length})
          </h3>
          <ul className="space-y-1">
            {sessionLog.slice(0, 8).map((entry) => (
              <li
                key={entry.id}
                className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400"
              >
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                <span className="truncate">{entry.label}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
