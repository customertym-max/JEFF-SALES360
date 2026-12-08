JEFF SALES360 is working (Parts A–E and Stages 1–5, plus the recent sale-saving fix). ADD a fourth business type: KINYOZI (barbershop, also usable by hair and beauty salons). Reuse the existing POS, receipts, customers, suppliers, expenses, staff/attendance, reports, offline sync, subscription and locking systems wherever possible, and add only what is new below.

All data is per business and per branch, protected by Firestore Security Rules (business isolation, role + permission checks, and the subscription lock on every new collection). Works offline with Firestore persistent cache. Update firestore.rules and indexes (default-deny). Use client-generated unique IDs and Firestore transactions so offline records never duplicate or double-book on sync.

GLOBAL RULES FOR THIS WORK
- Do NOT undo or weaken the sale-saving fix, the Retry card, errorLogs / Health Check, or the Security Rules changes already made. Every new rule must follow the same patterns: owner has all permissions, summary documents (dailyStats, dailyProductStats, dailyStaffStats) updatable by members with the right permission inside sale and void transactions, non-negative amounts, tenant isolation, subscription lock, audit logs create-only, no self role/permission/subscription/payment changes. Never use "allow read, write: if true".
- Do NOT change how shops, supermarkets and cyber cafes behave. Existing businesses must keep working exactly as now.
- Build in stages and stop after each one so I can test. Do not start the next stage until I say "continue":
  Stage K1: Section 0 (business type setup, menu, onboarding), Section 1 (services and price list), Section 2 (chairs), and the barber profiles and pay models from Section 5 (without payouts yet).
  Stage K2: Section 6 (checkout with a barber per line, tips, commissions) and Section 3 (walk-in queue and queue display).
  Stage K3: Section 4 (appointments with double-booking protection), Section 7 (customer profiles, loyalty), and Section 8 (products and consumables).
  Stage K4: the rest of Section 5 (earnings screen, payouts, chair rent tracker), Section 9 (dashboard and reports), Section 10 (settings, permissions, demo data) and final tests.
- At the end of each stage, re-check that the existing flows still work in the code and tests (cash, M-Pesa, card, credit and split sales; a cyber Quick Bill; a void; a customer debt payment) and report anything that changed. Mark anything you could not run as UNVERIFIED.
- At the end of each stage give a short summary, the files changed, test results, and the manual steps I must do (for example deploying rules or creating indexes).

=== KINYOZI SPECIFICATION ===

0. BUSINESS TYPE SETUP
- Add "Kinyozi / Barbershop" as a business type everywhere types are used: sign-up form, onboarding, Security Rules allowed values, super admin businesses list and filters, demo data, and reports. Existing businesses are not affected.
- Menu for KINYOZI (hidden when a user lacks permission): Dashboard, Quick Sale (POS), Walk-in Queue, Appointments, Services & Price List, Barbers & Commissions, Customers, Products & Stock (retail and supplies), Expenses, Staff, Reports, Settings. Customers, Expenses, Staff, Reports and Settings reuse the existing modules.
- Onboarding for kinyozi: business details, add chairs/stations, add barbers, add services and prices (or load the kinyozi default list), commission model, opening hours.

1. SERVICES & PRICE LIST (permission: manage services)
- Service: name, category, price, duration in minutes, default commission rate override, active flag, optional "price varies" flag where the barber enters the price at checkout.
- Default list the owner can edit: Haircut (adult), Kids cut, Skin fade, Shave, Beard trim/shaping, Haircut + beard, Dreadlocks (retwist, starter), Cornrows/braids, Hair wash, Hair dye/colour, Facial/scrub, Head massage, Eyebrow shaping, Ironing/straightening. Add salon services if the owner wants (weave, relaxer, manicure, pedicure).
- Add-ons (e.g. dye, wash, scrub) that attach to a service and add price and time.

2. CHAIRS / STATIONS
- Chairs (Chair 1, Chair 2, Wash basin, etc.) with status (free, busy, reserved, out of service). A simple live board shows each chair, the barber, the customer, and the time since the service started. Assigning a service to a chair is optional; the owner can switch chairs off in Settings if not needed.

3. WALK-IN QUEUE (permission: run queue)
- Add a walk-in customer (name or phone optional), choose service(s) and preferred barber (or "next available"). Issue a ticket number for the day, show estimated wait time based on service durations and barbers available.
- Queue board with statuses: waiting, in service, done, left/no-show. Start service (assigns a barber and chair, timestamps the start), finish service (goes straight to the checkout with the services prefilled), and skip/remove with a reason.
- A big-screen view (/queue-display) that shows ticket numbers being served and waiting, for a TV or tablet in the shop. It shows first names or ticket numbers only, no phone numbers.

4. APPOINTMENTS (permission: manage appointments)
- Book by customer, barber, service(s), date and time; duration is calculated from the services. Opening hours, barber working hours, breaks and days off are respected. Calendar views (day by barber columns, and week).
- Prevent double booking with a Firestore transaction, including when two devices book at the same time. When offline, booking is allowed only with a clear warning that the slot is unconfirmed until sync; if a clash is found on sync, mark it "needs rescheduling" and alert the owner.
- Statuses: booked, confirmed, arrived, in service, completed, cancelled, no-show. Track no-show counts per customer. Allow a booking fee/deposit (optional toggle) paid by M-Pesa with a recorded code.
- "Copy reminder message" button that prepares a WhatsApp/SMS text for the customer; nothing is sent automatically.
- Convert an appointment to a sale at checkout with services prefilled.

