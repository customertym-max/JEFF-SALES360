import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FileSpreadsheet,
  FileText,
  Loader2,
  RefreshCw,
  Search,
  WifiOff,
  Wrench,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { useToast } from '../components/Toast';
import { ReceiptModal } from '../components/ReceiptModal';
import {
  fetchAuditLogsFiltered,
  fetchDailyClosingReports,
  fetchDailyProductStatsRange,
  fetchDailyStaffStatsRange,
  fetchDailyStatsRange,
  rebuildBusinessSummaries,
} from '../services/firestoreService';
import {
  AuditLog,
  DailyClosingReport,
  DailyProductStat,
  DailyStaffStat,
  DailyStat,
  DatePresetId,
  ReportId,
  Sale,
} from '../types';
import { exportBrandedReportPDF, exportCSV } from '../utils/pdfExport';
import {
  aggregateDailyStats,
  DEFAULT_BUSINESS_TIMEZONE,
  getBusinessDateISO,
  resolveDateRangePreset,
} from '../utils/reporting';
import { handleSaveFailure } from '../utils/safeSave';
import {
  REPORT_CATALOG,
  ReportExportPayload,
  ReportsPageProps,
  SharedReportContext,
} from './reports/reportTypes';
import { CoreReportsSection } from './reports/CoreReportsSection';
import { OperationsReportsSection } from './reports/OperationsReportsSection';
import { VerticalReportsSection } from './reports/VerticalReportsSection';
import { DailyClosingSection } from './reports/DailyClosingSection';

