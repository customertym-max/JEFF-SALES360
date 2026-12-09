import type { Business, SubscriptionDoc, SubscriptionStatus } from '../types';

export const DAY_MS = 24 * 60 * 60 * 1000;
export const MAX_TIMEOUT_DELAY_MS = 12 * 60 * 60 * 1000; // 12h cap avoids 32-bit signed int setTimeout overflow (~24.8d)

export interface TimestampLike {
  toMillis: () => number;
  toDate?: () => Date;
}

export interface CachedSubscriptionSnapshot {
  businessId: string;
  status: string;
  expiresAtMs: number;
  manualLocked: boolean;
  lockedByAdmin?: boolean;
  lockReason?: string;
  lastVerifiedAtMs: number;
  offlineGraceHours: number;
}

export type EffectiveSubStatus =
  | 'trial'
  | 'active'
  | 'expiring_soon'
  | 'expired'
  | 'manual_locked'
  | 'missing';

export type MalformedSubReason =
  | 'missing_doc'
  | 'missing_end_date'
  | 'non_timestamp_end_date'
  | 'invalid_status';

export interface SubscriptionEvaluation {
  isLocked: boolean;
  lockType: 'none' | 'manual' | 'expired';
  isOfflineGrace: boolean;
  graceHoursRemaining: number;
  lockReason: string;
  effectiveStatus: EffectiveSubStatus;
  daysLeft: number;
  isTrial: boolean;
  expiryMs: number;
  malformedReason?: MalformedSubReason;
}

export interface LockPreviewRow {
  businessId: string;
  businessName: string;
  type: string;
  rawStatus: string;
  computedStatus: EffectiveSubStatus;
  endDateISO: string;
  daysLeft: number;
  wouldLock: boolean;
  lockCategory: 'unlocked' | 'manual_locked' | 'expired' | 'malformed_or_missing';
  warning: string;
}

export function isTimestampTypeStrict(val: unknown): boolean {
  if (!val || typeof val !== 'object') return false;
  const rec = val as Record<string, unknown>;
  if (typeof rec.toMillis === 'function') {
    const ms = (rec as { toMillis: () => number }).toMillis();
    return Number.isFinite(ms);
  }
  if (typeof rec.seconds === 'number' && Number.isFinite(rec.seconds)) {
    return true;
  }
  return false;
}

export function parseTimestampMs(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') {
    return Number.isFinite(val) && val > 0 ? val : null;
  }
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  if (typeof val === 'object') {
    const rec = val as Record<string, unknown>;
    if (typeof rec.toMillis === 'function') {
      const ms = (rec as { toMillis: () => number }).toMillis();
      return Number.isFinite(ms) && ms > 0 ? ms : null;
    }
    if (typeof rec.seconds === 'number' && Number.isFinite(rec.seconds)) {
      const nano = typeof rec.nanoseconds === 'number' ? rec.nanoseconds : 0;
      const ms = rec.seconds * 1000 + Math.floor(nano / 1_000_000);
      return Number.isFinite(ms) && ms > 0 ? ms : null;
    }
  }
  return null;
}

export function clampTimerDelayMs(targetMs: number, nowMs: number): number {
  const raw = targetMs - nowMs + 50;
  if (!Number.isFinite(raw) || raw <= 0) return 50;
  return Math.min(raw, MAX_TIMEOUT_DELAY_MS);
}

export function detectClockRollback(params: {
  wallNowMs: number;
  highWaterMs: number;
  maxRollbackMs?: number;
}): { rolledBack: boolean; effectiveNowMs: number } {
  const maxRollback = params.maxRollbackMs ?? 60_000;
  if (
    Number.isFinite(params.highWaterMs) &&
    params.highWaterMs > 0 &&
    params.wallNowMs + maxRollback < params.highWaterMs
  ) {
    return { rolledBack: true, effectiveNowMs: params.highWaterMs };
  }
  return {
    rolledBack: false,
    effectiveNowMs: Math.max(params.wallNowMs, params.highWaterMs || 0),
  };
}

