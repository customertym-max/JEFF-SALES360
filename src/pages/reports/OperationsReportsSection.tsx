import React, { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download } from 'lucide-react';
import {
  AttendanceRecord,
  BusinessMember,
  Customer,
  DebtPayment,
  Expense,
  formatKES,
  PayrollNote,
  Product,
  Purchase,
  ReportId,
  Sale,
  StaffHRProfile,
  StockMovement,
  Supplier,
  SupplierPayment,
} from '../../types';
import { exportCustomerStatementPDF } from '../../utils/pdfExport';
import { getBusinessDateISO } from '../../utils/reporting';
import { formatPctDelta, matchesSearch, SharedReportContext } from './reportTypes';

export const OperationsReportsSection: React.FC<{
  reportId: Extract<
    ReportId,
    | 'stock_valuation'
    | 'expiring_stock'
    | 'expenses'
    | 'customer_debts'
    | 'suppliers'
    | 'staff_reports'
    | 'tax_vat'
    | 'audit_log'
  >;
  ctx: SharedReportContext;
  products: Product[];
  stockMovements: StockMovement[];
  expenses: Expense[];
  customers: Customer[];
  debtPayments: DebtPayment[];
  sales: Sale[];
  suppliers: Supplier[];
  purchases: Purchase[];
  supplierPayments: SupplierPayment[];
  members: BusinessMember[];
  attendance: AttendanceRecord[];
  staffHR: StaffHRProfile[];
  payrollNotes: PayrollNote[];
}> = ({
  reportId,
  ctx,
  products,
  stockMovements,
  expenses,
  customers,
  debtPayments,
  sales,
  suppliers,
  purchases,
  supplierPayments,
  members,
  attendance,
  staffHR,
  payrollNotes,
}) => {
  const [stockTab, setStockTab] = useState<'valuation' | 'movements'>('valuation');
  const [expiryWindow, setExpiryWindow] = useState<'all' | 'expired' | '7' | '30' | '90'>('30');
  const [expenseTab, setExpenseTab] = useState<'category' | 'payee' | 'month' | 'entries'>('category');
  const [supplierTab, setSupplierTab] = useState<'balances' | 'pos' | 'payments'>('balances');
  const [staffTab, setStaffTab] = useState<'sales' | 'attendance' | 'payroll'>('sales');
  const [payrollMonth, setPayrollMonth] = useState(() => getBusinessDateISO(new Date(), ctx.timezone).slice(0, 7));
  const [auditActionFilter, setAuditActionFilter] = useState('ALL');
  const [auditActorFilter, setAuditActorFilter] = useState('ALL');

  const branchProducts = useMemo(
    () =>
      products.filter(
        (p) =>
          p.active !== false &&
          (ctx.selectedBranchId === 'ALL' || p.branchId === ctx.selectedBranchId) &&
          matchesSearch(ctx.searchQuery, p.name, p.category, p.sku, p.barcode)
      ),
    [products, ctx.selectedBranchId, ctx.searchQuery]
  );

  // Stock Valuation
  const stockSummary = useMemo(() => {
    let costValue = 0;
    let retailValue = 0;
    let lowCount = 0;
    let outCount = 0;
    for (const p of branchProducts) {
      const qty = Math.max(0, Number(p.stockQty || 0));
      costValue += qty * Number(p.buyingPrice || 0);
      retailValue += qty * Number(p.sellingPrice || 0);
      if (p.stockQty <= 0) outCount += 1;
      else if (p.stockQty <= p.reorderLevel) lowCount += 1;
    }
    return {
      costValue,
      retailValue,
      potentialProfit: retailValue - costValue,
      lowCount,
      outCount,
    };
  }, [branchProducts]);

  const filteredMovements = useMemo(
    () =>
      stockMovements.filter((m) => {
        if (ctx.selectedBranchId !== 'ALL' && m.branchId !== ctx.selectedBranchId) return false;
        const dt = m.createdAt?.toDate?.();
        if (dt) {
          const dIso = getBusinessDateISO(dt, ctx.timezone);
          if (dIso < ctx.dateRange.startDate || dIso > ctx.dateRange.endDate) return false;
        }
        return matchesSearch(ctx.searchQuery, m.productName, m.type, m.reason, m.userName);
      }),
    [stockMovements, ctx.selectedBranchId, ctx.timezone, ctx.dateRange, ctx.searchQuery]
  );

  // Expiring Stock
  const expiringRows = useMemo(() => {
    const todayIso = getBusinessDateISO(new Date(), ctx.timezone);
    const todayMs = new Date(`${todayIso}T00:00:00Z`).getTime();
    return branchProducts
      .filter((p) => Boolean(p.expiryDate))
      .map((p) => {
        const expMs = new Date(`${p.expiryDate}T00:00:00Z`).getTime();
        const daysLeft = Number.isFinite(expMs) ? Math.round((expMs - todayMs) / 86400000) : 9999;
        const qty = Math.max(0, Number(p.stockQty || 0));
        return {
          ...p,
          daysLeft,
          costAtRisk: qty * Number(p.buyingPrice || 0),
          retailAtRisk: qty * Number(p.sellingPrice || 0),
        };
      })
      .filter((r) => {
        if (expiryWindow === 'expired') return r.daysLeft < 0;
        if (expiryWindow === '7') return r.daysLeft <= 7;
        if (expiryWindow === '30') return r.daysLeft <= 30;
        if (expiryWindow === '90') return r.daysLeft <= 90;
        return r.daysLeft <= 90;
      })
      .sort((a, b) => a.daysLeft - b.daysLeft);
  }, [branchProducts, ctx.timezone, expiryWindow]);

  // Expenses
  const filteredExpenses = useMemo(
    () =>
      expenses.filter((e) => {
        if (ctx.selectedBranchId !== 'ALL' && e.branchId !== ctx.selectedBranchId) return false;
        const dIso = getBusinessDateISO(e.date, ctx.timezone);
        if (dIso < ctx.dateRange.startDate || dIso > ctx.dateRange.endDate) return false;
        return matchesSearch(ctx.searchQuery, e.category, e.payee, e.notes, e.recordedByName);
      }),
    [expenses, ctx.selectedBranchId, ctx.timezone, ctx.dateRange, ctx.searchQuery]
  );

  const expenseByCategory = useMemo(() => {
    const m = new Map<string, { category: string; count: number; total: number }>();
    for (const e of filteredExpenses) {
      const k = e.category || 'Other';
      const cur = m.get(k) || { category: k, count: 0, total: 0 };
      cur.count += 1;
      cur.total += Number(e.amount || 0);
      m.set(k, cur);
    }
    return Array.from(m.values()).sort((a, b) => b.total - a.total);
  }, [filteredExpenses]);

  const expenseByPayee = useMemo(() => {
    const m = new Map<string, { payee: string; count: number; total: number }>();
    for (const e of filteredExpenses) {
      const k = e.payee?.trim() || 'Unspecified Payee';
      const cur = m.get(k) || { payee: k, count: 0, total: 0 };
      cur.count += 1;
      cur.total += Number(e.amount || 0);
      m.set(k, cur);
    }
    return Array.from(m.values()).sort((a, b) => b.total - a.total);
  }, [filteredExpenses]);

  const expenseByMonth = useMemo(() => {
    const m = new Map<string, { month: string; count: number; total: number }>();
    for (const e of expenses) {
      if (ctx.selectedBranchId !== 'ALL' && e.branchId !== ctx.selectedBranchId) continue;
      const month = getBusinessDateISO(e.date, ctx.timezone).slice(0, 7);
      const cur = m.get(month) || { month, count: 0, total: 0 };
      cur.count += 1;
      cur.total += Number(e.amount || 0);
      m.set(month, cur);
    }
    return Array.from(m.values()).sort((a, b) => b.month.localeCompare(a.month));
  }, [expenses, ctx.selectedBranchId, ctx.timezone]);

  // Customer Debts & Ageing
  const debtAgeing = useMemo(() => {
    const todayIso = getBusinessDateISO(new Date(), ctx.timezone);
    const todayMs = new Date(`${todayIso}T00:00:00Z`).getTime();
    let b0_30 = 0;
    let b31_60 = 0;
    let b61_90 = 0;
    let b90Plus = 0;
    const debtors = customers
      .filter((c) => Number(c.creditBalance || 0) > 0 && matchesSearch(ctx.searchQuery, c.name, c.phone))
      .map((c) => {
        const refDate = c.creditDueDate || c.lastCreditSaleAt?.slice(0, 10) || todayIso;
        const refMs = new Date(`${refDate}T00:00:00Z`).getTime();
        const ageDays = Number.isFinite(refMs) ? Math.max(0, Math.round((todayMs - refMs) / 86400000)) : 0;
        const bal = Number(c.creditBalance || 0);
        let bucket = '0–30d';
        if (ageDays > 90) { b90Plus += bal; bucket = '90+d'; }
        else if (ageDays > 60) { b61_90 += bal; bucket = '61–90d'; }
        else if (ageDays > 30) { b31_60 += bal; bucket = '31–60d'; }
        else { b0_30 += bal; }
        return { ...c, ageDays, bucket };
      })
      .sort((a, b) => b.creditBalance - a.creditBalance);

    const topBuyers = [...customers]
      .filter((c) => Number(c.totalSpent || 0) > 0 && matchesSearch(ctx.searchQuery, c.name, c.phone))
      .sort((a, b) => Number(b.totalSpent || 0) - Number(a.totalSpent || 0))
      .slice(0, 15);

    return { debtors, topBuyers, b0_30, b31_60, b61_90, b90Plus, totalReceivables: b0_30 + b31_60 + b61_90 + b90Plus };
  }, [customers, ctx.timezone, ctx.searchQuery]);

  // Suppliers
  const filteredSuppliers = useMemo(
    () => suppliers.filter((s) => matchesSearch(ctx.searchQuery, s.name, s.phone, s.location)),
    [suppliers, ctx.searchQuery]
  );
  const filteredPOs = useMemo(
    () =>
      purchases.filter((po) => {
        if (ctx.selectedBranchId !== 'ALL' && po.branchId !== ctx.selectedBranchId) return false;
        return matchesSearch(ctx.searchQuery, po.poNumber, po.supplierName, po.status);
      }),
    [purchases, ctx.selectedBranchId, ctx.searchQuery]
  );
  const filteredSupPayments = useMemo(
    () =>
      supplierPayments.filter((sp) => matchesSearch(ctx.searchQuery, sp.voucherNumber, sp.supplierName, sp.reference)),
    [supplierPayments, ctx.searchQuery]
  );

  // Staff Reports
  const staffPerformanceRows = useMemo(() => {
    const map = new Map<string, { uid: string; name: string; salesCount: number; salesTotal: number; voidsCount: number; discountsTotal: number }>();
    for (const st of ctx.staffStats) {
      const cur = map.get(st.uid) || { uid: st.uid, name: st.staffName, salesCount: 0, salesTotal: 0, voidsCount: 0, discountsTotal: 0 };
      cur.salesCount += Number(st.salesCount || 0);
      cur.salesTotal += Number(st.salesTotal || 0);
      cur.voidsCount += Number(st.voidsCount || 0);
      cur.discountsTotal += Number(st.discountsTotal || 0);
      map.set(st.uid, cur);
    }
    return Array.from(map.values()).filter((r) => matchesSearch(ctx.searchQuery, r.name)).sort((a, b) => b.salesTotal - a.salesTotal);
  }, [ctx.staffStats, ctx.searchQuery]);

  const staffAttendanceSummary = useMemo(() => {
    const map = new Map<string, { uid: string; name: string; days: number; hours: number }>();
    for (const a of attendance) {
      if (ctx.selectedBranchId !== 'ALL' && a.branchId !== ctx.selectedBranchId) continue;
      if (a.date < ctx.dateRange.startDate || a.date > ctx.dateRange.endDate) continue;
      if (!matchesSearch(ctx.searchQuery, a.staffName)) continue;
      const cur = map.get(a.uid) || { uid: a.uid, name: a.staffName, days: 0, hours: 0 };
      cur.days += 1;
      if (a.clockIn && a.clockOut) {
        const hrs = Math.max(0, (new Date(a.clockOut).getTime() - new Date(a.clockIn).getTime()) / 3600000);
        if (Number.isFinite(hrs)) cur.hours += hrs;
      }
      map.set(a.uid, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.hours - a.hours);
  }, [attendance, ctx.selectedBranchId, ctx.dateRange, ctx.searchQuery]);

  const payrollSummaryRows = useMemo(() => {
    const hrMap = new Map(staffHR.map((h) => [h.uid, h]));
    return members
      .filter((m) => m.active !== false && matchesSearch(ctx.searchQuery, m.name, m.role))
      .map((m) => {
        const hr = hrMap.get(m.uid);
        const daysWorked = attendance.filter(
          (a) => a.uid === m.uid && a.date.startsWith(payrollMonth)
        ).length;
        const basePay =
          hr?.payType === 'daily' ? Number(hr.payRate || 0) * daysWorked : Number(hr?.payRate || 0);
        const notes = payrollNotes.filter((n) => n.uid === m.uid && n.month === payrollMonth);
        const bonuses = notes.filter((n) => n.type === 'bonus').reduce((s, n) => s + Number(n.amount || 0), 0);
        const advances = notes.filter((n) => n.type === 'advance' || n.type === 'deduction').reduce((s, n) => s + Number(n.amount || 0), 0);
        const paid = notes.filter((n) => n.type === 'salary_paid').reduce((s, n) => s + Number(n.amount || 0), 0);
        const netPay = Math.max(0, basePay + bonuses - advances);
        return { uid: m.uid, name: m.name, role: m.role, payType: hr?.payType || 'monthly', daysWorked, basePay, bonuses, advances, netPay, paid };
      });
  }, [members, staffHR, attendance, payrollNotes, payrollMonth, ctx.searchQuery]);

  // Tax / VAT daily rows
  const vatDailyRows = useMemo(() => {
    const map = new Map<string, { date: string; receipts: number; netSales: number; vat: number; gross: number; cash: number; mpesa: number; card: number; credit: number }>();
    for (const s of ctx.dailyStats) {
      const cur = map.get(s.date) || { date: s.date, receipts: 0, netSales: 0, vat: 0, gross: 0, cash: 0, mpesa: 0, card: 0, credit: 0 };
      const gross = Number(s.salesTotal || 0);
      const vat = Number(s.vatTotal || 0);
      cur.receipts += Number(s.transactionCount || 0);
      cur.gross += gross;
      cur.vat += vat;
      cur.netSales += Math.max(0, gross - vat);
      cur.cash += Number(s.cashTotal || 0);
      cur.mpesa += Number(s.mpesaTotal || 0);
      cur.card += Number(s.cardTotal || 0);
      cur.credit += Number(s.creditTotal || 0);
      map.set(s.date, cur);
    }
    return Array.from(map.values()).sort((a, b) => a.date.localeCompare(b.date));
  }, [ctx.dailyStats]);

  // Audit Log Viewer filters
  const filteredAuditLogs = useMemo(
    () =>
      ctx.auditLogs.filter((l) => {
        if (auditActionFilter !== 'ALL' && l.action !== auditActionFilter) return false;
        if (auditActorFilter !== 'ALL' && l.actorUid !== auditActorFilter) return false;
        const dt = l.createdAt?.toDate?.();
        if (dt) {
          const dIso = getBusinessDateISO(dt, ctx.timezone);
          if (dIso < ctx.dateRange.startDate || dIso > ctx.dateRange.endDate) return false;
        }
        return matchesSearch(ctx.searchQuery, l.actorName, l.action, l.details, l.targetType);
      }),
    [ctx.auditLogs, auditActionFilter, auditActorFilter, ctx.timezone, ctx.dateRange, ctx.searchQuery]
  );

  // Register PDF/CSV exports
  useEffect(() => {
    if (reportId === 'stock_valuation') {
      ctx.onRegisterExport({
        title: 'Stock Valuation Report',
        columns: ['Product', 'Category', 'Qty', 'Unit Cost', 'Cost Value', 'Retail Value'],
        rows: branchProducts.map((p) => [
          p.name,
          p.category || 'General',
          p.stockQty,
          formatKES(p.buyingPrice),
          formatKES(Math.max(0, p.stockQty) * p.buyingPrice),
          formatKES(Math.max(0, p.stockQty) * p.sellingPrice),
        ]),
        summaryCards: [
          { label: 'Total Cost Value', value: formatKES(stockSummary.costValue) },
          { label: 'Total Retail Value', value: formatKES(stockSummary.retailValue) },
          { label: 'Potential Profit', value: formatKES(stockSummary.potentialProfit) },
          { label: 'Low / Out Stock', value: `${stockSummary.lowCount} / ${stockSummary.outCount}` },
        ],
        filenameBase: 'stock_valuation',
      });
    } else if (reportId === 'expiring_stock') {
      ctx.onRegisterExport({
        title: 'Expiring & Expired Stock Report',
        columns: ['Product', 'Expiry Date', 'Days Left', 'Qty', 'Cost at Risk', 'Retail at Risk'],
        rows: expiringRows.map((r) => [
          r.name,
          r.expiryDate,
          r.daysLeft < 0 ? `Expired (${Math.abs(r.daysLeft)}d ago)` : `${r.daysLeft}d`,
          r.stockQty,
          formatKES(r.costAtRisk),
          formatKES(r.retailAtRisk),
        ]),
        filenameBase: 'expiring_stock',
      });
    } else if (reportId === 'expenses') {
      ctx.onRegisterExport({
        title: 'Expenses Breakdown Report',
        columns: ['Date', 'Category', 'Payee', 'Method', 'Amount', 'Notes'],
        rows: filteredExpenses.map((e) => [
          e.date,
          e.category,
          e.payee || '-',
          (e.paymentMethod || 'cash').toUpperCase(),
          formatKES(e.amount),
          e.notes || '-',
        ]),
        summaryCards: [
          { label: 'Period Expenses', value: formatKES(ctx.totals.expensesTotal) },
          { label: 'Previous Period', value: formatKES(ctx.prevTotals.expensesTotal) },
          { label: 'Change', value: formatPctDelta(ctx.totals.expensesTotal, ctx.prevTotals.expensesTotal).text },
        ],
        filenameBase: 'expenses_report',
      });
    } else if (reportId === 'customer_debts') {
      ctx.onRegisterExport({
        title: 'Customer Debts & Ageing Report',
        columns: ['Customer', 'Phone', 'Ageing Bucket', 'Due Date', 'Balance Owed', 'Total Spent'],
        rows: debtAgeing.debtors.map((d) => [
          d.name,
          d.phone,
          d.bucket,
          d.creditDueDate || '-',
          formatKES(d.creditBalance),
          formatKES(d.totalSpent),
        ]),
        summaryCards: [
          { label: '0–30 Days', value: formatKES(debtAgeing.b0_30) },
          { label: '31–60 Days', value: formatKES(debtAgeing.b31_60) },
          { label: '61–90 Days', value: formatKES(debtAgeing.b61_90) },
          { label: '90+ Days', value: formatKES(debtAgeing.b90Plus) },
        ],
        filenameBase: 'customer_debts_ageing',
      });
    } else if (reportId === 'suppliers') {
      ctx.onRegisterExport({
        title: 'Suppliers & Payables Report',
        columns: ['Supplier', 'Phone', 'Location', 'Payment Terms', 'Balance Owed'],
        rows: filteredSuppliers.map((s) => [s.name, s.phone, s.location || '-', s.paymentTerms || 'Standard', formatKES(s.balanceOwed)]),
        filenameBase: 'suppliers_report',
      });
    } else if (reportId === 'staff_reports') {
      ctx.onRegisterExport({
        title: `Staff Report (${staffTab.toUpperCase()})`,
        columns:
          staffTab === 'payroll'
            ? ['Staff', 'Role', 'Pay Type', 'Days', 'Base Pay', 'Net Pay', 'Paid']
            : ['Staff', 'Receipts / Days', 'Total Sales / Hrs'],
        rows:
          staffTab === 'payroll'
            ? payrollSummaryRows.map((p) => [p.name, p.role, p.payType, p.daysWorked, formatKES(p.basePay), formatKES(p.netPay), formatKES(p.paid)])
            : staffTab === 'attendance'
            ? staffAttendanceSummary.map((a) => [a.name, a.days, `${a.hours.toFixed(1)} hrs`])
            : staffPerformanceRows.map((s) => [s.name, s.salesCount, formatKES(s.salesTotal)]),
        filenameBase: `staff_${staffTab}_report`,
      });
    } else if (reportId === 'tax_vat') {
      ctx.onRegisterExport({
        title: 'VAT & KRA Daily Sales Summary',
        columns: ['Date', 'Receipts', 'Net Sales', 'VAT', 'Gross Sales', 'Cash', 'M-Pesa', 'Card', 'Credit'],
        rows: vatDailyRows.map((v) => [
          v.date,
          v.receipts,
          v.netSales.toFixed(2),
          v.vat.toFixed(2),
          v.gross.toFixed(2),
          v.cash.toFixed(2),
          v.mpesa.toFixed(2),
          v.card.toFixed(2),
          v.credit.toFixed(2),
        ]),
        orientation: 'landscape',
        filenameBase: 'kra_vat_daily_sales',
      });
    } else if (reportId === 'audit_log') {
      ctx.onRegisterExport({
        title: 'Business Security Audit Log',
        columns: ['Timestamp', 'Actor', 'Action', 'Target', 'Details'],
        rows: filteredAuditLogs.map((l) => [
          l.createdAt?.toDate?.().toLocaleString('en-KE') || 'Pending sync',
          l.actorName,
          l.action,
          l.targetType,
          l.details,
        ]),
        filenameBase: 'audit_log',
      });
    }
  }, [reportId, branchProducts, stockSummary, expiringRows, filteredExpenses, debtAgeing, filteredSuppliers, staffTab, payrollSummaryRows, staffAttendanceSummary, staffPerformanceRows, vatDailyRows, filteredAuditLogs]);

  // -------------------------------------------------------------------------
  // STOCK VALUATION & MOVEMENTS
  // -------------------------------------------------------------------------
  if (reportId === 'stock_valuation') {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-[11px] text-slate-500">Inventory Cost Value</div>
            <div className="text-lg font-bold font-mono tabular-nums mt-1">{formatKES(stockSummary.costValue)}</div>
          </div>
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-[11px] text-slate-500">Potential Retail Value</div>
            <div className="text-lg font-bold font-mono tabular-nums text-blue-900 dark:text-blue-400 mt-1">{formatKES(stockSummary.retailValue)}</div>
          </div>
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-[11px] text-slate-500">Potential Gross Profit</div>
            <div className="text-lg font-bold font-mono tabular-nums text-green-600 mt-1">{formatKES(stockSummary.potentialProfit)}</div>
          </div>
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-[11px] text-slate-500">Low / Out-of-Stock</div>
            <div className="text-lg font-bold font-mono tabular-nums text-amber-600 mt-1">
              {stockSummary.lowCount} Low · {stockSummary.outCount} Out
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl w-fit">
          <button type="button" onClick={() => setStockTab('valuation')} className={`px-3 py-1.5 text-xs font-semibold rounded-lg ${stockTab === 'valuation' ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm' : 'text-slate-500'}`}>
            Stock Valuation ({branchProducts.length})
          </button>
          <button type="button" onClick={() => setStockTab('movements')} className={`px-3 py-1.5 text-xs font-semibold rounded-lg ${stockTab === 'movements' ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm' : 'text-slate-500'}`}>
            Stock Movements ({filteredMovements.length})
          </button>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="overflow-x-auto">
            {stockTab === 'valuation' ? (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr>
                    <th className="py-3 px-4">Product</th>
                    <th className="py-3 px-4">Category</th>
                    <th className="py-3 px-4 text-right">Qty</th>
                    <th className="py-3 px-4 text-right">Buy Price</th>
                    <th className="py-3 px-4 text-right">Cost Value</th>
                    <th className="py-3 px-4 text-right">Retail Value</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                  {branchProducts.slice(0, 100).map((p) => (
                    <tr key={p.id}>
                      <td className="py-2.5 px-4 font-sans font-semibold">{p.name}</td>
                      <td className="py-2.5 px-4 font-sans text-slate-500">{p.category || 'General'}</td>
                      <td className={`py-2.5 px-4 text-right font-bold ${p.stockQty <= 0 ? 'text-red-600' : p.stockQty <= p.reorderLevel ? 'text-amber-600' : ''}`}>
                        {p.stockQty}
                      </td>
                      <td className="py-2.5 px-4 text-right">{formatKES(p.buyingPrice)}</td>
                      <td className="py-2.5 px-4 text-right">{formatKES(Math.max(0, p.stockQty) * p.buyingPrice)}</td>
                      <td className="py-2.5 px-4 text-right font-bold">{formatKES(Math.max(0, p.stockQty) * p.sellingPrice)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr>
                    <th className="py-3 px-4">Date</th>
                    <th className="py-3 px-4">Product</th>
                    <th className="py-3 px-4">Type</th>
                    <th className="py-3 px-4 text-right">Change</th>
                    <th className="py-3 px-4 text-right">New Qty</th>
                    <th className="py-3 px-4">Reason</th>
                    <th className="py-3 px-4">Staff</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                  {filteredMovements.slice(0, 100).map((m) => (
                    <tr key={m.id}>
                      <td className="py-2.5 px-4">{m.createdAt?.toDate?.().toLocaleDateString('en-KE') || '-'}</td>
                      <td className="py-2.5 px-4 font-sans font-semibold">{m.productName}</td>
                      <td className="py-2.5 px-4 uppercase">{m.type}</td>
                      <td className={`py-2.5 px-4 text-right font-bold ${m.qtyChange >= 0 ? 'text-green-600' : 'text-red-600'}`}>
                        {m.qtyChange >= 0 ? '+' : ''}{m.qtyChange}
                      </td>
                      <td className="py-2.5 px-4 text-right">{m.newQty}</td>
                      <td className="py-2.5 px-4 font-sans text-slate-500">{m.reason}</td>
                      <td className="py-2.5 px-4 font-sans">{m.userName}</td>
                    </tr>
                  ))}
                  {filteredMovements.length === 0 && (
                    <tr><td colSpan={7} className="py-8 text-center font-sans text-slate-500">No stock movements in this period.</td></tr>
                  )}
                </tbody>
              </table>
            )}
          </div>
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // EXPIRING STOCK
  // -------------------------------------------------------------------------
  if (reportId === 'expiring_stock') {
    const totalCostRisk = expiringRows.reduce((s, r) => s + r.costAtRisk, 0);
    const totalRetailRisk = expiringRows.reduce((s, r) => s + r.retailAtRisk, 0);
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
            {([
              { id: 'expired', label: 'Expired' },
              { id: '7', label: '<= 7 Days' },
              { id: '30', label: '<= 30 Days' },
              { id: '90', label: '<= 90 Days' },
            ] as const).map((w) => (
              <button key={w.id} type="button" onClick={() => setExpiryWindow(w.id)} className={`px-3 py-1.5 text-xs font-semibold rounded-lg ${expiryWindow === w.id ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm' : 'text-slate-500'}`}>
                {w.label}
              </button>
            ))}
          </div>
          <div className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
            Cost at risk: <strong className="text-red-600">{formatKES(totalCostRisk)}</strong> · Retail at risk: <strong>{formatKES(totalRetailRisk)}</strong>
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr>
                  <th className="py-3 px-4">Product</th>
                  <th className="py-3 px-4">Expiry Date</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Qty On Hand</th>
                  <th className="py-3 px-4 text-right">Cost Value at Risk</th>
                  <th className="py-3 px-4 text-right">Retail Value at Risk</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                {expiringRows.map((r) => (
                  <tr key={r.id}>
                    <td className="py-2.5 px-4 font-sans font-semibold">{r.name}</td>
                    <td className="py-2.5 px-4">{r.expiryDate}</td>
                    <td className={`py-2.5 px-4 font-bold ${r.daysLeft < 0 ? 'text-red-600' : r.daysLeft <= 7 ? 'text-amber-600' : 'text-slate-700 dark:text-slate-300'}`}>
                      {r.daysLeft < 0 ? `Expired (${Math.abs(r.daysLeft)}d ago)` : `${r.daysLeft} day(s) left`}
                    </td>
                    <td className="py-2.5 px-4 text-right">{r.stockQty}</td>
                    <td className="py-2.5 px-4 text-right font-bold text-red-600">{formatKES(r.costAtRisk)}</td>
                    <td className="py-2.5 px-4 text-right">{formatKES(r.retailAtRisk)}</td>
                  </tr>
                ))}
                {expiringRows.length === 0 && (
                  <tr><td colSpan={6} className="py-8 text-center font-sans text-slate-500">No products matching this expiry window.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // EXPENSES REPORT
  // -------------------------------------------------------------------------
  if (reportId === 'expenses') {
    const expTotal = filteredExpenses.reduce((s, e) => s + Number(e.amount || 0), 0);
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-[11px] text-slate-500">Period Expenses</div>
            <div className="text-xl font-bold font-mono tabular-nums text-red-600 mt-1">{formatKES(expTotal)}</div>
          </div>
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-[11px] text-slate-500">Previous Period (Summary)</div>
            <div className="text-xl font-bold font-mono tabular-nums mt-1">{formatKES(ctx.prevTotals.expensesTotal)}</div>
          </div>
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-[11px] text-slate-500">Period-over-Period Change</div>
            <div className="text-xl font-bold font-mono tabular-nums mt-1">
              {formatPctDelta(expTotal, ctx.prevTotals.expensesTotal).text}
            </div>
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="h-56 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={expenseByCategory.slice(0, 10)}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="category" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <Tooltip formatter={(val: unknown) => [formatKES(Number(val || 0)), 'Expense']} />
                <Bar dataKey="total" fill="#1E3A8A" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl w-fit">
          {(['category', 'payee', 'month', 'entries'] as const).map((t) => (
            <button key={t} type="button" onClick={() => setExpenseTab(t)} className={`px-3 py-1.5 text-xs font-semibold rounded-lg capitalize ${expenseTab === t ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm' : 'text-slate-500'}`}>
              By {t}
            </button>
          ))}
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="overflow-x-auto">
            {expenseTab === 'category' && (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr><th className="py-3 px-4">Category</th><th className="py-3 px-4 text-right">Count</th><th className="py-3 px-4 text-right">Total</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                  {expenseByCategory.map((c) => (
                    <tr key={c.category}><td className="py-2.5 px-4 font-sans font-semibold">{c.category}</td><td className="py-2.5 px-4 text-right">{c.count}</td><td className="py-2.5 px-4 text-right font-bold">{formatKES(c.total)}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
            {expenseTab === 'payee' && (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr><th className="py-3 px-4">Payee</th><th className="py-3 px-4 text-right">Count</th><th className="py-3 px-4 text-right">Total</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                  {expenseByPayee.map((p) => (
                    <tr key={p.payee}><td className="py-2.5 px-4 font-sans font-semibold">{p.payee}</td><td className="py-2.5 px-4 text-right">{p.count}</td><td className="py-2.5 px-4 text-right font-bold">{formatKES(p.total)}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
            {expenseTab === 'month' && (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr><th className="py-3 px-4">Month</th><th className="py-3 px-4 text-right">Entries</th><th className="py-3 px-4 text-right">Total</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                  {expenseByMonth.map((m) => (
                    <tr key={m.month}><td className="py-2.5 px-4 font-semibold">{m.month}</td><td className="py-2.5 px-4 text-right">{m.count}</td><td className="py-2.5 px-4 text-right font-bold">{formatKES(m.total)}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
            {expenseTab === 'entries' && (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr><th className="py-3 px-4">Date</th><th className="py-3 px-4">Category</th><th className="py-3 px-4">Payee</th><th className="py-3 px-4">Method</th><th className="py-3 px-4 text-right">Amount</th><th className="py-3 px-4">Notes</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                  {filteredExpenses.map((e) => (
                    <tr key={e.id}>
                      <td className="py-2.5 px-4">{e.date}</td>
                      <td className="py-2.5 px-4 font-sans font-semibold">{e.category}</td>
                      <td className="py-2.5 px-4 font-sans">{e.payee || '-'}</td>
                      <td className="py-2.5 px-4 uppercase">{e.paymentMethod || 'cash'}</td>
                      <td className="py-2.5 px-4 text-right font-bold">{formatKES(e.amount)}</td>
                      <td className="py-2.5 px-4 font-sans text-slate-500">{e.notes || '-'}</td>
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
  // CUSTOMER DEBTS & AGEING
  // -------------------------------------------------------------------------
  if (reportId === 'customer_debts') {
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-[11px] text-slate-500">Total Receivables</div>
            <div className="text-lg font-bold font-mono tabular-nums text-blue-900 dark:text-blue-400 mt-1">{formatKES(debtAgeing.totalReceivables)}</div>
          </div>
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-[11px] text-slate-500">0–30 Days</div>
            <div className="text-lg font-bold font-mono tabular-nums mt-1">{formatKES(debtAgeing.b0_30)}</div>
          </div>
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-[11px] text-slate-500">31–60 Days</div>
            <div className="text-lg font-bold font-mono tabular-nums text-amber-600 mt-1">{formatKES(debtAgeing.b31_60)}</div>
          </div>
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-[11px] text-slate-500">61–90 Days</div>
            <div className="text-lg font-bold font-mono tabular-nums text-amber-700 mt-1">{formatKES(debtAgeing.b61_90)}</div>
          </div>
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-[11px] text-slate-500">90+ Days Overdue</div>
            <div className="text-lg font-bold font-mono tabular-nums text-red-600 mt-1">{formatKES(debtAgeing.b90Plus)}</div>
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800">
            <h4 className="text-sm font-bold">Debtors &amp; Statements ({debtAgeing.debtors.length})</h4>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr>
                  <th className="py-3 px-4">Customer</th>
                  <th className="py-3 px-4">Phone</th>
                  <th className="py-3 px-4">Ageing Bucket</th>
                  <th className="py-3 px-4">Due Date</th>
                  <th className="py-3 px-4 text-right">Balance Owed</th>
                  <th className="py-3 px-4 text-right">Statement</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                {debtAgeing.debtors.map((c) => (
                  <tr key={c.id}>
                    <td className="py-2.5 px-4 font-sans font-semibold">{c.name}</td>
                    <td className="py-2.5 px-4">{c.phone}</td>
                    <td className="py-2.5 px-4">{c.bucket}</td>
                    <td className="py-2.5 px-4">{c.creditDueDate || '-'}</td>
                    <td className="py-2.5 px-4 text-right font-bold text-red-600">{formatKES(c.creditBalance)}</td>
                    <td className="py-2.5 px-4 text-right">
                      <button
                        type="button"
                        onClick={() => exportCustomerStatementPDF({ customer: c, business: ctx.business, sales, payments: debtPayments })}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-[11px] font-sans font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Download className="w-3.5 h-3.5" /> PDF
                      </button>
                    </td>
                  </tr>
                ))}
                {debtAgeing.debtors.length === 0 && (
                  <tr><td colSpan={6} className="py-8 text-center font-sans text-slate-500">No outstanding customer balances.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800">
            <h4 className="text-sm font-bold">Top Buyers Ranking</h4>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr><th className="py-3 px-4">#</th><th className="py-3 px-4">Customer</th><th className="py-3 px-4">Phone</th><th className="py-3 px-4 text-right">Lifetime Spend</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                {debtAgeing.topBuyers.map((b, i) => (
                  <tr key={b.id}><td className="py-2.5 px-4">{i + 1}</td><td className="py-2.5 px-4 font-sans font-semibold">{b.name}</td><td className="py-2.5 px-4">{b.phone}</td><td className="py-2.5 px-4 text-right font-bold text-green-600">{formatKES(b.totalSpent)}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // SUPPLIERS REPORT
  // -------------------------------------------------------------------------
  if (reportId === 'suppliers') {
    const totalOwed = filteredSuppliers.reduce((s, x) => s + Number(x.balanceOwed || 0), 0);
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
            <button type="button" onClick={() => setSupplierTab('balances')} className={`px-3 py-1.5 text-xs font-semibold rounded-lg ${supplierTab === 'balances' ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm' : 'text-slate-500'}`}>
              Balances Owed ({filteredSuppliers.length})
            </button>
            <button type="button" onClick={() => setSupplierTab('pos')} className={`px-3 py-1.5 text-xs font-semibold rounded-lg ${supplierTab === 'pos' ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm' : 'text-slate-500'}`}>
              Purchase Orders ({filteredPOs.length})
            </button>
            <button type="button" onClick={() => setSupplierTab('payments')} className={`px-3 py-1.5 text-xs font-semibold rounded-lg ${supplierTab === 'payments' ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm' : 'text-slate-500'}`}>
              Payments ({filteredSupPayments.length})
            </button>
          </div>
          <div className="text-xs font-mono tabular-nums">
            Total Payables Owed: <strong className="text-red-600">{formatKES(totalOwed)}</strong>
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="overflow-x-auto">
            {supplierTab === 'balances' && (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr><th className="py-3 px-4">Supplier</th><th className="py-3 px-4">Phone</th><th className="py-3 px-4">Location</th><th className="py-3 px-4">Terms</th><th className="py-3 px-4 text-right">Balance Owed</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                  {filteredSuppliers.map((s) => (
                    <tr key={s.id}><td className="py-2.5 px-4 font-sans font-semibold">{s.name}</td><td className="py-2.5 px-4">{s.phone}</td><td className="py-2.5 px-4 font-sans">{s.location || '-'}</td><td className="py-2.5 px-4 font-sans">{s.paymentTerms || 'Standard'}</td><td className="py-2.5 px-4 text-right font-bold">{formatKES(s.balanceOwed)}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
            {supplierTab === 'pos' && (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr><th className="py-3 px-4">PO #</th><th className="py-3 px-4">Supplier</th><th className="py-3 px-4">Status</th><th className="py-3 px-4 text-right">Total</th><th className="py-3 px-4 text-right">Paid</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                  {filteredPOs.map((po) => (
                    <tr key={po.id}><td className="py-2.5 px-4 font-bold">{po.poNumber}</td><td className="py-2.5 px-4 font-sans">{po.supplierName}</td><td className="py-2.5 px-4 uppercase">{po.status}</td><td className="py-2.5 px-4 text-right font-bold">{formatKES(po.totalAmount)}</td><td className="py-2.5 px-4 text-right text-green-600">{formatKES(po.amountPaid)}</td></tr>
                  ))}
                </tbody>
              </table>
            )}
            {supplierTab === 'payments' && (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr><th className="py-3 px-4">Voucher #</th><th className="py-3 px-4">Supplier</th><th className="py-3 px-4">Method</th><th className="py-3 px-4">Ref</th><th className="py-3 px-4 text-right">Amount</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                  {filteredSupPayments.map((sp) => (
                    <tr key={sp.id}><td className="py-2.5 px-4 font-bold">{sp.voucherNumber}</td><td className="py-2.5 px-4 font-sans">{sp.supplierName}</td><td className="py-2.5 px-4 uppercase">{sp.method}</td><td className="py-2.5 px-4">{sp.reference || '-'}</td><td className="py-2.5 px-4 text-right font-bold">{formatKES(sp.amount)}</td></tr>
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
  // STAFF REPORTS
  // -------------------------------------------------------------------------
  if (reportId === 'staff_reports') {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
            <button type="button" onClick={() => setStaffTab('sales')} className={`px-3 py-1.5 text-xs font-semibold rounded-lg ${staffTab === 'sales' ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm' : 'text-slate-500'}`}>
              Sales &amp; Voids
            </button>
            <button type="button" onClick={() => setStaffTab('attendance')} className={`px-3 py-1.5 text-xs font-semibold rounded-lg ${staffTab === 'attendance' ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm' : 'text-slate-500'}`}>
              Attendance Hours
            </button>
            <button type="button" onClick={() => setStaffTab('payroll')} className={`px-3 py-1.5 text-xs font-semibold rounded-lg ${staffTab === 'payroll' ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm' : 'text-slate-500'}`}>
              Monthly Payroll
            </button>
          </div>
          {staffTab === 'payroll' && (
            <input type="month" value={payrollMonth} onChange={(e) => setPayrollMonth(e.target.value)} className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs font-mono" />
          )}
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="overflow-x-auto">
            {staffTab === 'sales' && (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr><th className="py-3 px-4">Staff</th><th className="py-3 px-4 text-right">Receipts</th><th className="py-3 px-4 text-right">Sales Total</th><th className="py-3 px-4 text-right">Discounts</th><th className="py-3 px-4 text-right">Voids</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                  {staffPerformanceRows.map((s) => (
                    <tr key={s.uid}><td className="py-2.5 px-4 font-sans font-semibold">{s.name}</td><td className="py-2.5 px-4 text-right">{s.salesCount}</td><td className="py-2.5 px-4 text-right font-bold">{formatKES(s.salesTotal)}</td><td className="py-2.5 px-4 text-right text-amber-600">{formatKES(s.discountsTotal)}</td><td className="py-2.5 px-4 text-right text-red-600">{s.voidsCount}</td></tr>
                  ))}
                  {staffPerformanceRows.length === 0 && <tr><td colSpan={5} className="py-8 text-center font-sans text-slate-500">No staff sales recorded in range.</td></tr>}
                </tbody>
              </table>
            )}
            {staffTab === 'attendance' && (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr><th className="py-3 px-4">Staff</th><th className="py-3 px-4 text-right">Shifts / Days</th><th className="py-3 px-4 text-right">Total Hours</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                  {staffAttendanceSummary.map((a) => (
                    <tr key={a.uid}><td className="py-2.5 px-4 font-sans font-semibold">{a.name}</td><td className="py-2.5 px-4 text-right">{a.days}</td><td className="py-2.5 px-4 text-right font-bold">{a.hours.toFixed(1)} hrs</td></tr>
                  ))}
                  {staffAttendanceSummary.length === 0 && <tr><td colSpan={3} className="py-8 text-center font-sans text-slate-500">No attendance clock-ins in this period.</td></tr>}
                </tbody>
              </table>
            )}
            {staffTab === 'payroll' && (
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <tr><th className="py-3 px-4">Staff</th><th className="py-3 px-4">Pay Type</th><th className="py-3 px-4 text-right">Days</th><th className="py-3 px-4 text-right">Base</th><th className="py-3 px-4 text-right">Bonuses</th><th className="py-3 px-4 text-right">Advances</th><th className="py-3 px-4 text-right">Net Pay</th><th className="py-3 px-4 text-right">Paid</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                  {payrollSummaryRows.map((p) => (
                    <tr key={p.uid}>
                      <td className="py-2.5 px-4 font-sans font-semibold">{p.name}</td>
                      <td className="py-2.5 px-4 uppercase">{p.payType}</td>
                      <td className="py-2.5 px-4 text-right">{p.daysWorked}</td>
                      <td className="py-2.5 px-4 text-right">{formatKES(p.basePay)}</td>
                      <td className="py-2.5 px-4 text-right text-green-600">{formatKES(p.bonuses)}</td>
                      <td className="py-2.5 px-4 text-right text-amber-600">{formatKES(p.advances)}</td>
                      <td className="py-2.5 px-4 text-right font-bold">{formatKES(p.netPay)}</td>
                      <td className="py-2.5 px-4 text-right text-blue-900 dark:text-blue-400">{formatKES(p.paid)}</td>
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
  // TAX / VAT REPORT
  // -------------------------------------------------------------------------
  if (reportId === 'tax_vat') {
    const grossTotal = vatDailyRows.reduce((s, r) => s + r.gross, 0);
    const vatTotal = vatDailyRows.reduce((s, r) => s + r.vat, 0);
    const netTotal = Math.max(0, grossTotal - vatTotal);
    return (
      <div className="space-y-6">
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-[11px] text-slate-500">VAT Setting</div>
            <div className="text-lg font-bold font-mono mt-1">
              {ctx.business.settings.vatEnabled ? `Enabled (${ctx.business.settings.vatRate}%)` : 'Disabled'}
            </div>
          </div>
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-[11px] text-slate-500">Taxable Net Sales</div>
            <div className="text-lg font-bold font-mono tabular-nums mt-1">{formatKES(netTotal)}</div>
          </div>
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-[11px] text-slate-500">Output VAT Collected</div>
            <div className="text-lg font-bold font-mono tabular-nums text-blue-900 dark:text-blue-400 mt-1">{formatKES(vatTotal)}</div>
          </div>
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
            <div className="text-[11px] text-slate-500">Gross Sales (VAT Incl.)</div>
            <div className="text-lg font-bold font-mono tabular-nums mt-1">{formatKES(grossTotal)}</div>
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800">
            <h4 className="text-sm font-bold">KRA-Ready Daily Sales &amp; VAT Schedule</h4>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr>
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4 text-right">Receipts</th>
                  <th className="py-3 px-4 text-right">Net Sales</th>
                  <th className="py-3 px-4 text-right">VAT</th>
                  <th className="py-3 px-4 text-right">Gross Sales</th>
                  <th className="py-3 px-4 text-right">Cash</th>
                  <th className="py-3 px-4 text-right">M-Pesa</th>
                  <th className="py-3 px-4 text-right">Card / Credit</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 font-mono tabular-nums">
                {vatDailyRows.map((v) => (
                  <tr key={v.date}>
                    <td className="py-2.5 px-4 font-semibold">{v.date}</td>
                    <td className="py-2.5 px-4 text-right">{v.receipts}</td>
                    <td className="py-2.5 px-4 text-right">{formatKES(v.netSales)}</td>
                    <td className="py-2.5 px-4 text-right text-blue-900 dark:text-blue-400">{formatKES(v.vat)}</td>
                    <td className="py-2.5 px-4 text-right font-bold">{formatKES(v.gross)}</td>
                    <td className="py-2.5 px-4 text-right">{formatKES(v.cash)}</td>
                    <td className="py-2.5 px-4 text-right">{formatKES(v.mpesa)}</td>
                    <td className="py-2.5 px-4 text-right">{formatKES(v.card + v.credit)}</td>
                  </tr>
                ))}
                {vatDailyRows.length === 0 && <tr><td colSpan={8} className="py-8 text-center font-sans text-slate-500">No sales in this date range.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    );
  }

  // -------------------------------------------------------------------------
  // AUDIT LOG VIEWER (Owner-Only)
  // -------------------------------------------------------------------------
  if (!ctx.isOwner) {
    return (
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 text-center text-sm text-slate-500">
        Only the business owner can view the security &amp; activity audit log.
      </div>
    );
  }

  const uniqueActions = Array.from(new Set(ctx.auditLogs.map((l) => l.action))).sort();
  const uniqueActors = Array.from(new Map(ctx.auditLogs.map((l) => [l.actorUid, l.actorName])).entries());

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <select value={auditActionFilter} onChange={(e) => setAuditActionFilter(e.target.value)} className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-semibold">
          <option value="ALL">All Action Types</option>
          {uniqueActions.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
        <select value={auditActorFilter} onChange={(e) => setAuditActorFilter(e.target.value)} className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-semibold">
          <option value="ALL">All Staff Actors</option>
          {uniqueActors.map(([uid, name]) => <option key={uid} value={uid}>{name}</option>)}
        </select>
      </div>

      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500">
              <tr><th className="py-3 px-4">Timestamp</th><th className="py-3 px-4">Actor</th><th className="py-3 px-4">Action</th><th className="py-3 px-4">Details</th></tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {filteredAuditLogs.map((l) => (
                <tr key={l.id}>
                  <td className="py-2.5 px-4 font-mono whitespace-nowrap">{l.createdAt?.toDate?.().toLocaleString('en-KE') || 'Pending sync'}</td>
                  <td className="py-2.5 px-4 font-semibold">{l.actorName}</td>
                  <td className="py-2.5 px-4 font-mono text-blue-900 dark:text-blue-400">{l.action}</td>
                  <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">{l.details}</td>
                </tr>
              ))}
              {filteredAuditLogs.length === 0 && <tr><td colSpan={4} className="py-8 text-center text-slate-500">No audit logs matching filters.</td></tr>}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
