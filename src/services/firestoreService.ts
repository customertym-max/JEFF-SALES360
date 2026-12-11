import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  query,
  orderBy,
  limit,
  where,
  runTransaction,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  increment,
  serverTimestamp,
  Timestamp,
  startAfter,
  QueryDocumentSnapshot,
  DocumentData,
} from 'firebase/firestore';
import {
  db,
  extractFirestoreErrorCode,
  fetchServerTimeOffsetMs,
  generateShortErrorCode,
  getServerAdjustedNowMs,
  getServerOffsetMs,
  handleFirestoreError,
  isDiagnosticModeEnabled,
  OperationType,
  sanitizeErrorMessage,
  setCachedServerOffsetMs,
} from '../lib/firebase';
import { notifyPendingWrite } from '../hooks/useOnlineStatus';
import {
  AdminAuditLog,
  AdminUser,
  APP_VERSION,
  AttendanceRecord,
  AuditLog,
  Branch,
  BranchSchedule,
  Business,
  BusinessActivity,
  BusinessMember,
  BusinessSettings,
  BusinessType,
  CashierShift,
  ClosureRequest,
  Customer,
  CyberBillingMode,
  CyberPackage,
  CyberService,
  CyberSession,
  CyberStation,
  CyberStationStatus,
  CyberStationType,
  CyberVoucher,
  DailyClosingReport,
  DailyProductStat,
  DailyStaffStat,
  DailyStat,
  DebtPayment,
  DEFAULT_OWNER_PERMISSIONS,
  defaultSettingsForType,
  ErrorLogEntry,
  Expense,
  generateId,
  KinyoziBarber,
  KinyoziChair,
  KinyoziChairStatus,
  KinyoziChairType,
  KinyoziPayModel,
  KinyoziService,
  KinyoziServiceAddon,
  KinyoziWorkingHours,
  MONTHLY_PRICE_KES,
  MPESA_PAY_NUMBER,
  normalizeEmail,
  PayrollNote,
  PlatformConfig,
  PrintJob,
  Product,
  Purchase,
  PurchaseStatus,
  RecurringExpense,
  Sale,
  SaleLineItem,
  ScheduleRow,
  StaffHRProfile,
  StaffInvite,
  StaffPermissions,
  StockMovement,
  SubscriptionDoc,
  SubscriptionPayment,
  Supplier,
  SupplierPayment,
  SupportAccessLog,
  UserProfile,
  WalletTransaction,
} from '../types';
import { getDeviceCode, nextDeviceReceiptNumber } from '../utils/offlineQueue';
import { normalizeKenyanPhone, ParsedCSVProductRow } from '../utils/validation';
import {
  DEFAULT_BUSINESS_TIMEZONE,
  extractSalePaymentSplits,
  getBusinessDateISO,
  sanitizeStatDocKeyPart,
  splitSaleRevenueCategories,
  toCompactDateKey,
} from '../utils/reporting';
import { computeRenewalPeriod, computeUnlockStatusRestore } from '../utils/subscription';
import {
  buildCyberSessionCreatePayload,
  buildOnboardingPayloads,
  diagnoseOnboardingBatchPreconditions,
  sanitizeSalePayload,
} from '../utils/payloadBuilders';
import {
  runCyberSessionDiagnosticWrites,
  runOnboardingDiagnosticWrites,
} from './diagnosticMode';

function isBusinessValidationError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    msg.includes('not enough stock') ||
    msg.includes('credit limit exceeded') ||
    msg.includes('registered customer') ||
    msg.includes('prepaid wallet') ||
    msg.includes('must be greater than')
  );
}

