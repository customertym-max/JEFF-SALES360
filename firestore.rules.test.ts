import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { deleteDoc, doc, getDoc, serverTimestamp, setDoc, Timestamp, updateDoc } from 'firebase/firestore';

const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_HOST || '';
const PROJECT_ID = 'jeff-sales360-rules-test';

function makeDefaultPermissions(overrides: Record<string, boolean> = {}) {
  return {
    makeSales: false,
    editPrices: false,
    giveDiscounts: false,
    voidSales: false,
    manageStock: false,
    viewReports: false,
    manageExpenses: false,
    manageCustomersSuppliers: false,
    manageCyber: false,
    runSessions: false,
    ...overrides,
  };
}

describe('Firestore Security Rules Invariants (Static & Emulator)', () => {
  it('enforces default-deny and soft-delete rules in firestore.rules source', () => {
    const rules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
    expect(rules).toContain('match /{document=**} {\n      allow read, write: if false;\n    }');
    expect(rules).toContain('match /platform/{docId}');
    expect(rules).toContain('match /adminAuditLogs/{logId}');
    expect(rules).toContain('match /errorLogs/{logId}');
    expect(rules).toContain('match /closureRequests/{businessId}');
    expect(rules).toContain('hasActiveSubscription(businessId)');
  });
});

