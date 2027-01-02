import { ProjectFile } from '../types';
import { getFileExtension, isInternalArtifactPath, isNoiseFilePath } from './smartSelect';
import {
  FILE_CATEGORY_META, RENDERABLE_IMAGE_EXTS, formatBytes,
  type AnalyzedFile, type ImageAssetInfo, type PackPreset, type ProjectStudyReport,
} from './codeStudioTypes';

export function getPresetIncludedPaths(
  report: ProjectStudyReport,
  preset: PackPreset
): Set<string> {
  const result = new Set<string>();
  const isEntryPath = (path: string) => {
    const p = path.replace(/\\/g, '/').toLowerCase();
    return (
      p === 'index.html' ||
      /^server\.(ts|js|mjs|cjs)$/.test(p) ||
      /^(src\/)?(main|app|types|index)\.(ts|tsx|js|jsx|css)$/.test(p) ||
      /^app\/(layout|page)\.(ts|tsx|js|jsx)$/.test(p) ||
      /^src\/(index|globals|styles)\.css$/.test(p) ||
      /^(vite|tsconfig|next|vercel|tailwind|postcss)\.config\./.test(p) ||
      p === 'package.json' ||
      p === 'tsconfig.json' ||
      p === 'metadata.json'
    );
  };

  for (const af of report.files) {
    if (af.isBinary || af.isNoise || af.excludedByDefault) continue;

    if (preset === 'full') {
      result.add(af.path);
    } else if (preset === 'compact') {
      if ((af.category === 'code' || af.category === 'ui') && af.lines > 600) continue;
      if (af.category === 'docs' && af.extension === 'txt' && af.lines > 200) continue;
      result.add(af.path);
    } else {
      // 'arch': Architecture, config, database rules/schemas, key entry points, small docs
      if (
        af.category === 'config' ||
        af.category === 'database' ||
        isEntryPath(af.path) ||
        (af.category === 'docs' && af.lines <= 300)
      ) {
        result.add(af.path);
      }
    }
  }

  return result;
}

/**
 * Browser-only helper that resolves exact width x height for renderable raster images.
 */
export async function enrichImageDimensions(
  images: ImageAssetInfo[]
): Promise<ImageAssetInfo[]> {
  if (typeof Image === 'undefined') return images;

  const updated = await Promise.all(
    images.map(async (img) => {
      if (img.width && img.height) return img;
      if (!img.dataUrl || !img.isRenderable) return img;
      return await new Promise<ImageAssetInfo>((resolve) => {
        const el = new Image();
        const timer = setTimeout(() => resolve(img), 1500);
        el.onload = () => {
          clearTimeout(timer);
          resolve({
            ...img,
            width: el.naturalWidth || img.width,
            height: el.naturalHeight || img.height,
          });
        };
        el.onerror = () => {
          clearTimeout(timer);
          resolve(img);
        };
        el.src = img.dataUrl!;
      });
    })
  );

  return updated;
}

function getCodeFenceLang(path: string): string {
  const ext = getFileExtension(path);
  if (ext === 'html' || ext === 'htm') return 'html';
  if (ext === 'css' || ext === 'scss' || ext === 'sass' || ext === 'less') return 'css';
  if (ext === 'js' || ext === 'mjs' || ext === 'cjs') return 'javascript';
  if (ext === 'ts') return 'typescript';
  if (ext === 'tsx') return 'tsx';
  if (ext === 'jsx') return 'jsx';
  if (ext === 'json') return 'json';
  if (ext === 'md') return 'markdown';
  if (ext === 'svg') return 'svg';
  if (ext === 'sql') return 'sql';
  return 'text';
}

function formatImageLine(img: ImageAssetInfo): string {
  const dims = img.width && img.height ? `${img.width}×${img.height}px` : 'dimensioni n/d';
  const usage =
    img.referencedBy.length > 0
      ? `usata in: ${img.referencedBy.join(', ')}`
      : 'NON riferita nel codice';
  return `- ${img.path} [${img.format}, ${dims}, ${formatBytes(img.sizeBytes)}] — ${usage}`;
}

/**
 * Generates a full cleaned dossier + source pack ready to paste straight into Google AI Studio
 * so it understands the architecture, images, database, and issues with minimal token waste.
 */
