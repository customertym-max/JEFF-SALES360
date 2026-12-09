import { Timestamp } from 'firebase/firestore';

export type BusinessType = 'shop' | 'cyber' | 'supermarket' | 'kinyozi';
export type UserRole = 'super_admin' | 'owner' | 'manager' | 'attendant';
export type SubscriptionStatus = 'trial' | 'active' | 'expired' | 'locked';
export type PaymentSubmissionStatus = 'pending' | 'approved' | 'rejected';
export type PaymentMethod = 'cash' | 'mpesa' | 'card' | 'credit' | 'split' | 'wallet';
export type PaperSize = '58mm' | '80mm' | 'A4';

export interface StaffPermissions {
  makeSales: boolean;
  editPrices: boolean;
  giveDiscounts: boolean;
  voidSales: boolean;
  manageStock: boolean;
  viewReports: boolean;
  manageExpenses: boolean;
  manageCustomersSuppliers: boolean;
  manageCustomers?: boolean;
  manageSuppliers?: boolean;
  manageStaff?: boolean;
  manageCyber?: boolean;
  runSessions?: boolean;
  manageServices?: boolean;
  runQueue?: boolean;
  manageAppointments?: boolean;
  manageBarbers?: boolean;
  viewOwnEarnings?: boolean;
  makeSalesForOthers?: boolean;
}

export const DEFAULT_OWNER_PERMISSIONS: StaffPermissions = {
  makeSales: true,
  editPrices: true,
  giveDiscounts: true,
  voidSales: true,
  manageStock: true,
  viewReports: true,
  manageExpenses: true,
  manageCustomersSuppliers: true,
  manageCustomers: true,
  manageSuppliers: true,
  manageStaff: true,
  manageCyber: true,
  runSessions: true,
  manageServices: true,
  runQueue: true,
  manageAppointments: true,
  manageBarbers: true,
  viewOwnEarnings: true,
  makeSalesForOthers: true,
};

export const DEFAULT_MANAGER_PERMISSIONS: StaffPermissions = {
  makeSales: true,
  editPrices: true,
  giveDiscounts: true,
  voidSales: true,
  manageStock: true,
  viewReports: true,
  manageExpenses: true,
  manageCustomersSuppliers: true,
  manageCustomers: true,
  manageSuppliers: true,
  manageStaff: true,
  manageCyber: true,
  runSessions: true,
  manageServices: true,
  runQueue: true,
  manageAppointments: true,
  manageBarbers: true,
  viewOwnEarnings: true,
  makeSalesForOthers: true,
};

export const DEFAULT_ATTENDANT_PERMISSIONS: StaffPermissions = {
  makeSales: true,
  editPrices: false,
  giveDiscounts: false,
  voidSales: false,
  manageStock: false,
  viewReports: false,
  manageExpenses: false,
  manageCustomersSuppliers: false,
  manageCustomers: false,
  manageSuppliers: false,
  manageStaff: false,
  manageCyber: false,
  runSessions: true,
  manageServices: false,
  runQueue: true,
  manageAppointments: false,
  manageBarbers: false,
  viewOwnEarnings: true,
  makeSalesForOthers: false,
};

export interface BusinessSettings {
  vatRate: number;
  vatEnabled: boolean;
  currency: 'KES';
  receiptFooter: string;
  paperSize: PaperSize;
  cyberEnabled: boolean;
  cyberRatePerHour: number;
  cyberMinCharge: number;
  cyberRoundingMinutes: number;
  cyberPerMinuteRate?: number;
  cyberGraceMinutes?: number;
  cyberDailyPassRate?: number;
  cyberBillPausedTime?: boolean;
  cyberLongSessionHours?: number;
  cyberLowTimeAlertMinutes?: number;
  cyberOfflineAlertHours?: number;
  cyberWalletEnabled?: boolean;
  cyberReceiptFooter?: string;
  cyberVoucherPrefix?: string;
  paymentMethods: string[];
  units: string[];
  allowNegativeStock?: boolean;
  onboardingDismissed?: boolean;
  onboardingProfileConfirmed?: boolean;
  onboardingReceiptConfigured?: boolean;
  onboardingCatalogStarted?: boolean;
  categories?: string[];
  loyaltyEnabled?: boolean;
  loyaltyKesPerPoint?: number;
  loyaltyPointValueKes?: number;
  defaultCreditLimit?: number;
  creditDueDays?: number;
  expenseCategories?: string[];
  archivedExpenseCategories?: string[];
  businessTimezone?: string;
  lastExportedAt?: string;
  kinyoziChairsEnabled?: boolean;
  kinyoziDefaultPayModel?: KinyoziPayModel;
  kinyoziDefaultCommissionRate?: number;
  kinyoziOpeningTime?: string;
  kinyoziClosingTime?: string;
  kinyoziWorkingDays?: string[];
}

