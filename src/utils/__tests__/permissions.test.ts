import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockRecordClientErrorLog } = vi.hoisted(() => ({
  mockRecordClientErrorLog: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../services/firestoreService', () => ({
  recordClientErrorLog: mockRecordClientErrorLog,
}));

import {
  ATTENDANT_DEFAULT_PERMISSIONS,
  EMPTY_PERMISSIONS,
  FULL_OPERATIONS_PERMISSIONS,
  ROLE_TEMPLATES,
  formatPermissionDeniedMessage,
  resolvePermissions,
  serializePermissions,
} from '../permissions';
import { buildRetryMessage, handleSaveFailure } from '../safeSave';

describe('permissions resolver & serializer', () => {
  it('grants full permissions to owner even when stored permissions are empty or partial', () => {
    const resolved = resolvePermissions({
      role: 'owner',
      active: true,
      permissions: {} as any,
    });
    expect(resolved).toEqual(FULL_OPERATIONS_PERMISSIONS);
  });

  it('grants full permissions when super admin impersonation (adminViewBusinessId) is active', () => {
    const resolved = resolvePermissions(
      {
        role: 'attendant',
        active: false,
        permissions: EMPTY_PERMISSIONS,
      },
      'biz_123'
    );
    expect(resolved).toEqual(FULL_OPERATIONS_PERMISSIONS);
  });

  it('returns EMPTY_PERMISSIONS when member is missing or inactive', () => {
    expect(resolvePermissions(null)).toEqual(EMPTY_PERMISSIONS);
    expect(
      resolvePermissions({
        role: 'attendant',
        active: false,
        permissions: FULL_OPERATIONS_PERMISSIONS,
      })
    ).toEqual(EMPTY_PERMISSIONS);
  });

  it('maps legacy manageCustomersSuppliers cleanly to both manageCustomers and manageSuppliers', () => {
    const resolved = resolvePermissions({
      role: 'attendant',
      active: true,
      permissions: {
        ...EMPTY_PERMISSIONS,
        manageCustomersSuppliers: true,
        manageCustomers: undefined,
        manageSuppliers: undefined,
      } as any,
    });
    expect(resolved.manageCustomers).toBe(true);
    expect(resolved.manageSuppliers).toBe(true);
    expect(resolved.manageCustomersSuppliers).toBe(true);
  });

  it('keeps split manageCustomers, manageSuppliers, and manageStaff independent for attendants', () => {
    const resolved = resolvePermissions({
      role: 'attendant',
      active: true,
      permissions: {
        ...EMPTY_PERMISSIONS,
        manageCustomers: true,
        manageSuppliers: false,
        manageStaff: true,
      },
    });
    expect(resolved.manageCustomers).toBe(true);
    expect(resolved.manageSuppliers).toBe(false);
    expect(resolved.manageCustomersSuppliers).toBe(true);
    expect(resolved.manageStaff).toBe(true);
  });

  it('serializes owner permissions as FULL_OPERATIONS_PERMISSIONS and keeps legacy combined flag in sync', () => {
    expect(serializePermissions({}, 'owner')).toEqual(FULL_OPERATIONS_PERMISSIONS);
    const att = serializePermissions({ manageSuppliers: true, manageCustomers: false }, 'attendant');
    expect(att.manageSuppliers).toBe(true);
    expect(att.manageCustomers).toBe(false);
    expect(att.manageCustomersSuppliers).toBe(true);
    expect(att.makeSales).toBe(ATTENDANT_DEFAULT_PERMISSIONS.makeSales);
  });

  it('exposes role templates and clear permission-denied messages', () => {
    expect(ROLE_TEMPLATES.some((t) => t.id === 'manager' && t.ownerOnly)).toBe(true);
    const msg = formatPermissionDeniedMessage('record expenses', 'manageExpenses');
    expect(msg).toContain('record expenses');
    expect(msg).toContain('Manage Expenses');
  });
});

describe('handleSaveFailure safeguard', () => {
  beforeEach(() => {
    mockRecordClientErrorLog.mockClear();
  });

  it('never returns a permission-denied message for an owner, even if uiAllowed is false', async () => {
    const res = await handleSaveFailure({
      err: { code: 'permission-denied', message: 'Missing or insufficient permissions.' },
      uiAllowed: false,
      actionLabel: 'complete sales',
      requiredPermission: 'makeSales',
      route: 'pos-checkout',
      operationType: 'write',
      path: 'businesses/biz_1/sales/s1',
      uid: 'owner_1',
      member: { role: 'owner' },
      business: { id: 'biz_1', name: 'Blexy Cyber' },
    });

    expect(res.kind).toBe('system');
    expect(res.refCode).toBeTruthy();
    expect(res.message).toBe(buildRetryMessage(res.refCode!));
    expect(res.message.toLowerCase()).not.toContain('do not have permission');
    expect(mockRecordClientErrorLog).toHaveBeenCalledTimes(1);
    expect(mockRecordClientErrorLog).toHaveBeenCalledWith(
      expect.objectContaining({
        uid: 'owner_1',
        role: 'owner',
        businessId: 'biz_1',
        route: 'pos-checkout',
        errorCode: 'permission-denied',
        shortRefCode: res.refCode,
      })
    );
  });

  it('returns clear permission message without errorLogs write when attendant lacks permission', async () => {
    const res = await handleSaveFailure({
      err: { code: 'permission-denied', message: 'Denied' },
      uiAllowed: false,
      actionLabel: 'record expenses',
      requiredPermission: 'manageExpenses',
      route: 'expenses',
      uid: 'att_1',
      member: { role: 'attendant' },
      business: { id: 'biz_1', name: 'Shop' },
    });

    expect(res.kind).toBe('permission');
    expect(res.message).toContain('Manage Expenses');
    expect(mockRecordClientErrorLog).not.toHaveBeenCalled();
  });

  it('returns validation error without errorLogs write for user-fixable errors', async () => {
    const res = await handleSaveFailure({
      err: new Error('Not enough stock for Sugar 1kg.'),
      uiAllowed: true,
      actionLabel: 'complete sales',
      route: 'pos-checkout',
      uid: 'owner_1',
      member: { role: 'owner' },
      business: { id: 'biz_1', name: 'Shop' },
    });

    expect(res.kind).toBe('validation');
    expect(res.message).toContain('Not enough stock');
    expect(mockRecordClientErrorLog).not.toHaveBeenCalled();
  });

  it('returns offline state without errorLogs write on unavailable/offline errors', async () => {
    const res = await handleSaveFailure({
      err: { code: 'unavailable', message: 'Failed to get document because the client is offline.' },
      uiAllowed: true,
      actionLabel: 'save expense',
      route: 'expenses',
      uid: 'owner_1',
      member: { role: 'owner' },
      business: { id: 'biz_1', name: 'Shop' },
    });

    expect(res.kind).toBe('offline');
    expect(res.message).toContain('offline');
    expect(mockRecordClientErrorLog).not.toHaveBeenCalled();
  });
});
