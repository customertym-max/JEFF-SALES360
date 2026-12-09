import { BusinessMember, StaffPermissions } from '../types';

export type PermissionKey =
  | 'makeSales'
  | 'giveDiscounts'
  | 'editPrices'
  | 'voidSales'
  | 'manageStock'
  | 'manageCustomers'
  | 'manageSuppliers'
  | 'manageExpenses'
  | 'viewReports'
  | 'manageStaff'
  | 'manageCyber'
  | 'viewOwnEarnings'
  | 'runSessions'
  | 'manageServices'
  | 'runQueue'
  | 'manageAppointments'
  | 'manageBarbers'
  | 'makeSalesForOthers';

export interface PermissionDefinition {
  key: PermissionKey;
  label: string;
  description: string;
}

export const CORE_PERMISSION_DEFINITIONS: PermissionDefinition[] = [
  { key: 'makeSales', label: 'Make POS & Quick Sales', description: 'Ring up sales, print receipts, hold orders' },
  { key: 'giveDiscounts', label: 'Give Discounts', description: 'Apply line or cart discounts at checkout' },
  { key: 'editPrices', label: 'Edit Item Prices', description: 'Override selling prices at POS or catalog' },
  { key: 'voidSales', label: 'Void / Refund Sales', description: 'Void completed sales and restore stock' },
  { key: 'manageStock', label: 'Manage Stock & Inventory', description: 'Add/edit products, categories, stocktake, POs' },
  { key: 'manageCustomers', label: 'Manage Customers & Debts', description: 'Create/edit customers, limits, and debt payments' },
  { key: 'manageSuppliers', label: 'Manage Suppliers', description: 'Add/edit suppliers and record supplier payments' },
  { key: 'manageExpenses', label: 'Manage Expenses', description: 'Record, edit, delete expenses and recurring schedules' },
  { key: 'viewReports', label: 'View Financial Reports', description: 'Open Reports, P&L, CSV/PDF exports, daily close' },
  { key: 'manageStaff', label: 'Manage Staff & Attendance', description: 'Invite attendants, edit attendant permissions, HR, roster' },
  { key: 'manageCyber', label: 'Manage Cyber Stations & Packages', description: 'Configure PCs, rates, services, and packages' },
  { key: 'viewOwnEarnings', label: 'View Own Earnings', description: 'View own daily sales total and commission' },
];

export const CYBER_PERMISSION_DEFINITIONS: PermissionDefinition[] = [
  { key: 'runSessions', label: 'Run Cyber Sessions & Print Jobs', description: 'Start/stop PC sessions, vouchers, and print log' },
];

export const KINYOZI_PERMISSION_DEFINITIONS: PermissionDefinition[] = [
  { key: 'manageServices', label: 'Manage Kinyozi Services & Price List', description: 'Create/update salon services and prices' },
  { key: 'runQueue', label: 'Run Walk-in Queue & Chair Board', description: 'Assign chairs and update walk-in status' },
  { key: 'manageAppointments', label: 'Manage Bookings & Appointments', description: 'Create and reschedule appointments' },
  { key: 'manageBarbers', label: 'Manage Barbers & Commissions', description: 'Add barbers, chairs, and commission rates' },
  { key: 'makeSalesForOthers', label: 'Checkout for Other Barbers', description: 'Collect payment on behalf of another barber' },
];

export const EMPTY_PERMISSIONS: StaffPermissions = {
  makeSales: false,
  editPrices: false,
  giveDiscounts: false,
  voidSales: false,
  manageStock: false,
  viewReports: false,
  manageExpenses: false,
  manageCustomers: false,
  manageSuppliers: false,
  manageCustomersSuppliers: false,
  manageStaff: false,
  manageCyber: false,
  runSessions: false,
  manageServices: false,
  runQueue: false,
  manageAppointments: false,
  manageBarbers: false,
  viewOwnEarnings: false,
  makeSalesForOthers: false,
};

