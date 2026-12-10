import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CreditCard,
  Download,
  Eye,
  FileText,
  History,
  MapPin,
  Phone,
  Search,
  UserCheck,
  UserPlus,
  UserX,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/Toast';
import { SaveErrorBanner } from '../components/SaveErrorBanner';
import { logSupportAccess, recordCustomerDebtPayment, saveCustomer } from '../services/firestoreService';
import { exportCustomerStatementPDF, exportDebtPaymentReceiptPDF } from '../utils/pdfExport';
import { handleSaveFailure, SaveErrorState } from '../utils/safeSave';
import { maskPhoneNumber, maskSensitiveText } from '../utils/subscription';
import { customerSchema } from '../utils/validation';
import { Customer, DebtPayment, formatKES, Sale } from '../types';

type CustomerFilter = 'all' | 'has_debt' | 'overdue' | 'top_buyers' | 'inactive';

function getDaysOverdue(creditBalance: number, creditDueDate?: string): number {
  if (creditBalance <= 0 || !creditDueDate) return 0;
  const todayStr = new Date().toISOString().slice(0, 10);
  if (creditDueDate >= todayStr) return 0;
  const dueMs = new Date(`${creditDueDate}T00:00:00`).getTime();
  const todayMs = new Date(`${todayStr}T00:00:00`).getTime();
  if (Number.isNaN(dueMs) || Number.isNaN(todayMs)) return 0;
  return Math.max(1, Math.floor((todayMs - dueMs) / (1000 * 60 * 60 * 24)));
}