export function evaluateSubscriptionState(params: {
  subscription: SubscriptionDoc | null;
  nowMs: number;
  isOnline: boolean;
  offlineGraceHours: number;
  hasLoaded?: boolean;
  cachedState?: CachedSubscriptionSnapshot | null;
  bypassLock?: boolean;
}): SubscriptionEvaluation {
  const { subscription, nowMs, isOnline, offlineGraceHours, hasLoaded = true, cachedState, bypassLock } = params;

  if (bypassLock) {
    const rawEnd = subscription
      ? subscription.status === 'trial'
        ? parseTimestampMs(subscription.trialEndsAt)
        : parseTimestampMs(subscription.currentPeriodEnd)
      : null;
    const expiryMs = rawEnd ?? 0;
    const daysLeft = expiryMs > nowMs ? Math.ceil((expiryMs - nowMs) / DAY_MS) : 0;
    return {
      isLocked: false,
      lockType: 'none',
      isOfflineGrace: false,
      graceHoursRemaining: 0,
      lockReason: '',
      effectiveStatus: subscription?.lockedByAdmin || subscription?.manualLocked ? 'manual_locked' : 'active',
      daysLeft,
      isTrial: subscription?.status === 'trial',
      expiryMs,
    };
  }

  // Fallback to localStorage cache only while listener hasn't completed or offline without cache
  if (!subscription) {
    if (cachedState && (!hasLoaded || !isOnline)) {
      const manual = Boolean(cachedState.manualLocked || cachedState.lockedByAdmin || cachedState.status === 'locked');
      if (manual) {
        return {
          isLocked: true,
          lockType: 'manual',
          isOfflineGrace: false,
          graceHoursRemaining: 0,
          lockReason: cachedState.lockReason || 'This business account has been suspended by administration.',
          effectiveStatus: 'manual_locked',
          daysLeft: 0,
          isTrial: false,
          expiryMs: cachedState.expiresAtMs || 0,
        };
      }
      const expiryMs = Number(cachedState.expiresAtMs || 0);
      const expiredByClock = cachedState.status === 'expired' || expiryMs <= 0 || nowMs >= expiryMs;
      if (!expiredByClock) {
        return {
          isLocked: false,
          lockType: 'none',
          isOfflineGrace: false,
          graceHoursRemaining: 0,
          lockReason: '',
          effectiveStatus:
            cachedState.status === 'trial'
              ? 'trial'
              : Math.ceil((expiryMs - nowMs) / DAY_MS) <= 7
              ? 'expiring_soon'
              : 'active',
          daysLeft: Math.ceil((expiryMs - nowMs) / DAY_MS),
          isTrial: cachedState.status === 'trial',
          expiryMs,
        };
      }
      const graceMs = Math.max(0, offlineGraceHours) * 60 * 60 * 1000;
      const elapsedAfterExpiry = expiryMs > 0 ? Math.max(0, nowMs - expiryMs) : Infinity;
      if (!isOnline && cachedState.status !== 'expired' && graceMs > 0 && elapsedAfterExpiry < graceMs) {
        return {
          isLocked: false,
          lockType: 'none',
          isOfflineGrace: true,
          graceHoursRemaining: Math.max(1, Math.ceil((graceMs - elapsedAfterExpiry) / (60 * 60 * 1000))),
          lockReason: '',
          effectiveStatus: cachedState.status === 'trial' ? 'trial' : 'active',
          daysLeft: 0,
          isTrial: cachedState.status === 'trial',
          expiryMs,
        };
      }
      return {
        isLocked: true,
        lockType: 'expired',
        isOfflineGrace: false,
        graceHoursRemaining: 0,
        lockReason:
          cachedState.status === 'trial'
            ? 'Your 7-day free trial has ended. Pay KES 1,000 via M-Pesa to unlock immediately.'
            : 'Your monthly subscription has expired. Pay KES 1,000 via M-Pesa to continue.',
        effectiveStatus: 'expired',
        daysLeft: 0,
        isTrial: cachedState.status === 'trial',
        expiryMs,
      };
    }

    // Wait briefly only while initial online snapshot hasn't returned yet
    if (!hasLoaded && !cachedState) {
      return {
        isLocked: false,
        lockType: 'none',
        isOfflineGrace: false,
        graceHoursRemaining: 0,
        lockReason: '',
        effectiveStatus: 'missing',
        daysLeft: 0,
        isTrial: false,
        expiryMs: 0,
      };
    }

    // Confirmed missing subscription document -> fail closed to match Firestore Rules
    return {
      isLocked: true,
      lockType: 'expired',
      isOfflineGrace: false,
      graceHoursRemaining: 0,
      lockReason: 'Your subscription record could not be verified. Submit an M-Pesa payment or contact support.',
      effectiveStatus: 'missing',
      daysLeft: 0,
      isTrial: false,
      expiryMs: 0,
      malformedReason: 'missing_doc',
    };
  }

  // 1. Manual suspension check always takes priority regardless of dates (B3)
  const isManualLock = Boolean(
    subscription.lockedByAdmin === true ||
      subscription.manualLocked === true ||
      subscription.status === 'locked'
  );
  const rawEndField =
    subscription.status === 'trial'
      ? subscription.trialEndsAt
      : subscription.status === 'active'
      ? subscription.currentPeriodEnd
      : subscription.currentPeriodEnd || subscription.trialEndsAt;
  const parsedEndMs = parseTimestampMs(rawEndField) ?? 0;

  if (isManualLock) {
    return {
      isLocked: true,
      lockType: 'manual',
      isOfflineGrace: false,
      graceHoursRemaining: 0,
      lockReason: subscription.lockReason || 'Your account has been suspended by platform support.',
      effectiveStatus: 'manual_locked',
      daysLeft: 0,
      isTrial: subscription.status === 'trial' || subscription.statusBeforeLock === 'trial',
      expiryMs: parsedEndMs,
    };
  }

  // 2. Validate status and end timestamp (date decides, matching Firestore Rules C2/C3)
  if (subscription.status !== 'trial' && subscription.status !== 'active') {
    const malformedReason: MalformedSubReason | undefined =
      subscription.status === 'expired' ? undefined : 'invalid_status';
    return {
      isLocked: true,
      lockType: 'expired',
      isOfflineGrace: false,
      graceHoursRemaining: 0,
      lockReason: 'Your monthly subscription has expired. Pay KES 1,000 via M-Pesa to continue.',
      effectiveStatus: 'expired',
      daysLeft: 0,
      isTrial: false,
      expiryMs: parsedEndMs,
      malformedReason,
    };
  }

  const endFieldValue =
    subscription.status === 'trial' ? subscription.trialEndsAt : subscription.currentPeriodEnd;
  const hasStrictTimestamp = isTimestampTypeStrict(endFieldValue);
  if (!endFieldValue || !hasStrictTimestamp || parsedEndMs <= 0) {
    const malformedReason: MalformedSubReason = !endFieldValue ? 'missing_end_date' : 'non_timestamp_end_date';
    return {
      isLocked: true,
      lockType: 'expired',
      isOfflineGrace: false,
      graceHoursRemaining: 0,
      lockReason: 'Subscription expiry date needs verification. Contact support or pay KES 1,000 via M-Pesa to renew.',
      effectiveStatus: 'expired',
      daysLeft: 0,
      isTrial: subscription.status === 'trial',
      expiryMs: parsedEndMs,
      malformedReason,
    };
  }

  // 3. Date expiry comparison (nowMs is server-offset corrected)
  if (nowMs >= parsedEndMs) {
    const graceMs = Math.max(0, offlineGraceHours) * 60 * 60 * 1000;
    const elapsedAfterExpiry = Math.max(0, nowMs - parsedEndMs);
    if (!isOnline && graceMs > 0 && elapsedAfterExpiry < graceMs) {
      return {
        isLocked: false,
        lockType: 'none',
        isOfflineGrace: true,
        graceHoursRemaining: Math.max(1, Math.ceil((graceMs - elapsedAfterExpiry) / (60 * 60 * 1000))),
        lockReason: '',
        effectiveStatus: subscription.status === 'trial' ? 'trial' : 'active',
        daysLeft: 0,
        isTrial: subscription.status === 'trial',
        expiryMs: parsedEndMs,
      };
    }

    return {
      isLocked: true,
      lockType: 'expired',
      isOfflineGrace: false,
      graceHoursRemaining: 0,
      lockReason:
        subscription.status === 'trial'
          ? 'Your 7-day free trial has ended. Pay KES 1,000 via M-Pesa to unlock immediately.'
          : 'Your monthly subscription has expired. Pay KES 1,000 via M-Pesa to continue.',
      effectiveStatus: 'expired',
      daysLeft: 0,
      isTrial: subscription.status === 'trial',
      expiryMs: parsedEndMs,
    };
  }

  const msLeft = Math.max(0, parsedEndMs - nowMs);
  const daysLeft = Math.ceil(msLeft / DAY_MS);
  const effectiveStatus: EffectiveSubStatus =
    subscription.status === 'trial'
      ? 'trial'
      : daysLeft <= 7
      ? 'expiring_soon'
      : 'active';

  return {
    isLocked: false,
    lockType: 'none',
    isOfflineGrace: false,
    graceHoursRemaining: 0,
    lockReason: '',
    effectiveStatus,
    daysLeft,
    isTrial: subscription.status === 'trial',
    expiryMs: parsedEndMs,
  };
}