export function buildAiStudioPack(
  report: ProjectStudyReport,
  rawFiles: ProjectFile[],
  userGoal: string,
  includedPaths?: Set<string>
): string {
  const fileMap = new Map(rawFiles.map((f) => [f.path, f]));
  const selected = report.files.filter((af) => {
    if (af.isBinary) return false;
    if (includedPaths) return includedPaths.has(af.path);
    return !af.isNoise && !af.excludedByDefault;
  });

  const sections: string[] = [
    `# Contesto Progetto Pulito: ${report.projectName}`,
    ``,
    `## Sintesi Tecnica`,
    `- Stack rilevato: ${report.stack.length > 0 ? report.stack.join(', ') : 'Web standard'}`,
    `- File sorgente inclusi: ${selected.length} di ${report.stats.totalFiles} (${report.stats.noiseFiles} file generati/rumore esclusi${report.stats.duplicateFiles > 0 ? `, ${report.stats.duplicateFiles} duplicati esclusi` : ''}, risparmio ~${report.stats.savedPercent}% token)`,
    report.dependencies.length > 0
      ? `- Dipendenze principali: ${report.dependencies.slice(0, 20).join(', ')}`
      : '',
  ].filter(Boolean);

  if (report.database.hasBlueprint || report.database.hasFirestoreRules || report.database.hasFirebaseConfig) {
    sections.push(``, `## Database & Regole`);
    if (report.database.entities.length > 0) {
      report.database.entities.forEach((e) => {
        sections.push(
          `- Entità \`${e.name}\`${e.fields.length > 0 ? `: ${e.fields.join(', ')}` : ''}`
        );
      });
    }
    if (report.database.rulePaths.length > 0) {
      sections.push(`- Percorsi regole: ${report.database.rulePaths.join(', ')}`);
    }
    if (report.database.openRulesDetected) {
      sections.push(`- ATTENZIONE: rilevate regole Firestore aperte ("if true;").`);
    }
    if (report.database.hasCapabilityKeyIssue) {
      sections.push(`- ATTENZIONE: rilevati rami Firestore con chiave statica senza request.auth.`);
    }
  }

  if (report.images.length > 0) {
    sections.push(``, `## Immagini & Asset (${report.images.length})`);
    report.images.forEach((img) => sections.push(formatImageLine(img)));
  }

  if (report.audit.length > 0) {
    sections.push(``, `## Diagnosi Salute Codice`);
    report.audit.forEach((issue) => {
      const tag = issue.severity === 'high' ? 'ALTO' : issue.severity === 'medium' ? 'MEDIO' : 'INFO';
      const where = issue.file ? ` (${issue.file})` : '';
      sections.push(`- [${tag}] ${issue.title}${where}: ${issue.detail}`);
    });
  }

  if (userGoal.trim()) {
    sections.push(``, `## Obiettivo Richiesto`, userGoal.trim());
  }

  sections.push(``, `## Sorgenti Puliti (${selected.length} file)`);
  for (const af of selected) {
    const raw = fileMap.get(af.path);
    if (!raw) continue;
    const lang = getCodeFenceLang(af.path);
    sections.push(
      ``,
      `### ${af.path} (${af.lines} righe)`,
      `\`\`\`${lang}`,
      raw.content.replace(/\n$/, ''),
      `\`\`\``
    );
  }

  return sections.join('\n');
}

/**
 * Generates a compact architecture & symbol digest optimized for Gemini Web chat limits.
 */
