import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import {
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  deleteSessionToken,
  getRedirectUri,
  getSessionToken,
  isAllowedRequestOrigin,
  renderOAuthCallbackHtml,
  saveSessionToken,
} from './server/oauthHelpers.ts';
import { bundleReactPreview, type PreviewInputFile } from './server/previewBundler.ts';

const GITHUB_AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
const GITHUB_TOKEN_URL = 'https://github.com/login/oauth/access_token';
const GITHUB_SCOPE = 'repo read:user';

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '50mb' }));
app.use(cookieParser());
app.use((err: { type?: string; status?: number; message?: string }, req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (req.path.startsWith('/api/')) {
    const status = err?.status;
    if (err?.type === 'entity.too.large' || status === 413) {
      res.status(413).json({
        ok: false,
        error: 'Il progetto supera il limite di dimensione per la compilazione live. Prova a vedere la Struttura app.',
        warnings: [],
        stubbedPackages: [],
        durationMs: 0,
      });
      return;
    }
    if (err instanceof SyntaxError && status === 400) {
      res.status(400).json({
        ok: false,
        error: 'Richiesta JSON non valida inviata al compilatore live.',
        warnings: [],
        stubbedPackages: [],
        durationMs: 0,
      });
      return;
    }
  }
  next(err);
});

const BASE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  partitioned: true,
  path: '/',
};

const STATE_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  partitioned: true,
  path: '/auth/callback',
};

function sanitizeRepoFilePath(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\//, '')
    .replace(/^\/+/, '');
  if (!cleaned || cleaned.includes('\0')) return null;
  if (cleaned.split('/').some((s) => s === '..' || s === '.' || s === '')) return null;
  if (!/^[a-zA-Z0-9._\-/]+$/.test(cleaned)) return null;
  return cleaned;
}

function utf8ToBase64(text: string): string {
  return Buffer.from(text, 'utf8').toString('base64');
}

function extractRawBase64(dataUrl: string): string {
  const idx = dataUrl.indexOf(',');
  return idx >= 0 ? dataUrl.slice(idx + 1) : dataUrl;
}

function buildVercelConfigJson(): string {
  return JSON.stringify(
    {
      functions: {
        'api/preview/bundle.ts': {
          maxDuration: 30,
          includeFiles: 'node_modules/{react,react-dom,scheduler,lucide-react,esbuild,@esbuild}/**',
        },
      },
      rewrites: [
        {
          source: '/api/(.*)',
          destination: '/api/$1',
        },
        {
          source: '/(.*)',
          destination: '/index.html',
        },
      ],
      headers: [
        {
          source: '/sw.js',
          headers: [
            { key: 'Content-Type', value: 'application/javascript; charset=utf-8' },
            { key: 'Cache-Control', value: 'public, max-age=0, must-revalidate' },
            { key: 'Service-Worker-Allowed', value: '/' },
          ],
        },
        {
          source: '/manifest.json',
          headers: [
            { key: 'Content-Type', value: 'application/manifest+json; charset=utf-8' },
            { key: 'Cache-Control', value: 'public, max-age=0, must-revalidate' },
          ],
        },
        {
          source: '/manifest.webmanifest',
          headers: [
            { key: 'Content-Type', value: 'application/manifest+json; charset=utf-8' },
            { key: 'Cache-Control', value: 'public, max-age=0, must-revalidate' },
          ],
        },
        {
          source: '/pwa-192x192.png',
          headers: [
            { key: 'Content-Type', value: 'image/png' },
            { key: 'Cache-Control', value: 'public, max-age=86400' },
          ],
        },
        {
          source: '/pwa-512x512.png',
          headers: [
            { key: 'Content-Type', value: 'image/png' },
            { key: 'Cache-Control', value: 'public, max-age=86400' },
          ],
        },
        {
          source: '/pwa-maskable-512x512.png',
          headers: [
            { key: 'Content-Type', value: 'image/png' },
            { key: 'Cache-Control', value: 'public, max-age=86400' },
          ],
        },
        {
          source: '/apple-touch-icon.png',
          headers: [
            { key: 'Content-Type', value: 'image/png' },
            { key: 'Cache-Control', value: 'public, max-age=86400' },
          ],
        },
        {
          source: '/icon.svg',
          headers: [
            { key: 'Content-Type', value: 'image/svg+xml' },
            { key: 'Cache-Control', value: 'public, max-age=86400' },
          ],
        },
        {
          source: '/assets/(.*)',
          headers: [
            { key: 'Cache-Control', value: 'public, max-age=31536000, immutable' },
          ],
        },
      ],
    },
    null,
    2
  );
}

