import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  FileText,
  GitBranch,
  Upload,
  X,
} from 'lucide-react';
import { memo, useCallback, useRef, useState } from 'react';
import { useDoubleTapAction } from '../hooks/useDoubleTapAction';
import { GitHubConfig, GitHubRepoSummary, GitHubUser } from '../types';
import { copyTextWithStatus } from './assistantTypes';
import {
  GitHubSuccessInfo,
  QUEUED_FILES_PREVIEW_LIMIT,
  QueuedFileItem,
  QueuedFilesPreview,
} from './githubViewHelpers';

const CF2_TARGET_CODE =
  'CF2~AB404644~04B8::47114|26230|x302|44130|87168|x361|22250|76055|68143|75243|52075|x131|46195|x482|25241|17207|46245|49101|x414|79033|96195|x296|66082|44045|x224|77130|51038|39046|x350|19112|x757|39237|x133|55117|x291|21089|x898|75054|32171|x581|86132|x534|57048|12049|x710|21060|43030|x136|82027|68163|11160|28033|12163|76216|92093|x593|25050';

interface GitHubPushStepProps {
  user: GitHubUser | null;
  config: GitHubConfig;
  repos: GitHubRepoSummary[];
  matchedRepo?: GitHubRepoSummary;
  cf2Output?: string;
  queuedFilesPreview: QueuedFilesPreview;
  visibleQueuedFiles: QueuedFileItem[];
  showQueuedFiles: boolean;
  setShowQueuedFiles: (fn: (v: boolean) => boolean) => void;
  showAllQueuedFiles: boolean;
  setShowAllQueuedFiles: (v: boolean) => void;
  pushing: boolean;
  progressMsg: string;
  uploadingLog: string[];
  error: string | null;
  successInfo: GitHubSuccessInfo | null;
  formattedSuccessVeid: string;
  onUpdateCfg: <K extends keyof GitHubConfig>(
    key: K,
    value: GitHubConfig[K],
    immediate?: boolean
  ) => void;
  onSelectRepo: (repo: GitHubRepoSummary) => void;
  onPublish: () => void;
}

