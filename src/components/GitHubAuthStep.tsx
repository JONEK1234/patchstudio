import {
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Copy,
  Github,
  KeyRound,
  Lock,
  LogOut,
} from 'lucide-react';
import { memo } from 'react';
import { GitHubUser } from '../types';
import { DEFAULT_CF2_SEED } from '../utils/cf2Decoder';
import { saveGitHubToken } from '../utils/githubSync';
import { DEFAULT_TOKEN_EXAMPLE } from './githubViewHelpers';

interface GitHubAuthStepProps {
  user: GitHubUser | null;
  authMode: 'none' | 'oauth' | 'token';
  oauthConfigured: boolean;
  checkingStatus: boolean;
  connectingOAuth: boolean;
  callbackUrl: string;
  activeToken: string;
  rememberToken: boolean;
  setRememberToken: (v: boolean) => void;
  browserSaveMsg: string | null;
  setBrowserSaveMsg: (msg: string | null) => void;
  showTokenFallback: boolean;
  setShowTokenFallback: (fn: (v: boolean) => boolean) => void;
  tokenAccountLabel: string;
  setTokenAccountLabel: (v: string) => void;
  tokenInput: string;
  isConnectingClipboard: boolean;
  showCf2Tool: boolean;
  setShowCf2Tool: (fn: (v: boolean) => boolean) => void;
  cf2PlainInput: string;
  setCf2PlainInput: (v: string) => void;
  cf2Key: string;
  setCf2Key: (v: string) => void;
  cf2Output: string;
  cf2CopiedMsg: string | null;
  cf2DecodedMsg: string | null;
  cf2Error: string | null;
  onOAuthLogin: () => void;
  onDisconnect: () => void;
  onPasteAndConnect: () => void;
  onGenerateCf2: (sourceText: string, copyNow?: boolean) => void;
  onTokenInputChange: (raw: string) => void;
  onTryDecodeCf2Input: (raw: string, keyOverride?: string) => boolean;
  onConnectWithToken: (token: string, remember: boolean) => void;
}

export const GitHubAuthStep = memo(function GitHubAuthStep({
  user,
  authMode,
  oauthConfigured,
  checkingStatus,
  connectingOAuth,
  callbackUrl,
  activeToken,
  rememberToken,
  setRememberToken,
  browserSaveMsg,
  setBrowserSaveMsg,
  showTokenFallback,
  setShowTokenFallback,
  tokenAccountLabel,
  setTokenAccountLabel,
  tokenInput,
  isConnectingClipboard,
  showCf2Tool,
  setShowCf2Tool,
  cf2PlainInput,
  setCf2PlainInput,
  cf2Key,
  setCf2Key,
  cf2Output,
  cf2CopiedMsg,
  cf2DecodedMsg,
  cf2Error,
  onOAuthLogin,
  onDisconnect,
  onPasteAndConnect,
  onGenerateCf2,
  onTokenInputChange,
  onTryDecodeCf2Input,
  onConnectWithToken,
}: GitHubAuthStepProps) {
  return (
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
              <img src={user.avatar_url} alt={user.login} className="w-6 h-6 rounded-full" />
              <span className="text-xs font-medium text-slate-900 dark:text-white">
                {user.login}
              </span>
              {authMode === 'token' && (
                <>
                  <button
                    type="button"
                    onClick={() => onGenerateCf2(activeToken, true)}
                    title="Copia una versione cifrata CF2~ del tuo token"
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-medium bg-slate-100 dark:bg-[#1C222D] text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-[#2C3444] hover:bg-slate-200 dark:hover:bg-[#252D3B]"
                  >
                    <Copy className="w-3 h-3" />
                    <span>Copia CF2~</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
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
              onClick={onDisconnect}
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
                onClick={onOAuthLogin}
                disabled={connectingOAuth}
                className="w-full flex items-center justify-center gap-2.5 py-3 px-4 rounded-xl text-sm font-semibold bg-slate-900 dark:bg-white text-white dark:text-slate-900 hover:opacity-90 disabled:opacity-50 transition-opacity"
              >
                <Github className="w-4 h-4" />
                <span>{connectingOAuth ? 'Attendo autorizzazione...' : 'Accedi con GitHub'}</span>
              </button>

              {!oauthConfigured && (
                <div className="p-3.5 rounded-xl bg-amber-50 dark:bg-amber-950/25 border border-amber-200 dark:border-amber-800/50 text-xs text-amber-800 dark:text-amber-300 space-y-1.5 leading-relaxed">
                  <p className="font-medium">
                    Per attivare il login rapido con popup (una volta sola):
                  </p>
                  <p>
                    Aggiungi <code className="font-mono">GITHUB_CLIENT_ID</code> e{' '}
                    <code className="font-mono">GITHUB_CLIENT_SECRET</code> in Settings → Secrets
                    usando come callback URL:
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
                      onClick={onPasteAndConnect}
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
                      Cifra un token in formato <code className="font-mono">CF2~</code> per
                      riutilizzarlo in 1 clic con <strong>Incolla &amp; Collega</strong> senza
                      tenerlo in chiaro.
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
                        onClick={() => onGenerateCf2(cf2PlainInput, true)}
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
                          onClick={() => onGenerateCf2(cf2PlainInput || activeToken, true)}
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
                      onConnectWithToken(tokenInput, rememberToken);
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
                          if (e.target.value === DEFAULT_TOKEN_EXAMPLE) {
                            e.target.select();
                          }
                        }}
                        onChange={(e) => onTokenInputChange(e.target.value)}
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
                            {cf2Error} — verifica se hai usato un seed diverso da{' '}
                            <code className="font-mono">{DEFAULT_CF2_SEED}</code>.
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
                                onTryDecodeCf2Input(tokenInput, nextKey);
                              }
                            }}
                            placeholder={`Chiave/Seed CF2 (vuoto = ${DEFAULT_CF2_SEED})`}
                            autoComplete="off"
                            className="flex-1 px-2.5 py-1.5 rounded-md text-xs bg-white dark:bg-[#141820] border border-amber-200 dark:border-amber-800/60 text-slate-900 dark:text-white"
                          />
                          <button
                            type="button"
                            onClick={() => onTryDecodeCf2Input(tokenInput)}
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
  );
});
