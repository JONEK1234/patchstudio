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

export function clearGitHubToken(): void {
  try {
    sessionStorage.removeItem(GH_TOKEN_SESSION_KEY);
    localStorage.removeItem(GH_TOKEN_LOCAL_KEY);
  } catch {
    // ignore
  }
}

/**
 * Disabled native Credential Management calls to prevent mobile browser/WebView
 * freezes and crashes on top-level HTTPS deployments (token stays in local/session storage).
 */
export async function storeTokenInBrowserVault(
  _accountLabel: string,
  _token: string
): Promise<boolean> {
  return false;
}

/**
 * Disabled automatic silent lookup to prevent Chromium Credential Management
 * service errors; browsers still autofill cleanly via the form autocomplete attributes.
 */
export async function loadTokenFromBrowserVault(): Promise<string> {
  return '';
}

async function ghFetch<T>(
  token: string,
  path: string,
  init: RequestInit = {},
  attempt = 0
): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25_000);
  let res: Response;
  try {
    res = await fetch(`https://api.github.com${path}`, {
      ...init,
      signal: init.signal || controller.signal,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token.trim()}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...(init.headers || {}),
      },
    });
  } catch (err) {
    clearTimeout(timeout);
    if (attempt < 2 && !init.signal?.aborted) {
      await new Promise((r) => setTimeout(r, 450 * (attempt + 1)));
      return ghFetch<T>(token, path, init, attempt + 1);
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }

  if ((res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504) && attempt < 2) {
    await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
    return ghFetch<T>(token, path, init, attempt + 1);
  }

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

const GH_ENCODER = new TextEncoder();

function utf8ToBase64(text: string): string {
  const bytes = GH_ENCODER.encode(text);
  const chunkSize = 0x8000;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(chunks.join(''));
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
  uploadedFiles: string[];
  veidTimestamp: string;
  veidCode: string;
}

export function formatVeidDigits(date: Date): string {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Rome',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(date);
    const get = (type: string) => parts.find((p) => p.type === type)?.value || '00';
    const hour = get('hour') === '24' ? '00' : get('hour');
    return `${get('year')}${get('month')}${get('day')}${hour}${get('minute')}${get('second')}`;
  } catch {
    const pad = (n: number) => String(n).padStart(2, '0');
    return [
      date.getFullYear(),
      pad(date.getMonth() + 1),
      pad(date.getDate()),
      pad(date.getHours()),
      pad(date.getMinutes()),
      pad(date.getSeconds()),
    ].join('');
  }
}

export function buildVeidMarkerContent(options: {
  owner: string;
  repo: string;
  branch: string;
  commitMessage: string;
  filePaths: string[];
  timestamp?: Date;
}): string {
  const now = options.timestamp ?? new Date();
  const iso = now.toISOString();
  const veidCode = formatVeidDigits(now);
  let localIt = iso;
  try {
    localIt = now.toLocaleString('it-IT', {
      timeZone: 'Europe/Rome',
      dateStyle: 'short',
      timeStyle: 'medium',
    });
  } catch {
    // fallback to ISO string
  }

  const ordered = [
    ...options.filePaths.filter((p) => p !== 'VEid'),
    'VEid',
  ];

  return [
    'VEid - PatchStudio GitHub Sync Marker',
    '=====================================',
    'Stato: AGGIORNATO ORA',
    `Codice VEid: ${veidCode}`,
    `Repository: ${options.owner}/${options.repo}`,
    `Branch: ${options.branch}`,
    `Data/Ora (IT): ${localIt}`,
    `Data/Ora (ISO): ${iso}`,
    `Messaggio commit: ${options.commitMessage}`,
    `Totale file caricati: ${ordered.length}`,
    '',
    'File caricati in questo aggiornamento:',
    ...ordered.map((p) => `- ${p}`),
    '',
    'Nota sicurezza: questo file non contiene token o chiavi segrete.',
  ].join('\n');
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
  onFileUploaded?: (path: string, completed: number, total: number) => void;
}): Promise<PushResult> {
  const {
    token,
    owner,
    repo,
    branch,
    commitMessage,
    files,
    includeVercelJson,
    onProgress,
    onFileUploaded,
  } = options;
  const repoPath = `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const targetBranch = branch.trim() || 'main';
  const effectiveCommitMsg = commitMessage.trim() || 'Aggiornamento da PatchStudio';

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

  // Always upsert a fresh VEid marker file proving this exact push happened now
  const nowDate = new Date();
  const veidTimestamp = nowDate.toISOString();
  const veidCode = formatVeidDigits(nowDate);
  const veidContent = buildVeidMarkerContent({
    owner,
    repo,
    branch: targetBranch,
    commitMessage: effectiveCommitMsg,
    filePaths: filesToPush.map((f) => f.path),
    timestamp: nowDate,
  });
  const existingVeidIdx = filesToPush.findIndex((f) => f.path === 'VEid');
  if (existingVeidIdx >= 0) {
    filesToPush[existingVeidIdx] = {
      path: 'VEid',
      content: veidContent,
      updatedAt: nowDate.getTime(),
    };
  } else {
    filesToPush.push({
      path: 'VEid',
      content: veidContent,
      updatedAt: nowDate.getTime(),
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
    const seedFile = filesToPush[0];
    onProgress?.(`Inizializzazione repository vuoto con ${seedFile.path}...`);
    const encodedSeed = seedFile.isBinary
      ? extractRawBase64(seedFile.content)
      : utf8ToBase64(seedFile.content);

    const initRes = await ghFetch<{ commit: { sha: string } }>(
      token,
      `${repoPath}/contents/${seedFile.path.split('/').map(encodeURIComponent).join('/')}`,
      {
        method: 'PUT',
        body: JSON.stringify({
          message: effectiveCommitMsg,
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

  const totalFiles = filesToPush.length;
  onProgress?.(`Caricamento ${totalFiles} file su GitHub...`);
  const treeItems: Array<{ path: string; mode: '100644'; type: 'blob'; sha: string }> = [];
  let completedCount = 0;
  const BATCH_SIZE = 4;
  for (let i = 0; i < totalFiles; i += BATCH_SIZE) {
    const batch = filesToPush.slice(i, i + BATCH_SIZE);
    const batchLabel = batch.map((f) => f.path).join(', ');
    onProgress?.(`Caricamento (${Math.min(i + batch.length, totalFiles)}/${totalFiles}): ${batchLabel}`);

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

        completedCount += 1;
        onFileUploaded?.(file.path, completedCount, totalFiles);

        return {
          path: file.path,
          mode: '100644' as const,
          type: 'blob' as const,
          sha: blob.sha,
        };
      })
    );
    treeItems.push(...batchResults);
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
        message: effectiveCommitMsg,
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
    uploadedFiles: filesToPush.map((f) => f.path),
    veidTimestamp,
    veidCode,
  };
}
