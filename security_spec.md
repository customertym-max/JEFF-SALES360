# JEFF SALES360 Security Specification

## 1. Data Invariants
1. **Multi-Tenant Isolation**: Every business subcollection under `businesses/{businessId}/...` can only be accessed by active members of that specific `businessId` (or `super_admin`).
2. **Subscription Lock Gate**: Operational business data (`branches`, `products`, `sales`, `customers`, `suppliers`, `purchases`, `expenses`, `attendance`, `cyberStations`, `cyberSessions`, `services`, `stockMovements`, `auditLogs`) is readable and writable ONLY when `businesses/{businessId}/subscription/current` has `(status == 'trial' && request.time < trialEndsAt) || (status == 'active' && request.time < currentPeriodEnd)` (or caller is `super_admin`).
3. **Immutable Self-Role & Subscription**: Users can NEVER edit their own `role` or `permissions` in `businesses/{businessId}/members/{uid}`. Owners/staff can NEVER update `businesses/{businessId}/subscription/current`.
4. **M-Pesa Code Uniqueness & Pending-Only Creation**: Payment submissions under `payments/{paymentId}` can only be created with `status: 'pending'` and `submittedBy == request.auth.uid`, atomically paired with `usedMpesaCodes/{code}` via `existsAfter()`. Only `super_admin` can approve or reject payments.
5. **Email Verification & Strict Schemas**: Standard business writes require `request.auth.token.email_verified == true`. Every document write validates exact required/allowed keys, string sizes, IDs (`^[a-zA-Z0-9_\-]+$`), and server timestamps (`request.time`).

## 2. Dirty Dozen Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Self-Privilege Escalation**: Attendant updating `businesses/{b}/members/{attendantUid}` with `{ role: 'owner' }`.
2. **Self-Subscription Extension**: Owner updating `businesses/{b}/subscription/current` with `{ status: 'active', currentPeriodEnd: <future> }`.
3. **Expired/Locked Data Read**: Member reading `businesses/{b}/products/{p}` when `subscription/current` has `trialEndsAt < request.time`.
4. **Cross-Tenant Read/Write**: Owner of Business A reading `businesses/{B}/sales/{s}`.
5. **M-Pesa Code Replay**: Owner submitting a `payments/{id}` doc with an already existing `usedMpesaCodes/{code}` or without atomically creating `usedMpesaCodes/{code}`.
6. **Self-Approved Payment**: Owner creating `payments/{id}` with `status: 'approved'`.
7. **Shadow Field Injection**: Member creating `products/{id}` with an extra undocumented field `isAdminBypass: true`.
8. **ID Poisoning**: Creating a document with an ID exceeding 128 chars or containing `/` / `$`.
9. **Spoofed Cashier / Author**: Attendant creating a sale with `cashierUid` set to another user's UID when not permitted, or creating a payment with `submittedBy` set to another UID.
10. **Unverified Email Write**: User with `email_verified: false` attempting to create `businesses/{b}`.
11. **Terminal State Tampering**: Attendant updating a `voided` sale back to `completed`.
12. **Blanket Payment List Scraping**: Non-admin listing `payments` without constraining `businessId` to a business where they are a member.