export function buildLockPreviewRow(
  business: Pick<Business, 'id' | 'name' | 'type'>,
  subscription: SubscriptionDoc | null,
  nowMs: number
): LockPreviewRow {
  const evalState = evaluateSubscriptionState({
    subscription,
    nowMs,
    isOnline: true,
    offlineGraceHours: 48,
    hasLoaded: true,
  });

  let warning = '';
  if (evalState.malformedReason === 'missing_doc') {
    warning = 'Missing subscription/current doc';
  } else if (evalState.malformedReason === 'missing_end_date') {
    warning =
      subscription?.status === 'trial'
        ? 'Missing trialEndsAt field'
        : 'Missing currentPeriodEnd field';
  } else if (evalState.malformedReason === 'non_timestamp_end_date') {
    warning = 'End date stored as non-Timestamp (rules require Firestore Timestamp)';
  } else if (evalState.malformedReason === 'invalid_status') {
    warning = `Unexpected status "${subscription?.status}"`;
  }

  const endDateISO =
    evalState.expiryMs > 0 ? new Date(evalState.expiryMs).toISOString().slice(0, 10) : '-';

  const lockCategory: LockPreviewRow['lockCategory'] = !evalState.isLocked
    ? 'unlocked'
    : evalState.malformedReason
    ? 'malformed_or_missing'
    : evalState.lockType === 'manual'
    ? 'manual_locked'
    : 'expired';

  return {
    businessId: business.id,
    businessName: business.name,
    type: business.type,
    rawStatus: subscription?.status || 'none',
    computedStatus: evalState.effectiveStatus,
    endDateISO,
    daysLeft: evalState.daysLeft,
    wouldLock: evalState.isLocked,
    lockCategory,
    warning,
  };
}

