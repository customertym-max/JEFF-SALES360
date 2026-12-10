import React, { useMemo, useState } from 'react';
import {
  Calculator,
  CheckCircle2,
  Clock,
  DollarSign,
  Loader2,
  Lock,
  PlayCircle,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/Toast';
import { SaveErrorBanner } from '../components/SaveErrorBanner';
import { closeCashierShift, openCashierShift } from '../services/firestoreService';
import { handleSaveFailure, SaveErrorState } from '../utils/safeSave';
import {
  cashierShiftCloseSchema,
  cashierShiftOpenSchema,
} from '../utils/validation';
import { CashierShift, formatKES, Sale } from '../types';

export const CashierShiftsPage: React.FC<{
  shifts: CashierShift[];
  sales: Sale[];
}> = ({ shifts, sales }) => {
  const { business, activeBranchId, user, member, adminViewBusinessId, isReadOnlyInspect } = useAuth();
  const { showToast } = useToast();

  const [openModal, setOpenModal] = useState(false);
  const [closeModalShift, setCloseModalShift] = useState<CashierShift | null>(null);

  const [openingFloat, setOpeningFloat] = useState('0');
  const [openNotes, setOpenNotes] = useState('');
  const [closingCash, setClosingCash] = useState('');
  const [closeNotes, setCloseNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [openError, setOpenError] = useState<SaveErrorState | null>(null);
  const [closeError, setCloseError] = useState<SaveErrorState | null>(null);

  const isManagerOrOwner =
    member?.role === 'owner' || member?.role === 'manager' || !!adminViewBusinessId;

  const branchShifts = useMemo(() => {
    return shifts.filter(
      (s) =>
        s.branchId === activeBranchId &&
        (isManagerOrOwner || s.cashierUid === user?.uid)
    );
  }, [shifts, activeBranchId, isManagerOrOwner, user?.uid]);

  const myOpenShift = useMemo(
    () =>
      shifts.find(
        (s) =>
          s.branchId === activeBranchId &&
          s.cashierUid === user?.uid &&
          s.status === 'open'
      ) || null,
    [shifts, activeBranchId, user?.uid]
  );

  // Compute live sales totals since a shift opened
  const computeShiftTotals = (shift: CashierShift) => {
    const startMs = new Date(shift.openedAt).getTime();
    let cashSalesTotal = 0;
    let mpesaSalesTotal = 0;
    let cardSalesTotal = 0;
    let salesCount = 0;

    for (const sale of sales) {
      if (
        sale.branchId !== shift.branchId ||
        sale.status !== 'completed' ||
        sale.cashierUid !== shift.cashierUid
      ) {
        continue;
      }
      const saleMs = new Date(sale.clientTimestamp).getTime();
      if (!Number.isFinite(saleMs) || saleMs < startMs) continue;

      salesCount += 1;
      if (sale.paymentMethod === 'cash') {
        cashSalesTotal += Number(sale.totalAmount || 0);
      } else if (sale.paymentMethod === 'mpesa') {
        mpesaSalesTotal += Number(sale.totalAmount || 0);
      } else if (sale.paymentMethod === 'card') {
        cardSalesTotal += Number(sale.totalAmount || 0);
      } else if (sale.paymentMethod === 'split') {
        cashSalesTotal += Number(sale.paymentSplit?.cash || 0);
        mpesaSalesTotal += Number(sale.paymentSplit?.mpesa || 0);
        cardSalesTotal += Number(sale.paymentSplit?.card || 0);
      }
    }

    const expectedCash = Number(shift.openingFloat) + cashSalesTotal;
    return {
      cashSalesTotal,
      mpesaSalesTotal,
      cardSalesTotal,
      salesCount,
      expectedCash,
    };
  };

  const handleOpenShift = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (isReadOnlyInspect || !business || !user || !activeBranchId || saving) return;
    setOpenError(null);
    const parsed = cashierShiftOpenSchema.safeParse({
      openingFloat,
      notes: openNotes,
    });
    if (!parsed.success) {
      showToast(parsed.error.issues[0]?.message || 'Check opening float amount.', 'error');
      return;
    }

    setSaving(true);
    try {
      await openCashierShift({
        businessId: business.id,
        branchId: activeBranchId,
        cashierUid: user.uid,
        cashierName: member?.name || user.email || 'Cashier',
        openingFloat: parsed.data.openingFloat,
        notes: parsed.data.notes,
      });
      showToast('Cashier shift opened!', 'success');
      setOpenModal(false);
      setOpeningFloat('0');
      setOpenNotes('');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: true,
        actionLabel: 'open cashier shift',
        route: 'shifts-open',
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Could not open shift.',
      });
      setOpenError(errState);
      showToast(errState.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleCloseShift = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (isReadOnlyInspect || !business || !closeModalShift || saving) return;
    setCloseError(null);
    const parsed = cashierShiftCloseSchema.safeParse({
      closingCashCount: closingCash,
      notes: closeNotes,
    });
    if (!parsed.success) {
      showToast(parsed.error.issues[0]?.message || 'Enter counted cash amount.', 'error');
      return;
    }

    const live = computeShiftTotals(closeModalShift);
    setSaving(true);
    try {
      await closeCashierShift({
        businessId: business.id,
        shift: closeModalShift,
        closingCashCount: parsed.data.closingCashCount,
        cashSalesTotal: live.cashSalesTotal,
        mpesaSalesTotal: live.mpesaSalesTotal,
        cardSalesTotal: live.cardSalesTotal,
        salesCount: live.salesCount,
        notes: parsed.data.notes,
      });
      const variance = parsed.data.closingCashCount - live.expectedCash;
      showToast(
        `Shift closed · Variance: ${variance >= 0 ? '+' : ''}${formatKES(variance)}`,
        Math.abs(variance) < 1 ? 'success' : 'info'
      );
      setCloseModalShift(null);
      setClosingCash('');
      setCloseNotes('');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: closeModalShift.cashierUid === user?.uid || isManagerOrOwner,
        actionLabel: 'close cashier shift',
        route: 'shifts-close',
        uid: user?.uid,
        member,
        business,
        fallbackMessage: 'Could not close shift.',
      });
      setCloseError(errState);
      showToast(errState.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const myLive = myOpenShift ? computeShiftTotals(myOpenShift) : null;
  const closeModalLive = closeModalShift ? computeShiftTotals(closeModalShift) : null;
  const previewVariance =
    closeModalLive && closingCash !== ''
      ? Number(closingCash) - closeModalLive.expectedCash
      : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            {business?.type === 'cyber' || business?.settings.cyberEnabled
              ? 'End-of-Day Close & Cash Drawer Reconciliation'
              : 'Cashier Shifts & Cash Drawer Reconciliation'}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Track opening float, expected cash from sales, closing drawer count, and variance per shift.
          </p>
        </div>

        {!myOpenShift && !isReadOnlyInspect && (
          <button
            type="button"
            onClick={() => setOpenModal(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-green-600 hover:bg-green-700 text-white px-4 py-2.5 text-xs font-semibold min-h-[42px]"
          >
            <PlayCircle className="w-4 h-4" />
            Open My Shift
          </button>
        )}
      </div>

      {/* Active Shift Card for Current Cashier */}
      {myOpenShift && myLive && (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-900 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-green-50 dark:bg-green-950/40 text-green-600 flex items-center justify-center">
                <Clock className="w-5 h-5" />
              </div>
              <div>
                <div className="text-sm font-bold text-slate-900 dark:text-white">
                  Active Drawer Shift · {myOpenShift.cashierName}
                </div>
                <div className="text-xs text-slate-500 font-mono">
                  Opened {new Date(myOpenShift.openedAt).toLocaleString('en-KE')}
                </div>
              </div>
            </div>

            {!isReadOnlyInspect && (
              <button
                type="button"
                onClick={() => {
                  setCloseModalShift(myOpenShift);
                  setClosingCash(String(myLive.expectedCash));
                  setCloseNotes('');
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-4 py-2.5 text-xs font-semibold min-h-[42px]"
              >
                <Lock className="w-4 h-4" />
                Close Shift & Count Cash
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
            <div>
              <div className="text-[11px] text-slate-500">Opening Float</div>
              <div className="text-base font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                {formatKES(myOpenShift.openingFloat)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">Cash Sales ({myLive.salesCount} tx)</div>
              <div className="text-base font-mono font-bold text-green-600 tabular-nums">
                {formatKES(myLive.cashSalesTotal)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">M-Pesa & Card</div>
              <div className="text-base font-mono font-bold text-blue-900 dark:text-blue-400 tabular-nums">
                {formatKES(myLive.mpesaSalesTotal + myLive.cardSalesTotal)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">Expected Cash in Drawer</div>
              <div className="text-base font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                {formatKES(myLive.expectedCash)}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Shifts History */}
      {branchShifts.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-10 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-blue-50 dark:bg-blue-950/40 text-blue-900 dark:text-blue-400 flex items-center justify-center mx-auto">
            <Calculator className="w-6 h-6" />
          </div>
          <div className="max-w-md mx-auto space-y-1">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              No cashier shifts recorded yet
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Start a shift with your opening drawer float to automatically reconcile cash sales and variance at the end of the day.
            </p>
          </div>
          {!isReadOnlyInspect && (
            <button
              type="button"
              onClick={() => setOpenModal(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-green-600 hover:bg-green-700 text-white px-4 py-2.5 text-xs font-semibold min-h-[42px]"
            >
              <PlayCircle className="w-4 h-4" />
              Open First Cashier Shift
            </button>
          )}
        </div>
      ) : (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                <tr>
                  <th className="py-3 px-4">Cashier</th>
                  <th className="py-3 px-4">Opened / Closed</th>
                  <th className="py-3 px-4 text-right">Float</th>
                  <th className="py-3 px-4 text-right">Cash Sales</th>
                  <th className="py-3 px-4 text-right">Expected</th>
                  <th className="py-3 px-4 text-right">Counted</th>
                  <th className="py-3 px-4 text-right">Variance</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {branchShifts.map((s) => {
                  const live = s.status === 'open' ? computeShiftTotals(s) : null;
                  const cashSales = live ? live.cashSalesTotal : s.cashSalesTotal;
                  const expected = live ? live.expectedCash : s.expectedCash;
                  return (
                    <tr key={s.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white">
                        {s.cashierName}
                      </td>
                      <td className="py-3 px-4 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                        <div>{new Date(s.openedAt).toLocaleString('en-KE')}</div>
                        {s.closedAt && (
                          <div className="text-slate-400">
                            Closed: {new Date(s.closedAt).toLocaleString('en-KE')}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        {formatKES(s.openingFloat)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        {formatKES(cashSales)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold">
                        {formatKES(expected)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums">
                        {s.status === 'closed' ? formatKES(s.closingCashCount) : '-'}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono tabular-nums font-bold ${
                          s.status === 'open'
                            ? 'text-slate-400'
                            : Math.abs(s.variance) < 1
                            ? 'text-green-600'
                            : s.variance < 0
                            ? 'text-red-600'
                            : 'text-amber-600'
                        }`}
                      >
                        {s.status === 'closed'
                          ? `${s.variance >= 0 ? '+' : ''}${formatKES(s.variance)}`
                          : '-'}
                      </td>
                      <td className="py-3 px-4">
                        {s.status === 'open' ? (
                          <span className="inline-flex items-center gap-1 text-green-600 font-semibold">
                            <Clock className="w-3.5 h-3.5" /> Open
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-slate-500 font-semibold">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Closed
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {s.status === 'open' && !isReadOnlyInspect && (s.cashierUid === user?.uid || isManagerOrOwner) && (
                          <button
                            type="button"
                            onClick={() => {
                              setCloseError(null);
                              setCloseModalShift(s);
                              setClosingCash(String(expected));
                              setCloseNotes('');
                            }}
                            className="rounded-lg border border-blue-200 dark:border-blue-800 text-blue-900 dark:text-blue-300 px-2.5 py-1.5 font-semibold hover:bg-blue-50 dark:hover:bg-blue-950/30"
                          >
                            Close Shift
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Open Shift Modal */}
      {openModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <DollarSign className="w-4 h-4 text-green-600" /> Open Cashier Shift
              </h3>
              <button type="button" onClick={() => setOpenModal(false)} className="text-xs text-slate-500">
                Close
              </button>
            </div>
            <form onSubmit={handleOpenShift} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Opening Drawer Float (KES)</label>
                <input
                  type="number"
                  min={0}
                  step="1"
                  required
                  value={openingFloat}
                  onChange={(e) => setOpeningFloat(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Shift Note (Optional)</label>
                <input
                  type="text"
                  value={openNotes}
                  onChange={(e) => setOpenNotes(e.target.value)}
                  placeholder="e.g. Till 1 morning shift"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <SaveErrorBanner
                error={openError}
                retrying={saving}
                onRetry={() => void handleOpenShift()}
                onDismiss={() => setOpenError(null)}
              />
              <button
                type="submit"
                disabled={saving}
                className="w-full rounded-xl bg-green-600 hover:bg-green-700 text-white py-2.5 text-xs font-semibold min-h-[42px] disabled:opacity-60 flex items-center justify-center gap-2"
              >
                {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                Start Shift
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Close Shift Modal */}
      {closeModalShift && closeModalLive && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Close Shift · {closeModalShift.cashierName}
              </h3>
              <button
                type="button"
                onClick={() => setCloseModalShift(null)}
                className="text-xs text-slate-500"
              >
                Close
              </button>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3.5 space-y-1.5 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500">Opening Float</span>
                <span className="font-mono font-semibold">{formatKES(closeModalShift.openingFloat)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Cash Sales ({closeModalLive.salesCount} receipts)</span>
                <span className="font-mono font-semibold">{formatKES(closeModalLive.cashSalesTotal)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">M-Pesa / Card Sales</span>
                <span className="font-mono">{formatKES(closeModalLive.mpesaSalesTotal + closeModalLive.cardSalesTotal)}</span>
              </div>
              <div className="flex justify-between pt-1.5 border-t border-slate-200 dark:border-slate-800 text-sm font-bold">
                <span>Expected Cash in Drawer</span>
                <span className="font-mono text-blue-900 dark:text-blue-400">
                  {formatKES(closeModalLive.expectedCash)}
                </span>
              </div>
            </div>

            <form onSubmit={handleCloseShift} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Actual Closing Cash Count (KES)</label>
                <input
                  type="number"
                  min={0}
                  step="1"
                  required
                  value={closingCash}
                  onChange={(e) => setClosingCash(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 text-sm font-mono"
                />
                {previewVariance !== null && Number.isFinite(previewVariance) && (
                  <div
                    className={`mt-1.5 text-xs font-mono font-bold ${
                      Math.abs(previewVariance) < 1
                        ? 'text-green-600'
                        : previewVariance < 0
                        ? 'text-red-600'
                        : 'text-amber-600'
                    }`}
                  >
                    Variance: {previewVariance >= 0 ? '+' : ''}
                    {formatKES(previewVariance)}{' '}
                    {Math.abs(previewVariance) < 1
                      ? '(Balanced)'
                      : previewVariance < 0
                      ? '(Shortage)'
                      : '(Overage)'}
                  </div>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Closing Notes (Optional)</label>
                <input
                  type="text"
                  value={closeNotes}
                  onChange={(e) => setCloseNotes(e.target.value)}
                  placeholder="Explain any shortage/overage if applicable"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>

              <SaveErrorBanner
                error={closeError}
                retrying={saving}
                onRetry={() => void handleCloseShift()}
                onDismiss={() => setCloseError(null)}
              />

              <button
                type="submit"
                disabled={saving}
                className="w-full rounded-xl bg-blue-900 hover:bg-blue-800 text-white py-2.5 text-xs font-semibold min-h-[44px] disabled:opacity-60 flex items-center justify-center gap-2"
              >
                {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                Confirm & Close Shift
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
