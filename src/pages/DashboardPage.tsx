import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Armchair,
  ArrowUpRight,
  Building2,
  Calculator,
  CheckCircle2,
  Circle,
  Clock,
  CreditCard,
  Loader2,
  Package,
  Printer,
  Receipt,
  Scissors,
  ShieldCheck,
  ShoppingBag,
  TrendingUp,
  Truck,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/Toast';
import { clockInStaff, clockOutStaff, updateBusinessSettings } from '../services/firestoreService';
import { SaveErrorBanner } from '../components/SaveErrorBanner';
import { handleSaveFailure, SaveErrorState } from '../utils/safeSave';
import { DEFAULT_BUSINESS_TIMEZONE, getBusinessDateISO } from '../utils/reporting';
import {
  AttendanceRecord,
  BusinessMember,
  CashierShift,
  Customer,
  CyberService,
  DatePresetId,
  Expense,
  formatKES,
  Product,
  ReportId,
  Sale,
  StaffInvite,
  StaffPermissions,
  Supplier,
} from '../types';

const PERMISSION_SUMMARY: Array<{ key: keyof StaffPermissions; label: string }> = [
  { key: 'makeSales', label: 'Make POS & Cyber Sales' },
  { key: 'editPrices', label: 'Edit Item Prices' },
  { key: 'giveDiscounts', label: 'Give Discounts' },
  { key: 'voidSales', label: 'Void / Refund Sales' },
  { key: 'manageStock', label: 'Manage Stock & Inventory' },
  { key: 'viewReports', label: 'View Financial Reports' },
  { key: 'manageExpenses', label: 'Manage Expenses' },
  { key: 'manageCustomers', label: 'Manage Customers & Debts' },
  { key: 'manageSuppliers', label: 'Manage Suppliers' },
  { key: 'manageStaff', label: 'Manage Staff & Attendance' },
];