export const GitHubPushStep = memo(function GitHubPushStep({
  user,
  config,
  repos,
  matchedRepo,
  cf2Output = '',
  queuedFilesPreview,
  visibleQueuedFiles,
  showQueuedFiles,
  setShowQueuedFiles,
  showAllQueuedFiles,
  setShowAllQueuedFiles,
  pushing,
  progressMsg,
  uploadingLog,
  error,
  successInfo,
  formattedSuccessVeid,
  onUpdateCfg,
  onSelectRepo,
  onPublish,
}: GitHubPushStepProps) {
  const [showCf2Modal, setShowCf2Modal] = useState(false);
  const [copyStatus, setCopyStatus] = useState<'idle' | 'ok' | 'manual'>('idle');
  const cf2TextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const isUpdatingExisting = Boolean(matchedRepo || config.lastPushedAt);
  const displayOwner = matchedRepo?.owner.login || config.owner || user?.login || '';
  const canPublish = Boolean(user) && !pushing;
  const modalCf2Code = cf2Output.trim() || CF2_TARGET_CODE;

  const handleOpenCf2Modal = useCallback(() => {
    setCopyStatus('idle');
    setShowCf2Modal(true);
  }, []);

  const handleCloseCf2Modal = useCallback(() => {
    setShowCf2Modal(false);
  }, []);

  const handleCopyCf2 = useCallback(async () => {
    const status = await copyTextWithStatus(modalCf2Code);
    setCopyStatus(status);
    if (status === 'manual' && cf2TextareaRef.current) {
      cf2TextareaRef.current.focus();
      cf2TextareaRef.current.select();
    }
  }, [modalCf2Code]);

  const publishTapHandlers = useDoubleTapAction({
    onSingleTap: onPublish,
    onDoubleTap: handleOpenCf2Modal,
    singleTapEnabled: canPublish,
  });

  return (
    <div className="p-6 rounded-2xl bg-white dark:bg-[#13161C] border border-slate-200 dark:border-[#242A36] space-y-5">
      <div
        className={`space-y-5 transition-opacity ${
          user ? 'opacity-100' : 'opacity-55 pointer-events-none'
        }`}
      >
        <div className="flex items-center gap-2.5">
          <GitBranch className="w-5 h-5 text-blue-500" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
            2. Crea la repository e pubblica
          </h2>
        </div>

        <div className="space-y-4">
        <div className="space-y-1.5">
          <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
            Nome repository su GitHub (se non esiste la crea da solo)
          </label>
          <input
            type="text"
            value={config.repo}
            onChange={(e) =>
              onUpdateCfg(
                'repo',
                e.target.value.replace(/\s+/g, '-').replace(/[^a-zA-Z0-9._-]/g, '')
              )
            }
            placeholder="mia-nuova-app"
            className="w-full px-3.5 py-2.5 rounded-xl text-sm font-mono bg-slate-50 dark:bg-[#181C24] border border-slate-200 dark:border-[#2A3140] text-slate-900 dark:text-white focus:outline-none focus:border-blue-500"
          />
        </div>

        {repos.length > 0 && (
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              Scegli una repository esistente:
            </span>
            {repos.slice(0, 10).map((r) => {
              const isSelected = config.repo.trim().toLowerCase() === r.name.toLowerCase();
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => onSelectRepo(r)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-mono border transition-colors ${
                    isSelected
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-slate-100 dark:bg-[#1B212C] hover:bg-slate-200 dark:hover:bg-[#252C3B] text-slate-700 dark:text-slate-200 border-transparent'
                  }`}
                >
                  {r.name}
                </button>
              );
            })}
          </div>
        )}

        <div className="flex flex-wrap gap-5 text-xs text-slate-600 dark:text-slate-300">
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={config.isPrivate}
              onChange={(e) => onUpdateCfg('isPrivate', e.target.checked, true)}
              className="accent-blue-600 rounded"
            />
            <span>Repository privato</span>
          </label>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={config.includeVercelJson}
              onChange={(e) => onUpdateCfg('includeVercelJson', e.target.checked, true)}
              className="accent-blue-600 rounded"
            />
            <span>Pronto per Vercel e PWA</span>
          </label>
        </div>
      </div>

      {/* Preview of exact files queued for GitHub upload (with VEid and modified highlights) */}
      <div className="rounded-xl bg-slate-50 dark:bg-[#181C24] border border-slate-200 dark:border-[#2A3140] overflow-hidden">
        <button
          type="button"
          onClick={() => setShowQueuedFiles((v) => !v)}
          className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100/70 dark:hover:bg-[#1F2530] transition-colors"
        >
          <span className="flex items-center gap-2 min-w-0">
            <FileText className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
            <span className="truncate">
              File che verranno caricati ({queuedFilesPreview.items.length})
            </span>
            {queuedFilesPreview.modifiedCount > 0 && (
              <span className="shrink-0 px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 text-[10px] font-semibold">
                {queuedFilesPreview.modifiedCount} modificati
              </span>
            )}
          </span>
          {showQueuedFiles ? (
            <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
          )}
        </button>

        {showQueuedFiles && (
          <div className="border-t border-slate-200 dark:border-[#2A3140] px-3 py-2 max-h-48 overflow-y-auto space-y-1">
            {queuedFilesPreview.latestLabel && queuedFilesPreview.modifiedCount > 0 && (
              <p className="text-[10px] text-slate-500 dark:text-slate-400 pb-1">
                Ultima modifica: {queuedFilesPreview.latestLabel}
              </p>
            )}
            {visibleQueuedFiles.map((item) => (
              <div
                key={item.path}
                className="flex items-center justify-between gap-2 text-[11px] font-mono py-0.5"
              >
                <span className="truncate text-slate-700 dark:text-slate-200">{item.path}</span>
                {item.tag === 'veid' && (
                  <span className="shrink-0 px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/40 text-emerald-800 dark:text-emerald-300 font-sans text-[10px] font-semibold">
                    aggiornato ora
                  </span>
                )}
                {item.tag === 'modified' && (
                  <span className="shrink-0 px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 font-sans text-[10px] font-semibold">
                    modificato
                  </span>
                )}
                {item.tag === 'auto' && (
                  <span className="shrink-0 px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-900/40 text-blue-800 dark:text-blue-300 font-sans text-[10px] font-semibold">
                    auto
                  </span>
                )}
              </div>
            ))}
            {!showAllQueuedFiles &&
              queuedFilesPreview.items.length > QUEUED_FILES_PREVIEW_LIMIT && (
                <button
                  type="button"
                  onClick={() => setShowAllQueuedFiles(true)}
                  className="w-full py-1.5 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline"
                >
                  Mostra altri {queuedFilesPreview.items.length - QUEUED_FILES_PREVIEW_LIMIT} file
                </button>
              )}
          </div>
        )}
      </div>

      {error && <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>}
      {progressMsg && (
        <p className="text-xs text-blue-600 dark:text-blue-400 break-words">{progressMsg}</p>
      )}

      {pushing && uploadingLog.length > 0 && (
        <div className="rounded-xl bg-blue-50/70 dark:bg-blue-950/20 border border-blue-200 dark:border-blue-900/50 p-3 space-y-1.5">
          <p className="text-[11px] font-semibold text-blue-800 dark:text-blue-300">
            File caricati finora ({uploadingLog.length}/{queuedFilesPreview.items.length})
          </p>
          <div className="max-h-36 overflow-y-auto space-y-0.5">
            {uploadingLog.map((filePath) => (
              <div
                key={filePath}
                className="flex items-center gap-1.5 text-[11px] font-mono text-blue-900 dark:text-blue-200"
              >
                <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                <span className="truncate">{filePath}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {isUpdatingExisting && config.repo.trim() && (
        <div className="p-3 rounded-xl bg-blue-50 dark:bg-blue-950/25 border border-blue-200 dark:border-blue-800/50 text-xs text-blue-800 dark:text-blue-300 flex items-center justify-between gap-2 flex-wrap">
          <span>
            Aggiornerà sempre la stessa repository{' '}
            <strong className="font-mono">
              {displayOwner ? `${displayOwner}/` : ''}
              {config.repo.trim()}
            </strong>{' '}
            mantenendo lo stesso link.
          </span>
          {matchedRepo && (
            <a
              href={matchedRepo.html_url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 underline font-medium"
            >
              <span>Apri</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          )}
        </div>
      )}

      </div>

      {/* Wrapper outside pointer-events-none so double-tap works even when disabled (!user || pushing) */}
      <div
        className={`select-none touch-manipulation rounded-xl ${
          canPublish ? 'cursor-pointer' : 'cursor-default'
        }`}
        {...publishTapHandlers}
      >
        <button
          type="button"
          onClick={(e) => {
            if (e.detail === 0 && canPublish) {
              onPublish();
            }
          }}
          disabled={!canPublish}
          aria-disabled={!canPublish}
          className="pointer-events-none w-full flex items-center justify-center gap-2 py-3 px-4 rounded-xl text-sm font-semibold bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white transition-colors"
        >
          <Upload className="w-4 h-4" />
          <span>
            {pushing
              ? 'Caricamento in corso...'
              : isUpdatingExisting
                ? 'Aggiorna stessa repository su GitHub'
                : 'Crea / Carica su GitHub'}
          </span>
        </button>
      </div>

      {successInfo && (
        <div className="p-4 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <p className="text-xs font-semibold text-emerald-800 dark:text-emerald-300 flex items-center gap-2">
              <Check className="w-4 h-4 shrink-0" />
              <span>
                Caricati {successInfo.uploadedFiles.length} file su GitHub (incluso{' '}
                <span className="font-mono">VEid</span>)!
              </span>
            </p>
            <span className="text-[10px] font-mono font-semibold tabular-nums px-2 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-200">
              {formattedSuccessVeid}
            </span>
          </div>

          <div className="rounded-lg bg-white/80 dark:bg-[#111722] border border-emerald-200/80 dark:border-emerald-800/40 p-2.5 max-h-44 overflow-y-auto space-y-1">
            {successInfo.uploadedFiles.map((filePath) => (
              <div
                key={filePath}
                className="flex items-center justify-between gap-2 text-[11px] font-mono text-slate-800 dark:text-slate-200"
              >
                <span className="flex items-center gap-1.5 min-w-0">
                  <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span className="truncate">{filePath}</span>
                </span>
                {filePath === 'VEid' && (
                  <span className="shrink-0 font-sans text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                    confermato ora
                  </span>
                )}
              </div>
            ))}
          </div>

          <div className="flex flex-wrap gap-2.5">
            <a
              href={successInfo.vercelImportUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex-1 min-w-[180px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-slate-900 text-white hover:bg-slate-800"
            >
              <span>Crea link su Vercel</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
            <a
              href={successInfo.repoUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-medium bg-white dark:bg-[#18202B] border border-emerald-200 dark:border-emerald-800/60 text-slate-800 dark:text-slate-100"
            >
              <span>Apri GitHub</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      )}

      {showCf2Modal && (
        <div
          className="fixed inset-0 z-[70] bg-black/75 flex items-center justify-center p-4"
          onClick={handleCloseCf2Modal}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-[#13161C] text-white border border-[#2A3140] p-4 space-y-3 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Codice CF2~</h3>
              <button
                type="button"
                onClick={handleCloseCf2Modal}
                className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-[#1B212C]"
                aria-label="Chiudi"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-400">
              Premi Copia oppure tieni premuto sul testo per copiarlo a mano.
            </p>
            <textarea
              ref={cf2TextareaRef}
              readOnly
              rows={5}
              value={modalCf2Code}
              onFocus={(e) => e.currentTarget.select()}
              className="w-full rounded-xl bg-[#0C0E12] border border-[#2A3140] p-3 text-xs font-mono text-slate-100 break-all select-text focus:outline-none focus:border-blue-500"
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopyCf2()}
                className="flex-1 inline-flex items-center justify-center gap-1.5 py-2.5 px-3 rounded-xl text-xs font-semibold bg-blue-600 hover:bg-blue-500 text-white"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>
                  {copyStatus === 'ok'
                    ? 'Copiato!'
                    : copyStatus === 'manual'
                      ? 'Selezionato: copia a mano'
                      : 'Copia'}
                </span>
              </button>
              <button
                type="button"
                onClick={handleCloseCf2Modal}
                className="py-2.5 px-4 rounded-xl text-xs font-semibold bg-[#1B212C] hover:bg-[#252C3B] text-slate-200 border border-[#2C3444]"
              >
                Chiudi
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});
