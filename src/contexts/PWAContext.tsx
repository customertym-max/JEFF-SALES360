import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from 'react';
import { useRegisterSW } from 'virtual:pwa-register/react';

interface PWAContextValue {
  updateAvailable: boolean;
  offlineReady: boolean;
  saleInProgress: boolean;
  updateBlockedNotice: string | null;
  setSaleInProgress: (active: boolean) => void;
  triggerUpdate: () => Promise<boolean>;
  dismissUpdate: () => void;
  clearUpdateBlockedNotice: () => void;
}

const PWAContext = createContext<PWAContextValue | undefined>(undefined);

export const PWAProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [saleInProgress, setSaleInProgressState] = useState(false);
  const saleInProgressRef = useRef(false);
  const [updateBlockedNotice, setUpdateBlockedNotice] = useState<string | null>(null);

  const {
    offlineReady: [offlineReady],
    needRefresh: [needRefresh, setNeedRefresh],
    updateServiceWorker,
  } = useRegisterSW({
    onRegisteredSW(_swUrl, registration) {
      if (!registration) return;
      // Poll hourly for new releases without interrupting active sessions
      window.setInterval(() => {
        if (navigator.onLine) {
          void registration.update();
        }
      }, 60 * 60 * 1000);
    },
    onRegisterError() {
      // Service worker registration errors are suppressed from end users
    },
  });

  const setSaleInProgress = useCallback((active: boolean) => {
    saleInProgressRef.current = active;
    setSaleInProgressState(active);
    if (!active) {
      setUpdateBlockedNotice(null);
    }
  }, []);

  const triggerUpdate = useCallback(async () => {
    if (saleInProgressRef.current) {
      setUpdateBlockedNotice('Finish or hold the active sale before updating the app.');
      return false;
    }
    setUpdateBlockedNotice(null);
    await updateServiceWorker(true);
    return true;
  }, [updateServiceWorker]);

  const dismissUpdate = useCallback(() => {
    setNeedRefresh(false);
    setUpdateBlockedNotice(null);
  }, [setNeedRefresh]);

  const clearUpdateBlockedNotice = useCallback(() => {
    setUpdateBlockedNotice(null);
  }, []);

  const value = useMemo<PWAContextValue>(
    () => ({
      updateAvailable: needRefresh,
      offlineReady,
      saleInProgress,
      updateBlockedNotice,
      setSaleInProgress,
      triggerUpdate,
      dismissUpdate,
      clearUpdateBlockedNotice,
    }),
    [
      needRefresh,
      offlineReady,
      saleInProgress,
      updateBlockedNotice,
      setSaleInProgress,
      triggerUpdate,
      dismissUpdate,
      clearUpdateBlockedNotice,
    ],
  );

  return <PWAContext.Provider value={value}>{children}</PWAContext.Provider>;
};

export function usePWA(): PWAContextValue {
  const ctx = useContext(PWAContext);
  if (!ctx) {
    return {
      updateAvailable: false,
      offlineReady: false,
      saleInProgress: false,
      updateBlockedNotice: null,
      setSaleInProgress: () => {},
      triggerUpdate: async () => false,
      dismissUpdate: () => {},
      clearUpdateBlockedNotice: () => {},
    };
  }
  return ctx;
}