export const DashboardPage: React.FC<{
  members: BusinessMember[];
  invites: StaffInvite[];
  attendance: AttendanceRecord[];
  sales: Sale[];
  products: Product[];
  services: CyberService[];
  cashierShifts?: CashierShift[];
  expenses?: Expense[];
  customers?: Customer[];
  suppliers?: Supplier[];
  kinyoziServicesCount?: number;
  kinyoziChairsCount?: number;
  kinyoziBarbersCount?: number;
  onNavigate: (tab: string) => void;
  onOpenReport?: (report: ReportId, preset?: DatePresetId) => void;
  onResumeOnboarding?: () => void;
}> = ({
  members,
  invites,
  attendance,
  sales,
  products,
  services,
  cashierShifts = [],
  expenses = [],
  customers = [],
  suppliers = [],
  kinyoziServicesCount = 0,
  kinyoziChairsCount = 0,
  kinyoziBarbersCount = 0,
  onNavigate,
  onOpenReport,
  onResumeOnboarding,
}) => {
  const {
    business,
    subscription,
    branches,
    activeBranchId,
    user,
    member,
    daysLeft,
    isTrial,
    permissions,
    isReadOnlyInspect,
    adminViewBusinessId,
  } = useAuth();
  const { showToast } = useToast();
  const [clocking, setClocking] = useState(false);
  const [chartDays, setChartDays] = useState<7 | 30>(7);
  const [dismissingChecklist, setDismissingChecklist] = useState(false);
  const [saveError, setSaveError] = useState<SaveErrorState | null>(null);
  const [lastRetryAction, setLastRetryAction] = useState<'dismiss' | 'clock' | null>(null);

  const isManagerOrOwner =
    member?.role === 'owner' || member?.role === 'manager' || !!adminViewBusinessId;
  const canViewManagementDashboard = isManagerOrOwner || permissions.viewReports;

  const activeBranch = useMemo(
    () => branches.find((b) => b.id === activeBranchId) || branches[0],
    [branches, activeBranchId]
  );

  const pendingInvitesCount = useMemo(
    () => invites.filter((i) => i.status === 'pending').length,
    [invites]
  );

  const businessTimezone = business?.settings.businessTimezone || DEFAULT_BUSINESS_TIMEZONE;
  const todayLocalStr = useMemo(
    () => getBusinessDateISO(new Date(), businessTimezone),
    [businessTimezone]
  );

  const myOpenAttendance = attendance.find(
    (a) => a.uid === user?.uid && !a.clockOut && a.date === todayLocalStr
  );

  const myOpenCashierShift = useMemo(
    () =>
      cashierShifts.find(
        (sh) =>
          sh.branchId === activeBranchId &&
          sh.cashierUid === user?.uid &&
          sh.status === 'open'
      ) || null,
    [cashierShifts, activeBranchId, user?.uid]
  );

  const expiryDateText = useMemo(() => {
    const ts = isTrial ? subscription?.trialEndsAt : subscription?.currentPeriodEnd;
    return (
      ts?.toDate?.().toLocaleDateString('en-KE', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      }) || '-'
    );
  }, [subscription, isTrial]);

  // Attendant's personal today totals
  const myTodaySales = useMemo(() => {
    let total = 0;
    let count = 0;
    for (const s of sales) {
      if (
        s.branchId !== activeBranchId ||
        s.status !== 'completed' ||
        s.cashierUid !== user?.uid
      ) {
        continue;
      }
      if (getBusinessDateISO(s.clientTimestamp, businessTimezone) === todayLocalStr) {
        total += Number(s.totalAmount || 0);
        count += 1;
      }
    }
    return { total, count };
  }, [sales, activeBranchId, user?.uid, businessTimezone, todayLocalStr]);

  // Branch KPIs for Owners / Managers
  const branchKpis = useMemo(() => {
    const todayStart = new Date(`${todayLocalStr}T00:00:00Z`).getTime();

    let todayRevenue = 0;
    let todayProfit = 0;
    let todayCount = 0;
    let cashToday = 0;
    let mpesaToday = 0;
    let otherToday = 0;

    for (const s of sales) {
      if (s.branchId !== activeBranchId || s.status !== 'completed') continue;
      if (getBusinessDateISO(s.clientTimestamp, businessTimezone) !== todayLocalStr) continue;

      todayCount += 1;
      todayRevenue += Number(s.totalAmount || 0);
      todayProfit += Number(s.profitTotal || 0);

      if (s.paymentMethod === 'cash') {
        cashToday += Number(s.totalAmount || 0);
      } else if (s.paymentMethod === 'mpesa') {
        mpesaToday += Number(s.totalAmount || 0);
      } else if (s.paymentMethod === 'split') {
        cashToday += Number(s.paymentSplit?.cash || 0);
        mpesaToday += Number(s.paymentSplit?.mpesa || 0);
        otherToday += Number(s.paymentSplit?.card || 0) + Number(s.paymentSplit?.credit || 0);
      } else {
        otherToday += Number(s.totalAmount || 0);
      }
    }

    let lowStockCount = 0;
    let outOfStockCount = 0;
    let expiringCount = 0;
    for (const p of products) {
      if (p.branchId !== activeBranchId || !p.active) continue;
      if (p.stockQty <= 0) outOfStockCount += 1;
      else if (p.stockQty <= p.reorderLevel) lowStockCount += 1;

      if (p.expiryDate) {
        const expMs = new Date(`${p.expiryDate}T23:59:59Z`).getTime();
        if (Number.isFinite(expMs)) {
          const days = Math.ceil((expMs - todayStart) / (24 * 60 * 60 * 1000));
          if (days <= 30) expiringCount += 1;
        }
      }
    }

    return {
      todayRevenue,
      todayProfit,
      todayCount,
      cashToday,
      mpesaToday,
      otherToday,
      lowOrOutCount: lowStockCount + outOfStockCount,
      expiringCount,
    };
  }, [sales, products, activeBranchId, businessTimezone, todayLocalStr]);

  const stage2Kpis = useMemo(() => {
    const todayExpenses = expenses
      .filter((e) => e.branchId === activeBranchId && e.date === todayLocalStr)
      .reduce((sum, e) => sum + Number(e.amount || 0), 0);
    const todayNetProfit = branchKpis.todayProfit - todayExpenses;
    const receivablesTotal = customers.reduce((sum, c) => sum + Number(c.creditBalance || 0), 0);
    const overdueDebtCount = customers.filter(
      (c) =>
        Number(c.creditBalance || 0) > 0 &&
        Boolean(c.creditDueDate) &&
        (c.creditDueDate || '') < todayLocalStr
    ).length;
    const payablesTotal = suppliers.reduce((sum, s) => sum + Number(s.balanceOwed || 0), 0);
    const staffClockedInToday = attendance.filter(
      (a) => a.branchId === activeBranchId && a.date === todayLocalStr && !a.clockOut
    ).length;
    return {
      todayExpenses,
      todayNetProfit,
      receivablesTotal,
      overdueDebtCount,
      payablesTotal,
      staffClockedInToday,
    };
  }, [expenses, customers, suppliers, attendance, activeBranchId, todayLocalStr, branchKpis.todayProfit]);

  // 7-day / 30-day Sales Trend Chart
  const chartData = useMemo(() => {
    const daysMap = new Map<string, { label: string; sales: number; profit: number }>();
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    for (let i = chartDays - 1; i >= 0; i--) {
      const d = new Date(todayStart);
      d.setDate(d.getDate() - i);
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const label = d.toLocaleDateString('en-KE', { month: 'short', day: 'numeric' });
      daysMap.set(key, { label, sales: 0, profit: 0 });
    }

    for (const s of sales) {
      if (s.branchId !== activeBranchId || s.status !== 'completed') continue;
      const d = new Date(s.clientTimestamp);
      if (Number.isNaN(d.getTime())) continue;
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const bucket = daysMap.get(key);
      if (bucket) {
        bucket.sales += Number(s.totalAmount || 0);
        bucket.profit += Number(s.profitTotal || 0);
      }
    }

    return Array.from(daysMap.values());
  }, [sales, activeBranchId, chartDays]);

  // Top 5 Products / Services (30d)
  const topItems = useMemo(() => {
    const cutoff = Date.now() - 30 * 24 * 60 * 60 * 1000;
    const map = new Map<string, { name: string; qty: number; revenue: number; isCyber: boolean }>();

    for (const s of sales) {
      if (s.branchId !== activeBranchId || s.status !== 'completed') continue;
      const ts = new Date(s.clientTimestamp).getTime();
      if (!Number.isFinite(ts) || ts < cutoff) continue;
      for (const item of s.items) {
        const cur = map.get(item.productId) || {
          name: item.name,
          qty: 0,
          revenue: 0,
          isCyber: Boolean(item.isCyber),
        };
        cur.qty += Number(item.qty || 0);
        cur.revenue += Number(item.total || 0);
        map.set(item.productId, cur);
      }
    }

    return Array.from(map.values())
      .sort((a, b) => b.revenue - a.revenue)
      .slice(0, 5);
  }, [sales, activeBranchId]);

  const branchProductsCount = useMemo(
    () => products.filter((p) => p.branchId === activeBranchId && p.active).length,
    [products, activeBranchId]
  );

  // Setup Checklist Progress
  const setupChecklist = useMemo(() => {
    const step1 = Boolean(business?.settings.onboardingProfileConfirmed);
    const step2 = Boolean(business?.settings.onboardingReceiptConfigured);
    const step3 =
      Boolean(business?.settings.onboardingCatalogStarted) ||
      branchProductsCount > 0 ||
      services.length > 0 ||
      kinyoziServicesCount > 0;
    const completedCount = [step1, step2, step3].filter(Boolean).length;
    const allDone = completedCount === 3;
    return {
      step1,
      step2,
      step3,
      completedCount,
      allDone,
      show:
        member?.role === 'owner' &&
        !adminViewBusinessId &&
        !allDone &&
        !business?.settings.onboardingDismissed,
    };
  }, [
    business?.settings,
    branchProductsCount,
    services.length,
    kinyoziServicesCount,
    member?.role,
    adminViewBusinessId,
  ]);

  const handleDismissChecklist = async () => {
    if (!business || !user || dismissingChecklist || isReadOnlyInspect) return;
    setDismissingChecklist(true);
    setSaveError(null);
    setLastRetryAction('dismiss');
    try {
      await updateBusinessSettings(
        business.id,
        {
          settings: {
            ...business.settings,
            onboardingDismissed: true,
          },
        },
        user.uid,
        member?.name || user.email || 'Owner'
      );
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: member?.role === 'owner' || !!adminViewBusinessId,
        actionLabel: 'dismiss setup checklist',
        route: 'dashboard-checklist',
        operationType: 'update',
        path: `businesses/${business.id}`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Could not dismiss checklist.',
      });
      setSaveError(errState);
    } finally {
      setDismissingChecklist(false);
    }
  };

  const handleClockToggle = async () => {
    if (!business || !user || !activeBranchId || clocking || isReadOnlyInspect) return;
    setClocking(true);
    setSaveError(null);
    setLastRetryAction('clock');
    try {
      if (myOpenAttendance) {
        await clockOutStaff(business.id, myOpenAttendance.id);
        showToast('Clocked out for today', 'info');
      } else {
        await clockInStaff({
          businessId: business.id,
          branchId: activeBranchId,
          uid: user.uid,
          staffName: member?.name || user.email || 'Staff',
        });
        showToast('Shift clocked in!', 'success');
      }
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: Boolean(member && member.active !== false),
        actionLabel: 'clock attendance',
        route: 'dashboard-attendance',
        operationType: myOpenAttendance ? 'update' : 'create',
        path: `businesses/${business.id}/attendance`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Attendance update failed.',
      });
      setSaveError(errState);
    } finally {
      setClocking(false);
    }
  };

  const handleRetrySave = () => {
    if (lastRetryAction === 'dismiss') void handleDismissChecklist();
    else if (lastRetryAction === 'clock') void handleClockToggle();
  };

  // =========================================================================
  // ATTENDANT / CASHIER FOCUSED DASHBOARD (Strictly own sales & POS actions)
  // =========================================================================
  if (!canViewManagementDashboard) {
    return (
      <div className="space-y-6">
        <SaveErrorBanner
          error={saveError}
          onRetry={lastRetryAction ? handleRetrySave : undefined}
          onDismiss={() => setSaveError(null)}
          retrying={clocking || dismissingChecklist}
        />
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="text-xs font-semibold text-slate-500 uppercase font-mono">
              {activeBranch?.name || 'Main Branch'} · {member?.role.toUpperCase()}
            </div>
            <h2 className="text-xl font-bold text-slate-900 dark:text-white mt-1">
              Welcome, {member?.name || user?.email}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              Ready to ring up sales, print receipts, and track your shift.
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5">
            {permissions.makeSales && (
              <button
                type="button"
                onClick={() => onNavigate('pos')}
                className="inline-flex items-center gap-2 rounded-xl bg-green-600 hover:bg-green-700 text-white px-5 py-3 text-sm font-bold min-h-[48px]"
              >
                <ShoppingBag className="w-4 h-4" />
                {business?.type === 'cyber'
                  ? 'Open Quick Bill'
                  : business?.type === 'kinyozi'
                  ? 'Open Quick Sale'
                  : 'Open POS'}
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate('sales')}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-3 text-xs font-semibold min-h-[48px]"
            >
              <Receipt className="w-4 h-4" />
              My Receipts
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
            <div className="flex items-center justify-between text-xs font-medium text-slate-500">
              <span>My Sales Today</span>
              <ShoppingBag className="w-4 h-4 text-green-600" />
            </div>
            <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-blue-900 dark:text-blue-400">
              {formatKES(myTodaySales.total)}
            </div>
            <div className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
              {myTodaySales.count} completed receipt(s) today
            </div>
          </div>

          {business?.type === 'supermarket' && (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 flex flex-col justify-between">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Cashier Drawer Shift</span>
                <Calculator className="w-4 h-4 text-blue-900 dark:text-blue-400" />
              </div>
              <div className="mt-2 text-sm font-bold text-slate-900 dark:text-white">
                {myOpenCashierShift
                  ? `Open · Float ${formatKES(myOpenCashierShift.openingFloat)}`
                  : 'No open cash drawer shift'}
              </div>
              <button
                type="button"
                onClick={() => onNavigate('shifts')}
                className="mt-3 w-full rounded-xl border border-slate-200 dark:border-slate-700 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[40px]"
              >
                {myOpenCashierShift ? 'View / Close Drawer' : 'Open Cashier Shift'}
              </button>
            </div>
          )}

          {!isReadOnlyInspect && (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 flex flex-col justify-between">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>Attendance Clock</span>
                <Clock className="w-4 h-4 text-green-600" />
              </div>
              <div className="mt-3">
                <button
                  type="button"
                  onClick={() => void handleClockToggle()}
                  disabled={clocking}
                  className={`w-full inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2.5 text-xs font-semibold min-h-[42px] disabled:opacity-60 ${
                    myOpenAttendance
                      ? 'bg-amber-600 hover:bg-amber-700 text-white'
                      : 'bg-green-600 hover:bg-green-700 text-white'
                  }`}
                >
                  {clocking ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Clock className="w-3.5 h-3.5" />}
                  {myOpenAttendance ? 'Clock Out Attendance' : 'Clock In Today'}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Attendant Permissions List */}
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-blue-900 dark:text-blue-400" />
            My Workspace Permissions
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
            {PERMISSION_SUMMARY.map((item) => {
              const allowed = permissions[item.key];
              return (
                <div
                  key={item.key}
                  className={`flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-medium ${
                    allowed
                      ? 'border-green-200 dark:border-green-900/60 bg-green-50/70 dark:bg-green-950/20 text-green-800 dark:text-green-300'
                      : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-400'
                  }`}
                >
                  <CheckCircle2
                    className={`w-4 h-4 shrink-0 ${
                      allowed ? 'text-green-600' : 'text-slate-300 dark:text-slate-700'
                    }`}
                  />
                  <span>{item.label}</span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // OWNER / MANAGER DASHBOARD
  // =========================================================================
  return (
    <div className="space-y-6">
      <SaveErrorBanner
        error={saveError}
        onRetry={lastRetryAction ? handleRetrySave : undefined}
        onDismiss={() => setSaveError(null)}
        retrying={clocking || dismissingChecklist}
      />
      {/* Subscription Warning Banners */}
      {(isTrial || daysLeft <= 7) && (
        <div
          className={`rounded-2xl p-4 border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            daysLeft <= 1
              ? 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-900 text-red-900 dark:text-red-200'
              : daysLeft <= 3
              ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-200'
              : 'bg-blue-50 dark:bg-blue-950/30 border-blue-200 dark:border-blue-900 text-blue-900 dark:text-blue-200'
          }`}
        >
          <div className="text-sm">
            <strong>
              {daysLeft <= 1
                ? `Urgent: Only ${daysLeft} day left`
                : daysLeft <= 3
                ? `Reminder: ${daysLeft} days left`
                : isTrial
                ? `7-Day Free Trial · ${daysLeft} day(s) remaining`
                : `Subscription Renews Soon · ${daysLeft} day(s) left`}
            </strong>
            <span className="block sm:inline sm:ml-2 text-xs opacity-90">
              Expires {expiryDateText}. Pay KES 1,000 for 30 days via M-Pesa (0769060973) to stay unlocked.
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('billing')}
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 text-white px-4 py-2 text-xs font-semibold hover:bg-blue-800 whitespace-nowrap shrink-0 min-h-[40px]"
          >
            Pay KES 1,000
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Setup Progress Checklist */}
      {setupChecklist.show && (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-900 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Setup Progress ({setupChecklist.completedCount}/3 complete)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Finish setting up your business profile, receipt format, and catalog.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {onResumeOnboarding && (
                <button
                  type="button"
                  onClick={onResumeOnboarding}
                  className="rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-4 py-2 text-xs font-semibold min-h-[38px]"
                >
                  Resume Setup
                </button>
              )}
              <button
                type="button"
                disabled={dismissingChecklist}
                onClick={() => void handleDismissChecklist()}
                className="rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 min-h-[38px]"
              >
                Dismiss
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            {[
              { done: setupChecklist.step1, label: '1. Confirm business details & KRA PIN' },
              { done: setupChecklist.step2, label: '2. Choose receipt size (58mm/80mm/A4)' },
              {
                done: setupChecklist.step3,
                label:
                  business?.type === 'cyber'
                    ? '3. Add cyber services or products'
                    : business?.type === 'kinyozi'
                    ? '3. Load Kinyozi price list & barbers'
                    : '3. Add your first products or CSV',
              },
            ].map((step) => (
              <div
                key={step.label}
                className={`flex items-center gap-2 rounded-xl border px-3 py-2.5 font-medium ${
                  step.done
                    ? 'border-green-200 dark:border-green-900/60 bg-green-50/70 dark:bg-green-950/20 text-green-800 dark:text-green-300'
                    : 'border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
                }`}
              >
                {step.done ? (
                  <CheckCircle2 className="w-4 h-4 text-green-600 shrink-0" />
                ) : (
                  <Circle className="w-4 h-4 text-slate-400 shrink-0" />
                )}
                <span>{step.label}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 4 Primary Business KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Today&apos;s Sales</span>
            <ShoppingBag className="w-4 h-4 text-blue-900 dark:text-blue-400" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {formatKES(branchKpis.todayRevenue)}
          </div>
          <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            <span>{branchKpis.todayCount} receipt(s) · {activeBranch?.name || 'Main'}</span>
            {onOpenReport && (
              <button
                type="button"
                onClick={() => onOpenReport('sales_summary', 'today')}
                className="font-sans font-semibold text-blue-900 dark:text-blue-400 hover:underline whitespace-nowrap"
              >
                View report
              </button>
            )}
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Today&apos;s Gross Profit</span>
            <TrendingUp className="w-4 h-4 text-green-600" />
          </div>
          <div className="mt-2 text-2xl font-bold font-mono tabular-nums text-green-600">
            {formatKES(branchKpis.todayProfit)}
          </div>
          <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            <span>
              {branchKpis.todayRevenue > 0
                ? `${Math.round((branchKpis.todayProfit / branchKpis.todayRevenue) * 100)}% est. margin`
                : 'No completed sales today'}
            </span>
            {onOpenReport && (
              <button
                type="button"
                onClick={() => onOpenReport('profit_loss', 'today')}
                className="font-sans font-semibold text-blue-900 dark:text-blue-400 hover:underline whitespace-nowrap"
              >
                View report
              </button>
            )}
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Cash vs M-Pesa Today</span>
            <CreditCard className="w-4 h-4 text-blue-900 dark:text-blue-400" />
          </div>
          <div className="mt-2 space-y-1 text-xs font-mono tabular-nums">
            <div className="flex justify-between">
              <span className="text-slate-500">Cash:</span>
              <strong className="text-slate-900 dark:text-white">{formatKES(branchKpis.cashToday)}</strong>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">M-Pesa:</span>
              <strong className="text-green-600">{formatKES(branchKpis.mpesaToday)}</strong>
            </div>
            {branchKpis.otherToday > 0 && (
              <div className="flex justify-between">
                <span className="text-slate-500">Card / Credit:</span>
                <strong>{formatKES(branchKpis.otherToday)}</strong>
              </div>
            )}
          </div>
          {onOpenReport && (
            <div className="mt-2 flex justify-end">
              <button
                type="button"
                onClick={() => onOpenReport('sales_breakdown', 'today')}
                className="text-xs font-semibold text-blue-900 dark:text-blue-400 hover:underline"
              >
                View report
              </button>
            </div>
          )}
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Stock &amp; Expiry Alerts</span>
            <AlertTriangle
              className={`w-4 h-4 ${
                branchKpis.lowOrOutCount + branchKpis.expiringCount > 0
                  ? 'text-amber-500'
                  : 'text-green-600'
              }`}
            />
          </div>
          <button
            type="button"
            onClick={() => onNavigate('inventory')}
            className="mt-2 text-left text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white hover:underline block"
          >
            {branchKpis.lowOrOutCount} Low / Out
          </button>
          <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            <span>{branchKpis.expiringCount} expiring &lt;= 30d</span>
            {onOpenReport && (
              <button
                type="button"
                onClick={() =>
                  onOpenReport(branchKpis.expiringCount > 0 ? 'expiring_stock' : 'stock_valuation')
                }
                className="font-sans font-semibold text-blue-900 dark:text-blue-400 hover:underline whitespace-nowrap"
              >
                View report
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Stage 2 Operations Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Today&apos;s Net Profit</span>
            <Wallet className="w-4 h-4 text-blue-900 dark:text-blue-400" />
          </div>
          <button
            type="button"
            onClick={() => onNavigate('expenses')}
            className={`mt-2 text-2xl font-bold font-mono tabular-nums block ${
              stage2Kpis.todayNetProfit >= 0 ? 'text-green-600' : 'text-red-600'
            }`}
          >
            {formatKES(stage2Kpis.todayNetProfit)}
          </button>
          <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            <span>Expenses: {formatKES(stage2Kpis.todayExpenses)}</span>
            {onOpenReport && (
              <button
                type="button"
                onClick={() => onOpenReport('expenses', 'today')}
                className="font-sans font-semibold text-blue-900 dark:text-blue-400 hover:underline whitespace-nowrap"
              >
                View report
              </button>
            )}
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Customer Debts</span>
            <Users className="w-4 h-4 text-amber-500" />
          </div>
          <button
            type="button"
            onClick={() => onNavigate('customers')}
            className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white block"
          >
            {formatKES(stage2Kpis.receivablesTotal)}
          </button>
          <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            <span>{stage2Kpis.overdueDebtCount} overdue</span>
            {onOpenReport && (
              <button
                type="button"
                onClick={() => onOpenReport('customer_debts')}
                className="font-sans font-semibold text-blue-900 dark:text-blue-400 hover:underline whitespace-nowrap"
              >
                View report
              </button>
            )}
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Supplier Payables</span>
            <Truck className="w-4 h-4 text-blue-900 dark:text-blue-400" />
          </div>
          <button
            type="button"
            onClick={() => onNavigate('suppliers')}
            className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white block"
          >
            {formatKES(stage2Kpis.payablesTotal)}
          </button>
          <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            <span>{suppliers.filter((s) => s.active !== false).length} active supplier(s)</span>
            {onOpenReport && (
              <button
                type="button"
                onClick={() => onOpenReport('suppliers')}
                className="font-sans font-semibold text-blue-900 dark:text-blue-400 hover:underline whitespace-nowrap"
              >
                View report
              </button>
            )}
          </div>
        </div>

        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5">
          <div className="flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400">
            <span>Staff On Shift</span>
            <Clock className="w-4 h-4 text-green-600" />
          </div>
          <button
            type="button"
            onClick={() => onNavigate('staff')}
            className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white block"
          >
            {stage2Kpis.staffClockedInToday} Clocked In
          </button>
          <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            <span>{members.filter((m) => m.active !== false).length} active staff</span>
            {onOpenReport && (
              <button
                type="button"
                onClick={() => onOpenReport('staff_reports')}
                className="font-sans font-semibold text-blue-900 dark:text-blue-400 hover:underline whitespace-nowrap"
              >
                View report
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Chart + Top Products / Services */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Sales Revenue Trend ({activeBranch?.name || 'Main'})
              </h3>
              <p className="text-xs text-slate-500">Completed POS & Quick Bill sales (KES)</p>
            </div>
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
              {([7, 30] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setChartDays(d)}
                  className={`px-3 py-1 text-xs font-semibold rounded-lg ${
                    chartDays === d
                      ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm'
                      : 'text-slate-500'
                  }`}
                >
                  {d} Days
                </button>
              ))}
            </div>
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
                <defs>
                  <linearGradient id="salesAreaGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#1E3A8A" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#1E3A8A" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fontSize: 11, fill: '#64748b' }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v: number) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))}
                />
                <Tooltip
                  formatter={(value: unknown) => [formatKES(Number(value || 0)), 'Sales']}
                  contentStyle={{
                    borderRadius: '12px',
                    border: '1px solid #e2e8f0',
                    fontSize: '12px',
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="sales"
                  stroke="#1E3A8A"
                  strokeWidth={2.5}
                  fill="url(#salesAreaGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="lg:col-span-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Top 5{' '}
                {business?.type === 'cyber' || business?.type === 'kinyozi'
                  ? 'Services & Items'
                  : 'Selling Products'}{' '}
                (30d)
              </h3>
              <p className="text-xs text-slate-500">Ranked by total KES revenue</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('sales')}
              className="text-xs font-semibold text-blue-900 dark:text-blue-400 hover:underline"
            >
              Sales History
            </button>
          </div>

          {topItems.length === 0 ? (
            <div className="py-10 text-center space-y-3">
              <p className="text-xs text-slate-500">
                Complete your first sale in POS to see top-performing items here.
              </p>
              {permissions.makeSales && (
                <button
                  type="button"
                  onClick={() => onNavigate('pos')}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-green-600 text-white px-4 py-2 text-xs font-semibold"
                >
                  <ShoppingBag className="w-3.5 h-3.5" /> Open POS
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {topItems.map((item, idx) => (
                <div key={item.name + idx} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-6 h-6 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-mono font-bold flex items-center justify-center shrink-0">
                      {idx + 1}
                    </span>
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 dark:text-white truncate">{item.name}</div>
                      <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                        {item.qty} sold
                      </div>
                    </div>
                  </div>
                  <div className="font-mono font-bold text-blue-900 dark:text-blue-400 tabular-nums shrink-0">
                    {formatKES(item.revenue)}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Quick Actions + Branch & Subscription Info */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">Quick Workspace Shortcuts</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {permissions.makeSales && (
              <button
                type="button"
                onClick={() => onNavigate('pos')}
                className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-3 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[44px]"
              >
                <span className="inline-flex items-center gap-2">
                  <ShoppingBag className="w-4 h-4 text-green-600" />
                  {business?.type === 'cyber'
                    ? 'Open Quick Bill POS'
                    : business?.type === 'kinyozi'
                    ? 'Open Quick Sale POS'
                    : 'Open Point of Sale'}
                </span>
                <ArrowUpRight className="w-4 h-4 text-slate-400" />
              </button>
            )}
            {permissions.manageStock && (
              <button
                type="button"
                onClick={() => onNavigate('inventory')}
                className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-3 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[44px]"
              >
                <span className="inline-flex items-center gap-2">
                  <Package className="w-4 h-4 text-blue-900 dark:text-blue-400" />
                  Manage Products & Stock
                </span>
                <ArrowUpRight className="w-4 h-4 text-slate-400" />
              </button>
            )}
            {business?.type === 'cyber' && (
              <button
                type="button"
                onClick={() => onNavigate('services')}
                className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-3 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[44px]"
              >
                <span className="inline-flex items-center gap-2">
                  <Printer className="w-4 h-4 text-blue-900 dark:text-blue-400" />
                  Services & Price List ({services.length})
                </span>
                <ArrowUpRight className="w-4 h-4 text-slate-400" />
              </button>
            )}
            {business?.type === 'kinyozi' && (
              <>
                <button
                  type="button"
                  onClick={() => onNavigate('kinyozi-services')}
                  className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-3 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[44px]"
                >
                  <span className="inline-flex items-center gap-2">
                    <Scissors className="w-4 h-4 text-blue-900 dark:text-blue-400" />
                    Services &amp; Price List ({kinyoziServicesCount})
                  </span>
                  <ArrowUpRight className="w-4 h-4 text-slate-400" />
                </button>
                {business?.settings.kinyoziChairsEnabled !== false && (
                  <button
                    type="button"
                    onClick={() => onNavigate('kinyozi-chairs')}
                    className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-3 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[44px]"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Armchair className="w-4 h-4 text-blue-900 dark:text-blue-400" />
                      Chairs &amp; Stations ({kinyoziChairsCount})
                    </span>
                    <ArrowUpRight className="w-4 h-4 text-slate-400" />
                  </button>
                )}
                {(isManagerOrOwner || Boolean(permissions.manageBarbers)) && (
                  <button
                    type="button"
                    onClick={() => onNavigate('kinyozi-barbers')}
                    className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-3 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[44px]"
                  >
                    <span className="inline-flex items-center gap-2">
                      <UserCheck className="w-4 h-4 text-blue-900 dark:text-blue-400" />
                      Barbers &amp; Pay Models ({kinyoziBarbersCount})
                    </span>
                    <ArrowUpRight className="w-4 h-4 text-slate-400" />
                  </button>
                )}
              </>
            )}
            {business?.type === 'supermarket' && (
              <button
                type="button"
                onClick={() => onNavigate('shifts')}
                className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-3 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[44px]"
              >
                <span className="inline-flex items-center gap-2">
                  <Calculator className="w-4 h-4 text-blue-900 dark:text-blue-400" />
                  Cashier Drawer Shifts
                </span>
                <ArrowUpRight className="w-4 h-4 text-slate-400" />
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigate('staff')}
              className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-3 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[44px]"
            >
              <span className="inline-flex items-center gap-2">
                <Building2 className="w-4 h-4 text-blue-900 dark:text-blue-400" />
                Staff, Attendance &amp; Payroll ({members.length} · {pendingInvitesCount} pending)
              </span>
              <ArrowUpRight className="w-4 h-4 text-slate-400" />
            </button>
            {!isReadOnlyInspect && (
              <button
                type="button"
                onClick={() => void handleClockToggle()}
                disabled={clocking}
                className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-3 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[44px]"
              >
                <span className="inline-flex items-center gap-2">
                  <Clock className="w-4 h-4 text-green-600" />
                  {myOpenAttendance ? 'Clock Out My Attendance' : 'Clock In Today'}
                </span>
                {clocking ? <Loader2 className="w-4 h-4 animate-spin" /> : <ArrowUpRight className="w-4 h-4 text-slate-400" />}
              </button>
            )}
            {onOpenReport && (
              <button
                type="button"
                onClick={() => onOpenReport('daily_close', 'today')}
                className="flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-3 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[44px]"
              >
                <span className="inline-flex items-center gap-2">
                  <Receipt className="w-4 h-4 text-blue-900 dark:text-blue-400" />
                  Close the Day &amp; Financial Reports
                </span>
                <ArrowUpRight className="w-4 h-4 text-slate-400" />
              </button>
            )}
          </div>
        </div>

        <div className="lg:col-span-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Subscription & Branch</h3>
            <span className="text-xs font-mono font-bold uppercase text-green-600">
              {isTrial ? '7-Day Trial' : subscription?.status || 'Active'}
            </span>
          </div>
          <div className="text-xs text-slate-600 dark:text-slate-400 space-y-1.5">
            <div>
              Plan expiry: <strong className="font-mono text-slate-900 dark:text-white">{expiryDateText}</strong> ({daysLeft} day(s) left)
            </div>
            <div>
              Active branch: <strong className="text-slate-900 dark:text-white">{activeBranch?.name || 'Main'}</strong> ({branches.length} total)
            </div>
            <div>
              Business mode: <strong className="uppercase font-mono text-slate-900 dark:text-white">{business?.type}</strong>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('billing')}
            className="w-full rounded-xl bg-blue-900 hover:bg-blue-800 text-white py-2.5 text-xs font-semibold min-h-[40px]"
          >
            Manage M-Pesa Subscription
          </button>
        </div>
      </div>
    </div>
  );
};
