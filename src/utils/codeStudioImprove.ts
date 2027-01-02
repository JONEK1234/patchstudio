import { ProjectFile } from '../types';
import { formatBytes, isPastedAssetDumpPath, uniqueList, type ProjectStudyReport } from './codeStudioTypes';

export type ImprovementActionKind =
  | 'remove-noise'
  | 'remove-duplicates'
  | 'remove-pasted-txt'
  | 'remove-duplicate-images'
  | 'remove-unused-images'
  | 'harden-gitignore'
  | 'fix-index-html'
  | 'firestore-auth-guide'
  | 'split-large-files';

export interface ImprovementStep {
  id: string;
  kind: ImprovementActionKind;
  order: number;
  title: string;
  summary: string;
  effort: 'automatico' | 'guidato' | 'editor';
  severity: 'high' | 'medium' | 'info';
  impactLabel: string;
  targetPaths: string[];
  canAutoApply: boolean;
  requiresConfirm?: boolean;
  selectablePaths?: boolean;
  detailLines: string[];
  focusFile?: string;
  microPrompt?: string;
  largeFiles?: Array<{ path: string; lines: number; tokens: number }>;
  suggestedContent?: string;
}

export interface ImprovementApplyResult {
  nextFiles: ProjectFile[];
  changedPaths: string[];
  removedPaths: string[];
  summary: string;
}

const RECOMMENDED_GITIGNORE_ENTRIES = [
  'node_modules/',
  'dist/',
  'build/',
  '.env',
  '.env.local',
  '.env.*.local',
  '.aistudio/',
  '.tempMediaStorage/',
  '*.log',
  '.DS_Store',
];

export function computeMissingGitignoreEntries(files: ProjectFile[]): {
  filePath: string;
  existingContent: string;
  missing: string[];
  nextContent: string;
} {
  const existing = files.find(
    (f) => f.path.replace(/\\/g, '/').toLowerCase() === '.gitignore' && !f.isBinary
  );
  const existingContent = existing?.content ?? '';
  const presentLines = new Set(
    existingContent
      .split(/\r?\n/)
      .map((l) => l.trim().replace(/\/+$/, ''))
      .filter((l) => l && !l.startsWith('#'))
  );

  const missing = RECOMMENDED_GITIGNORE_ENTRIES.filter((entry) => {
    const clean = entry.replace(/\/+$/, '');
    if (presentLines.has(clean)) return false;
    // Treat .env.* as satisfied if exact pattern or wildcard is already present
    if (clean === '.env.local' && presentLines.has('.env*')) return false;
    return true;
  });

  const blockHeader = '# Aggiunte consigliate da PatchStudio';
  const baseTrimmed = existingContent.replace(/\s+$/, '');
  const nextContent =
    missing.length === 0
      ? existingContent
      : baseTrimmed
        ? `${baseTrimmed}\n\n${blockHeader}\n${missing.join('\n')}\n`
        : `${blockHeader}\n${missing.join('\n')}\n`;

  return {
    filePath: existing?.path || '.gitignore',
    existingContent,
    missing,
    nextContent,
  };
}

