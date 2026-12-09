import {
  extractFirestoreErrorCode,
  generateShortErrorCode,
  OperationType,
  parseFirestoreErrorInfo,
} from '../lib/firebase';
import { recordClientErrorLog } from '../services/firestoreService';
import { Business, BusinessMember } from '../types';
import { formatPermissionDeniedMessage, PermissionKey } from './permissions';
import { mapOperationErrorToMessage } from './validation';

export interface SaveErrorState {
  message: string;
  refCode?: string;
  kind: 'system' | 'validation' | 'offline' | 'permission';
}

export function isUserFixableError(err: unknown): boolean {
  const parsed = parseFirestoreErrorInfo(err);
  const msg = (parsed?.error || (err instanceof Error ? err.message : String(err || ''))).toLowerCase();
  return (
    msg.includes('not enough stock') ||
    msg.includes('insufficient stock') ||
    msg.includes('credit limit exceeded') ||
    msg.includes('registered customer') ||
    msg.includes('prepaid wallet') ||
    msg.includes('valid kenyan phone') ||
    msg.includes('already exists') ||
    msg.includes('already submitted') ||
    msg.includes('already registered') ||
    msg.includes('end number must be') ||
    msg.includes('export your full business data') ||
    msg.includes('must be greater than')
  );
}

export function buildRetryMessage(refCode: string): string {
  return `We could not save this. Your information is still here. Tap Retry. If it keeps failing, contact support and quote code ${refCode}`;
}

export async function handleSaveFailure(params: {
  err: unknown;
  uiAllowed: boolean;
  actionLabel: string;
  requiredPermission?: PermissionKey;
  route: string;
  operationType?: OperationType | string;
  path?: string;
  uid?: string;
  member?: Pick<BusinessMember, 'role'> | null;
  business?: Pick<Business, 'id' | 'name'> | null;
  fallbackMessage?: string;
}): Promise<SaveErrorState> {
  if (!params.uiAllowed && params.member?.role !== 'owner') {
    return {
      kind: 'permission',
      message: formatPermissionDeniedMessage(params.actionLabel, params.requiredPermission),
    };
  }

  if (isUserFixableError(params.err)) {
    return {
      kind: 'validation',
      message: mapOperationErrorToMessage(
        params.err,
        params.fallbackMessage || 'Please check the entered details and try again.'
      ),
    };
  }

  const parsed = parseFirestoreErrorInfo(params.err);
  const code = parsed?.code || extractFirestoreErrorCode(params.err);
  const rawMessage = parsed?.error || (params.err instanceof Error ? params.err.message : String(params.err || ''));

  if (code === 'unavailable' || rawMessage.toLowerCase().includes('offline')) {
    return {
      kind: 'offline',
      message: 'Connection issue or offline. Your information is still here — tap Retry or wait for sync.',
    };
  }

  const refCode = (parsed?.refCode || generateShortErrorCode()).toUpperCase();
  if (params.uid) {
    await recordClientErrorLog({
      uid: params.uid,
      role: params.member?.role || 'unknown',
      businessId: params.business?.id || '',
      businessName: params.business?.name || '',
      route: params.route,
      message: rawMessage || params.fallbackMessage || 'Save operation failed',
      errorCode: code,
      operationType: String(parsed?.operationType || params.operationType || 'write'),
      path: parsed?.path || params.path || '',
      shortRefCode: refCode,
    });
  }

  return {
    kind: 'system',
    refCode,
    message: buildRetryMessage(refCode),
  };
}
