import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

function formatVeidDigitsRome(date: Date): string {
  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Rome',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).formatToParts(date);
    const get = (type: string) => parts.find((p) => p.type === type)?.value || '00';
    const hour = get('hour') === '24' ? '00' : get('hour');
    return `${get('year')}${get('month')}${get('day')}${hour}${get('minute')}${get('second')}`;
  } catch {
    const pad = (n: number) => String(n).padStart(2, '0');
    return [
      date.getUTCFullYear(),
      pad(date.getUTCMonth() + 1),
      pad(date.getUTCDate()),
      pad(date.getUTCHours()),
      pad(date.getUTCMinutes()),
      pad(date.getUTCSeconds()),
    ].join('');
  }
}

function resolveVeidStamp(): {code: string; iso: string} {
  const veidPath = path.resolve(__dirname, 'VEid');
  if (fs.existsSync(veidPath)) {
    try {
      const raw = fs.readFileSync(veidPath, 'utf8');
      const isoMatch = raw.match(/(?:Data\/Ora \(ISO\)|Aggiornato il):\s*([^\r\n]+)/i);
      const parsedIso = isoMatch ? isoMatch[1].trim() : '';
      if (parsedIso) {
        const parsedDate = new Date(parsedIso);
        if (!Number.isNaN(parsedDate.getTime())) {
          return {
            code: formatVeidDigitsRome(parsedDate),
            iso: parsedDate.toISOString(),
          };
        }
      }
      const codeMatch = raw.match(/Codice VEid:\s*(\d{8,14})/i);
      if (codeMatch) {
        return {
          code: codeMatch[1],
          iso: new Date().toISOString(),
        };
      }
    } catch {
      // fall through to current build timestamp
    }
  }
  const now = new Date();
  return {code: formatVeidDigitsRome(now), iso: now.toISOString()};
}

export default defineConfig(() => {
  const veid = resolveVeidStamp();
  return {
    define: {
      __VEID_CODE__: JSON.stringify(veid.code),
      __VEID_ISO__: JSON.stringify(veid.iso),
    },
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
      // Stamps all built hashed JS/CSS/font/image files into dist/sw.js so opening
      // the app URL completely offline (including iPhone Home Screen) always works.
      {
        name: 'inject-sw-precache',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) return;
          const distDir = path.resolve(__dirname, 'dist');
          const unusedAiStudioDir = path.resolve(distDir, 'assets/aistudio');
          if (fs.existsSync(unusedAiStudioDir)) {
            fs.rmSync(unusedAiStudioDir, {recursive: true, force: true});
          }
          const swPath = path.resolve(distDir, 'sw.js');
          if (!fs.existsSync(swPath)) return;

          const collected: string[] = [];
          const walk = (dir: string) => {
            for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
              const full = path.join(dir, entry.name);
              const rel = path.relative(distDir, full).replace(/\\/g, '/');
              if (entry.isDirectory()) {
                if (rel === 'assets/aistudio' || rel.startsWith('assets/aistudio/')) continue;
                walk(full);
              } else if (entry.isFile()) {
                if (rel === 'sw.js' || rel === 'patchstudio-standalone.html') continue;
                if (/\.(?:js|mjs|css|html|png|jpg|jpeg|webp|svg|ico|woff|woff2|json)$/i.test(rel)) {
                  collected.push('/' + rel);
                }
              }
            }
          };
          walk(distDir);

          const buildVersion = Date.now().toString(36);
          const swSource = fs.readFileSync(swPath, 'utf8');
          const updated = swSource
            .replace("'__PS_CACHE_VERSION__'", JSON.stringify(buildVersion))
            .replace('/* __PS_PRECACHE_ASSETS__ */ []', JSON.stringify(collected));
          fs.writeFileSync(swPath, updated, 'utf8');
        },
      },
    ],
    build: {
      cssMinify: true,
      target: 'es2020',
      rollupOptions: {
        output: {
          manualChunks(id: string) {
            if (!id.includes('node_modules')) return undefined;
            if (id.includes('react-dom') || /node_modules\/react\//.test(id)) {
              return 'react-vendor';
            }
            if (id.includes('lucide-react')) {
              return 'icons-vendor';
            }
            if (id.includes('jszip')) {
              return 'jszip-vendor';
            }
            return undefined;
          },
        },
      },
    },
    // Pre-bundle pre-installed React hook libraries at boot so lazy discovery
    // with HMR disabled cannot split React across mismatched .vite/deps hashes.
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'lucide-react'],
    },
    resolve: {
      dedupe: ['react', 'react-dom'],
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
