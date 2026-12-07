import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { Branch, ExportHistoryEntry } from '../types';

const DEVICE_CODE_KEY = 'sales360_device_code_v1';
const PENDING_WRITES_KEY = 'sales360_pending_writes_v1';
const PHOTO_QUEUE_KEY = 'sales360_offline_photo_queue_v1';
const EXPORT_HISTORY_PREFIX = 'sales360_export_history_';
const LAST_SYNC_ERROR_KEY = 'sales360_last_sync_error_v1';

export interface QueuedOfflinePhoto {
  id: string;
  collectionPath: string;
  docId: string;
  field: 'imageUrl' | 'receiptUrl' | 'logoUrl';
  dataUrl: string;
  createdAt: string;
}

export function getDeviceCode(): string {
  if (typeof window === 'undefined') return 'D01';
  try {
    const existing = localStorage.getItem(DEVICE_CODE_KEY);
    if (existing && /^D[A-Z0-9]{2}$/.test(existing)) return existing;
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const c1 = chars[Math.floor(Math.random() * chars.length)];
    const c2 = chars[Math.floor(Math.random() * chars.length)];
    const code = `D${c1}${c2}`;
    localStorage.setItem(DEVICE_CODE_KEY, code);
    return code;
  } catch {
    return 'D01';
  }
}

export function nextDeviceReceiptNumber(
  businessId: string,
  branchId: string,
  branch?: Branch | null,
  branchIndex = 0
): string {
  const prefix = (branch?.branchCode || `BR${Math.max(1, branchIndex + 1)}`)
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6) || 'BR1';
  const deviceCode = getDeviceCode();
  const seqKey = `sales360_device_seq_${businessId}_${branchId}_${deviceCode}`;
  let nextSeq = 1;
  if (typeof window !== 'undefined') {
    try {
      const prev = Number(localStorage.getItem(seqKey) || '0');
      nextSeq = Number.isFinite(prev) && prev >= 0 ? prev + 1 : 1;
      localStorage.setItem(seqKey, String(nextSeq));
    } catch {
      nextSeq = Math.floor((Date.now() % 90000) + 1);
    }
  }
  return `${prefix}-${deviceCode}-${String(nextSeq).padStart(5, '0')}`;
}

export function getPendingWriteCount(): number {
  if (typeof window === 'undefined') return 0;
  try {
    const val = Number(localStorage.getItem(PENDING_WRITES_KEY) || '0');
    return Number.isFinite(val) && val > 0 ? val : 0;
  } catch {
    return 0;
  }
}

export function setPendingWriteCount(count: number): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(PENDING_WRITES_KEY, String(Math.max(0, Math.floor(count))));
  } catch {
    // ignore
  }
}

export function getLastSyncError(): string {
  if (typeof window === 'undefined') return '';
  try {
    return localStorage.getItem(LAST_SYNC_ERROR_KEY) || '';
  } catch {
    return '';
  }
}

export function setLastSyncError(message: string): void {
  if (typeof window === 'undefined') return;
  try {
    if (message) localStorage.setItem(LAST_SYNC_ERROR_KEY, message);
    else localStorage.removeItem(LAST_SYNC_ERROR_KEY);
  } catch {
    // ignore
  }
}

export function getQueuedPhotos(): QueuedOfflinePhoto[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(PHOTO_QUEUE_KEY);
    return raw ? (JSON.parse(raw) as QueuedOfflinePhoto[]) : [];
  } catch {
    return [];
  }
}

export function queueOfflinePhoto(photo: Omit<QueuedOfflinePhoto, 'id' | 'createdAt'>): void {
  if (typeof window === 'undefined') return;
  const list = getQueuedPhotos().filter(
    (p) => !(p.collectionPath === photo.collectionPath && p.docId === photo.docId && p.field === photo.field)
  );
  list.push({
    ...photo,
    id: `pq_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    createdAt: new Date().toISOString(),
  });
  try {
    localStorage.setItem(PHOTO_QUEUE_KEY, JSON.stringify(list));
    window.dispatchEvent(new CustomEvent('sales360-photo-queue-changed', { detail: { count: list.length } }));
  } catch {
    // ignore storage limits
  }
}

export async function flushOfflinePhotoQueue(): Promise<{ synced: number; remaining: number }> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { synced: 0, remaining: getQueuedPhotos().length };
  }
  const queue = getQueuedPhotos();
  if (queue.length === 0) return { synced: 0, remaining: 0 };

  const remaining: QueuedOfflinePhoto[] = [];
  let synced = 0;
  for (const item of queue) {
    try {
      const segments = item.collectionPath.split('/').filter(Boolean);
      await updateDoc(doc(db, ...(segments as [string, ...string[]]), item.docId), {
        [item.field]: item.dataUrl,
        updatedAt: serverTimestamp(),
      });
      synced += 1;
    } catch {
      remaining.push(item);
    }
  }
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(PHOTO_QUEUE_KEY, JSON.stringify(remaining));
      window.dispatchEvent(new CustomEvent('sales360-photo-queue-changed', { detail: { count: remaining.length } }));
    } catch {
      // ignore
    }
  }
  return { synced, remaining: remaining.length };
}

export function getExportHistory(businessId: string): ExportHistoryEntry[] {
  if (typeof window === 'undefined' || !businessId) return [];
  try {
    const raw = localStorage.getItem(`${EXPORT_HISTORY_PREFIX}${businessId}`);
    return raw ? (JSON.parse(raw) as ExportHistoryEntry[]) : [];
  } catch {
    return [];
  }
}

export function recordExportHistory(businessId: string, entry: Omit<ExportHistoryEntry, 'id' | 'exportedAt'>): ExportHistoryEntry {
  const full: ExportHistoryEntry = {
    ...entry,
    id: `exp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    exportedAt: new Date().toISOString(),
  };
  if (typeof window !== 'undefined' && businessId) {
    try {
      const prev = getExportHistory(businessId);
      const next = [full, ...prev].slice(0, 30);
      localStorage.setItem(`${EXPORT_HISTORY_PREFIX}${businessId}`, JSON.stringify(next));
    } catch {
      // ignore
    }
  }
  return full;
}
