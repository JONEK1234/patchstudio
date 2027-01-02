import { ProjectFile } from '../types';
import { estimateTokens } from './patchEngine';
import { analyzeProjectFiles } from './codeStudioAnalyze';
import {
  buildSuggestedFirestoreRules, computeIndexHtmlImprovements, computeMissingGitignoreEntries,
  type ImprovementActionKind, type ImprovementApplyResult,
} from './codeStudioImprove';
import { isPastedAssetDumpPath, type ProjectStudyReport } from './codeStudioTypes';

export function applyImprovementToFiles(
  files: ProjectFile[],
  kind: ImprovementActionKind,
  selectedPaths?: string[]
): ImprovementApplyResult {
  const now = Date.now();
  const report = analyzeProjectFiles('temp', files);
  const selectedSet = selectedPaths && selectedPaths.length > 0 ? new Set(selectedPaths) : null;

  const removeMatching = (paths: string[], labelPrefix: string): ImprovementApplyResult => {
    const toRemove = new Set(
      selectedSet ? paths.filter((p) => selectedSet.has(p)) : paths
    );
    if (toRemove.size === 0) {
      return {
        nextFiles: files,
        changedPaths: [],
        removedPaths: [],
        summary: 'Nessun file selezionato da rimuovere.',
      };
    }
    const nextFiles = files.filter((f) => !toRemove.has(f.path));
    const removedPaths = Array.from(toRemove);
    return {
      nextFiles,
      changedPaths: removedPaths,
      removedPaths,
      summary: `${labelPrefix}: rimossi ${removedPaths.length} file`,
    };
  };

  if (kind === 'remove-noise') {
    const paths = report.files.filter((f) => f.isNoise).map((f) => f.path);
    return removeMatching(paths, 'Pulizia file di rumore');
  }

  if (kind === 'remove-duplicates') {
    const paths = report.files
      .filter((f) => !f.isBinary && !f.isNoise && Boolean(f.duplicateOf))
      .map((f) => f.path);
    return removeMatching(paths, 'Rimozione duplicati di testo');
  }

  if (kind === 'remove-pasted-txt') {
    const paths = report.files
      .filter(
        (f) =>
          !f.isBinary &&
          !f.isNoise &&
          !f.duplicateOf &&
          Boolean(f.excludedByDefault) &&
          isPastedAssetDumpPath(f.path)
      )
      .map((f) => f.path);
    return removeMatching(paths, 'Pulizia allegati .txt');
  }

  if (kind === 'remove-duplicate-images') {
    const paths = report.images.filter((i) => Boolean(i.duplicateOf)).map((i) => i.path);
    return removeMatching(paths, 'Rimozione immagini duplicate');
  }

  if (kind === 'remove-unused-images') {
    const paths = report.images
      .filter((i) => i.isUnused && !i.duplicateOf)
      .map((i) => i.path);
    return removeMatching(paths, 'Rimozione immagini non riferite');
  }

  if (kind === 'harden-gitignore') {
    const plan = computeMissingGitignoreEntries(files);
    if (plan.missing.length === 0) {
      return {
        nextFiles: files,
        changedPaths: [],
        removedPaths: [],
        summary: '.gitignore già completo.',
      };
    }
    const exists = files.some((f) => f.path === plan.filePath);
    const nextFiles = exists
      ? files.map((f) =>
          f.path === plan.filePath
            ? { ...f, content: plan.nextContent, sizeBytes: plan.nextContent.length, updatedAt: now }
            : f
        )
      : [
          ...files,
          {
            path: plan.filePath,
            content: plan.nextContent,
            sizeBytes: plan.nextContent.length,
            updatedAt: now,
          },
        ];
    return {
      nextFiles,
      changedPaths: [plan.filePath],
      removedPaths: [],
      summary: `Aggiornato ${plan.filePath} (+${plan.missing.length} regole)`,
    };
  }

  if (kind === 'fix-index-html') {
    const plan = computeIndexHtmlImprovements(files);
    if (!plan) {
      return {
        nextFiles: files,
        changedPaths: [],
        removedPaths: [],
        summary: 'index.html è già completo.',
      };
    }
    const nextFiles = files.map((f) =>
      f.path === plan.filePath
        ? { ...f, content: plan.nextContent, sizeBytes: plan.nextContent.length, updatedAt: now }
        : f
    );
    return {
      nextFiles,
      changedPaths: [plan.filePath],
      removedPaths: [],
      summary: `Ottimizzato ${plan.filePath} (${plan.issues.length} correzioni)`,
    };
  }

  return {
    nextFiles: files,
    changedPaths: [],
    removedPaths: [],
    summary: 'Questa azione richiede conferma guidata o modifica manuale.',
  };
}

