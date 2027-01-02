import {
  AlertTriangle,
  BookmarkPlus,
  Check,
  Copy,
  FileCode2,
  FilePlus2,
  Pencil,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { FormEvent, memo } from 'react';
import { CodeSnippet, SnippetCategory } from '../types';
import {
  CATEGORIES,
  CATEGORY_BADGE_CLASSES,
  LANGUAGE_OPTIONS,
  formatAsFileProtocol,
  formatShortDate,
  type SnippetFormState,
} from './snippetsHelpers';

interface SnippetCatalogSectionProps {
  snippetsCount: number;
  filteredSnippets: CodeSnippet[];
  searchQuery: string;
  selectedCategory: 'Tutti' | SnippetCategory;
  isFormOpen: boolean;
  formState: SnippetFormState;
  setFormState: (fn: (prev: SnippetFormState) => SnippetFormState) => void;
  formError: string | null;
  setFormError: (v: string | null) => void;
  confirmDeleteId: string | null;
  setConfirmDeleteId: (id: string | null) => void;
  copiedKey: string | null;
  onOpenCreate: () => void;
  onOpenEdit: (item: CodeSnippet) => void;
  onSaveKitToCatalog: () => void;
  onCloseForm: () => void;
  onSaveSnippet: (e: FormEvent) => void;
  onDeleteSnippet: (id: string) => void;
  onInsertSnippet: (item: CodeSnippet) => void;
  onCopy: (key: string, text: string, msg: string) => void;
  onResetFilters: () => void;
}

export const SnippetCatalogSection = memo(function SnippetCatalogSection({
  snippetsCount,
  filteredSnippets,
  searchQuery,
  selectedCategory,
  isFormOpen,
  formState,
  setFormState,
  formError,
  setFormError,
  confirmDeleteId,
  setConfirmDeleteId,
  copiedKey,
  onOpenCreate,
  onOpenEdit,
  onSaveKitToCatalog,
  onCloseForm,
  onSaveSnippet,
  onDeleteSnippet,
  onInsertSnippet,
  onCopy,
  onResetFilters,
}: SnippetCatalogSectionProps) {
  return (
        <section className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Il mio catalogo
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                {snippetsCount === 0
                  ? 'Salva qui i tuoi codici ricorrenti per ritrovarli subito in ogni progetto.'
                  : `${snippetsCount} ${snippetsCount === 1 ? 'codice salvato' : 'codici salvati'} in locale nel browser.`}
              </p>
            </div>
          </div>

          {/* Inline Create / Edit Form */}
          {isFormOpen && (
            <form
              onSubmit={onSaveSnippet}
              className="p-4 sm:p-5 rounded-xl bg-white dark:bg-[#13161C] border border-blue-200 dark:border-blue-800/70 space-y-4 shadow-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  {formState.id ? 'Modifica codice salvato' : 'Aggiungi nuovo codice al catalogo'}
                </h3>
                <button
                  type="button"
                  onClick={onCloseForm}
                  className="p-1 rounded text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
                  aria-label="Chiudi modulo"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div className="sm:col-span-2 space-y-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Titolo
                  </label>
                  <input
                    type="text"
                    value={formState.title}
                    onChange={(e) => setFormState((s) => ({ ...s, title: e.target.value }))}
                    placeholder="Es. Helper fetch autenticato"
                    className="w-full px-3 py-2 rounded-lg text-xs bg-slate-50 dark:bg-[#181C24] border border-slate-200 dark:border-[#2A3140] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Categoria
                  </label>
                  <select
                    value={formState.category}
                    onChange={(e) =>
                      setFormState((s) => ({
                        ...s,
                        category: e.target.value as SnippetCategory,
                      }))
                    }
                    className="w-full px-3 py-2 rounded-lg text-xs bg-slate-50 dark:bg-[#181C24] border border-slate-200 dark:border-[#2A3140] text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    {CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Linguaggio
                  </label>
                  <select
                    value={formState.language}
                    onChange={(e) => setFormState((s) => ({ ...s, language: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg text-xs bg-slate-50 dark:bg-[#181C24] border border-slate-200 dark:border-[#2A3140] text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    {LANGUAGE_OPTIONS.map((lang) => (
                      <option key={lang} value={lang}>
                        {lang}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Percorso file suggerito
                  </label>
                  <input
                    type="text"
                    value={formState.filePath}
                    onChange={(e) => setFormState((s) => ({ ...s, filePath: e.target.value }))}
                    placeholder="src/utils/helper.ts"
                    className="w-full px-3 py-2 rounded-lg text-xs font-mono bg-slate-50 dark:bg-[#181C24] border border-slate-200 dark:border-[#2A3140] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Nota breve (opzionale)
                  </label>
                  <input
                    type="text"
                    value={formState.description}
                    onChange={(e) =>
                      setFormState((s) => ({ ...s, description: e.target.value }))
                    }
                    placeholder="A cosa serve o dove usarlo"
                    className="w-full px-3 py-2 rounded-lg text-xs bg-slate-50 dark:bg-[#181C24] border border-slate-200 dark:border-[#2A3140] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Codice
                </label>
                <textarea
                  rows={8}
                  value={formState.code}
                  onChange={(e) => {
                    setFormState((s) => ({ ...s, code: e.target.value }));
                    if (formError) setFormError(null);
                  }}
                  placeholder="Incolla qui il tuo codice riutilizzabile (solo valori cifrati CF2~, mai token in chiaro)..."
                  className="w-full px-3 py-2.5 rounded-lg text-xs font-mono bg-slate-50 dark:bg-[#181C24] border border-slate-200 dark:border-[#2A3140] text-slate-900 dark:text-slate-100 placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              {formError && (
                <p className="text-xs text-rose-600 dark:text-rose-400 flex items-start gap-1.5 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/50 p-2.5 rounded-lg">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{formError}</span>
                </p>
              )}

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={onCloseForm}
                  className="px-3 py-2 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1C212B] transition-colors"
                >
                  Annulla
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white transition-colors"
                >
                  <Check className="w-3.5 h-3.5" />
                  {formState.id ? 'Salva modifiche' : 'Salva nel catalogo'}
                </button>
              </div>
            </form>
          )}

          {/* Snippet List or Empty State */}
          {filteredSnippets.length === 0 ? (
            <div className="p-8 rounded-xl bg-white dark:bg-[#13161C] border border-dashed border-slate-300 dark:border-[#2B3242] text-center space-y-3">
              <p className="text-sm font-medium text-slate-900 dark:text-white">
                {snippetsCount === 0
                  ? 'Il tuo catalogo personale è vuoto'
                  : 'Nessun codice trovato con questi filtri'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                {snippetsCount === 0
                  ? 'Salva decript token qui sopra oppure aggiungi i tuoi snippet personali per averli sempre pronti in un clic.'
                  : 'Prova a cambiare ricerca o categoria.'}
              </p>
              {snippetsCount === 0 && (
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={onSaveKitToCatalog}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
                  >
                    <BookmarkPlus className="w-3.5 h-3.5" />
                    Salva decript token
                  </button>
                  <button
                    type="button"
                    onClick={onOpenCreate}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-[#1E2430] dark:hover:bg-[#272F3E] text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-[#30384A] transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Aggiungi codice
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4">
              {filteredSnippets.map((item) => (
                <article
                  key={item.id}
                  className="p-4 rounded-xl bg-white dark:bg-[#13161C] border border-slate-200 dark:border-[#242A36] space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                          {item.title}
                        </h3>
                        <span
                          className={`text-[11px] font-medium px-2 py-0.5 rounded-md border ${CATEGORY_BADGE_CLASSES[item.category]}`}
                        >
                          {item.category}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 dark:text-slate-400">
                        <span className="font-mono">{item.filePath}</span>
                        <span>{item.language.toUpperCase()}</span>
                        {item.updatedAt > 0 && <span>{formatShortDate(item.updatedAt)}</span>}
                      </div>
                      {item.description && (
                        <p className="text-xs text-slate-600 dark:text-slate-400">
                          {item.description}
                        </p>
                      )}
                    </div>
                  </div>

                  <pre className="p-3 rounded-lg bg-slate-950 border border-slate-800 text-[11px] leading-relaxed font-mono text-slate-200 overflow-auto max-h-40">
                    <code>{item.code}</code>
                  </pre>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        void onCopy(
                          `snip_${item.id}`,
                          item.code,
                          `"${item.title}" copiato negli appunti.`
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white transition-colors"
                    >
                      {copiedKey === `snip_${item.id}` ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      Copia
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void onCopy(
                          `snip_file_${item.id}`,
                          formatAsFileProtocol(item.filePath, item.language, item.code),
                          `Copiato in formato FILE: ${item.filePath}`
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-[#1E2430] dark:hover:bg-[#272F3E] text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-[#30384A] transition-colors"
                    >
                      {copiedKey === `snip_file_${item.id}` ? (
                        <Check className="w-3.5 h-3.5 text-emerald-500" />
                      ) : (
                        <FileCode2 className="w-3.5 h-3.5" />
                      )}
                      Copia FILE:
                    </button>
                    <button
                      type="button"
                      onClick={() => onInsertSnippet(item)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
                    >
                      <FilePlus2 className="w-3.5 h-3.5" />
                      Inserisci nel progetto
                    </button>

                    <div className="ml-auto flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => onOpenEdit(item)}
                        className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1C212B] transition-colors"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        Modifica
                      </button>

                      {confirmDeleteId === item.id ? (
                        <div className="inline-flex items-center gap-1 pl-1">
                          <button
                            type="button"
                            onClick={() => onDeleteSnippet(item.id)}
                            className="px-2 py-1 rounded text-[11px] font-medium bg-rose-600 hover:bg-rose-500 text-white transition-colors"
                          >
                            Conferma
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-1 rounded text-[11px] font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1C212B] transition-colors"
                          >
                            Annulla
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(item.id)}
                          className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md text-xs font-medium text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Elimina
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
  );
});
