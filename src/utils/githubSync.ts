import { GitHubRepoSummary, GitHubUser, ProjectFile } from '../types';
import { buildVercelConfigJson } from './bundler';

const GH_TOKEN_SESSION_KEY = 'patchstudio_gh_token_session';
const GH_TOKEN_LOCAL_KEY = 'patchstudio_gh_token_local';

export function loadGitHubToken(): { token: string; remembered: boolean } {
  try {
    const loc = localStorage.getItem(GH_TOKEN_LOCAL_KEY);
    if (loc) return { token: loc, remembered: true };
    const sess = sessionStorage.getItem(GH_TOKEN_SESSION_KEY);
    if (sess) return { token: sess, remembered: false };
  } catch {
    // ignore storage errors
  }
  return { token: '', remembered: true };
}

export function saveGitHubToken(token: string, remember: boolean): void {
  try {
    sessionStorage.removeItem(GH_TOKEN_SESSION_KEY);
    localStorage.removeItem(GH_TOKEN_LOCAL_KEY);
    const trimmed = token.trim();
    if (!trimmed) return;
    if (remember) {
      localStorage.setItem(GH_TOKEN_LOCAL_KEY, trimmed);
    } else {
      sessionStorage.setItem(GH_TOKEN_SESSION_KEY, trimmed);
    }
  } catch {
    // ignore
  }
}

function canUseCredentialApi(): boolean {
  if (typeof window === 'undefined' || !window.isSecureContext) return false;
  try {
    // Avoid calling Credential Management API inside sandboxed/cross-origin iframes
    return window.self === window.top && typeof navigator !== 'undefined' && Boolean(navigator.credentials);
  } catch {
    return false;
  }
}

export function clearGitHubToken(): void {
  try {
    sessionStorage.removeItem(GH_TOKEN_SESSION_KEY);
    localStorage.removeItem(GH_TOKEN_LOCAL_KEY);
  } catch {
    // ignore
  }
  if (!canUseCredentialApi()) return;
  try {
    const p = navigator.credentials.preventSilentAccess?.();
    if (p && typeof p.catch === 'function') {
      p.catch(() => {});
    }
  } catch {
    // ignore unsupported browser API
  }
}

interface BrowserPasswordCredentialData {
  id: string;
  password: string;
  name?: string;
}

type BrowserPasswordCredentialCtor = new (
  data: BrowserPasswordCredentialData
) => Credential;

/**
 * Optionally saves the GitHub token in the browser's native password manager
 * when running in a top-level secure context (never throws inside iframes).
 */
export async function storeTokenInBrowserVault(
  accountLabel: string,
  token: string
): Promise<boolean> {
  const trimmed = token.trim();
  if (!trimmed || !canUseCredentialApi() || !navigator.credentials.store) {
    return false;
  }
  try {
    const win = window as unknown as {
      PasswordCredential?: BrowserPasswordCredentialCtor;
    };
    if (!win.PasswordCredential) return false;
    const cred = new win.PasswordCredential({
      id: accountLabel.trim() || 'PatchStudio GitHub',
      name: 'PatchStudio GitHub',
      password: trimmed,
    });
    await navigator.credentials.store(cred);
    return true;
  } catch {
    return false;
  }
}

/**
 * Disabled automatic silent lookup to prevent Chromium Credential Management
 * service errors; browsers still autofill cleanly via the form autocomplete attributes.
 */
export async function loadTokenFromBrowserVault(): Promise<string> {
  return '';
}

