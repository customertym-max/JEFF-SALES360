import React, { useState } from 'react';
import { Download, Monitor, Smartphone, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

type GuidePlatform = 'android' | 'ios' | 'windows';

export const PWAInstallButton: React.FC<{ compact?: boolean; showGuideButton?: boolean }> = ({
  compact = false,
  showGuideButton = false,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [platform, setPlatform] = useState<GuidePlatform>(isIOS ? 'ios' : 'android');

  if (isInstalled && !showGuideButton) return null;

  const openGuide = () => {
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent.toLowerCase() : '';
    if (/iphone|ipad|ipod/.test(ua)) setPlatform('ios');
    else if (/windows|macintosh|linux/.test(ua) && !/android/.test(ua)) setPlatform('windows');
    else setPlatform('android');
    setShowGuide(true);
  };

  return (
    <>
      <div className="inline-flex items-center gap-1.5 shrink-0">
        {!isInstalled && isInstallable && (
          <button
            type="button"
            onClick={() => void install()}
            className="inline-flex items-center gap-2 rounded-xl bg-green-600 hover:bg-green-700 text-white px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 min-h-[40px]"
          >
            <Download className="w-4 h-4" />
            <span>{compact ? 'Install' : 'Install App'}</span>
          </button>
        )}

        {!isInstalled && !isInstallable && isIOS && (
          <button
            type="button"
            onClick={() => {
              setPlatform('ios');
              setShowGuide(true);
            }}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 min-h-[40px]"
          >
            <Smartphone className="w-4 h-4" />
            <span>Install on iOS</span>
          </button>
        )}

        {(showGuideButton || (!isInstalled && !isInstallable && !isIOS && !compact)) && (
          <button
            type="button"
            onClick={openGuide}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 min-h-[40px]"
          >
            <Monitor className="w-3.5 h-3.5" />
            <span>{isInstalled ? 'Install Guide' : 'Install Guide'}</span>
          </button>
        )}
      </div>

      {showGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Install JEFF SALES360
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Run offline like a native POS &amp; business app.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 p-1">
              <button
                type="button"
                onClick={() => setPlatform('android')}
                className={`rounded-lg py-2 px-2 text-xs font-semibold transition-colors ${
                  platform === 'android'
                    ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                Android Chrome
              </button>
              <button
                type="button"
                onClick={() => setPlatform('ios')}
                className={`rounded-lg py-2 px-2 text-xs font-semibold transition-colors ${
                  platform === 'ios'
                    ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                iPhone Safari
              </button>
              <button
                type="button"
                onClick={() => setPlatform('windows')}
                className={`rounded-lg py-2 px-2 text-xs font-semibold transition-colors ${
                  platform === 'windows'
                    ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                Windows Desktop
              </button>
            </div>

            {platform === 'android' && (
              <ol className="text-sm text-slate-600 dark:text-slate-300 space-y-2 list-decimal list-inside">
                <li>Open JEFF SALES360 in <strong>Google Chrome</strong> on Android.</li>
                <li>Tap the <strong>Install App</strong> button here, or tap the <strong>⋮ menu</strong> at top-right.</li>
                <li>Tap <strong>Install app</strong> or <strong>Add to Home screen</strong>, then confirm.</li>
              </ol>
            )}

            {platform === 'ios' && (
              <ol className="text-sm text-slate-600 dark:text-slate-300 space-y-2 list-decimal list-inside">
                <li>Open JEFF SALES360 in <strong>Safari</strong> (iPhone or iPad).</li>
                <li>Tap the <strong>Share</strong> icon (square with upward arrow) at the bottom toolbar.</li>
                <li>Scroll down and tap <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>.</li>
              </ol>
            )}

            {platform === 'windows' && (
              <ol className="text-sm text-slate-600 dark:text-slate-300 space-y-2 list-decimal list-inside">
                <li>Open JEFF SALES360 in <strong>Google Chrome</strong> or <strong>Microsoft Edge</strong>.</li>
                <li>Click the <strong>Install icon</strong> in the right side of the address bar, or open the browser <strong>⋮ menu</strong>.</li>
                <li>Choose <strong>Install JEFF SALES360</strong> to create a desktop app window &amp; shortcut.</li>
              </ol>
            )}

            {isInstallable && (
              <button
                type="button"
                onClick={() => void install().then(() => setShowGuide(false))}
                className="w-full rounded-xl bg-green-600 text-white py-2.5 text-sm font-semibold hover:bg-green-700 min-h-[44px]"
              >
                Install Now
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowGuide(false)}
              className="w-full rounded-xl bg-blue-900 text-white py-2.5 text-sm font-semibold hover:bg-blue-800 min-h-[44px]"
            >
              Got it
            </button>
          </div>
        </div>
      )}
    </>
  );
};
