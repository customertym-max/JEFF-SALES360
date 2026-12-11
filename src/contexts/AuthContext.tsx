import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  User,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  sendEmailVerification,
  signOut as firebaseSignOut,
  updateProfile,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  onSnapshot,
  query,
  limit,
  updateDoc,
  serverTimestamp,
} from 'firebase/firestore';
import {
  auth,
  db,
  extractFirestoreErrorCode,
  fetchServerTimeOffsetMs,
  generateShortErrorCode,
  getServerAdjustedNowMs,
  getServerOffsetMs,
  OperationType,
  parseFirestoreErrorInfo,
  reportFirestoreListenerError,
} from '../lib/firebase';
import {
  Branch,
  Business,
  BusinessMember,
  BusinessType,
  DEFAULT_OWNER_PERMISSIONS,
  MPESA_PAY_NUMBER,
  normalizeEmail,
  PlatformConfig,
  StaffPermissions,
  SubscriptionDoc,
  SUPER_ADMIN_BOOT_EMAIL,
  UserProfile,
} from '../types';
import {
  claimPendingInviteIfAny,
  createBusinessOnboarding,
  ensureSuperAdminRecord,
  recordBusinessActivity,
  recordClientErrorLog,
  upsertUserProfile,
} from '../services/firestoreService';
import { resolvePermissions } from '../utils/permissions';
import { normalizeKenyanPhone } from '../utils/validation';
import { buildRetryMessage } from '../utils/safeSave';
import {
  CachedSubscriptionSnapshot,
  clampTimerDelayMs,
  detectClockRollback,
  EffectiveSubStatus,
  evaluateSubscriptionState,
  parseTimestampMs,
} from '../utils/subscription';
import {
  clearOnboardingDraft,
  ONBOARDING_DRAFT_KEY,
  readOnboardingDraft,
  saveOnboardingDraft,
} from '../utils/onboardingDraft';

export { ONBOARDING_DRAFT_KEY };

const SUB_CACHE_KEY = 'jeff_sales360_sub_cache';
const GRACE_HOURS_CACHE_KEY = 'jeff_sales360_grace_hours';
const SUPPORT_PHONE_CACHE_KEY = 'jeff_sales360_support_phone';
const SUB_HWM_PREFIX = 'jeff_sales360_sub_hwm_';
const THEME_KEY = 'jeff_sales360_theme';
const DEFAULT_GRACE_HOURS = 48;

