import type { IncomingMessage, ServerResponse } from 'node:http';
import { bundleReactPreview, type PreviewInputFile } from '../../server/previewBundler.ts';

const MAX_BODY_BYTES = 50 * 1024 * 1024;

type VercelRequest = IncomingMessage & {
  body?: unknown;
  method?: string;
};

type VercelResponse = ServerResponse & {
  status?: (code: number) => VercelResponse;
  json?: (body: unknown) => void;
};

class PayloadTooLargeError extends Error {
  constructor() {
    super('Il progetto supera il limite di dimensione per la compilazione live. Prova a vedere la Struttura app.');
    this.name = 'PayloadTooLargeError';
  }
}

function sendJson(res: VercelResponse, statusCode: number, payload: unknown): void {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(payload));
}

async function readJsonBody(req: VercelRequest): Promise<unknown> {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') {
      if (Buffer.byteLength(req.body, 'utf8') > MAX_BODY_BYTES) {
        throw new PayloadTooLargeError();
      }
      return JSON.parse(req.body);
    }
    return req.body;
  }

  const contentLength = Number(req.headers?.['content-length'] || 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
    throw new PayloadTooLargeError();
  }

  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
    totalBytes += buf.length;
    if (totalBytes > MAX_BODY_BYTES) {
      throw new PayloadTooLargeError();
    }
    chunks.push(buf);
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
      projectName?: unknown;
      files?: unknown;
      skipServerAssets?: unknown;
    };

    const rawFiles = Array.isArray(body?.files) ? (body.files as PreviewInputFile[]) : [];
    if (rawFiles.length === 0) {
      sendJson(res, 400, {
        ok: false,
        error: 'Nessun file ricevuto per la compilazione dell’anteprima.',
        warnings: [],
        stubbedPackages: [],
        durationMs: 0,
      });
      return;
    }

    const projectName =
      typeof body?.projectName === 'string' && body.projectName.trim()
        ? body.projectName.trim().slice(0, 120)
        : 'Anteprima App';
    const result = await bundleReactPreview(projectName, rawFiles, {
      skipServerAssets: Boolean(body?.skipServerAssets),
    });

    sendJson(res, result.ok ? 200 : 422, result);
  } catch (err) {
    if (err instanceof PayloadTooLargeError) {
      sendJson(res, 413, {
        ok: false,
        error: err.message,
        warnings: [],
        stubbedPackages: [],
        durationMs: 0,
      });
      return;
    }
    if (err instanceof SyntaxError) {
      sendJson(res, 400, {
        ok: false,
        error: 'Richiesta JSON non valida inviata al compilatore live.',
        warnings: [],
        stubbedPackages: [],
        durationMs: 0,
      });
      return;
    }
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
