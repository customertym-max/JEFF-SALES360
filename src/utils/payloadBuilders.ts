import {
  BusinessType,
  CyberSession,
  CyberStation,
  DEFAULT_OWNER_PERMISSIONS,
  defaultSettingsForType,
  normalizeEmail,
  Sale,
  SaleLineItem,
} from '../types';
import { normalizeKenyanPhone } from './validation';

export interface OnboardingBuildParams<TTimestamp = unknown> {
  ownerUid: string;
  ownerName: string;
  ownerEmail: string;
  ownerPhone: string;
  businessName: string;
  businessType: BusinessType;
  location: string;
  kraPin?: string;
  logoUrl?: string;
  branchName: string;
  nowTs: TTimestamp;
  trialEndsAt: TTimestamp;
  serverTs: TTimestamp;
}

export function buildDeterministicBusinessIds(ownerUid: string): {
  safeUid: string;
  businessId: string;
  branchId: string;
} {
  const safeUid = ownerUid.replace(/[^a-zA-Z0-9_-]/g, '');
  return {
    safeUid,
    businessId: `biz_${safeUid.slice(0, 28)}`,
    branchId: `br_${safeUid.slice(0, 16)}_main`,
  };
}

export function buildOnboardingPayloads<TTimestamp = unknown>(
  params: OnboardingBuildParams<TTimestamp>
) {
  const cleanedPhone = params.ownerPhone.replace(/[\s\-()]/g, '').trim().slice(0, 40);
  const normalizedPhone = normalizeKenyanPhone(params.ownerPhone) || cleanedPhone;
  if (!normalizedPhone || normalizedPhone.length < 6) {
    throw new Error('Enter a valid phone number');
  }

  const { businessId, branchId } = buildDeterministicBusinessIds(params.ownerUid);
  const cleanEmail = normalizeEmail(params.ownerEmail).slice(0, 200);
  if (!cleanEmail || cleanEmail.length < 3) {
    throw new Error('A valid account email is required');
  }
  const cleanOwnerName = (params.ownerName.trim() || 'Owner').slice(0, 120);
  const cleanBusinessName = params.businessName.trim().slice(0, 150);
  if (cleanBusinessName.length < 2) {
    throw new Error('Business name must be at least 2 characters');
  }
  const cleanLocation = (params.location.trim() || 'Kenya').slice(0, 200);
  const cleanBranchName = (params.branchName.trim() || 'Main').slice(0, 120);

  return {
    normalizedPhone,
    businessId,
    branchId,
    businessDoc: {
      id: businessId,
      name: cleanBusinessName,
      type: params.businessType,
      location: cleanLocation,
      phone: normalizedPhone,
      email: cleanEmail,
      kraPin: (params.kraPin || '').trim().slice(0, 30),
      logoUrl: (params.logoUrl || '').slice(0, 150000),
      ownerUid: params.ownerUid,
      settings: defaultSettingsForType(params.businessType),
      createdAt: params.serverTs,
      updatedAt: params.serverTs,
    },
    subscriptionDoc: {
      businessId,
      status: 'trial' as const,
      trialEndsAt: params.trialEndsAt,
      currentPeriodStart: params.nowTs,
      currentPeriodEnd: params.trialEndsAt,
      manualLocked: false,
      createdAt: params.serverTs,
      updatedAt: params.serverTs,
      updatedBy: params.ownerUid,
    },
    memberDoc: {
      uid: params.ownerUid,
      businessId,
      name: cleanOwnerName,
      email: cleanEmail,
      phone: normalizedPhone,
      role: 'owner' as const,
      active: true,
      branchId,
      permissions: DEFAULT_OWNER_PERMISSIONS,
      createdAt: params.serverTs,
      updatedAt: params.serverTs,
    },
    branchDoc: {
      id: branchId,
      businessId,
      name: cleanBranchName,
      location: cleanLocation,
      phone: normalizedPhone,
      isMain: true,
      active: true,
      createdAt: params.serverTs,
      updatedAt: params.serverTs,
    },
    phoneIndexDoc: {
      phone: normalizedPhone,
      businessId,
      uid: params.ownerUid,
      createdAt: params.serverTs,
    },
    userCreateDoc: {
      uid: params.ownerUid,
      email: cleanEmail,
      name: cleanOwnerName,
      phone: normalizedPhone,
      businessId,
      activeBranchId: branchId,
      lastLoginAt: params.serverTs,
      createdAt: params.serverTs,
      updatedAt: params.serverTs,
    },
    userUpdateDoc: {
      name: cleanOwnerName,
      phone: normalizedPhone,
      email: cleanEmail,
      businessId,
      activeBranchId: branchId,
      lastLoginAt: params.serverTs,
      updatedAt: params.serverTs,
    },
  };
}