async function ghFetch<T>(token: string, path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token.trim()}`,
      'X-GitHub-Api-Version': '2022-11-28',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers || {}),
    },
  });

  if (!res.ok) {
    let msg = `Errore GitHub (${res.status})`;
    try {
      const data = (await res.json()) as { message?: string };
      if (data.message) msg = `${data.message} (${res.status})`;
    } catch {
      // keep default
    }
    throw new Error(msg);
  }

  return res.json() as Promise<T>;
}

export async function verifyGitHubToken(token: string): Promise<GitHubUser> {
  return ghFetch<GitHubUser>(token, '/user');
}

export async function listUserRepos(token: string): Promise<GitHubRepoSummary[]> {
  return ghFetch<GitHubRepoSummary[]>(token, '/user/repos?per_page=60&sort=updated&affiliation=owner');
}

export async function getGitHubRepo(
  token: string,
  owner: string,
  repo: string
): Promise<GitHubRepoSummary | null> {
  try {
    return await ghFetch<GitHubRepoSummary>(
      token,
      `/repos/${encodeURIComponent(owner.trim())}/${encodeURIComponent(repo.trim())}`
    );
  } catch {
    return null;
  }
}

export async function createGitHubRepo(
  token: string,
  name: string,
  description: string,
  isPrivate: boolean
): Promise<GitHubRepoSummary> {
  return ghFetch<GitHubRepoSummary>(token, '/user/repos', {
    method: 'POST',
    body: JSON.stringify({
      name: name.trim(),
      description: description.trim() || 'Creato con PatchStudio',
      private: isPrivate,
      auto_init: true,
    }),
  });
}

function utf8ToBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function extractRawBase64(dataUrl: string): string {
  const idx = dataUrl.indexOf(',');
  return idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
}

export interface PushResult {
  commitSha: string;
  commitUrl: string;
  repoUrl: string;
  vercelImportUrl: string;
}

export async function pushFilesToGitHub(options: {
  token: string;
  owner: string;
  repo: string;
  branch: string;
  commitMessage: string;
  files: ProjectFile[];
  includeVercelJson: boolean;
  onProgress?: (msg: string) => void;
}): Promise<PushResult> {
  const { token, owner, repo, branch, commitMessage, files, includeVercelJson, onProgress } = options;
  const repoPath = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const targetBranch = branch.trim() || 'main';

  const filesToPush: ProjectFile[] = [...files];

  // Guarantee Vercel/GitHub Pages always finds an index.html entry point at the repo root
  const hasRootIndex = filesToPush.some((f) => f.path.toLowerCase() === 'index.html');
  if (!hasRootIndex) {
    const candidateHtml =
      filesToPush.find((f) => !f.isBinary && !f.path.includes('/') && /\.html?$/i.test(f.path)) ||
      filesToPush.find((f) => !f.isBinary && /(^|\/)index\.html?$/i.test(f.path)) ||
      filesToPush.find((f) => !f.isBinary && /\.html?$/i.test(f.path));
    if (candidateHtml) {
      filesToPush.push({
        path: 'index.html',
        content: candidateHtml.content,
        updatedAt: Date.now(),
      });
    }
  }

  if (includeVercelJson && !filesToPush.some((f) => f.path === 'vercel.json')) {
    filesToPush.push({
      path: 'vercel.json',
      content: buildVercelConfigJson(),
      updatedAt: Date.now(),
    });
  }

  onProgress?.('Controllo branch esistente...');
  let parentCommitSha: string | null = null;
  let baseTreeSha: string | null = null;

  try {
    const refData = await ghFetch<{ object: { sha: string } }>(
      token,
      `${repoPath}/git/ref/heads/${encodeURIComponent(targetBranch)}`
    );
    parentCommitSha = refData.object.sha;

    const commitData = await ghFetch<{ tree: { sha: string } }>(
      token,
      `${repoPath}/git/commits/${parentCommitSha}`
    );
    baseTreeSha = commitData.tree.sha;
  } catch {
    // Repository might be completely empty — bootstrap first file via Contents API
    onProgress?.('Inizializzazione repository vuoto...');
    const seedFile = filesToPush[0];
    const encodedSeed = seedFile.isBinary
      ? extractRawBase64(seedFile.content)
      : utf8ToBase64(seedFile.content);

    const initRes = await ghFetch<{ commit: { sha: string } }>(
      token,
      `${repoPath}/contents/${seedFile.path.split('/').map(encodeURIComponent).join('/')}`,
      {
        method: 'PUT',
        body: JSON.stringify({
          message: commitMessage || 'Primo commit da PatchStudio',
          content: encodedSeed,
          branch: targetBranch,
        }),
      }
    );
    parentCommitSha = initRes.commit.sha;
    const commitData = await ghFetch<{ tree: { sha: string } }>(
      token,
      `${repoPath}/git/commits/${parentCommitSha}`
    );
    baseTreeSha = commitData.tree.sha;
  }

  onProgress?.(`Caricamento ${filesToPush.length} file su GitHub...`);
  const treeItems: Array<{ path: string; mode: '100644'; type: 'blob'; sha: string }> = [];
  const BATCH_SIZE = 6;
  for (let i = 0; i < filesToPush.length; i += BATCH_SIZE) {
    const batch = filesToPush.slice(i, i + BATCH_SIZE);
    const batchResults = await Promise.all(
      batch.map(async (file) => {
        const contentBase64 = file.isBinary
          ? extractRawBase64(file.content)
          : utf8ToBase64(file.content);

        const blob = await ghFetch<{ sha: string }>(token, `${repoPath}/git/blobs`, {
          method: 'POST',
          body: JSON.stringify({
            content: contentBase64,
            encoding: 'base64',
          }),
        });

        return {
          path: file.path,
          mode: '100644' as const,
          type: 'blob' as const,
          sha: blob.sha,
        };
      })
    );
    treeItems.push(...batchResults);
    onProgress?.(
      `Caricamento file ${Math.min(i + BATCH_SIZE, filesToPush.length)}/${filesToPush.length} su GitHub...`
    );
  }

  onProgress?.('Creazione albero e commit...');
  const newTree = await ghFetch<{ sha: string }>(token, `${repoPath}/git/trees`, {
    method: 'POST',
    body: JSON.stringify({
      base_tree: baseTreeSha,
      tree: treeItems,
    }),
  });

  const newCommit = await ghFetch<{ sha: string; html_url: string }>(
    token,
    `${repoPath}/git/commits`,
    {
      method: 'POST',
      body: JSON.stringify({
        message: commitMessage.trim() || 'Aggiornamento da PatchStudio',
        tree: newTree.sha,
        parents: parentCommitSha ? [parentCommitSha] : [],
      }),
    }
  );

  onProgress?.(`Aggiornamento branch ${targetBranch}...`);
  await ghFetch(token, `${repoPath}/git/refs/heads/${encodeURIComponent(targetBranch)}`, {
    method: 'PATCH',
    body: JSON.stringify({
      sha: newCommit.sha,
      force: false,
    }),
  });

  const repoUrl = `https://github.com/${owner}/${repo}`;
  return {
    commitSha: newCommit.sha,
    commitUrl: newCommit.html_url,
    repoUrl,
    vercelImportUrl: `https://vercel.com/new/import?s=${encodeURIComponent(repoUrl)}`,
  };
}