export async function logAudit(
  businessId: string,
  actorUid: string,
  actorName: string,
  action: string,
  targetType: string,
  targetId: string,
  details: string
): Promise<void> {
  const id = generateId('log');
  const path = `businesses/${businessId}/auditLogs/${id}`;
  try {
    notifyPendingWrite(1);
    await setDoc(doc(db, 'businesses', businessId, 'auditLogs', id), {
      id,
      businessId,
      actorUid,
      actorName: actorName.slice(0, 120) || 'System',
      action: action.slice(0, 80),
      targetType: targetType.slice(0, 60),
      targetId: targetId.slice(0, 128),
      details: details.slice(0, 500),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function recordClientErrorLog(params: {
  uid: string;
  role?: string;
  businessId?: string;
  businessName?: string;
  route: string;
  message: string;
  errorCode?: string;
  operationType?: string;
  path?: string;
  shortRefCode?: string;
}): Promise<string> {
  const id = generateId('err');
  const shortRefCode = (params.shortRefCode || generateShortErrorCode()).slice(0, 12).toUpperCase();
  try {
    await setDoc(doc(db, 'errorLogs', id), {
      id,
      uid: params.uid,
      role: (params.role || 'unknown').slice(0, 40),
      businessId: (params.businessId || '').slice(0, 128),
      businessName: (params.businessName || '').slice(0, 150),
      route: (params.route || 'unknown').slice(0, 120),
      message: sanitizeErrorMessage(params.message || 'Unknown error'),
      errorCode: (params.errorCode || 'unknown').slice(0, 80),
      operationType: (params.operationType || '').slice(0, 32),
      path: (params.path || '').slice(0, 200),
      shortRefCode,
      appVersion: APP_VERSION,
      platform:
        typeof navigator !== 'undefined' ? (navigator.platform || 'web').slice(0, 40) : 'web',
      createdAt: serverTimestamp(),
    });
  } catch {
    // Diagnostic logging must never break primary checkout or mask original errors
  }
  return shortRefCode;
}

type MergeSetFn = (ref: ReturnType<typeof doc>, data: Record<string, unknown>) => void;

interface DailyStatDeltaFields {
  salesTotal?: number;
  transactionCount?: number;
  costOfGoods?: number;
  grossProfit?: number;
  discountsTotal?: number;
  vatTotal?: number;
  voidsCount?: number;
  voidsTotal?: number;
  cashTotal?: number;
  mpesaTotal?: number;
  cardTotal?: number;
  creditTotal?: number;
  walletTotal?: number;
  expensesTotal?: number;
  cyberTimeRevenue?: number;
  servicesRevenue?: number;
  itemsRevenue?: number;
  pagesPrinted?: number;
  cyberSessionsCount?: number;
  debtPaymentsTotal?: number;
  supplierPaymentsTotal?: number;
  stockMovementsCount?: number;
}

function writeDailyStatDelta(params: {
  mergeSet: MergeSetFn;
  businessId: string;
  branchId: string;
  dateIso: string;
  deltas: DailyStatDeltaFields;
}): void {
  const dateIso = params.dateIso.slice(0, 10);
  const branchKey = sanitizeStatDocKeyPart(params.branchId);
  const statId = `${branchKey}_${toCompactDateKey(dateIso)}`.slice(0, 128);
  const payload: Record<string, unknown> = {
    id: statId,
    businessId: params.businessId,
    branchId: params.branchId,
    date: dateIso,
    updatedAt: serverTimestamp(),
  };

  let hasDelta = false;
  (Object.keys(params.deltas) as Array<keyof DailyStatDeltaFields>).forEach((key) => {
    const val = Number(params.deltas[key] || 0);
    if (val !== 0 && Number.isFinite(val)) {
      payload[key] = increment(Number(val.toFixed(3)));
      hasDelta = true;
    }
  });

  if (!hasDelta) return;
  params.mergeSet(doc(db, 'businesses', params.businessId, 'dailyStats', statId), payload);
}

function writeDailyStaffDelta(params: {
  mergeSet: MergeSetFn;
  businessId: string;
  branchId: string;
  dateIso: string;
  uid: string;
  staffName: string;
  deltas: {
    salesCount?: number;
    salesTotal?: number;
    voidsCount?: number;
    voidsTotal?: number;
    discountsTotal?: number;
    pagesPrinted?: number;
    cyberSessionsCount?: number;
  };
}): void {
  if (!params.uid) return;
  const dateIso = params.dateIso.slice(0, 10);
  const branchKey = sanitizeStatDocKeyPart(params.branchId);
  const uidKey = sanitizeStatDocKeyPart(params.uid);
  const statId = `${branchKey}_${toCompactDateKey(dateIso)}_${uidKey}`.slice(0, 128);
  const payload: Record<string, unknown> = {
    id: statId,
    businessId: params.businessId,
    branchId: params.branchId,
    date: dateIso,
    uid: params.uid,
    staffName: (params.staffName || 'Staff').slice(0, 120) || 'Staff',
    updatedAt: serverTimestamp(),
  };

  let hasDelta = false;
  (Object.keys(params.deltas) as Array<keyof typeof params.deltas>).forEach((key) => {
    const val = Number(params.deltas[key] || 0);
    if (val !== 0 && Number.isFinite(val)) {
      payload[key] = increment(Number(val.toFixed(2)));
      hasDelta = true;
    }
  });

  if (!hasDelta) return;
  params.mergeSet(doc(db, 'businesses', params.businessId, 'dailyStaffStats', statId), payload);
}

function writeSaleSummaryMutations(params: {
  mergeSet: MergeSetFn;
  businessId: string;
  sale: Omit<Sale, 'createdAt' | 'updatedAt'> | Sale;
  productsMap: Map<string, Product>;
  direction: 1 | -1;
  timezone?: string;
  countAsVoid?: boolean;
}): void {
  const dir = params.direction;
  const tz = params.timezone || DEFAULT_BUSINESS_TIMEZONE;
  const dateIso = getBusinessDateISO(params.sale.clientTimestamp, tz);
  const compactDate = toCompactDateKey(dateIso);
  const branchKey = sanitizeStatDocKeyPart(params.sale.branchId);

  const splits = extractSalePaymentSplits(params.sale as Sale);
  const cats = splitSaleRevenueCategories(params.sale as Sale);
  const totalAmt = Number(params.sale.totalAmount || 0);
  const nonCyberMovements = (params.sale.items || []).filter(
    (it) => !it.isCyber && params.productsMap.has(it.productId)
  ).length;

  writeDailyStatDelta({
    mergeSet: params.mergeSet,
    businessId: params.businessId,
    branchId: params.sale.branchId,
    dateIso,
    deltas: {
      salesTotal: dir * totalAmt,
      transactionCount: dir * 1,
      costOfGoods: dir * cats.costOfGoods,
      grossProfit: dir * Number(params.sale.profitTotal || 0),
      discountsTotal: dir * Number(params.sale.discountTotal || 0),
      vatTotal: dir * Number(params.sale.vatAmount || 0),
      cashTotal: dir * splits.cash,
      mpesaTotal: dir * splits.mpesa,
      cardTotal: dir * splits.card,
      creditTotal: dir * splits.credit,
      walletTotal: dir * splits.wallet,
      cyberTimeRevenue: dir * cats.cyberTimeRevenue,
      servicesRevenue: dir * cats.servicesRevenue,
      itemsRevenue: dir * cats.itemsRevenue,
      voidsCount: dir === -1 && params.countAsVoid !== false ? 1 : 0,
      voidsTotal: dir === -1 && params.countAsVoid !== false ? totalAmt : 0,
      stockMovementsCount: nonCyberMovements,
    },
  });

  writeDailyStaffDelta({
    mergeSet: params.mergeSet,
    businessId: params.businessId,
    branchId: params.sale.branchId,
    dateIso,
    uid: params.sale.cashierUid,
    staffName: params.sale.cashierName,
    deltas: {
      salesCount: dir * 1,
      salesTotal: dir * totalAmt,
      discountsTotal: dir * Number(params.sale.discountTotal || 0),
      voidsCount: dir === -1 && params.countAsVoid !== false ? 1 : 0,
      voidsTotal: dir === -1 && params.countAsVoid !== false ? totalAmt : 0,
    },
  });

  // Group cart items by productId so each dailyProductStats doc is written at most once per batch/tx
  const groupedItems = new Map<
    string,
    {
      productId: string;
      productName: string;
      category: string;
      isCyber: boolean;
      qty: number;
      revenue: number;
      cogs: number;
      discount: number;
    }
  >();

  for (const it of params.sale.items || []) {
    const pid = (it.productId || 'misc').slice(0, 128);
    const prod = params.productsMap.get(pid);
    const existing = groupedItems.get(pid);
    const qty = Number(it.qty || 0);
    const rev = Number(it.total || 0);
    const cogs = Number(it.buyingPrice || 0) * qty;
    const disc = Number(it.discount || 0);

    if (existing) {
      existing.qty += qty;
      existing.revenue += rev;
      existing.cogs += cogs;
      existing.discount += disc;
    } else {
      const category = (
        prod?.category ||
        (it.isCyber
          ? pid.startsWith('cyber_time_')
            ? 'Station Time'
            : 'Cyber Services'
          : 'General')
      ).slice(0, 80) || 'General';
      groupedItems.set(pid, {
        productId: pid,
        productName: (it.name || 'Item').slice(0, 150) || 'Item',
        category,
        isCyber: Boolean(it.isCyber),
        qty,
        revenue: rev,
        cogs,
        discount: disc,
      });
    }
  }

  for (const grp of groupedItems.values()) {
    const prodKey = sanitizeStatDocKeyPart(grp.productId);
    const statId = `${branchKey}_${compactDate}_${prodKey}`.slice(0, 128);
    params.mergeSet(doc(db, 'businesses', params.businessId, 'dailyProductStats', statId), {
      id: statId,
      businessId: params.businessId,
      branchId: params.sale.branchId,
      date: dateIso,
      productId: grp.productId,
      productName: grp.productName,
      category: grp.category,
      isCyber: grp.isCyber,
      qtySold: increment(Number((dir * grp.qty).toFixed(3))),
      revenue: increment(Number((dir * grp.revenue).toFixed(2))),
      costOfGoods: increment(Number((dir * grp.cogs).toFixed(2))),
      discountTotal: increment(Number((dir * grp.discount).toFixed(2))),
      updatedAt: serverTimestamp(),
    });
  }
}

export async function upsertUserProfile(params: {
  uid: string;
  email: string;
  name: string;
  phone: string;
  businessId?: string;
  activeBranchId?: string;
}): Promise<void> {
  const path = `users/${params.uid}`;
  try {
    const userRef = doc(db, 'users', params.uid);
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      await setDoc(userRef, {
        uid: params.uid,
        email: params.email.slice(0, 200),
        name: (params.name || 'User').slice(0, 120),
        phone: (params.phone || '').slice(0, 30),
        businessId: params.businessId || '',
        activeBranchId: params.activeBranchId || '',
        lastLoginAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existing = snap.data() as UserProfile;
      const updatePayload: Record<string, unknown> = {
        name: (params.name || existing.name || 'User').slice(0, 120),
        phone: (params.phone || existing.phone || '').slice(0, 30),
        activeBranchId: params.activeBranchId ?? existing.activeBranchId ?? '',
        lastLoginAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (!existing.businessId && params.businessId) {
        updatePayload.businessId = params.businessId;
      }
      await updateDoc(userRef, updatePayload);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function claimPendingInviteIfAny(
  uid: string,
  email: string,
  name: string,
  phone: string
): Promise<{ businessId: string; branchId: string } | null> {
  const lowerEmail = normalizeEmail(email);
  if (!lowerEmail) return null;
  const lookupRef = doc(db, 'inviteLookup', lowerEmail);

  try {
    const lookupSnap = await getDoc(lookupRef);
    if (!lookupSnap.exists()) return null;
    const lookup = lookupSnap.data() as { businessId: string; email: string };
    const inviteRef = doc(db, 'businesses', lookup.businessId, 'invites', lowerEmail);
    const inviteSnap = await getDoc(inviteRef);
    if (!inviteSnap.exists()) return null;
    const invite = inviteSnap.data() as StaffInvite;
    if (invite.status !== 'pending') return null;

    const memberRef = doc(db, 'businesses', invite.businessId, 'members', uid);
    const existingMemberSnap = await getDoc(memberRef);
    const batch = writeBatch(db);
    if (!existingMemberSnap.exists()) {
      batch.set(memberRef, {
        uid,
        businessId: invite.businessId,
        name: (name || invite.name || 'Staff').slice(0, 120),
        email: lowerEmail.slice(0, 200),
        phone: (phone || invite.phone || '').slice(0, 30),
        role: invite.role,
        active: true,
        branchId: invite.branchId,
        permissions: invite.permissions,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.update(inviteRef, {
      status: 'accepted',
      acceptedByUid: uid,
      acceptedAt: new Date().toISOString(),
    });

    const userRef = doc(db, 'users', uid);
    const userSnap = await getDoc(userRef);
    if (!userSnap.exists()) {
      batch.set(userRef, {
        uid,
        email: lowerEmail.slice(0, 200),
        name: (name || invite.name || 'Staff').slice(0, 120),
        phone: (phone || invite.phone || '').slice(0, 30),
        businessId: invite.businessId,
        activeBranchId: invite.branchId,
        lastLoginAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(userRef, {
        businessId: invite.businessId,
        activeBranchId: invite.branchId,
        lastLoginAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.delete(lookupRef);
    await batch.commit();
    return { businessId: invite.businessId, branchId: invite.branchId };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('Missing or insufficient permissions') || msg.includes('not-found')) {
      return null;
    }
    handleFirestoreError(err, OperationType.WRITE, `inviteLookup/${lowerEmail}`);
  }
}

export async function isPhoneAlreadyRegistered(phone: string): Promise<boolean> {
  const normalized = normalizeKenyanPhone(phone);
  if (!normalized) return false;
  const snap = await getDoc(doc(db, 'phoneIndex', normalized));
  return snap.exists();
}

async function getDocFromServerSafe<T = DocumentData>(
  ref: ReturnType<typeof doc>
) {
  try {
    return await getDocFromServer(ref);
  } catch {
    return await getDoc(ref);
  }
}

async function estimateServerNowMs(probeUser?: {
  uid: string;
  email: string;
  name: string;
  phone: string;
}): Promise<number> {
  if (typeof window === 'undefined' || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return getServerAdjustedNowMs();
  }
  try {
    await fetchServerTimeOffsetMs(true);
  } catch {
    // fall back to Firestore serverTimestamp probe below
  }
  // If HTTP Date header wasn't available (offset still 0 or proxy/SW stripped header),
  // anchor clock directly from Firestore serverTimestamp() on users/{uid}.
  if (probeUser?.uid && getServerOffsetMs() === 0) {
    try {
      const userRef = doc(db, 'users', probeUser.uid);
      const snap = await getDocFromServer(userRef);
      if (!snap.exists()) {
        await setDoc(userRef, {
          uid: probeUser.uid,
          email: probeUser.email,
          name: probeUser.name,
          phone: probeUser.phone,
          businessId: '',
          activeBranchId: '',
          lastLoginAt: serverTimestamp(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        const uData = snap.data() as { createdAt?: unknown; uid?: string } | undefined;
        const probeUpdate: Record<string, unknown> = {
          lastLoginAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (!uData?.createdAt) {
          probeUpdate.createdAt = serverTimestamp();
        }
        if (!uData?.uid) {
          probeUpdate.uid = probeUser.uid;
        }
        await updateDoc(userRef, probeUpdate);
      }
      const freshSnap = await getDocFromServer(userRef);
      const updatedTs = freshSnap.data()?.updatedAt;
      if (updatedTs && typeof updatedTs.toMillis === 'function') {
        const fsNowMs = updatedTs.toMillis();
        if (Number.isFinite(fsNowMs) && fsNowMs > 0) {
          setCachedServerOffsetMs(fsNowMs - Date.now());
          return fsNowMs;
        }
      }
    } catch {
      // Keep fallback local clock if probe cannot run
    }
  }
  return getServerAdjustedNowMs();
}

export async function recordBusinessActivity(
  businessId: string,
  field: 'lastLoginAt' | 'lastSaleAt' | 'lastExpenseAt' | 'lastActiveAt'
): Promise<void> {
  if (!businessId) return;
  if (typeof navigator !== 'undefined' && !navigator.onLine) return;
  try {
    const payload: Record<string, unknown> = {
      businessId,
      lastActiveAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (field !== 'lastActiveAt') {
      payload[field] = serverTimestamp();
    }
    await setDoc(doc(db, 'businessActivity', businessId), payload, { merge: true });
  } catch {
    // Non-critical activity telemetry must never block user actions
  }
}

export async function createBusinessOnboarding(params: {
  ownerUid: string;
  ownerName: string;
  ownerEmail: string;
  ownerPhone: string;
  businessName: string;
  businessType: BusinessType;
  location: string;
  kraPin: string;
  logoUrl: string;
  branchName: string;
}): Promise<{ businessId: string; branchId: string }> {
  const cleanedRawPhone = params.ownerPhone.replace(/[\s\-()]/g, '').trim().slice(0, 40);
  const normalizedPhone = normalizeKenyanPhone(params.ownerPhone) || cleanedRawPhone;
  if (!normalizedPhone || normalizedPhone.length < 6) {
    throw new Error('Enter a valid phone number');
  }

  const safeUid = params.ownerUid.replace(/[^a-zA-Z0-9_-]/g, '');
  const businessId = `biz_${safeUid.slice(0, 28)}`;
  const branchId = `br_${safeUid.slice(0, 16)}_main`;
  const cleanEmail = normalizeEmail(params.ownerEmail).slice(0, 200);
  const cleanOwnerName = (params.ownerName.trim() || 'Owner').slice(0, 120);

  // Idempotent recovery: check server state of member/business first (avoids stale IndexedDB cache)
  try {
    const existingMemberSnap = await getDocFromServerSafe(
      doc(db, 'businesses', businessId, 'members', params.ownerUid)
    );
    if (existingMemberSnap.exists()) {
      const existingBizSnap = await getDocFromServerSafe(doc(db, 'businesses', businessId));
      if (existingBizSnap.exists() && existingBizSnap.data()?.ownerUid === params.ownerUid) {
        const branchesSnap = await getDocs(
          query(collection(db, 'businesses', businessId, 'branches'), limit(1))
        );
        const existingBranchId = branchesSnap.docs[0]?.id || branchId;
        await upsertUserProfile({
          uid: params.ownerUid,
          email: cleanEmail,
          name: cleanOwnerName,
          phone: normalizedPhone,
          businessId,
          activeBranchId: existingBranchId,
        });
        return { businessId, branchId: existingBranchId };
      }
    }
  } catch {
    // Proceed to standard creation path if check failed
  }

  const serverNowMs = await estimateServerNowMs();

  if (isDiagnosticModeEnabled()) {
    const diag = await runOnboardingDiagnosticWrites({
      db,
      ownerUid: params.ownerUid,
      ownerName: cleanOwnerName,
      ownerEmail: cleanEmail,
      ownerPhone: normalizedPhone,
      businessName: params.businessName,
      businessType: params.businessType,
      location: params.location,
      kraPin: params.kraPin,
      logoUrl: params.logoUrl,
      branchName: params.branchName,
      nowMs: serverNowMs,
      logError: recordClientErrorLog,
    });
    if (!diag.ok) {
      const firstFail = diag.steps.find((s) => !s.ok);
      throw new Error(
        firstFail
          ? `[Diagnostic] ${firstFail.step} (${firstFail.operation} ${firstFail.path}): ${firstFail.code || 'error'} — ${firstFail.message}`
          : 'Diagnostic onboarding write failed'
      );
    }
    return { businessId, branchId };
  }

  // Subtract 2-minute buffer so minor client/server clock skew never exceeds request.time + 7d while keeping daysLeft = 7
  const trialEndMs = serverNowMs + 7 * 24 * 60 * 60 * 1000 - 120000;
  const trialEndsAt = Timestamp.fromMillis(trialEndMs);
  const nowTs = Timestamp.fromMillis(serverNowMs);

  const built = buildOnboardingPayloads({
    ownerUid: params.ownerUid,
    ownerName: cleanOwnerName,
    ownerEmail: cleanEmail,
    ownerPhone: normalizedPhone,
    businessName: params.businessName,
    businessType: params.businessType,
    location: params.location,
    kraPin: params.kraPin,
    logoUrl: params.logoUrl,
    branchName: params.branchName,
    nowTs,
    trialEndsAt,
    serverTs: serverTimestamp(),
  });

  const businessRef = doc(db, 'businesses', businessId);
  const subRef = doc(db, 'businesses', businessId, 'subscription', 'current');
  const memberRef = doc(db, 'businesses', businessId, 'members', params.ownerUid);
  const branchRef = doc(db, 'businesses', businessId, 'branches', branchId);
  const userRef = doc(db, 'users', params.ownerUid);

  interface BatchDiagnosticSnapshot {
    userExists: boolean;
    existingUser: Partial<UserProfile> | null;
    bizExists: boolean;
    bizOwnerUid?: string;
    subExists: boolean;
    memberExists: boolean;
    branchExists: boolean;
    batchDocPaths: string[];
  }
  let lastBatchSnapshot: BatchDiagnosticSnapshot | null = null;

  const commitOnboardingBatch = async () => {
    const [userSnap, existingMemberSnap] = await Promise.all([
      getDocFromServerSafe(userRef).catch(() => null),
      getDocFromServerSafe(memberRef).catch(() => null),
    ]);

    const shouldProbeBusinessDocs =
      Boolean(existingMemberSnap?.exists()) ||
      Boolean(userSnap?.exists() && userSnap.data()?.businessId === businessId);

    const [existingBizSnap, existingSubSnap, existingBranchSnap] = shouldProbeBusinessDocs
      ? await Promise.all([
          getDocFromServerSafe(businessRef).catch(() => null),
          getDocFromServerSafe(subRef).catch(() => null),
          getDocFromServerSafe(branchRef).catch(() => null),
        ])
      : [null, null, null];

    const batch = writeBatch(db);
    const batchDocPaths: string[] = [];
    const bizExistsForOwner =
      Boolean(existingBizSnap?.exists()) &&
      existingBizSnap?.data()?.ownerUid === params.ownerUid;

    if (!bizExistsForOwner) {
      batch.set(businessRef, built.businessDoc);
      batchDocPaths.push(`businesses/${businessId}`);
    }

    if (!existingSubSnap?.exists()) {
      batch.set(subRef, built.subscriptionDoc);
      batchDocPaths.push(`businesses/${businessId}/subscription/current`);
    }

    if (!existingMemberSnap?.exists()) {
      batch.set(memberRef, built.memberDoc);
      batchDocPaths.push(`businesses/${businessId}/members/${params.ownerUid}`);
    }

    if (!existingBranchSnap?.exists()) {
      batch.set(branchRef, built.branchDoc);
      batchDocPaths.push(`businesses/${businessId}/branches/${branchId}`);
    }

    const existingUser = userSnap?.exists() ? (userSnap.data() as Partial<UserProfile>) : null;
    if (!userSnap?.exists()) {
      batch.set(userRef, built.userCreateDoc);
      batchDocPaths.push(`users/${params.ownerUid}(create)`);
    } else {
      const userMerge: Record<string, unknown> = {
        ...built.userUpdateDoc,
        uid: params.ownerUid,
      };
      if (!existingUser?.createdAt) {
        userMerge.createdAt = serverTimestamp();
      }
      batch.set(userRef, userMerge, { merge: true });
      batchDocPaths.push(`users/${params.ownerUid}(update)`);
    }

    lastBatchSnapshot = {
      userExists: Boolean(userSnap?.exists()),
      existingUser,
      bizExists: Boolean(existingBizSnap?.exists()),
      bizOwnerUid: existingBizSnap?.data()?.ownerUid as string | undefined,
      subExists: Boolean(existingSubSnap?.exists()),
      memberExists: Boolean(existingMemberSnap?.exists()),
      branchExists: Boolean(existingBranchSnap?.exists()),
      batchDocPaths,
    };

    await batch.commit();
  };

  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      await commitOnboardingBatch();
      return { businessId, branchId };
    } catch (err) {
      lastErr = err;
      const code = extractFirestoreErrorCode(err);
      const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
      if ((code === 'unavailable' || code === 'aborted' || msg.includes('deadline')) && attempt < 2) {
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
        continue;
      }
      break;
    }
  }

  // Non-blocking post-failure server re-probe to identify which batch document likely failed
  const postUserSnap = await getDocFromServerSafe(userRef).catch(() => null);
  const snapState = lastBatchSnapshot as BatchDiagnosticSnapshot | null;
  const userDataForDiag =
    (postUserSnap?.exists() ? (postUserSnap.data() as Partial<UserProfile>) : null) ||
    snapState?.existingUser ||
    null;

  const diag = diagnoseOnboardingBatchPreconditions({
    ownerUid: params.ownerUid,
    businessId,
    branchId,
    normalizedPhone,
    cleanEmail,
    trialDurationMs: trialEndMs - serverNowMs,
    clientSkewMinutes: Math.round((Date.now() - serverNowMs) / 60000),
    phoneExists: false,
    existingUserExists: Boolean(postUserSnap?.exists() ?? snapState?.userExists),
    existingUser: userDataForDiag,
    existingBizExists: Boolean(snapState?.bizExists),
    existingBizOwnerUid: snapState?.bizOwnerUid,
    existingSubExists: Boolean(snapState?.subExists),
    existingMemberExists: Boolean(snapState?.memberExists),
    existingBranchExists: Boolean(snapState?.branchExists),
    businessDoc: {
      name: built.businessDoc.name,
      type: built.businessDoc.type,
      phone: built.businessDoc.phone,
      email: built.businessDoc.email,
      logoUrl: built.businessDoc.logoUrl,
      settings: built.businessDoc.settings,
    },
    batchDocPaths: snapState?.batchDocPaths || [],
  });

  const rawErrMsg = lastErr instanceof Error ? lastErr.message : String(lastErr || 'Batch write failed');
  const wrappedErr = Object.assign(
    new Error(`[suspect=${diag.likelyFailedDoc}] ${diag.reason} | raw=${rawErrMsg}`),
    { code: extractFirestoreErrorCode(lastErr) }
  );
  handleFirestoreError(wrappedErr, OperationType.CREATE, diag.likelyFailedDoc);
}

export async function updateBusinessSettings(
  businessId: string,
  updates: Partial<Pick<Business, 'name' | 'type' | 'location' | 'phone' | 'email' | 'kraPin' | 'logoUrl'>> & {
    settings?: BusinessSettings;
  },
  actorUid: string,
  actorName: string
): Promise<void> {
  const path = `businesses/${businessId}`;
  try {
    notifyPendingWrite(1);
    await updateDoc(doc(db, 'businesses', businessId), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
    await logAudit(businessId, actorUid, actorName, 'UPDATE_SETTINGS', 'business', businessId, 'Updated business profile/settings');
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function createBranch(
  businessId: string,
  data: { name: string; location: string; phone: string }
): Promise<string> {
  const id = generateId('br');
  const path = `businesses/${businessId}/branches/${id}`;
  try {
    notifyPendingWrite(1);
    await setDoc(doc(db, 'businesses', businessId, 'branches', id), {
      id,
      businessId,
      name: data.name.slice(0, 120),
      location: data.location.slice(0, 200),
      phone: data.phone.slice(0, 30),
      isMain: false,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function saveProduct(
  businessId: string,
  product: Omit<Product, 'id' | 'businessId' | 'createdAt' | 'updatedAt'> & { id?: string },
  actorUid: string,
  actorName: string,
  previousProduct?: Product | null
): Promise<string> {
  const id = product.id || generateId('prod');
  const path = `businesses/${businessId}/products/${id}`;
  try {
    notifyPendingWrite(1);
    if (product.id && previousProduct) {
      await updateDoc(doc(db, 'businesses', businessId, 'products', id), {
        branchId: product.branchId,
        name: product.name.slice(0, 150),
        sku: product.sku.slice(0, 64),
        barcode: product.barcode.slice(0, 64),
        category: product.category.slice(0, 80),
        buyingPrice: Number(product.buyingPrice),
        sellingPrice: Number(product.sellingPrice),
        stockQty: Number(product.stockQty),
        reorderLevel: Number(product.reorderLevel),
        unit: product.unit.slice(0, 30),
        supplierId: product.supplierId.slice(0, 128),
        imageUrl: product.imageUrl.slice(0, 100000),
        expiryDate: product.expiryDate.slice(0, 30),
        active: product.active,
        updatedAt: serverTimestamp(),
      });
      if (
        previousProduct.sellingPrice !== product.sellingPrice ||
        previousProduct.buyingPrice !== product.buyingPrice
      ) {
        await logAudit(
          businessId,
          actorUid,
          actorName,
          'PRICE_CHANGE',
          'product',
          id,
          `${product.name}: Sell KES ${previousProduct.sellingPrice} -> KES ${product.sellingPrice} (Buy KES ${previousProduct.buyingPrice} -> KES ${product.buyingPrice})`
        );
      }
    } else {
      await setDoc(doc(db, 'businesses', businessId, 'products', id), {
        id,
        businessId,
        branchId: product.branchId,
        name: product.name.slice(0, 150),
        sku: product.sku.slice(0, 64),
        barcode: product.barcode.slice(0, 64),
        category: product.category.slice(0, 80),
        buyingPrice: Number(product.buyingPrice),
        sellingPrice: Number(product.sellingPrice),
        stockQty: Number(product.stockQty),
        reorderLevel: Number(product.reorderLevel),
        unit: product.unit.slice(0, 30),
        supplierId: product.supplierId.slice(0, 128),
        imageUrl: product.imageUrl.slice(0, 100000),
        expiryDate: product.expiryDate.slice(0, 30),
        active: product.active,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function importProductsCSVBatch(params: {
  businessId: string;
  branchId: string;
  rows: ParsedCSVProductRow[];
  actorUid: string;
  actorName: string;
}): Promise<number> {
  if (params.rows.length === 0) return 0;
  const chunks: ParsedCSVProductRow[][] = [];
  for (let i = 0; i < params.rows.length; i += 400) {
    chunks.push(params.rows.slice(i, i + 400));
  }

  try {
    notifyPendingWrite(chunks.length);
    for (const chunk of chunks) {
      const batch = writeBatch(db);
      for (const r of chunk) {
        const id = generateId('prod');
        batch.set(doc(db, 'businesses', params.businessId, 'products', id), {
          id,
          businessId: params.businessId,
          branchId: params.branchId,
          name: r.name.slice(0, 150),
          sku: r.sku.slice(0, 64),
          barcode: r.barcode.slice(0, 64),
          category: r.category.slice(0, 80),
          buyingPrice: Number(r.buyingPrice),
          sellingPrice: Number(r.sellingPrice),
          stockQty: Number(r.stockQty),
          reorderLevel: Number(r.reorderLevel),
          unit: r.unit.slice(0, 30),
          supplierId: '',
          imageUrl: '',
          expiryDate: r.expiryDate.slice(0, 30),
          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
    await logAudit(
      params.businessId,
      params.actorUid,
      params.actorName,
      'CSV_IMPORT',
      'product',
      params.branchId,
      `Imported ${params.rows.length} product(s) via CSV`
    );
    return params.rows.length;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `businesses/${params.businessId}/products`);
  }
}

export async function adjustStock(params: {
  businessId: string;
  branchId: string;
  product: Product;
  type: StockMovement['type'];
  qtyChange: number;
  reason: string;
  userId: string;
  userName: string;
  referenceId?: string;
  timezone?: string;
}): Promise<void> {
  const movementId = generateId('mov');
  const batch = writeBatch(db);
  const prodRef = doc(db, 'businesses', params.businessId, 'products', params.product.id);
  const movRef = doc(db, 'businesses', params.businessId, 'stockMovements', movementId);

  const newQty = Number(params.product.stockQty) + Number(params.qtyChange);
  batch.update(prodRef, {
    stockQty: increment(Number(params.qtyChange)),
    updatedAt: serverTimestamp(),
  });
  batch.set(movRef, {
    id: movementId,
    businessId: params.businessId,
    branchId: params.branchId,
    productId: params.product.id,
    productName: params.product.name.slice(0, 150),
    type: params.type,
    qtyChange: Number(params.qtyChange),
    previousQty: Number(params.product.stockQty),
    newQty,
    reason: params.reason.slice(0, 240),
    referenceId: (params.referenceId || '').slice(0, 128),
    userId: params.userId,
    userName: params.userName.slice(0, 120),
    createdAt: serverTimestamp(),
  });
  writeDailyStatDelta({
    mergeSet: (r, d) => batch.set(r, d, { merge: true }),
    businessId: params.businessId,
    branchId: params.branchId,
    dateIso: getBusinessDateISO(new Date(), params.timezone),
    deltas: { stockMovementsCount: 1 },
  });

  try {
    notifyPendingWrite(1);
    await batch.commit();
    await logAudit(
      params.businessId,
      params.userId,
      params.userName,
      'STOCK_ADJUSTMENT',
      'product',
      params.product.id,
      `${params.product.name} (${params.type}): ${params.qtyChange >= 0 ? '+' : ''}${params.qtyChange} (${params.product.stockQty} -> ${newQty}) · ${params.reason}`
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${params.businessId}/stockMovements/${movementId}`);
  }
}

function buildBranchPrefix(branch: Branch | undefined, branchIndex = 0): string {
  if (branch?.branchCode) return branch.branchCode.toUpperCase();
  return `BR${Math.max(1, branchIndex + 1)}`;
}

export async function createSaleTransaction(params: {
  businessId: string;
  sale: Omit<Sale, 'createdAt' | 'updatedAt'>;
  productsMap: Map<string, Product>;
  branch?: Branch;
  branchIndex?: number;
  allowNegativeStock?: boolean;
  customer?: Customer | null;
  creditDueDays?: number;
  resumeHeldSaleId?: string;
  cyberSessionId?: string;
  timezone?: string;
  cashierRole?: string;
}): Promise<{ receiptNumber: string; summaryPending?: boolean }> {
  const isCompleted = params.sale.status === 'completed';
  const branchRef = doc(db, 'businesses', params.businessId, 'branches', params.sale.branchId);
  const saleRef = doc(db, 'businesses', params.businessId, 'sales', params.sale.id);
  const prefix = buildBranchPrefix(params.branch, params.branchIndex ?? 0);

  const creditAdded =
    params.sale.paymentMethod === 'credit'
      ? Number(params.sale.totalAmount || 0)
      : Number(params.sale.paymentSplit?.credit || 0);

  const walletUsed =
    params.sale.paymentMethod === 'wallet'
      ? Number(params.sale.totalAmount || 0)
      : Number(params.sale.walletPaid || 0);

  if (isCompleted && creditAdded > 0 && !params.customer) {
    throw new Error('Please select or quick-add a registered customer for Credit / Debt sales.');
  }
  if (isCompleted && walletUsed > 0 && !params.customer) {
    throw new Error('Please select a registered customer to pay from Prepaid Wallet.');
  }

  const dueDays = Math.max(1, Number(params.creditDueDays || 30));
  const newDueDate = new Date(Date.now() + dueDays * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  // Use a full Firestore transaction when online so sequential receipt number + stock + credit + loyalty commit atomically.
  const runOnlineTx = async (includeSummaries: boolean): Promise<string> => {
    return runTransaction(db, async (tx) => {
      const branchSnap = await tx.get(branchRef);
      const currentSeq = branchSnap.exists()
        ? Number((branchSnap.data() as Branch).receiptSeq || 0)
        : Number(params.branch?.receiptSeq || 0);
      const nextSeq = isCompleted ? currentSeq + 1 : currentSeq;
      const finalReceiptNumber = isCompleted
        ? `${prefix}-${String(nextSeq).padStart(5, '0')}`
        : params.sale.receiptNumber;

      // Read customer doc upfront if attached
      let liveCustomer: Customer | null = null;
      const custRef = params.customer
        ? doc(db, 'businesses', params.businessId, 'customers', params.customer.id)
        : null;
      if (isCompleted && custRef) {
        const custSnap = await tx.get(custRef);
        if (custSnap.exists()) {
          liveCustomer = custSnap.data() as Customer;
        }
      }

      // Enforce credit limit & wallet balance when online
      if (isCompleted && creditAdded > 0) {
        const cust = liveCustomer || params.customer;
        if (cust) {
          const limitAmt = Number(cust.creditLimit || 0);
          const curBal = Number(cust.creditBalance || 0);
          if (limitAmt > 0 && curBal + creditAdded > limitAmt && !params.sale.creditOverrideReason?.trim()) {
            throw new Error(
              `Credit limit exceeded (${formatKES(curBal + creditAdded)} > ${formatKES(limitAmt)}). Owner/Manager override required.`
            );
          }
        }
      }

      if (isCompleted && walletUsed > 0) {
        const cust = liveCustomer || params.customer;
        const curWallet = Number(cust?.prepaidWalletBalance || 0);
        if (curWallet < walletUsed) {
          throw new Error(
            `Insufficient prepaid wallet balance (${formatKES(curWallet)} available, ${formatKES(walletUsed)} required).`
          );
        }
      }

      // Read all product docs first (Firestore transactions require all reads before writes)
      const productSnapshots = new Map<string, Product>();
      if (isCompleted) {
        for (const item of params.sale.items) {
          if (item.isCyber) continue;
          if (productSnapshots.has(item.productId)) continue;
          const prodRef = doc(db, 'businesses', params.businessId, 'products', item.productId);
          const prodSnap = await tx.get(prodRef);
          if (prodSnap.exists()) {
            productSnapshots.set(item.productId, prodSnap.data() as Product);
          }
        }
      }

      // Check stock availability
      if (isCompleted && !params.allowNegativeStock) {
        const qtyByProduct = new Map<string, number>();
        for (const item of params.sale.items) {
          if (item.isCyber) continue;
          qtyByProduct.set(item.productId, (qtyByProduct.get(item.productId) || 0) + Number(item.qty));
        }
        for (const [productId, needed] of qtyByProduct.entries()) {
          const prod = productSnapshots.get(productId) || params.productsMap.get(productId);
          if (prod && Number(prod.stockQty) < needed) {
            throw new Error(`Not enough stock for ${prod.name} (${prod.stockQty} ${prod.unit} left).`);
          }
        }
      }

      const salePayload = sanitizeSalePayload({
        ...params.sale,
        receiptNumber: finalReceiptNumber,
        creditDueDate: creditAdded > 0 ? params.sale.creditDueDate || newDueDate : params.sale.creditDueDate || '',
        summaryPending: isCompleted && !includeSummaries,
      });

      if (params.resumeHeldSaleId) {
        tx.update(doc(db, 'businesses', params.businessId, 'sales', params.resumeHeldSaleId), {
          receiptNumber: finalReceiptNumber,
          items: salePayload.items,
          subtotal: salePayload.subtotal,
          discountTotal: salePayload.discountTotal,
          vatAmount: salePayload.vatAmount,
          totalAmount: salePayload.totalAmount,
          profitTotal: salePayload.profitTotal,
          paymentMethod: salePayload.paymentMethod,
          paymentSplit: salePayload.paymentSplit,
          mpesaRef: salePayload.mpesaRef,
          amountPaid: salePayload.amountPaid,
          changeGiven: salePayload.changeGiven,
          customerId: salePayload.customerId,
          customerName: salePayload.customerName,
          status: salePayload.status,
          voidReason: salePayload.voidReason,
          voidedBy: salePayload.voidedBy,
          loyaltyPointsEarned: Number(salePayload.loyaltyPointsEarned || 0),
          loyaltyPointsRedeemed: Number(salePayload.loyaltyPointsRedeemed || 0),
          loyaltyDiscount: Number(salePayload.loyaltyDiscount || 0),
          creditDueDate: salePayload.creditDueDate || '',
          creditOverrideReason: salePayload.creditOverrideReason || '',
          walletPaid: Number(salePayload.walletPaid || 0),
          promotionName: (salePayload.promotionName || '').slice(0, 80),
          summaryPending: Boolean(salePayload.summaryPending),
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(saleRef, {
          ...salePayload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      if (isCompleted) {
        if (branchSnap.exists()) {
          tx.update(branchRef, {
            receiptSeq: nextSeq,
            updatedAt: serverTimestamp(),
          });
        }

        // Write normalized saleItems + deduct stock + record stockMovements
        for (let idx = 0; idx < salePayload.items.length; idx++) {
          const item = salePayload.items[idx];
          const itemId = `${salePayload.id}_i${idx + 1}`;
          tx.set(doc(db, 'businesses', params.businessId, 'saleItems', itemId), {
            id: itemId,
            businessId: params.businessId,
            branchId: salePayload.branchId,
            saleId: salePayload.id,
            receiptNumber: finalReceiptNumber,
            productId: item.productId,
            name: item.name.slice(0, 150),
            qty: Number(item.qty),
            unitPrice: Number(item.unitPrice),
            buyingPrice: Number(item.buyingPrice),
            discount: Number(item.discount || 0),
            total: Number(item.total),
            unit: (item.unit || 'pcs').slice(0, 30),
            isCyber: Boolean(item.isCyber),
            cashierUid: salePayload.cashierUid,
            createdAt: serverTimestamp(),
          });

          if (!item.isCyber) {
            const product = productSnapshots.get(item.productId) || params.productsMap.get(item.productId);
            if (product) {
              const prevQty = Number(product.stockQty);
              const nextQty = Number((prevQty - Number(item.qty)).toFixed(3));
              productSnapshots.set(item.productId, { ...product, stockQty: nextQty });

              tx.update(doc(db, 'businesses', params.businessId, 'products', product.id), {
                stockQty: nextQty,
                updatedAt: serverTimestamp(),
              });

              const movId = generateId('mov');
              tx.set(doc(db, 'businesses', params.businessId, 'stockMovements', movId), {
                id: movId,
                businessId: params.businessId,
                branchId: salePayload.branchId,
                productId: product.id,
                productName: product.name.slice(0, 150),
                type: 'sale',
                qtyChange: -Number(item.qty),
                previousQty: prevQty,
                newQty: nextQty,
                reason: `POS Sale ${finalReceiptNumber}`,
                referenceId: salePayload.id,
                userId: salePayload.cashierUid,
                userName: salePayload.cashierName.slice(0, 120),
                createdAt: serverTimestamp(),
              });
            }
          }
        }

        if (custRef && (liveCustomer || params.customer)) {
          const cust = liveCustomer || params.customer!;
          const curSpent = Number(cust.totalSpent || 0);
          const curBal = Number(cust.creditBalance || 0);
          const curPts = Number(cust.loyaltyPoints || 0);
          const redeemed = Math.min(curPts, Math.max(0, Number(salePayload.loyaltyPointsRedeemed || 0)));
          const earned = Math.max(0, Number(salePayload.loyaltyPointsEarned || 0));
          const nextPts = Math.max(0, curPts - redeemed + earned);

          const custUpdates: Record<string, unknown> = {
            totalSpent: Number((curSpent + Number(salePayload.totalAmount)).toFixed(2)),
            creditBalance: Number((curBal + creditAdded).toFixed(2)),
            loyaltyPoints: nextPts,
            updatedAt: serverTimestamp(),
          };
          if (walletUsed > 0) {
            const curWallet = Number(cust.prepaidWalletBalance || 0);
            const nextWallet = Math.max(0, Number((curWallet - walletUsed).toFixed(2)));
            custUpdates.prepaidWalletBalance = nextWallet;
            const wtxId = generateId('wtx');
            tx.set(doc(db, 'businesses', params.businessId, 'walletTransactions', wtxId), {
              id: wtxId,
              businessId: params.businessId,
              branchId: salePayload.branchId,
              customerId: cust.id,
              customerName: cust.name.slice(0, 120),
              type: 'spend',
              amount: walletUsed,
              balanceAfter: nextWallet,
              method: 'wallet',
              reference: finalReceiptNumber,
              sessionId: params.cyberSessionId || '',
              saleId: salePayload.id,
              notes: `Receipt ${finalReceiptNumber}`,
              recordedBy: salePayload.cashierUid,
              recordedByName: salePayload.cashierName.slice(0, 120),
              createdAt: serverTimestamp(),
            });
          }
          if (creditAdded > 0) {
            const existingDue = cust.creditDueDate || '';
            const targetDue = salePayload.creditDueDate || newDueDate;
            custUpdates.lastCreditSaleAt = new Date().toISOString().slice(0, 10);
            custUpdates.creditDueDate =
              curBal > 0 && existingDue && existingDue < targetDue ? existingDue : targetDue;
          }
          tx.update(custRef, custUpdates);
        }

        if (includeSummaries) {
          const mergedProdMap = new Map(params.productsMap);
          for (const [k, v] of productSnapshots.entries()) mergedProdMap.set(k, v);
          writeSaleSummaryMutations({
            mergeSet: (r, d) => tx.set(r, d, { merge: true }),
            businessId: params.businessId,
            sale: salePayload,
            productsMap: mergedProdMap,
            direction: 1,
            timezone: params.timezone,
          });
        }
      }

      return finalReceiptNumber;
    });
  };

  // Offline-safe atomic writeBatch fallback using Firestore persistent local cache
  const runOfflineBatch = async (includeSummaries = true): Promise<string> => {
    if (isCompleted && creditAdded > 0 && params.customer) {
      const limitAmt = Number(params.customer.creditLimit || 0);
      const curBal = Number(params.customer.creditBalance || 0);
      if (limitAmt > 0 && curBal + creditAdded > limitAmt && !params.sale.creditOverrideReason?.trim()) {
        throw new Error(
          `Credit limit exceeded (${formatKES(curBal + creditAdded)} > ${formatKES(limitAmt)}). Owner/Manager override required.`
        );
      }
    }
    if (isCompleted && walletUsed > 0 && params.customer) {
      const curWallet = Number(params.customer.prepaidWalletBalance || 0);
      if (curWallet < walletUsed) {
        throw new Error(
          `Insufficient prepaid wallet balance (${formatKES(curWallet)} available, ${formatKES(walletUsed)} required).`
        );
      }
    }

    if (isCompleted && !params.allowNegativeStock) {
      const qtyByProduct = new Map<string, number>();
      for (const item of params.sale.items) {
        if (item.isCyber) continue;
        qtyByProduct.set(item.productId, (qtyByProduct.get(item.productId) || 0) + Number(item.qty));
      }
      for (const [productId, needed] of qtyByProduct.entries()) {
        const prod = params.productsMap.get(productId);
        if (prod && Number(prod.stockQty) < needed) {
          throw new Error(`Not enough stock for ${prod.name} (${prod.stockQty} ${prod.unit} left).`);
        }
      }
    }

    const finalReceiptNumber = isCompleted
      ? nextDeviceReceiptNumber(params.businessId, params.sale.branchId, params.branch, params.branchIndex ?? 0)
      : params.sale.receiptNumber;

    const batch = writeBatch(db);
    const salePayload = sanitizeSalePayload({
      ...params.sale,
      receiptNumber: finalReceiptNumber,
      creditDueDate: creditAdded > 0 ? params.sale.creditDueDate || newDueDate : params.sale.creditDueDate || '',
      summaryPending: isCompleted && !includeSummaries,
    });

    if (params.resumeHeldSaleId) {
      batch.update(doc(db, 'businesses', params.businessId, 'sales', params.resumeHeldSaleId), {
        receiptNumber: finalReceiptNumber,
        items: salePayload.items,
        subtotal: salePayload.subtotal,
        discountTotal: salePayload.discountTotal,
        vatAmount: salePayload.vatAmount,
        totalAmount: salePayload.totalAmount,
        profitTotal: salePayload.profitTotal,
        paymentMethod: salePayload.paymentMethod,
        paymentSplit: salePayload.paymentSplit,
        mpesaRef: salePayload.mpesaRef,
        amountPaid: salePayload.amountPaid,
        changeGiven: salePayload.changeGiven,
        customerId: salePayload.customerId,
        customerName: salePayload.customerName,
        status: salePayload.status,
        voidReason: salePayload.voidReason,
        voidedBy: salePayload.voidedBy,
        loyaltyPointsEarned: Number(salePayload.loyaltyPointsEarned || 0),
        loyaltyPointsRedeemed: Number(salePayload.loyaltyPointsRedeemed || 0),
        loyaltyDiscount: Number(salePayload.loyaltyDiscount || 0),
        creditDueDate: salePayload.creditDueDate || '',
        creditOverrideReason: salePayload.creditOverrideReason || '',
        walletPaid: Number(salePayload.walletPaid || 0),
        promotionName: (salePayload.promotionName || '').slice(0, 80),
        summaryPending: Boolean(salePayload.summaryPending),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(saleRef, {
        ...salePayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    if (isCompleted) {
      if (params.branch) {
        batch.update(branchRef, {
          receiptSeq: increment(1),
          updatedAt: serverTimestamp(),
        });
      }

      for (let idx = 0; idx < salePayload.items.length; idx++) {
        const item = salePayload.items[idx];
        const itemId = `${salePayload.id}_i${idx + 1}`;
        batch.set(doc(db, 'businesses', params.businessId, 'saleItems', itemId), {
          id: itemId,
          businessId: params.businessId,
          branchId: salePayload.branchId,
          saleId: salePayload.id,
          receiptNumber: finalReceiptNumber,
          productId: item.productId,
          name: item.name.slice(0, 150),
          qty: Number(item.qty),
          unitPrice: Number(item.unitPrice),
          buyingPrice: Number(item.buyingPrice),
          discount: Number(item.discount || 0),
          total: Number(item.total),
          unit: (item.unit || 'pcs').slice(0, 30),
          isCyber: Boolean(item.isCyber),
          cashierUid: salePayload.cashierUid,
          createdAt: serverTimestamp(),
        });

        if (!item.isCyber) {
          const product = params.productsMap.get(item.productId);
          if (product) {
            batch.update(doc(db, 'businesses', params.businessId, 'products', product.id), {
              stockQty: increment(-Number(item.qty)),
              updatedAt: serverTimestamp(),
            });
            const movId = generateId('mov');
            batch.set(doc(db, 'businesses', params.businessId, 'stockMovements', movId), {
              id: movId,
              businessId: params.businessId,
              branchId: salePayload.branchId,
              productId: product.id,
              productName: product.name.slice(0, 150),
              type: 'sale',
              qtyChange: -Number(item.qty),
              previousQty: Number(product.stockQty),
              newQty: Number((Number(product.stockQty) - Number(item.qty)).toFixed(3)),
              reason: `POS Sale ${finalReceiptNumber}`,
              referenceId: salePayload.id,
              userId: salePayload.cashierUid,
              userName: salePayload.cashierName.slice(0, 120),
              createdAt: serverTimestamp(),
            });
          }
        }
      }

      if (params.customer) {
        const earned = Math.max(0, Number(salePayload.loyaltyPointsEarned || 0));
        const redeemed = Math.max(0, Number(salePayload.loyaltyPointsRedeemed || 0));
        const custUpdates: Record<string, unknown> = {
          totalSpent: increment(Number(salePayload.totalAmount)),
          creditBalance: increment(creditAdded),
          loyaltyPoints: increment(earned - redeemed),
          updatedAt: serverTimestamp(),
        };
        if (walletUsed > 0) {
          const curWallet = Number(params.customer.prepaidWalletBalance || 0);
          const nextWallet = Math.max(0, Number((curWallet - walletUsed).toFixed(2)));
          custUpdates.prepaidWalletBalance = increment(-walletUsed);
          const wtxId = generateId('wtx');
          batch.set(doc(db, 'businesses', params.businessId, 'walletTransactions', wtxId), {
            id: wtxId,
            businessId: params.businessId,
            branchId: salePayload.branchId,
            customerId: params.customer.id,
            customerName: params.customer.name.slice(0, 120),
            type: 'spend',
            amount: walletUsed,
            balanceAfter: nextWallet,
            method: 'wallet',
            reference: finalReceiptNumber,
            sessionId: params.cyberSessionId || '',
            saleId: salePayload.id,
            notes: `Receipt ${finalReceiptNumber}`,
            recordedBy: salePayload.cashierUid,
            recordedByName: salePayload.cashierName.slice(0, 120),
            createdAt: serverTimestamp(),
          });
        }
        if (creditAdded > 0) {
          const curBal = Number(params.customer.creditBalance || 0);
          const existingDue = params.customer.creditDueDate || '';
          const targetDue = salePayload.creditDueDate || newDueDate;
          custUpdates.lastCreditSaleAt = new Date().toISOString().slice(0, 10);
          custUpdates.creditDueDate =
            curBal > 0 && existingDue && existingDue < targetDue ? existingDue : targetDue;
        }
        batch.update(doc(db, 'businesses', params.businessId, 'customers', params.customer.id), custUpdates);
      }

      if (includeSummaries) {
        writeSaleSummaryMutations({
          mergeSet: (r, d) => batch.set(r, d, { merge: true }),
          businessId: params.businessId,
          sale: salePayload,
          productsMap: params.productsMap,
          direction: 1,
          timezone: params.timezone,
        });
      }
    }

    notifyPendingWrite(1);
    await batch.commit();
    return finalReceiptNumber;
  };

  let summaryPending = false;
  try {
    let receiptNumber = '';
    if (typeof navigator !== 'undefined' && navigator.onLine) {
      try {
        receiptNumber = await runOnlineTx(true);
      } catch (txErr) {
        if (isBusinessValidationError(txErr)) {
          throw txErr;
        }
        const msg = txErr instanceof Error ? txErr.message.toLowerCase() : '';
        if (msg.includes('offline') || msg.includes('unavailable') || msg.includes('network')) {
          receiptNumber = await runOfflineBatch(true);
        } else {
          // Isolate summary writes if the full transaction failed so a customer's real sale never blocks on dailyStats/dailyProductStats/dailyStaffStats.
          const errCode = extractFirestoreErrorCode(txErr);
          const refCode = generateShortErrorCode();
          console.error('[SaleTX primary attempt failed — retrying core sale without summaries]', {
            refCode,
            errCode,
            businessId: params.businessId,
            saleId: params.sale.id,
          });
          void recordClientErrorLog({
            uid: params.sale.cashierUid,
            role: params.cashierRole || 'unknown',
            businessId: params.businessId,
            route: 'pos-checkout-primary',
            message: txErr instanceof Error ? txErr.message : String(txErr),
            errorCode: errCode,
            operationType: OperationType.WRITE,
            path: `businesses/${params.businessId}/sales/${params.sale.id}`,
            shortRefCode: refCode,
          });

          receiptNumber = await runOnlineTx(false);
          summaryPending = isCompleted;
        }
      }
      try {
        const numPart = Number(receiptNumber.split('-')[1] || 0);
        if (numPart > 0) {
          localStorage.setItem(`sales360_seq_${params.businessId}_${params.sale.branchId}`, String(numPart));
        }
      } catch {
        // ignore
      }
    } else {
      receiptNumber = await runOfflineBatch(true);
    }

    // Non-critical metadata update isolated from the atomic sale commit so legacy business doc validation never aborts a sale.
    if (isCompleted) {
      void recordBusinessActivity(params.businessId, 'lastSaleAt');
      void updateDoc(doc(db, 'businesses', params.businessId), {
        lastSaleAt: new Date().toISOString(),
        updatedAt: serverTimestamp(),
      }).catch(() => {});

      // If summary writes were deferred, attempt an immediate non-blocking background sync.
      if (summaryPending) {
        void retryPendingSaleSummaries({
          businessId: params.businessId,
          sales: [
            {
              ...params.sale,
              receiptNumber,
              summaryPending: true,
              createdAt: null,
              updatedAt: null,
            },
          ],
          productsMap: params.productsMap,
          timezone: params.timezone,
        })
          .then((fixedCount) => {
            if (fixedCount > 0) summaryPending = false;
          })
          .catch(() => {});
      }
    }

    if (isCompleted && params.sale.creditOverrideReason?.trim()) {
      void logAudit(
        params.businessId,
        params.sale.cashierUid,
        params.sale.cashierName,
        'CREDIT_LIMIT_OVERRIDE',
        'sale',
        params.sale.id,
        `Override for ${params.sale.customerName} (${receiptNumber}, +${formatKES(creditAdded)}): ${params.sale.creditOverrideReason}`
      ).catch(() => {});
    }

    return { receiptNumber, summaryPending };
  } catch (err) {
    if (isBusinessValidationError(err)) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `businesses/${params.businessId}/sales/${params.sale.id}`);
  }
}

export async function voidSaleTransaction(params: {
  businessId: string;
  sale: Sale;
  reason: string;
  actorUid: string;
  actorName: string;
  productsMap: Map<string, Product>;
  customer?: Customer | null;
  timezone?: string;
}): Promise<void> {
  const batch = writeBatch(db);
  const saleRef = doc(db, 'businesses', params.businessId, 'sales', params.sale.id);
  batch.update(saleRef, {
    status: 'voided',
    voidReason: params.reason.slice(0, 240),
    voidedBy: params.actorUid,
    updatedAt: serverTimestamp(),
  });

  if (params.sale.status === 'completed') {
    for (const item of params.sale.items) {
      if (item.isCyber) continue;
      const product = params.productsMap.get(item.productId);
      if (product) {
        batch.update(doc(db, 'businesses', params.businessId, 'products', product.id), {
          stockQty: increment(Number(item.qty)),
          updatedAt: serverTimestamp(),
        });
        const movId = generateId('mov');
        batch.set(doc(db, 'businesses', params.businessId, 'stockMovements', movId), {
          id: movId,
          businessId: params.businessId,
          branchId: params.sale.branchId,
          productId: product.id,
          productName: product.name.slice(0, 150),
          type: 'void',
          qtyChange: Number(item.qty),
          previousQty: Number(product.stockQty),
          newQty: Number(product.stockQty) + Number(item.qty),
          reason: `Void ${params.sale.receiptNumber}: ${params.reason}`.slice(0, 240),
          referenceId: params.sale.id,
          userId: params.actorUid,
          userName: params.actorName.slice(0, 120),
          createdAt: serverTimestamp(),
        });
      }
    }

    if (params.sale.customerId && params.customer) {
      const creditReversed =
        params.sale.paymentMethod === 'credit'
          ? Number(params.sale.totalAmount || 0)
          : Number(params.sale.paymentSplit?.credit || 0);
      const netPtsDelta =
        Number(params.sale.loyaltyPointsEarned || 0) - Number(params.sale.loyaltyPointsRedeemed || 0);
      const nextSpent = Math.max(0, Number(params.customer.totalSpent || 0) - Number(params.sale.totalAmount || 0));
      const nextCredit = Math.max(0, Number(params.customer.creditBalance || 0) - creditReversed);
      const nextPts = Math.max(0, Number(params.customer.loyaltyPoints || 0) - netPtsDelta);

      batch.update(doc(db, 'businesses', params.businessId, 'customers', params.sale.customerId), {
        totalSpent: Number(nextSpent.toFixed(2)),
        creditBalance: Number(nextCredit.toFixed(2)),
        loyaltyPoints: nextPts,
        ...(nextCredit === 0 ? { creditDueDate: '' } : {}),
        updatedAt: serverTimestamp(),
      });
    }

    const tz = params.timezone || DEFAULT_BUSINESS_TIMEZONE;
    const dateIso = getBusinessDateISO(params.sale.clientTimestamp, tz);
    const compactDate = toCompactDateKey(dateIso);
    const branchKey = sanitizeStatDocKeyPart(params.sale.branchId);
    const dailyStatId = `${branchKey}_${compactDate}`.slice(0, 128);
    const staffStatId = `${branchKey}_${compactDate}_${sanitizeStatDocKeyPart(params.sale.cashierUid)}`.slice(0, 128);

    let dailyExists = true;
    let staffExists = true;
    if (typeof navigator === 'undefined' || navigator.onLine) {
      try {
        const [dSnap, sSnap] = await Promise.all([
          getDoc(doc(db, 'businesses', params.businessId, 'dailyStats', dailyStatId)),
          getDoc(doc(db, 'businesses', params.businessId, 'dailyStaffStats', staffStatId)),
        ]);
        dailyExists = dSnap.exists();
        staffExists = sSnap.exists();
      } catch {
        // fallback gracefully if offline cache miss
      }
    }

    if (dailyExists && staffExists) {
      writeSaleSummaryMutations({
        mergeSet: (r, d) => batch.set(r, d, { merge: true }),
        businessId: params.businessId,
        sale: params.sale,
        productsMap: params.productsMap,
        direction: -1,
        timezone: params.timezone,
        countAsVoid: true,
      });
    } else {
      const totalAmt = Number(params.sale.totalAmount || 0);
      writeDailyStatDelta({
        mergeSet: (r, d) => batch.set(r, d, { merge: true }),
        businessId: params.businessId,
        branchId: params.sale.branchId,
        dateIso,
        deltas: { voidsCount: 1, voidsTotal: totalAmt },
      });
      writeDailyStaffDelta({
        mergeSet: (r, d) => batch.set(r, d, { merge: true }),
        businessId: params.businessId,
        branchId: params.sale.branchId,
        dateIso,
        uid: params.sale.cashierUid,
        staffName: params.sale.cashierName,
        deltas: { voidsCount: 1, voidsTotal: totalAmt },
      });
    }
  }

  try {
    notifyPendingWrite(1);
    await batch.commit();
    await logAudit(
      params.businessId,
      params.actorUid,
      params.actorName,
      'VOID_SALE',
      'sale',
      params.sale.id,
      `Voided ${params.sale.receiptNumber} (${params.sale.totalAmount} KES): ${params.reason}`
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `businesses/${params.businessId}/sales/${params.sale.id}`);
  }
}

export async function recordCustomerDebtPayment(params: {
  businessId: string;
  branchId: string;
  customer: Customer;
  amount: number;
  method: 'cash' | 'mpesa' | 'card';
  mpesaRef: string;
  notes: string;
  recordedBy: string;
  recordedByName: string;
  timezone?: string;
}): Promise<{ payment: DebtPayment; previousBalance: number; newBalance: number }> {
  const payId = generateId('debt');
  const receiptNumber = `DPAY-${getDeviceCode()}-${Date.now().toString().slice(-6)}`;
  const previousBalance = Number(params.customer.creditBalance || 0);
  const newBalance = Math.max(0, Number((previousBalance - Number(params.amount)).toFixed(2)));

  const batch = writeBatch(db);
  const paymentDoc: Omit<DebtPayment, 'createdAt'> = {
    id: payId,
    businessId: params.businessId,
    branchId: params.branchId,
    customerId: params.customer.id,
    customerName: params.customer.name.slice(0, 120),
    amount: Number(params.amount),
    method: params.method,
    mpesaRef: params.mpesaRef.slice(0, 40),
    notes: params.notes.slice(0, 240),
    recordedBy: params.recordedBy,
    recordedByName: params.recordedByName.slice(0, 120),
    receiptNumber,
  };

  batch.set(doc(db, 'businesses', params.businessId, 'debtPayments', payId), {
    ...paymentDoc,
    createdAt: serverTimestamp(),
  });
  batch.update(doc(db, 'businesses', params.businessId, 'customers', params.customer.id), {
    creditBalance: newBalance,
    ...(newBalance === 0 ? { creditDueDate: '' } : {}),
    updatedAt: serverTimestamp(),
  });
  writeDailyStatDelta({
    mergeSet: (r, d) => batch.set(r, d, { merge: true }),
    businessId: params.businessId,
    branchId: params.branchId,
    dateIso: getBusinessDateISO(new Date(), params.timezone),
    deltas: { debtPaymentsTotal: Number(params.amount) },
  });

  try {
    notifyPendingWrite(1);
    await batch.commit();
    await logAudit(
      params.businessId,
      params.recordedBy,
      params.recordedByName,
      'DEBT_PAYMENT',
      'customer',
      params.customer.id,
      `${params.customer.name} paid ${formatKES(Number(params.amount))} via ${params.method.toUpperCase()} (${receiptNumber}). Balance: ${formatKES(previousBalance)} -> ${formatKES(newBalance)}`
    );
    return {
      payment: { ...paymentDoc, createdAt: null },
      previousBalance,
      newBalance,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${params.businessId}/debtPayments/${payId}`);
  }
}

export async function saveCustomer(
  businessId: string,
  data: Omit<Customer, 'id' | 'businessId' | 'totalSpent' | 'creditBalance' | 'createdAt' | 'updatedAt'> & {
    id?: string;
    active?: boolean;
  },
  options?: {
    isUpdate?: boolean;
    existingCustomers?: Customer[];
    actorUid?: string;
    actorName?: string;
    previousCustomer?: Customer | null;
  }
): Promise<string> {
  const normalizedPhone = normalizeKenyanPhone(data.phone);
  if (!normalizedPhone) {
    throw new Error('Enter a valid Kenyan phone number (07XX or 01XX)');
  }

  const id = data.id || generateId('cust');

  // Uniqueness check across business customers
  if (options?.existingCustomers?.some((c) => c.id !== id && normalizeKenyanPhone(c.phone) === normalizedPhone)) {
    throw new Error('A customer with this phone number already exists.');
  }
  try {
    const dupSnap = await getDocs(
      query(collection(db, 'businesses', businessId, 'customers'), where('phone', '==', normalizedPhone), limit(5))
    );
    if (dupSnap.docs.some((d) => d.id !== id)) {
      throw new Error('A customer with this phone number already exists.');
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('already exists')) throw err;
  }

  const creditLimitVal = Math.max(0, Number(data.creditLimit ?? 0));
  const custRef = doc(db, 'businesses', businessId, 'customers', id);
  let shouldUpdate = options?.isUpdate ?? Boolean(options?.previousCustomer);
  if (options?.isUpdate === undefined && !options?.previousCustomer && data.id) {
    try {
      shouldUpdate = (await getDoc(custRef)).exists();
    } catch {
      shouldUpdate = false;
    }
  }

  try {
    notifyPendingWrite(1);
    if (shouldUpdate) {
      await updateDoc(custRef, {
        name: data.name.slice(0, 120),
        phone: normalizedPhone,
        email: data.email.slice(0, 200),
        address: (data.address || '').slice(0, 200),
        notes: data.notes.slice(0, 500),
        creditLimit: creditLimitVal,
        active: data.active ?? true,
        updatedAt: serverTimestamp(),
      });
      if (
        options?.actorUid &&
        options?.actorName &&
        options?.previousCustomer &&
        Number(options.previousCustomer.creditLimit ?? 0) !== creditLimitVal
      ) {
        await logAudit(
          businessId,
          options.actorUid,
          options.actorName,
          'CUSTOMER_CREDIT_LIMIT',
          'customer',
          id,
          `${data.name}: credit limit ${formatKES(Number(options.previousCustomer.creditLimit ?? 0))} -> ${formatKES(creditLimitVal)}`
        );
      }
    } else {
      await setDoc(custRef, {
        id,
        businessId,
        branchId: data.branchId,
        name: data.name.slice(0, 120),
        phone: normalizedPhone,
        email: data.email.slice(0, 200),
        address: (data.address || '').slice(0, 200),
        notes: data.notes.slice(0, 500),
        creditLimit: creditLimitVal,
        loyaltyPoints: Number(data.loyaltyPoints ?? 0),
        totalSpent: 0,
        creditBalance: 0,
        creditDueDate: '',
        lastCreditSaleAt: '',
        active: data.active ?? true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${businessId}/customers/${id}`);
  }
}

export async function saveSupplier(
  businessId: string,
  data: Omit<Supplier, 'id' | 'businessId' | 'balanceOwed' | 'createdAt' | 'updatedAt'> & {
    id?: string;
    balanceOwed?: number;
  },
  options?: { isUpdate?: boolean }
): Promise<string> {
  const id = data.id || generateId('sup');
  const supRef = doc(db, 'businesses', businessId, 'suppliers', id);
  let shouldUpdate = options?.isUpdate ?? false;
  if (options?.isUpdate === undefined && data.id) {
    try {
      shouldUpdate = (await getDoc(supRef)).exists();
    } catch {
      shouldUpdate = false;
    }
  }
  try {
    notifyPendingWrite(1);
    if (shouldUpdate) {
      await updateDoc(supRef, {
        name: data.name.slice(0, 150),
        contactPerson: (data.contactPerson || '').slice(0, 120),
        phone: data.phone.slice(0, 30),
        email: data.email.slice(0, 200),
        location: data.location.slice(0, 200),
        productsSupplied: (data.productsSupplied || '').slice(0, 240),
        paymentTerms: (data.paymentTerms || '').slice(0, 120),
        notes: data.notes.slice(0, 500),
        balanceOwed: Math.max(0, Number(data.balanceOwed ?? 0)),
        active: data.active ?? true,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(supRef, {
        id,
        businessId,
        name: data.name.slice(0, 150),
        contactPerson: (data.contactPerson || '').slice(0, 120),
        phone: data.phone.slice(0, 30),
        email: data.email.slice(0, 200),
        location: data.location.slice(0, 200),
        productsSupplied: (data.productsSupplied || '').slice(0, 240),
        paymentTerms: (data.paymentTerms || '').slice(0, 120),
        notes: data.notes.slice(0, 500),
        balanceOwed: Math.max(0, Number(data.balanceOwed ?? 0)),
        active: data.active ?? true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${businessId}/suppliers/${id}`);
  }
}

export async function createPurchaseOrder(params: {
  businessId: string;
  purchase: Omit<Purchase, 'id' | 'businessId' | 'createdAt' | 'updatedAt'>;
  productsMap: Map<string, Product>;
  actorUid: string;
  actorName: string;
  timezone?: string;
}): Promise<string> {
  const id = generateId('po');
  const batch = writeBatch(db);
  const isImmediateReceive =
    params.purchase.status === 'received' || params.purchase.status === 'paid';

  const normalizedItems = params.purchase.items.map((item) => ({
    ...item,
    receivedQty: isImmediateReceive ? Number(item.qty) : Number(item.receivedQty ?? 0),
  }));

  batch.set(doc(db, 'businesses', params.businessId, 'purchases', id), {
    ...params.purchase,
    items: normalizedItems,
    id,
    businessId: params.businessId,
    expectedDate: (params.purchase.expectedDate || '').slice(0, 20),
    updateBuyingPrices: Boolean(params.purchase.updateBuyingPrices),
    receivedBy: isImmediateReceive ? params.actorName.slice(0, 120) : '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  if (isImmediateReceive) {
    const unpaid = Math.max(0, Number(params.purchase.totalAmount) - Number(params.purchase.amountPaid));
    if (unpaid > 0) {
      batch.update(doc(db, 'businesses', params.businessId, 'suppliers', params.purchase.supplierId), {
        balanceOwed: increment(unpaid),
        updatedAt: serverTimestamp(),
      });
    }

    let movementCount = 0;
    for (const item of normalizedItems) {
      const prod = params.productsMap.get(item.productId);
      if (prod) {
        movementCount += 1;
        const prodUpdate: Record<string, unknown> = {
          stockQty: increment(Number(item.qty)),
          updatedAt: serverTimestamp(),
        };
        if (params.purchase.updateBuyingPrices) {
          prodUpdate.buyingPrice = Number(item.unitCost);
        }
        batch.update(doc(db, 'businesses', params.businessId, 'products', prod.id), prodUpdate);

        const movId = generateId('mov');
        batch.set(doc(db, 'businesses', params.businessId, 'stockMovements', movId), {
          id: movId,
          businessId: params.businessId,
          branchId: params.purchase.branchId,
          productId: prod.id,
          productName: prod.name.slice(0, 150),
          type: 'in',
          qtyChange: Number(item.qty),
          previousQty: Number(prod.stockQty),
          newQty: Number(prod.stockQty) + Number(item.qty),
          reason: `Goods Received ${params.purchase.poNumber}`,
          referenceId: id,
          userId: params.actorUid,
          userName: params.actorName.slice(0, 120),
          createdAt: serverTimestamp(),
        });
      }
    }
    if (movementCount > 0) {
      writeDailyStatDelta({
        mergeSet: (r, d) => batch.set(r, d, { merge: true }),
        businessId: params.businessId,
        branchId: params.purchase.branchId,
        dateIso: getBusinessDateISO(params.purchase.receivedDate || new Date(), params.timezone),
        deltas: { stockMovementsCount: movementCount },
      });
    }
  }

  try {
    notifyPendingWrite(1);
    await batch.commit();
    await logAudit(
      params.businessId,
      params.actorUid,
      params.actorName,
      isImmediateReceive ? 'GOODS_RECEIVED' : 'PURCHASE_ORDER_CREATED',
      'purchase',
      id,
      `${params.purchase.poNumber} · ${params.purchase.supplierName} (${formatKES(params.purchase.totalAmount)}, status=${params.purchase.status})`
    );
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${params.businessId}/purchases/${id}`);
  }
}

export async function receivePurchaseOrder(params: {
  businessId: string;
  purchase: Purchase;
  productsMap: Map<string, Product>;
  actorUid: string;
  actorName: string;
  receivedLines?: Array<{ productId: string; receiveNowQty: number; unitCost: number }>;
  amountPaidNow?: number;
  updateBuyingPrices?: boolean;
  timezone?: string;
}): Promise<void> {
  const batch = writeBatch(db);
  const receiveMap = new Map<string, { qty: number; unitCost: number }>();
  if (params.receivedLines) {
    for (const line of params.receivedLines) {
      receiveMap.set(line.productId, {
        qty: Math.max(0, Number(line.receiveNowQty || 0)),
        unitCost: Math.max(0, Number(line.unitCost || 0)),
      });
    }
  }

  let receivedValueNow = 0;
  const updatedItems = params.purchase.items.map((item) => {
    const prevRec = Number(item.receivedQty ?? 0);
    const remaining = Math.max(0, Number(item.qty) - prevRec);
    const lineSpec = receiveMap.get(item.productId);
    const receiveNow = params.receivedLines ? Math.min(remaining, lineSpec?.qty ?? 0) : remaining;
    const unitCost = lineSpec ? lineSpec.unitCost : Number(item.unitCost);
    receivedValueNow += receiveNow * unitCost;
    return {
      ...item,
      unitCost,
      receivedQty: prevRec + receiveNow,
      total: Number(item.qty) * unitCost,
    };
  });

  const allReceived = updatedItems.every((i) => Number(i.receivedQty || 0) >= Number(i.qty));
  const nextAmountPaid = Number(params.purchase.amountPaid || 0) + Math.max(0, Number(params.amountPaidNow || 0));
  const nextTotal = updatedItems.reduce((s, i) => s + i.total, 0);
  const nextStatus: PurchaseStatus = allReceived ? 'received' : 'partially_received';

  batch.update(doc(db, 'businesses', params.businessId, 'purchases', params.purchase.id), {
    items: updatedItems,
    totalAmount: nextTotal,
    amountPaid: nextAmountPaid,
    status: nextStatus,
    receivedDate: getBusinessDateISO(new Date(), params.timezone),
    updateBuyingPrices: Boolean(params.updateBuyingPrices),
    receivedBy: params.actorName.slice(0, 120),
    updatedAt: serverTimestamp(),
  });

  let movementCount = 0;
  for (let idx = 0; idx < params.purchase.items.length; idx++) {
    const orig = params.purchase.items[idx];
    const upd = updatedItems[idx];
    const receiveNow = Number(upd.receivedQty || 0) - Number(orig.receivedQty || 0);
    if (receiveNow <= 0) continue;

    const prod = params.productsMap.get(orig.productId);
    if (prod) {
      movementCount += 1;
      const prodUpdates: Record<string, unknown> = {
        stockQty: increment(receiveNow),
        updatedAt: serverTimestamp(),
      };
      if (params.updateBuyingPrices) {
        prodUpdates.buyingPrice = Number(upd.unitCost);
      }
      batch.update(doc(db, 'businesses', params.businessId, 'products', prod.id), prodUpdates);

      const movId = generateId('mov');
      batch.set(doc(db, 'businesses', params.businessId, 'stockMovements', movId), {
        id: movId,
        businessId: params.businessId,
        branchId: params.purchase.branchId,
        productId: prod.id,
        productName: prod.name.slice(0, 150),
        type: 'in',
        qtyChange: receiveNow,
        previousQty: Number(prod.stockQty),
        newQty: Number(prod.stockQty) + receiveNow,
        reason: `PO Received ${params.purchase.poNumber}`,
        referenceId: params.purchase.id,
        userId: params.actorUid,
        userName: params.actorName.slice(0, 120),
        createdAt: serverTimestamp(),
      });
    }
  }
  if (movementCount > 0) {
    writeDailyStatDelta({
      mergeSet: (r, d) => batch.set(r, d, { merge: true }),
      businessId: params.businessId,
      branchId: params.purchase.branchId,
      dateIso: getBusinessDateISO(new Date(), params.timezone),
      deltas: { stockMovementsCount: movementCount },
    });
  }

  const netOwedAdded = Math.max(0, receivedValueNow - Math.max(0, Number(params.amountPaidNow || 0)));
  if (netOwedAdded > 0) {
    batch.update(doc(db, 'businesses', params.businessId, 'suppliers', params.purchase.supplierId), {
      balanceOwed: increment(netOwedAdded),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    notifyPendingWrite(1);
    await batch.commit();
    await logAudit(
      params.businessId,
      params.actorUid,
      params.actorName,
      'GOODS_RECEIVED',
      'purchase',
      params.purchase.id,
      `Received goods on ${params.purchase.poNumber} (${params.purchase.supplierName}): +${formatKES(receivedValueNow)} stock${params.updateBuyingPrices ? ' + buying prices updated' : ''}`
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `businesses/${params.businessId}/purchases/${params.purchase.id}`);
  }
}

export async function updatePurchaseOrderStatus(params: {
  businessId: string;
  purchase: Purchase;
  status: PurchaseStatus;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  try {
    notifyPendingWrite(1);
    await updateDoc(doc(db, 'businesses', params.businessId, 'purchases', params.purchase.id), {
      status: params.status,
      updatedAt: serverTimestamp(),
    });
    await logAudit(
      params.businessId,
      params.actorUid,
      params.actorName,
      'PO_STATUS_CHANGED',
      'purchase',
      params.purchase.id,
      `${params.purchase.poNumber}: ${params.purchase.status} -> ${params.status}`
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `businesses/${params.businessId}/purchases/${params.purchase.id}`);
  }
}

export async function recordSupplierPayment(params: {
  businessId: string;
  branchId?: string;
  supplier: Supplier;
  amount: number;
  method: 'cash' | 'mpesa' | 'bank';
  reference: string;
  notes: string;
  recordedBy: string;
  recordedByName: string;
  timezone?: string;
}): Promise<{ payment: SupplierPayment; previousBalance: number; newBalance: number }> {
  const payId = generateId('spay');
  const voucherNumber = `PV-${getDeviceCode()}-${Date.now().toString().slice(-6)}`;
  const previousBalance = Number(params.supplier.balanceOwed || 0);
  const newBalance = Math.max(0, Number((previousBalance - Number(params.amount)).toFixed(2)));

  const paymentDoc: Omit<SupplierPayment, 'createdAt'> = {
    id: payId,
    businessId: params.businessId,
    supplierId: params.supplier.id,
    supplierName: params.supplier.name.slice(0, 150),
    amount: Number(params.amount),
    method: params.method,
    reference: params.reference.slice(0, 60),
    notes: params.notes.slice(0, 240),
    voucherNumber,
    recordedBy: params.recordedBy,
    recordedByName: params.recordedByName.slice(0, 120),
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'businesses', params.businessId, 'supplierPayments', payId), {
    ...paymentDoc,
    createdAt: serverTimestamp(),
  });
  batch.update(doc(db, 'businesses', params.businessId, 'suppliers', params.supplier.id), {
    balanceOwed: newBalance,
    updatedAt: serverTimestamp(),
  });
  if (params.branchId) {
    writeDailyStatDelta({
      mergeSet: (r, d) => batch.set(r, d, { merge: true }),
      businessId: params.businessId,
      branchId: params.branchId,
      dateIso: getBusinessDateISO(new Date(), params.timezone),
      deltas: { supplierPaymentsTotal: Number(params.amount) },
    });
  }

  try {
    notifyPendingWrite(1);
    await batch.commit();
    await logAudit(
      params.businessId,
      params.recordedBy,
      params.recordedByName,
      'SUPPLIER_PAYMENT',
      'supplier',
      params.supplier.id,
      `Paid ${params.supplier.name} ${formatKES(Number(params.amount))} via ${params.method.toUpperCase()} (${voucherNumber}). Owed: ${formatKES(previousBalance)} -> ${formatKES(newBalance)}`
    );
    return {
      payment: { ...paymentDoc, createdAt: null },
      previousBalance,
      newBalance,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${params.businessId}/supplierPayments/${payId}`);
  }
}

export async function saveExpense(
  businessId: string,
  expense: Omit<Expense, 'id' | 'businessId' | 'createdAt' | 'updatedAt'> & { id?: string },
  actor?: { uid: string; name: string },
  options?: {
    isUpdate?: boolean;
    actorRole?: string;
    previousExpense?: Expense | null;
    timezone?: string;
  }
): Promise<string> {
  const id = expense.id || generateId('exp');
  const nextDate = getBusinessDateISO(expense.date, options?.timezone);
  const nextAmount = Number(expense.amount);
  const expRef = doc(db, 'businesses', businessId, 'expenses', id);

  let shouldUpdate = options?.isUpdate ?? Boolean(options?.previousExpense);
  if (options?.isUpdate === undefined && !options?.previousExpense && expense.id) {
    try {
      shouldUpdate = (await getDoc(expRef)).exists();
    } catch {
      shouldUpdate = false;
    }
  }

  const canSafelySubtractStat = async (branchId: string, dateIso: string, delta: number): Promise<boolean> => {
    if (delta >= 0) return true;
    const statId = `${sanitizeStatDocKeyPart(branchId)}_${toCompactDateKey(dateIso)}`.slice(0, 128);
    try {
      const snap = await getDoc(doc(db, 'businesses', businessId, 'dailyStats', statId));
      if (!snap.exists()) return false;
      const cur = Number((snap.data() as DailyStat).expensesTotal || 0);
      return cur + delta >= 0;
    } catch {
      return false;
    }
  };

  const commitExpense = async (includeSummaries: boolean): Promise<void> => {
    const batch = writeBatch(db);
    const mergeSet: MergeSetFn = (r, d) => batch.set(r, d, { merge: true });

    if (shouldUpdate) {
      batch.update(expRef, {
        category: expense.category.slice(0, 80),
        amount: nextAmount,
        date: expense.date.slice(0, 30),
        paymentMethod: expense.paymentMethod || 'cash',
        payee: (expense.payee || '').slice(0, 150),
        notes: expense.notes.slice(0, 400),
        receiptUrl: expense.receiptUrl.slice(0, 100000),
        summaryPending: !includeSummaries,
        updatedAt: serverTimestamp(),
      });

      const prev = options?.previousExpense;
      if (includeSummaries && prev) {
        const prevDate = getBusinessDateISO(prev.date, options?.timezone);
        const prevAmount = Number(prev.amount || 0);
        if (prev.branchId === expense.branchId && prevDate === nextDate) {
          const diff = nextAmount - prevAmount;
          if (diff !== 0 && (await canSafelySubtractStat(expense.branchId, nextDate, diff))) {
            writeDailyStatDelta({
              mergeSet,
              businessId,
              branchId: expense.branchId,
              dateIso: nextDate,
              deltas: { expensesTotal: diff },
            });
          }
        } else {
          if (prevAmount > 0 && (await canSafelySubtractStat(prev.branchId, prevDate, -prevAmount))) {
            writeDailyStatDelta({
              mergeSet,
              businessId,
              branchId: prev.branchId,
              dateIso: prevDate,
              deltas: { expensesTotal: -prevAmount },
            });
          }
          writeDailyStatDelta({
            mergeSet,
            businessId,
            branchId: expense.branchId,
            dateIso: nextDate,
            deltas: { expensesTotal: nextAmount },
          });
        }
      }
    } else {
      batch.set(expRef, {
        id,
        businessId,
        branchId: expense.branchId,
        category: (expense.category || 'Other').trim().slice(0, 80) || 'Other',
        amount: nextAmount,
        date: expense.date.slice(0, 30),
        paymentMethod: expense.paymentMethod || 'cash',
        payee: (expense.payee || '').slice(0, 150),
        supplierId: (expense.supplierId || '').slice(0, 128),
        recurringId: (expense.recurringId || '').slice(0, 128),
        notes: (expense.notes || '').slice(0, 400),
        receiptUrl: (expense.receiptUrl || '').slice(0, 100000),
        recordedBy: expense.recordedBy,
        recordedByName: (expense.recordedByName || 'Staff').trim().slice(0, 120) || 'Staff',
        summaryPending: !includeSummaries,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (includeSummaries) {
        writeDailyStatDelta({
          mergeSet,
          businessId,
          branchId: expense.branchId,
          dateIso: nextDate,
          deltas: { expensesTotal: nextAmount },
        });
      }
    }

    await batch.commit();
  };

  try {
    notifyPendingWrite(1);
    try {
      await commitExpense(true);
    } catch (primaryErr) {
      const code = extractFirestoreErrorCode(primaryErr);
      const msg = primaryErr instanceof Error ? primaryErr.message.toLowerCase() : '';
      const isOffline =
        code === 'unavailable' ||
        msg.includes('offline') ||
        msg.includes('unavailable') ||
        msg.includes('network');
      if (isBusinessValidationError(primaryErr) || isOffline) {
        throw primaryErr;
      }

      // Isolate dailyStats failure so saving the expense never aborts
      const refCode = generateShortErrorCode();
      void recordClientErrorLog({
        uid: actor?.uid || expense.recordedBy,
        role: options?.actorRole || 'unknown',
        businessId,
        route: 'expense-summary',
        message: primaryErr instanceof Error ? primaryErr.message : String(primaryErr),
        errorCode: code,
        operationType: OperationType.WRITE,
        path: `businesses/${businessId}/expenses/${id}`,
        shortRefCode: refCode,
      });

      await commitExpense(false);
    }

    if (shouldUpdate && actor) {
      void logAudit(
        businessId,
        actor.uid,
        actor.name,
        'EXPENSE_UPDATED',
        'expense',
        id,
        `Edited expense: ${expense.category} ${formatKES(nextAmount)} (${expense.date})`
      ).catch(() => {});
    }
    void recordBusinessActivity(businessId, 'lastExpenseAt');
    return id;
  } catch (err) {
    if (isBusinessValidationError(err)) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `businesses/${businessId}/expenses/${id}`);
  }
}

export async function deleteExpense(
  businessId: string,
  expenseId: string,
  actor?: { uid: string; name: string; summary: string },
  options?: { expense?: Expense | null; timezone?: string }
): Promise<void> {
  try {
    notifyPendingWrite(1);
    const batch = writeBatch(db);
    batch.delete(doc(db, 'businesses', businessId, 'expenses', expenseId));
    if (options?.expense) {
      const dateIso = getBusinessDateISO(options.expense.date, options.timezone);
      const amt = Number(options.expense.amount || 0);
      if (amt > 0) {
        const statId = `${sanitizeStatDocKeyPart(options.expense.branchId)}_${toCompactDateKey(dateIso)}`.slice(0, 128);
        try {
          const statSnap = await getDoc(doc(db, 'businesses', businessId, 'dailyStats', statId));
          if (statSnap.exists() && Number((statSnap.data() as DailyStat).expensesTotal || 0) >= amt) {
            writeDailyStatDelta({
              mergeSet: (r, d) => batch.set(r, d, { merge: true }),
              businessId,
              branchId: options.expense.branchId,
              dateIso,
              deltas: { expensesTotal: -amt },
            });
          }
        } catch {
          // Proceed deleting the expense doc cleanly even if dailyStats doc check failed
        }
      }
    }
    await batch.commit();
    if (actor) {
      void logAudit(
        businessId,
        actor.uid,
        actor.name,
        'EXPENSE_DELETED',
        'expense',
        expenseId,
        `Deleted expense: ${actor.summary}`
      ).catch(() => {});
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `businesses/${businessId}/expenses/${expenseId}`);
  }
}

export async function saveRecurringExpense(
  businessId: string,
  data: Omit<RecurringExpense, 'id' | 'businessId' | 'createdAt' | 'updatedAt'> & { id?: string },
  options?: { isUpdate?: boolean }
): Promise<string> {
  const id = data.id || generateId('rec');
  const recRef = doc(db, 'businesses', businessId, 'recurringExpenses', id);
  let shouldUpdate = options?.isUpdate ?? false;
  if (options?.isUpdate === undefined && data.id) {
    try {
      shouldUpdate = (await getDoc(recRef)).exists();
    } catch {
      shouldUpdate = false;
    }
  }
  try {
    notifyPendingWrite(1);
    if (shouldUpdate) {
      await updateDoc(recRef, {
        branchId: data.branchId,
        category: data.category.slice(0, 80),
        amount: Number(data.amount),
        paymentMethod: data.paymentMethod,
        payee: data.payee.slice(0, 150),
        notes: data.notes.slice(0, 400),
        frequency: data.frequency,
        nextDueDate: data.nextDueDate.slice(0, 20),
        active: data.active,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(recRef, {
        ...data,
        id,
        businessId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${businessId}/recurringExpenses/${id}`);
  }
}

export async function deleteRecurringExpense(businessId: string, recurringId: string): Promise<void> {
  try {
    notifyPendingWrite(1);
    await deleteDoc(doc(db, 'businesses', businessId, 'recurringExpenses', recurringId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `businesses/${businessId}/recurringExpenses/${recurringId}`);
  }
}

function advanceDueDate(dateStr: string, frequency: 'weekly' | 'monthly'): string {
  const d = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) {
    const fallback = new Date();
    fallback.setDate(fallback.getDate() + (frequency === 'weekly' ? 7 : 30));
    return fallback.toISOString().slice(0, 10);
  }
  if (frequency === 'weekly') {
    d.setDate(d.getDate() + 7);
  } else {
    d.setMonth(d.getMonth() + 1);
  }
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export async function confirmRecurringExpense(params: {
  businessId: string;
  recurring: RecurringExpense;
  actorUid: string;
  actorName: string;
  timezone?: string;
}): Promise<string> {
  const expId = generateId('exp');
  const today = getBusinessDateISO(new Date(), params.timezone);
  const nextDue = advanceDueDate(params.recurring.nextDueDate || today, params.recurring.frequency);

  const batch = writeBatch(db);
  batch.set(doc(db, 'businesses', params.businessId, 'expenses', expId), {
    id: expId,
    businessId: params.businessId,
    branchId: params.recurring.branchId,
    category: params.recurring.category.slice(0, 80),
    amount: Number(params.recurring.amount),
    date: today,
    paymentMethod: params.recurring.paymentMethod,
    payee: params.recurring.payee.slice(0, 150),
    supplierId: '',
    recurringId: params.recurring.id,
    notes: (params.recurring.notes || `Recurring (${params.recurring.frequency})`).slice(0, 400),
    receiptUrl: '',
    recordedBy: params.actorUid,
    recordedByName: params.actorName.slice(0, 120),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'businesses', params.businessId, 'recurringExpenses', params.recurring.id), {
    nextDueDate: nextDue,
    lastPostedDate: today,
    updatedAt: serverTimestamp(),
  });
  writeDailyStatDelta({
    mergeSet: (r, d) => batch.set(r, d, { merge: true }),
    businessId: params.businessId,
    branchId: params.recurring.branchId,
    dateIso: today,
    deltas: { expensesTotal: Number(params.recurring.amount) },
  });

  try {
    notifyPendingWrite(1);
    await batch.commit();
    await logAudit(
      params.businessId,
      params.actorUid,
      params.actorName,
      'RECURRING_EXPENSE_POSTED',
      'expense',
      expId,
      `Posted recurring ${params.recurring.category} (${formatKES(params.recurring.amount)}) -> next due ${nextDue}`
    );
    return expId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${params.businessId}/expenses/${expId}`);
  }
}

export async function saveCyberStation(
  businessId: string,
  station: Omit<CyberStation, 'id' | 'businessId' | 'createdAt' | 'updatedAt'> & { id?: string },
  options?: { isUpdate?: boolean }
): Promise<string> {
  const id = station.id || generateId('pc');
  const nextStatus = station.status || 'free';
  const offlineSince =
    nextStatus === 'offline' ? station.offlineSince || new Date().toISOString() : '';
  const stationRef = doc(db, 'businesses', businessId, 'cyberStations', id);
  let shouldUpdate = options?.isUpdate ?? false;
  if (options?.isUpdate === undefined && station.id) {
    try {
      shouldUpdate = (await getDoc(stationRef)).exists();
    } catch {
      shouldUpdate = false;
    }
  }
  try {
    notifyPendingWrite(1);
    if (shouldUpdate) {
      await updateDoc(stationRef, {
        name: station.name.slice(0, 60),
        type: station.type || 'PC',
        status: nextStatus,
        ratePerHour: Number(station.ratePerHour),
        minCharge: Number(station.minCharge),
        sortOrder: Number(station.sortOrder ?? 0),
        notes: (station.notes || '').slice(0, 240),
        offlineSince,
        active: station.active ?? true,
        currentSessionId: station.currentSessionId || '',
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(stationRef, {
        id,
        businessId,
        branchId: station.branchId,
        name: station.name.slice(0, 60),
        type: station.type || 'PC',
        status: nextStatus,
        ratePerHour: Number(station.ratePerHour),
        minCharge: Number(station.minCharge),
        sortOrder: Number(station.sortOrder ?? 0),
        notes: (station.notes || '').slice(0, 240),
        offlineSince,
        active: station.active ?? true,
        currentSessionId: station.currentSessionId || '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${businessId}/cyberStations/${id}`);
  }
}

export async function bulkCreateCyberStations(params: {
  businessId: string;
  branchId: string;
  prefix: string;
  startNum: number;
  endNum: number;
  type: CyberStationType;
  ratePerHour: number;
  minCharge: number;
  baseSortOrder?: number;
}): Promise<number> {
  const count = Math.max(0, Math.min(100, params.endNum - params.startNum + 1));
  if (count <= 0) throw new Error('End number must be greater than or equal to start number.');
  const batch = writeBatch(db);
  let order = params.baseSortOrder ?? 0;
  for (let i = params.startNum; i <= params.endNum && i < params.startNum + 100; i++) {
    const id = generateId('pc');
    order += 1;
    batch.set(doc(db, 'businesses', params.businessId, 'cyberStations', id), {
      id,
      businessId: params.businessId,
      branchId: params.branchId,
      name: `${params.prefix.trim()} ${i}`.slice(0, 60),
      type: params.type,
      status: 'free',
      ratePerHour: Number(params.ratePerHour),
      minCharge: Number(params.minCharge),
      sortOrder: order,
      notes: '',
      offlineSince: '',
      active: true,
      currentSessionId: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
  try {
    notifyPendingWrite(1);
    await batch.commit();
    return count;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${params.businessId}/cyberStations`);
  }
}

export async function reorderCyberStations(
  businessId: string,
  orderedIds: Array<{ id: string; sortOrder: number }>
): Promise<void> {
  const batch = writeBatch(db);
  for (const row of orderedIds) {
    batch.update(doc(db, 'businesses', businessId, 'cyberStations', row.id), {
      sortOrder: row.sortOrder,
      updatedAt: serverTimestamp(),
    });
  }
  try {
    notifyPendingWrite(1);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `businesses/${businessId}/cyberStations`);
  }
}

export async function setCyberStationStatus(params: {
  businessId: string;
  stationId: string;
  status: CyberStationStatus;
  notes?: string;
}): Promise<void> {
  const payload: Record<string, unknown> = {
    status: params.status,
    offlineSince: params.status === 'offline' ? new Date().toISOString() : '',
    updatedAt: serverTimestamp(),
  };
  if (params.notes !== undefined) {
    payload.notes = params.notes.slice(0, 240);
  }
  try {
    notifyPendingWrite(1);
    await updateDoc(doc(db, 'businesses', params.businessId, 'cyberStations', params.stationId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `businesses/${params.businessId}/cyberStations/${params.stationId}`);
  }
}

export async function saveCyberService(
  businessId: string,
  service: Omit<CyberService, 'id' | 'businessId' | 'createdAt' | 'updatedAt'> & { id?: string },
  options?: { isUpdate?: boolean }
): Promise<string> {
  const id = service.id || generateId('srv');
  const srvRef = doc(db, 'businesses', businessId, 'services', id);
  let shouldUpdate = options?.isUpdate ?? false;
  if (options?.isUpdate === undefined && service.id) {
    try {
      shouldUpdate = (await getDoc(srvRef)).exists();
    } catch {
      shouldUpdate = false;
    }
  }
  try {
    notifyPendingWrite(1);
    if (shouldUpdate) {
      await updateDoc(srvRef, {
        name: service.name.slice(0, 120),
        category: service.category.slice(0, 80),
        price: Number(service.price),
        unit: service.unit.slice(0, 30),
        active: service.active,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(srvRef, {
        ...service,
        id,
        businessId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${businessId}/services/${id}`);
  }
}

export async function startCyberSession(params: {
  businessId: string;
  station: CyberStation;
  session: Omit<CyberSession, 'id' | 'businessId' | 'createdAt' | 'updatedAt'>;
  voucherId?: string;
}): Promise<string> {
  const sessionId = generateId('csess');

  if (isDiagnosticModeEnabled()) {
    const diag = await runCyberSessionDiagnosticWrites({
      db,
      sessionId,
      businessId: params.businessId,
      station: params.station,
      session: params.session,
      voucherId: params.voucherId,
      actorUid: params.session.attendantUid,
      logError: recordClientErrorLog,
    });
    if (!diag.ok) {
      const firstFail = diag.steps.find((s) => !s.ok);
      throw new Error(
        firstFail
          ? `[Diagnostic] ${firstFail.step} (${firstFail.operation} ${firstFail.path}): ${firstFail.code || 'error'} — ${firstFail.message}`
          : 'Diagnostic cyber session write failed'
      );
    }
    return sessionId;
  }

  const { sessionDoc, stationUpdateDoc, voucherUpdateDoc } = buildCyberSessionCreatePayload({
    sessionId,
    businessId: params.businessId,
    station: params.station,
    session: params.session,
    voucherId: params.voucherId,
    serverTs: serverTimestamp(),
  });

  const batch = writeBatch(db);
  batch.set(doc(db, 'businesses', params.businessId, 'cyberSessions', sessionId), sessionDoc);
  batch.update(doc(db, 'businesses', params.businessId, 'cyberStations', params.station.id), stationUpdateDoc);
  if (params.voucherId && voucherUpdateDoc) {
    batch.update(doc(db, 'businesses', params.businessId, 'cyberVouchers', params.voucherId), voucherUpdateDoc);
  }

  try {
    notifyPendingWrite(1);
    await batch.commit();
    return sessionId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${params.businessId}/cyberSessions/${sessionId}`);
  }
}

export async function pauseCyberSession(params: {
  businessId: string;
  session: CyberSession;
}): Promise<void> {
  const nowIso = new Date().toISOString();
  const batch = writeBatch(db);
  batch.update(doc(db, 'businesses', params.businessId, 'cyberSessions', params.session.id), {
    status: 'paused',
    pausedAt: nowIso,
    updatedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'businesses', params.businessId, 'cyberStations', params.session.stationId), {
    status: 'paused',
    updatedAt: serverTimestamp(),
  });
  try {
    notifyPendingWrite(1);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `businesses/${params.businessId}/cyberSessions/${params.session.id}`);
  }
}

export async function resumeCyberSession(params: {
  businessId: string;
  session: CyberSession;
}): Promise<void> {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const pausedAtMs = params.session.pausedAt ? new Date(params.session.pausedAt).getTime() : nowMs;
  const addedPause = Number.isFinite(pausedAtMs) ? Math.max(0, nowMs - pausedAtMs) : 0;
  const nextTotalPausedMs = Math.max(0, Number(params.session.totalPausedMs || 0) + addedPause);

  const batch = writeBatch(db);
  batch.update(doc(db, 'businesses', params.businessId, 'cyberSessions', params.session.id), {
    status: 'active',
    pausedAt: '',
    totalPausedMs: nextTotalPausedMs,
    lastResumedAt: nowIso,
    updatedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'businesses', params.businessId, 'cyberStations', params.session.stationId), {
    status: 'in_use',
    updatedAt: serverTimestamp(),
  });
  try {
    notifyPendingWrite(1);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `businesses/${params.businessId}/cyberSessions/${params.session.id}`);
  }
}

export async function transferCyberSession(params: {
  businessId: string;
  session: CyberSession;
  fromStationId: string;
  toStation: CyberStation;
}): Promise<void> {
  const batch = writeBatch(db);
  batch.update(doc(db, 'businesses', params.businessId, 'cyberStations', params.fromStationId), {
    status: 'free',
    currentSessionId: '',
    updatedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'businesses', params.businessId, 'cyberStations', params.toStation.id), {
    status: params.session.status === 'paused' ? 'paused' : 'in_use',
    currentSessionId: params.session.id,
    offlineSince: '',
    updatedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'businesses', params.businessId, 'cyberSessions', params.session.id), {
    stationId: params.toStation.id,
    stationName: params.toStation.name.slice(0, 60),
    updatedAt: serverTimestamp(),
  });
  try {
    notifyPendingWrite(1);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `businesses/${params.businessId}/cyberSessions/${params.session.id}`);
  }
}

export async function updateCyberSessionExtras(params: {
  businessId: string;
  session: CyberSession;
  services: CyberSession['services'];
  servicesTotal: number;
  items: SaleLineItem[];
  itemsTotal: number;
  timeCost: number;
}): Promise<void> {
  const discount = Number(params.session.discount || 0);
  const totalCost = Math.max(0, Math.round(params.timeCost + params.servicesTotal + params.itemsTotal - discount));
  try {
    notifyPendingWrite(1);
    await updateDoc(doc(db, 'businesses', params.businessId, 'cyberSessions', params.session.id), {
      services: params.services,
      servicesTotal: params.servicesTotal,
      items: params.items,
      itemsTotal: params.itemsTotal,
      totalCost,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `businesses/${params.businessId}/cyberSessions/${params.session.id}`);
  }
}

export async function adjustCyberSession(params: {
  businessId: string;
  session: CyberSession;
  startedAt?: string;
  timeCost?: number;
  discount?: number;
  waiveReason?: string;
  adjustedReason: string;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const nextTimeCost = params.timeCost !== undefined ? Math.max(0, params.timeCost) : params.session.timeCost;
  const nextDiscount = params.discount !== undefined ? Math.max(0, params.discount) : Number(params.session.discount || 0);
  const nextTotal = Math.max(
    0,
    Math.round(
      nextTimeCost +
        Number(params.session.servicesTotal || 0) +
        Number(params.session.itemsTotal || 0) -
        nextDiscount
    )
  );
  const updates: Record<string, unknown> = {
    timeCost: nextTimeCost,
    discount: nextDiscount,
    totalCost: nextTotal,
    adjustedBy: params.actorUid,
    adjustedReason: params.adjustedReason.slice(0, 240),
    updatedAt: serverTimestamp(),
  };
  if (params.startedAt) updates.startedAt = params.startedAt;
  if (params.waiveReason !== undefined) updates.waiveReason = params.waiveReason.slice(0, 240);

  try {
    notifyPendingWrite(1);
    await updateDoc(doc(db, 'businesses', params.businessId, 'cyberSessions', params.session.id), updates);
    await logAudit(
      params.businessId,
      params.actorUid,
      params.actorName,
      'CYBER_SESSION_ADJUSTED',
      'cyberSession',
      params.session.id,
      `Adjusted ${params.session.stationName} (${params.session.customerName}): ${params.adjustedReason}`
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `businesses/${params.businessId}/cyberSessions/${params.session.id}`);
  }
}

export async function completeCyberSession(params: {
  businessId: string;
  session: CyberSession;
  stationId: string;
  endedAt: string;
  durationMinutes: number;
  timeCost: number;
  servicesTotal: number;
  itemsTotal: number;
  discount: number;
  totalCost: number;
  mode: 'paid' | 'pending_payment';
  paymentMethod?: Sale['paymentMethod'];
  paymentSplit?: Sale['paymentSplit'];
  mpesaRef?: string;
  amountPaid?: number;
  changeGiven?: number;
  walletPaid?: number;
  waiveReason?: string;
  adjustedReason?: string;
  customer?: Customer | null;
  productsMap?: Map<string, Product>;
  branch?: Branch;
  branchIndex?: number;
  allowNegativeStock?: boolean;
  creditDueDays?: number;
  creditOverrideReason?: string;
  actorUid: string;
  actorName: string;
  timezone?: string;
}): Promise<{ sale: Sale | null; receiptNumber: string }> {
  const finalStatus = params.mode === 'pending_payment' ? 'pending_payment' : 'paid';
  let createdSale: Sale | null = null;
  let receiptNumber = '';

  const buildSaleLineItems = (): SaleLineItem[] => {
    const lines: SaleLineItem[] = [];
    if (params.timeCost > 0 || (params.session.services.length === 0 && (!params.session.items || params.session.items.length === 0))) {
      lines.push({
        productId: `cyber_time_${params.stationId}`,
        name: `${params.session.stationName} (${params.durationMinutes} min${params.session.billingMode === 'daily_pass' ? ' Daily Pass' : params.session.packageName ? ` · ${params.session.packageName}` : ''})`.slice(0, 150),
        qty: 1,
        unitPrice: params.timeCost,
        buyingPrice: 0,
        discount: 0,
        total: params.timeCost,
        unit: 'session',
        isCyber: true,
      });
    }
    for (const s of params.session.services || []) {
      lines.push({
        productId: s.serviceId,
        name: s.name.slice(0, 150),
        qty: Number(s.qty || 1),
        unitPrice: Number(s.unitPrice || 0),
        buyingPrice: 0,
        discount: 0,
        total: Number(s.total || 0),
        unit: 'service',
        isCyber: true,
      });
    }
    for (const it of params.session.items || []) {
      lines.push({
        ...it,
        isCyber: Boolean(it.isCyber),
      });
    }
    return lines;
  };

  if (params.mode === 'paid' && (params.totalCost > 0 || (params.session.items && params.session.items.length > 0))) {
    const saleId = generateId('sale');
    const lines = buildSaleLineItems();
    const subtotal = lines.reduce((sum, l) => sum + Number(l.unitPrice) * Number(l.qty), 0);
    const totalProfit = lines.reduce(
      (sum, l) => sum + (Number(l.total) - Number(l.buyingPrice || 0) * Number(l.qty)),
      0
    ) - Number(params.discount || 0);

    const salePayload: Omit<Sale, 'createdAt' | 'updatedAt'> = {
      id: saleId,
      businessId: params.businessId,
      branchId: params.session.branchId,
      receiptNumber: 'PENDING',
      items: lines,
      subtotal,
      discountTotal: Number(params.discount || 0),
      vatAmount: 0,
      totalAmount: params.totalCost,
      profitTotal: Number(totalProfit.toFixed(2)),
      paymentMethod: params.paymentMethod || 'cash',
      paymentSplit: params.paymentSplit || {
        cash: params.paymentMethod === 'cash' ? params.totalCost : 0,
        mpesa: params.paymentMethod === 'mpesa' ? params.totalCost : 0,
        card: params.paymentMethod === 'card' ? params.totalCost : 0,
        credit: params.paymentMethod === 'credit' ? params.totalCost : 0,
      },
      mpesaRef: (params.mpesaRef || '').slice(0, 40),
      amountPaid: Number(params.amountPaid ?? params.totalCost),
      changeGiven: Number(params.changeGiven ?? 0),
      customerId: params.customer?.id || params.session.customerId || '',
      customerName: params.customer?.name || params.session.customerName || 'Walk-in Customer',
      cashierUid: params.actorUid,
      cashierName: params.actorName.slice(0, 120),
      status: 'completed',
      voidReason: '',
      voidedBy: '',
      clientTimestamp: params.endedAt,
      walletPaid: Number(params.walletPaid || 0),
      creditOverrideReason: params.creditOverrideReason || '',
    };

    const res = await createSaleTransaction({
      businessId: params.businessId,
      sale: salePayload,
      productsMap: params.productsMap || new Map(),
      branch: params.branch,
      branchIndex: params.branchIndex,
      allowNegativeStock: params.allowNegativeStock,
      customer: params.customer,
      creditDueDays: params.creditDueDays,
      cyberSessionId: params.session.id,
      timezone: params.timezone,
    });
    receiptNumber = res.receiptNumber;
    createdSale = {
      ...salePayload,
      receiptNumber,
      createdAt: null,
      updatedAt: null,
    };
  }

  const batch = writeBatch(db);
  const sessUpdate: Record<string, unknown> = {
    endedAt: params.endedAt,
    pausedAt: '',
    durationMinutes: params.durationMinutes,
    timeCost: params.timeCost,
    services: params.session.services || [],
    servicesTotal: params.servicesTotal,
    items: params.session.items || [],
    itemsTotal: params.itemsTotal,
    discount: params.discount,
    totalCost: params.totalCost,
    walletPaid: Number(params.walletPaid || 0),
    paymentMethod: params.mode === 'pending_payment' ? 'pending' : params.paymentMethod || 'cash',
    status: finalStatus,
    saleId: createdSale?.id || '',
    updatedAt: serverTimestamp(),
  };
  if (params.waiveReason) sessUpdate.waiveReason = params.waiveReason.slice(0, 240);
  if (params.adjustedReason) {
    sessUpdate.adjustedReason = params.adjustedReason.slice(0, 240);
    sessUpdate.adjustedBy = params.actorUid;
  }

  batch.update(doc(db, 'businesses', params.businessId, 'cyberSessions', params.session.id), sessUpdate);
  if (params.stationId) {
    batch.update(doc(db, 'businesses', params.businessId, 'cyberStations', params.stationId), {
      status: 'free',
      currentSessionId: '',
      updatedAt: serverTimestamp(),
    });
  }
  if (params.session.status === 'active' || params.session.status === 'paused') {
    const sessDateIso = getBusinessDateISO(params.endedAt, params.timezone);
    writeDailyStatDelta({
      mergeSet: (r, d) => batch.set(r, d, { merge: true }),
      businessId: params.businessId,
      branchId: params.session.branchId,
      dateIso: sessDateIso,
      deltas: { cyberSessionsCount: 1 },
    });
    writeDailyStaffDelta({
      mergeSet: (r, d) => batch.set(r, d, { merge: true }),
      businessId: params.businessId,
      branchId: params.session.branchId,
      dateIso: sessDateIso,
      uid: params.session.attendantUid || params.actorUid,
      staffName: params.session.attendantName || params.actorName,
      deltas: { cyberSessionsCount: 1 },
    });
  }

  try {
    notifyPendingWrite(1);
    await batch.commit();
    if (params.adjustedReason || params.waiveReason) {
      await logAudit(
        params.businessId,
        params.actorUid,
        params.actorName,
        'CYBER_DISCOUNT_WAIVE',
        'cyberSession',
        params.session.id,
        `${params.session.stationName} (${formatKES(params.discount)} off): ${params.adjustedReason || params.waiveReason}`
      );
    }
    return { sale: createdSale, receiptNumber };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${params.businessId}/cyberSessions/${params.session.id}`);
  }
}

export async function settlePendingCyberSession(params: {
  businessId: string;
  session: CyberSession;
  paymentMethod: Sale['paymentMethod'];
  paymentSplit: Sale['paymentSplit'];
  mpesaRef?: string;
  amountPaid: number;
  changeGiven: number;
  walletPaid?: number;
  customer?: Customer | null;
  productsMap?: Map<string, Product>;
  branch?: Branch;
  branchIndex?: number;
  allowNegativeStock?: boolean;
  creditDueDays?: number;
  creditOverrideReason?: string;
  actorUid: string;
  actorName: string;
}): Promise<{ sale: Sale | null; receiptNumber: string }> {
  return completeCyberSession({
    businessId: params.businessId,
    session: params.session,
    stationId: '',
    endedAt: params.session.endedAt || new Date().toISOString(),
    durationMinutes: params.session.durationMinutes,
    timeCost: params.session.timeCost,
    servicesTotal: params.session.servicesTotal,
    itemsTotal: Number(params.session.itemsTotal || 0),
    discount: Number(params.session.discount || 0),
    totalCost: params.session.totalCost,
    mode: 'paid',
    paymentMethod: params.paymentMethod,
    paymentSplit: params.paymentSplit,
    mpesaRef: params.mpesaRef,
    amountPaid: params.amountPaid,
    changeGiven: params.changeGiven,
    walletPaid: params.walletPaid,
    customer: params.customer,
    productsMap: params.productsMap,
    branch: params.branch,
    branchIndex: params.branchIndex,
    allowNegativeStock: params.allowNegativeStock,
    creditDueDays: params.creditDueDays,
    creditOverrideReason: params.creditOverrideReason,
    actorUid: params.actorUid,
    actorName: params.actorName,
  });
}

export async function voidCyberSession(params: {
  businessId: string;
  session: CyberSession;
  station?: CyberStation | null;
  reason: string;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const batch = writeBatch(db);
  batch.update(doc(db, 'businesses', params.businessId, 'cyberSessions', params.session.id), {
    status: 'voided',
    voidReason: params.reason.slice(0, 240),
    voidedBy: params.actorUid,
    updatedAt: serverTimestamp(),
  });
  if (params.station && params.station.currentSessionId === params.session.id) {
    batch.update(doc(db, 'businesses', params.businessId, 'cyberStations', params.station.id), {
      status: 'free',
      currentSessionId: '',
      updatedAt: serverTimestamp(),
    });
  }
  try {
    notifyPendingWrite(1);
    await batch.commit();
    await logAudit(
      params.businessId,
      params.actorUid,
      params.actorName,
      'CYBER_SESSION_VOIDED',
      'cyberSession',
      params.session.id,
      `Voided ${params.session.stationName} (${params.session.customerName}): ${params.reason}`
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `businesses/${params.businessId}/cyberSessions/${params.session.id}`);
  }
}

export async function saveCyberPackage(
  businessId: string,
  pkg: Omit<CyberPackage, 'id' | 'businessId' | 'createdAt' | 'updatedAt'> & { id?: string },
  options?: { isUpdate?: boolean }
): Promise<string> {
  const id = pkg.id || generateId('pkg');
  const pkgRef = doc(db, 'businesses', businessId, 'cyberPackages', id);
  let shouldUpdate = options?.isUpdate ?? false;
  if (options?.isUpdate === undefined && pkg.id) {
    try {
      shouldUpdate = (await getDoc(pkgRef)).exists();
    } catch {
      shouldUpdate = false;
    }
  }
  try {
    notifyPendingWrite(1);
    if (shouldUpdate) {
      await updateDoc(pkgRef, {
        name: pkg.name.slice(0, 80),
        minutes: Number(pkg.minutes),
        price: Number(pkg.price),
        validityDays: Number(pkg.validityDays),
        stationTypesAllowed: pkg.stationTypesAllowed || [],
        isDailyPass: Boolean(pkg.isDailyPass),
        active: pkg.active,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(pkgRef, {
        ...pkg,
        id,
        businessId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${businessId}/cyberPackages/${id}`);
  }
}

export async function generateCyberVouchersBatch(params: {
  businessId: string;
  branchId: string;
  pkg: CyberPackage;
  quantity: number;
  prefix: string;
  actorUid: string;
}): Promise<CyberVoucher[]> {
  const qty = Math.max(1, Math.min(100, params.quantity));
  const cleanPrefix = params.prefix.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) || 'CYB';
  const batch = writeBatch(db);
  const created: CyberVoucher[] = [];
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const expIso = new Date(Date.now() + params.pkg.validityDays * 86400000).toISOString();

  for (let i = 0; i < qty; i++) {
    let rand = '';
    for (let c = 0; c < 6; c++) {
      rand += chars[Math.floor(Math.random() * chars.length)];
    }
    const code = `${cleanPrefix}-${rand}`;
    const id = generateId('vch');
    const voucherDoc: CyberVoucher = {
      id,
      businessId: params.businessId,
      branchId: params.branchId,
      code,
      packageId: params.pkg.id,
      packageName: params.pkg.name,
      minutes: params.pkg.minutes,
      price: params.pkg.price,
      validityDays: params.pkg.validityDays,
      stationTypesAllowed: params.pkg.stationTypesAllowed || [],
      status: 'available',
      customerId: '',
      customerName: '',
      sessionId: '',
      saleId: '',
      soldAt: '',
      usedAt: '',
      expiresAt: expIso,
      createdBy: params.actorUid,
      createdAt: null,
      updatedAt: null,
    };
    batch.set(doc(db, 'businesses', params.businessId, 'cyberVouchers', id), {
      ...voucherDoc,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    created.push(voucherDoc);
  }

  try {
    notifyPendingWrite(1);
    await batch.commit();
    return created;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${params.businessId}/cyberVouchers`);
  }
}

export async function sellCyberPackageVoucher(params: {
  businessId: string;
  branchId: string;
  pkg: CyberPackage;
  voucher?: CyberVoucher | null;
  prefix: string;
  paymentMethod: Sale['paymentMethod'];
  mpesaRef?: string;
  customer?: Customer | null;
  branch?: Branch;
  branchIndex?: number;
  actorUid: string;
  actorName: string;
}): Promise<{ sale: Sale; voucher: CyberVoucher }> {
  const saleId = generateId('sale');
  const nowIso = new Date().toISOString();
  const expIso = new Date(Date.now() + params.pkg.validityDays * 86400000).toISOString();

  let targetVoucher = params.voucher || null;
  const isNewVoucher = !targetVoucher;
  if (!targetVoucher) {
    const cleanPrefix = params.prefix.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10) || 'CYB';
    const rand = Math.random().toString(36).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6).padEnd(6, 'X');
    targetVoucher = {
      id: generateId('vch'),
      businessId: params.businessId,
      branchId: params.branchId,
      code: `${cleanPrefix}-${rand}`,
      packageId: params.pkg.id,
      packageName: params.pkg.name,
      minutes: params.pkg.minutes,
      price: params.pkg.price,
      validityDays: params.pkg.validityDays,
      stationTypesAllowed: params.pkg.stationTypesAllowed || [],
      status: 'sold',
      customerId: params.customer?.id || '',
      customerName: params.customer?.name || 'Walk-in Customer',
      sessionId: '',
      saleId,
      soldAt: nowIso,
      usedAt: '',
      expiresAt: expIso,
      createdBy: params.actorUid,
      createdAt: null,
      updatedAt: null,
    };
  }

  const salePayload: Omit<Sale, 'createdAt' | 'updatedAt'> = {
    id: saleId,
    businessId: params.businessId,
    branchId: params.branchId,
    receiptNumber: 'PENDING',
    items: [
      {
        productId: params.pkg.id,
        name: `Prepaid Package: ${params.pkg.name} [${targetVoucher.code}]`.slice(0, 150),
        qty: 1,
        unitPrice: params.pkg.price,
        buyingPrice: 0,
        discount: 0,
        total: params.pkg.price,
        unit: 'pkg',
        isCyber: true,
      },
    ],
    subtotal: params.pkg.price,
    discountTotal: 0,
    vatAmount: 0,
    totalAmount: params.pkg.price,
    profitTotal: params.pkg.price,
    paymentMethod: params.paymentMethod,
    paymentSplit: {
      cash: params.paymentMethod === 'cash' ? params.pkg.price : 0,
      mpesa: params.paymentMethod === 'mpesa' ? params.pkg.price : 0,
      card: params.paymentMethod === 'card' ? params.pkg.price : 0,
      credit: params.paymentMethod === 'credit' ? params.pkg.price : 0,
    },
    mpesaRef: (params.mpesaRef || '').slice(0, 40),
    amountPaid: params.pkg.price,
    changeGiven: 0,
    customerId: params.customer?.id || '',
    customerName: params.customer?.name || 'Walk-in Customer',
    cashierUid: params.actorUid,
    cashierName: params.actorName.slice(0, 120),
    status: 'completed',
    voidReason: '',
    voidedBy: '',
    clientTimestamp: nowIso,
    walletPaid: params.paymentMethod === 'wallet' ? params.pkg.price : 0,
  };

  const { receiptNumber } = await createSaleTransaction({
    businessId: params.businessId,
    sale: salePayload,
    productsMap: new Map(),
    branch: params.branch,
    branchIndex: params.branchIndex,
    customer: params.customer,
  });

  try {
    notifyPendingWrite(1);
    if (isNewVoucher) {
      await setDoc(doc(db, 'businesses', params.businessId, 'cyberVouchers', targetVoucher.id), {
        ...targetVoucher,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(doc(db, 'businesses', params.businessId, 'cyberVouchers', targetVoucher.id), {
        status: 'sold',
        customerId: params.customer?.id || '',
        customerName: params.customer?.name || 'Walk-in Customer',
        saleId,
        soldAt: nowIso,
        expiresAt: expIso,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${params.businessId}/cyberVouchers/${targetVoucher.id}`);
  }

  return {
    sale: { ...salePayload, receiptNumber, createdAt: null, updatedAt: null },
    voucher: { ...targetVoucher, status: 'sold', saleId, soldAt: nowIso, expiresAt: expIso },
  };
}

export async function recordWalletTopUp(params: {
  businessId: string;
  branchId: string;
  customer: Customer;
  amount: number;
  method: 'cash' | 'mpesa' | 'card';
  reference: string;
  notes: string;
  actorUid: string;
  actorName: string;
}): Promise<number> {
  const id = generateId('wtx');
  const amt = Math.max(1, Number(params.amount));
  const curWallet = Number(params.customer.prepaidWalletBalance || 0);
  const nextWallet = Number((curWallet + amt).toFixed(2));

  const batch = writeBatch(db);
  batch.set(doc(db, 'businesses', params.businessId, 'walletTransactions', id), {
    id,
    businessId: params.businessId,
    branchId: params.branchId,
    customerId: params.customer.id,
    customerName: params.customer.name.slice(0, 120),
    type: 'topup',
    amount: amt,
    balanceAfter: nextWallet,
    method: params.method,
    reference: params.reference.slice(0, 60),
    sessionId: '',
    saleId: '',
    notes: params.notes.slice(0, 240),
    recordedBy: params.actorUid,
    recordedByName: params.actorName.slice(0, 120),
    createdAt: serverTimestamp(),
  });
  batch.update(doc(db, 'businesses', params.businessId, 'customers', params.customer.id), {
    prepaidWalletBalance: increment(amt),
    updatedAt: serverTimestamp(),
  });

  try {
    notifyPendingWrite(1);
    await batch.commit();
    await logAudit(
      params.businessId,
      params.actorUid,
      params.actorName,
      'WALLET_TOPUP',
      'customer',
      params.customer.id,
      `Topped up ${params.customer.name} prepaid wallet +${formatKES(amt)} via ${params.method.toUpperCase()}`
    );
    return nextWallet;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${params.businessId}/walletTransactions/${id}`);
  }
}

export async function savePrintJob(params: {
  businessId: string;
  branchId: string;
  station?: CyberStation | null;
  session?: CyberSession | null;
  customer?: Customer | null;
  serviceId: string;
  jobType: string;
  pages: number;
  ratePerPage: number;
  paymentMethod: PrintJob['paymentMethod'];
  mpesaRef: string;
  notes: string;
  branch?: Branch;
  branchIndex?: number;
  actorUid: string;
  actorName: string;
  timezone?: string;
}): Promise<{ jobId: string; sale: Sale | null }> {
  const jobId = generateId('pj');
  const totalAmount = Math.max(0, Math.round(Number(params.pages) * Number(params.ratePerPage)));
  const today = getBusinessDateISO(new Date(), params.timezone);
  const nowIso = new Date().toISOString();
  let createdSale: Sale | null = null;

  if (
    (params.paymentMethod === 'cash' || params.paymentMethod === 'mpesa' || params.paymentMethod === 'card') &&
    totalAmount > 0
  ) {
    const saleId = generateId('sale');
    const salePayload: Omit<Sale, 'createdAt' | 'updatedAt'> = {
      id: saleId,
      businessId: params.businessId,
      branchId: params.branchId,
      receiptNumber: 'PENDING',
      items: [
        {
          productId: params.serviceId || jobId,
          name: `${params.jobType} (${params.pages} pg)`.slice(0, 150),
          qty: Number(params.pages),
          unitPrice: Number(params.ratePerPage),
          buyingPrice: 0,
          discount: 0,
          total: totalAmount,
          unit: 'page',
          isCyber: true,
        },
      ],
      subtotal: totalAmount,
      discountTotal: 0,
      vatAmount: 0,
      totalAmount,
      profitTotal: totalAmount,
      paymentMethod: params.paymentMethod,
      paymentSplit: {
        cash: params.paymentMethod === 'cash' ? totalAmount : 0,
        mpesa: params.paymentMethod === 'mpesa' ? totalAmount : 0,
        card: params.paymentMethod === 'card' ? totalAmount : 0,
        credit: 0,
      },
      mpesaRef: params.mpesaRef.slice(0, 40),
      amountPaid: totalAmount,
      changeGiven: 0,
      customerId: params.customer?.id || '',
      customerName: params.customer?.name || 'Walk-in Customer',
      cashierUid: params.actorUid,
      cashierName: params.actorName.slice(0, 120),
      status: 'completed',
      voidReason: '',
      voidedBy: '',
      clientTimestamp: nowIso,
    };
    const { receiptNumber } = await createSaleTransaction({
      businessId: params.businessId,
      sale: salePayload,
      productsMap: new Map(),
      branch: params.branch,
      branchIndex: params.branchIndex,
      customer: params.customer,
      timezone: params.timezone,
    });
    createdSale = { ...salePayload, receiptNumber, createdAt: null, updatedAt: null };
  } else if (params.paymentMethod === 'session' && params.session) {
    const nextServices = [
      ...(params.session.services || []),
      {
        serviceId: params.serviceId || jobId,
        name: `${params.jobType} (${params.pages} pg)`.slice(0, 120),
        qty: Number(params.pages),
        unitPrice: Number(params.ratePerPage),
        total: totalAmount,
      },
    ];
    const nextServicesTotal = nextServices.reduce((s, it) => s + Number(it.total || 0), 0);
    await updateCyberSessionExtras({
      businessId: params.businessId,
      session: params.session,
      services: nextServices,
      servicesTotal: nextServicesTotal,
      items: params.session.items || [],
      itemsTotal: Number(params.session.itemsTotal || 0),
      timeCost: params.session.timeCost,
    });
  }

  try {
    notifyPendingWrite(1);
    const batch = writeBatch(db);
    batch.set(doc(db, 'businesses', params.businessId, 'printJobs', jobId), {
      id: jobId,
      businessId: params.businessId,
      branchId: params.branchId,
      date: today,
      stationId: params.station?.id || params.session?.stationId || '',
      stationName: params.station?.name || params.session?.stationName || '',
      customerId: params.customer?.id || params.session?.customerId || '',
      customerName: params.customer?.name || params.session?.customerName || 'Walk-in Customer',
      serviceId: params.serviceId || '',
      jobType: params.jobType.slice(0, 80),
      pages: Number(params.pages),
      ratePerPage: Number(params.ratePerPage),
      totalAmount,
      paymentMethod: params.paymentMethod,
      mpesaRef: params.mpesaRef.slice(0, 40),
      sessionId: params.session?.id || '',
      saleId: createdSale?.id || '',
      notes: params.notes.slice(0, 240),
      attendantUid: params.actorUid,
      attendantName: params.actorName.slice(0, 120),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    writeDailyStatDelta({
      mergeSet: (r, d) => batch.set(r, d, { merge: true }),
      businessId: params.businessId,
      branchId: params.branchId,
      dateIso: today,
      deltas: { pagesPrinted: Number(params.pages) },
    });
    writeDailyStaffDelta({
      mergeSet: (r, d) => batch.set(r, d, { merge: true }),
      businessId: params.businessId,
      branchId: params.branchId,
      dateIso: today,
      uid: params.actorUid,
      staffName: params.actorName,
      deltas: { pagesPrinted: Number(params.pages) },
    });
    await batch.commit();
    return { jobId, sale: createdSale };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `businesses/${params.businessId}/printJobs/${jobId}`);
  }
}

export async function editPrintJob(params: {
  businessId: string;
  job: PrintJob;
  jobType: string;
  pages: number;
  ratePerPage: number;
  paymentMethod: PrintJob['paymentMethod'];
  notes: string;
  editReason: string;
  actorUid: string;
  actorName: string;
  timezone?: string;
}): Promise<void> {
  const totalAmount = Math.max(0, Math.round(Number(params.pages) * Number(params.ratePerPage)));
  const pagesDelta = Number(params.pages) - Number(params.job.pages || 0);
  const jobDateIso = getBusinessDateISO(params.job.date, params.timezone);
  try {
    notifyPendingWrite(1);
    const batch = writeBatch(db);
    batch.update(doc(db, 'businesses', params.businessId, 'printJobs', params.job.id), {
      jobType: params.jobType.slice(0, 80),
      pages: Number(params.pages),
      ratePerPage: Number(params.ratePerPage),
      totalAmount,
      paymentMethod: params.paymentMethod,
      notes: params.notes.slice(0, 240),
      editedBy: params.actorUid,
      editedByName: params.actorName.slice(0, 120),
      editReason: params.editReason.slice(0, 240),
      updatedAt: serverTimestamp(),
    });
    if (pagesDelta !== 0) {
      writeDailyStatDelta({
        mergeSet: (r, d) => batch.set(r, d, { merge: true }),
        businessId: params.businessId,
        branchId: params.job.branchId,
        dateIso: jobDateIso,
        deltas: { pagesPrinted: pagesDelta },
      });
      writeDailyStaffDelta({
        mergeSet: (r, d) => batch.set(r, d, { merge: true }),
        businessId: params.businessId,
        branchId: params.job.branchId,
        dateIso: jobDateIso,
        uid: params.job.attendantUid,
        staffName: params.job.attendantName,
        deltas: { pagesPrinted: pagesDelta },
      });
    }
    await batch.commit();
    await logAudit(
      params.businessId,
      params.actorUid,
      params.actorName,
      'PRINT_JOB_EDITED',
      'printJob',
      params.job.id,
      `Edited print job (${params.job.pages} -> ${params.pages} pages, ${params.editReason})`
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `businesses/${params.businessId}/printJobs/${params.job.id}`);
  }
}

export async function saveStaffMember(params: {
  businessId: string;
  businessName: string;
  uid?: string;
  name: string;
  email: string;
  phone: string;
  role: 'manager' | 'attendant';
  branchId: string;
  active: boolean;
  permissions: StaffPermissions;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  try {
    if (params.uid) {
      const memberRef = doc(db, 'businesses', params.businessId, 'members', params.uid);
      const existing = await getDoc(memberRef);
      if (existing.exists()) {
        await updateDoc(memberRef, {
          name: params.name.slice(0, 120),
          phone: params.phone.slice(0, 30),
          role: params.role,
          active: params.active,
          branchId: params.branchId,
          permissions: params.permissions,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(memberRef, {
          uid: params.uid,
          businessId: params.businessId,
          name: params.name.slice(0, 120),
          email: params.email.slice(0, 200),
          phone: params.phone.slice(0, 30),
          role: params.role,
          active: params.active,
          branchId: params.branchId,
          permissions: params.permissions,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await logAudit(
        params.businessId,
        params.actorUid,
        params.actorName,
        'STAFF_UPDATE',
        'member',
        params.uid,
        `${params.name} (${params.role}, active=${params.active})`
      );
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${params.businessId}/members`);
  }
}

export async function createStaffInvite(params: {
  businessId: string;
  businessName: string;
  email: string;
  name: string;
  phone: string;
  role: 'manager' | 'attendant';
  branchId: string;
  permissions: StaffPermissions;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const lowerEmail = normalizeEmail(params.email).slice(0, 200);
  const batch = writeBatch(db);
  batch.set(doc(db, 'businesses', params.businessId, 'invites', lowerEmail), {
    id: lowerEmail,
    businessId: params.businessId,
    businessName: params.businessName.slice(0, 150),
    email: lowerEmail,
    name: params.name.slice(0, 120),
    phone: params.phone.slice(0, 30),
    role: params.role,
    branchId: params.branchId,
    permissions: params.permissions,
    status: 'pending',
    acceptedByUid: '',
    acceptedAt: '',
    createdBy: params.actorUid,
    createdAt: serverTimestamp(),
  });
  batch.set(doc(db, 'inviteLookup', lowerEmail), {
    email: lowerEmail,
    businessId: params.businessId,
    businessName: params.businessName.slice(0, 150),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    await logAudit(
      params.businessId,
      params.actorUid,
      params.actorName,
      'STAFF_INVITE',
      'invite',
      lowerEmail,
      `Invited ${lowerEmail} as ${params.role}`
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `businesses/${params.businessId}/invites/${lowerEmail}`);
  }
}

export async function revokeStaffInvite(params: {
  businessId: string;
  inviteEmail: string;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const lowerEmail = normalizeEmail(params.inviteEmail);
  const batch = writeBatch(db);
  batch.delete(doc(db, 'businesses', params.businessId, 'invites', lowerEmail));
  batch.delete(doc(db, 'inviteLookup', lowerEmail));
  try {
    await batch.commit();
    await logAudit(
      params.businessId,
      params.actorUid,
      params.actorName,
      'STAFF_INVITE_REVOKED',
      'invite',
      lowerEmail,
      `Revoked invite for ${lowerEmail}`
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `businesses/${params.businessId}/invites/${lowerEmail}`);
  }
}

export async function removeStaffMember(params: {
  businessId: string;
  memberUid: string;
  memberName: string;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  try {
    notifyPendingWrite(1);
    await updateDoc(doc(db, 'businesses', params.businessId, 'members', params.memberUid), {
      active: false,
      updatedAt: serverTimestamp(),
    });
    await logAudit(
      params.businessId,
      params.actorUid,
      params.actorName,
      'STAFF_ARCHIVED',
      'member',
      params.memberUid,
      `Archived (deactivated) staff member ${params.memberName}`
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `businesses/${params.businessId}/members/${params.memberUid}`);
  }
}

export async function clockInStaff(params: {
  businessId: string;
  branchId: string;
  uid: string;
  staffName: string;
  notes?: string;
}): Promise<string> {
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  try {
    const existingSnap = await getDocs(
      query(collection(db, 'businesses', params.businessId, 'attendance'), where('uid', '==', params.uid), limit(25))
    );
    if (existingSnap.docs.some((d) => {
      const r = d.data() as AttendanceRecord;
      return r.date === today && !r.clockOut;
    })) {
      throw new Error('You are already clocked in for an open shift today. Please clock out first.');
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('already clocked in')) throw err;
  }

  const id = generateId('att');
  try {
    notifyPendingWrite(1);
    await setDoc(doc(db, 'businesses', params.businessId, 'attendance', id), {
      id,
      businessId: params.businessId,
      branchId: params.branchId,
      uid: params.uid,
      staffName: params.staffName.slice(0, 120),
      date: today,
      clockIn: now.toISOString(),
      clockOut: '',
      notes: (params.notes || '').slice(0, 240),
      editedBy: '',
      editedByName: '',
      editReason: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `businesses/${params.businessId}/attendance/${id}`);
  }
}

export async function clockOutStaff(businessId: string, recordId: string): Promise<void> {
  try {
    notifyPendingWrite(1);
    await updateDoc(doc(db, 'businesses', businessId, 'attendance', recordId), {
      clockOut: new Date().toISOString(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `businesses/${businessId}/attendance/${recordId}`);
  }
}

export async function correctAttendanceRecord(params: {
  businessId: string;
  record: AttendanceRecord;
  clockIn: string;
  clockOut: string;
  notes: string;
  editReason: string;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  try {
    notifyPendingWrite(1);
    await updateDoc(doc(db, 'businesses', params.businessId, 'attendance', params.record.id), {
      clockIn: params.clockIn.slice(0, 40),
      clockOut: params.clockOut.slice(0, 40),
      notes: params.notes.slice(0, 240),
      editedBy: params.actorUid,
      editedByName: params.actorName.slice(0, 120),
      editReason: params.editReason.slice(0, 240),
      updatedAt: serverTimestamp(),
    });
    await logAudit(
      params.businessId,
      params.actorUid,
      params.actorName,
      'ATTENDANCE_CORRECTED',
      'attendance',
      params.record.id,
      `Corrected ${params.record.staffName} (${params.record.date}): ${params.editReason}`
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `businesses/${params.businessId}/attendance/${params.record.id}`);
  }
}

export async function saveStaffHRProfile(params: {
  businessId: string;
  profile: Omit<StaffHRProfile, 'businessId' | 'createdAt' | 'updatedAt'>;
  hasExisting: boolean;
}): Promise<void> {
  const path = `businesses/${params.businessId}/staffHR/${params.profile.uid}`;
  try {
    notifyPendingWrite(1);
    const ref = doc(db, 'businesses', params.businessId, 'staffHR', params.profile.uid);
    if (params.hasExisting) {
      await updateDoc(ref, {
        branchId: params.profile.branchId,
        idNumber: params.profile.idNumber.slice(0, 40),
        payType: params.profile.payType,
        payRate: Math.max(0, Number(params.profile.payRate)),
        startDate: params.profile.startDate.slice(0, 20),
        notes: params.profile.notes.slice(0, 300),
        updatedBy: params.profile.updatedBy,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ...params.profile,
        businessId: params.businessId,
        idNumber: params.profile.idNumber.slice(0, 40),
        payRate: Math.max(0, Number(params.profile.payRate)),
        startDate: params.profile.startDate.slice(0, 20),
        notes: params.profile.notes.slice(0, 300),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function saveBranchSchedule(params: {
  businessId: string;
  branchId: string;
  shifts: ScheduleRow[];
  updatedBy: string;
  hasExisting: boolean;
}): Promise<void> {
  const path = `businesses/${params.businessId}/staffSchedules/${params.branchId}`;
  try {
    notifyPendingWrite(1);
    const ref = doc(db, 'businesses', params.businessId, 'staffSchedules', params.branchId);
    if (params.hasExisting) {
      await updateDoc(ref, {
        shifts: params.shifts,
        updatedBy: params.updatedBy,
        updatedAt: serverTimestamp(),
      });
    } else {
      const payload: Omit<BranchSchedule, 'createdAt' | 'updatedAt'> = {
        id: params.branchId,
        businessId: params.businessId,
        branchId: params.branchId,
        shifts: params.shifts,
        updatedBy: params.updatedBy,
      };
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function savePayrollNote(params: {
  businessId: string;
  note: Omit<PayrollNote, 'id' | 'businessId' | 'createdAt'>;
}): Promise<string> {
  const id = generateId('payn');
  try {
    notifyPendingWrite(1);
    await setDoc(doc(db, 'businesses', params.businessId, 'payrollNotes', id), {
      ...params.note,
      id,
      businessId: params.businessId,
      notes: params.note.notes.slice(0, 240),
      recordedByName: params.note.recordedByName.slice(0, 120),
      createdAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `businesses/${params.businessId}/payrollNotes/${id}`);
  }
}

export async function deletePayrollNote(businessId: string, noteId: string): Promise<void> {
  try {
    notifyPendingWrite(1);
    await deleteDoc(doc(db, 'businesses', businessId, 'payrollNotes', noteId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `businesses/${businessId}/payrollNotes/${noteId}`);
  }
}

export async function markPayrollPaid(params: {
  businessId: string;
  branchId: string;
  uid: string;
  staffName: string;
  month: string;
  amount: number;
  paymentMethod: 'cash' | 'mpesa' | 'bank';
  actorUid: string;
  actorName: string;
  existingNotes: PayrollNote[];
  timezone?: string;
}): Promise<string> {
  if (
    params.existingNotes.some(
      (n) => n.uid === params.uid && n.month === params.month && n.type === 'salary_paid'
    )
  ) {
    throw new Error(`Salary for ${params.staffName} (${params.month}) is already marked paid.`);
  }

  const noteId = generateId('payn');
  const expId = generateId('exp');
  const today = getBusinessDateISO(new Date(), params.timezone);

  const batch = writeBatch(db);
  batch.set(doc(db, 'businesses', params.businessId, 'expenses', expId), {
    id: expId,
    businessId: params.businessId,
    branchId: params.branchId,
    category: 'Salaries',
    amount: Math.max(1, Number(params.amount)),
    date: today,
    paymentMethod: params.paymentMethod,
    payee: params.staffName.slice(0, 150),
    supplierId: '',
    recurringId: '',
    notes: `Salary payment for ${params.staffName} (${params.month})`.slice(0, 400),
    receiptUrl: '',
    recordedBy: params.actorUid,
    recordedByName: params.actorName.slice(0, 120),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'businesses', params.businessId, 'payrollNotes', noteId), {
    id: noteId,
    businessId: params.businessId,
    uid: params.uid,
    staffName: params.staffName.slice(0, 120),
    month: params.month.slice(0, 10),
    type: 'salary_paid',
    amount: Math.max(1, Number(params.amount)),
    notes: `Paid via ${params.paymentMethod.toUpperCase()}`,
    expenseId: expId,
    recordedBy: params.actorUid,
    recordedByName: params.actorName.slice(0, 120),
    createdAt: serverTimestamp(),
  });
  writeDailyStatDelta({
    mergeSet: (r, d) => batch.set(r, d, { merge: true }),
    businessId: params.businessId,
    branchId: params.branchId,
    dateIso: today,
    deltas: { expensesTotal: Math.max(1, Number(params.amount)) },
  });

  try {
    notifyPendingWrite(1);
    await batch.commit();
    await logAudit(
      params.businessId,
      params.actorUid,
      params.actorName,
      'SALARY_PAID',
      'payrollNote',
      noteId,
      `Marked salary paid for ${params.staffName} (${params.month}): ${formatKES(params.amount)} via ${params.paymentMethod.toUpperCase()}`
    );
    return expId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${params.businessId}/payrollNotes/${noteId}`);
  }
}

export async function submitMpesaPayment(params: {
  businessId: string;
  businessName: string;
  ownerEmail: string;
  ownerPhone: string;
  submittedBy: string;
  mpesaTransactionCode: string;
  phoneUsed: string;
  amount: number;
  notes: string;
}): Promise<string> {
  const code = params.mpesaTransactionCode.trim().toUpperCase();
  const normalizedPhone = normalizeKenyanPhone(params.phoneUsed) || params.phoneUsed.trim();
  const codeRef = doc(db, 'paymentCodes', code);
  try {
    const existingCode = await getDoc(codeRef);
    if (existingCode.exists()) {
      throw new Error('This M-Pesa transaction code has already been submitted. Each code can only be used once.');
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('already been submitted')) {
      throw err;
    }
    // Continue to batch where rules enforce uniqueness atomically
  }

  const paymentId = generateId('pay');
  const batch = writeBatch(db);
  batch.set(codeRef, {
    code,
    businessId: params.businessId,
    paymentId,
    createdAt: serverTimestamp(),
  });
  batch.set(doc(db, 'payments', paymentId), {
    id: paymentId,
    businessId: params.businessId,
    businessName: params.businessName.slice(0, 150),
    ownerEmail: params.ownerEmail.slice(0, 200),
    ownerPhone: params.ownerPhone.slice(0, 30),
    amount: Math.max(MONTHLY_PRICE_KES, Number(params.amount)),
    mpesaTransactionCode: code,
    phoneUsed: normalizedPhone.slice(0, 30),
    submittedAt: serverTimestamp(),
    submittedBy: params.submittedBy,
    status: 'pending',
    approvedBy: '',
    approvedAt: '',
    notes: params.notes.slice(0, 300),
  });

  try {
    await batch.commit();
    return paymentId;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('already-exists') || msg.includes('permission-denied')) {
      throw new Error('This M-Pesa transaction code has already been submitted. Each code can only be used once.');
    }
    handleFirestoreError(err, OperationType.CREATE, `payments/${paymentId}`);
  }
}

// ============================================================================
// SUPER ADMIN ACTIONS
// ============================================================================
export async function ensureSuperAdminRecord(uid: string, email: string, name: string): Promise<void> {
  const adminRef = doc(db, 'admins', uid);
  try {
    const snap = await getDoc(adminRef);
    if (!snap.exists()) {
      await setDoc(adminRef, {
        uid,
        email: email.slice(0, 200),
        name: (name || 'Super Admin').slice(0, 120),
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `admins/${uid}`);
  }
}

export async function logAdminAudit(params: {
  actorUid: string;
  actorName: string;
  action: string;
  targetBusinessId?: string;
  targetBusinessName?: string;
  details: string;
}): Promise<void> {
  const id = generateId('admlog');
  try {
    await setDoc(doc(db, 'adminAuditLogs', id), {
      id,
      actorUid: params.actorUid,
      actorName: (params.actorName || 'Super Admin').slice(0, 120),
      action: params.action.slice(0, 80),
      targetBusinessId: (params.targetBusinessId || '').slice(0, 128),
      targetBusinessName: (params.targetBusinessName || '').slice(0, 150),
      details: params.details.slice(0, 500),
      createdAt: serverTimestamp(),
    });
  } catch {
    // non-fatal admin audit log failure
  }
}

export async function adminApprovePayment(params: {
  payment: SubscriptionPayment;
  adminUid: string;
  adminName: string;
  notes?: string;
}): Promise<void> {
  const payRef = doc(db, 'payments', params.payment.id);
  const subRef = doc(db, 'businesses', params.payment.businessId, 'subscription', 'current');
  await fetchServerTimeOffsetMs(false).catch(() => 0);
  const approvalMs = getServerAdjustedNowMs();

  try {
    await runTransaction(db, async (tx) => {
      const paySnap = await tx.get(payRef);
      if (!paySnap.exists()) {
        throw new Error('Payment submission was not found.');
      }
      const existingPay = paySnap.data() as SubscriptionPayment;
      if (existingPay.status !== 'pending') {
        throw new Error(`This payment was already ${existingPay.status}.`);
      }

      const subSnap = await tx.get(subRef);
      const currentSub = subSnap.exists() ? (subSnap.data() as SubscriptionDoc) : null;
      const { newStartMs, newEndMs } = computeRenewalPeriod({
        currentSub,
        approvalMs,
        durationDays: 30,
      });

      tx.update(payRef, {
        status: 'approved',
        approvedBy: params.adminUid,
        approvedAt: new Date(approvalMs).toISOString(),
        notes: (params.notes ?? existingPay.notes ?? '').slice(0, 300),
      });

      if (subSnap.exists()) {
        tx.update(subRef, {
          status: 'active',
          currentPeriodStart: Timestamp.fromMillis(newStartMs),
          currentPeriodEnd: Timestamp.fromMillis(newEndMs),
          manualLocked: false,
          lockedByAdmin: false,
          lockReason: '',
          lockedByUid: '',
          lockedByName: '',
          lockedAt: '',
          statusBeforeLock: 'active',
          updatedAt: serverTimestamp(),
          updatedBy: params.adminUid,
        });
      } else {
        tx.set(subRef, {
          businessId: params.payment.businessId,
          status: 'active',
          trialEndsAt: Timestamp.fromMillis(newStartMs),
          currentPeriodStart: Timestamp.fromMillis(newStartMs),
          currentPeriodEnd: Timestamp.fromMillis(newEndMs),
          manualLocked: false,
          lockedByAdmin: false,
          lockReason: '',
          lockedByUid: '',
          lockedByName: '',
          lockedAt: '',
          statusBeforeLock: 'active',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
          updatedBy: params.adminUid,
        });
      }
    });

    await logAudit(
      params.payment.businessId,
      params.adminUid,
      params.adminName,
      'PAYMENT_APPROVED',
      'payment',
      params.payment.id,
      `Approved M-Pesa ${params.payment.mpesaTransactionCode} (${formatKES(params.payment.amount)})`
    );
    await logAdminAudit({
      actorUid: params.adminUid,
      actorName: params.adminName,
      action: 'PAYMENT_APPROVED',
      targetBusinessId: params.payment.businessId,
      targetBusinessName: params.payment.businessName,
      details: `Approved M-Pesa ${params.payment.mpesaTransactionCode} (${formatKES(params.payment.amount)})`,
    });
  } catch (err) {
    if (err instanceof Error && (err.message.includes('already') || err.message.includes('not found'))) {
      throw err;
    }
    handleFirestoreError(err, OperationType.UPDATE, `payments/${params.payment.id}`);
  }
}

export async function adminRejectPayment(params: {
  payment: SubscriptionPayment;
  adminUid: string;
  adminName: string;
  notes: string;
}): Promise<void> {
  try {
    await updateDoc(doc(db, 'payments', params.payment.id), {
      status: 'rejected',
      approvedBy: params.adminUid,
      approvedAt: new Date().toISOString(),
      notes: params.notes.slice(0, 300),
    });
    await logAudit(
      params.payment.businessId,
      params.adminUid,
      params.adminName,
      'PAYMENT_REJECTED',
      'payment',
      params.payment.id,
      `Rejected M-Pesa ${params.payment.mpesaTransactionCode}: ${params.notes}`
    );
    await logAdminAudit({
      actorUid: params.adminUid,
      actorName: params.adminName,
      action: 'PAYMENT_REJECTED',
      targetBusinessId: params.payment.businessId,
      targetBusinessName: params.payment.businessName,
      details: `Rejected M-Pesa ${params.payment.mpesaTransactionCode}: ${params.notes}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `payments/${params.payment.id}`);
  }
}

export async function adminLockBusiness(params: {
  businessId: string;
  businessName: string;
  adminUid: string;
  adminName: string;
  reason: string;
}): Promise<void> {
  const cleanReason = params.reason.trim().slice(0, 300);
  if (!cleanReason) {
    throw new Error('Please enter a reason before suspending this business.');
  }
  const subRef = doc(db, 'businesses', params.businessId, 'subscription', 'current');
  const nowIso = new Date().toISOString();
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(subRef);
      if (!snap.exists()) {
        throw new Error('Subscription document does not exist for this business.');
      }
      const existing = snap.data() as SubscriptionDoc;
      const statusBeforeLock =
        existing.status !== 'locked'
          ? existing.status
          : existing.statusBeforeLock && existing.statusBeforeLock !== 'locked'
          ? existing.statusBeforeLock
          : 'expired';

      tx.update(subRef, {
        status: 'locked',
        manualLocked: true,
        lockedByAdmin: true,
        lockReason: cleanReason,
        lockedByUid: params.adminUid,
        lockedByName: (params.adminName || 'Super Admin').slice(0, 120),
        lockedAt: nowIso,
        statusBeforeLock,
        updatedAt: serverTimestamp(),
        updatedBy: params.adminUid,
      });
    });

    await logAudit(
      params.businessId,
      params.adminUid,
      params.adminName,
      'ADMIN_LOCK',
      'subscription',
      'current',
      `Suspended ${params.businessName}: ${cleanReason}`
    );
    await logAdminAudit({
      actorUid: params.adminUid,
      actorName: params.adminName,
      action: 'ADMIN_LOCK',
      targetBusinessId: params.businessId,
      targetBusinessName: params.businessName,
      details: `Suspended ${params.businessName}: ${cleanReason}`,
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes('reason')) throw err;
    handleFirestoreError(err, OperationType.UPDATE, `businesses/${params.businessId}/subscription/current`);
  }
}

export async function adminUnlockBusiness(params: {
  businessId: string;
  businessName: string;
  adminUid: string;
  adminName: string;
}): Promise<void> {
  const subRef = doc(db, 'businesses', params.businessId, 'subscription', 'current');
  await fetchServerTimeOffsetMs(false).catch(() => 0);
  const nowMs = getServerAdjustedNowMs();
  let restoredStatus = 'active';
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(subRef);
      if (!snap.exists()) {
        throw new Error('Subscription document does not exist for this business.');
      }
      const existing = snap.data() as SubscriptionDoc;
      restoredStatus = computeUnlockStatusRestore(existing, nowMs);
      tx.update(subRef, {
        status: restoredStatus,
        manualLocked: false,
        lockedByAdmin: false,
        lockReason: '',
        lockedByUid: '',
        lockedByName: '',
        lockedAt: '',
        statusBeforeLock: restoredStatus,
        updatedAt: serverTimestamp(),
        updatedBy: params.adminUid,
      });
    });

    await logAudit(
      params.businessId,
      params.adminUid,
      params.adminName,
      'ADMIN_UNLOCK',
      'subscription',
      'current',
      `Unlocked ${params.businessName} (restored status: ${restoredStatus})`
    );
    await logAdminAudit({
      actorUid: params.adminUid,
      actorName: params.adminName,
      action: 'ADMIN_UNLOCK',
      targetBusinessId: params.businessId,
      targetBusinessName: params.businessName,
      details: `Unlocked ${params.businessName} (restored status: ${restoredStatus})`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `businesses/${params.businessId}/subscription/current`);
  }
}

export async function adminUpdateSubscription(params: {
  businessId: string;
  businessName?: string;
  adminUid: string;
  adminName: string;
  updates: Partial<
    Pick<
      SubscriptionDoc,
      | 'status'
      | 'trialEndsAt'
      | 'currentPeriodStart'
      | 'currentPeriodEnd'
      | 'manualLocked'
      | 'lockedByAdmin'
      | 'lockReason'
      | 'lockedByUid'
      | 'lockedByName'
      | 'lockedAt'
      | 'statusBeforeLock'
    >
  >;
  auditAction: string;
  auditDetails: string;
}): Promise<void> {
  try {
    await updateDoc(doc(db, 'businesses', params.businessId, 'subscription', 'current'), {
      ...params.updates,
      updatedAt: serverTimestamp(),
      updatedBy: params.adminUid,
    });
    await logAudit(
      params.businessId,
      params.adminUid,
      params.adminName,
      params.auditAction,
      'subscription',
      'current',
      params.auditDetails
    );
    await logAdminAudit({
      actorUid: params.adminUid,
      actorName: params.adminName,
      action: params.auditAction,
      targetBusinessId: params.businessId,
      targetBusinessName: params.businessName || params.businessId,
      details: params.auditDetails,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `businesses/${params.businessId}/subscription/current`);
  }
}

export async function logSupportAccess(params: {
  businessId: string;
  adminUid: string;
  adminEmail: string;
  adminName: string;
  action: SupportAccessLog['action'];
  section: string;
  targetId?: string;
  reason?: string;
}): Promise<void> {
  if (!params.businessId || !params.adminUid) return;
  const id = generateId('sup');
  const payload: Record<string, unknown> = {
    id,
    businessId: params.businessId,
    adminUid: params.adminUid,
    adminEmail: (params.adminEmail || 'admin@jeffsales360.local').slice(0, 200),
    adminName: (params.adminName || 'Super Admin').slice(0, 120),
    action: params.action,
    section: (params.section || 'dashboard').slice(0, 80),
    createdAt: serverTimestamp(),
  };
  if (params.targetId) {
    payload.targetId = params.targetId.slice(0, 128);
  }
  if (params.reason) {
    payload.reason = params.reason.slice(0, 300);
  }
  try {
    await setDoc(doc(db, 'businesses', params.businessId, 'supportAccessLogs', id), payload);
  } catch {
    // Non-fatal support audit logging
  }
}

export async function fetchSupportAccessLogs(
  businessId: string,
  limitCount = 80
): Promise<SupportAccessLog[]> {
  if (!businessId) return [];
  try {
    const snap = await getDocs(
      query(
        collection(db, 'businesses', businessId, 'supportAccessLogs'),
        orderBy('createdAt', 'desc'),
        limit(limitCount)
      )
    );
    return snap.docs.map((d) => d.data() as SupportAccessLog);
  } catch {
    return [];
  }
}

function formatKES(n: number): string {
  return `KES ${n.toLocaleString('en-KE')}`;
}

export interface AdminBusinessOverview {
  business: Business;
  subscription: SubscriptionDoc | null;
  activity: BusinessActivity | null;
  ownerName: string;
  staffCount: number;
  errorCount: number;
}

export async function fetchAllBusinessesForAdmin(): Promise<AdminBusinessOverview[]> {
  try {
    const [bizSnap, activitySnap, errsSnap] = await Promise.all([
      getDocs(query(collection(db, 'businesses'), limit(200))),
      getDocs(query(collection(db, 'businessActivity'), limit(200))).catch(() => null),
      getDocs(query(collection(db, 'errorLogs'), orderBy('createdAt', 'desc'), limit(200))).catch(() => null),
    ]);

    const activityMap = new Map<string, BusinessActivity>();
    if (activitySnap) {
      for (const aDoc of activitySnap.docs) {
        const act = aDoc.data() as BusinessActivity;
        activityMap.set(act.businessId || aDoc.id, act);
      }
    }

    const errorCountMap = new Map<string, number>();
    if (errsSnap) {
      for (const eDoc of errsSnap.docs) {
        const entry = eDoc.data() as ErrorLogEntry;
        if (entry.businessId) {
          errorCountMap.set(entry.businessId, (errorCountMap.get(entry.businessId) || 0) + 1);
        }
      }
    }

    const businessesList = bizSnap.docs.map((d) => d.data() as Business);
    const results: AdminBusinessOverview[] = [];
    const chunkSize = 20;

    for (let i = 0; i < businessesList.length; i += chunkSize) {
      const slice = businessesList.slice(i, i + chunkSize);
      const batchRows = await Promise.all(
        slice.map(async (business) => {
          let subscription: SubscriptionDoc | null = null;
          let ownerName = '';
          let staffCount = 0;

          const [subRes, membersRes] = await Promise.allSettled([
            getDoc(doc(db, 'businesses', business.id, 'subscription', 'current')),
            getDocs(query(collection(db, 'businesses', business.id, 'members'), limit(100))),
          ]);

          if (subRes.status === 'fulfilled' && subRes.value.exists()) {
            subscription = subRes.value.data() as SubscriptionDoc;
          }

          if (membersRes.status === 'fulfilled') {
            const membersDocs = membersRes.value.docs.map((m) => m.data() as BusinessMember);
            staffCount = membersDocs.filter((m) => m.active !== false).length;
            const ownerMember =
              membersDocs.find((m) => m.role === 'owner' || m.uid === business.ownerUid) ||
              membersDocs[0];
            ownerName = ownerMember?.name || '';
          }

          return {
            business,
            subscription,
            activity: activityMap.get(business.id) || null,
            ownerName: ownerName || business.name,
            staffCount,
            errorCount: errorCountMap.get(business.id) || 0,
          };
        })
      );
      results.push(...batchRows);
    }

    return results;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'businesses');
  }
}

// ============================================================================
// CASHIER SHIFTS (SUPERMARKET) & CYBER SERVICE PRESETS
// ============================================================================
export async function openCashierShift(params: {
  businessId: string;
  branchId: string;
  cashierUid: string;
  cashierName: string;
  openingFloat: number;
  notes?: string;
}): Promise<string> {
  const id = generateId('shift');
  try {
    notifyPendingWrite(1);
    await setDoc(doc(db, 'businesses', params.businessId, 'cashierShifts', id), {
      id,
      businessId: params.businessId,
      branchId: params.branchId,
      cashierUid: params.cashierUid,
      cashierName: params.cashierName.slice(0, 120),
      openingFloat: Math.max(0, Number(params.openingFloat)),
      closingCashCount: 0,
      expectedCash: Math.max(0, Number(params.openingFloat)),
      cashSalesTotal: 0,
      mpesaSalesTotal: 0,
      cardSalesTotal: 0,
      salesCount: 0,
      variance: 0,
      status: 'open',
      notes: (params.notes || '').slice(0, 240),
      openedAt: new Date().toISOString(),
      closedAt: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `businesses/${params.businessId}/cashierShifts/${id}`);
  }
}

export async function closeCashierShift(params: {
  businessId: string;
  shift: CashierShift;
  closingCashCount: number;
  cashSalesTotal: number;
  mpesaSalesTotal: number;
  cardSalesTotal: number;
  salesCount: number;
  notes?: string;
  actorUid?: string;
  actorName?: string;
}): Promise<void> {
  const expectedCash = Number(params.shift.openingFloat) + Number(params.cashSalesTotal);
  const variance = Number(params.closingCashCount) - expectedCash;
  try {
    notifyPendingWrite(1);
    await updateDoc(doc(db, 'businesses', params.businessId, 'cashierShifts', params.shift.id), {
      closingCashCount: Number(params.closingCashCount),
      expectedCash,
      cashSalesTotal: Number(params.cashSalesTotal),
      mpesaSalesTotal: Number(params.mpesaSalesTotal),
      cardSalesTotal: Number(params.cardSalesTotal),
      salesCount: Number(params.salesCount),
      variance,
      status: 'closed',
      notes: (params.notes ?? params.shift.notes ?? '').slice(0, 240),
      closedAt: new Date().toISOString(),
      updatedAt: serverTimestamp(),
    });
    await logAudit(
      params.businessId,
      params.actorUid || params.shift.cashierUid,
      params.actorName || params.shift.cashierName,
      'END_OF_DAY_CLOSE',
      'cashierShift',
      params.shift.id,
      `Closed shift for ${params.shift.cashierName}: Expected ${formatKES(expectedCash)}, Counted ${formatKES(params.closingCashCount)}, Variance ${variance >= 0 ? '+' : ''}${formatKES(variance)}`
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `businesses/${params.businessId}/cashierShifts/${params.shift.id}`);
  }
}

export const KENYAN_CYBER_DEFAULT_SERVICES = [
  { id: 'cyber_srv_bw', name: 'B/W Printing', category: 'Printing', price: 10, unit: 'page' },
  { id: 'cyber_srv_clr', name: 'Colour Printing', category: 'Printing', price: 30, unit: 'page' },
  { id: 'cyber_srv_copy', name: 'Photocopy', category: 'Copying', price: 5, unit: 'page' },
  { id: 'cyber_srv_scan', name: 'Document Scanning', category: 'Scanning', price: 20, unit: 'page' },
  { id: 'cyber_srv_type', name: 'Typing & Editing', category: 'Typing', price: 30, unit: 'page' },
  { id: 'cyber_srv_pass', name: 'Passport Photos (4 pcs)', category: 'Photography', price: 150, unit: 'set' },
  { id: 'cyber_srv_lam', name: 'Lamination A4', category: 'Finishing', price: 50, unit: 'page' },
  { id: 'cyber_srv_bind', name: 'Spiral Binding', category: 'Finishing', price: 80, unit: 'book' },
  { id: 'cyber_srv_cv', name: 'CV Writing & Formatting', category: 'Documents', price: 300, unit: 'service' },
  { id: 'cyber_srv_ecitizen', name: 'eCitizen Service', category: 'Government', price: 150, unit: 'service' },
  { id: 'cyber_srv_kra', name: 'KRA PIN / iTax Returns', category: 'Government', price: 150, unit: 'service' },
  { id: 'cyber_srv_sha', name: 'SHA Registration / Update', category: 'Government', price: 150, unit: 'service' },
  { id: 'cyber_srv_ntsa', name: 'NTSA TIMS / DL Application', category: 'Government', price: 200, unit: 'service' },
  { id: 'cyber_srv_helb', name: 'HELB Application', category: 'Government', price: 200, unit: 'service' },
  { id: 'cyber_srv_kuccps', name: 'KUCCPS Placement', category: 'Government', price: 250, unit: 'service' },
];

export async function seedDefaultCyberServices(businessId: string): Promise<void> {
  const batch = writeBatch(db);
  for (const s of KENYAN_CYBER_DEFAULT_SERVICES) {
    batch.set(doc(db, 'businesses', businessId, 'services', s.id), {
      ...s,
      businessId,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
  try {
    notifyPendingWrite(1);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${businessId}/services`);
  }
}

// ============================================================================
// KINYOZI / BARBERSHOP (STAGE K1): SERVICES, CHAIRS & BARBERS
// ============================================================================
export const KINYOZI_DEFAULT_ADDONS: KinyoziServiceAddon[] = [
  { id: 'addon_dye', name: 'Hair Dye Add-on', price: 200, durationMinutes: 15 },
  { id: 'addon_wash', name: 'Hair Wash Add-on', price: 100, durationMinutes: 10 },
  { id: 'addon_scrub', name: 'Facial Scrub Add-on', price: 300, durationMinutes: 15 },
  { id: 'addon_towel', name: 'Hot Towel Finish', price: 100, durationMinutes: 5 },
];

export const KINYOZI_DEFAULT_SERVICES: Array<{
  id: string;
  name: string;
  category: string;
  price: number;
  durationMinutes: number;
  priceVaries?: boolean;
  addons?: KinyoziServiceAddon[];
}> = [
  { id: 'k_srv_adult_cut', name: 'Haircut (Adult)', category: 'Haircuts', price: 300, durationMinutes: 30, addons: [KINYOZI_DEFAULT_ADDONS[1], KINYOZI_DEFAULT_ADDONS[3]] },
  { id: 'k_srv_kids_cut', name: 'Kids Cut', category: 'Haircuts', price: 200, durationMinutes: 25 },
  { id: 'k_srv_skin_fade', name: 'Skin Fade', category: 'Haircuts', price: 400, durationMinutes: 40, addons: [KINYOZI_DEFAULT_ADDONS[0], KINYOZI_DEFAULT_ADDONS[1]] },
  { id: 'k_srv_shave', name: 'Shave', category: 'Beard & Shave', price: 150, durationMinutes: 20, addons: [KINYOZI_DEFAULT_ADDONS[3]] },
  { id: 'k_srv_beard_trim', name: 'Beard Trim / Shaping', category: 'Beard & Shave', price: 200, durationMinutes: 20, addons: [KINYOZI_DEFAULT_ADDONS[0], KINYOZI_DEFAULT_ADDONS[3]] },
  { id: 'k_srv_cut_beard', name: 'Haircut + Beard', category: 'Haircuts', price: 450, durationMinutes: 45, addons: [KINYOZI_DEFAULT_ADDONS[1], KINYOZI_DEFAULT_ADDONS[2]] },
  { id: 'k_srv_dread_retwist', name: 'Dreadlocks (Retwist)', category: 'Dreadlocks & Braids', price: 1000, durationMinutes: 90, priceVaries: true, addons: [KINYOZI_DEFAULT_ADDONS[1]] },
  { id: 'k_srv_dread_starter', name: 'Dreadlocks (Starter)', category: 'Dreadlocks & Braids', price: 2500, durationMinutes: 150, priceVaries: true },
  { id: 'k_srv_cornrows', name: 'Cornrows / Braids', category: 'Dreadlocks & Braids', price: 800, durationMinutes: 75, priceVaries: true },
  { id: 'k_srv_hair_wash', name: 'Hair Wash', category: 'Wash & Grooming', price: 150, durationMinutes: 15 },
  { id: 'k_srv_hair_dye', name: 'Hair Dye / Colour', category: 'Wash & Grooming', price: 400, durationMinutes: 30, priceVaries: true },
  { id: 'k_srv_facial', name: 'Facial / Scrub', category: 'Wash & Grooming', price: 500, durationMinutes: 30 },
  { id: 'k_srv_head_massage', name: 'Head Massage', category: 'Wash & Grooming', price: 300, durationMinutes: 20 },
  { id: 'k_srv_eyebrows', name: 'Eyebrow Shaping', category: 'Beard & Shave', price: 100, durationMinutes: 10 },
  { id: 'k_srv_ironing', name: 'Ironing / Straightening', category: 'Haircuts', price: 300, durationMinutes: 25 },
];

export const KINYOZI_SALON_SERVICES: Array<{
  id: string;
  name: string;
  category: string;
  price: number;
  durationMinutes: number;
  priceVaries?: boolean;
}> = [
  { id: 'k_srv_weave', name: 'Weave', category: 'Salon & Beauty', price: 1500, durationMinutes: 120, priceVaries: true },
  { id: 'k_srv_relaxer', name: 'Relaxer', category: 'Salon & Beauty', price: 1000, durationMinutes: 60, priceVaries: true },
  { id: 'k_srv_manicure', name: 'Manicure', category: 'Salon & Beauty', price: 500, durationMinutes: 45 },
  { id: 'k_srv_pedicure', name: 'Pedicure', category: 'Salon & Beauty', price: 800, durationMinutes: 60 },
];

export async function seedDefaultKinyoziServices(params: {
  businessId: string;
  includeSalon?: boolean;
  actorUid?: string;
  actorName?: string;
}): Promise<number> {
  const list = params.includeSalon
    ? [...KINYOZI_DEFAULT_SERVICES, ...KINYOZI_SALON_SERVICES]
    : KINYOZI_DEFAULT_SERVICES;
  const batch = writeBatch(db);
  for (const s of list) {
    batch.set(doc(db, 'businesses', params.businessId, 'kinyoziServices', s.id), {
      id: s.id,
      businessId: params.businessId,
      name: s.name,
      category: s.category,
      price: s.price,
      durationMinutes: s.durationMinutes,
      defaultCommissionRate: null,
      priceVaries: Boolean(s.priceVaries),
      addons: 'addons' in s && Array.isArray(s.addons) ? s.addons : [],
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
  try {
    notifyPendingWrite(1);
    await batch.commit();
    if (params.actorUid && params.actorName) {
      await logAudit(
        params.businessId,
        params.actorUid,
        params.actorName,
        'KINYOZI_SERVICES_SEEDED',
        'kinyoziService',
        params.businessId,
        `Loaded ${list.length} default Kinyozi services${params.includeSalon ? ' (including Salon services)' : ''}`
      );
    }
    return list.length;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${params.businessId}/kinyoziServices`);
  }
}

export async function saveKinyoziService(params: {
  businessId: string;
  service: Omit<KinyoziService, 'id' | 'businessId' | 'createdAt' | 'updatedAt'> & { id?: string };
  previous?: KinyoziService | null;
  isUpdate?: boolean;
  actorUid?: string;
  actorName?: string;
}): Promise<string> {
  const id = params.service.id || generateId('ksrv');
  const srvRef = doc(db, 'businesses', params.businessId, 'kinyoziServices', id);
  let shouldUpdate = params.isUpdate ?? Boolean(params.previous);
  if (params.isUpdate === undefined && !params.previous && params.service.id) {
    try {
      shouldUpdate = (await getDoc(srvRef)).exists();
    } catch {
      shouldUpdate = false;
    }
  }
  const cleanAddons: KinyoziServiceAddon[] = (params.service.addons || []).slice(0, 20).map((a) => ({
    id: (a.id || generateId('kadd')).slice(0, 128),
    name: a.name.trim().slice(0, 80),
    price: Math.max(0, Number(a.price || 0)),
    durationMinutes: Math.max(0, Math.min(480, Math.round(Number(a.durationMinutes || 0)))),
  }));
  const rate =
    params.service.defaultCommissionRate === null || params.service.defaultCommissionRate === undefined
      ? null
      : Math.max(0, Math.min(100, Number(params.service.defaultCommissionRate)));

  try {
    notifyPendingWrite(1);
    if (shouldUpdate) {
      await updateDoc(srvRef, {
        name: params.service.name.trim().slice(0, 120),
        category: params.service.category.trim().slice(0, 80),
        price: Math.max(0, Number(params.service.price)),
        durationMinutes: Math.max(1, Math.min(720, Math.round(Number(params.service.durationMinutes || 30)))),
        defaultCommissionRate: rate,
        priceVaries: Boolean(params.service.priceVaries),
        addons: cleanAddons,
        active: Boolean(params.service.active),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(srvRef, {
        id,
        businessId: params.businessId,
        name: params.service.name.trim().slice(0, 120),
        category: params.service.category.trim().slice(0, 80),
        price: Math.max(0, Number(params.service.price)),
        durationMinutes: Math.max(1, Math.min(720, Math.round(Number(params.service.durationMinutes || 30)))),
        defaultCommissionRate: rate,
        priceVaries: Boolean(params.service.priceVaries),
        addons: cleanAddons,
        active: params.service.active ?? true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    if (params.actorUid && params.actorName) {
      const prev = params.previous;
      const changes: string[] = [];
      if (!prev) {
        changes.push(`Created service "${params.service.name}" at KES ${params.service.price}`);
      } else {
        if (prev.price !== Number(params.service.price)) {
          changes.push(`Price KES ${prev.price} -> KES ${params.service.price}`);
        }
        if (prev.defaultCommissionRate !== rate) {
          changes.push(`Commission ${prev.defaultCommissionRate ?? 'default'}% -> ${rate ?? 'default'}%`);
        }
        if (prev.active !== Boolean(params.service.active)) {
          changes.push(params.service.active ? 'Restored active' : 'Archived');
        }
        if (changes.length === 0) {
          changes.push(`Updated service "${params.service.name}"`);
        }
      }
      await logAudit(
        params.businessId,
        params.actorUid,
        params.actorName,
        prev ? 'KINYOZI_SERVICE_UPDATED' : 'KINYOZI_SERVICE_CREATED',
        'kinyoziService',
        id,
        `${params.service.name}: ${changes.join('; ')}`.slice(0, 500)
      );
    }
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${params.businessId}/kinyoziServices/${id}`);
  }
}

export async function softDeleteKinyoziService(params: {
  businessId: string;
  serviceId: string;
  serviceName: string;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  try {
    notifyPendingWrite(1);
    await updateDoc(doc(db, 'businesses', params.businessId, 'kinyoziServices', params.serviceId), {
      active: false,
      updatedAt: serverTimestamp(),
    });
    await logAudit(
      params.businessId,
      params.actorUid,
      params.actorName,
      'KINYOZI_SERVICE_ARCHIVED',
      'kinyoziService',
      params.serviceId,
      `Archived service "${params.serviceName}"`
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `businesses/${params.businessId}/kinyoziServices/${params.serviceId}`);
  }
}

export async function saveKinyoziChair(params: {
  businessId: string;
  chair: Omit<KinyoziChair, 'id' | 'businessId' | 'createdAt' | 'updatedAt'> & { id?: string };
  isUpdate?: boolean;
  actorUid?: string;
  actorName?: string;
}): Promise<string> {
  const id = params.chair.id || generateId('kchr');
  const chairRef = doc(db, 'businesses', params.businessId, 'kinyoziChairs', id);
  let shouldUpdate = params.isUpdate ?? false;
  if (params.isUpdate === undefined && params.chair.id) {
    try {
      shouldUpdate = (await getDoc(chairRef)).exists();
    } catch {
      shouldUpdate = false;
    }
  }
  try {
    notifyPendingWrite(1);
    if (shouldUpdate) {
      await updateDoc(chairRef, {
        name: params.chair.name.trim().slice(0, 60),
        chairType: params.chair.chairType || 'Barber Chair',
        status: params.chair.status || 'free',
        assignedBarberId: (params.chair.assignedBarberId || '').slice(0, 128),
        assignedBarberName: (params.chair.assignedBarberName || '').slice(0, 120),
        currentCustomerName: (params.chair.currentCustomerName || '').slice(0, 120),
        currentServiceName: (params.chair.currentServiceName || '').slice(0, 120),
        serviceStartedAt: (params.chair.serviceStartedAt || '').slice(0, 40),
        notes: (params.chair.notes || '').slice(0, 240),
        sortOrder: Math.max(0, Math.min(10000, Number(params.chair.sortOrder ?? 0))),
        active: params.chair.active ?? true,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(chairRef, {
        id,
        businessId: params.businessId,
        branchId: params.chair.branchId,
        name: params.chair.name.trim().slice(0, 60),
        chairType: params.chair.chairType || 'Barber Chair',
        status: params.chair.status || 'free',
        assignedBarberId: (params.chair.assignedBarberId || '').slice(0, 128),
        assignedBarberName: (params.chair.assignedBarberName || '').slice(0, 120),
        currentCustomerName: (params.chair.currentCustomerName || '').slice(0, 120),
        currentServiceName: (params.chair.currentServiceName || '').slice(0, 120),
        serviceStartedAt: (params.chair.serviceStartedAt || '').slice(0, 40),
        notes: (params.chair.notes || '').slice(0, 240),
        sortOrder: Math.max(0, Math.min(10000, Number(params.chair.sortOrder ?? 0))),
        active: params.chair.active ?? true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    if (params.actorUid && params.actorName) {
      await logAudit(
        params.businessId,
        params.actorUid,
        params.actorName,
        shouldUpdate ? 'KINYOZI_CHAIR_UPDATED' : 'KINYOZI_CHAIR_CREATED',
        'kinyoziChair',
        id,
        `${shouldUpdate ? 'Updated' : 'Created'} chair "${params.chair.name}" (${params.chair.chairType})`
      );
    }
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${params.businessId}/kinyoziChairs/${id}`);
  }
}

export async function bulkCreateKinyoziChairs(params: {
  businessId: string;
  branchId: string;
  prefix: string;
  startNum: number;
  endNum: number;
  chairType: KinyoziChairType;
  baseSortOrder?: number;
  actorUid?: string;
  actorName?: string;
}): Promise<number> {
  const count = Math.max(0, Math.min(50, params.endNum - params.startNum + 1));
  if (count <= 0) throw new Error('End number must be greater than or equal to start number.');
  const batch = writeBatch(db);
  let order = params.baseSortOrder ?? 0;
  for (let i = params.startNum; i <= params.endNum && i < params.startNum + 50; i++) {
    const id = generateId('kchr');
    order += 1;
    batch.set(doc(db, 'businesses', params.businessId, 'kinyoziChairs', id), {
      id,
      businessId: params.businessId,
      branchId: params.branchId,
      name: `${params.prefix.trim()} ${i}`.slice(0, 60),
      chairType: params.chairType,
      status: 'free',
      assignedBarberId: '',
      assignedBarberName: '',
      currentCustomerName: '',
      currentServiceName: '',
      serviceStartedAt: '',
      notes: '',
      sortOrder: order,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
  try {
    notifyPendingWrite(1);
    await batch.commit();
    if (params.actorUid && params.actorName) {
      await logAudit(
        params.businessId,
        params.actorUid,
        params.actorName,
        'KINYOZI_CHAIRS_BULK_CREATED',
        'kinyoziChair',
        params.branchId,
        `Created ${count} chairs (${params.prefix} ${params.startNum}–${params.endNum})`
      );
    }
    return count;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${params.businessId}/kinyoziChairs`);
  }
}

export async function updateKinyoziChairStatus(params: {
  businessId: string;
  chairId: string;
  status: KinyoziChairStatus;
  assignedBarberId?: string;
  assignedBarberName?: string;
  currentCustomerName?: string;
  currentServiceName?: string;
  serviceStartedAt?: string;
  notes?: string;
}): Promise<void> {
  const isBusy = params.status === 'busy';
  const payload: Record<string, unknown> = {
    status: params.status,
    assignedBarberId: (params.assignedBarberId ?? '').slice(0, 128),
    assignedBarberName: (params.assignedBarberName ?? '').slice(0, 120),
    currentCustomerName: isBusy ? (params.currentCustomerName ?? '').slice(0, 120) : '',
    currentServiceName: isBusy ? (params.currentServiceName ?? '').slice(0, 120) : '',
    serviceStartedAt: isBusy ? (params.serviceStartedAt || new Date().toISOString()).slice(0, 40) : '',
    updatedAt: serverTimestamp(),
  };
  if (params.notes !== undefined) {
    payload.notes = params.notes.slice(0, 240);
  }
  try {
    notifyPendingWrite(1);
    await updateDoc(doc(db, 'businesses', params.businessId, 'kinyoziChairs', params.chairId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `businesses/${params.businessId}/kinyoziChairs/${params.chairId}`);
  }
}

export async function softDeleteKinyoziChair(params: {
  businessId: string;
  chairId: string;
  chairName: string;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  try {
    notifyPendingWrite(1);
    await updateDoc(doc(db, 'businesses', params.businessId, 'kinyoziChairs', params.chairId), {
      active: false,
      status: 'out_of_service',
      assignedBarberId: '',
      assignedBarberName: '',
      currentCustomerName: '',
      currentServiceName: '',
      serviceStartedAt: '',
      updatedAt: serverTimestamp(),
    });
    await logAudit(
      params.businessId,
      params.actorUid,
      params.actorName,
      'KINYOZI_CHAIR_ARCHIVED',
      'kinyoziChair',
      params.chairId,
      `Archived chair "${params.chairName}"`
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `businesses/${params.businessId}/kinyoziChairs/${params.chairId}`);
  }
}

export async function saveKinyoziBarber(params: {
  businessId: string;
  barber: Omit<KinyoziBarber, 'id' | 'businessId' | 'createdAt' | 'updatedAt'> & { id?: string };
  previous?: KinyoziBarber | null;
  isUpdate?: boolean;
  actorUid?: string;
  actorName?: string;
}): Promise<string> {
  const id = params.barber.id || generateId('kbrb');
  const barberRef = doc(db, 'businesses', params.businessId, 'kinyoziBarbers', id);
  let shouldUpdate = params.isUpdate ?? Boolean(params.previous);
  if (params.isUpdate === undefined && !params.previous && params.barber.id) {
    try {
      shouldUpdate = (await getDoc(barberRef)).exists();
    } catch {
      shouldUpdate = false;
    }
  }
  const trimmedPhone = (params.barber.phone || '').trim();
  const normalizedPhone = trimmedPhone ? normalizeKenyanPhone(trimmedPhone) || trimmedPhone : '';
  const wh: KinyoziWorkingHours = {
    start: (params.barber.workingHours?.start || '08:00').slice(0, 10),
    end: (params.barber.workingHours?.end || '20:00').slice(0, 10),
    breakStart: (params.barber.workingHours?.breakStart || '').slice(0, 10),
    breakEnd: (params.barber.workingHours?.breakEnd || '').slice(0, 10),
    daysOff: (params.barber.workingHours?.daysOff || []).slice(0, 7),
  };
  const cleanOverrides: Record<string, number> = {};
  for (const [k, v] of Object.entries(params.barber.serviceCommissionOverrides || {}).slice(0, 80)) {
    const num = Number(v);
    if (!Number.isNaN(num) && num >= 0 && num <= 100) {
      cleanOverrides[k] = num;
    }
  }
  const cleanPayload = {
    branchId: params.barber.branchId,
    staffUid: (params.barber.staffUid || '').slice(0, 128),
    name: params.barber.name.trim().slice(0, 120),
    phone: normalizedPhone.slice(0, 30),
    chairId: (params.barber.chairId || '').slice(0, 128),
    chairName: (params.barber.chairName || '').slice(0, 60),
    workingHours: wh,
    skills: (params.barber.skills || []).slice(0, 60),
    photoUrl: (params.barber.photoUrl || '').slice(0, 150000),
    active: Boolean(params.barber.active),
    payModel: params.barber.payModel as KinyoziPayModel,
    commissionRate: Math.max(0, Math.min(100, Number(params.barber.commissionRate || 0))),
    serviceCommissionOverrides: cleanOverrides,
    chairRentAmount: Math.max(0, Number(params.barber.chairRentAmount || 0)),
    chairRentFrequency: params.barber.chairRentFrequency || 'daily',
    baseSalary: Math.max(0, Number(params.barber.baseSalary || 0)),
    fixedPerServiceAmount: Math.max(0, Number(params.barber.fixedPerServiceAmount || 0)),
  };

  try {
    notifyPendingWrite(1);
    if (shouldUpdate) {
      await updateDoc(barberRef, {
        ...cleanPayload,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(barberRef, {
        id,
        businessId: params.businessId,
        ...cleanPayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    if (params.actorUid && params.actorName) {
      const prev = params.previous;
      const details: string[] = [];
      if (!prev) {
        details.push(`Added barber "${cleanPayload.name}" (${cleanPayload.payModel})`);
      } else {
        if (prev.payModel !== cleanPayload.payModel) {
          details.push(`Pay model ${prev.payModel} -> ${cleanPayload.payModel}`);
        }
        if (prev.commissionRate !== cleanPayload.commissionRate) {
          details.push(`Commission ${prev.commissionRate}% -> ${cleanPayload.commissionRate}%`);
        }
        if (prev.chairRentAmount !== cleanPayload.chairRentAmount) {
          details.push(`Chair rent KES ${prev.chairRentAmount} -> KES ${cleanPayload.chairRentAmount}`);
        }
        if (prev.active !== cleanPayload.active) {
          details.push(cleanPayload.active ? 'Reactivated' : 'Deactivated');
        }
        if (details.length === 0) {
          details.push(`Updated profile for "${cleanPayload.name}"`);
        }
      }
      await logAudit(
        params.businessId,
        params.actorUid,
        params.actorName,
        prev ? 'KINYOZI_BARBER_UPDATED' : 'KINYOZI_BARBER_CREATED',
        'kinyoziBarber',
        id,
        details.join('; ').slice(0, 500)
      );
    }
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${params.businessId}/kinyoziBarbers/${id}`);
  }
}

export async function softDeleteKinyoziBarber(params: {
  businessId: string;
  barberId: string;
  barberName: string;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  try {
    notifyPendingWrite(1);
    await updateDoc(doc(db, 'businesses', params.businessId, 'kinyoziBarbers', params.barberId), {
      active: false,
      updatedAt: serverTimestamp(),
    });
    await logAudit(
      params.businessId,
      params.actorUid,
      params.actorName,
      'KINYOZI_BARBER_DEACTIVATED',
      'kinyoziBarber',
      params.barberId,
      `Deactivated barber "${params.barberName}"`
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `businesses/${params.businessId}/kinyoziBarbers/${params.barberId}`);
  }
}

// ============================================================================
// OPTIONAL DEMO DATA SEED & CLEAR (TAILORED BY BUSINESS TYPE)
// ============================================================================
export async function seedSampleBusinessData(params: {
  businessId: string;
  branchId: string;
  businessType: BusinessType;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const batch = writeBatch(db);

  const soonDate = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const laterDate = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  const shopProducts = [
    { id: 'demo_prod_1', name: 'Jogoo Maize Meal 2kg', sku: 'JOG-2KG', barcode: '6161100010011', category: 'Groceries', buyingPrice: 145, sellingPrice: 185, stockQty: 42, reorderLevel: 10, unit: 'pack', expiryDate: laterDate },
    { id: 'demo_prod_2', name: 'Brookside Fresh Milk 500ml', sku: 'BRK-500', barcode: '6161100020027', category: 'Dairy', buyingPrice: 52, sellingPrice: 65, stockQty: 28, reorderLevel: 12, unit: 'pcs', expiryDate: soonDate },
    { id: 'demo_prod_3', name: 'Elianto Cooking Oil 1L', sku: 'ELI-1L', barcode: '6161100030033', category: 'Cooking', buyingPrice: 280, sellingPrice: 340, stockQty: 18, reorderLevel: 6, unit: 'litre', expiryDate: laterDate },
    { id: 'demo_prod_4', name: 'Kabras Sugar 2kg', sku: 'KAB-2KG', barcode: '6161100040049', category: 'Groceries', buyingPrice: 270, sellingPrice: 330, stockQty: 24, reorderLevel: 8, unit: 'pack', expiryDate: laterDate },
    { id: 'demo_prod_5', name: 'Coca-Cola Soda 500ml', sku: 'COK-500', barcode: '6161100060061', category: 'Beverages', buyingPrice: 55, sellingPrice: 75, stockQty: 36, reorderLevel: 12, unit: 'pcs', expiryDate: laterDate },
    { id: 'demo_prod_6', name: 'Geisha Bathing Soap 225g', sku: 'GEI-225', barcode: '6161100070078', category: 'Toiletries', buyingPrice: 95, sellingPrice: 130, stockQty: 4, reorderLevel: 6, unit: 'pcs', expiryDate: '' },
  ];

  const supermarketProducts = [
    ...shopProducts,
    { id: 'demo_prod_7', name: 'Fresh Sukuma / Tomatoes (Weighed)', sku: 'PRO-KG1', barcode: '2001001000012', category: 'Fresh Produce', buyingPrice: 80, sellingPrice: 130, stockQty: 35.5, reorderLevel: 8, unit: 'kg', expiryDate: soonDate },
    { id: 'demo_prod_8', name: 'Pishori Rice Basmati (Loose)', sku: 'RIC-KG1', barcode: '2001001000029', category: 'Groceries', buyingPrice: 165, sellingPrice: 220, stockQty: 60, reorderLevel: 15, unit: 'kg', expiryDate: laterDate },
    { id: 'demo_prod_9', name: 'Festive White Bread 400g', sku: 'BRD-400', barcode: '6161100080085', category: 'Dairy & Bakery', buyingPrice: 52, sellingPrice: 65, stockQty: 19, reorderLevel: 10, unit: 'pcs', expiryDate: soonDate },
    { id: 'demo_prod_10', name: 'Ariel Washing Powder 1kg', sku: 'ARI-1KG', barcode: '6161100090092', category: 'Household', buyingPrice: 310, sellingPrice: 390, stockQty: 14, reorderLevel: 5, unit: 'pack', expiryDate: '' },
  ];

  const cyberProducts = [
    { id: 'demo_prod_1', name: 'A4 Exercise Book 200 Pages', sku: 'EXB-200', barcode: '6161100040049', category: 'Stationery', buyingPrice: 65, sellingPrice: 100, stockQty: 45, reorderLevel: 12, unit: 'pcs', expiryDate: '' },
    { id: 'demo_prod_2', name: 'SanDisk USB Flash Drive 16GB', sku: 'USB-16G', barcode: '6161100050055', category: 'Accessories', buyingPrice: 450, sellingPrice: 700, stockQty: 9, reorderLevel: 3, unit: 'pcs', expiryDate: '' },
    { id: 'demo_prod_3', name: 'Brown A4 Envelopes (Pack of 10)', sku: 'ENV-A4', barcode: '6161100091112', category: 'Stationery', buyingPrice: 80, sellingPrice: 150, stockQty: 20, reorderLevel: 5, unit: 'pack', expiryDate: '' },
    { id: 'demo_prod_4', name: 'BIC Ball Pen Blue', sku: 'BIC-BLU', barcode: '6161100092228', category: 'Stationery', buyingPrice: 15, sellingPrice: 25, stockQty: 80, reorderLevel: 20, unit: 'pcs', expiryDate: '' },
    { id: 'demo_prod_5', name: 'Safaricom / Airtel Airtime Scratch 100', sku: 'AIR-100', barcode: '6161100093334', category: 'Airtime & Bundles', buyingPrice: 95, sellingPrice: 100, stockQty: 25, reorderLevel: 5, unit: 'pcs', expiryDate: '' },
  ];

  const kinyoziProducts = [
    { id: 'demo_prod_1', name: 'Beard Oil 50ml', sku: 'KIN-OIL50', barcode: '6161100081010', category: 'Grooming Retail', buyingPrice: 350, sellingPrice: 600, stockQty: 14, reorderLevel: 4, unit: 'pcs', expiryDate: laterDate },
    { id: 'demo_prod_2', name: 'Aftershave Splash 100ml', sku: 'KIN-AFT100', barcode: '6161100082027', category: 'Grooming Retail', buyingPrice: 280, sellingPrice: 450, stockQty: 18, reorderLevel: 5, unit: 'pcs', expiryDate: laterDate },
    { id: 'demo_prod_3', name: 'Hair Wax / Pomade 150g', sku: 'KIN-WAX150', barcode: '6161100083034', category: 'Hair Care', buyingPrice: 300, sellingPrice: 500, stockQty: 12, reorderLevel: 4, unit: 'pcs', expiryDate: laterDate },
    { id: 'demo_prod_4', name: 'Dreadlock Locking Gel 250g', sku: 'KIN-GEL250', barcode: '6161100084041', category: 'Hair Care', buyingPrice: 420, sellingPrice: 700, stockQty: 8, reorderLevel: 3, unit: 'pcs', expiryDate: laterDate },
    { id: 'demo_prod_5', name: 'Disposable Neck Strips (Roll)', sku: 'KIN-NCK01', barcode: '6161100085058', category: 'Consumables', buyingPrice: 120, sellingPrice: 200, stockQty: 20, reorderLevel: 6, unit: 'pack', expiryDate: '' },
  ];

  const chosenProducts =
    params.businessType === 'supermarket'
      ? supermarketProducts
      : params.businessType === 'cyber'
      ? cyberProducts
      : params.businessType === 'kinyozi'
      ? kinyoziProducts
      : shopProducts;

  for (const p of chosenProducts) {
    batch.set(doc(db, 'businesses', params.businessId, 'products', p.id), {
      ...p,
      businessId: params.businessId,
      branchId: params.branchId,
      supplierId: '',
      imageUrl: '',
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  if (params.businessType === 'kinyozi') {
    for (const s of KINYOZI_DEFAULT_SERVICES) {
      batch.set(doc(db, 'businesses', params.businessId, 'kinyoziServices', s.id), {
        id: s.id,
        businessId: params.businessId,
        name: s.name,
        category: s.category,
        price: s.price,
        durationMinutes: s.durationMinutes,
        defaultCommissionRate: null,
        priceVaries: Boolean(s.priceVaries),
        addons: 'addons' in s && Array.isArray(s.addons) ? s.addons : [],
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    const demoChairs: Array<{ id: string; name: string; chairType: KinyoziChairType; sortOrder: number }> = [
      { id: 'demo_chair_1', name: 'Chair 1', chairType: 'Barber Chair', sortOrder: 1 },
      { id: 'demo_chair_2', name: 'Chair 2', chairType: 'Barber Chair', sortOrder: 2 },
      { id: 'demo_chair_3', name: 'Wash Basin', chairType: 'Wash Basin', sortOrder: 3 },
    ];
    for (const c of demoChairs) {
      batch.set(doc(db, 'businesses', params.businessId, 'kinyoziChairs', c.id), {
        id: c.id,
        businessId: params.businessId,
        branchId: params.branchId,
        name: c.name,
        chairType: c.chairType,
        status: 'free',
        assignedBarberId: '',
        assignedBarberName: '',
        currentCustomerName: '',
        currentServiceName: '',
        serviceStartedAt: '',
        notes: '',
        sortOrder: c.sortOrder,
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    const demoBarbers = [
      {
        id: 'demo_barber_1',
        name: 'Juma Mwangi',
        phone: '+254712345611',
        chairId: 'demo_chair_1',
        chairName: 'Chair 1',
        payModel: 'commission' as KinyoziPayModel,
        commissionRate: 40,
        chairRentAmount: 0,
        chairRentFrequency: 'daily' as const,
        baseSalary: 0,
        fixedPerServiceAmount: 0,
        skills: ['k_srv_adult_cut', 'k_srv_skin_fade', 'k_srv_beard_trim', 'k_srv_cut_beard'],
      },
      {
        id: 'demo_barber_2',
        name: 'Amina Hassan',
        phone: '+254722345622',
        chairId: 'demo_chair_2',
        chairName: 'Chair 2',
        payModel: 'salary_plus_commission' as KinyoziPayModel,
        commissionRate: 25,
        chairRentAmount: 0,
        chairRentFrequency: 'daily' as const,
        baseSalary: 15000,
        fixedPerServiceAmount: 0,
        skills: ['k_srv_dread_retwist', 'k_srv_cornrows', 'k_srv_hair_wash', 'k_srv_facial'],
      },
    ];
    for (const b of demoBarbers) {
      batch.set(doc(db, 'businesses', params.businessId, 'kinyoziBarbers', b.id), {
        ...b,
        businessId: params.businessId,
        branchId: params.branchId,
        staffUid: '',
        workingHours: {
          start: '08:00',
          end: '20:00',
          breakStart: '13:00',
          breakEnd: '14:00',
          daysOff: ['Sun'],
        },
        photoUrl: '',
        active: true,
        serviceCommissionOverrides: {},
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }

  if (params.businessType === 'cyber') {
    for (const s of KENYAN_CYBER_DEFAULT_SERVICES) {
      batch.set(doc(db, 'businesses', params.businessId, 'services', s.id), {
        ...s,
        businessId: params.businessId,
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const demoStations: Array<{
      id: string;
      name: string;
      type: CyberStationType;
      ratePerHour: number;
      minCharge: number;
      sortOrder: number;
    }> = [
      { id: 'demo_st_1', name: 'PC 1', type: 'PC', ratePerHour: 60, minCharge: 20, sortOrder: 1 },
      { id: 'demo_st_2', name: 'PC 2', type: 'PC', ratePerHour: 60, minCharge: 20, sortOrder: 2 },
      { id: 'demo_st_3', name: 'PC 3', type: 'PC', ratePerHour: 60, minCharge: 20, sortOrder: 3 },
      { id: 'demo_st_4', name: 'PC 4', type: 'PC', ratePerHour: 60, minCharge: 20, sortOrder: 4 },
      { id: 'demo_st_5', name: 'PC 5', type: 'PC', ratePerHour: 60, minCharge: 20, sortOrder: 5 },
      { id: 'demo_st_6', name: 'PC 6', type: 'PC', ratePerHour: 60, minCharge: 20, sortOrder: 6 },
      { id: 'demo_st_7', name: 'Gaming PC 1', type: 'Gaming PC', ratePerHour: 120, minCharge: 50, sortOrder: 7 },
      { id: 'demo_st_8', name: 'Wi-Fi Desk', type: 'Wi-Fi voucher point', ratePerHour: 50, minCharge: 20, sortOrder: 8 },
    ];
    for (const st of demoStations) {
      batch.set(doc(db, 'businesses', params.businessId, 'cyberStations', st.id), {
        ...st,
        businessId: params.businessId,
        branchId: params.branchId,
        status: 'free',
        notes: '',
        offlineSince: '',
        active: true,
        currentSessionId: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    const demoPackages = [
      { id: 'demo_pkg_1', name: '30 Mins Quick Browse', minutes: 30, price: 30, validityDays: 1, stationTypesAllowed: ['PC'], isDailyPass: false },
      { id: 'demo_pkg_2', name: '1 Hour Standard', minutes: 60, price: 50, validityDays: 1, stationTypesAllowed: ['PC', 'Wi-Fi voucher point'], isDailyPass: false },
      { id: 'demo_pkg_3', name: '3 Hours Study Bundle', minutes: 180, price: 140, validityDays: 3, stationTypesAllowed: ['PC'], isDailyPass: false },
      { id: 'demo_pkg_4', name: 'Gaming 1 Hour', minutes: 60, price: 100, validityDays: 1, stationTypesAllowed: ['Gaming PC'], isDailyPass: false },
      { id: 'demo_pkg_5', name: 'Full-Day Pass (10 Hrs)', minutes: 600, price: 250, validityDays: 1, stationTypesAllowed: ['PC', 'Wi-Fi voucher point'], isDailyPass: true },
    ];
    for (const pkg of demoPackages) {
      batch.set(doc(db, 'businesses', params.businessId, 'cyberPackages', pkg.id), {
        ...pkg,
        businessId: params.businessId,
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }

  // Stage 2 & 4 demo Customers, Suppliers, Expenses & Multi-Day Sales + Pre-Aggregated Stats
  const today = getBusinessDateISO(new Date());
  const yesterday = getBusinessDateISO(new Date(Date.now() - 1 * 86400000));
  const threeDaysAgo = getBusinessDateISO(new Date(Date.now() - 3 * 86400000));
  const pastDue = getBusinessDateISO(new Date(Date.now() - 35 * 86400000));
  const nextDue = getBusinessDateISO(new Date(Date.now() + 14 * 86400000));

  const demoCustomers = [
    {
      id: 'demo_cust_1',
      name: 'Wanjiku Kamau',
      phone: '+254712345601',
      email: 'wanjiku@example.co.ke',
      address: 'Kasarani, Nairobi',
      notes: 'Regular household shopper',
      creditLimit: 5000,
      loyaltyPoints: 45,
      prepaidWalletBalance: 200,
      totalSpent: 14500,
      creditBalance: 1200,
      creditDueDate: pastDue,
      lastCreditSaleAt: pastDue,
    },
    {
      id: 'demo_cust_2',
      name: 'Brian Ochieng',
      phone: '+254722345602',
      email: '',
      address: 'CBD Stage',
      notes: 'Wholesale buyer',
      creditLimit: 10000,
      loyaltyPoints: 120,
      prepaidWalletBalance: 500,
      totalSpent: 32000,
      creditBalance: 2500,
      creditDueDate: nextDue,
      lastCreditSaleAt: today,
    },
    {
      id: 'demo_cust_3',
      name: 'Faith Muthoni',
      phone: '+254733345603',
      email: '',
      address: 'Ruaka',
      notes: 'Cash / M-Pesa customer',
      creditLimit: 2000,
      loyaltyPoints: 18,
      prepaidWalletBalance: 0,
      totalSpent: 4800,
      creditBalance: 0,
      creditDueDate: '',
      lastCreditSaleAt: '',
    },
  ];
  for (const c of demoCustomers) {
    batch.set(doc(db, 'businesses', params.businessId, 'customers', c.id), {
      ...c,
      businessId: params.businessId,
      branchId: params.branchId,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  const demoSuppliers = [
    {
      id: 'demo_sup_1',
      name: 'Nairobi Wholesale Distributors',
      contactPerson: 'Peter Mwangi',
      phone: '+254720112233',
      email: 'orders@nairobiwholesale.co.ke',
      location: 'Industrial Area, Nairobi',
      productsSupplied: 'Maize meal, Sugar, Cooking oil',
      paymentTerms: '14 Days Credit',
      notes: 'Delivers Tuesdays & Fridays',
      balanceOwed: 12500,
    },
    {
      id: 'demo_sup_2',
      name: 'Rift Dairy & Beverages Ltd',
      contactPerson: 'Grace Chebet',
      phone: '+254711998877',
      email: '',
      location: 'Nakuru / Nairobi Depot',
      productsSupplied: 'Milk, Bread, Sodas',
      paymentTerms: 'Cash on Delivery / 7 Days',
      notes: 'Early morning deliveries',
      balanceOwed: 0,
    },
  ];
  for (const s of demoSuppliers) {
    batch.set(doc(db, 'businesses', params.businessId, 'suppliers', s.id), {
      ...s,
      businessId: params.businessId,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  const mergeSet: MergeSetFn = (r, d) => batch.set(r, d, { merge: true });
  const demoExpenses = [
    {
      id: 'demo_exp_1',
      category: 'Electricity',
      amount: 1500,
      date: today,
      paymentMethod: 'mpesa',
      payee: 'Kenya Power (KPLC Tokens)',
      notes: 'Shop meter prepaid tokens',
    },
    {
      id: 'demo_exp_2',
      category: 'Internet/Data',
      amount: 2500,
      date: yesterday,
      paymentMethod: 'mpesa',
      payee: 'Safaricom Fibre',
      notes: 'Monthly business internet',
    },
    {
      id: 'demo_exp_3',
      category: 'Transport',
      amount: 450,
      date: today,
      paymentMethod: 'cash',
      payee: 'Boda Boda Delivery',
      notes: 'Stock pickup from wholesale market',
    },
    {
      id: 'demo_exp_4',
      category: 'Water',
      amount: 600,
      date: threeDaysAgo,
      paymentMethod: 'cash',
      payee: 'Nairobi Water',
      notes: 'Weekly water dispenser & cleaning',
    },
  ];
  for (const ex of demoExpenses) {
    batch.set(doc(db, 'businesses', params.businessId, 'expenses', ex.id), {
      ...ex,
      businessId: params.businessId,
      branchId: params.branchId,
      supplierId: '',
      recurringId: '',
      receiptUrl: '',
      recordedBy: params.actorUid,
      recordedByName: params.actorName.slice(0, 120),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    writeDailyStatDelta({
      mergeSet,
      businessId: params.businessId,
      branchId: params.branchId,
      dateIso: ex.date,
      deltas: { expensesTotal: ex.amount },
    });
  }

  const demoProdMap = new Map<string, Product>();
  for (const p of chosenProducts) {
    demoProdMap.set(p.id, {
      ...p,
      businessId: params.businessId,
      branchId: params.branchId,
      supplierId: '',
      imageUrl: '',
      active: true,
      createdAt: null,
      updatedAt: null,
    });
  }

  const p1 = chosenProducts[0];
  const p2 = chosenProducts[1];
  const p3 = chosenProducts[2];

  const demoSales: Array<Omit<Sale, 'createdAt' | 'updatedAt'>> = [
    {
      id: 'demo_sale_1',
      businessId: params.businessId,
      branchId: params.branchId,
      receiptNumber: 'DEMO-0001',
      items:
        params.businessType === 'cyber'
          ? [
              {
                productId: 'cyber_time_demo_st_1',
                name: 'PC 1 (60 min)',
                qty: 1,
                unitPrice: 60,
                buyingPrice: 0,
                discount: 0,
                total: 60,
                unit: 'session',
                isCyber: true,
              },
              {
                productId: 'cyber_srv_ecitizen',
                name: 'eCitizen Service',
                qty: 1,
                unitPrice: 150,
                buyingPrice: 0,
                discount: 0,
                total: 150,
                unit: 'service',
                isCyber: true,
              },
            ]
          : [
              {
                productId: p1.id,
                name: p1.name,
                qty: 2,
                unitPrice: p1.sellingPrice,
                buyingPrice: p1.buyingPrice,
                discount: 0,
                total: p1.sellingPrice * 2,
                unit: p1.unit,
                isCyber: false,
              },
              {
                productId: p2.id,
                name: p2.name,
                qty: 3,
                unitPrice: p2.sellingPrice,
                buyingPrice: p2.buyingPrice,
                discount: 0,
                total: p2.sellingPrice * 3,
                unit: p2.unit,
                isCyber: false,
              },
            ],
      subtotal: params.businessType === 'cyber' ? 210 : p1.sellingPrice * 2 + p2.sellingPrice * 3,
      discountTotal: 0,
      vatAmount: 0,
      totalAmount: params.businessType === 'cyber' ? 210 : p1.sellingPrice * 2 + p2.sellingPrice * 3,
      profitTotal:
        params.businessType === 'cyber'
          ? 210
          : (p1.sellingPrice - p1.buyingPrice) * 2 + (p2.sellingPrice - p2.buyingPrice) * 3,
      paymentMethod: 'mpesa',
      paymentSplit: {
        cash: 0,
        mpesa: params.businessType === 'cyber' ? 210 : p1.sellingPrice * 2 + p2.sellingPrice * 3,
        card: 0,
        credit: 0,
      },
      mpesaRef: 'DEMO9X12KP',
      amountPaid: params.businessType === 'cyber' ? 210 : p1.sellingPrice * 2 + p2.sellingPrice * 3,
      changeGiven: 0,
      customerId: 'demo_cust_2',
      customerName: 'Brian Ochieng',
      cashierUid: params.actorUid,
      cashierName: params.actorName.slice(0, 120),
      status: 'completed',
      voidReason: '',
      voidedBy: '',
      clientTimestamp: `${today}T09:30:00.000Z`,
    },
    {
      id: 'demo_sale_2',
      businessId: params.businessId,
      branchId: params.branchId,
      receiptNumber: 'DEMO-0002',
      items: [
        {
          productId: p3.id,
          name: p3.name,
          qty: 2,
          unitPrice: p3.sellingPrice,
          buyingPrice: p3.buyingPrice,
          discount: 20,
          total: p3.sellingPrice * 2 - 20,
          unit: p3.unit,
          isCyber: false,
        },
      ],
      subtotal: p3.sellingPrice * 2,
      discountTotal: 20,
      vatAmount: 0,
      totalAmount: p3.sellingPrice * 2 - 20,
      profitTotal: (p3.sellingPrice - p3.buyingPrice) * 2 - 20,
      paymentMethod: 'cash',
      paymentSplit: {
        cash: p3.sellingPrice * 2 - 20,
        mpesa: 0,
        card: 0,
        credit: 0,
      },
      mpesaRef: '',
      amountPaid: p3.sellingPrice * 2,
      changeGiven: 20,
      customerId: '',
      customerName: 'Walk-in Customer',
      cashierUid: params.actorUid,
      cashierName: params.actorName.slice(0, 120),
      status: 'completed',
      voidReason: '',
      voidedBy: '',
      clientTimestamp: `${yesterday}T11:15:00.000Z`,
      promotionName: 'Weekend Promo',
    },
    {
      id: 'demo_sale_3',
      businessId: params.businessId,
      branchId: params.branchId,
      receiptNumber: 'DEMO-0003',
      items: [
        {
          productId: p1.id,
          name: p1.name,
          qty: 4,
          unitPrice: p1.sellingPrice,
          buyingPrice: p1.buyingPrice,
          discount: 0,
          total: p1.sellingPrice * 4,
          unit: p1.unit,
          isCyber: false,
        },
      ],
      subtotal: p1.sellingPrice * 4,
      discountTotal: 0,
      vatAmount: 0,
      totalAmount: p1.sellingPrice * 4,
      profitTotal: (p1.sellingPrice - p1.buyingPrice) * 4,
      paymentMethod: 'credit',
      paymentSplit: {
        cash: 0,
        mpesa: 0,
        card: 0,
        credit: p1.sellingPrice * 4,
      },
      mpesaRef: '',
      amountPaid: 0,
      changeGiven: 0,
      customerId: 'demo_cust_1',
      customerName: 'Wanjiku Kamau',
      cashierUid: params.actorUid,
      cashierName: params.actorName.slice(0, 120),
      status: 'completed',
      voidReason: '',
      voidedBy: '',
      clientTimestamp: `${threeDaysAgo}T14:20:00.000Z`,
    },
  ];

  for (const ds of demoSales) {
    batch.set(doc(db, 'businesses', params.businessId, 'sales', ds.id), {
      ...ds,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    writeSaleSummaryMutations({
      mergeSet,
      businessId: params.businessId,
      sale: ds,
      productsMap: demoProdMap,
      direction: 1,
    });
  }

  try {
    notifyPendingWrite(1);
    await batch.commit();
    await logAudit(
      params.businessId,
      params.actorUid,
      params.actorName,
      'DEMO_SEED',
      'business',
      params.businessId,
      `Loaded sample ${params.businessType} catalog, multi-day sales, customers, suppliers & expenses`
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${params.businessId}`);
  }
}

export async function clearSampleBusinessData(
  businessId: string,
  actorUid?: string,
  actorName?: string
): Promise<void> {
  const batch = writeBatch(db);
  const mergeSet: MergeSetFn = (r, d) => batch.set(r, d, { merge: true });

  // Reverse demo expenses & demo sales from pre-aggregated daily stats before deleting/voiding
  for (let i = 1; i <= 10; i++) {
    try {
      const expSnap = await getDoc(doc(db, 'businesses', businessId, 'expenses', `demo_exp_${i}`));
      if (expSnap.exists()) {
        const expData = expSnap.data() as Expense;
        writeDailyStatDelta({
          mergeSet,
          businessId,
          branchId: expData.branchId,
          dateIso: getBusinessDateISO(expData.date),
          deltas: { expensesTotal: -Number(expData.amount || 0) },
        });
      }
    } catch {
      // ignore offline read errors
    }

    try {
      const saleSnap = await getDoc(doc(db, 'businesses', businessId, 'sales', `demo_sale_${i}`));
      if (saleSnap.exists()) {
        const saleData = saleSnap.data() as Sale;
        if (saleData.status === 'completed') {
          batch.update(doc(db, 'businesses', businessId, 'sales', `demo_sale_${i}`), {
            status: 'voided',
            voidReason: 'Cleared sample demo data',
            voidedBy: actorUid || saleData.cashierUid,
            updatedAt: serverTimestamp(),
          });
          writeSaleSummaryMutations({
            mergeSet,
            businessId,
            sale: saleData,
            productsMap: new Map(),
            direction: -1,
            countAsVoid: false,
          });
        }
      }
    } catch {
      // ignore offline read errors
    }

    const archiveTargets: Array<[string, string]> = [
      ['products', `demo_prod_${i}`],
      ['services', `demo_srv_${i}`],
      ['customers', `demo_cust_${i}`],
      ['suppliers', `demo_sup_${i}`],
      ['cyberStations', `demo_st_${i}`],
      ['kinyoziChairs', `demo_chair_${i}`],
      ['kinyoziBarbers', `demo_barber_${i}`],
    ];
    for (const [col, docId] of archiveTargets) {
      try {
        const snap = await getDoc(doc(db, 'businesses', businessId, col, docId));
        if (snap.exists()) {
          batch.update(doc(db, 'businesses', businessId, col, docId), {
            active: false,
            updatedAt: serverTimestamp(),
          });
        }
      } catch {
        // ignore missing or offline read
      }
    }
    batch.delete(doc(db, 'businesses', businessId, 'expenses', `demo_exp_${i}`));
    batch.delete(doc(db, 'businesses', businessId, 'cyberPackages', `demo_pkg_${i}`));
  }
  for (const s of KENYAN_CYBER_DEFAULT_SERVICES) {
    try {
      const sSnap = await getDoc(doc(db, 'businesses', businessId, 'services', s.id));
      if (sSnap.exists()) {
        batch.update(doc(db, 'businesses', businessId, 'services', s.id), {
          active: false,
          updatedAt: serverTimestamp(),
        });
      }
    } catch {
      // ignore missing
    }
  }
  for (const ks of [...KINYOZI_DEFAULT_SERVICES, ...KINYOZI_SALON_SERVICES]) {
    try {
      const ksSnap = await getDoc(doc(db, 'businesses', businessId, 'kinyoziServices', ks.id));
      if (ksSnap.exists()) {
        batch.update(doc(db, 'businesses', businessId, 'kinyoziServices', ks.id), {
          active: false,
          updatedAt: serverTimestamp(),
        });
      }
    } catch {
      // ignore missing
    }
  }
  try {
    notifyPendingWrite(1);
    await batch.commit();
    if (actorUid && actorName) {
      await logAudit(
        businessId,
        actorUid,
        actorName,
        'DEMO_CLEARED',
        'business',
        businessId,
        'Cleared sample demo catalog, expenses & demo sales'
      );
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `businesses/${businessId}`);
  }
}

// ============================================================================
// STAGE 4: REPORTS QUERIES, DAILY CLOSING REPORTS & SUMMARY REBUILD
// ============================================================================
export async function fetchDailyStatsRange(params: {
  businessId: string;
  branchId: string;
  startDate: string;
  endDate: string;
}): Promise<DailyStat[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'businesses', params.businessId, 'dailyStats'),
        where('date', '>=', params.startDate),
        where('date', '<=', params.endDate)
      )
    );
    const rows = snap.docs.map((d) => d.data() as DailyStat);
    return rows
      .filter((r) => params.branchId === 'ALL' || r.branchId === params.branchId)
      .sort((a, b) => a.date.localeCompare(b.date));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `businesses/${params.businessId}/dailyStats`);
  }
}

export async function fetchDailyProductStatsRange(params: {
  businessId: string;
  branchId: string;
  startDate: string;
  endDate: string;
}): Promise<DailyProductStat[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'businesses', params.businessId, 'dailyProductStats'),
        where('date', '>=', params.startDate),
        where('date', '<=', params.endDate)
      )
    );
    const rows = snap.docs.map((d) => d.data() as DailyProductStat);
    return rows.filter((r) => params.branchId === 'ALL' || r.branchId === params.branchId);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `businesses/${params.businessId}/dailyProductStats`);
  }
}

export async function fetchDailyStaffStatsRange(params: {
  businessId: string;
  branchId: string;
  startDate: string;
  endDate: string;
}): Promise<DailyStaffStat[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'businesses', params.businessId, 'dailyStaffStats'),
        where('date', '>=', params.startDate),
        where('date', '<=', params.endDate)
      )
    );
    const rows = snap.docs.map((d) => d.data() as DailyStaffStat);
    return rows.filter((r) => params.branchId === 'ALL' || r.branchId === params.branchId);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `businesses/${params.businessId}/dailyStaffStats`);
  }
}

export async function fetchDetailedSalesForDay(params: {
  businessId: string;
  branchId: string;
  dateIso: string;
  timezone?: string;
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
}): Promise<{
  sales: Sale[];
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}> {
  const tz = params.timezone || DEFAULT_BUSINESS_TIMEZONE;
  const pageSize = Math.min(100, Math.max(10, params.pageSize || 25));
  const dayStartUtc = new Date(new Date(`${params.dateIso}T00:00:00.000Z`).getTime() - 6 * 3600 * 1000).toISOString();
  const dayEndUtc = new Date(new Date(`${params.dateIso}T23:59:59.999Z`).getTime() + 6 * 3600 * 1000).toISOString();

  try {
    const constraints = [
      where('clientTimestamp', '>=', dayStartUtc),
      where('clientTimestamp', '<=', dayEndUtc),
      orderBy('clientTimestamp', 'desc'),
      ...(params.cursor ? [startAfter(params.cursor)] : []),
      limit(pageSize),
    ];
    const snap = await getDocs(
      query(collection(db, 'businesses', params.businessId, 'sales'), ...constraints)
    );
    const docs = snap.docs;
    const filtered = docs
      .map((d) => d.data() as Sale)
      .filter(
        (s) =>
          (params.branchId === 'ALL' || s.branchId === params.branchId) &&
          getBusinessDateISO(s.clientTimestamp, tz) === params.dateIso
      );
    return {
      sales: filtered,
      lastDoc: docs.length > 0 ? docs[docs.length - 1] : null,
      hasMore: docs.length === pageSize,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `businesses/${params.businessId}/sales`);
  }
}

export async function fetchDailyClosingReports(params: {
  businessId: string;
  branchId: string;
  maxRows?: number;
}): Promise<DailyClosingReport[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'businesses', params.businessId, 'dailyClosingReports'),
        orderBy('date', 'desc'),
        limit(params.maxRows || 60)
      )
    );
    const rows = snap.docs.map((d) => d.data() as DailyClosingReport);
    return rows.filter((r) => params.branchId === 'ALL' || r.branchId === params.branchId);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `businesses/${params.businessId}/dailyClosingReports`);
  }
}

export async function saveDailyClosingReport(params: {
  businessId: string;
  report: Omit<DailyClosingReport, 'id' | 'businessId' | 'createdAt' | 'updatedAt'>;
}): Promise<string> {
  const branchKey = sanitizeStatDocKeyPart(params.report.branchId);
  const reportId = `${branchKey}_${toCompactDateKey(params.report.date)}`.slice(0, 128);
  const ref = doc(db, 'businesses', params.businessId, 'dailyClosingReports', reportId);

  try {
    notifyPendingWrite(1);
    let exists = false;
    try {
      const existingSnap = await getDoc(ref);
      exists = existingSnap.exists();
    } catch {
      exists = false;
    }

    const basePayload = {
      branchId: params.report.branchId,
      branchName: params.report.branchName.slice(0, 120) || 'Main Branch',
      date: params.report.date.slice(0, 20),
      salesTotal: Number(params.report.salesTotal || 0),
      transactionCount: Number(params.report.transactionCount || 0),
      cashSales: Number(params.report.cashSales || 0),
      mpesaSales: Number(params.report.mpesaSales || 0),
      cardSales: Number(params.report.cardSales || 0),
      creditSales: Number(params.report.creditSales || 0),
      walletSales: Number(params.report.walletSales || 0),
      expensesTotal: Number(params.report.expensesTotal || 0),
      cashExpenses: Number(params.report.cashExpenses || 0),
      debtPaymentsCash: Number(params.report.debtPaymentsCash || 0),
      expectedCash: Number(params.report.expectedCash || 0),
      countedCash: Number(params.report.countedCash || 0),
      variance: Number(params.report.variance || 0),
      topItems: (params.report.topItems || []).slice(0, 20),
      lowStockCount: Math.max(0, Number(params.report.lowStockCount || 0)),
      notes: (params.report.notes || '').slice(0, 400),
      closedByUid: params.report.closedByUid,
      closedByName: (params.report.closedByName || 'Manager').slice(0, 120),
      closedAt: params.report.closedAt || new Date().toISOString(),
    };

    if (exists) {
      await updateDoc(ref, {
        ...basePayload,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id: reportId,
        businessId: params.businessId,
        ...basePayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await logAudit(
      params.businessId,
      params.report.closedByUid,
      params.report.closedByName,
      'DAILY_CLOSING_SAVED',
      'dailyClosingReport',
      reportId,
      `Closed day ${params.report.date} (${params.report.branchName}): Sales ${formatKES(basePayload.salesTotal)}, Expected Cash ${formatKES(basePayload.expectedCash)}, Counted ${formatKES(basePayload.countedCash)}, Variance ${basePayload.variance >= 0 ? '+' : ''}${formatKES(basePayload.variance)}`
    );
    return reportId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${params.businessId}/dailyClosingReports/${reportId}`);
  }
}

export async function fetchAuditLogsFiltered(params: {
  businessId: string;
  maxRows?: number;
}): Promise<AuditLog[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'businesses', params.businessId, 'auditLogs'),
        orderBy('createdAt', 'desc'),
        limit(params.maxRows || 300)
      )
    );
    return snap.docs.map((d) => d.data() as AuditLog);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `businesses/${params.businessId}/auditLogs`);
  }
}

export async function rebuildBusinessSummaries(params: {
  businessId: string;
  timezone?: string;
  actorUid: string;
  actorName: string;
  onProgress?: (pct: number, message: string) => void;
}): Promise<{
  dailyDocs: number;
  productDocs: number;
  staffDocs: number;
  salesScanned: number;
}> {
  const tz = params.timezone || DEFAULT_BUSINESS_TIMEZONE;
  const notify = (pct: number, message: string) => params.onProgress?.(pct, message);

  try {
    notify(5, 'Reading products & operational records...');
    const [
      productsSnap,
      salesSnap,
      expensesSnap,
      movementsSnap,
      debtSnap,
      spaySnap,
      sessionsSnap,
      printSnap,
    ] = await Promise.all([
      getDocs(collection(db, 'businesses', params.businessId, 'products')),
      getDocs(collection(db, 'businesses', params.businessId, 'sales')),
      getDocs(collection(db, 'businesses', params.businessId, 'expenses')),
      getDocs(collection(db, 'businesses', params.businessId, 'stockMovements')),
      getDocs(collection(db, 'businesses', params.businessId, 'debtPayments')),
      getDocs(collection(db, 'businesses', params.businessId, 'supplierPayments')),
      getDocs(collection(db, 'businesses', params.businessId, 'cyberSessions')),
      getDocs(collection(db, 'businesses', params.businessId, 'printJobs')),
    ]);

    notify(30, 'Aggregating sales, expenses, stock & cyber stats...');
    const productsMap = new Map<string, Product>();
    for (const d of productsSnap.docs) {
      const p = d.data() as Product;
      productsMap.set(p.id, p);
    }

    const dailyMap = new Map<string, Required<Omit<DailyStat, 'updatedAt'>>>();
    const prodMap = new Map<string, Required<Omit<DailyProductStat, 'updatedAt'>>>();
    const staffMap = new Map<string, Required<Omit<DailyStaffStat, 'updatedAt'>>>();

    const getOrInitDaily = (branchId: string, dateIso: string) => {
      const cleanBranch = sanitizeStatDocKeyPart(branchId);
      const id = `${cleanBranch}_${toCompactDateKey(dateIso)}`.slice(0, 128);
      let cur = dailyMap.get(id);
      if (!cur) {
        cur = {
          id,
          businessId: params.businessId,
          branchId,
          date: dateIso,
          salesTotal: 0,
          transactionCount: 0,
          costOfGoods: 0,
          grossProfit: 0,
          discountsTotal: 0,
          vatTotal: 0,
          voidsCount: 0,
          voidsTotal: 0,
          cashTotal: 0,
          mpesaTotal: 0,
          cardTotal: 0,
          creditTotal: 0,
          walletTotal: 0,
          expensesTotal: 0,
          cyberTimeRevenue: 0,
          servicesRevenue: 0,
          itemsRevenue: 0,
          pagesPrinted: 0,
          cyberSessionsCount: 0,
          debtPaymentsTotal: 0,
          supplierPaymentsTotal: 0,
          stockMovementsCount: 0,
        };
        dailyMap.set(id, cur);
      }
      return cur;
    };

    const getOrInitStaff = (branchId: string, dateIso: string, uid: string, staffName: string) => {
      const id = `${sanitizeStatDocKeyPart(branchId)}_${toCompactDateKey(dateIso)}_${sanitizeStatDocKeyPart(uid)}`.slice(0, 128);
      let cur = staffMap.get(id);
      if (!cur) {
        cur = {
          id,
          businessId: params.businessId,
          branchId,
          date: dateIso,
          uid,
          staffName: (staffName || 'Staff').slice(0, 120) || 'Staff',
          salesCount: 0,
          salesTotal: 0,
          voidsCount: 0,
          voidsTotal: 0,
          discountsTotal: 0,
          pagesPrinted: 0,
          cyberSessionsCount: 0,
        };
        staffMap.set(id, cur);
      }
      return cur;
    };

    let salesScanned = 0;
    for (const d of salesSnap.docs) {
      const sale = d.data() as Sale;
      if (sale.status === 'held') continue;
      salesScanned += 1;
      const dateIso = getBusinessDateISO(sale.clientTimestamp, tz);
      const daily = getOrInitDaily(sale.branchId, dateIso);
      const staff = getOrInitStaff(sale.branchId, dateIso, sale.cashierUid, sale.cashierName);
      const total = Number(sale.totalAmount || 0);

      if (sale.status === 'voided') {
        daily.voidsCount += 1;
        daily.voidsTotal += total;
        staff.voidsCount += 1;
        staff.voidsTotal += total;
        continue;
      }

      if (sale.status !== 'completed') continue;

      const splits = extractSalePaymentSplits(sale);
      const cats = splitSaleRevenueCategories(sale);
      daily.salesTotal += total;
      daily.transactionCount += 1;
      daily.costOfGoods += cats.costOfGoods;
      daily.grossProfit += Number(sale.profitTotal || 0);
      daily.discountsTotal += Number(sale.discountTotal || 0);
      daily.vatTotal += Number(sale.vatAmount || 0);
      daily.cashTotal += splits.cash;
      daily.mpesaTotal += splits.mpesa;
      daily.cardTotal += splits.card;
      daily.creditTotal += splits.credit;
      daily.walletTotal += splits.wallet;
      daily.cyberTimeRevenue += cats.cyberTimeRevenue;
      daily.servicesRevenue += cats.servicesRevenue;
      daily.itemsRevenue += cats.itemsRevenue;

      staff.salesCount += 1;
      staff.salesTotal += total;
      staff.discountsTotal += Number(sale.discountTotal || 0);

      for (const it of sale.items || []) {
        const pid = (it.productId || 'misc').slice(0, 128);
        const prod = productsMap.get(pid);
        const statId = `${sanitizeStatDocKeyPart(sale.branchId)}_${toCompactDateKey(dateIso)}_${sanitizeStatDocKeyPart(pid)}`.slice(0, 128);
        let pStat = prodMap.get(statId);
        if (!pStat) {
          pStat = {
            id: statId,
            businessId: params.businessId,
            branchId: sale.branchId,
            date: dateIso,
            productId: pid,
            productName: (it.name || 'Item').slice(0, 150) || 'Item',
            category:
              (prod?.category ||
                (it.isCyber
                  ? pid.startsWith('cyber_time_')
                    ? 'Station Time'
                    : 'Cyber Services'
                  : 'General')).slice(0, 80) || 'General',
            isCyber: Boolean(it.isCyber),
            qtySold: 0,
            revenue: 0,
            costOfGoods: 0,
            discountTotal: 0,
          };
          prodMap.set(statId, pStat);
        }
        pStat.qtySold += Number(it.qty || 0);
        pStat.revenue += Number(it.total || 0);
        pStat.costOfGoods += Number(it.buyingPrice || 0) * Number(it.qty || 0);
        pStat.discountTotal += Number(it.discount || 0);
      }
    }

    for (const d of expensesSnap.docs) {
      const ex = d.data() as Expense;
      const dateIso = getBusinessDateISO(ex.date, tz);
      const daily = getOrInitDaily(ex.branchId, dateIso);
      daily.expensesTotal += Number(ex.amount || 0);
    }

    for (const d of movementsSnap.docs) {
      const mv = d.data() as StockMovement;
      const dt = mv.createdAt?.toDate?.() || new Date();
      const dateIso = getBusinessDateISO(dt, tz);
      const daily = getOrInitDaily(mv.branchId, dateIso);
      daily.stockMovementsCount += 1;
    }

    for (const d of debtSnap.docs) {
      const dp = d.data() as DebtPayment;
      const dt = dp.createdAt?.toDate?.() || new Date();
      const dateIso = getBusinessDateISO(dt, tz);
      const daily = getOrInitDaily(dp.branchId, dateIso);
      daily.debtPaymentsTotal += Number(dp.amount || 0);
    }

    // Attribute supplier payments to main/first branch or recorded branch if present
    const firstBranchId = salesSnap.docs[0]?.data()?.branchId || expensesSnap.docs[0]?.data()?.branchId || '';
    if (firstBranchId) {
      for (const d of spaySnap.docs) {
        const sp = d.data() as SupplierPayment;
        const dt = sp.createdAt?.toDate?.() || new Date();
        const dateIso = getBusinessDateISO(dt, tz);
        const daily = getOrInitDaily(firstBranchId, dateIso);
        daily.supplierPaymentsTotal += Number(sp.amount || 0);
      }
    }

    for (const d of sessionsSnap.docs) {
      const cs = d.data() as CyberSession;
      if (cs.status !== 'paid' && cs.status !== 'completed' && cs.status !== 'pending_payment') continue;
      const dateIso = getBusinessDateISO(cs.endedAt || cs.startedAt, tz);
      const daily = getOrInitDaily(cs.branchId, dateIso);
      daily.cyberSessionsCount += 1;
      if (cs.attendantUid) {
        const staff = getOrInitStaff(cs.branchId, dateIso, cs.attendantUid, cs.attendantName);
        staff.cyberSessionsCount += 1;
      }
    }

    for (const d of printSnap.docs) {
      const pj = d.data() as PrintJob;
      const dateIso = getBusinessDateISO(pj.date, tz);
      const daily = getOrInitDaily(pj.branchId, dateIso);
      daily.pagesPrinted += Number(pj.pages || 0);
      if (pj.attendantUid) {
        const staff = getOrInitStaff(pj.branchId, dateIso, pj.attendantUid, pj.attendantName);
        staff.pagesPrinted += Number(pj.pages || 0);
      }
    }

    notify(55, 'Reconciling stale summary documents...');
    const [oldDailySnap, oldProdSnap, oldStaffSnap] = await Promise.all([
      getDocs(collection(db, 'businesses', params.businessId, 'dailyStats')),
      getDocs(collection(db, 'businesses', params.businessId, 'dailyProductStats')),
      getDocs(collection(db, 'businesses', params.businessId, 'dailyStaffStats')),
    ]);

    // Summaries are append/update-only (deletes disallowed in Security Rules).
    // Zero out any orphaned historical summary docs instead of deleting them.
    const writeOps: Array<{ ref: ReturnType<typeof doc>; data: Record<string, unknown>; isUpdate?: boolean }> = [];

    for (const d of oldDailySnap.docs) {
      if (!dailyMap.has(d.id)) {
        const cur = d.data() as DailyStat;
        writeOps.push({
          ref: d.ref,
          data: {
            id: cur.id || d.id,
            businessId: cur.businessId || params.businessId,
            branchId: cur.branchId || 'main',
            date: cur.date || '1970-01-01',
            salesTotal: 0,
            transactionCount: 0,
            costOfGoods: 0,
            grossProfit: 0,
            discountsTotal: 0,
            vatTotal: 0,
            voidsCount: 0,
            voidsTotal: 0,
            cashTotal: 0,
            mpesaTotal: 0,
            cardTotal: 0,
            creditTotal: 0,
            walletTotal: 0,
            expensesTotal: 0,
            cyberTimeRevenue: 0,
            servicesRevenue: 0,
            itemsRevenue: 0,
            pagesPrinted: 0,
            cyberSessionsCount: 0,
            debtPaymentsTotal: 0,
            supplierPaymentsTotal: 0,
            stockMovementsCount: 0,
            updatedAt: serverTimestamp(),
          },
        });
      }
    }

    for (const d of oldProdSnap.docs) {
      if (!prodMap.has(d.id)) {
        const cur = d.data() as DailyProductStat;
        writeOps.push({
          ref: d.ref,
          data: {
            id: cur.id || d.id,
            businessId: cur.businessId || params.businessId,
            branchId: cur.branchId || 'main',
            date: cur.date || '1970-01-01',
            productId: cur.productId || 'misc',
            productName: cur.productName || 'Item',
            category: cur.category || 'General',
            isCyber: Boolean(cur.isCyber),
            qtySold: 0,
            revenue: 0,
            costOfGoods: 0,
            discountTotal: 0,
            updatedAt: serverTimestamp(),
          },
        });
      }
    }

    for (const d of oldStaffSnap.docs) {
      if (!staffMap.has(d.id)) {
        const cur = d.data() as DailyStaffStat;
        writeOps.push({
          ref: d.ref,
          data: {
            id: cur.id || d.id,
            businessId: cur.businessId || params.businessId,
            branchId: cur.branchId || 'main',
            date: cur.date || '1970-01-01',
            uid: cur.uid || 'unknown',
            staffName: cur.staffName || 'Staff',
            salesCount: 0,
            salesTotal: 0,
            voidsCount: 0,
            voidsTotal: 0,
            discountsTotal: 0,
            pagesPrinted: 0,
            cyberSessionsCount: 0,
            updatedAt: serverTimestamp(),
          },
        });
      }
    }

    notify(75, 'Writing recalculated summary documents...');
    for (const row of dailyMap.values()) {
      writeOps.push({
        ref: doc(db, 'businesses', params.businessId, 'dailyStats', row.id),
        data: { ...row, updatedAt: serverTimestamp() },
      });
    }
    for (const row of prodMap.values()) {
      writeOps.push({
        ref: doc(db, 'businesses', params.businessId, 'dailyProductStats', row.id),
        data: { ...row, updatedAt: serverTimestamp() },
      });
    }
    for (const row of staffMap.values()) {
      writeOps.push({
        ref: doc(db, 'businesses', params.businessId, 'dailyStaffStats', row.id),
        data: { ...row, updatedAt: serverTimestamp() },
      });
    }

    for (const d of salesSnap.docs) {
      const s = d.data() as Sale;
      if (s.summaryPending) {
        writeOps.push({
          ref: d.ref,
          data: { summaryPending: false, updatedAt: serverTimestamp() },
          isUpdate: true,
        });
      }
    }

    for (const d of expensesSnap.docs) {
      const ex = d.data() as Expense;
      if (ex.summaryPending) {
        writeOps.push({
          ref: d.ref,
          data: { summaryPending: false, updatedAt: serverTimestamp() },
          isUpdate: true,
        });
      }
    }

    for (let i = 0; i < writeOps.length; i += 350) {
      const chunk = writeOps.slice(i, i + 350);
      const batch = writeBatch(db);
      for (const op of chunk) {
        if (op.isUpdate) batch.update(op.ref, op.data);
        else batch.set(op.ref, op.data);
      }
      await batch.commit();
      const pct = 75 + Math.round(((i + chunk.length) / Math.max(1, writeOps.length)) * 20);
      notify(Math.min(96, pct), `Saved ${Math.min(i + chunk.length, writeOps.length)} / ${writeOps.length} summary records...`);
    }

    await logAudit(
      params.businessId,
      params.actorUid,
      params.actorName,
      'REBUILD_SUMMARIES',
      'business',
      params.businessId,
      `Rebuilt ${dailyMap.size} daily, ${prodMap.size} product & ${staffMap.size} staff summary docs from ${salesScanned} sales`
    );
    notify(100, 'Summaries rebuilt cleanly.');

    return {
      dailyDocs: dailyMap.size,
      productDocs: prodMap.size,
      staffDocs: staffMap.size,
      salesScanned,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${params.businessId}/dailyStats`);
  }
}

export async function retryPendingSaleSummaries(params: {
  businessId: string;
  sales: Sale[];
  productsMap: Map<string, Product>;
  timezone?: string;
}): Promise<number> {
  const pending = params.sales.filter((s) => s.summaryPending && s.status === 'completed');
  if (pending.length === 0) return 0;

  let fixed = 0;
  for (const sale of pending.slice(0, 15)) {
    const batch = writeBatch(db);
    writeSaleSummaryMutations({
      mergeSet: (r, d) => batch.set(r, d, { merge: true }),
      businessId: params.businessId,
      sale,
      productsMap: params.productsMap,
      direction: 1,
      timezone: params.timezone,
    });
    batch.update(doc(db, 'businesses', params.businessId, 'sales', sale.id), {
      summaryPending: false,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    fixed += 1;
  }
  return fixed;
}

export async function retryPendingExpenseSummaries(params: {
  businessId: string;
  expenses: Expense[];
  timezone?: string;
}): Promise<number> {
  const pending = params.expenses.filter((e) => e.summaryPending);
  if (pending.length === 0) return 0;

  let fixed = 0;
  for (const exp of pending.slice(0, 15)) {
    const batch = writeBatch(db);
    writeDailyStatDelta({
      mergeSet: (r, d) => batch.set(r, d, { merge: true }),
      businessId: params.businessId,
      branchId: exp.branchId,
      dateIso: getBusinessDateISO(exp.date, params.timezone),
      deltas: { expensesTotal: Number(exp.amount || 0) },
    });
    batch.update(doc(db, 'businesses', params.businessId, 'expenses', exp.id), {
      summaryPending: false,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    fixed += 1;
  }
  return fixed;
}

export async function exportBusinessSnapshot(businessId: string): Promise<Record<string, unknown[]>> {
  const colNames = [
    'branches',
    'products',
    'sales',
    'saleItems',
    'stockMovements',
    'cashierShifts',
    'services',
    'cyberStations',
    'cyberSessions',
    'cyberPackages',
    'cyberVouchers',
    'walletTransactions',
    'printJobs',
    'customers',
    'debtPayments',
    'suppliers',
    'purchases',
    'supplierPayments',
    'expenses',
    'recurringExpenses',
    'attendance',
    'staffHR',
    'staffSchedules',
    'payrollNotes',
    'dailyStats',
    'dailyClosingReports',
  ];
  const out: Record<string, unknown[]> = {};
  for (const colName of colNames) {
    const snap = await getDocs(
      query(collection(db, 'businesses', businessId, colName), orderBy('createdAt', 'desc'), limit(500))
    );
    out[colName] = snap.docs.map((d) => d.data());
  }
  return out;
}

export async function fetchPlatformConfig(): Promise<PlatformConfig> {
  try {
    const snap = await getDoc(doc(db, 'platform', 'config'));
    if (snap.exists()) {
      const data = snap.data() as PlatformConfig;
      return {
        ...data,
        supportPhone: data.supportPhone || MPESA_PAY_NUMBER,
      };
    }
  } catch {
    // fallback default
  }
  return {
    id: 'config',
    offlineGraceHours: 48,
    supportPhone: MPESA_PAY_NUMBER,
    updatedAt: null,
    updatedBy: 'system',
  };
}

export async function savePlatformConfig(params: {
  offlineGraceHours: number;
  supportPhone?: string;
  adminUid: string;
  adminName: string;
}): Promise<void> {
  const safeHours = Math.max(0, Math.min(168, Math.round(params.offlineGraceHours)));
  const cleanSupportPhone = (params.supportPhone || MPESA_PAY_NUMBER).trim().slice(0, 30) || MPESA_PAY_NUMBER;
  try {
    await setDoc(doc(db, 'platform', 'config'), {
      id: 'config',
      offlineGraceHours: safeHours,
      supportPhone: cleanSupportPhone,
      updatedAt: serverTimestamp(),
      updatedBy: params.adminUid,
    });
    await logAdminAudit({
      actorUid: params.adminUid,
      actorName: params.adminName,
      action: 'UPDATE_PLATFORM_CONFIG',
      details: `Set offline grace period to ${safeHours}h, support phone ${cleanSupportPhone}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'platform/config');
  }
}

export async function fetchAdminAuditLogs(limitCount = 120): Promise<AdminAuditLog[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'adminAuditLogs'), orderBy('createdAt', 'desc'), limit(limitCount))
    );
    return snap.docs.map((d) => d.data() as AdminAuditLog);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'adminAuditLogs');
  }
}

export async function fetchRecentErrorLogs(limitCount = 50): Promise<ErrorLogEntry[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'errorLogs'), orderBy('createdAt', 'desc'), limit(limitCount))
    );
    return snap.docs.map((d) => d.data() as ErrorLogEntry);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'errorLogs');
  }
}

export async function fetchBusinessClosureRequest(businessId: string): Promise<ClosureRequest | null> {
  try {
    const snap = await getDoc(doc(db, 'closureRequests', businessId));
    return snap.exists() ? (snap.data() as ClosureRequest) : null;
  } catch {
    return null;
  }
}

export async function fetchAllClosureRequests(): Promise<ClosureRequest[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'closureRequests'), orderBy('createdAt', 'desc'), limit(100))
    );
    return snap.docs.map((d) => d.data() as ClosureRequest);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'closureRequests');
  }
}

export async function submitBusinessClosureRequest(params: {
  business: Business;
  requestedByUid: string;
  requestedByName: string;
  reason: string;
  lastExportedAt: string;
}): Promise<void> {
  if (!params.lastExportedAt) {
    throw new Error('Please export your full business data first before requesting account closure.');
  }
  const ref = doc(db, 'closureRequests', params.business.id);
  try {
    const batch = writeBatch(db);
    batch.set(ref, {
      id: params.business.id,
      businessId: params.business.id,
      businessName: params.business.name.slice(0, 150),
      requestedByUid: params.requestedByUid,
      requestedByName: params.requestedByName.slice(0, 120),
      reason: (params.reason || 'Owner requested account closure').slice(0, 400),
      lastExportedAt: params.lastExportedAt.slice(0, 40),
      status: 'pending',
      confirmedByUid: '',
      confirmedAt: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'businesses', params.business.id), {
      closureRequested: true,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    await logAudit(
      params.business.id,
      params.requestedByUid,
      params.requestedByName,
      'CLOSURE_REQUESTED',
      'business',
      params.business.id,
      `Submitted closure request after exporting data (${params.lastExportedAt})`
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `closureRequests/${params.business.id}`);
  }
}

export async function confirmBusinessClosure(params: {
  request: ClosureRequest;
  adminUid: string;
  adminName: string;
}): Promise<void> {
  const closedAt = new Date().toISOString();
  const batch = writeBatch(db);
  batch.update(doc(db, 'closureRequests', params.request.businessId), {
    status: 'confirmed',
    confirmedByUid: params.adminUid,
    confirmedAt: closedAt,
    updatedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'businesses', params.request.businessId), {
    closureRequested: true,
    closedAt,
    updatedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'businesses', params.request.businessId, 'subscription', 'current'), {
    status: 'locked',
    manualLocked: true,
    lockedByAdmin: true,
    lockReason: 'Account closure confirmed by owner request',
    lockedByUid: params.adminUid,
    lockedByName: (params.adminName || 'Super Admin').slice(0, 120),
    lockedAt: closedAt,
    updatedAt: serverTimestamp(),
    updatedBy: params.adminUid,
  });
  try {
    await batch.commit();
    await logAdminAudit({
      actorUid: params.adminUid,
      actorName: params.adminName,
      action: 'CLOSURE_CONFIRMED',
      targetBusinessId: params.request.businessId,
      targetBusinessName: params.request.businessName,
      details: `Confirmed owner closure request (last export ${params.request.lastExportedAt}) & locked account`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `closureRequests/${params.request.businessId}`);
  }
}

export async function fetchPaginatedBusinessCollection<T>(params: {
  businessId: string;
  collectionName: string;
  orderField?: string;
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
}): Promise<{ items: T[]; lastDoc: QueryDocumentSnapshot<DocumentData> | null; hasMore: boolean }> {
  const pageSize = params.pageSize ?? 50;
  const orderField = params.orderField ?? 'createdAt';
  try {
    const baseQuery = params.cursor
      ? query(
          collection(db, 'businesses', params.businessId, params.collectionName),
          orderBy(orderField, 'desc'),
          startAfter(params.cursor),
          limit(pageSize + 1)
        )
      : query(
          collection(db, 'businesses', params.businessId, params.collectionName),
          orderBy(orderField, 'desc'),
          limit(pageSize + 1)
        );
    const snap = await getDocs(baseQuery);
    const hasMore = snap.docs.length > pageSize;
    const docs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
    return {
      items: docs.map((d) => d.data() as T),
      lastDoc: docs.length > 0 ? docs[docs.length - 1] : null,
      hasMore,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `businesses/${params.businessId}/${params.collectionName}`);
  }
}
