import {
  Download,
  FolderOpen,
  Github,
  Layers,
  Loader2,
  RotateCcw,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { DragEvent, memo } from 'react';
import { ProjectFile } from '../types';
import { ProjectStudyReport } from '../utils/codeStudio';
import { UploadProgress } from '../utils/smartSelect';

interface StudioDropzoneProps {
  sourceMode: 'external' | 'active';
  isDragging: boolean;
  setIsDragging: (v: boolean) => void;
  isLoadingSelfSource: boolean;
  onDrop: (e: DragEvent<HTMLDivElement>) => void;
  onSelfSourceTap: () => void;
  onUploadButtonTap: () => void;
}

export const StudioDropzone = memo(function StudioDropzone({
  sourceMode,
  isDragging,
  setIsDragging,
  isLoadingSelfSource,
  onDrop,
  onSelfSourceTap,
  onUploadButtonTap,
}: StudioDropzoneProps) {
  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragging(true);
      }}
      onDragLeave={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragging(false);
      }}
      onDrop={onDrop}
      className={`rounded-2xl border-2 border-dashed p-8 sm:p-12 text-center transition-colors ${
        isDragging
          ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/20'
          : 'border-slate-300 dark:border-[#2B3242] bg-white dark:bg-[#12161E]'
      }`}
    >
      <div className="w-12 h-12 rounded-xl bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto mb-4">
        <Layers className="w-6 h-6" />
      </div>
      <h2 className="text-base font-semibold text-slate-900 dark:text-white mb-1.5">
        {sourceMode === 'external'
          ? 'Trascina qui uno ZIP di Google AI Studio o una cartella di file'
          : 'Il progetto attivo è ancora vuoto'}
      </h2>
      <p className="text-sm text-slate-600 dark:text-slate-400 max-w-lg mx-auto mb-5">
        Analisi locale immediata al 100%: legge codice sorgente, configurazioni, schemi database,
        regole di sicurezza e immagini (PNG, JPG, WEBP, SVG, DDS, PSD e altri formati).
      </p>
      <div className="flex flex-wrap items-center justify-center gap-2.5">
        <button
          type="button"
          onClick={onSelfSourceTap}
          aria-busy={isLoadingSelfSource}
          title="1 clic: carica in Studio Codice · 2 clic rapidi: aprila come progetto in Editor/Anteprima"
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium bg-white dark:bg-[#1A202C] hover:bg-blue-50 dark:hover:bg-blue-950/30 text-slate-900 dark:text-white border border-slate-200 dark:border-[#2A3344] transition-colors"
        >
          {isLoadingSelfSource ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Sparkles className="w-4 h-4 text-blue-500" />
          )}
          <span>Carica questa app (PatchStudio)</span>
        </button>

        <button
          type="button"
          onClick={onUploadButtonTap}
          title="1 clic: scegli ZIP o file · 2 clic rapidi: carica subito il progetto in modifica (o PatchStudio) pronto per GitHub"
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium bg-blue-600 hover:bg-blue-500 text-white transition-colors"
        >
          <Upload className="w-4 h-4" />
          <span>Seleziona ZIP, codice o immagini</span>
        </button>
      </div>
    </div>
  );
});

interface StudioExternalBannerProps {
  externalName: string;
  externalFiles: ProjectFile[];
  skippedCount: number;
  isDragging: boolean;
  setIsDragging: (v: boolean) => void;
  canUndo: boolean;
  isExportingZip: boolean;
  report: ProjectStudyReport;
  onDrop: (e: DragEvent<HTMLDivElement>) => void;
  onUndo: () => void;
  onDownloadCleanZip: () => void;
  onGoToGitHub?: (name: string, files: ProjectFile[], isActiveSource: boolean) => void;
  onImportCleanOnly: () => void;
  onImportAll: () => void;
  onClearExternal: () => void;
}

export const StudioExternalBanner = memo(function StudioExternalBanner({
  externalName,
  externalFiles,
  skippedCount,
  isDragging,
  setIsDragging,
  canUndo,
  isExportingZip,
  report,
  onDrop,
  onUndo,
  onDownloadCleanZip,
  onGoToGitHub,
  onImportCleanOnly,
  onImportAll,
  onClearExternal,
}: StudioExternalBannerProps) {
  const hasCleanup = report.stats.noiseFiles > 0 || report.stats.duplicateFiles > 0;
  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        e.stopPropagation();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={onDrop}
      className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl border transition-colors ${
        isDragging
          ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/20'
          : 'border-slate-200 dark:border-[#242B38] bg-white dark:bg-[#12161E]'
      }`}
    >
      <div className="flex items-center gap-2.5 min-w-0">
        <FolderOpen className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
        <div className="min-w-0">
          <div className="text-sm font-medium text-slate-900 dark:text-white truncate">
            Stai studiando: {externalName}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            Trascina altri file qui per aggiungerli allo studio
            {skippedCount > 0 ? ` · ${skippedCount} saltati` : ''}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {canUndo && (
          <button
            type="button"
            onClick={onUndo}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-[#2C3546] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1B2230] transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Annulla</span>
          </button>
        )}
        <button
          type="button"
          onClick={onDownloadCleanZip}
          disabled={isExportingZip}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-blue-200 dark:border-blue-800/70 bg-blue-50 dark:bg-blue-950/30 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-950/50 transition-colors disabled:opacity-60"
        >
          <Download className="w-3.5 h-3.5" />
          <span>ZIP pulito</span>
        </button>
        {onGoToGitHub && (
          <button
            type="button"
            onClick={() => onGoToGitHub(externalName, externalFiles, false)}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:opacity-90 transition-opacity"
          >
            <Github className="w-3.5 h-3.5" />
            <span>Carica su GitHub</span>
          </button>
        )}
        {hasCleanup && (
          <button
            type="button"
            onClick={onImportCleanOnly}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>Importa solo puliti</span>
          </button>
        )}
        <button
          type="button"
          onClick={onImportAll}
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
            hasCleanup
              ? 'border border-slate-200 dark:border-[#2C3546] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#1B2230]'
              : 'bg-emerald-600 hover:bg-emerald-500 text-white'
          }`}
        >
          <FolderOpen className="w-3.5 h-3.5" />
          <span>Apri tutto nell’editor</span>
        </button>
        <button
          type="button"
          onClick={onClearExternal}
          className="p-1.5 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 transition-colors"
          title="Svuota file esterni caricati"
          aria-label="Svuota file esterni caricati"
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
});

