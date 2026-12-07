import React, { useEffect, useMemo, useState } from 'react';
import {
  BusinessMember,
  CashierShift,
  Customer,
  CyberPackage,
  CyberSession,
  CyberStation,
  CyberVoucher,
  formatKES,
  PrintJob,
  ReportId,
  Sale,
  WalletTransaction,
} from '../../types';
import {
  diffDaysInclusive,
  getBusinessDateISO,
  getBusinessHourAndWeekday,
} from '../../utils/reporting';
import { matchesSearch, SharedReportContext } from './reportTypes';

export const VerticalReportsSection: React.FC<{
  reportId: Extract<
    ReportId,
    | 'sm_shifts'
    | 'sm_department_margin'
    | 'sm_promotions'
    | 'sm_price_changes'
    | 'cyber_revenue'
    | 'cyber_utilization'
    | 'cyber_print_jobs'
    | 'cyber_packages_wallet'
    | 'cyber_unpaid_waived'
    | 'cyber_eod_variance'
  >;
  ctx: SharedReportContext;
  sales: Sale[];
  cashierShifts: CashierShift[];
  cyberStations: CyberStation[];
  cyberSessions: CyberSession[];
  cyberPackages: CyberPackage[];
  cyberVouchers: CyberVoucher[];
  walletTransactions: WalletTransaction[];
  printJobs: PrintJob[];
  customers: Customer[];
  members: BusinessMember[];
}> = ({
  reportId,
  ctx,
  sales,
  cashierShifts,
  cyberStations,
  cyberSessions,
  cyberPackages,
  cyberVouchers,
  walletTransactions,
  printJobs,
  customers,
  members,
}) => {
  const [meterStart, setMeterStart] = useState('');
  const [meterEnd, setMeterEnd] = useState('');

  const memberNameMap = useMemo(
    () => new Map(members.map((m) => [m.uid, m.name])),
    [members]
  );

  // Cashier shifts
  const filteredShifts = useMemo(
    () =>
      cashierShifts.filter((sh) => {
        if (ctx.selectedBranchId !== 'ALL' && sh.branchId !== ctx.selectedBranchId) return false;
        const dIso = getBusinessDateISO(sh.openedAt, ctx.timezone);
        if (dIso < ctx.dateRange.startDate || dIso > ctx.dateRange.endDate) return false;
        return matchesSearch(ctx.searchQuery, sh.cashierName, sh.status, sh.notes);
      }),
    [cashierShifts, ctx.selectedBranchId, ctx.timezone, ctx.dateRange, ctx.searchQuery]
  );

  // Department margins
  const deptMargins = useMemo(() => {
    const map = new Map<string, { dept: string; qty: number; revenue: number; cogs: number }>();
    for (const p of ctx.productStats) {
      const k = p.category || 'General';
      const cur = map.get(k) || { dept: k, qty: 0, revenue: 0, cogs: 0 };
      cur.qty += Number(p.qtySold || 0);
      cur.revenue += Number(p.revenue || 0);
      cur.cogs += Number(p.costOfGoods || 0);
      map.set(k, cur);
    }
    return Array.from(map.values())
      .filter((d) => matchesSearch(ctx.searchQuery, d.dept))
      .map((d) => {
        const profit = d.revenue - d.cogs;
        const marginPct = d.revenue > 0 ? (profit / d.revenue) * 100 : 0;
        return { ...d, profit, marginPct };
      })
      .sort((a, b) => b.revenue - a.revenue);
  }, [ctx.productStats, ctx.searchQuery]);

  // Promotions & Discounts
  const promoData = useMemo(() => {
    const discountedSales = sales.filter((s) => {
      if (s.status !== 'completed') return false;
      if (ctx.selectedBranchId !== 'ALL' && s.branchId !== ctx.selectedBranchId) return false;
      const dIso = getBusinessDateISO(s.clientTimestamp, ctx.timezone);
      if (dIso < ctx.dateRange.startDate || dIso > ctx.dateRange.endDate) return false;
      if (Number(s.discountTotal || 0) <= 0 && Number(s.loyaltyDiscount || 0) <= 0) return false;
      return matchesSearch(ctx.searchQuery, s.receiptNumber, s.promotionName, s.customerName, s.cashierName);
    });
    const byPromo = new Map<string, { name: string; count: number; discountSum: number; netSalesSum: number }>();
    for (const s of discountedSales) {
      const pName = s.promotionName?.trim() || (Number(s.loyaltyDiscount || 0) > 0 ? 'Loyalty Points Redemption' : 'Manual Discount');
      const cur = byPromo.get(pName) || { name: pName, count: 0, discountSum: 0, netSalesSum: 0 };
      cur.count += 1;
      cur.discountSum += Number(s.discountTotal || 0) + Number(s.loyaltyDiscount || 0);
      cur.netSalesSum += Number(s.totalAmount || 0);
      byPromo.set(pName, cur);
    }
    return {
      groups: Array.from(byPromo.values()).sort((a, b) => b.discountSum - a.discountSum),
      rows: discountedSales,
    };
  }, [sales, ctx.selectedBranchId, ctx.timezone, ctx.dateRange, ctx.searchQuery]);

  // Price Changes
  const priceChanges = useMemo(
    () =>
      ctx.auditLogs.filter((l) => {
        if (l.action !== 'PRICE_CHANGE') return false;
        const dt = l.createdAt?.toDate?.();
        if (dt) {
          const dIso = getBusinessDateISO(dt, ctx.timezone);
          if (dIso < ctx.dateRange.startDate || dIso > ctx.dateRange.endDate) return false;
        }
        return matchesSearch(ctx.searchQuery, l.actorName, l.details);
      }),
    [ctx.auditLogs, ctx.timezone, ctx.dateRange, ctx.searchQuery]
  );

  // Cyber sessions filtered
  const rangeSessions = useMemo(
    () =>
      cyberSessions.filter((s) => {
        if (ctx.selectedBranchId !== 'ALL' && s.branchId !== ctx.selectedBranchId) return false;
        const dIso = getBusinessDateISO(s.endedAt || s.startedAt, ctx.timezone);
        if (dIso < ctx.dateRange.startDate || dIso > ctx.dateRange.endDate) return false;
        return matchesSearch(ctx.searchQuery, s.stationName, s.customerName, s.attendantName, s.status);
      }),
    [cyberSessions, ctx.selectedBranchId, ctx.timezone, ctx.dateRange, ctx.searchQuery]
  );

  const cyberStationStats = useMemo(() => {
    const map = new Map<string, { stationName: string; sessions: number; minutes: number; revenue: number }>();
    for (const s of rangeSessions) {
      if (s.status === 'voided') continue;
      const cur = map.get(s.stationId) || { stationName: s.stationName, sessions: 0, minutes: 0, revenue: 0 };
      cur.sessions += 1;
      cur.minutes += Number(s.durationMinutes || 0);
      cur.revenue += Number(s.totalCost || 0);
      map.set(s.stationId, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.revenue - a.revenue);
  }, [rangeSessions]);

  // 7x24 Peak Hours Heatmap
  const heatmapData = useMemo(() => {
    const grid = Array.from({ length: 7 }, () => new Array<number>(24).fill(0));
    let maxVal = 0;
    let totalMinutes = 0;
    let settledCount = 0;
    let totalRev = 0;
    for (const s of rangeSessions) {
      if (s.status === 'voided') continue;
      const { hour, weekday } = getBusinessHourAndWeekday(s.startedAt, ctx.timezone);
      grid[weekday][hour] += 1;
      if (grid[weekday][hour] > maxVal) maxVal = grid[weekday][hour];
      totalMinutes += Number(s.durationMinutes || 0);
      settledCount += 1;
      totalRev += Number(s.totalCost || 0);
    }
    const activeStations = Math.max(
      1,
      cyberStations.filter((st) => st.active !== false && (ctx.selectedBranchId === 'ALL' || st.branchId === ctx.selectedBranchId)).length
    );
    const spanDays = diffDaysInclusive(ctx.dateRange.startDate, ctx.dateRange.endDate);
    const capacityHours = activeStations * spanDays * 12;
    const hoursUsed = totalMinutes / 60;
    const utilizationPct = capacityHours > 0 ? Math.min(100, (hoursUsed / capacityHours) * 100) : 0;
    return {
      grid,
      maxVal,
      hoursUsed,
      utilizationPct,
      avgDuration: settledCount > 0 ? totalMinutes / settledCount : 0,
      avgValue: settledCount > 0 ? totalRev / settledCount : 0,
      settledCount,
    };
  }, [rangeSessions, cyberStations, ctx.selectedBranchId, ctx.timezone, ctx.dateRange]);

  // Print jobs
  const rangePrintJobs = useMemo(
    () =>
      printJobs.filter((j) => {
        if (ctx.selectedBranchId !== 'ALL' && j.branchId !== ctx.selectedBranchId) return false;
        const dIso = getBusinessDateISO(j.date, ctx.timezone);
        if (dIso < ctx.dateRange.startDate || dIso > ctx.dateRange.endDate) return false;
        return matchesSearch(ctx.searchQuery, j.jobType, j.customerName, j.attendantName, j.stationName);
      }),
    [printJobs, ctx.selectedBranchId, ctx.timezone, ctx.dateRange, ctx.searchQuery]
  );

  // Vouchers & Wallets
  const voucherBreakdown = useMemo(() => {
    const filtered = cyberVouchers.filter(
      (v) =>
        (ctx.selectedBranchId === 'ALL' || v.branchId === ctx.selectedBranchId) &&
        matchesSearch(ctx.searchQuery, v.code, v.packageName, v.customerName)
    );
    const counts = { available: 0, sold: 0, used: 0, expired: 0, revenue: 0 };
    for (const v of filtered) {
      if (v.status === 'available') counts.available += 1;
      else if (v.status === 'sold') {
        counts.sold += 1;
        counts.revenue += Number(v.price || 0);
      } else if (v.status === 'used') {
        counts.used += 1;
        counts.revenue += Number(v.price || 0);
      } else if (v.status === 'expired') counts.expired += 1;
    }
    return { filtered, counts };
  }, [cyberVouchers, ctx.selectedBranchId, ctx.searchQuery]);

  const walletSummary = useMemo(() => {
    let topups = 0;
    let spent = 0;
    let refunds = 0;
    const rows = walletTransactions.filter((w) => {
      if (ctx.selectedBranchId !== 'ALL' && w.branchId !== ctx.selectedBranchId) return false;
      const dt = w.createdAt?.toDate?.();
      if (dt) {
        const dIso = getBusinessDateISO(dt, ctx.timezone);
        if (dIso < ctx.dateRange.startDate || dIso > ctx.dateRange.endDate) return false;
      }
      return matchesSearch(ctx.searchQuery, w.customerName, w.reference, w.type);
    });
    for (const r of rows) {
      if (r.type === 'topup') topups += Number(r.amount || 0);
      else if (r.type === 'spend') spent += Number(r.amount || 0);
      else if (r.type === 'refund') refunds += Number(r.amount || 0);
    }
    const liability = customers.reduce((s, c) => s + Number(c.prepaidWalletBalance || 0), 0);
    return { rows, topups, spent, refunds, liability };
  }, [walletTransactions, customers, ctx.selectedBranchId, ctx.timezone, ctx.dateRange, ctx.searchQuery]);

  // Unpaid & Waived sessions
  const unpaidAndWaived = useMemo(() => {
    const unpaid = cyberSessions.filter(
      (s) =>
        s.status === 'pending_payment' &&
        (ctx.selectedBranchId === 'ALL' || s.branchId === ctx.selectedBranchId) &&
        matchesSearch(ctx.searchQuery, s.stationName, s.customerName)
    );
    const waivedOrAdjusted = rangeSessions.filter(
      (s) => Number(s.discount || 0) > 0 || Boolean(s.waiveReason) || Boolean(s.adjustedReason)
    );
    return { unpaid, waivedOrAdjusted };
  }, [cyberSessions, rangeSessions, ctx.selectedBranchId, ctx.searchQuery]);

  // Register PDF/CSV exports
  useEffect(() => {
    if (reportId === 'sm_shifts') {
      ctx.onRegisterExport({
        title: 'Cashier Shift Summaries',
        columns: ['Cashier', 'Opened', 'Status', 'Opening Float', 'Expected Cash', 'Counted Cash', 'Variance'],
        rows: filteredShifts.map((sh) => [
          sh.cashierName,
          new Date(sh.openedAt).toLocaleString('en-KE'),
          sh.status.toUpperCase(),
          formatKES(sh.openingFloat),
          formatKES(sh.expectedCash),
          formatKES(sh.closingCashCount),
          formatKES(sh.variance),
        ]),
        filenameBase: 'cashier_shifts',
      });
    } else if (reportId === 'sm_department_margin') {
      ctx.onRegisterExport({
        title: 'Department Margins Report',
        columns: ['Department', 'Qty Sold', 'Revenue', 'COGS', 'Gross Profit', 'Margin %'],
        rows: deptMargins.map((d) => [d.dept, d.qty, formatKES(d.revenue), formatKES(d.cogs), formatKES(d.profit), `${d.marginPct.toFixed(1)}%`]),
        filenameBase: 'department_margins',
      });
    } else if (reportId === 'sm_promotions') {
      ctx.onRegisterExport({
        title: 'Promotions & Discounts Report',
        columns: ['Receipt #', 'Promotion / Type', 'Customer', 'Cashier', 'Discount', 'Net Total'],
        rows: promoData.rows.map((s) => [
          s.receiptNumber,
          s.promotionName || 'Manual / Loyalty',
          s.customerName,
          s.cashierName,
          formatKES(Number(s.discountTotal || 0) + Number(s.loyaltyDiscount || 0)),
          formatKES(s.totalAmount),
        ]),
        filenameBase: 'promotions_discounts',
      });
    } else if (reportId === 'sm_price_changes') {
      ctx.onRegisterExport({
        title: 'Price Change History',
        columns: ['Timestamp', 'Staff', 'Details'],
        rows: priceChanges.map((l) => [l.createdAt?.toDate?.().toLocaleString('en-KE') || '-', l.actorName, l.details]),
        filenameBase: 'price_changes',
      });
    } else if (reportId === 'cyber_revenue') {
      ctx.onRegisterExport({
        title: 'Cyber Revenue Split Report',
        columns: ['Station', 'Sessions', 'Minutes', 'Revenue'],
        rows: cyberStationStats.map((s) => [s.stationName, s.sessions, s.minutes, formatKES(s.revenue)]),
        filenameBase: 'cyber_revenue',
      });
    } else if (reportId === 'cyber_utilization') {
      ctx.onRegisterExport({
        title: 'Cyber Station Utilisation Report',
        columns: ['Station', 'Sessions', 'Hours Used', 'Revenue'],
        rows: cyberStationStats.map((s) => [s.stationName, s.sessions, (s.minutes / 60).toFixed(1), formatKES(s.revenue)]),
        filenameBase: 'cyber_utilization',
      });
    } else if (reportId === 'cyber_print_jobs') {
      ctx.onRegisterExport({
        title: 'Cyber Print Jobs Report',
        columns: ['Date', 'Job Type', 'Pages', 'Method', 'Attendant', 'Amount'],
        rows: rangePrintJobs.map((j) => [j.date, j.jobType, j.pages, j.paymentMethod.toUpperCase(), j.attendantName, formatKES(j.totalAmount)]),
        filenameBase: 'cyber_print_jobs',
      });
    } else if (reportId === 'cyber_packages_wallet') {
      ctx.onRegisterExport({
        title: 'Cyber Packages, Vouchers & Wallet Report',
        columns: ['Code', 'Package', 'Customer', 'Status', 'Price'],
        rows: voucherBreakdown.filtered.slice(0, 200).map((v) => [v.code, v.packageName, v.customerName || '-', v.status.toUpperCase(), formatKES(v.price)]),
        filenameBase: 'cyber_vouchers_wallet',
      });
    } else if (reportId === 'cyber_unpaid_waived') {
      ctx.onRegisterExport({
        title: 'Cyber Unpaid & Waived Sessions',
        columns: ['Station', 'Customer', 'Status', 'Discount', 'Reason', 'Approver', 'Amount Due'],
        rows: [...unpaidAndWaived.unpaid, ...unpaidAndWaived.waivedOrAdjusted].map((s) => [
          s.stationName,
          s.customerName,
          s.status.toUpperCase(),
          formatKES(s.discount || 0),
          s.waiveReason || s.adjustedReason || '-',
          memberNameMap.get(s.adjustedBy || '') || s.attendantName,
          formatKES(s.totalCost),
        ]),
        filenameBase: 'cyber_unpaid_waived',
      });
    } else if (reportId === 'cyber_eod_variance') {
      ctx.onRegisterExport({
        title: 'Cyber EOD Cash Variances',
        columns: ['Date', 'Branch / Cashier', 'Expected Cash', 'Counted Cash', 'Variance'],
        rows: ctx.closingReports.map((r) => [r.date, r.branchName, formatKES(r.expectedCash), formatKES(r.countedCash), formatKES(r.variance)]),
        filenameBase: 'cyber_eod_variances',
      });
    }
  }, [reportId, filteredShifts, deptMargins, promoData.rows, priceChanges, cyberStationStats, rangePrintJobs, voucherBreakdown.filtered, unpaidAndWaived, ctx.closingReports, memberNameMap]);

  if (reportId === 'sm_shifts') {
    return (
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr><th className="py-3 px-4">Cashier</th><th className="py-3 px-4">Opened</th><th className="py-3 px-4">Status</th><th className="py-3 px-4 text-right">Float</th><th className="py-3 px-4 text-right">Cash Sales</th><th className="py-3 px-4 text-right">M-Pesa</th><th className="py-3 px-4 text-right">Expected Cash</th><th className="py-3 px-4 text-right">Counted</th><th className="py-3 px-4 text-right">Variance</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
              {filteredShifts.map((sh) => (
                <tr key={sh.id}>
                  <td className="py-2.5 px-4 font-sans font-semibold">{sh.cashierName}</td>
                  <td className="py-2.5 px-4">{new Date(sh.openedAt).toLocaleString('en-KE')}</td>
                  <td className="py-2.5 px-4 uppercase">{sh.status}</td>
                  <td className="py-2.5 px-4 text-right">{formatKES(sh.openingFloat)}</td>
                  <td className="py-2.5 px-4 text-right">{formatKES(sh.cashSalesTotal)}</td>
                  <td className="py-2.5 px-4 text-right text-green-600">{formatKES(sh.mpesaSalesTotal)}</td>
                  <td className="py-2.5 px-4 text-right">{formatKES(sh.expectedCash)}</td>
                  <td className="py-2.5 px-4 text-right">{formatKES(sh.closingCashCount)}</td>
                  <td className={`py-2.5 px-4 text-right font-bold ${sh.variance === 0 ? 'text-green-600' : 'text-red-600'}`}>{sh.variance >= 0 ? '+' : ''}{formatKES(sh.variance)}</td>
                </tr>
              ))}
              {filteredShifts.length === 0 && <tr><td colSpan={9} className="py-8 text-center font-sans text-slate-500">No cashier shifts found in this date range.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (reportId === 'sm_department_margin') {
    return (
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr><th className="py-3 px-4">Department / Category</th><th className="py-3 px-4 text-right">Qty Sold</th><th className="py-3 px-4 text-right">Sales</th><th className="py-3 px-4 text-right">COGS</th><th className="py-3 px-4 text-right">Gross Profit</th><th className="py-3 px-4 text-right">Margin %</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
              {deptMargins.map((d) => (
                <tr key={d.dept}>
                  <td className="py-2.5 px-4 font-sans font-semibold">{d.dept}</td>
                  <td className="py-2.5 px-4 text-right">{d.qty}</td>
                  <td className="py-2.5 px-4 text-right font-bold">{formatKES(d.revenue)}</td>
                  <td className="py-2.5 px-4 text-right">{formatKES(d.cogs)}</td>
                  <td className="py-2.5 px-4 text-right text-green-600">{formatKES(d.profit)}</td>
                  <td className="py-2.5 px-4 text-right">{d.marginPct.toFixed(1)}%</td>
                </tr>
              ))}
              {deptMargins.length === 0 && <tr><td colSpan={6} className="py-8 text-center font-sans text-slate-500">No department sales in selected range.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (reportId === 'sm_promotions') {
    return (
      <div className="space-y-6">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800"><h4 className="text-sm font-bold">Grouped by Promotion / Discount Type</h4></div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr><th className="py-3 px-4">Promotion / Type</th><th className="py-3 px-4 text-right">Receipts</th><th className="py-3 px-4 text-right">Total Discounted</th><th className="py-3 px-4 text-right">Net Revenue</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                {promoData.groups.map((g) => (
                  <tr key={g.name}><td className="py-2.5 px-4 font-sans font-semibold">{g.name}</td><td className="py-2.5 px-4 text-right">{g.count}</td><td className="py-2.5 px-4 text-right text-amber-600 font-bold">{formatKES(g.discountSum)}</td><td className="py-2.5 px-4 text-right">{formatKES(g.netSalesSum)}</td></tr>
                ))}
                {promoData.groups.length === 0 && <tr><td colSpan={4} className="py-8 text-center font-sans text-slate-500">No discounted sales in this period.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  if (reportId === 'sm_price_changes') {
    return (
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr><th className="py-3 px-4">Timestamp</th><th className="py-3 px-4">Staff</th><th className="py-3 px-4">Price Change Details</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {priceChanges.map((l) => (
                <tr key={l.id}>
                  <td className="py-2.5 px-4 font-mono">{l.createdAt?.toDate?.().toLocaleString('en-KE') || '-'}</td>
                  <td className="py-2.5 px-4 font-semibold">{l.actorName}</td>
                  <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">{l.details}</td>
                </tr>
              ))}
              {priceChanges.length === 0 && <tr><td colSpan={3} className="py-8 text-center text-slate-500">No price changes logged in this period.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  if (reportId === 'cyber_revenue') {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-[11px] text-slate-500">Station Time Revenue</div>
            <div className="text-lg font-bold font-mono tabular-nums text-blue-900 dark:text-blue-400 mt-1">{formatKES(ctx.totals.cyberTimeRevenue)}</div>
          </div>
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-[11px] text-slate-500">Printing &amp; Cyber Services</div>
            <div className="text-lg font-bold font-mono tabular-nums text-green-600 mt-1">{formatKES(ctx.totals.servicesRevenue)}</div>
          </div>
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-[11px] text-slate-500">Retail Stationery &amp; Items</div>
            <div className="text-lg font-bold font-mono tabular-nums mt-1">{formatKES(ctx.totals.itemsRevenue)}</div>
          </div>
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-[11px] text-slate-500">Completed Cyber Sessions</div>
            <div className="text-lg font-bold font-mono tabular-nums mt-1">{ctx.totals.cyberSessionsCount}</div>
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800"><h4 className="text-sm font-bold">Revenue by Workstation</h4></div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr><th className="py-3 px-4">Station</th><th className="py-3 px-4 text-right">Sessions</th><th className="py-3 px-4 text-right">Hours</th><th className="py-3 px-4 text-right">Total Billed</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                {cyberStationStats.map((s) => (
                  <tr key={s.stationName}><td className="py-2.5 px-4 font-sans font-semibold">{s.stationName}</td><td className="py-2.5 px-4 text-right">{s.sessions}</td><td className="py-2.5 px-4 text-right">{(s.minutes / 60).toFixed(1)}h</td><td className="py-2.5 px-4 text-right font-bold text-green-600">{formatKES(s.revenue)}</td></tr>
                ))}
                {cyberStationStats.length === 0 && <tr><td colSpan={4} className="py-8 text-center font-sans text-slate-500">No cyber sessions in this period.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  if (reportId === 'cyber_utilization') {
    const dayLabels = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-[11px] text-slate-500">Total Station Hours</div>
            <div className="text-lg font-bold font-mono tabular-nums mt-1">{heatmapData.hoursUsed.toFixed(1)} hrs</div>
          </div>
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-[11px] text-slate-500">Utilisation (12h/day cap)</div>
            <div className="text-lg font-bold font-mono tabular-nums text-blue-900 dark:text-blue-400 mt-1">{heatmapData.utilizationPct.toFixed(1)}%</div>
          </div>
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-[11px] text-slate-500">Avg Session Length</div>
            <div className="text-lg font-bold font-mono tabular-nums mt-1">{Math.round(heatmapData.avgDuration)} mins</div>
          </div>
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-[11px] text-slate-500">Avg Session Value</div>
            <div className="text-lg font-bold font-mono tabular-nums text-green-600 mt-1">{formatKES(heatmapData.avgValue)}</div>
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
          <h4 className="text-sm font-bold">7 × 24 Peak Hours Heatmap (Session Starts)</h4>
          <div className="overflow-x-auto">
            <div className="min-w-[680px] space-y-1">
              <div className="grid grid-cols-[44px_repeat(24,minmax(0,1fr))] gap-1 text-[10px] font-mono text-slate-400 text-center">
                <div />
                {Array.from({ length: 24 }, (_, h) => (
                  <div key={h}>{String(h).padStart(2, '0')}</div>
                ))}
              </div>
              {dayLabels.map((dLabel, dIdx) => (
                <div key={dLabel} className="grid grid-cols-[44px_repeat(24,minmax(0,1fr))] gap-1 items-center">
                  <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">{dLabel}</div>
                  {heatmapData.grid[dIdx].map((cnt, hr) => {
                    const intensity = heatmapData.maxVal > 0 ? cnt / heatmapData.maxVal : 0;
                    const bg =
                      cnt === 0
                        ? 'bg-slate-100 dark:bg-slate-800 text-slate-400'
                        : intensity > 0.66
                        ? 'bg-blue-900 text-white'
                        : intensity > 0.33
                        ? 'bg-blue-600 text-white'
                        : 'bg-blue-200 dark:bg-blue-900/60 text-blue-950 dark:text-blue-200';
                    return (
                      <div key={hr} title={`${dLabel} ${String(hr).padStart(2, '0')}:00 — ${cnt} session(s)`} className={`h-7 rounded flex items-center justify-center text-[10px] font-mono ${bg}`}>
                        {cnt > 0 ? cnt : ''}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    );
  }

  if (reportId === 'cyber_print_jobs') {
    const recordedPages = rangePrintJobs.reduce((s, j) => s + Number(j.pages || 0), 0);
    const totalPrintRev = rangePrintJobs.reduce((s, j) => s + Number(j.totalAmount || 0), 0);
    const avgRate = recordedPages > 0 ? totalPrintRev / recordedPages : 10;
    const startVal = Number(meterStart);
    const endVal = Number(meterEnd);
    const meterValid = meterStart.trim() !== '' && meterEnd.trim() !== '' && Number.isFinite(startVal) && Number.isFinite(endVal) && endVal >= startVal;
    const meterPages = meterValid ? endVal - startVal : 0;
    const diffPages = meterValid ? meterPages - recordedPages : 0;
    return (
      <div className="space-y-6">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
          <h4 className="text-sm font-bold">Expected Printer Meter Counter Audit</h4>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
            <div>
              <label className="block text-xs font-semibold mb-1">Opening Meter Counter</label>
              <input type="number" min={0} value={meterStart} onChange={(e) => setMeterStart(e.target.value)} placeholder="e.g. 14200" className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono" />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Closing Meter Counter</label>
              <input type="number" min={0} value={meterEnd} onChange={(e) => setMeterEnd(e.target.value)} placeholder="e.g. 14450" className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono" />
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs font-mono">
              <div className="text-slate-500">Logged vs Meter</div>
              <div className="font-bold mt-0.5">{recordedPages} logged · {meterValid ? `${meterPages} meter` : 'Enter meters'}</div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs font-mono">
              <div className="text-slate-500">Unlogged Variance</div>
              <div className={`font-bold mt-0.5 ${diffPages > 0 ? 'text-red-600' : 'text-green-600'}`}>
                {meterValid ? `${diffPages} pgs (~${formatKES(Math.abs(diffPages) * avgRate)})` : '-'}
              </div>
            </div>
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr><th className="py-3 px-4">Date</th><th className="py-3 px-4">Job Type</th><th className="py-3 px-4 text-right">Pages</th><th className="py-3 px-4">Method</th><th className="py-3 px-4">Attendant</th><th className="py-3 px-4 text-right">Amount</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                {rangePrintJobs.map((j) => (
                  <tr key={j.id}><td className="py-2.5 px-4">{j.date}</td><td className="py-2.5 px-4 font-sans font-semibold">{j.jobType}</td><td className="py-2.5 px-4 text-right">{j.pages}</td><td className="py-2.5 px-4 uppercase">{j.paymentMethod}</td><td className="py-2.5 px-4 font-sans">{j.attendantName}</td><td className="py-2.5 px-4 text-right font-bold">{formatKES(j.totalAmount)}</td></tr>
                ))}
                {rangePrintJobs.length === 0 && <tr><td colSpan={6} className="py-8 text-center font-sans text-slate-500">No print jobs logged in this period.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  if (reportId === 'cyber_packages_wallet') {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-[11px] text-slate-500">Voucher Counts</div>
            <div className="text-sm font-bold font-mono mt-1">{voucherBreakdown.counts.available} avail · {voucherBreakdown.counts.sold} sold · {voucherBreakdown.counts.used} used</div>
          </div>
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-[11px] text-slate-500">Vouchers Sold Value</div>
            <div className="text-lg font-bold font-mono tabular-nums text-green-600 mt-1">{formatKES(voucherBreakdown.counts.revenue)}</div>
          </div>
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-[11px] text-slate-500">Wallet Top-ups vs Spent</div>
            <div className="text-sm font-bold font-mono tabular-nums mt-1">+{formatKES(walletSummary.topups)} / -{formatKES(walletSummary.spent)}</div>
          </div>
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-[11px] text-slate-500">Outstanding Wallet Liability</div>
            <div className="text-lg font-bold font-mono tabular-nums text-blue-900 dark:text-blue-400 mt-1">{formatKES(walletSummary.liability)}</div>
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800"><h4 className="text-sm font-bold">Active Prepaid Packages ({cyberPackages.length}) &amp; Vouchers</h4></div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr><th className="py-3 px-4">Voucher Code</th><th className="py-3 px-4">Package</th><th className="py-3 px-4">Customer</th><th className="py-3 px-4">Status</th><th className="py-3 px-4 text-right">Value</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                {voucherBreakdown.filtered.slice(0, 80).map((v) => (
                  <tr key={v.id}><td className="py-2.5 px-4 font-bold">{v.code}</td><td className="py-2.5 px-4 font-sans">{v.packageName}</td><td className="py-2.5 px-4 font-sans">{v.customerName || '-'}</td><td className="py-2.5 px-4 uppercase">{v.status}</td><td className="py-2.5 px-4 text-right">{formatKES(v.price)}</td></tr>
                ))}
                {voucherBreakdown.filtered.length === 0 && <tr><td colSpan={5} className="py-8 text-center font-sans text-slate-500">No vouchers found.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  if (reportId === 'cyber_unpaid_waived') {
    const combined = [...unpaidAndWaived.unpaid, ...unpaidAndWaived.waivedOrAdjusted];
    return (
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr><th className="py-3 px-4">Station</th><th className="py-3 px-4">Customer</th><th className="py-3 px-4">Status</th><th className="py-3 px-4 text-right">Discount / Waived</th><th className="py-3 px-4">Reason</th><th className="py-3 px-4">Approver</th><th className="py-3 px-4 text-right">Final Total</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
              {combined.map((s) => (
                <tr key={s.id}>
                  <td className="py-2.5 px-4 font-sans font-semibold">{s.stationName}</td>
                  <td className="py-2.5 px-4 font-sans">{s.customerName}</td>
                  <td className={`py-2.5 px-4 uppercase font-bold ${s.status === 'pending_payment' ? 'text-red-600' : 'text-amber-600'}`}>{s.status}</td>
                  <td className="py-2.5 px-4 text-right">{formatKES(s.discount || 0)}</td>
                  <td className="py-2.5 px-4 font-sans text-slate-500">{s.waiveReason || s.adjustedReason || 'Awaiting payment'}</td>
                  <td className="py-2.5 px-4 font-sans">{memberNameMap.get(s.adjustedBy || '') || s.attendantName}</td>
                  <td className="py-2.5 px-4 text-right font-bold">{formatKES(s.totalCost)}</td>
                </tr>
              ))}
              {combined.length === 0 && <tr><td colSpan={7} className="py-8 text-center font-sans text-slate-500">No unpaid or waived/adjusted sessions found.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  // cyber_eod_variance
  return (
    <div className="space-y-6">
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800"><h4 className="text-sm font-bold">End-of-Day Closing Variances &amp; Drawer Shifts</h4></div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr><th className="py-3 px-4">Date</th><th className="py-3 px-4">Branch / Cashier</th><th className="py-3 px-4 text-right">Expected Cash</th><th className="py-3 px-4 text-right">Counted Cash</th><th className="py-3 px-4 text-right">Variance</th><th className="py-3 px-4">Notes</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
              {ctx.closingReports.map((r) => (
                <tr key={r.id}>
                  <td className="py-2.5 px-4 font-semibold">{r.date}</td>
                  <td className="py-2.5 px-4 font-sans">{r.branchName} · {r.closedByName}</td>
                  <td className="py-2.5 px-4 text-right">{formatKES(r.expectedCash)}</td>
                  <td className="py-2.5 px-4 text-right">{formatKES(r.countedCash)}</td>
                  <td className={`py-2.5 px-4 text-right font-bold ${r.variance === 0 ? 'text-green-600' : 'text-red-600'}`}>{r.variance >= 0 ? '+' : ''}{formatKES(r.variance)}</td>
                  <td className="py-2.5 px-4 font-sans text-slate-500">{r.notes || '-'}</td>
                </tr>
              ))}
              {filteredShifts.map((sh) => (
                <tr key={sh.id}>
                  <td className="py-2.5 px-4">{getBusinessDateISO(sh.openedAt, ctx.timezone)}</td>
                  <td className="py-2.5 px-4 font-sans">Shift: {sh.cashierName}</td>
                  <td className="py-2.5 px-4 text-right">{formatKES(sh.expectedCash)}</td>
                  <td className="py-2.5 px-4 text-right">{formatKES(sh.closingCashCount)}</td>
                  <td className={`py-2.5 px-4 text-right font-bold ${sh.variance === 0 ? 'text-green-600' : 'text-red-600'}`}>{sh.variance >= 0 ? '+' : ''}{formatKES(sh.variance)}</td>
                  <td className="py-2.5 px-4 font-sans text-slate-500">{sh.notes || sh.status}</td>
                </tr>
              ))}
              {ctx.closingReports.length === 0 && filteredShifts.length === 0 && (
                <tr><td colSpan={6} className="py-8 text-center font-sans text-slate-500">No EOD closing reports or shifts recorded yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
