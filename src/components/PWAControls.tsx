import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { CheckCircle2, Download, RefreshCw, Share, WifiOff, X } from 'lucide-react';
import type { Lang } from '../types/vocab';
import { subscribeSyncStatus, type SyncStatus } from '../lib/api';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);

    const ua = window.navigator.userAgent.toLowerCase();
    setIsIOS(/iphone|ipad|ipod/.test(ua));

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    install,
  };
}

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return isOnline;
}

export function PWAInstallButton({ lang }: { lang: Lang }) {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  useEffect(() => {
    if (!showIOSGuide) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setShowIOSGuide(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [showIOSGuide]);

  if (isInstalled) return null;

  const label = lang === 'fa' ? 'نصب' : 'Install';
  const iosLabel = lang === 'fa' ? 'نصب iOS' : 'Install';

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => {
          void install();
        }}
        aria-label={lang === 'fa' ? 'نصب اپلیکیشن Cardio Vocab' : 'Install Cardio Vocab app'}
        className="liquid-glass inline-flex items-center gap-1.5 rounded-full bg-[#fde047]/15 px-2.5 py-1.5 sm:px-3 sm:py-2 text-[10px] sm:text-xs font-semibold text-[#fef08a] hover:bg-[#fde047]/25 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#facc15]"
      >
        <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="hidden sm:inline">{label}</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          aria-label={lang === 'fa' ? 'راهنمای نصب در آیفون' : 'Install on iPhone or iPad'}
          className="liquid-glass inline-flex items-center gap-1.5 rounded-full bg-[#fde047]/15 px-2.5 py-1.5 sm:px-3 sm:py-2 text-[10px] sm:text-xs font-semibold text-[#fef08a] hover:bg-[#fde047]/25 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#facc15]"
        >
          <Download className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="hidden sm:inline">{iosLabel}</span>
        </button>

        {showIOSGuide &&
          typeof document !== 'undefined' &&
          createPortal(
            <div
              role="dialog"
              aria-modal="true"
              onClick={(e) => {
                if (e.target === e.currentTarget) setShowIOSGuide(false);
              }}
              className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 px-4 pt-[calc(1rem+env(safe-area-inset-top))] pb-[calc(1rem+env(safe-area-inset-bottom))] backdrop-blur-sm"
            >
              <div
                dir={lang === 'fa' ? 'rtl' : 'ltr'}
                className="liquid-glass w-full max-w-sm rounded-3xl bg-[#07090e]/95 p-6 text-white shadow-2xl"
              >
                <div className="flex items-center justify-between gap-3">
                  <h3 className="text-base font-semibold text-[#fef08a]">
                    {lang === 'fa' ? 'نصب در آیفون و آیپد' : 'Install on iPhone / iPad'}
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowIOSGuide(false)}
                    aria-label={lang === 'fa' ? 'بستن' : 'Close'}
                    className="rounded-full p-1.5 text-white/55 hover:bg-white/10 hover:text-white cursor-pointer"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
                <ol className="mt-3 space-y-2.5 text-xs leading-relaxed text-white/80">
                  <li className="flex items-start gap-2">
                    <span className="font-mono-nums text-[#fde047]">1.</span>
                    <span>
                      {lang === 'fa' ? (
                        <>
                          دکمه{' '}
                          <Share
                            className="mx-0.5 inline h-3.5 w-3.5 text-[#fde047]"
                            aria-hidden="true"
                          />{' '}
                          <strong>Share</strong> در پایین سافاری را بزنید.
                        </>
                      ) : (
                        <>
                          Tap the{' '}
                          <Share
                            className="mx-0.5 inline h-3.5 w-3.5 text-[#fde047]"
                            aria-hidden="true"
                          />{' '}
                          <strong>Share</strong> button in Safari.
                        </>
                      )}
                    </span>
                  </li>
                  <li className="flex items-start gap-2">
                    <span className="font-mono-nums text-[#fde047]">2.</span>
                    <span>
                      {lang === 'fa'
                        ? 'به پایین اسکرول کنید و گزینه Add to Home Screen را انتخاب کنید.'
                        : 'Scroll down and tap Add to Home Screen.'}
                    </span>
                  </li>
                </ol>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="mt-5 w-full rounded-full bg-gradient-to-r from-[#fef08a] via-[#facc15] to-[#f59e0b] py-2.5 text-xs font-bold text-black hover:brightness-105 cursor-pointer"
                >
                  {lang === 'fa' ? 'متوجه شدم' : 'Got it'}
                </button>
              </div>
            </div>,
            document.body
          )}
      </>
    );
  }

  return null;
}

