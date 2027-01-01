import { useCallback, useEffect, useState } from 'react';
import { isIOSDevice, isStandalonePwa } from '../utils/iphoneDownload';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

declare global {
  interface Window {
    __psDeferredInstallPrompt?: BeforeInstallPromptEvent | null;
  }
}

function detectAndroid(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android/i.test(navigator.userAgent || '');
}

function detectInAppBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /FBAN|FBAV|Instagram|Line\/|MicroMessenger|WhatsApp|Telegram|Snapchat|Twitter|GSA\/|; wv\)/i.test(
    ua
  );
}

function detectInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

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

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(() =>
    typeof window !== 'undefined' ? window.__psDeferredInstallPrompt ?? null : null
  );
  const [isInstalled, setIsInstalled] = useState<boolean>(() => isStandalonePwa());
  const [isIOS, setIsIOS] = useState<boolean>(() => isIOSDevice());
  const [isAndroid, setIsAndroid] = useState<boolean>(() => detectAndroid());
  const [isInAppBrowser, setIsInAppBrowser] = useState<boolean>(() => detectInAppBrowser());
  const [isInIframe, setIsInIframe] = useState<boolean>(() => detectInIframe());
  const [swReady, setSwReady] = useState<boolean>(false);
  const [manifestOk, setManifestOk] = useState<boolean | null>(null);
  const [isSecure, setIsSecure] = useState<boolean>(() =>
    typeof window !== 'undefined' ? Boolean(window.isSecureContext) : true
  );

  useEffect(() => {
    setIsInstalled(isStandalonePwa());
    setIsIOS(isIOSDevice());
    setIsAndroid(detectAndroid());
    setIsInAppBrowser(detectInAppBrowser());
    setIsInIframe(detectInIframe());
    setIsSecure(Boolean(window.isSecureContext));

    if (window.__psDeferredInstallPrompt) {
      setDeferredPrompt(window.__psDeferredInstallPrompt);
    }

    const sw = getSafeServiceWorker();
    if (sw) {
      try {
        sw.getRegistration('/')
          .then((reg) => {
            if (reg) setSwReady(Boolean(reg.active || reg.installing || reg.waiting));
          })
          .catch(() => {});
      } catch {
        // Ignore SecurityError in sandboxed contexts
      }
    }

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      const promptEvent = e as BeforeInstallPromptEvent;
      window.__psDeferredInstallPrompt = promptEvent;
      setDeferredPrompt(promptEvent);
    };

    const handlePromptReady = () => {
      if (window.__psDeferredInstallPrompt) {
        setDeferredPrompt(window.__psDeferredInstallPrompt);
      }
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      window.__psDeferredInstallPrompt = null;
      setDeferredPrompt(null);
    };

    const handleSwUpdated = (e: Event) => {
      const detail = (e as CustomEvent<{ ok?: boolean }>).detail;
      if (detail?.ok) setSwReady(true);
    };

    const mediaQuery =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(display-mode: standalone)')
        : null;
    const handleDisplayModeChange = () => {
      setIsInstalled(isStandalonePwa());
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('ps-pwa-prompt-ready', handlePromptReady);
    window.addEventListener('appinstalled', handleAppInstalled);
    window.addEventListener('ps-sw-updated', handleSwUpdated);
    if (mediaQuery && typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', handleDisplayModeChange);
    }

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('ps-pwa-prompt-ready', handlePromptReady);
      window.removeEventListener('appinstalled', handleAppInstalled);
      window.removeEventListener('ps-sw-updated', handleSwUpdated);
      if (mediaQuery && typeof mediaQuery.removeEventListener === 'function') {
        mediaQuery.removeEventListener('change', handleDisplayModeChange);
      }
    };
  }, []);

  const checkDiagnostics = useCallback(async (): Promise<{
    manifestOk: boolean;
    swOk: boolean;
    detail: string;
  }> => {
    let mOk = false;
    try {
      const res = await fetch('/manifest.json', {
        cache: 'no-store',
        credentials: 'same-origin',
      });
      if (res.ok) {
        const json = (await res.json()) as {
          name?: string;
          icons?: Array<{ src?: string; sizes?: string }>;
          display?: string;
        };
        mOk = Boolean(
          json?.name &&
            json?.display &&
            Array.isArray(json?.icons) &&
            json.icons.some((i) => i.sizes?.includes('192')) &&
            json.icons.some((i) => i.sizes?.includes('512'))
        );
      }
    } catch {
      mOk = false;
    }
    setManifestOk(mOk);

    const sw = getSafeServiceWorker();
    let swOk = false;
    if (sw) {
      try {
        const reg = await sw.getRegistration('/');
        swOk = Boolean(reg?.active || reg?.installing || reg?.waiting);
      } catch {
        swOk = false;
      }
    }
    setSwReady(swOk);

    return {
      manifestOk: mOk,
      swOk,
      detail:
        mOk && swOk
          ? 'Manifest e Service Worker pronti.'
          : !mOk
          ? 'Manifest non trovato sul server: verifica che il deploy su Vercel sia aggiornato.'
          : 'Service Worker non ancora attivo: tocca "Ripara e ricarica".',
    };
  }, []);

  const install = useCallback(async (): Promise<boolean> => {
    const promptEvent = deferredPrompt ?? window.__psDeferredInstallPrompt ?? null;
    if (!promptEvent) return false;
    try {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      window.__psDeferredInstallPrompt = null;
      setDeferredPrompt(null);
      if (outcome === 'accepted') {
        setIsInstalled(true);
        return true;
      }
      return false;
    } catch {
      window.__psDeferredInstallPrompt = null;
      setDeferredPrompt(null);
      return false;
    }
  }, [deferredPrompt]);

  const refreshServiceWorker = useCallback(async (): Promise<boolean> => {
    const sw = getSafeServiceWorker();
    if (!sw) {
      return false;
    }
    try {
      const reg = await sw.register('/sw.js', {
        scope: '/',
        updateViaCache: 'none',
      });
      await reg.update();
      if (reg.waiting) {
        reg.waiting.postMessage({ type: 'SKIP_WAITING' });
      }
      setSwReady(true);
      return true;
    } catch {
      return false;
    }
  }, []);

  const repairPwa = useCallback(async (): Promise<{ ok: boolean; message: string }> => {
    try {
      // Clear stale caches (including legacy Workbox caches from old deploys)
      if (typeof caches !== 'undefined') {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
    } catch {
      // ignore
    }

    const sw = getSafeServiceWorker();
    if (!sw) {
      return {
        ok: false,
        message: 'Apri il link HTTPS di Vercel direttamente in Chrome o Safari per attivare la PWA.',
      };
    }

    try {
      const regs = await sw.getRegistrations();
      await Promise.all(regs.map((r) => r.unregister()));
    } catch {
      // ignore
    }

    try {
      const reg = await sw.register('/sw.js', {
        scope: '/',
        updateViaCache: 'none',
      });
      await reg.update();
      setSwReady(true);
      const diag = await checkDiagnostics();
      return {
        ok: diag.manifestOk,
        message: diag.manifestOk
          ? 'Cache pulita e Service Worker reinstallato! Ricarica la pagina o premi "Installa app".'
          : 'Service Worker reinstallato, ma manifest.json non risponde: controlla il deploy su Vercel.',
      };
    } catch {
      return {
        ok: false,
        message: 'Impossibile registrare il Service Worker in questa scheda. Aprila in Chrome o Safari su HTTPS.',
      };
    }
  }, [checkDiagnostics]);

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    isAndroid,
    isInAppBrowser,
    isInIframe,
    isSecure,
    swReady,
    manifestOk,
    install,
    refreshServiceWorker,
    repairPwa,
    checkDiagnostics,
  };
}
