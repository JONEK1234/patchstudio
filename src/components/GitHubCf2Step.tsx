import { Copy, ShieldCheck } from 'lucide-react';
import { memo, useState } from 'react';
import { ProjectFile } from '../types';
import { DEFAULT_CF2_SEED } from '../utils/cf2Decoder';
import { buildCf2ProjectIntegration } from '../utils/cf2Template';

interface GitHubCf2StepProps {
  projectFiles: ProjectFile[];
  cf2Output: string;
  onApplyProjectFiles?: (files: Array<{ path: string; content: string }>, label: string) => void;
}

export const GitHubCf2Step = memo(function GitHubCf2Step({
  projectFiles,
  cf2Output,
  onApplyProjectFiles,
}: GitHubCf2StepProps) {
  const [injectCf2Input, setInjectCf2Input] = useState('');
  const [injectCf2Seed, setInjectCf2Seed] = useState('');
  const [injectCf2Msg, setInjectCf2Msg] = useState<string | null>(null);
  const [injectCf2Error, setInjectCf2Error] = useState<string | null>(null);

  const handleInsert = async () => {
    setInjectCf2Error(null);
    setInjectCf2Msg(null);
    let source = (injectCf2Input || cf2Output).trim();
    if (!source && navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
      try {
        source = (await navigator.clipboard.readText()).trim();
        if (source) setInjectCf2Input(source);
      } catch {
        // keep empty and show clear message below
      }
    }
    const built = buildCf2ProjectIntegration({
      rawInput: source,
      seedText: injectCf2Seed,
      projectFiles,
    });
    if (!built.ok || !built.files) {
      setInjectCf2Error(built.error || 'Impossibile creare i file CF2~.');
      return;
    }
    if (built.cf2Payload) {
      setInjectCf2Input(built.cf2Payload);
    }
    if (onApplyProjectFiles) {
      onApplyProjectFiles(
        built.files,
        built.wasAutoEncrypted
          ? 'Token cifrato in CF2~ e decoder aggiunto al progetto'
          : 'Decoder CF2~ e configurazione cifrata aggiunti al progetto'
      );
    }
    setInjectCf2Msg(
      `${built.summary} ${built.wasAutoEncrypted ? '(Valore incollato cifrato automaticamente prima di scrivere i file.)' : ''}`
    );
  };

  const handleCopy = async () => {
    setInjectCf2Error(null);
    setInjectCf2Msg(null);
    const source = (injectCf2Input || cf2Output).trim();
    const built = buildCf2ProjectIntegration({
      rawInput: source,
      seedText: injectCf2Seed,
      projectFiles,
    });
    if (!built.ok || !built.files) {
      setInjectCf2Error(built.error || 'Impossibile generare il codice CF2~.');
      return;
    }
    const bundleText = built.files
      .map(
        (f) =>
          `FILE: ${f.path}\n\`\`\`${f.path.endsWith('.ts') ? 'ts' : 'js'}\n${f.content.trim()}\n\`\`\``
      )
      .join('\n\n');
    try {
      await navigator.clipboard.writeText(bundleText);
      setInjectCf2Msg('Codice decoder CF2~ copiato (solo stringa cifrata, zero token in chiaro)!');
    } catch {
      setInjectCf2Error('Copia non riuscita: usa "Inserisci decoder CF2~ nel progetto".');
    }
  };

  return (
    <div className="p-6 rounded-2xl bg-white dark:bg-[#13161C] border border-slate-200 dark:border-[#242A36] space-y-4">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2.5">
          <ShieldCheck className="w-5 h-5 text-emerald-500 shrink-0" />
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              3. Inserisci token cifrato CF2~ nel progetto
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Aggiunge il decoder automatico e lascia nel codice{' '}
              <strong>solo la stringa cifrata</strong> — mai il token in chiaro, così GitHub non
              blocca il caricamento.
            </p>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-[1fr_190px] gap-2">
        <input
          type="password"
          value={injectCf2Input || cf2Output}
          onChange={(e) => {
            setInjectCf2Input(e.target.value);
            setInjectCf2Error(null);
            setInjectCf2Msg(null);
          }}
          placeholder="Incolla CF2~... (se incolli ghp_... lo cifra prima da solo)"
          autoComplete="off"
          spellCheck={false}
          className="px-3 py-2 rounded-xl text-xs font-mono bg-slate-50 dark:bg-[#181C24] border border-slate-200 dark:border-[#2A3140] text-slate-900 dark:text-white"
        />
        <input
          type="password"
          value={injectCf2Seed}
          onChange={(e) => {
            setInjectCf2Seed(e.target.value);
            setInjectCf2Error(null);
            setInjectCf2Msg(null);
          }}
          placeholder={`Seed (vuoto = ${DEFAULT_CF2_SEED})`}
          autoComplete="off"
          className="px-3 py-2 rounded-xl text-xs bg-slate-50 dark:bg-[#181C24] border border-slate-200 dark:border-[#2A3140] text-slate-900 dark:text-white"
        />
      </div>

      {injectCf2Error && (
        <p className="text-xs text-rose-600 dark:text-rose-400">{injectCf2Error}</p>
      )}
      {injectCf2Msg && (
        <p className="text-xs text-emerald-600 dark:text-emerald-400">{injectCf2Msg}</p>
      )}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => void handleInsert()}
          className="flex-1 min-w-[200px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
        >
          <ShieldCheck className="w-4 h-4" />
          <span>Inserisci decoder CF2~ nel progetto</span>
        </button>

        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-medium bg-slate-100 dark:bg-[#1B212C] hover:bg-slate-200 dark:hover:bg-[#252C3B] text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-[#2C3444]"
        >
          <Copy className="w-3.5 h-3.5" />
          <span>Copia codice</span>
        </button>
      </div>
    </div>
  );
});
