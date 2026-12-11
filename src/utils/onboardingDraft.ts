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

export function getOnboardingDraftStorageKey(uid: string): string {
  return `${ONBOARDING_DRAFT_KEY}_${uid.trim()}`;
}

export function getOnboardingDraftEmailKey(email: string): string {
  return `${ONBOARDING_DRAFT_KEY}_email_${normalizeDraftEmail(email)}`;
}

export function getStorageSafe(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function parseMatchedDraft(
  raw: string | null,
  currentUid: string,
  currentEmail: string
): OnboardingDraft | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<OnboardingDraft> | null;
    if (!parsed || typeof parsed !== 'object') return null;

    const draftUid = typeof parsed.uid === 'string' ? parsed.uid.trim() : '';
    const draftEmail = normalizeDraftEmail(parsed.email);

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

/**
 * Reads an onboarding draft ONLY if it belongs to the currently authenticated user
 * (matching uid first via per-UID storage key, then normalized email, then legacy key).
 * Never returns an unscoped or another user's draft, and never defaults invalid/missing
 * businessType to 'shop' or 'kinyozi'.
 */
export function readOnboardingDraft(
  uid?: string | null,
  email?: string | null,
  storage: Pick<Storage, 'getItem'> | null = getStorageSafe()
): OnboardingDraft | null {
  if (!storage) return null;
  const currentUid = (uid || '').trim();
  const currentEmail = normalizeDraftEmail(email);
  if (!currentUid && !currentEmail) return null;

  const candidates: Array<string | null> = [];
  if (currentUid) {
    candidates.push(storage.getItem(getOnboardingDraftStorageKey(currentUid)));
  }
  if (currentEmail) {
    candidates.push(storage.getItem(getOnboardingDraftEmailKey(currentEmail)));
  }
  candidates.push(storage.getItem(ONBOARDING_DRAFT_KEY));

  for (const raw of candidates) {
    const matched = parseMatchedDraft(raw, currentUid, currentEmail);
    if (matched) return matched;
  }
  return null;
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
    const serialized = JSON.stringify(payload);
    if (uid) {
      storage.setItem(getOnboardingDraftStorageKey(uid), serialized);
    }
    if (email) {
      storage.setItem(getOnboardingDraftEmailKey(email), serialized);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function clearOnboardingDraft(
  uid?: string | null,
  storage: Pick<Storage, 'getItem' | 'removeItem'> | null = getStorageSafe(),
  email?: string | null
): void {
  if (!storage) return;
  const cleanUid = (uid || '').trim();
  let targetEmail = normalizeDraftEmail(email);

  try {
    if (cleanUid) {
      const uidKey = getOnboardingDraftStorageKey(cleanUid);
      if (!targetEmail) {
        const rawUidDraft = storage.getItem(uidKey);
        if (rawUidDraft) {
          const parsed = JSON.parse(rawUidDraft) as Partial<OnboardingDraft> | null;
          if (parsed?.email) targetEmail = normalizeDraftEmail(parsed.email);
        }
      }
      storage.removeItem(uidKey);
    }
    if (targetEmail) {
      storage.removeItem(getOnboardingDraftEmailKey(targetEmail));
    }

    if (!cleanUid && !targetEmail) {
      storage.removeItem(ONBOARDING_DRAFT_KEY);
      return;
    }

    const rawLegacy = storage.getItem(ONBOARDING_DRAFT_KEY);
    if (!rawLegacy) return;
    const parsedLegacy = JSON.parse(rawLegacy) as Partial<OnboardingDraft> | null;
    if (
      !parsedLegacy ||
      (!parsedLegacy.uid && !parsedLegacy.email) ||
      (cleanUid && parsedLegacy.uid === cleanUid) ||
      (targetEmail && normalizeDraftEmail(parsedLegacy.email) === targetEmail)
    ) {
      storage.removeItem(ONBOARDING_DRAFT_KEY);
    }
  } catch {
    if (cleanUid) storage.removeItem(getOnboardingDraftStorageKey(cleanUid));
    if (targetEmail) storage.removeItem(getOnboardingDraftEmailKey(targetEmail));
    storage.removeItem(ONBOARDING_DRAFT_KEY);
  }
}
