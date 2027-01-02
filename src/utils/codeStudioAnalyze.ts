import { ProjectFile } from '../types';
import { scanCf2Payloads } from './cf2Decoder';
import { countLines, estimateTokens } from './patchEngine';
import { getFileExtension, isInternalArtifactPath, isNoiseFilePath } from './smartSelect';
import {
  IMAGE_EXTS, RENDERABLE_IMAGE_EXTS, classifyFile, estimateByteSize,
  extractSymbols, fingerprintImage, fingerprintText, isPastedAssetDumpPath,
  parseDdsHeader, parseSvgDimensions, safeJsonParse, summarizeFile, uniqueList,
  type AnalyzedFile, type AuditIssue, type FileCategory,
  type ImageAssetInfo, type ProjectStudyReport,
} from './codeStudioTypes';
import { auditFirestoreRules, scanMissingImageRefs } from './codeStudioRules';

export function analyzeProjectFiles(
  projectName: string,
  files: ProjectFile[]
): ProjectStudyReport {
  const analyzedFiles: AnalyzedFile[] = [];
  const images: ImageAssetInfo[] = [];
  const monoliths: Array<{ path: string; lines: number }> = [];
  const stackSet = new Set<string>();
  const depsSet = new Set<string>();
  const devDepsSet = new Set<string>();
  const audit: AuditIssue[] = [];

  const database: ProjectStudyReport['database'] = {
    hasFirestoreRules: false,
    hasBlueprint: false,
    hasFirebaseConfig: false,
    entities: [],
    rulePaths: [],
    openRulesDetected: false,
    unauthenticatedRulePaths: [],
    hasCapabilityKeyIssue: false,
  };

  let rawTokens = 0;
  let optimizedTokens = 0;
  let totalLines = 0;

  const textFiles = files.filter((f) => !f.isBinary);

  for (const file of files) {
    const category = classifyFile(file);
    const ext = getFileExtension(file.path);
    const sizeBytes = estimateByteSize(file);
    const isBinary = Boolean(file.isBinary);
    const lines = isBinary ? 0 : countLines(file.content);
    const tokens = isBinary ? 0 : estimateTokens(file.content);
    const isNoise = category === 'noise';
    const symbols = extractSymbols(file);

    rawTokens += tokens;
    totalLines += lines;
    if (!isNoise && !isBinary) {
      optimizedTokens += tokens;
    }

    analyzedFiles.push({
      path: file.path,
      category,
      extension: ext || 'file',
      lines,
      sizeBytes,
      tokens,
      isBinary,
      isNoise,
      symbols,
      summary: summarizeFile(category, symbols, file.path, lines),
    });

    const lowerPath = file.path.toLowerCase();
    const baseName = lowerPath.split('/').pop() || lowerPath;

    // Stack detection by file presence
    if (ext === 'tsx' || ext === 'jsx') stackSet.add('React');
    if (ext === 'ts' || ext === 'tsx' || baseName === 'tsconfig.json') stackSet.add('TypeScript');
    if (baseName.startsWith('vite.config')) stackSet.add('Vite');
    if (baseName === 'vercel.json') stackSet.add('Vercel');
    if (baseName === 'sw.js' || baseName === 'manifest.json' || baseName === 'registersw.js') stackSet.add('PWA');
    if (baseName.startsWith('workbox-')) stackSet.add('Workbox');
    if (ext === 'rules') stackSet.add('Firestore Rules');
    if ((baseName === 'server.ts' || baseName === 'server.js') && !isBinary && /express/i.test(file.content)) {
      stackSet.add('Express');
    }

    // Parse package.json
    if (baseName === 'package.json' && !isBinary) {
      const pkg = safeJsonParse(file.content);
      if (pkg) {
        const deps = (pkg.dependencies && typeof pkg.dependencies === 'object'
          ? pkg.dependencies
          : {}) as Record<string, string>;
        const devDeps = (pkg.devDependencies && typeof pkg.devDependencies === 'object'
          ? pkg.devDependencies
          : {}) as Record<string, string>;
        Object.keys(deps).forEach((d) => depsSet.add(d));
        Object.keys(devDeps).forEach((d) => devDepsSet.add(d));

        const all = new Set([...Object.keys(deps), ...Object.keys(devDeps)]);
        if (all.has('react')) stackSet.add('React');
        if (all.has('next')) stackSet.add('Next.js');
        if (all.has('vue')) stackSet.add('Vue');
        if (all.has('svelte')) stackSet.add('Svelte');
        if (all.has('vite')) stackSet.add('Vite');
        if (all.has('typescript')) stackSet.add('TypeScript');
        if (all.has('tailwindcss') || all.has('@tailwindcss/vite')) stackSet.add('Tailwind CSS');
        if (all.has('firebase') || all.has('firebase-admin')) stackSet.add('Firebase');
        if (all.has('express')) stackSet.add('Express');
        if (all.has('lucide-react')) stackSet.add('Lucide');
        if (all.has('framer-motion') || all.has('motion')) stackSet.add('Motion');
        if (all.has('vite-plugin-pwa') || all.has('workbox-window')) stackSet.add('PWA');
      }
    }

    // Parse firebase-blueprint.json
    if (baseName.includes('blueprint') && ext === 'json' && !isBinary) {
      const bp = safeJsonParse(file.content);
      if (bp) {
        database.hasBlueprint = true;
        stackSet.add('Firebase');
        const entities = bp.entities as Record<string, { properties?: Record<string, unknown> }> | undefined;
        if (entities && typeof entities === 'object') {
          for (const [name, def] of Object.entries(entities)) {
            const fields = def && typeof def === 'object' && def.properties && typeof def.properties === 'object'
              ? Object.keys(def.properties).slice(0, 10)
              : [];
            database.entities.push({ name, fields });
          }
        }
      }
    }

    const isArchivedAsset = isPastedAssetDumpPath(file.path) || /(^|\/)assets\/aistudio\//i.test(lowerPath);

    // Parse firebase config (skip noise / archived attachments)
    if (!isNoise && !isArchivedAsset && baseName.includes('firebase') && baseName.includes('config') && ext === 'json' && !isBinary) {
      database.hasFirebaseConfig = true;
      stackSet.add('Firebase');
      if (/"apiKey"\s*:\s*"[^"]{12,}"/i.test(file.content)) {
        audit.push({
          severity: 'info',
          title: 'Configurazione Firebase presente',
          detail:
            'Nel file di configurazione compare una apiKey client. Per Firebase web è normale, ma verifica restrizioni dominio e regole di sicurezza sul server.',
          file: file.path,
        });
      }
    }

    // Parse firestore.rules (skip noise / archived attachments)
    if (!isNoise && !isArchivedAsset && ext === 'rules' && !isBinary) {
      database.hasFirestoreRules = true;
      database.rulePaths = uniqueList([...database.rulePaths, ...symbols.rulesMatches], 15);
      const rulesAudit = auditFirestoreRules(file, textFiles);
      if (rulesAudit.openRulesDetected) database.openRulesDetected = true;
      if (rulesAudit.hasCapabilityKeyIssue) database.hasCapabilityKeyIssue = true;
      if (rulesAudit.unauthenticatedRulePaths.length > 0) {
        database.unauthenticatedRulePaths = uniqueList([
          ...(database.unauthenticatedRulePaths || []),
          ...rulesAudit.unauthenticatedRulePaths,
        ], 12);
      }
      audit.push(...rulesAudit.issues);
    }

    // Collect monolithic source files (skip noise / archived attachments)
    if (!isBinary && !isNoise && !isArchivedAsset && (category === 'code' || category === 'ui') && lines > 500) {
      monoliths.push({ path: file.path, lines });
    }

    // Check potential hardcoded secrets (skip .env.example and placeholders)
    if (!isBinary && !isNoise && !baseName.endsWith('.example') && !baseName.includes('firebase')) {
      const secretMatch = /(?:sk-[a-zA-Z0-9]{20,}|ghp_[a-zA-Z0-9]{20,}|github_pat_[a-zA-Z0-9_]{20,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z\-_]{30,})/.exec(
        file.content
      );
      if (secretMatch) {
        audit.push({
          severity: 'high',
          title: 'Possibile chiave API scritta nel codice',
          detail:
            'È stata rilevata una stringa simile a una chiave segreta. Spostala in variabili d’ambiente server (o cifrala in formato CF2~) prima di condividere il progetto.',
          file: file.path,
        });
      }
      if (file.content.includes('CF2~')) {
        const cf2Hits = scanCf2Payloads(file.content);
        if (cf2Hits.length > 0) {
          const validCount = cf2Hits.filter((h) => h.status === 'valid').length;
          audit.push({
            severity: 'info',
            title: `${cf2Hits.length} stringhe cifrate CF2~ rilevate`,
            detail:
              validCount === cf2Hits.length
                ? 'Checksum verificato con seed di default. Nel ponte AI vengono preservate integre senza esporre valori in chiaro.'
                : `${validCount}/${cf2Hits.length} valide col seed di default (le altre usano un seed personalizzato o vanno controllate).`,
            file: file.path,
          });
        }
      }
    }

    // Check redundant CDN links when bundler stack exists
    if (!isBinary && ext === 'html' && /cdn\.tailwindcss\.com/i.test(file.content) && stackSet.has('Vite')) {
      audit.push({
        severity: 'info',
        title: 'Tailwind da CDN insieme a Vite',
        detail:
          'Il file HTML carica Tailwind da CDN pur essendo presente una configurazione Vite. Verifica se conviene usare solo la build locale.',
        file: file.path,
      });
    }

    // Check CSS import & Tailwind CSS inside CSS files
    if (!isBinary && ext === 'css' && /@import\s+["']tailwindcss["']/i.test(file.content)) {
      stackSet.add('Tailwind CSS');
    }

    // Collect image assets (both binary images and SVGs)
    if (category === 'image') {
      const format = (ext || 'img').toUpperCase();
      const baseOnly = file.path.split('/').pop() || file.path;
      const stem = baseOnly.replace(/\.[^.]+$/, '');
      const referencedBy = textFiles
        .filter((tf) => {
          if (tf.path === file.path || isNoiseFilePath(tf.path, tf.content)) return false;
          const lc = tf.content.toLowerCase();
          return (
            lc.includes(file.path.toLowerCase()) ||
            lc.includes(baseOnly.toLowerCase()) ||
            (stem.length >= 4 && new RegExp(`["'/]${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["'.]`, 'i').test(tf.content))
          );
        })
        .map((tf) => tf.path);

      let width: number | undefined;
      let height: number | undefined;
      let note: string | undefined;
      let dataUrl: string | undefined;

      if (ext === 'svg' && !isBinary) {
        const dims = parseSvgDimensions(file.content);
        width = dims.width;
        height = dims.height;
        note = 'Grafica vettoriale SVG scalabile.';
        if (typeof btoa === 'function') {
          try {
            dataUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(file.content)}`;
          } catch {
            dataUrl = undefined;
          }
        }
      } else if (ext === 'dds' && isBinary) {
        const dds = parseDdsHeader(file.content);
        width = dds.width;
        height = dds.height;
        note = dds.note;
      } else if (isBinary) {
        if (RENDERABLE_IMAGE_EXTS.has(ext)) {
          dataUrl = file.content;
        } else {
          note = `Formato grafico ${format} rilevato (anteprima non nativa nel browser).`;
        }
      }

      images.push({
        path: file.path,
        format,
        mimeType: file.mimeType || `image/${ext}`,
        sizeBytes,
        width,
        height,
        dataUrl,
        isRenderable: Boolean(dataUrl),
        referencedBy,
        isUnused: referencedBy.length === 0,
        note,
      });
    }
  }

  // Detect exact duplicate text files (prefer real source files over docs/pasted dumps as canonical)
  const rawFileMap = new Map(files.map((f) => [f.path, f]));
  const textCandidates = analyzedFiles
    .filter((af) => !af.isBinary && !af.isNoise && af.sizeBytes >= 80)
    .sort((a, b) => {
      const rank = (af: AnalyzedFile) =>
        isPastedAssetDumpPath(af.path) ? 3 : af.category === 'docs' ? 2 : af.category === 'config' ? 1 : 0;
      return rank(a) - rank(b) || a.path.length - b.path.length || a.path.localeCompare(b.path);
    });

  const seenTextFp = new Map<string, string>();
  const duplicateTextFiles: AnalyzedFile[] = [];
  for (const af of textCandidates) {
    const raw = rawFileMap.get(af.path);
    if (!raw || raw.content.trim().length < 80) continue;
    const fp = fingerprintText(raw.content);
    const prev = seenTextFp.get(fp);
    if (prev) {
      af.duplicateOf = prev;
      af.excludedByDefault = true;
      af.summary = `Duplicato esatto di ${prev}`;
      duplicateTextFiles.push(af);
    } else {
      seenTextFp.set(fp, af.path);
    }
  }

  // Flag unreferenced pasted .txt transcripts under assets/aistudio/ so they don't bloat AI packs
  const pastedDumpFiles: AnalyzedFile[] = [];
  const cleanNonDumpText = textFiles.filter(
    (tf) => !isNoiseFilePath(tf.path, tf.content) && !isPastedAssetDumpPath(tf.path)
  );
  for (const af of analyzedFiles) {
    if (af.isBinary || af.isNoise || af.duplicateOf) continue;
    if (!isPastedAssetDumpPath(af.path)) continue;
    const baseOnly = (af.path.split('/').pop() || af.path).toLowerCase();
    const isReferenced = cleanNonDumpText.some((tf) => tf.content.toLowerCase().includes(baseOnly));
    if (!isReferenced) {
      af.excludedByDefault = true;
      af.summary = 'Nota/allegato .txt non riferito nel codice (escluso di default)';
      pastedDumpFiles.push(af);
    }
  }

  // Detect duplicate images (prefer referenced images, then shortest path)
  const sortedImages = [...images].sort(
    (a, b) =>
      Number(a.isUnused) - Number(b.isUnused) ||
      a.path.length - b.path.length ||
      a.path.localeCompare(b.path)
  );
  const seenImgFp = new Map<string, string>();
  const duplicateImagesList: ImageAssetInfo[] = [];
  for (const img of sortedImages) {
    const raw = rawFileMap.get(img.path);
    if (!raw || img.sizeBytes === 0) continue;
    const fp = fingerprintImage(raw, img.sizeBytes);
    const prev = seenImgFp.get(fp);
    if (prev) {
      img.duplicateOf = prev;
      duplicateImagesList.push(img);
    } else {
      seenImgFp.set(fp, img.path);
    }
  }

  // Emit ONE grouped warning for monolithic source files (>500 lines), sorted largest-to-smallest
  if (monoliths.length > 0) {
    monoliths.sort((a, b) => b.lines - a.lines);
    if (monoliths.length === 1) {
      const m = monoliths[0];
      audit.push({
        severity: 'medium',
        title: `File molto lungo (${m.lines.toLocaleString('it-IT')} righe)`,
        detail:
          'I file sopra 500 righe rendono le modifiche AI più lente e imprecise. Conviene scomporlo in moduli più piccoli.',
        file: m.path,
      });
    } else {
      const top = monoliths
        .slice(0, 8)
        .map((m) => `${m.path} (${m.lines.toLocaleString('it-IT')} righe)`)
        .join(', ');
      const rest = monoliths.length > 8 ? ` e altri ${monoliths.length - 8}` : '';
      audit.push({
        severity: 'medium',
        title: `${monoliths.length} file molto lunghi (>500 righe)`,
        detail: `I file più grandi rallentano e complicano le modifiche AI: ${top}${rest}. Valuta di scomporli in moduli più piccoli.`,
      });
    }
  }

  const missingImageRefs = scanMissingImageRefs(files, textFiles);

  // Noise bloat audit
  const noiseList = analyzedFiles.filter((f) => f.isNoise);
  const savedTokens = Math.max(0, rawTokens - optimizedTokens);
  const savedPercent = rawTokens > 0 ? Math.round((savedTokens / rawTokens) * 100) : 0;

  if (noiseList.length > 0 && savedTokens > 500) {
    audit.unshift({
      severity: savedPercent >= 40 ? 'high' : 'medium',
      title: `${noiseList.length} file generati/lock gonfiano il contesto (-${savedPercent}% pulendoli)`,
      detail: `File come ${noiseList.slice(0, 3).map((n) => n.path).join(', ')} consumano ~${savedTokens.toLocaleString('it-IT')} token senza descrivere la logica dell’app. Studio Codice li esclude automaticamente dal pack AI.`,
    });
  }

  // Duplicate / pasted dump audits
  if (duplicateTextFiles.length > 0) {
    const dupTokens = duplicateTextFiles.reduce((sum, f) => sum + f.tokens, 0);
    audit.push({
      severity: 'info',
      title: `${duplicateTextFiles.length} file di testo duplicati (~${dupTokens.toLocaleString('it-IT')} token)`,
      detail: `Esclusi di default dal pack AI: ${duplicateTextFiles.slice(0, 3).map((d) => d.path).join(', ')}${duplicateTextFiles.length > 3 ? '…' : ''}.`,
    });
  }
  if (pastedDumpFiles.length > 0) {
    const dumpTokens = pastedDumpFiles.reduce((sum, f) => sum + f.tokens, 0);
    audit.push({
      severity: 'info',
      title: `${pastedDumpFiles.length} allegati .txt in assets/aistudio esclusi (~${dumpTokens.toLocaleString('it-IT')} token)`,
      detail: `Non risultano riferiti dal codice e gonfiano il contesto AI: ${pastedDumpFiles.slice(0, 3).map((d) => d.path).join(', ')}${pastedDumpFiles.length > 3 ? '…' : ''}. Puoi comunque riattivarli in Mappa file.`,
    });
  }
  if (duplicateImagesList.length > 0) {
    audit.push({
      severity: 'info',
      title: `${duplicateImagesList.length} immagini duplicate`,
      detail: `Contenuto identico a un altro asset già presente: ${duplicateImagesList.slice(0, 3).map((d) => d.path).join(', ')}${duplicateImagesList.length > 3 ? '…' : ''}.`,
    });
  }

  // Unused / missing image audits
  const unusedImages = images.filter((img) => img.isUnused && !img.duplicateOf);
  if (unusedImages.length > 0) {
    audit.push({
      severity: 'info',
      title: `${unusedImages.length} immagini non riferite nel codice`,
      detail: `Non risultano importate o citate nei file caricati: ${unusedImages.slice(0, 4).map((i) => i.path).join(', ')}.`,
    });
  }
  if (missingImageRefs.length > 0) {
    audit.push({
      severity: 'medium',
      title: `${missingImageRefs.length} riferimenti a immagini mancanti`,
      detail: `Alcuni percorsi citati nel codice non sono presenti nei file caricati (es. ${missingImageRefs.slice(0, 3).map((r) => r.ref).join(', ')}).`,
    });
  }

  // Sort files cleanly: code -> ui -> database -> config -> image -> docs -> noise
  const order: Record<FileCategory, number> = {
    code: 0,
    ui: 1,
    database: 2,
    config: 3,
    image: 4,
    docs: 5,
    noise: 6,
  };
  analyzedFiles.sort((a, b) => order[a.category] - order[b.category] || a.path.localeCompare(b.path));

  const severityOrder: Record<AuditIssue['severity'], number> = {
    high: 0,
    medium: 1,
    info: 2,
  };
  audit.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity]);

  return {
    projectName,
    analyzedAt: Date.now(),
    files: analyzedFiles,
    images,
    stack: Array.from(stackSet).sort(),
    dependencies: Array.from(depsSet).sort(),
    devDependencies: Array.from(devDepsSet).sort(),
    database,
    audit,
    missingImageRefs,
    stats: {
      totalFiles: analyzedFiles.length,
      cleanFiles: analyzedFiles.filter((f) => !f.isNoise && !f.isBinary).length,
      noiseFiles: noiseList.length,
      imageFiles: images.length,
      duplicateFiles: duplicateTextFiles.length,
      duplicateImages: duplicateImagesList.length,
      totalLines,
      rawTokens,
      optimizedTokens,
      savedTokens,
      savedPercent,
    },
  };
}

/**
 * Returns the recommended set of file paths for a given AI Pack size preset.
 */
