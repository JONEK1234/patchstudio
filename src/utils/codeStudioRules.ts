import { ProjectFile } from '../types';
import { isInternalArtifactPath, isNoiseFilePath } from './smartSelect';
import { type AuditIssue, type ProjectStudyReport, uniqueList } from './codeStudioTypes';

export function stripRulesComments(code: string): string {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/[^\n]*/g, '');
}

export interface RulesMatchBlock {
  path: string;
  ownBody: string;
}

export function extractRulesMatchBlocks(cleanRules: string): RulesMatchBlock[] {
  const blocks: RulesMatchBlock[] = [];
  const regex = /\bmatch\s+(\/(?:[^\s{]+|\{[a-zA-Z0-9_=*]+\})+)\s*\{/g;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(cleanRules)) !== null) {
    const matchPath = match[1].trim();
    const startBrace = match.index + match[0].length - 1;
    let depth = 0;
    let endBrace = -1;
    for (let i = startBrace; i < cleanRules.length; i++) {
      if (cleanRules[i] === '{') depth++;
      else if (cleanRules[i] === '}') {
        depth--;
        if (depth === 0) {
          endBrace = i;
          break;
        }
      }
    }
    if (endBrace === -1) continue;
    const inner = cleanRules.slice(startBrace + 1, endBrace);
    // Keep only allow statements belonging directly to this match block (depth 0 inside inner)
    let innerDepth = 0;
    let ownBody = '';
    for (let i = 0; i < inner.length; i++) {
      const ch = inner[i];
      if (ch === '{') {
        innerDepth++;
      } else if (ch === '}') {
        innerDepth = Math.max(0, innerDepth - 1);
      } else if (innerDepth === 0) {
        ownBody += ch;
      }
    }
    if (!/^\/databases\b/i.test(matchPath)) {
      blocks.push({ path: matchPath, ownBody });
    }
  }

  return blocks;
}

