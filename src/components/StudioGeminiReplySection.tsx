import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Download,
  FileText,
  Github,
  RotateCcw,
  Sparkles,
  Wrench,
} from 'lucide-react';
import { memo } from 'react';
import { PatchPreviewItem } from '../types';
import type { ExecutedToolResult } from '../utils/protocolEngine';

interface StudioGeminiReplySectionProps {
  isSelfSource: boolean;
  pendingToolReply: ExecutedToolResult | null;
  copiedId: string | null;
  pasteText: string;
  previewItems: PatchPreviewItem[] | null;
  parseWarnings: string[];
  appliedCount: number;
  lastAiNote: string;
  validCount: number;
  errorCount: number;
  onPasteTextChange: (val: string) => void;
  onCopyText: (text: string, id: string, label: string) => void;
  onDownloadTxt: (content: string, suffix: string) => void;
  onClearToolReply: () => void;
  onRequestFullFiles: () => void;
  onAnalyzeReply: () => void;
  onApplyPreview: (openPreview: boolean) => void;
  onCopyRetryForItem: (item: PatchPreviewItem) => void;
  onResetWarnings: () => void;
  onPushToGitHub?: () => void;
}

export const StudioGeminiReplySection = memo(function StudioGeminiReplySection({
  isSelfSource,
  pendingToolReply,
  copiedId,
  pasteText,
  previewItems,
  parseWarnings,
  appliedCount,
  lastAiNote,
  validCount,
  errorCount,
  onPasteTextChange,
  onCopyText,
  onDownloadTxt,
  onClearToolReply,
  onRequestFullFiles,
  onAnalyzeReply,
  onApplyPreview,
  onCopyRetryForItem,
  onResetWarnings,
  onPushToGitHub,
}: StudioGeminiReplySectionProps) {
  return (
    <>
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
                onCopyText(
                  pendingToolReply.replyPrompt,
                  'tool-reply',
                  'Risposta con codice reale copiata! Incollala su Gemini.'
                )
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
            >
              {copiedId === 'tool-reply' ? (
                <Check className="w-3.5 h-3.5" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>
                {copiedId === 'tool-reply' ? 'Risposta copiata' : 'Ricopia risposta per Gemini'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => onDownloadTxt(pendingToolReply.replyPrompt, 'risposta-gemini')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white dark:bg-[#1B2230] border border-emerald-300 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Scarica .txt</span>
            </button>
            <button
              type="button"
              onClick={onClearToolReply}
              className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium text-emerald-800/80 dark:text-emerald-300/80 hover:bg-emerald-100/70 dark:hover:bg-emerald-950/40 transition-colors"
            >
              Nascondi
            </button>
          </div>
        </div>
      )}

      <div className="space-y-2.5 pt-2 border-t border-slate-100 dark:border-[#202634]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
            2. Incolla qui la risposta di Gemini
          </div>
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Riconosce automaticamente richieste file e modifiche codice
          </span>
        </div>

        <textarea
          value={pasteText}
          onChange={(e) => {
            onPasteTextChange(e.target.value);
            if (parseWarnings.length > 0) onResetWarnings();
          }}
          rows={4}
          placeholder="Incolla qui la risposta copiata da Gemini (anche tutto il messaggio intero)..."
          className="w-full px-3 py-2 rounded-lg text-xs font-mono bg-slate-50 dark:bg-[#0E1118] border border-slate-200 dark:border-[#2A3344] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-y"
        />

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onAnalyzeReply}
              disabled={!pasteText.trim()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-slate-900 dark:bg-blue-600 hover:bg-slate-800 dark:hover:bg-blue-500 disabled:opacity-40 text-white transition-colors"
            >
              <ClipboardPaste className="w-3.5 h-3.5" />
              <span>Analizza risposta</span>
            </button>

            <button
              type="button"
              onClick={onRequestFullFiles}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-white dark:bg-[#1B2230] border border-slate-200 dark:border-[#2A3344] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#232C3D] transition-colors"
            >
              {copiedId === 'ask-full' ? (
                <Check className="w-3.5 h-3.5 text-emerald-500" />
              ) : (
                <Sparkles className="w-3.5 h-3.5 text-blue-500" />
              )}
              <span>Chiedi file completi</span>
            </button>
          </div>

          {appliedCount > 0 && onPushToGitHub && (
            <button
              type="button"
              onClick={onPushToGitHub}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
            >
              <Github className="w-3.5 h-3.5" />
              <span>Carica su GitHub ({appliedCount} applicate)</span>
            </button>
          )}
        </div>

        {lastAiNote && (
          <div className="px-3 py-2 rounded-lg text-xs bg-slate-50 dark:bg-[#161B25] border border-slate-200 dark:border-[#242B38] text-slate-700 dark:text-slate-300">
            <span className="font-semibold">Nota Gemini:</span> {lastAiNote}
          </div>
        )}

        {parseWarnings.length > 0 && (
          <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 space-y-1">
            {parseWarnings.map((w, idx) => (
              <p key={idx} className="text-[11px] text-amber-800 dark:text-amber-300">
                {w}
              </p>
            ))}
          </div>
        )}

        {previewItems && previewItems.length > 0 && (
          <div className="rounded-xl border border-slate-200 dark:border-[#2A3344] bg-slate-50/70 dark:bg-[#0F131B] p-3.5 space-y-3">
            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {previewItems.map((item) => (
                <div
                  key={item.id}
                  className={`px-3 py-2 rounded-lg border text-xs flex flex-col gap-1.5 ${
                    item.status === 'error'
                      ? 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900/60'
                      : 'bg-white dark:bg-[#151A24] border-slate-200 dark:border-[#262E3E]'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="font-mono font-medium text-slate-900 dark:text-slate-100 truncate">
                        {item.operation.path}
                      </span>
                      <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-slate-100 dark:bg-[#222938] text-slate-600 dark:text-slate-300 uppercase">
                        {item.operation.type}
                      </span>
                    </div>
                    {item.status === 'error' ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-red-600 dark:text-red-400">
                        <AlertTriangle className="w-3 h-3" />
                        <span>Errore patch</span>
                      </span>
                    ) : (
                      <span className="text-[11px] font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                        +{item.additions} / -{item.deletions}
                      </span>
                    )}
                  </div>

                  {item.status === 'error' && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-red-200/70 dark:border-red-900/40">
                      <p className="text-[11px] text-red-700 dark:text-red-300">
                        {item.errorMessage}
                      </p>
                      <button
                        type="button"
                        onClick={() => onCopyRetryForItem(item)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-red-600 hover:bg-red-500 text-white transition-colors"
                      >
                        {copiedId === `retry-${item.id}` ? (
                          <Check className="w-3 h-3" />
                        ) : (
                          <RotateCcw className="w-3 h-3" />
                        )}
                        <span>Copia richiesta correzione</span>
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
                    onClick={() => onApplyPreview(false)}
                    disabled={validCount === 0}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-white dark:bg-[#1B2230] border border-slate-200 dark:border-[#2A3344] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#232C3D] disabled:opacity-40 transition-colors"
                  >
                    <span>Solo applica</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => onApplyPreview(!isSelfSource)}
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
    </>
  );
});
