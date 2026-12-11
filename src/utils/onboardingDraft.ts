import { BusinessType } from '../types';
import { SaveErrorState } from './safeSave';

export const ONBOARDING_DRAFT_KEY = 'sales360_onboarding_draft';
export const VALID_BUSINESS_TYPES: ReadonlyArray<BusinessType> = [
  'shop',
  'cyber',
  'supermarket',
  'kinyozi',
];

export interface OnboardingDraft {
  uid: string;
  email: string;
  fullName?: string;
  businessName?: string;
  businessType?: BusinessType | '';
  phone?: string;
  location?: string;
  branchName?: string;
  kraPin?: string;
  recoveryReason?: string;
  recoveryError?: SaveErrorState;
  updatedAtMs?: number;
}

export function isValidBusinessType(value: unknown): value is BusinessType {
  return typeof value === 'string' && (VALID_BUSINESS_TYPES as readonly string[]).includes(value);
}

export function normalizeDraftEmail(email?: string | null): string {
  return (email || '').trim().toLowerCase();
}

export function getStorageSafe(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/**
 * Reads an onboarding draft ONLY if it belongs to the currently authenticated user
 * (matching uid or normalized email). Never returns an unscoped or another user's draft,
 * and never silently defaults an invalid/missing businessType to 'shop' or 'kinyozi'.
 */
export function readOnboardingDraft(
  uid?: string | null,
  email?: string | null,
  storage: Pick<Storage, 'getItem'> | null = getStorageSafe()
): OnboardingDraft | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(ONBOARDING_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<OnboardingDraft> | null;
    if (!parsed || typeof parsed !== 'object') return null;

    const draftUid = typeof parsed.uid === 'string' ? parsed.uid.trim() : '';
    const draftEmail = normalizeDraftEmail(parsed.email);
    const currentUid = (uid || '').trim();
    const currentEmail = normalizeDraftEmail(email);

    // Reject legacy unscoped drafts or drafts belonging to a different user
    if (!draftUid && !draftEmail) {
      return null;
    }
    if (currentUid && draftUid && draftUid !== currentUid) {
      return null;
    }
    if (currentEmail && draftEmail && draftEmail !== currentEmail) {
      return null;
    }
    if (currentUid && !draftUid && (!currentEmail || draftEmail !== currentEmail)) {
      return null;
    }

    return {
      uid: draftUid,
      email: draftEmail,
      fullName: typeof parsed.fullName === 'string' ? parsed.fullName : '',
      businessName: typeof parsed.businessName === 'string' ? parsed.businessName : '',
      businessType: isValidBusinessType(parsed.businessType) ? parsed.businessType : '',
      phone: typeof parsed.phone === 'string' ? parsed.phone : '',
      location: typeof parsed.location === 'string' ? parsed.location : '',
      branchName: typeof parsed.branchName === 'string' ? parsed.branchName : '',
      kraPin: typeof parsed.kraPin === 'string' ? parsed.kraPin : '',
      recoveryReason: typeof parsed.recoveryReason === 'string' ? parsed.recoveryReason : '',
      recoveryError: parsed.recoveryError,
      updatedAtMs: typeof parsed.updatedAtMs === 'number' ? parsed.updatedAtMs : undefined,
    };
  } catch {
    return null;
  }
}

export function saveOnboardingDraft(
  draft: OnboardingDraft,
  storage: Pick<Storage, 'setItem'> | null = getStorageSafe()
): void {
  if (!storage) return;
  const uid = (draft.uid || '').trim();
  const email = normalizeDraftEmail(draft.email);
  if (!uid && !email) return;

  try {
    const payload: OnboardingDraft = {
      ...draft,
      uid,
      email,
      businessType: isValidBusinessType(draft.businessType) ? draft.businessType : '',
      updatedAtMs: Date.now(),
    };
    storage.setItem(ONBOARDING_DRAFT_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearOnboardingDraft(
  uid?: string | null,
  storage: Pick<Storage, 'getItem' | 'removeItem'> | null = getStorageSafe()
): void {
  if (!storage) return;
  try {
    if (!uid) {
      storage.removeItem(ONBOARDING_DRAFT_KEY);
      return;
    }
    const raw = storage.getItem(ONBOARDING_DRAFT_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Partial<OnboardingDraft> | null;
    if (!parsed || !parsed.uid || parsed.uid === uid) {
      storage.removeItem(ONBOARDING_DRAFT_KEY);
    }
  } catch {
    storage.removeItem(ONBOARDING_DRAFT_KEY);
  }
}
