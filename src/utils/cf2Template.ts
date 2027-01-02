import { ProjectFile } from '../types';
import { DEFAULT_CF2_SEED, decodeCf2, encodeCf2 } from './cf2Decoder';

const SECRET_IN_CLEAR_RE =
  /(?:ghp_[a-zA-Z0-9]{20,}|github_pat_[a-zA-Z0-9_]{20,}|sk-[a-zA-Z0-9]{20,}|AKIA[0-9A-Z]{16})/;

export function containsPlaintextSecret(value: string): boolean {
  return SECRET_IN_CLEAR_RE.test(value);
}

export function isTypeScriptOrReactProject(files: ProjectFile[]): boolean {
  return files.some(
    (f) =>
      /\.(ts|tsx|jsx)$/i.test(f.path) ||
      f.path.toLowerCase() === 'tsconfig.json' ||
      (f.path.toLowerCase() === 'package.json' &&
        !f.isBinary &&
        /"(?:typescript|react|vite)"\s*:/.test(f.content))
  );
}

export interface BuildCf2IntegrationResult {
  ok: boolean;
  error?: string;
  mode?: 'typescript' | 'vanilla';
  cf2Payload?: string;
  wasAutoEncrypted?: boolean;
  files?: Array<{ path: string; content: string }>;
  summary?: string;
}

const TS_DECODER_MODULE = `export interface Cf2DecodeResult {
  ok: boolean;
  value: string;
  reason?: string;
}

export const DEFAULT_CF2_SEED = 'seed-locale-default';
const PAYLOAD_PREFIX = 'CF2~';
const MAX_CF2_TOKENS = 512;

function fnv1a32(str: string, initialSeed = 0x811c9dc5): number {
  let h = initialSeed >>> 0;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function createMulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rotr8(val: number, shift: number): number {
  const s = ((shift % 8) + 8) % 8;
  return ((val >>> s) | (val << (8 - s))) & 0xff;
}

function crc16(bytes: number[]): number {
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc ^= bytes[i] << 8;
    for (let b = 0; b < 8; b += 1) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc >>> 0;
}

function buildPermutation(length: number, rng: () => number): number[] {
  const perm = Array.from({ length }, (_, idx) => idx);
  for (let i = length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = perm[i];
    perm[i] = perm[j];
    perm[j] = tmp;
  }
  return perm;
}

export function decodeCf2(input: string, seedText = DEFAULT_CF2_SEED): Cf2DecodeResult {
  const trimmed = input.trim();
  if (!trimmed.startsWith(PAYLOAD_PREFIX)) {
    return { ok: false, value: '', reason: 'Formato non riconosciuto (manca prefisso CF2~)' };
  }

  const rest = trimmed.slice(PAYLOAD_PREFIX.length);
  const splitHeader = rest.split('::');
  if (splitHeader.length !== 2) {
    return { ok: false, value: '', reason: 'Struttura header/body non valida' };
  }

  const headerParts = splitHeader[0].split('~');
  if (headerParts.length !== 2) {
    return { ok: false, value: '', reason: 'Header salt/checksum non valido' };
  }

  const salt32 = parseInt(headerParts[0], 16);
  const expectedCrc = parseInt(headerParts[1], 16);
  if (Number.isNaN(salt32) || Number.isNaN(expectedCrc)) {
    return { ok: false, value: '', reason: "Valori esadecimali nell'header non validi" };
  }

  const rawTokens = splitHeader[1].split(/(?:~|\\/\\/|\\|)/).filter(Boolean);
  const masked: number[] = [];
  for (const tok of rawTokens) {
    if (tok.startsWith('x')) continue;
    if (!/^\\d{5}$/.test(tok)) {
      return { ok: false, value: '', reason: \`Blocco non valido: \${tok}\` };
    }
    const val = parseInt(tok.slice(2), 10);
    if (val < 0 || val > 255) {
      return { ok: false, value: '', reason: \`Valore byte fuori range: \${tok}\` };
    }
    masked.push(val);
  }

  if (masked.length === 0) {
    return { ok: false, value: '', reason: 'Nessun blocco dati' };
  }
  if (masked.length > MAX_CF2_TOKENS) {
    return { ok: false, value: '', reason: 'Stringa CF2 troppo lunga' };
  }

  const cleanSeed = (seedText || DEFAULT_CF2_SEED).trim() || DEFAULT_CF2_SEED;
  const streamSeed = fnv1a32(\`\${cleanSeed}|\${salt32}|\${masked.length}\`, 0x9e3779b9);
  const rng = createMulberry32(streamSeed);
  const perm = buildPermutation(masked.length, rng);

  const unmasked = masked.map((b) => {
    const mask = Math.floor(rng() * 256);
    const rot = 1 + Math.floor(rng() * 7);
    return rotr8(b, rot) ^ mask;
  });

  const restoredBytes = new Array<number>(unmasked.length);
  for (let i = 0; i < perm.length; i += 1) {
    restoredBytes[perm[i]] = unmasked[i];
  }

  const actualCrc = crc16(restoredBytes);
  if (actualCrc !== expectedCrc) {
    return { ok: false, value: '', reason: 'Checksum CF2~ non valido (controlla seed o stringa)' };
  }

  try {
    return {
      ok: true,
      value: new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(restoredBytes)),
    };
  } catch {
    return { ok: false, value: '', reason: 'UTF-8 non valido' };
  }
}
`;

