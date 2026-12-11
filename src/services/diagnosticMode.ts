import {
  doc,
  Firestore,
  getDocFromServer,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';
import {
  extractFirestoreErrorCode,
  isDiagnosticModeEnabled,
  OperationType,
} from '../lib/firebase';
import { BusinessType, CyberSession, CyberStation } from '../types';
import {
  buildCyberSessionCreatePayload,
  buildOnboardingPayloads,
} from '../utils/payloadBuilders';

export interface DiagnosticStepResult {
  step: string;
  path: string;
  operation: 'create' | 'update' | 'get' | 'batch';
  ok: boolean;
  code?: string;
  message?: string;
}

export interface DiagnosticRunSummary {
  businessType?: BusinessType;
  ok: boolean;
  steps: DiagnosticStepResult[];
}

export interface DiagnosticLogSink {
  (entry: {
    uid: string;
    role?: string;
    businessId?: string;
    businessName?: string;
    route: string;
    message: string;
    errorCode?: string;
    operationType?: string;
    path?: string;
  }): Promise<unknown>;
}

/**
 * Pure static validator matching firestore.rules field constraints across all 4 business types.
 * Safe to run anywhere (unit tests, dev console, CLI) without touching Firestore.
 */
export function validateSanitizedOnboardingPayloads(businessType: BusinessType): {
  ok: boolean;
  errors: string[];
  businessId: string;
} {
  const errors: string[] = [];
  const fakeTs = { seconds: Math.floor(Date.now() / 1000), nanoseconds: 0 };
  const built = buildOnboardingPayloads({
    ownerUid: `diag_${businessType}_uid`,
    ownerName: `Diag ${businessType} Owner`,
    ownerEmail: `diag.${businessType}@sales360.test`,
    ownerPhone: '0712345678',
    businessName: `Diag ${businessType.toUpperCase()} Biz`,
    businessType,
    location: 'Nairobi, Kenya',
    kraPin: '',
    logoUrl: '',
    branchName: 'Main',
    nowTs: fakeTs,
    trialEndsAt: fakeTs,
    serverTs: fakeTs,
  });

  if (!/^\+254[17]\d{8}$/.test(built.normalizedPhone)) {
    errors.push(`Invalid phone: ${built.normalizedPhone}`);
  }
  if (built.businessDoc.name.length < 2 || built.businessDoc.name.length > 150) {
    errors.push('Business name length out of range');
  }
  if (!['shop', 'cyber', 'supermarket', 'kinyozi'].includes(built.businessDoc.type)) {
    errors.push(`Invalid businessType: ${built.businessDoc.type}`);
  }
  const s = built.businessDoc.settings;
  if (s.currency !== 'KES' || !Array.isArray(s.paymentMethods) || s.paymentMethods.length === 0) {
    errors.push('Invalid business settings');
  }
  if (businessType === 'kinyozi' && s.kinyoziChairsEnabled !== true) {
    errors.push('Kinyozi defaults missing kinyoziChairsEnabled');
  }
  if (businessType === 'cyber' && s.cyberEnabled !== true) {
    errors.push('Cyber defaults missing cyberEnabled');
  }
  if (JSON.stringify(built).includes('undefined')) {
    errors.push('Undefined value serialized');
  }

  return { ok: errors.length === 0, errors, businessId: built.businessId };
}

/**
 * Developer-only diagnostic runner for onboarding writes.
 * Gated strictly by `import.meta.env.DEV && VITE_DIAGNOSTIC_MODE === 'true'`.
 * Never runs in production.
 */
export async function runOnboardingDiagnosticWrites(params: {
  db: Firestore;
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
  nowMs: number;
  logError: DiagnosticLogSink;
  forceRun?: boolean;
}): Promise<DiagnosticRunSummary> {
  if (!params.forceRun && !isDiagnosticModeEnabled()) {
    throw new Error('Diagnostic mode is disabled outside DEV + VITE_DIAGNOSTIC_MODE=true');
  }

  const steps: DiagnosticStepResult[] = [];
  const trialEndsAt = Timestamp.fromMillis(params.nowMs + 7 * 24 * 60 * 60 * 1000 - 120_000);
  const nowTs = Timestamp.fromMillis(params.nowMs);

  const built = buildOnboardingPayloads({
    ownerUid: params.ownerUid,
    ownerName: params.ownerName,
    ownerEmail: params.ownerEmail,
    ownerPhone: params.ownerPhone,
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

  const recordStepFailure = async (
    step: string,
    path: string,
    operation: DiagnosticStepResult['operation'],
    err: unknown
  ) => {
    const code = extractFirestoreErrorCode(err);
    const message = err instanceof Error ? err.message : String(err || 'Unknown diagnostic error');
    console.error(`[DIAGNOSTIC] FAIL step=${step} op=${operation} path=${path} code=${code}`, err);
    steps.push({ step, path, operation, ok: false, code, message });
    await params.logError({
      uid: params.ownerUid,
      role: 'owner',
      businessId: built.businessId,
      businessName: built.businessDoc.name,
      route: `diagnostic-onboarding-${params.businessType}`,
      message: `[DIAG ${step}] ${message}`,
      errorCode: code,
      operationType: operation === 'update' ? OperationType.UPDATE : OperationType.CREATE,
      path,
    });
  };

  // Step 1: users/{uid}
  const userPath = `users/${params.ownerUid}`;
  let userOp: 'create' | 'update' = 'create';
  try {
    const userRef = doc(params.db, 'users', params.ownerUid);
    const existingUser = await getDocFromServer(userRef);
    if (existingUser.exists()) {
      userOp = 'update';
      await updateDoc(userRef, built.userUpdateDoc);
    } else {
      await setDoc(userRef, built.userCreateDoc);
    }
    steps.push({ step: 'user_profile', path: userPath, operation: userOp, ok: true });
  } catch (err) {
    await recordStepFailure('user_profile', userPath, userOp, err);
    return { businessType: params.businessType, ok: false, steps };
  }

  // Step 2: phoneIndex/{phone}
  const phonePath = `phoneIndex/${built.normalizedPhone}`;
  let phoneOp: 'create' | 'update' = 'create';
  try {
    const phoneRef = doc(params.db, 'phoneIndex', built.normalizedPhone);
    const existingPhone = await getDocFromServer(phoneRef);
    if (existingPhone.exists()) {
      phoneOp = 'update';
    }
    await setDoc(phoneRef, built.phoneIndexDoc);
    steps.push({ step: 'phone_index', path: phonePath, operation: phoneOp, ok: true });
  } catch (err) {
    await recordStepFailure('phone_index', phonePath, phoneOp, err);
    return { businessType: params.businessType, ok: false, steps };
  }

  // Step 3: businesses, subscription/current, members/{uid}, branches/{branchId}
  // Note: In Firestore Rules, business/subscription/member/branch cross-check each other with existsAfter/getAfter.
  // Diagnostic mode runs individual isolated checks where rules allow and surfaces exact failure if any sub-doc fails.
  const subDocs: Array<{
    step: string;
    path: string;
    ref: ReturnType<typeof doc>;
    data: Record<string, unknown>;
  }> = [
    {
      step: 'business',
      path: `businesses/${built.businessId}`,
      ref: doc(params.db, 'businesses', built.businessId),
      data: built.businessDoc,
    },
    {
      step: 'subscription',
      path: `businesses/${built.businessId}/subscription/current`,
      ref: doc(params.db, 'businesses', built.businessId, 'subscription', 'current'),
      data: built.subscriptionDoc,
    },
    {
      step: 'member',
      path: `businesses/${built.businessId}/members/${params.ownerUid}`,
      ref: doc(params.db, 'businesses', built.businessId, 'members', params.ownerUid),
      data: built.memberDoc,
    },
    {
      step: 'branch',
      path: `businesses/${built.businessId}/branches/${built.branchId}`,
      ref: doc(params.db, 'businesses', built.businessId, 'branches', built.branchId),
      data: built.branchDoc,
    },
  ];

  for (const item of subDocs) {
    try {
      await setDoc(item.ref, item.data);
      steps.push({ step: item.step, path: item.path, operation: 'create', ok: true });
    } catch (err) {
      await recordStepFailure(item.step, item.path, 'create', err);
      // Continue inspecting remaining docs in diagnostic mode only after logging
    }
  }

  return {
    businessType: params.businessType,
    ok: steps.every((s) => s.ok),
    steps,
  };
}

export async function runCyberSessionDiagnosticWrites(params: {
  db: Firestore;
  sessionId: string;
  businessId: string;
  station: CyberStation;
  session: Omit<CyberSession, 'id' | 'businessId' | 'createdAt' | 'updatedAt'>;
  voucherId?: string;
  actorUid: string;
  logError: DiagnosticLogSink;
  forceRun?: boolean;
}): Promise<DiagnosticRunSummary> {
  if (!params.forceRun && !isDiagnosticModeEnabled()) {
    throw new Error('Diagnostic mode is disabled outside DEV + VITE_DIAGNOSTIC_MODE=true');
  }
  const steps: DiagnosticStepResult[] = [];
  const { sessionDoc, stationUpdateDoc, voucherUpdateDoc } = buildCyberSessionCreatePayload({
    sessionId: params.sessionId,
    businessId: params.businessId,
    station: params.station,
    session: params.session,
    voucherId: params.voucherId,
    serverTs: serverTimestamp(),
  });

  const recordStepFailure = async (
    step: string,
    path: string,
    operation: DiagnosticStepResult['operation'],
    err: unknown
  ) => {
    const code = extractFirestoreErrorCode(err);
    const message = err instanceof Error ? err.message : String(err || 'Unknown diagnostic error');
    console.error(`[DIAGNOSTIC] FAIL step=${step} op=${operation} path=${path} code=${code}`, err);
    steps.push({ step, path, operation, ok: false, code, message });
    await params.logError({
      uid: params.actorUid,
      role: 'unknown',
      businessId: params.businessId,
      route: 'diagnostic-cyber-session-start',
      message: `[DIAG ${step}] ${message}`,
      errorCode: code,
      operationType: operation === 'update' ? OperationType.UPDATE : OperationType.CREATE,
      path,
    });
  };

  const sessionPath = `businesses/${params.businessId}/cyberSessions/${params.sessionId}`;
  try {
    await setDoc(
      doc(params.db, 'businesses', params.businessId, 'cyberSessions', params.sessionId),
      sessionDoc
    );
    steps.push({ step: 'cyber_session_create', path: sessionPath, operation: 'create', ok: true });
  } catch (err) {
    await recordStepFailure('cyber_session_create', sessionPath, 'create', err);
  }

  const stationPath = `businesses/${params.businessId}/cyberStations/${params.station.id}`;
  try {
    await updateDoc(
      doc(params.db, 'businesses', params.businessId, 'cyberStations', params.station.id),
      stationUpdateDoc
    );
    steps.push({ step: 'cyber_station_update', path: stationPath, operation: 'update', ok: true });
  } catch (err) {
    await recordStepFailure('cyber_station_update', stationPath, 'update', err);
  }

  if (params.voucherId && voucherUpdateDoc) {
    const voucherPath = `businesses/${params.businessId}/cyberVouchers/${params.voucherId}`;
    try {
      await updateDoc(
        doc(params.db, 'businesses', params.businessId, 'cyberVouchers', params.voucherId),
        voucherUpdateDoc
      );
      steps.push({ step: 'cyber_voucher_update', path: voucherPath, operation: 'update', ok: true });
    } catch (err) {
      await recordStepFailure('cyber_voucher_update', voucherPath, 'update', err);
    }
  }

  return { ok: steps.every((s) => s.ok), steps };
}