function safeNonNeg(value: unknown, fallback = 0): number {
  const num = Number(value);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return num === 0 ? 0 : num;
}

function safeNumber(value: unknown, fallback = 0): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return num === 0 ? 0 : num;
}

export function buildCyberSessionCreatePayload<TTimestamp = unknown>(params: {
  sessionId: string;
  businessId: string;
  station: CyberStation;
  session: Omit<CyberSession, 'id' | 'businessId' | 'createdAt' | 'updatedAt'>;
  voucherId?: string;
  serverTs: TTimestamp;
}) {
  const s = params.session;
  const nowIso = (s.startedAt || new Date().toISOString()).slice(0, 40);
  const ratePerHour = safeNonNeg(
    s.ratePerHour ?? params.station.ratePerHour,
    safeNonNeg(params.station.ratePerHour, 60)
  );
  const minCharge = safeNonNeg(
    s.minCharge ?? params.station.minCharge,
    safeNonNeg(params.station.minCharge, 0)
  );
  const rawPerMinute =
    s.perMinuteRate !== undefined ? Number(s.perMinuteRate) : Number((ratePerHour / 60).toFixed(2));
  const perMinuteRate = Number.isFinite(rawPerMinute) && rawPerMinute >= 0 ? rawPerMinute : 0;

  const sessionDoc: Record<string, unknown> = {
    id: params.sessionId,
    businessId: params.businessId,
    branchId: (s.branchId || params.station.branchId || '').trim(),
    stationId: (s.stationId || params.station.id || '').trim(),
    stationName: (s.stationName || params.station.name || 'Station').trim().slice(0, 60) || 'Station',
    customerId: (s.customerId || '').slice(0, 128),
    customerName: (s.customerName || 'Walk-in Customer').trim().slice(0, 120) || 'Walk-in Customer',
    mode: s.mode === 'prepaid' ? 'prepaid' : 'postpaid',
    billingMode: s.billingMode || 'per_hour',
    packageId: (s.packageId || '').slice(0, 128),
    packageName: (s.packageName || '').slice(0, 80),
    voucherId: (s.voucherId || params.voucherId || '').slice(0, 128),
    voucherCode: (s.voucherCode || '').slice(0, 40),
    prepaidMinutes: safeNonNeg(s.prepaidMinutes, 0),
    prepaidAmount: safeNonNeg(s.prepaidAmount, 0),
    startedAt: nowIso,
    endedAt: (s.endedAt || '').slice(0, 40),
    pausedAt: '',
    totalPausedMs: 0,
    lastResumedAt: nowIso,
    durationMinutes: safeNonNeg(s.durationMinutes, 0),
    ratePerHour,
    perMinuteRate,
    minCharge,
    timeCost: safeNonNeg(s.timeCost, 0),
    services: Array.isArray(s.services) ? s.services : [],
    servicesTotal: safeNonNeg(s.servicesTotal, 0),
    items: Array.isArray(s.items) ? s.items : [],
    itemsTotal: safeNonNeg(s.itemsTotal, 0),
    discount: safeNonNeg(s.discount, 0),
    totalCost: safeNonNeg(s.totalCost, 0),
    walletPaid: safeNonNeg(s.walletPaid, 0),
    paymentMethod: (s.paymentMethod || '').slice(0, 24),
    notes: (s.notes || '').trim().slice(0, 240),
    status: 'active',
    saleId: (s.saleId || '').slice(0, 128),
    attendantUid: s.attendantUid,
    attendantName: (s.attendantName || 'Attendant').trim().slice(0, 120) || 'Attendant',
    createdAt: params.serverTs,
    updatedAt: params.serverTs,
  };

  const stationUpdateDoc = {
    status: 'in_use' as const,
    currentSessionId: params.sessionId,
    offlineSince: '',
    updatedAt: params.serverTs,
  };

  const voucherUpdateDoc = params.voucherId
    ? {
        status: 'used' as const,
        sessionId: params.sessionId,
        usedAt: nowIso,
        customerId: (s.customerId || '').slice(0, 128),
        customerName: (s.customerName || 'Walk-in Customer').trim().slice(0, 120) || 'Walk-in Customer',
        updatedAt: params.serverTs,
      }
    : null;

  return { sessionDoc, stationUpdateDoc, voucherUpdateDoc };
}