/**
 * Computes a transparent 0–100 health score that updates live as the user cleans/improves the project.
 */
export interface HealthScoreResult {
  score: number;
  label: string;
}

export function calculateHealthScore(
  report: ProjectStudyReport,
  rawFiles: ProjectFile[]
): HealthScoreResult {
  if (report.stats.totalFiles === 0) return { score: 0, label: 'Vuoto' };

  let score = 100;
  // Noise files penalty (up to -22)
  if (report.stats.noiseFiles > 0) {
    const ratio = report.stats.noiseFiles / Math.max(1, report.stats.totalFiles);
    score -= Math.min(22, Math.round(ratio * 45) + 4);
  }
  // Duplicates & unreferenced pasted .txt penalty (up to -12)
  const pastedCount = report.files.filter(
    (f) => !f.isBinary && !f.isNoise && !f.duplicateOf && Boolean(f.excludedByDefault) && isPastedAssetDumpPath(f.path)
  ).length;
  score -= Math.min(6, report.stats.duplicateFiles * 2);
  score -= Math.min(8, pastedCount);

  // Unused / duplicate images (up to -10)
  const unusedImgCount = report.images.filter((i) => i.isUnused && !i.duplicateOf).length;
  score -= Math.min(6, unusedImgCount);
  score -= Math.min(4, report.stats.duplicateImages * 2);

  // Security rules issues (heavy penalty)
  if (report.database.openRulesDetected) score -= 24;
  else if (report.database.hasCapabilityKeyIssue) score -= 18;

  // Hardcoded API key warning
  if (report.audit.some((a) => a.title.includes('Possibile chiave API'))) {
    score -= 20;
  }

  // Missing .gitignore or index.html basics (small)
  if (computeMissingGitignoreEntries(rawFiles).missing.length > 0 && rawFiles.length >= 2) {
    score -= 5;
  }
  if (computeIndexHtmlImprovements(rawFiles)) {
    score -= 4;
  }

  // Monolithic files >500 lines (up to -15)
  const largeCount = report.files.filter(
    (f) => !f.isBinary && !f.isNoise && (f.category === 'code' || f.category === 'ui') && f.lines > 500
  ).length;
  score -= Math.min(15, largeCount * 2);

  const clamped = Math.max(5, Math.min(100, score));
  const label =
    clamped >= 90
      ? 'Ottimo'
      : clamped >= 75
        ? 'Buono'
        : clamped >= 55
          ? 'Da rifinire'
          : 'Da migliorare';

  return { score: clamped, label };
}

/**
 * Estimates AI Studio pack token count in O(n) without allocating the full multi-megabyte pack string.
 */
export function estimatePackTokensFromReport(
  report: ProjectStudyReport,
  includedPaths: Set<string>,
  userGoal: string
): number {
  let total = 320 + estimateTokens(userGoal) + report.images.length * 14 + report.files.length * 8;
  for (let i = 0; i < report.files.length; i++) {
    const f = report.files[i];
    if (!f.isBinary && includedPaths.has(f.path)) {
      total += f.tokens + 18;
    }
  }
  return total;
}

/**
 * Estimates Gemini digest token count without building the full digest string on every render.
 */
export function estimateDigestTokensFromReport(
  report: ProjectStudyReport,
  userGoal: string
): number {
  const goalTokens = estimateTokens(userGoal);
  const stackTokens = report.stack.length * 4 + report.dependencies.length * 3;
  const auditTokens = report.audit.length * 28;
  const filesTokens = Math.min(report.files.length * 22, 2600);
  return 260 + goalTokens + stackTokens + auditTokens + filesTokens;
}