5. BARBERS & COMMISSIONS (owner/manager only; barbers see their own earnings only)
- Barber profile linked to a staff account (reuse staff, roles and invites): name, phone, chair, working hours, skills/services offered, photo, active flag, pay model.
- Pay models per barber (owner chooses): (a) Commission: percentage of each service price, with optional per-service override; (b) Chair rental: the barber keeps what they earn and pays the owner a fixed daily/weekly/monthly rent, with a rent-due tracker; (c) Salary + commission: base salary plus a percentage; (d) Fixed amount per service.
- On every completed sale, calculate each barber's commission per line item and store it on the sale line (barberId, service, amount, commission rate and commission amount at that moment), so later rate changes never alter past sales. A void/refund reverses the commission. Tips are recorded separately per barber and are never counted as business revenue or mixed into the owner's profit.
- Barber earnings screen: today, this week, this month; services done; commission earned; tips; advances taken; amount owed. Barbers can see only their own figures.
- Payouts: owner records a payout (daily or weekly) by cash or M-Pesa with a code, advances/deductions, and a payout receipt. Marking a commission or salary payout creates a matching expense entry (category "Barber commissions/salaries"). Show an unpaid commission balance per barber.
- Chair rental tracker: rent due, paid, overdue by barber, with payment receipts.

6. CHECKOUT / POS FOR KINYOZI
- Quick Sale lists services as large buttons (grouped by category) and retail products; each service line must have a barber assigned (default to the logged-in barber if the user is a barber). Allow several services and several barbers on one bill, add-ons, discount (needs "give discounts"), tip, and payment by cash, M-Pesa (code), card, credit/debt (existing customer system) or split.
- Use the existing receipt system (58mm / 80mm / A4) and add the barber name per line. Reuse void/refund rules, audit logs, sequential per-device receipt numbers and offline safety.
- Barbers can only ring up their own services unless given the "make sales for others" permission.

7. CUSTOMER PROFILE FOR KINYOZI
- Reuse customers and add: preferred barber, preferred style/notes (e.g. "skin fade, 1 on sides"), hair type notes, allergies or sensitivities (free text, visible to staff), visit history (date, services, barber, amount), last visit date, visit count, total spent, no-show count.
- Loyalty (optional toggle): visit stamps (e.g. every 10th haircut free) or points; redeem at checkout as a discount; the redemption is audit-logged.
- "Customers not seen in 30/60/90 days" list with a "Copy WhatsApp message" button. Nothing is sent automatically.
- Optional photo of the finished style, uploaded with image compression (store it with the customer's permission toggle).

8. PRODUCTS & SUPPLIES
- Reuse inventory for retail products (pomade, gel, oil, shampoo, razors, clippers, combs) and for consumables used in services (blades, towels, neck strips, disinfectant, dye). Consumables can be marked "internal use" and are reduced through stock adjustments or optionally auto-deducted per service (e.g. 1 neck strip per haircut, configurable). Low-stock alerts, suppliers and purchase orders reuse Stage 2.

9. DASHBOARD & REPORTS (reuse the existing dashboard and report framework and the pre-aggregated summaries; update the summaries inside the same transactions as sales, voids and payouts)
- Owner dashboard: today's revenue, services done, customers served, queue length and average wait, appointments today and no-shows, revenue per barber, top services, tips total, commissions owed, chair rent due, low-stock count.
- Reports (PDF and CSV): revenue by barber and by service, commissions earned/paid/outstanding by barber, tips by barber, chair rent report, busiest hours and days, average service time per barber, new vs returning customers, customer retention (return rate within 30 days), no-show report, loyalty redemptions, product sales and consumable usage, expenses and net profit, and the daily closing report with cash expected vs counted. Totals must match the dashboard exactly. Barbers can open only their own earnings report.
- Include kinyozi data in "Rebuild summaries".

10. SETTINGS, PERMISSIONS & DEMO DATA
- New permissions: manage services, run queue, manage appointments, manage barbers & commissions, view own earnings. Update the permission toggles, the staff invite flow and the Security Rules so each is enforced on the server, not just in the UI. The owner role has all of them automatically.
- Settings: opening hours, default commission model, tip handling, appointment slot size, deposit toggle, loyalty rules, queue display options, auto-deduct consumables.
- Extend "Load demo data" with a kinyozi sample (services, barbers, chairs, customers, products) and keep "Clear demo data".

11. QUALITY
- Friendly messages only (never technical errors), loading/empty/error states, zod validation, mobile-first layout with large touch targets for the queue and checkout, and the offline indicator with a pending-sync count. Confirm before destructive actions. Audit log for price changes, commission rate changes, payouts, voids, deletions and no-show overrides. Soft-delete services, barbers and customers instead of hard delete.
- Add Firebase emulator rules tests for: barber cannot read another barber's earnings; attendant cannot change commission rates; cross-business reads denied; double-booking denied; locked business cannot write; payout cannot be edited after creation.
