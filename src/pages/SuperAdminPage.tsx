import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Building2,
  Calendar,
  CheckCircle2,
  ClipboardCopy,
  Download,
  Eye,
  FileClock,
  Loader2,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Unlock,
  WifiOff,
  XCircle,
} from 'lucide-react';
import { collection, limit, onSnapshot, orderBy, query, Timestamp } from 'firebase/firestore';
import {
  db,
  fetchServerTimeOffsetMs,
  getServerAdjustedNowMs,
  measureServerPingMs,
  OperationType,
  reportFirestoreListenerError,
} from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { useToast } from '../components/Toast';
import {
  AdminBusinessOverview,
  adminApprovePayment,
  adminLockBusiness,
  adminRejectPayment,
  adminUnlockBusiness,
  adminUpdateSubscription,
  confirmBusinessClosure,
  ensureSuperAdminRecord,
  fetchAdminAuditLogs,
  fetchAllBusinessesForAdmin,
  fetchAllClosureRequests,
  fetchPlatformConfig,
  fetchRecentErrorLogs,
  savePlatformConfig,
} from '../services/firestoreService';
import { exportCSV, exportTableReportPDF } from '../utils/pdfExport';
import {
  buildLockPreviewRow,
  evaluateSubscriptionState,
  parseTimestampMs,
} from '../utils/subscription';
import {
  AdminAuditLog,
  AdminUser,
  APP_VERSION,
  Business,
  ClosureRequest,
  ErrorLogEntry,
  formatKES,
  MONTHLY_PRICE_KES,
  MPESA_PAY_NUMBER,
  SubscriptionDoc,
  SubscriptionPayment,
  SUPER_ADMIN_BOOT_EMAIL,
} from '../types';

type AdminTab = 'payments' | 'businesses' | 'admins' | 'audit' | 'health';
type BizQuickFilter = 'all' | 'active' | 'trial' | 'locked' | 'expiring_7d' | 'inactive_14d' | 'closures';

function formatShortDate(isoOrMs?: string | number | null): string {
  if (!isoOrMs) return 'Never';
  const d = typeof isoOrMs === 'number' ? new Date(isoOrMs) : new Date(isoOrMs);
  if (Number.isNaN(d.getTime()) || d.getTime() <= 0) return 'Never';
  return d.toLocaleDateString('en-KE', { month: 'short', day: 'numeric', year: '2-digit' });
}

function getLatestTimestampMs(...vals: unknown[]): number {
  let max = 0;
  for (const v of vals) {
    const ms = parseTimestampMs(v);
    if (ms && ms > max) max = ms;
  }
  return max;
}

