import {
  doc,
  Firestore,
  getDocFromServer,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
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
 *
 * Step order avoids poisoning users/{uid}.businessId before the business exists, and commits
 * the mutually coupled 4-doc core (business, subscription, member, main branch) atomically
 * as required by existsAfter()/getAfter() invariants in firestore.rules.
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
      operationType:
        operation === 'update'
          ? OperationType.UPDATE
          : operation === 'batch'
          ? OperationType.WRITE
          : OperationType.CREATE,
      path,
    });
  };

  // Step 1: Ensure users/{uid} exists WITHOUT setting businessId before business creation succeeds
  const userPath = `users/${params.ownerUid}`;
  const userRef = doc(params.db, 'users', params.ownerUid);
  let userOp: 'create' | 'update' = 'create';
  let userHadCreatedAt = false;
  try {
    const existingUser = await getDocFromServer(userRef);
    if (!existingUser.exists()) {
      await setDoc(userRef, {
        ...built.userCreateDoc,
        businessId: '',
        activeBranchId: '',
      });
    } else {
      userOp = 'update';
      const uData = existingUser.data() as { createdAt?: unknown; email?: string };
      userHadCreatedAt = Boolean(uData?.createdAt);
      const safePreUpdate: Record<string, unknown> = {
        uid: params.ownerUid,
        name: built.userUpdateDoc.name,
        phone: built.userUpdateDoc.phone,
        lastLoginAt: built.userUpdateDoc.lastLoginAt,
        updatedAt: built.userUpdateDoc.updatedAt,
      };
      if (!uData?.createdAt) {
        safePreUpdate.createdAt = serverTimestamp();
      }
      if (!uData?.email || uData.email.trim().toLowerCase() !== built.userCreateDoc.email) {
        safePreUpdate.email = built.userCreateDoc.email;
      }
      await updateDoc(userRef, safePreUpdate);
      userHadCreatedAt = true;
    }
    steps.push({ step: 'user_profile_ensure', path: userPath, operation: userOp, ok: true });
  } catch (err) {
    await recordStepFailure('user_profile_ensure', userPath, userOp, err);
    return { businessType: params.businessType, ok: false, steps };
  }

  // Step 2: phoneIndex/{phone}
  const phonePath = `phoneIndex/${built.normalizedPhone}`;
  let phoneOp: 'create' | 'update' = 'create';
  try {
    const phoneRef = doc(params.db, 'phoneIndex', built.normalizedPhone);
    const existingPhone = await getDocFromServer(phoneRef);
    if (existingPhone.exists()) {
      if (existingPhone.data()?.uid === params.ownerUid) {
        steps.push({ step: 'phone_index', path: phonePath, operation: 'get', ok: true });
      } else {
        phoneOp = 'update';
        await setDoc(phoneRef, built.phoneIndexDoc);
        steps.push({ step: 'phone_index', path: phonePath, operation: phoneOp, ok: true });
      }
    } else {
      await setDoc(phoneRef, built.phoneIndexDoc);
      steps.push({ step: 'phone_index', path: phonePath, operation: phoneOp, ok: true });
    }
  } catch (err) {
    await recordStepFailure('phone_index', phonePath, phoneOp, err);
    return { businessType: params.businessType, ok: false, steps };
  }

  // Step 3: Atomic 4-doc core onboarding batch (businesses, subscription, member, main branch)
  const coreBatchPath = `businesses/${built.businessId}`;
  try {
    const businessRef = doc(params.db, 'businesses', built.businessId);
    const subRef = doc(params.db, 'businesses', built.businessId, 'subscription', 'current');
    const memberRef = doc(params.db, 'businesses', built.businessId, 'members', params.ownerUid);
    const branchRef = doc(params.db, 'businesses', built.businessId, 'branches', built.branchId);

    const existingMemberSnap = await getDocFromServer(memberRef);
    let bizExists = false;
    let subExists = false;
    let branchExists = false;
    if (existingMemberSnap.exists()) {
      const [bSnap, sSnap, brSnap] = await Promise.all([
        getDocFromServer(businessRef).catch(() => null),
        getDocFromServer(subRef).catch(() => null),
        getDocFromServer(branchRef).catch(() => null),
      ]);
      bizExists = Boolean(bSnap?.exists());
      subExists = Boolean(sSnap?.exists());
      branchExists = Boolean(brSnap?.exists());
    }

    const coreBatch = writeBatch(params.db);
    let hasWrites = false;
    if (!bizExists) {
      coreBatch.set(businessRef, built.businessDoc);
      hasWrites = true;
    }
    if (!subExists) {
      coreBatch.set(subRef, built.subscriptionDoc);
      hasWrites = true;
    }
    if (!existingMemberSnap.exists()) {
      coreBatch.set(memberRef, built.memberDoc);
      hasWrites = true;
    }
    if (!branchExists) {
      coreBatch.set(branchRef, built.branchDoc);
      hasWrites = true;
    }
    if (hasWrites) {
      await coreBatch.commit();
    }
    steps.push({ step: 'onboarding_core_batch', path: coreBatchPath, operation: 'batch', ok: true });
  } catch (err) {
    await recordStepFailure('onboarding_core_batch', coreBatchPath, 'batch', err);
    return { businessType: params.businessType, ok: false, steps };
  }

  // Step 4: Link users/{uid} to the created business AFTER core batch succeeded
  try {
    const linkPayload: Record<string, unknown> = {
      businessId: built.businessId,
      activeBranchId: built.branchId,
      lastLoginAt: built.userUpdateDoc.lastLoginAt,
      updatedAt: built.userUpdateDoc.updatedAt,
    };
    if (!userHadCreatedAt) {
      linkPayload.createdAt = serverTimestamp();
    }
    await updateDoc(userRef, linkPayload);
    steps.push({ step: 'user_profile_link', path: userPath, operation: 'update', ok: true });
  } catch (err) {
    await recordStepFailure('user_profile_link', userPath, 'update', err);
    return { businessType: params.businessType, ok: false, steps };
  }

  // Step 5: Verify post-create businessActivity write succeeds under isBusinessMember + hasActiveSubscription
  const activityPath = `businessActivity/${built.businessId}`;
  try {
    await setDoc(
      doc(params.db, 'businessActivity', built.businessId),
      {
        businessId: built.businessId,
        lastLoginAt: serverTimestamp(),
        lastActiveAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    steps.push({ step: 'business_activity_init', path: activityPath, operation: 'create', ok: true });
  } catch (err) {
    await recordStepFailure('business_activity_init', activityPath, 'create', err);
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