export const StudioKpiStrip = memo(function StudioKpiStrip({
  report,
  highOrMediumAuditCount,
}: {
  report: ProjectStudyReport;
  highOrMediumAuditCount: number;
}) {
  return (
    <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
      <div className="rounded-xl p-4 bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38]">
        <div className="text-xs text-slate-500 dark:text-slate-400">File utili</div>
        <div className="mt-1 text-xl font-semibold text-slate-900 dark:text-white tabular-nums">
          {report.stats.cleanFiles}{' '}
          <span className="text-sm font-normal text-slate-500">/ {report.stats.totalFiles}</span>
        </div>
        <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
          {report.stats.noiseFiles} file di rumore rilevati
        </div>
      </div>

      <div className="rounded-xl p-4 bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38]">
        <div className="text-xs text-slate-500 dark:text-slate-400">Token risparmiati</div>
        <div className="mt-1 text-xl font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
          -{report.stats.savedPercent}%
        </div>
        <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
          ~{report.stats.optimizedTokens.toLocaleString('it-IT')} vs{' '}
          {report.stats.rawTokens.toLocaleString('it-IT')}
        </div>
      </div>

      <div className="rounded-xl p-4 bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38]">
        <div className="text-xs text-slate-500 dark:text-slate-400">Immagini & Asset</div>
        <div className="mt-1 text-xl font-semibold text-slate-900 dark:text-white tabular-nums">
          {report.stats.imageFiles}
        </div>
        <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
          {report.images.filter((i) => i.isUnused).length} non riferite nel codice
        </div>
      </div>

      <div className="rounded-xl p-4 bg-white dark:bg-[#12161E] border border-slate-200 dark:border-[#242B38]">
        <div className="text-xs text-slate-500 dark:text-slate-400">Diagnosi salute</div>
        <div className="mt-1 text-xl font-semibold text-slate-900 dark:text-white tabular-nums">
          {highOrMediumAuditCount === 0 ? (
            <span className="text-emerald-600 dark:text-emerald-400">Pulito</span>
          ) : (
            `${highOrMediumAuditCount} avvisi`
          )}
        </div>
        <div className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
          {report.stats.totalLines.toLocaleString('it-IT')} righe scansionate
        </div>
      </div>
    </div>
  );
});

export const StudioUploadProgressModal = memo(function StudioUploadProgressModal({
  uploadProgress,
}: {
  uploadProgress: UploadProgress;
}) {
  const widthClass = (() => {
    if (uploadProgress.total <= 0 || uploadProgress.current <= 0) return 'w-[12%] animate-pulse';
    const pct = Math.round((uploadProgress.current / uploadProgress.total) * 100);
    if (pct >= 95) return 'w-full';
    if (pct >= 85) return 'w-[88%]';
    if (pct >= 75) return 'w-3/4';
    if (pct >= 60) return 'w-3/5';
    if (pct >= 45) return 'w-1/2';
    if (pct >= 30) return 'w-1/3';
    if (pct >= 15) return 'w-1/5';
    return 'w-[12%]';
  })();

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/65 p-4"
    >
      <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#131822] border border-slate-200 dark:border-[#2A3344] shadow-2xl p-5 space-y-3">
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
            <Loader2 className="w-5 h-5 animate-spin" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-slate-900 dark:text-white">
              {uploadProgress.stage === 'reading'
                ? 'Apertura file in corso...'
                : 'Analisi e caricamento in corso...'}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {uploadProgress.total > 0 && uploadProgress.current > 0
                ? `${uploadProgress.current} di ${uploadProgress.total} file elaborati`
                : 'Preparazione archivio...'}
            </p>
          </div>
        </div>
        <div className="h-2 w-full rounded-full bg-slate-200 dark:bg-[#202736] overflow-hidden">
          <div className={`h-full rounded-full bg-blue-600 transition-all duration-150 ${widthClass}`} />
        </div>
        {uploadProgress.currentFile && (
          <p className="text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate">
            {uploadProgress.currentFile}
          </p>
        )}
      </div>
    </div>
  );
});
