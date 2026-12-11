import fs from 'node:fs';
import path from 'node:path';
import { initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, serverTimestamp, setDoc, Timestamp, writeBatch } from 'firebase/firestore';
import { CyberStation, DEFAULT_OWNER_PERMISSIONS, defaultSettingsForType } from '../src/types';
import { buildCyberSessionCreatePayload, sanitizeSalePayload } from '../src/utils/payloadBuilders';

async function main() {
  const emulatorHost = process.env.FIRESTORE_EMULATOR_HOST;
  if (!emulatorHost) {
    console.error(
      'FIRESTORE_EMULATOR_HOST is not set. Run via: npm run replay:session'
    );
    process.exit(1);
  }

  const [host, portStr] = emulatorHost.split(':');
  const testEnv = await initializeTestEnvironment({
    projectId: 'jeff-sales360-replay-session',
    firestore: {
      host: host || '127.0.0.1',
      port: Number(portStr || 8080),
      rules: fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8'),
    },
  });

  const bizId = 'biz_cyber_replay';
  const branchId = 'br_cyber_main';
  const ownerUid = 'cyber_owner_1';
  let failures = 0;

  try {
    await testEnv.clearFirestore();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const adminDb = ctx.firestore();
      const now = Timestamp.now();
      const future = Timestamp.fromMillis(Date.now() + 7 * 86400_000);

      await setDoc(doc(adminDb, 'businesses', bizId), {
        id: bizId,
        name: 'Replay Cyber Cafe',
        type: 'cyber',
        location: 'Nairobi',
        phone: '+254711223344',
        email: 'cyber@sales360.ke',
        kraPin: '',
        logoUrl: '',
        ownerUid,
        settings: defaultSettingsForType('cyber'),
        createdAt: now,
        updatedAt: now,
      });

      await setDoc(doc(adminDb, 'businesses', bizId, 'subscription', 'current'), {
        businessId: bizId,
        status: 'trial',
        trialEndsAt: future,
        currentPeriodStart: now,
        currentPeriodEnd: future,
        manualLocked: false,
        createdAt: now,
        updatedAt: now,
        updatedBy: ownerUid,
      });

      await setDoc(doc(adminDb, 'businesses', bizId, 'members', ownerUid), {
        uid: ownerUid,
        businessId: bizId,
        name: 'Cyber Owner',
        email: 'cyber@sales360.ke',
        phone: '+254711223344',
        role: 'owner',
        active: true,
        branchId,
        permissions: DEFAULT_OWNER_PERMISSIONS,
        createdAt: now,
        updatedAt: now,
      });

      await setDoc(doc(adminDb, 'businesses', bizId, 'branches', branchId), {
        id: branchId,
        businessId: bizId,
        name: 'Main',
        location: 'Nairobi',
        phone: '+254711223344',
        isMain: true,
        active: true,
        receiptSeq: 0,
        createdAt: now,
        updatedAt: now,
      });

      // PC 1: standard station
      await setDoc(doc(adminDb, 'businesses', bizId, 'cyberStations', 'st_pc1'), {
        id: 'st_pc1',
        businessId: bizId,
        branchId,
        name: 'PC 1',
        type: 'PC',
        status: 'free',
        ratePerHour: 60,
        minCharge: 20,
        currentSessionId: '',
        active: true,
        createdAt: now,
        updatedAt: now,
      });

      // PC 2: legacy station doc missing minCharge, currentSessionId, and createdAt
      await setDoc(doc(adminDb, 'businesses', bizId, 'cyberStations', 'st_pc2_legacy'), {
        id: 'st_pc2_legacy',
        businessId: bizId,
        branchId,
        name: 'PC 2',
        status: 'free',
        ratePerHour: 60,
        updatedAt: now,
      });

      // Legacy product missing supplierId / expiryDate / createdAt
      await setDoc(doc(adminDb, 'businesses', bizId, 'products', 'prod_legacy_1'), {
        id: 'prod_legacy_1',
        businessId: bizId,
        branchId,
        name: 'Printing A4 B&W',
        category: 'Stationery',
        buyingPrice: 2,
        sellingPrice: 10,
        stockQty: 500,
        unit: 'pcs',
        active: true,
        updatedAt: now,
      });
    });

    const ownerDb = testEnv
      .authenticatedContext(ownerUid, { email: 'cyber@sales360.ke', email_verified: true })
      .firestore();

    // Replay 1: Start Session on PC 1 (Per Hour, walk-in)
    for (const station of [
      {
        id: 'st_pc1',
        businessId: bizId,
        branchId,
        name: 'PC 1',
        status: 'free',
        ratePerHour: 60,
        minCharge: 20,
        currentSessionId: '',
        createdAt: null,
        updatedAt: null,
      } as CyberStation,
      {
        id: 'st_pc2_legacy',
        businessId: bizId,
        branchId,
        name: 'PC 2',
        status: 'free',
        ratePerHour: 60,
        minCharge: undefined as unknown as number,
        currentSessionId: '',
        createdAt: null,
        updatedAt: null,
      } as CyberStation,
    ]) {
      const sessionId = `csess_${station.id}`;
      const { sessionDoc, stationUpdateDoc } = buildCyberSessionCreatePayload({
        sessionId,
        businessId: bizId,
        station,
        session: {
          branchId,
          stationId: station.id,
          stationName: station.name,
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
          minCharge: Number(station.minCharge || 0),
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
          attendantUid: ownerUid,
          attendantName: 'Cyber Owner',
        },
        serverTs: serverTimestamp(),
      });

      try {
        const batch = writeBatch(ownerDb);
        batch.set(doc(ownerDb, 'businesses', bizId, 'cyberSessions', sessionId), sessionDoc);
        batch.update(doc(ownerDb, 'businesses', bizId, 'cyberStations', station.id), stationUpdateDoc);
        await batch.commit();
        console.log(`[PASS] startCyberSession (${station.name}) -> cyberSessions/${sessionId}`);
      } catch (err) {
        failures++;
        console.error(`[FAIL] startCyberSession (${station.name}) -> cyberStations/${station.id}:`, err);
      }
    }

    // Replay 2: Quick Bill Cash Sale on legacy product
    try {
      const saleId = 'sale_replay_1';
      const saleDoc = sanitizeSalePayload({
        id: saleId,
        businessId: bizId,
        branchId,
        receiptNumber: 'BR1-00001',
        items: [
          {
            productId: 'prod_legacy_1',
            name: 'Printing A4 B&W',
            qty: 2,
            unitPrice: 10,
            buyingPrice: 2,
            discount: 0,
            total: 20,
            unit: 'pcs',
            isCyber: false,
          },
        ],
        subtotal: 20,
        discountTotal: 0,
        vatAmount: 0,
        totalAmount: 20,
        profitTotal: 16,
        paymentMethod: 'cash',
        paymentSplit: { cash: 20, mpesa: 0, card: 0, credit: 0 },
        mpesaRef: '',
        amountPaid: 20,
        changeGiven: 0,
        customerId: '',
        customerName: 'Walk-in Customer',
        cashierUid: ownerUid,
        cashierName: 'Cyber Owner',
        status: 'completed',
        voidReason: '',
        voidedBy: '',
        clientTimestamp: new Date().toISOString(),
        summaryPending: false,
      });

      const saleBatch = writeBatch(ownerDb);
      saleBatch.set(doc(ownerDb, 'businesses', bizId, 'sales', saleId), {
        ...saleDoc,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      saleBatch.update(doc(ownerDb, 'businesses', bizId, 'branches', branchId), {
        receiptSeq: 1,
        updatedAt: serverTimestamp(),
      });
      saleBatch.update(doc(ownerDb, 'businesses', bizId, 'products', 'prod_legacy_1'), {
        stockQty: 498,
        updatedAt: serverTimestamp(),
      });
      await saleBatch.commit();
      console.log(`[PASS] Quick Bill cash sale -> sales/${saleId}`);
    } catch (err) {
      failures++;
      console.error('[FAIL] Quick Bill cash sale:', err);
    }

    // Replay 3: Expense save
    try {
      const expId = 'exp_replay_1';
      await setDoc(doc(ownerDb, 'businesses', bizId, 'expenses', expId), {
        id: expId,
        businessId: bizId,
        branchId,
        category: 'Electricity',
        amount: 1500,
        date: new Date().toISOString().slice(0, 10),
        paymentMethod: 'cash',
        payee: 'Kenya Power',
        supplierId: '',
        recurringId: '',
        notes: 'Tokens',
        receiptUrl: '',
        recordedBy: ownerUid,
        recordedByName: 'Cyber Owner',
        summaryPending: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      console.log(`[PASS] Expense save -> expenses/${expId}`);
    } catch (err) {
      failures++;
      console.error('[FAIL] Expense save:', err);
    }
  } finally {
    await testEnv.cleanup();
  }

  if (failures > 0) {
    process.exit(1);
  }
}

void main();
