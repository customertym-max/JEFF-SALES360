# JEFF SALES360

Multi-tenant SaaS POS, Inventory, Finance, HR, and Cyber Cafe billing platform built for Kenyan **Shops**, **Cyber Cafes**, and **Supermarkets** (English · Currency: **KES** · Subscription: **KES 1,000 / 30 days** with a 7-day free trial via M-Pesa `0769060973`).

---

## Key Capabilities (Stages 1–5)
- **Authentication & Multi-Tenant Architecture**: Email + Password authentication (`createUserWithEmailAndPassword` / `signInWithEmailAndPassword`), atomic business + branch + trial provisioning, Kenyan `+254` phone normalization with free-trial anti-abuse index, staff email invites, and granular role permissions (`Owner`, `Manager`, `Attendant`).
- **Offline-First POS & Operations**: Multi-tab Firestore persistent cache (`persistentLocalCache`), device-prefixed sequential offline receipt numbers (`BR1-DXX-00001`), automatic offline photo queueing, Screen Wake Lock on POS & Cyber Live Board, offline subscription grace period (default `48h` configurable in `/admin`), and >5 min clock-skew detection.
- **Installable PWA**: Service worker (`vite-plugin-pwa`) caching the app shell, icons, and fonts with safe tap-to-update notifications (`"A new version is available, tap to update"` — never auto-reloads mid-sale), `offline.html` navigation fallback, and install guides for Android Chrome, iPhone Safari, and Windows Desktop.
- **Full Business Suite**: Inventory (variants, weighted `kg` items, CSV import, expiry tracking, barcode labels & camera/USB scanning), POS & Receipts (`58mm`/`80mm`/`A4`), Customers & Credit Debt Management, Suppliers & Purchase Orders, Expenses & Recurring Bills, Staff HR & Attendance, Cyber Cafe Module (live station board, prepaid packages/vouchers, wallets, print job logs), and Pre-Aggregated Reports with lazy-loaded PDF & CSV exports.
- **Data Safety & Super Admin `/admin`**: `Settings > Data` CSV & full JSON backups with export history, soft-delete (`active: false`) across core entities, owner-initiated Account Closure Requests (requires backup export + Super Admin confirmation), M-Pesa duplicate code & amount warnings, one-tap clipboard payment reminders, Admin Audit Trail, and Client Health Check logs.

---

## Environment Variables (`.env.example`)
Set these in `.env.local` for local development and in **Vercel Project Settings -> Environment Variables** before deploying (no secrets are stored in client `VITE_*` variables):

| Variable | Description |
| --- | --- |
| `VITE_FIREBASE_API_KEY` | Firebase Web API key |
| `VITE_FIREBASE_AUTH_DOMAIN` | Firebase Auth domain (`<project>.firebaseapp.com`) |
| `VITE_FIREBASE_PROJECT_ID` | Firebase GCP project ID |
| `VITE_FIREBASE_STORAGE_BUCKET` | Cloud Storage bucket (`<project>.firebasestorage.app`) |
| `VITE_FIREBASE_MESSAGING_SENDER_ID` | Firebase sender ID |
| `VITE_FIREBASE_APP_ID` | Firebase Web App ID |
| `VITE_FIREBASE_DATABASE_ID` | Firestore database ID (`(default)` or named database ID) |
| `VITE_ADMIN_EMAIL` | Bootstrap Super Admin email (default: `customertym@gmail.com`) |
| `VITE_APPCHECK_SITE_KEY` | Optional reCAPTCHA v3 / Enterprise site key for Firebase App Check |

*(If `VITE_FIREBASE_*` variables are omitted in local AI Studio builds, the app falls back to `firebase-applet-config.json`.)*

---

## Firebase Setup & Rules Deployment

1. **Authentication**:
   - Enable **Email/Password** under **Firebase Console -> Authentication -> Sign-in method**.
   - Add `localhost` and your Vercel domains (`*.vercel.app` and your custom domain) under **Authentication -> Settings -> Authorized domains**.
2. **Firebase App Check (Recommended for Production)**:
   - Register a **reCAPTCHA v3** site key under **Firebase Console -> App Check** for your web app.
   - Set `VITE_APPCHECK_SITE_KEY` in Vercel environment variables, then enforce App Check for Firestore & Storage in Firebase Console once verified.
3. **Deploy Security Rules & Composite Indexes**:
   ```bash
   npx eslint firestore.rules
   firebase deploy --only firestore:rules,firestore:indexes,storage
   ```
4. **Super Admin Console (`/admin`)**:
   - Sign up or log in with your `VITE_ADMIN_EMAIL` account (`customertym@gmail.com`), click the verification link sent to your inbox, and open `/admin`.

---

## Platform Backup & Disaster Recovery

To protect tenant data across the platform at infrastructure level:
1. **Scheduled Firestore Exports**:
   - Enable daily automated Cloud Firestore exports to a dedicated Google Cloud Storage (GCS) bucket using `gcloud firestore export` via Cloud Scheduler (or Firebase Console -> Firestore -> Backups).
   - Enable GCS bucket versioning / retention lock so backups cannot be accidentally overwritten.
2. **Point-in-Time Recovery (PITR)**:
   - Enable **Point-in-Time Recovery (PITR)** on your Firestore database (`gcloud firestore databases update --enable-pitr`) to recover documents at minute granularity up to 7 days back.
3. **Tenant Self-Service Backups**:
   - Business owners can export per-module CSVs and full JSON snapshots anytime under **Settings -> Data, Backups & Offline Storage**. Account closure requires downloading a JSON backup first and awaits Super Admin confirmation.

---

## GitHub + Vercel Deployment

1. Push the repository to GitHub (`.env*` secrets and `dist/` are excluded via `.gitignore`).
2. Import the repository in **Vercel**:
   - **Framework Preset**: `Vite`
   - **Build Command**: `npm run build`
   - **Output Directory**: `dist`
3. Add the `VITE_FIREBASE_*`, `VITE_ADMIN_EMAIL`, and `VITE_APPCHECK_SITE_KEY` variables in Vercel Project Settings.
4. `vercel.json` automatically configures SPA routing, strict Content Security Policy headers, camera permissions for barcode scanning, and no-cache headers for `/sw.js` and `/manifest.webmanifest`.

---

## Automated Checks & Rules Tests

```bash
# Lint codebase and verify Firestore rules
npm run lint
npx eslint firestore.rules

# Run unit & static rules checks
npm test

# Run full live Firestore Security Rules emulator tests (requires Java 11+ and Firebase CLI)
npm run test:rules
```
