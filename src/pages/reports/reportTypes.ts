import {
  AttendanceRecord,
  AuditLog,
  Branch,
  Business,
  BusinessMember,
  CashierShift,
  Customer,
  CyberPackage,
  CyberSession,
  CyberService,
  CyberStation,
  CyberVoucher,
  DailyClosingReport,
  DailyProductStat,
  DailyStaffStat,
  DailyStat,
  DatePresetId,
  DebtPayment,
  Expense,
  PayrollNote,
  PrintJob,
  Product,
  Purchase,
  ReportId,
  Sale,
  StaffHRProfile,
  StockMovement,
  Supplier,
  SupplierPayment,
  WalletTransaction,
} from '../../types';
import { AggregatedPeriodTotals, ResolvedDateRange } from '../../utils/reporting';

export interface ReportExportPayload {
  title: string;
  subtitle?: string;
  columns: string[];
  rows: (string | number)[][];
  summaryCards?: Array<{ label: string; value: string }>;
  orientation?: 'portrait' | 'landscape';
  filenameBase: string;
}

export interface ReportCatalogItem {
  id: ReportId;
  label: string;
  section:
    | 'Core Financial'
    | 'Inventory & Suppliers'
    | 'Customers, Staff & Tax'
    | 'Supermarket'
    | 'Cyber Cafe'
    | 'Daily Close';
  ownerOnly?: boolean;
}

export const REPORT_CATALOG: ReportCatalogItem[] = [
  { id: 'sales_summary', label: 'Sales Summary', section: 'Core Financial' },
  { id: 'profit_loss', label: 'Profit & Loss (P&L)', section: 'Core Financial' },
  { id: 'sales_breakdown', label: 'Sales Breakdown', section: 'Core Financial' },
  { id: 'top_slow_products', label: 'Top & Slow-Moving Items', section: 'Inventory & Suppliers' },
  { id: 'stock_valuation', label: 'Stock Valuation & Movements', section: 'Inventory & Suppliers' },
  { id: 'expiring_stock', label: 'Expiring Stock', section: 'Inventory & Suppliers' },
  { id: 'suppliers', label: 'Suppliers, POs & Payments', section: 'Inventory & Suppliers' },
  { id: 'expenses', label: 'Expenses Breakdown', section: 'Customers, Staff & Tax' },
  { id: 'customer_debts', label: 'Customer Debts & Ageing', section: 'Customers, Staff & Tax' },
  { id: 'staff_reports', label: 'Staff Performance & Payroll', section: 'Customers, Staff & Tax' },
  { id: 'tax_vat', label: 'VAT & KRA Tax Report', section: 'Customers, Staff & Tax' },
  { id: 'audit_log', label: 'Audit Log Viewer', section: 'Customers, Staff & Tax', ownerOnly: true },
  { id: 'sm_shifts', label: 'Cashier Shift Summaries', section: 'Supermarket' },
  { id: 'sm_department_margin', label: 'Department Margins', section: 'Supermarket' },
  { id: 'sm_promotions', label: 'Promotions & Discounts', section: 'Supermarket' },
  { id: 'sm_price_changes', label: 'Price Change History', section: 'Supermarket' },
  { id: 'cyber_revenue', label: 'Cyber Revenue Split', section: 'Cyber Cafe' },
  { id: 'cyber_utilization', label: 'Station Utilisation & Peak Hours', section: 'Cyber Cafe' },
  { id: 'cyber_print_jobs', label: 'Print Jobs & Meter Check', section: 'Cyber Cafe' },
  { id: 'cyber_packages_wallet', label: 'Packages, Vouchers & Wallet', section: 'Cyber Cafe' },
  { id: 'cyber_unpaid_waived', label: 'Unpaid & Waived Sessions', section: 'Cyber Cafe' },
  { id: 'cyber_eod_variance', label: 'Cyber EOD Cash Variances', section: 'Cyber Cafe' },
  { id: 'daily_close', label: 'Close the Day (Daily Report)', section: 'Daily Close' },
];

export interface ReportsPageProps {
  products: Product[];
  services: CyberService[];
  customers: Customer[];
  suppliers: Supplier[];
  purchases: Purchase[];
  debtPayments: DebtPayment[];
  supplierPayments: SupplierPayment[];
  expenses: Expense[];
  cashierShifts: CashierShift[];
  cyberStations: CyberStation[];
  cyberSessions: CyberSession[];
  cyberPackages: CyberPackage[];
  cyberVouchers: CyberVoucher[];
  walletTransactions: WalletTransaction[];
  printJobs: PrintJob[];
  attendance: AttendanceRecord[];
  members: BusinessMember[];
  staffHR: StaffHRProfile[];
  payrollNotes: PayrollNote[];
  stockMovements: StockMovement[];
  sales: Sale[];
  initialReport?: ReportId;
  initialPreset?: DatePresetId;
  deepLinkKey?: number;
}

export interface SharedReportContext {
  business: Business;
  branches: Branch[];
  selectedBranchId: string;
  selectedBranchLabel: string;
  timezone: string;
  isOwner: boolean;
  isOnline: boolean;
  dateRange: ResolvedDateRange;
  searchQuery: string;
  dailyStats: DailyStat[];
  prevDailyStats: DailyStat[];
  productStats: DailyProductStat[];
  staffStats: DailyStaffStat[];
  closingReports: DailyClosingReport[];
  auditLogs: AuditLog[];
  totals: AggregatedPeriodTotals;
  prevTotals: AggregatedPeriodTotals;
  onInspectSale: (sale: Sale) => void;
  onRegisterExport: (payload: ReportExportPayload) => void;
  onRefreshClosingReports: () => Promise<void>;
}

export function formatPctDelta(current: number, previous: number): { text: string; positive: boolean } {
  if (previous === 0) {
    if (current === 0) return { text: '0.0%', positive: true };
    return { text: '+100%', positive: current > 0 };
  }
  const pct = ((current - previous) / Math.abs(previous)) * 100;
  const sign = pct >= 0 ? '+' : '';
  return { text: `${sign}${pct.toFixed(1)}%`, positive: pct >= 0 };
}

export function matchesSearch(queryText: string, ...fields: Array<string | undefined | null>): boolean {
  const q = queryText.trim().toLowerCase();
  if (!q) return true;
  return fields.some((f) => String(f || '').toLowerCase().includes(q));
}
