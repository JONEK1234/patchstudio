import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, message: error?.message || 'Errore imprevisto' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="h-screen flex items-center justify-center p-6 bg-[#0C0E12] text-white">
          <div className="max-w-md w-full p-6 rounded-2xl bg-[#13161C] border border-[#252B37] space-y-4 text-center">
            <h1 className="text-lg font-semibold">Si è verificato un problema</h1>
            <p className="text-xs text-slate-400 font-mono break-all">
              {this.state.message}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 rounded-lg text-sm font-medium bg-blue-600 hover:bg-blue-500 text-white"
            >
              Ricarica PatchStudio
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <AppErrorBoundary>
    <App />
  </AppErrorBoundary>
);

function getSafeServiceWorker(): ServiceWorkerContainer | null {
  try {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      return null;
    }
    return navigator.serviceWorker ?? null;
  } catch {
    return null;
  }
}

// Register offline-first Service Worker immediately (safe on HTTPS & localhost; skips sandboxed iframes)
if (typeof window !== 'undefined') {
  const isLocalhost =
    window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';
  const canRegisterSw =
    window.location.protocol === 'https:' ||
    (window.location.protocol === 'http:' && isLocalhost);

  if (canRegisterSw) {
    const sw = getSafeServiceWorker();
    if (sw) {
      try {
        sw.register('/sw.js', { scope: '/', updateViaCache: 'none' })
          .then((reg) => {
            reg.addEventListener('updatefound', () => {
              const installing = reg.installing;
              if (!installing) return;
              installing.addEventListener('statechange', () => {
                if (installing.state === 'installed' && sw.controller) {
                  installing.postMessage({ type: 'SKIP_WAITING' });
                }
              });
            });
            reg.update().catch(() => {});
            window.dispatchEvent(new CustomEvent('ps-sw-updated', { detail: { ok: true } }));
          })
          .catch(() => {
            window.dispatchEvent(new CustomEvent('ps-sw-updated', { detail: { ok: false } }));
          });
      } catch {
        window.dispatchEvent(new CustomEvent('ps-sw-updated', { detail: { ok: false } }));
      }
    }

    // Request persistent storage during idle time so startup stays instant
    const requestPersist = () => {
      try {
        if (navigator.storage && typeof navigator.storage.persist === 'function') {
          navigator.storage.persist().catch(() => {});
        }
      } catch {
        // Ignore SecurityError in sandboxed contexts
      }
    };
    const win = window as Window & { requestIdleCallback?: (cb: () => void) => void };
    if (typeof win.requestIdleCallback === 'function') {
      win.requestIdleCallback(requestPersist);
    } else {
      globalThis.setTimeout(requestPersist, 1500);
    }
  }
}
