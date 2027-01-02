import {
  FileEdit,
  Image as ImageIcon,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { memo } from 'react';
import {
  AnalyzedFile,
  FILE_CATEGORY_META,
  FileCategory,
  formatBytes,
} from '../utils/codeStudio';

export const CATEGORY_ORDER: FileCategory[] = [
  'code',
  'ui',
  'database',
  'config',
  'image',
  'docs',
  'noise',
];

interface StudioFilesTabProps {
  fileSearch: string;
  setFileSearch: (v: string) => void;
  categoryFilter: FileCategory | 'all';
  setCategoryFilter: (cat: FileCategory | 'all') => void;
  groupedFiles: Array<{ category: FileCategory; files: AnalyzedFile[] }>;
  includedPaths: Set<string>;
  selectedFile: AnalyzedFile | null;
  setSelectedFile: (file: AnalyzedFile | null) => void;
  confirmDeleteFilePath: string | null;
  setConfirmDeleteFilePath: (path: string | null) => void;
  hasAskAi: boolean;
  onToggleIncludeFile: (path: string) => void;
  onOpenQuickEdit: (filePath: string, suggested?: string, subtitle?: string) => void;
  onAskAiForFile: (filePath: string) => void;
  onDeleteSinglePath: (path: string) => void;
}

export const StudioFilesTab = memo(function StudioFilesTab({
  fileSearch,
  setFileSearch,
  categoryFilter,
  setCategoryFilter,
  groupedFiles,
  includedPaths,
  selectedFile,
  setSelectedFile,
  confirmDeleteFilePath,
  setConfirmDeleteFilePath,
  hasAskAi,
  onToggleIncludeFile,
  onOpenQuickEdit,
  onAskAiForFile,
  onDeleteSinglePath,
}: StudioFilesTabProps) {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      <div className="lg:col-span-2 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center gap-2">
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={fileSearch}
              onChange={(e) => setFileSearch(e.target.value)}
              placeholder="Filtra per nome file, componente, funzione o chiave storage..."
              className="w-full pl-8 pr-8 py-2 rounded-lg text-xs bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38] text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            {fileSearch && (
              <button
                type="button"
                onClick={() => setFileSearch('')}
                aria-label="Svuota filtro"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as FileCategory | 'all')}
            aria-label="Filtra categoria"
            className="px-3 py-2 rounded-lg text-xs font-medium bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38] text-slate-700 dark:text-slate-200 focus:outline-none"
          >
            <option value="all">Tutte le categorie</option>
            {CATEGORY_ORDER.map((cat) => (
              <option key={cat} value={cat}>
                {FILE_CATEGORY_META[cat].shortLabel}
              </option>
            ))}
          </select>
        </div>

        {groupedFiles.length === 0 && (
          <div className="rounded-xl p-8 text-center bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38] text-xs text-slate-500 dark:text-slate-400">
            Nessun file corrisponde ai filtri attuali.
          </div>
        )}

        {groupedFiles.map(({ category, files }) => {
          const meta = FILE_CATEGORY_META[category];
          return (
            <section
              key={category}
              className="rounded-xl bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38] overflow-hidden"
            >
              <div className="px-4 py-3 bg-slate-50 dark:bg-[#161B24] border-b border-slate-200 dark:border-[#242B38] flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-white">
                    {meta.label} ({files.length})
                  </h3>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {meta.description}
                  </p>
                </div>
              </div>

              <div className="divide-y divide-slate-100 dark:divide-[#1F2532]">
                {files.map((af) => {
                  const checked = includedPaths.has(af.path);
                  const isSelected = selectedFile?.path === af.path;
                  return (
                    <div
                      key={af.path}
                      className={`cv-auto px-4 py-2.5 flex items-center gap-3 transition-colors ${
                        isSelected
                          ? 'bg-blue-50/70 dark:bg-blue-950/25'
                          : 'hover:bg-slate-50 dark:hover:bg-[#171D28]'
                      }`}
                    >
                      {!af.isBinary ? (
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => onToggleIncludeFile(af.path)}
                          className="rounded border-slate-300 dark:border-slate-600 text-blue-600 focus:ring-blue-500"
                          title="Includi nel Pack per Google AI Studio"
                        />
                      ) : (
                        <ImageIcon className="w-4 h-4 text-slate-400 shrink-0" />
                      )}

                      <button
                        type="button"
                        onClick={() => setSelectedFile(af)}
                        className="flex-1 min-w-0 text-left"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-xs font-mono font-medium text-slate-900 dark:text-slate-100 truncate">
                            {af.path}
                          </span>
                          {af.isNoise && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-amber-100 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 shrink-0">
                              escluso
                            </span>
                          )}
                          {!af.isNoise && af.duplicateOf && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-200 dark:bg-[#232A38] text-slate-700 dark:text-slate-300 shrink-0">
                              duplicato
                            </span>
                          )}
                          {!af.isNoise && !af.duplicateOf && af.excludedByDefault && (
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-200 dark:bg-[#232A38] text-slate-700 dark:text-slate-300 shrink-0">
                              allegato
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {af.summary}
                        </div>
                      </button>

                      <div className="text-right shrink-0 tabular-nums">
                        <div className="text-[11px] font-medium text-slate-700 dark:text-slate-300">
                          {formatBytes(af.sizeBytes)}
                        </div>
                        {!af.isBinary && (
                          <div className="text-[10px] text-slate-500">
                            ~{af.tokens.toLocaleString('it-IT')} tok
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>

      {/* File symbol inspector */}
      <div>
        <section className="rounded-xl p-5 bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38] space-y-3 lg:sticky lg:top-4">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-white">Dettaglio file</h3>
          {!selectedFile ? (
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Seleziona un file dalla mappa per vedere componenti, funzioni, hook, chiavi storage e
              regole rilevate.
            </p>
          ) : (
            <div className="space-y-3">
              <div>
                <div className="text-xs font-mono font-semibold text-slate-900 dark:text-white break-all">
                  {selectedFile.path}
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                  {FILE_CATEGORY_META[selectedFile.category].label} ·{' '}
                  {selectedFile.isBinary ? 'Binario' : `${selectedFile.lines} righe`} ·{' '}
                  {formatBytes(selectedFile.sizeBytes)}
                </div>
                <div className="mt-2.5 flex flex-col gap-2">
                  {!selectedFile.isBinary && (
                    <button
                      type="button"
                      onClick={() =>
                        onOpenQuickEdit(
                          selectedFile.path,
                          undefined,
                          `Modifica rapida diretta (${selectedFile.lines} righe)`
                        )
                      }
                      className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
                    >
                      <FileEdit className="w-3.5 h-3.5" />
                      <span>Modifica qui</span>
                    </button>
                  )}
                  {hasAskAi && !selectedFile.isBinary && (
                    <button
                      type="button"
                      onClick={() => onAskAiForFile(selectedFile.path)}
                      className="w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white transition-colors"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Modifica con Ponte AI</span>
                    </button>
                  )}
                  {confirmDeleteFilePath === selectedFile.path ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onDeleteSinglePath(selectedFile.path)}
                        className="flex-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-red-600 hover:bg-red-500 text-white transition-colors"
                      >
                        Conferma elimina
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteFilePath(null)}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-[#2A3344] text-slate-600 dark:text-slate-300"
                      >
                        No
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteFilePath(selectedFile.path)}
                      className="w-full flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-red-200 dark:border-red-900/50 text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Elimina questo file</span>
                    </button>
                  )}
                </div>
              </div>

              {(
                [
                  ['Componenti', selectedFile.symbols.components],
                  ['Funzioni / Classi', selectedFile.symbols.functions],
                  ['Hook React', selectedFile.symbols.hooks],
                  ['Export', selectedFile.symbols.exports],
                  ['Import', selectedFile.symbols.imports],
                  ['Chiavi localStorage', selectedFile.symbols.storageKeys],
                  ['ID DOM', selectedFile.symbols.ids],
                  ['Variabili CSS', selectedFile.symbols.cssVars],
                  ['Percorsi regole', selectedFile.symbols.rulesMatches],
                ] as const
              )
                .filter(([, list]) => list.length > 0)
                .map(([label, list]) => (
                  <div key={label} className="space-y-1">
                    <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      {label}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {list.map((item) => (
                        <span
                          key={item}
                          className="px-2 py-0.5 rounded text-[11px] font-mono bg-slate-100 dark:bg-[#1B2230] text-slate-700 dark:text-slate-300"
                        >
                          {item}
                        </span>
                      ))}
                    </div>
                  </div>
                ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
});
