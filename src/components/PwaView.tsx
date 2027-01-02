import { Check, Copy, ImagePlus, Smartphone, Trash2 } from 'lucide-react';
import React, { memo, useEffect, useState } from 'react';
import { PWAConfig, Project } from '../types';
import {
  INSTALL_BUTTON_SNIPPET,
  GeneratedIconSet,
  generatePwaIcons,
} from '../utils/pwaGenerator';

interface PwaViewProps {
  project: Project;
  onUpdatePwaConfig: (config: PWAConfig) => void;
  onApplyPwaFiles: (config: PWAConfig) => Promise<void>;
}

export const PwaView = memo(function PwaView({ project, onUpdatePwaConfig, onApplyPwaFiles }: PwaViewProps) {
  const [config, setConfig] = useState<PWAConfig>(project.pwa);
  const [previewIcons, setPreviewIcons] = useState<GeneratedIconSet | null>(null);
  const [applying, setApplying] = useState(false);
  const [appliedMsg, setAppliedMsg] = useState<string | null>(null);
  const [copiedSnippet, setCopiedSnippet] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setConfig(project.pwa);
  }, [project.id, project.pwa]);

  useEffect(() => {
    let active = true;
    generatePwaIcons(config)
      .then((icons) => {
        if (active) setPreviewIcons(icons);
      })
      .catch(() => {
        if (active) setPreviewIcons(null);
      });
    return () => {
      active = false;
    };
  }, [
    config.sourceIconDataUrl,
    config.themeColor,
    config.backgroundColor,
    config.shortName,
    config.name,
    config.maskablePaddingPercent,
  ]);

  const updateField = <K extends keyof PWAConfig>(key: K, value: PWAConfig[K]) => {
    const next = { ...config, [key]: value };
    setConfig(next);
    onUpdatePwaConfig(next);
  };

  const handleUploadIcon = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Seleziona un file immagine valido (PNG, JPG, WebP o SVG).');
      return;
    }
    setError(null);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        updateField('sourceIconDataUrl', reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleApply = async () => {
    setApplying(true);
    setError(null);
    setAppliedMsg(null);
    try {
      await onApplyPwaFiles({ ...config, enabled: true });
      setConfig((prev) => ({ ...prev, enabled: true }));
      setAppliedMsg(
        'Generati manifest.json, sw.js, 4 icone PNG e aggiornato index.html. Pronto per GitHub → Vercel.'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Errore nella generazione PWA.');
    } finally {
      setApplying(false);
    }
  };

  const handleCopySnippet = async () => {
    try {
      await navigator.clipboard.writeText(INSTALL_BUTTON_SNIPPET);
      setCopiedSnippet(true);
      setTimeout(() => setCopiedSnippet(false), 1800);
    } catch {
      // ignore
    }
  };

  const hasManifest = project.files.some((f) => f.path === 'manifest.json');
  const shortTooLong = config.shortName.length > 12;

  return (
    <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-5 sm:p-8 bg-slate-50 dark:bg-[#0C0E12]">
      <div className="max-w-5xl mx-auto space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-4 border-b border-slate-200 dark:border-[#232833]">
          <div>
            <h1 className="text-xl font-semibold text-slate-900 dark:text-white tracking-tight">
              Configurazione PWA
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              Trasforma <strong>{project.name}</strong> in un’app installabile su Android, iPhone e desktop con le tue icone.
            </p>
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400 whitespace-nowrap">
            {hasManifest ? 'Manifest attivo nel progetto' : 'Non ancora applicata'}
          </span>
        </div>

        <div className="grid lg:grid-cols-[1.35fr_0.9fr] gap-6 items-start">
          {/* Form settings */}
          <div className="p-5 sm:p-6 rounded-xl bg-white dark:bg-[#13161C] border border-slate-200 dark:border-[#242A36] space-y-5">
            <div className="grid sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Nome completo dell’app
                </label>
                <input
                  type="text"
                  value={config.name}
                  onChange={(e) => updateField('name', e.target.value)}
                  placeholder="Es. Piano Giornaliero"
                  className="w-full px-3 py-2 rounded-lg text-sm bg-slate-50 dark:bg-[#181C24] border border-slate-200 dark:border-[#2A3140] text-slate-900 dark:text-white focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Nome corto (home screen)
                  </label>
                  <span
                    className={`text-[11px] tabular-nums ${
                      shortTooLong ? 'text-amber-500' : 'text-slate-400'
                    }`}
                  >
                    {config.shortName.length}/12
                  </span>
                </div>
                <input
                  type="text"
                  value={config.shortName}
                  onChange={(e) => updateField('shortName', e.target.value)}
                  placeholder="Es. Piano"
                  className="w-full px-3 py-2 rounded-lg text-sm bg-slate-50 dark:bg-[#181C24] border border-slate-200 dark:border-[#2A3140] text-slate-900 dark:text-white focus:outline-none focus:border-blue-500"
                />
                {shortTooLong && (
                  <p className="text-[11px] text-amber-600 dark:text-amber-400">
                    Verrà troncato a 12 caratteri nel manifest per evitare tagli su telefono.
                  </p>
                )}
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Descrizione
              </label>
              <input
                type="text"
                value={config.description}
                onChange={(e) => updateField('description', e.target.value)}
                className="w-full px-3 py-2 rounded-lg text-sm bg-slate-50 dark:bg-[#181C24] border border-slate-200 dark:border-[#2A3140] text-slate-900 dark:text-white focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="grid sm:grid-cols-3 gap-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Colore barra (theme)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={config.themeColor}
                    onChange={(e) => updateField('themeColor', e.target.value)}
                    className="w-10 h-9 rounded border border-slate-200 dark:border-[#2A3140] bg-transparent cursor-pointer"
                  />
                  <input
                    type="text"
                    value={config.themeColor}
                    onChange={(e) => updateField('themeColor', e.target.value)}
                    className="flex-1 min-w-0 px-2.5 py-2 rounded-lg text-xs font-mono bg-slate-50 dark:bg-[#181C24] border border-slate-200 dark:border-[#2A3140] text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Sfondo avvio
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="color"
                    value={config.backgroundColor}
                    onChange={(e) => updateField('backgroundColor', e.target.value)}
                    className="w-10 h-9 rounded border border-slate-200 dark:border-[#2A3140] bg-transparent cursor-pointer"
                  />
                  <input
                    type="text"
                    value={config.backgroundColor}
                    onChange={(e) => updateField('backgroundColor', e.target.value)}
                    className="flex-1 min-w-0 px-2.5 py-2 rounded-lg text-xs font-mono bg-slate-50 dark:bg-[#181C24] border border-slate-200 dark:border-[#2A3140] text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Modalità schermo
                </label>
                <select
                  value={config.display}
                  onChange={(e) =>
                    updateField('display', e.target.value as PWAConfig['display'])
                  }
                  className="w-full px-3 py-2 rounded-lg text-sm bg-slate-50 dark:bg-[#181C24] border border-slate-200 dark:border-[#2A3140] text-slate-900 dark:text-white"
                >
                  <option value="standalone">Standalone</option>
                  <option value="fullscreen">Fullscreen</option>
                  <option value="minimal-ui">Minimal UI</option>
                </select>
              </div>
            </div>

            {/* Icon upload */}
            <div className="pt-2 border-t border-slate-200 dark:border-[#232833] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold text-slate-900 dark:text-white">
                    Icona dell’app
                  </p>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Carica qualsiasi immagine (consigliato quadrata 512×512). Verrà ridimensionata automaticamente in 4 formati PNG.
                  </p>
                </div>
                {config.sourceIconDataUrl && (
                  <button
                    type="button"
                    onClick={() => updateField('sourceIconDataUrl', null)}
                    className="flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[11px] font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Rimuovi</span>
                  </button>
                )}
              </div>

              <label className="flex items-center justify-center gap-2.5 p-4 rounded-lg border border-dashed border-slate-300 dark:border-[#323A4A] bg-slate-50 dark:bg-[#161A22] hover:border-blue-500 cursor-pointer transition-colors">
                <ImagePlus className="w-4 h-4 text-blue-500" />
                <span className="text-xs font-medium text-slate-700 dark:text-slate-200">
                  {config.sourceIconDataUrl
                    ? 'Sostituisci immagine icona'
                    : 'Carica icona personalizzata (PNG, JPG, WebP, SVG)'}
                </span>
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleUploadIcon}
                  className="hidden"
                />
              </label>

              <div className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-600 dark:text-slate-400">
                    Margine sicuro icona Android (maskable)
                  </span>
                  <span className="font-mono tabular-nums text-slate-700 dark:text-slate-200">
                    {config.maskablePaddingPercent}%
                  </span>
                </div>
                <input
                  type="range"
                  min={8}
                  max={24}
                  value={config.maskablePaddingPercent}
                  onChange={(e) =>
                    updateField('maskablePaddingPercent', Number(e.target.value))
                  }
                  className="w-full accent-blue-600"
                />
              </div>
            </div>

            {error && (
              <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>
            )}
            {appliedMsg && (
              <p className="text-xs text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
                <Check className="w-3.5 h-3.5 shrink-0" />
                <span>{appliedMsg}</span>
              </p>
            )}

            <button
              type="button"
              onClick={handleApply}
              disabled={applying}
              className="w-full py-2.5 px-4 rounded-lg text-sm font-semibold bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white transition-colors"
            >
              {applying ? 'Generazione file PWA in corso...' : 'Applica PWA al progetto'}
            </button>
          </div>

          {/* Live previews & snippet */}
          <div className="space-y-5">
            <div className="p-5 rounded-xl bg-white dark:bg-[#13161C] border border-slate-200 dark:border-[#242A36] space-y-4">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-900 dark:text-white">
                <Smartphone className="w-4 h-4 text-blue-500" />
                <span>Anteprima schermata Home</span>
              </div>

              <div
                style={{ backgroundColor: config.backgroundColor }}
                className="rounded-xl p-6 flex flex-col items-center justify-center gap-3 border border-slate-200/40 dark:border-[#2C3341]"
              >
                {previewIcons ? (
                  <img
                    src={previewIcons.icon192}
                    alt="Anteprima icona PWA"
                    className="w-20 h-20 rounded-[18px] shadow-xl object-cover"
                  />
                ) : (
                  <div className="w-20 h-20 rounded-[18px] bg-slate-700" />
                )}
                <span className="text-xs font-medium text-white drop-shadow">
                  {(config.shortName || config.name || 'App').slice(0, 12)}
                </span>
              </div>

              {previewIcons && (
                <div className="grid grid-cols-4 gap-2 pt-2">
                  {[
                    { label: '192px', src: previewIcons.icon192, round: 'rounded-lg' },
                    { label: '512px', src: previewIcons.icon512, round: 'rounded-lg' },
                    { label: 'Maskable', src: previewIcons.maskable512, round: 'rounded-full' },
                    { label: 'iOS 180', src: previewIcons.apple180, round: 'rounded-xl' },
                  ].map((item) => (
                    <div key={item.label} className="text-center space-y-1">
                      <img
                        src={item.src}
                        alt={item.label}
                        className={`w-12 h-12 mx-auto object-cover border border-slate-200 dark:border-[#2A3140] ${item.round}`}
                      />
                      <span className="block text-[10px] text-slate-500 dark:text-slate-400">
                        {item.label}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="p-5 rounded-xl bg-white dark:bg-[#13161C] border border-slate-200 dark:border-[#242A36] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-slate-900 dark:text-white">
                  Pulsante “Installa App” (opzionale)
                </p>
                <button
                  type="button"
                  onClick={handleCopySnippet}
                  className="flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/30"
                >
                  {copiedSnippet ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedSnippet ? 'Copiato' : 'Copia'}</span>
                </button>
              </div>
              <pre className="p-3 rounded-lg bg-slate-50 dark:bg-[#0D1016] border border-slate-200 dark:border-[#232833] text-[10px] leading-relaxed font-mono text-slate-600 dark:text-slate-300 overflow-x-auto max-h-40">
                {INSTALL_BUTTON_SNIPPET}
              </pre>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
});
