import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  Calendar,
  CheckCircle2,
  Download,
  Eye,
  Loader2,
  Lock,
  LogOut,
  Plus,
  RefreshCw,
  ShieldCheck,
  Unlock,
  XCircle,
} from 'lucide-react';
import { collection, limit, onSnapshot, orderBy, query, Timestamp } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/Toast';
import {
  adminApprovePayment,
  adminRejectPayment,
  adminUpdateSubscription,
  ensureSuperAdminRecord,
  fetchAllBusinessesForAdmin,
} from '../services/firestoreService';
import { exportCSV, exportTableReportPDF } from '../utils/pdfExport';
import {
  AdminUser,
  Business,
  formatKES,
  SubscriptionDoc,
  SubscriptionPayment,
  SUPER_ADMIN_BOOT_EMAIL,
} from '../types';

export const SuperAdminPage: React.FC<{
  onBackToApp: () => void;
}> = ({ onBackToApp }) => {
  const { user, isSuperAdmin, logout, setAdminViewBusinessId } = useAuth();
  const { showToast } = useToast();

  const [tab, setTab] = useState<'payments' | 'businesses' | 'admins'>('payments');
  const [payments, setPayments] = useState<SubscriptionPayment[]>([]);
  const [loadingPayments, setLoadingPayments] = useState(true);
  const [businesses, setBusinesses] = useState<
    Array<{ business: Business; subscription: SubscriptionDoc | null }>
  >([]);
  const [admins, setAdmins] = useState<AdminUser[]>([]);
  const [loadingBiz, setLoadingBiz] = useState(false);

  const [bizSearch, setBizSearch] = useState('');
  const [bizStatusFilter, setBizStatusFilter] = useState('all');
  const [bizTypeFilter, setBizTypeFilter] = useState('all');
  const [actionNotes, setActionNotes] = useState<Record<string, string>>({});
  const [busyKey, setBusyKey] = useState<string>('');

  // Reject payment modal state (no window.prompt in iframe)
  const [rejectTarget, setRejectTarget] = useState<SubscriptionPayment | null>(null);
  const [rejectReason, setRejectReason] = useState('');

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

  const loadBusinesses = useCallback(async () => {
    if (!isSuperAdmin) return;
    setLoadingBiz(true);
    try {
      const list = await fetchAllBusinessesForAdmin();
      setBusinesses(list);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to load businesses', 'error');
    } finally {
      setLoadingBiz(false);
    }
  }, [isSuperAdmin, showToast]);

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
        handleFirestoreError(err, OperationType.LIST, 'payments');
      }
    );

    const unsubAdmins = onSnapshot(
      query(collection(db, 'admins'), limit(50)),
      (snap) => {
        setAdmins(snap.docs.map((d) => d.data() as AdminUser));
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'admins')
    );

    void loadBusinesses();

    return () => {
      unsubPay();
      unsubAdmins();
    };
  }, [isSuperAdmin, loadBusinesses]);

  const metrics = useMemo(() => {
    const now = Date.now();
    let active = 0;
    let trial = 0;
    let locked = 0;
    for (const item of businesses) {
      const s = item.subscription;
      if (!s || s.manualLocked || s.status === 'locked') {
        locked += 1;
      } else if (s.status === 'trial') {
        if ((s.trialEndsAt?.toMillis?.() ?? 0) > now) trial += 1;
        else locked += 1;
      } else if (s.status === 'active') {
        if ((s.currentPeriodEnd?.toMillis?.() ?? 0) > now) active += 1;
        else locked += 1;
      } else {
        locked += 1;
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
  }, [businesses, payments]);

  const filteredBusinesses = useMemo(() => {
    const q = bizSearch.trim().toLowerCase();
    const now = Date.now();
    return businesses.filter(({ business, subscription }) => {
      if (bizTypeFilter !== 'all' && business.type !== bizTypeFilter) return false;

      let effectiveStatus = 'locked';
      if (subscription && !subscription.manualLocked) {
        if (subscription.status === 'trial' && (subscription.trialEndsAt?.toMillis?.() ?? 0) > now) {
          effectiveStatus = 'trial';
        } else if (subscription.status === 'active' && (subscription.currentPeriodEnd?.toMillis?.() ?? 0) > now) {
          effectiveStatus = 'active';
        }
      }

      if (bizStatusFilter !== 'all' && effectiveStatus !== bizStatusFilter) return false;
      if (!q) return true;
      return (
        business.name.toLowerCase().includes(q) ||
        business.email.toLowerCase().includes(q) ||
        business.phone.toLowerCase().includes(q) ||
        business.location.toLowerCase().includes(q)
      );
    });
  }, [businesses, bizSearch, bizStatusFilter, bizTypeFilter]);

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

  const handleApprove = async (p: SubscriptionPayment) => {
    if (!user || busyKey) return;
    setBusyKey(`pay_${p.id}`);
    try {
      await adminApprovePayment({
        payment: p,
        adminUid: user.uid,
        adminName: user.email || 'Super Admin',
        notes: actionNotes[p.id] || 'Approved via Admin Console',
      });
      showToast(`Approved ${p.mpesaTransactionCode} for ${p.businessName}`, 'success');
      void loadBusinesses();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Approval failed', 'error');
    } finally {
      setBusyKey('');
    }
  };

  const openRejectModal = (p: SubscriptionPayment) => {
    setRejectTarget(p);
    setRejectReason(actionNotes[p.id] || '');
  };

  const handleConfirmReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user || !rejectTarget || busyKey) return;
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
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Rejection failed', 'error');
    } finally {
      setBusyKey('');
    }
  };

  const handleManualLockToggle = async (biz: Business, sub: SubscriptionDoc | null) => {
    if (!user || busyKey) return;
    const lockNow = !(sub?.manualLocked || sub?.status === 'locked');
    setBusyKey(`lock_${biz.id}`);
    try {
      await adminUpdateSubscription({
        businessId: biz.id,
        adminUid: user.uid,
        adminName: user.email || 'Super Admin',
        updates: {
          manualLocked: lockNow,
          status: lockNow ? 'locked' : 'active',
        },
        auditAction: lockNow ? 'ADMIN_LOCK' : 'ADMIN_UNLOCK',
        auditDetails: `${lockNow ? 'Locked' : 'Unlocked'} ${biz.name}`,
      });
      showToast(`${biz.name} ${lockNow ? 'locked' : 'unlocked'}`, 'success');
      void loadBusinesses();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Update failed', 'error');
    } finally {
      setBusyKey('');
    }
  };

  const handleExtendDays = async (isTrialBonus: boolean) => {
    if (!user || !controlBiz || busyKey) return;
    const days = Math.max(1, Number(extendDays) || 30);
    const sub = controlBiz.subscription;
    const baseMs = Math.max(
      Date.now(),
      (isTrialBonus ? sub?.trialEndsAt?.toMillis?.() : sub?.currentPeriodEnd?.toMillis?.()) ?? Date.now()
    );
    const newEnd = Timestamp.fromMillis(baseMs + days * 24 * 60 * 60 * 1000);
    setBusyKey(`ext_${controlBiz.business.id}`);
    try {
      await adminUpdateSubscription({
        businessId: controlBiz.business.id,
        adminUid: user.uid,
        adminName: user.email || 'Super Admin',
        updates: isTrialBonus
          ? { status: 'trial', trialEndsAt: newEnd, manualLocked: false }
          : { status: 'active', currentPeriodEnd: newEnd, manualLocked: false },
        auditAction: isTrialBonus ? 'ADMIN_EXTEND_TRIAL' : 'ADMIN_EXTEND_DAYS',
        auditDetails: `Granted +${days} days (${isTrialBonus ? 'trial' : 'active'})`,
      });
      showToast(`Added +${days} days to ${controlBiz.business.name}`, 'success');
      setControlBiz(null);
      void loadBusinesses();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to extend subscription', 'error');
    } finally {
      setBusyKey('');
    }
  };

  const handleSetExactExpiry = async () => {
    if (!user || !controlBiz || !customExpiryDate || busyKey) return;
    const ts = Timestamp.fromDate(new Date(`${customExpiryDate}T23:59:59`));
    setBusyKey(`date_${controlBiz.business.id}`);
    try {
      await adminUpdateSubscription({
        businessId: controlBiz.business.id,
        adminUid: user.uid,
        adminName: user.email || 'Super Admin',
        updates: {
          status: 'active',
          currentPeriodEnd: ts,
          manualLocked: false,
        },
        auditAction: 'ADMIN_SET_EXPIRY',
        auditDetails: `Set expiry date to ${customExpiryDate}`,
      });
      showToast(`Expiry updated to ${customExpiryDate}`, 'success');
      setControlBiz(null);
      void loadBusinesses();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update expiry', 'error');
    } finally {
      setBusyKey('');
    }
  };

  const handleSeedAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!seedUid.trim() || !seedEmail.trim() || seedingAdmin) return;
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
            <p className="text-xs text-slate-500">Platform Billing, M-Pesa Approvals & Tenant Controls</p>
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
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-xl">
            <button
              onClick={() => setTab('payments')}
              className={`px-4 py-2 text-xs font-semibold rounded-lg ${
                tab === 'payments' ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm' : ''
              }`}
            >
              M-Pesa Payments Queue ({metrics.pendingCount} pending)
            </button>
            <button
              onClick={() => setTab('businesses')}
              className={`px-4 py-2 text-xs font-semibold rounded-lg ${
                tab === 'businesses' ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm' : ''
              }`}
            >
              Businesses ({businesses.length})
            </button>
            <button
              onClick={() => setTab('admins')}
              className={`px-4 py-2 text-xs font-semibold rounded-lg ${
                tab === 'admins' ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm' : ''
              }`}
            >
              Super Admins ({admins.length})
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
                      ['Business', 'Type', 'Location', 'Phone', 'Email', 'Status'],
                      filteredBusinesses.map(({ business, subscription }) => [
                        business.name,
                        business.type,
                        business.location,
                        business.phone,
                        business.email,
                        subscription?.status || 'unknown',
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
                      title: 'Registered Businesses Directory',
                      subtitle: 'JEFF SALES360 Tenants',
                      businessName: 'JEFF SALES360 Admin',
                      columns: ['Business', 'Type', 'Location', 'Phone', 'Status'],
                      rows: filteredBusinesses.map(({ business, subscription }) => [
                        business.name,
                        business.type.toUpperCase(),
                        business.location,
                        business.phone,
                        (subscription?.manualLocked ? 'LOCKED' : subscription?.status || 'UNKNOWN').toUpperCase(),
                      ]),
                      filename: 'sales360_businesses.pdf',
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-xl bg-blue-900 text-white px-3 py-2 text-xs font-semibold"
                >
                  <Download className="w-3.5 h-3.5" /> PDF
                </button>
              </>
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
                      return (
                        <tr key={p.id}>
                          <td className="py-3 px-4">
                            <div className="font-semibold">{p.businessName}</div>
                            <div className="text-[11px] text-slate-500">{p.ownerEmail}</div>
                          </td>
                          <td className="py-3 px-4 font-mono font-bold text-blue-900 dark:text-blue-400">
                            {p.mpesaTransactionCode}
                          </td>
                          <td className="py-3 px-4 font-mono">{p.phoneUsed}</td>
                          <td className="py-3 px-4 text-right font-mono font-bold">{formatKES(p.amount)}</td>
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
                                  disabled={!!busyKey}
                                  className="inline-flex items-center gap-1 rounded-lg bg-green-600 hover:bg-green-700 text-white px-2.5 py-1.5 font-semibold disabled:opacity-60"
                                >
                                  {rowBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                                  Approve (+30d)
                                </button>
                                <button
                                  onClick={() => openRejectModal(p)}
                                  disabled={!!busyKey}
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
              </select>
              <select
                value={bizStatusFilter}
                onChange={(e) => setBizStatusFilter(e.target.value)}
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
              >
                <option value="all">All Statuses</option>
                <option value="active">Active</option>
                <option value="trial">Trial</option>
                <option value="locked">Locked / Expired</option>
              </select>
            </div>

            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                    <tr>
                      <th className="py-3 px-4">Business</th>
                      <th className="py-3 px-4">Type & Location</th>
                      <th className="py-3 px-4">Owner Contact</th>
                      <th className="py-3 px-4">Subscription & Expiry</th>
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
                      filteredBusinesses.map(({ business, subscription }) => {
                        const now = Date.now();
                        const isLockedFlag = subscription?.manualLocked || subscription?.status === 'locked';
                        const endTs =
                          subscription?.status === 'trial'
                            ? subscription.trialEndsAt
                            : subscription?.currentPeriodEnd;
                        const endMs = endTs?.toMillis?.() ?? 0;
                        const isExpired = !isLockedFlag && endMs > 0 && now >= endMs;
                        const daysLeft = endMs > now ? Math.ceil((endMs - now) / (24 * 60 * 60 * 1000)) : 0;
                        const lockBusy = busyKey === `lock_${business.id}`;
                        return (
                          <tr key={business.id}>
                            <td className="py-3 px-4">
                              <div className="font-bold flex items-center gap-1.5">
                                <Building2 className="w-3.5 h-3.5 text-blue-900 dark:text-blue-400" />
                                {business.name}
                              </div>
                              <div className="text-[11px] font-mono text-slate-500">{business.id}</div>
                            </td>
                            <td className="py-3 px-4">
                              <div className="uppercase font-semibold">{business.type}</div>
                              <div className="text-[11px] text-slate-500">{business.location}</div>
                            </td>
                            <td className="py-3 px-4">
                              <div className="font-mono">{business.phone}</div>
                              <div className="text-[11px] text-slate-500">{business.email}</div>
                            </td>
                            <td className="py-3 px-4 font-mono">
                              <div
                                className={`uppercase font-bold ${
                                  isLockedFlag || isExpired
                                    ? 'text-red-600'
                                    : subscription?.status === 'active'
                                    ? 'text-green-600'
                                    : 'text-blue-900 dark:text-blue-400'
                                }`}
                              >
                                {isLockedFlag ? 'LOCKED' : isExpired ? 'EXPIRED' : subscription?.status || 'none'}
                                {!isLockedFlag && !isExpired ? ` (${daysLeft}d left)` : ''}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                Ends: {endTs?.toDate?.().toLocaleDateString('en-KE') || '-'}
                              </div>
                            </td>
                            <td className="py-3 px-4 text-right">
                              <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                                <button
                                  onClick={() => setControlBiz({ business, subscription })}
                                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 font-semibold"
                                >
                                  <Calendar className="w-3.5 h-3.5" /> Extend / Dates
                                </button>
                                <button
                                  onClick={() => void handleManualLockToggle(business, subscription)}
                                  disabled={!!busyKey}
                                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 font-semibold text-white disabled:opacity-60 ${
                                    isLockedFlag ? 'bg-green-600' : 'bg-red-600'
                                  }`}
                                >
                                  {lockBusy ? (
                                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  ) : isLockedFlag ? (
                                    <Unlock className="w-3.5 h-3.5" />
                                  ) : (
                                    <Lock className="w-3.5 h-3.5" />
                                  )}
                                  {isLockedFlag ? 'Unlock' : 'Lock'}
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

        {/* ADMINS TAB */}
        {tab === 'admins' && (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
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

            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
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
                  disabled={seedingAdmin}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 text-white px-4 py-2 text-xs font-semibold disabled:opacity-60"
                >
                  {seedingAdmin ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                  {seedingAdmin ? 'Adding...' : 'Seed Super Admin'}
                </button>
              </form>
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
                  disabled={!!busyKey}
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
                  disabled={!!busyKey}
                  className="flex-1 rounded-xl bg-green-600 text-white py-2 text-xs font-semibold disabled:opacity-60"
                >
                  Extend Active (+{extendDays}d)
                </button>
                <button
                  onClick={() => void handleExtendDays(true)}
                  disabled={!!busyKey}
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
                  disabled={!!busyKey || !customExpiryDate}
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
    </div>
  );
};
