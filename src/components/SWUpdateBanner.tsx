import React, { useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { usePWA } from '../contexts/PWAContext';

export const SWUpdateBanner: React.FC = () => {
  const {
    updateAvailable,
    saleInProgress,
    updateBlockedNotice,
    triggerUpdate,
    dismissUpdate,
  } = usePWA();
  const [updating, setUpdating] = useState(false);

  if (!updateAvailable) return null;

  const handleUpdate = async () => {
    setUpdating(true);
    try {
      await triggerUpdate();
    } finally {
      setUpdating(false);
    }
  };

  return (
    <div className="fixed bottom-20 md:bottom-5 right-4 left-4 md:left-auto md:max-w-md z-50 rounded-2xl border border-blue-800/30 bg-blue-950 text-white shadow-xl p-3.5 flex flex-col gap-2">
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => void handleUpdate()}
          disabled={updating}
          className="flex-1 text-left flex items-center gap-2.5 text-xs sm:text-sm font-semibold hover:opacity-95 disabled:opacity-70"
        >
          <RefreshCw className={`w-4 h-4 shrink-0 text-emerald-400 ${updating ? 'animate-spin' : ''}`} />
          <span>
            {updating
              ? 'Updating app...'
              : 'A new version is available, tap to update'}
          </span>
        </button>
        <button
          type="button"
          onClick={dismissUpdate}
          aria-label="Dismiss update notification"
          className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 shrink-0"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
      {(saleInProgress || updateBlockedNotice) && (
        <p className="text-[11px] text-amber-300 leading-snug">
          {updateBlockedNotice || 'Active sale in progress — complete or clear the cart before updating.'}
        </p>
      )}
    </div>
  );
};
