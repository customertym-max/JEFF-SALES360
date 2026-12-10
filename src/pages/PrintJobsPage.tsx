import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Edit3,
  FileText,
  Loader2,
  Minus,
  Plus,
  Printer,
  Search,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/Toast';
import { SaveErrorBanner } from '../components/SaveErrorBanner';
import { ReceiptModal } from '../components/ReceiptModal';
import { editPrintJob, savePrintJob } from '../services/firestoreService';
import { handleSaveFailure, SaveErrorState } from '../utils/safeSave';
import { printJobSchema } from '../utils/validation';
import {
  Customer,
  CyberService,
  CyberSession,
  CyberStation,
  formatKES,
  PrintJob,
  Sale,
} from '../types';

export const PrintJobsPage: React.FC<{
  services: CyberService[];
  stations: CyberStation[];
  sessions: CyberSession[];
  customers: Customer[];
  printJobs: PrintJob[];
}> = ({ services, stations, sessions, customers, printJobs }) => {
  const {
    user,
    userProfile,
    business,
    branches,
    activeBranchId,
    member,
    permissions,
    adminViewBusinessId,
    isReadOnlyInspect,
  } = useAuth();
  const { showToast } = useToast();

  const isManagerOrOwner =
    member?.role === 'owner' || member?.role === 'manager' || !!adminViewBusinessId;
  const activeBranch = useMemo(
    () => branches.find((b) => b.id === activeBranchId) || branches[0],
    [branches, activeBranchId]
  );

  const canCollectMoney = !isReadOnlyInspect && (isManagerOrOwner || permissions.makeSales);

  // Quick presets from printing/copy/scan/typing services
  const printPresets = useMemo(() => {
    const active = services.filter((s) => s.active);
    const matching = active.filter((s) => {
      const cat = s.category.toLowerCase();
      const name = s.name.toLowerCase();
      return (
        cat.includes('print') ||
        cat.includes('copy') ||
        cat.includes('scan') ||
        cat.includes('typing') ||
        cat.includes('finish') ||
        name.includes('print') ||
        name.includes('copy') ||
        name.includes('scan')
      );
    });
    return matching.length > 0 ? matching : active.slice(0, 8);
  }, [services]);

  const activeSessions = useMemo(
    () =>
      sessions.filter(
        (s) =>
          (s.status === 'active' || s.status === 'paused') &&
          (!activeBranch || s.branchId === activeBranch.id)
      ),
    [sessions, activeBranch]
  );

  // Form state
  const [selectedServiceId, setSelectedServiceId] = useState('');
  const [jobType, setJobType] = useState('B/W Printing');
  const [pages, setPages] = useState(1);
  const [ratePerPage, setRatePerPage] = useState('10');
  const [stationId, setStationId] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [paymentMethod, setPaymentMethod] = useState<PrintJob['paymentMethod']>(
    canCollectMoney ? 'cash' : 'pending'
  );
  const [mpesaRef, setMpesaRef] = useState('');
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);

  // Receipt after paid print job
  const [receiptSale, setReceiptSale] = useState<Sale | null>(null);

  // History filter & Edit modal (Manager/Owner only)
  const [dateFilter, setDateFilter] = useState<'today' | '7d' | 'all'>('today');
  const [search, setSearch] = useState('');
  const [editingJob, setEditingJob] = useState<PrintJob | null>(null);
  const [editJobType, setEditJobType] = useState('');
  const [editPages, setEditPages] = useState('1');
  const [editRate, setEditRate] = useState('10');
  const [editMethod, setEditMethod] = useState<PrintJob['paymentMethod']>('cash');
  const [editNotes, setEditNotes] = useState('');
  const [editReason, setEditReason] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);
  const [formError, setFormError] = useState<SaveErrorState | null>(null);
  const [editError, setEditError] = useState<SaveErrorState | null>(null);

  const actorName = member?.name || userProfile?.name || user?.email || 'Staff';
  const branchIndex = useMemo(() => {
    if (!activeBranch) return 0;
    const idx = branches.findIndex((b) => b.id === activeBranch.id);
    return idx >= 0 ? idx : 0;
  }, [branches, activeBranch]);

  const todayStr = new Date().toISOString().slice(0, 10);

  // Attendants only see their own print jobs; Managers/Owners see branch-wide
  const visibleJobs = useMemo(() => {
    const branchJobs = printJobs.filter(
      (j) => !activeBranch || j.branchId === activeBranch.id
    );
    if (isManagerOrOwner) return branchJobs;
    return branchJobs.filter((j) => j.attendantUid === user?.uid);
  }, [printJobs, activeBranch, isManagerOrOwner, user?.uid]);

  const todaySummary = useMemo(() => {
    const todayJobs = visibleJobs.filter((j) => j.date === todayStr);
    const totalPages = todayJobs.reduce((s, j) => s + Number(j.pages || 0), 0);
    const totalRevenue = todayJobs.reduce((s, j) => s + Number(j.totalAmount || 0), 0);
    const byType = new Map<string, { pages: number; amount: number; count: number }>();
    for (const j of todayJobs) {
      const prev = byType.get(j.jobType) || { pages: 0, amount: 0, count: 0 };
      prev.pages += Number(j.pages || 0);
      prev.amount += Number(j.totalAmount || 0);
      prev.count += 1;
      byType.set(j.jobType, prev);
    }
    return {
      jobsCount: todayJobs.length,
      totalPages,
      totalRevenue,
      breakdown: Array.from(byType.entries()),
    };
  }, [visibleJobs, todayStr]);

  const filteredJobs = useMemo(() => {
    const q = search.trim().toLowerCase();
    const sevenDaysAgo = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
    return visibleJobs.filter((j) => {
      if (dateFilter === 'today' && j.date !== todayStr) return false;
      if (dateFilter === '7d' && j.date < sevenDaysAgo) return false;
      if (!q) return true;
      return (
        j.jobType.toLowerCase().includes(q) ||
        j.customerName.toLowerCase().includes(q) ||
        j.attendantName.toLowerCase().includes(q) ||
        j.notes.toLowerCase().includes(q)
      );
    });
  }, [visibleJobs, dateFilter, search, todayStr]);

  const computedTotal = Math.max(0, Math.round(pages * Number(ratePerPage || 0)));

  const handleSelectPreset = (srv: CyberService) => {
    setSelectedServiceId(srv.id);
    setJobType(srv.name);
    setRatePerPage(String(srv.price));
  };

  const handleSessionChange = (nextSessionId: string) => {
    setSessionId(nextSessionId);
    if (nextSessionId) {
      setPaymentMethod('session');
      const sess = activeSessions.find((s) => s.id === nextSessionId);
      if (sess) {
        setStationId(sess.stationId);
        if (sess.customerId) setCustomerId(sess.customerId);
      }
    } else if (paymentMethod === 'session') {
      setPaymentMethod(canCollectMoney ? 'cash' : 'pending');
    }
  };

  const handleSubmit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (isReadOnlyInspect || !business || !activeBranch || !user || submitting) return;
    setFormError(null);

    const parsed = printJobSchema.safeParse({
      jobType,
      pages,
      ratePerPage,
      notes,
    });
    if (!parsed.success) {
      showToast(parsed.error.issues[0]?.message || 'Check print job details.', 'error');
      return;
    }

    if (
      !canCollectMoney &&
      (paymentMethod === 'cash' || paymentMethod === 'mpesa' || paymentMethod === 'card')
    ) {
      showToast(
        'Cash/M-Pesa checkout requires Make Sales permission. Attach to an active session or save as Pending.',
        'error'
      );
      return;
    }
    if (paymentMethod === 'session' && !sessionId) {
      showToast('Select an active session to attach this print job to.', 'error');
      return;
    }
    if (paymentMethod === 'mpesa' && !mpesaRef.trim()) {
      showToast('Enter the M-Pesa transaction code.', 'error');
      return;
    }

    const chosenStation = stations.find((s) => s.id === stationId) || null;
    const chosenSession = activeSessions.find((s) => s.id === sessionId) || null;
    const chosenCustomer = customers.find((c) => c.id === customerId) || null;

    setSubmitting(true);
    try {
      const { sale } = await savePrintJob({
        businessId: business.id,
        branchId: activeBranch.id,
        station: chosenStation,
        session: chosenSession,
        customer: chosenCustomer,
        serviceId: selectedServiceId,
        jobType: parsed.data.jobType,
        pages: parsed.data.pages,
        ratePerPage: parsed.data.ratePerPage,
        paymentMethod,
        mpesaRef,
        notes: parsed.data.notes,
        branch: activeBranch,
        branchIndex,
        actorUid: user.uid,
        actorName,
        timezone: business.settings.businessTimezone,
      });

      showToast(
        paymentMethod === 'session'
          ? `Added ${parsed.data.pages} pages to ${chosenSession?.stationName} bill`
          : `Logged ${parsed.data.pages} pages (${formatKES(Math.round(parsed.data.pages * parsed.data.ratePerPage))})`,
        'success'
      );

      if (sale) {
        setReceiptSale(sale);
      }
      setPages(1);
      setMpesaRef('');
      setNotes('');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canCollectMoney || paymentMethod === 'session' || paymentMethod === 'pending',
        actionLabel: 'record print job',
        requiredPermission:
          paymentMethod === 'cash' || paymentMethod === 'mpesa' || paymentMethod === 'card'
            ? 'makeSales'
            : undefined,
        route: 'print-jobs-save',
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Could not record print job.',
      });
      setFormError(errState);
      showToast(errState.message, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const openEditModal = (job: PrintJob) => {
    setEditingJob(job);
    setEditJobType(job.jobType);
    setEditPages(String(job.pages));
    setEditRate(String(job.ratePerPage));
    setEditMethod(job.paymentMethod);
    setEditNotes(job.notes || '');
    setEditReason('');
    setEditError(null);
  };

  const handleSaveEdit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (isReadOnlyInspect || !business || !user || !editingJob || savingEdit) return;
    setEditError(null);
    const parsed = printJobSchema.safeParse({
      jobType: editJobType,
      pages: editPages,
      ratePerPage: editRate,
      notes: editNotes,
    });
    if (!parsed.success) {
      showToast(parsed.error.issues[0]?.message || 'Check edited values.', 'error');
      return;
    }
    if (editReason.trim().length < 3) {
      showToast('Enter an edit reason (at least 3 characters) for audit history.', 'error');
      return;
    }

    setSavingEdit(true);
    try {
      await editPrintJob({
        businessId: business.id,
        job: editingJob,
        jobType: parsed.data.jobType,
        pages: parsed.data.pages,
        ratePerPage: parsed.data.ratePerPage,
        paymentMethod: editMethod,
        notes: parsed.data.notes,
        editReason: editReason.trim(),
        actorUid: user.uid,
        actorName,
        timezone: business.settings.businessTimezone,
      });
      showToast('Print job updated and logged to audit trail', 'success');
      setEditingJob(null);
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: isManagerOrOwner,
        actionLabel: 'correct print job',
        route: 'print-jobs-edit',
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Could not update print job.',
      });
      setEditError(errState);
      showToast(errState.message, 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header + Daily Printer Counter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Print &amp; Photocopy Job Log
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Record every print, photocopy, scan, or lamination job cleanly and compare pages against your daily printer meter.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900 px-3.5 py-2">
            <div className="text-[10px] font-semibold uppercase text-blue-900 dark:text-blue-300">
              {isManagerOrOwner ? "Today's Pages Recorded" : 'Your Pages Today'}
            </div>
            <div className="text-lg font-extrabold font-mono text-blue-900 dark:text-white tabular-nums">
              {todaySummary.totalPages} pgs · {formatKES(todaySummary.totalRevenue)}
            </div>
          </div>
        </div>
      </div>

      {/* Breakdown Chips by Print Type Today */}
      {todaySummary.breakdown.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {todaySummary.breakdown.map(([type, stats]) => (
            <div
              key={type}
              className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-3 py-1.5 text-xs"
            >
              <span className="font-semibold text-slate-800 dark:text-slate-200">{type}:</span>{' '}
              <span className="font-mono font-bold text-blue-900 dark:text-blue-400">
                {stats.pages} pgs
              </span>{' '}
              <span className="text-slate-400">({formatKES(stats.amount)})</span>
            </div>
          ))}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Fast Print Job Logger */}
        <div className="lg:col-span-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-4 h-fit">
          <div className="flex items-center gap-2">
            <Printer className="w-4 h-4 text-blue-900 dark:text-blue-400" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Log Print / Copy Job
            </h3>
          </div>

          {/* Preset Quick Buttons */}
          {printPresets.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold text-slate-500">Quick Service Presets</div>
              <div className="flex flex-wrap gap-1.5">
                {printPresets.map((srv) => (
                  <button
                    key={srv.id}
                    type="button"
                    onClick={() => handleSelectPreset(srv)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                      selectedServiceId === srv.id && jobType === srv.name
                        ? 'bg-blue-900 border-blue-900 text-white'
                        : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    {srv.name} · {formatKES(srv.price)}
                  </button>
                ))}
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Job Type</label>
              <input
                type="text"
                required
                value={jobType}
                onChange={(e) => {
                  setJobType(e.target.value);
                  setSelectedServiceId('');
                }}
                placeholder="e.g. B/W Printing, Colour Printing, Photocopy"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm min-h-[42px]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Pages / Copies</label>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setPages((p) => Math.max(1, p - 1))}
                    className="w-10 h-10 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800"
                    aria-label="Decrease pages"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <input
                    type="number"
                    min={1}
                    max={50000}
                    required
                    value={pages}
                    onChange={(e) => setPages(Math.max(1, Number(e.target.value) || 1))}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-2 text-center text-sm font-mono font-bold min-h-[40px]"
                  />
                  <button
                    type="button"
                    onClick={() => setPages((p) => p + 1)}
                    className="w-10 h-10 rounded-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800"
                    aria-label="Increase pages"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Rate / Page (KES)</label>
                <input
                  type="number"
                  min={0}
                  step="1"
                  required
                  value={ratePerPage}
                  onChange={(e) => setRatePerPage(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono font-bold min-h-[40px]"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Link to Active Session</label>
                <select
                  value={sessionId}
                  onChange={(e) => handleSessionChange(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs min-h-[40px]"
                >
                  <option value="">Walk-in / Standalone</option>
                  {activeSessions.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.stationName} — {s.customerName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Station / Printer</label>
                <select
                  value={stationId}
                  onChange={(e) => setStationId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs min-h-[40px]"
                >
                  <option value="">Any Printer</option>
                  {stations
                    .filter((st) => st.active !== false)
                    .map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.name} ({st.type || 'PC'})
                      </option>
                    ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Customer (Optional)</label>
              <select
                value={customerId}
                onChange={(e) => setCustomerId(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs min-h-[40px]"
              >
                <option value="">Walk-in Customer</option>
                {customers
                  .filter((c) => c.active !== false)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.phone})
                    </option>
                  ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1.5">Billing / Payment</label>
              <div className="grid grid-cols-3 sm:grid-cols-5 gap-1.5">
                {(
                  [
                    ...(canCollectMoney
                      ? [
                          { id: 'cash' as const, label: 'Cash', disabled: false },
                          { id: 'mpesa' as const, label: 'M-Pesa', disabled: false },
                          { id: 'card' as const, label: 'Card', disabled: false },
                        ]
                      : []),
                    { id: 'session' as const, label: 'Session', disabled: !sessionId },
                    { id: 'pending' as const, label: 'Pending', disabled: false },
                  ]
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={opt.disabled}
                    onClick={() => setPaymentMethod(opt.id)}
                    className={`py-2 px-2 rounded-xl text-xs font-semibold border min-h-[40px] disabled:opacity-40 ${
                      paymentMethod === opt.id
                        ? 'bg-blue-900 border-blue-900 text-white'
                        : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {paymentMethod === 'mpesa' && (
              <div>
                <label className="block text-xs font-semibold mb-1">M-Pesa Reference</label>
                <input
                  type="text"
                  required
                  value={mpesaRef}
                  onChange={(e) => setMpesaRef(e.target.value.toUpperCase())}
                  placeholder="e.g. UC48KL92MP"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono uppercase"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold mb-1">Notes (Optional)</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. Double-sided CV, glossy paper..."
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
              />
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-slate-950 p-3 flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-400">
                Computed Total ({pages} × {formatKES(Number(ratePerPage || 0))})
              </span>
              <span className="text-lg font-extrabold font-mono text-green-600 tabular-nums">
                {formatKES(computedTotal)}
              </span>
            </div>

            <SaveErrorBanner
              error={formError}
              retrying={submitting}
              onRetry={() => void handleSubmit()}
              onDismiss={() => setFormError(null)}
            />

            <button
              type="submit"
              disabled={submitting || isReadOnlyInspect}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-green-600 hover:bg-green-700 text-white py-3 text-sm font-bold min-h-[46px] disabled:opacity-60"
            >
              {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
              {isReadOnlyInspect
                ? 'Read-Only Support View'
                : paymentMethod === 'session'
                ? 'Add to Session Bill'
                : paymentMethod === 'pending'
                ? 'Save Print Job (Pending)'
                : 'Record & Issue Receipt'}
            </button>
          </form>
        </div>

        {/* Right: Print Job History */}
        <div className="lg:col-span-7 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search print jobs, customer, staff..."
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-10 pr-4 py-2 text-xs min-h-[40px]"
              />
            </div>
            <div className="flex items-center gap-1">
              {(
                [
                  { id: 'today', label: 'Today' },
                  { id: '7d', label: 'Last 7 Days' },
                  { id: 'all', label: 'All' },
                ] as const
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setDateFilter(f.id)}
                  className={`px-3 py-2 rounded-xl text-xs font-semibold min-h-[38px] ${
                    dateFilter === f.id
                      ? 'bg-blue-900 text-white'
                      : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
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
                    <th className="py-3 px-3">Date / Staff</th>
                    <th className="py-3 px-3">Job Type</th>
                    <th className="py-3 px-3 text-right">Pages</th>
                    <th className="py-3 px-3 text-right">Total</th>
                    <th className="py-3 px-3">Payment</th>
                    {isManagerOrOwner && <th className="py-3 px-3 text-right">Audit / Edit</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredJobs.length === 0 ? (
                    <tr>
                      <td colSpan={isManagerOrOwner ? 6 : 5} className="py-10 text-center text-slate-500">
                        <FileText className="w-6 h-6 mx-auto mb-1 text-slate-400" />
                        No print jobs recorded for this filter.
                      </td>
                    </tr>
                  ) : (
                    filteredJobs.map((job) => (
                      <tr key={job.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="py-3 px-3">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {job.date}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {job.attendantName}
                            {job.stationName ? ` · ${job.stationName}` : ''}
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {job.jobType}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {job.customerName}
                            {job.notes ? ` · ${job.notes}` : ''}
                          </div>
                          {job.editReason && (
                            <div className="text-[10px] text-amber-600 dark:text-amber-400">
                              Edited by {job.editedByName}: {job.editReason}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-bold tabular-nums">
                          {job.pages} × {formatKES(job.ratePerPage)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono font-bold text-blue-900 dark:text-blue-400 tabular-nums">
                          {formatKES(job.totalAmount)}
                        </td>
                        <td className="py-3 px-3">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                              job.paymentMethod === 'pending'
                                ? 'bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-400'
                                : job.paymentMethod === 'session'
                                ? 'bg-blue-100 dark:bg-blue-950 text-blue-900 dark:text-blue-300'
                                : 'bg-green-100 dark:bg-green-950 text-green-700 dark:text-green-400'
                            }`}
                          >
                            {job.paymentMethod}
                          </span>
                        </td>
                        {isManagerOrOwner && (
                          <td className="py-3 px-3 text-right">
                            <button
                              type="button"
                              disabled={isReadOnlyInspect}
                              onClick={() => openEditModal(job)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
                            >
                              <Edit3 className="w-3 h-3" />
                              Edit
                            </button>
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      {/* MANAGER / OWNER EDIT PRINT JOB MODAL */}
      {editingJob && isManagerOrOwner && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Correct Print Job (Audit Logged)
              </h3>
              <button
                type="button"
                onClick={() => setEditingJob(null)}
                className="text-xs text-slate-500"
              >
                Close
              </button>
            </div>
            <form onSubmit={handleSaveEdit} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Job Type</label>
                <input
                  type="text"
                  required
                  value={editJobType}
                  onChange={(e) => setEditJobType(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Pages</label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={editPages}
                    onChange={(e) => setEditPages(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Rate / Page (KES)</label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={editRate}
                    onChange={(e) => setEditRate(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Payment Status</label>
                <select
                  value={editMethod}
                  onChange={(e) => setEditMethod(e.target.value as PrintJob['paymentMethod'])}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  <option value="cash">Cash</option>
                  <option value="mpesa">M-Pesa</option>
                  <option value="card">Card</option>
                  <option value="session">Session</option>
                  <option value="pending">Pending</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Notes</label>
                <input
                  type="text"
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">
                  Reason for Correction (Required)
                </label>
                <input
                  type="text"
                  required
                  value={editReason}
                  onChange={(e) => setEditReason(e.target.value)}
                  placeholder="e.g. Paper jam caused 3 spoiled pages"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <SaveErrorBanner
                error={editError}
                retrying={savingEdit}
                onRetry={() => void handleSaveEdit()}
                onDismiss={() => setEditError(null)}
              />
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingJob(null)}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-5 py-2 text-xs font-semibold min-h-[40px] disabled:opacity-60"
                >
                  {savingEdit ? 'Saving...' : 'Save Correction'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* RECEIPT MODAL */}
      {business && (
        <ReceiptModal
          sale={receiptSale}
          business={business}
          branch={activeBranch}
          onClose={() => setReceiptSale(null)}
        />
      )}
    </div>
  );
};