export function computeIndexHtmlImprovements(files: ProjectFile[]): {
  filePath: string;
  issues: string[];
  nextContent: string;
} | null {
  const indexFile = files.find(
    (f) =>
      f.path.replace(/\\/g, '/').toLowerCase() === 'index.html' &&
      !f.isBinary
  );
  if (!indexFile) return null;

  let html = indexFile.content;
  const issues: string[] = [];

  if (!/<html[^>]*\blang=["'][^"']+["']/i.test(html) && /<html\b/i.test(html)) {
    html = html.replace(/<html\b([^>]*)>/i, '<html lang="it"$1>');
    issues.push('Aggiungi lang="it" al tag <html>');
  }

  const headInjections: string[] = [];
  if (!/<meta[^>]*charset=/i.test(html)) {
    headInjections.push('  <meta charset="UTF-8" />');
    issues.push('Aggiungi <meta charset="UTF-8" />');
  }
  if (!/<meta[^>]*name=["']viewport["']/i.test(html)) {
    headInjections.push(
      '  <meta name="viewport" content="width=device-width, initial-scale=1.0" />'
    );
    issues.push('Aggiungi meta viewport per mobile');
  }
  if (!/<title[^>]*>[^<]+<\/title>/i.test(html)) {
    headInjections.push('  <title>La mia App</title>');
    issues.push('Aggiungi <title> di base');
  }

  if (headInjections.length > 0) {
    if (/<head[^>]*>/i.test(html)) {
      html = html.replace(/<head[^>]*>/i, (match) => `${match}\n${headInjections.join('\n')}`);
    } else if (/<html[^>]*>/i.test(html)) {
      html = html.replace(/<html[^>]*>/i, (match) => `${match}\n<head>\n${headInjections.join('\n')}\n</head>`);
    }
  }

  if (issues.length === 0) return null;
  return {
    filePath: indexFile.path,
    issues,
    nextContent: html,
  };
}

/**
 * Generates a clean, authenticated Firestore rules starter tailored to the detected rule paths.
 * Never overwrites user files automatically — intended for explicit preview & approval.
 */
export function buildSuggestedFirestoreRules(report: ProjectStudyReport): string {
  const uniquePaths = Array.from(
    new Set(
      (report.database.unauthenticatedRulePaths?.length
        ? report.database.unauthenticatedRulePaths
        : report.database.rulePaths
      )
        .map((p) => p.trim())
        .filter((p) => p && !/^\/databases\b/i.test(p))
    )
  );

  const lines: string[] = [
    `rules_version = '2';`,
    `service cloud.firestore {`,
    `  match /databases/{database}/documents {`,
    `    function isSignedIn() {`,
    `      return request.auth != null;`,
    `    }`,
    ``,
    `    function isOwner(ownerId) {`,
    `      return isSignedIn() && request.auth.uid == ownerId;`,
    `    }`,
    ``,
    `    function ownsIncoming() {`,
    `      return isSignedIn() && request.resource.data.ownerId == request.auth.uid;`,
    `    }`,
    ``,
    `    function ownsExisting() {`,
    `      return isSignedIn() && resource.data.ownerId == request.auth.uid;`,
    `    }`,
    ``,
  ];

  if (uniquePaths.length === 0) {
    lines.push(
      `    match /users/{userId} {`,
      `      allow read, write: if isOwner(userId);`,
      `    }`,
      ``
    );
  } else {
    for (const rawPath of uniquePaths.slice(0, 12)) {
      const normalized = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
      if (/\/users\/\{([^}]+)\}$/i.test(normalized)) {
        const param = /\/users\/\{([^}]+)\}$/i.exec(normalized)?.[1] || 'userId';
        lines.push(
          `    match ${normalized} {`,
          `      allow read, write: if isOwner(${param});`,
          `    }`,
          ``
        );
      } else {
        const hasIdParam = /\{[^}]+\}/.test(normalized);
        const matchLine = hasIdParam ? normalized : `${normalized.replace(/\/$/, '')}/{docId}`;
        lines.push(
          `    match ${matchLine} {`,
          `      allow get, list: if ownsExisting();`,
          `      allow create: if ownsIncoming();`,
          `      allow update, delete: if ownsExisting() && request.resource.data.ownerId == resource.data.ownerId;`,
          `    }`,
          ``
        );
      }
    }
  }

  lines.push(
    `    // Blocca tutto ciò che non è esplicitamente autorizzato`,
    `    match /{document=**} {`,
    `      allow read, write: if false;`,
    `    }`,
    `  }`,
    `}`,
    ``
  );

  return lines.join('\n');
}

/**
 * Builds an ordered, actionable, 100% local improvement plan ("poco poco")
 * so users can clean, harden, and improve ANY project right inside Studio Codice.
 */