export function buildGeminiDigestPack(
  report: ProjectStudyReport,
  rawFiles: ProjectFile[],
  userGoal: string
): string {
  const fileMap = new Map(rawFiles.map((f) => [f.path, f]));
  const cleanFiles = report.files.filter((f) => !f.isNoise && !f.isBinary && !f.excludedByDefault);

  const lines: string[] = [
    `[STUDIO CODICE — ${report.projectName}]`,
    `Agisci come architetto senior. Ti invio la mappa pulita del progetto (senza lockfile/file generati: -${report.stats.savedPercent}% token).`,
    ``,
    `STACK: ${report.stack.length > 0 ? report.stack.join(', ') : 'Web standard'}`,
    report.dependencies.length > 0
      ? `DIPENDENZE: ${report.dependencies.slice(0, 18).join(', ')}`
      : '',
    ``,
    `MAPPA FILE (${cleanFiles.length} puliti, ${report.stats.noiseFiles} esclusi):`,
  ].filter((l) => l !== '');

  for (const af of cleanFiles) {
    const extra: string[] = [];
    if (af.symbols.components.length > 0) extra.push(`comp: ${af.symbols.components.slice(0, 5).join(', ')}`);
    if (af.symbols.functions.length > 0) extra.push(`fn: ${af.symbols.functions.slice(0, 6).join(', ')}`);
    if (af.symbols.storageKeys.length > 0) extra.push(`storage: ${af.symbols.storageKeys.join(', ')}`);
    if (af.symbols.rulesMatches.length > 0) extra.push(`rules: ${af.symbols.rulesMatches.join(', ')}`);
    lines.push(
      `- ${af.path} (${af.lines} righe, ${FILE_CATEGORY_META[af.category].shortLabel})${extra.length ? ' -> ' + extra.join(' | ') : ''}`
    );
  }

  if (report.images.length > 0) {
    lines.push(``, `IMMAGINI & ASSET (${report.images.length}):`);
    report.images.forEach((img) => lines.push(formatImageLine(img)));
  }

  if (report.audit.length > 0) {
    lines.push(``, `AVVISI RILEVATI:`);
    report.audit.slice(0, 8).forEach((issue) => {
      lines.push(`- ${issue.title}${issue.file ? ` [${issue.file}]` : ''}: ${issue.detail}`);
    });
  }

  // Include concise snippets only for very small key files (< 80 lines) so Gemini gets immediate grounding
  const tinyKeyFiles = cleanFiles
    .filter((f) => (f.category === 'config' || f.category === 'database') && f.lines > 0 && f.lines <= 70)
    .slice(0, 4);

  if (tinyKeyFiles.length > 0) {
    lines.push(``, `ESTRATTI CONFIG/DB PRINCIPALI:`);
    for (const af of tinyKeyFiles) {
      const raw = fileMap.get(af.path);
      if (!raw) continue;
      lines.push(
        `FILE: ${af.path}`,
        `\`\`\`${getCodeFenceLang(af.path)}`,
        raw.content.replace(/\n$/, ''),
        `\`\`\``
      );
    }
  }

  lines.push(
    ``,
    `RICHIESTA:`,
    userGoal.trim() ||
      'Analizza architettura, file critici e sicurezza. Indica cosa migliorare per primo e quali file conviene modificare.'
  );

  return lines.join('\n');
}

/**
 * Generates a clean standalone Markdown report (.md) for download or archiving.
 */
export function buildMarkdownDossier(report: ProjectStudyReport): string {
  const out: string[] = [
    `# Studio Codice — ${report.projectName}`,
    ``,
    `- Data analisi: ${new Date(report.analyzedAt).toLocaleString('it-IT')}`,
    `- File totali: ${report.stats.totalFiles} (${report.stats.cleanFiles} puliti, ${report.stats.noiseFiles} generati/rumore, ${report.stats.imageFiles} immagini)`,
    `- Righe totali analizzate: ${report.stats.totalLines.toLocaleString('it-IT')}`,
    `- Token grezzi: ~${report.stats.rawTokens.toLocaleString('it-IT')} → Token puliti: ~${report.stats.optimizedTokens.toLocaleString('it-IT')} (**-${report.stats.savedPercent}%**)`,
    `- Stack: ${report.stack.length > 0 ? report.stack.join(', ') : 'Non specificato'}`,
    ``,
    `## Salute & Miglioramenti`,
  ];

  if (report.audit.length === 0) {
    out.push(`Nessuna criticità evidente rilevata.`);
  } else {
    report.audit.forEach((a) => {
      out.push(`- **${a.title}**${a.file ? ` (\`${a.file}\`)` : ''}: ${a.detail}`);
    });
  }

  if (report.images.length > 0) {
    out.push(``, `## Immagini & Asset`);
    report.images.forEach((img) => out.push(formatImageLine(img)));
  }

  out.push(``, `## Mappa Completa dei File`);
  report.files.forEach((f) => {
    out.push(
      `- \`${f.path}\` — ${FILE_CATEGORY_META[f.category].label} · ${f.lines} righe · ${formatBytes(f.sizeBytes)} · ${f.summary}`
    );
  });

  return out.join('\n');
}

