import React, { createContext, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  User,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  deleteUser,
  sendPasswordResetEmail,
  sendEmailVerification,
  signOut as firebaseSignOut,
  updateProfile,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  limit,
  updateDoc,
  serverTimestamp,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  Branch,
  Business,
  BusinessMember,
  BusinessType,
  DEFAULT_OWNER_PERMISSIONS,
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
import { normalizeKenyanPhone } from '../utils/validation';

interface CachedSubState {
  businessId: string;
  status: string;
  expiresAtMs: number;
  manualLocked: boolean;
}

const SUB_CACHE_KEY = 'jeff_sales360_sub_cache';
const THEME_KEY = 'jeff_sales360_theme';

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
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return localStorage.getItem(THEME_KEY) === 'dark';
  });

  // Prevents onAuthStateChanged from racing with atomic sign-up batch
  const signupPromiseRef = useRef<Promise<void> | null>(null);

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
    if (firebaseUser.email) {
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
      }
      setAuthReady(true);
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

    const unsubSub = onSnapshot(
      doc(db, 'businesses', effectiveBusinessId, 'subscription', 'current'),
      (snap) => {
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
          };
          localStorage.setItem(SUB_CACHE_KEY, JSON.stringify(cachePayload));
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
  }, [authReady, user, effectiveBusinessId, adminViewBusinessId]);

  // Calculate immediate subscription lock state (supports offline cached expiry check)
  const { isLocked, lockReason, daysLeft, isTrial } = useMemo(() => {
    if (adminViewBusinessId && isSuperAdmin) {
      return { isLocked: false, lockReason: '', daysLeft: 30, isTrial: false };
    }
    if (!effectiveBusinessId) {
      return { isLocked: false, lockReason: '', daysLeft: 7, isTrial: true };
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
      return { isLocked: false, lockReason: '', daysLeft: 7, isTrial: true };
    }

    if (manualLocked || status === 'locked') {
      return {
        isLocked: true,
        lockReason: 'This business account has been locked by administration.',
        daysLeft: 0,
        isTrial: false,
      };
    }

    if (status === 'expired' || (expiryMs > 0 && nowTick >= expiryMs)) {
      return {
        isLocked: true,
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
      lockReason: '',
      daysLeft: dLeft,
      isTrial: status === 'trial',
    };
  }, [subscription, effectiveBusinessId, nowTick, adminViewBusinessId, isSuperAdmin]);

  const permissions: StaffPermissions = useMemo(() => {
    if (member?.role === 'owner' || adminViewBusinessId) return DEFAULT_OWNER_PERMISSIONS;
    const raw = member?.permissions;
    return {
      makeSales: raw?.makeSales ?? false,
      editPrices: raw?.editPrices ?? false,
      giveDiscounts: raw?.giveDiscounts ?? false,
      voidSales: raw?.voidSales ?? false,
      manageStock: raw?.manageStock ?? false,
      viewReports: raw?.viewReports ?? false,
      manageExpenses: raw?.manageExpenses ?? false,
      manageCustomersSuppliers: raw?.manageCustomersSuppliers ?? false,
      manageCyber: raw?.manageCyber ?? false,
      runSessions: raw?.runSessions ?? raw?.makeSales ?? false,
    };
  }, [member, adminViewBusinessId]);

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
    const normalizedPhone = normalizeKenyanPhone(params.phone);
    if (!normalizedPhone) {
      throw new Error('Enter a valid Kenyan phone number (07XX or 01XX)');
    }

    const runSignup = async () => {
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
      } catch (err) {
        // Roll back newly created Auth user if phoneIndex or onboarding batch fails
        try {
          await deleteUser(cred.user);
        } catch {
          await firebaseSignOut(auth);
        }
        throw err;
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
