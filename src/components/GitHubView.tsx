import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useGitHubAuth } from '../hooks/useGitHubAuth';
import { GitHubConfig, GitHubRepoSummary, Project } from '../types';
import { GitHubAuthStep } from './GitHubAuthStep';
import { GitHubCf2Step } from './GitHubCf2Step';
import { GitHubPushStep } from './GitHubPushStep';
import {
  GitHubSuccessInfo,
  QUEUED_FILES_PREVIEW_LIMIT,
  buildQueuedFilesPreview,
  findFlaggedSecretFiles,
  formatVeidRome,
  makeDefaultGitHubConfig,
} from './githubViewHelpers';
import { executeGitHubPublish } from './githubViewPublish';

interface GitHubViewProps {
  project: Project;
  onUpdateGitHubConfig: (config: GitHubConfig) => void;
  onApplyProjectFiles?: (files: Array<{ path: string; content: string }>, label: string) => void;
}

export const GitHubView = memo(function GitHubView({
  project,
  onUpdateGitHubConfig,
  onApplyProjectFiles,
}: GitHubViewProps) {
  const safeGithub = makeDefaultGitHubConfig(project.github);
  const [config, setConfig] = useState<GitHubConfig>(safeGithub);
  const [pushing, setPushing] = useState(false);
  const [progressMsg, setProgressMsg] = useState('');
  const [uploadingLog, setUploadingLog] = useState<string[]>([]);
  const [showQueuedFiles, setShowQueuedFiles] = useState(false);
  const [showAllQueuedFiles, setShowAllQueuedFiles] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successInfo, setSuccessInfo] = useState<GitHubSuccessInfo | null>(null);

  const isMountedRef = useRef<boolean>(true);
  const configRef = useRef<GitHubConfig>(safeGithub);
  const configSyncTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const next = makeDefaultGitHubConfig(project.github);
    configRef.current = next;
    setConfig(next);
  }, [project.id, project.github]);

  const flushConfigSync = useCallback(() => {
    if (configSyncTimerRef.current !== null) {
      window.clearTimeout(configSyncTimerRef.current);
      configSyncTimerRef.current = null;
      onUpdateGitHubConfig(configRef.current);
    }
  }, [onUpdateGitHubConfig]);

  const updateCfg = useCallback(
    <K extends keyof GitHubConfig>(key: K, value: GitHubConfig[K], immediate = false) => {
      const next = { ...configRef.current, [key]: value };
      configRef.current = next;
      setConfig(next);
      if (configSyncTimerRef.current !== null) {
        window.clearTimeout(configSyncTimerRef.current);
        configSyncTimerRef.current = null;
      }
      if (immediate) {
        onUpdateGitHubConfig(next);
      } else {
        configSyncTimerRef.current = window.setTimeout(() => {
          configSyncTimerRef.current = null;
          onUpdateGitHubConfig(configRef.current);
        }, 280);
      }
    },
    [onUpdateGitHubConfig]
  );

  const auth = useGitHubAuth({
    configRef,
    isMountedRef,
    updateCfg,
    flushConfigSync,
    setError,
    onDisconnected: () => setSuccessInfo(null),
  });

  const queuedFilesPreview = useMemo(
    () => buildQueuedFilesPreview(project, config.includeVercelJson),
    [project, config.includeVercelJson]
  );

  const handlePublish = useCallback(async () => {
    if (!auth.user || auth.authMode === 'none') {
      setError('Accedi prima con GitHub.');
      return;
    }
    const repoName = config.repo.trim();
    if (!repoName) {
      setError('Scegli un nome per il repository.');
      return;
    }
    const flaggedFiles = findFlaggedSecretFiles(project);
    if (flaggedFiles.length > 0) {
      setError(
        `GitHub blocca il caricamento (422 Secret detected) perché nei file è presente un token o una chiave segreta scritta in chiaro: ${flaggedFiles
          .slice(0, 3)
          .join(', ')}. Rimuovila dal file (oppure premi "Carica questa app" in Studio Codice per ripartire dalla copia pulita) e riprova.`
      );
      return;
    }

    setPushing(true);
    setError(null);
    setSuccessInfo(null);
    setUploadingLog([]);
    try {
      const published = await executeGitHubPublish({
        authMode: auth.authMode,
        user: auth.user,
        project,
        config,
        repoName,
        repos: auth.repos,
        activeToken: auth.activeToken,
        queuedFilesPreview,
        isMounted: () => isMountedRef.current,
        onProgressMsg: setProgressMsg,
        onUploadingLog: setUploadingLog,
        onRepoCreated: (created) => auth.setRepos((prev) => [created, ...prev]),
      });
      setConfig(published.nextConfig);
      onUpdateGitHubConfig(published.nextConfig);
      setUploadingLog(published.uploadedLog);
      setSuccessInfo(published.successInfo);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Errore di pubblicazione.');
    } finally {
      setPushing(false);
      setProgressMsg('');
    }
  }, [
    auth.activeToken,
    auth.authMode,
    auth.repos,
    auth.setRepos,
    auth.user,
    config,
    onUpdateGitHubConfig,
    project,
    queuedFilesPreview,
  ]);

  const handlePublishClick = useCallback(() => {
    void handlePublish();
  }, [handlePublish]);

  const handleSelectRepo = useCallback(
    (r: GitHubRepoSummary) => {
      const next = {
        ...configRef.current,
        owner: r.owner.login,
        repo: r.name,
        branch: r.default_branch || 'main',
      };
      configRef.current = next;
      setConfig(next);
      onUpdateGitHubConfig(next);
    },
    [onUpdateGitHubConfig]
  );

  const matchedRepo = useMemo(() => {
    const trimmed = config.repo.trim().toLowerCase();
    return trimmed ? auth.repos.find((r) => r.name.toLowerCase() === trimmed) : undefined;
  }, [auth.repos, config.repo]);

  const formattedSuccessVeid = useMemo(
    () => (successInfo ? formatVeidRome(successInfo.veidTimestamp, successInfo.veidCode) : ''),
    [successInfo]
  );

  const visibleQueuedFiles = useMemo(
    () =>
      showAllQueuedFiles || queuedFilesPreview.items.length <= QUEUED_FILES_PREVIEW_LIMIT
        ? queuedFilesPreview.items
        : queuedFilesPreview.items.slice(0, QUEUED_FILES_PREVIEW_LIMIT),
    [queuedFilesPreview.items, showAllQueuedFiles]
  );

  return (
    <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 sm:px-8 pt-5 sm:pt-8 ps-safe-bottom bg-slate-50 dark:bg-[#0C0E12]">
      <div className="max-w-2xl mx-auto space-y-6">
        <div className="space-y-1.5">
          <h1 className="text-2xl font-semibold text-slate-900 dark:text-white tracking-tight">
            Pubblica su GitHub e Vercel
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Accedi con GitHub, crea la repository in un clic e collegala a Vercel per avere il tuo
            link online.
          </p>
        </div>

        <GitHubAuthStep
          user={auth.user}
          authMode={auth.authMode}
          oauthConfigured={auth.oauthConfigured}
          checkingStatus={auth.checkingStatus}
          connectingOAuth={auth.connectingOAuth}
          callbackUrl={`${window.location.origin}/auth/callback`}
          activeToken={auth.activeToken}
          rememberToken={auth.rememberToken}
          setRememberToken={auth.setRememberToken}
          browserSaveMsg={auth.browserSaveMsg}
          setBrowserSaveMsg={auth.setBrowserSaveMsg}
          showTokenFallback={auth.showTokenFallback}
          setShowTokenFallback={auth.setShowTokenFallback}
          tokenAccountLabel={auth.tokenAccountLabel}
          setTokenAccountLabel={auth.setTokenAccountLabel}
          tokenInput={auth.tokenInput}
          isConnectingClipboard={auth.isConnectingClipboard}
          showCf2Tool={auth.showCf2Tool}
          setShowCf2Tool={auth.setShowCf2Tool}
          cf2PlainInput={auth.cf2PlainInput}
          setCf2PlainInput={auth.setCf2PlainInput}
          cf2Key={auth.cf2Key}
          setCf2Key={auth.setCf2Key}
          cf2Output={auth.cf2Output}
          cf2CopiedMsg={auth.cf2CopiedMsg}
          cf2DecodedMsg={auth.cf2DecodedMsg}
          cf2Error={auth.cf2Error}
          onOAuthLogin={() => void auth.handleOAuthLogin()}
          onDisconnect={() => void auth.handleDisconnect()}
          onPasteAndConnect={() => void auth.handlePasteAndConnect()}
          onGenerateCf2={(src, copy) => void auth.handleGenerateCf2(src, copy)}
          onTokenInputChange={auth.handleTokenInputChange}
          onTryDecodeCf2Input={auth.tryDecodeCf2Input}
          onConnectWithToken={(t, r) => void auth.connectWithToken(t, r)}
        />

        <GitHubPushStep
          user={auth.user}
          config={config}
          repos={auth.repos}
          matchedRepo={matchedRepo}
          cf2Output={auth.cf2Output}
          queuedFilesPreview={queuedFilesPreview}
          visibleQueuedFiles={visibleQueuedFiles}
          showQueuedFiles={showQueuedFiles}
          setShowQueuedFiles={setShowQueuedFiles}
          showAllQueuedFiles={showAllQueuedFiles}
          setShowAllQueuedFiles={setShowAllQueuedFiles}
          pushing={pushing}
          progressMsg={progressMsg}
          uploadingLog={uploadingLog}
          error={error}
          successInfo={successInfo}
          formattedSuccessVeid={formattedSuccessVeid}
          onUpdateCfg={updateCfg}
          onSelectRepo={handleSelectRepo}
          onPublish={handlePublishClick}
        />

        <GitHubCf2Step
          projectFiles={project.files}
          cf2Output={auth.cf2Output}
          onApplyProjectFiles={onApplyProjectFiles}
        />
      </div>
    </div>
  );
});
