import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import cookieParser from 'cookie-parser';
import express from 'express';
import { createServer as createViteServer } from 'vite';
import {
  SESSION_COOKIE_NAME,
  STATE_COOKIE_NAME,
  consumeOAuthState,
  createOAuthState,
  deleteSessionToken,
  getRedirectUri,
  getSessionToken,
  isAllowedRequestOrigin,
  renderOAuthCallbackHtml,
  saveSessionToken,
} from './server/oauthHelpers.ts';
import { bundleReactPreview, type PreviewInputFile } from './server/previewBundler.ts';
import { ghApiFetch } from './server/githubHelpers.ts';
import { registerGitHubPushRoute } from './server/githubPushRoute.ts';
import { registerSelfSourceRoute } from './server/selfSourceRoute.ts';

const GITHUB_AUTHORIZE_URL = 'https://github.com/login/oauth/authorize';
const GITHUB_TOKEN_URL = 'https://github.com/login/oauth/access_token';
const GITHUB_SCOPE = 'repo read:user';

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '50mb' }));
app.use(cookieParser());
app.use((err: { type?: string; status?: number; message?: string }, req: express.Request, res: express.Response, next: express.NextFunction) => {
  if (req.path.startsWith('/api/')) {
    const status = err?.status;
    if (err?.type === 'entity.too.large' || status === 413) {
      res.status(413).json({
        ok: false,
        error: 'Il progetto supera il limite di dimensione per la compilazione live. Prova a vedere la Struttura app.',
        warnings: [],
        stubbedPackages: [],
        durationMs: 0,
      });
      return;
    }
    if (err instanceof SyntaxError && status === 400) {
      res.status(400).json({
        ok: false,
        error: 'Richiesta JSON non valida inviata al compilatore live.',
        warnings: [],
        stubbedPackages: [],
        durationMs: 0,
      });
      return;
    }
  }
  next(err);
});

const BASE_COOKIE_OPTIONS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  partitioned: true,
  path: '/',
};

const STATE_COOKIE_BASE = {
  httpOnly: true,
  secure: true,
  sameSite: 'none' as const,
  partitioned: true,
  path: '/auth/callback',
};


function isOAuthConfigured(): boolean {
  const id = process.env['GITHUB_CLIENT_ID'] || '';
  const secret = process.env['GITHUB_CLIENT_SECRET'] || '';
  return Boolean(
    id &&
      secret &&
      id !== 'MY_GITHUB_CLIENT_ID' &&
      secret !== 'MY_GITHUB_CLIENT_SECRET'
  );
}

// 1. Check OAuth status and return authenticated GitHub profile (token never leaves server)
app.get('/api/auth/status', async (req, res) => {
  const oauthConfigured = isOAuthConfigured();
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const token = getSessionToken(sid);

  if (!token) {
    res.json({ connected: false, oauthConfigured, user: null });
    return;
  }

  try {
    const user = await ghApiFetch<{ login: string; avatar_url: string; name: string | null }>(
      token,
      '/user'
    );
    res.json({ connected: true, oauthConfigured, user });
  } catch {
    deleteSessionToken(sid);
    res.clearCookie(SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
    res.json({ connected: false, oauthConfigured, user: null });
  }
});

// 2. Return GitHub OAuth authorize URL and set browser-bound CSRF nonce cookie
app.get('/api/auth/url', (_req, res) => {
  if (!isOAuthConfigured()) {
    res.status(400).json({
      error: 'Configura GITHUB_CLIENT_ID e GITHUB_CLIENT_SECRET in Settings > Secrets per attivare il login rapido GitHub.',
    });
    return;
  }
  const clientId = process.env['GITHUB_CLIENT_ID']!;

  const { state, nonce } = createOAuthState();
  res.cookie(STATE_COOKIE_NAME, nonce, {
    ...STATE_COOKIE_BASE,
    maxAge: 10 * 60 * 1000,
  });

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: getRedirectUri('/auth/callback'),
    response_type: 'code',
    scope: GITHUB_SCOPE,
    state,
  });

  res.json({ url: `${GITHUB_AUTHORIZE_URL}?${params.toString()}` });
});