export function buildImprovementPlan(
  report: ProjectStudyReport,
  rawFiles: ProjectFile[]
): ImprovementStep[] {
  const steps: ImprovementStep[] = [];
  let order = 1;

  // 1. Noise / generated / lock files
  const noiseFiles = report.files.filter((f) => f.isNoise);
  if (noiseFiles.length > 0) {
    const noiseTokens = noiseFiles.reduce((sum, f) => sum + f.tokens, 0);
    const noiseBytes = noiseFiles.reduce((sum, f) => sum + f.sizeBytes, 0);
    steps.push({
      id: 'step-remove-noise',
      kind: 'remove-noise',
      order: order++,
      title: `Rimuovi ${noiseFiles.length} file di rumore o generati`,
      summary:
        'Elimina lockfile, cache interne, bundle buildati e file generati che non contengono la logica della tua app e gonfiano il progetto.',
      effort: 'automatico',
      severity: report.stats.savedPercent >= 25 ? 'high' : 'medium',
      impactLabel: `-${noiseFiles.length} file · -${noiseTokens.toLocaleString('it-IT')} tok · -${formatBytes(noiseBytes)}`,
      targetPaths: noiseFiles.map((f) => f.path),
      canAutoApply: true,
      selectablePaths: true,
      detailLines: noiseFiles.slice(0, 6).map((f) => `${f.path} (${formatBytes(f.sizeBytes)})`),
    });
  }

  // 2. Exact duplicate text files
  const dupText = report.files.filter((f) => !f.isBinary && !f.isNoise && Boolean(f.duplicateOf));
  if (dupText.length > 0) {
    const dupTokens = dupText.reduce((sum, f) => sum + f.tokens, 0);
    steps.push({
      id: 'step-remove-duplicates',
      kind: 'remove-duplicates',
      order: order++,
      title: `Rimuovi ${dupText.length} file di testo duplicati`,
      summary:
        'Questi file hanno contenuto identico a un altro file principale che viene mantenuto intatto.',
      effort: 'automatico',
      severity: 'info',
      impactLabel: `-${dupText.length} file · -${dupTokens.toLocaleString('it-IT')} tok`,
      targetPaths: dupText.map((f) => f.path),
      canAutoApply: true,
      selectablePaths: true,
      detailLines: dupText.slice(0, 6).map((f) => `${f.path} (= ${f.duplicateOf})`),
    });
  }

  // 3. Unreferenced pasted .txt attachments
  const pastedTxt = report.files.filter(
    (f) => !f.isBinary && !f.isNoise && !f.duplicateOf && Boolean(f.excludedByDefault) && isPastedAssetDumpPath(f.path)
  );
  if (pastedTxt.length > 0) {
    const dumpTokens = pastedTxt.reduce((sum, f) => sum + f.tokens, 0);
    steps.push({
      id: 'step-remove-pasted-txt',
      kind: 'remove-pasted-txt',
      order: order++,
      title: `Pulisci ${pastedTxt.length} allegati .txt non usati`,
      summary:
        'Sono appunti o testi incollati in assets/aistudio che il codice non importa mai. Puoi rimuoverli tutti o sceglierne uno alla volta.',
      effort: 'automatico',
      severity: dumpTokens > 5000 ? 'medium' : 'info',
      impactLabel: `-${pastedTxt.length} file · -${dumpTokens.toLocaleString('it-IT')} tok`,
      targetPaths: pastedTxt.map((f) => f.path),
      canAutoApply: true,
      selectablePaths: true,
      detailLines: pastedTxt.slice(0, 6).map((f) => `${f.path} (~${f.tokens.toLocaleString('it-IT')} tok)`),
    });
  }

  // 4. Duplicate images
  const dupImages = report.images.filter((img) => Boolean(img.duplicateOf));
  if (dupImages.length > 0) {
    const bytes = dupImages.reduce((sum, i) => sum + i.sizeBytes, 0);
    steps.push({
      id: 'step-remove-dup-images',
      kind: 'remove-duplicate-images',
      order: order++,
      title: `Rimuovi ${dupImages.length} immagini duplicate`,
      summary:
        'Immagini identiche byte per byte ad altre già presenti. La copia usata nel codice resta al suo posto.',
      effort: 'automatico',
      severity: 'info',
      impactLabel: `-${dupImages.length} img · -${formatBytes(bytes)}`,
      targetPaths: dupImages.map((i) => i.path),
      canAutoApply: true,
      requiresConfirm: true,
      selectablePaths: true,
      detailLines: dupImages.slice(0, 6).map((i) => `${i.path} (= ${i.duplicateOf})`),
    });
  }

  // 5. Unreferenced images
  const unusedImages = report.images.filter((img) => img.isUnused && !img.duplicateOf);
  if (unusedImages.length > 0) {
    const bytes = unusedImages.reduce((sum, i) => sum + i.sizeBytes, 0);
    steps.push({
      id: 'step-remove-unused-images',
      kind: 'remove-unused-images',
      order: order++,
      title: `Rivedi ed elimina ${unusedImages.length} immagini non riferite`,
      summary:
        'Non compaiono citate nel codice sorgente. Controlla nella lista prima di confermare (alcune potrebbero servire per icone esterne o nomi dinamici).',
      effort: 'automatico',
      severity: bytes > 1024 * 1024 ? 'medium' : 'info',
      impactLabel: `-${unusedImages.length} img · -${formatBytes(bytes)}`,
      targetPaths: unusedImages.map((i) => i.path),
      canAutoApply: true,
      requiresConfirm: true,
      selectablePaths: true,
      detailLines: unusedImages.slice(0, 6).map((i) => `${i.path} (${formatBytes(i.sizeBytes)})`),
    });
  }

  // 6. Harden .gitignore
  const gitignorePlan = computeMissingGitignoreEntries(rawFiles);
  if (gitignorePlan.missing.length > 0 && rawFiles.length >= 2) {
    steps.push({
      id: 'step-harden-gitignore',
      kind: 'harden-gitignore',
      order: order++,
      title: 'Completa .gitignore con le esclusioni sicure',
      summary:
        'Evita di caricare per sbaglio chiavi .env, node_modules, cartelle temporanee o build pesanti quando salvi su GitHub.',
      effort: 'automatico',
      severity: 'info',
      impactLabel: `+${gitignorePlan.missing.length} regole in ${gitignorePlan.filePath}`,
      targetPaths: [gitignorePlan.filePath],
      canAutoApply: true,
      focusFile: gitignorePlan.filePath,
      detailLines: gitignorePlan.missing,
    });
  }

  // 7. Safe index.html quick fixes
  const indexPlan = computeIndexHtmlImprovements(rawFiles);
  if (indexPlan) {
    steps.push({
      id: 'step-fix-index-html',
      kind: 'fix-index-html',
      order: order++,
      title: 'Completa i tag essenziali in index.html',
      summary:
        'Aggiunge in modo sicuro lingua, codifica UTF-8, viewport mobile o titolo mancante senza toccare il resto della pagina.',
      effort: 'automatico',
      severity: 'info',
      impactLabel: `${indexPlan.issues.length} correzioni in ${indexPlan.filePath}`,
      targetPaths: [indexPlan.filePath],
      canAutoApply: true,
      focusFile: indexPlan.filePath,
      detailLines: indexPlan.issues,
    });
  }

  // 8. Firestore rules guided hardening (never auto-overwrite silently!)
  if (report.database.openRulesDetected || report.database.hasCapabilityKeyIssue) {
    const rulesFile = report.files.find((f) => f.extension === 'rules' && !f.isBinary);
    const rulesPath = rulesFile?.path || 'firestore.rules';
    steps.push({
      id: 'step-firestore-auth',
      kind: 'firestore-auth-guide',
      order: order++,
      title: 'Rafforza le regole Firestore con request.auth',
      summary:
        'Sono stati rilevati accessi aperti o chiavi statiche senza verifica dell’utente autenticato. Controlla, modifica se serve e applica la bozza sicura qui dentro.',
      effort: 'guidato',
      severity: 'high',
      impactLabel: rulesPath,
      targetPaths: [rulesPath],
      canAutoApply: false,
      focusFile: rulesPath,
      suggestedContent: buildSuggestedFirestoreRules(report),
      detailLines: report.database.unauthenticatedRulePaths?.slice(0, 6) || [],
      microPrompt: `Aggiorna SOLO il file ${rulesPath} per sostituire chiavi statiche o regole aperte con verifiche request.auth e proprietà ownerId. Mantieni invariati i nomi dei campi e spiega in 3 righe cosa cambia nel client.`,
    });
  }

  // 9. Oversized source files (>500 lines) — split/refactor one at a time
  const largeFiles = report.files
    .filter((f) => !f.isBinary && !f.isNoise && (f.category === 'code' || f.category === 'ui') && f.lines > 500)
    .sort((a, b) => b.lines - a.lines);

  if (largeFiles.length > 0) {
    const top = largeFiles[0];
    steps.push({
      id: 'step-split-large',
      kind: 'split-large-files',
      order: order++,
      title: `Snellisci ${largeFiles.length} file troppo lunghi (>500 righe)`,
      summary:
        'Puoi aprirli uno per uno nell’editor rapido qui dentro per rimuovere codice inutile oppure copiare un mini-prompt mirato su un singolo file.',
      effort: 'editor',
      severity: 'medium',
      impactLabel: `Top: ${top.path} (${top.lines.toLocaleString('it-IT')} righe)`,
      targetPaths: largeFiles.map((f) => f.path),
      canAutoApply: false,
      focusFile: top.path,
      largeFiles: largeFiles.slice(0, 12).map((f) => ({
        path: f.path,
        lines: f.lines,
        tokens: f.tokens,
      })),
      detailLines: largeFiles
        .slice(0, 6)
        .map((f) => `${f.path} — ${f.lines.toLocaleString('it-IT')} righe`),
      microPrompt: `Suddividi SOLO il file ${top.path} (${top.lines} righe) in 2 o 3 moduli più leggibili senza cambiare il comportamento visivo o i dati salvati.`,
    });
  }

  return steps;
}

/**
 * Pure deterministic file transformer for Studio Codice safe cleanups and micro-fixes.
 * Never mutates the incoming array or file objects.
 */
