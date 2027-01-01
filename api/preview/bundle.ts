import type { IncomingMessage, ServerResponse } from 'node:http';
import { bundleReactPreview, type PreviewInputFile } from '../../server/previewBundler.ts';

type VercelRequest = IncomingMessage & {
  body?: unknown;
  method?: string;
};

type VercelResponse = ServerResponse & {
  status?: (code: number) => VercelResponse;
  json?: (body: unknown) => void;
};

function sendJson(res: VercelResponse, statusCode: number, payload: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req: VercelRequest): Promise<unknown> {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      return JSON.parse(req.body);
    }
    return req.body;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw.trim()) return {};
  return JSON.parse(raw);
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Allow', 'POST, OPTIONS');
    res.end();
    return;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, {
      ok: false,
      error: 'Metodo non consentito. Usa POST.',
      warnings: [],
      stubbedPackages: [],
      durationMs: 0,
    });
    return;
  }

  try {
    const body = (await readJsonBody(req)) as {
      projectName?: string;
      files?: PreviewInputFile[];
      skipServerAssets?: boolean;
    };

    const files = Array.isArray(body?.files) ? body.files : [];
    if (files.length === 0) {
      sendJson(res, 400, {
        ok: false,
        error: 'Nessun file ricevuto per la compilazione dell’anteprima.',
        warnings: [],
        stubbedPackages: [],
        durationMs: 0,
      });
      return;
    }

    const projectName = typeof body?.projectName === 'string' ? body.projectName : 'Anteprima App';
    const result = await bundleReactPreview(projectName, files, {
      skipServerAssets: body?.skipServerAssets !== false,
    });

    sendJson(res, result.ok ? 200 : 422, result);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Errore compilazione anteprima.';
    sendJson(res, 500, {
      ok: false,
      error: message,
      warnings: [],
      stubbedPackages: [],
      durationMs: 0,
    });
  }
}
