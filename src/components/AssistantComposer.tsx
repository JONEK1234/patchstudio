import { AlertCircle, ArrowUp, Paperclip, X } from 'lucide-react';
import { RefObject, memo } from 'react';
import { ProjectFile, PromptMode } from '../types';
import { countLines } from '../utils/patchEngine';
import { ProjectStackMode } from '../utils/protocolEngine';

const QUICK_CHIPS = [
  ['Bug', 'Controlla eventuali errori, stati incoerenti o problemi di logica e correggili.'],
  [
    'Modulare',
    'Individua i file più grandi e proponi una scomposizione pulita in moduli piccoli senza cambiare il comportamento.',
  ],
  [
    'Sicurezza',
    'Controlla regole database, permessi, chiavi esposte e validazione input, poi proponi le correzioni.',
  ],
  [
    'Grafica',
    'Migliora gerarchia visiva, spaziature, contrasto e leggibilità su dark e light mode.',
  ],
  [
    'Mobile',
    'Verifica layout responsive su smartphone: niente overflow, bottoni comodi e testo leggibile.',
  ],
] as const;

interface AssistantComposerProps {
  composerRef: RefObject<HTMLTextAreaElement | null>;
  isEmptyProject: boolean;
  totalFilesCount: number;
  aiName: string;
  hasSession: boolean;
  attachedError: string;
  onClearAttachedError: () => void;
  predictedFiles: string[];
  predictedTokens: number;
  hasLargePredictedFile: boolean;
  agentOnlyMap: boolean;
  setAgentOnlyMap: (val: boolean | ((v: boolean) => boolean)) => void;
  manualFiles: string[] | null;
  setManualFiles: (files: string[] | null) => void;
  showFilePicker: boolean;
  setShowFilePicker: (fn: (v: boolean) => boolean) => void;
  pickerSearch: string;
  setPickerSearch: (v: string) => void;
  textFiles: ProjectFile[];
  pickerFilteredFiles: ProjectFile[];
  composerText: string;
  setComposerText: (v: string) => void;
  stackMode: ProjectStackMode;
  setStackMode: (mode: ProjectStackMode) => void;
  onUploadFiles: (fileList: FileList) => void;
  onStartBridgeTurn: (rawRequest: string, forcedMode?: PromptMode, forceOnlyMap?: boolean) => void;
  onPasteFromClipboard: () => void;
}

