import type { Express } from 'express';
import { SESSION_COOKIE_NAME, getSessionToken, isAllowedRequestOrigin } from './oauthHelpers.ts';
import {
  buildVercelConfigJson,
  extractRawBase64,
  ghApiFetch,
  isExcludedFromRepoPush,
  sanitizeRepoFilePath,
  utf8ToBase64,
} from './githubHelpers.ts';

export function registerGitHubPushRoute(app: Express): void {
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
    if (isExcludedFromRepoPush(cleanPath)) continue;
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
}
