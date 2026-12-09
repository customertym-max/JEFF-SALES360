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
import { auth, checkServerClockSkewMinutes, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  Branch,
  Business,
  BusinessMember,
  BusinessType,
  DEFAULT_OWNER_PERMISSIONS,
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
  upsertUserProfile,
} from '../services/firestoreService';
import { resolvePermissions } from '../utils/permissions';
import { normalizeKenyanPhone } from '../utils/validation';

interface CachedSubState {
  businessId: string;
  status: string;
  expiresAtMs: number;
  manualLocked: boolean;
  lastVerifiedAtMs: number;
  offlineGraceHours: number;
}

const SUB_CACHE_KEY = 'jeff_sales360_sub_cache';
const GRACE_HOURS_CACHE_KEY = 'jeff_sales360_grace_hours';
const THEME_KEY = 'jeff_sales360_theme';
export const ONBOARDING_DRAFT_KEY = 'sales360_onboarding_draft';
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
  isLocked: boolean;
  isOfflineGrace: boolean;
  graceHoursRemaining: number;
  offlineGraceHours: number;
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
  const [member, setMember] = useState<BusinessMember | null>(null);
  const [branches, setBranches] = useState<Branch[]>([]);
  const [activeBranchId, setActiveBranchState] = useState<string>('');
  const [isSuperAdminDoc, setIsSuperAdminDoc] = useState(false);
  const [adminViewBusinessId, setAdminViewBusinessId] = useState<string | null>(null);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [isOnlineState, setIsOnlineState] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [offlineGraceHours, setOfflineGraceHours] = useState<number>(() => {
    if (typeof window === 'undefined') return DEFAULT_GRACE_HOURS;
    const saved = Number(localStorage.getItem(GRACE_HOURS_CACHE_KEY));
    return Number.isFinite(saved) && saved >= 0 ? saved : DEFAULT_GRACE_HOURS;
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
    const timer = setInterval(() => setNowTick(Date.now()), 30000);
    return () => clearInterval(timer);
  }, []);

  const refreshClockSkew = useCallback(async () => {
    const skew = await checkServerClockSkewMinutes();
    setClockSkewMinutes(skew);
  }, []);

  useEffect(() => {
    void refreshClockSkew();
    const onOnline = () => {
      setIsOnlineState(true);
      setNowTick(Date.now());
      void refreshClockSkew();
    };
    const onOffline = () => {
      setIsOnlineState(false);
      setNowTick(Date.now());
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
      handleFirestoreError(err, OperationType.GET, `users/${firebaseUser.uid}`);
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

  // Fetch global platform/config once when signed in (for configurable offline grace period)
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
        }
      })
      .catch(() => {
        // Keep cached or default 48h grace when offline
      });
  }, [authReady, user, isOnlineState]);

  // Subscribe to user profile (for non-super-admin customer/staff users)
  useEffect(() => {
    if (!authReady || !user) return;
    if (user.email?.toLowerCase() === SUPER_ADMIN_BOOT_EMAIL && !adminViewBusinessId) return;

    const path = `users/${user.uid}`;
    const unsub = onSnapshot(
      doc(db, 'users', user.uid),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as UserProfile;
          setUserProfile(data);
          if (data.activeBranchId) {
            setActiveBranchState(data.activeBranchId);
          }
        }
      },
      (err) => {
        handleFirestoreError(err, OperationType.GET, path);
      }
    );
    return unsub;
  }, [authReady, user, adminViewBusinessId]);

  const effectiveBusinessId = adminViewBusinessId || userProfile?.businessId || '';

  // Subscribe to business, subscription, member, branches
  useEffect(() => {
    if (!authReady || !user || !effectiveBusinessId) {
      setBusiness(null);
      setSubscription(null);
      setMember(null);
      setBranches([]);
      return;
    }

    const unsubBiz = onSnapshot(
      doc(db, 'businesses', effectiveBusinessId),
      (snap) => {
        setBusiness(snap.exists() ? (snap.data() as Business) : null);
      },
      (err) => handleFirestoreError(err, OperationType.GET, `businesses/${effectiveBusinessId}`)
    );

    const persistSubCache = (sub: SubscriptionDoc) => {
      const expiresAtMs =
        sub.status === 'trial'
          ? sub.trialEndsAt?.toMillis?.() ?? 0
          : sub.currentPeriodEnd?.toMillis?.() ?? 0;
      const cachePayload: CachedSubState = {
        businessId: effectiveBusinessId,
        status: sub.status,
        expiresAtMs,
        manualLocked: sub.manualLocked,
        lastVerifiedAtMs: Date.now(),
        offlineGraceHours,
      };
      localStorage.setItem(SUB_CACHE_KEY, JSON.stringify(cachePayload));
    };

    const unsubSub = onSnapshot(
      doc(db, 'businesses', effectiveBusinessId, 'subscription', 'current'),
      (snap) => {
        if (snap.exists()) {
          const sub = snap.data() as SubscriptionDoc;
          setSubscription(sub);
          persistSubCache(sub);
        } else {
          setSubscription(null);
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, `businesses/${effectiveBusinessId}/subscription/current`)
    );

    let unsubMember = () => {};
    if (!adminViewBusinessId) {
      unsubMember = onSnapshot(
        doc(db, 'businesses', effectiveBusinessId, 'members', user.uid),
        (snap) => {
          setMember(snap.exists() ? (snap.data() as BusinessMember) : null);
        },
        (err) => handleFirestoreError(err, OperationType.GET, `businesses/${effectiveBusinessId}/members/${user.uid}`)
      );
    } else {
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

    const unsubBranches = onSnapshot(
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
      (err) => handleFirestoreError(err, OperationType.LIST, `businesses/${effectiveBusinessId}/branches`)
    );

    return () => {
      unsubBiz();
      unsubSub();
      unsubMember();
      unsubBranches();
    };
  }, [authReady, user, effectiveBusinessId, adminViewBusinessId, offlineGraceHours]);

  // Immediately re-check subscription with Firestore server when coming back online
  useEffect(() => {
    if (!isOnlineState || !effectiveBusinessId || !user || adminViewBusinessId) return;
    getDocFromServer(doc(db, 'businesses', effectiveBusinessId, 'subscription', 'current'))
      .then((snap) => {
        if (snap.exists()) {
          const sub = snap.data() as SubscriptionDoc;
          setSubscription(sub);
          const expiresAtMs =
            sub.status === 'trial'
              ? sub.trialEndsAt?.toMillis?.() ?? 0
              : sub.currentPeriodEnd?.toMillis?.() ?? 0;
          const cachePayload: CachedSubState = {
            businessId: effectiveBusinessId,
            status: sub.status,
            expiresAtMs,
            manualLocked: sub.manualLocked,
            lastVerifiedAtMs: Date.now(),
            offlineGraceHours,
          };
          localStorage.setItem(SUB_CACHE_KEY, JSON.stringify(cachePayload));
        }
      })
      .catch(() => {
        // Ignore transient reconnect race
      });
  }, [isOnlineState, effectiveBusinessId, user, adminViewBusinessId, offlineGraceHours]);

  // Record lastLoginAt on business document when online & active
  useEffect(() => {
    if (!isOnlineState || !user || !effectiveBusinessId || !member || adminViewBusinessId) return;
    if (lastLoginLoggedBizRef.current === `${effectiveBusinessId}_${user.uid}`) return;
    lastLoginLoggedBizRef.current = `${effectiveBusinessId}_${user.uid}`;
    updateDoc(doc(db, 'businesses', effectiveBusinessId), {
      lastLoginAt: new Date().toISOString(),
      updatedAt: serverTimestamp(),
    }).catch(() => {
      // Ignore if subscription is locked or offline
    });
  }, [isOnlineState, user, effectiveBusinessId, member, adminViewBusinessId]);

  // Calculate immediate subscription lock state (supports offline grace period)
  const { isLocked, isOfflineGrace, graceHoursRemaining, lockReason, daysLeft, isTrial } = useMemo(() => {
    if (adminViewBusinessId && isSuperAdmin) {
      return {
        isLocked: false,
        isOfflineGrace: false,
        graceHoursRemaining: 0,
        lockReason: '',
        daysLeft: 30,
        isTrial: false,
      };
    }
    if (!effectiveBusinessId) {
      return {
        isLocked: false,
        isOfflineGrace: false,
        graceHoursRemaining: 0,
        lockReason: '',
        daysLeft: 7,
        isTrial: true,
      };
    }

    let status = subscription?.status;
    let manualLocked = subscription?.manualLocked ?? false;
    let expiryMs = 0;

    if (subscription) {
      expiryMs =
        subscription.status === 'trial'
          ? subscription.trialEndsAt?.toMillis?.() ?? 0
          : subscription.currentPeriodEnd?.toMillis?.() ?? 0;
    } else {
      try {
        const raw = localStorage.getItem(SUB_CACHE_KEY);
        if (raw) {
          const cached = JSON.parse(raw) as CachedSubState;
          if (cached.businessId === effectiveBusinessId) {
            status = cached.status as SubscriptionDoc['status'];
            manualLocked = cached.manualLocked;
            expiryMs = cached.expiresAtMs;
          }
        }
      } catch {
        // ignore cache parse error
      }
    }

    if (!status) {
      return {
        isLocked: false,
        isOfflineGrace: false,
        graceHoursRemaining: 0,
        lockReason: '',
        daysLeft: 7,
        isTrial: true,
      };
    }

    if (manualLocked || status === 'locked') {
      return {
        isLocked: true,
        isOfflineGrace: false,
        graceHoursRemaining: 0,
        lockReason: 'This business account has been locked by administration.',
        daysLeft: 0,
        isTrial: false,
      };
    }

    const expiredByClock = status === 'expired' || (expiryMs > 0 && nowTick >= expiryMs);
    if (expiredByClock) {
      // Allow configurable offline grace period ONLY while offline and within graceHours after expiry
      const graceMs = Math.max(0, offlineGraceHours) * 60 * 60 * 1000;
      const elapsedAfterExpiry = expiryMs > 0 ? Math.max(0, nowTick - expiryMs) : Infinity;
      if (!isOnlineState && status !== 'expired' && graceMs > 0 && elapsedAfterExpiry < graceMs) {
        const remainingHrs = Math.max(1, Math.ceil((graceMs - elapsedAfterExpiry) / (60 * 60 * 1000)));
        return {
          isLocked: false,
          isOfflineGrace: true,
          graceHoursRemaining: remainingHrs,
          lockReason: '',
          daysLeft: 0,
          isTrial: status === 'trial',
        };
      }

      return {
        isLocked: true,
        isOfflineGrace: false,
        graceHoursRemaining: 0,
        lockReason:
          status === 'trial'
            ? 'Your 7-day free trial has ended. Pay KES 1,000 via M-Pesa to unlock immediately.'
            : 'Your monthly subscription has expired. Pay KES 1,000 via M-Pesa to continue.',
        daysLeft: 0,
        isTrial: status === 'trial',
      };
    }

    const msLeft = Math.max(0, expiryMs - nowTick);
    const dLeft = Math.ceil(msLeft / (24 * 60 * 60 * 1000));
    return {
      isLocked: false,
      isOfflineGrace: false,
      graceHoursRemaining: 0,
      lockReason: '',
      daysLeft: dLeft,
      isTrial: status === 'trial',
    };
  }, [subscription, effectiveBusinessId, nowTick, adminViewBusinessId, isSuperAdmin, isOnlineState, offlineGraceHours]);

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
    const normalizedPhone = normalizeKenyanPhone(params.phone);
    if (!normalizedPhone) {
      throw new Error('Enter a valid Kenyan phone number (07XX or 01XX)');
    }

    const runSignup = async () => {
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(
            ONBOARDING_DRAFT_KEY,
            JSON.stringify({
              fullName: params.fullName.trim(),
              businessName: params.businessName.trim(),
              businessType: params.businessType,
              phone: normalizedPhone,
              recoveryReason: '',
            })
          );
        } catch {
          // ignore storage quota errors
        }
      }

      const cred = await createUserWithEmailAndPassword(auth, params.email.trim(), params.password);
      try {
        await updateProfile(cred.user, { displayName: params.fullName.trim() });
        await createBusinessOnboarding({
          ownerUid: cred.user.uid,
          ownerName: params.fullName.trim(),
          ownerEmail: params.email.trim(),
          ownerPhone: normalizedPhone,
          businessName: params.businessName.trim(),
          businessType: params.businessType,
          location: 'Kenya',
          kraPin: '',
          logoUrl: '',
          branchName: 'Main',
        });
        if (typeof window !== 'undefined') {
          localStorage.removeItem(ONBOARDING_DRAFT_KEY);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err || '');
        if (typeof window !== 'undefined') {
          try {
            localStorage.setItem(
              ONBOARDING_DRAFT_KEY,
              JSON.stringify({
                fullName: params.fullName.trim(),
                businessName: params.businessName.trim(),
                businessType: params.businessType,
                phone: normalizedPhone,
                recoveryReason: msg.includes('already registered')
                  ? 'This phone number is already registered. Enter a different phone number below to launch your business.'
                  : 'Your login was created! Tap Launch Business below to finish setting up your workspace.',
              })
            );
          } catch {
            // ignore
          }
        }
        // Keep the user signed in and ensure userProfile exists so AppRouter opens BusinessOnboardingWizard
        try {
          await upsertUserProfile({
            uid: cred.user.uid,
            email: params.email.trim(),
            name: params.fullName.trim(),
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
        isLocked,
        isOfflineGrace,
        graceHoursRemaining,
        offlineGraceHours,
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