export interface Business {
  id: string;
  name: string;
  type: BusinessType;
  location: string;
  phone: string;
  email: string;
  kraPin: string;
  logoUrl: string;
  ownerUid: string;
  settings: BusinessSettings;
  lastLoginAt?: string;
  lastSaleAt?: string;
  closureRequested?: boolean;
  closedAt?: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface SubscriptionDoc {
  businessId: string;
  status: SubscriptionStatus;
  trialEndsAt: Timestamp;
  currentPeriodStart: Timestamp;
  currentPeriodEnd: Timestamp;
  manualLocked: boolean;
  lockedByAdmin?: boolean;
  lockReason?: string;
  lockedByUid?: string;
  lockedByName?: string;
  lockedAt?: string;
  statusBeforeLock?: SubscriptionStatus;
  createdAt?: Timestamp | null;
  updatedAt: Timestamp | null;
  updatedBy: string;
}

export interface BusinessActivity {
  businessId: string;
  lastLoginAt?: Timestamp | null;
  lastSaleAt?: Timestamp | null;
  lastExpenseAt?: Timestamp | null;
  lastActiveAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface SupportAccessLog {
  id: string;
  businessId: string;
  adminUid: string;
  adminEmail: string;
  adminName: string;
  action: 'INSPECT_SECTION' | 'REVEAL_CUSTOMER_PII' | 'VIEW_STYLE_PHOTO';
  section: string;
  targetId?: string;
  reason?: string;
  createdAt: Timestamp | null;
}

export interface UserProfile {
  uid: string;
  email: string;
  name: string;
  phone: string;
  businessId: string;
  activeBranchId: string;
  lastLoginAt: Timestamp | null;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface BusinessMember {
  uid: string;
  businessId: string;
  name: string;
  email: string;
  phone: string;
  role: 'owner' | 'manager' | 'attendant';
  active: boolean;
  branchId: string;
  permissions: StaffPermissions;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface StaffInvite {
  id: string;
  businessId: string;
  businessName: string;
  email: string;
  name: string;
  phone: string;
  role: 'manager' | 'attendant';
  branchId: string;
  permissions: StaffPermissions;
  status: 'pending' | 'accepted';
  acceptedByUid: string;
  acceptedAt: string;
  createdBy: string;
  createdAt: Timestamp | null;
}

export interface Branch {
  id: string;
  businessId: string;
  name: string;
  location: string;
  phone: string;
  isMain: boolean;
  active: boolean;
  receiptSeq?: number;
  branchCode?: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface Product {
  id: string;
  businessId: string;
  branchId: string;
  name: string;
  sku: string;
  barcode: string;
  category: string;
  buyingPrice: number;
  sellingPrice: number;
  stockQty: number;
  reorderLevel: number;
  unit: string;
  supplierId: string;
  imageUrl: string;
  expiryDate: string;
  active: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface StockMovement {
  id: string;
  businessId: string;
  branchId: string;
  productId: string;
  productName: string;
  type: 'in' | 'out' | 'adjustment' | 'sale' | 'void' | 'stocktake';
  qtyChange: number;
  previousQty: number;
  newQty: number;
  reason: string;
  referenceId: string;
  userId: string;
  userName: string;
  createdAt: Timestamp | null;
}

export interface SaleLineItem {
  productId: string;
  name: string;
  qty: number;
  unitPrice: number;
  buyingPrice: number;
  discount: number;
  total: number;
  unit?: string;
  isCyber?: boolean;
}

export interface SaleItemDoc {
  id: string;
  businessId: string;
  branchId: string;
  saleId: string;
  receiptNumber: string;
  productId: string;
  name: string;
  qty: number;
  unitPrice: number;
  buyingPrice: number;
  discount: number;
  total: number;
  unit: string;
  isCyber: boolean;
  cashierUid: string;
  createdAt: Timestamp | null;
}

export interface CashierShift {
  id: string;
  businessId: string;
  branchId: string;
  cashierUid: string;
  cashierName: string;
  openingFloat: number;
  closingCashCount: number;
  expectedCash: number;
  cashSalesTotal: number;
  mpesaSalesTotal: number;
  cardSalesTotal: number;
  salesCount: number;
  variance: number;
  status: 'open' | 'closed';
  notes: string;
  openedAt: string;
  closedAt: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface PaymentSplit {
  cash: number;
  mpesa: number;
  card: number;
  credit: number;
}

export interface Sale {
  id: string;
  businessId: string;
  branchId: string;
  receiptNumber: string;
  items: SaleLineItem[];
  subtotal: number;
  discountTotal: number;
  vatAmount: number;
  totalAmount: number;
  profitTotal: number;
  paymentMethod: PaymentMethod;
  paymentSplit: PaymentSplit;
  mpesaRef: string;
  amountPaid: number;
  changeGiven: number;
  customerId: string;
  customerName: string;
  cashierUid: string;
  cashierName: string;
  status: 'completed' | 'held' | 'voided' | 'refunded';
  voidReason: string;
  voidedBy: string;
  clientTimestamp: string;
  loyaltyPointsEarned?: number;
  loyaltyPointsRedeemed?: number;
  loyaltyDiscount?: number;
  creditDueDate?: string;
  creditOverrideReason?: string;
  walletPaid?: number;
  promotionName?: string;
  summaryPending?: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface Customer {
  id: string;
  businessId: string;
  branchId: string;
  name: string;
  phone: string;
  email: string;
  address?: string;
  notes: string;
  creditLimit?: number;
  loyaltyPoints?: number;
  prepaidWalletBalance?: number;
  totalSpent: number;
  creditBalance: number;
  creditDueDate?: string;
  lastCreditSaleAt?: string;
  active?: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface DebtPayment {
  id: string;
  businessId: string;
  branchId: string;
  customerId: string;
  customerName: string;
  amount: number;
  method: 'cash' | 'mpesa' | 'card';
  mpesaRef: string;
  notes: string;
  recordedBy: string;
  recordedByName?: string;
  receiptNumber?: string;
  createdAt: Timestamp | null;
}

export interface Supplier {
  id: string;
  businessId: string;
  name: string;
  contactPerson?: string;
  phone: string;
  email: string;
  location: string;
  productsSupplied?: string;
  paymentTerms?: string;
  notes: string;
  balanceOwed: number;
  active?: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface PurchaseItem {
  productId: string;
  productName: string;
  qty: number;
  receivedQty?: number;
  unitCost: number;
  total: number;
}

export type PurchaseStatus =
  | 'draft'
  | 'sent'
  | 'partially_received'
  | 'received'
  | 'cancelled'
  | 'ordered'
  | 'partial'
  | 'paid';

export interface Purchase {
  id: string;
  businessId: string;
  branchId: string;
  supplierId: string;
  supplierName: string;
  poNumber: string;
  items: PurchaseItem[];
  totalAmount: number;
  amountPaid: number;
  status: PurchaseStatus;
  notes: string;
  expectedDate?: string;
  receivedDate: string;
  updateBuyingPrices?: boolean;
  receivedBy?: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface SupplierPayment {
  id: string;
  businessId: string;
  supplierId: string;
  supplierName: string;
  amount: number;
  method: 'cash' | 'mpesa' | 'bank';
  reference: string;
  notes: string;
  voucherNumber: string;
  recordedBy: string;
  recordedByName: string;
  createdAt: Timestamp | null;
}

export interface Expense {
  id: string;
  businessId: string;
  branchId: string;
  category: string;
  amount: number;
  date: string;
  paymentMethod?: 'cash' | 'mpesa' | 'bank' | 'card';
  payee?: string;
  supplierId?: string;
  recurringId?: string;
  notes: string;
  receiptUrl: string;
  recordedBy: string;
  recordedByName: string;
  summaryPending?: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface RecurringExpense {
  id: string;
  businessId: string;
  branchId: string;
  category: string;
  amount: number;
  paymentMethod: 'cash' | 'mpesa' | 'bank' | 'card';
  payee: string;
  notes: string;
  frequency: 'weekly' | 'monthly';
  nextDueDate: string;
  active: boolean;
  lastPostedDate: string;
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface AttendanceRecord {
  id: string;
  businessId: string;
  branchId: string;
  uid: string;
  staffName: string;
  date: string;
  clockIn: string;
  clockOut: string;
  notes: string;
  editedBy?: string;
  editedByName?: string;
  editReason?: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface StaffHRProfile {
  uid: string;
  businessId: string;
  branchId: string;
  idNumber: string;
  payType: 'monthly' | 'daily';
  payRate: number;
  startDate: string;
  notes: string;
  updatedBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface ScheduleRow {
  uid: string;
  staffName: string;
  mon: string;
  tue: string;
  wed: string;
  thu: string;
  fri: string;
  sat: string;
  sun: string;
}

export interface BranchSchedule {
  id: string;
  businessId: string;
  branchId: string;
  shifts: ScheduleRow[];
  updatedBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface PayrollNote {
  id: string;
  businessId: string;
  uid: string;
  staffName: string;
  month: string;
  type: 'advance' | 'deduction' | 'bonus' | 'salary_paid';
  amount: number;
  notes: string;
  expenseId?: string;
  recordedBy: string;
  recordedByName: string;
  createdAt: Timestamp | null;
}

export const DEFAULT_EXPENSE_CATEGORIES = [
  'Rent',
  'Electricity',
  'Water',
  'Internet/Data',
  'Salaries',
  'Transport',
  'Stock purchases',
  'Maintenance',
  'License/KRA',
  'Airtime',
  'Security',
  'Marketing',
  'Other',
];

export type CyberStationType = 'PC' | 'Gaming PC' | 'Printer' | 'Wi-Fi voucher point' | 'Other';
export type CyberStationStatus = 'free' | 'in_use' | 'paused' | 'reserved' | 'offline';
export type CyberBillingMode = 'per_hour' | 'per_minute' | 'prepaid_package' | 'daily_pass';
export type CyberSessionStatus = 'active' | 'paused' | 'completed' | 'pending_payment' | 'paid' | 'voided';

export interface CyberStation {
  id: string;
  businessId: string;
  branchId: string;
  name: string;
  type?: CyberStationType;
  status: CyberStationStatus;
  ratePerHour: number;
  minCharge: number;
  sortOrder?: number;
  notes?: string;
  offlineSince?: string;
  active?: boolean;
  currentSessionId: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface CyberSessionServiceItem {
  serviceId: string;
  name: string;
  qty: number;
  unitPrice: number;
  total: number;
}

export interface CyberSession {
  id: string;
  businessId: string;
  branchId: string;
  stationId: string;
  stationName: string;
  customerId: string;
  customerName: string;
  mode: 'postpaid' | 'prepaid';
  billingMode?: CyberBillingMode;
  packageId?: string;
  packageName: string;
  voucherId?: string;
  voucherCode?: string;
  prepaidMinutes: number;
  prepaidAmount: number;
  startedAt: string;
  endedAt: string;
  pausedAt?: string;
  totalPausedMs?: number;
  lastResumedAt?: string;
  durationMinutes: number;
  ratePerHour: number;
  perMinuteRate?: number;
  minCharge: number;
  timeCost: number;
  services: CyberSessionServiceItem[];
  servicesTotal: number;
  items?: SaleLineItem[];
  itemsTotal?: number;
  discount?: number;
  totalCost: number;
  walletPaid?: number;
  paymentMethod?: string;
  waiveReason?: string;
  adjustedBy?: string;
  adjustedReason?: string;
  voidReason?: string;
  voidedBy?: string;
  notes?: string;
  status: CyberSessionStatus;
  saleId: string;
  attendantUid: string;
  attendantName: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface CyberService {
  id: string;
  businessId: string;
  name: string;
  category: string;
  price: number;
  unit: string;
  active: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface CyberPackage {
  id: string;
  businessId: string;
  name: string;
  minutes: number;
  price: number;
  validityDays: number;
  stationTypesAllowed: string[];
  isDailyPass: boolean;
  active: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface CyberVoucher {
  id: string;
  businessId: string;
  branchId: string;
  code: string;
  packageId: string;
  packageName: string;
  minutes: number;
  price: number;
  validityDays: number;
  stationTypesAllowed: string[];
  status: 'available' | 'sold' | 'used' | 'expired';
  customerId: string;
  customerName: string;
  sessionId: string;
  saleId: string;
  soldAt: string;
  usedAt: string;
  expiresAt: string;
  createdBy: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface WalletTransaction {
  id: string;
  businessId: string;
  branchId: string;
  customerId: string;
  customerName: string;
  type: 'topup' | 'spend' | 'refund';
  amount: number;
  balanceAfter: number;
  method: 'cash' | 'mpesa' | 'card' | 'wallet';
  reference: string;
  sessionId: string;
  saleId: string;
  notes: string;
  recordedBy: string;
  recordedByName: string;
  createdAt: Timestamp | null;
}

export interface PrintJob {
  id: string;
  businessId: string;
  branchId: string;
  date: string;
  stationId: string;
  stationName: string;
  customerId: string;
  customerName: string;
  serviceId: string;
  jobType: string;
  pages: number;
  ratePerPage: number;
  totalAmount: number;
  paymentMethod: 'cash' | 'mpesa' | 'card' | 'session' | 'pending';
  mpesaRef: string;
  sessionId: string;
  saleId: string;
  notes: string;
  attendantUid: string;
  attendantName: string;
  editedBy?: string;
  editedByName?: string;
  editReason?: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export type KinyoziPayModel =
  | 'commission'
  | 'chair_rent'
  | 'salary_plus_commission'
  | 'fixed_per_service';

export type KinyoziChairStatus = 'free' | 'busy' | 'reserved' | 'out_of_service';
export type KinyoziChairType =
  | 'Barber Chair'
  | 'Wash Basin'
  | 'Styling Station'
  | 'VIP Booth'
  | 'Other';

export interface KinyoziServiceAddon {
  id: string;
  name: string;
  price: number;
  durationMinutes: number;
}

export interface KinyoziService {
  id: string;
  businessId: string;
  name: string;
  category: string;
  price: number;
  durationMinutes: number;
  defaultCommissionRate: number | null;
  priceVaries: boolean;
  addons: KinyoziServiceAddon[];
  active: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface KinyoziChair {
  id: string;
  businessId: string;
  branchId: string;
  name: string;
  chairType: KinyoziChairType;
  status: KinyoziChairStatus;
  assignedBarberId: string;
  assignedBarberName: string;
  currentCustomerName: string;
  currentServiceName: string;
  serviceStartedAt: string;
  notes: string;
  sortOrder: number;
  active: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface KinyoziWorkingHours {
  start: string;
  end: string;
  breakStart: string;
  breakEnd: string;
  daysOff: string[];
}

export interface KinyoziBarber {
  id: string;
  businessId: string;
  branchId: string;
  staffUid: string;
  name: string;
  phone: string;
  chairId: string;
  chairName: string;
  workingHours: KinyoziWorkingHours;
  skills: string[];
  photoUrl: string;
  active: boolean;
  payModel: KinyoziPayModel;
  commissionRate: number;
  serviceCommissionOverrides: Record<string, number>;
  chairRentAmount: number;
  chairRentFrequency: 'daily' | 'weekly' | 'monthly';
  baseSalary: number;
  fixedPerServiceAmount: number;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface AuditLog {
  id: string;
  businessId: string;
  actorUid: string;
  actorName: string;
  action: string;
  targetType: string;
  targetId: string;
  details: string;
  createdAt: Timestamp | null;
}

export type DatePresetId =
  | 'today'
  | 'yesterday'
  | 'this_week'
  | 'this_month'
  | 'last_month'
  | 'custom';

export type ReportId =
  | 'sales_summary'
  | 'profit_loss'
  | 'sales_breakdown'
  | 'top_slow_products'
  | 'stock_valuation'
  | 'expiring_stock'
  | 'expenses'
  | 'customer_debts'
  | 'suppliers'
  | 'staff_reports'
  | 'tax_vat'
  | 'audit_log'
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
  | 'daily_close';

export interface DailyStat {
  id: string;
  businessId: string;
  branchId: string;
  date: string;
  salesTotal?: number;
  transactionCount?: number;
  costOfGoods?: number;
  grossProfit?: number;
  discountsTotal?: number;
  vatTotal?: number;
  voidsCount?: number;
  voidsTotal?: number;
  cashTotal?: number;
  mpesaTotal?: number;
  cardTotal?: number;
  creditTotal?: number;
  walletTotal?: number;
  expensesTotal?: number;
  cyberTimeRevenue?: number;
  servicesRevenue?: number;
  itemsRevenue?: number;
  pagesPrinted?: number;
  cyberSessionsCount?: number;
  debtPaymentsTotal?: number;
  supplierPaymentsTotal?: number;
  stockMovementsCount?: number;
  updatedAt: Timestamp | null;
}

export interface DailyProductStat {
  id: string;
  businessId: string;
  branchId: string;
  date: string;
  productId: string;
  productName: string;
  category: string;
  isCyber: boolean;
  qtySold?: number;
  revenue?: number;
  costOfGoods?: number;
  discountTotal?: number;
  updatedAt: Timestamp | null;
}

export interface DailyStaffStat {
  id: string;
  businessId: string;
  branchId: string;
  date: string;
  uid: string;
  staffName: string;
  salesCount?: number;
  salesTotal?: number;
  voidsCount?: number;
  voidsTotal?: number;
  discountsTotal?: number;
  pagesPrinted?: number;
  cyberSessionsCount?: number;
  updatedAt: Timestamp | null;
}

export interface DailyClosingTopItem {
  name: string;
  qty: number;
  revenue: number;
}

export interface DailyClosingReport {
  id: string;
  businessId: string;
  branchId: string;
  branchName: string;
  date: string;
  salesTotal: number;
  transactionCount: number;
  cashSales: number;
  mpesaSales: number;
  cardSales: number;
  creditSales: number;
  walletSales: number;
  expensesTotal: number;
  cashExpenses: number;
  debtPaymentsCash: number;
  expectedCash: number;
  countedCash: number;
  variance: number;
  topItems: DailyClosingTopItem[];
  lowStockCount: number;
  notes: string;
  closedByUid: string;
  closedByName: string;
  closedAt: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface SubscriptionPayment {
  id: string;
  businessId: string;
  businessName: string;
  ownerEmail: string;
  ownerPhone: string;
  amount: number;
  mpesaTransactionCode: string;
  phoneUsed: string;
  submittedAt: Timestamp | null;
  submittedBy: string;
  status: PaymentSubmissionStatus;
  approvedBy: string;
  approvedAt: string;
  notes: string;
}

export interface AdminUser {
  uid: string;
  email: string;
  name: string;
  createdAt: Timestamp | null;
}

export interface PlatformConfig {
  id: 'config';
  offlineGraceHours: number;
  supportPhone?: string;
  updatedAt: Timestamp | null;
  updatedBy: string;
}

export interface AdminAuditLog {
  id: string;
  actorUid: string;
  actorName: string;
  action: string;
  targetBusinessId: string;
  targetBusinessName: string;
  details: string;
  createdAt: Timestamp | null;
}

export interface ErrorLogEntry {
  id: string;
  uid: string;
  role?: string;
  businessId: string;
  businessName?: string;
  errorCode?: string;
  operationType?: string;
  path?: string;
  shortRefCode?: string;
  route: string;
  message: string;
  appVersion: string;
  platform: string;
  createdAt: Timestamp | null;
}

export interface ClosureRequest {
  id: string;
  businessId: string;
  businessName: string;
  requestedByUid: string;
  requestedByName: string;
  reason: string;
  lastExportedAt: string;
  status: 'pending' | 'confirmed' | 'cancelled';
  confirmedByUid: string;
  confirmedAt: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface ExportHistoryEntry {
  id: string;
  type: string;
  label: string;
  rowCount: number;
  exportedAt: string;
  actorName: string;
}

export type SyncStatusType = 'online' | 'offline' | 'syncing' | 'error';

const envAdminEmail = (import.meta as unknown as { env?: Record<string, string | undefined> })?.env?.VITE_ADMIN_EMAIL;
export const SUPER_ADMIN_BOOT_EMAIL = (envAdminEmail || 'customertym@gmail.com').trim().toLowerCase();
export const MPESA_PAY_NUMBER = '0769060973';
export const MONTHLY_PRICE_KES = 1000;
export const APP_VERSION = '5.0.0';

export function formatKES(amount: number): string {
  const safe = Number.isFinite(amount) ? amount : 0;
  return `KES ${safe.toLocaleString('en-KE', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}`;
}

export function generateId(prefix = 'id'): string {
  const rand = typeof crypto !== 'undefined' && crypto.randomUUID
    ? crypto.randomUUID().replace(/-/g, '').slice(0, 14)
    : Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
  return `${prefix}_${rand}`;
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function emailToInviteId(email: string): string {
  return email.trim().toLowerCase();
}

export function defaultSettingsForType(type: BusinessType): BusinessSettings {
  return {
    vatRate: 16,
    vatEnabled: false,
    currency: 'KES',
    receiptFooter: 'Thank you for shopping with us! Goods once sold are not returnable without receipt.',
    paperSize: '80mm',
    cyberEnabled: type === 'cyber',
    cyberRatePerHour: 60,
    cyberMinCharge: 20,
    cyberRoundingMinutes: 5,
    cyberPerMinuteRate: 1,
    cyberGraceMinutes: 0,
    cyberDailyPassRate: 250,
    cyberBillPausedTime: false,
    cyberLongSessionHours: 6,
    cyberLowTimeAlertMinutes: 5,
    cyberOfflineAlertHours: 4,
    cyberWalletEnabled: false,
    cyberReceiptFooter: 'Thank you for browsing & printing with us! Keep your voucher/receipt safe.',
    cyberVoucherPrefix: 'CYB',
    paymentMethods: ['cash', 'mpesa', 'card', 'credit'],
    units: ['pcs', 'kg', 'g', 'litre', 'ml', 'pack', 'box', 'page', 'min'],
    allowNegativeStock: false,
    onboardingDismissed: false,
    onboardingProfileConfirmed: false,
    onboardingReceiptConfigured: false,
    onboardingCatalogStarted: false,
    loyaltyEnabled: false,
    loyaltyKesPerPoint: 100,
    loyaltyPointValueKes: 1,
    defaultCreditLimit: 0,
    creditDueDays: 30,
    expenseCategories: [
      'Rent',
      'Electricity',
      'Water',
      'Internet/Data',
      'Salaries',
      'Transport',
      'Stock purchases',
      'Maintenance',
      'License/KRA',
      'Airtime',
      'Security',
      'Marketing',
      'Other',
    ],
    archivedExpenseCategories: [],
    businessTimezone: 'Africa/Nairobi',
    ...(type === 'kinyozi'
      ? {
          kinyoziChairsEnabled: true,
          kinyoziDefaultPayModel: 'commission' as KinyoziPayModel,
          kinyoziDefaultCommissionRate: 50,
          kinyoziOpeningTime: '08:00',
          kinyoziClosingTime: '21:00',
          kinyoziWorkingDays: ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'],
        }
      : {}),
    categories:
      type === 'supermarket'
        ? ['Groceries', 'Fresh Produce', 'Dairy & Bakery', 'Beverages', 'Household', 'Personal Care']
        : type === 'cyber'
        ? ['Stationery', 'Accessories', 'Airtime & Bundles']
        : type === 'kinyozi'
        ? ['Hair Products', 'Beard & Grooming', 'Salon Supplies', 'Accessories', 'Consumables']
        : ['General', 'Groceries', 'Beverages', 'Toiletries', 'Stationery'],
  };
}
