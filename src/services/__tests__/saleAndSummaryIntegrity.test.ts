import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  extractFirestoreErrorCode,
  generateShortErrorCode,
  parseFirestoreErrorInfo,
  sanitizeErrorMessage,
} from '../../lib/firebase';
import {
  DEFAULT_ATTENDANT_PERMISSIONS,
  DEFAULT_OWNER_PERMISSIONS,
  Sale,
  defaultSettingsForType,
  generateId,
} from '../../types';
import {
  KINYOZI_DEFAULT_SERVICES,
  KINYOZI_SALON_SERVICES,
} from '../firestoreService';
import {
  DEFAULT_BUSINESS_TIMEZONE,
  extractSalePaymentSplits,
  getBusinessDateISO,
  splitSaleRevenueCategories,
  toCompactDateKey,
} from '../../utils/reporting';

describe('Diagnostic Error Logging & PII Sanitization', () => {
  it('redacts emails and Kenyan phone numbers from logged error messages', () => {
    const raw =
      'Failed for customertym@gmail.com and +254769060973 (0712345678) at businesses/biz1/sales/s1';
    const sanitized = sanitizeErrorMessage(raw);
    expect(sanitized).not.toContain('customertym@gmail.com');
    expect(sanitized).not.toContain('254769060973');
    expect(sanitized).not.toContain('0712345678');
    expect(sanitized).toContain('[email]');
    expect(sanitized).toContain('[phone]');
  });

  it('extracts Firestore error code and parses structured FirestoreErrorInfo safely', () => {
    const code = extractFirestoreErrorCode({
      code: 'permission-denied',
      message: '7 PERMISSION_DENIED: Missing or insufficient permissions.',
    });
    expect(code).toBe('permission-denied');

    const refCode = generateShortErrorCode();
    expect(refCode).toMatch(/^[A-Z0-9]{4,8}$/);

    const err = new Error(
      JSON.stringify({
        error: 'Missing or insufficient permissions.',
        code: 'permission-denied',
        refCode: 'A9K2',
        operationType: 'write',
        path: 'businesses/biz_cyber/sales/sale_1',
      })
    );
    const parsed = parseFirestoreErrorInfo(err);
    expect(parsed?.code).toBe('permission-denied');
    expect(parsed?.refCode).toBe('A9K2');
    expect(parsed?.operationType).toBe('write');
    expect(parsed?.path).toBe('businesses/biz_cyber/sales/sale_1');
  });
});

describe('Cyber Service Cash Sale ("printing" x 7 = KES 70) Payload & Rules Integrity', () => {
  it('computes accurate KES 70 Cash split & category breakdown for a service-only sale', () => {
    const sale: Omit<Sale, 'createdAt' | 'updatedAt'> = {
      id: generateId('sale'),
      businessId: 'biz_blexy',
      branchId: 'branch_main',
      receiptNumber: 'BR1-00001',
      items: [
        {
          productId: 'printing',
          name: 'printing',
          qty: 7,
          unitPrice: 10,
          buyingPrice: 0,
          discount: 0,
          total: 70,
          unit: 'page',
          isCyber: true,
        },
      ],
      subtotal: 70,
      discountTotal: 0,
      vatAmount: 0,
      totalAmount: 70,
      profitTotal: 70,
      paymentMethod: 'cash',
      paymentSplit: { cash: 70, mpesa: 0, card: 0, credit: 0 },
      mpesaRef: '',
      amountPaid: 70,
      changeGiven: 0,
      customerId: '',
      customerName: 'Walk-in Customer',
      cashierUid: 'owner_uid',
      cashierName: 'Blexy Owner',
      status: 'completed',
      voidReason: '',
      voidedBy: '',
      clientTimestamp: '2026-12-08T10:58:00.000Z',
      summaryPending: false,
    };

    const splits = extractSalePaymentSplits(sale as Sale);
    expect(splits).toEqual({ cash: 70, mpesa: 0, card: 0, credit: 0, wallet: 0 });

    const cats = splitSaleRevenueCategories(sale as Sale);
    expect(cats).toEqual({
      cyberTimeRevenue: 0,
      servicesRevenue: 70,
      itemsRevenue: 0,
      costOfGoods: 0,
    });

    const dateIso = getBusinessDateISO(sale.clientTimestamp, DEFAULT_BUSINESS_TIMEZONE);
    expect(dateIso).toBe('2026-12-08');
    expect(toCompactDateKey(dateIso)).toBe('20261208');
    expect(DEFAULT_OWNER_PERMISSIONS.makeSales).toBe(true);
    expect(DEFAULT_OWNER_PERMISSIONS.viewReports).toBe(true);
  });

  it('verifies firestore.rules fixes against all audited failure modes and zero-delete summaries', () => {
    const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    // 1. Legacy-safe subscription & membership checks
    expect(rules).toContain("exists(subscriptionPath(businessId))");
    expect(rules).toContain("!('manualLocked' in sub)");
    expect(rules).toContain("memberData(businessId).role == 'owner'");

    // 2. Summary collections forbid deletes and restrict affectedKeys on update
    expect(rules).toMatch(/match \/dailyStats\/\{statId\}[\s\S]*allow delete: if false;/);
    expect(rules).toMatch(/match \/dailyProductStats\/\{statId\}[\s\S]*allow delete: if false;/);
    expect(rules).toMatch(/match \/dailyStaffStats\/\{statId\}[\s\S]*allow delete: if false;/);
    expect(rules).toContain('areNonNegativeDailyStatValues(incoming())');

    // 3. Isolated metadata & receiptSeq updates bypass full legacy doc re-validation
    expect(rules).toContain("incoming().diff(existing()).affectedKeys().hasOnly(['lastSaleAt', 'updatedAt'])");
    expect(rules).toContain("incoming().diff(existing()).affectedKeys().hasOnly(['receiptSeq', 'updatedAt'])");

    // 4. Void stockMovements + summaryPending clear + cyberSession settle-with-discount
    expect(rules).toContain("hasPermission(businessId, 'voidSales')");
    expect(rules).toContain("incoming().summaryPending == false");
    expect(rules).toContain("'summaryPending', 'updatedAt'");
  });

  it('verifies rebuildBusinessSummaries never calls batch.delete on summary collections', () => {
    const svc = fs.readFileSync(path.resolve(process.cwd(), 'src/services/firestoreService.ts'), 'utf8');
    const rebuildStart = svc.indexOf('export async function rebuildBusinessSummaries');
    const rebuildEnd = svc.indexOf('export async function retryPendingSaleSummaries');
    const rebuildBody = svc.slice(rebuildStart, rebuildEnd);
    expect(rebuildStart).toBeGreaterThan(-1);
    expect(rebuildEnd).toBeGreaterThan(rebuildStart);
    expect(rebuildBody).not.toContain('batch.delete');
    expect(rebuildBody).toContain('summaryPending: false');
  });
});

