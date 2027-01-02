import { GitHubConfig, GitHubRepoSummary, GitHubUser, Project } from '../types';
import {
  createGitHubRepo,
  formatVeidDigits,
  getGitHubRepo,
  pushFilesToGitHub,
} from '../utils/githubSync';
import { GitHubSuccessInfo, QueuedFilesPreview } from './githubViewHelpers';

interface PublishGitHubArgs {
  authMode: 'oauth' | 'token';
  user: GitHubUser;
  project: Project;
  config: GitHubConfig;
  repoName: string;
  repos: GitHubRepoSummary[];
  activeToken: string;
  queuedFilesPreview: QueuedFilesPreview;
  isMounted: () => boolean;
  onProgressMsg: (msg: string) => void;
  onUploadingLog: (paths: string[]) => void;
  onRepoCreated: (repo: GitHubRepoSummary) => void;
}

export interface PublishGitHubResult {
  nextConfig: GitHubConfig;
  successInfo: GitHubSuccessInfo;
  uploadedLog: string[];
}

export async function executeGitHubPublish({
  authMode,
  user,
  project,
  config,
  repoName,
  repos,
  activeToken,
  queuedFilesPreview,
  isMounted,
  onProgressMsg,
  onUploadingLog,
  onRepoCreated,
}: PublishGitHubArgs): Promise<PublishGitHubResult> {
  if (authMode === 'oauth') {
    onProgressMsg(`Caricamento ${queuedFilesPreview.items.length} file su GitHub (incluso VEid)...`);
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
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      throw new Error(
        'Server OAuth non attivo su questo deploy: usa il token GitHub per pubblicare.'
      );
    }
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

    return {
      nextConfig: {
        ...config,
        owner: data.owner || user.login,
        repo: data.repo || repoName,
        branch: data.branch || 'main',
        lastCommitSha: data.commitSha,
        lastCommitUrl: data.commitUrl,
        lastPushedAt: Date.now(),
      },
      uploadedLog: confirmedFiles,
      successInfo: {
        commitUrl: data.commitUrl,
        repoUrl: data.repoUrl,
        vercelImportUrl: data.vercelImportUrl,
        uploadedFiles: confirmedFiles,
        veidTimestamp: confirmedVeidTs,
        veidCode: confirmedVeidCode,
      },
    };
  }

  let targetOwner = config.owner.trim() || user.login;
  let targetRepo = repoName;
  let targetBranch = config.branch.trim() || 'main';
  const existingLocal = repos.find((r) => r.name.toLowerCase() === repoName.toLowerCase());
  const existingRepo = existingLocal || (await getGitHubRepo(activeToken, targetOwner, repoName));

  if (existingRepo) {
    targetOwner = existingRepo.owner.login;
    targetRepo = existingRepo.name;
    targetBranch = existingRepo.default_branch || targetBranch;
  } else {
    onProgressMsg('Creo il nuovo repository su GitHub...');
    const created = await createGitHubRepo(
      activeToken,
      repoName,
      project.description,
      config.isPrivate
    );
    targetOwner = created.owner.login;
    targetRepo = created.name;
    targetBranch = created.default_branch || 'main';
    onRepoCreated(created);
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
    if (!isMounted()) return;
    if (pendingProgressMsg) onProgressMsg(pendingProgressMsg);
    onUploadingLog(Array.from(uploadedSet));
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

  return {
    nextConfig: {
      ...config,
      owner: targetOwner,
      repo: repoName,
      branch: targetBranch,
      lastCommitSha: result.commitSha,
      lastCommitUrl: result.commitUrl,
      lastPushedAt: Date.now(),
    },
    uploadedLog: Array.from(uploadedSet),
    successInfo: {
      commitUrl: result.commitUrl,
      repoUrl: result.repoUrl,
      vercelImportUrl: result.vercelImportUrl,
      uploadedFiles: result.uploadedFiles,
      veidTimestamp: result.veidTimestamp,
      veidCode: result.veidCode,
    },
  };
}
