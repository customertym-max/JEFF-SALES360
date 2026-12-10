import { describe, expect, it } from 'vitest';
import type { SubscriptionDoc } from '../../types';
import {
  DAY_MS,
  MAX_TIMEOUT_DELAY_MS,
  buildLockPreviewRow,
  clampTimerDelayMs,
  computeRenewalPeriod,
  computeUnlockStatusRestore,
  detectClockRollback,
  evaluateSubscriptionState,
  maskPhoneNumber,
  maskSensitiveText,
} from '../subscription';

const ts = (ms: number) =>
  ({
    toMillis: () => ms,
    toDate: () => new Date(ms),
    seconds: Math.floor(ms / 1000),
    nanoseconds: (ms % 1000) * 1_000_000,
  }) as any;

const NOW = Date.UTC(2026, 11, 10, 12, 0, 0);

function makeSub(overrides: Partial<SubscriptionDoc> = {}): SubscriptionDoc {
  return {
    businessId: 'biz_1',
    status: 'active',
    trialEndsAt: ts(NOW + 7 * DAY_MS),
    currentPeriodStart: ts(NOW - 5 * DAY_MS),
    currentPeriodEnd: ts(NOW + 25 * DAY_MS),
    manualLocked: false,
    lockedByAdmin: false,
    updatedAt: ts(NOW),
    updatedBy: 'super_1',
    ...overrides,
  };
}

