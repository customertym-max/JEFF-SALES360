# JEFF SALES360 Security Specification

## 1. Data Invariants
1. **Multi-Tenant Isolation**: Every business subcollection under `businesses/{businessId}/...` can only be accessed by active members of that specific `businessId` (or verified `super_admin`).
2. **Subscription Lock Gate**: Operational business data (`branches`, `products`, `sales`, `customers`, `suppliers`, `purchases`, `expenses`, `attendance`, `cyberStations`, `cyberSessions`, `services`, `stockMovements`, `dailyStats`, `auditLogs`, etc.) is readable and writable ONLY when `businesses/{businessId}/subscription/current` has `(status == 'trial' && request.time < trialEndsAt) || (status == 'active' && request.time < currentPeriodEnd)` and `!manualLocked` (or caller is `super_admin`).
3. **Immutable Self-Role & Subscription**: Users can NEVER edit their own `role` or `permissions` in `businesses/{businessId}/members/{uid}`. Owners/staff can NEVER update `businesses/{businessId}/subscription/current`.
4. **M-Pesa Code Uniqueness & Pending-Only Creation**: Payment submissions under `payments/{paymentId}` can only be created with `status: 'pending'` and `submittedBy == request.auth.uid`, atomically paired with `paymentCodes/{code}` via `existsAfter()`. Only `super_admin` can approve or reject payments, and every approval/rejection/extension/lock writes an immutable `adminAuditLogs/{logId}` entry.
5. **Soft-Delete Preservation**: Core business entities (`members`, `products`, `customers`, `suppliers`, `cyberStations`, `services`) enforce `allow delete: if false;` in Firestore Rules. Archiving uses `active: false` so historical receipts, ledgers, and audit trails remain intact.
6. **Immutable Logs & History**: `auditLogs`, `stockMovements`, `adminAuditLogs`, `errorLogs`, and `payments` reject client edits/deletes (with strict admin-only updates on `payments`).
7. **Storage Rules Isolation**: `storage.rules` enforces default-deny; business uploads under `businesses/{businessId}/{logos|products|receipts}/{fileName}` require active business membership + active/trial subscription, `size < 5MB`, `image/*` content type, and `allow delete: if false;`.
8. **Platform Controls & Client Resilience**:
   - `platform/config` stores `offlineGraceHours` (readable by signed-in users, writable only by verified `super_admin`).
   - `closureRequests/{businessId}` requires an owner export timestamp (`lastExportedAt`) before requesting closure and Super Admin confirmation to mark closed; business documents are never auto-deleted.
   - `errorLogs/{logId}` accepts sanitized client crash reports (`route`, `message`, `appVersion`, `platform` — zero PII/emails/UIDs), readable only by `super_admin`.
   - Client HTTP responses include strict Content Security Policy (CSP), `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, and optional Firebase App Check (`VITE_APPCHECK_SITE_KEY`).
   - Auth login/signup/reset and M-Pesa payment submission enforce client-side rate limiting.

## 2. Adversarial Payloads Covered by Rules & Unit Tests (`PERMISSION_DENIED`)
1. **Unauthenticated Access**: Anonymous read or write to any collection (`businesses`, `payments`, `platform`, `adminAuditLogs`, `errorLogs`).
2. **Cross-Tenant Read/Write**: Member of Business A reading or writing `businesses/{B}/products`, `sales`, `customers`, `expenses`, or `dailyStats`.
3. **Attendant Role Escalation**: Attendant updating their own `members/{uid}` document or invoking settings/expenses/voids without permission.
4. **Expired / Locked Subscription Bypass**: Business member attempting to create a sale or edit products when `subscription/current` is expired or `manualLocked == true`.
5. **Self-Subscription Extension**: Owner attempting to update `businesses/{b}/subscription/current`.
6. **Self-Approved M-Pesa Payment**: Owner creating `payments/{id}` with `status: 'approved'` or without `paymentCodes/{code}` lock.
7. **Hard Delete of Historical Entities**: Any user (including owner) attempting `deleteDoc` on `products`, `customers`, `suppliers`, `members`, `cyberStations`, or `services`.
8. **Audit / Stock Movement Tampering**: Attempting to update or delete `auditLogs/{id}`, `stockMovements/{id}`, or `adminAuditLogs/{id}`.
9. **Non-Admin Platform Access**: Non-admin user reading `adminAuditLogs`, `errorLogs`, or modifying `platform/config`.
10. **Closure Bypass**: Non-owner submitting `closureRequests/{businessId}` or owner marking their own closure request as `confirmed`.
