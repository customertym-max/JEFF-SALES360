import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Download, Loader2, Share2 } from 'lucide-react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../components/Toast';
import {
  fetchDailyProductStatsRange,
  fetchDailyStatsRange,
  saveDailyClosingReport,
} from '../../services/firestoreService';
import {
  DailyClosingReport,
  DailyProductStat,
  DailyStat,
  DebtPayment,
  Expense,
  formatKES,
  Product,
} from '../../types';
import { exportDailyClosingReportPDF, generateDailyClosingPDFFile } from '../../utils/pdfExport';
import { aggregateDailyStats, getBusinessDateISO } from '../../utils/reporting';
import { SaveErrorBanner } from '../../components/SaveErrorBanner';
import { handleSaveFailure, SaveErrorState } from '../../utils/safeSave';
import { SharedReportContext } from './reportTypes';

export const DailyClosingSection: React.FC<{
  ctx: SharedReportContext;
  products: Product[];
  expenses: Expense[];
  debtPayments: DebtPayment[];
}> = ({ ctx, products, expenses, debtPayments }) => {
  const { user, member, permissions, isReadOnlyInspect } = useAuth();
  const { showToast } = useToast();
  const canSaveClosing =
    !isReadOnlyInspect &&
    (member?.role === 'owner' || member?.role === 'manager' || permissions.viewReports);

  const defaultBranchId =
    ctx.selectedBranchId !== 'ALL'
      ? ctx.selectedBranchId
      : ctx.branches[0]?.id || '';

  const [closingBranchId, setClosingBranchId] = useState(defaultBranchId);
  const [closingDate, setClosingDate] = useState(() =>
    getBusinessDateISO(new Date(), ctx.timezone)
  );
  const [countedCashInput, setCountedCashInput] = useState('');
  const [notes, setNotes] = useState('');
  const [dayStats, setDayStats] = useState<DailyStat[]>([]);
  const [dayProdStats, setDayProdStats] = useState<DailyProductStat[]>([]);
  const [loadingDay, setLoadingDay] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<SaveErrorState | null>(null);

  useEffect(() => {
    if (ctx.selectedBranchId !== 'ALL') {
      setClosingBranchId(ctx.selectedBranchId);
    } else if (!closingBranchId && ctx.branches[0]?.id) {
      setClosingBranchId(ctx.branches[0].id);
    }
  }, [ctx.selectedBranchId, ctx.branches, closingBranchId]);

  useEffect(() => {
    let active = true;
    if (!closingBranchId || !closingDate) return;
    setLoadingDay(true);
    Promise.all([
      fetchDailyStatsRange({
        businessId: ctx.business.id,
        branchId: closingBranchId,
        startDate: closingDate,
        endDate: closingDate,
      }),
      fetchDailyProductStatsRange({
        businessId: ctx.business.id,
        branchId: closingBranchId,
        startDate: closingDate,
        endDate: closingDate,
      }),
    ])
      .then(([dStats, pStats]) => {
        if (!active) return;
        setDayStats(dStats);
        setDayProdStats(pStats);
      })
      .catch(() => {
        // toast suppressed to allow offline fallback
      })
      .finally(() => {
        if (active) setLoadingDay(false);
      });
    return () => {
      active = false;
    };
  }, [ctx.business.id, closingBranchId, closingDate]);

  const branchName = useMemo(
    () => ctx.branches.find((b) => b.id === closingBranchId)?.name || 'Main Branch',
    [ctx.branches, closingBranchId]
  );

  const existingReport = useMemo(
    () =>
      ctx.closingReports.find(
        (r) => r.branchId === closingBranchId && r.date === closingDate
      ) || null,
    [ctx.closingReports, closingBranchId, closingDate]
  );

  useEffect(() => {
    if (existingReport) {
      setCountedCashInput(String(existingReport.countedCash));
      setNotes(existingReport.notes || '');
    } else {
      setCountedCashInput('');
      setNotes('');
    }
  }, [existingReport?.id, closingBranchId, closingDate]);

  const draftSummary = useMemo(() => {
    const agg = aggregateDailyStats(dayStats);

    const dayExpenses = expenses.filter(
      (e) =>
        e.branchId === closingBranchId &&
        getBusinessDateISO(e.date, ctx.timezone) === closingDate
    );
    const cashExpenses = dayExpenses
      .filter((e) => (e.paymentMethod || 'cash') === 'cash')
      .reduce((s, e) => s + Number(e.amount || 0), 0);
    const expensesTotal =
      agg.expensesTotal > 0
        ? agg.expensesTotal
        : dayExpenses.reduce((s, e) => s + Number(e.amount || 0), 0);

    const cashDebtPayments = debtPayments
      .filter((d) => {
        if (d.branchId !== closingBranchId || d.method !== 'cash') return false;
        const dt = d.createdAt?.toDate?.();
        if (!dt) return false;
        return getBusinessDateISO(dt, ctx.timezone) === closingDate;
      })
      .reduce((s, d) => s + Number(d.amount || 0), 0);

    const expectedCash = Math.max(0, agg.cashTotal + cashDebtPayments - cashExpenses);
    const countedCash =
      countedCashInput.trim() === '' ? expectedCash : Math.max(0, Number(countedCashInput) || 0);
    const variance = Number((countedCash - expectedCash).toFixed(2));

    const itemMap = new Map<string, { name: string; qty: number; revenue: number }>();
    for (const p of dayProdStats) {
      const cur = itemMap.get(p.productId) || { name: p.productName, qty: 0, revenue: 0 };
      cur.qty += Number(p.qtySold || 0);
      cur.revenue += Number(p.revenue || 0);
      itemMap.set(p.productId, cur);
    }
    const topItems = Array.from(itemMap.values())
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 10);

    const lowStockCount = products.filter(
      (p) =>
        p.branchId === closingBranchId &&
        p.active !== false &&
        p.stockQty <= p.reorderLevel
    ).length;

    return {
      salesTotal: agg.salesTotal,
      transactionCount: agg.transactionCount,
      cashSales: agg.cashTotal,
      mpesaSales: agg.mpesaTotal,
      cardSales: agg.cardTotal,
      creditSales: agg.creditTotal,
      walletSales: agg.walletTotal,
      expensesTotal,
      cashExpenses,
      debtPaymentsCash: cashDebtPayments,
      expectedCash,
      countedCash,
      variance,
      topItems,
      lowStockCount,
    };
  }, [dayStats, dayProdStats, expenses, debtPayments, products, closingBranchId, closingDate, ctx.timezone, countedCashInput]);

  useEffect(() => {
    ctx.onRegisterExport({
      title: `Daily Closing History (${ctx.selectedBranchLabel})`,
      columns: ['Date', 'Branch', 'Total Sales', 'Expenses', 'Expected Cash', 'Counted Cash', 'Variance', 'Closed By'],
      rows: ctx.closingReports.map((r) => [
        r.date,
        r.branchName,
        formatKES(r.salesTotal),
        formatKES(r.expensesTotal),
        formatKES(r.expectedCash),
        formatKES(r.countedCash),
        `${r.variance >= 0 ? '+' : ''}${formatKES(r.variance)}`,
        r.closedByName,
      ]),
      filenameBase: 'daily_closing_history',
    });
  }, [ctx.closingReports, ctx.selectedBranchLabel]);

  const buildReportObject = (): DailyClosingReport => ({
    id: `${closingBranchId}_${closingDate.replace(/-/g, '')}`,
    businessId: ctx.business.id,
    branchId: closingBranchId,
    branchName,
    date: closingDate,
    salesTotal: draftSummary.salesTotal,
    transactionCount: draftSummary.transactionCount,
    cashSales: draftSummary.cashSales,
    mpesaSales: draftSummary.mpesaSales,
    cardSales: draftSummary.cardSales,
    creditSales: draftSummary.creditSales,
    walletSales: draftSummary.walletSales,
    expensesTotal: draftSummary.expensesTotal,
    cashExpenses: draftSummary.cashExpenses,
    debtPaymentsCash: draftSummary.debtPaymentsCash,
    expectedCash: draftSummary.expectedCash,
    countedCash: draftSummary.countedCash,
    variance: draftSummary.variance,
    topItems: draftSummary.topItems,
    lowStockCount: draftSummary.lowStockCount,
    notes: notes.trim(),
    closedByUid: user?.uid || '',
    closedByName: member?.name || user?.email || 'Manager',
    closedAt: new Date().toISOString(),
    createdAt: existingReport?.createdAt || null,
    updatedAt: null,
  });

  const handleSaveClosing = async () => {
    if (!user || !closingBranchId || saving || !canSaveClosing) return;
    setSaving(true);
    setSaveError(null);
    const reportId = `${closingBranchId}_${closingDate.replace(/-/g, '')}`;
    try {
      const payload = buildReportObject();
      await saveDailyClosingReport({
        businessId: ctx.business.id,
        report: payload,
      });
      await ctx.onRefreshClosingReports();
      showToast(`Closing report saved for ${branchName} (${closingDate})`, 'success');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canSaveClosing,
        actionLabel: 'save daily closing reports',
        requiredPermission: 'viewReports',
        route: 'reports-daily-closing',
        operationType: existingReport ? 'update' : 'create',
        path: `businesses/${ctx.business.id}/dailyClosingReports/${reportId}`,
        uid: user.uid,
        member,
        business: ctx.business,
        fallbackMessage: 'Could not save daily closing report.',
      });
      setSaveError(errState);
    } finally {
      setSaving(false);
    }
  };

  const handleShare = async (report: DailyClosingReport) => {
    const { file, filename } = await generateDailyClosingPDFFile(report, ctx.business);
    const summaryText =
      `${ctx.business.name} — Daily Close (${report.branchName}, ${report.date})\n` +
      `Sales: ${formatKES(report.salesTotal)} (${report.transactionCount} receipts)\n` +
      `Cash: ${formatKES(report.cashSales)} · M-Pesa: ${formatKES(report.mpesaSales)} · Card: ${formatKES(report.cardSales)}\n` +
      `Expenses: ${formatKES(report.expensesTotal)}\n` +
      `Expected Cash: ${formatKES(report.expectedCash)} · Counted: ${formatKES(report.countedCash)} · Variance: ${report.variance >= 0 ? '+' : ''}${formatKES(report.variance)}`;

    try {
      if (file && typeof navigator !== 'undefined' && navigator.share && navigator.canShare?.({ files: [file] })) {
        await navigator.share({
          title: `${ctx.business.name} Daily Closing (${report.date})`,
          text: summaryText,
          files: [file],
        });
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.share) {
        await navigator.share({
          title: `${ctx.business.name} Daily Closing (${report.date})`,
          text: summaryText,
        });
        return;
      }
      exportDailyClosingReportPDF(report, ctx.business);
      showToast(`Saved ${filename} ready to send manually.`, 'info');
    } catch {
      exportDailyClosingReportPDF(report, ctx.business);
    }
  };

  return (
    <div className="space-y-6">
      <SaveErrorBanner
        error={saveError}
        onRetry={() => void handleSaveClosing()}
        onDismiss={() => setSaveError(null)}
        retrying={saving}
      />
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Close the Day Worksheet
            </h3>
            <p className="text-xs text-slate-500">
              Reconcile cash drawer, review payment totals, and export or share a 1-page closing summary.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {ctx.branches.length > 0 && (
              <select
                value={closingBranchId}
                onChange={(e) => setClosingBranchId(e.target.value)}
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-semibold min-h-[38px]"
              >
                {ctx.branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            )}
            <input
              type="date"
              value={closingDate}
              onChange={(e) => setClosingDate(e.target.value)}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono min-h-[38px]"
            />
          </div>
        </div>

        {loadingDay ? (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[1, 2, 3, 4].map((n) => (
              <div key={n} className="h-20 rounded-xl bg-slate-100 dark:bg-slate-800 animate-pulse" />
            ))}
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5">
                <div className="text-[11px] text-slate-500">Total Sales ({draftSummary.transactionCount})</div>
                <div className="text-lg font-bold font-mono tabular-nums text-blue-900 dark:text-blue-400 mt-1">
                  {formatKES(draftSummary.salesTotal)}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5">
                <div className="text-[11px] text-slate-500">M-Pesa &amp; Card</div>
                <div className="text-lg font-bold font-mono tabular-nums text-green-600 mt-1">
                  {formatKES(draftSummary.mpesaSales + draftSummary.cardSales)}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5">
                <div className="text-[11px] text-slate-500">Expenses (Cash Out: {formatKES(draftSummary.cashExpenses)})</div>
                <div className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
                  {formatKES(draftSummary.expensesTotal)}
                </div>
              </div>
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5">
                <div className="text-[11px] text-slate-500">Expected Cash in Drawer</div>
                <div className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
                  {formatKES(draftSummary.expectedCash)}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              <div className="lg:col-span-6 space-y-3">
                <div className="text-xs font-bold text-slate-700 dark:text-slate-300">
                  Cash Drawer Calculation
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 text-xs font-mono tabular-nums">
                  <div className="flex justify-between px-3.5 py-2">
                    <span className="text-slate-500">Cash Sales</span>
                    <strong>{formatKES(draftSummary.cashSales)}</strong>
                  </div>
                  <div className="flex justify-between px-3.5 py-2">
                    <span className="text-slate-500">Cash Debt Repayments (+)</span>
                    <strong>+{formatKES(draftSummary.debtPaymentsCash)}</strong>
                  </div>
                  <div className="flex justify-between px-3.5 py-2">
                    <span className="text-slate-500">Cash Expenses Paid (-)</span>
                    <strong>-{formatKES(draftSummary.cashExpenses)}</strong>
                  </div>
                  <div className="flex justify-between px-3.5 py-2 bg-slate-50 dark:bg-slate-950 font-bold">
                    <span>Expected Cash</span>
                    <span>{formatKES(draftSummary.expectedCash)}</span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className="block text-xs font-semibold mb-1">Counted Cash (KES)</label>
                    <input
                      type="number"
                      min={0}
                      step="1"
                      placeholder={String(draftSummary.expectedCash)}
                      value={countedCashInput}
                      onChange={(e) => setCountedCashInput(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold mb-1">Cash Variance</label>
                    <div
                      className={`rounded-xl border px-3 py-2 text-sm font-bold font-mono tabular-nums ${
                        draftSummary.variance === 0
                          ? 'border-green-200 dark:border-green-900 bg-green-50 dark:bg-green-950/30 text-green-700 dark:text-green-300'
                          : draftSummary.variance > 0
                          ? 'border-blue-200 dark:border-blue-900 bg-blue-50 dark:bg-blue-950/30 text-blue-900 dark:text-blue-300'
                          : 'border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
                      }`}
                    >
                      {draftSummary.variance >= 0 ? '+' : ''}
                      {formatKES(draftSummary.variance)}
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold mb-1">Closing Notes (Optional)</label>
                  <textarea
                    rows={2}
                    maxLength={400}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Notes on cash drop, M-Pesa till reconciliation, or short/over explanation..."
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  />
                </div>
              </div>

              <div className="lg:col-span-6 space-y-3">
                <div className="flex items-center justify-between text-xs font-bold text-slate-700 dark:text-slate-300">
                  <span>Top Items Sold ({closingDate})</span>
                  <span className="font-mono text-amber-600">{draftSummary.lowStockCount} low-stock alert(s)</span>
                </div>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                  {draftSummary.topItems.length === 0 ? (
                    <div className="p-6 text-center text-slate-500">
                      No completed item sales recorded on {closingDate}.
                    </div>
                  ) : (
                    draftSummary.topItems.slice(0, 6).map((item, idx) => (
                      <div key={item.name + idx} className="px-3.5 py-2 flex items-center justify-between gap-2">
                        <span className="truncate font-medium">
                          {idx + 1}. {item.name} ({item.qty})
                        </span>
                        <span className="font-mono font-semibold tabular-nums shrink-0">
                          {formatKES(item.revenue)}
                        </span>
                      </div>
                    ))
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-2">
                  {canSaveClosing && (
                    <button
                      type="button"
                      disabled={saving || !closingBranchId}
                      onClick={() => void handleSaveClosing()}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-4 py-2.5 text-xs font-semibold min-h-[42px] disabled:opacity-60"
                    >
                      {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                      {existingReport ? 'Update Closing Report' : 'Save Closing Report'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => exportDailyClosingReportPDF(buildReportObject(), ctx.business)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2.5 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[42px]"
                  >
                    <Download className="w-4 h-4" />
                    Download 1-Page PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleShare(buildReportObject())}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-green-600 hover:bg-green-700 text-white px-4 py-2.5 text-xs font-semibold min-h-[42px]"
                  >
                    <Share2 className="w-4 h-4" />
                    Share Summary
                  </button>
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      {/* History of Saved Closing Reports */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800">
          <h4 className="text-sm font-bold text-slate-900 dark:text-white">
            Saved Daily Closing History ({ctx.closingReports.length})
          </h4>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr>
                <th className="py-3 px-4">Date</th>
                <th className="py-3 px-4">Branch</th>
                <th className="py-3 px-4 text-right">Sales</th>
                <th className="py-3 px-4 text-right">Expected Cash</th>
                <th className="py-3 px-4 text-right">Counted</th>
                <th className="py-3 px-4 text-right">Variance</th>
                <th className="py-3 px-4">Closed By</th>
                <th className="py-3 px-4 text-right">PDF / Share</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
              {ctx.closingReports.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center font-sans text-slate-500">
                    No closing reports saved yet. Complete the worksheet above at end of day.
                  </td>
                </tr>
              ) : (
                ctx.closingReports.map((rep) => (
                  <tr key={rep.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <td className="py-2.5 px-4 font-semibold">{rep.date}</td>
                    <td className="py-2.5 px-4 font-sans">{rep.branchName}</td>
                    <td className="py-2.5 px-4 text-right">{formatKES(rep.salesTotal)}</td>
                    <td className="py-2.5 px-4 text-right">{formatKES(rep.expectedCash)}</td>
                    <td className="py-2.5 px-4 text-right">{formatKES(rep.countedCash)}</td>
                    <td
                      className={`py-2.5 px-4 text-right font-bold ${
                        rep.variance === 0
                          ? 'text-green-600'
                          : rep.variance > 0
                          ? 'text-blue-900 dark:text-blue-400'
                          : 'text-red-600'
                      }`}
                    >
                      {rep.variance >= 0 ? '+' : ''}
                      {formatKES(rep.variance)}
                    </td>
                    <td className="py-2.5 px-4 font-sans">{rep.closedByName}</td>
                    <td className="py-2.5 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => exportDailyClosingReportPDF(rep, ctx.business)}
                          className="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-[11px] font-sans font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          PDF
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleShare(rep)}
                          className="rounded-lg bg-green-600 text-white px-2.5 py-1 text-[11px] font-sans font-semibold hover:bg-green-700"
                        >
                          Share
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
