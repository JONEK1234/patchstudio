import { Check, Copy, Download } from 'lucide-react';
import { memo } from 'react';
import { PackPreset } from '../utils/codeStudio';
import { PromptChunk } from '../utils/protocolEngine';

interface StudioPackTabProps {
  packTarget: 'aistudio' | 'gemini';
  setPackTarget: (t: 'aistudio' | 'gemini') => void;
  packPreset: PackPreset;
  onApplyPackPreset: (preset: PackPreset) => void;
  currentPackTokens: number;
  currentPackText: string;
  currentPackPreviewText: string;
  currentPackChunks: PromptChunk[];
  copiedId: string | null;
  onDownloadPackTxt: (text: string, prefix: string) => void;
  onCopy: (text: string, id: string, label: string) => void;
}

export const StudioPackTab = memo(function StudioPackTab({
  packTarget,
  setPackTarget,
  packPreset,
  onApplyPackPreset,
  currentPackTokens,
  currentPackText,
  currentPackPreviewText,
  currentPackChunks,
  copiedId,
  onDownloadPackTxt,
  onCopy,
}: StudioPackTabProps) {
  return (
    <section className="rounded-xl bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38] overflow-hidden">
      <div className="px-4 py-3 bg-slate-50 dark:bg-[#161B24] border-b border-slate-200 dark:border-[#242B38] flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-200/80 dark:bg-[#1E2430]">
          <button
            type="button"
            onClick={() => setPackTarget('aistudio')}
            className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
              packTarget === 'aistudio'
                ? 'bg-white dark:bg-[#2A3242] text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Google AI Studio
          </button>
          <button
            type="button"
            onClick={() => setPackTarget('gemini')}
            className={`px-3 py-1 rounded-md text-xs font-medium transition-colors ${
              packTarget === 'gemini'
                ? 'bg-white dark:bg-[#2A3242] text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Gemini Web (leggero)
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {packTarget === 'aistudio' && (
            <div className="flex items-center gap-1 p-0.5 rounded-lg bg-slate-200/80 dark:bg-[#1E2430]">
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
                  className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors ${
                    packPreset === id
                      ? 'bg-white dark:bg-[#2A3242] text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          <span className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            ~{currentPackTokens.toLocaleString('it-IT')} token
          </span>
          <button
            type="button"
            onClick={() =>
              onDownloadPackTxt(
                currentPackText,
                packTarget === 'aistudio' ? 'aistudio-pack' : 'gemini-pack'
              )
            }
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Scarica .txt</span>
          </button>
          <button
            type="button"
            onClick={() =>
              onCopy(
                currentPackText,
                'preview-copy',
                packTarget === 'aistudio' ? 'Pack Google AI Studio' : 'Digest Gemini'
              )
            }
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white transition-colors"
          >
            {copiedId === 'preview-copy' ? (
              <Check className="w-3.5 h-3.5" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            <span>Copia tutto</span>
          </button>
        </div>
      </div>

      {currentPackChunks.length > 1 && (
        <div className="px-4 py-3 bg-amber-50/90 dark:bg-amber-950/30 border-b border-amber-200 dark:border-amber-900/60 flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900 dark:text-amber-200">
            <span>
              Testo lungo per una chat unica: <strong>scarica il file .txt</strong> (consigliato per
              Gemini) oppure invialo in <strong>{currentPackChunks.length} messaggi</strong>.
            </span>
          </div>
          {currentPackChunks.length <= 12 && (
            <div className="flex flex-wrap gap-1.5">
              {currentPackChunks.map((chunk) => (
                <button
                  key={chunk.index}
                  type="button"
                  onClick={() => onCopy(chunk.content, `pack-part-${chunk.index}`, chunk.title)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-medium bg-white dark:bg-[#1B2230] border border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-[#263042] transition-colors"
                >
                  {copiedId === `pack-part-${chunk.index}` ? (
                    <Check className="w-3 h-3 text-emerald-500" />
                  ) : (
                    <Copy className="w-3 h-3" />
                  )}
                  <span>{chunk.title}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <textarea
        readOnly
        value={currentPackPreviewText}
        rows={22}
        className="w-full p-4 font-mono text-[11px] leading-relaxed bg-white dark:bg-[#0E1118] text-slate-800 dark:text-slate-200 focus:outline-none resize-y"
      />
    </section>
  );
});
