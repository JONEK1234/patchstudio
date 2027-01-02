import {
  AlertTriangle,
  BookmarkPlus,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  EyeOff,
  FileCode2,
  FilePlus2,
  KeyRound,
  Lock,
  ShieldCheck,
  Unlock,
  X,
} from 'lucide-react';
import { memo } from 'react';
import { DEFAULT_CF2_SEED } from '../utils/cf2Decoder';
import type { Cf2CompleteKitResult } from '../utils/cf2Template';
import { formatAsFileProtocol } from './snippetsHelpers';

interface Cf2VaultCardProps {
  kitMode: 'typescript' | 'vanilla';
  setKitMode: (mode: 'typescript' | 'vanilla') => void;
  kitSeed: string;
  setKitSeed: (v: string) => void;
  kitCf2Payload: string;
  setKitCf2Payload: (v: string) => void;
  kitPreviewOpen: boolean;
  setKitPreviewOpen: (fn: (v: boolean) => boolean) => void;
  plainToEncrypt: string;
  setPlainToEncrypt: (v: string) => void;
  encryptError: string | null;
  setEncryptError: (v: string | null) => void;
  lastEncryptedCf2: string;
  setLastEncryptedCf2: (v: string) => void;
  cf2ToDecrypt: string;
  setCf2ToDecrypt: (v: string) => void;
  decryptError: string | null;
  setDecryptError: (v: string | null) => void;
  decryptedValue: string;
  showDecrypted: boolean;
  setShowDecrypted: (fn: (v: boolean) => boolean) => void;
  kit: Cf2CompleteKitResult;
  kitPayloadWarning: string | null;
  copiedKey: string | null;
  onCopy: (key: string, text: string, msg: string) => void;
  onEncrypt: () => void;
  onDecrypt: () => void;
  onClearDecrypt: () => void;
  onInsertKit: () => void;
  onSaveKitToCatalog: () => void;
}

export const Cf2VaultCard = memo(function Cf2VaultCard({
  kitMode,
  setKitMode,
  kitSeed,
  setKitSeed,
  kitCf2Payload,
  setKitCf2Payload,
  kitPreviewOpen,
  setKitPreviewOpen,
  plainToEncrypt,
  setPlainToEncrypt,
  encryptError,
  setEncryptError,
  lastEncryptedCf2,
  setLastEncryptedCf2,
  cf2ToDecrypt,
  setCf2ToDecrypt,
  decryptError,
  setDecryptError,
  decryptedValue,
  showDecrypted,
  setShowDecrypted,
  kit,
  kitPayloadWarning,
  copiedKey,
  onCopy,
  onEncrypt,
  onDecrypt,
  onClearDecrypt,
  onInsertKit,
  onSaveKitToCatalog,
}: Cf2VaultCardProps) {
  return (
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
                        onEncrypt();
                      }
                    }}
                    placeholder="Incolla token o dato da cifrare..."
                    className="flex-1 min-w-0 px-2.5 py-2 rounded-md text-xs bg-white dark:bg-[#11141A] border border-slate-200 dark:border-[#2A3140] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
                  />
                  <button
                    type="button"
                    onClick={onEncrypt}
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
                        void onCopy(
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
                        onDecrypt();
                      }
                    }}
                    placeholder="Incolla CF2~... da verificare"
                    className="flex-1 min-w-0 px-2.5 py-2 rounded-md text-xs font-mono bg-white dark:bg-[#11141A] border border-slate-200 dark:border-[#2A3140] text-slate-900 dark:text-slate-100 placeholder:font-sans placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  <button
                    type="button"
                    onClick={onDecrypt}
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
                        void onCopy(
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
                      onClick={onClearDecrypt}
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
                  void onCopy(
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
                  void onCopy(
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
                onClick={onInsertKit}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
              >
                <FilePlus2 className="w-3.5 h-3.5" />
                Inserisci nel progetto
              </button>
              <button
                type="button"
                onClick={onSaveKitToCatalog}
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
  );
});
