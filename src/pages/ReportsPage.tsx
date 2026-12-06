import React, { useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { exportTableReportPDF } from '../utils/pdfExport';
import {
  Customer,
  CyberSession,
  Expense,
  formatKES,
  Product,
  Sale,
  Supplier,
} from '../types';

type ReportType =
  | 'sales'
  | 'pnl'
  | 'products'
  | 'attendants'
  | 'stock'
  | 'expenses'
  | 'debts'
  | 'cyber'
  | 'tax';

export const ReportsPage: React.FC<{
  sales: Sale[];
  products: Product[];
  expenses: Expense[];
  customers: Customer[];
  suppliers: Supplier[];
  cyberSessions: CyberSession[];
}> = ({ sales, products, expenses, customers, suppliers, cyberSessions }) => {
  const { business, branches, activeBranchId } = useAuth();
  const [reportType, setReportType] = useState<ReportType>('sales');
  const [startDate, setStartDate] = useState(() => {
    const d = new Date();
    d.setDate(1);
    return d.toISOString().slice(0, 10);
  });
  const [endDate, setEndDate] = useState(() => new Date().toISOString().slice(0, 10));

  const branchName = branches.find((b) => b.id === activeBranchId)?.name || 'Branch';

  const filteredSales = useMemo(
    () =>
      sales.filter((s) => {
        if (s.branchId !== activeBranchId || s.status !== 'completed') return false;
        const d = (s.clientTimestamp || '').slice(0, 10);
        return d >= startDate && d <= endDate;
      }),
    [sales, activeBranchId, startDate, endDate]
  );

  const filteredExpenses = useMemo(
    () =>
      expenses.filter(
        (e) => e.branchId === activeBranchId && e.date >= startDate && e.date <= endDate
      ),
    [expenses, activeBranchId, startDate, endDate]
  );

  const branchProducts = useMemo(
    () => products.filter((p) => p.branchId === activeBranchId && p.active),
    [products, activeBranchId]
  );

  const filteredCyber = useMemo(
    () =>
      cyberSessions.filter((cs) => {
        if (cs.branchId !== activeBranchId || cs.status === 'active') return false;
        const d = (cs.startedAt || '').slice(0, 10);
        return d >= startDate && d <= endDate;
      }),
    [cyberSessions, activeBranchId, startDate, endDate]
  );

  const reportPayload = useMemo(() => {
    const totalSales = filteredSales.reduce((a, s) => a + s.totalAmount, 0);
    const totalGrossProfit = filteredSales.reduce((a, s) => a + s.profitTotal, 0);
    const totalVat = filteredSales.reduce((a, s) => a + s.vatAmount, 0);
    const totalExpenses = filteredExpenses.reduce((a, e) => a + e.amount, 0);
    const netProfit = totalGrossProfit - totalExpenses;

    if (reportType === 'sales') {
      return {
        title: 'Sales Report',
        columns: ['Date', 'Receipt #', 'Customer', 'Method', 'Cashier', 'Total'],
        rows: filteredSales.map((s) => [
          s.clientTimestamp.slice(0, 10),
          s.receiptNumber,
          s.customerName,
          s.paymentMethod.toUpperCase(),
          s.cashierName,
          formatKES(s.totalAmount),
        ]),
        summary: [`Receipts: ${filteredSales.length}`, `Total Sales: ${formatKES(totalSales)}`],
      };
    }

    if (reportType === 'pnl') {
      const cogs = totalSales - totalVat - totalGrossProfit;
      return {
        title: 'Profit & Loss Statement',
        columns: ['Line Item', 'Amount (KES)'],
        rows: [
          ['Gross Sales Revenue', formatKES(totalSales)],
          ['VAT Collected', formatKES(totalVat)],
          ['Cost of Goods Sold (COGS)', formatKES(cogs)],
          ['Gross Profit', formatKES(totalGrossProfit)],
          ['Operating Expenses', formatKES(totalExpenses)],
          ['Net Profit / (Loss)', formatKES(netProfit)],
        ],
        summary: [`Net Margin: ${totalSales > 0 ? ((netProfit / totalSales) * 100).toFixed(1) : 0}%`],
      };
    }

    if (reportType === 'products') {
      const map = new Map<string, { qty: number; rev: number; profit: number }>();
      for (const s of filteredSales) {
        for (const i of s.items) {
          const cur = map.get(i.name) || { qty: 0, rev: 0, profit: 0 };
          cur.qty += i.qty;
          cur.rev += i.total;
          cur.profit += i.total - i.qty * i.buyingPrice;
          map.set(i.name, cur);
        }
      }
      const list = Array.from(map.entries()).sort((a, b) => b[1].rev - a[1].rev);
      return {
        title: 'Sales by Product / Service',
        columns: ['Item', 'Units Sold', 'Revenue', 'Est. Profit'],
        rows: list.map(([name, d]) => [name, d.qty, formatKES(d.rev), formatKES(d.profit)]),
        summary: [`Distinct Items Sold: ${list.length}`],
      };
    }

    if (reportType === 'attendants') {
      const map = new Map<string, { count: number; rev: number }>();
      for (const s of filteredSales) {
        const cur = map.get(s.cashierName) || { count: 0, rev: 0 };
        cur.count += 1;
        cur.rev += s.totalAmount;
        map.set(s.cashierName, cur);
      }
      return {
        title: 'Sales by Attendant',
        columns: ['Attendant', 'Transactions', 'Total Sales'],
        rows: Array.from(map.entries()).map(([n, d]) => [n, d.count, formatKES(d.rev)]),
        summary: [`Total Staff Revenue: ${formatKES(totalSales)}`],
      };
    }

    if (reportType === 'stock') {
      const stockCostVal = branchProducts.reduce((a, p) => a + Math.max(0, p.stockQty) * p.buyingPrice, 0);
      const stockRetailVal = branchProducts.reduce((a, p) => a + Math.max(0, p.stockQty) * p.sellingPrice, 0);
      return {
        title: 'Stock Valuation & Low Stock',
        columns: ['Product', 'Qty', 'Reorder', 'Buy Cost', 'Stock Value (Cost)'],
        rows: branchProducts.map((p) => [
          p.name,
          `${p.stockQty} ${p.unit}`,
          p.reorderLevel,
          formatKES(p.buyingPrice),
          formatKES(Math.max(0, p.stockQty) * p.buyingPrice),
        ]),
        summary: [
          `Total Stock Cost Value: ${formatKES(stockCostVal)}`,
          `Potential Retail Value: ${formatKES(stockRetailVal)}`,
        ],
      };
    }

    if (reportType === 'expenses') {
      return {
        title: 'Expenses Report',
        columns: ['Date', 'Category', 'Notes', 'Recorded By', 'Amount'],
        rows: filteredExpenses.map((e) => [
          e.date,
          e.category,
          e.notes || '-',
          e.recordedByName,
          formatKES(e.amount),
        ]),
        summary: [`Total Expenses: ${formatKES(totalExpenses)}`],
      };
    }

    if (reportType === 'debts') {
      const debtors = customers.filter((c) => c.creditBalance > 0);
      const supPayables = suppliers.filter((s) => s.balanceOwed > 0);
      return {
        title: 'Customer Debts & Supplier Balances',
        columns: ['Type', 'Party Name', 'Phone', 'Balance'],
        rows: [
          ...debtors.map((c) => ['Customer Owes Us', c.name, c.phone, formatKES(c.creditBalance)]),
          ...supPayables.map((s) => ['We Owe Supplier', s.name, s.phone, formatKES(s.balanceOwed)]),
        ],
        summary: [
          `Total Customer Debts: ${formatKES(debtors.reduce((a, c) => a + c.creditBalance, 0))}`,
          `Total Supplier Payables: ${formatKES(supPayables.reduce((a, s) => a + s.balanceOwed, 0))}`,
        ],
      };
    }

    if (reportType === 'cyber') {
      const cybTotal = filteredCyber.reduce((a, c) => a + c.totalCost, 0);
      return {
        title: 'Cyber Cafe Sessions & Revenue',
        columns: ['Station', 'Customer', 'Minutes', 'Time Cost', 'Services', 'Total'],
        rows: filteredCyber.map((c) => [
          c.stationName,
          c.customerName,
          c.durationMinutes,
          formatKES(c.timeCost),
          formatKES(c.servicesTotal),
          formatKES(c.totalCost),
        ]),
        summary: [`Sessions: ${filteredCyber.length}`, `Cyber Revenue: ${formatKES(cybTotal)}`],
      };
    }

    return {
      title: 'VAT / Tax Summary',
      columns: ['Metric', 'Value'],
      rows: [
        ['VAT Status', business?.settings.vatEnabled ? `Enabled (${business.settings.vatRate}%)` : 'Disabled'],
        ['Taxable Sales Total', formatKES(totalSales - totalVat)],
        ['Total VAT Charged', formatKES(totalVat)],
        ['Gross Sales (Incl. VAT)', formatKES(totalSales)],
      ],
      summary: [`KRA PIN: ${business?.kraPin || 'Not Set'}`],
    };
  }, [reportType, filteredSales, filteredExpenses, branchProducts, customers, suppliers, filteredCyber, business]);

  const handleExportPDF = () => {
    exportTableReportPDF({
      title: reportPayload.title,
      subtitle: `${branchName} · ${startDate} to ${endDate}`,
      businessName: business?.name || 'JEFF SALES360',
      columns: reportPayload.columns,
      rows: reportPayload.rows,
      summaryLines: reportPayload.summary,
      filename: `${reportType}_report_${startDate}_${endDate}.pdf`,
    });
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
          />
          <span className="text-xs text-slate-500">to</span>
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
          />
        </div>
        <button
          onClick={handleExportPDF}
          className="inline-flex items-center gap-2 rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-4 py-2.5 text-xs font-semibold min-h-[40px]"
        >
          <Download className="w-4 h-4" /> Export PDF
        </button>
      </div>

      {/* Report Selector Tabs */}
      <div className="flex flex-wrap gap-1.5">
        {(
          [
            ['sales', 'Sales'],
            ['pnl', 'Profit & Loss'],
            ['products', 'By Product'],
            ['attendants', 'By Attendant'],
            ['stock', 'Stock Valuation'],
            ['expenses', 'Expenses'],
            ['debts', 'Debts & Suppliers'],
            ['cyber', 'Cyber Revenue'],
            ['tax', 'Tax / VAT'],
          ] as Array<[ReportType, string]>
        ).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setReportType(id)}
            className={`px-3 py-2 rounded-xl text-xs font-semibold transition-colors ${
              reportType === id
                ? 'bg-blue-900 text-white'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Summary Banner */}
      <div className="rounded-2xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="font-bold text-sm text-blue-950 dark:text-blue-100">{reportPayload.title}</div>
        <div className="flex flex-wrap gap-4 text-xs font-mono font-bold text-blue-900 dark:text-blue-300">
          {reportPayload.summary.map((s, idx) => (
            <span key={idx}>{s}</span>
          ))}
        </div>
      </div>

      {/* Report Table */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
              <tr>
                {reportPayload.columns.map((c) => (
                  <th key={c} className="py-3 px-4">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {reportPayload.rows.length === 0 ? (
                <tr>
                  <td colSpan={reportPayload.columns.length} className="py-10 text-center text-slate-500">
                    No records for the selected date range.
                  </td>
                </tr>
              ) : (
                reportPayload.rows.map((row, idx) => (
                  <tr key={idx}>
                    {row.map((cell, ci) => (
                      <td key={ci} className="py-2.5 px-4 font-mono">
                        {cell}
                      </td>
                    ))}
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