export function computeRenewalPeriod(params: {
  currentSub: SubscriptionDoc | null;
  approvalMs: number;
  durationDays?: number;
}): {
  newStartMs: number;
  newEndMs: number;
  nextStatus: SubscriptionStatus;
} {
  const days = params.durationDays ?? 30;
  let baseStartMs = params.approvalMs;
  if (params.currentSub && params.currentSub.status === 'active') {
    const prevEndMs = parseTimestampMs(params.currentSub.currentPeriodEnd) ?? 0;
    if (prevEndMs > params.approvalMs) {
      baseStartMs = prevEndMs;
    }
  }
  return {
    newStartMs: params.approvalMs,
    newEndMs: baseStartMs + days * DAY_MS,
    nextStatus: 'active',
  };
}

export function computeUnlockStatusRestore(sub: SubscriptionDoc | null, nowMs: number): SubscriptionStatus {
  if (!sub) return 'expired';
  if (sub.status !== 'locked') return sub.status;
  if (sub.statusBeforeLock && sub.statusBeforeLock !== 'locked') {
    if (sub.statusBeforeLock === 'trial') {
      const trialEnd = parseTimestampMs(sub.trialEndsAt) ?? 0;
      return trialEnd > nowMs ? 'trial' : 'expired';
    }
    if (sub.statusBeforeLock === 'active') {
      const periodEnd = parseTimestampMs(sub.currentPeriodEnd) ?? 0;
      return periodEnd > nowMs ? 'active' : 'expired';
    }
    return sub.statusBeforeLock;
  }
  const periodEnd = parseTimestampMs(sub.currentPeriodEnd) ?? 0;
  if (periodEnd > nowMs) return 'active';
  const trialEnd = parseTimestampMs(sub.trialEndsAt) ?? 0;
  if (trialEnd > nowMs) return 'trial';
  return 'expired';
}

export function maskPhoneNumber(phone?: string): string {
  const raw = (phone || '').trim();
  if (!raw) return '-';
  const digits = raw.replace(/\s+/g, '');
  if (digits.length <= 6) return '***';
  const head = digits.slice(0, digits.startsWith('+') ? 6 : 4);
  const tail = digits.slice(-3);
  return `${head} *** ${tail}`;
}

export function maskSensitiveText(value?: string): string {
  const raw = (value || '').trim();
  if (!raw) return '';
  return 'Hidden in support view (click Reveal)';
}
