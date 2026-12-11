import { initializeApp, getApps, FirebaseApp } from 'firebase/app';
import {
  Auth,
  browserLocalPersistence,
  browserPopupRedirectResolver,
  browserSessionPersistence,
  getAuth,
  initializeAuth,
  inMemoryPersistence,
} from 'firebase/auth';
import {
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  doc,
  getDocFromServer,
  setDoc,
  serverTimestamp,
  waitForPendingWrites,
  terminate,
  clearIndexedDbPersistence,
  Firestore,
} from 'firebase/firestore';
import { initializeAppCheck, ReCaptchaV3Provider } from 'firebase/app-check';
import fallbackConfig from '../../firebase-applet-config.json';
import { APP_VERSION } from '../types';

const env = (import.meta as unknown as { env?: Record<string, string | undefined> })?.env || {};

const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY || fallbackConfig.apiKey,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || fallbackConfig.authDomain,
  projectId: env.VITE_FIREBASE_PROJECT_ID || fallbackConfig.projectId,
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET || fallbackConfig.storageBucket,
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID || fallbackConfig.messagingSenderId,
  appId: env.VITE_FIREBASE_APP_ID || fallbackConfig.appId,
};

export const firestoreDatabaseId =
  env.VITE_FIREBASE_DATABASE_ID || fallbackConfig.firestoreDatabaseId || '(default)';

const app: FirebaseApp = getApps().length === 0 ? initializeApp(firebaseConfig) : getApps()[0];

if (typeof window !== 'undefined' && env.VITE_APPCHECK_SITE_KEY) {
  try {
    initializeAppCheck(app, {
      provider: new ReCaptchaV3Provider(env.VITE_APPCHECK_SITE_KEY),
      isTokenAutoRefreshEnabled: true,
    });
  } catch {
    // App Check optional in local/preview environments without site key
  }
}

function createDb(firebaseApp: FirebaseApp): Firestore {
  try {
    return initializeFirestore(
      firebaseApp,
      {
        localCache: persistentLocalCache({
          tabManager: persistentMultipleTabManager(),
        }),
      },
      firestoreDatabaseId
    );
  } catch {
    return getFirestore(firebaseApp, firestoreDatabaseId);
  }
}

function createAuth(firebaseApp: FirebaseApp): Auth {
  if (typeof window === 'undefined') {
    return getAuth(firebaseApp);
  }
  try {
    return initializeAuth(firebaseApp, {
      popupRedirectResolver: browserPopupRedirectResolver,
      persistence: [
        browserLocalPersistence,
        browserSessionPersistence,
        inMemoryPersistence,
      ],
    });
  } catch {
    return getAuth(firebaseApp);
  }
}

export const db: Firestore = createDb(app);
export const auth: Auth = createAuth(app);

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  code?: string;
  refCode?: string;
  operationType: OperationType;
  path: string | null;
}

export function generateShortErrorCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < 4; i++) {
    out += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return out;
}

export function extractFirestoreErrorCode(error: unknown): string {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const c = String((error as { code?: unknown }).code || '').trim();
    if (c) return c.slice(0, 64);
  }
  const msg = error instanceof Error ? error.message : String(error || '');
  const lower = msg.toLowerCase();
  if (lower.includes('permission-denied') || lower.includes('missing or insufficient permissions')) {
    return 'permission-denied';
  }
  if (lower.includes('unavailable') || lower.includes('offline') || lower.includes('network')) {
    return 'unavailable';
  }
  if (lower.includes('not-found') || lower.includes('no document to update')) {
    return 'not-found';
  }
  if (lower.includes('aborted')) return 'aborted';
  if (lower.includes('failed-precondition')) return 'failed-precondition';
  return 'unknown';
}

export function parseFirestoreErrorInfo(error: unknown): Partial<FirestoreErrorInfo> | null {
  const raw = error instanceof Error ? error.message : String(error || '');
  if (!raw.startsWith('{') || !raw.includes('"operationType"')) return null;
  try {
    return JSON.parse(raw) as Partial<FirestoreErrorInfo>;
  } catch {
    return null;
  }
}

export function sanitizeErrorMessage(raw: string): string {
  return raw
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[email]')
    .replace(/\+?254[17]\d{8}/g, '[phone]')
    .replace(/\b0[17]\d{8}\b/g, '[phone]')
    .slice(0, 260);
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const rawMessage = error instanceof Error ? error.message : String(error || 'Database error');
  const code = extractFirestoreErrorCode(error);
  const refCode = generateShortErrorCode();
  const safeMsg = sanitizeErrorMessage(rawMessage);
  const errInfo: FirestoreErrorInfo = {
    error: safeMsg,
    code,
    refCode,
    operationType,
    path,
  };
  console.error('[JEFF SALES360 Firestore Error]', {
    refCode,
    code,
    operationType,
    path,
    message: safeMsg,
  });
  throw new Error(JSON.stringify(errInfo));
}

const LISTENER_ERROR_COOLDOWN_MS = 5 * 60 * 1000;
const listenerErrorLastLoggedMs = new Map<string, number>();

export function resetListenerErrorRateLimiter(): void {
  listenerErrorLastLoggedMs.clear();
}

