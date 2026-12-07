import { useCallback, useEffect, useState } from 'react';
import { onSnapshotsInSync } from 'firebase/firestore';
import { clearFirestoreLocalCache, db, retryFirestoreSync } from '../lib/firebase';
import {
  flushOfflinePhotoQueue,
  getLastSyncError,
  getPendingWriteCount,
  getQueuedPhotos,
  setLastSyncError,
  setPendingWriteCount,
} from '../utils/offlineQueue';
import { SyncStatusType } from '../types';

export interface StorageQuotaInfo {
  usageMb: number;
  quotaMb: number;
  percentUsed: number;
  isLowSpace: boolean;
}

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isSynced, setIsSynced] = useState(true);
  const [pendingOpsCount, setPendingOpsCount] = useState(() => getPendingWriteCount());
  const [queuedPhotoCount, setQueuedPhotoCount] = useState(() => getQueuedPhotos().length);
  const [lastSyncError, setLastSyncErrorState] = useState(() => getLastSyncError());
  const [lastSyncAt, setLastSyncAt] = useState<string>('');
  const [retrying, setRetrying] = useState(false);
  const [storageQuota, setStorageQuota] = useState<StorageQuotaInfo>({
    usageMb: 0,
    quotaMb: 0,
    percentUsed: 0,
    isLowSpace: false,
  });

  const refreshQuota = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.storage?.estimate) return;
    try {
      const est = await navigator.storage.estimate();
      const usage = Number(est.usage || 0);
      const quota = Number(est.quota || 0);
      const percentUsed = quota > 0 ? Math.min(100, Math.round((usage / quota) * 100)) : 0;
      setStorageQuota({
        usageMb: Math.round((usage / (1024 * 1024)) * 10) / 10,
        quotaMb: Math.round((quota / (1024 * 1024)) * 10) / 10,
        percentUsed,
        isLowSpace: percentUsed >= 80,
      });
    } catch {
      // ignore storage estimate failure
    }
  }, []);

  const retrySync = useCallback(async () => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      const msg = 'We will keep retrying, your data is safe on this device';
      setLastSyncError(msg);
      setLastSyncErrorState(msg);
      return;
    }
    setRetrying(true);
    try {
      await retryFirestoreSync();
      const photoRes = await flushOfflinePhotoQueue();
      setQueuedPhotoCount(photoRes.remaining);
      setPendingWriteCount(photoRes.remaining);
      setPendingOpsCount(photoRes.remaining);
      setIsSynced(photoRes.remaining === 0);
      setLastSyncError('');
      setLastSyncErrorState('');
      setLastSyncAt(new Date().toISOString());
    } catch {
      const msg = 'We will keep retrying, your data is safe on this device';
      setLastSyncError(msg);
      setLastSyncErrorState(msg);
    } finally {
      setRetrying(false);
    }
  }, []);

  const clearLocalCacheAfterSync = useCallback(async (): Promise<{ ok: boolean; message: string }> => {
    const remainingPhotos = getQueuedPhotos().length;
    const totalPending = pendingOpsCount + remainingPhotos;
    if (!isOnline) {
      return {
        ok: false,
        message: 'Connect to the internet first so we can verify all records are synced.',
      };
    }
    if (totalPending > 0 || !isSynced) {
      return {
        ok: false,
        message: `Cannot clear local cache yet — ${totalPending || 1} offline change(s) are still syncing. Wait until status shows Online & Synced.`,
      };
    }
    try {
      await retryFirestoreSync();
      await clearFirestoreLocalCache();
      setPendingWriteCount(0);
      setLastSyncError('');
      return { ok: true, message: 'Local cache cleared. Reloading...' };
    } catch {
      return {
        ok: false,
        message: 'Some writes are still finalizing. Please retry in a few seconds.',
      };
    }
  }, [isOnline, isSynced, pendingOpsCount]);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      void retrySync();
      void refreshQuota();
    };
    const handleOffline = () => {
      setIsOnline(false);
      setIsSynced(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    const unsubscribeSync = onSnapshotsInSync(db, () => {
      if (typeof navigator === 'undefined' || navigator.onLine) {
        const photoQueueLen = getQueuedPhotos().length;
        setQueuedPhotoCount(photoQueueLen);
        setPendingWriteCount(photoQueueLen);
        setPendingOpsCount(photoQueueLen);
        setIsSynced(photoQueueLen === 0);
        if (photoQueueLen === 0) {
          setLastSyncError('');
          setLastSyncErrorState('');
          setLastSyncAt(new Date().toISOString());
        }
      }
    });

    const handlePendingWrite = (e: Event) => {
      const detail = (e as CustomEvent<{ delta: number }>).detail;
      if (detail?.delta) {
        setPendingOpsCount((prev) => {
          const next = Math.max(0, prev + detail.delta);
          setPendingWriteCount(next);
          return next;
        });
        setIsSynced(false);
      }
    };

    const handlePhotoQueue = () => {
      setQueuedPhotoCount(getQueuedPhotos().length);
    };

    window.addEventListener('sales360-pending-sync', handlePendingWrite);
    window.addEventListener('sales360-photo-queue-changed', handlePhotoQueue);

    void refreshQuota();
    const quotaInterval = window.setInterval(() => void refreshQuota(), 60_000);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('sales360-pending-sync', handlePendingWrite);
      window.removeEventListener('sales360-photo-queue-changed', handlePhotoQueue);
      window.clearInterval(quotaInterval);
      unsubscribeSync();
    };
  }, [refreshQuota, retrySync]);

  const totalPending = pendingOpsCount + queuedPhotoCount;
  const syncStatus: SyncStatusType = !isOnline
    ? 'offline'
    : lastSyncError
    ? 'error'
    : retrying || !isSynced || totalPending > 0
    ? 'syncing'
    : 'online';

  return {
    isOnline,
    isSynced,
    syncStatus,
    pendingOpsCount: totalPending,
    queuedPhotoCount,
    lastSyncError,
    lastSyncAt,
    retrying,
    storageQuota,
    retrySync,
    refreshQuota,
    clearLocalCacheAfterSync,
  };
}

export function notifyPendingWrite(delta = 1) {
  if (typeof window !== 'undefined' && !navigator.onLine) {
    window.dispatchEvent(new CustomEvent('sales360-pending-sync', { detail: { delta } }));
  }
}