export function sanitizeSaleLineItems(items: SaleLineItem[]): SaleLineItem[] {
  return (items || []).map((item) => ({
    productId: (item.productId || 'misc').slice(0, 128),
    name: (item.name || 'Item').trim().slice(0, 150) || 'Item',
    qty: Math.max(0.001, safeNonNeg(item.qty, 1)),
    unitPrice: safeNonNeg(item.unitPrice, 0),
    buyingPrice: safeNonNeg(item.buyingPrice, 0),
    discount: safeNonNeg(item.discount, 0),
    total: safeNonNeg(item.total, 0),
    unit: (item.unit || 'pcs').trim().slice(0, 30) || 'pcs',
    isCyber: Boolean(item.isCyber),
  }));
}

export function sanitizeSalePayload(
  sale: Omit<Sale, 'createdAt' | 'updatedAt'>
): Omit<Sale, 'createdAt' | 'updatedAt'> {
  return {
    id: sale.id,
    businessId: sale.businessId,
    branchId: sale.branchId,
    receiptNumber: (sale.receiptNumber || 'BR1-PENDING').slice(0, 64),
    items: sanitizeSaleLineItems(sale.items),
    subtotal: safeNonNeg(sale.subtotal, 0),
    discountTotal: safeNonNeg(sale.discountTotal, 0),
    vatAmount: safeNonNeg(sale.vatAmount, 0),
    totalAmount: safeNonNeg(sale.totalAmount, 0),
    profitTotal: safeNumber(sale.profitTotal, 0),
    paymentMethod: sale.paymentMethod,
    paymentSplit: {
      cash: safeNonNeg(sale.paymentSplit?.cash, 0),
      mpesa: safeNonNeg(sale.paymentSplit?.mpesa, 0),
      card: safeNonNeg(sale.paymentSplit?.card, 0),
      credit: safeNonNeg(sale.paymentSplit?.credit, 0),
    },
    mpesaRef: (sale.mpesaRef || '').slice(0, 40),
    amountPaid: safeNonNeg(sale.amountPaid, 0),
    changeGiven: safeNonNeg(sale.changeGiven, 0),
    customerId: (sale.customerId || '').slice(0, 128),
    customerName: (sale.customerName || 'Walk-in Customer').slice(0, 120),
    cashierUid: sale.cashierUid,
    cashierName: (sale.cashierName || 'Cashier').trim().slice(0, 120) || 'Cashier',
    status: sale.status,
    voidReason: (sale.voidReason || '').slice(0, 240),
    voidedBy: (sale.voidedBy || '').slice(0, 128),
    clientTimestamp: (sale.clientTimestamp || new Date().toISOString()).slice(0, 40),
    loyaltyPointsEarned: safeNonNeg(sale.loyaltyPointsEarned, 0),
    loyaltyPointsRedeemed: safeNonNeg(sale.loyaltyPointsRedeemed, 0),
    loyaltyDiscount: safeNonNeg(sale.loyaltyDiscount, 0),
    creditDueDate: (sale.creditDueDate || '').slice(0, 30),
    creditOverrideReason: (sale.creditOverrideReason || '').slice(0, 240),
    walletPaid: safeNonNeg(sale.walletPaid, 0),
    promotionName: (sale.promotionName || '').slice(0, 80),
    summaryPending: Boolean(sale.summaryPending),
  };
}

export interface OnboardingBatchDiagnosticsInput {
  ownerUid: string;
  businessId: string;
  branchId: string;
  normalizedPhone: string;
  cleanEmail: string;
  trialDurationMs: number;
  clientSkewMinutes: number;
  phoneExists: boolean;
  phoneOwnerUid?: string;
  phoneBusinessId?: string;
  existingUserExists: boolean;
  existingUser?: {
    uid?: string;
    email?: string;
    businessId?: string;
    createdAt?: unknown;
  } | null;
  existingBizExists: boolean;
  existingBizOwnerUid?: string;
  existingSubExists: boolean;
  existingMemberExists: boolean;
  existingBranchExists: boolean;
  businessDoc: {
    name: string;
    type: string;
    phone: string;
    email: string;
    logoUrl: string;
    settings?: { currency?: string; paymentMethods?: unknown[]; units?: unknown[] };
  };
  batchDocPaths: string[];
}

export interface OnboardingBatchDiagnosticResult {
  likelyFailedDoc: string;
  reason: string;
  batchDocs: string[];
}

