import { GitHubConfig, GitHubRepoSummary, GitHubUser, Project } from '../types';

export const SESSION_CACHE_TTL_MS = 5 * 60 * 1000;
export const QUEUED_FILES_PREVIEW_LIMIT = 60;
export const DEFAULT_TOKEN_EXAMPLE =
  'CF2~AB404644~04B8::47114|26230|x302|44130|87168|x361|22250|76055|68143|75243|52075|x131|46195|x482|25241|17207|46245|49101|x414|79033|96195|x296|66082|44045|x224|77130|51038|39046|x350|19112|x757|39237|x133|55117|x291|21089|x898|75054|32171|x581|86132|x534|57048|12049|x710|21060|43030|x136|82027|68163|11160|28033|12163|76216|92093|x593|25050';

export interface CachedGitHubSession {
  authMode: 'oauth' | 'token';
  user: GitHubUser;
  repos: GitHubRepoSummary[];
  activeToken: string;
  oauthConfigured: boolean;
  cachedAt: number;
}

export interface GitHubSuccessInfo {
  commitUrl: string;
  repoUrl: string;
  vercelImportUrl: string;
  uploadedFiles: string[];
  veidTimestamp: string;
  veidCode: string;
}

export interface QueuedFileItem {
  path: string;
  tag: 'veid' | 'modified' | 'auto' | null;
}

export interface QueuedFilesPreview {
  items: QueuedFileItem[];
  modifiedCount: number;
  latestLabel: string | null;
}

// Session-level cache so returning to the "Pubblica" tab is instantaneous (0ms network wait)
let cachedGitHubSession: CachedGitHubSession | null = null;

export function getFreshGitHubSessionCache(): CachedGitHubSession | null {
  if (cachedGitHubSession && Date.now() - cachedGitHubSession.cachedAt < SESSION_CACHE_TTL_MS) {
    return cachedGitHubSession;
  }
  return null;
}

export function setGitHubSessionCache(next: CachedGitHubSession | null): void {
  cachedGitHubSession = next;
}

export function makeDefaultGitHubConfig(existing?: GitHubConfig): GitHubConfig {
  return (
    existing || {
      owner: '',
      repo: '',
      branch: 'main',
      isPrivate: false,
      commitMessage: 'Pubblicazione da PatchStudio',
      includeVercelJson: true,
      vercelUrl: '',
    }
  );
}

export function formatVeidRome(isoTs: string, rawCode: string): string {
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

export function buildQueuedFilesPreview(
  project: Project,
  includeVercelJson: boolean
): QueuedFilesPreview {
  const latestHistory =
    project.history && project.history.length > 0
      ? project.history.reduce((latest, entry) =>
          entry.timestamp > latest.timestamp ? entry : latest
        )
      : null;
  const modifiedSet = new Set(latestHistory?.filesChanged || []);

  const items: QueuedFileItem[] = [];
  const seen = new Set<string>();

  for (const f of project.files) {
    const lower = f.path.replace(/\\/g, '/').toLowerCase();
    if (
      f.path === 'VEid' ||
      seen.has(f.path) ||
      /(^|\/)(assets\/aistudio|\.aistudio|\.tempmediastorage|\.system_generated|__macosx|node_modules)(\/|$)/.test(lower) ||
      /^dist(-single)?(\/|$)/.test(lower)
    ) {
      continue;
    }
    seen.add(f.path);
    items.push({
      path: f.path,
      tag: modifiedSet.has(f.path) ? 'modified' : null,
    });
  }

  const hasRootIndex =
    seen.has('index.html') || Array.from(seen).some((p) => p.toLowerCase() === 'index.html');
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

  if (includeVercelJson && !seen.has('vercel.json')) {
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
}

const SECRET_RE =
  /(?:ghp_[a-zA-Z0-9]{20,}|github_pat_[a-zA-Z0-9_]{20,}|sk-[a-zA-Z0-9]{20,}|AKIA[0-9A-Z]{16})/;

export function findFlaggedSecretFiles(project: Project): string[] {
  return project.files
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
      return SECRET_RE.test(c);
    })
    .map((f) => f.path);
}