async function ghApiFetch<T>(token: string, apiPath: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`https://api.github.com${apiPath}`, {
    ...init,
    headers: {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${token}`,
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'PatchStudio',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers || {}),
    },
  });

  if (!res.ok) {
    let message = `Errore GitHub (${res.status})`;
    try {
      const data = (await res.json()) as { message?: string };
      if (data.message) message = `${data.message} (${res.status})`;
    } catch {
      // keep fallback
    }
    const err = new Error(message) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }

  return res.json() as Promise<T>;
}

function isOAuthConfigured(): boolean {
  const id = process.env['GITHUB_CLIENT_ID'] || '';
  const secret = process.env['GITHUB_CLIENT_SECRET'] || '';
  return Boolean(
    id &&
      secret &&
      id !== 'MY_GITHUB_CLIENT_ID' &&
      secret !== 'MY_GITHUB_CLIENT_SECRET'
  );
}

// 1. Check OAuth status and return authenticated GitHub profile (token never leaves server)
app.get('/api/auth/status', async (req, res) => {
  const oauthConfigured = isOAuthConfigured();
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const token = getSessionToken(sid);

  if (!token) {
    res.json({ connected: false, oauthConfigured, user: null });
    return;
  }

  try {
    const user = await ghApiFetch<{ login: string; avatar_url: string; name: string | null }>(
      token,
      '/user'
    );
    res.json({ connected: true, oauthConfigured, user });
  } catch {
    deleteSessionToken(sid);
    res.clearCookie(SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
    res.json({ connected: false, oauthConfigured, user: null });
  }
});

// 2. Return GitHub OAuth authorize URL and set browser-bound CSRF nonce cookie
app.get('/api/auth/url', (_req, res) => {
  if (!isOAuthConfigured()) {
    res.status(400).json({
      error: 'Configura GITHUB_CLIENT_ID e GITHUB_CLIENT_SECRET in Settings > Secrets per attivare il login rapido GitHub.',
    });
    return;
  }
  const clientId = process.env['GITHUB_CLIENT_ID']!;

  const { state, nonce } = createOAuthState();
  res.cookie(STATE_COOKIE_NAME, nonce, {
    ...STATE_COOKIE_BASE,
    maxAge: 10 * 60 * 1000,
  });

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getRedirectUri('/auth/callback'),
    response_type: 'code',
    scope: GITHUB_SCOPE,
    state,
  });

  res.json({ url: `${GITHUB_AUTHORIZE_URL}?${params.toString()}` });
});

// 3. OAuth callback (both with and without trailing slash)
app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
  const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
  const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
  const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
  const stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

  res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_BASE);

  if (error || !code || !consumeOAuthState(state, stateNonce)) {
    res
      .status(400)
      .type('html')
      .send(renderOAuthCallbackHtml(false, error || 'Verifica di sicurezza non riuscita'));
    return;
  }

  try {
    const tokenResp = await fetch(GITHUB_TOKEN_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        client_id: process.env['GITHUB_CLIENT_ID'] || '',
        client_secret: process.env['GITHUB_CLIENT_SECRET'] || '',
        code,
        redirect_uri: getRedirectUri('/auth/callback'),
      }),
    });

    const tokenData = (await tokenResp.json()) as {
      access_token?: string;
      error?: string;
      error_description?: string;
    };

    if (!tokenResp.ok || !tokenData.access_token) {
      throw new Error(tokenData.error_description || tokenData.error || 'Scambio token fallito');
    }

    const sessionId = crypto.randomBytes(32).toString('hex');
    saveSessionToken(sessionId, tokenData.access_token);
    res.cookie(SESSION_COOKIE_NAME, sessionId, {
      ...BASE_COOKIE_OPTIONS,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    res.type('html').send(renderOAuthCallbackHtml(true));
  } catch (err) {
    console.error('GitHub OAuth callback error:', err);
    res
      .status(500)
      .type('html')
      .send(renderOAuthCallbackHtml(false, 'Errore durante il collegamento con GitHub'));
  }
});

// 4. Logout (Origin CSRF check required on SameSite=None cookie mutations)
app.post('/api/auth/logout', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin, req.headers['x-forwarded-host'], req.headers.host)) {
    res.status(403).json({ error: 'Origine non autorizzata' });
    return;
  }
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  deleteSessionToken(sid);
  res.clearCookie(SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
  res.json({ ok: true });
});

// 5. List authenticated user's repositories
app.get('/api/github/repos', async (req, res) => {
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const token = getSessionToken(sid);
  if (!token) {
    res.status(401).json({ error: 'Non connesso a GitHub' });
    return;
  }

  try {
    const repos = await ghApiFetch<
      Array<{
        id: number;
        name: string;
        full_name: string;
        private: boolean;
        default_branch: string;
        html_url: string;
        owner: { login: string };
      }>
    >(token, '/user/repos?per_page=60&sort=updated&affiliation=owner');
    res.json({ repos });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Errore lettura repository' });
  }
});

// 6. One-click create repo (if missing) + atomic multi-file push
app.post('/api/github/push', async (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin, req.headers['x-forwarded-host'], req.headers.host)) {
    res.status(403).json({ error: 'Origine non autorizzata' });
    return;
  }

  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const token = getSessionToken(sid);
  if (!token) {
    res.status(401).json({ error: 'Accedi prima con GitHub' });
    return;
  }

  const body = req.body as {
    owner?: string;
    repo?: string;
    branch?: string;
    description?: string;
    isPrivate?: boolean;
    commitMessage?: string;
    includeVercelJson?: boolean;
    createIfMissing?: boolean;
    files?: Array<{ path: string; content: string; isBinary?: boolean }>;
  };

  const repoName = typeof body.repo === 'string'
    ? body.repo.trim().replace(/\s+/g, '-').replace(/[^a-zA-Z0-9._-]/g, '')
    : '';
  if (!repoName) {
    res.status(400).json({ error: 'Inserisci un nome valido per il progetto/repository.' });
    return;
  }

  const rawFiles = Array.isArray(body.files) ? body.files : [];
  if (rawFiles.length === 0) {
    res.status(400).json({ error: 'Nessun file da caricare.' });
    return;
  }

  const sanitizedFiles: Array<{ path: string; content: string; isBinary: boolean }> = [];
  for (const f of rawFiles) {
    const cleanPath = sanitizeRepoFilePath(f.path);
    if (!cleanPath || typeof f.content !== 'string') continue;
    sanitizedFiles.push({
      path: cleanPath,
      content: f.content,
      isBinary: Boolean(f.isBinary),
    });
  }

  if (sanitizedFiles.length === 0) {
    res.status(400).json({ error: 'Nessun file valido da caricare.' });
    return;
  }

  if (body.includeVercelJson && !sanitizedFiles.some((f) => f.path === 'vercel.json')) {
    sanitizedFiles.push({
      path: 'vercel.json',
      content: buildVercelConfigJson(),
      isBinary: false,
    });
  }

  try {
    const user = await ghApiFetch<{ login: string }>(token, '/user');
    let targetOwner = (typeof body.owner === 'string' && body.owner.trim()) || user.login;
    let targetBranch = (typeof body.branch === 'string' && body.branch.trim()) || 'main';
    const commitMsg =
      (typeof body.commitMessage === 'string' && body.commitMessage.trim()) ||
      'Aggiornamento da PatchStudio';

    // Check if repo exists; create automatically when requested
    let repoExists = false;
    try {
      const existingRepo = await ghApiFetch<{ owner: { login: string }; default_branch: string }>(
        token,
        `/repos/${encodeURIComponent(targetOwner)}/${encodeURIComponent(repoName)}`
      );
      repoExists = true;
      targetOwner = existingRepo.owner.login;
      targetBranch = body.branch?.trim() || existingRepo.default_branch || 'main';
    } catch (err) {
      const status = (err as { status?: number }).status;
      if (status !== 404) throw err;
    }

    if (!repoExists) {
      if (body.createIfMissing === false) {
        res.status(404).json({ error: `Repository "${repoName}" non trovato.` });
        return;
      }
      const created = await ghApiFetch<{ owner: { login: string }; default_branch: string }>(
        token,
        '/user/repos',
        {
          method: 'POST',
          body: JSON.stringify({
            name: repoName,
            description: (typeof body.description === 'string' && body.description.trim()) || 'Creato con PatchStudio',
            private: Boolean(body.isPrivate),
            auto_init: true,
          }),
        }
      );
      targetOwner = created.owner.login;
      targetBranch = created.default_branch || 'main';
    }

    const nowDate = new Date();
    const romeParts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Rome',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(nowDate);
    const getRomePart = (type: string) =>
      romeParts.find((p) => p.type === type)?.value || '00';
    const romeHour = getRomePart('hour') === '24' ? '00' : getRomePart('hour');
    const veidCode = `${getRomePart('year')}${getRomePart('month')}${getRomePart('day')}${romeHour}${getRomePart('minute')}${getRomePart('second')}`;
    const veidReadable = `${getRomePart('day')}/${getRomePart('month')}/${getRomePart('year')} · ${romeHour}:${getRomePart('minute')}:${getRomePart('second')}`;
    const veidTimestamp = nowDate.toISOString();
    const filePathsWithoutVeid = sanitizedFiles
      .map((f) => f.path)
      .filter((p) => p !== 'VEid');
    const allUploadedPaths = [...filePathsWithoutVeid, 'VEid'];
    const veidContent = [
      'VEid - PatchStudio GitHub Sync Marker',
      '=====================================',
      `Stato: AGGIORNATO ORA`,
      `Codice VEid: ${veidCode}`,
      `Data e ora (IT): ${veidReadable}`,
      `Repository: ${targetOwner}/${repoName}`,
      `Branch: ${targetBranch}`,
      `Data/Ora (ISO): ${veidTimestamp}`,
      `Messaggio commit: ${commitMsg}`,
      `Totale file caricati: ${allUploadedPaths.length}`,
      '',
      'File caricati in questo aggiornamento:',
      ...allUploadedPaths.map((p) => `- ${p}`),
      '',
      'Nota sicurezza: questo file non contiene token o chiavi segrete.',
    ].join('\n');

    const veidIdx = sanitizedFiles.findIndex((f) => f.path === 'VEid');
    if (veidIdx >= 0) {
      sanitizedFiles[veidIdx] = { path: 'VEid', content: veidContent, isBinary: false };
    } else {
      sanitizedFiles.push({ path: 'VEid', content: veidContent, isBinary: false });
    }

    const repoApi = `/repos/${encodeURIComponent(targetOwner)}/${encodeURIComponent(repoName)}`;

    let parentCommitSha: string | null = null;
    let baseTreeSha: string | null = null;

    try {
      const refData = await ghApiFetch<{ object: { sha: string } }>(
        token,
        `${repoApi}/git/ref/heads/${encodeURIComponent(targetBranch)}`
      );
      parentCommitSha = refData.object.sha;
      const commitData = await ghApiFetch<{ tree: { sha: string } }>(
        token,
        `${repoApi}/git/commits/${parentCommitSha}`
      );
      baseTreeSha = commitData.tree.sha;
    } catch {
      const seed = sanitizedFiles[0];
      const seedBase64 = seed.isBinary ? extractRawBase64(seed.content) : utf8ToBase64(seed.content);
      const initRes = await ghApiFetch<{ commit: { sha: string } }>(
        token,
        `${repoApi}/contents/${seed.path.split('/').map(encodeURIComponent).join('/')}`,
        {
          method: 'PUT',
          body: JSON.stringify({
            message: commitMsg,
            content: seedBase64,
            branch: targetBranch,
          }),
        }
      );
      parentCommitSha = initRes.commit.sha;
      const commitData = await ghApiFetch<{ tree: { sha: string } }>(
        token,
        `${repoApi}/git/commits/${parentCommitSha}`
      );
      baseTreeSha = commitData.tree.sha;
    }

    const treeItems = await Promise.all(
      sanitizedFiles.map(async (file) => {
        const contentBase64 = file.isBinary
          ? extractRawBase64(file.content)
          : utf8ToBase64(file.content);

        const blob = await ghApiFetch<{ sha: string }>(token, `${repoApi}/git/blobs`, {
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

    const newTree = await ghApiFetch<{ sha: string }>(token, `${repoApi}/git/trees`, {
      method: 'POST',
      body: JSON.stringify({
        base_tree: baseTreeSha,
        tree: treeItems,
      }),
    });

    const newCommit = await ghApiFetch<{ sha: string; html_url: string }>(
      token,
      `${repoApi}/git/commits`,
      {
        method: 'POST',
        body: JSON.stringify({
          message: commitMsg,
          tree: newTree.sha,
          parents: parentCommitSha ? [parentCommitSha] : [],
        }),
      }
    );

    await ghApiFetch(token, `${repoApi}/git/refs/heads/${encodeURIComponent(targetBranch)}`, {
      method: 'PATCH',
      body: JSON.stringify({
        sha: newCommit.sha,
        force: false,
      }),
    });

    const repoUrl = `https://github.com/${targetOwner}/${repoName}`;
    res.json({
      owner: targetOwner,
      repo: repoName,
      branch: targetBranch,
      commitSha: newCommit.sha,
      commitUrl: newCommit.html_url,
      repoUrl,
      vercelImportUrl: `https://vercel.com/new/import?s=${encodeURIComponent(repoUrl)}`,
      uploadedFiles: sanitizedFiles.map((f) => f.path),
      veidTimestamp,
      veidCode,
    });
  } catch (err) {
    console.error('GitHub push error:', err);
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Errore durante il caricamento su GitHub.',
    });
  }
});

