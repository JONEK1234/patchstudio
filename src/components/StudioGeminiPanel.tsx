import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Github,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { PatchPreviewItem, ProjectFile } from '../types';
import { ProjectStudyReport } from '../utils/codeStudio';
import {
  applyPatchItems,
  buildPatchPreview,
  estimateTokens,
} from '../utils/patchEngine';
import {
  ExecutedToolResult,
  GEMINI_SAFE_MSG_CHARS,
  buildPatchRetryPrompt,
  buildProtocolInitialPrompt,
  buildTxtFilename,
  executeGeminiToolRequests,
  parseGeminiProtocolMessage,
} from '../utils/protocolEngine';
import { autoSelectRelevantFiles } from '../utils/smartSelect';
import { triggerFileDownload } from '../utils/storage';

interface StudioGeminiPanelProps {
  projectName: string;
  files: ProjectFile[];
  report: ProjectStudyReport;
  isSelfSource: boolean;
  onApplyUpgradedFiles: (
    nextFiles: ProjectFile[],
    label: string,
    changedPaths: string[],
    openPreview?: boolean
  ) => void;
  onPushToGitHub?: () => void;
  onShowToast: (message: string) => void;
}

export function StudioGeminiPanel({
  projectName,
  files,
  report,
  isSelfSource,
  onApplyUpgradedFiles,
  onPushToGitHub,
  onShowToast,
}: StudioGeminiPanelProps) {
  const [goal, setGoal] = useState('');
  const [includeAudit, setIncludeAudit] = useState(true);
  const [preferFullFiles, setPreferFullFiles] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [pasteText, setPasteText] = useState('');
  const [previewItems, setPreviewItems] = useState<PatchPreviewItem[] | null>(null);
  const [parseWarnings, setParseWarnings] = useState<string[]>([]);
  const [appliedCount, setAppliedCount] = useState<number>(0);
  const [bridgeRound, setBridgeRound] = useState<number>(0);
  const [pendingToolReply, setPendingToolReply] = useState<ExecutedToolResult | null>(null);
  const [lastAiNote, setLastAiNote] = useState<string>('');

  const quickPresets = useMemo(() => {
    const highOrMedium = report.audit.filter((a) => a.severity !== 'info');
    const longestFile = [...report.files]
      .filter((f) => !f.isBinary && !f.isNoise && f.lines > 300)
      .sort((a, b) => b.lines - a.lines)[0];

    return [
      {
        id: 'audit',
        label: 'Correggi avvisi salute',
        text:
          highOrMedium.length > 0
            ? `Correggi questi avvisi principali senza rompere le funzioni esistenti:\n${highOrMedium
                .slice(0, 4)
                .map((a) => `- ${a.title}${a.file ? ` (${a.file})` : ''}: ${a.detail}`)
                .join('\n')}`
            : 'Controlla il codice per eventuali bug, errori di tipi o edge case e proponi correzioni pulite e mirate.',
      },
      {
        id: 'split',
        label: longestFile ? `Scomponi ${longestFile.path.split('/').pop()}` : 'Riduci file lunghi',
        text: longestFile
          ? `Riorganizza e semplifica ${longestFile.path} (${longestFile.lines} righe) estraendo le parti logiche più grandi in moduli chiari e mantenendo invariate tutte le funzioni.`
          : 'Semplifica e riorganizza i file più grandi in moduli chiari e facili da mantenere.',
      },
      {
        id: 'feature',
        label: 'Nuova funzione',
        text: `Potenzia ${projectName} aggiungendo una nuova funzione utile e ben integrata nell’interfaccia esistente: [scrivi qui cosa vuoi aggiungere].`,
      },
      {
        id: 'mobile',
        label: 'Migliora su telefono',
        text: 'Migliora usabilità, spaziatura, leggibilità e reattività su smartphone Android/iOS senza cambiare le funzionalità esistenti.',
      },
    ];
  }, [report.audit, report.files, projectName]);

  const auditSummary = useMemo(() => {
    if (!includeAudit || report.audit.length === 0) return '';
    return report.audit
      .slice(0, 6)
      .map((a) => `[${a.severity.toUpperCase()}] ${a.title}${a.file ? ` (${a.file})` : ''}`)
      .join('\n');
  }, [includeAudit, report.audit]);

  const selectedPaths = useMemo(() => {
    const query = `${goal} ${auditSummary}`.trim();
    if (!query) {
      return files
        .filter((f) => !f.isBinary && /\.(tsx|ts|jsx|js|html|css|json)$/i.test(f.path))
        .slice(0, 4)
        .map((f) => f.path);
    }
    return autoSelectRelevantFiles(query, files);
  }, [goal, auditSummary, files]);

  const buildRequestText = () => {
    const requestText =
      goal.trim() ||
      `Analizza e potenzia ${projectName} correggendo gli avvisi di salute e migliorando qualità del codice e usabilità.`;
    return auditSummary
      ? `${requestText}\n\nDiagnosi automatica attuale (${report.stats.totalFiles} file):\n${auditSummary}`
      : requestText;
  };

  const builtPrompt = useMemo(() => {
    const fullRequest = buildRequestText();
    const base = buildProtocolInitialPrompt({
      projectName,
      userRequest: fullRequest,
      files,
      attachedPaths: selectedPaths,
      mode: preferFullFiles ? 'full' : 'patch',
      agentOnlyMap: !preferFullFiles && selectedPaths.length === 0,
    });
    if (preferFullFiles) {
      return `${base}\n\nIMPORTANTE: restituisci sempre i file modificati completi usando \`FILE: percorso/nomefile\` seguito da codice completo tra tripli backtick.`;
    }
    return base;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [goal, auditSummary, projectName, report.stats.totalFiles, files, selectedPaths, preferFullFiles]);

  const promptTokens = useMemo(() => estimateTokens(builtPrompt), [builtPrompt]);
  const isLongPrompt = builtPrompt.length > GEMINI_SAFE_MSG_CHARS;

  const copyText = async (text: string, id: string, okMsg: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      onShowToast(okMsg);
      setTimeout(() => setCopiedId((curr) => (curr === id ? null : curr)), 2200);
    } catch {
      onShowToast('Copia non riuscita: usa "Scarica .txt".');
    }
  };

  const handleDownloadTxt = (content: string, suffix: string) => {
    triggerFileDownload(
      content,
      buildTxtFilename(projectName, suffix),
      'text/plain;charset=utf-8'
    );
    onShowToast('File .txt per Gemini scaricato.');
  };

  const handleRequestFullFiles = async () => {
    setPreferFullFiles(true);
    const fullPrompt = `${buildProtocolInitialPrompt({
      projectName,
      userRequest: `${buildRequestText()}\n\nRestituisci ogni file modificato COMPLETO nel formato:\nFILE: percorso/file\n\`\`\`tsx\n(codice completo)\n\`\`\`\n(Non usare @@FIND@@ e non chiedere READ: se il file è già allegato.)`,
      files,
      attachedPaths: selectedPaths,
      mode: 'patch',
    })}`;
    await copyText(fullPrompt, 'full-retry', 'Prompt con file completi copiato per Gemini!');
  };

  const handleAnalyzeReply = async () => {
    const parsed = parseGeminiProtocolMessage(pasteText, files);
    setLastAiNote(parsed.note || '');

    const runToolReply = (requests: typeof parsed.toolRequests) => {
      const nextRound = bridgeRound + 1;
      const executed = executeGeminiToolRequests({
        projectName,
        originalRequest: buildRequestText(),
        requests,
        files,
        round: nextRound,
      });
      setBridgeRound(nextRound);
      setPendingToolReply(executed);
      setPreviewItems(null);
      setParseWarnings([]);
      setPasteText('');
      void copyText(
        executed.replyPrompt,
        'tool-reply',
        `Risposta con ${executed.items.length} letture copiata per Gemini!`
      );
    };

    // Case 1: Pure READ / OUTLINE / DEPS / SEARCH / MAP request from Gemini
    if (parsed.toolRequests.length > 0 && parsed.patchResult.operations.length === 0) {
      runToolReply(parsed.toolRequests);
      return;
    }

    // Case 2: Mixed reply or edit reply
    if (parsed.patchResult.operations.length > 0) {
      const items = buildPatchPreview(parsed.patchResult.operations, files);
      const validCount = items.filter((i) => i.status === 'ok').length;

      // Self-heal: if Gemini mixed a placeholder/broken @@FIND@@ with a real READ: request, execute READ: automatically!
      if (validCount === 0 && parsed.toolRequests.length > 0) {
        runToolReply(parsed.toolRequests);
        return;
      }

      setPendingToolReply(null);
      setParseWarnings(parsed.patchResult.warnings);
      setPreviewItems(items);
      return;
    }

    // Case 3: Neither valid tool requests nor valid patch blocks
    setPendingToolReply(null);
    setPreviewItems([]);
    setParseWarnings(parsed.patchResult.warnings);
  };

  const handleApplyPreview = (openPreview = false) => {
    if (!previewItems) return;
    const valid = previewItems.filter((i) => i.status === 'ok');
    if (valid.length === 0) return;

    const { nextFiles, changedPaths } = applyPatchItems(files, valid);
    if (changedPaths.length === 0) return;

    const label =
      changedPaths.length === 1
        ? `Potenziamento Gemini: ${changedPaths[0]}`
        : `Potenziamento Gemini (${changedPaths.length} file)`;
    onApplyUpgradedFiles(nextFiles, label, changedPaths, openPreview);
    setAppliedCount((c) => c + changedPaths.length);
    setPasteText('');
    setPreviewItems(null);
    setParseWarnings([]);
    setPendingToolReply(null);
  };

  const handleCopyRetryForItem = async (item: PatchPreviewItem) => {
    const file = files.find((f) => f.path === item.operation.path);
    if (!file) return;
    const retryPrompt = buildPatchRetryPrompt({
      projectName,
      filePath: file.path,
      errorMessage: item.errorMessage,
      files,
      attemptedFind: item.operation.blocks?.[0]?.search || undefined,
    });
    await copyText(
      retryPrompt,
      `retry-${item.id}`,
      `Prompt di correzione per ${file.path} copiato!`
    );
  };

  const validCount = previewItems?.filter((i) => i.status === 'ok').length ?? 0;
  const errorCount = previewItems?.filter((i) => i.status === 'error').length ?? 0;

  return (
    <section className="rounded-xl p-5 bg-white dark:bg-[#12161E] border border-blue-200 dark:border-blue-900/50 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              {isSelfSource
                ? 'Potenzia PatchStudio con Gemini'
                : `Potenzia “${projectName}” con Gemini`}
            </h2>
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Supporta anche i giri automatici <code className="font-mono">READ:</code> /{' '}
            <code className="font-mono">SEARCH:</code>: se Gemini chiede di leggere un file, PatchStudio prepara subito la risposta da reincollare su Gemini.
          </p>
        </div>

        <span className="text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">
          {selectedPaths.length} file · ~{promptTokens.toLocaleString('it-IT')} token
          {bridgeRound > 0 ? ` · Giro ${bridgeRound}` : ''}
        </span>
      </div>

      {isSelfSource && (
        <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-800/50 text-[11px] leading-relaxed text-amber-900 dark:text-amber-200">
          Stai modificando una <strong>copia di lavoro</strong> di questa app: premere <strong>Applica</strong> aggiorna i file qui in Studio, ma non può cambiare dal vivo il sito già aperto. Per rendere attive le modifiche sull&apos;app reale, premi <strong>Carica su GitHub</strong> e ripubblica da lì.
        </div>
      )}

      {/* Step 1: Goal & presets */}
      <div className="space-y-2">
        <div className="flex flex-wrap gap-1.5">
          {quickPresets.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => setGoal(preset.text)}
              className="px-2.5 py-1 rounded-md text-[11px] font-medium bg-slate-100 dark:bg-[#1B2230] hover:bg-blue-50 dark:hover:bg-blue-950/40 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-[#2A3344] transition-colors"
            >
              {preset.label}
            </button>
          ))}
        </div>

        <textarea
          value={goal}
          onChange={(e) => setGoal(e.target.value)}
          rows={3}
          placeholder="Scrivi cosa vuoi potenziare o aggiungere (es. velocizza l’import offline, aggiungi una scorciatoia, migliora un pannello)..."
          className="w-full px-3 py-2.5 rounded-lg text-xs bg-slate-50 dark:bg-[#0F131A] border border-slate-200 dark:border-[#252C3B] text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-y"
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-600 dark:text-slate-400">
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={includeAudit}
                onChange={(e) => setIncludeAudit(e.target.checked)}
                className="accent-blue-600 rounded"
              />
              <span>Includi avvisi ({report.audit.length})</span>
            </label>
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={preferFullFiles}
                onChange={(e) => setPreferFullFiles(e.target.checked)}
                className="accent-blue-600 rounded"
              />
              <span>Chiedi file completi</span>
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void copyText(builtPrompt, 'prompt', 'Prompt per Gemini copiato!')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white transition-colors"
            >
              {copiedId === 'prompt' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copiedId === 'prompt' ? 'Copiato' : 'Copia per Gemini'}</span>
            </button>

            <button
              type="button"
              onClick={() => handleDownloadTxt(builtPrompt, 'studio-gemini')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                isLongPrompt
                  ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800/60 text-amber-800 dark:text-amber-200'
                  : 'bg-white dark:bg-[#1A202C] border-slate-200 dark:border-[#2A3344] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#222A3A]'
              }`}
            >
              <Download className="w-3.5 h-3.5" />
              <span>{isLongPrompt ? 'Scarica .txt (consigliato)' : 'Scarica .txt'}</span>
            </button>

            <a
              href="https://gemini.google.com/app"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white dark:bg-[#1A202C] border border-slate-200 dark:border-[#2A3344] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#222A3A] transition-colors"
            >
              <span>Apri Gemini</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>
      </div>

      {/* Automatic tool reply card when Gemini asks READ: / SEARCH: / OUTLINE: */}
      {pendingToolReply && (
        <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/25 border border-emerald-200 dark:border-emerald-800/60 space-y-2.5">
          <div className="flex items-start justify-between gap-2">
            <div className="space-y-1">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
                <FileText className="w-3.5 h-3.5 shrink-0" />
                <span>Risposta automatica pronta per Gemini</span>
              </div>
              <p className="text-[11px] text-emerald-900/80 dark:text-emerald-200/80">
                {pendingToolReply.humanSummary} Ho già copiato il codice reale richiesto: incollalo su Gemini e poi riporta qui la sua risposta.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {pendingToolReply.items.map((it, idx) => (
              <span
                key={idx}
                className={`px-2 py-0.5 rounded text-[10px] font-mono border ${
                  it.found
                    ? 'bg-white/80 dark:bg-black/20 border-emerald-200 dark:border-emerald-800/50 text-emerald-800 dark:text-emerald-300'
                    : 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800/50 text-amber-800 dark:text-amber-300'
                }`}
              >
                {it.label} ({it.detail})
              </span>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                void copyText(
                  pendingToolReply.replyPrompt,
                  'tool-reply',
                  'Risposta per Gemini copiata!'
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
            >
              {copiedId === 'tool-reply' ? (
                <Check className="w-3.5 h-3.5" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copiedId === 'tool-reply' ? 'Copiata' : 'Copia di nuovo'}</span>
            </button>

            <button
              type="button"
              onClick={() => handleDownloadTxt(pendingToolReply.replyPrompt, 'risposta-gemini')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white dark:bg-[#1A202C] border border-emerald-200 dark:border-emerald-800/60 text-slate-800 dark:text-slate-100"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Scarica .txt</span>
            </button>
          </div>
        </div>
      )}

      {/* Step 2: Paste reply & apply directly */}
      <div className="pt-3 border-t border-slate-200 dark:border-[#242B38] space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-medium text-slate-800 dark:text-slate-200">
          <ClipboardPaste className="w-3.5 h-3.5 text-emerald-500" />
          <span>Incolla la risposta di Gemini (patch, file completi o richieste READ:/SEARCH:)</span>
        </div>

        <textarea
          value={pasteText}
          onChange={(e) => {
            setPasteText(e.target.value);
            if (previewItems !== null) setPreviewItems(null);
            if (parseWarnings.length > 0) setParseWarnings([]);
          }}
          rows={3}
          placeholder="Incolla qui qualsiasi risposta di Gemini (anche READ: percorso/file)..."
          className="w-full px-3 py-2.5 rounded-lg text-xs font-mono bg-slate-50 dark:bg-[#0F131A] border border-slate-200 dark:border-[#252C3B] text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500 resize-y"
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleAnalyzeReply()}
              disabled={!pasteText.trim()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:opacity-90 disabled:opacity-40 transition-opacity"
            >
              <Wrench className="w-3.5 h-3.5" />
              <span>Elabora risposta</span>
            </button>

            <button
              type="button"
              onClick={() => void handleRequestFullFiles()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white dark:bg-[#1A202C] border border-slate-200 dark:border-[#2A3344] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#222A3A] transition-colors"
            >
              {copiedId === 'full-retry' ? (
                <Check className="w-3.5 h-3.5 text-emerald-500" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>Chiedi file completi</span>
            </button>
          </div>

          {appliedCount > 0 && onPushToGitHub && (
            <button
              type="button"
              onClick={onPushToGitHub}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
            >
              <Github className="w-3.5 h-3.5" />
              <span>Aggiorna su GitHub ({appliedCount} file)</span>
            </button>
          )}
        </div>

        {lastAiNote && (
          <div className="text-[11px] text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-[#171C26] px-3 py-2 rounded-lg border border-slate-200 dark:border-[#262E3D]">
            <strong>Gemini:</strong> {lastAiNote}
          </div>
        )}

        {parseWarnings.length > 0 && (
          <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-[11px] text-amber-800 dark:text-amber-300 space-y-1">
            {parseWarnings.map((w, idx) => (
              <div key={idx} className="flex items-start gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{w}</span>
              </div>
            ))}
          </div>
        )}

        {previewItems && previewItems.length > 0 && (
          <div className="rounded-lg border border-slate-200 dark:border-[#242B38] bg-slate-50 dark:bg-[#0F131A] p-3 space-y-2.5">
            <div className="space-y-2 max-h-48 overflow-y-auto">
              {previewItems.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between gap-2 text-[11px] font-mono"
                >
                  <span className="truncate text-slate-800 dark:text-slate-200">
                    {item.operation.type.toUpperCase()} · {item.operation.path}
                  </span>
                  {item.status === 'ok' ? (
                    <span className="shrink-0 text-emerald-600 dark:text-emerald-400">
                      +{item.additions} / -{item.deletions}
                    </span>
                  ) : (
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-rose-600 dark:text-rose-400 max-w-[180px] truncate">
                        {item.errorMessage || 'Non applicabile'}
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleCopyRetryForItem(item)}
                        className="px-2 py-0.5 rounded bg-white dark:bg-[#1B2230] border border-slate-200 dark:border-[#2A3344] text-[10px] font-sans font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50"
                      >
                        {copiedId === `retry-${item.id}` ? 'Copiato' : 'Copia correzione'}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-[#242B38]">
              <span className="text-[11px] text-slate-600 dark:text-slate-400 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                <span>
                  {validCount} pronte
                  {errorCount > 0 ? ` · ${errorCount} da rivedere` : ''}
                </span>
              </span>

              <div className="flex flex-wrap items-center gap-2">
                {!isSelfSource && (
                  <button
                    type="button"
                    onClick={() => handleApplyPreview(false)}
                    disabled={validCount === 0}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white dark:bg-[#1B2230] border border-slate-200 dark:border-[#2A3344] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#232C3D] disabled:opacity-40 transition-colors"
                  >
                    <span>Solo applica</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => handleApplyPreview(!isSelfSource)}
                  disabled={validCount === 0}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white transition-colors"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>
                    {isSelfSource
                      ? `Applica ${validCount} modifiche`
                      : `Applica ${validCount} e vedi anteprima`}
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
