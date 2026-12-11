import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  CreditCard,
  Loader2,
  Lock,
  LogOut,
  Phone,
  Send,
  WifiOff,
  XCircle,
} from 'lucide-react';
import { collection, limit, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { db, OperationType, reportFirestoreListenerError } from '../lib/firebase';
import { useAuth } from '../contexts/AuthContext';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { useToast } from './Toast';
import { mpesaPaymentSubmissionSchema } from '../utils/validation';
import { checkRateLimit, recordRateLimitAttempt, resetRateLimit } from '../utils/rateLimit';
import { submitMpesaPayment } from '../services/firestoreService';
import { formatKES, MONTHLY_PRICE_KES, MPESA_PAY_NUMBER, SubscriptionPayment } from '../types';

export const SubscriptionPayScreen: React.FC<{ fullScreenLock?: boolean }> = ({ fullScreenLock = false }) => {
  const { user, business, member, membershipConfirmed, subscription, lockReason, lockType, supportPhone, isReadOnlyInspect, logout, daysLeft, isTrial } = useAuth();
  const { isOnline } = useOnlineStatus();
  const { showToast } = useToast();

  const isManagerOrOwner = member?.role === 'owner' || member?.role === 'manager';
  const contactNumber = supportPhone || MPESA_PAY_NUMBER;
  const expiredDateText =
    (isTrial ? subscription?.trialEndsAt : subscription?.currentPeriodEnd)
      ?.toDate?.()
      .toLocaleDateString('en-KE') || '';

  const [mpesaCode, setMpesaCode] = useState('');
  const [phoneUsed, setPhoneUsed] = useState(business?.phone || '');
  const [amount, setAmount] = useState(String(MONTHLY_PRICE_KES));
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [loadingPayments, setLoadingPayments] = useState(true);
  const [payments, setPayments] = useState<SubscriptionPayment[]>([]);

  useEffect(() => {
    if (!business?.id || !user || !membershipConfirmed) {
      setLoadingPayments(false);
      return;
    }
    setLoadingPayments(true);
    const q = query(
      collection(db, 'payments'),
      where('businessId', '==', business.id),
      orderBy('submittedAt', 'desc'),
      limit(25)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setPayments(snap.docs.map((d) => d.data() as SubscriptionPayment));
        setLoadingPayments(false);
      },
      (err) => {
        setLoadingPayments(false);
        reportFirestoreListenerError(err, OperationType.LIST, 'payments', {
          uid: user.uid,
          businessId: business.id,
          role: member?.role,
          route: 'subscription-payments',
        });
      }
    );
    return unsub;
  }, [business?.id, user, membershipConfirmed, member?.role]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!business || !user || submitting) return;
    setErrorMsg('');

    if (!isOnline) {
      setErrorMsg('You are offline. Please reconnect to the internet to submit your M-Pesa code.');
      return;
    }

    const parsed = mpesaPaymentSubmissionSchema.safeParse({
      mpesaTransactionCode: mpesaCode,
      phoneUsed,
      amount,
      notes,
    });

    if (!parsed.success) {
      const msg = parsed.error.issues[0]?.message || 'Check your M-Pesa details.';
      setErrorMsg(msg);
      showToast(msg, 'error');
      return;
    }

    const rateKey = `mpesa_submit_${business.id}`;
    const rate = checkRateLimit(rateKey, 5, 15 * 60 * 1000);
    if (!rate.allowed) {
      const msg = `Too many payment submissions. Wait ${rate.waitSeconds}s before retrying.`;
      setErrorMsg(msg);
      showToast(msg, 'error');
      return;
    }

    setSubmitting(true);
    try {
      await submitMpesaPayment({
        businessId: business.id,
        businessName: business.name,
        ownerEmail: business.email || user.email || '',
        ownerPhone: business.phone,
        submittedBy: user.uid,
        mpesaTransactionCode: parsed.data.mpesaTransactionCode,
        phoneUsed: parsed.data.phoneUsed,
        amount: parsed.data.amount,
        notes: parsed.data.notes,
      });
      resetRateLimit(rateKey);
      setMpesaCode('');
      setNotes('');
      showToast('Payment submitted! Administration will verify & unlock shortly.', 'success');
    } catch (err) {
      recordRateLimitAttempt(rateKey, 5, 15 * 60 * 1000);
      const msg = err instanceof Error ? err.message : 'Could not submit payment right now.';
      setErrorMsg(msg);
      showToast(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const pendingPayment = payments.find((p) => p.status === 'pending');
  const isManualSuspended = fullScreenLock && lockType === 'manual';

  return (
    <div className={fullScreenLock ? 'min-h-screen bg-slate-100 dark:bg-slate-950 py-8 px-4 sm:px-6' : 'space-y-6'}>
      <div className={fullScreenLock ? 'max-w-4xl mx-auto space-y-6' : 'space-y-6'}>
        {fullScreenLock && (
          <div className="rounded-2xl bg-red-600 text-white p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm">
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
                <Lock className="w-6 h-6" />
              </div>
              <div>
                <h1 className="text-xl font-bold">
                  {isManualSuspended ? 'Account Suspended' : 'Subscription Expired — Account Locked'}
                </h1>
                <p className="text-sm text-red-100 mt-1">
                  {isManualSuspended
                    ? `Your account has been suspended. Please contact support on ${contactNumber}.`
                    : !isManagerOrOwner
                    ? `Your business subscription has expired. Ask the owner to pay KES 1,000 to ${MPESA_PAY_NUMBER} and submit the M-Pesa code.`
                    : lockReason || 'Your business subscription has expired. Pay KES 1,000 via M-Pesa to unlock immediately upon approval.'}
                </p>
                {isManualSuspended && subscription?.lockReason && (
                  <p className="text-xs text-red-100 mt-1.5">
                    Reason: <strong>{subscription.lockReason}</strong>
                  </p>
                )}
                <p className="text-xs text-red-200 mt-2">
                  Business: <strong>{business?.name}</strong>
                  {!isManualSuspended && expiredDateText ? ` · Expired: ${expiredDateText}` : ''} · All your business records are safely preserved.
                </p>
              </div>
            </div>
            <button
              onClick={() => void logout()}
              className="inline-flex items-center gap-2 rounded-xl bg-white/15 hover:bg-white/25 px-4 py-2.5 text-xs font-semibold whitespace-nowrap shrink-0 min-h-[44px]"
            >
              <LogOut className="w-4 h-4" />
              Sign Out
            </button>
          </div>
        )}

        {isManualSuspended ? (
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-3">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Support Contact</h2>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Your account has been suspended. Please contact support on{' '}
              <strong className="font-mono text-slate-900 dark:text-white">{contactNumber}</strong>.
            </p>
            <p className="text-xs text-slate-500">
              Your business records remain safe and will be restored immediately once support unlocks your workspace.
            </p>
          </div>
        ) : fullScreenLock && !isManagerOrOwner ? (
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
            <h2 className="text-base font-bold text-slate-900 dark:text-white">Subscription Renewal Required</h2>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Your business subscription has expired. Ask the owner to pay KES 1,000 to{' '}
              <strong className="font-mono">{MPESA_PAY_NUMBER}</strong> and submit the M-Pesa code.
            </p>
            {pendingPayment && (
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 p-3.5 flex items-start gap-3">
                <Clock className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                <div className="text-xs text-amber-900 dark:text-amber-200">
                  <strong>Pending Verification:</strong> Code{' '}
                  <span className="font-mono font-bold">{pendingPayment.mpesaTransactionCode}</span> (
                  {formatKES(pendingPayment.amount)}) has been submitted and is awaiting approval.
                </div>
              </div>
            )}
          </div>
        ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* M-Pesa Instructions & Current Status */}
          <div className="lg:col-span-5 space-y-4">
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900 dark:text-white">How to Pay via M-Pesa</h2>
                <span className="text-xs font-mono font-semibold text-green-600 dark:text-green-400">
                  {formatKES(MONTHLY_PRICE_KES)} / 30 days
                </span>
              </div>

              <div className="rounded-xl bg-blue-900 text-white p-4 space-y-2">
                <div className="text-xs text-blue-200">Send Money / M-Pesa Number</div>
                <div className="flex items-center justify-between">
                  <span className="text-2xl font-mono font-bold tracking-wider">{MPESA_PAY_NUMBER}</span>
                  <Phone className="w-5 h-5 text-green-400" />
                </div>
                <div className="text-xs text-blue-100">Amount: <strong>KES 1,000</strong> (30-Day Subscription)</div>
              </div>

              <ol className="text-sm text-slate-600 dark:text-slate-300 space-y-2 list-decimal list-inside">
                <li>Go to <strong>M-Pesa</strong> on your phone and select <strong>Send Money</strong>.</li>
                <li>Enter phone number <strong className="font-mono">{MPESA_PAY_NUMBER}</strong>.</li>
                <li>Enter amount <strong>KES 1,000</strong> and confirm with your M-Pesa PIN.</li>
                <li>Copy the <strong>10-character M-Pesa code</strong> from the SMS (e.g. <span className="font-mono">UC48KL92MP</span>) and submit it here.</li>
              </ol>

              {!fullScreenLock && subscription && (
                <div className="pt-2 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400 space-y-1">
                  <div>
                    Current Status:{' '}
                    <strong className="text-slate-900 dark:text-white uppercase">
                      {isTrial ? '7-Day Free Trial' : subscription.status}
                    </strong>
                  </div>
                  <div className="font-mono">
                    {daysLeft} day(s) remaining · Expires{' '}
                    {(isTrial ? subscription.trialEndsAt : subscription.currentPeriodEnd)?.toDate?.().toLocaleDateString('en-KE')}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Payment Submission Form & History */}
          <div className="lg:col-span-7 space-y-4">
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6">
              <div className="flex items-center gap-2.5 mb-4">
                <CreditCard className="w-5 h-5 text-blue-900 dark:text-blue-400" />
                <h2 className="text-base font-bold text-slate-900 dark:text-white">Submit M-Pesa Payment Code</h2>
              </div>

              {!isOnline && (
                <div className="mb-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 p-3.5 flex items-start gap-3">
                  <WifiOff className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                  <div className="text-xs text-amber-900 dark:text-amber-200">
                    You appear offline. Reconnect to the internet to submit your M-Pesa confirmation code.
                  </div>
                </div>
              )}

              {pendingPayment && (
                <div className="mb-4 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 p-3.5 flex items-start gap-3">
                  <Clock className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                  <div className="text-xs text-amber-900 dark:text-amber-200">
                    <strong>Pending Verification:</strong> Code <span className="font-mono font-bold">{pendingPayment.mpesaTransactionCode}</span> ({formatKES(pendingPayment.amount)}) is awaiting Super Admin approval. Your account will unlock automatically as soon as it is approved.
                  </div>
                </div>
              )}

              {errorMsg && (
                <div
                  role="alert"
                  className="mb-4 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 p-3 text-xs font-medium text-red-700 dark:text-red-300"
                >
                  {errorMsg}
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      M-Pesa Transaction Code (10 chars)
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={10}
                      value={mpesaCode}
                      onChange={(e) => setMpesaCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                      placeholder="UC48KL92MP"
                      className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono uppercase tracking-wider text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Phone Number Used (07XX / 01XX)
                    </label>
                    <input
                      type="tel"
                      required
                      value={phoneUsed}
                      onChange={(e) => setPhoneUsed(e.target.value)}
                      placeholder="0712345678"
                      className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Amount Paid (KES)
                    </label>
                    <input
                      type="number"
                      min={1000}
                      required
                      value={amount}
                      onChange={(e) => setAmount(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm font-mono text-slate-900 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                      Notes (Optional)
                    </label>
                    <input
                      type="text"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="e.g. Monthly renewal"
                      className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm text-slate-900 dark:text-white"
                    />
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting || !isOnline || isReadOnlyInspect}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-2 rounded-xl bg-green-600 hover:bg-green-700 text-white px-6 py-3 text-sm font-semibold min-h-[46px] disabled:opacity-60"
                >
                  {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  {isReadOnlyInspect ? 'Read-Only Support View' : submitting ? 'Submitting...' : 'Submit M-Pesa Code'}
                </button>
              </form>
            </div>

            {/* Payment Submissions History */}
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white mb-3">Submission History</h3>
              {loadingPayments ? (
                <div className="py-6 flex items-center justify-center gap-2 text-xs text-slate-500">
                  <Loader2 className="w-4 h-4 animate-spin" /> Loading payment history...
                </div>
              ) : payments.length === 0 ? (
                <p className="text-xs text-slate-500 dark:text-slate-400">No subscription payments submitted yet.</p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {payments.map((p) => (
                    <div key={p.id} className="py-3 flex items-center justify-between gap-4 text-sm">
                      <div>
                        <div className="font-mono font-semibold text-slate-900 dark:text-white">
                          {p.mpesaTransactionCode} · {formatKES(p.amount)}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          From {p.phoneUsed} · {p.submittedAt?.toDate?.().toLocaleString('en-KE') || 'Pending sync'}
                        </div>
                        {p.notes && <div className="text-xs text-slate-500 mt-0.5">{p.notes}</div>}
                      </div>
                      <div className="flex items-center gap-1.5 text-xs font-semibold shrink-0">
                        {p.status === 'approved' && (
                          <span className="inline-flex items-center gap-1 text-green-600 dark:text-green-400">
                            <CheckCircle2 className="w-4 h-4" /> Approved
                          </span>
                        )}
                        {p.status === 'pending' && (
                          <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
                            <Clock className="w-4 h-4" /> Pending
                          </span>
                        )}
                        {p.status === 'rejected' && (
                          <span className="inline-flex items-center gap-1 text-red-600 dark:text-red-400">
                            <XCircle className="w-4 h-4" /> Rejected
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
        )}
      </div>
    </div>
  );
};
