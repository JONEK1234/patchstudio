import {
  AlertTriangle,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  Eye,
  EyeOff,
  FileCode2,
  FilePlus2,
  KeyRound,
  Lock,
  Pencil,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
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

const SNIPPETS_STORAGE_KEY = 'patchstudio_snippets_v1';

const CATEGORIES: SnippetCategory[] = ['Sicurezza', 'UI', 'Utility', 'API', 'Altro'];

const LANGUAGE_OPTIONS = ['ts', 'tsx', 'js', 'jsx', 'html', 'css', 'json', 'sql', 'txt'];

const CATEGORY_BADGE_CLASSES: Record<SnippetCategory, string> = {
  Sicurezza:
    'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60',
  UI: 'bg-blue-50 text-blue-700 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800/60',
  Utility:
    'bg-slate-100 text-slate-700 border-slate-200 dark:bg-[#1E2430] dark:text-slate-300 dark:border-[#30384A]',
  API: 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60',
  Altro:
    'bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/40 dark:text-violet-300 dark:border-violet-800/60',
};

interface SnippetFormState {
  id: string | null;
  title: string;
  filePath: string;
  language: string;
  category: SnippetCategory;
  description: string;
  code: string;
}

const EMPTY_FORM: SnippetFormState = {
  id: null,
  title: '',
  filePath: 'src/utils/snippet.ts',
  language: 'ts',
  category: 'Utility',
  description: '',
  code: '',
};

function loadSnippets(): CodeSnippet[] {
  try {
    const raw = window.localStorage.getItem(SNIPPETS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is CodeSnippet =>
        Boolean(item) &&
        typeof item.id === 'string' &&
        typeof item.title === 'string' &&
        typeof item.code === 'string' &&
        typeof item.filePath === 'string'
    );
  } catch {
    return [];
  }
}

function saveSnippets(items: CodeSnippet[]): boolean {
  try {
    window.localStorage.setItem(SNIPPETS_STORAGE_KEY, JSON.stringify(items));
    return true;
  } catch {
    return false;
  }
}

function formatAsFileProtocol(filePath: string, language: string, code: string): string {
  const cleanPath = filePath.trim() || 'snippet.txt';
  const cleanLang = language.trim() || 'txt';
  return `FILE: ${cleanPath}\n\`\`\`${cleanLang}\n${code}\n\`\`\``;
}

function formatShortDate(timestamp: number): string {
  try {
    return new Date(timestamp).toLocaleDateString('it-IT', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return '';
  }
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', 'true');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function SnippetsView({ project, onInsertFiles, onShowToast }: SnippetsViewProps) {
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

        {/* Built-in standalone decript token card */}
        {showDecriptTokenKit && (
        <section className="rounded-xl bg-white dark:bg-[#13161C] border border-slate-200 dark:border-[#242A36] overflow-hidden shadow-xs">
          <div className="p-4 sm:p-5 border-b border-slate-200 dark:border-[#242A36] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3 min-w-0">
              <div className="p-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-600 dark:text-emerald-400 border border-emerald-200/80 dark:border-emerald-800/60 shrink-0">
                <ShieldCheck className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-sm sm:text-base font-semibold text-slate-900 dark:text-white">
                    decript token
                  </h2>
                  <span className="text-[11px] font-medium px-2 py-0.5 rounded-md border bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60">
                    100% locale e offline
                  </span>
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                  File autonomo completo con <span className="font-mono">encodeCf2</span>,{' '}
                  <span className="font-mono">decodeCf2</span> e{' '}
                  <span className="font-mono">getDecryptedToken</span>. Copialo una volta in
                  qualsiasi app e salva solo la stringa cifrata.
                </p>
              </div>
            </div>

            {/* Format toggle */}
            <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-[#181C24] border border-slate-200 dark:border-[#2A3140] self-start sm:self-auto shrink-0">
              <button
                type="button"
                onClick={() => setKitMode('typescript')}
                className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                  kitMode === 'typescript'
                    ? 'bg-white dark:bg-[#252B37] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                React / TS
              </button>
              <button
                type="button"
                onClick={() => setKitMode('vanilla')}
                className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
                  kitMode === 'vanilla'
                    ? 'bg-white dark:bg-[#252B37] text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                HTML / JS
              </button>
            </div>
          </div>

          <div className="p-4 sm:p-5 space-y-4">
            {/* Optional shared seed */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 p-3 rounded-lg bg-slate-50 dark:bg-[#181C24] border border-slate-200 dark:border-[#2A3140]">
              <label
                htmlFor="cf2-seed-input"
                className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 shrink-0"
              >
                <KeyRound className="w-3.5 h-3.5 text-slate-400" />
                Seed opzionale:
              </label>
              <input
                id="cf2-seed-input"
                type="password"
                name="cf2_custom_seed"
                autoComplete="new-password"
                value={kitSeed}
                onChange={(e) => setKitSeed(e.target.value)}
                placeholder={`Lascia vuoto per default (${DEFAULT_CF2_SEED})`}
                className="flex-1 min-w-0 px-2.5 py-1.5 rounded-md text-xs bg-white dark:bg-[#11141A] border border-slate-200 dark:border-[#2A3140] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            {/* Two-column local workbench: Encrypt / Decrypt */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Encrypt panel */}
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-[#181C24] border border-slate-200 dark:border-[#2A3140] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white">
                    <Lock className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    Cifra in CF2~
                  </div>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Mai salvato in chiaro
                  </span>
                </div>
                <div className="flex gap-2">
                  <input
                    type="password"
                    name="cf2_plain_token"
                    autoComplete="new-password"
                    value={plainToEncrypt}
                    onChange={(e) => {
                      setPlainToEncrypt(e.target.value);
                      if (encryptError) setEncryptError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleEncrypt();
                      }
                    }}
                    placeholder="Incolla token o dato da cifrare..."
                    className="flex-1 min-w-0 px-2.5 py-2 rounded-md text-xs bg-white dark:bg-[#11141A] border border-slate-200 dark:border-[#2A3140] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                  <button
                    type="button"
                    onClick={handleEncrypt}
                    className="px-3 py-2 rounded-md text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white whitespace-nowrap shrink-0 transition-colors"
                  >
                    Cifra
                  </button>
                </div>
                {encryptError && (
                  <p className="text-[11px] text-rose-600 dark:text-rose-400 flex items-start gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{encryptError}</span>
                  </p>
                )}
                {lastEncryptedCf2 && (
                  <div className="flex items-center justify-between gap-2 p-2 rounded-md bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/50">
                    <span className="font-mono text-[11px] text-emerald-800 dark:text-emerald-300 truncate">
                      {lastEncryptedCf2}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopy(
                          'cf2_only',
                          lastEncryptedCf2,
                          'Stringa CF2~ copiata negli appunti.'
                        )
                      }
                      className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium bg-white dark:bg-[#13161C] border border-emerald-200 dark:border-emerald-800/60 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/50 shrink-0 transition-colors"
                    >
                      {copiedKey === 'cf2_only' ? (
                        <Check className="w-3 h-3" />
                      ) : (
                        <Copy className="w-3 h-3" />
                      )}
                      Copia solo CF2~
                    </button>
                  </div>
                )}
              </div>

              {/* Decrypt panel (memory only) */}
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-[#181C24] border border-slate-200 dark:border-[#2A3140] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-white">
                    <Unlock className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                    Decifra in memoria
                  </div>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Solo locale, mascherato
                  </span>
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    name="cf2_payload_decrypt"
                    autoComplete="off"
                    value={cf2ToDecrypt}
                    onChange={(e) => {
                      setCf2ToDecrypt(e.target.value);
                      if (decryptError) setDecryptError(null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleDecrypt();
                      }
                    }}
                    placeholder="Incolla CF2~... da verificare"
                    className="flex-1 min-w-0 px-2.5 py-2 rounded-md text-xs font-mono bg-white dark:bg-[#11141A] border border-slate-200 dark:border-[#2A3140] text-slate-900 dark:text-slate-100 placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  <button
                    type="button"
                    onClick={handleDecrypt}
                    className="px-3 py-2 rounded-md text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white whitespace-nowrap shrink-0 transition-colors"
                  >
                    Decifra
                  </button>
                </div>
                {decryptError && (
                  <p className="text-[11px] text-rose-600 dark:text-rose-400 flex items-start gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{decryptError}</span>
                  </p>
                )}
                {decryptedValue && (
                  <div className="flex items-center gap-1.5 p-2 rounded-md bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800/50">
                    <span className="flex-1 min-w-0 font-mono text-[11px] text-blue-900 dark:text-blue-200 truncate">
                      {showDecrypted
                        ? decryptedValue
                        : '•'.repeat(Math.min(Math.max(decryptedValue.length, 10), 24))}
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowDecrypted((v) => !v)}
                      title={showDecrypted ? 'Nascondi' : 'Mostra'}
                      className="p-1 rounded text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/50 transition-colors"
                    >
                      {showDecrypted ? (
                        <EyeOff className="w-3.5 h-3.5" />
                      ) : (
                        <Eye className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopy(
                          'decrypted_val',
                          decryptedValue,
                          'Valore decifrato copiato.'
                        )
                      }
                      title="Copia valore decifrato"
                      className="p-1 rounded text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/50 transition-colors"
                    >
                      {copiedKey === 'decrypted_val' ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={handleClearDecrypt}
                      title="Pulisci dalla memoria"
                      className="p-1 rounded text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 transition-colors"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Direct CF2~ payload slot inside the generated kit */}
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label
                  htmlFor="cf2-kit-payload"
                  className="text-xs font-medium text-slate-700 dark:text-slate-300"
                >
                  Stringa <span className="font-mono">ENCRYPTED_TOKEN_CF2</span> inserita nel file{' '}
                  <span className="font-mono text-slate-500 dark:text-slate-400">({kit.path})</span>
                </label>
                {kitCf2Payload && (
                  <button
                    type="button"
                    onClick={() => {
                      setKitCf2Payload('');
                      setLastEncryptedCf2('');
                    }}
                    className="text-[11px] text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 underline underline-offset-2"
                  >
                    Svuota stringa
                  </button>
                )}
              </div>
              <input
                id="cf2-kit-payload"
                type="text"
                autoComplete="off"
                value={kitCf2Payload}
                onChange={(e) => setKitCf2Payload(e.target.value)}
                placeholder="Vuoto (oppure incolla qui la tua stringa CF2~ già cifrata)"
                className="w-full px-3 py-2 rounded-lg text-xs font-mono bg-slate-50 dark:bg-[#181C24] border border-slate-200 dark:border-[#2A3140] text-slate-900 dark:text-slate-100 placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
              {kitPayloadWarning && (
                <p className="text-[11px] text-amber-700 dark:text-amber-400 flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{kitPayloadWarning}</span>
                </p>
              )}
            </div>

            {/* Action bar */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  void handleCopy(
                    'kit_raw',
                    kit.content,
                    `File ${kit.path} copiato negli appunti.`
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white transition-colors"
              >
                {copiedKey === 'kit_raw' ? (
                  <Check className="w-3.5 h-3.5" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                Copia file completo
              </button>
              <button
                type="button"
                onClick={() =>
                  void handleCopy(
                    'kit_file',
                    formatAsFileProtocol(kit.path, kit.language, kit.content),
                    `Copiato in formato FILE: ${kit.path}`
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-slate-100 hover:bg-slate-200 dark:bg-[#1E2430] dark:hover:bg-[#272F3E] text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-[#30384A] transition-colors"
              >
                {copiedKey === 'kit_file' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-500" />
                ) : (
                  <FileCode2 className="w-3.5 h-3.5" />
                )}
                Copia formato FILE:
              </button>
              <button
                type="button"
                onClick={handleInsertKit}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
              >
                <FilePlus2 className="w-3.5 h-3.5" />
                Inserisci nel progetto
              </button>
              <button
                type="button"
                onClick={handleSaveKitToCatalog}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-white hover:bg-slate-50 dark:bg-[#13161C] dark:hover:bg-[#1B202A] text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-[#2A3140] transition-colors"
              >
                <BookmarkPlus className="w-3.5 h-3.5" />
                Salva nel catalogo
              </button>
              <button
                type="button"
                onClick={() => setKitPreviewOpen((v) => !v)}
                className="ml-auto inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#1C212B] transition-colors"
              >
                {kitPreviewOpen ? (
                  <>
                    <ChevronUp className="w-3.5 h-3.5" />
                    Nascondi codice
                  </>
                ) : (
                  <>
                    <ChevronDown className="w-3.5 h-3.5" />
                    Mostra codice
                  </>
                )}
              </button>
            </div>

            {/* Code preview */}
            {kitPreviewOpen && (
              <div className="rounded-lg border border-slate-200 dark:border-[#242A36] bg-slate-950 overflow-hidden">
                <div className="flex items-center justify-between px-3 py-1.5 bg-slate-900 border-b border-slate-800 text-[11px] font-mono text-slate-400">
                  <span>{kit.path}</span>
                  <span>{kit.content.split('\n').length} righe</span>
                </div>
                <pre className="p-3 text-[11px] leading-relaxed font-mono text-slate-200 overflow-auto max-h-72">
                  <code>{kit.content}</code>
                </pre>
              </div>
            )}
          </div>
        </section>
        )}

        {/* Section 2: Personal Snippet Catalog */}
        <section className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-slate-900 dark:text-white">
                Il mio catalogo
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                {snippets.length === 0
                  ? 'Salva qui i tuoi codici ricorrenti per ritrovarli subito in ogni progetto.'
                  : `${snippets.length} ${snippets.length === 1 ? 'codice salvato' : 'codici salvati'} in locale nel browser.`}
              </p>
            </div>
          </div>

          {/* Inline Create / Edit Form */}
          {isFormOpen && (
            <form
              onSubmit={handleSaveSnippet}
              className="p-4 sm:p-5 rounded-xl bg-white dark:bg-[#13161C] border border-blue-200 dark:border-blue-800/70 space-y-4 shadow-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-white">
                  {formState.id ? 'Modifica codice salvato' : 'Aggiungi nuovo codice al catalogo'}
                </h3>
                <button
                  type="button"
                  onClick={handleCloseForm}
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
                  onClick={handleCloseForm}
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
                {snippets.length === 0
                  ? 'Il tuo catalogo personale è vuoto'
                  : 'Nessun codice trovato con questi filtri'}
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                {snippets.length === 0
                  ? 'Salva decript token qui sopra oppure aggiungi i tuoi snippet personali per averli sempre pronti in un clic.'
                  : 'Prova a cambiare ricerca o categoria.'}
              </p>
              {snippets.length === 0 && (
                <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={handleSaveKitToCatalog}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
                  >
                    <BookmarkPlus className="w-3.5 h-3.5" />
                    Salva decript token
                  </button>
                  <button
                    type="button"
                    onClick={openCreateForm}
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
                        void handleCopy(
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
                        void handleCopy(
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
                      onClick={() => handleInsertSnippet(item)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
                    >
                      <FilePlus2 className="w-3.5 h-3.5" />
                      Inserisci nel progetto
                    </button>

                    <div className="ml-auto flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => openEditForm(item)}
                        className="inline-flex items-center gap-1 px-2 py-1.5 rounded-md text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#1C212B] transition-colors"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                        Modifica
                      </button>

                      {confirmDeleteId === item.id ? (
                        <div className="inline-flex items-center gap-1 pl-1">
                          <button
                            type="button"
                            onClick={() => handleDeleteSnippet(item.id)}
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
      </div>
    </main>
  );
}
