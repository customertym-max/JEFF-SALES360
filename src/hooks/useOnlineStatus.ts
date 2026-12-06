import { useEffect, useState } from 'react';
import { onSnapshotsInSync } from 'firebase/firestore';
import { db } from '../lib/firebase';

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isSynced, setIsSynced] = useState(true);
  const [pendingOpsCount, setPendingOpsCount] = useState(0);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    const unsubscribeSync = onSnapshotsInSync(db, () => {
      setIsSynced(true);
      if (navigator.onLine) {
        setPendingOpsCount(0);
      }
    });

    const handlePendingWrite = (e: Event) => {
      const detail = (e as CustomEvent<{ delta: number }>).detail;
      if (detail?.delta) {
        setPendingOpsCount((prev) => Math.max(0, prev + detail.delta));
        setIsSynced(false);
      }
    };

    window.addEventListener('sales360-pending-sync', handlePendingWrite);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('sales360-pending-sync', handlePendingWrite);
      unsubscribeSync();
    };
  }, []);

  return { isOnline, isSynced, pendingOpsCount };
}

export function notifyPendingWrite(delta = 1) {
  if (typeof window !== 'undefined' && !navigator.onLine) {
    window.dispatchEvent(new CustomEvent('sales360-pending-sync', { detail: { delta } }));
  }
}