export function OfflineSyncIndicator({
  lang,
  onRetrySync,
}: {
  lang: Lang;
  onRetrySync: () => void;
}) {
  const isOnline = useOnlineStatus();
  const [sync, setSync] = useState<SyncStatus>({
    pendingCount: 0,
    isSyncing: false,
    justSyncedAt: null,
  });
  const [showSyncedFlash, setShowSyncedFlash] = useState(false);

  useEffect(() => {
    return subscribeSyncStatus((next) => {
      setSync(next);
    });
  }, []);

  useEffect(() => {
    if (!sync.justSyncedAt) return;
    setShowSyncedFlash(true);
    const timer = window.setTimeout(() => setShowSyncedFlash(false), 2600);
    return () => window.clearTimeout(timer);
  }, [sync.justSyncedAt]);

  if (isOnline && !sync.isSyncing && sync.pendingCount === 0 && !showSyncedFlash) {
    return null;
  }

  const isFa = lang === 'fa';

  return (
    <div
      dir={isFa ? 'rtl' : 'ltr'}
      role="status"
      aria-live="polite"
      className="fixed bottom-[calc(1rem+env(safe-area-inset-bottom))] left-4 z-40 max-w-[calc(100vw-2rem)]"
    >
      {!isOnline ? (
        <div className="liquid-glass inline-flex items-center gap-2 rounded-full bg-black/80 px-3.5 py-2 text-[11px] font-medium text-[#fef08a] shadow-xl">
          <WifiOff className="h-3.5 w-3.5 shrink-0 text-[#fbbf24]" aria-hidden="true" />
          <span>
            {isFa
              ? sync.pendingCount > 0
                ? `حالت آفلاین · ${sync.pendingCount} تغییر در صف همگام‌سازی`
                : 'حالت آفلاین · استفاده از حافظه محلی'
              : sync.pendingCount > 0
              ? `Offline · ${sync.pendingCount} pending sync`
              : 'Offline Mode · Saved locally'}
          </span>
        </div>
      ) : sync.isSyncing ? (
        <div className="liquid-glass inline-flex items-center gap-2 rounded-full bg-black/80 px-3.5 py-2 text-[11px] font-medium text-[#fde047] shadow-xl">
          <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
          <span>
            {isFa
              ? `در حال همگام‌سازی (${sync.pendingCount})...`
              : `Syncing (${sync.pendingCount})...`}
          </span>
        </div>
      ) : sync.pendingCount > 0 ? (
        <button
          type="button"
          onClick={onRetrySync}
          className="liquid-glass inline-flex items-center gap-2 rounded-full bg-black/80 px-3.5 py-2 text-[11px] font-medium text-[#fde047] hover:bg-white/[0.1] transition-colors shadow-xl cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            {isFa
              ? `${sync.pendingCount} تغییر در انتظار همگام‌سازی · ارسال`
              : `${sync.pendingCount} changes queued · Sync now`}
          </span>
        </button>
      ) : (
        <div className="liquid-glass inline-flex items-center gap-2 rounded-full bg-black/80 px-3.5 py-2 text-[11px] font-medium text-[#7dd3fc] shadow-xl">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>
            {isFa ? 'همه تغییرات با سرور همگام شد' : 'Synced with cloud'}
          </span>
        </div>
      )}
    </div>
  );
}
