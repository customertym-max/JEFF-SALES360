import React, { useMemo, useState } from 'react';
import {
  Archive,
  Bell,
  CalendarClock,
  CheckCircle2,
  Download,
  Edit2,
  FolderCog,
  Plus,
  Receipt,
  Repeat,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/Toast';
import {
  confirmRecurringExpense,
  deleteExpense,
  deleteRecurringExpense,
  saveExpense,
  saveRecurringExpense,
  updateBusinessSettings,
} from '../services/firestoreService';
import { SaveErrorBanner } from '../components/SaveErrorBanner';
import { exportCSV } from '../utils/pdfExport';
import { queueOfflinePhoto } from '../utils/offlineQueue';
import { handleSaveFailure, SaveErrorState } from '../utils/safeSave';
import {
  compressImageToDataUrl,
  expenseSchema,
  recurringExpenseSchema,
} from '../utils/validation';
import {
  DEFAULT_EXPENSE_CATEGORIES,
  Expense,
  formatKES,
  generateId,
  RecurringExpense,
} from '../types';

type DatePreset = 'today' | '7d' | '30d' | 'all' | 'custom';

function localTodayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export const ExpensesPage: React.FC<{
  expenses: Expense[];
  recurringExpenses?: RecurringExpense[];
}> = ({ expenses, recurringExpenses = [] }) => {
  const {
    business,
    branches,
    activeBranchId,
    user,
    member,
    permissions,
    isReadOnlyInspect,
    adminViewBusinessId,
  } = useAuth();
  const { showToast } = useToast();

  const isOwner = member?.role === 'owner' && !isReadOnlyInspect;
  const isManagerOrOwner = isOwner || member?.role === 'manager' || !!adminViewBusinessId;
  const canManage =
    !isReadOnlyInspect &&
    (member?.role === 'owner' || member?.role === 'manager' || permissions.manageExpenses);

  const [tab, setTab] = useState<'expenses' | 'recurring'>('expenses');
  const [branchScope, setBranchScope] = useState<'current' | 'all'>('current');
  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('all');
  const [datePreset, setDatePreset] = useState<DatePreset>('30d');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');

  // Add/Edit Expense Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingExpense, setEditingExpense] = useState<Expense | null>(null);
  const [category, setCategory] = useState(DEFAULT_EXPENSE_CATEGORIES[0]);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(localTodayStr());
  const [paymentMethod, setPaymentMethod] = useState<'cash' | 'mpesa' | 'bank' | 'card'>('cash');
  const [payee, setPayee] = useState('');
  const [notes, setNotes] = useState('');
  const [receiptUrl, setReceiptUrl] = useState('');
  const [savingExp, setSavingExp] = useState(false);

  // Delete confirmation modal
  const [deleteTarget, setDeleteTarget] = useState<Expense | null>(null);

  // Receipt Photo preview modal
  const [previewReceiptUrl, setPreviewReceiptUrl] = useState<string | null>(null);

  // Recurring Modal
  const [recModalOpen, setRecModalOpen] = useState(false);
  const [editingRec, setEditingRec] = useState<RecurringExpense | null>(null);
  const [recCategory, setRecCategory] = useState(DEFAULT_EXPENSE_CATEGORIES[0]);
  const [recAmount, setRecAmount] = useState('');
  const [recMethod, setRecMethod] = useState<'cash' | 'mpesa' | 'bank' | 'card'>('mpesa');
  const [recPayee, setRecPayee] = useState('');
  const [recNotes, setRecNotes] = useState('');
  const [recFreq, setRecFreq] = useState<'weekly' | 'monthly'>('monthly');
  const [recNextDue, setRecNextDue] = useState(localTodayStr());
  const [recActive, setRecActive] = useState(true);
  const [savingRec, setSavingRec] = useState(false);

  // Categories Manager Modal (manageExpenses)
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [renamingCat, setRenamingCat] = useState<{ orig: string; val: string } | null>(null);
  const [pageError, setPageError] = useState<SaveErrorState | null>(null);
  const [modalError, setModalError] = useState<SaveErrorState | null>(null);
  const [recError, setRecError] = useState<SaveErrorState | null>(null);

  const allCategories = useMemo(
    () => business?.settings.expenseCategories || DEFAULT_EXPENSE_CATEGORIES,
    [business]
  );
  const archivedCategories = useMemo(
    () => new Set(business?.settings.archivedExpenseCategories || []),
    [business]
  );
  const activeCategories = useMemo(
    () => allCategories.filter((c) => !archivedCategories.has(c)),
    [allCategories, archivedCategories]
  );

  const today = localTodayStr();

  const dueRecurring = useMemo(() => {
    return recurringExpenses.filter((r) => {
      if (!r.active) return false;
      if (branchScope === 'current' && r.branchId !== activeBranchId) return false;
      return r.nextDueDate <= today;
    });
  }, [recurringExpenses, branchScope, activeBranchId, today]);

  const filteredExpenses = useMemo(() => {
    const q = search.trim().toLowerCase();
    const now = new Date();
    const cutoffStr = (days: number) => {
      const d = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    };

    return expenses.filter((e) => {
      if (branchScope === 'current' && e.branchId !== activeBranchId) return false;
      if (catFilter !== 'all' && e.category !== catFilter) return false;

      if (datePreset === 'today' && e.date !== today) return false;
      if (datePreset === '7d' && e.date < cutoffStr(6)) return false;
      if (datePreset === '30d' && e.date < cutoffStr(29)) return false;
      if (datePreset === 'custom') {
        if (customFrom && e.date < customFrom) return false;
        if (customTo && e.date > customTo) return false;
      }

      if (!q) return true;
      return (
        e.category.toLowerCase().includes(q) ||
        (e.payee || '').toLowerCase().includes(q) ||
        e.notes.toLowerCase().includes(q) ||
        e.recordedByName.toLowerCase().includes(q)
      );
    });
  }, [expenses, branchScope, activeBranchId, catFilter, datePreset, customFrom, customTo, today, search]);

  const totalFiltered = useMemo(
    () => filteredExpenses.reduce((sum, e) => sum + Number(e.amount || 0), 0),
    [filteredExpenses]
  );

  const categoryTotals = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of filteredExpenses) {
      m.set(e.category, (m.get(e.category) || 0) + Number(e.amount || 0));
    }
    return Array.from(m.entries()).sort((a, b) => b[1] - a[1]);
  }, [filteredExpenses]);

  const openExpenseModal = (exp?: Expense) => {
    if (!canManage) return;
    setEditingExpense(exp || null);
    setCategory(exp?.category || activeCategories[0] || DEFAULT_EXPENSE_CATEGORIES[0]);
    setAmount(exp ? String(exp.amount) : '');
    setDate(exp?.date || localTodayStr());
    setPaymentMethod(exp?.paymentMethod || 'cash');
    setPayee(exp?.payee || '');
    setNotes(exp?.notes || '');
    setReceiptUrl(exp?.receiptUrl || '');
    setModalError(null);
    setModalOpen(true);
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const url = await compressImageToDataUrl(f, 1200, 0.72, 90000);
      setReceiptUrl(url);
      showToast('Receipt photo attached', 'success');
    } catch {
      showToast('Failed to process receipt photo', 'error');
    }
  };

  const submitExpense = async () => {
    if (!business || !activeBranchId || !user || savingExp || !canManage) return;
    setModalError(null);
    const parsed = expenseSchema.safeParse({
      category,
      amount: Number(amount || 0),
      date,
      paymentMethod,
      payee,
      notes,
    });
    if (!parsed.success) {
      showToast(parsed.error.issues[0]?.message || 'Check expense fields', 'error');
      return;
    }

    setSavingExp(true);
    const targetId = editingExpense?.id || generateId('exp');
    try {
      const offlineWithPhoto =
        typeof navigator !== 'undefined' &&
        !navigator.onLine &&
        Boolean(receiptUrl) &&
        receiptUrl !== editingExpense?.receiptUrl;

      await saveExpense(
        business.id,
        {
          id: targetId,
          branchId: editingExpense?.branchId || activeBranchId,
          category: parsed.data.category,
          amount: parsed.data.amount,
          date: parsed.data.date,
          paymentMethod: parsed.data.paymentMethod,
          payee: parsed.data.payee,
          notes: parsed.data.notes,
          receiptUrl: offlineWithPhoto ? editingExpense?.receiptUrl || '' : receiptUrl,
          recordedBy: editingExpense?.recordedBy || user.uid,
          recordedByName: editingExpense?.recordedByName || member?.name || user.email || 'Staff',
        },
        { uid: user.uid, name: member?.name || user.email || 'Staff' },
        {
          isUpdate: Boolean(editingExpense),
          actorRole: member?.role || 'unknown',
          previousExpense: editingExpense,
          timezone: business.settings.businessTimezone,
        }
      );

      if (offlineWithPhoto) {
        queueOfflinePhoto({
          collectionPath: `businesses/${business.id}/expenses`,
          docId: targetId,
          field: 'receiptUrl',
          dataUrl: receiptUrl,
        });
        showToast('Saved offline — receipt photo queued to sync automatically when online', 'info');
      } else {
        showToast(editingExpense ? 'Expense updated' : 'Expense recorded', 'success');
      }
      setModalOpen(false);
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManage,
        actionLabel: editingExpense ? 'edit expense' : 'record expense',
        requiredPermission: 'manageExpenses',
        route: 'expenses-save',
        path: `businesses/${business.id}/expenses/${targetId}`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Failed to save expense',
      });
      setModalError(errState);
      showToast(errState.message, 'error');
    } finally {
      setSavingExp(false);
    }
  };

  const handleSaveExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitExpense();
  };

  const handleConfirmDeleteExpense = async () => {
    if (!business || !user || !deleteTarget || !canManage) return;
    try {
      await deleteExpense(
        business.id,
        deleteTarget.id,
        {
          uid: user.uid,
          name: member?.name || user.email || 'Staff',
          summary: `${deleteTarget.category} ${formatKES(deleteTarget.amount)} (${deleteTarget.date})`,
        },
        { expense: deleteTarget, timezone: business.settings.businessTimezone }
      );
      showToast('Expense deleted', 'info');
      setDeleteTarget(null);
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManage,
        actionLabel: 'delete expense',
        requiredPermission: 'manageExpenses',
        route: 'expenses-delete',
        path: `businesses/${business.id}/expenses/${deleteTarget.id}`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Failed to delete expense',
      });
      setPageError(errState);
      showToast(errState.message, 'error');
    }
  };

  const openRecModal = (rec?: RecurringExpense) => {
    if (!canManage) return;
    setEditingRec(rec || null);
    setRecCategory(rec?.category || activeCategories[0] || DEFAULT_EXPENSE_CATEGORIES[0]);
    setRecAmount(rec ? String(rec.amount) : '');
    setRecMethod(rec?.paymentMethod || 'mpesa');
    setRecPayee(rec?.payee || '');
    setRecNotes(rec?.notes || '');
    setRecFreq(rec?.frequency || 'monthly');
    setRecNextDue(rec?.nextDueDate || localTodayStr());
    setRecActive(rec?.active ?? true);
    setRecError(null);
    setRecModalOpen(true);
  };

  const submitRecurring = async () => {
    if (!business || !activeBranchId || !user || savingRec || !canManage) return;
    setRecError(null);
    const parsed = recurringExpenseSchema.safeParse({
      category: recCategory,
      amount: Number(recAmount || 0),
      paymentMethod: recMethod,
      payee: recPayee,
      notes: recNotes,
      frequency: recFreq,
      nextDueDate: recNextDue,
    });
    if (!parsed.success) {
      showToast(parsed.error.issues[0]?.message || 'Check recurring schedule fields', 'error');
      return;
    }

    setSavingRec(true);
    try {
      await saveRecurringExpense(
        business.id,
        {
          id: editingRec?.id,
          branchId: editingRec?.branchId || activeBranchId,
          category: parsed.data.category,
          amount: parsed.data.amount,
          paymentMethod: parsed.data.paymentMethod,
          payee: parsed.data.payee,
          notes: parsed.data.notes,
          frequency: parsed.data.frequency,
          nextDueDate: parsed.data.nextDueDate,
          active: recActive,
          lastPostedDate: editingRec?.lastPostedDate || '',
          createdBy: editingRec?.createdBy || user.uid,
        },
        { isUpdate: Boolean(editingRec) }
      );
      showToast(editingRec ? 'Recurring expense updated' : 'Recurring expense scheduled', 'success');
      setRecModalOpen(false);
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManage,
        actionLabel: 'save recurring expense',
        requiredPermission: 'manageExpenses',
        route: 'expenses-recurring-save',
        path: `businesses/${business.id}/recurringExpenses`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Failed to save recurring expense',
      });
      setRecError(errState);
      showToast(errState.message, 'error');
    } finally {
      setSavingRec(false);
    }
  };

  const handleSaveRecurring = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitRecurring();
  };

  const handleConfirmDueRecurring = async (rec: RecurringExpense) => {
    if (!business || !user || !canManage) return;
    try {
      await confirmRecurringExpense({
        businessId: business.id,
        recurring: rec,
        actorUid: user.uid,
        actorName: member?.name || user.email || 'Staff',
        timezone: business.settings.businessTimezone,
      });
      showToast(`Recorded ${rec.category} (${formatKES(rec.amount)}) & advanced next due date`, 'success');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManage,
        actionLabel: 'record recurring expense',
        requiredPermission: 'manageExpenses',
        route: 'expenses-recurring-confirm',
        path: `businesses/${business.id}/expenses`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Failed to post recurring expense',
      });
      setPageError(errState);
      showToast(errState.message, 'error');
    }
  };

  const saveCategoriesSettings = async (nextList: string[], nextArchived: string[]) => {
    if (!business || !user || !canManage) return;
    try {
      await updateBusinessSettings(
        business.id,
        {
          settings: {
            ...business.settings,
            expenseCategories: nextList,
            archivedExpenseCategories: nextArchived,
          },
        },
        user.uid,
        member?.name || user.email || 'Owner'
      );
      showToast('Expense categories updated', 'success');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManage,
        actionLabel: 'update expense categories',
        requiredPermission: 'manageExpenses',
        route: 'expenses-categories',
        path: `businesses/${business.id}`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Failed to update categories',
      });
      setPageError(errState);
      showToast(errState.message, 'error');
    }
  };

  const handleExportCSV = () => {
    exportCSV(
      `Expenses_${today}.csv`,
      ['Date', 'Branch', 'Category', 'Payee', 'Method', 'Amount (KES)', 'Recorded By', 'Notes'],
      filteredExpenses.map((e) => [
        e.date,
        branches.find((b) => b.id === e.branchId)?.name || 'Main',
        e.category,
        e.payee || '-',
        (e.paymentMethod || 'cash').toUpperCase(),
        e.amount,
        e.recordedByName,
        e.notes || '',
      ])
    );
  };

  return (
    <div className="space-y-5">
      {/* Due Recurring Reminder Banner */}
      {dueRecurring.length > 0 && canManage && (
        <div className="rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 p-4 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-bold text-amber-900 dark:text-amber-200">
            <Bell className="w-4 h-4 text-amber-600" />
            {dueRecurring.length} Recurring Expense{dueRecurring.length === 1 ? '' : 's'} Due — Confirm Before Recording
          </div>
          <div className="space-y-2">
            {dueRecurring.map((rec) => (
              <div
                key={rec.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-900/50 px-3 py-2 text-xs"
              >
                <div>
                  <span className="font-bold text-slate-900 dark:text-white">{rec.category}</span> ·{' '}
                  <span className="font-mono font-semibold text-amber-700 dark:text-amber-400">
                    {formatKES(rec.amount)}
                  </span>{' '}
                  · {rec.payee || 'Scheduled'} (Due {rec.nextDueDate})
                </div>
                <button
                  onClick={() => void handleConfirmDueRecurring(rec)}
                  className="inline-flex items-center gap-1 rounded-lg bg-green-600 hover:bg-green-700 text-white px-3 py-1.5 font-semibold"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" /> Confirm & Record
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Top Navigation & Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
          <button
            onClick={() => setTab('expenses')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg ${
              tab === 'expenses' ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Expense Log ({filteredExpenses.length})
          </button>
          <button
            onClick={() => setTab('recurring')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg ${
              tab === 'recurring' ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            <Repeat className="w-3.5 h-3.5" /> Recurring ({recurringExpenses.length})
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canManage && (
            <button
              onClick={() => setCatModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold min-h-[40px]"
            >
              <FolderCog className="w-4 h-4" /> Categories
            </button>
          )}
          <button
            onClick={handleExportCSV}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold min-h-[40px]"
          >
            <Download className="w-4 h-4" /> Export CSV
          </button>
          {canManage && tab === 'recurring' && (
            <button
              onClick={() => openRecModal()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-4 py-2 text-xs font-semibold min-h-[40px]"
            >
              <CalendarClock className="w-4 h-4" /> Add Recurring
            </button>
          )}
          {canManage && tab === 'expenses' && (
            <button
              onClick={() => openExpenseModal()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-4 py-2 text-xs font-semibold min-h-[40px]"
            >
              <Plus className="w-4 h-4" /> Record Expense
            </button>
          )}
        </div>
      </div>

      <SaveErrorBanner error={pageError} onDismiss={() => setPageError(null)} />

      {tab === 'expenses' && (
        <>
          {/* Filters */}
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search payee, notes, staff..."
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3 py-2 text-xs"
                />
              </div>
              <select
                value={catFilter}
                onChange={(e) => setCatFilter(e.target.value)}
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
              >
                <option value="all">All Categories</option>
                {allCategories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <select
                value={datePreset}
                onChange={(e) => setDatePreset(e.target.value as DatePreset)}
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
              >
                <option value="today">Today</option>
                <option value="7d">Last 7 Days</option>
                <option value="30d">Last 30 Days</option>
                <option value="all">All Time</option>
                <option value="custom">Custom Range</option>
              </select>
              {isManagerOrOwner && branches.length > 1 ? (
                <select
                  value={branchScope}
                  onChange={(e) => setBranchScope(e.target.value as 'current' | 'all')}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                >
                  <option value="current">Current Branch Only</option>
                  <option value="all">All Branches</option>
                </select>
              ) : (
                <div className="flex items-center justify-end text-xs font-mono">
                  Total:{' '}
                  <strong className="ml-1.5 text-sm text-slate-900 dark:text-white">{formatKES(totalFiltered)}</strong>
                </div>
              )}
            </div>

            {datePreset === 'custom' && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span>From:</span>
                <input
                  type="date"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                />
                <span>To:</span>
                <input
                  type="date"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                  className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5"
                />
              </div>
            )}

            {/* Category Totals Summary Strip */}
            {categoryTotals.length > 0 && (
              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800 text-[11px]">
                <span className="font-bold text-slate-700 dark:text-slate-300">
                  Total ({formatKES(totalFiltered)}):
                </span>
                {categoryTotals.slice(0, 6).map(([cat, val]) => (
                  <span
                    key={cat}
                    className="rounded-lg bg-slate-100 dark:bg-slate-800 px-2.5 py-1 text-slate-700 dark:text-slate-300 font-medium"
                  >
                    {cat}: <strong className="font-mono">{formatKES(val)}</strong>
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Expenses Table */}
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                  <tr>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4">Category</th>
                    <th className="py-3 px-4">Payee & Notes</th>
                    <th className="py-3 px-4">Method</th>
                    <th className="py-3 px-4">Recorded By</th>
                    <th className="py-3 px-4 text-right">Amount</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredExpenses.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-slate-500">
                        No expenses match the selected filters.
                      </td>
                    </tr>
                  ) : (
                    filteredExpenses.map((exp) => (
                      <tr key={exp.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="py-3 px-4 font-mono">{exp.date}</td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900 dark:text-white">{exp.category}</div>
                          {branchScope === 'all' && (
                            <div className="text-[10px] text-slate-400">
                              {branches.find((b) => b.id === exp.branchId)?.name || 'Main'}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-slate-600 dark:text-slate-400">
                          {exp.payee && <div className="font-semibold text-slate-800 dark:text-slate-200">{exp.payee}</div>}
                          <div>{exp.notes || '-'}</div>
                          {exp.receiptUrl && (
                            <button
                              type="button"
                              onClick={() => setPreviewReceiptUrl(exp.receiptUrl)}
                              className="mt-1 inline-flex items-center gap-1 text-blue-900 dark:text-blue-400 underline font-semibold"
                            >
                              <Receipt className="w-3 h-3" /> View Receipt Photo
                            </button>
                          )}
                        </td>
                        <td className="py-3 px-4 uppercase font-mono">{exp.paymentMethod || 'cash'}</td>
                        <td className="py-3 px-4">{exp.recordedByName}</td>
                        <td className="py-3 px-4 text-right font-mono font-bold text-slate-900 dark:text-white">
                          {formatKES(exp.amount)}
                        </td>
                        <td className="py-3 px-4 text-right">
                          {canManage && (
                            <div className="inline-flex items-center gap-1">
                              <button
                                onClick={() => openExpenseModal(exp)}
                                className="p-1.5 text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                                title="Edit expense"
                              >
                                <Edit2 className="w-4 h-4" />
                              </button>
                              <button
                                onClick={() => setDeleteTarget(exp)}
                                className="p-1.5 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 rounded-lg"
                                title="Delete expense"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {tab === 'recurring' && (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                <tr>
                  <th className="py-3 px-4">Category & Payee</th>
                  <th className="py-3 px-4">Frequency</th>
                  <th className="py-3 px-4">Next Due Date</th>
                  <th className="py-3 px-4">Method</th>
                  <th className="py-3 px-4 text-right">Amount</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {recurringExpenses.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-500">
                      No recurring expenses scheduled yet (e.g. monthly rent, Wi-Fi, salaries).
                    </td>
                  </tr>
                ) : (
                  recurringExpenses.map((r) => (
                    <tr key={r.id}>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900 dark:text-white">
                          {r.category}{' '}
                          {!r.active && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-500">
                              Paused
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500">{r.payee || r.notes || '-'}</div>
                      </td>
                      <td className="py-3 px-4 uppercase font-semibold">{r.frequency}</td>
                      <td className="py-3 px-4 font-mono">
                        <span className={r.active && r.nextDueDate <= today ? 'font-bold text-amber-600' : ''}>
                          {r.nextDueDate}
                        </span>
                      </td>
                      <td className="py-3 px-4 uppercase font-mono">{r.paymentMethod}</td>
                      <td className="py-3 px-4 text-right font-mono font-bold">{formatKES(r.amount)}</td>
                      <td className="py-3 px-4 text-right">
                        {canManage && (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              onClick={() => void handleConfirmDueRecurring(r)}
                              className="rounded-lg bg-green-600 text-white px-2.5 py-1.5 font-semibold"
                            >
                              Record Now
                            </button>
                            <button
                              onClick={() => openRecModal(r)}
                              className="p-1.5 text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg"
                            >
                              <Edit2 className="w-4 h-4" />
                            </button>
                            {business && user && (
                              <button
                                onClick={() => {
                                  if (!canManage) return;
                                  void deleteRecurringExpense(business.id, r.id).catch(async (err) => {
                                    const errState = await handleSaveFailure({
                                      err,
                                      uiAllowed: canManage,
                                      actionLabel: 'delete recurring expense',
                                      requiredPermission: 'manageExpenses',
                                      route: 'expenses-recurring-delete',
                                      path: `businesses/${business.id}/recurringExpenses/${r.id}`,
                                      uid: user.uid,
                                      member,
                                      business,
                                      fallbackMessage: 'Failed to delete recurring expense',
                                    });
                                    setPageError(errState);
                                    showToast(errState.message, 'error');
                                  });
                                }}
                                className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Add / Edit Expense Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">{editingExpense ? 'Edit Expense' : 'Record Branch Expense'}</h3>
              <button onClick={() => setModalOpen(false)} className="p-1 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveExpense} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Category *</label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  >
                    {Array.from(new Set([...activeCategories, category])).map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Payment Method</label>
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value as 'cash' | 'mpesa' | 'bank' | 'card')}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  >
                    <option value="cash">Cash</option>
                    <option value="mpesa">M-Pesa</option>
                    <option value="bank">Bank</option>
                    <option value="card">Card</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Amount (KES) *</label>
                  <input
                    type="number"
                    min={1}
                    step="any"
                    required
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Date *</label>
                  <input
                    type="date"
                    required
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Payee / Paid To (Optional)</label>
                <input
                  type="text"
                  value={payee}
                  onChange={(e) => setPayee(e.target.value)}
                  placeholder="e.g. Kenya Power, Landlord, Safaricom"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Notes</label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Optional description or receipt code..."
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Receipt Photo (Optional)</label>
                <div className="flex items-center gap-3">
                  <input type="file" accept="image/*" onChange={(e) => void handleUpload(e)} className="text-xs flex-1" />
                  {receiptUrl && (
                    <button
                      type="button"
                      onClick={() => setReceiptUrl('')}
                      className="text-xs text-red-600 font-semibold"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
              <SaveErrorBanner
                error={modalError}
                onRetry={() => void submitExpense()}
                onDismiss={() => setModalError(null)}
                retrying={savingExp}
              />
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-3 py-2 text-xs">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingExp}
                  className="rounded-xl bg-blue-900 text-white px-4 py-2 text-xs font-semibold disabled:opacity-60"
                >
                  {savingExp ? 'Saving...' : 'Save Expense'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Expense Confirm Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <h3 className="text-base font-bold text-red-600">Delete Expense?</h3>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Remove <strong>{deleteTarget.category}</strong> ({formatKES(deleteTarget.amount)} on {deleteTarget.date})?
              This action is recorded in the audit log.
            </p>
            <div className="flex justify-end gap-2">
              <button onClick={() => setDeleteTarget(null)} className="px-3 py-2 text-xs">
                Cancel
              </button>
              <button
                onClick={() => void handleConfirmDeleteExpense()}
                className="rounded-xl bg-red-600 text-white px-4 py-2 text-xs font-semibold"
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Receipt Photo Preview Modal */}
      {previewReceiptUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold">Expense Receipt Photo</h3>
              <button onClick={() => setPreviewReceiptUrl(null)} className="p-1 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-[70vh] overflow-auto flex justify-center bg-slate-100 dark:bg-slate-950 rounded-xl p-2">
              <img src={previewReceiptUrl} alt="Expense receipt" className="max-w-full rounded-lg object-contain" />
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Recurring Expense Modal */}
      {recModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">
                {editingRec ? 'Edit Recurring Expense' : 'Schedule Recurring Expense'}
              </h3>
              <button onClick={() => setRecModalOpen(false)} className="p-1 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveRecurring} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Category</label>
                  <select
                    value={recCategory}
                    onChange={(e) => setRecCategory(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  >
                    {activeCategories.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Frequency</label>
                  <select
                    value={recFreq}
                    onChange={(e) => setRecFreq(e.target.value as 'weekly' | 'monthly')}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  >
                    <option value="monthly">Monthly</option>
                    <option value="weekly">Weekly</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Amount (KES)</label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={recAmount}
                    onChange={(e) => setRecAmount(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Next Due Date</label>
                  <input
                    type="date"
                    required
                    value={recNextDue}
                    onChange={(e) => setRecNextDue(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Method</label>
                  <select
                    value={recMethod}
                    onChange={(e) => setRecMethod(e.target.value as 'cash' | 'mpesa' | 'bank' | 'card')}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  >
                    <option value="mpesa">M-Pesa</option>
                    <option value="bank">Bank</option>
                    <option value="cash">Cash</option>
                    <option value="card">Card</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Payee</label>
                  <input
                    type="text"
                    value={recPayee}
                    onChange={(e) => setRecPayee(e.target.value)}
                    placeholder="Landlord, ISP..."
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <input
                type="text"
                value={recNotes}
                onChange={(e) => setRecNotes(e.target.value)}
                placeholder="Notes (optional)"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
              />
              {editingRec && (
                <label className="flex items-center gap-2 text-xs font-semibold">
                  <input type="checkbox" checked={recActive} onChange={(e) => setRecActive(e.target.checked)} />
                  Schedule Active
                </label>
              )}
              <SaveErrorBanner
                error={recError}
                onRetry={() => void submitRecurring()}
                onDismiss={() => setRecError(null)}
                retrying={savingRec}
              />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setRecModalOpen(false)} className="px-3 py-2 text-xs">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingRec}
                  className="rounded-xl bg-blue-900 text-white px-4 py-2 text-xs font-semibold"
                >
                  {savingRec ? 'Saving...' : 'Save Schedule'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Categories Manager Modal */}
      {catModalOpen && canManage && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Manage Expense Categories</h3>
              <button onClick={() => setCatModalOpen(false)} className="p-1 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                value={newCatName}
                onChange={(e) => setNewCatName(e.target.value)}
                placeholder="New category name..."
                className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
              />
              <button
                onClick={() => {
                  const trimmed = newCatName.trim();
                  if (!trimmed || allCategories.includes(trimmed)) return;
                  void saveCategoriesSettings([...allCategories, trimmed], Array.from(archivedCategories));
                  setNewCatName('');
                }}
                className="rounded-xl bg-blue-900 text-white px-3 py-2 text-xs font-semibold"
              >
                Add
              </button>
            </div>
            <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {allCategories.map((cat) => {
                const isArchived = archivedCategories.has(cat);
                const isRenaming = renamingCat?.orig === cat;
                return (
                  <div key={cat} className="py-2 flex items-center justify-between gap-2">
                    {isRenaming ? (
                      <div className="flex items-center gap-1.5 flex-1">
                        <input
                          type="text"
                          value={renamingCat.val}
                          onChange={(e) => setRenamingCat({ orig: cat, val: e.target.value })}
                          className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2 py-1 text-xs"
                        />
                        <button
                          onClick={() => {
                            const nextVal = renamingCat.val.trim();
                            if (!nextVal) return;
                            const nextCats = allCategories.map((c) => (c === cat ? nextVal : c));
                            const nextArch = Array.from(archivedCategories).map((c) => (c === cat ? nextVal : c));
                            void saveCategoriesSettings(nextCats, nextArch);
                            setRenamingCat(null);
                          }}
                          className="text-green-600 font-semibold"
                        >
                          Save
                        </button>
                      </div>
                    ) : (
                      <span className={isArchived ? 'line-through text-slate-400' : 'font-medium'}>{cat}</span>
                    )}
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => setRenamingCat({ orig: cat, val: cat })}
                        className="p-1 text-slate-500 hover:text-slate-800"
                        title="Rename category"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={() => {
                          const nextArch = new Set(archivedCategories);
                          if (isArchived) nextArch.delete(cat);
                          else nextArch.add(cat);
                          void saveCategoriesSettings(allCategories, Array.from(nextArch));
                        }}
                        className="p-1 text-slate-500 hover:text-amber-600"
                        title={isArchived ? 'Restore category' : 'Archive category'}
                      >
                        {isArchived ? <RotateCcw className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
