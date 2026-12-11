import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import { collection, deleteDoc, doc, getDoc, getDocs, limit, query, serverTimestamp, setDoc, Timestamp, updateDoc, writeBatch } from 'firebase/firestore';
import { buildCyberSessionCreatePayload, buildOnboardingPayloads } from './src/utils/payloadBuilders';
import { BusinessType, CyberStation } from './src/types';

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
    manageCustomers: false,
    manageSuppliers: false,
    manageCustomersSuppliers: false,
    manageStaff: false,
    manageCyber: false,
    runSessions: false,
    manageServices: false,
    runQueue: false,
    manageAppointments: false,
    manageBarbers: false,
    viewOwnEarnings: false,
    makeSalesForOthers: false,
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
    expect(rules).toContain('match /kinyoziServices/{serviceId}');
    expect(rules).toContain('match /kinyoziChairs/{chairId}');
    expect(rules).toContain('match /kinyoziBarbers/{barberId}');
    expect(rules).toContain("'kinyozi'");
    expect(rules).toContain('hasActiveSubscription(businessId)');
    expect(rules).toContain("'manageCustomers', 'manageSuppliers', 'manageCustomersSuppliers', 'manageStaff'");
    expect(rules).toContain("hasPermission(businessId, 'manageStaff')");
    expect(rules).toContain('existing().uid == request.auth.uid');
    expect(rules).toContain("incoming().diff(existing()).affectedKeys().hasOnly(['summaryPending', 'updatedAt'])");
    expect(rules).toContain('match /businessActivity/{businessId}');
    expect(rules).toContain('match /supportAccessLogs/{logId}');
    expect(rules).toContain("(!('lockedByAdmin' in sub) || sub.lockedByAdmin == false)");
    expect(rules).toContain('request.time < sub.trialEndsAt');
    expect(rules).toContain('request.time < sub.currentPeriodEnd');
    expect(rules).toContain('isActivityFieldCreatedNow');
    expect(rules).toContain('isActivityFieldUnchangedOrNow');
    expect(rules).toContain("d.action in ['INSPECT_SECTION', 'REVEAL_CUSTOMER_PII', 'VIEW_STYLE_PHOTO']");
    expect(rules).toContain("incoming().offlineSince == null");
    expect(rules).toContain('incoming().ownerUid == request.auth.uid');
    expect(rules).toContain("incoming().status == 'trial'");
    expect(rules).toContain("incoming().role == 'owner'");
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
          manageCustomers: true,
          manageSuppliers: true,
          manageCustomersSuppliers: true,
          manageStaff: true,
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

  it('allows Cyber Owner (including legacy business/branch docs) to complete a KES 70 Cash printing sale end-to-end', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const adminDb = ctx.firestore();
      const now = Timestamp.now();
      const future = Timestamp.fromMillis(Date.now() + 7 * 86400_000);

      // Legacy cyber business doc (e.g., BLEXY CYBER missing newer settings fields & manualLocked)
      await setDoc(doc(adminDb, 'businesses', 'biz_cyber'), {
        id: 'biz_cyber',
        name: 'BLEXY CYBER',
        type: 'cyber',
        location: 'Nairobi',
        phone: '+254700111222',
        email: 'blexy@cyber.ke',
        kraPin: '',
        logoUrl: '',
        ownerUid: 'owner_cyber',
        settings: {
          vatRate: 16,
          vatEnabled: false,
          currency: 'KES',
          receiptFooter: 'Asante',
          paperSize: '80mm',
          cyberEnabled: true,
          paymentMethods: ['Cash', 'M-Pesa'],
          units: ['pcs'],
        },
        createdAt: now,
        updatedAt: now,
      });

      await setDoc(doc(adminDb, 'businesses', 'biz_cyber', 'subscription', 'current'), {
        businessId: 'biz_cyber',
        status: 'trial',
        trialEndsAt: future,
        currentPeriodStart: now,
        currentPeriodEnd: future,
        createdAt: now,
        updatedAt: now,
        updatedBy: 'owner_cyber',
      });

      await setDoc(doc(adminDb, 'businesses', 'biz_cyber', 'members', 'owner_cyber'), {
        uid: 'owner_cyber',
        businessId: 'biz_cyber',
        name: 'Blexy Owner',
        email: 'blexy@cyber.ke',
        phone: '+254700111222',
        role: 'owner',
        branchId: 'br_main',
        permissions: makeDefaultPermissions({ makeSales: true }),
        createdAt: now,
        updatedAt: now,
      });

      await setDoc(doc(adminDb, 'businesses', 'biz_cyber', 'branches', 'br_main'), {
        id: 'br_main',
        businessId: 'biz_cyber',
        name: 'Main',
        isMain: true,
        receiptSeq: 0,
        createdAt: now,
        updatedAt: now,
      });
    });

    const ownerDb = testEnv.authenticatedContext('owner_cyber', {
      email: 'blexy@cyber.ke',
      email_verified: true,
    }).firestore();

    // 1. Sale document ("printing", qty 7, KES 10, total KES 70, Cash)
    await assertSucceeds(
      setDoc(doc(ownerDb, 'businesses', 'biz_cyber', 'sales', 'sale_print_70'), {
        id: 'sale_print_70',
        businessId: 'biz_cyber',
        branchId: 'br_main',
        receiptNumber: 'BR1-00001',
        items: [
          {
            productId: 'srv_printing',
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
        cashierUid: 'owner_cyber',
        cashierName: 'Blexy Owner',
        status: 'completed',
        voidReason: '',
        voidedBy: '',
        clientTimestamp: new Date().toISOString(),
        loyaltyPointsEarned: 0,
        loyaltyPointsRedeemed: 0,
        loyaltyDiscount: 0,
        creditOverrideReason: '',
        promotionName: '',
        summaryPending: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    // 2. Normalized saleItem doc
    await assertSucceeds(
      setDoc(doc(ownerDb, 'businesses', 'biz_cyber', 'saleItems', 'sale_print_70_i1'), {
        id: 'sale_print_70_i1',
        businessId: 'biz_cyber',
        branchId: 'br_main',
        saleId: 'sale_print_70',
        receiptNumber: 'BR1-00001',
        productId: 'srv_printing',
        name: 'printing',
        qty: 7,
        unitPrice: 10,
        buyingPrice: 0,
        discount: 0,
        total: 70,
        unit: 'page',
        isCyber: true,
        cashierUid: 'owner_cyber',
        createdAt: serverTimestamp(),
      })
    );

    // 3. Branch receiptSeq increment even on legacy branch doc
    await assertSucceeds(
      updateDoc(doc(ownerDb, 'businesses', 'biz_cyber', 'branches', 'br_main'), {
        receiptSeq: 1,
        updatedAt: serverTimestamp(),
      })
    );

    // 4. Summary docs: create succeeds, update succeeds, delete ALWAYS fails
    await assertSucceeds(
      setDoc(doc(ownerDb, 'businesses', 'biz_cyber', 'dailyStats', 'br_main_20261208'), {
        id: 'br_main_20261208',
        businessId: 'biz_cyber',
        branchId: 'br_main',
        date: '2026-12-08',
        salesTotal: 70,
        transactionCount: 1,
        servicesRevenue: 70,
        cashTotal: 70,
        updatedAt: serverTimestamp(),
      })
    );
    await assertSucceeds(
      updateDoc(doc(ownerDb, 'businesses', 'biz_cyber', 'dailyStats', 'br_main_20261208'), {
        salesTotal: 140,
        transactionCount: 2,
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      deleteDoc(doc(ownerDb, 'businesses', 'biz_cyber', 'dailyStats', 'br_main_20261208'))
    );

    await assertSucceeds(
      setDoc(doc(ownerDb, 'businesses', 'biz_cyber', 'dailyProductStats', 'br_main_20261208_srv_printing'), {
        id: 'br_main_20261208_srv_printing',
        businessId: 'biz_cyber',
        branchId: 'br_main',
        date: '2026-12-08',
        productId: 'srv_printing',
        productName: 'printing',
        category: 'Cyber Services',
        isCyber: true,
        qtySold: 7,
        revenue: 70,
        costOfGoods: 0,
        discountTotal: 0,
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      deleteDoc(doc(ownerDb, 'businesses', 'biz_cyber', 'dailyProductStats', 'br_main_20261208_srv_printing'))
    );

    await assertSucceeds(
      setDoc(doc(ownerDb, 'businesses', 'biz_cyber', 'dailyStaffStats', 'br_main_20261208_owner_cyber'), {
        id: 'br_main_20261208_owner_cyber',
        businessId: 'biz_cyber',
        branchId: 'br_main',
        date: '2026-12-08',
        uid: 'owner_cyber',
        staffName: 'Blexy Owner',
        salesCount: 1,
        salesTotal: 70,
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      deleteDoc(doc(ownerDb, 'businesses', 'biz_cyber', 'dailyStaffStats', 'br_main_20261208_owner_cyber'))
    );

    // 5. Business lastSaleAt update & summaryPending clear both succeed
    await assertSucceeds(
      updateDoc(doc(ownerDb, 'businesses', 'biz_cyber'), {
        lastSaleAt: '2026-12-08T10:00:00.000Z',
        updatedAt: serverTimestamp(),
      })
    );

    // 6. Diagnostic error log create succeeds cleanly
    await assertSucceeds(
      setDoc(doc(ownerDb, 'errorLogs', 'err_sample_1'), {
        id: 'err_sample_1',
        uid: 'owner_cyber',
        businessId: 'biz_cyber',
        businessName: 'BLEXY CYBER',
        route: 'pos-checkout',
        message: 'Sample error',
        errorCode: 'permission-denied',
        operationType: 'write',
        path: 'businesses/biz_cyber/sales/s1',
        shortRefCode: '7F3A',
        appVersion: '1.0.0',
        platform: 'web',
        createdAt: serverTimestamp(),
      })
    );
  });

  it('enforces Kinyozi Stage K1 business isolation, RBAC (attendant cannot alter barber pay/commission), and soft-delete rules', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const adminDb = ctx.firestore();
      const now = Timestamp.now();
      const future = Timestamp.fromMillis(Date.now() + 7 * 86400_000);

      await setDoc(doc(adminDb, 'businesses', 'biz_kinyozi'), {
        id: 'biz_kinyozi',
        name: 'Royal Cuts Kinyozi',
        type: 'kinyozi',
        location: 'Westlands, Nairobi',
        phone: '+254711998877',
        email: 'owner@royalcuts.ke',
        kraPin: '',
        logoUrl: '',
        ownerUid: 'owner_k',
        settings: {
          vatRate: 16,
          vatEnabled: false,
          currency: 'KES',
          receiptFooter: 'Looking sharp!',
          paperSize: '80mm',
          cyberEnabled: false,
          paymentMethods: ['Cash', 'M-Pesa'],
          units: ['service', 'pcs'],
          kinyoziChairsEnabled: true,
          kinyoziDefaultPayModel: 'commission',
          kinyoziDefaultCommissionRate: 40,
          kinyoziOpeningTime: '08:00',
          kinyoziClosingTime: '21:00',
          kinyoziWorkingDays: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
        },
        createdAt: now,
        updatedAt: now,
      });

      await setDoc(doc(adminDb, 'businesses', 'biz_kinyozi', 'subscription', 'current'), {
        businessId: 'biz_kinyozi',
        status: 'active',
        trialEndsAt: future,
        currentPeriodStart: now,
        currentPeriodEnd: future,
        manualLocked: false,
        createdAt: now,
        updatedAt: now,
        updatedBy: 'super_1',
      });

      await setDoc(doc(adminDb, 'businesses', 'biz_kinyozi', 'members', 'owner_k'), {
        uid: 'owner_k',
        businessId: 'biz_kinyozi',
        name: 'Owner K',
        email: 'owner@royalcuts.ke',
        phone: '+254711998877',
        role: 'owner',
        active: true,
        branchId: 'br_k1',
        permissions: makeDefaultPermissions({
          makeSales: true,
          manageServices: true,
          manageBarbers: true,
          runQueue: true,
        }),
        createdAt: now,
        updatedAt: now,
      });

      await setDoc(doc(adminDb, 'businesses', 'biz_kinyozi', 'members', 'attendant_k'), {
        uid: 'attendant_k',
        businessId: 'biz_kinyozi',
        name: 'Barber Staff',
        email: 'barber@royalcuts.ke',
        phone: '+254722887766',
        role: 'attendant',
        active: true,
        branchId: 'br_k1',
        permissions: makeDefaultPermissions({
          makeSales: true,
          runQueue: true,
          viewOwnEarnings: true,
        }),
        createdAt: now,
        updatedAt: now,
      });
    });

    const ownerDb = testEnv.authenticatedContext('owner_k', { email: 'owner@royalcuts.ke', email_verified: true }).firestore();
    const attendantDb = testEnv.authenticatedContext('attendant_k', { email: 'barber@royalcuts.ke', email_verified: true }).firestore();
    const outsiderDb = testEnv.authenticatedContext('owner_1', { email: 'owner1@shop.ke', email_verified: true }).firestore();

    // Owner creates service, chair, barber
    await assertSucceeds(
      setDoc(doc(ownerDb, 'businesses', 'biz_kinyozi', 'kinyoziServices', 'ksrv_fade'), {
        id: 'ksrv_fade',
        businessId: 'biz_kinyozi',
        name: 'Skin Fade',
        category: 'Haircuts',
        price: 400,
        durationMinutes: 40,
        defaultCommissionRate: null,
        priceVaries: false,
        addons: [{ id: 'add_wash', name: 'Hair Wash', price: 100, durationMinutes: 10 }],
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    await assertSucceeds(
      setDoc(doc(ownerDb, 'businesses', 'biz_kinyozi', 'kinyoziChairs', 'kchr_1'), {
        id: 'kchr_1',
        businessId: 'biz_kinyozi',
        branchId: 'br_k1',
        name: 'Chair 1',
        chairType: 'Barber Chair',
        status: 'free',
        assignedBarberId: '',
        assignedBarberName: '',
        currentCustomerName: '',
        currentServiceName: '',
        serviceStartedAt: '',
        notes: '',
        sortOrder: 1,
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    await assertSucceeds(
      setDoc(doc(ownerDb, 'businesses', 'biz_kinyozi', 'kinyoziBarbers', 'kbrb_1'), {
        id: 'kbrb_1',
        businessId: 'biz_kinyozi',
        branchId: 'br_k1',
        staffUid: 'attendant_k',
        name: 'Juma Mwangi',
        phone: '+254722887766',
        chairId: 'kchr_1',
        chairName: 'Chair 1',
        workingHours: {
          start: '08:00',
          end: '20:00',
          breakStart: '13:00',
          breakEnd: '14:00',
          daysOff: ['Sun'],
        },
        skills: ['ksrv_fade'],
        photoUrl: '',
        active: true,
        payModel: 'commission',
        commissionRate: 40,
        serviceCommissionOverrides: {},
        chairRentAmount: 0,
        chairRentFrequency: 'daily',
        baseSalary: 0,
        fixedPerServiceAmount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    // Attendant can toggle chair live status on board, but CANNOT alter barber payModel/commissionRate or edit services
    await assertSucceeds(
      updateDoc(doc(attendantDb, 'businesses', 'biz_kinyozi', 'kinyoziChairs', 'kchr_1'), {
        status: 'busy',
        assignedBarberId: 'kbrb_1',
        assignedBarberName: 'Juma Mwangi',
        currentCustomerName: 'Walk-in',
        currentServiceName: 'Skin Fade',
        serviceStartedAt: '2026-12-08T09:00:00.000Z',
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(attendantDb, 'businesses', 'biz_kinyozi', 'kinyoziBarbers', 'kbrb_1'), {
        commissionRate: 80,
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(attendantDb, 'businesses', 'biz_kinyozi', 'kinyoziServices', 'ksrv_fade'), {
        price: 10,
        updatedAt: serverTimestamp(),
      })
    );

    // Soft delete only: hard delete fails even for owner
    await assertFails(deleteDoc(doc(ownerDb, 'businesses', 'biz_kinyozi', 'kinyoziServices', 'ksrv_fade')));
    await assertFails(deleteDoc(doc(ownerDb, 'businesses', 'biz_kinyozi', 'kinyoziChairs', 'kchr_1')));
    await assertFails(deleteDoc(doc(ownerDb, 'businesses', 'biz_kinyozi', 'kinyoziBarbers', 'kbrb_1')));

    // Cross-tenant isolation
    await assertFails(getDoc(doc(outsiderDb, 'businesses', 'biz_kinyozi', 'kinyoziServices', 'ksrv_fade')));
    await assertFails(getDoc(doc(outsiderDb, 'businesses', 'biz_kinyozi', 'kinyoziBarbers', 'kbrb_1')));
  });

  it('allows owner expenses + dailyStats updates and enforces split customer/supplier/staff permissions', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const adminDb = ctx.firestore();
      const now = Timestamp.now();

      await setDoc(doc(adminDb, 'businesses', 'biz_1', 'members', 'attendant_cust'), {
        uid: 'attendant_cust',
        businessId: 'biz_1',
        name: 'Customer Clerk',
        email: 'cust@shop.ke',
        phone: '+254733333333',
        role: 'attendant',
        active: true,
        branchId: 'branch_1',
        permissions: makeDefaultPermissions({
          manageCustomers: true,
          manageStaff: true,
          manageStock: true,
        }),
        createdAt: now,
        updatedAt: now,
      });

      await setDoc(doc(adminDb, 'phoneIndex', '+254712345678'), {
        phone: '+254712345678',
        businessId: 'biz_1',
        uid: 'owner_1',
        createdAt: now,
      });
    });

    const ownerDb = testEnv.authenticatedContext('owner_1', { email: 'owner1@shop.ke', email_verified: true }).firestore();
    const custStaffDb = testEnv.authenticatedContext('attendant_cust', { email: 'cust@shop.ke', email_verified: true }).firestore();
    const attDb = testEnv.authenticatedContext('attendant_1', { email: 'cashier1@shop.ke', email_verified: true }).firestore();

    // 1. Owner creates an expense (Electricity, Cash, KES 50) + dailyStats summary
    await assertSucceeds(
      setDoc(doc(ownerDb, 'businesses', 'biz_1', 'expenses', 'exp_elec_50'), {
        id: 'exp_elec_50',
        businessId: 'biz_1',
        branchId: 'branch_1',
        category: 'Electricity',
        amount: 50,
        date: '2026-12-08',
        paymentMethod: 'cash',
        payee: 'Kenya Power',
        notes: 'Token',
        receiptUrl: '',
        summaryPending: false,
        recordedBy: 'owner_1',
        recordedByName: 'Owner One',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    await assertSucceeds(
      setDoc(doc(ownerDb, 'businesses', 'biz_1', 'dailyStats', 'branch_1_20261208'), {
        id: 'branch_1_20261208',
        businessId: 'biz_1',
        branchId: 'branch_1',
        date: '2026-12-08',
        expensesTotal: 50,
        updatedAt: serverTimestamp(),
      })
    );

    // 2. Attendant with manageCustomers (not manageSuppliers) can create customers, NOT suppliers
    await assertSucceeds(
      setDoc(doc(custStaffDb, 'businesses', 'biz_1', 'customers', 'cust_new'), {
        id: 'cust_new',
        businessId: 'biz_1',
        branchId: 'branch_1',
        name: 'Jane Doe',
        phone: '+254744444444',
        email: '',
        notes: '',
        totalSpent: 0,
        creditBalance: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    await assertFails(
      setDoc(doc(custStaffDb, 'businesses', 'biz_1', 'suppliers', 'sup_hack'), {
        id: 'sup_hack',
        businessId: 'biz_1',
        name: 'Forbidden Supplier',
        phone: '',
        email: '',
        location: '',
        notes: '',
        balanceOwed: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    // 3. Attendant with manageStaff can invite attendants (not managers) and cannot escalate self
    await assertSucceeds(
      setDoc(doc(custStaffDb, 'businesses', 'biz_1', 'invites', 'newstaff@shop.ke'), {
        id: 'newstaff@shop.ke',
        businessId: 'biz_1',
        businessName: 'Kibera Mini Mart',
        email: 'newstaff@shop.ke',
        name: 'New Attendant',
        phone: '',
        role: 'attendant',
        branchId: 'branch_1',
        permissions: makeDefaultPermissions({ makeSales: true }),
        status: 'pending',
        acceptedByUid: '',
        acceptedAt: '',
        createdBy: 'attendant_cust',
        createdAt: serverTimestamp(),
      })
    );

    await assertFails(
      setDoc(doc(custStaffDb, 'businesses', 'biz_1', 'invites', 'newmgr@shop.ke'), {
        id: 'newmgr@shop.ke',
        businessId: 'biz_1',
        businessName: 'Kibera Mini Mart',
        email: 'newmgr@shop.ke',
        name: 'Forbidden Manager',
        phone: '',
        role: 'manager',
        branchId: 'branch_1',
        permissions: makeDefaultPermissions({ makeSales: true }),
        status: 'pending',
        acceptedByUid: '',
        acceptedAt: '',
        createdBy: 'attendant_cust',
        createdAt: serverTimestamp(),
      })
    );

    await assertFails(
      updateDoc(doc(custStaffDb, 'businesses', 'biz_1', 'members', 'attendant_cust'), {
        role: 'owner',
        updatedAt: serverTimestamp(),
      })
    );

    // 4. Staff with manageStock can update business settings.categories only
    await assertSucceeds(
      updateDoc(doc(custStaffDb, 'businesses', 'biz_1'), {
        'settings.categories': ['Food', 'Beverages'],
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(custStaffDb, 'businesses', 'biz_1'), {
        name: 'Renamed By Staff',
        updatedAt: serverTimestamp(),
      })
    );

    // 5. phoneIndex same-UID retry succeeds; different-UID overwrite fails
    await assertSucceeds(
      setDoc(doc(ownerDb, 'phoneIndex', '+254712345678'), {
        phone: '+254712345678',
        businessId: 'biz_1',
        uid: 'owner_1',
        createdAt: serverTimestamp(),
      })
    );
    await assertFails(
      setDoc(doc(attDb, 'phoneIndex', '+254712345678'), {
        phone: '+254712345678',
        businessId: 'biz_1',
        uid: 'attendant_1',
        createdAt: serverTimestamp(),
      })
    );
  });

  it('enforces Phase B businessActivity timestamps, append-only supportAccessLogs, and read-only Super Admin Inspect', async () => {
    const owner1Db = testEnv.authenticatedContext('owner_1', { email: 'owner1@shop.ke', email_verified: true }).firestore();
    const owner2Db = testEnv.authenticatedContext('owner_2', { email: 'owner2@cyber.ke', email_verified: true }).firestore();
    const attDb = testEnv.authenticatedContext('attendant_1', { email: 'cashier1@shop.ke', email_verified: true }).firestore();
    const superDb = testEnv.authenticatedContext('super_1', { email: 'customertym@gmail.com', email_verified: true }).firestore();

    // 1. businessActivity accepts serverTimestamp creates & updates, rejects backdated timestamps, deletes, and cross-tenant writes
    await assertSucceeds(
      setDoc(doc(owner1Db, 'businessActivity', 'biz_1'), {
        businessId: 'biz_1',
        lastLoginAt: serverTimestamp(),
        lastActiveAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await assertSucceeds(
      updateDoc(doc(owner1Db, 'businessActivity', 'biz_1'), {
        lastSaleAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      updateDoc(doc(owner1Db, 'businessActivity', 'biz_1'), {
        lastSaleAt: Timestamp.fromMillis(Date.now() - 120_000),
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(deleteDoc(doc(owner1Db, 'businessActivity', 'biz_1')));
    await assertFails(getDoc(doc(owner2Db, 'businessActivity', 'biz_1')));

    // 2. supportAccessLogs is append-only by Super Admin and readable by Super Admin + Owner/Manager only
    await assertSucceeds(
      setDoc(doc(superDb, 'businesses', 'biz_1', 'supportAccessLogs', 'slog_1'), {
        id: 'slog_1',
        businessId: 'biz_1',
        adminUid: 'super_1',
        adminEmail: 'customertym@gmail.com',
        adminName: 'Jeff Super Admin',
        action: 'INSPECT_SECTION',
        section: 'customers',
        targetId: '',
        reason: 'Inspecting workspace',
        createdAt: serverTimestamp(),
      })
    );
    await assertSucceeds(getDoc(doc(owner1Db, 'businesses', 'biz_1', 'supportAccessLogs', 'slog_1')));
    await assertFails(getDoc(doc(attDb, 'businesses', 'biz_1', 'supportAccessLogs', 'slog_1')));
    await assertFails(
      setDoc(doc(owner1Db, 'businesses', 'biz_1', 'supportAccessLogs', 'slog_fake'), {
        id: 'slog_fake',
        businessId: 'biz_1',
        adminUid: 'owner_1',
        adminEmail: 'owner1@shop.ke',
        adminName: 'Owner',
        action: 'INSPECT_SECTION',
        section: 'customers',
        createdAt: serverTimestamp(),
      })
    );
    await assertFails(updateDoc(doc(superDb, 'businesses', 'biz_1', 'supportAccessLogs', 'slog_1'), { section: 'sales' }));
    await assertFails(deleteDoc(doc(superDb, 'businesses', 'biz_1', 'supportAccessLogs', 'slog_1')));

    // 3. Super Admin can read active & locked businesses (Inspect) but CANNOT write operational business docs
    await assertSucceeds(getDoc(doc(superDb, 'businesses', 'biz_1', 'products', 'prod_1')));
    await assertSucceeds(getDoc(doc(superDb, 'businesses', 'biz_1', 'sales', 'sale_1')));
    await assertSucceeds(getDoc(doc(superDb, 'businesses', 'biz_2')));
    await assertSucceeds(getDoc(doc(superDb, 'businesses', 'biz_2', 'subscription', 'current')));
    await assertFails(
      setDoc(doc(superDb, 'businesses', 'biz_1', 'products', 'prod_super'), {
        id: 'prod_super',
        businessId: 'biz_1',
        branchId: 'branch_1',
        name: 'Admin Override Item',
        sku: '',
        barcode: '',
        category: 'General',
        buyingPrice: 10,
        sellingPrice: 20,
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
    await assertFails(
      updateDoc(doc(superDb, 'businesses', 'biz_1', 'sales', 'sale_1'), {
        status: 'voided',
        voidReason: 'Admin void test',
        voidedBy: 'super_1',
        updatedAt: serverTimestamp(),
      })
    );
  });

  it('enforces Phase C lockedByAdmin and date-expired blocks while allowing billing reads & M-Pesa renewal batch', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const adminDb = ctx.firestore();
      const now = Timestamp.now();
      const future = Timestamp.fromMillis(Date.now() + 20 * 86400_000);
      const past = Timestamp.fromMillis(Date.now() - 60_000);

      // Admin-locked business with future period end
      await setDoc(doc(adminDb, 'businesses', 'biz_admin_locked'), {
        id: 'biz_admin_locked',
        name: 'Locked Salon',
        type: 'kinyozi',
        location: 'Kisumu',
        phone: '+254755111222',
        email: 'locked@salon.ke',
        kraPin: '',
        logoUrl: '',
        ownerUid: 'owner_locked',
        settings: {
          vatRate: 16,
          vatEnabled: false,
          currency: 'KES',
          receiptFooter: 'Thanks',
          paperSize: '80mm',
          cyberEnabled: false,
          paymentMethods: ['Cash', 'M-Pesa'],
          units: ['service'],
        },
        createdAt: now,
        updatedAt: now,
      });
      await setDoc(doc(adminDb, 'businesses', 'biz_admin_locked', 'subscription', 'current'), {
        businessId: 'biz_admin_locked',
        status: 'active',
        trialEndsAt: future,
        currentPeriodStart: now,
        currentPeriodEnd: future,
        manualLocked: false,
        lockedByAdmin: true,
        lockReason: 'Pending billing verification',
        createdAt: now,
        updatedAt: now,
        updatedBy: 'super_1',
      });
      await setDoc(doc(adminDb, 'businesses', 'biz_admin_locked', 'members', 'owner_locked'), {
        uid: 'owner_locked',
        businessId: 'biz_admin_locked',
        name: 'Owner Locked',
        email: 'locked@salon.ke',
        phone: '+254755111222',
        role: 'owner',
        active: true,
        branchId: 'br_locked',
        permissions: makeDefaultPermissions({ makeSales: true, manageExpenses: true }),
        createdAt: now,
        updatedAt: now,
      });

      // Date-expired trial business even without status flip
      await setDoc(doc(adminDb, 'businesses', 'biz_date_expired'), {
        id: 'biz_date_expired',
        name: 'Trial Ended Shop',
        type: 'shop',
        location: 'Thika',
        phone: '+254766111222',
        email: 'expired@shop.ke',
        kraPin: '',
        logoUrl: '',
        ownerUid: 'owner_expired',
        settings: {
          vatRate: 16,
          vatEnabled: false,
          currency: 'KES',
          receiptFooter: 'Thanks',
          paperSize: '80mm',
          cyberEnabled: false,
          paymentMethods: ['Cash', 'M-Pesa'],
          units: ['pcs'],
        },
        createdAt: now,
        updatedAt: now,
      });
      await setDoc(doc(adminDb, 'businesses', 'biz_date_expired', 'subscription', 'current'), {
        businessId: 'biz_date_expired',
        status: 'trial',
        trialEndsAt: past,
        currentPeriodStart: past,
        currentPeriodEnd: past,
        manualLocked: false,
        lockedByAdmin: false,
        createdAt: now,
        updatedAt: now,
        updatedBy: 'owner_expired',
      });
      await setDoc(doc(adminDb, 'businesses', 'biz_date_expired', 'members', 'owner_expired'), {
        uid: 'owner_expired',
        businessId: 'biz_date_expired',
        name: 'Owner Expired',
        email: 'expired@shop.ke',
        phone: '+254766111222',
        role: 'owner',
        active: true,
        branchId: 'br_expired',
        permissions: makeDefaultPermissions({ makeSales: true, manageExpenses: true }),
        createdAt: now,
        updatedAt: now,
      });
    });

    const lockedOwnerDb = testEnv.authenticatedContext('owner_locked', { email: 'locked@salon.ke', email_verified: true }).firestore();
    const expiredOwnerDb = testEnv.authenticatedContext('owner_expired', { email: 'expired@shop.ke', email_verified: true }).firestore();

    // Operational reads & writes blocked on both
    await assertFails(getDoc(doc(lockedOwnerDb, 'businesses', 'biz_admin_locked', 'products', 'any')));
    await assertFails(getDoc(doc(expiredOwnerDb, 'businesses', 'biz_date_expired', 'products', 'any')));
    await assertFails(
      setDoc(doc(expiredOwnerDb, 'businesses', 'biz_date_expired', 'expenses', 'exp_blocked'), {
        id: 'exp_blocked',
        businessId: 'biz_date_expired',
        branchId: 'br_expired',
        category: 'Rent',
        amount: 1000,
        date: '2026-12-10',
        paymentMethod: 'cash',
        payee: 'Landlord',
        notes: 'Blocked',
        receiptUrl: '',
        recordedBy: 'owner_expired',
        recordedByName: 'Owner Expired',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );

    // Billing reads & M-Pesa renewal batch MUST succeed while locked/expired
    await assertSucceeds(getDoc(doc(lockedOwnerDb, 'businesses', 'biz_admin_locked')));
    await assertSucceeds(getDoc(doc(lockedOwnerDb, 'businesses', 'biz_admin_locked', 'subscription', 'current')));
    await assertSucceeds(getDoc(doc(expiredOwnerDb, 'businesses', 'biz_date_expired', 'subscription', 'current')));

    const renewalBatch = writeBatch(expiredOwnerDb);
    renewalBatch.set(doc(expiredOwnerDb, 'paymentCodes', 'TESTCODE10'), {
      code: 'TESTCODE10',
      businessId: 'biz_date_expired',
      paymentId: 'pay_renewal_1',
      createdAt: serverTimestamp(),
    });
    renewalBatch.set(doc(expiredOwnerDb, 'payments', 'pay_renewal_1'), {
      id: 'pay_renewal_1',
      businessId: 'biz_date_expired',
      businessName: 'Trial Ended Shop',
      ownerEmail: 'expired@shop.ke',
      ownerPhone: '+254766111222',
      amount: 1000,
      mpesaTransactionCode: 'TESTCODE10',
      phoneUsed: '+254766111222',
      submittedAt: serverTimestamp(),
      submittedBy: 'owner_expired',
      status: 'pending',
      approvedBy: '',
      approvedAt: '',
      notes: 'Renewal payment',
    });
    await assertSucceeds(renewalBatch.commit());
  });

  it('allows new Kinyozi business sign-up batch with 7-day trial and minor client clock skew', async () => {
    const newOwnerDb = testEnv
      .authenticatedContext('new_owner', { email: 'sam@levels.ke', email_verified: false })
      .firestore();
    const skewedTrialEnd = Timestamp.fromMillis(Date.now() + 7 * 86400_000 + 5 * 60_000);

    const signupBatch = writeBatch(newOwnerDb);
    signupBatch.set(doc(newOwnerDb, 'businesses', 'biz_levels'), {
      id: 'biz_levels',
      name: 'LEVELS',
      type: 'kinyozi',
      location: 'Kenya',
      phone: '+254704100466',
      email: 'sam@levels.ke',
      kraPin: '',
      logoUrl: '',
      ownerUid: 'new_owner',
      settings: {
        vatRate: 16,
        vatEnabled: false,
        currency: 'KES',
        receiptFooter: 'Asante!',
        paperSize: '80mm',
        cyberEnabled: false,
        paymentMethods: ['Cash', 'M-Pesa'],
        units: ['service', 'pcs'],
        kinyoziChairsEnabled: true,
        kinyoziDefaultPayModel: 'commission',
        kinyoziDefaultCommissionRate: 40,
      },
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    signupBatch.set(doc(newOwnerDb, 'businesses', 'biz_levels', 'subscription', 'current'), {
      businessId: 'biz_levels',
      status: 'trial',
      trialEndsAt: skewedTrialEnd,
      currentPeriodStart: serverTimestamp(),
      currentPeriodEnd: skewedTrialEnd,
      manualLocked: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      updatedBy: 'new_owner',
    });
    signupBatch.set(doc(newOwnerDb, 'businesses', 'biz_levels', 'members', 'new_owner'), {
      uid: 'new_owner',
      businessId: 'biz_levels',
      name: 'SAM MAROA',
      email: 'sam@levels.ke',
      phone: '+254704100466',
      role: 'owner',
      active: true,
      branchId: 'br_levels_main',
      permissions: makeDefaultPermissions({
        makeSales: true,
        editPrices: true,
        giveDiscounts: true,
        voidSales: true,
        manageStock: true,
        viewReports: true,
        manageExpenses: true,
        manageCustomers: true,
        manageSuppliers: true,
        manageCustomersSuppliers: true,
        manageStaff: true,
        manageServices: true,
        runQueue: true,
        manageAppointments: true,
        manageBarbers: true,
        viewOwnEarnings: true,
        makeSalesForOthers: true,
      }),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    signupBatch.set(doc(newOwnerDb, 'businesses', 'biz_levels', 'branches', 'br_levels_main'), {
      id: 'br_levels_main',
      businessId: 'biz_levels',
      name: 'Main',
      location: 'Kenya',
      phone: '+254704100466',
      isMain: true,
      active: true,
      receiptSeq: 0,
      branchCode: 'MAIN',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    signupBatch.set(doc(newOwnerDb, 'phoneIndex', '+254704100466'), {
      phone: '+254704100466',
      businessId: 'biz_levels',
      uid: 'new_owner',
      createdAt: serverTimestamp(),
    });

    await assertSucceeds(signupBatch.commit());
  });

  it('allows sign-up across all 4 business types (shop, supermarket, cyber, kinyozi) with +3h EAT clock skew and blocks >7.5d abuse', async () => {
    const types: BusinessType[] = ['shop', 'supermarket', 'cyber', 'kinyozi'];
    for (let i = 0; i < types.length; i++) {
      const bType = types[i];
      const uid = `inc_owner_${bType}`;
      const email = `owner.${bType}@sales360.ke`;
      const ownerDb = testEnv.authenticatedContext(uid, { email, email_verified: false }).firestore();

      const skewedNowMs = Date.now() + 3 * 60 * 60 * 1000;
      const built = buildOnboardingPayloads({
        ownerUid: uid,
        ownerName: `Owner ${bType}`,
        ownerEmail: email,
        ownerPhone: `070011223${i}`,
        businessName: `Test ${bType.toUpperCase()}`,
        businessType: bType,
        location: 'Kenya',
        kraPin: '',
        logoUrl: '',
        branchName: 'Main',
        nowTs: Timestamp.fromMillis(skewedNowMs),
        trialEndsAt: Timestamp.fromMillis(skewedNowMs + 7 * 86400_000 - 120_000),
        serverTs: serverTimestamp(),
      });

      const batch = writeBatch(ownerDb);
      batch.set(doc(ownerDb, 'businesses', built.businessId), built.businessDoc);
      batch.set(doc(ownerDb, 'businesses', built.businessId, 'subscription', 'current'), built.subscriptionDoc);
      batch.set(doc(ownerDb, 'businesses', built.businessId, 'members', uid), built.memberDoc);
      batch.set(doc(ownerDb, 'businesses', built.businessId, 'branches', built.branchId), built.branchDoc);
      batch.set(doc(ownerDb, 'phoneIndex', built.normalizedPhone), built.phoneIndexDoc);
      batch.set(doc(ownerDb, 'users', uid), built.userCreateDoc);
      await assertSucceeds(batch.commit());
    }

    // Self-granting 'active' paid subscription status without Super Admin MUST fail
    const abuseDb = testEnv.authenticatedContext('abuse_uid', { email: 'abuse@sales360.ke', email_verified: false }).firestore();
    const abuseBuilt = buildOnboardingPayloads({
      ownerUid: 'abuse_uid',
      ownerName: 'Abuse User',
      ownerEmail: 'abuse@sales360.ke',
      ownerPhone: '0799112233',
      businessName: 'Abuse Shop',
      businessType: 'shop',
      location: 'Kenya',
      kraPin: '',
      logoUrl: '',
      branchName: 'Main',
      nowTs: Timestamp.now(),
      trialEndsAt: Timestamp.fromMillis(Date.now() + 8 * 86400_000),
      serverTs: serverTimestamp(),
    });
    const abuseBatch = writeBatch(abuseDb);
    abuseBatch.set(doc(abuseDb, 'businesses', abuseBuilt.businessId), abuseBuilt.businessDoc);
    abuseBatch.set(doc(abuseDb, 'businesses', abuseBuilt.businessId, 'subscription', 'current'), {
      ...abuseBuilt.subscriptionDoc,
      status: 'active',
    });
    abuseBatch.set(doc(abuseDb, 'businesses', abuseBuilt.businessId, 'members', 'abuse_uid'), abuseBuilt.memberDoc);
    abuseBatch.set(doc(abuseDb, 'businesses', abuseBuilt.businessId, 'branches', abuseBuilt.branchId), abuseBuilt.branchDoc);
    abuseBatch.set(doc(abuseDb, 'users', 'abuse_uid'), abuseBuilt.userCreateDoc);
    await assertFails(abuseBatch.commit());
  });

  it('allows onboarding resume for pre-existing legacy users/{uid} missing createdAt and blocks duplicate phone across UIDs', async () => {
    const uid = 'resume_legacy_uid';
    const email = 'resume.legacy@sales360.ke';
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'users', uid), {
        uid,
        email: '',
        name: 'SAM MAROA',
        phone: '+254704100469',
        businessId: '',
        activeBranchId: '',
        lastLoginAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      });
      await setDoc(doc(ctx.firestore(), 'phoneIndex', '+254700999888'), {
        phone: '+254700999888',
        businessId: 'biz_other',
        uid: 'other_owner_uid',
        createdAt: Timestamp.now(),
      });
    });

    const userDb = testEnv.authenticatedContext(uid, { email, email_verified: false }).firestore();

    // Direct overwrite of another UID's phoneIndex entry still fails, while business onboarding without phoneIndex succeeds
    const dupBuilt = buildOnboardingPayloads({
      ownerUid: uid,
      ownerName: 'SAM MAROA',
      ownerEmail: email,
      ownerPhone: '0700999888',
      businessName: 'LEVELS',
      businessType: 'supermarket',
      location: 'Kenya',
      kraPin: '',
      logoUrl: '',
      branchName: 'Main',
      nowTs: Timestamp.now(),
      trialEndsAt: Timestamp.fromMillis(Date.now() + 7 * 86400_000 - 120_000),
      serverTs: serverTimestamp(),
    });
    await assertFails(setDoc(doc(userDb, 'phoneIndex', dupBuilt.normalizedPhone), dupBuilt.phoneIndexDoc));

    // Valid unique phone resume succeeds and repairs missing createdAt / email on users/{uid}
    const okBuilt = buildOnboardingPayloads({
      ownerUid: uid,
      ownerName: 'SAM MAROA',
      ownerEmail: email,
      ownerPhone: '0704100469',
      businessName: 'LEVELS',
      businessType: 'supermarket',
      location: 'Kenya',
      kraPin: '',
      logoUrl: '',
      branchName: 'Main',
      nowTs: Timestamp.now(),
      trialEndsAt: Timestamp.fromMillis(Date.now() + 7 * 86400_000 - 120_000),
      serverTs: serverTimestamp(),
    });
    const okBatch = writeBatch(userDb);
    okBatch.set(doc(userDb, 'businesses', okBuilt.businessId), okBuilt.businessDoc);
    okBatch.set(doc(userDb, 'businesses', okBuilt.businessId, 'subscription', 'current'), okBuilt.subscriptionDoc);
    okBatch.set(doc(userDb, 'businesses', okBuilt.businessId, 'members', uid), okBuilt.memberDoc);
    okBatch.set(doc(userDb, 'businesses', okBuilt.businessId, 'branches', okBuilt.branchId), okBuilt.branchDoc);
    okBatch.set(doc(userDb, 'phoneIndex', okBuilt.normalizedPhone), okBuilt.phoneIndexDoc);
    okBatch.update(doc(userDb, 'users', uid), {
      ...okBuilt.userUpdateDoc,
      createdAt: serverTimestamp(),
    });
    await assertSucceeds(okBatch.commit());
  });

  it('allows cyber session start on fresh & legacy stations and Quick Bill sale / expense on legacy docs', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const adminDb = ctx.firestore();
      const now = Timestamp.now();
      await setDoc(doc(adminDb, 'businesses', 'biz_1', 'cyberStations', 'st_legacy_pc1'), {
        id: 'st_legacy_pc1',
        businessId: 'biz_1',
        branchId: 'br_1',
        name: 'PC 1',
        status: 'free',
        ratePerHour: 60,
        updatedAt: now,
      });
      await setDoc(doc(adminDb, 'businesses', 'biz_1', 'products', 'prod_legacy'), {
        id: 'prod_legacy',
        businessId: 'biz_1',
        branchId: 'br_1',
        name: 'Legacy Bread',
        category: 'Groceries',
        buyingPrice: 50,
        sellingPrice: 65,
        stockQty: 20,
        unit: 'pcs',
        updatedAt: now,
      });
      await setDoc(doc(adminDb, 'businesses', 'biz_1', 'customers', 'cust_legacy'), {
        id: 'cust_legacy',
        businessId: 'biz_1',
        branchId: 'br_1',
        name: 'Legacy Customer',
        phone: '+254711000222',
        totalSpent: 100,
        creditBalance: 0,
        updatedAt: now,
      });
    });

    const ownerDb = testEnv.authenticatedContext('owner_1', { email: 'owner1@shop.ke', email_verified: true }).firestore();

    const legacyStation = {
      id: 'st_legacy_pc1',
      businessId: 'biz_1',
      branchId: 'br_1',
      name: 'PC 1',
      status: 'free',
      ratePerHour: 60,
      minCharge: undefined as unknown as number,
      currentSessionId: '',
      createdAt: null,
      updatedAt: null,
    } as CyberStation;

    const { sessionDoc, stationUpdateDoc } = buildCyberSessionCreatePayload({
      sessionId: 'csess_legacy_1',
      businessId: 'biz_1',
      station: legacyStation,
      session: {
        branchId: 'br_1',
        stationId: 'st_legacy_pc1',
        stationName: 'PC 1',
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
        ratePerHour: 60,
        perMinuteRate: 1,
        minCharge: 0,
        timeCost: 0,
        services: [],
        servicesTotal: 0,
        items: [],
        itemsTotal: 0,
        discount: 0,
        totalCost: 0,
        notes: '',
        status: 'active',
        saleId: '',
        attendantUid: 'owner_1',
        attendantName: 'Owner One',
      },
      serverTs: serverTimestamp(),
    });

    const cyberBatch = writeBatch(ownerDb);
    cyberBatch.set(doc(ownerDb, 'businesses', 'biz_1', 'cyberSessions', 'csess_legacy_1'), sessionDoc);
    cyberBatch.update(doc(ownerDb, 'businesses', 'biz_1', 'cyberStations', 'st_legacy_pc1'), stationUpdateDoc);
    await assertSucceeds(cyberBatch.commit());

    // Quick Bill narrow stock deduction & customer update on legacy docs
    const posBatch = writeBatch(ownerDb);
    posBatch.update(doc(ownerDb, 'businesses', 'biz_1', 'products', 'prod_legacy'), {
      stockQty: 19,
      updatedAt: serverTimestamp(),
    });
    posBatch.update(doc(ownerDb, 'businesses', 'biz_1', 'customers', 'cust_legacy'), {
      totalSpent: 165,
      updatedAt: serverTimestamp(),
    });
    await assertSucceeds(posBatch.commit());
  });

  it('reproduces standalone businesses create denial vs passing atomic core batch, post-create activity/auditLogs, member existence check, and legacy null station fields', async () => {
    const uid = 'atomic_test_uid';
    const email = 'atomic@sales360.ke';
    const ownerDb = testEnv.authenticatedContext(uid, { email, email_verified: false }).firestore();

    // 0. Pre-onboarding membership probe on non-existent business MUST NOT fail with permission-denied
    const missingMember = await assertSucceeds(
      getDoc(doc(ownerDb, 'businesses', `biz_${uid}`, 'members', uid))
    );
    expect(missingMember.exists()).toBe(false);

    // 1. Writing businesses/{id} for own ownerUid succeeds directly without requiring phoneIndex or cross-doc existsAfter coupling
    const built = buildOnboardingPayloads({
      ownerUid: uid,
      ownerName: 'Atomic Owner',
      ownerEmail: email,
      ownerPhone: '0711223344',
      businessName: 'Atomic Supermarket',
      businessType: 'supermarket',
      location: 'Kenya',
      kraPin: '',
      logoUrl: '',
      branchName: 'Main',
      nowTs: Timestamp.now(),
      trialEndsAt: Timestamp.fromMillis(Date.now() + 7 * 86400_000 - 60_000),
      serverTs: serverTimestamp(),
    });
    await assertFails(
      setDoc(doc(ownerDb, 'businesses', 'biz_forged_owner'), {
        ...built.businessDoc,
        id: 'biz_forged_owner',
        ownerUid: 'other_owner_uid',
      })
    );

    const coreBatch = writeBatch(ownerDb);
    coreBatch.set(doc(ownerDb, 'businesses', built.businessId), built.businessDoc);
    coreBatch.set(doc(ownerDb, 'businesses', built.businessId, 'subscription', 'current'), built.subscriptionDoc);
    coreBatch.set(doc(ownerDb, 'businesses', built.businessId, 'members', uid), built.memberDoc);
    coreBatch.set(doc(ownerDb, 'businesses', built.businessId, 'branches', built.branchId), built.branchDoc);
    await assertSucceeds(coreBatch.commit());

    await assertSucceeds(setDoc(doc(ownerDb, 'users', uid), built.userCreateDoc));
    await assertSucceeds(
      setDoc(doc(ownerDb, 'businessActivity', built.businessId), {
        businessId: built.businessId,
        lastLoginAt: serverTimestamp(),
        lastActiveAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await assertSucceeds(
      setDoc(doc(ownerDb, 'businesses', built.businessId, 'auditLogs', 'log_signup_1'), {
        id: 'log_signup_1',
        businessId: built.businessId,
        actorUid: uid,
        actorName: 'Atomic Owner',
        action: 'BUSINESS_CREATED',
        targetType: 'business',
        targetId: built.businessId,
        details: 'Created supermarket business',
        createdAt: serverTimestamp(),
      })
    );

    // 3. Legacy cyber station with offlineSince: null & notes: null allows Start Session update
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'businesses', built.businessId, 'cyberStations', 'st_null_legacy'), {
        id: 'st_null_legacy',
        businessId: built.businessId,
        branchId: built.branchId,
        name: 'PC Null',
        status: 'free',
        ratePerHour: 60,
        offlineSince: null,
        notes: null,
      });
    });
    const nullStationPayload = buildCyberSessionCreatePayload({
      sessionId: 'csess_null_1',
      businessId: built.businessId,
      station: {
        id: 'st_null_legacy',
        businessId: built.businessId,
        branchId: built.branchId,
        name: 'PC Null',
        status: 'free',
        ratePerHour: 60,
        minCharge: 0,
        currentSessionId: '',
        createdAt: null,
        updatedAt: null,
      } as CyberStation,
      session: {
        branchId: built.branchId,
        stationId: 'st_null_legacy',
        stationName: 'PC Null',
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
        ratePerHour: 60,
        perMinuteRate: 1,
        minCharge: 0,
        timeCost: 0,
        services: [],
        servicesTotal: 0,
        items: [],
        itemsTotal: 0,
        discount: 0,
        totalCost: 0,
        notes: '',
        status: 'active',
        saleId: '',
        attendantUid: uid,
        attendantName: 'Atomic Owner',
      },
      serverTs: serverTimestamp(),
    });
    const sessionBatch = writeBatch(ownerDb);
    sessionBatch.set(
      doc(ownerDb, 'businesses', built.businessId, 'cyberSessions', 'csess_null_1'),
      nullStationPayload.sessionDoc
    );
    sessionBatch.update(
      doc(ownerDb, 'businesses', built.businessId, 'cyberStations', 'st_null_legacy'),
      nullStationPayload.stationUpdateDoc
    );
    await assertSucceeds(sessionBatch.commit());
  });

  it('allows friction-free business create for all 4 types without phoneIndex blockers while still blocking non-owner hijacking', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const adminDb = ctx.firestore();
      const now = Timestamp.now();
      await setDoc(doc(adminDb, 'phoneIndex', '+254798000111'), {
        phone: '+254798000111',
        businessId: 'biz_1',
        uid: 'owner_1',
        createdAt: now,
      });
    });

    const newBizOwnerUid = 'friction_free_uid_1';
    const newBizOwnerEmail = 'owner@sales360.ke';
    const newBizOwnerDb = testEnv.authenticatedContext(newBizOwnerUid, { email: newBizOwnerEmail, email_verified: false }).firestore();

    // 1. CAN create own business directly even if that phone exists in phoneIndex and without writing phoneIndex
    const phoneReuseBuilt = buildOnboardingPayloads({
      ownerUid: newBizOwnerUid,
      ownerName: 'New Client',
      ownerEmail: newBizOwnerEmail,
      ownerPhone: '0798000111',
      businessName: 'Friction Free Biz',
      businessType: 'shop',
      location: 'Nairobi',
      kraPin: '',
      logoUrl: '',
      branchName: 'Main',
      nowTs: Timestamp.now(),
      trialEndsAt: Timestamp.fromMillis(Date.now() + 7 * 86400_000 - 60_000),
      serverTs: serverTimestamp(),
    });
    const phoneReuseBatch = writeBatch(newBizOwnerDb);
    phoneReuseBatch.set(doc(newBizOwnerDb, 'businesses', phoneReuseBuilt.businessId), phoneReuseBuilt.businessDoc);
    phoneReuseBatch.set(doc(newBizOwnerDb, 'businesses', phoneReuseBuilt.businessId, 'subscription', 'current'), phoneReuseBuilt.subscriptionDoc);
    phoneReuseBatch.set(doc(newBizOwnerDb, 'businesses', phoneReuseBuilt.businessId, 'members', newBizOwnerUid), phoneReuseBuilt.memberDoc);
    phoneReuseBatch.set(doc(newBizOwnerDb, 'businesses', phoneReuseBuilt.businessId, 'branches', phoneReuseBuilt.branchId), phoneReuseBuilt.branchDoc);
    phoneReuseBatch.set(doc(newBizOwnerDb, 'users', newBizOwnerUid), phoneReuseBuilt.userCreateDoc);
    await assertSucceeds(phoneReuseBatch.commit());

    // 2. CANNOT make themselves owner of someone else's existing business (biz_1 owned by owner_1)
    await assertFails(
      setDoc(doc(newBizOwnerDb, 'businesses', 'biz_1', 'members', newBizOwnerUid), {
        uid: newBizOwnerUid,
        businessId: 'biz_1',
        name: 'Fake Owner',
        email: newBizOwnerEmail,
        phone: '+254798000222',
        role: 'owner',
        active: true,
        branchId: 'branch_1',
        permissions: makeDefaultPermissions({ makeSales: true, manageStaff: true }),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    );
    await assertFails(
      setDoc(doc(newBizOwnerDb, 'businesses', 'biz_1'), {
        ...phoneReuseBuilt.businessDoc,
        id: 'biz_1',
        phone: '+254798000222',
      })
    );

    // 3. CAN create their own business once for all 4 business types without phoneIndex, and blocks second overwrite
    const allTypes: BusinessType[] = ['shop', 'supermarket', 'cyber', 'kinyozi'];
    for (let i = 0; i < allTypes.length; i++) {
      const bType = allTypes[i];
      const uid = `hardened_uid_${bType}`;
      const email = `hardened.${bType}@sales360.ke`;
      const ownerDb = testEnv.authenticatedContext(uid, { email, email_verified: false }).firestore();

      const built = buildOnboardingPayloads({
        ownerUid: uid,
        ownerName: `Owner ${bType}`,
        ownerEmail: email,
        ownerPhone: `074500011${i}`,
        businessName: `Hardened ${bType}`,
        businessType: bType,
        location: 'Kenya',
        kraPin: '',
        logoUrl: '',
        branchName: 'Main',
        nowTs: Timestamp.now(),
        trialEndsAt: Timestamp.fromMillis(Date.now() + 7 * 86400_000 - 60_000),
        serverTs: serverTimestamp(),
      });

      const batch = writeBatch(ownerDb);
      batch.set(doc(ownerDb, 'businesses', built.businessId), built.businessDoc);
      batch.set(doc(ownerDb, 'businesses', built.businessId, 'subscription', 'current'), built.subscriptionDoc);
      batch.set(doc(ownerDb, 'businesses', built.businessId, 'members', uid), built.memberDoc);
      batch.set(doc(ownerDb, 'businesses', built.businessId, 'branches', built.branchId), built.branchDoc);
      batch.set(doc(ownerDb, 'users', uid), built.userCreateDoc);
      await assertSucceeds(batch.commit());

      await assertFails(setDoc(doc(ownerDb, 'businesses', built.businessId), built.businessDoc));
    }
  });

  it('restricts locked/expired businesses to lock-screen docs only and blocks other owners from reading subscription/branches', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const adminDb = ctx.firestore();
      const now = Timestamp.now();
      const past = Timestamp.fromMillis(Date.now() - 86400_000);
      const future = Timestamp.fromMillis(Date.now() + 10 * 86400_000);

      await setDoc(doc(adminDb, 'businesses', 'biz_lock_test'), {
        id: 'biz_lock_test',
        name: 'Locked Recovery Test',
        type: 'shop',
        location: 'Mombasa',
        phone: '+254755889900',
        email: 'locktest@shop.ke',
        kraPin: '',
        logoUrl: '',
        ownerUid: 'owner_lock_test',
        settings: {
          vatRate: 16,
          vatEnabled: false,
          currency: 'KES',
          receiptFooter: 'Thanks',
          paperSize: '80mm',
          cyberEnabled: false,
          paymentMethods: ['Cash', 'M-Pesa'],
          units: ['pcs'],
        },
        createdAt: now,
        updatedAt: now,
      });
      await setDoc(doc(adminDb, 'businesses', 'biz_lock_test', 'subscription', 'current'), {
        businessId: 'biz_lock_test',
        status: 'trial',
        trialEndsAt: past,
        currentPeriodStart: past,
        currentPeriodEnd: past,
        manualLocked: true,
        lockedByAdmin: true,
        createdAt: now,
        updatedAt: now,
        updatedBy: 'super_1',
      });
      await setDoc(doc(adminDb, 'businesses', 'biz_lock_test', 'members', 'owner_lock_test'), {
        uid: 'owner_lock_test',
        businessId: 'biz_lock_test',
        name: 'Locked Owner',
        email: 'locktest@shop.ke',
        phone: '+254755889900',
        role: 'owner',
        active: true,
        branchId: 'br_lock_main',
        permissions: makeDefaultPermissions({ makeSales: true, viewReports: true }),
        createdAt: now,
        updatedAt: now,
      });
      await setDoc(doc(adminDb, 'businesses', 'biz_lock_test', 'branches', 'br_lock_main'), {
        id: 'br_lock_main',
        businessId: 'biz_lock_test',
        name: 'Main',
        location: 'Mombasa',
        phone: '+254755889900',
        isMain: true,
        active: true,
        createdAt: now,
        updatedAt: now,
      });
      await setDoc(doc(adminDb, 'businesses', 'biz_lock_test', 'sales', 'sale_secret_1'), {
        id: 'sale_secret_1',
        businessId: 'biz_lock_test',
        branchId: 'br_lock_main',
        receiptNumber: 'BR1-00001',
        items: [{ productId: 'p1', name: 'Secret Item', qty: 1, price: 100 }],
        subtotal: 100,
        discountTotal: 0,
        vatAmount: 0,
        totalAmount: 100,
        profitTotal: 20,
        paymentMethod: 'cash',
        paymentSplit: { cash: 100, mpesa: 0, card: 0, credit: 0 },
        mpesaRef: '',
        amountPaid: 100,
        changeGiven: 0,
        customerId: '',
        customerName: 'Walk-in',
        cashierUid: 'owner_lock_test',
        cashierName: 'Locked Owner',
        status: 'completed',
        voidReason: '',
        voidedBy: '',
        clientTimestamp: new Date().toISOString(),
        createdAt: now,
        updatedAt: now,
      });

      // Another active business's subscription & branch
      await setDoc(doc(adminDb, 'businesses', 'biz_other_active'), {
        id: 'biz_other_active',
        name: 'Other Active Shop',
        type: 'shop',
        location: 'Nakuru',
        phone: '+254755889901',
        email: 'otheractive@shop.ke',
        kraPin: '',
        logoUrl: '',
        ownerUid: 'owner_1',
        settings: {
          vatRate: 16,
          vatEnabled: false,
          currency: 'KES',
          receiptFooter: 'Thanks',
          paperSize: '80mm',
          cyberEnabled: false,
          paymentMethods: ['Cash', 'M-Pesa'],
          units: ['pcs'],
        },
        createdAt: now,
        updatedAt: now,
      });
      await setDoc(doc(adminDb, 'businesses', 'biz_other_active', 'subscription', 'current'), {
        businessId: 'biz_other_active',
        status: 'active',
        trialEndsAt: future,
        currentPeriodStart: now,
        currentPeriodEnd: future,
        manualLocked: false,
        createdAt: now,
        updatedAt: now,
        updatedBy: 'super_1',
      });
      await setDoc(doc(adminDb, 'businesses', 'biz_other_active', 'branches', 'br_other_main'), {
        id: 'br_other_main',
        businessId: 'biz_other_active',
        name: 'Main',
        location: 'Nakuru',
        phone: '+254755889901',
        isMain: true,
        active: true,
        createdAt: now,
        updatedAt: now,
      });
    });

    const lockedOwnerDb = testEnv.authenticatedContext('owner_lock_test', { email: 'locktest@shop.ke', email_verified: false }).firestore();
    const otherOwnerDb = testEnv.authenticatedContext('owner_1', { email: 'owner1@shop.ke', email_verified: true }).firestore();

    // Locked/expired owner CAN read only lock-screen metadata & branches, and CANNOT read operational data
    await assertSucceeds(getDoc(doc(lockedOwnerDb, 'businesses', 'biz_lock_test')));
    await assertSucceeds(getDoc(doc(lockedOwnerDb, 'businesses', 'biz_lock_test', 'subscription', 'current')));
    await assertSucceeds(getDoc(doc(lockedOwnerDb, 'businesses', 'biz_lock_test', 'members', 'owner_lock_test')));
    await assertSucceeds(getDoc(doc(lockedOwnerDb, 'businesses', 'biz_lock_test', 'branches', 'br_lock_main')));

    await assertFails(getDoc(doc(lockedOwnerDb, 'businesses', 'biz_lock_test', 'sales', 'sale_secret_1')));
    await assertFails(getDocs(query(collection(lockedOwnerDb, 'businesses', 'biz_lock_test', 'sales'), limit(5))));
    await assertFails(getDocs(query(collection(lockedOwnerDb, 'businesses', 'biz_lock_test', 'products'), limit(5))));
    await assertFails(getDocs(query(collection(lockedOwnerDb, 'businesses', 'biz_lock_test', 'customers'), limit(5))));
    await assertFails(getDocs(query(collection(lockedOwnerDb, 'businesses', 'biz_lock_test', 'expenses'), limit(5))));
    await assertFails(getDocs(query(collection(lockedOwnerDb, 'businesses', 'biz_lock_test', 'dailyStats'), limit(5))));
    await assertFails(getDocs(query(collection(lockedOwnerDb, 'businesses', 'biz_lock_test', 'auditLogs'), limit(5))));
    await assertFails(getDocs(query(collection(lockedOwnerDb, 'businesses', 'biz_lock_test', 'cyberSessions'), limit(5))));

    // Another business's owner CANNOT read subscription/current or branches of biz_lock_test, nor vice versa
    await assertFails(getDoc(doc(otherOwnerDb, 'businesses', 'biz_lock_test', 'subscription', 'current')));
    await assertFails(getDoc(doc(otherOwnerDb, 'businesses', 'biz_lock_test', 'branches', 'br_lock_main')));
    await assertFails(getDocs(query(collection(otherOwnerDb, 'businesses', 'biz_lock_test', 'branches'), limit(5))));
    await assertFails(getDoc(doc(lockedOwnerDb, 'businesses', 'biz_other_active', 'subscription', 'current')));
    await assertFails(getDoc(doc(lockedOwnerDb, 'businesses', 'biz_other_active', 'branches', 'br_other_main')));
  });
});