describe('Kinyozi Stage K1 Setup, Catalog & Security Rules Integrity', () => {
  it('enforces Stage K1 permissions, default settings, and service catalog presets', () => {
    expect(DEFAULT_OWNER_PERMISSIONS.manageServices).toBe(true);
    expect(DEFAULT_OWNER_PERMISSIONS.runQueue).toBe(true);
    expect(DEFAULT_OWNER_PERMISSIONS.manageAppointments).toBe(true);
    expect(DEFAULT_OWNER_PERMISSIONS.manageBarbers).toBe(true);
    expect(DEFAULT_OWNER_PERMISSIONS.viewOwnEarnings).toBe(true);
    expect(DEFAULT_OWNER_PERMISSIONS.makeSalesForOthers).toBe(true);

    expect(DEFAULT_ATTENDANT_PERMISSIONS.manageServices).toBe(false);
    expect(DEFAULT_ATTENDANT_PERMISSIONS.manageBarbers).toBe(false);
    expect(DEFAULT_ATTENDANT_PERMISSIONS.makeSalesForOthers).toBe(false);

    const kinyoziSettings = defaultSettingsForType('kinyozi');
    expect(kinyoziSettings.kinyoziChairsEnabled).toBe(true);
    expect(kinyoziSettings.kinyoziDefaultPayModel).toBe('commission');
    expect(kinyoziSettings.kinyoziDefaultCommissionRate).toBe(50);
    expect(kinyoziSettings.cyberEnabled).toBe(false);

    expect(defaultSettingsForType('shop').cyberEnabled).toBe(false);
    expect(defaultSettingsForType('cyber').cyberEnabled).toBe(true);
    expect(KINYOZI_DEFAULT_SERVICES.length).toBeGreaterThanOrEqual(15);
    expect(KINYOZI_SALON_SERVICES.length).toBeGreaterThanOrEqual(4);
  });

  it('protects Kinyozi Stage K1 collections in firestore.rules with soft-delete and RBAC', () => {
    const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    expect(rules).toContain("'kinyozi'");
    expect(rules).toContain("'manageServices'");
    expect(rules).toContain("'manageBarbers'");
    expect(rules).toMatch(/match \/kinyoziServices\/\{serviceId\}[\s\S]*allow delete: if false;/);
    expect(rules).toMatch(/match \/kinyoziChairs\/\{chairId\}[\s\S]*allow delete: if false;/);
    expect(rules).toMatch(/match \/kinyoziBarbers\/\{barberId\}[\s\S]*allow delete: if false;/);
    expect(rules).toMatch(
      /match \/kinyoziBarbers\/\{barberId\}[\s\S]*hasPermission\(businessId, 'manageBarbers'\)/
    );
  });
});
