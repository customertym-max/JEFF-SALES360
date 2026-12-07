import { initializeApp, getApps, FirebaseApp } from 'firebase/app';
import {
  getAuth,
  browserLocalPersistence,
  setPersistence,
} from 'firebase/auth';
import {
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  doc,
  getDocFromServer,
  waitForPendingWrites,
  terminate,
  clearIndexedDbPersistence,
  Firestore,
} from 'firebase/firestore';
import { initializeAppCheck, ReCaptchaV3Provider } from 'firebase/app-check';
import fallbackConfig from '../../firebase-applet-config.json';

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

export const db: Firestore = createDb(app);
export const auth = getAuth(app);

// Keep users signed in across refreshes and offline sessions
setPersistence(auth, browserLocalPersistence).catch(() => {
  // Handled silently if browser blocks IndexedDB storage
});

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
  operationType: OperationType;
  path: string | null;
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
  const errInfo: FirestoreErrorInfo = {
    error: sanitizeErrorMessage(rawMessage),
    operationType,
    path,
  };
  throw new Error(JSON.stringify(errInfo));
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

export async function checkServerClockSkewMinutes(): Promise<number> {
  if (typeof window === 'undefined' || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return 0;
  }
  try {
    const res = await fetch('/manifest.webmanifest', { method: 'HEAD', cache: 'no-store' });
    const dateHeader = res.headers.get('date');
    if (!dateHeader) return 0;
    const serverMs = new Date(dateHeader).getTime();
    if (!Number.isFinite(serverMs)) return 0;
    const diffMinutes = Math.abs(Date.now() - serverMs) / 60000;
    return Number.isFinite(diffMinutes) ? Math.round(diffMinutes * 10) / 10 : 0;
  } catch {
    return 0;
  }
}

export async function testConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch {
    // Offline or restricted network handled via persistent local cache
  }
}

void testConnection();