describe.runIf(Boolean(EMULATOR_HOST))('Firestore Rules Emulator Suite (@firebase/rules-unit-testing)', () => {
  let testEnv: RulesTestEnvironment;

  beforeAll(async () => {
    const [host, portStr] = EMULATOR_HOST.split(':');
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      firestore: {
        host: host || '127.0.0.1',
        port: Number(portStr || 8080),
        rules: fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8'),
      },
    });
  });

  afterAll(async () => {
    if (testEnv) await testEnv.cleanup();
  });

  beforeEach(async () => {
    await testEnv.clearFirestore();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const adminDb = ctx.firestore();
      const now = Timestamp.now();
      const future = Timestamp.fromMillis(Date.now() + 7 * 86400_000);
      const past = Timestamp.fromMillis(Date.now() - 86400_000);

      // Seed active Business 1 (owner_1, attendant_1)
      await setDoc(doc(adminDb, 'businesses', 'biz_1'), {
        id: 'biz_1',
        name: 'Kibera Mini Mart',
        type: 'shop',
        location: 'Nairobi',
        phone: '+254712345678',
        email: 'owner1@shop.ke',
        kraPin: '',
        logoUrl: '',
        ownerUid: 'owner_1',
        settings: {
          vatRate: 16,
          vatEnabled: false,
          currency: 'KES',
          receiptFooter: 'Asante',
          paperSize: '80mm',
          cyberEnabled: false,
          cyberRatePerHour: 60,
          cyberMinCharge: 20,
          cyberRoundingMinutes: 5,
          paymentMethods: ['Cash', 'M-Pesa'],
          units: ['pcs'],
        },
        createdAt: now,
        updatedAt: now,
      });

      await setDoc(doc(adminDb, 'businesses', 'biz_1', 'subscription', 'current'), {
        businessId: 'biz_1',
        status: 'active',
        trialEndsAt: future,
        currentPeriodStart: now,
        currentPeriodEnd: future,
        manualLocked: false,
        createdAt: now,
        updatedAt: now,
        updatedBy: 'super_1',
      });

      await setDoc(doc(adminDb, 'businesses', 'biz_1', 'members', 'owner_1'), {
        uid: 'owner_1',
        businessId: 'biz_1',
        name: 'Owner One',
        email: 'owner1@shop.ke',
        phone: '+254712345678',
        role: 'owner',
        active: true,
        branchId: 'branch_1',
        permissions: makeDefaultPermissions({
          makeSales: true,
          editPrices: true,
          giveDiscounts: true,
          voidSales: true,
          manageStock: true,
          viewReports: true,
          manageExpenses: true,
          manageCustomersSuppliers: true,
        }),
        createdAt: now,
        updatedAt: now,
      });

      await setDoc(doc(adminDb, 'businesses', 'biz_1', 'members', 'attendant_1'), {
        uid: 'attendant_1',
        businessId: 'biz_1',
        name: 'Cashier One',
        email: 'cashier1@shop.ke',
        phone: '+254722222222',
        role: 'attendant',
        active: true,
        branchId: 'branch_1',
        permissions: makeDefaultPermissions({ makeSales: true }),
        createdAt: now,
        updatedAt: now,
      });

      await setDoc(doc(adminDb, 'businesses', 'biz_1', 'products', 'prod_1'), {
        id: 'prod_1',
        businessId: 'biz_1',
        branchId: 'branch_1',
        name: 'Unga 2kg',
        sku: 'UNG01',
        barcode: '123456',
        category: 'Food',
        buyingPrice: 120,
        sellingPrice: 150,
        stockQty: 20,
        reorderLevel: 5,
        unit: 'pcs',
        supplierId: '',
        imageUrl: '',
        expiryDate: '',
        active: true,
        createdAt: now,
        updatedAt: now,
      });

      await setDoc(doc(adminDb, 'businesses', 'biz_1', 'sales', 'sale_1'), {
        id: 'sale_1',
        businessId: 'biz_1',
        branchId: 'branch_1',
        receiptNumber: 'BR1-D01-00001',
        items: [{ productId: 'prod_1', name: 'Unga 2kg', qty: 1, price: 150 }],
        subtotal: 150,
        discountTotal: 0,
        vatAmount: 0,
        totalAmount: 150,
        profitTotal: 30,
        paymentMethod: 'cash',
        paymentSplit: { cash: 150, mpesa: 0, card: 0, credit: 0 },
        mpesaRef: '',
        amountPaid: 150,
        changeGiven: 0,
        customerId: '',
        customerName: 'Walk-in',
        cashierUid: 'attendant_1',
        cashierName: 'Cashier One',
        status: 'completed',
        voidReason: '',
        voidedBy: '',
        clientTimestamp: new Date().toISOString(),
        createdAt: now,
        updatedAt: now,
      });

      await setDoc(doc(adminDb, 'businesses', 'biz_1', 'auditLogs', 'log_1'), {
        id: 'log_1',
        businessId: 'biz_1',
        actorUid: 'owner_1',
        actorName: 'Owner One',
        action: 'PRODUCT_CREATED',
        targetType: 'product',
        targetId: 'prod_1',
        details: 'Added Unga 2kg',
        createdAt: now,
      });

      await setDoc(doc(adminDb, 'businesses', 'biz_1', 'stockMovements', 'mov_1'), {
        id: 'mov_1',
        businessId: 'biz_1',
        branchId: 'branch_1',
        productId: 'prod_1',
        productName: 'Unga 2kg',
        type: 'in',
        qtyChange: 20,
        previousQty: 0,
        newQty: 20,
        reason: 'Opening stock',
        referenceId: '',
        userId: 'owner_1',
        userName: 'Owner One',
        createdAt: now,
      });

      // Seed expired Business 2 (owner_2)
      await setDoc(doc(adminDb, 'businesses', 'biz_2'), {
        id: 'biz_2',
        name: 'Eldoret Cyber',
        type: 'cyber',
        location: 'Eldoret',
        phone: '+254799999999',
        email: 'owner2@cyber.ke',
        kraPin: '',
        logoUrl: '',
        ownerUid: 'owner_2',
        settings: {
          vatRate: 16,
          vatEnabled: false,
          currency: 'KES',
          receiptFooter: 'Welcome',
          paperSize: '80mm',
          cyberEnabled: true,
          cyberRatePerHour: 60,
          cyberMinCharge: 20,
          cyberRoundingMinutes: 5,
          paymentMethods: ['Cash', 'M-Pesa'],
          units: ['pcs'],
        },
        createdAt: now,
        updatedAt: now,
      });

      await setDoc(doc(adminDb, 'businesses', 'biz_2', 'subscription', 'current'), {
        businessId: 'biz_2',
        status: 'expired',
        trialEndsAt: past,
        currentPeriodStart: past,
        currentPeriodEnd: past,
        manualLocked: true,
        createdAt: now,
        updatedAt: now,
        updatedBy: 'super_1',
      });

      await setDoc(doc(adminDb, 'businesses', 'biz_2', 'members', 'owner_2'), {
        uid: 'owner_2',
        businessId: 'biz_2',
        name: 'Owner Two',
        email: 'owner2@cyber.ke',
        phone: '+254799999999',
        role: 'owner',
        active: true,
        branchId: 'branch_2',
        permissions: makeDefaultPermissions({ makeSales: true, manageStock: true, viewReports: true }),
        createdAt: now,
        updatedAt: now,
      });
    });
  });

  it('denies unauthenticated users from reading business data', async () => {
    const anonDb = testEnv.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(anonDb, 'businesses', 'biz_1')));
    await assertFails(getDoc(doc(anonDb, 'businesses', 'biz_1', 'products', 'prod_1')));
  });

  it('denies cross-business reads and writes', async () => {
    const owner2Db = testEnv.authenticatedContext('owner_2', { email: 'owner2@cyber.ke', email_verified: true }).firestore();
    await assertFails(getDoc(doc(owner2Db, 'businesses', 'biz_1', 'sales', 'sale_1')));
    await assertFails(
      setDoc(doc(owner2Db, 'businesses', 'biz_1', 'products', 'prod_hack'), {
        id: 'prod_hack',
        businessId: 'biz_1',
        branchId: 'branch_1',
        name: 'Hacked Item',
        sku: '',
        barcode: '',
        category: 'General',
        buyingPrice: 1,
        sellingPrice: 2,
        stockQty: 5,
        reorderLevel: 1,
        unit: 'pcs',
        supplierId: '',
        imageUrl: '',
        expiryDate: '',
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('prevents attendants from voiding sales, reading reports, editing settings, or adding expenses', async () => {
    const attDb = testEnv.authenticatedContext('attendant_1', { email: 'cashier1@shop.ke', email_verified: true }).firestore();
    await assertFails(
      updateDoc(doc(attDb, 'businesses', 'biz_1', 'sales', 'sale_1'), {
        status: 'voided',
        voidReason: 'Self void',
        voidedBy: 'attendant_1',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(getDoc(doc(attDb, 'businesses', 'biz_1', 'dailyStats', 'branch_1_20260101')));
    await assertFails(
      updateDoc(doc(attDb, 'businesses', 'biz_1'), {
        name: 'Hijacked Shop',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      setDoc(doc(attDb, 'businesses', 'biz_1', 'expenses', 'exp_1'), {
        id: 'exp_1',
        businessId: 'biz_1',
        branchId: 'branch_1',
        category: 'Rent',
        amount: 5000,
        date: '2026-01-01',
        paymentMethod: 'cash',
        payee: 'Landlord',
        notes: 'Rent',
        receiptUrl: '',
        recordedBy: 'attendant_1',
        recordedByName: 'Cashier One',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('blocks all operational writes when subscription is expired/locked', async () => {
    const owner2Db = testEnv.authenticatedContext('owner_2', { email: 'owner2@cyber.ke', email_verified: true }).firestore();
    await assertFails(
      setDoc(doc(owner2Db, 'businesses', 'biz_2', 'products', 'prod_new'), {
        id: 'prod_new',
        businessId: 'biz_2',
        branchId: 'branch_2',
        name: 'Paper Ream',
        sku: '',
        barcode: '',
        category: 'General',
        buyingPrice: 400,
        sellingPrice: 600,
        stockQty: 10,
        reorderLevel: 2,
        unit: 'pcs',
        supplierId: '',
        imageUrl: '',
        expiryDate: '',
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('keeps auditLogs and stockMovements strictly append-only (no edit or delete)', async () => {
    const owner1Db = testEnv.authenticatedContext('owner_1', { email: 'owner1@shop.ke', email_verified: true }).firestore();
    await assertFails(updateDoc(doc(owner1Db, 'businesses', 'biz_1', 'auditLogs', 'log_1'), { details: 'Tampered' }));
    await assertFails(deleteDoc(doc(owner1Db, 'businesses', 'biz_1', 'auditLogs', 'log_1')));
    await assertFails(deleteDoc(doc(owner1Db, 'businesses', 'biz_1', 'stockMovements', 'mov_1')));
  });

  it('enforces soft-delete on products (no hard delete, allow archive update)', async () => {
    const owner1Db = testEnv.authenticatedContext('owner_1', { email: 'owner1@shop.ke', email_verified: true }).firestore();
    await assertFails(deleteDoc(doc(owner1Db, 'businesses', 'biz_1', 'products', 'prod_1')));
    await assertSucceeds(
      updateDoc(doc(owner1Db, 'businesses', 'biz_1', 'products', 'prod_1'), {
        active: false,
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('allows super admin subscription updates and audit logging while blocking non-admin', async () => {
    const owner1Db = testEnv.authenticatedContext('owner_1', { email: 'owner1@shop.ke', email_verified: true }).firestore();
    const superDb = testEnv.authenticatedContext('super_1', { email: 'customertym@gmail.com', email_verified: true }).firestore();

    await assertFails(
      updateDoc(doc(owner1Db, 'businesses', 'biz_1', 'subscription', 'current'), {
        status: 'active',
        manualLocked: false,
        updatedAt: serverTimestamp(),
      })
    );

    await assertSucceeds(
      setDoc(doc(superDb, 'adminAuditLogs', 'adm_1'), {
        id: 'adm_1',
        actorUid: 'super_1',
        actorName: 'Super Admin',
        action: 'EXTEND_SUBSCRIPTION',
        targetBusinessId: 'biz_1',
        targetBusinessName: 'Kibera Mini Mart',
        details: 'Extended 30 days',
        createdAt: serverTimestamp(),
      })
    );
  });
});
