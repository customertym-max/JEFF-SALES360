import React, { useEffect, useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { ChevronLeft, ChevronRight, Eye, Loader2, Receipt } from 'lucide-react';
import { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import {
  fetchDailyProductStatsRange,
  fetchDetailedSalesForDay,
} from '../../services/firestoreService';
import { DailyProductStat, formatKES, Product, ReportId, Sale } from '../../types';
import { getBusinessDateISO, shiftIsoDate } from '../../utils/reporting';
import { formatPctDelta, matchesSearch, SharedReportContext } from './reportTypes';

export const CoreReportsSection: React.FC<{
  reportId: Extract<ReportId, 'sales_summary' | 'profit_loss' | 'sales_breakdown' | 'top_slow_products'>;
  ctx: SharedReportContext;
  products: Product[];
  expenses: Array<{ branchId: string; date: string; category: string; amount: number }>;
}> = ({ reportId, ctx, products, expenses }) => {
  const [sortCol, setSortCol] = useState<'date' | 'sales' | 'profit' | 'qty'>('date');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);
  const pageSize = 15;

  // Day drill-down state for Sales Summary
  const [inspectDate, setInspectDate] = useState<string | null>(null);
  const [daySales, setDaySales] = useState<Sale[]>([]);
  const [dayCursor, setDayCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [dayHasMore, setDayHasMore] = useState(false);
  const [loadingDaySales, setLoadingDaySales] = useState(false);

  // Breakdown sub-tab
  const [breakdownTab, setBreakdownTab] = useState<'product' | 'category' | 'attendant' | 'payment'>('product');

  // Top & slow moving window
  const [slowDays, setSlowDays] = useState<7 | 14 | 30 | 60 | 90>(30);
  const [slowWindowStats, setSlowWindowStats] = useState<DailyProductStat[]>([]);
  const [loadingSlow, setLoadingSlow] = useState(false);

  useEffect(() => {
    setPage(1);
  }, [reportId, breakdownTab, ctx.dateRange.startDate, ctx.dateRange.endDate, ctx.selectedBranchId, ctx.searchQuery]);

  const loadDayDrilldown = async (dateIso: string, append = false) => {
    setInspectDate(dateIso);
    setLoadingDaySales(true);
    try {
      const res = await fetchDetailedSalesForDay({
        businessId: ctx.business.id,
        branchId: ctx.selectedBranchId,
        dateIso,
        timezone: ctx.timezone,
        pageSize: 25,
        cursor: append ? dayCursor : null,
      });
      setDaySales((prev) => (append ? [...prev, ...res.sales] : res.sales));
      setDayCursor(res.lastDoc);
      setDayHasMore(res.hasMore);
    } finally {
      setLoadingDaySales(false);
    }
  };

  useEffect(() => {
    if (reportId !== 'top_slow_products') return;
    let active = true;
    const todayIso = getBusinessDateISO(new Date(), ctx.timezone);
    const startIso = shiftIsoDate(todayIso, -(slowDays - 1));
    setLoadingSlow(true);
    fetchDailyProductStatsRange({
      businessId: ctx.business.id,
      branchId: ctx.selectedBranchId,
      startDate: startIso,
      endDate: todayIso,
    })
      .then((rows) => {
        if (active) setSlowWindowStats(rows);
      })
      .finally(() => {
        if (active) setLoadingSlow(false);
      });
    return () => {
      active = false;
    };
  }, [reportId, slowDays, ctx.business.id, ctx.selectedBranchId, ctx.timezone]);

  // Daily rows grouped by date (combines across branches when ALL is selected)
  const dailyRows = useMemo(() => {
    const map = new Map<
      string,
      {
        date: string;
        salesTotal: number;
        grossProfit: number;
        transactionCount: number;
        discountsTotal: number;
        vatTotal: number;
        voidsCount: number;
        voidsTotal: number;
        cashTotal: number;
        mpesaTotal: number;
        expensesTotal: number;
      }
    >();
    for (const s of ctx.dailyStats) {
      const cur = map.get(s.date) || {
        date: s.date,
        salesTotal: 0,
        grossProfit: 0,
        transactionCount: 0,
        discountsTotal: 0,
        vatTotal: 0,
        voidsCount: 0,
        voidsTotal: 0,
        cashTotal: 0,
        mpesaTotal: 0,
        expensesTotal: 0,
      };
      cur.salesTotal += Number(s.salesTotal || 0);
      cur.grossProfit += Number(s.grossProfit || 0);
      cur.transactionCount += Number(s.transactionCount || 0);
      cur.discountsTotal += Number(s.discountsTotal || 0);
      cur.vatTotal += Number(s.vatTotal || 0);
      cur.voidsCount += Number(s.voidsCount || 0);
      cur.voidsTotal += Number(s.voidsTotal || 0);
      cur.cashTotal += Number(s.cashTotal || 0);
      cur.mpesaTotal += Number(s.mpesaTotal || 0);
      cur.expensesTotal += Number(s.expensesTotal || 0);
      map.set(s.date, cur);
    }
    const list = Array.from(map.values()).filter((r) => matchesSearch(ctx.searchQuery, r.date));
    list.sort((a, b) => {
      const factor = sortDir === 'asc' ? 1 : -1;
      if (sortCol === 'sales') return (a.salesTotal - b.salesTotal) * factor;
      if (sortCol === 'profit') return (a.grossProfit - b.grossProfit) * factor;
      if (sortCol === 'qty') return (a.transactionCount - b.transactionCount) * factor;
      return a.date.localeCompare(b.date) * factor;
    });
    return list;
  }, [ctx.dailyStats, ctx.searchQuery, sortCol, sortDir]);

  const chartSeries = useMemo(
    () => [...dailyRows].sort((a, b) => a.date.localeCompare(b.date)),
    [dailyRows]
  );

  // Grouped product stats
  const productAgg = useMemo(() => {
    const map = new Map<
      string,
      { productId: string; name: string; category: string; isCyber: boolean; qtySold: number; revenue: number; costOfGoods: number }
    >();
    for (const p of ctx.productStats) {
      const cur = map.get(p.productId) || {
        productId: p.productId,
        name: p.productName,
        category: p.category || 'General',
        isCyber: Boolean(p.isCyber),
        qtySold: 0,
        revenue: 0,
        costOfGoods: 0,
      };
      cur.qtySold += Number(p.qtySold || 0);
      cur.revenue += Number(p.revenue || 0);
      cur.costOfGoods += Number(p.costOfGoods || 0);
      map.set(p.productId, cur);
    }
    return Array.from(map.values())
      .filter((r) => matchesSearch(ctx.searchQuery, r.name, r.category))
      .sort((a, b) => b.revenue - a.revenue);
  }, [ctx.productStats, ctx.searchQuery]);

  const categoryAgg = useMemo(() => {
    const map = new Map<string, { category: string; qtySold: number; revenue: number; costOfGoods: number }>();
    for (const p of productAgg) {
      const cat = p.category || 'General';
      const cur = map.get(cat) || { category: cat, qtySold: 0, revenue: 0, costOfGoods: 0 };
      cur.qtySold += p.qtySold;
      cur.revenue += p.revenue;
      cur.costOfGoods += p.costOfGoods;
      map.set(cat, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.revenue - a.revenue);
  }, [productAgg]);

  const staffAgg = useMemo(() => {
    const map = new Map<
      string,
      { uid: string; staffName: string; salesCount: number; salesTotal: number; voidsCount: number; discountsTotal: number }
    >();
    for (const s of ctx.staffStats) {
      const cur = map.get(s.uid) || {
        uid: s.uid,
        staffName: s.staffName,
        salesCount: 0,
        salesTotal: 0,
        voidsCount: 0,
        discountsTotal: 0,
      };
      cur.salesCount += Number(s.salesCount || 0);
      cur.salesTotal += Number(s.salesTotal || 0);
      cur.voidsCount += Number(s.voidsCount || 0);
      cur.discountsTotal += Number(s.discountsTotal || 0);
      map.set(s.uid, cur);
    }
    return Array.from(map.values())
      .filter((r) => matchesSearch(ctx.searchQuery, r.staffName))
      .sort((a, b) => b.salesTotal - a.salesTotal);
  }, [ctx.staffStats, ctx.searchQuery]);

  // P&L expense breakdown by category
  const pnlExpensesByCategory = useMemo(() => {
    const curMap = new Map<string, number>();
    const prevMap = new Map<string, number>();
    for (const e of expenses) {
      if (ctx.selectedBranchId !== 'ALL' && e.branchId !== ctx.selectedBranchId) continue;
      const dIso = getBusinessDateISO(e.date, ctx.timezone);
      const cat = e.category || 'Other';
      if (dIso >= ctx.dateRange.startDate && dIso <= ctx.dateRange.endDate) {
        curMap.set(cat, (curMap.get(cat) || 0) + Number(e.amount || 0));
      } else if (dIso >= ctx.dateRange.prevStartDate && dIso <= ctx.dateRange.prevEndDate) {
        prevMap.set(cat, (prevMap.get(cat) || 0) + Number(e.amount || 0));
      }
    }
    const cats = Array.from(new Set([...curMap.keys(), ...prevMap.keys()])).sort();
    return cats.map((cat) => ({
      category: cat,
      current: curMap.get(cat) || 0,
      previous: prevMap.get(cat) || 0,
    }));
  }, [expenses, ctx.selectedBranchId, ctx.timezone, ctx.dateRange]);

  const slowMovingProducts = useMemo(() => {
    const soldMap = new Map<string, number>();
    for (const s of slowWindowStats) {
      soldMap.set(s.productId, (soldMap.get(s.productId) || 0) + Number(s.qtySold || 0));
    }
    return products
      .filter((p) => {
        if (p.active === false) return false;
        if (ctx.selectedBranchId !== 'ALL' && p.branchId !== ctx.selectedBranchId) return false;
        if (!matchesSearch(ctx.searchQuery, p.name, p.category, p.sku)) return false;
        return (soldMap.get(p.id) || 0) === 0;
      })
      .sort((a, b) => Number(b.stockQty || 0) * Number(b.buyingPrice || 0) - Number(a.stockQty || 0) * Number(a.buyingPrice || 0));
  }, [products, slowWindowStats, ctx.selectedBranchId, ctx.searchQuery]);

  // Register active export payload
  useEffect(() => {
    if (reportId === 'sales_summary') {
      ctx.onRegisterExport({
        title: 'Sales Summary Report',
        columns: ['Date', 'Receipts', 'Gross Sales', 'Discounts', 'VAT', 'Gross Profit', 'Voids'],
        rows: dailyRows.map((r) => [
          r.date,
          r.transactionCount,
          formatKES(r.salesTotal),
          formatKES(r.discountsTotal),
          formatKES(r.vatTotal),
          formatKES(r.grossProfit),
          `${r.voidsCount} (${formatKES(r.voidsTotal)})`,
        ]),
        summaryCards: [
          { label: 'Total Sales', value: formatKES(ctx.totals.salesTotal) },
          { label: 'Receipts', value: String(ctx.totals.transactionCount) },
          { label: 'Average Ticket', value: formatKES(ctx.totals.avgTicket) },
          { label: 'Gross Profit', value: formatKES(ctx.totals.grossProfit) },
        ],
        filenameBase: 'sales_summary',
      });
    } else if (reportId === 'profit_loss') {
      const netSalesCur = Math.max(0, ctx.totals.salesTotal - ctx.totals.vatTotal);
      const netSalesPrev = Math.max(0, ctx.prevTotals.salesTotal - ctx.prevTotals.vatTotal);
      ctx.onRegisterExport({
        title: 'Profit & Loss Statement (P&L)',
        columns: ['Line Item', 'Current Period', 'Previous Period', 'Change'],
        rows: [
          ['Gross Sales', formatKES(ctx.totals.salesTotal), formatKES(ctx.prevTotals.salesTotal), formatPctDelta(ctx.totals.salesTotal, ctx.prevTotals.salesTotal).text],
          ['Less VAT', formatKES(ctx.totals.vatTotal), formatKES(ctx.prevTotals.vatTotal), formatPctDelta(ctx.totals.vatTotal, ctx.prevTotals.vatTotal).text],
          ['Net Sales', formatKES(netSalesCur), formatKES(netSalesPrev), formatPctDelta(netSalesCur, netSalesPrev).text],
          ['Cost of Goods Sold', formatKES(ctx.totals.costOfGoods), formatKES(ctx.prevTotals.costOfGoods), formatPctDelta(ctx.totals.costOfGoods, ctx.prevTotals.costOfGoods).text],
          ['Gross Profit', formatKES(ctx.totals.grossProfit), formatKES(ctx.prevTotals.grossProfit), formatPctDelta(ctx.totals.grossProfit, ctx.prevTotals.grossProfit).text],
          ...pnlExpensesByCategory.map((c) => [`Expense: ${c.category}`, formatKES(c.current), formatKES(c.previous), formatPctDelta(c.current, c.previous).text]),
          ['Total Operating Expenses', formatKES(ctx.totals.expensesTotal), formatKES(ctx.prevTotals.expensesTotal), formatPctDelta(ctx.totals.expensesTotal, ctx.prevTotals.expensesTotal).text],
          ['Net Profit', formatKES(ctx.totals.netProfit), formatKES(ctx.prevTotals.netProfit), formatPctDelta(ctx.totals.netProfit, ctx.prevTotals.netProfit).text],
        ],
        summaryCards: [
          { label: 'Net Sales', value: formatKES(netSalesCur) },
          { label: 'Gross Profit', value: `${formatKES(ctx.totals.grossProfit)} (${ctx.totals.grossMarginPct.toFixed(1)}%)` },
          { label: 'Operating Expenses', value: formatKES(ctx.totals.expensesTotal) },
          { label: 'Net Profit', value: `${formatKES(ctx.totals.netProfit)} (${ctx.totals.netMarginPct.toFixed(1)}%)` },
        ],
        filenameBase: 'profit_and_loss',
      });
    } else if (reportId === 'sales_breakdown') {
      if (breakdownTab === 'product') {
        ctx.onRegisterExport({
          title: 'Sales Breakdown by Product / Service',
          columns: ['Item', 'Category', 'Qty Sold', 'Revenue', 'Est. Profit'],
          rows: productAgg.map((r) => [r.name, r.category, r.qtySold, formatKES(r.revenue), formatKES(r.revenue - r.costOfGoods)]),
          filenameBase: 'sales_by_product',
        });
      } else if (breakdownTab === 'category') {
        ctx.onRegisterExport({
          title: 'Sales Breakdown by Category',
          columns: ['Category', 'Qty Sold', 'Revenue', 'COGS', 'Gross Profit'],
          rows: categoryAgg.map((r) => [r.category, r.qtySold, formatKES(r.revenue), formatKES(r.costOfGoods), formatKES(r.revenue - r.costOfGoods)]),
          filenameBase: 'sales_by_category',
        });
      } else if (breakdownTab === 'attendant') {
        ctx.onRegisterExport({
          title: 'Sales Breakdown by Attendant',
          columns: ['Staff Member', 'Receipts', 'Sales Total', 'Discounts', 'Voids'],
          rows: staffAgg.map((r) => [r.staffName, r.salesCount, formatKES(r.salesTotal), formatKES(r.discountsTotal), r.voidsCount]),
          filenameBase: 'sales_by_attendant',
        });
      } else {
        ctx.onRegisterExport({
          title: 'Sales Breakdown by Payment Method',
          columns: ['Payment Method', 'Amount (KES)', 'Share %'],
          rows: [
            ['Cash', formatKES(ctx.totals.cashTotal), ctx.totals.salesTotal > 0 ? `${((ctx.totals.cashTotal / ctx.totals.salesTotal) * 100).toFixed(1)}%` : '0%'],
            ['M-Pesa', formatKES(ctx.totals.mpesaTotal), ctx.totals.salesTotal > 0 ? `${((ctx.totals.mpesaTotal / ctx.totals.salesTotal) * 100).toFixed(1)}%` : '0%'],
            ['Card', formatKES(ctx.totals.cardTotal), ctx.totals.salesTotal > 0 ? `${((ctx.totals.cardTotal / ctx.totals.salesTotal) * 100).toFixed(1)}%` : '0%'],
            ['Credit / Debt', formatKES(ctx.totals.creditTotal), ctx.totals.salesTotal > 0 ? `${((ctx.totals.creditTotal / ctx.totals.salesTotal) * 100).toFixed(1)}%` : '0%'],
            ['Prepaid Wallet', formatKES(ctx.totals.walletTotal), ctx.totals.salesTotal > 0 ? `${((ctx.totals.walletTotal / ctx.totals.salesTotal) * 100).toFixed(1)}%` : '0%'],
          ],
          filenameBase: 'sales_by_payment_method',
        });
      }
    } else if (reportId === 'top_slow_products') {
      ctx.onRegisterExport({
        title: `Slow-Moving Products (Not sold in ${slowDays} days)`,
        columns: ['Product', 'Category', 'Stock Qty', 'Cost Value At Risk'],
        rows: slowMovingProducts.map((p) => [
          p.name,
          p.category || 'General',
          p.stockQty,
          formatKES(Number(p.stockQty || 0) * Number(p.buyingPrice || 0)),
        ]),
        filenameBase: `slow_moving_${slowDays}d`,
      });
    }
  }, [reportId, dailyRows, ctx.totals, ctx.prevTotals, pnlExpensesByCategory, breakdownTab, productAgg, categoryAgg, staffAgg, slowDays, slowMovingProducts]);

  // -------------------------------------------------------------------------
  // 1. SALES SUMMARY
  // -------------------------------------------------------------------------
  if (reportId === 'sales_summary') {
    const totalPages = Math.max(1, Math.ceil(dailyRows.length / pageSize));
    const paged = dailyRows.slice((page - 1) * pageSize, page * pageSize);

    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {[
            { label: 'Total Sales', value: formatKES(ctx.totals.salesTotal), cls: 'text-blue-900 dark:text-blue-400' },
            { label: 'Receipts', value: String(ctx.totals.transactionCount), cls: 'text-slate-900 dark:text-white' },
            { label: 'Avg Ticket', value: formatKES(ctx.totals.avgTicket), cls: 'text-slate-900 dark:text-white' },
            { label: 'Discounts', value: formatKES(ctx.totals.discountsTotal), cls: 'text-amber-600' },
            { label: 'Output VAT', value: formatKES(ctx.totals.vatTotal), cls: 'text-slate-900 dark:text-white' },
            { label: `Voids (${ctx.totals.voidsCount})`, value: formatKES(ctx.totals.voidsTotal), cls: 'text-red-600' },
          ].map((k) => (
            <div key={k.label} className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-[11px] text-slate-500">{k.label}</div>
              <div className={`mt-1 text-lg font-bold font-mono tabular-nums ${k.cls}`}>{k.value}</div>
            </div>
          ))}
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Daily Revenue &amp; Gross Profit</h3>
            <span className="text-xs text-slate-500 font-mono">{ctx.dateRange.label}</span>
          </div>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartSeries} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} tickFormatter={(v: number) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))} />
                <Tooltip formatter={(val: unknown, name?: string | number) => [formatKES(Number(val || 0)), name === 'salesTotal' ? 'Sales' : 'Gross Profit']} />
                <Area type="monotone" dataKey="salesTotal" stroke="#1E3A8A" fill="#1E3A8A" fillOpacity={0.14} strokeWidth={2} />
                <Area type="monotone" dataKey="grossProfit" stroke="#16A34A" fill="#16A34A" fillOpacity={0.12} strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
            <h4 className="text-sm font-bold text-slate-900 dark:text-white">Daily Summary Breakdown</h4>
            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => {
                  if (sortCol === 'date') setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
                  else { setSortCol('date'); setSortDir('desc'); }
                }}
                className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
              >
                Sort Date
              </button>
              <button
                type="button"
                onClick={() => {
                  if (sortCol === 'sales') setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
                  else { setSortCol('sales'); setSortDir('desc'); }
                }}
                className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
              >
                Sort Sales
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr>
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4 text-right">Receipts</th>
                  <th className="py-3 px-4 text-right">Sales</th>
                  <th className="py-3 px-4 text-right">Discounts</th>
                  <th className="py-3 px-4 text-right">VAT</th>
                  <th className="py-3 px-4 text-right">Gross Profit</th>
                  <th className="py-3 px-4 text-right">Voids</th>
                  <th className="py-3 px-4 text-right">Drill-Down</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                {paged.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center font-sans text-slate-500">
                      No daily summary records found for {ctx.dateRange.label}. If you have older sales, an owner can click &quot;Rebuild Summaries&quot;.
                    </td>
                  </tr>
                ) : (
                  paged.map((r) => (
                    <tr key={r.date} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-2.5 px-4 font-semibold">{r.date}</td>
                      <td className="py-2.5 px-4 text-right">{r.transactionCount}</td>
                      <td className="py-2.5 px-4 text-right font-bold">{formatKES(r.salesTotal)}</td>
                      <td className="py-2.5 px-4 text-right text-amber-600">{formatKES(r.discountsTotal)}</td>
                      <td className="py-2.5 px-4 text-right">{formatKES(r.vatTotal)}</td>
                      <td className="py-2.5 px-4 text-right text-green-600">{formatKES(r.grossProfit)}</td>
                      <td className="py-2.5 px-4 text-right text-red-600">{r.voidsCount}</td>
                      <td className="py-2.5 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => void loadDayDrilldown(r.date, false)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-[11px] font-sans font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Eye className="w-3.5 h-3.5" /> Inspect Day
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          {totalPages > 1 && (
            <div className="px-4 py-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
              <span className="text-slate-500 font-mono">Page {page} of {totalPages}</span>
              <div className="flex items-center gap-1.5">
                <button type="button" disabled={page <= 1} onClick={() => setPage((p) => Math.max(1, p - 1))} className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40">
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button type="button" disabled={page >= totalPages} onClick={() => setPage((p) => Math.min(totalPages, p + 1))} className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40">
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Paginated single-day drill-down */}
        {inspectDate && (
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-900 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between">
              <div className="text-sm font-bold">Receipts for {inspectDate}</div>
              <button type="button" onClick={() => setInspectDate(null)} className="text-xs font-semibold text-slate-500 hover:text-slate-900">
                Close Drill-Down
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr>
                    <th className="py-2.5 px-4">Receipt #</th>
                    <th className="py-2.5 px-4">Customer</th>
                    <th className="py-2.5 px-4">Cashier</th>
                    <th className="py-2.5 px-4">Method</th>
                    <th className="py-2.5 px-4">Status</th>
                    <th className="py-2.5 px-4 text-right">Total</th>
                    <th className="py-2.5 px-4 text-right">View</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                  {daySales.length === 0 && !loadingDaySales ? (
                    <tr><td colSpan={7} className="py-6 text-center font-sans text-slate-500">No individual receipts returned for this day.</td></tr>
                  ) : (
                    daySales.map((s) => (
                      <tr key={s.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                        <td className="py-2 px-4 font-bold">{s.receiptNumber}</td>
                        <td className="py-2 px-4 font-sans">{s.customerName}</td>
                        <td className="py-2 px-4 font-sans">{s.cashierName}</td>
                        <td className="py-2 px-4 uppercase">{s.paymentMethod}</td>
                        <td className={`py-2 px-4 uppercase font-bold ${s.status === 'voided' ? 'text-red-600' : 'text-green-600'}`}>{s.status}</td>
                        <td className="py-2 px-4 text-right font-bold">{formatKES(s.totalAmount)}</td>
                        <td className="py-2 px-4 text-right">
                          <button type="button" onClick={() => ctx.onInspectSale(s)} className="inline-flex items-center gap-1 text-blue-900 dark:text-blue-400 font-sans font-semibold hover:underline">
                            <Receipt className="w-3.5 h-3.5" /> Receipt
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            {(loadingDaySales || dayHasMore) && (
              <div className="p-3 border-t border-slate-100 dark:border-slate-800 text-center">
                <button
                  type="button"
                  disabled={loadingDaySales}
                  onClick={() => void loadDayDrilldown(inspectDate, true)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold"
                >
                  {loadingDaySales && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {loadingDaySales ? 'Loading receipts...' : 'Load More Receipts'}
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // 2. PROFIT & LOSS
  // -------------------------------------------------------------------------
  if (reportId === 'profit_loss') {
    const netSalesCur = Math.max(0, ctx.totals.salesTotal - ctx.totals.vatTotal);
    const netSalesPrev = Math.max(0, ctx.prevTotals.salesTotal - ctx.prevTotals.vatTotal);
    const lines: Array<{ label: string; cur: number; prev: number; bold?: boolean; indent?: boolean }> = [
      { label: 'Gross Sales Revenue', cur: ctx.totals.salesTotal, prev: ctx.prevTotals.salesTotal, bold: true },
      { label: 'Less: Output VAT Collected', cur: -ctx.totals.vatTotal, prev: -ctx.prevTotals.vatTotal, indent: true },
      { label: 'Net Sales Revenue', cur: netSalesCur, prev: netSalesPrev, bold: true },
      { label: 'Less: Cost of Goods Sold (COGS)', cur: -ctx.totals.costOfGoods, prev: -ctx.prevTotals.costOfGoods, indent: true },
      { label: `Gross Profit (${ctx.totals.grossMarginPct.toFixed(1)}% margin)`, cur: ctx.totals.grossProfit, prev: ctx.prevTotals.grossProfit, bold: true },
      ...pnlExpensesByCategory.map((c) => ({
        label: `Expense · ${c.category}`,
        cur: -c.current,
        prev: -c.previous,
        indent: true,
      })),
      { label: 'Total Operating Expenses', cur: -ctx.totals.expensesTotal, prev: -ctx.prevTotals.expensesTotal, bold: true },
      { label: `Net Profit / (Loss) (${ctx.totals.netMarginPct.toFixed(1)}% margin)`, cur: ctx.totals.netProfit, prev: ctx.prevTotals.netProfit, bold: true },
    ];

    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            { label: 'Net Sales', value: formatKES(netSalesCur), delta: formatPctDelta(netSalesCur, netSalesPrev) },
            { label: 'Gross Profit', value: `${formatKES(ctx.totals.grossProfit)} (${ctx.totals.grossMarginPct.toFixed(1)}%)`, delta: formatPctDelta(ctx.totals.grossProfit, ctx.prevTotals.grossProfit) },
            { label: 'Operating Expenses', value: formatKES(ctx.totals.expensesTotal), delta: formatPctDelta(ctx.totals.expensesTotal, ctx.prevTotals.expensesTotal) },
            { label: 'Net Profit', value: `${formatKES(ctx.totals.netProfit)} (${ctx.totals.netMarginPct.toFixed(1)}%)`, delta: formatPctDelta(ctx.totals.netProfit, ctx.prevTotals.netProfit) },
          ].map((k) => (
            <div key={k.label} className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-[11px] text-slate-500">{k.label}</div>
              <div className="mt-1 text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">{k.value}</div>
              <div className="mt-0.5 text-[11px] font-mono text-slate-500">vs prev period: {k.delta.text}</div>
            </div>
          ))}
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800">
            <h4 className="text-sm font-bold text-slate-900 dark:text-white">Income Statement ({ctx.dateRange.label})</h4>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr>
                  <th className="py-3 px-4">Account</th>
                  <th className="py-3 px-4 text-right">Current Period</th>
                  <th className="py-3 px-4 text-right">Previous Period</th>
                  <th className="py-3 px-4 text-right">Variance (%)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                {lines.map((ln, i) => {
                  const d = formatPctDelta(Math.abs(ln.cur), Math.abs(ln.prev));
                  return (
                    <tr key={i} className={ln.bold ? 'bg-slate-50/70 dark:bg-slate-950/60 font-bold' : ''}>
                      <td className={`py-2.5 px-4 font-sans ${ln.indent ? 'pl-8 text-slate-600 dark:text-slate-400' : 'text-slate-900 dark:text-white'}`}>
                        {ln.label}
                      </td>
                      <td className={`py-2.5 px-4 text-right ${ln.label.startsWith('Net Profit') ? (ln.cur >= 0 ? 'text-green-600' : 'text-red-600') : ''}`}>
                        {formatKES(ln.cur)}
                      </td>
                      <td className="py-2.5 px-4 text-right text-slate-500">{formatKES(ln.prev)}</td>
                      <td className="py-2.5 px-4 text-right text-slate-500">{d.text}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // 3. SALES BREAKDOWN (4 sub-tabs)
  // -------------------------------------------------------------------------
  if (reportId === 'sales_breakdown') {
    const paymentRows = [
      { method: 'Cash', amount: ctx.totals.cashTotal },
      { method: 'M-Pesa', amount: ctx.totals.mpesaTotal },
      { method: 'Card', amount: ctx.totals.cardTotal },
      { method: 'Credit / Debt', amount: ctx.totals.creditTotal },
      { method: 'Prepaid Wallet', amount: ctx.totals.walletTotal },
    ];
    const chartData =
      breakdownTab === 'product'
        ? productAgg.slice(0, 10).map((p) => ({ name: p.name.slice(0, 16), revenue: p.revenue }))
        : breakdownTab === 'category'
        ? categoryAgg.slice(0, 10).map((c) => ({ name: c.category.slice(0, 16), revenue: c.revenue }))
        : breakdownTab === 'attendant'
        ? staffAgg.slice(0, 10).map((s) => ({ name: s.staffName.slice(0, 16), revenue: s.salesTotal }))
        : paymentRows.map((p) => ({ name: p.method, revenue: p.amount }));

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl w-fit">
          {(
            [
              { id: 'product', label: 'By Product / Service' },
              { id: 'category', label: 'By Category' },
              { id: 'attendant', label: 'By Attendant' },
              { id: 'payment', label: 'By Payment Method' },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setBreakdownTab(t.id)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap ${
                breakdownTab === t.id
                  ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="name" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} tickFormatter={(v: number) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))} />
                <Tooltip formatter={(val: unknown) => [formatKES(Number(val || 0)), 'Revenue']} />
                <Bar dataKey="revenue" fill="#1E3A8A" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="overflow-x-auto">
            {breakdownTab === 'product' && (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr>
                    <th className="py-3 px-4">Item</th>
                    <th className="py-3 px-4">Category</th>
                    <th className="py-3 px-4 text-right">Qty Sold</th>
                    <th className="py-3 px-4 text-right">Revenue</th>
                    <th className="py-3 px-4 text-right">Est. Profit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                  {productAgg.slice((page - 1) * pageSize, page * pageSize).map((r) => (
                    <tr key={r.productId}>
                      <td className="py-2.5 px-4 font-sans font-semibold">{r.name}</td>
                      <td className="py-2.5 px-4 font-sans text-slate-500">{r.category}</td>
                      <td className="py-2.5 px-4 text-right">{r.qtySold}</td>
                      <td className="py-2.5 px-4 text-right font-bold">{formatKES(r.revenue)}</td>
                      <td className="py-2.5 px-4 text-right text-green-600">{formatKES(r.revenue - r.costOfGoods)}</td>
                    </tr>
                  ))}
                  {productAgg.length === 0 && (
                    <tr><td colSpan={5} className="py-8 text-center font-sans text-slate-500">No item sales in this range.</td></tr>
                  )}
                </tbody>
              </table>
            )}
            {breakdownTab === 'category' && (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr>
                    <th className="py-3 px-4">Category / Department</th>
                    <th className="py-3 px-4 text-right">Units Sold</th>
                    <th className="py-3 px-4 text-right">Revenue</th>
                    <th className="py-3 px-4 text-right">Gross Profit</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                  {categoryAgg.map((c) => (
                    <tr key={c.category}>
                      <td className="py-2.5 px-4 font-sans font-semibold">{c.category}</td>
                      <td className="py-2.5 px-4 text-right">{c.qtySold}</td>
                      <td className="py-2.5 px-4 text-right font-bold">{formatKES(c.revenue)}</td>
                      <td className="py-2.5 px-4 text-right text-green-600">{formatKES(c.revenue - c.costOfGoods)}</td>
                    </tr>
                  ))}
                  {categoryAgg.length === 0 && (
                    <tr><td colSpan={4} className="py-8 text-center font-sans text-slate-500">No category sales in this range.</td></tr>
                  )}
                </tbody>
              </table>
            )}
            {breakdownTab === 'attendant' && (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr>
                    <th className="py-3 px-4">Staff Member</th>
                    <th className="py-3 px-4 text-right">Receipts</th>
                    <th className="py-3 px-4 text-right">Sales Total</th>
                    <th className="py-3 px-4 text-right">Discounts Given</th>
                    <th className="py-3 px-4 text-right">Voids</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                  {staffAgg.map((s) => (
                    <tr key={s.uid}>
                      <td className="py-2.5 px-4 font-sans font-semibold">{s.staffName}</td>
                      <td className="py-2.5 px-4 text-right">{s.salesCount}</td>
                      <td className="py-2.5 px-4 text-right font-bold">{formatKES(s.salesTotal)}</td>
                      <td className="py-2.5 px-4 text-right text-amber-600">{formatKES(s.discountsTotal)}</td>
                      <td className="py-2.5 px-4 text-right text-red-600">{s.voidsCount}</td>
                    </tr>
                  ))}
                  {staffAgg.length === 0 && (
                    <tr><td colSpan={5} className="py-8 text-center font-sans text-slate-500">No staff sales in this range.</td></tr>
                  )}
                </tbody>
              </table>
            )}
            {breakdownTab === 'payment' && (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr>
                    <th className="py-3 px-4">Payment Method</th>
                    <th className="py-3 px-4 text-right">Amount</th>
                    <th className="py-3 px-4 text-right">Share %</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                  {paymentRows.map((p) => (
                    <tr key={p.method}>
                      <td className="py-2.5 px-4 font-sans font-semibold">{p.method}</td>
                      <td className="py-2.5 px-4 text-right font-bold">{formatKES(p.amount)}</td>
                      <td className="py-2.5 px-4 text-right">
                        {ctx.totals.salesTotal > 0 ? `${((p.amount / ctx.totals.salesTotal) * 100).toFixed(1)}%` : '0.0%'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // 4. TOP & SLOW-MOVING PRODUCTS
  // -------------------------------------------------------------------------
  return (
    <div className="space-y-6">
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800">
          <h4 className="text-sm font-bold text-slate-900 dark:text-white">Top Sellers ({ctx.dateRange.label})</h4>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr>
                <th className="py-3 px-4">#</th>
                <th className="py-3 px-4">Product / Service</th>
                <th className="py-3 px-4">Category</th>
                <th className="py-3 px-4 text-right">Qty Sold</th>
                <th className="py-3 px-4 text-right">Revenue</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
              {productAgg.slice(0, 20).map((p, idx) => (
                <tr key={p.productId}>
                  <td className="py-2.5 px-4 text-slate-500">{idx + 1}</td>
                  <td className="py-2.5 px-4 font-sans font-semibold">{p.name}</td>
                  <td className="py-2.5 px-4 font-sans text-slate-500">{p.category}</td>
                  <td className="py-2.5 px-4 text-right">{p.qtySold}</td>
                  <td className="py-2.5 px-4 text-right font-bold text-green-600">{formatKES(p.revenue)}</td>
                </tr>
              ))}
              {productAgg.length === 0 && (
                <tr><td colSpan={5} className="py-8 text-center font-sans text-slate-500">No items sold in selected period.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h4 className="text-sm font-bold text-slate-900 dark:text-white">
              Slow-Moving Inventory (0 sold in last {slowDays} days)
            </h4>
            <p className="text-xs text-slate-500">
              {slowMovingProducts.length} active product(s) with zero sales in window.
            </p>
          </div>
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
            {([7, 14, 30, 60, 90] as const).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setSlowDays(d)}
                className={`px-2.5 py-1 text-xs font-semibold rounded-lg ${
                  slowDays === d ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm' : 'text-slate-500'
                }`}
              >
                {d}d
              </button>
            ))}
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr>
                <th className="py-3 px-4">Product</th>
                <th className="py-3 px-4">Category</th>
                <th className="py-3 px-4 text-right">Stock On Hand</th>
                <th className="py-3 px-4 text-right">Buying Cost Tied Up</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
              {loadingSlow ? (
                <tr><td colSpan={4} className="py-8 text-center font-sans text-slate-500">Checking product movement...</td></tr>
              ) : slowMovingProducts.length === 0 ? (
                <tr><td colSpan={4} className="py-8 text-center font-sans text-slate-500">Every active product has moved within {slowDays} days.</td></tr>
              ) : (
                slowMovingProducts.slice(0, 50).map((p) => (
                  <tr key={p.id}>
                    <td className="py-2.5 px-4 font-sans font-semibold">{p.name}</td>
                    <td className="py-2.5 px-4 font-sans text-slate-500">{p.category || 'General'}</td>
                    <td className="py-2.5 px-4 text-right">{p.stockQty} {p.unit}</td>
                    <td className="py-2.5 px-4 text-right font-bold text-amber-600">
                      {formatKES(Number(p.stockQty || 0) * Number(p.buyingPrice || 0))}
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
