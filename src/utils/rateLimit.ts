interface RateLimitBucket {
  attempts: number[];
  blockedUntil: number;
}

const STORAGE_KEY = 'sales360_rate_limits_v1';
const memoryBuckets = new Map<string, RateLimitBucket>();

function loadBuckets(): Record<string, RateLimitBucket> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, RateLimitBucket>) : {};
  } catch {
    return {};
  }
}

function saveBuckets(buckets: Record<string, RateLimitBucket>): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(buckets));
  } catch {
    // ignore storage quota errors
  }
}

export function checkRateLimit(
  actionKey: string,
  maxAttempts = 5,
  windowMs = 5 * 60 * 1000,
  cooldownMs = 60 * 1000
): { allowed: boolean; waitSeconds: number; remaining: number } {
  const now = Date.now();
  const persisted = loadBuckets();
  const bucket = persisted[actionKey] || memoryBuckets.get(actionKey) || { attempts: [], blockedUntil: 0 };

  if (bucket.blockedUntil > now) {
    const waitSeconds = Math.max(1, Math.ceil((bucket.blockedUntil - now) / 1000));
    return { allowed: false, waitSeconds, remaining: 0 };
  }

  const fresh = bucket.attempts.filter((ts) => now - ts < windowMs);
  if (fresh.length >= maxAttempts) {
    const blockedUntil = now + cooldownMs;
    const next: RateLimitBucket = { attempts: fresh, blockedUntil };
    memoryBuckets.set(actionKey, next);
    persisted[actionKey] = next;
    saveBuckets(persisted);
    return { allowed: false, waitSeconds: Math.ceil(cooldownMs / 1000), remaining: 0 };
  }

  return { allowed: true, waitSeconds: 0, remaining: maxAttempts - fresh.length };
}

export function recordRateLimitAttempt(
  actionKey: string,
  maxAttempts = 5,
  windowMs = 5 * 60 * 1000,
  cooldownMs = 60 * 1000
): void {
  const now = Date.now();
  const persisted = loadBuckets();
  const bucket = persisted[actionKey] || memoryBuckets.get(actionKey) || { attempts: [], blockedUntil: 0 };
  const fresh = bucket.attempts.filter((ts) => now - ts < windowMs);
  fresh.push(now);
  const blockedUntil = fresh.length >= maxAttempts ? now + cooldownMs : 0;
  const next: RateLimitBucket = { attempts: fresh, blockedUntil };
  memoryBuckets.set(actionKey, next);
  persisted[actionKey] = next;
  saveBuckets(persisted);
}

export function resetRateLimit(actionKey: string): void {
  memoryBuckets.delete(actionKey);
  const persisted = loadBuckets();
  delete persisted[actionKey];
  saveBuckets(persisted);
}
