import {
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Copy,
  ExternalLink,
  FileText,
  GitBranch,
  Github,
  KeyRound,
  Lock,
  LogOut,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import { GitHubConfig, GitHubRepoSummary, GitHubUser, Project } from '../types';
import { DEFAULT_CF2_SEED, decodeCf2, encodeCf2 } from '../utils/cf2Decoder';
import { buildCf2ProjectIntegration } from '../utils/cf2Template';
import {
  clearGitHubToken,
  createGitHubRepo,
  formatVeidDigits,
  getGitHubRepo,
  listUserRepos,
  loadGitHubToken,
  loadTokenFromBrowserVault,
  pushFilesToGitHub,
  saveGitHubToken,
  verifyGitHubToken,
} from '../utils/githubSync';

interface GitHubViewProps {
  project: Project;
  onUpdateGitHubConfig: (config: GitHubConfig) => void;
  onApplyProjectFiles?: (files: Array<{ path: string; content: string }>, label: string) => void;
}

// Session-level cache so returning to the "Pubblica" tab is instantaneous (0ms network wait)
let cachedGitHubSession: {
  authMode: 'oauth' | 'token';
  user: GitHubUser;
  repos: GitHubRepoSummary[];
  activeToken: string;
  oauthConfigured: boolean;
  cachedAt: number;
} | null = null;
const SESSION_CACHE_TTL_MS = 5 * 60 * 1000;
const QUEUED_FILES_PREVIEW_LIMIT = 60;

function formatVeidRome(isoTs: string, rawCode: string): string {
  const d = new Date(isoTs);
  if (!Number.isNaN(d.getTime())) {
    try {
      const parts = new Intl.DateTimeFormat('it-IT', {
        timeZone: 'Europe/Rome',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      }).formatToParts(d);
      const get = (t: string) => parts.find((p) => p.type === t)?.value || '00';
      const hh = get('hour') === '24' ? '00' : get('hour');
      return `veid ${get('day')}/${get('month')}/${get('year')} · ${hh}:${get('minute')}:${get('second')}`;
    } catch {
      // fallback below
    }
  }
  const m = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?$/.exec(rawCode);
  if (m) {
    const [, yyyy, mm, dd, hh, min, ss] = m;
    return `veid ${dd}/${mm}/${yyyy} · ${hh}:${min}${ss ? `:${ss}` : ''}`;
  }
  return `veid ${rawCode}`;
}

export const GitHubView = memo(function GitHubView({
  project,
  onUpdateGitHubConfig,
  onApplyProjectFiles,
}: GitHubViewProps) {
  const freshCache =
    cachedGitHubSession && Date.now() - cachedGitHubSession.cachedAt < SESSION_CACHE_TTL_MS
      ? cachedGitHubSession
      : null;

  const [authMode, setAuthMode] = useState<'none' | 'oauth' | 'token'>(
    freshCache ? freshCache.authMode : 'none'
  );
  const [oauthConfigured, setOauthConfigured] = useState<boolean>(
    freshCache ? freshCache.oauthConfigured : false
  );
  const [checkingStatus, setCheckingStatus] = useState<boolean>(!freshCache);
  const [connectingOAuth, setConnectingOAuth] = useState<boolean>(false);

  const safeGithub: GitHubConfig = project.github || {
    owner: '',
    repo: '',
    branch: 'main',
    isPrivate: false,
    commitMessage: 'Pubblicazione da PatchStudio',
    includeVercelJson: true,
  };

  const [user, setUser] = useState<GitHubUser | null>(freshCache ? freshCache.user : null);
  const [repos, setRepos] = useState<GitHubRepoSummary[]>(freshCache ? freshCache.repos : []);
  const [config, setConfig] = useState<GitHubConfig>(safeGithub);

  // Offline/standalone token fallback
  const DEFAULT_TOKEN_EXAMPLE = '123';
  const [showTokenFallback, setShowTokenFallback] = useState(!freshCache);
  const [tokenAccountLabel, setTokenAccountLabel] = useState(
    freshCache?.user.login || 'PatchStudio GitHub'
  );
  const [tokenInput, setTokenInput] = useState(
    freshCache?.activeToken || DEFAULT_TOKEN_EXAMPLE
  );
  const [activeToken, setActiveToken] = useState(freshCache ? freshCache.activeToken : '');
  const [rememberToken, setRememberToken] = useState(true);
  const [browserSaveMsg, setBrowserSaveMsg] = useState<string | null>(null);
  const [cf2DecodedMsg, setCf2DecodedMsg] = useState<string | null>(null);
  const [cf2Key, setCf2Key] = useState('');
  const [cf2Error, setCf2Error] = useState<string | null>(null);
  const [showCf2Tool, setShowCf2Tool] = useState(false);
  const [cf2PlainInput, setCf2PlainInput] = useState('');
  const [cf2Output, setCf2Output] = useState('');
  const [cf2CopiedMsg, setCf2CopiedMsg] = useState<string | null>(null);
  const [isConnectingClipboard, setIsConnectingClipboard] = useState(false);
  const [injectCf2Input, setInjectCf2Input] = useState('');
  const [injectCf2Seed, setInjectCf2Seed] = useState('');
  const [injectCf2Msg, setInjectCf2Msg] = useState<string | null>(null);
  const [injectCf2Error, setInjectCf2Error] = useState<string | null>(null);

  const [pushing, setPushing] = useState(false);
  const [progressMsg, setProgressMsg] = useState('');
  const [uploadingLog, setUploadingLog] = useState<string[]>([]);
  const [showQueuedFiles, setShowQueuedFiles] = useState(false);
  const [showAllQueuedFiles, setShowAllQueuedFiles] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successInfo, setSuccessInfo] = useState<{
    commitUrl: string;
    repoUrl: string;
    vercelImportUrl: string;
    uploadedFiles: string[];
    veidTimestamp: string;
    veidCode: string;
  } | null>(null);

  const queuedFilesPreview = useMemo(() => {
    const latestHistory =
      project.history && project.history.length > 0
        ? project.history.reduce((latest, entry) =>
            entry.timestamp > latest.timestamp ? entry : latest
          )
        : null;
    const modifiedSet = new Set(latestHistory?.filesChanged || []);

    const items: Array<{ path: string; tag: 'veid' | 'modified' | 'auto' | null }> = [];
    const seen = new Set<string>();

    for (const f of project.files) {
      if (f.path === 'VEid' || seen.has(f.path)) continue;
      seen.add(f.path);
      items.push({
        path: f.path,
        tag: modifiedSet.has(f.path) ? 'modified' : null,
      });
    }

    const hasRootIndex = seen.has('index.html') || Array.from(seen).some((p) => p.toLowerCase() === 'index.html');
    if (!hasRootIndex) {
      const candidateHtml =
        project.files.find((f) => !f.isBinary && !f.path.includes('/') && /\.html?$/i.test(f.path)) ||
        project.files.find((f) => !f.isBinary && /(^|\/)index\.html?$/i.test(f.path)) ||
        project.files.find((f) => !f.isBinary && /\.html?$/i.test(f.path));
      if (candidateHtml) {
        seen.add('index.html');
        items.push({ path: 'index.html', tag: 'auto' });
      }
    }

    if (config.includeVercelJson && !seen.has('vercel.json')) {
      seen.add('vercel.json');
      items.push({ path: 'vercel.json', tag: 'auto' });
    }

    items.push({ path: 'VEid', tag: 'veid' });

    const rank = (tag: 'veid' | 'modified' | 'auto' | null) =>
      tag === 'veid' ? 0 : tag === 'modified' ? 1 : tag === 'auto' ? 2 : 3;

    return {
      items: items.sort((a, b) => rank(a.tag) - rank(b.tag)),
      modifiedCount: items.filter((i) => i.tag === 'modified').length,
      latestLabel: latestHistory?.label || null,
    };
  }, [project.files, project.history, config.includeVercelJson]);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const isMountedRef = useRef<boolean>(true);
  const statusAbortRef = useRef<AbortController | null>(null);
  const configRef = useRef<GitHubConfig>(safeGithub);

  const stopPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  useEffect(() => {
    const next = project.github || {
      owner: '',
      repo: '',
      branch: 'main',
      isPrivate: false,
      commitMessage: 'Pubblicazione da PatchStudio',
      includeVercelJson: true,
    };
    configRef.current = next;
    setConfig(next);
  }, [project.id, project.github]);

  const configSyncTimerRef = useRef<number | null>(null);

  const flushConfigSync = () => {
    if (configSyncTimerRef.current !== null) {
      window.clearTimeout(configSyncTimerRef.current);
      configSyncTimerRef.current = null;
      onUpdateGitHubConfig(configRef.current);
    }
  };

  const updateCfg = <K extends keyof GitHubConfig>(
    key: K,
    value: GitHubConfig[K],
    immediate = false
  ) => {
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
      // Debounce propagating edits to App so typing never re-renders the whole workspace
      configSyncTimerRef.current = window.setTimeout(() => {
        configSyncTimerRef.current = null;
        onUpdateGitHubConfig(configRef.current);
      }, 280);
    }
  };

  const fetchOAuthStatus = async () => {
    if (!isMountedRef.current) return;
    setCheckingStatus(true);

    // 1. Auto-connect immediately if the user saved their GitHub token in this browser
    const stored = loadGitHubToken();
    if (stored.token) {
      setTokenInput(stored.token);
      setRememberToken(stored.remembered);
      const ok = await connectWithToken(stored.token, stored.remembered, true);
      if (!isMountedRef.current) return;
      if (ok) {
        setCheckingStatus(false);
        return;
      }
    } else {
      // 1b. Silent vault lookup (disabled for mobile safety)
      const vaultToken = await loadTokenFromBrowserVault();
      if (!isMountedRef.current) return;
      if (vaultToken) {
        setTokenInput(vaultToken);
        setRememberToken(true);
        const ok = await connectWithToken(vaultToken, true, true);
        if (!isMountedRef.current) return;
        if (ok) {
          setCheckingStatus(false);
          return;
        }
      }
    }

    // 2. Otherwise check server OAuth popup availability (safe on static Vercel hosts)
    statusAbortRef.current?.abort();
    const controller = new AbortController();
    statusAbortRef.current = controller;
    const timeout = window.setTimeout(() => controller.abort(), 3500);
    try {
      const res = await fetch('/api/auth/status', {
        credentials: 'include',
        signal: controller.signal,
      });
      if (!isMountedRef.current) return;
      const contentType = res.headers.get('content-type') || '';
      if (res.ok && contentType.includes('application/json')) {
        const data = (await res.json()) as {
          connected: boolean;
          oauthConfigured: boolean;
          user: GitHubUser | null;
        };
        if (!isMountedRef.current) return;
        setOauthConfigured(Boolean(data.oauthConfigured));
        if (!data.oauthConfigured) {
          setShowTokenFallback(true);
        }
        if (data.connected && data.user) {
          setUser(data.user);
          setAuthMode('oauth');
          if (!configRef.current.owner) {
            updateCfg('owner', data.user.login);
          }
          const reposRes = await fetch('/api/github/repos', {
            credentials: 'include',
            signal: controller.signal,
          });
          if (isMountedRef.current && reposRes.ok) {
            const reposType = reposRes.headers.get('content-type') || '';
            if (reposType.includes('application/json')) {
              const reposData = (await reposRes.json()) as { repos: GitHubRepoSummary[] };
              if (isMountedRef.current) {
                const nextRepos = Array.isArray(reposData.repos) ? reposData.repos : [];
                setRepos(nextRepos);
                cachedGitHubSession = {
                  authMode: 'oauth',
                  user: data.user,
                  repos: nextRepos,
                  activeToken: '',
                  oauthConfigured: Boolean(data.oauthConfigured),
                  cachedAt: Date.now(),
                };
              }
            }
          }
          if (isMountedRef.current) setCheckingStatus(false);
          return;
        }
      } else {
        setOauthConfigured(false);
        setShowTokenFallback(true);
      }
    } catch {
      if (isMountedRef.current) {
        setOauthConfigured(false);
        setShowTokenFallback(true);
      }
    } finally {
      window.clearTimeout(timeout);
      if (statusAbortRef.current === controller) {
        statusAbortRef.current = null;
      }
    }

    if (isMountedRef.current) setCheckingStatus(false);
  };

  useEffect(() => {
    isMountedRef.current = true;
    const hasFresh =
      cachedGitHubSession && Date.now() - cachedGitHubSession.cachedAt < SESSION_CACHE_TTL_MS;
    if (!hasFresh) {
      void fetchOAuthStatus();
    } else if (!configRef.current.owner && cachedGitHubSession?.user.login) {
      updateCfg('owner', cachedGitHubSession.user.login, true);
    }

    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (popupRef.current && event.source !== popupRef.current) return;
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        setConnectingOAuth(false);
        setError(null);
        cachedGitHubSession = null;
        void fetchOAuthStatus();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setConnectingOAuth(false);
        setError(event.data.error || 'Accesso GitHub non riuscito.');
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      isMountedRef.current = false;
      flushConfigSync();
      statusAbortRef.current?.abort();
      statusAbortRef.current = null;
      window.removeEventListener('message', handleMessage);
      stopPolling();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleOAuthLogin = async () => {
    setError(null);
    setConnectingOAuth(true);
    try {
      const response = await fetch('/api/auth/url', { credentials: 'include' });
      const data = (await response.json()) as { url?: string; error?: string };
      if (!response.ok || !data.url) {
        throw new Error(data.error || 'Login rapido non ancora configurato.');
      }

      const popup = window.open(data.url, 'github_oauth_popup', 'width=600,height=720');
      if (!popup) {
        setConnectingOAuth(false);
        setError('Consenti i popup per questo sito per accedere a GitHub.');
        return;
      }

      popupRef.current = popup;
      stopPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setConnectingOAuth(false);
        await fetchOAuthStatus();
      }, 500);
    } catch (err) {
      setConnectingOAuth(false);
      setError(err instanceof Error ? err.message : 'Errore connessione GitHub.');
    }
  };

  const tryDecodeCf2Input = (raw: string, keyOverride?: string) => {
    const trimmed = raw.trim();
    const usedKey = (keyOverride ?? cf2Key).trim() || DEFAULT_CF2_SEED;
    if (trimmed.startsWith('CF2~') && trimmed.includes('::')) {
      const decoded = decodeCf2(trimmed, usedKey);
      if (decoded.ok) {
        setTokenInput(decoded.value);
        setError(null);
        setCf2Error(null);
        setCf2DecodedMsg('Stringa decodificata subito in memoria: premi "Collega e salva".');
        return true;
      }
      setCf2DecodedMsg(null);
      setCf2Error(decoded.reason || 'Stringa CF2~ non valida.');
      return false;
    }
    setCf2DecodedMsg(null);
    setCf2Error(null);
    return false;
  };

  const handlePasteAndConnect = async () => {
    setError(null);
    setCf2Error(null);
    setCf2CopiedMsg(null);
    setIsConnectingClipboard(true);
    try {
      if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
        setShowTokenFallback(true);
        setError('Incolla il token o la stringa CF2~ nel campo qui sotto.');
        return;
      }
      const clipText = (await navigator.clipboard.readText()).trim();
      if (!clipText) {
        setShowTokenFallback(true);
        setError('Appunti vuoti: copia prima il token o la stringa CF2~.');
        return;
      }
      setShowTokenFallback(true);
      setTokenInput(clipText);
      await connectWithToken(clipText, rememberToken);
    } catch {
      setShowTokenFallback(true);
      setError('Accesso agli appunti negato dal browser: incolla nel campo qui sotto.');
    } finally {
      if (isMountedRef.current) setIsConnectingClipboard(false);
    }
  };

  const handleGenerateCf2 = async (sourceText: string, copyNow = true) => {
    const usedKey = cf2Key.trim() || DEFAULT_CF2_SEED;
    const encoded = encodeCf2(sourceText, usedKey);
    if (!encoded.ok) {
      setCf2Error(encoded.reason || 'Impossibile cifrare in CF2~.');
      setCf2CopiedMsg(null);
      return;
    }
    setCf2Error(null);
    setCf2Output(encoded.value);
    if (copyNow) {
      try {
        await navigator.clipboard.writeText(encoded.value);
        setCf2CopiedMsg('Stringa CF2~ copiata negli appunti!');
        window.setTimeout(() => {
          if (isMountedRef.current) setCf2CopiedMsg(null);
        }, 2600);
      } catch {
        setCf2CopiedMsg('Stringa CF2~ pronta qui sotto: seleziona e copia.');
      }
    }
  };

  const handleTokenInputChange = (raw: string) => {
    const trimmed = raw.trim();
    if (trimmed.startsWith('CF2~') && trimmed.includes('::')) {
      if (tryDecodeCf2Input(trimmed)) return;
      setTokenInput(raw);
      return;
    }
    setCf2DecodedMsg(null);
    setCf2Error(null);
    setTokenInput(raw);
  };

  async function connectWithToken(
    token: string,
    remember: boolean,
    silentOnNetworkError = false
  ): Promise<boolean> {
    let cleaned = token.trim();
    if (!cleaned || cleaned === DEFAULT_TOKEN_EXAMPLE) {
      setError('Sostituisci l\'esempio "123" con il tuo token GitHub o una stringa CF2~.');
      return false;
    }
    if (cleaned.startsWith('CF2~')) {
      const usedKey = cf2Key.trim() || DEFAULT_CF2_SEED;
      const decoded = decodeCf2(cleaned, usedKey);
      if (!decoded.ok) {
        const msg = `Stringa CF2~ non valida: ${decoded.reason || 'formato errato'}.`;
        setCf2Error(decoded.reason || 'formato errato');
        setError(msg);
        return false;
      }
      cleaned = decoded.value.trim();
      setTokenInput(cleaned);
    }
    setError(null);
    setCf2DecodedMsg(null);
    setCf2Error(null);
    try {
      const ghUser = await verifyGitHubToken(cleaned);
      const userRepos = await listUserRepos(cleaned);
      saveGitHubToken(cleaned, remember);
      if (!isMountedRef.current) return true;
      if (remember && !silentOnNetworkError) {
        setBrowserSaveMsg('Token memorizzato in questo browser per questo link.');
      } else {
        setBrowserSaveMsg(null);
      }
      const nextRepos = Array.isArray(userRepos) ? userRepos : [];
      cachedGitHubSession = {
        authMode: 'token',
        user: ghUser,
        repos: nextRepos,
        activeToken: cleaned,
        oauthConfigured,
        cachedAt: Date.now(),
      };
      setRememberToken(remember);
      setActiveToken(cleaned);
      setTokenAccountLabel(ghUser.login || 'PatchStudio GitHub');
      setUser(ghUser);
      setRepos(nextRepos);
      setAuthMode('token');
      if (!configRef.current.owner) {
        updateCfg('owner', ghUser.login, true);
      }
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Token GitHub non valido.';
      // Keep saved token intact on temporary network hiccups
      if (silentOnNetworkError && !/\(401\)|Bad credentials/i.test(msg)) {
        setError('Connessione temporaneamente non riuscita. Il tuo token resta salvato nel browser.');
      } else {
        setError(msg);
      }
      return false;
    }
  }

  const handleDisconnect = async () => {
    if (authMode === 'oauth') {
      try {
        await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
      } catch {
        // ignore
      }
    }
    cachedGitHubSession = null;
    clearGitHubToken();
    setActiveToken('');
    setTokenInput('');
    setBrowserSaveMsg(null);
    setCf2DecodedMsg(null);
    setCf2Error(null);
    setCf2Key('');
    setUser(null);
    setRepos([]);
    setAuthMode('none');
    setSuccessInfo(null);
  };

  const handlePublish = async () => {
    if (!user) {
      setError('Accedi prima con GitHub.');
      return;
    }
    const repoName = config.repo.trim();
    if (!repoName) {
      setError('Scegli un nome per il repository.');
      return;
    }

    // Fast substring pre-check before regex avoids heavy backtracking on large files
    const secretRe =
      /(?:ghp_[a-zA-Z0-9]{20,}|github_pat_[a-zA-Z0-9_]{20,}|sk-[a-zA-Z0-9]{20,}|AKIA[0-9A-Z]{16})/;
    const flaggedFiles = project.files
      .filter((f) => {
        if (f.isBinary) return false;
        const c = f.content;
        if (
          !c.includes('ghp_') &&
          !c.includes('github_pat_') &&
          !c.includes('sk-') &&
          !c.includes('AKIA')
        ) {
          return false;
        }
        return secretRe.test(c);
      })
      .map((f) => f.path);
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
      if (authMode === 'oauth') {
        setProgressMsg(`Caricamento ${queuedFilesPreview.items.length} file su GitHub (incluso VEid)...`);
        const res = await fetch('/api/github/push', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            owner: config.owner || user.login,
            repo: repoName,
            branch: config.branch || 'main',
            description: project.description,
            isPrivate: config.isPrivate,
            commitMessage: config.commitMessage || 'Pubblicazione da PatchStudio',
            includeVercelJson: config.includeVercelJson,
            createIfMissing: true,
            files: project.files.map((f) => ({
              path: f.path,
              content: f.content,
              isBinary: Boolean(f.isBinary),
            })),
          }),
        });
        const data = (await res.json()) as {
          owner?: string;
          repo?: string;
          branch?: string;
          commitSha?: string;
          commitUrl?: string;
          repoUrl?: string;
          vercelImportUrl?: string;
          uploadedFiles?: string[];
          veidTimestamp?: string;
          veidCode?: string;
          error?: string;
        };
        if (!res.ok || !data.commitUrl || !data.repoUrl || !data.vercelImportUrl) {
          throw new Error(data.error || 'Errore durante la pubblicazione su GitHub.');
        }

        const confirmedFiles =
          Array.isArray(data.uploadedFiles) && data.uploadedFiles.length > 0
            ? data.uploadedFiles
            : queuedFilesPreview.items.map((item) => item.path);
        const confirmedVeidTs = data.veidTimestamp || new Date().toISOString();
        const confirmedVeidCode = data.veidCode || formatVeidDigits(new Date(confirmedVeidTs));

        const nextCfg: GitHubConfig = {
          ...config,
          owner: data.owner || user.login,
          repo: data.repo || repoName,
          branch: data.branch || 'main',
          lastCommitSha: data.commitSha,
          lastCommitUrl: data.commitUrl,
          lastPushedAt: Date.now(),
        };
        setConfig(nextCfg);
        onUpdateGitHubConfig(nextCfg);
        setUploadingLog(confirmedFiles);
        setSuccessInfo({
          commitUrl: data.commitUrl,
          repoUrl: data.repoUrl,
          vercelImportUrl: data.vercelImportUrl,
          uploadedFiles: confirmedFiles,
          veidTimestamp: confirmedVeidTs,
          veidCode: confirmedVeidCode,
        });
      } else {
        let targetOwner = config.owner.trim() || user.login;
        let targetRepo = repoName;
        let targetBranch = config.branch.trim() || 'main';
        const existingLocal = repos.find((r) => r.name.toLowerCase() === repoName.toLowerCase());
        const existingRepo =
          existingLocal || (await getGitHubRepo(activeToken, targetOwner, repoName));

        if (existingRepo) {
          targetOwner = existingRepo.owner.login;
          targetRepo = existingRepo.name;
          targetBranch = existingRepo.default_branch || targetBranch;
        } else {
          setProgressMsg('Creo il nuovo repository su GitHub...');
          const created = await createGitHubRepo(
            activeToken,
            repoName,
            project.description,
            config.isPrivate
          );
          targetOwner = created.owner.login;
          targetRepo = created.name;
          targetBranch = created.default_branch || 'main';
          setRepos((prev) => [created, ...prev]);
        }

        // Throttle progress/log updates so uploading dozens of files never floods React re-renders
        const uploadedSet = new Set<string>();
        let lastFlushTs = 0;
        let pendingProgressMsg = '';
        let progressFlushTimer: number | null = null;
        const flushUploadUi = () => {
          if (progressFlushTimer !== null) {
            window.clearTimeout(progressFlushTimer);
            progressFlushTimer = null;
          }
          if (!isMountedRef.current) return;
          if (pendingProgressMsg) setProgressMsg(pendingProgressMsg);
          setUploadingLog(Array.from(uploadedSet));
          lastFlushTs = Date.now();
        };
        const scheduleUploadUi = () => {
          const now = Date.now();
          if (now - lastFlushTs >= 140) {
            flushUploadUi();
          } else if (progressFlushTimer === null) {
            progressFlushTimer = window.setTimeout(flushUploadUi, 140);
          }
        };

        const result = await pushFilesToGitHub({
          token: activeToken,
          owner: targetOwner,
          repo: targetRepo,
          branch: targetBranch,
          commitMessage: config.commitMessage || 'Pubblicazione da PatchStudio',
          files: project.files,
          includeVercelJson: config.includeVercelJson,
          onProgress: (msg) => {
            pendingProgressMsg = msg;
            scheduleUploadUi();
          },
          onFileUploaded: (uploadedPath) => {
            uploadedSet.add(uploadedPath);
            scheduleUploadUi();
          },
        });
        flushUploadUi();

        const nextCfg: GitHubConfig = {
          ...config,
          owner: targetOwner,
          repo: repoName,
          branch: targetBranch,
          lastCommitSha: result.commitSha,
          lastCommitUrl: result.commitUrl,
          lastPushedAt: Date.now(),
        };
        setConfig(nextCfg);
        onUpdateGitHubConfig(nextCfg);
        setSuccessInfo({
          commitUrl: result.commitUrl,
          repoUrl: result.repoUrl,
          vercelImportUrl: result.vercelImportUrl,
          uploadedFiles: result.uploadedFiles,
          veidTimestamp: result.veidTimestamp,
          veidCode: result.veidCode,
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Errore di pubblicazione.');
    } finally {
      setPushing(false);
      setProgressMsg('');
    }
  };

  const matchedRepo = useMemo(() => {
    const trimmed = config.repo.trim().toLowerCase();
    if (!trimmed) return undefined;
    return repos.find((r) => r.name.toLowerCase() === trimmed);
  }, [repos, config.repo]);

  const formattedSuccessVeid = useMemo(() => {
    if (!successInfo) return '';
    return formatVeidRome(successInfo.veidTimestamp, successInfo.veidCode);
  }, [successInfo]);

  const visibleQueuedFiles = useMemo(() => {
    if (showAllQueuedFiles || queuedFilesPreview.items.length <= QUEUED_FILES_PREVIEW_LIMIT) {
      return queuedFilesPreview.items;
    }
    return queuedFilesPreview.items.slice(0, QUEUED_FILES_PREVIEW_LIMIT);
  }, [queuedFilesPreview.items, showAllQueuedFiles]);

  const callbackUrl = `${window.location.origin}/auth/callback`;

  return (
    <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-5 sm:p-8 bg-slate-50 dark:bg-[#0C0E12]">
      <div className="max-w-2xl mx-auto space-y-6">
        <div className="space-y-1.5">
          <h1 className="text-2xl font-semibold text-slate-900 dark:text-white tracking-tight">
            Pubblica su GitHub e Vercel
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400">
            Accedi con GitHub, crea la repository in un clic e collegala a Vercel per avere il tuo link online.
          </p>
        </div>

        {/* Step 1: Login */}
        <div className="p-6 rounded-2xl bg-white dark:bg-[#13161C] border border-slate-200 dark:border-[#242A36] space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <Github className="w-5 h-5 text-slate-900 dark:text-white" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                1. Collega il tuo GitHub
              </h2>
            </div>

            {user && (
              <div className="flex items-center gap-2.5 flex-wrap justify-end">
                <div className="flex items-center gap-2">
                  <img
                    src={user.avatar_url}
                    alt={user.login}
                    className="w-6 h-6 rounded-full"
                  />
                  <span className="text-xs font-medium text-slate-900 dark:text-white">
                    {user.login}
                  </span>
                  {authMode === 'token' && (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleGenerateCf2(activeToken, true)}
                        title="Copia una versione cifrata CF2~ del tuo token"
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium bg-slate-100 dark:bg-[#1C222D] text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-[#2C3444] hover:bg-slate-200 dark:hover:bg-[#252D3B]"
                      >
                        <Copy className="w-3 h-3" />
                        <span>Copia CF2~</span>
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const nextRemember = !rememberToken;
                          setRememberToken(nextRemember);
                          saveGitHubToken(activeToken, nextRemember);
                          setBrowserSaveMsg(
                            nextRemember
                              ? 'Token memorizzato in questo browser per questo link.'
                              : null
                          );
                        }}
                        title="Clicca per cambiare salvataggio nel browser"
                        className={`px-2 py-0.5 rounded text-[10px] font-medium border transition-colors ${
                          rememberToken
                            ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60'
                            : 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800/60'
                        }`}
                      >
                        {rememberToken ? 'Salvato nel browser' : 'Salva nel browser'}
                      </button>
                    </>
                  )}
                </div>
                <button
                  type="button"
                  onClick={handleDisconnect}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-xs text-slate-500 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/30"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Esci</span>
                </button>
              </div>
            )}
          </div>

          {!user && (
            <div className="space-y-4">
              {checkingStatus ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Verifica connessione GitHub...
                </p>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={handleOAuthLogin}
                    disabled={connectingOAuth}
                    className="w-full flex items-center justify-center gap-2.5 py-3 px-4 rounded-xl text-sm font-semibold bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:opacity-90 disabled:opacity-50 transition-opacity"
                  >
                    <Github className="w-4 h-4" />
                    <span>
                      {connectingOAuth ? 'Attendo autorizzazione...' : 'Accedi con GitHub'}
                    </span>
                  </button>

                  {!oauthConfigured && (
                    <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-800/50 text-xs text-amber-800 dark:text-amber-300 space-y-1.5 leading-relaxed">
                      <p className="font-medium">
                        Per attivare il login rapido con popup (una volta sola):
                      </p>
                      <p>
                        Aggiungi <code className="font-mono">GITHUB_CLIENT_ID</code> e{' '}
                        <code className="font-mono">GITHUB_CLIENT_SECRET</code> in Settings → Secrets usando come callback URL:
                      </p>
                      <code className="block p-2 rounded-lg bg-white/70 dark:bg-black/30 font-mono text-[11px] break-all">
                        {callbackUrl}
                      </code>
                    </div>
                  )}

                  {/* 1-second quick paste & CF2~ decrypt bar */}
                  <div className="pt-2 border-t border-slate-200 dark:border-[#232833] space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setShowTokenFallback((v) => !v)}
                        className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white font-medium"
                      >
                        <KeyRound className="w-3.5 h-3.5 text-blue-500" />
                        <span>Token personale o stringa cifrata CF2~</span>
                        {showTokenFallback ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => void handlePasteAndConnect()}
                          disabled={isConnectingClipboard}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white whitespace-nowrap transition-colors"
                        >
                          <ClipboardPaste className="w-3.5 h-3.5" />
                          <span>{isConnectingClipboard ? 'Collego...' : 'Incolla & Collega'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowCf2Tool((v) => !v)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-medium bg-slate-100 dark:bg-[#1B212C] hover:bg-slate-200 dark:hover:bg-[#252C3B] text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-[#2B3344]"
                        >
                          <Lock className="w-3.5 h-3.5" />
                          <span>Cifra CF2~</span>
                        </button>
                      </div>
                    </div>

                    {cf2CopiedMsg && (
                      <p className="text-[11px] text-emerald-600 dark:text-emerald-400">
                        {cf2CopiedMsg}
                      </p>
                    )}

                    {showCf2Tool && (
                      <div className="p-3 rounded-xl bg-slate-50 dark:bg-[#171B24] border border-slate-200 dark:border-[#2A3140] space-y-2.5">
                        <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">
                          Cifra un token in formato <code className="font-mono">CF2~</code> per riutilizzarlo in 1 clic con <strong>Incolla &amp; Collega</strong> senza tenerlo in chiaro.
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-[1fr_180px_auto] gap-2">
                          <input
                            type="password"
                            value={cf2PlainInput}
                            onChange={(e) => setCf2PlainInput(e.target.value)}
                            placeholder="Incolla token da cifrare (ghp_...)"
                            autoComplete="off"
                            className="px-2.5 py-1.5 rounded-lg text-xs font-mono bg-white dark:bg-[#11151C] border border-slate-200 dark:border-[#2C3444] text-slate-900 dark:text-white"
                          />
                          <input
                            type="password"
                            value={cf2Key}
                            onChange={(e) => setCf2Key(e.target.value)}
                            placeholder={`Seed (vuoto = ${DEFAULT_CF2_SEED})`}
                            autoComplete="off"
                            className="px-2.5 py-1.5 rounded-lg text-xs bg-white dark:bg-[#11151C] border border-slate-200 dark:border-[#2C3444] text-slate-900 dark:text-white"
                          />
                          <button
                            type="button"
                            onClick={() => void handleGenerateCf2(cf2PlainInput, true)}
                            className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:opacity-90 whitespace-nowrap"
                          >
                            Cifra e copia
                          </button>
                        </div>
                        {cf2Output && (
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              readOnly
                              value={cf2Output}
                              onFocus={(e) => e.target.select()}
                              aria-label="Output stringa CF2~"
                              className="flex-1 px-2.5 py-1.5 rounded-lg text-[11px] font-mono bg-white dark:bg-[#11151C] border border-emerald-300 dark:border-emerald-800/60 text-emerald-700 dark:text-emerald-300"
                            />
                            <button
                              type="button"
                              onClick={() => void handleGenerateCf2(cf2PlainInput || activeToken, true)}
                              className="px-2.5 py-1.5 rounded-lg text-[11px] font-medium bg-emerald-600 hover:bg-emerald-500 text-white whitespace-nowrap"
                            >
                              Copia
                            </button>
                          </div>
                        )}
                      </div>
                    )}

                    {showTokenFallback && (
                      <form
                        autoComplete="off"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void connectWithToken(tokenInput, rememberToken);
                        }}
                        className="mt-2 space-y-2.5"
                      >
                        <div className="grid grid-cols-1 sm:grid-cols-[180px_1fr_auto] gap-2">
                          <input
                            type="text"
                            id="ps-gh-account"
                            name="github_account_label"
                            value={tokenAccountLabel}
                            onChange={(e) => setTokenAccountLabel(e.target.value)}
                            autoComplete="off"
                            placeholder="Nome account"
                            aria-label="Etichetta account GitHub"
                            className="px-3 py-2 rounded-lg text-xs bg-slate-50 dark:bg-[#181C24] border border-slate-200 dark:border-[#2A3140] text-slate-900 dark:text-white"
                          />
                          <input
                            type="password"
                            id="ps-gh-token"
                            name="github_pat_token"
                            value={tokenInput}
                            spellCheck={false}
                            autoCapitalize="off"
                            autoCorrect="off"
                            onFocus={(e) => {
                              if (tokenInput === DEFAULT_TOKEN_EXAMPLE) {
                                e.target.select();
                              }
                            }}
                            onChange={(e) => handleTokenInputChange(e.target.value)}
                            placeholder="ghp_... oppure CF2~..."
                            autoComplete="new-password"
                            aria-label="Token personale GitHub"
                            className="px-3 py-2 rounded-lg text-xs font-mono bg-slate-50 dark:bg-[#181C24] border border-slate-200 dark:border-[#2A3140] text-slate-900 dark:text-white"
                          />
                          <button
                            type="submit"
                            className="px-4 py-2 rounded-lg text-xs font-semibold bg-blue-600 text-white hover:bg-blue-500 whitespace-nowrap"
                          >
                            {rememberToken ? 'Collega e salva' : 'Collega'}
                          </button>
                        </div>
                        {cf2DecodedMsg && (
                          <p className="text-[11px] text-emerald-600 dark:text-emerald-400">
                            {cf2DecodedMsg}
                          </p>
                        )}
                        {tokenInput.trim().startsWith('CF2~') && (
                          <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-800/50 space-y-2">
                            {cf2Error && (
                              <p className="text-[11px] text-amber-800 dark:text-amber-200">
                                {cf2Error} — verifica se hai usato un seed diverso da <code className="font-mono">{DEFAULT_CF2_SEED}</code>.
                              </p>
                            )}
                            <div className="flex flex-col sm:flex-row gap-2">
                              <input
                                type="password"
                                value={cf2Key}
                                onChange={(e) => {
                                  const nextKey = e.target.value;
                                  setCf2Key(nextKey);
                                  if (tokenInput.trim().includes('::')) {
                                    void tryDecodeCf2Input(tokenInput, nextKey);
                                  }
                                }}
                                placeholder={`Chiave/Seed CF2 (vuoto = ${DEFAULT_CF2_SEED})`}
                                autoComplete="off"
                                className="flex-1 px-2.5 py-1.5 rounded-md text-xs bg-white dark:bg-[#141820] border border-amber-200 dark:border-amber-800/60 text-slate-900 dark:text-white"
                              />
                              <button
                                type="button"
                                onClick={() => void tryDecodeCf2Input(tokenInput)}
                                className="px-3 py-1.5 rounded-md text-xs font-medium bg-amber-600 hover:bg-amber-500 text-white whitespace-nowrap"
                              >
                                Decodifica
                              </button>
                            </div>
                          </div>
                        )}
                        <label className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                          <input
                            type="checkbox"
                            checked={rememberToken}
                            onChange={(e) => setRememberToken(e.target.checked)}
                            className="accent-blue-600"
                          />
                          <span>Ricorda in questo browser (resta collegato su questo link)</span>
                        </label>
                      </form>
                    )}
                  </div>
                </>
              )}
            </div>
          )}

          {user && (browserSaveMsg || cf2CopiedMsg) && (
            <p className="text-[11px] text-emerald-600 dark:text-emerald-400">
              {cf2CopiedMsg || browserSaveMsg}
            </p>
          )}
        </div>

        {/* Step 2: One-click create repo & push */}
        <div
          className={`p-6 rounded-2xl bg-white dark:bg-[#13161C] border border-slate-200 dark:border-[#242A36] space-y-5 transition-opacity ${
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
                  updateCfg(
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
                  const isSelected =
                    config.repo.trim().toLowerCase() === r.name.toLowerCase();
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => {
                        const next = {
                          ...config,
                          owner: r.owner.login,
                          repo: r.name,
                          branch: r.default_branch || 'main',
                        };
                        setConfig(next);
                        onUpdateGitHubConfig(next);
                      }}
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
                  onChange={(e) => updateCfg('isPrivate', e.target.checked, true)}
                  className="accent-blue-600 rounded"
                />
                <span>Repository privato</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={config.includeVercelJson}
                  onChange={(e) => updateCfg('includeVercelJson', e.target.checked, true)}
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
                    <span className="truncate text-slate-700 dark:text-slate-200">
                      {item.path}
                    </span>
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

          {(() => {
            const isUpdatingExisting = Boolean(matchedRepo || config.lastPushedAt);
            const displayOwner = matchedRepo?.owner.login || config.owner || user?.login || '';
            return (
              <>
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

                <button
                  type="button"
                  onClick={handlePublish}
                  disabled={!user || pushing}
                  className="w-full flex items-center justify-center gap-2 py-3 px-4 rounded-xl text-sm font-semibold bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white transition-colors"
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
              </>
            );
          })()}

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
        </div>

        {/* Step 3: One-click CF2~ runtime decoder injector (never writes plaintext token into code) */}
        <div className="p-6 rounded-2xl bg-white dark:bg-[#13161C] border border-slate-200 dark:border-[#242A36] space-y-4">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="w-5 h-5 text-emerald-500 shrink-0" />
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
                  3. Inserisci token cifrato CF2~ nel progetto
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Aggiunge il decoder automatico e lascia nel codice <strong>solo la stringa cifrata</strong> — mai il token in chiaro, così GitHub non blocca il caricamento.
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
              onClick={async () => {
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
                  projectFiles: project.files,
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
              }}
              className="flex-1 min-w-[200px] inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
            >
              <ShieldCheck className="w-4 h-4" />
              <span>Inserisci decoder CF2~ nel progetto</span>
            </button>

            <button
              type="button"
              onClick={async () => {
                setInjectCf2Error(null);
                setInjectCf2Msg(null);
                const source = (injectCf2Input || cf2Output).trim();
                const built = buildCf2ProjectIntegration({
                  rawInput: source,
                  seedText: injectCf2Seed,
                  projectFiles: project.files,
                });
                if (!built.ok || !built.files) {
                  setInjectCf2Error(built.error || 'Impossibile generare il codice CF2~.');
                  return;
                }
                const bundleText = built.files
                  .map((f) => `FILE: ${f.path}\n\`\`\`${f.path.endsWith('.ts') ? 'ts' : 'js'}\n${f.content.trim()}\n\`\`\``)
                  .join('\n\n');
                try {
                  await navigator.clipboard.writeText(bundleText);
                  setInjectCf2Msg('Codice decoder CF2~ copiato (solo stringa cifrata, zero token in chiaro)!');
                } catch {
                  setInjectCf2Error('Copia non riuscita: usa "Inserisci decoder CF2~ nel progetto".');
                }
              }}
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-medium bg-slate-100 dark:bg-[#1B212C] hover:bg-slate-200 dark:hover:bg-[#252C3B] text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-[#2C3444]"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Copia codice</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
});
