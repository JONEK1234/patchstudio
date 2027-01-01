export interface Cf2DecodeResult {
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

  const rawTokens = splitHeader[1].split(/(?:~|\/\/|\|)/).filter(Boolean);
  const masked: number[] = [];
  for (const tok of rawTokens) {
    if (tok.startsWith('x')) continue;
    if (!/^\d{5}$/.test(tok)) {
      return { ok: false, value: '', reason: `Blocco non valido: ${tok}` };
    }
    const val = parseInt(tok.slice(2), 10);
    if (val < 0 || val > 255) {
      return { ok: false, value: '', reason: `Valore byte fuori range: ${tok}` };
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
  const streamSeed = fnv1a32(`${cleanSeed}|${salt32}|${masked.length}`, 0x9e3779b9);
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
    const expectedHex = expectedCrc.toString(16).toUpperCase().padStart(4, '0');
    const actualHex = actualCrc.toString(16).toUpperCase().padStart(4, '0');
    return {
      ok: false,
      value: '',
      reason: `Checksum non valido (atteso ${expectedHex}, trovato ${actualHex})`,
    };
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
