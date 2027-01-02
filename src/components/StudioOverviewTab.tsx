import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Database,
  Download,
  Info,
  ShieldAlert,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { memo } from 'react';
import { AuditIssue, HealthScoreResult, PackPreset, ProjectStudyReport } from '../utils/codeStudio';

function getSeverityStyle(severity: AuditIssue['severity']): string {
  if (severity === 'high') {
    return 'bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900/60';
  }
  if (severity === 'medium') {
    return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-900/60';
  }
  return 'bg-slate-50 text-slate-700 border-slate-200 dark:bg-[#191F2B] dark:text-slate-300 dark:border-[#2A3344]';
}

function getSeverityIcon(severity: AuditIssue['severity']) {
  if (severity === 'high') return ShieldAlert;
  if (severity === 'medium') return AlertTriangle;
  return Info;
}

function getSeverityLabel(severity: AuditIssue['severity']): string {
  if (severity === 'high') return 'Alta';
  if (severity === 'medium') return 'Media';
  return 'Nota';
}

interface StudioOverviewTabProps {
  report: ProjectStudyReport;
  improvementCount: number;
  healthScore: HealthScoreResult;
  userGoal: string;
  setUserGoal: (v: string) => void;
  packPreset: PackPreset;
  includedCount: number;
  aiStudioPackTokens: number;
  geminiPackTokens: number;
  copiedId: string | null;
  hasAskAi: boolean;
  onOpenImprove: () => void;
  onAskAiForIssue: (prompt: string, file?: string) => void;
  onApplyPackPreset: (preset: PackPreset) => void;
  onCopyAiStudioPack: () => void;
  onCopyGeminiPack: () => void;
  onDownloadGeminiTxt: () => void;
  onDownloadDossier: () => void;
}