// 7. Stateless in-memory React / TypeScript / Vite live preview bundler
app.post('/api/preview/bundle', async (req, res) => {
  try {
    const body = req.body as {
      projectName?: unknown;
      files?: unknown;
      skipServerAssets?: unknown;
    };
    const projectName =
      typeof body?.projectName === 'string' && body.projectName.trim()
        ? body.projectName.trim().slice(0, 120)
        : 'Anteprima App';
    const rawFiles = Array.isArray(body?.files) ? (body.files as PreviewInputFile[]) : [];
    const result = await bundleReactPreview(projectName, rawFiles, {
      skipServerAssets: Boolean(body?.skipServerAssets),
    });
    res.json(result);
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Errore compilazione anteprima.',
      warnings: [],
      stubbedPackages: [],
      durationMs: 0,
    });
  }
});

// 8. Safe read-only allowlisted source snapshot so Studio Codice can analyze and upgrade PatchStudio itself with Gemini
const SELF_SOURCE_ROOT_FILES = new Set([
  'index.html',
  'package.json',
  'tsconfig.json',
  'vite.config.ts',
  'vite.single.config.ts',
  'vercel.json',
  'metadata.json',
  'server.ts',
  '.env.example',
  'VERCEL_FIX_OK.md',
  'VEid',
  'public/manifest.json',
  'public/sw.js',
  'public/icon.svg',
]);
const SELF_SOURCE_BINARY_FILES: Array<{ path: string; mimeType: string }> = [
  { path: 'public/pwa-192x192.png', mimeType: 'image/png' },
  { path: 'public/pwa-512x512.png', mimeType: 'image/png' },
  { path: 'public/pwa-maskable-512x512.png', mimeType: 'image/png' },
  { path: 'public/apple-touch-icon.png', mimeType: 'image/png' },
];
const SELF_SOURCE_DIRS = ['src', 'server', 'api'];
const SELF_SOURCE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|css|html|json|md|svg)$/i;
const SELF_SOURCE_SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'dist-single',
  '.git',
  '.aistudio',
  '.system_generated',
  '.tempmediastorage',
]);
const MAX_SELF_FILE_BYTES = 400 * 1024;
const MAX_SELF_FILES = 220;

