import { Check, Copy, Download, ExternalLink, Share2, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  dataUrlToBlob,
  formatBytes,
  IncomingDownloadPayload,
  inferMimeType,
  isIOSDevice,
  normalizeDownloadFilename,
  triggerBrowserAnchorDownload,
  triggerNativeShareFile,
} from '../utils/iphoneDownload';

interface MobileSaveSheetProps {
  payload: IncomingDownloadPayload | null;
  onClose: () => void;
  onToast: (msg: string) => void;
}

export function MobileSaveSheet({ payload, onClose, onToast }: MobileSaveSheetProps) {
  const [busyShare, setBusyShare] = useState(false);
  const [copiedText, setCopiedText] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const info = useMemo(() => {
    if (!payload) return null;
    const mimeType = inferMimeType(payload.mimeType, payload.filename, payload.dataUrl);
    const filename = normalizeDownloadFilename(payload.filename, mimeType);
    const blob = payload.dataUrl ? dataUrlToBlob(payload.dataUrl, mimeType) : null;
    const isImage = mimeType.toLowerCase().startsWith('image/');
    const isText =
      mimeType.toLowerCase().startsWith('text/') ||
      mimeType.toLowerCase().includes('json') ||
      mimeType.toLowerCase().includes('svg');
    return {
      filename,
      mimeType,
      blob,
      isImage,
      isText,
      sizeBytes: payload.sizeBytes || blob?.size || 0,
    };
  }, [payload]);

  useEffect(() => {
    setError(null);
    setCopiedText(false);
    setBusyShare(false);
  }, [payload?.id]);

  useEffect(() => {
    if (!payload) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [payload, onClose]);

  if (!payload || !info) return null;

  const isIOS = isIOSDevice();
  const canShareFiles =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function' && Boolean(info.blob);

  const handleShareSave = async () => {
    if (!info.blob) return;
    setBusyShare(true);
    setError(null);
    const status = await triggerNativeShareFile(info.blob, info.filename, info.mimeType);
    setBusyShare(false);
    if (status === 'shared') {
      onToast(info.isImage ? 'Immagine salvata o condivisa.' : 'File salvato o condiviso.');
      onClose();
    } else if (status === 'unsupported') {
      setError('Condivisione file non supportata da questo browser: usa "Scarica dal browser".');
    } else if (status === 'failed') {
      setError('Impossibile aprire la condivisione: prova "Scarica dal browser".');
    }
  };

  const handleDirectDownload = () => {
    setError(null);
    if (info.blob) {
      triggerBrowserAnchorDownload(info.blob, info.filename);
      onToast(`Download avviato: ${info.filename}`);
      if (!isIOS) onClose();
      return;
    }
    if (payload.fallbackUrl) {
      const a = document.createElement('a');
      a.href = payload.fallbackUrl;
      a.download = info.filename;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      onToast(`Apertura download: ${info.filename}`);
      onClose();
    }
  };

  const handleCopyText = async () => {
    if (!info.blob) return;
    try {
      const text = await info.blob.text();
      await navigator.clipboard.writeText(text);
      setCopiedText(true);
      onToast('Contenuto copiato negli appunti.');
      window.setTimeout(() => setCopiedText(false), 1800);
    } catch {
      setError('Impossibile copiare il testo.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center bg-black/65 backdrop-blur-[2px] p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Salva file"
    >
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#13161C] border border-slate-200 dark:border-[#242A36] shadow-2xl overflow-hidden">
        <div className="flex items-start justify-between gap-3 px-5 pt-4 pb-3 border-b border-slate-200 dark:border-[#242A36]">
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">
              {info.isImage ? 'Salva foto' : 'Salva file'}
            </h2>
            <p className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate mt-0.5">
              {info.filename}
              {info.sizeBytes > 0 ? ` · ${formatBytes(info.sizeBytes)}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#1E2430] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {info.isImage && payload.dataUrl && (
            <div className="space-y-2">
              <div className="rounded-xl overflow-hidden bg-slate-100 dark:bg-[#0C0E12] border border-slate-200 dark:border-[#242A36] flex items-center justify-center p-2">
                <img
                  src={payload.dataUrl}
                  alt={info.filename}
                  className="max-h-56 w-auto object-contain rounded-lg"
                />
              </div>
              {isIOS && (
                <p className="text-[11px] text-center text-slate-500 dark:text-slate-400">
                  Su iPhone tocca <strong>Salva in Foto / File</strong> oppure tieni premuta
                  l’immagine e scegli <strong>Aggiungi a Foto</strong>.
                </p>
              )}
            </div>
          )}

          {error && (
            <p className="text-xs text-rose-600 dark:text-rose-400 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-900/50 rounded-lg px-3 py-2">
              {error}
            </p>
          )}

          <div className="flex flex-col gap-2">
            {canShareFiles && (
              <button
                type="button"
                disabled={busyShare}
                onClick={() => void handleShareSave()}
                className="w-full flex items-center justify-center gap-2 py-3 px-4 rounded-xl text-sm font-semibold bg-emerald-600 hover:bg-emerald-500 text-white transition-colors disabled:opacity-60"
              >
                <Share2 className="w-4 h-4" />
                <span>
                  {busyShare
                    ? 'Apertura menu...'
                    : info.isImage
                      ? 'Salva in Foto / File'
                      : 'Salva / Condividi file'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={handleDirectDownload}
              className="w-full flex items-center justify-center gap-2 py-3 px-4 rounded-xl text-sm font-semibold bg-blue-600 hover:bg-blue-500 text-white transition-colors"
            >
              {info.blob ? (
                <Download className="w-4 h-4" />
              ) : (
                <ExternalLink className="w-4 h-4" />
              )}
              <span>{info.blob ? 'Scarica dal browser' : 'Apri file'}</span>
            </button>

            {info.isText && info.blob && (
              <button
                type="button"
                onClick={() => void handleCopyText()}
                className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-xl text-xs font-medium bg-slate-100 dark:bg-[#1E2430] hover:bg-slate-200 dark:hover:bg-[#272F3E] text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-[#30384A] transition-colors"
              >
                {copiedText ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedText ? 'Contenuto copiato' : 'Copia contenuto'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="w-full py-2.5 px-4 rounded-xl text-xs font-medium text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#1C212B] transition-colors"
            >
              Chiudi
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
