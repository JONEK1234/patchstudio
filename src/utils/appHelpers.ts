import { PatchHistoryEntry, PatchPreviewItem, Project, ProjectFile } from '../types';
import { computeLineDiff } from './patchEngine';

export const MAX_HISTORY_BYTES = 12 * 1024 * 1024;
export const MAX_IMAGE_UPLOAD_BYTES = 6 * 1024 * 1024;

export function estimateFileListBytes(files: ProjectFile[]): number {
  let bytes = 0;
  for (let i = 0; i < files.length; i++) {
    bytes += files[i].content.length + files[i].path.length + 64;
  }
  return bytes;
}

export function appendBoundedHistory(
  existing: PatchHistoryEntry[],
  entry: PatchHistoryEntry,
  nextFiles: ProjectFile[]
): PatchHistoryEntry[] {
  const fileCount = nextFiles.length;
  const projectBytes = estimateFileListBytes(nextFiles);
  const maxEntries =
    fileCount > 50 || projectBytes > 4 * 1024 * 1024
      ? 2
      : fileCount > 20 || projectBytes > 1 * 1024 * 1024
        ? 4
        : 10;

  const combined = [...existing, entry];
  const kept: PatchHistoryEntry[] = [];
  let totalBytes = 0;

  for (let i = combined.length - 1; i >= 0 && kept.length < maxEntries; i--) {
    const item = combined[i];
    const itemBytes =
      estimateFileListBytes(item.snapshot) + estimateFileListBytes(item.previousSnapshot);
    if (kept.length > 0 && totalBytes + itemBytes > MAX_HISTORY_BYTES) {
      break;
    }
    totalBytes += itemBytes;
    kept.unshift(item);
  }
  return kept;
}

export function slugify(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'progetto'
  );
}

export function sortProjectFiles(files: ProjectFile[]): ProjectFile[] {
  return [...files].sort((a, b) =>
    a.path === 'index.html' ? -1 : b.path === 'index.html' ? 1 : a.path.localeCompare(b.path)
  );
}

export function buildHistoryDiffPreviewItems(entry: PatchHistoryEntry): PatchPreviewItem[] {
  const prevMap = new Map(entry.previousSnapshot.map((f) => [f.path, f]));
  const nextMap = new Map(entry.snapshot.map((f) => [f.path, f]));

  return entry.filesChanged.map((path, idx) => {
    const prevFile = prevMap.get(path);
    const nextFile = nextMap.get(path);
    const isBinary = Boolean(prevFile?.isBinary || nextFile?.isBinary);

    if (!nextFile) {
      const diff = !isBinary
        ? computeLineDiff(prevFile?.content ?? '', '')
        : { lines: [], additions: 0, deletions: 0 };
      return {
        id: `hist_diff_${idx}`,
        operation: { id: `hist_op_${idx}`, type: 'delete', path },
        status: 'ok',
        diffLines: diff.lines,
        additions: 0,
        deletions: diff.deletions,
      };
    }

    if (isBinary) {
      return {
        id: `hist_diff_${idx}`,
        operation: { id: `hist_op_${idx}`, type: prevFile ? 'overwrite' : 'create', path },
        status: 'ok',
        diffLines: [{ type: 'context', content: '(file binario / immagine)' }],
        additions: 0,
        deletions: 0,
      };
    }

    const diff = computeLineDiff(prevFile?.content ?? '', nextFile.content);
    return {
      id: `hist_diff_${idx}`,
      operation: {
        id: `hist_op_${idx}`,
        type: prevFile ? 'replace' : 'create',
        path,
      },
      status: 'ok',
      diffLines: diff.lines,
      additions: diff.additions,
      deletions: diff.deletions,
    };
  });
}

export function findMatchingProjectBySignature(
  projects: Project[],
  name: string,
  files: ProjectFile[]
): Project | undefined {
  const targetName = (name || '').trim().toLowerCase();
  const byName = projects
    .filter((p) => p.name.trim().toLowerCase() === targetName && targetName.length > 0)
    .sort((a, b) => (b.github.lastPushedAt || 0) - (a.github.lastPushedAt || 0));
  if (byName.length > 0) return byName[0];

  const extractPkgName = (list: ProjectFile[]): string => {
    const pkg = list.find((f) => !f.isBinary && f.path.toLowerCase() === 'package.json');
    if (!pkg) return '';
    try {
      const parsed = JSON.parse(pkg.content) as { name?: unknown };
      const raw = typeof parsed.name === 'string' ? parsed.name.trim().toLowerCase() : '';
      if (!raw || /^(app|my-app|vite-project|react-example|project|starter)$/.test(raw)) return '';
      return raw;
    } catch {
      return '';
    }
  };

  const incomingPkgName = extractPkgName(files);
  if (incomingPkgName) {
    const byPkg = projects
      .filter((p) => extractPkgName(p.files) === incomingPkgName)
      .sort((a, b) => (b.github.lastPushedAt || 0) - (a.github.lastPushedAt || 0));
    if (byPkg.length > 0) return byPkg[0];
  }

  const codePaths = (list: ProjectFile[]): Set<string> =>
    new Set(
      list
        .filter(
          (f) =>
            !f.isBinary && /^(src|server|api)\/|^index\.html$/i.test(f.path.replace(/\\/g, '/'))
        )
        .map((f) => f.path.replace(/\\/g, '/').toLowerCase())
    );

  const incomingPaths = codePaths(files);
  if (incomingPaths.size >= 5) {
    let bestProj: Project | undefined;
    let bestScore = 0;
    for (const p of projects) {
      const pPaths = codePaths(p.files);
      if (pPaths.size < 5) continue;
      let shared = 0;
      for (const path of incomingPaths) {
        if (pPaths.has(path)) shared++;
      }
      const minSize = Math.min(incomingPaths.size, pPaths.size);
      const ratio = shared / minSize;
      if (shared >= 5 && ratio >= 0.6) {
        const score = ratio * 100 + (p.github.lastPushedAt ? 20 : 0) + (p.github.repo ? 10 : 0);
        if (score > bestScore) {
          bestScore = score;
          bestProj = p;
        }
      }
    }
    if (bestProj) return bestProj;
  }

  return undefined;
}
