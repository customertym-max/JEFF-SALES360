import React, { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Armchair,
  BarChart3,
  Barcode,
  Building2,
  Calculator,
  CalendarClock,
  Clock,
  CreditCard,
  Eye,
  FileClock,
  FileText,
  FolderKanban,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
  Monitor,
  Moon,
  Package,
  Printer,
  Receipt,
  RefreshCw,
  Scissors,
  Settings,
  Shield,
  ShoppingBag,
  Sun,
  Ticket,
  Truck,
  UserCheck,
  Users,
  Wallet,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { collection, limit, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  fetchRecentErrorLogs,
  logSupportAccess,
  retryPendingExpenseSummaries,
  retryPendingSaleSummaries,
} from '../services/firestoreService';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from './Toast';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { PWAInstallButton } from './PWAInstallButton';
import { SubscriptionPayScreen } from './SubscriptionPayScreen';
import { OnboardingModal } from './OnboardingModal';
import { DashboardPage } from '../pages/DashboardPage';
import { POSPage } from '../pages/POSPage';
import { InventoryPage, InventoryTabId } from '../pages/InventoryPage';
import { SalesHistoryPage } from '../pages/SalesHistoryPage';
import { CyberServicesPage } from '../pages/CyberServicesPage';
import { CyberStationsPage } from '../pages/CyberStationsPage';
import { CyberPackagesVouchersPage } from '../pages/CyberPackagesVouchersPage';
import { PrintJobsPage } from '../pages/PrintJobsPage';
import { CyberDashboardPage } from '../pages/CyberDashboardPage';
import { KinyoziServicesPage } from '../pages/KinyoziServicesPage';
import { KinyoziChairsPage } from '../pages/KinyoziChairsPage';
import { KinyoziBarbersPage } from '../pages/KinyoziBarbersPage';
import { CashierShiftsPage } from '../pages/CashierShiftsPage';
import { CustomersPage } from '../pages/CustomersPage';
import { SuppliersPage } from '../pages/SuppliersPage';
import { ExpensesPage } from '../pages/ExpensesPage';
import { StaffPage } from '../pages/StaffPage';
import { SettingsPage } from '../pages/SettingsPage';

const LazyReportsPage = lazy(() =>
  import('../pages/ReportsPage').then((m) => ({ default: m.ReportsPage }))
);
import {
  AttendanceRecord,
  AuditLog,
  BranchSchedule,
  BusinessMember,
  CashierShift,
  Customer,
  CyberPackage,
  CyberService,
  CyberSession,
  CyberStation,
  CyberVoucher,
  DatePresetId,
  DebtPayment,
  ErrorLogEntry,
  Expense,
  KinyoziBarber,
  KinyoziChair,
  KinyoziService,
  PayrollNote,
  PrintJob,
  Product,
  Purchase,
  RecurringExpense,
  ReportId,
  Sale,
  StaffHRProfile,
  StaffInvite,
  StockMovement,
  Supplier,
  SupplierPayment,
  WalletTransaction,
} from '../types';

export const AppShell: React.FC<{ onOpenAdmin: () => void }> = ({ onOpenAdmin }) => {
  const {
    user,
    business,
    member,
    branches,
    activeBranchId,
    setActiveBranchId,
    isSuperAdmin,
    isReadOnlyInspect,
    subscriptionReady,
    isLocked,
    isOfflineGrace,
    graceHoursRemaining,
    clockSkewMinutes,
    daysLeft,
    isTrial,
    permissions,
    darkMode,
    toggleDarkMode,
    logout,
    adminViewBusinessId,
    setAdminViewBusinessId,
  } = useAuth();
  const {
    isOnline,
    syncStatus,
    pendingOpsCount,
    lastSyncError,
    retrying,
    storageQuota,
    retrySync,
  } = useOnlineStatus();
  const { showToast } = useToast();

  const [activeTab, setActiveTab] = useState<string>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [onboardingDismissedLocal, setOnboardingDismissedLocal] = useState(false);
  const [openCsvOnInventory, setOpenCsvOnInventory] = useState(false);
  const [reportDeepLink, setReportDeepLink] = useState<{
    report: ReportId;
    preset?: DatePresetId;
    key: number;
  } | null>(null);

  const [members, setMembers] = useState<BusinessMember[]>([]);
  const [invites, setInvites] = useState<StaffInvite[]>([]);
  const [attendance, setAttendance] = useState<AttendanceRecord[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [services, setServices] = useState<CyberService[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [stockMovements, setStockMovements] = useState<StockMovement[]>([]);
  const [cashierShifts, setCashierShifts] = useState<CashierShift[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [debtPayments, setDebtPayments] = useState<DebtPayment[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [purchases, setPurchases] = useState<Purchase[]>([]);
  const [supplierPayments, setSupplierPayments] = useState<SupplierPayment[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [recurringExpenses, setRecurringExpenses] = useState<RecurringExpense[]>([]);
  const [staffHR, setStaffHR] = useState<StaffHRProfile[]>([]);
  const [branchSchedules, setBranchSchedules] = useState<BranchSchedule[]>([]);
  const [payrollNotes, setPayrollNotes] = useState<PayrollNote[]>([]);
  const [cyberStations, setCyberStations] = useState<CyberStation[]>([]);
  const [cyberSessions, setCyberSessions] = useState<CyberSession[]>([]);
  const [cyberPackages, setCyberPackages] = useState<CyberPackage[]>([]);
  const [cyberVouchers, setCyberVouchers] = useState<CyberVoucher[]>([]);
  const [walletTransactions, setWalletTransactions] = useState<WalletTransaction[]>([]);
  const [printJobs, setPrintJobs] = useState<PrintJob[]>([]);
  const [kinyoziServices, setKinyoziServices] = useState<KinyoziService[]>([]);
  const [kinyoziChairs, setKinyoziChairs] = useState<KinyoziChair[]>([]);
  const [kinyoziBarbers, setKinyoziBarbers] = useState<KinyoziBarber[]>([]);
  const [fixingTotals, setFixingTotals] = useState(false);
  const [inspectErrorsOpen, setInspectErrorsOpen] = useState(false);
  const [inspectErrors, setInspectErrors] = useState<ErrorLogEntry[]>([]);
  const [loadingInspectErrors, setLoadingInspectErrors] = useState(false);
  const lastSummaryRetryKeyRef = useRef<string>('');
  const lastSupportLogRef = useRef<string>('');

  useEffect(() => {
    if (!isReadOnlyInspect || !business?.id || !user?.uid) {
      if (!isReadOnlyInspect) lastSupportLogRef.current = '';
      return;
    }
    const key = `${business.id}_${activeTab}`;
    if (lastSupportLogRef.current === key) return;
    lastSupportLogRef.current = key;
    void logSupportAccess({
      businessId: business.id,
      adminUid: user.uid,
      adminEmail: user.email || '',
      adminName: user.displayName || user.email || 'Super Admin',
      action: 'INSPECT_SECTION',
      section: activeTab,
    });
  }, [isReadOnlyInspect, business?.id, user?.uid, user?.email, user?.displayName, activeTab]);

  const handleOpenInspectErrors = async () => {
    if (!isReadOnlyInspect || !business?.id) return;
    setInspectErrorsOpen(true);
    setLoadingInspectErrors(true);
    try {
      const all = await fetchRecentErrorLogs(120);
      setInspectErrors(all.filter((e) => e.businessId === business.id));
    } catch {
      setInspectErrors([]);
    } finally {
      setLoadingInspectErrors(false);
    }
  };

  const isManagerOrOwner =
    member?.role === 'owner' || member?.role === 'manager' || !!adminViewBusinessId;
  const canManageStaff = isManagerOrOwner || Boolean(permissions.manageStaff);
  const bizType = business?.type || 'shop';
  const isCyberEnabled = bizType === 'cyber' || Boolean(business?.settings.cyberEnabled);
  const isKinyoziChairsEnabled =
    bizType === 'kinyozi' && business?.settings.kinyoziChairsEnabled !== false;
  const canReadKinyoziBarbers =
    isManagerOrOwner ||
    Boolean(permissions.manageBarbers) ||
    permissions.makeSales ||
    Boolean(permissions.runQueue) ||
    Boolean(permissions.manageAppointments);
  const canRunCyberSessions =
    isManagerOrOwner || Boolean(permissions.runSessions) || permissions.makeSales;
  const canManageCyber = isManagerOrOwner || Boolean(permissions.manageCyber);

  // Live Firestore subscriptions gated on auth + loaded subscription + unlocked business + rules permissions
  useEffect(() => {
    if (!user || !business?.id || !subscriptionReady || isLocked) return;
    const bizId = business.id;
    const unsubs: Array<() => void> = [];

    const subscribeCol = <T,>(
      colName: string,
      setter: React.Dispatch<React.SetStateAction<T[]>>,
      maxRows = 100,
      orderField = 'createdAt',
      orderDir: 'asc' | 'desc' = 'desc'
    ) => {
      const q = query(
        collection(db, 'businesses', bizId, colName),
        orderBy(orderField, orderDir),
        limit(maxRows)
      );
      const unsub = onSnapshot(
        q,
        (snap) => setter(snap.docs.map((d) => d.data() as T)),
        (err) => handleFirestoreError(err, OperationType.LIST, `businesses/${bizId}/${colName}`)
      );
      unsubs.push(unsub);
    };

    subscribeCol<Product>('products', setProducts, 300);
    subscribeCol<Sale>('sales', setSales, 150);
    subscribeCol<CashierShift>('cashierShifts', setCashierShifts, 60);
    subscribeCol<BranchSchedule>('staffSchedules', setBranchSchedules, 40, 'updatedAt');

    // Attendants can only read their own attendance records unless granted manageStaff
    if (canManageStaff) {
      subscribeCol<AttendanceRecord>('attendance', setAttendance, 120);
    } else {
      const attQ = query(
        collection(db, 'businesses', bizId, 'attendance'),
        where('uid', '==', user.uid),
        limit(40)
      );
      unsubs.push(
        onSnapshot(
          attQ,
          (snap) => {
            const rows = snap.docs
              .map((d) => d.data() as AttendanceRecord)
              .sort((a, b) => (b.clockIn || '').localeCompare(a.clockIn || ''));
            setAttendance(rows);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, `businesses/${bizId}/attendance`)
        )
      );
    }

    if (isManagerOrOwner || permissions.manageStock || permissions.viewReports) {
      subscribeCol<StockMovement>('stockMovements', setStockMovements, 100);
    }

    if (
      isManagerOrOwner ||
      permissions.manageCustomers ||
      permissions.makeSales ||
      permissions.voidSales
    ) {
      subscribeCol<Customer>('customers', setCustomers, 250);
      subscribeCol<DebtPayment>('debtPayments', setDebtPayments, 80);
    }

    if (isManagerOrOwner || permissions.manageSuppliers || permissions.manageStock) {
      subscribeCol<Supplier>('suppliers', setSuppliers, 150);
      subscribeCol<Purchase>('purchases', setPurchases, 80);
      subscribeCol<SupplierPayment>('supplierPayments', setSupplierPayments, 80);
    }

    if (isManagerOrOwner || permissions.manageExpenses || permissions.viewReports) {
      subscribeCol<Expense>('expenses', setExpenses, 100);
    }

    if (isManagerOrOwner || permissions.manageExpenses) {
      subscribeCol<RecurringExpense>('recurringExpenses', setRecurringExpenses, 60);
    }

    if (canManageStaff) {
      subscribeCol<BusinessMember>('members', setMembers, 80);
      subscribeCol<StaffInvite>('invites', setInvites, 60);
    }

    if (isManagerOrOwner) {
      subscribeCol<AuditLog>('auditLogs', setAuditLogs, 80);
      subscribeCol<StaffHRProfile>('staffHR', setStaffHR, 80);
      subscribeCol<PayrollNote>('payrollNotes', setPayrollNotes, 80);
    }

    if (isCyberEnabled) {
      subscribeCol<CyberService>('services', setServices, 150);
      subscribeCol<CyberStation>('cyberStations', setCyberStations, 100, 'sortOrder');
      subscribeCol<CyberPackage>('cyberPackages', setCyberPackages, 80);
      if (canRunCyberSessions || canManageCyber) {
        subscribeCol<CyberSession>('cyberSessions', setCyberSessions, 120);
        subscribeCol<CyberVoucher>('cyberVouchers', setCyberVouchers, 150);
        subscribeCol<PrintJob>('printJobs', setPrintJobs, 100);
      }
      if (canRunCyberSessions || permissions.manageCustomers) {
        subscribeCol<WalletTransaction>('walletTransactions', setWalletTransactions, 80);
      }
    }

    if (bizType === 'kinyozi') {
      subscribeCol<KinyoziService>('kinyoziServices', setKinyoziServices, 150, 'name', 'asc');
      subscribeCol<KinyoziChair>('kinyoziChairs', setKinyoziChairs, 100, 'sortOrder', 'asc');
      if (canReadKinyoziBarbers) {
        subscribeCol<KinyoziBarber>('kinyoziBarbers', setKinyoziBarbers, 100);
      }
    }

    return () => {
      for (const u of unsubs) u();
    };
  }, [
    user,
    business?.id,
    bizType,
    subscriptionReady,
    isLocked,
    isManagerOrOwner,
    canManageStaff,
    isCyberEnabled,
    canReadKinyoziBarbers,
    canRunCyberSessions,
    canManageCyber,
    permissions.manageStock,
    permissions.viewReports,
    permissions.manageCustomers,
    permissions.manageSuppliers,
    permissions.makeSales,
    permissions.voidSales,
    permissions.manageExpenses,
  ]);

  const pendingSummarySales = useMemo(
    () => sales.filter((s) => s.summaryPending && s.status === 'completed'),
    [sales]
  );

  const pendingSummaryExpenses = useMemo(
    () => expenses.filter((e) => e.summaryPending),
    [expenses]
  );

  useEffect(() => {
    const canRetrySales =
      pendingSummarySales.length > 0 &&
      (isManagerOrOwner || permissions.makeSales || permissions.viewReports);
    const canRetryExpenses =
      pendingSummaryExpenses.length > 0 &&
      (isManagerOrOwner || permissions.manageExpenses || permissions.viewReports);

    if (!user || !business?.id || isLocked || !isOnline || (!canRetrySales && !canRetryExpenses) || fixingTotals) {
      return;
    }
    const batchKey = [
      ...pendingSummarySales.slice(0, 15).map((s) => `s:${s.id}`),
      ...pendingSummaryExpenses.slice(0, 15).map((e) => `e:${e.id}`),
    ].join(',');
    if (lastSummaryRetryKeyRef.current === batchKey) return;
    lastSummaryRetryKeyRef.current = batchKey;

    const pMap = new Map<string, Product>();
    for (const p of products) pMap.set(p.id, p);

    let cancelled = false;
    setFixingTotals(true);
    void (async () => {
      if (canRetrySales) {
        await retryPendingSaleSummaries({
          businessId: business.id,
          sales: pendingSummarySales,
          productsMap: pMap,
          timezone: business.settings.businessTimezone,
        });
      }
      if (canRetryExpenses) {
        await retryPendingExpenseSummaries({
          businessId: business.id,
          expenses: pendingSummaryExpenses,
          timezone: business.settings.businessTimezone,
        });
      }
    })()
      .catch(() => {
        // Keep indicator visible on failure; reports page Rebuild summaries remains available
      })
      .finally(() => {
        if (!cancelled) setFixingTotals(false);
      });

    return () => {
      cancelled = true;
    };
  }, [
    user,
    business?.id,
    business?.settings.businessTimezone,
    isLocked,
    isOnline,
    isManagerOrOwner,
    permissions.makeSales,
    permissions.manageExpenses,
    permissions.viewReports,
    pendingSummarySales,
    pendingSummaryExpenses,
    products,
    fixingTotals,
  ]);

  const hasCatalogItems = useMemo(
    () =>
      products.some((p) => p.branchId === activeBranchId && p.active) ||
      services.some((s) => s.active) ||
      kinyoziServices.some((s) => s.active),
    [products, services, kinyoziServices, activeBranchId]
  );

  // Auto-open first-run onboarding once per session if owner has not completed or dismissed setup
  useEffect(() => {
    if (
      !business ||
      member?.role !== 'owner' ||
      adminViewBusinessId ||
      onboardingDismissedLocal ||
      business.settings.onboardingDismissed
    ) {
      return;
    }
    const allComplete =
      Boolean(business.settings.onboardingProfileConfirmed) &&
      Boolean(business.settings.onboardingReceiptConfigured) &&
      (Boolean(business.settings.onboardingCatalogStarted) || hasCatalogItems);
    if (!allComplete) {
      setOnboardingOpen(true);
    }
  }, [business, member?.role, adminViewBusinessId, onboardingDismissedLocal, hasCatalogItems]);

  const canViewSalesHistory =
    permissions.makeSales || permissions.viewReports || isManagerOrOwner;
  const canManageSettings = member?.role === 'owner' || !!adminViewBusinessId;

  const canViewCustomers =
    isManagerOrOwner || permissions.manageCustomers || permissions.makeSales;
  const canViewSuppliers =
    isManagerOrOwner || permissions.manageSuppliers || permissions.manageStock;
  const canViewExpenses =
    isManagerOrOwner || permissions.manageExpenses || permissions.viewReports;

  const navItems = useMemo(() => {
    const items: Array<{
      id: string;
      label: string;
      icon: React.ComponentType<{ className?: string }>;
      show: boolean;
    }> = [];

    if (bizType === 'cyber') {
      items.push(
        { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, show: true },
        {
          id: 'cyber-stations',
          label: 'Cyber Stations',
          icon: Monitor,
          show: canRunCyberSessions || canManageCyber,
        },
        { id: 'cyber-dashboard', label: 'Cyber Dashboard', icon: Activity, show: true },
        {
          id: 'print-jobs',
          label: 'Print Job Log',
          icon: Printer,
          show: canRunCyberSessions || canManageCyber,
        },
        {
          id: 'cyber-packages',
          label: 'Packages & Vouchers',
          icon: Ticket,
          show: canRunCyberSessions || canManageCyber,
        },
        { id: 'pos', label: 'Quick Bill / Sales', icon: ShoppingBag, show: permissions.makeSales },
        { id: 'services', label: 'Services & Price List', icon: FileText, show: true },
        {
          id: 'shifts',
          label: 'End-of-Day Close',
          icon: Calculator,
          show: permissions.makeSales || isManagerOrOwner,
        },
        { id: 'inventory', label: 'Products', icon: Package, show: permissions.manageStock },
        { id: 'sales', label: 'Sales History', icon: Receipt, show: canViewSalesHistory },
        { id: 'customers', label: 'Customers & Debts', icon: Users, show: canViewCustomers },
        { id: 'suppliers', label: 'Suppliers & POs', icon: Truck, show: canViewSuppliers },
        { id: 'expenses', label: 'Expenses', icon: Wallet, show: canViewExpenses },
        { id: 'reports', label: 'Reports', icon: BarChart3, show: isManagerOrOwner || permissions.viewReports },
        { id: 'settings', label: 'Settings', icon: Settings, show: canManageSettings }
      );
    } else if (bizType === 'supermarket') {
      items.push(
        { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, show: true },
        { id: 'pos', label: 'Sales (POS)', icon: ShoppingBag, show: permissions.makeSales },
        { id: 'inventory', label: 'Products & Stock', icon: Package, show: permissions.manageStock },
        {
          id: 'inv-categories',
          label: 'Categories / Departments',
          icon: FolderKanban,
          show: permissions.manageStock,
        },
        {
          id: 'inv-expiry',
          label: 'Expiry Tracking',
          icon: AlertTriangle,
          show: permissions.manageStock,
        },
        {
          id: 'inv-labels',
          label: 'Barcode Labels',
          icon: Barcode,
          show: permissions.manageStock,
        },
        {
          id: 'shifts',
          label: 'Cashier Shifts',
          icon: Calculator,
          show: permissions.makeSales || isManagerOrOwner,
        },
        { id: 'sales', label: 'Sales History', icon: Receipt, show: canViewSalesHistory },
        { id: 'customers', label: 'Customers & Debts', icon: Users, show: canViewCustomers },
        { id: 'suppliers', label: 'Suppliers & POs', icon: Truck, show: canViewSuppliers },
        { id: 'expenses', label: 'Expenses', icon: Wallet, show: canViewExpenses },
        ...(isCyberEnabled
          ? [
              {
                id: 'cyber-stations',
                label: 'Cyber Stations',
                icon: Monitor,
                show: canRunCyberSessions || canManageCyber,
              },
              { id: 'cyber-dashboard', label: 'Cyber Dashboard', icon: Activity, show: true },
              {
                id: 'print-jobs',
                label: 'Print Job Log',
                icon: Printer,
                show: canRunCyberSessions || canManageCyber,
              },
              {
                id: 'cyber-packages',
                label: 'Packages & Vouchers',
                icon: Ticket,
                show: canRunCyberSessions || canManageCyber,
              },
              { id: 'services', label: 'Cyber Services', icon: FileText, show: true },
            ]
          : []),
        { id: 'reports', label: 'Reports', icon: BarChart3, show: isManagerOrOwner || permissions.viewReports },
        { id: 'settings', label: 'Settings', icon: Settings, show: canManageSettings }
      );
    } else if (bizType === 'kinyozi') {
      items.push(
        { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, show: true },
        { id: 'pos', label: 'Quick Sale (POS)', icon: ShoppingBag, show: permissions.makeSales },
        {
          id: 'kinyozi-chairs',
          label: 'Chairs & Stations',
          icon: Armchair,
          show: isKinyoziChairsEnabled,
        },
        {
          id: 'kinyozi-services',
          label: 'Services & Price List',
          icon: Scissors,
          show: true,
        },
        {
          id: 'kinyozi-barbers',
          label: 'Barbers & Commissions',
          icon: UserCheck,
          show: isManagerOrOwner || Boolean(permissions.manageBarbers),
        },
        { id: 'customers', label: 'Customers & Debts', icon: Users, show: canViewCustomers },
        { id: 'inventory', label: 'Products & Stock', icon: Package, show: permissions.manageStock },
        { id: 'sales', label: 'Sales History', icon: Receipt, show: canViewSalesHistory },
        { id: 'suppliers', label: 'Suppliers & POs', icon: Truck, show: canViewSuppliers },
        { id: 'expenses', label: 'Expenses', icon: Wallet, show: canViewExpenses },
        { id: 'reports', label: 'Reports', icon: BarChart3, show: isManagerOrOwner || permissions.viewReports },
        { id: 'settings', label: 'Settings', icon: Settings, show: canManageSettings }
      );
    } else {
      // SHOP
      items.push(
        { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, show: true },
        { id: 'pos', label: 'Sales (POS)', icon: ShoppingBag, show: permissions.makeSales },
        { id: 'inventory', label: 'Products & Stock', icon: Package, show: permissions.manageStock },
        { id: 'sales', label: 'Sales History', icon: Receipt, show: canViewSalesHistory },
        { id: 'customers', label: 'Customers & Debts', icon: Users, show: canViewCustomers },
        { id: 'suppliers', label: 'Suppliers & POs', icon: Truck, show: canViewSuppliers },
        { id: 'expenses', label: 'Expenses', icon: Wallet, show: canViewExpenses },
        ...(isCyberEnabled
          ? [
              {
                id: 'cyber-stations',
                label: 'Cyber Stations',
                icon: Monitor,
                show: canRunCyberSessions || canManageCyber,
              },
              { id: 'cyber-dashboard', label: 'Cyber Dashboard', icon: Activity, show: true },
              {
                id: 'print-jobs',
                label: 'Print Job Log',
                icon: Printer,
                show: canRunCyberSessions || canManageCyber,
              },
              {
                id: 'cyber-packages',
                label: 'Packages & Vouchers',
                icon: Ticket,
                show: canRunCyberSessions || canManageCyber,
              },
              { id: 'services', label: 'Cyber Services', icon: FileText, show: true },
              {
                id: 'shifts',
                label: 'End-of-Day Close',
                icon: Calculator,
                show: permissions.makeSales || isManagerOrOwner,
              },
            ]
          : []),
        { id: 'reports', label: 'Reports', icon: BarChart3, show: isManagerOrOwner || permissions.viewReports },
        { id: 'settings', label: 'Settings', icon: Settings, show: canManageSettings }
      );
    }

    return items.filter((i) => i.show);
  }, [
    bizType,
    isCyberEnabled,
    isKinyoziChairsEnabled,
    canRunCyberSessions,
    canManageCyber,
    permissions.makeSales,
    permissions.manageStock,
    permissions.manageBarbers,
    permissions.viewReports,
    canViewSalesHistory,
    canViewCustomers,
    canViewSuppliers,
    canViewExpenses,
    canManageSettings,
    isManagerOrOwner,
  ]);

  const accountNavItems = useMemo(() => {
    const items = [
      { id: 'staff', label: 'Staff & Attendance', icon: UserCheck, show: canManageStaff },
      { id: 'billing', label: 'Subscription', icon: CreditCard, show: isManagerOrOwner },
      { id: 'audit', label: 'Audit Log', icon: FileClock, show: isManagerOrOwner },
    ];
    return items.filter((i) => i.show);
  }, [isManagerOrOwner, canManageStaff]);

  const comingSoonItems = useMemo(() => {
    if (bizType !== 'kinyozi') {
      return [] as Array<{
        id: string;
        label: string;
        icon: React.ComponentType<{ className?: string }>;
        show: boolean;
      }>;
    }
    return [
      {
        id: 'kinyozi-queue',
        label: 'Walk-in Queue (Stage K2)',
        icon: Clock,
        show: isManagerOrOwner || Boolean(permissions.runQueue),
      },
      {
        id: 'kinyozi-appointments',
        label: 'Appointments (Stage K3)',
        icon: CalendarClock,
        show: isManagerOrOwner || Boolean(permissions.manageAppointments),
      },
    ].filter((i) => i.show);
  }, [bizType, isManagerOrOwner, permissions.runQueue, permissions.manageAppointments]);

  const handleOpenReport = (report: ReportId, preset?: DatePresetId) => {
    if (!(isManagerOrOwner || permissions.viewReports)) return;
    setReportDeepLink({ report, preset, key: Date.now() });
    setActiveTab('reports');
  };

  const allActiveNav = useMemo(
    () => [...navItems, ...accountNavItems],
    [navItems, accountNavItems]
  );
  const activeNav = allActiveNav.find((i) => i.id === activeTab) || allActiveNav[0];

  // Immediately redirect staff out of a section if the owner revokes their permission live
  useEffect(() => {
    if (!business?.id || (!member && !adminViewBusinessId) || isLocked) return;
    if (activeTab !== 'dashboard' && !allActiveNav.some((n) => n.id === activeTab)) {
      setActiveTab('dashboard');
      showToast('Your access to that section was changed by the business owner.', 'info');
    }
  }, [activeTab, allActiveNav, business?.id, member, adminViewBusinessId, isLocked, showToast]);

  const mobileTabs = useMemo(() => {
    const preferredOrder =
      bizType === 'cyber'
        ? ['cyber-stations', 'pos', 'print-jobs', 'cyber-dashboard']
        : bizType === 'kinyozi'
        ? [
            'dashboard',
            'pos',
            isKinyoziChairsEnabled ? 'kinyozi-chairs' : 'sales',
            'kinyozi-services',
          ]
        : ['dashboard', 'pos', 'inventory', 'sales'];
    const picked = preferredOrder
      .map((id) => allActiveNav.find((n) => n.id === id))
      .filter((n): n is NonNullable<typeof n> => Boolean(n));
    return picked.length >= 2 ? picked.slice(0, 4) : allActiveNav.slice(0, 4);
  }, [bizType, isKinyoziChairsEnabled, allActiveNav]);

  const inventoryInitialTab: InventoryTabId =
    activeTab === 'inv-categories'
      ? 'categories'
      : activeTab === 'inv-expiry'
      ? 'expiry'
      : activeTab === 'inv-labels'
      ? 'labels'
      : 'products';

  const isInventoryRoute =
    activeTab === 'inventory' ||
    activeTab === 'inv-categories' ||
    activeTab === 'inv-expiry' ||
    activeTab === 'inv-labels';

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 no-print">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center gap-3">
          <img
            src={business?.logoUrl || '/assets/aistudio/JEFF_SALES360_9cb87291.png'}
            alt={business?.name || 'JEFF SALES360'}
            className="h-9 w-9 rounded-lg object-contain bg-slate-50 dark:bg-slate-800 p-0.5"
            referrerPolicy="no-referrer"
          />
          <div className="min-w-0">
            <div className="text-sm font-bold truncate">{business?.name || 'JEFF SALES360'}</div>
            <div className="text-[11px] text-slate-500 uppercase font-mono">
              {bizType} · {member?.role || 'staff'}
            </div>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto p-3 space-y-4">
          <div className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-xs font-semibold transition-colors min-h-[42px] ${
                    active
                      ? 'bg-blue-900 text-white'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>

          {accountNavItems.length > 0 && (
            <div className="space-y-1 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="px-3.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Account & Security
              </div>
              {accountNavItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={`w-full flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-xs font-semibold transition-colors min-h-[42px] ${
                      active
                        ? 'bg-blue-900 text-white'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          {comingSoonItems.length > 0 && (
            <div className="space-y-1 pt-2 border-t border-slate-100 dark:border-slate-800">
              <div className="px-3.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Coming Soon
              </div>
              {comingSoonItems.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled
                    aria-disabled="true"
                    className="w-full flex items-center justify-between gap-2 rounded-xl px-3.5 py-2 text-xs font-medium text-slate-400 dark:text-slate-600 cursor-not-allowed opacity-75"
                  >
                    <span className="inline-flex items-center gap-3 min-w-0">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </span>
                    <span className="text-[10px] font-mono shrink-0">Soon</span>
                  </button>
                );
              })}
            </div>
          )}
        </nav>

        <div className="p-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
          {isSuperAdmin && (
            <button
              type="button"
              onClick={onOpenAdmin}
              className="w-full flex items-center gap-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-300 px-3.5 py-2 text-xs font-semibold"
            >
              <Shield className="w-4 h-4" />
              Super Admin Console
            </button>
          )}
          <button
            type="button"
            onClick={() => void logout()}
            className="w-full flex items-center gap-2.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <LogOut className="w-4 h-4" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Mobile Drawer Menu */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="fixed inset-0 bg-black/50" onClick={() => setMobileMenuOpen(false)} />
          <div className="relative w-72 max-w-[85vw] bg-white dark:bg-slate-900 h-full flex flex-col p-4 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <span className="font-bold text-sm truncate">{business?.name}</span>
              <button type="button" onClick={() => setMobileMenuOpen(false)} className="p-2" aria-label="Close menu">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto space-y-3">
              <div className="space-y-1">
                {allActiveNav.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setActiveTab(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`w-full flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-xs font-semibold min-h-[44px] ${
                        activeTab === item.id
                          ? 'bg-blue-900 text-white'
                          : 'text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                      {item.label}
                    </button>
                  );
                })}
              </div>

              {comingSoonItems.length > 0 && (
                <div className="space-y-1 pt-2 border-t border-slate-100 dark:border-slate-800">
                  <div className="px-3 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                    Coming Soon
                  </div>
                  {comingSoonItems.map((item) => {
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        disabled
                        className="w-full flex items-center justify-between gap-2 rounded-xl px-3.5 py-2 text-xs text-slate-400 dark:text-slate-600 cursor-not-allowed"
                      >
                        <span className="inline-flex items-center gap-3">
                          <Icon className="w-4 h-4" />
                          {item.label}
                        </span>
                        <span className="text-[10px] font-mono">Soon</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {isSuperAdmin && (
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenAdmin();
                }}
                className="w-full flex items-center gap-2 rounded-xl bg-amber-100 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200 px-3.5 py-2.5 text-xs font-semibold"
              >
                <Shield className="w-4 h-4" /> Super Admin
              </button>
            )}
            <button
              type="button"
              onClick={() => void logout()}
              className="w-full flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2.5 text-xs font-semibold"
            >
              <LogOut className="w-4 h-4" /> Sign Out
            </button>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-w-0 pb-20 lg:pb-6">
        {adminViewBusinessId && (
          <div className="bg-amber-600 text-white px-4 py-2 text-xs font-semibold flex flex-wrap items-center justify-between gap-2 no-print">
            <span className="inline-flex items-center gap-1.5">
              <Eye className="w-4 h-4 shrink-0" /> Support view (read-only): {business?.name || adminViewBusinessId}
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleOpenInspectErrors()}
                className="rounded-lg bg-white/15 hover:bg-white/25 px-3 py-1"
              >
                Recent Errors
              </button>
              <button
                type="button"
                onClick={() => {
                  setAdminViewBusinessId(null);
                  onOpenAdmin();
                }}
                className="rounded-lg bg-white/20 hover:bg-white/30 px-3 py-1"
              >
                Exit to Admin Console
              </button>
            </div>
          </div>
        )}

        {/* Top Header */}
        <header className="sticky top-0 z-20 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-4 sm:px-6 py-3 flex items-center justify-between gap-3 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-2 rounded-xl border border-slate-200 dark:border-slate-700"
              aria-label="Open menu"
            >
              <Menu className="w-4 h-4" />
            </button>
            <h1 className="text-base font-bold truncate">{activeNav?.label || 'Dashboard'}</h1>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            {/* Branch Switcher */}
            {branches.length > 0 && (
              <div className="flex items-center gap-1.5">
                <Building2 className="w-4 h-4 text-slate-400 hidden sm:block" />
                <select
                  value={activeBranchId}
                  onChange={(e) => void setActiveBranchId(e.target.value)}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-semibold max-w-[140px] sm:max-w-[190px] min-h-[38px]"
                  aria-label="Switch branch"
                >
                  {branches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Online / Offline / Syncing / Sync Problem */}
            <button
              type="button"
              onClick={() => void retrySync()}
              title="Tap to retry sync"
              className={`inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[11px] font-semibold border transition-colors ${
                syncStatus === 'error'
                  ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
                  : syncStatus === 'offline'
                  ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300'
                  : syncStatus === 'syncing'
                  ? 'bg-blue-50 dark:bg-blue-950/40 border-blue-200 dark:border-blue-800 text-blue-900 dark:text-blue-300'
                  : 'bg-green-50 dark:bg-green-950/40 border-green-200 dark:border-green-800 text-green-700 dark:text-green-300'
              }`}
            >
              {syncStatus === 'error' ? (
                <AlertTriangle className="w-3.5 h-3.5" />
              ) : syncStatus === 'syncing' || retrying ? (
                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
              ) : isOnline ? (
                <Wifi className="w-3.5 h-3.5" />
              ) : (
                <WifiOff className="w-3.5 h-3.5" />
              )}
              <span className="hidden sm:inline">
                {syncStatus === 'offline'
                  ? `Offline${pendingOpsCount > 0 ? ` (${pendingOpsCount} pending)` : ''}`
                  : syncStatus === 'error'
                  ? `Sync problem${pendingOpsCount > 0 ? ` (${pendingOpsCount})` : ''}`
                  : syncStatus === 'syncing'
                  ? `Syncing (${pendingOpsCount || 1})`
                  : 'Online'}
              </span>
              {pendingOpsCount > 0 && <span className="sm:hidden font-mono">{pendingOpsCount}</span>}
            </button>

            {(fixingTotals || pendingSummarySales.length > 0 || pendingSummaryExpenses.length > 0) && isOnline && (
              <span
                title="Syncing report totals in background"
                className="inline-flex items-center gap-1 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-300 px-2.5 py-1.5 text-[11px] font-semibold"
              >
                <RefreshCw className={`w-3 h-3 ${fixingTotals ? 'animate-spin' : ''}`} />
                <span className="hidden md:inline">Fixing totals...</span>
              </span>
            )}

            <div className="hidden sm:block">
              <PWAInstallButton compact />
            </div>

            <button
              type="button"
              onClick={toggleDarkMode}
              aria-label="Toggle theme"
              className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 min-h-[38px] min-w-[38px] flex items-center justify-center"
            >
              {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        {/* Offline Sync Problem Banner */}
        {(syncStatus === 'error' || Boolean(lastSyncError)) && (
          <div className="bg-red-50 dark:bg-red-950/60 border-b border-red-200 dark:border-red-900 text-red-900 dark:text-red-200 px-4 sm:px-6 py-2 text-xs flex flex-wrap items-center justify-between gap-2 no-print">
            <span className="inline-flex items-center gap-1.5 font-medium">
              <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" />
              We will keep retrying, your data is safe on this device
              {pendingOpsCount > 0 ? ` (${pendingOpsCount} queued change${pendingOpsCount === 1 ? '' : 's'})` : ''}.
            </span>
            <button
              type="button"
              disabled={retrying}
              onClick={() => void retrySync()}
              className="rounded-lg bg-red-600 hover:bg-red-700 text-white px-3 py-1 font-semibold inline-flex items-center gap-1 disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${retrying ? 'animate-spin' : ''}`} />
              {retrying ? 'Retrying...' : 'Retry Now'}
            </button>
          </div>
        )}

        {/* Offline Subscription Grace Banner */}
        {isOfflineGrace && (
          <div className="bg-amber-100 dark:bg-amber-950/70 border-b border-amber-300 dark:border-amber-900 text-amber-950 dark:text-amber-200 px-4 sm:px-6 py-2 text-xs flex items-center justify-between gap-2 no-print">
            <span className="inline-flex items-center gap-1.5 font-semibold">
              <WifiOff className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0" />
              Working offline, subscription will be re-checked when you are online
            </span>
            <span className="font-mono text-[11px] shrink-0">
              Grace: {graceHoursRemaining}h left
            </span>
          </div>
        )}

        {/* Clock Skew Warning (> 5 mins off server time) */}
        {clockSkewMinutes > 5 && (
          <div className="bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-200 px-4 sm:px-6 py-2 text-xs flex items-center gap-2 no-print">
            <Clock className="w-4 h-4 text-amber-600 shrink-0" />
            <span>
              Your device clock appears off by ~<strong>{clockSkewMinutes} min</strong>. Check device date &amp; time so receipt numbers and timestamps stay accurate.
            </span>
          </div>
        )}

        {/* Low Device Storage Warning */}
        {storageQuota.isLowSpace && (
          <div className="bg-amber-50 dark:bg-amber-950/40 border-b border-amber-200 dark:border-amber-900 text-amber-900 dark:text-amber-200 px-4 sm:px-6 py-2 text-xs flex items-center justify-between gap-2 no-print">
            <span>
              Device offline storage is {storageQuota.percentUsed}% full ({storageQuota.usageMb} MB used). Back up in Settings &gt; Data.
            </span>
            {canManageSettings && (
              <button
                type="button"
                onClick={() => setActiveTab('settings')}
                className="underline font-semibold shrink-0"
              >
                Open Settings
              </button>
            )}
          </div>
        )}

        {/* Subscription & Trial Expiry Banners (7d, 3d, 1d + Trial Countdown) */}
        {isManagerOrOwner && !isReadOnlyInspect && (isTrial || daysLeft <= 7) && activeTab !== 'billing' && (
          <div
            className={`px-4 sm:px-6 py-2 text-xs flex items-center justify-between gap-2 no-print ${
              !isTrial && daysLeft <= 1
                ? 'bg-red-600 text-white'
                : !isTrial && daysLeft <= 3
                ? 'bg-amber-600 text-white'
                : 'bg-blue-900 text-white'
            }`}
          >
            <span className="font-medium">
              {isTrial
                ? `7-Day Free Trial · ${daysLeft} day${daysLeft === 1 ? '' : 's'} left`
                : daysLeft <= 1
                ? 'Urgent: Subscription expires within 1 day — renew to avoid lock'
                : daysLeft <= 3
                ? `Subscription expires in ${daysLeft} days — renew soon`
                : `Subscription expires in ${daysLeft} days`}
            </span>
            <button
              type="button"
              onClick={() => setActiveTab('billing')}
              className="rounded-lg bg-green-600 hover:bg-green-700 text-white px-3 py-1 font-semibold shrink-0"
            >
              Renew now
            </button>
          </div>
        )}

        {/* Active Module Viewport */}
        <main className="p-4 sm:p-6 max-w-7xl w-full mx-auto">
          {activeTab === 'dashboard' && (
            <DashboardPage
              members={members}
              invites={invites}
              attendance={attendance}
              sales={sales}
              products={products}
              services={services}
              cashierShifts={cashierShifts}
              expenses={expenses}
              customers={customers}
              suppliers={suppliers}
              kinyoziServicesCount={kinyoziServices.filter((s) => s.active).length}
              kinyoziChairsCount={
                kinyoziChairs.filter((c) => c.active && c.branchId === activeBranchId).length
              }
              kinyoziBarbersCount={
                kinyoziBarbers.filter((b) => b.active && b.branchId === activeBranchId).length
              }
              onNavigate={setActiveTab}
              onOpenReport={isManagerOrOwner || permissions.viewReports ? handleOpenReport : undefined}
              onResumeOnboarding={() => setOnboardingOpen(true)}
            />
          )}

          {activeTab === 'kinyozi-chairs' && bizType === 'kinyozi' && (
            <KinyoziChairsPage
              chairs={kinyoziChairs}
              barbers={kinyoziBarbers}
              services={kinyoziServices}
              onNavigate={setActiveTab}
            />
          )}

          {activeTab === 'kinyozi-services' && bizType === 'kinyozi' && (
            <KinyoziServicesPage services={kinyoziServices} />
          )}

          {activeTab === 'kinyozi-barbers' &&
            bizType === 'kinyozi' &&
            (isManagerOrOwner || Boolean(permissions.manageBarbers)) && (
              <KinyoziBarbersPage
                barbers={kinyoziBarbers}
                chairs={kinyoziChairs}
                services={kinyoziServices}
                members={members}
              />
            )}

          {activeTab === 'pos' && permissions.makeSales && (
            <POSPage
              products={products}
              services={services}
              cashierShifts={cashierShifts}
              customers={customers}
              sales={sales}
              onNavigate={setActiveTab}
            />
          )}

          {isInventoryRoute && permissions.manageStock && (
            <InventoryPage
              products={products}
              movements={stockMovements}
              suppliers={suppliers}
              initialTab={inventoryInitialTab}
              openCsvOnMount={openCsvOnInventory}
              onCsvMounted={() => setOpenCsvOnInventory(false)}
            />
          )}

          {activeTab === 'cyber-stations' &&
            isCyberEnabled &&
            (canRunCyberSessions || canManageCyber) && (
              <CyberStationsPage
                stations={cyberStations}
                sessions={cyberSessions}
                services={services}
                products={products}
                customers={customers}
                packages={cyberPackages}
                vouchers={cyberVouchers}
                onNavigate={setActiveTab}
              />
            )}

          {activeTab === 'cyber-dashboard' && isCyberEnabled && (
            <CyberDashboardPage
              stations={cyberStations}
              sessions={cyberSessions}
              packages={cyberPackages}
              vouchers={cyberVouchers}
              printJobs={printJobs}
              sales={sales}
              attendance={attendance}
              members={members}
              onNavigate={setActiveTab}
              onOpenReport={isManagerOrOwner || permissions.viewReports ? handleOpenReport : undefined}
            />
          )}

          {activeTab === 'print-jobs' &&
            isCyberEnabled &&
            (canRunCyberSessions || canManageCyber) && (
              <PrintJobsPage
                services={services}
                stations={cyberStations}
                sessions={cyberSessions}
                customers={customers}
                printJobs={printJobs}
              />
            )}

          {activeTab === 'cyber-packages' &&
            isCyberEnabled &&
            (canRunCyberSessions || canManageCyber) && (
              <CyberPackagesVouchersPage
                packages={cyberPackages}
                vouchers={cyberVouchers}
                customers={customers}
                walletTransactions={walletTransactions}
              />
            )}

          {activeTab === 'services' && isCyberEnabled && (
            <CyberServicesPage
              services={services}
              onQuickBill={permissions.makeSales ? () => setActiveTab('pos') : undefined}
            />
          )}

          {activeTab === 'shifts' &&
            (bizType === 'supermarket' || isCyberEnabled) &&
            (permissions.makeSales || isManagerOrOwner) && (
              <CashierShiftsPage shifts={cashierShifts} sales={sales} />
            )}

          {activeTab === 'sales' && canViewSalesHistory && (
            <SalesHistoryPage
              sales={sales}
              products={products}
              customers={customers}
              onGoToPOS={permissions.makeSales ? () => setActiveTab('pos') : undefined}
            />
          )}

          {activeTab === 'customers' && canViewCustomers && (
            <CustomersPage
              customers={customers}
              debtPayments={debtPayments}
              sales={sales}
            />
          )}

          {activeTab === 'suppliers' && canViewSuppliers && (
            <SuppliersPage
              suppliers={suppliers}
              purchases={purchases}
              supplierPayments={supplierPayments}
              products={products}
            />
          )}

          {activeTab === 'expenses' && canViewExpenses && (
            <ExpensesPage
              expenses={expenses}
              recurringExpenses={recurringExpenses}
            />
          )}

          {activeTab === 'staff' && canManageStaff && (
            <StaffPage
              members={members}
              invites={invites}
              attendance={attendance}
              sales={sales}
              staffHR={staffHR}
              branchSchedules={branchSchedules}
              payrollNotes={payrollNotes}
            />
          )}

          {activeTab === 'billing' && isManagerOrOwner && <SubscriptionPayScreen />}

          {activeTab === 'reports' && (isManagerOrOwner || permissions.viewReports) && (
            <Suspense
              fallback={
                <div className="py-16 flex flex-col items-center justify-center gap-2 text-xs text-slate-500">
                  <Loader2 className="w-6 h-6 animate-spin text-blue-900 dark:text-blue-400" />
                  <span>Loading Reports module...</span>
                </div>
              }
            >
              <LazyReportsPage
                products={products}
                services={services}
                customers={customers}
                suppliers={suppliers}
                purchases={purchases}
                debtPayments={debtPayments}
                supplierPayments={supplierPayments}
                expenses={expenses}
                cashierShifts={cashierShifts}
                cyberStations={cyberStations}
                cyberSessions={cyberSessions}
                cyberPackages={cyberPackages}
                cyberVouchers={cyberVouchers}
                walletTransactions={walletTransactions}
                printJobs={printJobs}
                attendance={attendance}
                members={members}
                staffHR={staffHR}
                payrollNotes={payrollNotes}
                stockMovements={stockMovements}
                sales={sales}
                initialReport={reportDeepLink?.report}
                initialPreset={reportDeepLink?.preset}
                deepLinkKey={reportDeepLink?.key}
              />
            </Suspense>
          )}

          {activeTab === 'settings' && canManageSettings && (
            <SettingsPage
              onOpenOnboarding={() => setOnboardingOpen(true)}
              products={products}
              sales={sales}
              customers={customers}
              suppliers={suppliers}
              expenses={expenses}
              members={members}
              attendance={attendance}
            />
          )}

          {activeTab === 'audit' && isManagerOrOwner && (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800">
                <h2 className="text-sm font-bold">Business Security & Activity Audit Log</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Tracks product price edits, voided sales, CSV imports, staff invites, and settings changes.
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                    <tr>
                      <th className="py-3 px-4">Time</th>
                      <th className="py-3 px-4">Actor</th>
                      <th className="py-3 px-4">Action</th>
                      <th className="py-3 px-4">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {auditLogs.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-10 text-center text-slate-500">
                          No audit entries recorded yet.
                        </td>
                      </tr>
                    ) : (
                      auditLogs.map((log) => (
                        <tr key={log.id}>
                          <td className="py-2.5 px-4 font-mono whitespace-nowrap">
                            {log.createdAt?.toDate?.().toLocaleString('en-KE') || 'Pending sync'}
                          </td>
                          <td className="py-2.5 px-4 font-semibold">{log.actorName}</td>
                          <td className="py-2.5 px-4 font-mono text-blue-900 dark:text-blue-400">
                            {log.action}
                          </td>
                          <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300">{log.details}</td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      {mobileTabs.length > 1 && (
        <nav
          className={`lg:hidden fixed bottom-0 left-0 right-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-t border-slate-200 dark:border-slate-800 grid h-16 no-print ${
            mobileTabs.length === 2
              ? 'grid-cols-2'
              : mobileTabs.length === 3
              ? 'grid-cols-3'
              : 'grid-cols-4'
          }`}
        >
          {mobileTabs.map((tabItem) => {
            const Icon = tabItem.icon;
            const active = activeTab === tabItem.id;
            return (
              <button
                key={tabItem.id}
                type="button"
                onClick={() => setActiveTab(tabItem.id)}
                className={`flex flex-col items-center justify-center gap-1 text-[10px] font-semibold ${
                  active ? 'text-blue-900 dark:text-blue-400' : 'text-slate-500'
                }`}
              >
                <Icon className="w-5 h-5" />
                <span className="truncate max-w-[76px]">{tabItem.label}</span>
              </button>
            );
          })}
        </nav>
      )}

      {/* First-Run Onboarding Wizard */}
      <OnboardingModal
        open={onboardingOpen}
        onClose={() => {
          setOnboardingDismissedLocal(true);
          setOnboardingOpen(false);
        }}
        hasCatalogItems={hasCatalogItems}
        onOpenInventoryImport={() => {
          setOnboardingDismissedLocal(true);
          setOnboardingOpen(false);
          setOpenCsvOnInventory(true);
          setActiveTab('inventory');
        }}
      />

      {/* Support View Recent Errors Modal (Read-only Inspect) */}
      {inspectErrorsOpen && isReadOnlyInspect && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-2xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold">Recent Errors · {business?.name}</h3>
                <p className="text-xs text-slate-500">Sanitized client error logs recorded for this workspace.</p>
              </div>
              <button
                type="button"
                onClick={() => setInspectErrorsOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="overflow-y-auto flex-1 divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {loadingInspectErrors ? (
                <div className="py-10 flex items-center justify-center gap-2 text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin" /> Loading errors...
                </div>
              ) : inspectErrors.length === 0 ? (
                <div className="py-10 text-center text-slate-500">
                  No recent errors recorded for this business.
                </div>
              ) : (
                inspectErrors.map((err) => (
                  <div key={err.id} className="py-3 space-y-1">
                    <div className="flex items-center justify-between gap-2 font-mono">
                      <span className="font-bold text-red-600">
                        {err.errorCode || 'error'} {err.shortRefCode ? `· #${err.shortRefCode}` : ''}
                      </span>
                      <span className="text-[11px] text-slate-500">
                        {err.createdAt?.toDate?.().toLocaleString('en-KE') || '-'}
                      </span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-500">
                      {err.route} · {err.path || '-'} · Role: {err.role || '-'}
                    </div>
                    <div className="text-red-700 dark:text-red-300">{err.message}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