export function auditFirestoreRules(
  file: ProjectFile,
  allTextFiles: ProjectFile[]
): {
  openRulesDetected: boolean;
  unauthenticatedRulePaths: string[];
  hasCapabilityKeyIssue: boolean;
  issues: AuditIssue[];
} {
  const clean = stripRulesComments(file.content);
  const issues: AuditIssue[] = [];
  const unauthPaths = new Set<string>();
  let openRulesDetected = false;
  let hasCapabilityKeyIssue = false;

  // 1. Parse helper functions to identify which ones enforce request.auth (transitively)
  const helperBodies = new Map<string, string>();
  const fnRegex = /\bfunction\s+([a-zA-Z0-9_]+)\s*\([^)]*\)\s*\{([^}]*)\}/g;
  let fnMatch: RegExpExecArray | null;
  const capabilityHelpers = new Map<string, string[]>();

  while ((fnMatch = fnRegex.exec(clean)) !== null) {
    const fnName = fnMatch[1];
    const fnBody = fnMatch[2];
    helperBodies.set(fnName, fnBody);

    // Detect hardcoded capability-key strings (e.g. == 'long_secret_token') without request.auth
    if (!/\brequest\.auth\b/.test(fnBody)) {
      const literals = Array.from(
        fnBody.matchAll(/==\s*['"]([a-zA-Z0-9_\-:.]{12,})['"]/g)
      ).map((m) => m[1]);
      if (literals.length > 0) {
        capabilityHelpers.set(fnName, literals);
        hasCapabilityKeyIssue = true;
      }
    }
  }

  const authHelpers = new Set<string>();
  for (const [name, body] of helperBodies.entries()) {
    if (/\brequest\.auth\b/.test(body)) authHelpers.add(name);
  }
  for (let pass = 0; pass < 3; pass++) {
    for (const [name, body] of helperBodies.entries()) {
      if (authHelpers.has(name)) continue;
      for (const known of authHelpers) {
        if (new RegExp(`\\b${known}\\s*\\(`).test(body)) {
          authHelpers.add(name);
          break;
        }
      }
    }
  }

  // 2. Check for completely open `if true;`
  if (/\ballow\s+(?:read|write|get|list|create|update|delete|[a-z,\s]+)\s*:\s*if\s+true\s*;/i.test(clean)) {
    openRulesDetected = true;
    issues.push({
      severity: 'high',
      title: 'Regole Firestore completamente aperte',
      detail: 'È stata trovata una regola "if true;" che consente accessi senza autenticazione.',
      file: file.path,
    });
  }

  // 3. Per-match block check for unauthenticated branches (even if other branches use request.auth)
  const blocks = extractRulesMatchBlocks(clean);
  const unauthWriteFound = { value: false };
  for (const block of blocks) {
    const allowRegex = /\ballow\s+([^:;]+?)\s*:\s*if\s+([^;]+);/gi;
    let aMatch: RegExpExecArray | null;
    while ((aMatch = allowRegex.exec(block.ownBody)) !== null) {
      const verbs = aMatch[1].toLowerCase();
      const cond = aMatch[2].trim();
      if (/^false$/i.test(cond)) continue;

      const hasAuth =
        /\brequest\.auth\b/.test(cond) ||
        Array.from(authHelpers).some((h) => new RegExp(`\\b${h}\\s*\\(`).test(cond));

      if (!hasAuth) {
        unauthPaths.add(block.path);
        if (/\b(write|create|update|delete)\b/.test(verbs)) {
          unauthWriteFound.value = true;
        }
      }
    }
  }

  // Check whether hardcoded capability keys are also exposed in client source code
  const exposedInClient: string[] = [];
  if (hasCapabilityKeyIssue) {
    const allLiterals = Array.from(capabilityHelpers.values()).flat();
    for (const tf of allTextFiles) {
      if (tf.path === file.path || isNoiseFilePath(tf.path, tf.content)) continue;
      if (!/\.(ts|tsx|js|jsx|mjs|cjs|html)$/.test(tf.path.toLowerCase())) continue;
      if (allLiterals.some((lit) => tf.content.includes(lit))) {
        exposedInClient.push(tf.path);
      }
    }
  }

  if (hasCapabilityKeyIssue) {
    const helperNames = Array.from(capabilityHelpers.keys()).slice(0, 3).join(', ');
    const pathList = Array.from(unauthPaths).slice(0, 5).join(', ');
    const clientNote =
      exposedInClient.length > 0
        ? ` La stessa chiave compare nel codice client (${exposedInClient.slice(0, 2).join(', ')}).`
        : '';
    issues.push({
      severity: unauthWriteFound.value ? 'high' : 'medium',
      title: 'Accesso Firestore basato su chiave statica senza request.auth',
      detail: `Le regole usano helper con ID fisso (${helperNames})${pathList ? ` sui percorsi ${pathList}` : ''} senza verificare l’utente autenticato.${clientNote} Chi conosce quell’ID può accedere ai dati.`,
      file: file.path,
    });
  } else if (unauthPaths.size > 0 && !openRulesDetected) {
    const pathList = Array.from(unauthPaths).slice(0, 5).join(', ');
    issues.push({
      severity: unauthWriteFound.value ? 'medium' : 'info',
      title: 'Rami Firestore accessibili senza request.auth',
      detail: `Alcune regole (${pathList}) non verificano request.auth né helper autenticati. Verifica se questi percorsi devono essere pubblici.`,
      file: file.path,
    });
  } else if (
    !openRulesDetected &&
    /\ballow\s+(?:write|create|update|delete)/i.test(clean) &&
    !/\brequest\.auth\b/i.test(clean)
  ) {
    issues.push({
      severity: 'medium',
      title: 'Scrittura Firestore senza controllo request.auth',
      detail: 'Le regole permettono scritture ma non compare alcun controllo su request.auth.',
      file: file.path,
    });
  }

  return {
    openRulesDetected,
    unauthenticatedRulePaths: Array.from(unauthPaths),
    hasCapabilityKeyIssue,
    issues,
  };
}

/**
 * Pure local static analyzer for ANY uploaded app, ZIP archive, or active PatchStudio project.
 * Zero external API calls, zero hardcoded project assumptions.
 */

export function scanMissingImageRefs(
  files: ProjectFile[],
  textFiles: ProjectFile[]
): ProjectStudyReport['missingImageRefs'] {
  // Scan code/HTML files for missing local image references
  const existingPathsLower = new Set(files.map((f) => f.path.toLowerCase()));
  const existingBasesLower = new Set(files.map((f) => (f.path.split('/').pop() || f.path).toLowerCase()));
  const missingImageRefs: ProjectStudyReport['missingImageRefs'] = [];
  const seenMissing = new Set<string>();

  for (const tf of textFiles) {
    if (isInternalArtifactPath(tf.path) || isNoiseFilePath(tf.path, tf.content)) continue;
    // Skip giant generated/text blobs to keep analysis fast and prevent regex stalls
    if (tf.content.length > 300_000) continue;
    const isCodeModule = /\.(ts|tsx|js|jsx|mjs|cjs)$/i.test(tf.path);
    const refs = Array.from(
      tf.content.matchAll(/['"`](?!(?:https?:|data:|blob:|\/\/))([^'"`\s<>()]+\.(?:png|jpg|jpeg|webp|gif|svg|ico|avif|dds|bmp))['"`]/gi)
    );
    for (const m of refs) {
      const cleanedExternal = m[1].replace(/^(?:\.\/|\.\.\/)+(?=https?:\/\/)/i, '');
      if (/^(?:https?:|data:|blob:|\/\/)/i.test(cleanedExternal)) continue;
      const rawRef = cleanedExternal.replace(/^\.?\//, '');
      // Skip JS template literals (e.g. img_${id}.png), wildcards, and MIME-type strings (e.g. image/vnd-ms.dds)
      if (rawRef.includes('${') || rawRef.includes('*') || rawRef.includes('{{')) continue;
      if (/^(?:image|audio|video|font|application|text|model)\/[a-z0-9.+-]+$/i.test(rawRef)) continue;
      const lowerRef = rawRef.toLowerCase();
      const baseRef = lowerRef.split('/').pop() || lowerRef;
      // Generated PWA icon names written by code generators (like pwaGenerator.ts) are not missing assets
      if (
        isCodeModule &&
        /^(pwa-192x192\.png|pwa-512x512\.png|pwa-maskable-512x512\.png|apple-touch-icon\.png)$/.test(
          baseRef
        )
      ) {
        continue;
      }
      const publicPrefixed = `public/${lowerRef}`;
      if (
        !existingPathsLower.has(lowerRef) &&
        !existingPathsLower.has(publicPrefixed) &&
        !existingBasesLower.has(baseRef)
      ) {
        const key = `${tf.path}::${rawRef}`;
        if (!seenMissing.has(key) && missingImageRefs.length < 12) {
          seenMissing.add(key);
          missingImageRefs.push({ ref: rawRef, file: tf.path });
        }
      }
    }
  }

  return missingImageRefs;
}
