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

export interface Cf2CompleteKitResult {
  path: string;
  language: 'ts' | 'js';
  content: string;
  blockedBySecret: boolean;
}

/**
 * Generates a single standalone, copy-paste-ready CF2~ Vault file containing:
 * - encodeCf2() to encrypt tokens/values locally into CF2~
 * - decodeCf2() to decrypt CF2~ strings in memory
 * - ENCRYPTED_TOKEN_CF2 placeholder (or validated user-supplied CF2~ string)
 * - getDecryptedToken() helper
 * Never emits plaintext secrets.
 */
export function buildCf2CompleteKit(
  mode: 'typescript' | 'vanilla',
  cf2Payload = ''
): Cf2CompleteKitResult {
  const trimmed = cf2Payload.trim();
  const blockedBySecret = trimmed.length > 0 && containsPlaintextSecret(trimmed);
  const safePayload =
    !blockedBySecret && trimmed.startsWith('CF2~') ? trimmed : '';
  const serializedPayload = JSON.stringify(safePayload);

  if (mode === 'typescript') {
    const content = `/**
 * CF2~ Vault Kit completo (autonomo, 100% locale nel browser).
 * Contiene sia il cifratore (encodeCf2) che il decifratore (decodeCf2).
 * Nel codice sorgente inserisci SOLO la stringa cifrata CF2~, mai il token in chiaro.
 */

export interface Cf2Result {
  ok: boolean;
  value: string;
  reason?: string;
}

export const DEFAULT_CF2_SEED = 'seed-locale-default';
const PAYLOAD_PREFIX = 'CF2~';
const MAX_CF2_TOKENS = 512;

// Incolla qui la tua stringa cifrata CF2~ (lasciare vuoto se vuoi cifrarla a runtime).
export const ENCRYPTED_TOKEN_CF2 = ${serializedPayload};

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

function rotl8(val: number, shift: number): number {
  const s = ((shift % 8) + 8) % 8;
  return (((val << s) | (val >>> (8 - s))) & 0xff) >>> 0;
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

function randomUint32(): number {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return buf[0] >>> 0;
  }
  return Math.floor(Math.random() * 0xffffffff) >>> 0;
}

/**
 * Decifra una stringa CF2~ solo in memoria.
 */
export function decodeCf2(input: string, seedText = DEFAULT_CF2_SEED): Cf2Result {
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
    return { ok: false, value: '', reason: 'Stringa CF2~ troppo lunga' };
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

  if (crc16(restoredBytes) !== expectedCrc) {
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

/**
 * Cifra un token/valore in una stringa CF2~ pronta da salvare nel codice o nel database.
 */
export function encodeCf2(plainText: string, seedText = DEFAULT_CF2_SEED): Cf2Result {
  const trimmed = plainText.trim();
  if (!trimmed) {
    return { ok: false, value: '', reason: 'Inserisci prima il valore da cifrare' };
  }

  const bytes = Array.from(new TextEncoder().encode(trimmed));
  if (bytes.length === 0) {
    return { ok: false, value: '', reason: 'Contenuto vuoto' };
  }
  if (bytes.length > MAX_CF2_TOKENS) {
    return { ok: false, value: '', reason: 'Stringa troppo lunga per il formato CF2~' };
  }

  const cleanSeed = (seedText || DEFAULT_CF2_SEED).trim() || DEFAULT_CF2_SEED;
  const salt32 = randomUint32();
  const expectedCrc = crc16(bytes);

  const streamSeed = fnv1a32(\`\${cleanSeed}|\${salt32}|\${bytes.length}\`, 0x9e3779b9);
  const rng = createMulberry32(streamSeed);
  const perm = buildPermutation(bytes.length, rng);

  const tokens: string[] = [];
  for (let i = 0; i < perm.length; i += 1) {
    const origByte = bytes[perm[i]];
    const mask = Math.floor(rng() * 256);
    const rot = 1 + Math.floor(rng() * 7);
    const maskedByte = rotl8(origByte ^ mask, rot);
    const prefix = 10 + Math.floor(Math.random() * 90);
    tokens.push(\`\${prefix}\${String(maskedByte).padStart(3, '0')}\`);
    if ((i + 1) % 3 === 0) {
      const decoy = 100 + Math.floor(Math.random() * 899);
      tokens.push(\`x\${decoy}\`);
    }
  }

  const saltHex = salt32.toString(16).toUpperCase().padStart(8, '0');
  const crcHex = expectedCrc.toString(16).toUpperCase().padStart(4, '0');
  const encoded = \`\${PAYLOAD_PREFIX}\${saltHex}~\${crcHex}::\${tokens.join('|')}\`;

  const check = decodeCf2(encoded, cleanSeed);
  if (!check.ok || check.value !== trimmed) {
    return { ok: false, value: '', reason: 'Verifica codifica CF2~ non riuscita' };
  }

  return { ok: true, value: encoded };
}

/**
 * Decifra ENCRYPTED_TOKEN_CF2 solo in memoria a runtime quando serve all'app.
 */
export function getDecryptedToken(seedText = DEFAULT_CF2_SEED): string {
  if (!ENCRYPTED_TOKEN_CF2) {
    throw new Error('Imposta prima ENCRYPTED_TOKEN_CF2 con la tua stringa CF2~ cifrata.');
  }
  const result = decodeCf2(ENCRYPTED_TOKEN_CF2, seedText);
  if (!result.ok) {
    throw new Error(result.reason || 'Impossibile decifrare ENCRYPTED_TOKEN_CF2');
  }
  return result.value;
}
`;
    return {
      path: 'src/utils/cf2Vault.ts',
      language: 'ts',
      content,
      blockedBySecret,
    };
  }

  const vanillaContent = `/**
 * CF2~ Vault Kit completo per HTML / JavaScript (autonomo, 100% locale nel browser).
 * Espone window.CF2Vault con encodeCf2(), decodeCf2(), getDecryptedToken().
 * Nel codice sorgente inserisci SOLO la stringa cifrata CF2~, mai il token in chiaro.
 */
(function () {
  var DEFAULT_CF2_SEED = 'seed-locale-default';
  var PAYLOAD_PREFIX = 'CF2~';
  var MAX_CF2_TOKENS = 512;

  // Incolla qui la tua stringa cifrata CF2~ (lasciare vuoto se vuoi cifrarla a runtime).
  var ENCRYPTED_TOKEN_CF2 = ${serializedPayload};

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

  function rotl8(val, shift) {
    var s = ((shift % 8) + 8) % 8;
    return (((val << s) | (val >>> (8 - s))) & 0xff) >>> 0;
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

  function randomUint32() {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      var buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      return buf[0] >>> 0;
    }
    return Math.floor(Math.random() * 0xffffffff) >>> 0;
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
    } catch (e) {
      return { ok: false, value: '', reason: 'UTF-8 non valido' };
    }
  }

  function encodeCf2(plainText, seedText) {
    var trimmed = String(plainText || '').trim();
    if (!trimmed) return { ok: false, value: '', reason: 'Inserisci il valore da cifrare' };
    var bytes = Array.from(new TextEncoder().encode(trimmed));
    if (bytes.length === 0 || bytes.length > MAX_CF2_TOKENS) {
      return { ok: false, value: '', reason: 'Lunghezza non valida per CF2~' };
    }
    var cleanSeed = String(seedText || DEFAULT_CF2_SEED).trim() || DEFAULT_CF2_SEED;
    var salt32 = randomUint32();
    var expectedCrc = crc16(bytes);
    var rng = createMulberry32(fnv1a32(cleanSeed + '|' + salt32 + '|' + bytes.length, 0x9e3779b9));
    var perm = buildPermutation(bytes.length, rng);
    var tokens = [];
    for (var i = 0; i < perm.length; i += 1) {
      var origByte = bytes[perm[i]];
      var mask = Math.floor(rng() * 256);
      var rot = 1 + Math.floor(rng() * 7);
      var maskedByte = rotl8(origByte ^ mask, rot);
      var prefix = 10 + Math.floor(Math.random() * 90);
      tokens.push(String(prefix) + String(maskedByte).padStart(3, '0'));
      if ((i + 1) % 3 === 0) {
        tokens.push('x' + String(100 + Math.floor(Math.random() * 899)));
      }
    }
    var saltHex = salt32.toString(16).toUpperCase().padStart(8, '0');
    var crcHex = expectedCrc.toString(16).toUpperCase().padStart(4, '0');
    var encoded = PAYLOAD_PREFIX + saltHex + '~' + crcHex + '::' + tokens.join('|');
    var check = decodeCf2(encoded, cleanSeed);
    if (!check.ok || check.value !== trimmed) {
      return { ok: false, value: '', reason: 'Verifica codifica CF2~ fallita' };
    }
    return { ok: true, value: encoded };
  }

  function getDecryptedToken(seedText) {
    if (!ENCRYPTED_TOKEN_CF2) {
      throw new Error('Imposta prima ENCRYPTED_TOKEN_CF2 con la tua stringa CF2~ cifrata.');
    }
    var result = decodeCf2(ENCRYPTED_TOKEN_CF2, seedText);
    if (!result.ok) throw new Error(result.reason || 'Decodifica CF2~ fallita');
    return result.value;
  }

  window.ENCRYPTED_TOKEN_CF2 = ENCRYPTED_TOKEN_CF2;
  window.decodeCf2 = decodeCf2;
  window.encodeCf2 = encodeCf2;
  window.getDecryptedToken = getDecryptedToken;
  window.CF2Vault = {
    DEFAULT_CF2_SEED: DEFAULT_CF2_SEED,
    ENCRYPTED_TOKEN_CF2: ENCRYPTED_TOKEN_CF2,
    encodeCf2: encodeCf2,
    decodeCf2: decodeCf2,
    getDecryptedToken: getDecryptedToken,
  };
})();
`;
  return {
    path: 'cf2-vault.js',
    language: 'js',
    content: vanillaContent,
    blockedBySecret,
  };
}