export const CustomersPage: React.FC<{
  customers: Customer[];
  debtPayments?: DebtPayment[];
  sales: Sale[];
}> = ({ customers, debtPayments = [], sales }) => {
  const { business, branches, activeBranchId, user, member, permissions, isReadOnlyInspect } = useAuth();
  const { showToast } = useToast();

  const isManagerOrOwner = member?.role === 'owner' || member?.role === 'manager';
  const canManageCustomers = Boolean(!isReadOnlyInspect && (isManagerOrOwner || permissions.manageCustomers));
  const canAddCustomer = Boolean(!isReadOnlyInspect && (canManageCustomers || permissions.makeSales));
  const loyaltyEnabled = Boolean(business?.settings.loyaltyEnabled);
  const activeBranch = useMemo(
    () => branches.find((b) => b.id === activeBranchId),
    [branches, activeBranchId]
  );

  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<CustomerFilter>('all');

  // Add/Edit Modal
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [address, setAddress] = useState('');
  const [creditLimit, setCreditLimit] = useState('0');
  const [notes, setNotes] = useState('');
  const [activeFlag, setActiveFlag] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<SaveErrorState | null>(null);

  // Pay Debt Modal
  const [debtCustomer, setDebtCustomer] = useState<Customer | null>(null);
  const [debtAmount, setDebtAmount] = useState('');
  const [debtMethod, setDebtMethod] = useState<'cash' | 'mpesa' | 'card'>('mpesa');
  const [debtRef, setDebtRef] = useState('');
  const [debtNotes, setDebtNotes] = useState('');
  const [recordingDebt, setRecordingDebt] = useState(false);
  const [debtError, setDebtError] = useState<SaveErrorState | null>(null);

  // Profile / Ledger Modal
  const [profileCustomerId, setProfileCustomerId] = useState<string | null>(null);
  const [profileTab, setProfileTab] = useState<'purchases' | 'payments'>('purchases');

  // Support View PII Reveal Modal (B2)
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const [revealTarget, setRevealTarget] = useState<Customer | null>(null);
  const [revealReason, setRevealReason] = useState('');
  const [revealing, setRevealing] = useState(false);

  const profileCustomer = useMemo(
    () => customers.find((c) => c.id === profileCustomerId) || null,
    [customers, profileCustomerId]
  );

  const stats = useMemo(() => {
    let totalReceivables = 0;
    let overdueCount = 0;
    let totalPoints = 0;
    for (const c of customers) {
      const bal = Number(c.creditBalance || 0);
      totalReceivables += bal;
      if (getDaysOverdue(bal, c.creditDueDate) > 0) overdueCount += 1;
      totalPoints += Number(c.loyaltyPoints || 0);
    }
    return { totalReceivables, overdueCount, totalPoints };
  }, [customers]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = customers.filter((c) => {
      const isActive = c.active !== false;
      if (filter === 'inactive') {
        if (isActive) return false;
      } else if (filter === 'has_debt') {
        if (Number(c.creditBalance || 0) <= 0) return false;
      } else if (filter === 'overdue') {
        if (getDaysOverdue(Number(c.creditBalance || 0), c.creditDueDate) <= 0) return false;
      } else if (filter === 'all') {
        if (!isActive) return false;
      } else if (filter === 'top_buyers') {
        if (!isActive || Number(c.totalSpent || 0) <= 0) return false;
      }

      if (!q) return true;
      const masked = isReadOnlyInspect && !revealedIds[c.id];
      return (
        c.name.toLowerCase().includes(q) ||
        (!masked &&
          (c.phone.toLowerCase().includes(q) ||
            c.email.toLowerCase().includes(q) ||
            (c.address || '').toLowerCase().includes(q)))
      );
    });

    if (filter === 'top_buyers') {
      list = [...list].sort((a, b) => Number(b.totalSpent || 0) - Number(a.totalSpent || 0));
    } else if (filter === 'overdue') {
      list = [...list].sort(
        (a, b) =>
          getDaysOverdue(Number(b.creditBalance || 0), b.creditDueDate) -
          getDaysOverdue(Number(a.creditBalance || 0), a.creditDueDate)
      );
    }
    return list;
  }, [customers, filter, search]);

  const openModal = (cust?: Customer) => {
    if (isReadOnlyInspect) return;
    setEditing(cust || null);
    setName(cust?.name || '');
    setPhone(cust?.phone || '');
    setEmail(cust?.email || '');
    setAddress(cust?.address || '');
    setCreditLimit(String(cust?.creditLimit ?? business?.settings.defaultCreditLimit ?? 0));
    setNotes(cust?.notes || '');
    setActiveFlag(cust?.active !== false);
    setFormError(null);
    setFormOpen(true);
  };

  const handleSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (isReadOnlyInspect || !business || !activeBranchId || saving) return;
    setFormError(null);
    const parsed = customerSchema.safeParse({
      name,
      phone,
      email,
      address,
      creditLimit: Number(creditLimit || 0),
      notes,
    });
    if (!parsed.success) {
      showToast(parsed.error.issues[0]?.message || 'Check customer fields', 'error');
      return;
    }
    setSaving(true);
    try {
      await saveCustomer(
        business.id,
        {
          id: editing?.id,
          branchId: editing?.branchId || activeBranchId,
          ...parsed.data,
          active: activeFlag,
        },
        {
          isUpdate: Boolean(editing),
          existingCustomers: customers,
          actorUid: user?.uid,
          actorName: member?.name || user?.email || 'Staff',
          previousCustomer: editing,
        }
      );
      showToast(editing ? 'Customer updated' : 'Customer registered', 'success');
      setFormOpen(false);
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canAddCustomer,
        actionLabel: editing ? 'edit customer' : 'add customer',
        requiredPermission: editing ? 'manageCustomers' : undefined,
        route: 'customers-save',
        uid: user?.uid,
        member,
        business,
        fallbackMessage: 'Failed to save customer',
      });
      setFormError(errState);
      showToast(errState.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleRevealSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!business || !user || !revealTarget || revealing) return;
    const cleanReason = revealReason.trim();
    if (cleanReason.length < 3) {
      showToast('Enter a short reason (at least 3 characters) to reveal customer details.', 'error');
      return;
    }
    setRevealing(true);
    try {
      await logSupportAccess({
        businessId: business.id,
        adminUid: user.uid,
        adminEmail: user.email || '',
        adminName: user.displayName || user.email || 'Super Admin',
        action: 'REVEAL_CUSTOMER_PII',
        section: 'customers',
        targetId: revealTarget.id,
        reason: cleanReason,
      });
      setRevealedIds((prev) => ({ ...prev, [revealTarget.id]: true }));
      setRevealTarget(null);
      setRevealReason('');
      showToast('Customer contact details revealed (logged to support audit).', 'info');
    } finally {
      setRevealing(false);
    }
  };

  const handlePayDebt = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (isReadOnlyInspect || !business || !activeBranchId || !user || !debtCustomer || recordingDebt) return;
    setDebtError(null);
    const amt = Number(debtAmount);
    if (!amt || amt <= 0) {
      showToast('Enter a valid repayment amount', 'error');
      return;
    }
    if (amt > Number(debtCustomer.creditBalance || 0)) {
      showToast('Repayment cannot exceed outstanding balance', 'error');
      return;
    }
    if (debtMethod === 'mpesa' && debtRef.trim().length < 5) {
      showToast('Enter the M-Pesa confirmation code (e.g. UC48KL92MP)', 'error');
      return;
    }

    setRecordingDebt(true);
    try {
      const result = await recordCustomerDebtPayment({
        businessId: business.id,
        branchId: activeBranchId,
        customer: debtCustomer,
        amount: amt,
        method: debtMethod,
        mpesaRef: debtRef.trim().toUpperCase(),
        notes: debtNotes.trim() || 'Credit debt repayment',
        recordedBy: user.uid,
        recordedByName: member?.name || user.email || 'Staff',
      });
      exportDebtPaymentReceiptPDF({
        payment: result.payment,
        previousBalance: result.previousBalance,
        newBalance: result.newBalance,
        business,
        branch: activeBranch,
        paperSize: business.settings.paperSize,
      });
      showToast(`Recorded ${formatKES(amt)} payment & downloaded receipt`, 'success');
      setDebtCustomer(null);
      setDebtAmount('');
      setDebtRef('');
      setDebtNotes('');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManageCustomers,
        actionLabel: 'record customer debt payment',
        requiredPermission: 'manageCustomers',
        route: 'customers-debt-payment',
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Failed to record debt payment',
      });
      setDebtError(errState);
      showToast(errState.message, 'error');
    } finally {
      setRecordingDebt(false);
    }
  };

  const customerPurchases = useMemo(() => {
    if (!profileCustomer) return [];
    return sales.filter((s) => s.customerId === profileCustomer.id);
  }, [sales, profileCustomer]);

  const customerPayments = useMemo(() => {
    if (!profileCustomer) return [];
    return debtPayments.filter((p) => p.customerId === profileCustomer.id);
  }, [debtPayments, profileCustomer]);

  const filterChips: Array<{ id: CustomerFilter; label: string }> = [
    { id: 'all', label: `Active (${customers.filter((c) => c.active !== false).length})` },
    { id: 'has_debt', label: `Has Debt (${customers.filter((c) => Number(c.creditBalance || 0) > 0).length})` },
    { id: 'overdue', label: `Overdue (${stats.overdueCount})` },
    { id: 'top_buyers', label: 'Top Buyers' },
    { id: 'inactive', label: `Inactive (${customers.filter((c) => c.active === false).length})` },
  ];

  return (
    <div className="space-y-5">
      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-xs text-slate-500 font-medium">Total Customer Debt</div>
          <div className="text-xl font-bold font-mono text-red-600 mt-1">{formatKES(stats.totalReceivables)}</div>
        </div>
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-xs text-slate-500 font-medium">Overdue Accounts</div>
          <div className="text-xl font-bold font-mono text-amber-600 mt-1">{stats.overdueCount}</div>
        </div>
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-xs text-slate-500 font-medium">
            {loyaltyEnabled ? 'Total Loyalty Points Issued' : 'Registered Customers'}
          </div>
          <div className="text-xl font-bold font-mono text-blue-900 dark:text-blue-400 mt-1">
            {loyaltyEnabled ? `${stats.totalPoints.toLocaleString('en-KE')} pts` : customers.length}
          </div>
        </div>
      </div>

      {/* Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="relative flex-1 min-w-[220px] max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name, +254 phone, email or address..."
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-10 pr-4 py-2.5 text-sm min-h-[42px]"
          />
        </div>
        {canAddCustomer && (
          <button
            onClick={() => openModal()}
            className="inline-flex items-center gap-2 rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-4 py-2.5 text-xs font-semibold min-h-[42px]"
          >
            <UserPlus className="w-4 h-4" /> Add Customer
          </button>
        )}
      </div>

      {/* Filter Tabs */}
      <div className="flex flex-wrap gap-2">
        {filterChips.map((chip) => (
          <button
            key={chip.id}
            onClick={() => setFilter(chip.id)}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
              filter === chip.id
                ? 'bg-blue-900 text-white border-blue-900'
                : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            {chip.label}
          </button>
        ))}
      </div>

      {/* Table */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
              <tr>
                <th className="py-3 px-4">Customer</th>
                <th className="py-3 px-4">Contact</th>
                <th className="py-3 px-4 text-right">Total Spent</th>
                <th className="py-3 px-4 text-right">Limit / Debt</th>
                {loyaltyEnabled && <th className="py-3 px-4 text-right">Loyalty</th>}
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={loyaltyEnabled ? 6 : 5} className="py-10 text-center text-slate-500">
                    {customers.length === 0 ? (
                      <div className="space-y-3">
                        <p>No customers registered yet.</p>
                        {canAddCustomer && (
                          <button
                            onClick={() => openModal()}
                            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 text-white px-4 py-2 text-xs font-semibold"
                          >
                            <UserPlus className="w-4 h-4" /> Add your first customer
                          </button>
                        )}
                      </div>
                    ) : (
                      'No customers match the selected filter.'
                    )}
                  </td>
                </tr>
              ) : (
                filtered.map((c) => {
                  const overdueDays = getDaysOverdue(Number(c.creditBalance || 0), c.creditDueDate);
                  const isMasked = isReadOnlyInspect && !revealedIds[c.id];
                  return (
                    <tr key={c.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-slate-900 dark:text-white">{c.name}</span>
                          {c.active === false && (
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-600">
                              Inactive
                            </span>
                          )}
                          {overdueDays > 0 && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-300">
                              <AlertTriangle className="w-3 h-3" /> {overdueDays}d overdue
                            </span>
                          )}
                        </div>
                        {c.address && (
                          <div className="text-[11px] text-slate-500 truncate max-w-xs">
                            {isMasked ? maskSensitiveText(c.address) : c.address}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <div className="font-mono">{isMasked ? maskPhoneNumber(c.phone) : c.phone}</div>
                        {c.email && (
                          <div className="text-[11px] text-slate-500">
                            {isMasked ? '***@***' : c.email}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">{formatKES(c.totalSpent)}</td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        <div className={c.creditBalance > 0 ? 'font-bold text-red-600' : 'text-slate-500'}>
                          {formatKES(c.creditBalance)}
                        </div>
                        {Number(c.creditLimit || 0) > 0 && (
                          <div className="text-[10px] text-slate-400">Limit {formatKES(Number(c.creditLimit))}</div>
                        )}
                      </td>
                      {loyaltyEnabled && (
                        <td className="py-3 px-4 text-right font-mono text-green-700 dark:text-green-400 font-semibold">
                          {Number(c.loyaltyPoints || 0)} pts
                        </td>
                      )}
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {isMasked && (
                            <button
                              type="button"
                              onClick={() => {
                                setRevealTarget(c);
                                setRevealReason('');
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 px-2.5 py-1.5 font-semibold"
                            >
                              Reveal
                            </button>
                          )}
                          {c.creditBalance > 0 && canManageCustomers && (
                            <button
                              disabled={isReadOnlyInspect}
                              onClick={() => {
                                setDebtError(null);
                                setDebtCustomer(c);
                                setDebtAmount(String(c.creditBalance));
                                setDebtRef('');
                                setDebtNotes('');
                              }}
                              className="inline-flex items-center gap-1 rounded-lg bg-green-600 hover:bg-green-700 text-white px-2.5 py-1.5 font-semibold disabled:opacity-50"
                            >
                              <CreditCard className="w-3.5 h-3.5" /> Pay Debt
                            </button>
                          )}
                          <button
                            onClick={() => {
                              setProfileCustomerId(c.id);
                              setProfileTab('purchases');
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 font-semibold"
                          >
                            <Eye className="w-3.5 h-3.5" /> Profile
                          </button>
                          {canManageCustomers && (
                            <button
                              disabled={isReadOnlyInspect}
                              onClick={() => openModal(c)}
                              className="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 font-semibold disabled:opacity-50"
                            >
                              Edit
                            </button>
                          )}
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

      {/* Add / Edit Customer Modal */}
      {formOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">{editing ? 'Edit Customer' : 'Add Customer'}</h3>
              <button onClick={() => setFormOpen(false)} className="p-1 text-slate-400 hover:text-slate-600">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSave} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Full Name *</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Customer full name"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Kenyan Phone *</label>
                  <input
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="0712345678"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Credit Limit (KES)</label>
                  <input
                    type="number"
                    min={0}
                    value={creditLimit}
                    onChange={(e) => setCreditLimit(e.target.value)}
                    placeholder="0 = unlimited"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Email (Optional)</label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="customer@email.com"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Address / Estate</label>
                  <input
                    type="text"
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="e.g. Pipeline, Nairobi"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Notes</label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional notes..."
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              {editing && (
                <label className="flex items-center gap-2 text-xs font-semibold">
                  <input
                    type="checkbox"
                    checked={activeFlag}
                    onChange={(e) => setActiveFlag(e.target.checked)}
                  />
                  Customer Account Active
                </label>
              )}
              <SaveErrorBanner
                error={formError}
                retrying={saving}
                onRetry={() => void handleSave()}
                onDismiss={() => setFormError(null)}
              />
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setFormOpen(false)} className="px-3 py-2 text-xs">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-blue-900 text-white px-4 py-2 text-xs font-semibold disabled:opacity-60"
                >
                  {saving ? 'Saving...' : 'Save Customer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Pay Debt Modal */}
      {debtCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Debt Repayment</h3>
              <button onClick={() => setDebtCustomer(null)} className="p-1 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-950 p-3 text-xs space-y-1">
              <div className="font-semibold text-slate-900 dark:text-white">{debtCustomer.name}</div>
              <div className="text-slate-500">
                Outstanding Balance:{' '}
                <strong className="text-red-600 font-mono">{formatKES(debtCustomer.creditBalance)}</strong>
              </div>
            </div>
            <form onSubmit={handlePayDebt} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Amount Paying Now (KES)</label>
                <input
                  type="number"
                  required
                  min={1}
                  max={debtCustomer.creditBalance}
                  step="any"
                  value={debtAmount}
                  onChange={(e) => setDebtAmount(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                />
                <p className="text-[11px] text-slate-500 mt-1">Supports partial or full settlement.</p>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Payment Method</label>
                <select
                  value={debtMethod}
                  onChange={(e) => setDebtMethod(e.target.value as 'cash' | 'mpesa' | 'card')}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  <option value="mpesa">M-Pesa</option>
                  <option value="cash">Cash</option>
                  <option value="card">Card</option>
                </select>
              </div>
              {debtMethod === 'mpesa' && (
                <div>
                  <label className="block text-xs font-semibold mb-1">M-Pesa Confirmation Code *</label>
                  <input
                    type="text"
                    required
                    value={debtRef}
                    onChange={(e) => setDebtRef(e.target.value.toUpperCase())}
                    placeholder="e.g. UC48KL92MP"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono uppercase"
                  />
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold mb-1">Notes (Optional)</label>
                <input
                  type="text"
                  value={debtNotes}
                  onChange={(e) => setDebtNotes(e.target.value)}
                  placeholder="Optional reference or note"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>
              <SaveErrorBanner
                error={debtError}
                retrying={recordingDebt}
                onRetry={() => void handlePayDebt()}
                onDismiss={() => setDebtError(null)}
              />
              <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={() => setDebtCustomer(null)} className="px-3 py-2 text-xs">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={recordingDebt}
                  className="rounded-xl bg-green-600 hover:bg-green-700 text-white px-4 py-2 text-xs font-semibold disabled:opacity-60"
                >
                  {recordingDebt ? 'Recording...' : 'Record & Print Receipt'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Customer Profile Modal */}
      {profileCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
          <div className="w-full max-w-2xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 max-h-[90vh] flex flex-col">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white">{profileCustomer.name}</h3>
                  {profileCustomer.active === false ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-[11px] font-semibold">
                      <UserX className="w-3 h-3" /> Inactive
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-300 text-[11px] font-semibold">
                      <UserCheck className="w-3 h-3" /> Active
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs text-slate-500 mt-1">
                  <span className="inline-flex items-center gap-1 font-mono">
                    <Phone className="w-3.5 h-3.5" />{' '}
                    {isReadOnlyInspect && !revealedIds[profileCustomer.id]
                      ? maskPhoneNumber(profileCustomer.phone)
                      : profileCustomer.phone}
                  </span>
                  {profileCustomer.address && (
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5" />{' '}
                      {isReadOnlyInspect && !revealedIds[profileCustomer.id]
                        ? maskSensitiveText(profileCustomer.address)
                        : profileCustomer.address}
                    </span>
                  )}
                  {loyaltyEnabled && (
                    <span className="inline-flex items-center gap-1 font-semibold text-green-700 dark:text-green-400">
                      <Award className="w-3.5 h-3.5" /> {Number(profileCustomer.loyaltyPoints || 0)} Loyalty Points
                    </span>
                  )}
                </div>
                {profileCustomer.notes && (
                  <div className="mt-1.5 text-[11px] text-slate-500">
                    Notes:{' '}
                    {isReadOnlyInspect && !revealedIds[profileCustomer.id]
                      ? maskSensitiveText(profileCustomer.notes)
                      : profileCustomer.notes}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-2">
                {isReadOnlyInspect && !revealedIds[profileCustomer.id] && (
                  <button
                    type="button"
                    onClick={() => {
                      setRevealTarget(profileCustomer);
                      setRevealReason('');
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 px-3 py-2 text-xs font-semibold"
                  >
                    Reveal PII
                  </button>
                )}
                {business && (
                  <button
                    onClick={() => {
                      const masked = isReadOnlyInspect && !revealedIds[profileCustomer.id];
                      const safeCustomer: Customer = masked
                        ? {
                            ...profileCustomer,
                            phone: maskPhoneNumber(profileCustomer.phone),
                            email: profileCustomer.email ? '***@***' : '',
                            address: profileCustomer.address ? 'Hidden in support view' : '',
                            notes: profileCustomer.notes ? 'Hidden in support view' : '',
                          }
                        : profileCustomer;
                      exportCustomerStatementPDF({
                        customer: safeCustomer,
                        business,
                        sales: customerPurchases,
                        payments: customerPayments,
                      });
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Download className="w-3.5 h-3.5" /> Statement PDF
                  </button>
                )}
                <button
                  onClick={() => setProfileCustomerId(null)}
                  className="p-2 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3 text-xs">
              <div className="rounded-xl bg-slate-50 dark:bg-slate-950 p-3">
                <div className="text-slate-500">Total Spent</div>
                <div className="font-mono font-bold text-sm mt-0.5">{formatKES(profileCustomer.totalSpent)}</div>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-950 p-3">
                <div className="text-slate-500">Outstanding Debt</div>
                <div className="font-mono font-bold text-sm text-red-600 mt-0.5">
                  {formatKES(profileCustomer.creditBalance)}
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 dark:bg-slate-950 p-3">
                <div className="text-slate-500">Credit Limit</div>
                <div className="font-mono font-bold text-sm mt-0.5">
                  {Number(profileCustomer.creditLimit || 0) > 0
                    ? formatKES(Number(profileCustomer.creditLimit))
                    : 'No Limit Set'}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-2">
              <div className="flex gap-2">
                <button
                  onClick={() => setProfileTab('purchases')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                    profileTab === 'purchases'
                      ? 'bg-blue-900 text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <History className="w-3.5 h-3.5" /> Purchases ({customerPurchases.length})
                </button>
                <button
                  onClick={() => setProfileTab('payments')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold ${
                    profileTab === 'payments'
                      ? 'bg-blue-900 text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" /> Debt Payments ({customerPayments.length})
                </button>
              </div>
              {profileCustomer.creditBalance > 0 && canManageCustomers && (
                <button
                  onClick={() => {
                    setDebtCustomer(profileCustomer);
                    setDebtAmount(String(profileCustomer.creditBalance));
                  }}
                  className="inline-flex items-center gap-1 rounded-lg bg-green-600 text-white px-3 py-1.5 text-xs font-semibold"
                >
                  <CreditCard className="w-3.5 h-3.5" /> Pay Debt
                </button>
              )}
            </div>

            <div className="overflow-y-auto flex-1 min-h-[160px] divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {profileTab === 'purchases' ? (
                customerPurchases.length === 0 ? (
                  <p className="text-slate-500 py-8 text-center">No purchases recorded for this customer yet.</p>
                ) : (
                  customerPurchases.map((s) => (
                    <div key={s.id} className="py-2.5 flex items-center justify-between gap-3">
                      <div>
                        <div className="font-mono font-bold text-slate-900 dark:text-white">
                          {s.receiptNumber}{' '}
                          {s.status === 'voided' && (
                            <span className="text-[10px] text-red-600 uppercase">(VOIDED)</span>
                          )}
                        </div>
                        <div className="text-slate-500">
                          {new Date(s.clientTimestamp).toLocaleString('en-KE')} · {s.items.length} item(s)
                        </div>
                      </div>
                      <div className="text-right font-mono">
                        <div className="font-bold">{formatKES(s.totalAmount)}</div>
                        <div className="text-[11px] uppercase text-slate-500">{s.paymentMethod}</div>
                      </div>
                    </div>
                  ))
                )
              ) : customerPayments.length === 0 ? (
                <p className="text-slate-500 py-8 text-center">No debt repayments recorded yet.</p>
              ) : (
                customerPayments.map((p) => (
                  <div key={p.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div>
                      <div className="font-mono font-bold text-slate-900 dark:text-white">
                        {p.receiptNumber || p.id.slice(-6).toUpperCase()}
                      </div>
                      <div className="text-slate-500">
                        {p.createdAt?.toDate?.().toLocaleString('en-KE') || 'Synced'} ·{' '}
                        <span className="uppercase">{p.method}</span>
                        {p.mpesaRef ? ` (${p.mpesaRef})` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="font-mono font-bold text-green-600">{formatKES(p.amount)}</div>
                      {business && (
                        <button
                          onClick={() =>
                            exportDebtPaymentReceiptPDF({
                              payment: p,
                              previousBalance: Number(profileCustomer.creditBalance || 0) + Number(p.amount),
                              newBalance: Number(profileCustomer.creditBalance || 0),
                              business,
                              branch: activeBranch,
                              paperSize: business.settings.paperSize,
                            })
                          }
                          className="rounded-lg border border-slate-200 dark:border-slate-700 px-2 py-1 text-[11px] font-semibold"
                        >
                          Receipt
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
      {/* Support View PII Reveal Modal (B2) */}
      {revealTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">Reveal Customer Details</h3>
              <button type="button" onClick={() => setRevealTarget(null)} className="p-1 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Customer contact details and notes are masked in read-only support view. Enter a short support reason to reveal details for <strong>{revealTarget.name}</strong>. This action is logged to the business&apos;s Support Access Log.
            </p>
            <form onSubmit={handleRevealSubmit} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Reason for revealing *</label>
                <input
                  type="text"
                  required
                  minLength={3}
                  value={revealReason}
                  onChange={(e) => setRevealReason(e.target.value)}
                  placeholder="e.g. Investigating duplicate M-Pesa debt receipt"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setRevealTarget(null)}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={revealing}
                  className="rounded-xl bg-amber-600 hover:bg-amber-700 text-white px-4 py-2 text-xs font-semibold disabled:opacity-60"
                >
                  {revealing ? 'Logging...' : 'Reveal & Log Access'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
