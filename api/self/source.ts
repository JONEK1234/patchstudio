import type { IncomingMessage, ServerResponse } from 'node:http';
import { collectSelfSourceFiles } from '../../server/selfSourceCollector.ts';

type VercelRequest = IncomingMessage & {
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

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  if (req.method === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Allow', 'GET, OPTIONS');
    res.end();
    return;
  }

  if (req.method && req.method !== 'GET') {
    sendJson(res, 405, {
      ok: false,
      error: 'Metodo non consentito. Usa GET.',
    });
    return;
  }

  try {
    const files = await collectSelfSourceFiles();
    if (files.length === 0) {
      sendJson(res, 500, {
        ok: false,
        error: 'Sorgenti non trovati in questo deploy. Carica lo ZIP della repository.',
      });
      return;
    }
    sendJson(res, 200, { ok: true, name: 'PatchStudio', files });
  } catch (err) {
    sendJson(res, 500, {
      ok: false,
      error: err instanceof Error ? err.message : 'Errore lettura sorgenti dell’app.',
    });
  }
}