export const SuperAdminPage: React.FC<{
  onBackToApp: () => void;
}> = ({ onBackToApp }) => {
  const { user, isSuperAdmin, logout, setAdminViewBusinessId } = useAuth();
  const { isOnline } = useOnlineStatus();
  const { showToast } = useToast();

  const [tab, setTab] = useState<AdminTab>('payments');
  const [payments, setPayments] = useState<SubscriptionPayment[]>([]);
  const [loadingPayments, setLoadingPayments] = useState(true);
  const [businesses, setBusinesses] = useState<AdminBusinessOverview[]>([]);
  const [admins, setAdmins] = useState<AdminUser[]>([]);
  const [loadingBiz, setLoadingBiz] = useState(false);

  const [bizSearch, setBizSearch] = useState('');
  const [bizStatusFilter, setBizStatusFilter] = useState<BizQuickFilter>('all');
  const [bizTypeFilter, setBizTypeFilter] = useState('all');
  const [actionNotes, setActionNotes] = useState<Record<string, string>>({});
  const [busyKey, setBusyKey] = useState<string>('');

  // Reject & Warning Approval modal states (no window.prompt / window.confirm in iframe)
  const [rejectTarget, setRejectTarget] = useState<SubscriptionPayment | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [approveConfirmTarget, setApproveConfirmTarget] = useState<{
    payment: SubscriptionPayment;
    warnings: string[];
  } | null>(null);

  // Lock / Unlock confirmation modal
  const [lockModalTarget, setLockModalTarget] = useState<{
    business: Business;
    subscription: SubscriptionDoc | null;
    mode: 'lock' | 'unlock';
  } | null>(null);
  const [lockReasonInput, setLockReasonInput] = useState('');

  // Lock Preview modal (Safety Rule 2)
  const [lockPreviewOpen, setLockPreviewOpen] = useState(false);

  // Manual subscription control modal
  const [controlBiz, setControlBiz] = useState<{
    business: Business;
    subscription: SubscriptionDoc | null;
  } | null>(null);
  const [extendDays, setExtendDays] = useState('30');
  const [customExpiryDate, setCustomExpiryDate] = useState('');

  // Seed admin form
  const [seedUid, setSeedUid] = useState('');
  const [seedEmail, setSeedEmail] = useState('');
  const [seedName, setSeedName] = useState('');
  const [seedingAdmin, setSeedingAdmin] = useState(false);

  // Platform config, closures, audit trail & health check
  const [graceHoursInput, setGraceHoursInput] = useState('48');
  const [supportPhoneInput, setSupportPhoneInput] = useState(MPESA_PAY_NUMBER);
  const [savingGrace, setSavingGrace] = useState(false);
  const [closureRequests, setClosureRequests] = useState<ClosureRequest[]>([]);
  const [adminAudits, setAdminAudits] = useState<AdminAuditLog[]>([]);
  const [loadingAudits, setLoadingAudits] = useState(false);
  const [errorLogs, setErrorLogs] = useState<ErrorLogEntry[]>([]);
  const [healthBizFilter, setHealthBizFilter] = useState<string>('');
  const [pingMs, setPingMs] = useState<number | null>(null);
  const [checkingHealth, setCheckingHealth] = useState(false);

  const loadBusinesses = useCallback(async () => {
    if (!isSuperAdmin) return;
    setLoadingBiz(true);
    try {
      await fetchServerTimeOffsetMs(false).catch(() => 0);
      const [list, closures] = await Promise.all([
        fetchAllBusinessesForAdmin(),
        fetchAllClosureRequests().catch(() => [] as ClosureRequest[]),
      ]);
      setBusinesses(list);
      setClosureRequests(closures);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load businesses', 'error');
    } finally {
      setLoadingBiz(false);
    }
  }, [isSuperAdmin, showToast]);

  const loadAdminExtras = useCallback(async () => {
    if (!isSuperAdmin) return;
    setLoadingAudits(true);
    setCheckingHealth(true);
    try {
      const [cfg, audits, errs, ping] = await Promise.all([
        fetchPlatformConfig().catch(() => null),
        fetchAdminAuditLogs(100).catch(() => [] as AdminAuditLog[]),
        fetchRecentErrorLogs(80).catch(() => [] as ErrorLogEntry[]),
        measureServerPingMs().catch(() => null),
      ]);
      if (cfg) {
        setGraceHoursInput(String(cfg.offlineGraceHours ?? 48));
        setSupportPhoneInput(cfg.supportPhone || MPESA_PAY_NUMBER);
      }
      setAdminAudits(audits);
      setErrorLogs(errs);
      setPingMs(ping);
    } finally {
      setLoadingAudits(false);
      setCheckingHealth(false);
    }
  }, [isSuperAdmin]);

  useEffect(() => {
    if (!isSuperAdmin) return;
    setLoadingPayments(true);
    const unsubPay = onSnapshot(
      query(collection(db, 'payments'), orderBy('submittedAt', 'desc'), limit(200)),
      (snap) => {
        setPayments(snap.docs.map((d) => d.data() as SubscriptionPayment));
        setLoadingPayments(false);
      },
      (err) => {
        setLoadingPayments(false);
        reportFirestoreListenerError(err, OperationType.LIST, 'payments', {
          uid: user?.uid,
          role: 'superadmin',
          route: 'super-admin-payments',
        });
      }
    );

    const unsubAdmins = onSnapshot(
      query(collection(db, 'admins'), limit(50)),
      (snap) => {
        setAdmins(snap.docs.map((d) => d.data() as AdminUser));
      },
      (err) =>
        reportFirestoreListenerError(err, OperationType.LIST, 'admins', {
          uid: user?.uid,
          role: 'superadmin',
          route: 'super-admin-admins',
        })
    );

    void loadBusinesses();
    void loadAdminExtras();

    return () => {
      unsubPay();
      unsubAdmins();
    };
  }, [isSuperAdmin, user?.uid, loadBusinesses, loadAdminExtras]);

  // Duplicate M-Pesa transaction code detection
  const mpesaCodeCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const p of payments) {
      const code = (p.mpesaTransactionCode || '').trim().toUpperCase();
      if (!code) continue;
      counts.set(code, (counts.get(code) || 0) + 1);
    }
    return counts;
  }, [payments]);

  const closureMap = useMemo(() => {
    const m = new Map<string, ClosureRequest>();
    for (const req of closureRequests) {
      m.set(req.businessId, req);
    }
    return m;
  }, [closureRequests]);

  const pendingClosures = useMemo(
    () => closureRequests.filter((c) => c.status === 'pending'),
    [closureRequests]
  );

  const serverNowMs = getServerAdjustedNowMs();

  const lockPreviewRows = useMemo(
    () =>
      businesses.map(({ business, subscription }) =>
        buildLockPreviewRow(business, subscription, serverNowMs)
      ),
    [businesses, serverNowMs]
  );

  const metrics = useMemo(() => {
    const now = serverNowMs;
    let active = 0;
    let trial = 0;
    let locked = 0;
    for (const item of businesses) {
      const evalState = evaluateSubscriptionState({
        subscription: item.subscription,
        nowMs: now,
        isOnline: true,
        offlineGraceHours: 48,
        hasLoaded: true,
      });
      if (evalState.isLocked) {
        locked += 1;
      } else if (evalState.isTrial) {
        trial += 1;
      } else {
        active += 1;
      }
    }

    const thisMonth = new Date().toISOString().slice(0, 7);
    const revenueThisMonth = payments
      .filter((p) => p.status === 'approved' && (p.approvedAt || '').slice(0, 7) === thisMonth)
      .reduce((acc, p) => acc + p.amount, 0);

    const pendingCount = payments.filter((p) => p.status === 'pending').length;

    return {
      total: businesses.length,
      active,
      trial,
      locked,
      revenueThisMonth,
      pendingCount,
    };
  }, [businesses, payments, serverNowMs]);

  const filteredBusinesses = useMemo(() => {
    const q = bizSearch.trim().toLowerCase();
    const now = serverNowMs;
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
    const fourteenDaysMs = 14 * 24 * 60 * 60 * 1000;

    return businesses.filter(({ business, subscription, activity, ownerName }) => {
      if (bizTypeFilter !== 'all' && business.type !== bizTypeFilter) return false;

      const evalState = evaluateSubscriptionState({
        subscription,
        nowMs: now,
        isOnline: true,
        offlineGraceHours: 48,
        hasLoaded: true,
      });

      if (bizStatusFilter === 'active' && (evalState.isLocked || evalState.isTrial)) return false;
      if (bizStatusFilter === 'trial' && (evalState.isLocked || !evalState.isTrial)) return false;
      if (bizStatusFilter === 'locked' && !evalState.isLocked) return false;
      if (bizStatusFilter === 'expiring_7d') {
        if (evalState.isLocked || evalState.expiryMs <= now || evalState.expiryMs - now > sevenDaysMs) {
          return false;
        }
      }
      if (bizStatusFilter === 'inactive_14d') {
        const lastLoginMs = getLatestTimestampMs(activity?.lastLoginAt, business.lastLoginAt);
        const lastSaleMs = getLatestTimestampMs(activity?.lastSaleAt, business.lastSaleAt);
        const lastExpenseMs = getLatestTimestampMs(activity?.lastExpenseAt);
        const lastActiveMs = getLatestTimestampMs(activity?.lastActiveAt);
        const createdMs = parseTimestampMs(business.createdAt) ?? 0;
        const latestActivityMs = Math.max(lastLoginMs, lastSaleMs, lastExpenseMs, lastActiveMs, createdMs);
        if (latestActivityMs > 0 && now - latestActivityMs < fourteenDaysMs) {
          return false;
        }
      }
      if (bizStatusFilter === 'closures') {
        if (!closureMap.has(business.id)) return false;
      }

      if (!q) return true;
      return (
        business.name.toLowerCase().includes(q) ||
        ownerName.toLowerCase().includes(q) ||
        business.email.toLowerCase().includes(q) ||
        business.phone.toLowerCase().includes(q) ||
        business.location.toLowerCase().includes(q)
      );
    });
  }, [businesses, bizSearch, bizStatusFilter, bizTypeFilter, closureMap, serverNowMs]);

  if (!isSuperAdmin) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-4">
        <div className="max-w-md w-full rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 text-center space-y-4">
          <ShieldCheck className="w-10 h-10 text-red-600 mx-auto" />
          <h2 className="text-lg font-bold">Super Admin Access Required</h2>
          <p className="text-xs text-slate-500">
            Sign in with the platform owner account ({SUPER_ADMIN_BOOT_EMAIL}) or an authorized super admin account.
          </p>
          <button
            onClick={onBackToApp}
            className="rounded-xl bg-blue-900 text-white px-4 py-2.5 text-xs font-semibold"
          >
            Return to App
          </button>
        </div>
      </div>
    );
  }

  const requireOnline = (): boolean => {
    if (!isOnline) {
      showToast('Super Admin actions require an internet connection.', 'error');
      return false;
    }
    return true;
  };

  const executeApprove = async (p: SubscriptionPayment) => {
    if (!user || busyKey || !requireOnline()) return;
    setBusyKey(`pay_${p.id}`);
    try {
      await adminApprovePayment({
        payment: p,
        adminUid: user.uid,
        adminName: user.email || 'Super Admin',
        notes: actionNotes[p.id] || 'Approved via Admin Console',
      });
      showToast(`Approved ${p.mpesaTransactionCode} for ${p.businessName}`, 'success');
      setApproveConfirmTarget(null);
      void loadBusinesses();
      void loadAdminExtras();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Approval failed', 'error');
    } finally {
      setBusyKey('');
    }
  };

  const handleApprove = async (p: SubscriptionPayment) => {
    if (!user || busyKey || !requireOnline()) return;
    const normalizedCode = (p.mpesaTransactionCode || '').trim().toUpperCase();
    const isDuplicateCode = (mpesaCodeCounts.get(normalizedCode) || 0) > 1;
    const isWrongAmount = Number(p.amount) !== MONTHLY_PRICE_KES;

    if (isDuplicateCode || isWrongAmount) {
      const warnings: string[] = [];
      if (isDuplicateCode) {
        warnings.push(`M-Pesa code ${normalizedCode} appears more than once in payment submissions.`);
      }
      if (isWrongAmount) {
        warnings.push(`Amount is ${formatKES(p.amount)} (expected ${formatKES(MONTHLY_PRICE_KES)}).`);
      }
      setApproveConfirmTarget({ payment: p, warnings });
      return;
    }

    await executeApprove(p);
  };

  const openRejectModal = (p: SubscriptionPayment) => {
    setRejectTarget(p);
    setRejectReason(actionNotes[p.id] || '');
  };

  const handleConfirmReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !rejectTarget || busyKey || !requireOnline()) return;
    const reason = rejectReason.trim() || 'Invalid or unverified M-Pesa code';
    setBusyKey(`pay_${rejectTarget.id}`);
    try {
      await adminRejectPayment({
        payment: rejectTarget,
        adminUid: user.uid,
        adminName: user.email || 'Super Admin',
        notes: reason,
      });
      showToast(`Rejected ${rejectTarget.mpesaTransactionCode}`, 'info');
      setRejectTarget(null);
      setRejectReason('');
      void loadAdminExtras();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Rejection failed', 'error');
    } finally {
      setBusyKey('');
    }
  };

  const openLockModal = (biz: Business, sub: SubscriptionDoc | null) => {
    const isCurrentlyLocked = Boolean(sub?.lockedByAdmin || sub?.manualLocked || sub?.status === 'locked');
    setLockReasonInput('');
    setLockModalTarget({
      business: biz,
      subscription: sub,
      mode: isCurrentlyLocked ? 'unlock' : 'lock',
    });
  };

  const handleConfirmLockAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !lockModalTarget || busyKey || !requireOnline()) return;
    const { business: biz, mode } = lockModalTarget;
    if (mode === 'lock' && !lockReasonInput.trim()) {
      showToast('Enter a reason before suspending this business.', 'error');
      return;
    }
    setBusyKey(`lock_${biz.id}`);
    try {
      if (mode === 'lock') {
        await adminLockBusiness({
          businessId: biz.id,
          businessName: biz.name,
          adminUid: user.uid,
          adminName: user.displayName || user.email || 'Super Admin',
          reason: lockReasonInput.trim(),
        });
        showToast(`${biz.name} suspended`, 'success');
      } else {
        await adminUnlockBusiness({
          businessId: biz.id,
          businessName: biz.name,
          adminUid: user.uid,
          adminName: user.displayName || user.email || 'Super Admin',
        });
        showToast(`${biz.name} unlocked`, 'success');
      }
      setLockModalTarget(null);
      setLockReasonInput('');
      void loadBusinesses();
      void loadAdminExtras();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Update failed', 'error');
    } finally {
      setBusyKey('');
    }
  };

  const handleExtendDays = async (isTrialBonus: boolean) => {
    if (!user || !controlBiz || busyKey || !requireOnline()) return;
    const days = Math.max(1, Number(extendDays) || 30);
    const sub = controlBiz.subscription;
    const baseMs = Math.max(
      serverNowMs,
      (isTrialBonus ? sub?.trialEndsAt?.toMillis?.() : sub?.currentPeriodEnd?.toMillis?.()) ?? serverNowMs
    );
    const newEnd = Timestamp.fromMillis(baseMs + days * 24 * 60 * 60 * 1000);
    setBusyKey(`ext_${controlBiz.business.id}`);
    try {
      await adminUpdateSubscription({
        businessId: controlBiz.business.id,
        businessName: controlBiz.business.name,
        adminUid: user.uid,
        adminName: user.email || 'Super Admin',
        updates: isTrialBonus
          ? {
              status: 'trial',
              trialEndsAt: newEnd,
              manualLocked: false,
              lockedByAdmin: false,
              lockReason: '',
              lockedByUid: '',
              lockedByName: '',
              lockedAt: '',
            }
          : {
              status: 'active',
              currentPeriodEnd: newEnd,
              manualLocked: false,
              lockedByAdmin: false,
              lockReason: '',
              lockedByUid: '',
              lockedByName: '',
              lockedAt: '',
            },
        auditAction: isTrialBonus ? 'ADMIN_EXTEND_TRIAL' : 'ADMIN_EXTEND_DAYS',
        auditDetails: `Granted +${days} days (${isTrialBonus ? 'trial' : 'active'})`,
      });
      showToast(`Added +${days} days to ${controlBiz.business.name}`, 'success');
      setControlBiz(null);
      void loadBusinesses();
      void loadAdminExtras();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to extend subscription', 'error');
    } finally {
      setBusyKey('');
    }
  };

  const handleSetExactExpiry = async () => {
    if (!user || !controlBiz || !customExpiryDate || busyKey || !requireOnline()) return;
    const ts = Timestamp.fromDate(new Date(`${customExpiryDate}T23:59:59`));
    setBusyKey(`date_${controlBiz.business.id}`);
    try {
      await adminUpdateSubscription({
        businessId: controlBiz.business.id,
        businessName: controlBiz.business.name,
        adminUid: user.uid,
        adminName: user.email || 'Super Admin',
        updates: {
          status: 'active',
          currentPeriodEnd: ts,
          manualLocked: false,
          lockedByAdmin: false,
          lockReason: '',
          lockedByUid: '',
          lockedByName: '',
          lockedAt: '',
        },
        auditAction: 'ADMIN_SET_EXPIRY',
        auditDetails: `Set expiry date to ${customExpiryDate}`,
      });
      showToast(`Expiry updated to ${customExpiryDate}`, 'success');
      setControlBiz(null);
      void loadBusinesses();
      void loadAdminExtras();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update expiry', 'error');
    } finally {
      setBusyKey('');
    }
  };

  const handleCopyReminder = async (biz: Business, sub: SubscriptionDoc | null) => {
    const endTs = sub?.status === 'trial' ? sub.trialEndsAt : sub?.currentPeriodEnd;
    const expiryStr = endTs?.toDate?.().toLocaleDateString('en-KE') || 'soon';
    const msg = `Hello ${biz.name}, your JEFF SALES360 subscription (${expiryStr}) is due for renewal. Send KES ${MONTHLY_PRICE_KES.toLocaleString('en-KE')} via M-Pesa to ${MPESA_PAY_NUMBER} and enter the code in your Billing screen to keep uninterrupted access. Thank you!`;
    try {
      await navigator.clipboard.writeText(msg);
      showToast(`Payment reminder copied for ${biz.name}`, 'success');
    } catch {
      showToast('Could not access clipboard. Copy manually from Billing details.', 'error');
    }
  };

  const handleConfirmClosure = async (req: ClosureRequest) => {
    if (!user || busyKey || !requireOnline()) return;
    setBusyKey(`close_${req.businessId}`);
    try {
      await confirmBusinessClosure({
        request: req,
        adminUid: user.uid,
        adminName: user.displayName || user.email || SUPER_ADMIN_BOOT_EMAIL,
      });
      showToast(`Closure confirmed for ${req.businessName}. Account locked; records preserved.`, 'info');
      void loadBusinesses();
      void loadAdminExtras();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not confirm closure', 'error');
    } finally {
      setBusyKey('');
    }
  };

  const handleSaveGraceHours = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || savingGrace || !requireOnline()) return;
    const hrs = Math.min(168, Math.max(0, Number(graceHoursInput) || 48));
    const cleanPhone = supportPhoneInput.trim() || MPESA_PAY_NUMBER;
    setSavingGrace(true);
    try {
      await savePlatformConfig({
        offlineGraceHours: hrs,
        supportPhone: cleanPhone,
        adminUid: user.uid,
        adminName: user.displayName || user.email || SUPER_ADMIN_BOOT_EMAIL,
      });
      setGraceHoursInput(String(hrs));
      setSupportPhoneInput(cleanPhone);
      showToast(`Platform config updated (${hrs}h grace, support ${cleanPhone})`, 'success');
      void loadAdminExtras();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save platform config', 'error');
    } finally {
      setSavingGrace(false);
    }
  };

  const handleSeedAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!seedUid.trim() || !seedEmail.trim() || seedingAdmin || !requireOnline()) return;
    setSeedingAdmin(true);
    try {
      await ensureSuperAdminRecord(seedUid.trim(), seedEmail.trim(), seedName.trim() || 'Super Admin');
      showToast('Super Admin added to admins collection', 'success');
      setSeedUid('');
      setSeedEmail('');
      setSeedName('');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to add admin', 'error');
    } finally {
      setSeedingAdmin(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      <header className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 px-6 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <img
            src="/assets/aistudio/JEFF_SALES360_9cb87291.png"
            alt="JEFF SALES360"
            className="h-9 w-auto object-contain"
            referrerPolicy="no-referrer"
          />
          <div>
            <h1 className="text-base font-bold">Super Admin Console</h1>
            <p className="text-xs text-slate-500">Platform Billing, M-Pesa Approvals &amp; Tenant Controls</p>
          </div>
        </div>
        <div className="flex items-center gap-2.5">
          <button
            onClick={onBackToApp}
            className="rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold"
          >
            Back to Home
          </button>
          <button
            onClick={() => void logout()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-slate-900 text-white px-3.5 py-2 text-xs font-semibold"
          >
            <LogOut className="w-3.5 h-3.5" /> Sign Out
          </button>
        </div>
      </header>

      {!isOnline && (
        <div className="bg-amber-100 dark:bg-amber-950/60 border-b border-amber-300 dark:border-amber-900 px-6 py-2.5 text-xs text-amber-950 dark:text-amber-200 flex items-center gap-2">
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>You are offline. Super Admin approvals, locks, and configuration edits require an internet connection.</span>
        </div>
      )}

      <main className="max-w-7xl mx-auto p-4 sm:p-6 space-y-6">
        {/* KPI Overview */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-xs text-slate-500">Total Businesses</div>
            <div className="text-2xl font-mono font-bold mt-1">{metrics.total}</div>
          </div>
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-xs text-slate-500">Active Paid</div>
            <div className="text-2xl font-mono font-bold text-green-600 mt-1">{metrics.active}</div>
          </div>
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-xs text-slate-500">On Trial</div>
            <div className="text-2xl font-mono font-bold text-blue-900 dark:text-blue-400 mt-1">{metrics.trial}</div>
          </div>
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-xs text-slate-500">Locked / Expired</div>
            <div className="text-2xl font-mono font-bold text-red-600 mt-1">{metrics.locked}</div>
          </div>
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-xs text-slate-500">Pending M-Pesa</div>
            <div className="text-2xl font-mono font-bold text-amber-600 mt-1">{metrics.pendingCount}</div>
          </div>
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-xs text-slate-500">Revenue (Month)</div>
            <div className="text-xl font-mono font-bold text-green-600 mt-1">{formatKES(metrics.revenueThisMonth)}</div>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-xl">
            <button
              onClick={() => setTab('payments')}
              className={`px-3.5 py-2 text-xs font-semibold rounded-lg ${
                tab === 'payments' ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm' : ''
              }`}
            >
              M-Pesa Queue ({metrics.pendingCount})
            </button>
            <button
              onClick={() => setTab('businesses')}
              className={`px-3.5 py-2 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 ${
                tab === 'businesses' ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm' : ''
              }`}
            >
              Businesses ({businesses.length})
              {pendingClosures.length > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-red-600 text-white text-[10px] font-mono">
                  {pendingClosures.length}
                </span>
              )}
            </button>
            <button
              onClick={() => setTab('admins')}
              className={`px-3.5 py-2 text-xs font-semibold rounded-lg ${
                tab === 'admins' ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm' : ''
              }`}
            >
              Admins &amp; Config
            </button>
            <button
              onClick={() => setTab('audit')}
              className={`px-3.5 py-2 text-xs font-semibold rounded-lg inline-flex items-center gap-1 ${
                tab === 'audit' ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm' : ''
              }`}
            >
              <FileClock className="w-3.5 h-3.5" /> Audit Trail
            </button>
            <button
              onClick={() => setTab('health')}
              className={`px-3.5 py-2 text-xs font-semibold rounded-lg inline-flex items-center gap-1 ${
                tab === 'health' ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm' : ''
              }`}
            >
              <Activity className="w-3.5 h-3.5" /> Health Check
            </button>
          </div>

          <div className="flex items-center gap-2">
            {tab === 'payments' && (
              <>
                <button
                  onClick={() =>
                    exportCSV(
                      'sales360_payments.csv',
                      ['Business', 'M-Pesa Code', 'Phone', 'Amount', 'Status', 'Submitted'],
                      payments.map((p) => [
                        p.businessName,
                        p.mpesaTransactionCode,
                        p.phoneUsed,
                        p.amount,
                        p.status,
                        p.submittedAt?.toDate?.().toISOString() || '',
                      ])
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold"
                >
                  <Download className="w-3.5 h-3.5" /> CSV
                </button>
                <button
                  onClick={() =>
                    exportTableReportPDF({
                      title: 'Subscription Payments Log',
                      subtitle: 'JEFF SALES360 Platform',
                      businessName: 'JEFF SALES360 Admin',
                      columns: ['Business', 'Code', 'Phone', 'Amount', 'Status'],
                      rows: payments.map((p) => [
                        p.businessName,
                        p.mpesaTransactionCode,
                        p.phoneUsed,
                        formatKES(p.amount),
                        p.status.toUpperCase(),
                      ]),
                      filename: 'sales360_payments.pdf',
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-xl bg-blue-900 text-white px-3 py-2 text-xs font-semibold"
                >
                  <Download className="w-3.5 h-3.5" /> PDF
                </button>
              </>
            )}
            {tab === 'businesses' && (
              <>
                <button
                  type="button"
                  onClick={() => setLockPreviewOpen(true)}
                  className="inline-flex items-center gap-1 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 px-3 py-2 text-xs font-semibold"
                >
                  <ShieldAlert className="w-3.5 h-3.5" /> Lock Preview
                </button>
                <button
                  onClick={() => void loadBusinesses()}
                  disabled={loadingBiz}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingBiz ? 'animate-spin' : ''}`} /> Refresh
                </button>
                <button
                  onClick={() =>
                    exportCSV(
                      'sales360_businesses.csv',
                      ['Business', 'Owner', 'Type', 'Location', 'Phone', 'Email', 'Staff', 'Status', 'Last Login', 'Last Sale'],
                      filteredBusinesses.map(({ business, subscription, activity, ownerName, staffCount }) => {
                        const ev = evaluateSubscriptionState({
                          subscription,
                          nowMs: serverNowMs,
                          isOnline: true,
                          offlineGraceHours: 48,
                          hasLoaded: true,
                        });
                        const loginMs = getLatestTimestampMs(activity?.lastLoginAt, business.lastLoginAt);
                        const saleMs = getLatestTimestampMs(activity?.lastSaleAt, business.lastSaleAt);
                        return [
                          business.name,
                          ownerName,
                          business.type,
                          business.location,
                          business.phone,
                          business.email,
                          staffCount,
                          ev.effectiveStatus,
                          loginMs ? new Date(loginMs).toISOString() : '',
                          saleMs ? new Date(saleMs).toISOString() : '',
                        ];
                      })
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold"
                >
                  <Download className="w-3.5 h-3.5" /> CSV
                </button>
                <button
                  onClick={() =>
                    exportTableReportPDF({
                      title: 'Registered Businesses Directory',
                      subtitle: 'JEFF SALES360 Tenants',
                      businessName: 'JEFF SALES360 Admin',
                      columns: ['Business', 'Owner', 'Type', 'Phone', 'Status'],
                      rows: filteredBusinesses.map(({ business, subscription, ownerName }) => {
                        const ev = evaluateSubscriptionState({
                          subscription,
                          nowMs: serverNowMs,
                          isOnline: true,
                          offlineGraceHours: 48,
                          hasLoaded: true,
                        });
                        return [
                          business.name,
                          ownerName,
                          business.type.toUpperCase(),
                          business.phone,
                          ev.effectiveStatus.toUpperCase(),
                        ];
                      }),
                      filename: 'sales360_businesses.pdf',
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-xl bg-blue-900 text-white px-3 py-2 text-xs font-semibold"
                >
                  <Download className="w-3.5 h-3.5" /> PDF
                </button>
              </>
            )}
            {(tab === 'audit' || tab === 'health') && (
              <button
                onClick={() => void loadAdminExtras()}
                disabled={loadingAudits || checkingHealth}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingAudits || checkingHealth ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            )}
          </div>
        </div>

        {/* PAYMENTS TAB */}
        {tab === 'payments' && (
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                  <tr>
                    <th className="py-3 px-4">Business</th>
                    <th className="py-3 px-4">M-Pesa Code</th>
                    <th className="py-3 px-4">Phone Used</th>
                    <th className="py-3 px-4 text-right">Amount</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Admin Notes / Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {loadingPayments ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-500">
                        <span className="inline-flex items-center gap-2">
                          <Loader2 className="w-4 h-4 animate-spin" /> Loading M-Pesa submissions...
                        </span>
                      </td>
                    </tr>
                  ) : payments.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-500">
                        No M-Pesa subscription submissions yet.
                      </td>
                    </tr>
                  ) : (
                    payments.map((p) => {
                      const rowBusy = busyKey === `pay_${p.id}`;
                      const normalizedCode = (p.mpesaTransactionCode || '').trim().toUpperCase();
                      const isDuplicateCode = (mpesaCodeCounts.get(normalizedCode) || 0) > 1;
                      const isWrongAmount = Number(p.amount) !== MONTHLY_PRICE_KES;

                      return (
                        <tr key={p.id} className={isDuplicateCode ? 'bg-red-50/40 dark:bg-red-950/10' : ''}>
                          <td className="py-3 px-4">
                            <div className="font-semibold">{p.businessName}</div>
                            <div className="text-[11px] text-slate-500">{p.ownerEmail}</div>
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-mono font-bold text-blue-900 dark:text-blue-400">
                              {p.mpesaTransactionCode}
                            </div>
                            {isDuplicateCode && (
                              <span className="inline-flex items-center gap-1 mt-1 px-1.5 py-0.5 rounded bg-red-100 dark:bg-red-950 text-red-700 dark:text-red-300 text-[10px] font-semibold">
                                <AlertTriangle className="w-3 h-3" /> Duplicate Code
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 font-mono">{p.phoneUsed}</td>
                          <td className="py-3 px-4 text-right font-mono font-bold">
                            <div>{formatKES(p.amount)}</div>
                            {isWrongAmount && (
                              <span className="inline-flex items-center gap-1 mt-1 px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 text-[10px] font-sans font-semibold">
                                Expected KES 1,000
                              </span>
                            )}
                          </td>
                          <td className="py-3 px-4 uppercase font-semibold">
                            <span
                              className={
                                p.status === 'approved'
                                  ? 'text-green-600'
                                  : p.status === 'rejected'
                                  ? 'text-red-600'
                                  : 'text-amber-600'
                              }
                            >
                              {p.status}
                            </span>
                          </td>
                          <td className="py-3 px-4">
                            {p.status === 'pending' ? (
                              <div className="flex flex-wrap items-center gap-2">
                                <input
                                  type="text"
                                  placeholder="Note (optional)"
                                  value={actionNotes[p.id] || ''}
                                  onChange={(e) =>
                                    setActionNotes((prev) => ({ ...prev, [p.id]: e.target.value }))
                                  }
                                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs w-36"
                                />
                                <button
                                  onClick={() => void handleApprove(p)}
                                  disabled={!!busyKey || !isOnline}
                                  className="inline-flex items-center gap-1 rounded-lg bg-green-600 hover:bg-green-700 text-white px-2.5 py-1.5 font-semibold disabled:opacity-60"
                                >
                                  {rowBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                                  Approve (+30d)
                                </button>
                                <button
                                  onClick={() => openRejectModal(p)}
                                  disabled={!!busyKey || !isOnline}
                                  className="inline-flex items-center gap-1 rounded-lg bg-red-600 hover:bg-red-700 text-white px-2.5 py-1.5 font-semibold disabled:opacity-60"
                                >
                                  <XCircle className="w-3.5 h-3.5" /> Reject
                                </button>
                              </div>
                            ) : (
                              <span className="text-slate-500">
                                {p.notes || '-'} {p.approvedAt ? `· ${p.approvedAt.slice(0, 10)}` : ''}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* BUSINESSES TAB */}
        {tab === 'businesses' && (
          <div className="space-y-4">
            {/* Pending Account Closure Requests Banner */}
            {pendingClosures.length > 0 && (
              <div className="rounded-2xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 p-4 space-y-3">
                <div className="text-xs font-bold text-red-800 dark:text-red-300 flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4" />
                  Pending Business Account Closure Requests ({pendingClosures.length})
                </div>
                <div className="space-y-2">
                  {pendingClosures.map((req) => (
                    <div
                      key={req.businessId}
                      className="rounded-xl bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900/50 p-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                    >
                      <div>
                        <div className="font-bold text-slate-900 dark:text-white">{req.businessName}</div>
                        <div className="text-slate-500">
                          Requested by: {req.requestedByName} · Backup exported: {formatShortDate(req.lastExportedAt)}
                          {req.reason ? ` · Reason: ${req.reason}` : ''}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={!!busyKey || !isOnline}
                        onClick={() => void handleConfirmClosure(req)}
                        className="rounded-lg bg-red-600 hover:bg-red-700 text-white px-3 py-1.5 font-semibold disabled:opacity-50"
                      >
                        {busyKey === `close_${req.businessId}` ? 'Confirming...' : 'Confirm Closure & Lock'}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Quick Filters + Search */}
            <div className="space-y-2.5">
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  placeholder="Search business name, email, phone, town..."
                  value={bizSearch}
                  onChange={(e) => setBizSearch(e.target.value)}
                  className="flex-1 min-w-[220px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs"
                />
                <select
                  value={bizTypeFilter}
                  onChange={(e) => setBizTypeFilter(e.target.value)}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
                >
                  <option value="all">All Types</option>
                  <option value="shop">Shop</option>
                  <option value="cyber">Cyber Cafe</option>
                  <option value="supermarket">Supermarket</option>
                  <option value="kinyozi">Kinyozi / Barbershop</option>
                </select>
              </div>

              <div className="flex flex-wrap gap-1.5">
                {[
                  { id: 'all', label: 'All Businesses' },
                  { id: 'locked', label: 'Unpaid / Locked' },
                  { id: 'expiring_7d', label: 'Expiring in 7 days' },
                  { id: 'inactive_14d', label: 'Inactive 14 days' },
                  { id: 'active', label: 'Active Paid' },
                  { id: 'trial', label: 'On Trial' },
                  { id: 'closures', label: `Closure Requests (${closureRequests.length})` },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setBizStatusFilter(f.id as BizQuickFilter)}
                    className={`rounded-xl px-3 py-1.5 text-xs font-semibold border transition-colors ${
                      bizStatusFilter === f.id
                        ? 'bg-blue-900 text-white border-blue-900'
                        : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                    <tr>
                      <th className="py-3 px-4">Business &amp; Activity</th>
                      <th className="py-3 px-4">Type &amp; Location</th>
                      <th className="py-3 px-4">Owner Contact</th>
                      <th className="py-3 px-4">Subscription &amp; Expiry</th>
                      <th className="py-3 px-4 text-right">Admin Controls</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {loadingBiz && businesses.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-10 text-center text-slate-500">
                          <span className="inline-flex items-center gap-2">
                            <Loader2 className="w-4 h-4 animate-spin" /> Loading registered businesses...
                          </span>
                        </td>
                      </tr>
                    ) : filteredBusinesses.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="py-10 text-center text-slate-500">
                          No businesses match your current search or filter.
                        </td>
                      </tr>
                    ) : (
                      filteredBusinesses.map(({ business, subscription, activity, ownerName, staffCount, errorCount }) => {
                        const evalState = evaluateSubscriptionState({
                          subscription,
                          nowMs: serverNowMs,
                          isOnline: true,
                          offlineGraceHours: 48,
                          hasLoaded: true,
                        });
                        const isManualLocked = evalState.lockType === 'manual';
                        const lockBusy = busyKey === `lock_${business.id}`;
                        const closure = closureMap.get(business.id);
                        const lastLoginMs = getLatestTimestampMs(activity?.lastLoginAt, business.lastLoginAt);
                        const lastSaleMs = getLatestTimestampMs(activity?.lastSaleAt, business.lastSaleAt);
                        const statusLabel =
                          evalState.effectiveStatus === 'manual_locked'
                            ? 'MANUALLY LOCKED'
                            : evalState.effectiveStatus === 'expired' || evalState.effectiveStatus === 'missing'
                            ? 'EXPIRED'
                            : evalState.effectiveStatus === 'expiring_soon'
                            ? 'EXPIRING IN 7D'
                            : evalState.effectiveStatus === 'trial'
                            ? 'TRIAL'
                            : 'ACTIVE';

                        return (
                          <tr key={business.id}>
                            <td className="py-3 px-4">
                              <div className="font-bold flex flex-wrap items-center gap-1.5">
                                <Building2 className="w-3.5 h-3.5 text-blue-900 dark:text-blue-400" />
                                {business.name}
                                {closure && (
                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-red-100 dark:bg-red-950 text-red-700 dark:text-red-300 font-semibold">
                                    Closure: {closure.status}
                                  </span>
                                )}
                                {errorCount > 0 && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setHealthBizFilter(business.id);
                                      setTab('health');
                                    }}
                                    className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-950 text-amber-800 dark:text-amber-300 font-semibold hover:underline"
                                  >
                                    {errorCount} error{errorCount === 1 ? '' : 's'}
                                  </button>
                                )}
                              </div>
                              <div className="text-[11px] font-mono text-slate-500">
                                Login: {formatShortDate(lastLoginMs)} · Sale: {formatShortDate(lastSaleMs)}
                              </div>
                            </td>
                            <td className="py-3 px-4">
                              <div className="uppercase font-semibold">{business.type}</div>
                              <div className="text-[11px] text-slate-500">
                                {business.location} · {staffCount} staff
                              </div>
                            </td>
                            <td className="py-3 px-4">
                              <div className="font-semibold text-slate-900 dark:text-white">{ownerName}</div>
                              <div className="font-mono text-[11px]">{business.phone}</div>
                              <div className="text-[11px] text-slate-500">{business.email}</div>
                            </td>
                            <td className="py-3 px-4 font-mono">
                              <div
                                className={`uppercase font-bold ${
                                  evalState.isLocked
                                    ? 'text-red-600'
                                    : evalState.effectiveStatus === 'expiring_soon'
                                    ? 'text-amber-600'
                                    : evalState.isTrial
                                    ? 'text-blue-900 dark:text-blue-400'
                                    : 'text-green-600'
                                }`}
                              >
                                {statusLabel}
                                {!evalState.isLocked ? ` (${evalState.daysLeft}d left)` : ''}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                Ends:{' '}
                                {evalState.expiryMs > 0
                                  ? new Date(evalState.expiryMs).toLocaleDateString('en-KE')
                                  : '-'}
                              </div>
                              {isManualLocked && subscription?.lockReason && (
                                <div className="text-[10px] font-sans text-red-600 truncate max-w-[200px]">
                                  {subscription.lockReason}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-4 text-right">
                              <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => void handleCopyReminder(business, subscription)}
                                  title="Copy M-Pesa payment reminder to clipboard"
                                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 font-semibold"
                                >
                                  <ClipboardCopy className="w-3.5 h-3.5" /> Copy payment reminder
                                </button>
                                <button
                                  onClick={() => setControlBiz({ business, subscription })}
                                  disabled={!isOnline}
                                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 font-semibold disabled:opacity-50"
                                >
                                  <Calendar className="w-3.5 h-3.5" /> Extend
                                </button>
                                <button
                                  onClick={() => openLockModal(business, subscription)}
                                  disabled={!!busyKey || !isOnline}
                                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 font-semibold text-white disabled:opacity-60 ${
                                    isManualLocked ? 'bg-green-600' : 'bg-red-600'
                                  }`}
                                >
                                  {lockBusy ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : isManualLocked ? (
                                    <Unlock className="w-3.5 h-3.5" />
                                  ) : (
                                    <Lock className="w-3.5 h-3.5" />
                                  )}
                                  {isManualLocked ? 'Unlock' : 'Lock'}
                                </button>
                                <button
                                  onClick={() => {
                                    setAdminViewBusinessId(business.id);
                                    onBackToApp();
                                  }}
                                  className="inline-flex items-center gap-1 rounded-lg bg-blue-900 text-white px-2.5 py-1.5 font-semibold"
                                >
                                  <Eye className="w-3.5 h-3.5" /> Inspect
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* ADMINS & PLATFORM CONFIG TAB */}
        {tab === 'admins' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="space-y-6">
              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
                <h3 className="text-sm font-bold">Platform Subscription &amp; Support Config</h3>
                <p className="text-xs text-slate-500">
                  Configure offline grace hours past expiry and the support phone number displayed on manually suspended accounts.
                </p>
                <form onSubmit={handleSaveGraceHours} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold mb-1">Offline Grace (hours, 0-168)</label>
                      <input
                        type="number"
                        min={0}
                        max={168}
                        value={graceHoursInput}
                        onChange={(e) => setGraceHoursInput(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">Support Contact Phone</label>
                      <input
                        type="text"
                        required
                        value={supportPhoneInput}
                        onChange={(e) => setSupportPhoneInput(e.target.value)}
                        placeholder={MPESA_PAY_NUMBER}
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={savingGrace || !isOnline}
                    className="rounded-xl bg-green-600 hover:bg-green-700 text-white px-4 py-2 text-xs font-semibold disabled:opacity-60"
                  >
                    {savingGrace ? 'Saving...' : 'Save Platform Config'}
                  </button>
                </form>
              </div>

              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
                <h3 className="text-sm font-bold">Registered Super Admins</h3>
                {admins.length === 0 ? (
                  <p className="text-xs text-slate-500">No additional admins seeded yet.</p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                    {admins.map((a) => (
                      <div key={a.uid} className="py-2.5 flex justify-between">
                        <div>
                          <div className="font-semibold">{a.name}</div>
                          <div className="text-slate-500">{a.email}</div>
                        </div>
                        <span className="font-mono text-[11px] text-slate-500">{a.uid}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 h-fit">
              <h3 className="text-sm font-bold">Add / Seed Super Admin</h3>
              <p className="text-xs text-slate-500">
                Bootstrap email <strong className="font-mono">{SUPER_ADMIN_BOOT_EMAIL}</strong> is automatically provisioned on first verified login. Add another admin UID here if needed.
              </p>
              <form onSubmit={handleSeedAdmin} className="space-y-3">
                <input
                  type="text"
                  required
                  placeholder="Firebase User UID"
                  value={seedUid}
                  onChange={(e) => setSeedUid(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                />
                <input
                  type="email"
                  required
                  placeholder="Admin Email"
                  value={seedEmail}
                  onChange={(e) => setSeedEmail(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
                <input
                  type="text"
                  placeholder="Display Name"
                  value={seedName}
                  onChange={(e) => setSeedName(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
                <button
                  type="submit"
                  disabled={seedingAdmin || !isOnline}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 text-white px-4 py-2 text-xs font-semibold disabled:opacity-60"
                >
                  {seedingAdmin ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                  {seedingAdmin ? 'Adding...' : 'Seed Super Admin'}
                </button>
              </form>
            </div>
          </div>
        )}

        {/* ADMIN AUDIT TRAIL TAB */}
        {tab === 'audit' && (
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold">Super Admin Audit Trail</h3>
                <p className="text-xs text-slate-500">
                  Immutable log of payment approvals, rejections, locks, expiry changes, config edits, and closure confirmations.
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  exportCSV(
                    'sales360_admin_audit.csv',
                    ['Time', 'Admin', 'Action', 'Target Business', 'Details'],
                    adminAudits.map((a) => [
                      a.createdAt?.toDate?.().toISOString() || '',
                      a.actorName,
                      a.action,
                      a.targetBusinessId || '',
                      a.details,
                    ])
                  )
                }
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold"
              >
                <Download className="w-3.5 h-3.5" /> CSV
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                  <tr>
                    <th className="py-3 px-4">Time</th>
                    <th className="py-3 px-4">Admin</th>
                    <th className="py-3 px-4">Action</th>
                    <th className="py-3 px-4">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {adminAudits.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-10 text-center text-slate-500">
                        No Super Admin audit entries recorded yet.
                      </td>
                    </tr>
                  ) : (
                    adminAudits.map((log) => (
                      <tr key={log.id}>
                        <td className="py-2.5 px-4 font-mono whitespace-nowrap">
                          {log.createdAt?.toDate?.().toLocaleString('en-KE') || '-'}
                        </td>
                        <td className="py-2.5 px-4 font-semibold">{log.actorName}</td>
                        <td className="py-2.5 px-4 font-mono text-blue-900 dark:text-blue-400">{log.action}</td>
                        <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">{log.details}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* HEALTH CHECK TAB */}
        {tab === 'health' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
                <div className="text-xs text-slate-500">App Version</div>
                <div className="text-lg font-mono font-bold mt-1">v{APP_VERSION}</div>
              </div>
              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
                <div className="text-xs text-slate-500">Firebase Ping</div>
                <div className="text-lg font-mono font-bold text-green-600 mt-1">
                  {pingMs !== null ? `${pingMs} ms` : checkingHealth ? 'Checking...' : 'Offline'}
                </div>
              </div>
              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
                <div className="text-xs text-slate-500">Offline Grace</div>
                <div className="text-lg font-mono font-bold mt-1">{graceHoursInput} hrs</div>
              </div>
              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
                <div className="text-xs text-slate-500">Recent Client Errors</div>
                <div className="text-lg font-mono font-bold text-amber-600 mt-1">{errorLogs.length}</div>
              </div>
            </div>

            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold">Recent Errors &amp; Sanitized Client Log (No PII)</h3>
                  <p className="text-xs text-slate-500">
                    Captures failed writes and unhandled UI exceptions without exposing customer names, emails, or phone numbers.
                  </p>
                </div>
                {healthBizFilter && (
                  <button
                    type="button"
                    onClick={() => setHealthBizFilter('')}
                    className="rounded-lg bg-amber-100 dark:bg-amber-950 text-amber-900 dark:text-amber-200 px-3 py-1 text-xs font-semibold"
                  >
                    Showing business {healthBizFilter} · Clear filter
                  </button>
                )}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                    <tr>
                      <th className="py-3 px-4">Time</th>
                      <th className="py-3 px-4">Business</th>
                      <th className="py-3 px-4">Role</th>
                      <th className="py-3 px-4">Code / Ref</th>
                      <th className="py-3 px-4">Failing Path</th>
                      <th className="py-3 px-4">Route</th>
                      <th className="py-3 px-4">Message</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {errorLogs.filter((e) => !healthBizFilter || e.businessId === healthBizFilter).length === 0 ? (
                      <tr>
                        <td colSpan={7} className="py-10 text-center text-slate-500">
                          No recent client errors logged.
                        </td>
                      </tr>
                    ) : (
                      errorLogs
                        .filter((e) => !healthBizFilter || e.businessId === healthBizFilter)
                        .map((e) => (
                        <tr key={e.id}>
                          <td className="py-2.5 px-4 font-mono whitespace-nowrap">
                            {e.createdAt?.toDate?.().toLocaleString('en-KE') || '-'}
                          </td>
                          <td className="py-2.5 px-4 font-semibold">
                            {e.businessName || e.businessId || 'Platform'}
                          </td>
                          <td className="py-2.5 px-4 font-mono uppercase">{e.role || '-'}</td>
                          <td className="py-2.5 px-4 font-mono whitespace-nowrap">
                            <span className="text-red-600 font-bold">{e.errorCode || 'error'}</span>
                            {e.shortRefCode ? ` · #${e.shortRefCode}` : ''}
                          </td>
                          <td className="py-2.5 px-4 font-mono text-[11px] text-slate-600 dark:text-slate-300">
                            {e.operationType ? `${e.operationType.toUpperCase()} ` : ''}
                            {e.path || '-'}
                          </td>
                          <td className="py-2.5 px-4 font-mono">{e.route}</td>
                          <td className="py-2.5 px-4 text-red-700 dark:text-red-300">{e.message}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </main>

      {/* Reject M-Pesa Payment Modal */}
      {rejectTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <h3 className="text-base font-bold text-red-600">
              Reject M-Pesa Code · {rejectTarget.mpesaTransactionCode}
            </h3>
            <p className="text-xs text-slate-500">
              Business: <strong>{rejectTarget.businessName}</strong> ({formatKES(rejectTarget.amount)})
            </p>
            <form onSubmit={handleConfirmReject} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Reason for rejection</label>
                <input
                  type="text"
                  required
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="e.g. M-Pesa transaction not found on 0769060973"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {[
                  'M-Pesa transaction not received',
                  'Incorrect amount paid',
                  'Invalid M-Pesa code',
                ].map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => setRejectReason(preset)}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 px-2 py-1 text-[11px] hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    {preset}
                  </button>
                ))}
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setRejectTarget(null)}
                  className="px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-400"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!!busyKey || !isOnline}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 text-white px-4 py-2 text-xs font-semibold disabled:opacity-60"
                >
                  {busyKey === `pay_${rejectTarget.id}` && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Confirm Reject
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Manual Expiry / Extension Modal */}
      {controlBiz && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <h3 className="text-base font-bold">Manage Subscription · {controlBiz.business.name}</h3>

            <div className="space-y-2">
              <label className="block text-xs font-semibold">Extend by N Days</label>
              <div className="flex gap-2">
                <input
                  type="number"
                  min={1}
                  value={extendDays}
                  onChange={(e) => setExtendDays(e.target.value)}
                  className="w-24 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                />
                <button
                  onClick={() => void handleExtendDays(false)}
                  disabled={!!busyKey || !isOnline}
                  className="flex-1 rounded-xl bg-green-600 text-white py-2 text-xs font-semibold disabled:opacity-60"
                >
                  Extend Active (+{extendDays}d)
                </button>
                <button
                  onClick={() => void handleExtendDays(true)}
                  disabled={!!busyKey || !isOnline}
                  className="flex-1 rounded-xl bg-blue-900 text-white py-2 text-xs font-semibold disabled:opacity-60"
                >
                  Grant Trial (+{extendDays}d)
                </button>
              </div>
            </div>

            <div className="border-t border-slate-100 dark:border-slate-800 pt-3 space-y-2">
              <label className="block text-xs font-semibold">Or Set Exact Expiry Date</label>
              <div className="flex gap-2">
                <input
                  type="date"
                  value={customExpiryDate}
                  onChange={(e) => setCustomExpiryDate(e.target.value)}
                  className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
                <button
                  onClick={() => void handleSetExactExpiry()}
                  disabled={!!busyKey || !customExpiryDate || !isOnline}
                  className="rounded-xl bg-slate-900 text-white px-4 py-2 text-xs font-semibold disabled:opacity-60"
                >
                  Apply Date
                </button>
              </div>
            </div>

            <div className="flex justify-end">
              <button onClick={() => setControlBiz(null)} className="text-xs text-slate-500">
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Payment Warning Confirmation Modal (Duplicate M-Pesa Code / Non-1000 Amount) */}
      {approveConfirmTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <h3 className="text-base font-bold text-amber-600 flex items-center gap-2">
              <AlertTriangle className="w-5 h-5" /> Verify Payment Before Approving
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Business: <strong>{approveConfirmTarget.payment.businessName}</strong> · Code{' '}
              <span className="font-mono font-bold">{approveConfirmTarget.payment.mpesaTransactionCode}</span>
            </p>
            <ul className="list-disc list-inside text-xs text-red-700 dark:text-red-300 space-y-1">
              {approveConfirmTarget.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setApproveConfirmTarget(null)}
                className="px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-400"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!!busyKey || !isOnline}
                onClick={() => void executeApprove(approveConfirmTarget.payment)}
                className="rounded-xl bg-green-600 hover:bg-green-700 text-white px-4 py-2 text-xs font-semibold disabled:opacity-60"
              >
                {busyKey === `pay_${approveConfirmTarget.payment.id}` ? 'Approving...' : 'Approve (+30d)'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Manual Lock / Unlock Confirmation Modal */}
      {lockModalTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <h3 className={`text-base font-bold ${lockModalTarget.mode === 'lock' ? 'text-red-600' : 'text-green-600'}`}>
              {lockModalTarget.mode === 'lock'
                ? `Suspend Business · ${lockModalTarget.business.name}`
                : `Unlock Business · ${lockModalTarget.business.name}`}
            </h3>
            <form onSubmit={handleConfirmLockAction} className="space-y-3">
              {lockModalTarget.mode === 'lock' ? (
                <>
                  <p className="text-xs text-slate-600 dark:text-slate-300">
                    Suspending locks the owner, all staff, and any queue display immediately until you unlock it.
                  </p>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Suspension Reason *</label>
                    <input
                      type="text"
                      required
                      value={lockReasonInput}
                      onChange={(e) => setLockReasonInput(e.target.value)}
                      placeholder="e.g. Unpaid balance or support hold"
                      className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                    />
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {['Subscription unpaid', 'Support verification hold', 'Requested by owner'].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setLockReasonInput(preset)}
                        className="rounded-lg border border-slate-200 dark:border-slate-700 px-2 py-1 text-[11px] hover:bg-slate-50 dark:hover:bg-slate-800"
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <div className="rounded-xl bg-slate-50 dark:bg-slate-950 p-3 text-xs space-y-1">
                  <div>
                    Lock reason: <strong>{lockModalTarget.subscription?.lockReason || 'Manual suspension'}</strong>
                  </div>
                  <div className="text-slate-500">
                    Unlocking restores this account&apos;s prior status based on its trial/active end date.
                  </div>
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setLockModalTarget(null)}
                  className="px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-400"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!!busyKey || !isOnline}
                  className={`rounded-xl text-white px-4 py-2 text-xs font-semibold disabled:opacity-60 ${
                    lockModalTarget.mode === 'lock' ? 'bg-red-600' : 'bg-green-600'
                  }`}
                >
                  {busyKey === `lock_${lockModalTarget.business.id}`
                    ? 'Saving...'
                    : lockModalTarget.mode === 'lock'
                    ? 'Confirm Suspend'
                    : 'Confirm Unlock'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Lock Preview Modal (Read-only Expiry Computation Verification) */}
      {lockPreviewOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-4xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-bold">Subscription Lock Preview (Read-Only Dry Run)</h3>
                <p className="text-xs text-slate-500">
                  Shows exactly what the date-based lock logic computes for every existing business before deploying rules.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLockPreviewOpen(false)}
                className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold"
              >
                Close
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              <div className="rounded-xl bg-green-50 dark:bg-green-950/30 p-3">
                <div className="text-slate-500">Unlocked (Active/Trial)</div>
                <div className="font-mono font-bold text-green-700 dark:text-green-300 text-base">
                  {lockPreviewRows.filter((r) => !r.wouldLock).length}
                </div>
              </div>
              <div className="rounded-xl bg-red-50 dark:bg-red-950/30 p-3">
                <div className="text-slate-500">Expired (Would Lock)</div>
                <div className="font-mono font-bold text-red-700 dark:text-red-300 text-base">
                  {lockPreviewRows.filter((r) => r.lockCategory === 'expired').length}
                </div>
              </div>
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 p-3">
                <div className="text-slate-500">Manually Locked</div>
                <div className="font-mono font-bold text-amber-700 dark:text-amber-300 text-base">
                  {lockPreviewRows.filter((r) => r.lockCategory === 'manual_locked').length}
                </div>
              </div>
              <div className="rounded-xl bg-slate-100 dark:bg-slate-800 p-3">
                <div className="text-slate-500">Malformed / Missing</div>
                <div className="font-mono font-bold text-slate-900 dark:text-white text-base">
                  {lockPreviewRows.filter((r) => r.lockCategory === 'malformed_or_missing').length}
                </div>
              </div>
            </div>
            <div className="overflow-auto flex-1 rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                  <tr>
                    <th className="py-2.5 px-3">Business</th>
                    <th className="py-2.5 px-3">Type</th>
                    <th className="py-2.5 px-3">Raw / Computed</th>
                    <th className="py-2.5 px-3">End Date</th>
                    <th className="py-2.5 px-3 text-right">Days Left</th>
                    <th className="py-2.5 px-3">Would Lock?</th>
                    <th className="py-2.5 px-3">Notes / Warning</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {lockPreviewRows.map((row) => (
                    <tr key={row.businessId}>
                      <td className="py-2 px-3 font-semibold">{row.businessName}</td>
                      <td className="py-2 px-3 uppercase">{row.type}</td>
                      <td className="py-2 px-3 font-mono">
                        {row.rawStatus} &rarr; {row.computedStatus}
                      </td>
                      <td className="py-2 px-3 font-mono">{row.endDateISO}</td>
                      <td className="py-2 px-3 text-right font-mono">{row.daysLeft}d</td>
                      <td className="py-2 px-3 font-bold">
                        <span className={row.wouldLock ? 'text-red-600' : 'text-green-600'}>
                          {row.wouldLock ? 'LOCKED' : 'UNLOCKED'}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-amber-700 dark:text-amber-300">{row.warning || '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
