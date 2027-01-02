import { MutableRefObject, useCallback, useEffect, useRef, useState } from 'react';
import { GitHubConfig, GitHubRepoSummary, GitHubUser } from '../types';
import { DEFAULT_CF2_SEED, decodeCf2, encodeCf2 } from '../utils/cf2Decoder';
import {
  clearGitHubToken,
  listUserRepos,
  loadGitHubToken,
  loadTokenFromBrowserVault,
  saveGitHubToken,
  verifyGitHubToken,
} from '../utils/githubSync';
import {
  DEFAULT_TOKEN_EXAMPLE,
  getFreshGitHubSessionCache,
  setGitHubSessionCache,
} from '../components/githubViewHelpers';

interface UseGitHubAuthArgs {
  configRef: MutableRefObject<GitHubConfig>;
  isMountedRef: MutableRefObject<boolean>;
  updateCfg: <K extends keyof GitHubConfig>(
    key: K,
    value: GitHubConfig[K],
    immediate?: boolean
  ) => void;
  flushConfigSync: () => void;
  setError: (err: string | null) => void;
  onDisconnected: () => void;
}

export function useGitHubAuth({
  configRef,
  isMountedRef,
  updateCfg,
  flushConfigSync,
  setError,
  onDisconnected,
}: UseGitHubAuthArgs) {
  const freshCache = getFreshGitHubSessionCache();

  const [authMode, setAuthMode] = useState<'none' | 'oauth' | 'token'>(
    freshCache ? freshCache.authMode : 'none'
  );
  const [oauthConfigured, setOauthConfigured] = useState<boolean>(
    freshCache ? freshCache.oauthConfigured : false
  );
  const [checkingStatus, setCheckingStatus] = useState<boolean>(!freshCache);
  const [connectingOAuth, setConnectingOAuth] = useState<boolean>(false);
  const [user, setUser] = useState<GitHubUser | null>(freshCache ? freshCache.user : null);
  const [repos, setRepos] = useState<GitHubRepoSummary[]>(freshCache ? freshCache.repos : []);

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

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const statusAbortRef = useRef<AbortController | null>(null);

  const stopPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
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
        setCf2Error(decoded.reason || 'formato errato');
        setError(`Stringa CF2~ non valida: ${decoded.reason || 'formato errato'}.`);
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
      setBrowserSaveMsg(
        remember && !silentOnNetworkError
          ? 'Token memorizzato in questo browser per questo link.'
          : null
      );
      const nextRepos = Array.isArray(userRepos) ? userRepos : [];
      setGitHubSessionCache({
        authMode: 'token',
        user: ghUser,
        repos: nextRepos,
        activeToken: cleaned,
        oauthConfigured,
        cachedAt: Date.now(),
      });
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
      if (silentOnNetworkError && !/\(401\)|Bad credentials/i.test(msg)) {
        setError(
          'Connessione temporaneamente non riuscita. Il tuo token resta salvato nel browser.'
        );
      } else {
        setError(msg);
      }
      return false;
    }
  }

  const fetchOAuthStatus = async () => {
    if (!isMountedRef.current) return;
    setCheckingStatus(true);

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
        if (!data.oauthConfigured) setShowTokenFallback(true);
        if (data.connected && data.user) {
          setUser(data.user);
          setAuthMode('oauth');
          if (!configRef.current.owner) updateCfg('owner', data.user.login);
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
                setGitHubSessionCache({
                  authMode: 'oauth',
                  user: data.user,
                  repos: nextRepos,
                  activeToken: '',
                  oauthConfigured: Boolean(data.oauthConfigured),
                  cachedAt: Date.now(),
                });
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
      if (statusAbortRef.current === controller) statusAbortRef.current = null;
    }
    if (isMountedRef.current) setCheckingStatus(false);
  };

  useEffect(() => {
    isMountedRef.current = true;
    const cached = getFreshGitHubSessionCache();
    if (!cached) {
      void fetchOAuthStatus();
    } else if (!configRef.current.owner && cached.user.login) {
      updateCfg('owner', cached.user.login, true);
    }

    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (popupRef.current && event.source !== popupRef.current) return;
      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        setConnectingOAuth(false);
        setError(null);
        setGitHubSessionCache(null);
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
      const contentType = response.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        throw new Error('Login rapido OAuth non disponibile su questo deploy: usa il token GitHub.');
      }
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

  const tryDecodeCf2Input = useCallback(
    (raw: string, keyOverride?: string) => {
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
    },
    [cf2Key, setError]
  );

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
    const encoded = encodeCf2(sourceText, cf2Key.trim() || DEFAULT_CF2_SEED);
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

  const handleDisconnect = async () => {
    if (authMode === 'oauth') {
      try {
        await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' });
      } catch {
        // ignore
      }
    }
    setGitHubSessionCache(null);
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
    onDisconnected();
  };

  return {
    authMode,
    oauthConfigured,
    checkingStatus,
    connectingOAuth,
    user,
    repos,
    setRepos,
    showTokenFallback,
    setShowTokenFallback,
    tokenAccountLabel,
    setTokenAccountLabel,
    tokenInput,
    activeToken,
    rememberToken,
    setRememberToken,
    browserSaveMsg,
    setBrowserSaveMsg,
    cf2DecodedMsg,
    cf2Key,
    setCf2Key,
    cf2Error,
    showCf2Tool,
    setShowCf2Tool,
    cf2PlainInput,
    setCf2PlainInput,
    cf2Output,
    cf2CopiedMsg,
    isConnectingClipboard,
    connectWithToken,
    handleOAuthLogin,
    tryDecodeCf2Input,
    handlePasteAndConnect,
    handleGenerateCf2,
    handleTokenInputChange,
    handleDisconnect,
  };
}