export const FULL_OPERATIONS_PERMISSIONS: StaffPermissions = {
  makeSales: true,
  editPrices: true,
  giveDiscounts: true,
  voidSales: true,
  manageStock: true,
  viewReports: true,
  manageExpenses: true,
  manageCustomers: true,
  manageSuppliers: true,
  manageCustomersSuppliers: true,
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

export const MANAGER_DEFAULT_PERMISSIONS: StaffPermissions = {
  ...FULL_OPERATIONS_PERMISSIONS,
};

export const ATTENDANT_DEFAULT_PERMISSIONS: StaffPermissions = {
  makeSales: true,
  editPrices: false,
  giveDiscounts: false,
  voidSales: false,
  manageStock: false,
  viewReports: false,
  manageExpenses: false,
  manageCustomers: false,
  manageSuppliers: false,
  manageCustomersSuppliers: false,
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

export type RoleTemplateId = 'manager' | 'barber' | 'attendant' | 'full_access';

export interface RoleTemplate {
  id: RoleTemplateId;
  label: string;
  role: 'manager' | 'attendant';
  description: string;
  ownerOnly?: boolean;
  permissions: StaffPermissions;
}

export const ROLE_TEMPLATES: RoleTemplate[] = [
  {
    id: 'attendant',
    label: 'Attendant (Default)',
    role: 'attendant',
    description: 'POS sales, cyber sessions/queue, and own daily earnings only.',
    permissions: ATTENDANT_DEFAULT_PERMISSIONS,
  },
  {
    id: 'barber',
    label: 'Barber / Stylist (Kinyozi)',
    role: 'attendant',
    description: 'Kinyozi queue, own sales, and own daily earnings.',
    permissions: {
      ...EMPTY_PERMISSIONS,
      makeSales: true,
      runQueue: true,
      viewOwnEarnings: true,
    },
  },
  {
    id: 'manager',
    label: 'Manager',
    role: 'manager',
    description: 'Branch operations, inventory, expenses, reports, and attendant management.',
    ownerOnly: true,
    permissions: MANAGER_DEFAULT_PERMISSIONS,
  },
  {
    id: 'full_access',
    label: 'Full Access (Operations)',
    role: 'attendant',
    description: 'All operational permissions enabled without Owner/Manager role.',
    permissions: FULL_OPERATIONS_PERMISSIONS,
  },
];

export function serializePermissions(
  input?: Partial<StaffPermissions> | null,
  role: 'owner' | 'manager' | 'attendant' = 'attendant'
): StaffPermissions {
  if (role === 'owner') {
    return { ...FULL_OPERATIONS_PERMISSIONS };
  }
  const base = role === 'manager' ? MANAGER_DEFAULT_PERMISSIONS : ATTENDANT_DEFAULT_PERMISSIONS;
  const raw = input || {};
  const manageCustomers =
    raw.manageCustomers ?? raw.manageCustomersSuppliers ?? base.manageCustomers ?? false;
  const manageSuppliers =
    raw.manageSuppliers ?? raw.manageCustomersSuppliers ?? base.manageSuppliers ?? false;

  return {
    makeSales: raw.makeSales ?? base.makeSales,
    editPrices: raw.editPrices ?? base.editPrices,
    giveDiscounts: raw.giveDiscounts ?? base.giveDiscounts,
    voidSales: raw.voidSales ?? base.voidSales,
    manageStock: raw.manageStock ?? base.manageStock,
    viewReports: raw.viewReports ?? base.viewReports,
    manageExpenses: raw.manageExpenses ?? base.manageExpenses,
    manageCustomers,
    manageSuppliers,
    manageCustomersSuppliers: Boolean(manageCustomers || manageSuppliers),
    manageStaff: raw.manageStaff ?? base.manageStaff ?? false,
    manageCyber: raw.manageCyber ?? base.manageCyber ?? false,
    runSessions: raw.runSessions ?? base.runSessions ?? false,
    manageServices: raw.manageServices ?? base.manageServices ?? false,
    runQueue: raw.runQueue ?? base.runQueue ?? false,
    manageAppointments: raw.manageAppointments ?? base.manageAppointments ?? false,
    manageBarbers: raw.manageBarbers ?? base.manageBarbers ?? false,
    viewOwnEarnings: raw.viewOwnEarnings ?? base.viewOwnEarnings ?? true,
    makeSalesForOthers: raw.makeSalesForOthers ?? base.makeSalesForOthers ?? false,
  };
}

export function resolvePermissions(
  member: Pick<BusinessMember, 'role' | 'active' | 'permissions'> | null | undefined,
  adminViewBusinessId?: string | null
): StaffPermissions {
  if (adminViewBusinessId) return { ...FULL_OPERATIONS_PERMISSIONS };
  if (!member || member.active === false) return { ...EMPTY_PERMISSIONS };
  if (member.role === 'owner') return { ...FULL_OPERATIONS_PERMISSIONS };

  const raw: Partial<StaffPermissions> = member.permissions || {};
  const isManager = member.role === 'manager';

  const manageCustomers = Boolean(
    raw.manageCustomers ?? raw.manageCustomersSuppliers ?? false
  );
  const manageSuppliers = Boolean(
    raw.manageSuppliers ?? raw.manageCustomersSuppliers ?? false
  );
  const makeSales = Boolean(raw.makeSales ?? false);

  return {
    makeSales,
    editPrices: Boolean(raw.editPrices ?? false),
    giveDiscounts: Boolean(raw.giveDiscounts ?? false),
    voidSales: Boolean(raw.voidSales ?? false),
    manageStock: Boolean(raw.manageStock ?? false),
    viewReports: Boolean(raw.viewReports ?? false),
    manageExpenses: Boolean(raw.manageExpenses ?? false),
    manageCustomers,
    manageSuppliers,
    manageCustomersSuppliers: Boolean(manageCustomers || manageSuppliers),
    manageStaff: Boolean(raw.manageStaff ?? isManager),
    manageCyber: Boolean(raw.manageCyber ?? isManager),
    runSessions: Boolean(raw.runSessions ?? (isManager || makeSales)),
    manageServices: Boolean(raw.manageServices ?? isManager),
    runQueue: Boolean(raw.runQueue ?? (isManager || makeSales)),
    manageAppointments: Boolean(raw.manageAppointments ?? isManager),
    manageBarbers: Boolean(raw.manageBarbers ?? isManager),
    viewOwnEarnings: Boolean(raw.viewOwnEarnings ?? true),
    makeSalesForOthers: Boolean(raw.makeSalesForOthers ?? isManager),
  };
}

export function hasUserPermission(
  member: Pick<BusinessMember, 'role' | 'active' | 'permissions'> | null | undefined,
  perm: PermissionKey,
  adminViewBusinessId?: string | null
): boolean {
  const resolved = resolvePermissions(member, adminViewBusinessId);
  return Boolean(resolved[perm]);
}

const ALL_DEFINITIONS: PermissionDefinition[] = [
  ...CORE_PERMISSION_DEFINITIONS,
  ...CYBER_PERMISSION_DEFINITIONS,
  ...KINYOZI_PERMISSION_DEFINITIONS,
];

export function getPermissionLabel(perm: PermissionKey): string {
  return ALL_DEFINITIONS.find((d) => d.key === perm)?.label || perm;
}

export function formatPermissionDeniedMessage(actionLabel: string, perm?: PermissionKey): string {
  if (!perm) {
    return `You do not have permission to ${actionLabel}. Ask the business owner to update your permissions.`;
  }
  return `You do not have permission to ${actionLabel}. Ask the business owner to turn on '${getPermissionLabel(perm)}' for you.`;
}