export function shouldLogListenerError(
  key: string,
  nowMs = Date.now(),
  cache: Map<string, number> = listenerErrorLastLoggedMs
): boolean {
  const prev = cache.get(key);
  if (prev !== undefined && nowMs - prev < LISTENER_ERROR_COOLDOWN_MS) {
    return false;
  }
  if (cache.size >= 200) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) cache.delete(oldestKey);
  }
  cache.set(key, nowMs);
  return true;
}

/**
 * Non-throwing error handler for background onSnapshot listeners & non-blocking getDoc calls.
 * Never throws an uncaught error; logs to errorLogs at most once per (uid, op, path) per 5 minutes.
 */
export function reportFirestoreListenerError(
  error: unknown,
  operationType: OperationType,
  path: string,
  options?: { uid?: string; businessId?: string; role?: string; route?: string }
): void {
  const uid = options?.uid || auth.currentUser?.uid || '';
  const code = extractFirestoreErrorCode(error);
  const rawMessage = error instanceof Error ? error.message : String(error || 'Listener error');
  const safeMsg = sanitizeErrorMessage(rawMessage) || 'Listener error';

  console.warn('[JEFF SALES360 Firestore Listener]', {
    code,
    operationType,
    path,
    message: safeMsg,
  });

  if (!uid || !path || path.startsWith('errorLogs')) {
    return;
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return;
  }

  const dedupeKey = `${uid}:${operationType}:${path}:${code}`;
  if (!shouldLogListenerError(dedupeKey)) {
    return;
  }

  const id = `err_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const shortRefCode = generateShortErrorCode();
  const businessId =
    options?.businessId ||
    (path.startsWith('businesses/') ? path.split('/')[1] || '' : '');

  void setDoc(doc(db, 'errorLogs', id), {
    id,
    uid,
    role: (options?.role || 'unknown').slice(0, 40),
    businessId: businessId.slice(0, 128),
    businessName: '',
    route: (options?.route || 'listener').slice(0, 120),
    message: safeMsg,
    errorCode: code.slice(0, 80),
    operationType: String(operationType).slice(0, 32),
    path: path.slice(0, 200),
    shortRefCode,
    appVersion: APP_VERSION,
    platform:
      typeof navigator !== 'undefined' ? (navigator.platform || 'web').slice(0, 40) : 'web',
    createdAt: serverTimestamp(),
  }).catch(() => {
    // Never throw or loop on background listener logging failures
  });
}

export async function retryFirestoreSync(): Promise<void> {
  await waitForPendingWrites(db);
}

export async function clearFirestoreLocalCache(): Promise<void> {
  await terminate(db);
  await clearIndexedDbPersistence(db);
}

export async function measureServerPingMs(): Promise<number> {
  const started = performance.now();
  await getDocFromServer(doc(db, 'test', 'connection'));
  return Math.max(1, Math.round(performance.now() - started));
}

let cachedServerOffsetMs = 0;
let lastServerOffsetFetchMs = 0;

async function readDateHeaderFromUrl(url: string): Promise<number | null> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 1500) : null;
  try {
    const res = await fetch(url, {
      method: 'HEAD',
      cache: 'no-store',
      signal: controller?.signal,
    });
    const dateHeader = res.headers.get('date');
    if (!dateHeader) return null;
    const serverMs = new Date(dateHeader).getTime();
    return Number.isFinite(serverMs) && serverMs > 0 ? serverMs : null;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function fetchServerTimeOffsetMs(forceRefresh = false): Promise<number> {
  if (typeof window === 'undefined' || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return cachedServerOffsetMs;
  }
  const now = Date.now();
  if (!forceRefresh && lastServerOffsetFetchMs > 0 && now - lastServerOffsetFetchMs < 60_000) {
    return cachedServerOffsetMs;
  }
  const ts = now;
  const serverMs =
    (await readDateHeaderFromUrl(`/?_ts=${ts}`)) ??
    (await readDateHeaderFromUrl(`/manifest.webmanifest?_ts=${ts}`));
  if (serverMs !== null) {
    cachedServerOffsetMs = serverMs - Date.now();
    lastServerOffsetFetchMs = Date.now();
  }
  return cachedServerOffsetMs;
}

export function setCachedServerOffsetMs(offsetMs: number): void {
  if (Number.isFinite(offsetMs)) {
    cachedServerOffsetMs = offsetMs;
    lastServerOffsetFetchMs = Date.now();
  }
}

export function isDiagnosticModeEnabled(): boolean {
  const env = (import.meta as unknown as { env?: { DEV?: boolean; VITE_DIAGNOSTIC_MODE?: string } })?.env;
  return Boolean(env?.DEV && String(env?.VITE_DIAGNOSTIC_MODE || '').toLowerCase() === 'true');
}

export function getServerOffsetMs(): number {
  return cachedServerOffsetMs;
}

export function getServerAdjustedNowMs(): number {
  return Date.now() + cachedServerOffsetMs;
}

export async function checkServerClockSkewMinutes(): Promise<number> {
  if (typeof window === 'undefined' || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return 0;
  }
  const offsetMs = await fetchServerTimeOffsetMs(true);
  const diffMinutes = Math.abs(offsetMs) / 60000;
  return Number.isFinite(diffMinutes) ? Math.round(diffMinutes * 10) / 10 : 0;
}

export async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch {
    // Offline or restricted network handled via persistent local cache
  }
}

void testConnection();
