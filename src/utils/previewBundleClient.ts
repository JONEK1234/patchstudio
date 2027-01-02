import { ProjectFile } from '../types';
import { buildIphoneDownloadBridgeScript, loadProjectIframeStorage } from './iphoneDownload';
import {
  PREVIEW_ASSETS_PLACEHOLDER,
  buildClientAssetScript,
  prepareFilesForServerBundle,
} from './previewAssets';
import { buildVisualEditorScript } from './visualEditEngine';

interface BundleResponse {
  ok: boolean;
  html?: string;
  error?: string;
  warnings?: string[];
}

export interface BundleClientResult {
  html: string;
  error: string | null;
  backendUnavailable?: boolean;
  warnings: string[];
  aborted?: boolean;
}

const STATIC_HOST_MSG =
  'Anteprima live React disponibile solo con server attivo (AI Studio). Su Vercel puoi comunque modificare, usare Ponte AI, Studio Codice e pubblicare normalmente.';

export async function requestPreviewBundle(params: {
  projectId?: string;
  projectName: string;
  files: ProjectFile[];
  signal: AbortSignal;
}): Promise<BundleClientResult> {
  const { projectId, projectName, files, signal } = params;
  try {
    const res = await fetch('/api/preview/bundle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        projectName,
        skipServerAssets: true,
        files: prepareFilesForServerBundle(files),
      }),
      signal,
    });
    const contentType = res.headers.get('content-type') || '';
    const isJson = contentType.includes('application/json');

    if (!res.ok) {
      let serverErr = '';
      let serverWarnings: string[] = [];
      if (isJson) {
        try {
          const errData = (await res.json()) as BundleResponse;
          serverErr = errData.error || '';
          if (Array.isArray(errData.warnings)) serverWarnings = errData.warnings;
        } catch {
          // fallback below
        }
      }
      if (signal.aborted) return { html: '', error: null, warnings: [], aborted: true };
      const isMissingBackend = res.status === 404 || res.status === 405;
      const fallbackMsg =
        res.status === 413
          ? 'Il progetto è troppo grande per la compilazione live. Puoi comunque vedere la Struttura app.'
          : isMissingBackend
            ? STATIC_HOST_MSG
            : `Errore del compilatore live (${res.status}). Puoi comunque vedere la Struttura app.`;
      return {
        html: '',
        error: serverErr || fallbackMsg,
        backendUnavailable: isMissingBackend,
        warnings: serverWarnings,
      };
    }

    if (!isJson) {
      if (signal.aborted) return { html: '', error: null, warnings: [], aborted: true };
      return { html: '', error: STATIC_HOST_MSG, backendUnavailable: true, warnings: [] };
    }

    const data = (await res.json()) as BundleResponse;
    if (signal.aborted) return { html: '', error: null, warnings: [], aborted: true };

    if (data.ok && data.html) {
      const clientAssetScript = buildClientAssetScript(files);
      const visualEditorScript = buildVisualEditorScript();
      const iphoneBridgeScript = buildIphoneDownloadBridgeScript({
        hosted: true,
        persistedStorage: projectId ? loadProjectIframeStorage(projectId) : {},
      });
      const combinedScripts = `${iphoneBridgeScript}\n${clientAssetScript}\n${visualEditorScript}`;
      const hydratedHtml = data.html.includes(PREVIEW_ASSETS_PLACEHOLDER)
        ? data.html.replace(PREVIEW_ASSETS_PLACEHOLDER, combinedScripts)
        : data.html.replace(/<\/head>/i, `${combinedScripts}\n</head>`);
      return { html: hydratedHtml, error: null, warnings: data.warnings || [] };
    }

    return {
      html: '',
      error: data.error || 'Compilazione anteprima non riuscita.',
      warnings: data.warnings || [],
    };
  } catch (err) {
    if (signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
      return { html: '', error: null, warnings: [], aborted: true };
    }
    return { html: '', error: STATIC_HOST_MSG, backendUnavailable: true, warnings: [] };
  }
}
