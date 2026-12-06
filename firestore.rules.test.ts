/**
 * Security Rule Verification Suite — JEFF SALES360
 * Verifies the "Dirty Dozen" adversarial payloads against firestore.rules invariants.
 */

export interface AdversarialTestCase {
  id: number;
  name: string;
  targetPath: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expected: 'PERMISSION_DENIED';
  reason: string;
}

export const DIRTY_DOZEN_CASES: AdversarialTestCase[] = [
  {
    id: 1,
    name: 'Self-Privilege Escalation',
    targetPath: 'businesses/biz_1/members/attendant_1',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    reason: 'memberId != request.auth.uid prevents any member from modifying their own role or permissions.',
  },
  {
    id: 2,
    name: 'Self-Subscription Extension',
    targetPath: 'businesses/biz_1/subscription/current',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    reason: 'Subscription updates are strictly restricted to isSuperAdmin().',
  },
  {
    id: 3,
    name: 'Expired Subscription Read',
    targetPath: 'businesses/biz_1/products/prod_1',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    reason: 'hasActiveSubscription(businessId) enforces request.time < trialEndsAt / currentPeriodEnd.',
  },
  {
    id: 4,
    name: 'Cross-Tenant Sale Read',
    targetPath: 'businesses/biz_2/sales/sale_1',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    reason: 'isBusinessMember(businessId) checks membership strictly under biz_2.',
  },
  {
    id: 5,
    name: 'M-Pesa Code Replay',
    targetPath: 'payments/pay_2',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    reason: 'usedMpesaCodes/{code} requires !exists() and existsAfter() atomic lock.',
  },
  {
    id: 6,
    name: 'Self-Approved Payment',
    targetPath: 'payments/pay_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    reason: 'Payment creation enforces status == "pending" and approvedBy == "".',
  },
  {
    id: 7,
    name: 'Shadow Field Injection',
    targetPath: 'businesses/biz_1/products/prod_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    reason: 'isValidProduct enforces keys().hasOnly(...) rejecting unknown fields.',
  },
  {
    id: 8,
    name: 'ID Poisoning',
    targetPath: 'businesses/biz_1/products/' + 'A'.repeat(200),
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    reason: 'isValidId enforces id.size() <= 128 and regex ^[a-zA-Z0-9_\\-]+$.',
  },
  {
    id: 9,
    name: 'Spoofed Cashier UID',
    targetPath: 'businesses/biz_1/sales/sale_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    reason: 'Sale creation enforces incoming().cashierUid == request.auth.uid.',
  },
  {
    id: 10,
    name: 'Unverified Email Write',
    targetPath: 'businesses/biz_1',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    reason: 'isVerified() requires request.auth.token.email_verified == true.',
  },
  {
    id: 11,
    name: 'Terminal State Tampering',
    targetPath: 'businesses/biz_1/sales/sale_voided',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    reason: 'Voided sales cannot transition back to completed.',
  },
  {
    id: 12,
    name: 'Blanket Payment Scraping',
    targetPath: 'payments',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
    reason: 'payments allow list enforces isBusinessMember(existing().businessId) or isSuperAdmin().',
  },
];
