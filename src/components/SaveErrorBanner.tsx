import React from 'react';
import { AlertTriangle, RefreshCw, X } from 'lucide-react';
import { SaveErrorState } from '../utils/safeSave';

export const SaveErrorBanner: React.FC<{
  error: SaveErrorState | null;
  onRetry?: () => void;
  onDismiss?: () => void;
  retrying?: boolean;
}> = ({ error, onRetry, onDismiss, retrying }) => {
  if (!error) return null;

  return (
    <div
      role="alert"
      className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-xs text-red-800 dark:text-red-200 flex flex-wrap items-center justify-between gap-2"
    >
      <div className="flex items-start gap-2 min-w-0 flex-1">
        <AlertTriangle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
        <div className="space-y-0.5 min-w-0">
          <div className="font-semibold leading-snug">{error.message}</div>
          {error.refCode && (
            <div className="text-[11px] font-mono text-red-700 dark:text-red-300">
              Reference code: <strong>{error.refCode}</strong>
            </div>
          )}
        </div>
      </div>
      <div className="flex items-center gap-1.5 shrink-0">
        {onRetry && (
          <button
            type="button"
            disabled={retrying}
            onClick={onRetry}
            className="inline-flex items-center gap-1 rounded-lg bg-red-600 hover:bg-red-700 text-white px-2.5 py-1.5 text-[11px] font-semibold disabled:opacity-60"
          >
            <RefreshCw className={`w-3 h-3 ${retrying ? 'animate-spin' : ''}`} />
            Retry
          </button>
        )}
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            className="p-1 text-red-500 hover:text-red-700"
            aria-label="Dismiss error"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
};