app.get('/api/self/source', async (_req, res) => {
  const rootDir = path.resolve(process.cwd());
  const collected: Array<{
    path: string;
    content: string;
    sizeBytes: number;
    updatedAt: number;
    isBinary?: boolean;
    mimeType?: string;
  }> = [];

  const tryReadFile = async (relPath: string) => {
    if (collected.length >= MAX_SELF_FILES) return;
    const normalized = relPath.replace(/\\/g, '/');
    const resolved = path.resolve(rootDir, normalized);
    if (!resolved.startsWith(rootDir + path.sep)) return;
    try {
      const stat = await fs.stat(resolved);
      if (!stat.isFile() || stat.size > MAX_SELF_FILE_BYTES) return;
      const content = await fs.readFile(resolved, 'utf8');
      collected.push({
        path: normalized,
        content,
        sizeBytes: stat.size,
        updatedAt: Math.floor(stat.mtimeMs),
      });
    } catch {
      // skip unreadable or missing optional files
    }
  };

  const tryReadBinaryFile = async (relPath: string, mimeType: string) => {
    if (collected.length >= MAX_SELF_FILES) return;
    const normalized = relPath.replace(/\\/g, '/');
    const resolved = path.resolve(rootDir, normalized);
    if (!resolved.startsWith(rootDir + path.sep)) return;
    try {
      const stat = await fs.stat(resolved);
      if (!stat.isFile() || stat.size > MAX_SELF_FILE_BYTES) return;
      const buffer = await fs.readFile(resolved);
      collected.push({
        path: normalized,
        content: `data:${mimeType};base64,${buffer.toString('base64')}`,
        isBinary: true,
        mimeType,
        sizeBytes: stat.size,
        updatedAt: Math.floor(stat.mtimeMs),
      });
    } catch {
      // skip unreadable or missing optional binary files
    }
  };

  const walkDir = async (relDir: string) => {
    if (collected.length >= MAX_SELF_FILES) return;
    const resolvedDir = path.resolve(rootDir, relDir);
    if (!resolvedDir.startsWith(rootDir + path.sep)) return;
    let entries;
    try {
      entries = await fs.readdir(resolvedDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (collected.length >= MAX_SELF_FILES) break;
      if (entry.name.startsWith('.')) continue;
      const childRel = path.posix.join(relDir, entry.name);
      if (entry.isDirectory()) {
        if (SELF_SOURCE_SKIP_DIRS.has(entry.name)) continue;
        await walkDir(childRel);
      } else if (entry.isFile() && SELF_SOURCE_EXT.test(entry.name)) {
        await tryReadFile(childRel);
      }
    }
  };

  try {
    for (const rootFile of SELF_SOURCE_ROOT_FILES) {
      await tryReadFile(rootFile);
    }
    for (const binFile of SELF_SOURCE_BINARY_FILES) {
      await tryReadBinaryFile(binFile.path, binFile.mimeType);
    }
    for (const dir of SELF_SOURCE_DIRS) {
      await walkDir(dir);
    }
    collected.sort((a, b) => a.path.localeCompare(b.path));
    res.json({ ok: true, name: 'PatchStudio', files: collected });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Errore lettura sorgenti dell’app.',
    });
  }
});

async function startServer() {
  const port = Number(process.env['PORT'] || 3000);

  // Ensure compliant PWA headers on both dev and Node production server
  app.use((req, res, next) => {
    if (req.path === '/sw.js') {
      res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
      res.setHeader('Service-Worker-Allowed', '/');
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    } else if (req.path === '/manifest.json') {
      res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    }
    next();
  });

  if (process.env['NODE_ENV'] !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve('dist');
    app.use(express.static(distPath));
    app.get(/.*/, (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }
  app.listen(port, '0.0.0.0', () => {
    console.log(`PatchStudio server listening on http://0.0.0.0:${port}`);
  });
}

startServer();
