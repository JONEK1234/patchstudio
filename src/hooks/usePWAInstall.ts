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

  useEffect(() => {
    setIsInstalled(isStandalonePwa());
    setIsIOS(isIOSDevice());
    setIsAndroid(detectAndroid());
    setIsInAppBrowser(detectInAppBrowser());
    setIsInIframe(detectInIframe());

    // Grab prompt if captured by index.html before React mounted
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

  const install = useCallback(async (): Promise<boolean> => {
    const promptEvent = deferredPrompt ?? window.__psDeferredInstallPrompt ?? null;
    if (!promptEvent) return false;
    try {
      await promptEvent.prompt();
      const { outcome } = await promptEvent.userChoice;
      // Chromium only allows each beforeinstallprompt event to be used once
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

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    isAndroid,
    isInAppBrowser,
    isInIframe,
    swReady,
    install,
    refreshServiceWorker,
  };
}