export const StudioOverviewTab = memo(function StudioOverviewTab({
  report,
  improvementCount,
  healthScore,
  userGoal,
  setUserGoal,
  packPreset,
  includedCount,
  aiStudioPackTokens,
  geminiPackTokens,
  copiedId,
  hasAskAi,
  onOpenImprove,
  onAskAiForIssue,
  onApplyPackPreset,
  onCopyAiStudioPack,
  onCopyGeminiPack,
  onDownloadGeminiTxt,
  onDownloadDossier,
}: StudioOverviewTabProps) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      <div className="lg:col-span-2 space-y-4">
        {/* Direct in-app improvement callout */}
        {improvementCount > 0 && (
          <section className="rounded-xl p-4 sm:p-5 bg-white dark:bg-[#12161E] border border-emerald-200 dark:border-emerald-900/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2">
                <Wrench className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  {improvementCount} miglioramenti eseguibili subito qui dentro
                </h2>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                Pulisci file inutili, duplicati, immagini non usate, regole Firestore e modifica i
                file lunghi uno alla volta — salute attuale{' '}
                <strong className="text-slate-900 dark:text-white">{healthScore.score}/100</strong>.
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenImprove}
              className="shrink-0 flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
            >
              <Wrench className="w-3.5 h-3.5" />
              <span>Apri Migliora qui</span>
            </button>
          </section>
        )}

        {/* Stack & dependencies */}
        <section className="rounded-xl p-5 bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38] space-y-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Tecnologie e architettura rilevate
          </h2>
          {report.stack.length > 0 ? (
            <div className="flex flex-wrap gap-2">
              {report.stack.map((tech) => (
                <span
                  key={tech}
                  className="px-2.5 py-1 rounded-md text-xs font-medium bg-slate-100 dark:bg-[#1B2230] text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-[#2A3344]"
                >
                  {tech}
                </span>
              ))}
            </div>
          ) : (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Progetto web standard (HTML / CSS / JavaScript).
            </p>
          )}

          {report.dependencies.length > 0 && (
            <div className="pt-2 border-t border-slate-100 dark:border-[#202634]">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                Dipendenze ({report.dependencies.length})
              </div>
              <p className="text-xs font-mono text-slate-700 dark:text-slate-300 break-words">
                {report.dependencies.join(', ')}
              </p>
            </div>
          )}
        </section>

        {/* Database & security schema */}
        {(report.database.hasBlueprint ||
          report.database.hasFirestoreRules ||
          report.database.hasFirebaseConfig) && (
          <section className="rounded-xl p-5 bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38] space-y-3">
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-blue-600 dark:text-blue-400" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                Database & regole di sicurezza
              </h2>
            </div>
            {report.database.entities.length > 0 && (
              <div className="space-y-2">
                {report.database.entities.map((ent) => (
                  <div
                    key={ent.name}
                    className="p-2.5 rounded-lg bg-slate-50 dark:bg-[#171C26] border border-slate-200/80 dark:border-[#262E3E]"
                  >
                    <div className="text-xs font-semibold text-slate-900 dark:text-white">
                      {ent.name}
                    </div>
                    {ent.fields.length > 0 && (
                      <div className="mt-0.5 text-[11px] font-mono text-slate-600 dark:text-slate-400">
                        {ent.fields.join(', ')}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
            {report.database.rulePaths.length > 0 && (
              <div className="text-xs text-slate-600 dark:text-slate-400">
                <span className="font-medium text-slate-800 dark:text-slate-200">
                  Percorsi regole:
                </span>{' '}
                <span className="font-mono">{report.database.rulePaths.join(', ')}</span>
              </div>
            )}
            {report.database.hasCapabilityKeyIssue && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 dark:border-amber-900/60 dark:bg-amber-950/35 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                Rilevati accessi con chiave statica senza verifica{' '}
                <span className="font-mono">request.auth</span>
                {report.database.unauthenticatedRulePaths?.length
                  ? ` (${report.database.unauthenticatedRulePaths.slice(0, 3).join(', ')})`
                  : ''}
                .
              </div>
            )}
          </section>
        )}

        {/* Audit issues */}
        <section className="rounded-xl p-5 bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38] space-y-3">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            Diagnosi e suggerimenti automatici
          </h2>
          {report.audit.length === 0 ? (
            <div className="flex items-center gap-2 text-sm text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Struttura pulita: nessuna criticità evidente trovata.</span>
            </div>
          ) : (
            <div className="space-y-2.5">
              {report.audit.map((issue, idx) => {
                const Icon = getSeverityIcon(issue.severity);
                return (
                  <div
                    key={`${issue.title}_${idx}`}
                    className={`rounded-lg border p-3 ${getSeverityStyle(issue.severity)}`}
                  >
                    <div className="flex items-start gap-2.5">
                      <Icon className="w-4 h-4 mt-0.5 shrink-0" />
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-xs font-semibold">{issue.title}</span>
                          <span className="text-[10px] uppercase tracking-wider opacity-75">
                            {getSeverityLabel(issue.severity)}
                          </span>
                          {issue.file && (
                            <span className="text-[11px] font-mono opacity-85 truncate">
                              {issue.file}
                            </span>
                          )}
                        </div>
                        <p className="text-xs leading-relaxed opacity-90">{issue.detail}</p>
                        {hasAskAi && issue.severity !== 'info' && (
                          <button
                            type="button"
                            onClick={() =>
                              onAskAiForIssue(
                                `Risolvi questo problema rilevato da Studio Codice: ${issue.title}. ${issue.detail}`,
                                issue.file
                              )
                            }
                            className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-semibold underline underline-offset-2 hover:opacity-80"
                          >
                            <Sparkles className="w-3 h-3" />
                            <span>Risolvi con Ponte AI</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Right column: 1-click export packs */}
      <div className="space-y-4">
        <section className="rounded-xl p-5 bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38] space-y-4">
          <div className="space-y-1">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              Prepara per l’AI
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Scrivi cosa vuoi migliorare o potenziare: verrà incluso in testa al pacchetto pulito.
            </p>
          </div>

          <textarea
            value={userGoal}
            onChange={(e) => setUserGoal(e.target.value)}
            rows={3}
            placeholder="Es: Rendi il codice più modulare, correggi eventuali errori di sicurezza e migliora la lettura dei file..."
            className="w-full rounded-lg px-3 py-2 text-xs bg-slate-50 dark:bg-[#171C26] border border-slate-200 dark:border-[#2A3344] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
          />

          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              Dimensione pack AI Studio
            </div>
            <div className="grid grid-cols-3 gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-[#171C26] border border-slate-200/80 dark:border-[#242B38]">
              {(
                [
                  ['arch', 'Arch + DB'],
                  ['compact', 'Snelli ≤600'],
                  ['full', 'Completo'],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => onApplyPackPreset(id)}
                  className={`px-2 py-1.5 rounded-md text-[11px] font-medium transition-colors ${
                    packPreset === id
                      ? 'bg-white dark:bg-[#262E3E] text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {aiStudioPackTokens > 150000 && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 dark:border-amber-900/60 dark:bg-amber-950/35 p-3 space-y-2">
              <div className="flex items-start gap-2 text-xs text-amber-900 dark:text-amber-200">
                <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                <span>
                  Pack molto grande (~{aiStudioPackTokens.toLocaleString('it-IT')} token). Per non
                  superare il limite delle chat AI, usa un filtro più snello o il riassunto Gemini.
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => onApplyPackPreset('arch')}
                  className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-amber-600 hover:bg-amber-500 text-white transition-colors"
                >
                  Usa Arch + DB
                </button>
                <button
                  type="button"
                  onClick={() => onApplyPackPreset('compact')}
                  className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-white dark:bg-[#232A38] border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 hover:bg-amber-100/70 dark:hover:bg-[#2C3546] transition-colors"
                >
                  Usa Snelli ≤600
                </button>
              </div>
            </div>
          )}

          <div className="space-y-2">
            <button
              type="button"
              onClick={onCopyAiStudioPack}
              className="w-full flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white transition-colors"
            >
              {copiedId === 'aistudio' ? (
                <Check className="w-4 h-4" />
              ) : (
                <Copy className="w-4 h-4" />
              )}
              <span>Copia per Google AI Studio</span>
            </button>

            <button
              type="button"
              onClick={onCopyGeminiPack}
              className="w-full flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-lg text-xs font-medium bg-slate-900 dark:bg-[#232A38] hover:bg-slate-800 dark:hover:bg-[#2C3546] text-white transition-colors"
            >
              {copiedId === 'gemini' ? (
                <Check className="w-4 h-4" />
              ) : (
                <Sparkles className="w-4 h-4" />
              )}
              <span>Copia riassunto per Gemini</span>
            </button>

            <button
              type="button"
              onClick={onDownloadGeminiTxt}
              className="w-full flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Scarica file .txt per Gemini</span>
            </button>

            <button
              type="button"
              onClick={onDownloadDossier}
              className="w-full flex items-center justify-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-[#2A3344] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1B2230] transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Scarica report .md</span>
            </button>
          </div>

          <div className="pt-2 border-t border-slate-100 dark:border-[#202634] text-[11px] text-slate-500 dark:text-slate-400 space-y-1 tabular-nums">
            <div>
              Pack AI Studio: ~{aiStudioPackTokens.toLocaleString('it-IT')} token ({includedCount}{' '}
              file inclusi)
            </div>
            <div>Digest Gemini: ~{geminiPackTokens.toLocaleString('it-IT')} token</div>
            {(report.stats.duplicateFiles > 0 || report.stats.duplicateImages > 0) && (
              <div>
                Duplicati rilevati: {report.stats.duplicateFiles} testo ·{' '}
                {report.stats.duplicateImages} immagini
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
});