describe('subscription evaluation & Phase C lock helpers', () => {
  it('unlocks active, expiring_soon, and trial subscriptions with accurate daysLeft', () => {
    const activeEval = evaluateSubscriptionState({
      subscription: makeSub({ status: 'active', currentPeriodEnd: ts(NOW + 20 * DAY_MS) }),
      nowMs: NOW,
      isOnline: true,
      offlineGraceHours: 48,
    });
    expect(activeEval.isLocked).toBe(false);
    expect(activeEval.effectiveStatus).toBe('active');
    expect(activeEval.daysLeft).toBe(20);
    expect(activeEval.isTrial).toBe(false);

    const soonEval = evaluateSubscriptionState({
      subscription: makeSub({ status: 'active', currentPeriodEnd: ts(NOW + 3 * DAY_MS) }),
      nowMs: NOW,
      isOnline: true,
      offlineGraceHours: 48,
    });
    expect(soonEval.isLocked).toBe(false);
    expect(soonEval.effectiveStatus).toBe('expiring_soon');
    expect(soonEval.daysLeft).toBe(3);

    const trialEval = evaluateSubscriptionState({
      subscription: makeSub({
        status: 'trial',
        trialEndsAt: ts(NOW + 5 * DAY_MS),
        currentPeriodEnd: ts(NOW + 5 * DAY_MS),
      }),
      nowMs: NOW,
      isOnline: true,
      offlineGraceHours: 48,
    });
    expect(trialEval.isLocked).toBe(false);
    expect(trialEval.effectiveStatus).toBe('trial');
    expect(trialEval.isTrial).toBe(true);
    expect(trialEval.daysLeft).toBe(5);

    const freshOnboardingTrial = evaluateSubscriptionState({
      subscription: makeSub({
        status: 'trial',
        trialEndsAt: ts(NOW + 7 * DAY_MS - 120_000),
        currentPeriodEnd: ts(NOW + 7 * DAY_MS - 120_000),
      }),
      nowMs: NOW,
      isOnline: true,
      offlineGraceHours: 48,
    });
    expect(freshOnboardingTrial.isLocked).toBe(false);
    expect(freshOnboardingTrial.effectiveStatus).toBe('trial');
    expect(freshOnboardingTrial.daysLeft).toBe(7);
  });

  it('locks immediately at exact expiry boundary (nowMs === expiryMs) when online', () => {
    const exactBoundary = NOW + 5000;
    const res = evaluateSubscriptionState({
      subscription: makeSub({ status: 'trial', trialEndsAt: ts(exactBoundary) }),
      nowMs: exactBoundary,
      isOnline: true,
      offlineGraceHours: 48,
    });
    expect(res.isLocked).toBe(true);
    expect(res.lockType).toBe('expired');
    expect(res.effectiveStatus).toBe('expired');
    expect(res.isTrial).toBe(true);
    expect(res.daysLeft).toBe(0);
  });

  it('prioritizes manual admin lock flags (lockedByAdmin, manualLocked, status=locked) even with future dates', () => {
    for (const patch of [
      { lockedByAdmin: true, lockReason: 'Chargeback investigation' },
      { manualLocked: true },
      { status: 'locked' as const, statusBeforeLock: 'trial' as const },
    ]) {
      const res = evaluateSubscriptionState({
        subscription: makeSub({
          currentPeriodEnd: ts(NOW + 30 * DAY_MS),
          trialEndsAt: ts(NOW + 7 * DAY_MS),
          ...patch,
        }),
        nowMs: NOW,
        isOnline: false, // manual lock ignores offline grace too
        offlineGraceHours: 48,
      });
      expect(res.isLocked).toBe(true);
      expect(res.lockType).toBe('manual');
      expect(res.effectiveStatus).toBe('manual_locked');
      expect(res.isOfflineGrace).toBe(false);
    }
  });

  it('fails closed on missing docs (once loaded), missing end date, non-Timestamp end date, and invalid status', () => {
    const initialLoad = evaluateSubscriptionState({
      subscription: null,
      nowMs: NOW,
      isOnline: true,
      offlineGraceHours: 48,
      hasLoaded: false,
      cachedState: null,
    });
    expect(initialLoad.isLocked).toBe(false);
    expect(initialLoad.effectiveStatus).toBe('missing');

    const missingOnline = evaluateSubscriptionState({
      subscription: null,
      nowMs: NOW,
      isOnline: true,
      offlineGraceHours: 48,
      hasLoaded: true,
    });
    expect(missingOnline.isLocked).toBe(true);
    expect(missingOnline.malformedReason).toBe('missing_doc');

    const missingEnd = evaluateSubscriptionState({
      subscription: makeSub({ status: 'trial', trialEndsAt: undefined as any }),
      nowMs: NOW,
      isOnline: true,
      offlineGraceHours: 48,
    });
    expect(missingEnd.isLocked).toBe(true);
    expect(missingEnd.malformedReason).toBe('missing_end_date');

    const stringDate = evaluateSubscriptionState({
      subscription: makeSub({ status: 'active', currentPeriodEnd: '2026-12-30T00:00:00Z' as any }),
      nowMs: NOW,
      isOnline: true,
      offlineGraceHours: 48,
    });
    expect(stringDate.isLocked).toBe(true);
    expect(stringDate.malformedReason).toBe('non_timestamp_end_date');

    const invalidStatus = evaluateSubscriptionState({
      subscription: makeSub({ status: 'paused' as any }),
      nowMs: NOW,
      isOnline: true,
      offlineGraceHours: 48,
    });
    expect(invalidStatus.isLocked).toBe(true);
    expect(invalidStatus.malformedReason).toBe('invalid_status');
  });

  it('grants offline grace when expired offline within grace window and locks once grace expires or back online', () => {
    const sub = makeSub({
      status: 'active',
      currentPeriodEnd: ts(NOW - 10 * 60 * 60 * 1000), // expired 10h ago
    });

    const offlineWithinGrace = evaluateSubscriptionState({
      subscription: sub,
      nowMs: NOW,
      isOnline: false,
      offlineGraceHours: 48,
    });
    expect(offlineWithinGrace.isLocked).toBe(false);
    expect(offlineWithinGrace.isOfflineGrace).toBe(true);
    expect(offlineWithinGrace.graceHoursRemaining).toBe(38);

    const onlineAfterExpiry = evaluateSubscriptionState({
      subscription: sub,
      nowMs: NOW,
      isOnline: true,
      offlineGraceHours: 48,
    });
    expect(onlineAfterExpiry.isLocked).toBe(true);
    expect(onlineAfterExpiry.isOfflineGrace).toBe(false);

    const offlineGraceExhausted = evaluateSubscriptionState({
      subscription: makeSub({
        status: 'active',
        currentPeriodEnd: ts(NOW - 50 * 60 * 60 * 1000), // expired 50h ago
      }),
      nowMs: NOW,
      isOnline: false,
      offlineGraceHours: 48,
    });
    expect(offlineGraceExhausted.isLocked).toBe(true);
    expect(offlineGraceExhausted.lockType).toBe('expired');
  });

  it('uses cached snapshot while offline/loading and supports bypassLock for Super Admin Inspect', () => {
    const cachedActive = evaluateSubscriptionState({
      subscription: null,
      nowMs: NOW,
      isOnline: false,
      offlineGraceHours: 48,
      hasLoaded: false,
      cachedState: {
        businessId: 'biz_1',
        status: 'trial',
        expiresAtMs: NOW + 2 * DAY_MS,
        manualLocked: false,
        lastVerifiedAtMs: NOW - 1000,
        offlineGraceHours: 48,
      },
    });
    expect(cachedActive.isLocked).toBe(false);
    expect(cachedActive.effectiveStatus).toBe('trial');
    expect(cachedActive.daysLeft).toBe(2);

    const bypass = evaluateSubscriptionState({
      subscription: makeSub({ lockedByAdmin: true, status: 'locked' }),
      nowMs: NOW,
      isOnline: true,
      offlineGraceHours: 48,
      bypassLock: true,
    });
    expect(bypass.isLocked).toBe(false);
    expect(bypass.lockType).toBe('none');
  });

  it('clamps setTimeout delays safely and detects clock rollback tampering', () => {
    expect(clampTimerDelayMs(NOW - 1000, NOW)).toBe(50);
    expect(clampTimerDelayMs(NOW + 2000, NOW)).toBe(2050);
    expect(clampTimerDelayMs(NOW + 30 * DAY_MS, NOW)).toBe(MAX_TIMEOUT_DELAY_MS);

    const normal = detectClockRollback({ wallNowMs: NOW, highWaterMs: NOW - 30_000 });
    expect(normal.rolledBack).toBe(false);
    expect(normal.effectiveNowMs).toBe(NOW);

    const tampered = detectClockRollback({ wallNowMs: NOW - 5 * DAY_MS, highWaterMs: NOW });
    expect(tampered.rolledBack).toBe(true);
    expect(tampered.effectiveNowMs).toBe(NOW);
  });

  it('builds accurate Lock Preview rows, renewal stacking, and unlock restoration', () => {
    const trialRow = buildLockPreviewRow(
      { id: 'b1', name: 'Sample Shop', type: 'shop' },
      makeSub({ status: 'trial', trialEndsAt: ts(NOW + 4 * DAY_MS) }),
      NOW
    );
    expect(trialRow.wouldLock).toBe(false);
    expect(trialRow.lockCategory).toBe('unlocked');
    expect(trialRow.daysLeft).toBe(4);

    const malformedRow = buildLockPreviewRow(
      { id: 'b2', name: 'Legacy Cyber', type: 'cyber' },
      makeSub({ status: 'active', currentPeriodEnd: '2026-12-20' as any }),
      NOW
    );
    expect(malformedRow.wouldLock).toBe(true);
    expect(malformedRow.lockCategory).toBe('malformed_or_missing');
    expect(malformedRow.warning).toContain('non-Timestamp');

    // Renewal on active subscription stacks onto future currentPeriodEnd
    const futureEnd = NOW + 10 * DAY_MS;
    const stacked = computeRenewalPeriod({
      currentSub: makeSub({ status: 'active', currentPeriodEnd: ts(futureEnd) }),
      approvalMs: NOW,
      durationDays: 30,
    });
    expect(stacked.newStartMs).toBe(NOW);
    expect(stacked.newEndMs).toBe(futureEnd + 30 * DAY_MS);
    expect(stacked.nextStatus).toBe('active');

    // Renewal on trial or expired starts from approvalMs
    const fromTrial = computeRenewalPeriod({
      currentSub: makeSub({ status: 'trial', trialEndsAt: ts(NOW + 3 * DAY_MS) }),
      approvalMs: NOW,
      durationDays: 30,
    });
    expect(fromTrial.newEndMs).toBe(NOW + 30 * DAY_MS);

    // Unlock restoration preserves valid prior status or falls back to expired
    expect(
      computeUnlockStatusRestore(
        makeSub({ status: 'locked', statusBeforeLock: 'trial', trialEndsAt: ts(NOW + 2 * DAY_MS) }),
        NOW
      )
    ).toBe('trial');
    expect(
      computeUnlockStatusRestore(
        makeSub({ status: 'locked', statusBeforeLock: 'trial', trialEndsAt: ts(NOW - 2 * DAY_MS) }),
        NOW
      )
    ).toBe('expired');
    expect(
      computeUnlockStatusRestore(
        makeSub({ status: 'locked', statusBeforeLock: undefined, currentPeriodEnd: ts(NOW + 10 * DAY_MS) }),
        NOW
      )
    ).toBe('active');
  });

  it('masks Kenyan phone numbers and sensitive fields cleanly', () => {
    expect(maskPhoneNumber('')).toBe('-');
    expect(maskPhoneNumber('+254712345678')).toBe('+25471 *** 678');
    expect(maskPhoneNumber('0712345678')).toBe('0712 *** 678');
    expect(maskPhoneNumber('12345')).toBe('***');
    expect(maskSensitiveText('')).toBe('');
    expect(maskSensitiveText('VIP client note')).toContain('Reveal');
  });
});
