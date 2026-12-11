import { describe, expect, it } from 'vitest';
import {
  clearOnboardingDraft,
  ONBOARDING_DRAFT_KEY,
  readOnboardingDraft,
  saveOnboardingDraft,
} from '../onboardingDraft';
import {
  buildCyberSessionCreatePayload,
  buildOnboardingPayloads,
  sanitizeSalePayload,
} from '../payloadBuilders';
import { validateSanitizedOnboardingPayloads } from '../../services/diagnosticMode';
import { isDiagnosticModeEnabled } from '../../lib/firebase';
import { BusinessType, CyberStation } from '../../types';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
    removeItem: (k: string) => {
      map.delete(k);
    },
  };
}

describe('Onboarding Draft Scoping & Resume Restoration', () => {
  it('saves and restores exact businessType (e.g. supermarket) for the same user', () => {
    const storage = createMemoryStorage();
    saveOnboardingDraft(
      {
        uid: 'uid_supermarket_1',
        email: 'SAM@LEVELS.KE',
        fullName: 'SAM MAROA',
        businessName: 'LEVELS',
        businessType: 'supermarket',
        phone: '+254704100466',
        location: 'Kenya',
        branchName: 'Main',
      },
      storage
    );

    const restored = readOnboardingDraft('uid_supermarket_1', 'sam@levels.ke', storage);
    expect(restored).not.toBeNull();
    expect(restored?.businessType).toBe('supermarket');
    expect(restored?.businessName).toBe('LEVELS');
  });

  it('rejects drafts belonging to another user or legacy unscoped drafts', () => {
    const storage = createMemoryStorage();
    saveOnboardingDraft(
      {
        uid: 'uid_kinyozi_user',
        email: 'barber@salon.ke',
        fullName: 'Barber A',
        businessName: 'Fresh Cuts',
        businessType: 'kinyozi',
        phone: '+254712345678',
      },
      storage
    );

    // Different user must NOT see Barber A's kinyozi draft
    expect(readOnboardingDraft('uid_supermarket_2', 'shop@levels.ke', storage)).toBeNull();

    // Legacy unscoped draft (no uid/email) must NOT bleed into a signed-in user
    storage.setItem(
      ONBOARDING_DRAFT_KEY,
      JSON.stringify({ businessName: 'Old', businessType: 'kinyozi' })
    );
    expect(readOnboardingDraft('uid_new_user', 'new@levels.ke', storage)).toBeNull();
  });

  it('never silently defaults missing/invalid businessType to shop or kinyozi', () => {
    const storage = createMemoryStorage();
    storage.setItem(
      ONBOARDING_DRAFT_KEY,
      JSON.stringify({
        uid: 'uid_1',
        email: 'user@test.ke',
        businessName: 'Test Biz',
        businessType: 'unknown_type',
      })
    );

    const restored = readOnboardingDraft('uid_1', 'user@test.ke', storage);
    expect(restored?.businessType).toBe('');

    clearOnboardingDraft('uid_1', storage);
    expect(readOnboardingDraft('uid_1', 'user@test.ke', storage)).toBeNull();
  });
});