interface AuthContextValue {
  user: User | null;
  emailVerified: boolean;
  authReady: boolean;
  userProfile: UserProfile | null;
  business: Business | null;
  subscription: SubscriptionDoc | null;
  member: BusinessMember | null;
  branches: Branch[];
  activeBranchId: string;
  setActiveBranchId: (branchId: string) => Promise<void>;
  isSuperAdminEmail: boolean;
  isSuperAdmin: boolean;
  isReadOnlyInspect: boolean;
  membershipConfirmed: boolean;
  membershipChecked: boolean;
  subscriptionReady: boolean;
  isLocked: boolean;
  lockType: 'none' | 'manual' | 'expired';
  effectiveStatus: EffectiveSubStatus;
  isOfflineGrace: boolean;
  graceHoursRemaining: number;
  offlineGraceHours: number;
  supportPhone: string;
  clockSkewMinutes: number;
  lockReason: string;
  daysLeft: number;
  isTrial: boolean;
  permissions: StaffPermissions;
  darkMode: boolean;
  toggleDarkMode: () => void;
  loginWithEmail: (email: string, password: string) => Promise<void>;
  registerBusinessOwner: (params: {
    fullName: string;
    businessName: string;
    businessType: BusinessType;
    phone: string;
    email: string;
    password: string;
  }) => Promise<void>;
  registerInvitedStaff: (params: {
    fullName: string;
    phone: string;
    email: string;
    password: string;
  }) => Promise<void>;
  sendResetEmail: (email: string) => Promise<void>;
  resendVerification: () => Promise<void>;
  refreshVerification: () => Promise<boolean>;
  logout: () => Promise<void>;
  reloadContext: () => Promise<void>;
  adminViewBusinessId: string | null;
  setAdminViewBusinessId: (bizId: string | null) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const useAuth = () => {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
};

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [emailVerified, setEmailVerified] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [business, setBusiness] = useState<Business | null>(null);
  const [subscription, setSubscription] = useState<SubscriptionDoc | null>(null);
  const [hasSubLoaded, setHasSubLoaded] = useState(false);
  const [member, setMember] = useState<BusinessMember | null>(null);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [activeBranchId, setActiveBranchState] = useState<string>('');
  const [membershipConfirmed, setMembershipConfirmed] = useState(false);
  const [membershipChecked, setMembershipChecked] = useState(false);
  const [isSuperAdminDoc, setIsSuperAdminDoc] = useState(false);
  const [adminViewBusinessId, setAdminViewBusinessId] = useState<string | null>(null);
  const [serverOffsetMs, setServerOffsetMs] = useState(() => getServerOffsetMs());
  const [nowTick, setNowTick] = useState(() => getServerAdjustedNowMs());
  const [isOnlineState, setIsOnlineState] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [offlineGraceHours, setOfflineGraceHours] = useState<number>(() => {
    if (typeof window === 'undefined') return DEFAULT_GRACE_HOURS;
    const saved = Number(localStorage.getItem(GRACE_HOURS_CACHE_KEY));
    return Number.isFinite(saved) && saved >= 0 ? saved : DEFAULT_GRACE_HOURS;
  });
  const [supportPhone, setSupportPhone] = useState<string>(() => {
    if (typeof window === 'undefined') return MPESA_PAY_NUMBER;
    return localStorage.getItem(SUPPORT_PHONE_CACHE_KEY) || MPESA_PAY_NUMBER;
  });
  const [clockSkewMinutes, setClockSkewMinutes] = useState(0);
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem(THEME_KEY) === 'dark';
  });

  // Prevents onAuthStateChanged from racing with atomic sign-up batch
  const signupPromiseRef = useRef<Promise<void> | null>(null);
  const lastLoginLoggedBizRef = useRef<string>('');

  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
      localStorage.setItem(THEME_KEY, 'dark');
    } else {
      root.classList.remove('dark');
      localStorage.setItem(THEME_KEY, 'light');
    }
  }, [darkMode]);

  useEffect(() => {
    const timer = setInterval(() => setNowTick(getServerAdjustedNowMs()), 30000);
    return () => clearInterval(timer);
  }, []);

  const refreshClockSkew = useCallback(async () => {
    const offset = await fetchServerTimeOffsetMs(true);
    setServerOffsetMs(offset);
    const diffMinutes = Math.abs(offset) / 60000;
    setClockSkewMinutes(Number.isFinite(diffMinutes) ? Math.round(diffMinutes * 10) / 10 : 0);
    setNowTick(Date.now() + offset);
  }, []);

  useEffect(() => {
    void refreshClockSkew();
    const onOnline = () => {
      setIsOnlineState(true);
      setNowTick(getServerAdjustedNowMs());
      void refreshClockSkew();
    };
    const onOffline = () => {
      setIsOnlineState(false);
      setNowTick(getServerAdjustedNowMs());
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [refreshClockSkew]);

  const toggleDarkMode = () => setDarkMode((prev) => !prev);

  const loadUserAndAdminState = async (firebaseUser: User, fallbackPhone = '') => {
    const isBootEmail = firebaseUser.email?.toLowerCase() === SUPER_ADMIN_BOOT_EMAIL;

    if (firebaseUser.emailVerified) {
      try {
        const adminSnap = await getDoc(doc(db, 'admins', firebaseUser.uid));
        if (adminSnap.exists()) {
          setIsSuperAdminDoc(true);
        } else if (isBootEmail) {
          await ensureSuperAdminRecord(
            firebaseUser.uid,
            firebaseUser.email || SUPER_ADMIN_BOOT_EMAIL,
            firebaseUser.displayName || 'Super Admin'
          );
          setIsSuperAdminDoc(true);
        } else {
          setIsSuperAdminDoc(false);
        }
      } catch {
        setIsSuperAdminDoc(isBootEmail);
      }
    } else {
      setIsSuperAdminDoc(false);
    }

    // Super admin is not a customer business
    if (isBootEmail) {
      return;
    }

    // Check if there is a pending staff invite for this email
    if (firebaseUser.email && (typeof navigator === 'undefined' || navigator.onLine)) {
      await claimPendingInviteIfAny(
        firebaseUser.uid,
        firebaseUser.email,
        firebaseUser.displayName || 'Staff Member',
        fallbackPhone
      );
    }

    try {
      const uRef = doc(db, 'users', firebaseUser.uid);
      const uSnap = await getDoc(uRef);
      if (!uSnap.exists()) {
        await upsertUserProfile({
          uid: firebaseUser.uid,
          email: firebaseUser.email || '',
          name: firebaseUser.displayName || 'User',
          phone: fallbackPhone,
        });
      }
    } catch (err) {
      reportFirestoreListenerError(err, OperationType.GET, `users/${firebaseUser.uid}`, {
        uid: firebaseUser.uid,
        route: 'load-user-profile',
      });
    }
  };

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      if (signupPromiseRef.current) {
        try {
          await signupPromiseRef.current;
        } catch {
          // rollback handled by signup caller
        }
      }

      const activeUser = auth.currentUser || firebaseUser;
      setUser(activeUser);
      setEmailVerified(Boolean(activeUser?.emailVerified));

      try {
        if (activeUser) {
          await loadUserAndAdminState(activeUser);
        } else {
          setUserProfile(null);
          setBusiness(null);
          setSubscription(null);
          setMember(null);
          setBranches([]);
          setMembershipConfirmed(false);
          setMembershipChecked(true);
          setIsSuperAdminDoc(false);
          setAdminViewBusinessId(null);
          lastLoginLoggedBizRef.current = '';
        }
      } catch {
        // Ensure authReady still unlocks UI (BusinessOnboardingWizard or offline retry)
      } finally {
        setAuthReady(true);
      }
    });
    return unsub;
  }, []);

  const isSuperAdminEmail = useMemo(() => {
    if (!user) return false;
    return isSuperAdminDoc || user.email?.toLowerCase() === SUPER_ADMIN_BOOT_EMAIL;
  }, [user, isSuperAdminDoc]);

  const isSuperAdmin = useMemo(() => {
    if (!user || !emailVerified) return false;
    return isSuperAdminDoc || user.email?.toLowerCase() === SUPER_ADMIN_BOOT_EMAIL;
  }, [user, emailVerified, isSuperAdminDoc]);

  // Fetch global platform/config once when signed in (offline grace period & support phone)
  useEffect(() => {
    if (!authReady || !user) return;
    getDoc(doc(db, 'platform', 'config'))
      .then((snap) => {
        if (snap.exists()) {
          const cfg = snap.data() as PlatformConfig;
          const hrs = Number(cfg.offlineGraceHours);
          if (Number.isFinite(hrs) && hrs >= 0) {
            setOfflineGraceHours(hrs);
            localStorage.setItem(GRACE_HOURS_CACHE_KEY, String(hrs));
          }
          if (cfg.supportPhone && cfg.supportPhone.trim()) {
            const cleanPhone = cfg.supportPhone.trim();
            setSupportPhone(cleanPhone);
            localStorage.setItem(SUPPORT_PHONE_CACHE_KEY, cleanPhone);
          }
        }
      })
      .catch(() => {
        // Keep cached or default grace/support phone when offline
      });
  }, [authReady, user, isOnlineState]);

  // Subscribe to user profile (for non-super-admin customer/staff users)
  useEffect(() => {
    if (!authReady || !user) return;
    if (isSuperAdminEmail || adminViewBusinessId) return;

    const path = `users/${user.uid}`;
    const unsub = onSnapshot(
      doc(db, 'users', user.uid),
      (snap) => {
        if (snap.exists()) {
          // Ignore unconfirmed local optimistic batch writes while signup is in flight
          if (snap.metadata.hasPendingWrites && signupPromiseRef.current) {
            return;
          }
          const data = snap.data() as UserProfile;
          setUserProfile(data);
          if (data.activeBranchId) {
            setActiveBranchState(data.activeBranchId);
          }
        }
      },
      (err) => {
        reportFirestoreListenerError(err, OperationType.GET, path, {
          uid: user.uid,
          route: 'user-profile-listener',
        });
      }
    );
    return unsub;
  }, [authReady, user, isSuperAdminEmail, adminViewBusinessId]);

  const effectiveBusinessId = adminViewBusinessId || userProfile?.businessId || '';

  // Confirm membership first (single direct get on user's own member doc) BEFORE attaching any workspace listeners
  useEffect(() => {
    if (!authReady || !user || !effectiveBusinessId) {
      setMembershipConfirmed(false);
      setMembershipChecked(true);
      setBusiness(null);
      setSubscription(null);
      setHasSubLoaded(false);
      setMember(null);
      setBranches([]);
      return;
    }

    let cancelled = false;
    const unsubs: Array<() => void> = [];
    setMembershipConfirmed(false);
    setMembershipChecked(false);
    setHasSubLoaded(false);

    const readConfirmedDoc = async (ref: ReturnType<typeof doc>) => {
      const online = typeof navigator === 'undefined' || navigator.onLine;
      if (online) {
        try {
          return await getDocFromServer(ref);
        } catch {
          return await getDoc(ref);
        }
      }
      return await getDoc(ref);
    };

    const persistSubCache = (sub: SubscriptionDoc) => {
      const expiresAtMs =
        sub.status === 'trial'
          ? parseTimestampMs(sub.trialEndsAt) ?? 0
          : parseTimestampMs(sub.currentPeriodEnd) ?? 0;
      const cachePayload: CachedSubscriptionSnapshot = {
        businessId: effectiveBusinessId,
        status: sub.status,
        expiresAtMs,
        manualLocked: Boolean(sub.manualLocked),
        lockedByAdmin: Boolean(sub.lockedByAdmin),
        lockReason: sub.lockReason || '',
        lastVerifiedAtMs: Date.now() + serverOffsetMs,
        offlineGraceHours,
      };
      try {
        localStorage.setItem(SUB_CACHE_KEY, JSON.stringify(cachePayload));
      } catch {
        // ignore storage quota errors
      }
    };

    const verifyAndSubscribe = async () => {
      try {
        if (!adminViewBusinessId) {
          const memberSnap = await readConfirmedDoc(
            doc(db, 'businesses', effectiveBusinessId, 'members', user.uid)
          );
          if (cancelled) return;

          if (!memberSnap.exists()) {
            setMember(null);
            setBusiness(null);
            setSubscription(null);
            setBranches([]);
            setMembershipConfirmed(false);
            setMembershipChecked(true);
            // Unlink stale local/server reference in state so onboarding wizard opens without attaching listeners
            setUserProfile((prev) =>
              prev && prev.businessId === effectiveBusinessId
                ? { ...prev, businessId: '', activeBranchId: '' }
                : prev
            );
            return;
          }

          const memberData = memberSnap.data() as BusinessMember;
          setMember(memberData);
          if (memberData.active === false) {
            const bizSnap = await readConfirmedDoc(doc(db, 'businesses', effectiveBusinessId)).catch(
              () => null
            );
            if (cancelled) return;
            setBusiness(bizSnap?.exists() ? (bizSnap.data() as Business) : null);
            setMembershipConfirmed(false);
            setMembershipChecked(true);
            return;
          }

          const bizSnap = await readConfirmedDoc(doc(db, 'businesses', effectiveBusinessId));
          if (cancelled) return;
          if (!bizSnap.exists()) {
            setBusiness(null);
            setSubscription(null);
            setBranches([]);
            setMembershipConfirmed(false);
            setMembershipChecked(true);
            return;
          }
          setBusiness(bizSnap.data() as Business);
        } else {
          const bizSnap = await readConfirmedDoc(doc(db, 'businesses', effectiveBusinessId));
          if (cancelled) return;
          if (!bizSnap.exists()) {
            setBusiness(null);
            setMember(null);
            setSubscription(null);
            setBranches([]);
            setMembershipConfirmed(false);
            setMembershipChecked(true);
            return;
          }
          setBusiness(bizSnap.data() as Business);
          setMember({
            uid: user.uid,
            businessId: effectiveBusinessId,
            name: 'Super Admin (Inspect)',
            email: user.email || '',
            phone: '',
            role: 'owner',
            active: true,
            branchId: '',
            permissions: DEFAULT_OWNER_PERMISSIONS,
            createdAt: null,
            updatedAt: null,
          });
        }

        if (cancelled) return;
        setMembershipConfirmed(true);
        setMembershipChecked(true);

        // Attach business listeners ONLY AFTER membership is confirmed
        unsubs.push(
          onSnapshot(
            doc(db, 'businesses', effectiveBusinessId),
            (snap) => {
              setBusiness(snap.exists() ? (snap.data() as Business) : null);
            },
            (err) =>
              reportFirestoreListenerError(
                err,
                OperationType.GET,
                `businesses/${effectiveBusinessId}`,
                { uid: user.uid, businessId: effectiveBusinessId, route: 'auth-business-listener' }
              )
          )
        );

        unsubs.push(
          onSnapshot(
            doc(db, 'businesses', effectiveBusinessId, 'subscription', 'current'),
            (snap) => {
              setHasSubLoaded(true);
              if (snap.exists()) {
                const sub = snap.data() as SubscriptionDoc;
                setSubscription(sub);
                persistSubCache(sub);
              } else {
                setSubscription(null);
              }
            },
            (err) => {
              setHasSubLoaded(true);
              reportFirestoreListenerError(
                err,
                OperationType.GET,
                `businesses/${effectiveBusinessId}/subscription/current`,
                { uid: user.uid, businessId: effectiveBusinessId, route: 'auth-sub-listener' }
              );
            }
          )
        );

        if (!adminViewBusinessId) {
          unsubs.push(
            onSnapshot(
              doc(db, 'businesses', effectiveBusinessId, 'members', user.uid),
              (snap) => {
                setMember(snap.exists() ? (snap.data() as BusinessMember) : null);
              },
              (err) =>
                reportFirestoreListenerError(
                  err,
                  OperationType.GET,
                  `businesses/${effectiveBusinessId}/members/${user.uid}`,
                  { uid: user.uid, businessId: effectiveBusinessId, route: 'auth-member-listener' }
                )
            )
          );
        }

        unsubs.push(
          onSnapshot(
            query(collection(db, 'businesses', effectiveBusinessId, 'branches'), limit(50)),
            (snap) => {
              const list = snap.docs.map((d) => d.data() as Branch).filter((b) => b.active);
              setBranches(list);
              if (list.length > 0) {
                setActiveBranchState((prev) => {
                  if (prev && list.some((b) => b.id === prev)) return prev;
                  const main = list.find((b) => b.isMain) || list[0];
                  return main.id;
                });
              }
            },
            (err) =>
              reportFirestoreListenerError(
                err,
                OperationType.LIST,
                `businesses/${effectiveBusinessId}/branches`,
                { uid: user.uid, businessId: effectiveBusinessId, route: 'auth-branches-listener' }
              )
          )
        );
      } catch (err) {
        if (cancelled) return;
        setMembershipConfirmed(false);
        setMembershipChecked(true);
        reportFirestoreListenerError(
          err,
          OperationType.GET,
          `businesses/${effectiveBusinessId}/members/${user.uid}`,
          { uid: user.uid, businessId: effectiveBusinessId, route: 'membership-confirm' }
        );
      }
    };

    void verifyAndSubscribe();

    return () => {
      cancelled = true;
      for (const u of unsubs) u();
    };
  }, [authReady, user, effectiveBusinessId, adminViewBusinessId, offlineGraceHours, serverOffsetMs]);

  // Immediately re-check subscription with Firestore server when coming back online
  useEffect(() => {
    if (!membershipConfirmed || !isOnlineState || !effectiveBusinessId || !user || adminViewBusinessId) return;
    getDocFromServer(doc(db, 'businesses', effectiveBusinessId, 'subscription', 'current'))
      .then((snap) => {
        setHasSubLoaded(true);
        if (snap.exists()) {
          const sub = snap.data() as SubscriptionDoc;
          setSubscription(sub);
          const expiresAtMs =
            sub.status === 'trial'
              ? parseTimestampMs(sub.trialEndsAt) ?? 0
              : parseTimestampMs(sub.currentPeriodEnd) ?? 0;
          const cachePayload: CachedSubscriptionSnapshot = {
            businessId: effectiveBusinessId,
            status: sub.status,
            expiresAtMs,
            manualLocked: Boolean(sub.manualLocked),
            lockedByAdmin: Boolean(sub.lockedByAdmin),
            lockReason: sub.lockReason || '',
            lastVerifiedAtMs: getServerAdjustedNowMs(),
            offlineGraceHours,
          };
          localStorage.setItem(SUB_CACHE_KEY, JSON.stringify(cachePayload));
        }
      })
      .catch(() => {
        // Ignore transient reconnect race
      });
  }, [membershipConfirmed, isOnlineState, effectiveBusinessId, user, adminViewBusinessId, offlineGraceHours]);

  // Record lastLoginAt in businessActivity and business metadata when online & active
  useEffect(() => {
    if (!membershipConfirmed || !isOnlineState || !user || !effectiveBusinessId || !member || adminViewBusinessId) return;
    if (lastLoginLoggedBizRef.current === `${effectiveBusinessId}_${user.uid}`) return;
    lastLoginLoggedBizRef.current = `${effectiveBusinessId}_${user.uid}`;
    void recordBusinessActivity(effectiveBusinessId, 'lastLoginAt');
    updateDoc(doc(db, 'businesses', effectiveBusinessId), {
      lastLoginAt: new Date().toISOString(),
      updatedAt: serverTimestamp(),
    }).catch(() => {
      // Ignore if subscription is locked or offline
    });
  }, [membershipConfirmed, isOnlineState, user, effectiveBusinessId, member, adminViewBusinessId]);

  const isReadOnlyInspect = Boolean(adminViewBusinessId && isSuperAdmin);
  const subscriptionReady = Boolean(hasSubLoaded || isReadOnlyInspect || !isOnlineState);

  // Guard against device clock being rolled backwards + compute unified subscription lock state
  const subEval = useMemo(() => {
    if (!effectiveBusinessId) {
      return {
        isLocked: false,
        lockType: 'none' as const,
        isOfflineGrace: false,
        graceHoursRemaining: 0,
        lockReason: '',
        effectiveStatus: 'trial' as EffectiveSubStatus,
        daysLeft: 7,
        isTrial: true,
        expiryMs: 0,
      };
    }

    let cachedSnap: CachedSubscriptionSnapshot | null = null;
    try {
      const raw = localStorage.getItem(SUB_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as CachedSubscriptionSnapshot;
        if (parsed.businessId === effectiveBusinessId) {
          cachedSnap = parsed;
        }
      }
    } catch {
      // ignore storage error
    }

    const hwmKey = `${SUB_HWM_PREFIX}${effectiveBusinessId}`;
    let highWaterMs = 0;
    try {
      highWaterMs = Number(localStorage.getItem(hwmKey) || 0);
    } catch {
      highWaterMs = 0;
    }

    const { rolledBack, effectiveNowMs } = detectClockRollback({
      wallNowMs: nowTick,
      highWaterMs,
    });

    if (!rolledBack || (isOnlineState && serverOffsetMs !== 0)) {
      const nextHwm = isOnlineState ? nowTick : Math.max(highWaterMs, effectiveNowMs);
      try {
        localStorage.setItem(hwmKey, String(nextHwm));
      } catch {
        // ignore storage quota errors
      }
    }

    return evaluateSubscriptionState({
      subscription,
      nowMs: effectiveNowMs,
      isOnline: isOnlineState,
      offlineGraceHours,
      hasLoaded: hasSubLoaded,
      cachedState: cachedSnap,
      bypassLock: isReadOnlyInspect,
    });
  }, [
    effectiveBusinessId,
    subscription,
    nowTick,
    isOnlineState,
    offlineGraceHours,
    hasSubLoaded,
    isReadOnlyInspect,
    serverOffsetMs,
  ]);

  // C4: Schedule an exact-expiry timer so the app locks the moment trialEndsAt / currentPeriodEnd passes without refresh
  useEffect(() => {
    if (!effectiveBusinessId || isReadOnlyInspect || subEval.isLocked || subEval.expiryMs <= 0) {
      return;
    }
    const delayMs = clampTimerDelayMs(subEval.expiryMs, getServerAdjustedNowMs());
    const timer = setTimeout(() => {
      setNowTick(getServerAdjustedNowMs());
      if (typeof navigator !== 'undefined' && navigator.onLine) {
        void refreshClockSkew();
      }
    }, delayMs);
    return () => clearTimeout(timer);
  }, [effectiveBusinessId, isReadOnlyInspect, subEval.isLocked, subEval.expiryMs, refreshClockSkew]);

  const {
    isLocked,
    lockType,
    isOfflineGrace,
    graceHoursRemaining,
    lockReason,
    effectiveStatus,
    daysLeft,
    isTrial,
  } = subEval;

  const permissions: StaffPermissions = useMemo(
    () => resolvePermissions(member, adminViewBusinessId),
    [member, adminViewBusinessId]
  );

  const setActiveBranchId = async (branchId: string) => {
    setActiveBranchState(branchId);
    if (user && userProfile && !adminViewBusinessId) {
      try {
        await updateDoc(doc(db, 'users', user.uid), {
          activeBranchId: branchId,
          updatedAt: serverTimestamp(),
        });
      } catch {
        // ignore offline branch switch update error
      }
    }
  };

  const loginWithEmail = async (email: string, password: string) => {
    await signInWithEmailAndPassword(auth, email.trim(), password);
  };

  const registerBusinessOwner = async (params: {
    fullName: string;
    businessName: string;
    businessType: BusinessType;
    phone: string;
    email: string;
    password: string;
  }) => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      throw new Error('New business sign-up requires an active internet connection.');
    }
    const cleanedPhone = params.phone.replace(/[\s\-()]/g, '').trim().slice(0, 40);
    const normalizedPhone = normalizeKenyanPhone(params.phone) || cleanedPhone;
    if (!normalizedPhone || normalizedPhone.length < 6) {
      throw new Error('Enter a valid phone number');
    }

    const runSignup = async () => {
      const cleanEmail = params.email.trim();
      const cleanNormalizedEmail = normalizeEmail(cleanEmail);
      const cleanName = params.fullName.trim();
      const cleanBizName = params.businessName.trim();

      let cred;
      try {
        cred = await createUserWithEmailAndPassword(auth, cleanEmail, params.password);
      } catch (authErr) {
        const authCode =
          typeof authErr === 'object' && authErr !== null && 'code' in authErr
            ? String((authErr as { code?: unknown }).code || '')
            : '';
        if (authCode !== 'auth/email-already-in-use') {
          throw authErr;
        }
        // If an earlier signup created their Auth account but onboarding didn't finish,
        // verify their password via sign-in and finish workspace creation directly.
        try {
          cred = await signInWithEmailAndPassword(auth, cleanEmail, params.password);
          const existingSnap = await getDocFromServer(doc(db, 'users', cred.user.uid));
          const existingBizId = existingSnap.exists() ? String(existingSnap.data()?.businessId || '') : '';
          if (existingBizId) {
            const memberCheck = await getDocFromServer(
              doc(db, 'businesses', existingBizId, 'members', cred.user.uid)
            ).catch(() => null);
            if (memberCheck?.exists()) {
              const prof = existingSnap.data() as UserProfile;
              setUserProfile(prof);
              if (prof.activeBranchId) setActiveBranchState(prof.activeBranchId);
              clearOnboardingDraft(cred.user.uid);
              return;
            }
          }
        } catch {
          throw authErr;
        }
      }

      saveOnboardingDraft({
        uid: cred.user.uid,
        email: cleanNormalizedEmail,
        fullName: cleanName,
        businessName: cleanBizName,
        businessType: params.businessType,
        phone: normalizedPhone,
        location: 'Kenya',
        branchName: 'Main',
        recoveryReason: '',
      });

      try {
        if (cred.user.displayName !== cleanName) {
          await updateProfile(cred.user, { displayName: cleanName });
        }
        await cred.user.getIdToken(true);

        const onboardingPayload = {
          ownerUid: cred.user.uid,
          ownerName: cleanName,
          ownerEmail: cleanEmail,
          ownerPhone: normalizedPhone,
          businessName: cleanBizName,
          businessType: params.businessType,
          location: 'Kenya',
          kraPin: '',
          logoUrl: '',
          branchName: 'Main',
        };

        let result: { businessId: string; branchId: string } | null = null;
        let onboardingErr: unknown;
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            result = await createBusinessOnboarding(onboardingPayload);
            break;
          } catch (err) {
            onboardingErr = err;
            const parsed = parseFirestoreErrorInfo(err);
            const code = parsed?.code || extractFirestoreErrorCode(err);
            const transient =
              code === 'permission-denied' ||
              code === 'unavailable' ||
              code === 'aborted' ||
              String(err).toLowerCase().includes('deadline');
            if (transient && attempt === 0) {
              await new Promise((r) => setTimeout(r, 500));
              await cred.user.getIdToken(true);
              continue;
            }
            throw err;
          }
        }

        if (!result) {
          throw onboardingErr || new Error('Could not launch business workspace');
        }

        // Eagerly hydrate userProfile from server so AppRouter confirms membership & enters Dashboard cleanly
        try {
          const createdUserSnap = await getDocFromServer(doc(db, 'users', cred.user.uid));
          if (createdUserSnap.exists()) {
            const createdProfile = createdUserSnap.data() as UserProfile;
            setUserProfile(createdProfile);
            if (createdProfile.activeBranchId) {
              setActiveBranchState(createdProfile.activeBranchId);
            }
          }
        } catch {
          // onSnapshot listener will populate userProfile
        }

        clearOnboardingDraft(cred.user.uid, undefined, cleanNormalizedEmail);
      } catch (err) {
        const parsed = parseFirestoreErrorInfo(err);
        const rawMsg = parsed?.error || (err instanceof Error ? err.message : String(err || ''));
        const errCode = parsed?.code || extractFirestoreErrorCode(err);
        const safeUid = cred.user.uid.replace(/[^a-zA-Z0-9_-]/g, '');
        const candidateBizId = `biz_${safeUid.slice(0, 28)}`;
        const refCode = (parsed?.refCode || generateShortErrorCode()).toUpperCase();

        void recordClientErrorLog({
          uid: cred.user.uid,
          role: 'owner',
          businessId: candidateBizId,
          businessName: cleanBizName,
          route: 'owner-signup-onboarding',
          message: rawMsg,
          errorCode: errCode,
          operationType: OperationType.CREATE,
          path: parsed?.path || `businesses/${candidateBizId}`,
          shortRefCode: refCode,
        });

        const isDuplicatePhone = rawMsg.toLowerCase().includes('already registered');
        const recoveryError = isDuplicatePhone
          ? {
              kind: 'validation' as const,
              message: 'This phone number is already registered. Enter a different phone number and tap Launch Business.',
            }
          : errCode === 'unavailable' || rawMsg.toLowerCase().includes('offline')
          ? {
              kind: 'offline' as const,
              message: 'Connection issue or offline. Your information is still here — tap Launch Business to retry.',
            }
          : {
              kind: 'system' as const,
              refCode,
              message: buildRetryMessage(refCode),
            };

        saveOnboardingDraft({
          uid: cred.user.uid,
          email: cleanNormalizedEmail,
          fullName: cleanName,
          businessName: cleanBizName,
          businessType: params.businessType,
          phone: normalizedPhone,
          location: 'Kenya',
          branchName: 'Main',
          recoveryReason: isDuplicatePhone
            ? 'This phone number is already registered. Enter a different phone number below to launch your business.'
            : 'Your login was created! Tap Launch Business below to finish setting up your workspace.',
          recoveryError,
        });
        // Check if draft failed before saving: keep readOnboardingDraft reachable cleanly
        void readOnboardingDraft;
        // Keep the user signed in and ensure userProfile exists so AppRouter opens BusinessOnboardingWizard
        try {
          await upsertUserProfile({
            uid: cred.user.uid,
            email: normalizeEmail(cleanEmail),
            name: cleanName,
            phone: normalizedPhone,
          });
        } catch {
          // loadUserAndAdminState will also retry
        }
        return;
      }
    };

    const p = runSignup();
    signupPromiseRef.current = p;
    try {
      await p;
    } finally {
      signupPromiseRef.current = null;
    }
  };

  const registerInvitedStaff = async (params: {
    fullName: string;
    phone: string;
    email: string;
    password: string;
  }) => {
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      throw new Error('Staff account activation requires an active internet connection.');
    }
    const normalizedPhone = normalizeKenyanPhone(params.phone) || params.phone.trim();
    const runStaffSignup = async () => {
      const cred = await createUserWithEmailAndPassword(auth, params.email.trim(), params.password);
      await updateProfile(cred.user, { displayName: params.fullName.trim() });
      await loadUserAndAdminState(cred.user, normalizedPhone);
    };

    const p = runStaffSignup();
    signupPromiseRef.current = p;
    try {
      await p;
    } finally {
      signupPromiseRef.current = null;
    }
  };

  const sendResetEmail = async (email: string) => {
    await sendPasswordResetEmail(auth, email.trim());
  };

  const resendVerification = async () => {
    if (auth.currentUser) {
      await sendEmailVerification(auth.currentUser);
    }
  };

  const refreshVerification = async (): Promise<boolean> => {
    if (!auth.currentUser) return false;
    await auth.currentUser.reload();
    await auth.currentUser.getIdToken(true);
    const updatedUser = auth.currentUser;
    setUser(updatedUser);
    setEmailVerified(Boolean(updatedUser.emailVerified));
    if (updatedUser.emailVerified) {
      await loadUserAndAdminState(updatedUser);
      return true;
    }
    return false;
  };

  const logout = async () => {
    setAdminViewBusinessId(null);
    setEmailVerified(false);
    await firebaseSignOut(auth);
  };

  const reloadContext = async () => {
    if (auth.currentUser) {
      await loadUserAndAdminState(auth.currentUser);
      try {
        const snap = await getDocFromServer(doc(db, 'users', auth.currentUser.uid)).catch(() =>
          getDoc(doc(db, 'users', auth.currentUser!.uid))
        );
        if (snap.exists()) {
          const data = snap.data() as UserProfile;
          setUserProfile(data);
          if (data.activeBranchId) {
            setActiveBranchState(data.activeBranchId);
          }
        }
      } catch {
        // onSnapshot will still sync
      }
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        emailVerified,
        authReady,
        userProfile,
        business,
        subscription,
        member,
        branches,
        activeBranchId,
        setActiveBranchId,
        isSuperAdminEmail,
        isSuperAdmin,
        isReadOnlyInspect,
        membershipConfirmed,
        membershipChecked,
        subscriptionReady,
        isLocked,
        lockType,
        effectiveStatus,
        isOfflineGrace,
        graceHoursRemaining,
        offlineGraceHours,
        supportPhone,
        clockSkewMinutes,
        lockReason,
        daysLeft,
        isTrial,
        permissions,
        darkMode,
        toggleDarkMode,
        loginWithEmail,
        registerBusinessOwner,
        registerInvitedStaff,
        sendResetEmail,
        resendVerification,
        refreshVerification,
        logout,
        reloadContext,
        adminViewBusinessId,
        setAdminViewBusinessId,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};
