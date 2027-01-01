import { Check, Copy, Save, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { countLines } from '../utils/patchEngine';

interface StudioQuickEditModalProps {
  filePath: string;
  initialContent: string;
  suggestedContent?: string;
  suggestedLabel?: string;
  subtitle?: string;
  onClose: () => void;
  onSave: (path: string, content: string, label: string) => void;
  onCopyText?: (text: string, label: string) => void;
}

export function StudioQuickEditModal({
  filePath,
  initialContent,
  suggestedContent,
  suggestedLabel = 'Usa bozza consigliata',
  subtitle,
  onClose,
  onSave,
  onCopyText,
}: StudioQuickEditModalProps) {
  const [draft, setDraft] = useState(initialContent);
  const [showOriginal, setShowOriginal] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setDraft(initialContent);
    setShowOriginal(false);
  }, [filePath, initialContent]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (draft !== initialContent || suggestedContent) {
          onSave(filePath, draft, `Modificato ${filePath}`);
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [draft, filePath, initialContent, onClose, onSave, suggestedContent]);

  const isDirty = draft !== initialContent;
  const lineCount = countLines(draft);
  const origLines = countLines(initialContent);
  const lineDelta = lineCount - origLines;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 backdrop-blur-[2px] p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label={`Modifica ${filePath}`}
    >
      <div className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-2xl bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#252D3B] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 bg-slate-50 dark:bg-[#161B24] border-b border-slate-200 dark:border-[#252D3B] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-mono font-semibold text-slate-900 dark:text-white truncate">
                {filePath}
              </span>
              <span className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                {lineCount.toLocaleString('it-IT')} righe
                {lineDelta !== 0
                  ? ` (${lineDelta > 0 ? `+${lineDelta}` : lineDelta})`
                  : ''}
              </span>
              {isDirty && (
                <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-100 text-amber-800 dark:bg-amber-950/50 dark:text-amber-300">
                  non salvato
                </span>
              )}
            </div>
            {subtitle && (
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 truncate">
                {subtitle}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi editor rapido"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 dark:hover:text-white dark:hover:bg-[#232A38] transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Optional helper toolbar */}
        <div className="px-4 sm:px-5 py-2 bg-white dark:bg-[#12161E] border-b border-slate-100 dark:border-[#1E2532] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <div className="flex flex-wrap items-center gap-2">
            {suggestedContent && (
              <button
                type="button"
                onClick={() => {
                  setDraft(suggestedContent);
                  setShowOriginal(false);
                }}
                className="px-2.5 py-1 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
              >
                {suggestedLabel}
              </button>
            )}
            {suggestedContent && initialContent && (
              <button
                type="button"
                onClick={() => setShowOriginal((v) => !v)}
                className="px-2.5 py-1 rounded-lg text-xs font-medium border border-slate-200 dark:border-[#2A3344] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1B2230] transition-colors"
              >
                {showOriginal ? 'Torna alla bozza' : 'Confronta con originale'}
              </button>
            )}
            {isDirty && (
              <button
                type="button"
                onClick={() => setDraft(initialContent)}
                className="px-2.5 py-1 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors"
              >
                Ripristina
              </button>
            )}
          </div>

          {onCopyText && (
            <button
              type="button"
              onClick={() => {
                onCopyText(showOriginal ? initialContent : draft, filePath);
                setCopied(true);
                setTimeout(() => setCopied(false), 1800);
              }}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium border border-slate-200 dark:border-[#2A3344] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1B2230] transition-colors"
            >
              {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copiato' : 'Copia'}</span>
            </button>
          )}
        </div>

        {/* Textarea editor */}
        <div className="flex-1 min-h-0 flex flex-col">
          <textarea
            value={showOriginal ? initialContent : draft}
            readOnly={showOriginal}
            onChange={(e) => setDraft(e.target.value)}
            spellCheck={false}
            className="flex-1 min-h-[300px] w-full p-4 font-mono text-xs leading-relaxed bg-[#F9FAFB] dark:bg-[#0D1017] text-slate-900 dark:text-slate-100 focus:outline-none resize-none"
          />
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3 bg-slate-50 dark:bg-[#161B24] border-t border-slate-200 dark:border-[#252D3B] flex flex-wrap items-center justify-between gap-2 shrink-0">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            Modifica locale immediata · Ctrl+S per salvare · Annullabile con “Annulla ultimo passo”.
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-[#2A3344] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1E2533] transition-colors"
            >
              Chiudi
            </button>
            <button
              type="button"
              disabled={!isDirty && !suggestedContent}
              onClick={() => {
                onSave(filePath, draft, `Aggiornato ${filePath}`);
                onClose();
              }}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white transition-colors"
            >
              <Save className="w-3.5 h-3.5" />
              <span>Salva modifica</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