describe('Sanitized Onboarding, Cyber Session & POS Payloads', () => {
  const allTypes: BusinessType[] = ['shop', 'supermarket', 'cyber', 'kinyozi'];

  it.each(allTypes)('builds valid sanitized onboarding payloads for %s', (bType) => {
    const check = validateSanitizedOnboardingPayloads(bType);
    expect(check.ok).toBe(true);
    expect(check.errors).toEqual([]);

    const built = buildOnboardingPayloads<unknown>({
      ownerUid: 'uid_abc_123',
      ownerName: '  Test Owner ',
      ownerEmail: 'TEST@Example.COM ',
      ownerPhone: '0712 345 678',
      businessName: '  My Business  ',
      businessType: bType,
      location: ' Nairobi ',
      kraPin: '',
      logoUrl: '',
      branchName: ' Main ',
      nowTs: { seconds: 100, nanoseconds: 0 },
      trialEndsAt: { seconds: 200, nanoseconds: 0 },
      serverTs: 'SERVER_TS',
    });

    expect(built.normalizedPhone).toBe('+254712345678');
    expect(built.businessId).toBe('biz_uid_abc_123');
    expect(built.businessDoc.type).toBe(bType);
    expect(built.businessDoc.email).toBe('test@example.com');
    expect(built.subscriptionDoc.status).toBe('trial');
    expect(built.subscriptionDoc.manualLocked).toBe(false);
    expect(built.memberDoc.role).toBe('owner');
  });

  it('sanitizes cyber session payloads even on legacy stations with missing minCharge/ratePerHour', () => {
    const legacyStation = {
      id: 'st_pc1',
      businessId: 'biz_1',
      branchId: 'br_1',
      name: 'PC 1'.repeat(20),
      status: 'free',
      ratePerHour: undefined as unknown as number,
      minCharge: undefined as unknown as number,
      currentSessionId: '',
      createdAt: null,
      updatedAt: null,
    } as CyberStation;

    const { sessionDoc, stationUpdateDoc } = buildCyberSessionCreatePayload({
      sessionId: 'csess_1',
      businessId: 'biz_1',
      station: legacyStation,
      session: {
        branchId: 'br_1',
        stationId: 'st_pc1',
        stationName: legacyStation.name,
        customerId: '',
        customerName: 'Walk-in Customer',
        mode: 'postpaid',
        billingMode: 'per_hour',
        packageId: '',
        packageName: '',
        voucherId: '',
        voucherCode: '',
        prepaidMinutes: 0,
        prepaidAmount: 0,
        startedAt: new Date().toISOString(),
        endedAt: '',
        pausedAt: '',
        totalPausedMs: 0,
        lastResumedAt: new Date().toISOString(),
        durationMinutes: 0,
        ratePerHour: Number.NaN,
        perMinuteRate: Number.NaN,
        minCharge: undefined as unknown as number,
        timeCost: 0,
        services: [],
        servicesTotal: 0,
        items: [],
        itemsTotal: 0,
        discount: 0,
        totalCost: 0,
        notes: '   ',
        status: 'active',
        saleId: '',
        attendantUid: 'uid_1',
        attendantName: '',
      },
      serverTs: 'SERVER_TS',
    });

    expect(Number.isFinite(sessionDoc.ratePerHour as number)).toBe(true);
    expect(Number.isFinite(sessionDoc.minCharge as number)).toBe(true);
    expect(Number.isFinite(sessionDoc.perMinuteRate as number)).toBe(true);
    expect((sessionDoc.stationName as string).length).toBeLessThanOrEqual(60);
    expect(sessionDoc.attendantName).toBe('Attendant');
    expect(JSON.stringify(sessionDoc)).not.toContain('undefined');
    expect(stationUpdateDoc.status).toBe('in_use');
    expect(stationUpdateDoc.currentSessionId).toBe('csess_1');
  });

  it('sanitizes POS sale totals and line items against -0, NaN, and missing fields', () => {
    const clean = sanitizeSalePayload({
      id: 'sale_1',
      businessId: 'biz_1',
      branchId: 'br_1',
      receiptNumber: 'BR1-00001',
      items: [
        {
          productId: 'p1',
          name: 'Sugar 1kg',
          qty: 1,
          unitPrice: 150,
          buyingPrice: 120,
          discount: -0,
          total: 150,
        },
      ],
      subtotal: 150,
      discountTotal: -0.0001,
      vatAmount: Number.NaN,
      totalAmount: 150,
      profitTotal: 30,
      paymentMethod: 'cash',
      paymentSplit: { cash: 150, mpesa: -0, card: 0, credit: 0 },
      mpesaRef: '',
      amountPaid: 200,
      changeGiven: 50,
      customerId: '',
      customerName: 'Walk-in Customer',
      cashierUid: 'uid_1',
      cashierName: '',
      status: 'completed',
      voidReason: '',
      voidedBy: '',
      clientTimestamp: new Date().toISOString(),
    });

    expect(Object.is(clean.discountTotal, 0)).toBe(true);
    expect(clean.vatAmount).toBe(0);
    expect(clean.items[0].unit).toBe('pcs');
    expect(clean.items[0].isCyber).toBe(false);
    expect(clean.cashierName).toBe('Cashier');
  });

  it('keeps developer diagnostic mode disabled unless explicitly enabled in DEV', () => {
    expect(isDiagnosticModeEnabled()).toBe(false);
  });
});