export const AssistantComposer = memo(function AssistantComposer({
  composerRef,
  isEmptyProject,
  totalFilesCount,
  aiName,
  hasSession,
  attachedError,
  onClearAttachedError,
  predictedFiles,
  predictedTokens,
  hasLargePredictedFile,
  agentOnlyMap,
  setAgentOnlyMap,
  manualFiles,
  setManualFiles,
  showFilePicker,
  setShowFilePicker,
  pickerSearch,
  setPickerSearch,
  textFiles,
  pickerFilteredFiles,
  composerText,
  setComposerText,
  stackMode,
  setStackMode,
  onUploadFiles,
  onStartBridgeTurn,
  onPasteFromClipboard,
}: AssistantComposerProps) {
  return (
    <div className="px-3 pt-2.5 ps-safe-bottom border-t border-slate-200/80 dark:border-[#1E232E] bg-white dark:bg-[#0F1218] shrink-0 space-y-2">
      {attachedError && (
        <div className="px-3 py-2 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 flex items-center gap-2 text-xs text-rose-700 dark:text-rose-300">
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate flex-1">Errore pronto da inviare</span>
          <button type="button" onClick={onClearAttachedError} aria-label="Rimuovi errore">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {!isEmptyProject &&
        (predictedFiles.length > 0 || showFilePicker || manualFiles || agentOnlyMap) && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 px-1 text-[11px] text-slate-500 dark:text-slate-400">
              <p className="truncate flex-1">
                {agentOnlyMap && !manualFiles ? (
                  <span>
                    Invio solo mappa ({totalFilesCount} file): {aiName} chiede cosa leggere
                  </span>
                ) : (
                  <>
                    {manualFiles ? 'Scelti da te: ' : 'Mappa + file: '}
                    <span className="font-mono text-slate-700 dark:text-slate-300">
                      {predictedFiles.length > 0 ? predictedFiles.join(', ') : 'solo mappa'}
                    </span>
                    {predictedTokens > 0 && (
                      <span className="ml-1 opacity-75 tabular-nums">
                        (~{predictedTokens.toLocaleString('it-IT')} tok)
                      </span>
                    )}
                  </>
                )}
              </p>
              <button
                type="button"
                onClick={() => setShowFilePicker((v) => !v)}
                className="shrink-0 font-medium text-blue-600 dark:text-blue-400 hover:underline"
              >
                {showFilePicker ? 'Chiudi' : 'Cambia'}
              </button>
            </div>
            {hasLargePredictedFile && (
              <div className="flex items-center justify-between gap-2 px-2 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-900/50 text-[11px] text-amber-700 dark:text-amber-300">
                <span className="truncate">File molto grande: invierò l’indice numerato.</span>
                <button
                  type="button"
                  onClick={() => {
                    setAgentOnlyMap(true);
                    setManualFiles(null);
                  }}
                  className="shrink-0 font-semibold underline"
                >
                  Solo mappa
                </button>
              </div>
            )}

            {showFilePicker && (
              <div className="max-h-44 overflow-y-auto overscroll-contain p-2 rounded-xl bg-slate-50 dark:bg-[#161A22] border border-slate-200 dark:border-[#262E3C] space-y-1.5">
                <div className="flex items-center justify-between px-1 text-[10px] text-slate-500 dark:text-slate-400">
                  <span>File allegati ({pickerFilteredFiles.length})</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setAgentOnlyMap(true);
                        setManualFiles(null);
                      }}
                      className="text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      Solo mappa
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAgentOnlyMap(false);
                        setManualFiles(textFiles.map((f) => f.path));
                      }}
                      className="text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      Tutti
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAgentOnlyMap(false);
                        setManualFiles(null);
                      }}
                      className="text-slate-500 dark:text-slate-400 hover:underline"
                    >
                      Auto
                    </button>
                  </div>
                </div>
                {textFiles.length > 6 && (
                  <input
                    type="text"
                    value={pickerSearch}
                    onChange={(e) => setPickerSearch(e.target.value)}
                    placeholder="Filtra percorso file..."
                    className="w-full px-2 py-1 rounded-md text-[11px] bg-white dark:bg-[#10141C] border border-slate-200 dark:border-[#2A3242] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
                  />
                )}
                {pickerFilteredFiles.map((f) => {
                  const activeList = manualFiles ?? predictedFiles;
                  const checked = activeList.includes(f.path);
                  const lineCount = countLines(f.content);
                  return (
                    <label
                      key={f.path}
                      className="flex items-center justify-between gap-2 px-1.5 py-1 rounded-md hover:bg-slate-200/60 dark:hover:bg-[#1F2532] cursor-pointer text-[11px] font-mono text-slate-700 dark:text-slate-200"
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => {
                            setAgentOnlyMap(false);
                            const base = manualFiles ?? predictedFiles;
                            const next = checked
                              ? base.filter((p) => p !== f.path)
                              : [...base, f.path];
                            setManualFiles(next);
                          }}
                          className="rounded accent-blue-600 shrink-0"
                        />
                        <span className="truncate">{f.path}</span>
                      </span>
                      <span className="text-[10px] text-slate-400 tabular-nums shrink-0">
                        {lineCount}r
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>
        )}

      {!isEmptyProject && !hasSession && !composerText.trim() && (
        <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
          {QUICK_CHIPS.map(([label, promptText]) => (
            <button
              key={label}
              type="button"
              onClick={() => onStartBridgeTurn(promptText, 'patch', true)}
              className="px-3 py-1.5 min-h-[30px] rounded-lg text-[11px] font-medium whitespace-nowrap shrink-0 bg-slate-100/90 dark:bg-[#171B24] border border-slate-200/80 dark:border-[#242B39] text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-[#1E2431] transition-colors"
            >
              {label}
            </button>
          ))}
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          onStartBridgeTurn(composerText);
        }}
        className="relative flex items-end gap-1.5 p-2 rounded-2xl bg-slate-100/90 dark:bg-[#161A23] border border-slate-200/90 dark:border-[#252C3A] focus-within:border-blue-500 transition-colors"
      >
        <label
          title="Carica file, pagine offline MHTML/MHT, immagini o progetto ZIP"
          aria-label="Carica file"
          className="w-9 h-9 rounded-xl shrink-0 flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-[#232A38] cursor-pointer transition-colors"
        >
          <Paperclip className="w-4 h-4" />
          <input
            type="file"
            multiple
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                onUploadFiles(e.target.files);
              }
              e.target.value = '';
            }}
            className="hidden"
          />
        </label>

        <textarea
          ref={composerRef}
          value={composerText}
          onChange={(e) => setComposerText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              onStartBridgeTurn(composerText);
            }
          }}
          rows={2}
          placeholder={
            isEmptyProject
              ? 'Es. Crea un mini gioco Isola Fluttuante...'
              : 'Scrivi qualsiasi modifica o problema...'
          }
          className="flex-1 bg-transparent px-1 py-1.5 text-sm text-slate-900 dark:text-white placeholder:text-slate-500 dark:placeholder:text-slate-400 resize-none focus:outline-none leading-relaxed"
        />

        <button
          type="submit"
          disabled={!composerText.trim() && !attachedError}
          title={`Traduci e prepara per ${aiName}`}
          aria-label="Invia"
          className="w-9 h-9 rounded-xl shrink-0 flex items-center justify-center bg-blue-600 hover:bg-blue-500 disabled:bg-slate-300 dark:disabled:bg-[#2A3140] text-white transition-colors"
        >
          <ArrowUp className="w-4 h-4" />
        </button>
      </form>

      <div className="flex items-center justify-between gap-2 px-1 text-[11px] text-slate-500 dark:text-slate-400">
        {!isEmptyProject ? (
          <button
            type="button"
            onClick={() => {
              setAgentOnlyMap((v) => !v);
              setManualFiles(null);
            }}
            className="hover:text-slate-900 dark:hover:text-white transition-colors truncate"
            title="In modalità Solo mappa è Gemini a esplorare e chiedere i file giusti"
          >
            {agentOnlyMap ? `Solo mappa (${aiName} esplora)` : 'Modalità ponte automatico'}
          </button>
        ) : (
          <label className="flex items-center gap-1.5 min-w-0">
            <span className="shrink-0">Tipo:</span>
            <select
              value={stackMode}
              onChange={(e) => setStackMode(e.target.value as ProjectStackMode)}
              aria-label="Tipo progetto"
              className="text-[11px] font-medium px-1.5 py-0.5 rounded-md bg-slate-100 dark:bg-[#1A1F29] border border-slate-200 dark:border-[#2B3342] text-slate-700 dark:text-slate-200 focus:outline-none"
            >
              <option value="auto">HTML/JS rapido</option>
              <option value="react-vite">React + Vite</option>
              <option value="react-pwa-cloud">React + PWA + Cloud</option>
            </select>
          </label>
        )}
        <button
          type="button"
          onClick={onPasteFromClipboard}
          className="text-blue-600 dark:text-blue-400 hover:underline font-medium shrink-0"
        >
          Incolla risposta
        </button>
      </div>
    </div>
  );
});
