# JEFF SALES360

Multi-tenant SaaS business management system for shops, cyber cafes, and supermarkets in Kenya (English, Currency: **KES**, Subscription: **KES 1,000 / 30 days** with a 7-day free trial).

## Implemented Foundation (Parts A–E)
- **Authentication & Multi-Tenant Sign-Up (Parts A & B)**:
  - Email + Password sign-up/login and password reset (`createUserWithEmailAndPassword`, `signInWithEmailAndPassword`, `sendPasswordResetEmail`) with persistent local auth.
  - Kenyan phone validation and normalization (`07XX` / `01XX` -> `+254...`) backed by create-only `phoneIndex/{normalizedPhone}` to prevent duplicate free trials.
  - Atomic business creation writing `users/{uid}`, `businesses/{businessId}`, `members/{uid}`, `branches/{branchId}`, `subscription/current`, and `phoneIndex/{normalizedPhone}` in one batch.
- **Roles, Staff Invites & Access Control (Part C)**:
  - Owner, Manager, Attendant/Cashier roles with 8 granular permission toggles stored at `businesses/{businessId}/members/{uid}`.
  - Owners/managers invite staff by email (`businesses/{businessId}/invites/{lowercaseEmail}` + `inviteLookup/{lowercaseEmail}`); staff claim their role automatically when they register or log in with that email.
- **Subscription, M-Pesa Billing & Lockout (Part D)**:
  - 7-day free trial with warning banners at 7, 3, and 1 days before expiry.
  - Manual M-Pesa payment (`0769060973`) with atomic `paymentCodes/{code}` deduplication, immediate full-screen lock on expiry, and Firestore Rules enforcement.
- **Super Admin Console `/admin` (Part E)**:
  - Email-verified platform owner access (`customertym@gmail.com` or `admins/{uid}`).
  - Overview KPIs, M-Pesa approval/rejection queue (`+30 days`), business search & filters, manual lock/unlock, extend N days, set exact expiry date, and CSV/PDF exports.

## Firebase Setup
1. **Enable Email/Password Sign-In**:
   - Open your project in the Firebase Console -> **Authentication -> Sign-in method**.
   - Enable **Email/Password**.
   - Under **Authentication -> Settings -> Authorized domains**, add your local and Vercel domains.
2. **Deploy Security Rules & Indexes**:
   ```bash
   npx eslint firestore.rules
   firebase deploy --only firestore:rules,firestore:indexes
   ```
3. **Super Admin Access**:
   - Sign up or log in with `customertym@gmail.com`, verify the email via the link sent to the inbox, and open `/admin`.

## Local Development & Vercel Deployment
```bash
npm install
npm run dev
```

To build and deploy to Vercel:
```bash
npm run build
```
- Framework Preset: **Vite**
- Build Command: `npm run build`
- Output Directory: `dist`
- Ensure `firebase-applet-config.json` points to your Firebase project and your Vercel domain is in Firebase Authentication **Authorized domains**.
