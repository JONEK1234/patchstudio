import fs from 'node:fs/promises';
import path from 'node:path';
import type { Express } from 'express';

const SELF_SOURCE_ROOT_FILES = new Set([
  'index.html',
  'package.json',
  'tsconfig.json',
  'vite.config.ts',
  'vite.single.config.ts',
  'vercel.json',
  'metadata.json',
  'server.ts',
  '.env.example',
  'VERCEL_FIX_OK.md',
  'VEid',
  'public/manifest.json',
  'public/sw.js',
  'public/icon.svg',
]);
const SELF_SOURCE_BINARY_FILES: Array<{ path: string; mimeType: string }> = [
  { path: 'public/pwa-192x192.png', mimeType: 'image/png' },
  { path: 'public/pwa-512x512.png', mimeType: 'image/png' },
  { path: 'public/pwa-maskable-512x512.png', mimeType: 'image/png' },
  { path: 'public/apple-touch-icon.png', mimeType: 'image/png' },
];
const SELF_SOURCE_DIRS = ['src', 'server', 'api'];
const SELF_SOURCE_EXT = /\.(ts|tsx|js|jsx|mjs|cjs|css|html|json|md|svg)$/i;
const SELF_SOURCE_SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'dist-single',
  '.git',
  '.aistudio',
  '.system_generated',
  '.tempmediastorage',
]);
const MAX_SELF_FILE_BYTES = 400 * 1024;
const MAX_SELF_FILES = 220;

export function registerSelfSourceRoute(app: Express): void {

app.get('/api/self/source', async (_req, res) => {
  const rootDir = path.resolve(process.cwd());
  const collected: Array<{
    path: string;
    content: string;
    sizeBytes: number;
    updatedAt: number;
    isBinary?: boolean;
    mimeType?: string;
  }> = [];

  const tryReadFile = async (relPath: string) => {
    if (collected.length >= MAX_SELF_FILES) return;
    const normalized = relPath.replace(/\\/g, '/');
    const resolved = path.resolve(rootDir, normalized);
    if (!resolved.startsWith(rootDir + path.sep)) return;
    try {
      const stat = await fs.stat(resolved);
      if (!stat.isFile() || stat.size > MAX_SELF_FILE_BYTES) return;
      const content = await fs.readFile(resolved, 'utf8');
      collected.push({
        path: normalized,
        content,
        sizeBytes: stat.size,
        updatedAt: Math.floor(stat.mtimeMs),
      });
    } catch {
      // skip unreadable or missing optional files
    }
  };

  const tryReadBinaryFile = async (relPath: string, mimeType: string) => {
    if (collected.length >= MAX_SELF_FILES) return;
    const normalized = relPath.replace(/\\/g, '/');
    const resolved = path.resolve(rootDir, normalized);
    if (!resolved.startsWith(rootDir + path.sep)) return;
    try {
      const stat = await fs.stat(resolved);
      if (!stat.isFile() || stat.size > MAX_SELF_FILE_BYTES) return;
      const buffer = await fs.readFile(resolved);
      collected.push({
        path: normalized,
        content: `data:${mimeType};base64,${buffer.toString('base64')}`,
        isBinary: true,
        mimeType,
        sizeBytes: stat.size,
        updatedAt: Math.floor(stat.mtimeMs),
      });
    } catch {
      // skip unreadable or missing optional binary files
    }
  };

  const walkDir = async (relDir: string) => {
    if (collected.length >= MAX_SELF_FILES) return;
    const resolvedDir = path.resolve(rootDir, relDir);
    if (!resolvedDir.startsWith(rootDir + path.sep)) return;
    let entries;
    try {
      entries = await fs.readdir(resolvedDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (collected.length >= MAX_SELF_FILES) break;
      if (entry.name.startsWith('.')) continue;
      const childRel = path.posix.join(relDir, entry.name);
      if (entry.isDirectory()) {
        if (SELF_SOURCE_SKIP_DIRS.has(entry.name)) continue;
        await walkDir(childRel);
      } else if (entry.isFile() && SELF_SOURCE_EXT.test(entry.name)) {
        await tryReadFile(childRel);
      }
    }
  };

  try {
    for (const rootFile of SELF_SOURCE_ROOT_FILES) {
      await tryReadFile(rootFile);
    }
    for (const binFile of SELF_SOURCE_BINARY_FILES) {
      await tryReadBinaryFile(binFile.path, binFile.mimeType);
    }
    for (const dir of SELF_SOURCE_DIRS) {
      await walkDir(dir);
    }
    collected.sort((a, b) => a.path.localeCompare(b.path));
    res.json({ ok: true, name: 'PatchStudio', files: collected });
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Errore lettura sorgenti dell’app.',
    });
  }
});
}