export const ReportsPage: React.FC<ReportsPageProps> = ({
  products,
  customers,
  suppliers,
  purchases,
  debtPayments,
  supplierPayments,
  expenses,
  cashierShifts,
  cyberStations,
  cyberSessions,
  cyberPackages,
  cyberVouchers,
  walletTransactions,
  printJobs,
  attendance,
  members,
  staffHR,
  payrollNotes,
  stockMovements,
  sales,
  initialReport,
  initialPreset,
  deepLinkKey,
}) => {
  const {
    user,
    business,
    member,
    branches,
    activeBranchId,
    permissions,
    isReadOnlyInspect,
    adminViewBusinessId,
  } = useAuth();
  const { isOnline } = useOnlineStatus();
  const { showToast } = useToast();

  const isOwner = member?.role === 'owner' || !!adminViewBusinessId;
  const canRebuildSummaries = !isReadOnlyInspect && member?.role === 'owner';
  const isManagerOrOwner = isOwner || member?.role === 'manager';
  const canAccessReports = isManagerOrOwner || permissions.viewReports;
  const timezone = business?.settings.businessTimezone || DEFAULT_BUSINESS_TIMEZONE;
  const isSupermarket = business?.type === 'supermarket';
  const isCyber = business?.type === 'cyber' || Boolean(business?.settings.cyberEnabled);

  const [activeReport, setActiveReport] = useState<ReportId>(initialReport || 'sales_summary');
  const [preset, setPreset] = useState<DatePresetId>(initialPreset || 'today');
  const [customStart, setCustomStart] = useState(() => getBusinessDateISO(new Date(), timezone));
  const [customEnd, setCustomEnd] = useState(() => getBusinessDateISO(new Date(), timezone));
  const [selectedBranchId, setSelectedBranchId] = useState<string>(activeBranchId || branches[0]?.id || '');
  const [searchQuery, setSearchQuery] = useState('');

  const [loading, setLoading] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<string>('-');
  const [dailyStats, setDailyStats] = useState<DailyStat[]>([]);
  const [prevDailyStats, setPrevDailyStats] = useState<DailyStat[]>([]);
  const [productStats, setProductStats] = useState<DailyProductStat[]>([]);
  const [staffStats, setStaffStats] = useState<DailyStaffStat[]>([]);
  const [closingReports, setClosingReports] = useState<DailyClosingReport[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);

  const [inspectSale, setInspectSale] = useState<Sale | null>(null);
  const [exportPayload, setExportPayload] = useState<ReportExportPayload | null>(null);

  const [rebuildOpen, setRebuildOpen] = useState(false);
  const [rebuilding, setRebuilding] = useState(false);
  const [rebuildPct, setRebuildPct] = useState(0);
  const [rebuildMsg, setRebuildMsg] = useState('');

  useEffect(() => {
    if (initialReport) setActiveReport(initialReport);
    if (initialPreset) setPreset(initialPreset);
  }, [initialReport, initialPreset, deepLinkKey]);

  useEffect(() => {
    if (!isOwner && selectedBranchId === 'ALL') {
      setSelectedBranchId(activeBranchId || branches[0]?.id || '');
    } else if (!selectedBranchId && (activeBranchId || branches[0]?.id)) {
      setSelectedBranchId(activeBranchId || branches[0]?.id || '');
    }
  }, [isOwner, activeBranchId, branches, selectedBranchId]);

  const dateRange = useMemo(
    () => resolveDateRangePreset(preset, timezone, customStart, customEnd),
    [preset, timezone, customStart, customEnd]
  );

  const visibleCatalog = useMemo(
    () =>
      REPORT_CATALOG.filter((item) => {
        if (item.ownerOnly && !isOwner) return false;
        if (item.section === 'Supermarket' && !isSupermarket) return false;
        if (item.section === 'Cyber Cafe' && !isCyber) return false;
        return true;
      }),
    [isOwner, isSupermarket, isCyber]
  );

  const loadReportData = useCallback(async () => {
    if (!business?.id || !canAccessReports || !selectedBranchId) return;
    setLoading(true);
    try {
      const [dCur, dPrev, pCur, sCur, closings] = await Promise.all([
        fetchDailyStatsRange({
          businessId: business.id,
          branchId: selectedBranchId,
          startDate: dateRange.startDate,
          endDate: dateRange.endDate,
        }),
        fetchDailyStatsRange({
          businessId: business.id,
          branchId: selectedBranchId,
          startDate: dateRange.prevStartDate,
          endDate: dateRange.prevEndDate,
        }),
        fetchDailyProductStatsRange({
          businessId: business.id,
          branchId: selectedBranchId,
          startDate: dateRange.startDate,
          endDate: dateRange.endDate,
        }),
        fetchDailyStaffStatsRange({
          businessId: business.id,
          branchId: selectedBranchId,
          startDate: dateRange.startDate,
          endDate: dateRange.endDate,
        }),
        fetchDailyClosingReports({
          businessId: business.id,
          branchId: selectedBranchId,
          maxRows: 60,
        }),
      ]);
      setDailyStats(dCur);
      setPrevDailyStats(dPrev);
      setProductStats(pCur);
      setStaffStats(sCur);
      setClosingReports(closings);
      setLastUpdated(new Date().toLocaleTimeString('en-KE'));
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canAccessReports,
        actionLabel: 'view reports',
        requiredPermission: 'viewReports',
        route: 'reports-load',
        operationType: 'list',
        uid: user?.uid,
        member,
        business,
        fallbackMessage: 'Could not load report summaries.',
      });
      showToast(errState.message, 'error');
    } finally {
      setLoading(false);
    }
  }, [business, member, user?.uid, canAccessReports, selectedBranchId, dateRange, showToast]);

  useEffect(() => {
    void loadReportData();
  }, [loadReportData]);

  // Lazy load audit logs only when viewing Audit Log (owner) or Price Change History (manager/owner)
  useEffect(() => {
    if (!business?.id) return;
    const needsAudit =
      (activeReport === 'audit_log' && isOwner) ||
      (activeReport === 'sm_price_changes' && isManagerOrOwner);
    if (!needsAudit) return;
    let active = true;
    fetchAuditLogsFiltered({ businessId: business.id, maxRows: 300 })
      .then((rows) => {
        if (active) setAuditLogs(rows);
      })
      .catch(() => {
        // ignore offline errors
      });
    return () => {
      active = false;
    };
  }, [business?.id, activeReport, isOwner, isManagerOrOwner]);

  const handleRebuildSummaries = async () => {
    if (!business || !user || !canRebuildSummaries || rebuilding) return;
    setRebuilding(true);
    setRebuildPct(5);
    setRebuildMsg('Starting summary rebuild...');
    try {
      const res = await rebuildBusinessSummaries({
        businessId: business.id,
        timezone,
        actorUid: user.uid,
        actorName: member?.name || user.email || 'Owner',
        onProgress: (pct, message) => {
          setRebuildPct(pct);
          setRebuildMsg(message);
        },
      });
      showToast(
        `Rebuilt ${res.dailyDocs} daily, ${res.productDocs} product & ${res.staffDocs} staff summaries.`,
        'success'
      );
      setRebuildOpen(false);
      await loadReportData();
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: isOwner,
        actionLabel: 'rebuild report summaries',
        route: 'reports-rebuild',
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Summary rebuild failed.',
      });
      showToast(errState.message, 'error');
    } finally {
      setRebuilding(false);
    }
  };

  const selectedBranchLabel = useMemo(() => {
    if (selectedBranchId === 'ALL') return 'All Branches';
    return branches.find((b) => b.id === selectedBranchId)?.name || 'Main Branch';
  }, [selectedBranchId, branches]);

  const totals = useMemo(() => aggregateDailyStats(dailyStats), [dailyStats]);
  const prevTotals = useMemo(() => aggregateDailyStats(prevDailyStats), [prevDailyStats]);

  if (!business || !canAccessReports) {
    return (
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 text-center text-sm text-slate-500">
        You do not have permission to view Reports. Ask your business owner to enable &quot;View Reports&quot;.
      </div>
    );
  }

  const ctx: SharedReportContext = {
    business,
    branches,
    selectedBranchId,
    selectedBranchLabel,
    timezone,
    isOwner,
    isOnline,
    dateRange,
    searchQuery,
    dailyStats,
    prevDailyStats,
    productStats,
    staffStats,
    closingReports,
    auditLogs,
    totals,
    prevTotals,
    onInspectSale: setInspectSale,
    onRegisterExport: setExportPayload,
    onRefreshClosingReports: async () => {
      const rows = await fetchDailyClosingReports({
        businessId: business.id,
        branchId: selectedBranchId,
        maxRows: 60,
      });
      setClosingReports(rows);
    },
  };

  const handleExportPDF = () => {
    if (!exportPayload) return;
    exportBrandedReportPDF({
      title: exportPayload.title,
      subtitle: exportPayload.subtitle,
      business,
      branchLabel: selectedBranchLabel,
      dateRangeLabel: dateRange.label,
      generatedByName: member?.name || user?.email || 'Staff',
      columns: exportPayload.columns,
      rows: exportPayload.rows,
      summaryCards: exportPayload.summaryCards,
      orientation: exportPayload.orientation,
      filename: `${exportPayload.filenameBase}_${dateRange.startDate}.pdf`,
    });
  };

  const handleExportCSV = () => {
    if (!exportPayload) return;
    exportCSV(
      `${exportPayload.filenameBase}_${dateRange.startDate}.csv`,
      exportPayload.columns,
      exportPayload.rows
    );
  };

  const sectionsOrder = Array.from(new Set(visibleCatalog.map((c) => c.section)));

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">Reports &amp; Analytics</h2>
          <p className="text-xs text-slate-500 font-mono">
            Business day timezone: {timezone} · Last updated: {lastUpdated}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadReportData()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[38px]"
          >
            {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
            Refresh
          </button>

          {canRebuildSummaries && (
            <button
              type="button"
              onClick={() => setRebuildOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[38px]"
            >
              <Wrench className="w-3.5 h-3.5 text-blue-900 dark:text-blue-400" />
              Rebuild Summaries
            </button>
          )}

          <button
            type="button"
            disabled={!exportPayload}
            onClick={handleExportPDF}
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-3.5 py-2 text-xs font-semibold min-h-[38px] disabled:opacity-50"
          >
            <FileText className="w-3.5 h-3.5" />
            Export PDF
          </button>

          <button
            type="button"
            disabled={!exportPayload}
            onClick={handleExportCSV}
            className="inline-flex items-center gap-1.5 rounded-xl bg-green-600 hover:bg-green-700 text-white px-3.5 py-2 text-xs font-semibold min-h-[38px] disabled:opacity-50"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Offline warning */}
      {!isOnline && (
        <div className="rounded-xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 px-4 py-2.5 text-xs text-amber-900 dark:text-amber-200 flex items-center gap-2">
          <WifiOff className="w-4 h-4 shrink-0" />
          Offline — showing cached data; totals may be incomplete until online sync finishes.
        </div>
      )}

      {/* Filter Bar */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 items-end">
        <div className="lg:col-span-4">
          <label className="block text-[11px] font-semibold text-slate-500 mb-1">Report View</label>
          <select
            value={activeReport}
            onChange={(e) => setActiveReport(e.target.value as ReportId)}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-semibold min-h-[38px]"
          >
            {sectionsOrder.map((sec) => (
              <optgroup key={sec} label={sec}>
                {visibleCatalog
                  .filter((c) => c.section === sec)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </div>

        <div className="lg:col-span-3">
          <label className="block text-[11px] font-semibold text-slate-500 mb-1">Date Range</label>
          <select
            value={preset}
            onChange={(e) => setPreset(e.target.value as DatePresetId)}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-semibold min-h-[38px]"
          >
            <option value="today">Today</option>
            <option value="yesterday">Yesterday</option>
            <option value="this_week">This Week</option>
            <option value="this_month">This Month</option>
            <option value="last_month">Last Month</option>
            <option value="custom">Custom Range</option>
          </select>
        </div>

        <div className="lg:col-span-2">
          <label className="block text-[11px] font-semibold text-slate-500 mb-1">Branch</label>
          <select
            value={selectedBranchId}
            onChange={(e) => setSelectedBranchId(e.target.value)}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-semibold min-h-[38px]"
          >
            {isOwner && branches.length > 1 && <option value="ALL">All Branches</option>}
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>

        <div className="lg:col-span-3">
          <label className="block text-[11px] font-semibold text-slate-500 mb-1">Search Table</label>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter items, staff, customer..."
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 pl-8 pr-3 py-2 text-xs min-h-[38px]"
            />
          </div>
        </div>

        {preset === 'custom' && (
          <div className="lg:col-span-12 flex flex-wrap items-center gap-3 pt-1">
            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-500">From:</span>
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 font-mono"
              />
            </div>
            <div className="flex items-center gap-2 text-xs">
              <span className="text-slate-500">To:</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 font-mono"
              />
            </div>
          </div>
        )}
      </div>

      {/* Loading skeleton */}
      {loading && dailyStats.length === 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-24 rounded-2xl bg-slate-200/70 dark:bg-slate-800 animate-pulse" />
          ))}
        </div>
      ) : (
        <>
          {(activeReport === 'sales_summary' ||
            activeReport === 'profit_loss' ||
            activeReport === 'sales_breakdown' ||
            activeReport === 'top_slow_products') && (
            <CoreReportsSection
              reportId={activeReport}
              ctx={ctx}
              products={products}
              expenses={expenses}
            />
          )}

          {(activeReport === 'stock_valuation' ||
            activeReport === 'expiring_stock' ||
            activeReport === 'expenses' ||
            activeReport === 'customer_debts' ||
            activeReport === 'suppliers' ||
            activeReport === 'staff_reports' ||
            activeReport === 'tax_vat' ||
            activeReport === 'audit_log') && (
            <OperationsReportsSection
              reportId={activeReport}
              ctx={ctx}
              products={products}
              stockMovements={stockMovements}
              expenses={expenses}
              customers={customers}
              debtPayments={debtPayments}
              sales={sales}
              suppliers={suppliers}
              purchases={purchases}
              supplierPayments={supplierPayments}
              members={members}
              attendance={attendance}
              staffHR={staffHR}
              payrollNotes={payrollNotes}
            />
          )}

          {(activeReport === 'sm_shifts' ||
            activeReport === 'sm_department_margin' ||
            activeReport === 'sm_promotions' ||
            activeReport === 'sm_price_changes' ||
            activeReport === 'cyber_revenue' ||
            activeReport === 'cyber_utilization' ||
            activeReport === 'cyber_print_jobs' ||
            activeReport === 'cyber_packages_wallet' ||
            activeReport === 'cyber_unpaid_waived' ||
            activeReport === 'cyber_eod_variance') && (
            <VerticalReportsSection
              reportId={activeReport}
              ctx={ctx}
              sales={sales}
              cashierShifts={cashierShifts}
              cyberStations={cyberStations}
              cyberSessions={cyberSessions}
              cyberPackages={cyberPackages}
              cyberVouchers={cyberVouchers}
              walletTransactions={walletTransactions}
              printJobs={printJobs}
              customers={customers}
              members={members}
            />
          )}

          {activeReport === 'daily_close' && (
            <DailyClosingSection
              ctx={ctx}
              products={products}
              expenses={expenses}
              debtPayments={debtPayments}
            />
          )}
        </>
      )}

      {/* Rebuild Summaries Owner Modal */}
      {rebuildOpen && canRebuildSummaries && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Rebuild Pre-Aggregated Summaries
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Scans your historical sales, expenses, stock movements, debt payments, cyber sessions, and print jobs using timezone <strong className="font-mono">{timezone}</strong> to recalculate daily report summaries cleanly.
            </p>
            {rebuilding && (
              <div className="space-y-1.5">
                <div className="h-2.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden">
                  <div className="h-full bg-blue-900 transition-all" style={{ width: `${rebuildPct}%` }} />
                </div>
                <div className="text-xs font-mono text-slate-500">{rebuildPct}% · {rebuildMsg}</div>
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={rebuilding}
                onClick={() => setRebuildOpen(false)}
                className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={rebuilding}
                onClick={() => void handleRebuildSummaries()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-4 py-2 text-xs font-semibold disabled:opacity-60"
              >
                {rebuilding && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {rebuilding ? 'Rebuilding...' : 'Start Rebuild'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Receipt Inspection Modal */}
      <ReceiptModal
        sale={inspectSale}
        business={business}
        branch={branches.find((b) => b.id === inspectSale?.branchId)}
        onClose={() => setInspectSale(null)}
      />
    </div>
  );
};