// 3. OAuth callback (both with and without trailing slash)
app.get(['/auth/callback', '/auth/callback/'], async (req, res) => {
  const error = typeof req.query['error'] === 'string' ? req.query['error'] : undefined;
  const code = typeof req.query['code'] === 'string' ? req.query['code'] : undefined;
  const state = typeof req.query['state'] === 'string' ? req.query['state'] : undefined;
  const stateNonce = req.cookies?.[STATE_COOKIE_NAME] as string | undefined;

  res.clearCookie(STATE_COOKIE_NAME, STATE_COOKIE_BASE);

  if (error || !code || !consumeOAuthState(state, stateNonce)) {
    res
      .status(400)
      .type('html')
      .send(renderOAuthCallbackHtml(false, error || 'Verifica di sicurezza non riuscita'));
    return;
  }

  try {
    const tokenResp = await fetch(GITHUB_TOKEN_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        client_id: process.env['GITHUB_CLIENT_ID'] || '',
        client_secret: process.env['GITHUB_CLIENT_SECRET'] || '',
        code,
        redirect_uri: getRedirectUri('/auth/callback'),
      }),
    });

    const tokenData = (await tokenResp.json()) as {
      access_token?: string;
      error?: string;
      error_description?: string;
    };

    if (!tokenResp.ok || !tokenData.access_token) {
      throw new Error(tokenData.error_description || tokenData.error || 'Scambio token fallito');
    }

    const sessionId = crypto.randomBytes(32).toString('hex');
    saveSessionToken(sessionId, tokenData.access_token);
    res.cookie(SESSION_COOKIE_NAME, sessionId, {
      ...BASE_COOKIE_OPTIONS,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    res.type('html').send(renderOAuthCallbackHtml(true));
  } catch (err) {
    console.error('GitHub OAuth callback error:', err);
    res
      .status(500)
      .type('html')
      .send(renderOAuthCallbackHtml(false, 'Errore durante il collegamento con GitHub'));
  }
});

// 4. Logout (Origin CSRF check required on SameSite=None cookie mutations)
app.post('/api/auth/logout', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin, req.headers['x-forwarded-host'], req.headers.host)) {
    res.status(403).json({ error: 'Origine non autorizzata' });
    return;
  }
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  deleteSessionToken(sid);
  res.clearCookie(SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
  res.json({ ok: true });
});

// 5. List authenticated user's repositories
app.get('/api/github/repos', async (req, res) => {
  const sid = req.cookies?.[SESSION_COOKIE_NAME] as string | undefined;
  const token = getSessionToken(sid);
  if (!token) {
    res.status(401).json({ error: 'Non connesso a GitHub' });
    return;
  }

  try {
    const repos = await ghApiFetch<
      Array<{
        id: number;
        name: string;
        full_name: string;
        private: boolean;
        default_branch: string;
        html_url: string;
        owner: { login: string };
      }>
    >(token, '/user/repos?per_page=60&sort=updated&affiliation=owner');
    res.json({ repos });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Errore lettura repository' });
  }
});


registerGitHubPushRoute(app);

// 7. Stateless in-memory React / TypeScript / Vite live preview bundler
app.post('/api/preview/bundle', async (req, res) => {
  try {
    const body = req.body as {
      projectName?: unknown;
      files?: unknown;
      skipServerAssets?: unknown;
    };
    const projectName =
      typeof body?.projectName === 'string' && body.projectName.trim()
        ? body.projectName.trim().slice(0, 120)
        : 'Anteprima App';
    const rawFiles = Array.isArray(body?.files) ? (body.files as PreviewInputFile[]) : [];
    if (rawFiles.length === 0) {
      res.status(400).json({
        ok: false,
        error: 'Nessun file ricevuto per la compilazione dell’anteprima.',
        warnings: [],
        stubbedPackages: [],
        durationMs: 0,
      });
      return;
    }
    const result = await bundleReactPreview(projectName, rawFiles, {
      skipServerAssets: Boolean(body?.skipServerAssets),
    });
    res.status(result.ok ? 200 : 422).json(result);
  } catch (err) {
    res.status(500).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Errore compilazione anteprima.',
      warnings: [],
      stubbedPackages: [],
      durationMs: 0,
    });
  }
});


registerSelfSourceRoute(app);

async function startServer() {
  const port = Number(process.env['PORT'] || 3000);

  // Ensure compliant PWA & icon headers on both dev and Node production server
  app.use((req, res, next) => {
    if (req.path === '/sw.js') {
      res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
      res.setHeader('Service-Worker-Allowed', '/');
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    } else if (req.path === '/manifest.json' || req.path === '/manifest.webmanifest') {
      res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
    } else if (
      req.path === '/pwa-192x192.png' ||
      req.path === '/pwa-512x512.png' ||
      req.path === '/pwa-maskable-512x512.png' ||
      req.path === '/apple-touch-icon.png'
    ) {
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=86400');
    } else if (req.path === '/icon.svg') {
      res.setHeader('Content-Type', 'image/svg+xml');
      res.setHeader('Cache-Control', 'public, max-age=86400');
    }
    next();
  });

  if (process.env['NODE_ENV'] !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve('dist');
    app.use(express.static(distPath));
    app.get(/.*/, (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }
  app.listen(port, '0.0.0.0', () => {
    console.log(`PatchStudio server listening on http://0.0.0.0:${port}`);
  });
}

process.on('unhandledRejection', (reason) => {
  console.error('[PatchStudio server unhandledRejection]', reason);
});

startServer();