export function diagnoseOnboardingBatchPreconditions(
  input: OnboardingBatchDiagnosticsInput
): OnboardingBatchDiagnosticResult {
  const phonePath = `phoneIndex/${input.normalizedPhone}`;
  const userPath = `users/${input.ownerUid}`;
  const businessPath = `businesses/${input.businessId}`;
  const subPath = `businesses/${input.businessId}/subscription/current`;
  const memberPath = `businesses/${input.businessId}/members/${input.ownerUid}`;
  const branchPath = `businesses/${input.businessId}/branches/${input.branchId}`;
  const batchDocs = [...input.batchDocPaths];

  if (input.phoneExists && input.phoneOwnerUid && input.phoneOwnerUid !== input.ownerUid) {
    return {
      likelyFailedDoc: phonePath,
      reason: `phoneIndex already claimed by another uid (${input.phoneOwnerUid})`,
      batchDocs,
    };
  }
  if (input.phoneExists && input.phoneBusinessId && input.phoneBusinessId !== input.businessId) {
    return {
      likelyFailedDoc: phonePath,
      reason: `phoneIndex businessId (${input.phoneBusinessId}) mismatches target ${input.businessId}`,
      batchDocs,
    };
  }

  if (input.existingUserExists && input.existingUser) {
    if (input.existingUser.uid && input.existingUser.uid !== input.ownerUid) {
      return {
        likelyFailedDoc: userPath,
        reason: `existing user doc uid (${input.existingUser.uid}) mismatches auth uid`,
        batchDocs,
      };
    }
    if (input.existingUser.businessId && input.existingUser.businessId !== input.businessId) {
      return {
        likelyFailedDoc: userPath,
        reason: `existing user doc already bound to business ${input.existingUser.businessId}`,
        batchDocs,
      };
    }
  }

  if (input.existingBizExists && input.existingBizOwnerUid && input.existingBizOwnerUid !== input.ownerUid) {
    return {
      likelyFailedDoc: businessPath,
      reason: `business doc already owned by another uid (${input.existingBizOwnerUid})`,
      batchDocs,
    };
  }

  if (!input.businessDoc.name || input.businessDoc.name.length < 2 || input.businessDoc.name.length > 150) {
    return {
      likelyFailedDoc: businessPath,
      reason: 'businessDoc.name length out of bounds (2..150)',
      batchDocs,
    };
  }
  if (!['shop', 'cyber', 'supermarket', 'kinyozi'].includes(input.businessDoc.type)) {
    return {
      likelyFailedDoc: businessPath,
      reason: `invalid businessDoc.type (${input.businessDoc.type})`,
      batchDocs,
    };
  }
  if (!input.businessDoc.phone || input.businessDoc.phone.length < 6 || input.businessDoc.phone.length > 40) {
    return {
      likelyFailedDoc: businessPath,
      reason: `invalid business phone (${input.businessDoc.phone})`,
      batchDocs,
    };
  }
  if (input.businessDoc.logoUrl.length > 150000) {
    return {
      likelyFailedDoc: businessPath,
      reason: `businessDoc.logoUrl exceeds 150000 chars (${input.businessDoc.logoUrl.length})`,
      batchDocs,
    };
  }

  const maxAllowedTrialMs = 7 * 24 * 60 * 60 * 1000 + 12 * 60 * 60 * 1000;
  if (input.trialDurationMs > maxAllowedTrialMs || input.trialDurationMs < 0) {
    return {
      likelyFailedDoc: subPath,
      reason: `subscription trial window out of bounds (durationMs=${input.trialDurationMs}, skewMin=${input.clientSkewMinutes})`,
      batchDocs,
    };
  }
  if (input.existingSubExists && !input.existingBizExists) {
    return {
      likelyFailedDoc: subPath,
      reason: 'subscription/current already exists without parent business doc',
      batchDocs,
    };
  }
  if (input.existingMemberExists && !input.existingBizExists) {
    return {
      likelyFailedDoc: memberPath,
      reason: 'owner member doc already exists without parent business doc',
      batchDocs,
    };
  }
  if (input.existingBranchExists && !input.existingBizExists) {
    return {
      likelyFailedDoc: branchPath,
      reason: 'main branch doc already exists without parent business doc',
      batchDocs,
    };
  }

  if (input.existingUserExists && !input.existingUser?.createdAt) {
    return {
      likelyFailedDoc: userPath,
      reason: `legacy users/${input.ownerUid} lacked createdAt (live rules without backfill tolerance reject update); batchDocs=[${batchDocs.join(', ')}]`,
      batchDocs,
    };
  }

  if (Math.abs(input.clientSkewMinutes) >= 12) {
    return {
      likelyFailedDoc: subPath,
      reason: `client clock skew ${input.clientSkewMinutes}m detected against live trial window rule; batchDocs=[${batchDocs.join(', ')}]`,
      batchDocs,
    };
  }

  return {
    likelyFailedDoc: businessPath,
    reason: `atomic batch rejected by live Firestore rules despite valid client prechecks (skewMin=${input.clientSkewMinutes}, phoneInBatch=${batchDocs.includes(phonePath)}, docs=[${batchDocs.join(', ')}])`,
    batchDocs,
  };
}

