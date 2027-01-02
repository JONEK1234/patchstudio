import type { Express } from 'express';
import { collectSelfSourceFiles } from './selfSourceCollector.ts';

export function registerSelfSourceRoute(app: Express): void {
  app.get('/api/self/source', async (_req, res) => {
    try {
      const files = await collectSelfSourceFiles();
      res.setHeader('Cache-Control', 'no-store');
      res.json({ ok: true, name: 'PatchStudio', files });
    } catch (err) {
      res.status(500).json({
        ok: false,
        error: err instanceof Error ? err.message : 'Errore lettura sorgenti dell’app.',
      });
    }
  });
}