function buildTsEncryptedConfigModule(cf2Payload: string): string {
  return `import { DEFAULT_CF2_SEED, decodeCf2 } from '../utils/cf2Decoder';

// Solo stringa cifrata CF2~ nel codice sorgente: nessun valore in chiaro salvato nel repo.
export const ENCRYPTED_TOKEN_CF2 = ${JSON.stringify(cf2Payload)};

/**
 * Decifra il token solo in memoria a runtime quando serve all'app.
 */
export function getDecryptedToken(seedText = DEFAULT_CF2_SEED): string {
  const result = decodeCf2(ENCRYPTED_TOKEN_CF2, seedText);
  if (!result.ok) {
    throw new Error(result.reason || 'Impossibile decifrare la stringa CF2~');
  }
  return result.value;
}
`;
}

function buildVanillaConfigModule(cf2Payload: string): string {
  return `// Configurazione token cifrato CF2~ (solo valore cifrato nel codice sorgente).
(function () {
  var DEFAULT_CF2_SEED = 'seed-locale-default';
  var PAYLOAD_PREFIX = 'CF2~';
  var MAX_CF2_TOKENS = 512;

  function fnv1a32(str, initialSeed) {
    var h = (initialSeed === undefined ? 0x811c9dc5 : initialSeed) >>> 0;
    for (var i = 0; i < str.length; i += 1) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h >>> 0;
  }

  function createMulberry32(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6d2b79f5) >>> 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function rotr8(val, shift) {
    var s = ((shift % 8) + 8) % 8;
    return ((val >>> s) | (val << (8 - s))) & 0xff;
  }

  function crc16(bytes) {
    var crc = 0xffff;
    for (var i = 0; i < bytes.length; i += 1) {
      crc ^= bytes[i] << 8;
      for (var b = 0; b < 8; b += 1) {
        crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
      }
    }
    return crc >>> 0;
  }

  function buildPermutation(length, rng) {
    var perm = [];
    for (var i = 0; i < length; i += 1) perm.push(i);
    for (var j = length - 1; j > 0; j -= 1) {
      var k = Math.floor(rng() * (j + 1));
      var tmp = perm[j];
      perm[j] = perm[k];
      perm[k] = tmp;
    }
    return perm;
  }

  function decodeCf2(input, seedText) {
    var trimmed = String(input || '').trim();
    if (trimmed.indexOf(PAYLOAD_PREFIX) !== 0) {
      return { ok: false, value: '', reason: 'Manca prefisso CF2~' };
    }
    var rest = trimmed.slice(PAYLOAD_PREFIX.length);
    var splitHeader = rest.split('::');
    if (splitHeader.length !== 2) return { ok: false, value: '', reason: 'Header non valido' };
    var headerParts = splitHeader[0].split('~');
    if (headerParts.length !== 2) return { ok: false, value: '', reason: 'Salt/checksum non valido' };
    var salt32 = parseInt(headerParts[0], 16);
    var expectedCrc = parseInt(headerParts[1], 16);
    if (Number.isNaN(salt32) || Number.isNaN(expectedCrc)) {
      return { ok: false, value: '', reason: 'Header hex non valido' };
    }
    var rawTokens = splitHeader[1].split(/(?:~|\\/\\/|\\|)/).filter(Boolean);
    var masked = [];
    for (var i = 0; i < rawTokens.length; i += 1) {
      var tok = rawTokens[i];
      if (tok.charAt(0) === 'x') continue;
      if (!/^\\d{5}$/.test(tok)) return { ok: false, value: '', reason: 'Blocco non valido' };
      var val = parseInt(tok.slice(2), 10);
      if (val < 0 || val > 255) return { ok: false, value: '', reason: 'Byte fuori range' };
      masked.push(val);
    }
    if (masked.length === 0 || masked.length > MAX_CF2_TOKENS) {
      return { ok: false, value: '', reason: 'Lunghezza non valida' };
    }
    var cleanSeed = String(seedText || DEFAULT_CF2_SEED).trim() || DEFAULT_CF2_SEED;
    var rng = createMulberry32(fnv1a32(cleanSeed + '|' + salt32 + '|' + masked.length, 0x9e3779b9));
    var perm = buildPermutation(masked.length, rng);
    var restored = new Array(masked.length);
    for (var idx = 0; idx < masked.length; idx += 1) {
      var mask = Math.floor(rng() * 256);
      var rot = 1 + Math.floor(rng() * 7);
      restored[perm[idx]] = rotr8(masked[idx], rot) ^ mask;
    }
    if (crc16(restored) !== expectedCrc) {
      return { ok: false, value: '', reason: 'Checksum CF2~ non valido' };
    }
    try {
      return {
        ok: true,
        value: new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(restored)),
      };
    } catch {
      return { ok: false, value: '', reason: 'UTF-8 non valido' };
    }
  }

  window.ENCRYPTED_TOKEN_CF2 = ${JSON.stringify(cf2Payload)};
  window.decodeCf2 = decodeCf2;
  window.getDecryptedToken = function (seedText) {
    var result = decodeCf2(window.ENCRYPTED_TOKEN_CF2, seedText);
    if (!result.ok) throw new Error(result.reason || 'Decodifica CF2~ fallita');
    return result.value;
  };
})();
`;
}

