import React, { useMemo, useState } from 'react';
import {
  Download,
  Eye,
  Receipt,
  RotateCcw,
  Search,
  ShoppingBag,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/Toast';
import { SaveErrorBanner } from '../components/SaveErrorBanner';
import { ReceiptModal } from '../components/ReceiptModal';
import { voidSaleTransaction } from '../services/firestoreService';
import { exportReceiptPDF } from '../utils/pdfExport';
import { handleSaveFailure, SaveErrorState } from '../utils/safeSave';
import { Customer, formatKES, Product, Sale } from '../types';

export const SalesHistoryPage: React.FC<{
  sales: Sale[];
  products: Product[];
  customers?: Customer[];
  onGoToPOS?: () => void;
}> = ({ sales, products, customers = [], onGoToPOS }) => {
  const { business, branches, activeBranchId, user, member, permissions, adminViewBusinessId, isReadOnlyInspect } = useAuth();
  const { showToast } = useToast();

  const [search, setSearch] = useState('');
  const [dateRange, setDateRange] = useState<'today' | '7d' | '30d' | 'all' | 'custom'>('today');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'completed' | 'voided'>('all');

  const [detailSale, setDetailSale] = useState<Sale | null>(null);
  const [receiptSale, setReceiptSale] = useState<Sale | null>(null);
  const [voidModalSale, setVoidModalSale] = useState<Sale | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voiding, setVoiding] = useState(false);
  const [voidError, setVoidError] = useState<SaveErrorState | null>(null);

  const isManagerOrOwner =
    member?.role === 'owner' || member?.role === 'manager' || !!adminViewBusinessId;
  const canViewAll = isManagerOrOwner || permissions.viewReports;

  const productsMap = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of products) {
      if (p.branchId === activeBranchId) map.set(p.id, p);
    }
    return map;
  }, [products, activeBranchId]);

  const currentBranch = useMemo(
    () => branches.find((b) => b.id === activeBranchId),
    [branches, activeBranchId]
  );

  const filteredSales = useMemo(() => {
    const q = search.trim().toLowerCase();
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const sevenDaysAgo = todayStart - 6 * 24 * 60 * 60 * 1000;
    const thirtyDaysAgo = todayStart - 29 * 24 * 60 * 60 * 1000;
    const fromMs = fromDate ? new Date(`${fromDate}T00:00:00`).getTime() : 0;
    const toMs = toDate ? new Date(`${toDate}T23:59:59`).getTime() : Number.MAX_SAFE_INTEGER;

    return sales.filter((s) => {
      if (s.branchId !== activeBranchId || s.status === 'held') return false;
      if (!canViewAll && s.cashierUid !== user?.uid) return false;
      if (statusFilter !== 'all' && s.status !== statusFilter) return false;

      const ts = new Date(s.clientTimestamp).getTime();
      if (dateRange === 'today' && ts < todayStart) return false;
      if (dateRange === '7d' && ts < sevenDaysAgo) return false;
      if (dateRange === '30d' && ts < thirtyDaysAgo) return false;
      if (dateRange === 'custom' && (ts < fromMs || ts > toMs)) return false;

      if (!q) return true;
      return (
        s.receiptNumber.toLowerCase().includes(q) ||
        s.cashierName.toLowerCase().includes(q) ||
        s.customerName.toLowerCase().includes(q) ||
        s.mpesaRef.toLowerCase().includes(q) ||
        s.items.some((i) => i.name.toLowerCase().includes(q))
      );
    });
  }, [sales, activeBranchId, canViewAll, user?.uid, statusFilter, dateRange, fromDate, toDate, search]);

  const summary = useMemo(() => {
    let total = 0;
    let count = 0;
    for (const s of filteredSales) {
      if (s.status !== 'completed') continue;
      count += 1;
      total += Number(s.totalAmount || 0);
    }
    return { total, count };
  }, [filteredSales]);

  const handleConfirmVoid = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (isReadOnlyInspect || !business || !user || !voidModalSale || voiding) return;
    setVoidError(null);
    if (!voidReason.trim()) {
      showToast('Enter a reason for voiding this receipt.', 'error');
      return;
    }
    setVoiding(true);
    try {
      await voidSaleTransaction({
        businessId: business.id,
        sale: voidModalSale,
        reason: voidReason.trim(),
        actorUid: user.uid,
        actorName: member?.name || user.email || 'Staff',
        productsMap,
        customer: customers.find((c) => c.id === voidModalSale.customerId) || null,
        timezone: business.settings.businessTimezone,
      });
      showToast(`Sale ${voidModalSale.receiptNumber} voided and stock restored.`, 'success');
      setVoidModalSale(null);
      setVoidReason('');
      if (detailSale?.id === voidModalSale.id) setDetailSale(null);
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: isManagerOrOwner || permissions.voidSales,
        actionLabel: 'void sale',
        requiredPermission: 'voidSales',
        route: 'sales-history-void',
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Could not void sale.',
      });
      setVoidError(errState);
      showToast(errState.message, 'error');
    } finally {
      setVoiding(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Summary */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            {canViewAll ? 'Sales History & Receipts' : 'My Sales & Receipts'}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Search receipts, download PDFs, reprint thermal slips, or void completed sales.
          </p>
        </div>

        <div className="flex items-center gap-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-4 py-2.5 text-xs">
          <div>
            <span className="text-slate-500">Receipts: </span>
            <strong className="font-mono tabular-nums">{summary.count}</strong>
          </div>
          <div className="h-4 w-px bg-slate-200 dark:bg-slate-800" />
          <div>
            <span className="text-slate-500">Total: </span>
            <strong className="font-mono tabular-nums text-blue-900 dark:text-blue-400">
              {formatKES(summary.total)}
            </strong>
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search receipt #, item, M-Pesa ref, cashier..."
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-10 pr-4 py-2.5 text-sm min-h-[42px]"
          />
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
          {(
            [
              { id: 'today', label: 'Today' },
              { id: '7d', label: '7 Days' },
              { id: '30d', label: '30 Days' },
              { id: 'all', label: 'All' },
              { id: 'custom', label: 'Custom' },
            ] as const
          ).map((d) => (
            <button
              key={d.id}
              type="button"
              onClick={() => setDateRange(d.id)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg ${
                dateRange === d.id
                  ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {d.label}
            </button>
          ))}
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'all' | 'completed' | 'voided')}
          className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold min-h-[42px]"
        >
          <option value="all">All Statuses</option>
          <option value="completed">Completed</option>
          <option value="voided">Voided</option>
        </select>
      </div>

      {dateRange === 'custom' && (
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-500 font-semibold">From</span>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
            />
          </div>
          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-500 font-semibold">To</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
            />
          </div>
        </div>
      )}

      {/* Sales Table / Empty State */}
      {filteredSales.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-10 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-blue-50 dark:bg-blue-950/40 text-blue-900 dark:text-blue-400 flex items-center justify-center mx-auto">
            <Receipt className="w-6 h-6" />
          </div>
          <div className="max-w-md mx-auto space-y-1">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              No sales match this filter
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Completed POS sales and receipts for this branch will appear here immediately, including sales recorded offline.
            </p>
          </div>
          {onGoToPOS && permissions.makeSales && (
            <button
              type="button"
              onClick={onGoToPOS}
              className="inline-flex items-center gap-1.5 rounded-xl bg-green-600 hover:bg-green-700 text-white px-4 py-2.5 text-xs font-semibold min-h-[42px]"
            >
              <ShoppingBag className="w-4 h-4" />
              Make Your First Sale
            </button>
          )}
        </div>
      ) : (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                <tr>
                  <th className="py-3 px-4">Receipt #</th>
                  <th className="py-3 px-4">Date & Time</th>
                  <th className="py-3 px-4">Cashier</th>
                  <th className="py-3 px-4">Payment</th>
                  <th className="py-3 px-4 text-right">Items</th>
                  <th className="py-3 px-4 text-right">Total</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filteredSales.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-4 font-mono font-bold text-slate-900 dark:text-white">
                      {s.receiptNumber}
                    </td>
                    <td className="py-3 px-4 font-mono text-[11px] text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {new Date(s.clientTimestamp).toLocaleString('en-KE')}
                    </td>
                    <td className="py-3 px-4 text-slate-700 dark:text-slate-300">{s.cashierName}</td>
                    <td className="py-3 px-4 uppercase font-mono text-[11px]">
                      {s.paymentMethod}
                      {s.mpesaRef ? ` · ${s.mpesaRef}` : ''}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      {s.items.length}
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                      {formatKES(s.totalAmount)}
                    </td>
                    <td className="py-3 px-4">
                      {s.status === 'voided' ? (
                        <span className="text-red-600 font-semibold uppercase text-[11px]">Voided</span>
                      ) : (
                        <span className="text-green-600 font-semibold uppercase text-[11px]">Completed</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setDetailSale(s)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Eye className="w-3.5 h-3.5" /> View
                        </button>
                        <button
                          type="button"
                          onClick={() => setReceiptSale(s)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          <Receipt className="w-3.5 h-3.5" /> Reprint
                        </button>
                        {s.status === 'completed' && permissions.voidSales && !isReadOnlyInspect && (
                          <button
                            type="button"
                            onClick={() => {
                              setVoidModalSale(s);
                              setVoidReason('');
                            }}
                            className="inline-flex items-center gap-1 rounded-lg border border-red-200 dark:border-red-900 text-red-600 px-2.5 py-1.5 font-semibold hover:bg-red-50 dark:hover:bg-red-950/30"
                          >
                            <RotateCcw className="w-3.5 h-3.5" /> Void
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Sale Details Modal */}
      {detailSale && business && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 overflow-y-auto">
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 my-auto">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold font-mono text-slate-900 dark:text-white">
                  {detailSale.receiptNumber}
                </h3>
                <p className="text-xs text-slate-500">
                  {new Date(detailSale.clientTimestamp).toLocaleString('en-KE')} · Cashier: {detailSale.cashierName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailSale(null)}
                className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {detailSale.status === 'voided' && (
              <div className="rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 p-3 text-xs text-red-700 dark:text-red-300">
                <strong>VOIDED:</strong> {detailSale.voidReason || 'No reason provided'}
              </div>
            )}

            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-60 overflow-y-auto text-xs">
              {detailSale.items.map((item, idx) => (
                <div key={idx} className="py-2 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-white">{item.name}</div>
                    <div className="text-[11px] text-slate-500 font-mono">
                      {item.qty} {item.unit || 'pcs'} × {formatKES(item.unitPrice)}
                      {item.discount > 0 ? ` · Disc -${formatKES(item.discount)}` : ''}
                    </div>
                  </div>
                  <div className="font-mono font-bold tabular-nums">{formatKES(item.total)}</div>
                </div>
              ))}
            </div>

            <div className="border-t border-slate-100 dark:border-slate-800 pt-3 space-y-1 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500">Subtotal</span>
                <span className="font-mono">{formatKES(detailSale.subtotal)}</span>
              </div>
              {detailSale.discountTotal > 0 && (
                <div className="flex justify-between text-green-600">
                  <span>Discount</span>
                  <span className="font-mono">-{formatKES(detailSale.discountTotal)}</span>
                </div>
              )}
              {detailSale.vatAmount > 0 && (
                <div className="flex justify-between">
                  <span className="text-slate-500">VAT</span>
                  <span className="font-mono">{formatKES(detailSale.vatAmount)}</span>
                </div>
              )}
              <div className="flex justify-between text-sm font-bold pt-1">
                <span>Total</span>
                <span className="font-mono text-blue-900 dark:text-blue-400">
                  {formatKES(detailSale.totalAmount)}
                </span>
              </div>
              <div className="flex justify-between text-slate-500">
                <span>Payment ({detailSale.paymentMethod.toUpperCase()})</span>
                <span className="font-mono">
                  Paid {formatKES(detailSale.amountPaid)} · Change {formatKES(detailSale.changeGiven)}
                </span>
              </div>
              {canViewAll && (
                <div className="flex justify-between text-slate-500">
                  <span>Estimated Gross Profit</span>
                  <span className="font-mono text-green-600 font-semibold">
                    {formatKES(detailSale.profitTotal)}
                  </span>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() =>
                  exportReceiptPDF(
                    detailSale,
                    business,
                    currentBranch,
                    business.settings.paperSize || '80mm'
                  )
                }
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold"
              >
                <Download className="w-4 h-4" /> PDF
              </button>
              <button
                type="button"
                onClick={() => {
                  setReceiptSale(detailSale);
                  setDetailSale(null);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 text-white px-4 py-2 text-xs font-semibold"
              >
                <Receipt className="w-4 h-4" /> Reprint Receipt
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Inline Void Sale Modal */}
      {voidModalSale && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Void Receipt {voidModalSale.receiptNumber}
              </h3>
              <button type="button" onClick={() => setVoidModalSale(null)} className="text-xs text-slate-500">
                Close
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Voiding restores product stock and records an entry in the security audit log. Total:{' '}
              <strong className="font-mono">{formatKES(voidModalSale.totalAmount)}</strong>.
            </p>
            <form onSubmit={handleConfirmVoid} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Reason for Void</label>
                <input
                  type="text"
                  required
                  value={voidReason}
                  onChange={(e) => setVoidReason(e.target.value)}
                  placeholder="e.g. Wrong item / Customer cancelled"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <SaveErrorBanner
                error={voidError}
                retrying={voiding}
                onRetry={() => void handleConfirmVoid()}
                onDismiss={() => setVoidError(null)}
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setVoidError(null);
                    setVoidModalSale(null);
                  }}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={voiding}
                  className="rounded-xl bg-red-600 hover:bg-red-700 text-white px-4 py-2 text-xs font-semibold disabled:opacity-60"
                >
                  {voiding ? 'Voiding...' : 'Confirm Void'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {business && (
        <ReceiptModal
          sale={receiptSale}
          business={business}
          branch={currentBranch}
          onClose={() => setReceiptSale(null)}
        />
      )}
    </div>
  );
};
