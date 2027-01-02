import { Cf2VaultCard } from './Cf2VaultCard';
import { SnippetCatalogSection } from './SnippetCatalogSection';
import {
  CATEGORIES,
  EMPTY_FORM,
  copyText,
  loadSnippets,
  saveSnippets,
  type SnippetFormState,
} from './snippetsHelpers';
import { Code2, Plus, Search, X } from 'lucide-react';
import { memo, useEffect, useMemo, useState } from 'react';
import { CodeSnippet, Project, SnippetCategory } from '../types';
import { DEFAULT_CF2_SEED, decodeCf2, encodeCf2 } from '../utils/cf2Decoder';
import {
  buildCf2CompleteKit,
  containsPlaintextSecret,
  isTypeScriptOrReactProject,
} from '../utils/cf2Template';

interface SnippetsViewProps {
  project: Project;
  onInsertFiles: (files: Array<{ path: string; content: string }>, label: string) => void;
  onShowToast: (msg: string) => void;
}

export const SnippetsView = memo(function SnippetsView({ project, onInsertFiles, onShowToast }: SnippetsViewProps) {
  const defaultMode = useMemo(
    () => (isTypeScriptOrReactProject(project.files) ? 'typescript' : 'vanilla'),
    [project.files]
  );

  // Built-in CF2~ Vault Kit state
  const [kitMode, setKitMode] = useState<'typescript' | 'vanilla'>(defaultMode);
  const [kitCf2Payload, setKitCf2Payload] = useState<string>('');
  const [kitSeed, setKitSeed] = useState<string>('');
  const [kitPreviewOpen, setKitPreviewOpen] = useState<boolean>(true);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Encrypt workbench
  const [plainToEncrypt, setPlainToEncrypt] = useState<string>('');
  const [encryptError, setEncryptError] = useState<string | null>(null);
  const [lastEncryptedCf2, setLastEncryptedCf2] = useState<string>('');

  // Decrypt workbench (memory only, masked by default)
  const [cf2ToDecrypt, setCf2ToDecrypt] = useState<string>('');
  const [decryptError, setDecryptError] = useState<string | null>(null);
  const [decryptedValue, setDecryptedValue] = useState<string>('');
  const [showDecrypted, setShowDecrypted] = useState<boolean>(false);

  // Personal snippet catalog
  const [snippets, setSnippets] = useState<CodeSnippet[]>(() => loadSnippets());
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedCategory, setSelectedCategory] = useState<'Tutti' | SnippetCategory>('Tutti');
  const [isFormOpen, setIsFormOpen] = useState<boolean>(false);
  const [formState, setFormState] = useState<SnippetFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  useEffect(() => {
    setKitMode(defaultMode);
  }, [defaultMode]);

  const kit = useMemo(
    () => buildCf2CompleteKit(kitMode, kitCf2Payload),
    [kitMode, kitCf2Payload]
  );

  const kitPayloadWarning = useMemo(() => {
    const trimmed = kitCf2Payload.trim();
    if (!trimmed) return null;
    if (containsPlaintextSecret(trimmed)) {
      return 'Bloccato: sembra un token in chiaro. Cifralo prima nel riquadro "Cifra in CF2~".';
    }
    if (!trimmed.startsWith('CF2~')) {
      return 'La stringa deve iniziare con CF2~ (altrimenti il campo nel file resta vuoto).';
    }
    return null;
  }, [kitCf2Payload]);

  const showDecriptTokenKit = useMemo(() => {
    if (selectedCategory !== 'Tutti' && selectedCategory !== 'Sicurezza') return false;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    const haystack = [
      'decript token',
      'decrypt token',
      'cf2',
      'cf2~',
      'vault',
      'cifra',
      'decifra',
      'sicurezza',
      kit.path,
      kit.language,
      kitMode === 'typescript' ? 'react ts typescript' : 'html js javascript',
    ].join(' ');
    return haystack.includes(q);
  }, [selectedCategory, searchQuery, kit.path, kit.language, kitMode]);

  const filteredSnippets = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return snippets.filter((item) => {
      if (selectedCategory !== 'Tutti' && item.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.filePath.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        item.code.toLowerCase().includes(q)
      );
    });
  }, [snippets, searchQuery, selectedCategory]);

  const flashCopied = (key: string, message: string) => {
    setCopiedKey(key);
    onShowToast(message);
    window.setTimeout(() => {
      setCopiedKey((curr) => (curr === key ? null : curr));
    }, 1800);
  };

  const handleCopy = async (key: string, text: string, successMessage: string) => {
    const ok = await copyText(text);
    if (ok) {
      flashCopied(key, successMessage);
    } else {
      onShowToast('Impossibile copiare negli appunti.');
    }
  };

  const handleEncrypt = () => {
    setEncryptError(null);
    const trimmed = plainToEncrypt.trim();
    if (!trimmed) {
      setEncryptError('Inserisci prima il token o il testo da cifrare.');
      return;
    }
    const cleanSeed = kitSeed.trim() || DEFAULT_CF2_SEED;
    const encoded = encodeCf2(trimmed, cleanSeed);
    if (!encoded.ok) {
      setEncryptError(encoded.reason || 'Impossibile cifrare in CF2~.');
      return;
    }
    setLastEncryptedCf2(encoded.value);
    setKitCf2Payload(encoded.value);
    // Immediately clear plaintext input from state so it never lingers on screen
    setPlainToEncrypt('');
    onShowToast('Valore cifrato in CF2~ e inserito nel file pronto.');
  };

  const handleDecrypt = () => {
    setDecryptError(null);
    setDecryptedValue('');
    setShowDecrypted(false);
    const trimmed = (cf2ToDecrypt || kitCf2Payload).trim();
    if (!trimmed) {
      setDecryptError('Incolla una stringa CF2~ da decifrare.');
      return;
    }
    const cleanSeed = kitSeed.trim() || DEFAULT_CF2_SEED;
    const result = decodeCf2(trimmed, cleanSeed);
    if (!result.ok) {
      setDecryptError(result.reason || 'Decodifica CF2~ non riuscita.');
      return;
    }
    setDecryptedValue(result.value);
    if (!cf2ToDecrypt) {
      setCf2ToDecrypt(trimmed);
    }
  };

  const handleClearDecrypt = () => {
    setDecryptedValue('');
    setDecryptError(null);
    setShowDecrypted(false);
    setCf2ToDecrypt('');
  };

  const handleInsertKit = () => {
    if (kit.blockedBySecret) {
      onShowToast('Bloccato: rimuovi il token in chiaro e usa solo CF2~.');
      return;
    }
    onInsertFiles(
      [{ path: kit.path, content: kit.content }],
      `decript token inserito in ${kit.path}`
    );
  };

  const handleSaveKitToCatalog = () => {
    if (kit.blockedBySecret) {
      onShowToast('Bloccato: cifra prima il valore in CF2~.');
      return;
    }
    const now = Date.now();
    const labelSuffix = kitMode === 'typescript' ? 'React / TS' : 'HTML / JS';
    const hasPayload = Boolean(kitCf2Payload.trim().startsWith('CF2~'));
    const nextItem: CodeSnippet = {
      id: `snip_${now}_${Math.random().toString(36).slice(2, 6)}`,
      title: `decript token (${labelSuffix})${hasPayload ? ' — con dato cifrato' : ''}`,
      description: hasPayload
        ? 'Kit autonomo completo (encodeCf2 + decodeCf2) con stringa CF2~ già inserita. Nessun dato in chiaro.'
        : 'Kit autonomo completo (encodeCf2 + decodeCf2) pronto da copiare e incollare in qualsiasi progetto.',
      category: 'Sicurezza',
      language: kit.language,
      filePath: kit.path,
      code: kit.content,
      createdAt: now,
      updatedAt: now,
    };
    const nextList = [nextItem, ...snippets];
    if (!saveSnippets(nextList)) {
      onShowToast('Spazio locale insufficiente per salvare nel catalogo.');
      return;
    }
    setSnippets(nextList);
    onShowToast('decript token salvato nel tuo catalogo.');
  };

  const openCreateForm = () => {
    setFormState(EMPTY_FORM);
    setFormError(null);
    setIsFormOpen(true);
  };

  const openEditForm = (item: CodeSnippet) => {
    setFormState({
      id: item.id,
      title: item.title,
      filePath: item.filePath,
      language: item.language,
      category: item.category,
      description: item.description,
      code: item.code,
    });
    setFormError(null);
    setIsFormOpen(true);
  };

  const handleCloseForm = () => {
    setIsFormOpen(false);
    setFormError(null);
    setFormState(EMPTY_FORM);
  };

  const handleSaveSnippet = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const title = formState.title.trim();
    const filePath = formState.filePath.trim() || 'snippet.txt';
    const code = formState.code;

    if (!title) {
      setFormError('Inserisci un titolo per riconoscere questo codice.');
      return;
    }
    if (!code.trim()) {
      setFormError('Incolla il codice da salvare nel catalogo.');
      return;
    }
    if (containsPlaintextSecret(code) || containsPlaintextSecret(formState.description)) {
      setFormError(
        'Bloccato per sicurezza: rilevato un token o chiave in chiaro. Cifralo prima nel riquadro CF2~ qui sopra e salva solo la stringa CF2~.'
      );
      return;
    }

    const now = Date.now();
    let nextList: CodeSnippet[];
    if (formState.id) {
      nextList = snippets.map((item) =>
        item.id === formState.id
          ? {
              ...item,
              title,
              filePath,
              language: formState.language,
              category: formState.category,
              description: formState.description.trim(),
              code,
              updatedAt: now,
            }
          : item
      );
    } else {
      const created: CodeSnippet = {
        id: `snip_${now}_${Math.random().toString(36).slice(2, 6)}`,
        title,
        filePath,
        language: formState.language,
        category: formState.category,
        description: formState.description.trim(),
        code,
        createdAt: now,
        updatedAt: now,
      };
      nextList = [created, ...snippets];
    }

    if (!saveSnippets(nextList)) {
      setFormError('Impossibile salvare nel browser (memoria locale piena o disabilitata).');
      return;
    }

    setSnippets(nextList);
    handleCloseForm();
    onShowToast(formState.id ? 'Codice aggiornato nel catalogo.' : 'Codice salvato nel catalogo.');
  };

  const handleDeleteSnippet = (id: string) => {
    const nextList = snippets.filter((item) => item.id !== id);
    if (!saveSnippets(nextList)) {
      onShowToast('Impossibile aggiornare il catalogo locale.');
      return;
    }
    setSnippets(nextList);
    setConfirmDeleteId(null);
    onShowToast('Codice rimosso dal catalogo.');
  };

  const handleInsertSnippet = (item: CodeSnippet) => {
    if (containsPlaintextSecret(item.code)) {
      onShowToast('Bloccato: il codice contiene un valore in chiaro.');
      return;
    }
    onInsertFiles(
      [{ path: item.filePath, content: item.code }],
      `"${item.title}" inserito in ${item.filePath}`
    );
  };

  return (
    <main className="flex-1 overflow-y-auto bg-[#F6F7F9] dark:bg-[#0C0E12]">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        {/* Page Header */}
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Code2 className="w-5 h-5 text-blue-600 dark:text-blue-400 shrink-0" />
              <h1 className="text-lg sm:text-xl font-semibold tracking-tight text-slate-900 dark:text-white">
                Codici utili
              </h1>
            </div>
            <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 max-w-2xl">
              Il tuo catalogo locale di moduli pronti da copiare e incollare. Solo stringhe cifrate{' '}
              <span className="font-mono text-[11px] sm:text-xs text-emerald-700 dark:text-emerald-400">
                CF2~
              </span>{' '}
              nel codice, mai token in chiaro.
            </p>
          </div>
          <button
            type="button"
            onClick={openCreateForm}
            className="self-start sm:self-auto inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400"
          >
            <Plus className="w-4 h-4" />
            Nuovo codice
          </button>
        </div>

        {/* Search bar & category filters FIRST, above all snippets */}
        <section className="space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cerca nei codici utili (es. decript token, file, codice)..."
              className="w-full pl-10 pr-9 py-2.5 rounded-xl text-sm bg-white dark:bg-[#13161C] border border-slate-200 dark:border-[#242A36] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 shadow-xs"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Svuota ricerca"
                className="p-1 rounded-md text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 absolute right-2.5 top-1/2 -translate-y-1/2"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            {(['Tutti', ...CATEGORIES] as const).map((cat) => {
              const active = selectedCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 border transition-colors ${
                    active
                      ? 'bg-slate-900 text-white border-slate-900 dark:bg-white dark:text-slate-900 dark:border-white'
                      : 'bg-white dark:bg-[#13161C] text-slate-600 dark:text-slate-400 border-slate-200 dark:border-[#242A36] hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {cat}
                </button>
              );
            })}
          </div>
        </section>

        {showDecriptTokenKit && (
          <Cf2VaultCard
            kitMode={kitMode}
            setKitMode={setKitMode}
            kitSeed={kitSeed}
            setKitSeed={setKitSeed}
            kitCf2Payload={kitCf2Payload}
            setKitCf2Payload={setKitCf2Payload}
            kitPreviewOpen={kitPreviewOpen}
            setKitPreviewOpen={setKitPreviewOpen}
            plainToEncrypt={plainToEncrypt}
            setPlainToEncrypt={setPlainToEncrypt}
            encryptError={encryptError}
            setEncryptError={setEncryptError}
            lastEncryptedCf2={lastEncryptedCf2}
            setLastEncryptedCf2={setLastEncryptedCf2}
            cf2ToDecrypt={cf2ToDecrypt}
            setCf2ToDecrypt={setCf2ToDecrypt}
            decryptError={decryptError}
            setDecryptError={setDecryptError}
            decryptedValue={decryptedValue}
            showDecrypted={showDecrypted}
            setShowDecrypted={setShowDecrypted}
            kit={kit}
            kitPayloadWarning={kitPayloadWarning}
            copiedKey={copiedKey}
            onCopy={(k, t, m) => void handleCopy(k, t, m)}
            onEncrypt={handleEncrypt}
            onDecrypt={handleDecrypt}
            onClearDecrypt={handleClearDecrypt}
            onInsertKit={handleInsertKit}
            onSaveKitToCatalog={handleSaveKitToCatalog}
          />
        )}

        <SnippetCatalogSection
          snippetsCount={snippets.length}
          filteredSnippets={filteredSnippets}
          searchQuery={searchQuery}
          selectedCategory={selectedCategory}
          isFormOpen={isFormOpen}
          formState={formState}
          setFormState={setFormState}
          formError={formError}
          setFormError={setFormError}
          confirmDeleteId={confirmDeleteId}
          setConfirmDeleteId={setConfirmDeleteId}
          copiedKey={copiedKey}
          onOpenCreate={openCreateForm}
          onOpenEdit={openEditForm}
          onSaveKitToCatalog={handleSaveKitToCatalog}
          onCloseForm={handleCloseForm}
          onSaveSnippet={handleSaveSnippet}
          onDeleteSnippet={handleDeleteSnippet}
          onInsertSnippet={handleInsertSnippet}
          onCopy={(k, t, m) => void handleCopy(k, t, m)}
          onResetFilters={() => {
            setSearchQuery('');
            setSelectedCategory('Tutti');
          }}
        />
      </div>
    </main>
  );
});