/**
 * Generates clean project files containing ONLY the encrypted CF2~ string and its
 * runtime decoder. If the user pastes a plaintext secret, it is automatically encoded
 * into CF2~ first so a raw token is never written into project source code.
 */
export function buildCf2ProjectIntegration(options: {
  rawInput: string;
  seedText?: string;
  projectFiles: ProjectFile[];
}): BuildCf2IntegrationResult {
  const { rawInput, seedText, projectFiles } = options;
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      ok: false,
      error: 'Incolla prima una stringa cifrata CF2~ (oppure un token da cifrare al volo).',
    };
  }

  const cleanSeed = (seedText || DEFAULT_CF2_SEED).trim() || DEFAULT_CF2_SEED;
  let cf2Payload = trimmed;
  let wasAutoEncrypted = false;

  if (trimmed.startsWith('CF2~')) {
    const check = decodeCf2(trimmed, cleanSeed);
    if (!check.ok) {
      return {
        ok: false,
        error: `Stringa CF2~ non valida con questo seed: ${check.reason || 'formato errato'}.`,
      };
    }
  } else {
    const encoded = encodeCf2(trimmed, cleanSeed);
    if (!encoded.ok) {
      return { ok: false, error: encoded.reason || 'Impossibile cifrare in formato CF2~.' };
    }
    cf2Payload = encoded.value;
    wasAutoEncrypted = true;
  }

  // Final safety guard: never emit any plaintext secret pattern into generated files
  if (SECRET_IN_CLEAR_RE.test(cf2Payload)) {
    return { ok: false, error: 'Bloccato per sicurezza: il valore risultante contiene testo in chiaro.' };
  }

  const useTs = isTypeScriptOrReactProject(projectFiles);
  if (useTs) {
    return {
      ok: true,
      mode: 'typescript',
      cf2Payload,
      wasAutoEncrypted,
      files: [
        { path: 'src/utils/cf2Decoder.ts', content: TS_DECODER_MODULE },
        { path: 'src/config/encryptedToken.ts', content: buildTsEncryptedConfigModule(cf2Payload) },
      ],
      summary: 'Aggiunti src/utils/cf2Decoder.ts e src/config/encryptedToken.ts (solo stringa CF2~ cifrata).',
    };
  }

  return {
    ok: true,
    mode: 'vanilla',
    cf2Payload,
    wasAutoEncrypted,
    files: [{ path: 'cf2-config.js', content: buildVanillaConfigModule(cf2Payload) }],
    summary: 'Aggiunto cf2-config.js (solo stringa CF2~ cifrata, pronta per window.getDecryptedToken()).',
  };
}

export { buildCf2CompleteKit, type Cf2CompleteKitResult } from './cf2CompleteKit';
