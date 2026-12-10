import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardList,
  CreditCard,
  Download,
  FileText,
  PackageCheck,
  Plus,
  Search,
  Send,
  Trash2,
  Truck,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/Toast';
import { SaveErrorBanner } from '../components/SaveErrorBanner';
import {
  createPurchaseOrder,
  receivePurchaseOrder,
  recordSupplierPayment,
  saveSupplier,
  updatePurchaseOrderStatus,
} from '../services/firestoreService';
import {
  exportPurchaseOrderPDF,
  exportSupplierStatementPDF,
  exportSupplierVoucherPDF,
} from '../utils/pdfExport';
import { handleSaveFailure, SaveErrorState } from '../utils/safeSave';
import { supplierPaymentSchema, supplierSchema } from '../utils/validation';
import {
  formatKES,
  Product,
  Purchase,
  PurchaseItem,
  PurchaseStatus,
  Supplier,
  SupplierPayment,
} from '../types';

function statusBadge(status: PurchaseStatus): { label: string; cls: string } {
  switch (status) {
    case 'draft':
      return { label: 'Draft', cls: 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300' };
    case 'sent':
    case 'ordered':
      return { label: 'Sent / Ordered', cls: 'bg-blue-100 dark:bg-blue-900/30 text-blue-800 dark:text-blue-300' };
    case 'partially_received':
    case 'partial':
      return {
        label: 'Partial Receipt',
        cls: 'bg-amber-100 dark:bg-amber-900/30 text-amber-800 dark:text-amber-300',
      };
    case 'received':
    case 'paid':
      return {
        label: 'Received',
        cls: 'bg-green-100 dark:bg-green-900/30 text-green-800 dark:text-green-300',
      };
    case 'cancelled':
      return { label: 'Cancelled', cls: 'bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-300' };
  }
}

export const SuppliersPage: React.FC<{
  suppliers: Supplier[];
  purchases: Purchase[];
  supplierPayments?: SupplierPayment[];
  products: Product[];
}> = ({ suppliers, purchases, supplierPayments = [], products }) => {
  const {
    business,
    branches,
    activeBranchId,
    user,
    member,
    permissions,
    isReadOnlyInspect,
    adminViewBusinessId,
  } = useAuth();
  const { showToast } = useToast();

  const isManagerOrOwner =
    member?.role === 'owner' || member?.role === 'manager' || !!adminViewBusinessId;
  const canManageSuppliers =
    !isReadOnlyInspect &&
    Boolean(member?.role === 'owner' || member?.role === 'manager' || permissions.manageSuppliers);
  const canEditPrices =
    !isReadOnlyInspect &&
    Boolean(member?.role === 'owner' || member?.role === 'manager' || permissions.editPrices);
  const activeBranch = useMemo(
    () => branches.find((b) => b.id === activeBranchId),
    [branches, activeBranchId]
  );

  const [pageError, setPageError] = useState<SaveErrorState | null>(null);

  const [tab, setTab] = useState<'suppliers' | 'orders' | 'payables'>('suppliers');
  const [search, setSearch] = useState('');

  // Add/Edit Supplier modal
  const [supModal, setSupModal] = useState(false);
  const [editing, setEditing] = useState<Supplier | null>(null);
  const [name, setName] = useState('');
  const [contactPerson, setContactPerson] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [location, setLocation] = useState('');
  const [productsSupplied, setProductsSupplied] = useState('');
  const [paymentTerms, setPaymentTerms] = useState('');
  const [notes, setNotes] = useState('');
  const [supActive, setSupActive] = useState(true);
  const [savingSup, setSavingSup] = useState(false);
  const [supError, setSupError] = useState<SaveErrorState | null>(null);

  // Create PO / Direct Purchase modal
  const [poModal, setPoModal] = useState(false);
  const [poMode, setPoMode] = useState<'po' | 'direct'>('po');
  const [poInitialStatus, setPoInitialStatus] = useState<'draft' | 'sent'>('sent');
  const [poSupplierId, setPoSupplierId] = useState('');
  const [poProductId, setPoProductId] = useState('');
  const [poQty, setPoQty] = useState('10');
  const [poUnitCost, setPoUnitCost] = useState('');
  const [poItems, setPoItems] = useState<PurchaseItem[]>([]);
  const [poExpectedDate, setPoExpectedDate] = useState('');
  const [poAmountPaid, setPoAmountPaid] = useState('0');
  const [poNotes, setPoNotes] = useState('');
  const [poUpdateBuyingPrice, setPoUpdateBuyingPrice] = useState(false);
  const [savingPo, setSavingPo] = useState(false);
  const [poError, setPoError] = useState<SaveErrorState | null>(null);

  // Receive Goods Modal
  const [receivePo, setReceivePo] = useState<Purchase | null>(null);
  const [receiveLines, setReceiveLines] = useState<
    Array<{ productId: string; productName: string; ordered: number; prevReceived: number; receiveNowQty: number; unitCost: number }>
  >([]);
  const [receivePaidNow, setReceivePaidNow] = useState('0');
  const [receiveUpdateCost, setReceiveUpdateCost] = useState(false);
  const [receivingSaving, setReceivingSaving] = useState(false);
  const [receiveError, setReceiveError] = useState<SaveErrorState | null>(null);

  // Cancel PO confirm modal
  const [cancelPoTarget, setCancelPoTarget] = useState<Purchase | null>(null);

  // Pay Supplier Modal
  const [paySupplier, setPaySupplier] = useState<Supplier | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<'cash' | 'mpesa' | 'bank'>('mpesa');
  const [payReference, setPayReference] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [payingSaving, setPayingSaving] = useState(false);
  const [payError, setPayError] = useState<SaveErrorState | null>(null);

  const branchProducts = useMemo(
    () => products.filter((p) => p.branchId === activeBranchId && p.active),
    [products, activeBranchId]
  );

  const productsMap = useMemo(() => {
    const m = new Map<string, Product>();
    for (const p of branchProducts) m.set(p.id, p);
    return m;
  }, [branchProducts]);

  const branchPurchases = useMemo(
    () => purchases.filter((p) => p.branchId === activeBranchId),
    [purchases, activeBranchId]
  );

  const totalPayables = useMemo(
    () => suppliers.reduce((sum, s) => sum + Number(s.balanceOwed || 0), 0),
    [suppliers]
  );

  const filteredSuppliers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return suppliers;
    return suppliers.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        (s.contactPerson || '').toLowerCase().includes(q) ||
        s.phone.toLowerCase().includes(q) ||
        (s.productsSupplied || '').toLowerCase().includes(q)
    );
  }, [suppliers, search]);

  const openSupModal = (s?: Supplier) => {
    if (!canManageSuppliers) return;
    setEditing(s || null);
    setName(s?.name || '');
    setContactPerson(s?.contactPerson || '');
    setPhone(s?.phone || '');
    setEmail(s?.email || '');
    setLocation(s?.location || '');
    setProductsSupplied(s?.productsSupplied || '');
    setPaymentTerms(s?.paymentTerms || '');
    setNotes(s?.notes || '');
    setSupActive(s?.active !== false);
    setSupError(null);
    setSupModal(true);
  };

  const handleSaveSupplier = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!business || savingSup || !canManageSuppliers) return;
    setSupError(null);
    const parsed = supplierSchema.safeParse({
      name,
      contactPerson,
      phone,
      email,
      location,
      productsSupplied,
      paymentTerms,
      notes,
    });
    if (!parsed.success) {
      showToast(parsed.error.issues[0]?.message || 'Check supplier details', 'error');
      return;
    }
    setSavingSup(true);
    try {
      await saveSupplier(
        business.id,
        {
          id: editing?.id,
          ...parsed.data,
          balanceOwed: editing?.balanceOwed ?? 0,
          active: supActive,
        },
        { isUpdate: Boolean(editing) }
      );
      showToast(editing ? 'Supplier updated' : 'Supplier added', 'success');
      setSupModal(false);
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManageSuppliers,
        actionLabel: editing ? 'update supplier' : 'add supplier',
        requiredPermission: 'manageSuppliers',
        route: 'suppliers-save',
        uid: user?.uid,
        member,
        business,
        fallbackMessage: 'Failed to save supplier',
      });
      setSupError(errState);
      showToast(errState.message, 'error');
    } finally {
      setSavingSup(false);
    }
  };

  const addPoLine = () => {
    const prod = productsMap.get(poProductId);
    if (!prod) return;
    const qty = Math.max(1, Number(poQty) || 1);
    const cost = poUnitCost !== '' ? Math.max(0, Number(poUnitCost)) : prod.buyingPrice;
    setPoItems((prev) => {
      const existing = prev.findIndex((i) => i.productId === prod.id);
      if (existing >= 0) {
        const updated = [...prev];
        const nextQty = updated[existing].qty + qty;
        updated[existing] = {
          ...updated[existing],
          qty: nextQty,
          unitCost: cost,
          total: nextQty * cost,
        };
        return updated;
      }
      return [
        ...prev,
        {
          productId: prod.id,
          productName: prod.name,
          qty,
          receivedQty: 0,
          unitCost: cost,
          total: qty * cost,
        },
      ];
    });
    setPoProductId('');
    setPoUnitCost('');
    setPoQty('10');
  };

  const handleCreatePO = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!business || !activeBranchId || !user || savingPo || !canManageSuppliers) return;
    setPoError(null);
    const sup = suppliers.find((s) => s.id === poSupplierId);
    if (!sup || poItems.length === 0) {
      showToast('Select a supplier and add at least one product line', 'error');
      return;
    }
    const totalAmount = poItems.reduce((sum, i) => sum + i.total, 0);
    const amountPaid = poMode === 'direct' ? Math.max(0, Number(poAmountPaid) || 0) : 0;
    const status: PurchaseStatus =
      poMode === 'direct' ? 'received' : poInitialStatus;

    setSavingPo(true);
    try {
      await createPurchaseOrder({
        businessId: business.id,
        purchase: {
          branchId: activeBranchId,
          supplierId: sup.id,
          supplierName: sup.name,
          poNumber: `PO-${Date.now().toString().slice(-6)}`,
          items: poItems,
          totalAmount,
          amountPaid,
          status,
          notes: poNotes.trim(),
          expectedDate: poMode === 'po' ? poExpectedDate : '',
          receivedDate: poMode === 'direct' ? new Date().toISOString().slice(0, 10) : '',
          updateBuyingPrices: poMode === 'direct' && canEditPrices ? poUpdateBuyingPrice : false,
        },
        productsMap,
        actorUid: user.uid,
        actorName: member?.name || user.email || 'Staff',
      });
      showToast(
        poMode === 'direct' ? 'Direct purchase stocked & recorded' : `Purchase Order saved (${status})`,
        'success'
      );
      setPoModal(false);
      setPoItems([]);
      setPoAmountPaid('0');
      setPoNotes('');
      setPoExpectedDate('');
      setPoUpdateBuyingPrice(false);
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManageSuppliers,
        actionLabel: 'save purchase order',
        requiredPermission: 'manageSuppliers',
        route: 'suppliers-create-po',
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Failed to save purchase order',
      });
      setPoError(errState);
      showToast(errState.message, 'error');
    } finally {
      setSavingPo(false);
    }
  };

  const openReceiveModal = (po: Purchase) => {
    if (!canManageSuppliers) return;
    setReceivePo(po);
    setReceiveError(null);
    setReceiveLines(
      po.items.map((item) => {
        const prev = Number(item.receivedQty ?? 0);
        const rem = Math.max(0, Number(item.qty) - prev);
        return {
          productId: item.productId,
          productName: item.productName,
          ordered: Number(item.qty),
          prevReceived: prev,
          receiveNowQty: rem,
          unitCost: Number(item.unitCost),
        };
      })
    );
    setReceivePaidNow('0');
    setReceiveUpdateCost(false);
  };

  const handleConfirmReceive = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!business || !user || !receivePo || receivingSaving || !canManageSuppliers) return;
    setReceiveError(null);
    if (receiveLines.every((l) => l.receiveNowQty <= 0)) {
      showToast('Enter at least 1 unit to receive', 'error');
      return;
    }
    setReceivingSaving(true);
    try {
      await receivePurchaseOrder({
        businessId: business.id,
        purchase: receivePo,
        productsMap,
        actorUid: user.uid,
        actorName: member?.name || user.email || 'Staff',
        receivedLines: receiveLines.map((l) => ({
          productId: l.productId,
          receiveNowQty: l.receiveNowQty,
          unitCost: l.unitCost,
        })),
        amountPaidNow: Number(receivePaidNow || 0),
        updateBuyingPrices: canEditPrices ? receiveUpdateCost : false,
      });
      showToast(`Goods received for ${receivePo.poNumber} — inventory updated!`, 'success');
      setReceivePo(null);
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManageSuppliers,
        actionLabel: 'receive purchase order goods',
        requiredPermission: 'manageSuppliers',
        route: 'suppliers-receive-po',
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Failed to receive goods',
      });
      setReceiveError(errState);
      showToast(errState.message, 'error');
    } finally {
      setReceivingSaving(false);
    }
  };

  const handleMarkSent = async (po: Purchase) => {
    if (!business || !user || !canManageSuppliers) return;
    setPageError(null);
    try {
      await updatePurchaseOrderStatus({
        businessId: business.id,
        purchase: po,
        status: 'sent',
        actorUid: user.uid,
        actorName: member?.name || user.email || 'Staff',
      });
      showToast(`${po.poNumber} marked as Sent`, 'success');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManageSuppliers,
        actionLabel: 'update purchase order status',
        requiredPermission: 'manageSuppliers',
        route: 'suppliers-mark-sent',
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Could not update PO status',
      });
      setPageError(errState);
      showToast(errState.message, 'error');
    }
  };

  const handleConfirmCancelPo = async () => {
    if (!business || !user || !cancelPoTarget || !canManageSuppliers) return;
    setPageError(null);
    try {
      await updatePurchaseOrderStatus({
        businessId: business.id,
        purchase: cancelPoTarget,
        status: 'cancelled',
        actorUid: user.uid,
        actorName: member?.name || user.email || 'Staff',
      });
      showToast(`${cancelPoTarget.poNumber} cancelled`, 'info');
      setCancelPoTarget(null);
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManageSuppliers,
        actionLabel: 'cancel purchase order',
        requiredPermission: 'manageSuppliers',
        route: 'suppliers-cancel-po',
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Could not cancel PO',
      });
      setPageError(errState);
      showToast(errState.message, 'error');
    }
  };

  const handleRecordSupplierPayment = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!business || !user || !paySupplier || payingSaving || !canManageSuppliers) return;
    setPayError(null);
    const parsed = supplierPaymentSchema.safeParse({
      amount: Number(payAmount || 0),
      method: payMethod,
      reference: payReference,
      notes: payNotes,
    });
    if (!parsed.success) {
      showToast(parsed.error.issues[0]?.message || 'Check payment details', 'error');
      return;
    }
    if (parsed.data.amount > Number(paySupplier.balanceOwed || 0)) {
      showToast('Payment exceeds balance owed to supplier', 'error');
      return;
    }

    setPayingSaving(true);
    try {
      const res = await recordSupplierPayment({
        businessId: business.id,
        branchId: activeBranchId,
        supplier: paySupplier,
        amount: parsed.data.amount,
        method: parsed.data.method,
        reference: parsed.data.reference.toUpperCase(),
        notes: parsed.data.notes,
        recordedBy: user.uid,
        recordedByName: member?.name || user.email || 'Staff',
        timezone: business.settings.businessTimezone,
      });
      exportSupplierVoucherPDF({
        payment: res.payment,
        previousBalance: res.previousBalance,
        newBalance: res.newBalance,
        business,
      });
      showToast(`Paid ${paySupplier.name} & downloaded Payment Voucher`, 'success');
      setPaySupplier(null);
      setPayAmount('');
      setPayReference('');
      setPayNotes('');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManageSuppliers,
        actionLabel: 'record supplier payment',
        requiredPermission: 'manageSuppliers',
        route: 'suppliers-payment',
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Failed to record supplier payment',
      });
      setPayError(errState);
      showToast(errState.message, 'error');
    } finally {
      setPayingSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
          <button
            onClick={() => setTab('suppliers')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg ${
              tab === 'suppliers' ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Suppliers ({suppliers.length})
          </button>
          <button
            onClick={() => setTab('orders')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg ${
              tab === 'orders' ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Purchase Orders ({branchPurchases.length})
          </button>
          <button
            onClick={() => setTab('payables')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg ${
              tab === 'payables' ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Payables ({formatKES(totalPayables)})
          </button>
        </div>

        {canManageSuppliers && (
          <div className="flex items-center gap-2">
            <button
              onClick={() => openSupModal()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-semibold min-h-[40px]"
            >
              <Plus className="w-4 h-4" /> Add Supplier
            </button>
            <button
              onClick={() => {
                setPoItems([]);
                setPoError(null);
                setPoModal(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-4 py-2 text-xs font-semibold min-h-[40px]"
            >
              <ClipboardList className="w-4 h-4" /> New Purchase / PO
            </button>
          </div>
        )}
      </div>

      <SaveErrorBanner error={pageError} onDismiss={() => setPageError(null)} />

      {tab === 'suppliers' && (
        <>
          <div className="relative max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search suppliers by name, contact person, phone or goods..."
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-10 pr-4 py-2.5 text-sm"
            />
          </div>

          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                  <tr>
                    <th className="py-3 px-4">Supplier</th>
                    <th className="py-3 px-4">Contact & Terms</th>
                    <th className="py-3 px-4">Goods Supplied</th>
                    <th className="py-3 px-4 text-right">Balance Owed</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredSuppliers.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-10 text-center text-slate-500">
                        {suppliers.length === 0 ? (
                          <div className="space-y-3">
                            <p>No suppliers registered yet.</p>
                            {canManageSuppliers && (
                              <button
                                onClick={() => openSupModal()}
                                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 text-white px-4 py-2 text-xs font-semibold"
                              >
                                <Plus className="w-4 h-4" /> Add your first supplier
                              </button>
                            )}
                          </div>
                        ) : (
                          'No suppliers match your search.'
                        )}
                      </td>
                    </tr>
                  ) : (
                    filteredSuppliers.map((s) => (
                      <tr key={s.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                            {s.name}
                            {s.active === false && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-600">
                                Inactive
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500">{s.location || '-'}</div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-mono">{s.phone}</div>
                          <div className="text-[11px] text-slate-500">
                            {s.contactPerson || 'Primary'} {s.paymentTerms ? `· ${s.paymentTerms}` : ''}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-slate-600 dark:text-slate-400">
                          {s.productsSupplied || '-'}
                        </td>
                        <td className="py-3 px-4 text-right font-mono font-bold text-amber-600">
                          {formatKES(s.balanceOwed)}
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {canManageSuppliers && Number(s.balanceOwed || 0) > 0 && (
                              <button
                                onClick={() => {
                                  setPaySupplier(s);
                                  setPayAmount(String(s.balanceOwed));
                                  setPayReference('');
                                  setPayNotes('');
                                }}
                                className="inline-flex items-center gap-1 rounded-lg bg-green-600 text-white px-2.5 py-1.5 font-semibold"
                              >
                                <CreditCard className="w-3.5 h-3.5" /> Pay
                              </button>
                            )}
                            {business && (
                              <button
                                onClick={() =>
                                  exportSupplierStatementPDF({
                                    supplier: s,
                                    business,
                                    purchases,
                                    payments: supplierPayments,
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 font-semibold"
                                title="Supplier Statement PDF"
                              >
                                <FileText className="w-3.5 h-3.5" /> Statement
                              </button>
                            )}
                            {canManageSuppliers && (
                              <button
                                onClick={() => openSupModal(s)}
                                className="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 font-semibold"
                              >
                                Edit
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {tab === 'orders' && (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                <tr>
                  <th className="py-3 px-4">PO #</th>
                  <th className="py-3 px-4">Supplier</th>
                  <th className="py-3 px-4">Items</th>
                  <th className="py-3 px-4 text-right">Total</th>
                  <th className="py-3 px-4 text-right">Paid</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {branchPurchases.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-10 text-center text-slate-500">
                      No purchase orders created for this branch yet.
                    </td>
                  </tr>
                ) : (
                  branchPurchases.map((po) => {
                    const badge = statusBadge(po.status);
                    const canSend = po.status === 'draft';
                    const canReceive =
                      po.status === 'sent' ||
                      po.status === 'partially_received' ||
                      po.status === 'ordered' ||
                      po.status === 'partial';
                    const canCancel = po.status === 'draft' || po.status === 'sent' || po.status === 'ordered';
                    const supObj = suppliers.find((s) => s.id === po.supplierId);
                    return (
                      <tr key={po.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                        <td className="py-3 px-4">
                          <div className="font-mono font-bold text-slate-900 dark:text-white">{po.poNumber}</div>
                          {po.expectedDate && (
                            <div className="text-[10px] text-slate-500">Exp: {po.expectedDate}</div>
                          )}
                        </td>
                        <td className="py-3 px-4 font-semibold">{po.supplierName}</td>
                        <td className="py-3 px-4 text-slate-500">{po.items.length} line(s)</td>
                        <td className="py-3 px-4 text-right font-mono">{formatKES(po.totalAmount)}</td>
                        <td className="py-3 px-4 text-right font-mono">{formatKES(po.amountPaid)}</td>
                        <td className="py-3 px-4">
                          <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${badge.cls}`}>
                            {badge.label}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            {business && (
                              <button
                                onClick={() =>
                                  exportPurchaseOrderPDF({
                                    purchase: po,
                                    supplier: supObj,
                                    business,
                                    branch: activeBranch,
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2 py-1.5 font-semibold"
                                title="Download PO PDF"
                              >
                                <Download className="w-3.5 h-3.5" /> PDF
                              </button>
                            )}
                            {canManageSuppliers && canSend && (
                              <button
                                onClick={() => void handleMarkSent(po)}
                                className="inline-flex items-center gap-1 rounded-lg bg-blue-900 text-white px-2.5 py-1.5 font-semibold"
                              >
                                <Send className="w-3.5 h-3.5" /> Send
                              </button>
                            )}
                            {canManageSuppliers && canReceive && (
                              <button
                                onClick={() => openReceiveModal(po)}
                                className="inline-flex items-center gap-1 rounded-lg bg-green-600 text-white px-2.5 py-1.5 font-semibold"
                              >
                                <Truck className="w-3.5 h-3.5" /> Receive
                              </button>
                            )}
                            {canManageSuppliers && canCancel && (
                              <button
                                onClick={() => setCancelPoTarget(po)}
                                className="inline-flex items-center gap-1 rounded-lg border border-red-200 dark:border-red-900 text-red-600 px-2 py-1.5 font-semibold"
                                title="Cancel PO"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                              </button>
                            )}
                            {(po.status === 'received' || po.status === 'paid') && (
                              <span className="inline-flex items-center gap-1 text-green-600 font-semibold px-1.5">
                                <CheckCircle2 className="w-3.5 h-3.5" /> Stocked
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'payables' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-xs text-slate-500">Total Supplier Payables Owed</div>
              <div className="text-xl font-bold font-mono text-amber-600 mt-1">{formatKES(totalPayables)}</div>
            </div>
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
              <div className="text-xs text-slate-500">Payment Vouchers Issued</div>
              <div className="text-xl font-bold font-mono text-blue-900 dark:text-blue-400 mt-1">
                {supplierPayments.length}
              </div>
            </div>
          </div>

          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 font-semibold text-xs text-slate-700 dark:text-slate-300">
              Supplier Payment Vouchers
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                  <tr>
                    <th className="py-3 px-4">Voucher #</th>
                    <th className="py-3 px-4">Supplier</th>
                    <th className="py-3 px-4">Method & Ref</th>
                    <th className="py-3 px-4">Recorded By</th>
                    <th className="py-3 px-4 text-right">Amount Paid</th>
                    <th className="py-3 px-4 text-right">Voucher PDF</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {supplierPayments.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-10 text-center text-slate-500">
                        No supplier payments recorded yet.
                      </td>
                    </tr>
                  ) : (
                    supplierPayments.map((pay) => (
                      <tr key={pay.id}>
                        <td className="py-3 px-4 font-mono font-bold">{pay.voucherNumber}</td>
                        <td className="py-3 px-4 font-semibold">{pay.supplierName}</td>
                        <td className="py-3 px-4 uppercase">
                          {pay.method} {pay.reference ? `(${pay.reference})` : ''}
                        </td>
                        <td className="py-3 px-4">{pay.recordedByName}</td>
                        <td className="py-3 px-4 text-right font-mono font-bold text-green-600">
                          {formatKES(pay.amount)}
                        </td>
                        <td className="py-3 px-4 text-right">
                          {business && (
                            <button
                              onClick={() => {
                                const sup = suppliers.find((s) => s.id === pay.supplierId);
                                const cur = Number(sup?.balanceOwed || 0);
                                exportSupplierVoucherPDF({
                                  payment: pay,
                                  previousBalance: cur + Number(pay.amount),
                                  newBalance: cur,
                                  business,
                                });
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 font-semibold"
                            >
                              <Download className="w-3.5 h-3.5" /> Voucher
                            </button>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Supplier Modal */}
      {supModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">{editing ? 'Edit Supplier' : 'Add Supplier'}</h3>
              <button onClick={() => setSupModal(false)} className="p-1 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveSupplier} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Supplier Business Name *</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Brookside Distributors"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Contact Person</label>
                  <input
                    type="text"
                    value={contactPerson}
                    onChange={(e) => setContactPerson(e.target.value)}
                    placeholder="e.g. Samuel Njoroge"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Phone *</label>
                  <input
                    type="tel"
                    required
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="0712345678"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Email</label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="orders@supplier.co.ke"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Location</label>
                  <input
                    type="text"
                    value={location}
                    onChange={(e) => setLocation(e.target.value)}
                    placeholder="e.g. Industrial Area, Nairobi"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Payment Terms</label>
                  <input
                    type="text"
                    value={paymentTerms}
                    onChange={(e) => setPaymentTerms(e.target.value)}
                    placeholder="e.g. Net 14 / Cash on Delivery"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Products Supplied</label>
                <input
                  type="text"
                  value={productsSupplied}
                  onChange={(e) => setProductsSupplied(e.target.value)}
                  placeholder="e.g. Sugar, Flour, Cooking Oil"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Notes</label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              {editing && (
                <label className="flex items-center gap-2 text-xs font-semibold">
                  <input type="checkbox" checked={supActive} onChange={(e) => setSupActive(e.target.checked)} />
                  Active Supplier
                </label>
              )}
              <SaveErrorBanner
                error={supError}
                retrying={savingSup}
                onRetry={() => void handleSaveSupplier()}
                onDismiss={() => setSupError(null)}
              />
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setSupModal(false)} className="px-3 py-2 text-xs">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingSup}
                  className="rounded-xl bg-blue-900 text-white px-4 py-2 text-xs font-semibold disabled:opacity-60"
                >
                  {savingSup ? 'Saving...' : 'Save Supplier'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* New Purchase Order / Direct Purchase Modal */}
      {poModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
          <div className="w-full max-w-xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">New Purchase Order / Direct Stock Receipt</h3>
              <button onClick={() => setPoModal(false)} className="p-1 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl text-xs font-semibold">
              <button
                type="button"
                onClick={() => setPoMode('po')}
                className={`py-2 rounded-lg ${
                  poMode === 'po' ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm' : 'text-slate-500'
                }`}
              >
                Purchase Order (PO)
              </button>
              <button
                type="button"
                onClick={() => setPoMode('direct')}
                className={`py-2 rounded-lg ${
                  poMode === 'direct' ? 'bg-white dark:bg-slate-900 text-green-700 dark:text-green-400 shadow-sm' : 'text-slate-500'
                }`}
              >
                Direct Purchase (+Stock Now)
              </button>
            </div>

            <form onSubmit={handleCreatePO} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Supplier *</label>
                  <select
                    required
                    value={poSupplierId}
                    onChange={(e) => setPoSupplierId(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  >
                    <option value="">Select Supplier...</option>
                    {suppliers
                      .filter((s) => s.active !== false)
                      .map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                  </select>
                </div>

                {poMode === 'po' ? (
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-xs font-semibold mb-1">Initial Status</label>
                      <select
                        value={poInitialStatus}
                        onChange={(e) => setPoInitialStatus(e.target.value as 'draft' | 'sent')}
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-sm"
                      >
                        <option value="sent">Sent</option>
                        <option value="draft">Draft</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">Expected Date</label>
                      <input
                        type="date"
                        value={poExpectedDate}
                        onChange={(e) => setPoExpectedDate(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs"
                      />
                    </div>
                  </div>
                ) : (
                  <div>
                    <label className="block text-xs font-semibold mb-1">Amount Paid Now (KES)</label>
                    <input
                      type="number"
                      min={0}
                      value={poAmountPaid}
                      onChange={(e) => setPoAmountPaid(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                    />
                  </div>
                )}
              </div>

              <div className="grid grid-cols-12 gap-2">
                <select
                  value={poProductId}
                  onChange={(e) => {
                    setPoProductId(e.target.value);
                    const p = productsMap.get(e.target.value);
                    if (p) setPoUnitCost(String(p.buyingPrice));
                  }}
                  className="col-span-6 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs"
                >
                  <option value="">Select branch product...</option>
                  {branchProducts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.stockQty} {p.unit})
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  min={1}
                  value={poQty}
                  onChange={(e) => setPoQty(e.target.value)}
                  placeholder="Qty"
                  className="col-span-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-2 text-xs font-mono"
                />
                <input
                  type="number"
                  min={0}
                  value={poUnitCost}
                  onChange={(e) => setPoUnitCost(e.target.value)}
                  placeholder="Unit Cost"
                  className="col-span-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-2 text-xs font-mono"
                />
                <button
                  type="button"
                  onClick={addPoLine}
                  className="col-span-2 rounded-xl bg-slate-900 dark:bg-slate-700 text-white text-xs font-semibold"
                >
                  Add
                </button>
              </div>

              {poItems.length > 0 && (
                <div className="rounded-xl bg-slate-50 dark:bg-slate-950 p-3 space-y-1.5 text-xs font-mono max-h-44 overflow-y-auto">
                  {poItems.map((i, idx) => (
                    <div key={i.productId} className="flex items-center justify-between gap-2">
                      <span>
                        {i.productName} x{i.qty} @ {formatKES(i.unitCost)}
                      </span>
                      <div className="flex items-center gap-2">
                        <span>{formatKES(i.total)}</span>
                        <button
                          type="button"
                          onClick={() => setPoItems((prev) => prev.filter((_, j) => j !== idx))}
                          className="text-red-500"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                  <div className="border-t border-slate-200 dark:border-slate-800 pt-1.5 font-bold flex justify-between">
                    <span>Total Order</span>
                    <span>{formatKES(poItems.reduce((s, i) => s + i.total, 0))}</span>
                  </div>
                </div>
              )}

              {poMode === 'direct' && (
                <label className="flex items-start gap-2 rounded-xl border border-slate-200 dark:border-slate-800 p-2.5 text-xs">
                  <input
                    type="checkbox"
                    disabled={!canEditPrices}
                    checked={canEditPrices ? poUpdateBuyingPrice : false}
                    onChange={(e) => setPoUpdateBuyingPrice(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    <strong className="block">Update product buying prices to received cost</strong>
                    {!canEditPrices && (
                      <span className="text-[11px] text-amber-600">
                        Requires Edit Prices permission to change catalog buying cost.
                      </span>
                    )}
                  </span>
                </label>
              )}

              <input
                type="text"
                value={poNotes}
                onChange={(e) => setPoNotes(e.target.value)}
                placeholder="Order notes / invoice number (optional)"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
              />

              <SaveErrorBanner
                error={poError}
                retrying={savingPo}
                onRetry={() => void handleCreatePO()}
                onDismiss={() => setPoError(null)}
              />
              <div className="flex justify-end gap-2 pt-1">
                <button type="button" onClick={() => setPoModal(false)} className="px-3 py-2 text-xs">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingPo}
                  className="rounded-xl bg-blue-900 text-white px-4 py-2 text-xs font-semibold disabled:opacity-60"
                >
                  {savingPo ? 'Saving...' : poMode === 'direct' ? 'Receive & Stock Now' : 'Save Purchase Order'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Goods Received Modal (Partial or Full) */}
      {receivePo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
          <div className="w-full max-w-xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold flex items-center gap-2">
                <PackageCheck className="w-5 h-5 text-green-600" />
                Receive Goods · {receivePo.poNumber}
              </h3>
              <button onClick={() => setReceivePo(null)} className="p-1 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Supplier: <strong>{receivePo.supplierName}</strong>. Enter quantities received now (supports partial deliveries).
            </p>
            <form onSubmit={handleConfirmReceive} className="space-y-3">
              <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800 text-xs">
                {receiveLines.map((line, idx) => {
                  const maxRem = Math.max(0, line.ordered - line.prevReceived);
                  return (
                    <div key={line.productId} className="py-2.5 grid grid-cols-12 items-center gap-2">
                      <div className="col-span-5">
                        <div className="font-semibold text-slate-900 dark:text-white">{line.productName}</div>
                        <div className="text-[11px] text-slate-500">
                          Ordered {line.ordered} · Received {line.prevReceived}
                        </div>
                      </div>
                      <div className="col-span-3">
                        <label className="block text-[10px] text-slate-400">Receive Now</label>
                        <input
                          type="number"
                          min={0}
                          max={maxRem}
                          value={line.receiveNowQty}
                          onChange={(e) => {
                            const v = Math.min(maxRem, Math.max(0, Number(e.target.value) || 0));
                            setReceiveLines((prev) => prev.map((r, j) => (j === idx ? { ...r, receiveNowQty: v } : r)));
                          }}
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 font-mono"
                        />
                      </div>
                      <div className="col-span-4">
                        <label className="block text-[10px] text-slate-400">Unit Cost (KES)</label>
                        <input
                          type="number"
                          min={0}
                          value={line.unitCost}
                          onChange={(e) => {
                            const c = Math.max(0, Number(e.target.value) || 0);
                            setReceiveLines((prev) => prev.map((r, j) => (j === idx ? { ...r, unitCost: c } : r)));
                          }}
                          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1.5 font-mono"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                <div>
                  <label className="block text-xs font-semibold mb-1">Amount Paid On Delivery (KES)</label>
                  <input
                    type="number"
                    min={0}
                    value={receivePaidNow}
                    onChange={(e) => setReceivePaidNow(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div className="flex items-end">
                  <div className="text-xs font-mono text-slate-600 dark:text-slate-300">
                    Value Received Now:{' '}
                    <strong className="text-slate-900 dark:text-white">
                      {formatKES(receiveLines.reduce((s, l) => s + l.receiveNowQty * l.unitCost, 0))}
                    </strong>
                  </div>
                </div>
              </div>

              <label className="flex items-start gap-2 rounded-xl border border-slate-200 dark:border-slate-800 p-2.5 text-xs">
                <input
                  type="checkbox"
                  disabled={!canEditPrices}
                  checked={canEditPrices ? receiveUpdateCost : false}
                  onChange={(e) => setReceiveUpdateCost(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  <strong className="block">Update product buying prices to received cost</strong>
                  {!canEditPrices && (
                    <span className="text-[11px] text-amber-600">
                      Requires Edit Prices permission to overwrite existing product buying prices.
                    </span>
                  )}
                </span>
              </label>

              <SaveErrorBanner
                error={receiveError}
                retrying={receivingSaving}
                onRetry={() => void handleConfirmReceive()}
                onDismiss={() => setReceiveError(null)}
              />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setReceivePo(null)} className="px-3 py-2 text-xs">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={receivingSaving}
                  className="rounded-xl bg-green-600 hover:bg-green-700 text-white px-4 py-2 text-xs font-semibold disabled:opacity-60"
                >
                  {receivingSaving ? 'Updating Stock...' : 'Confirm Goods Received'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Pay Supplier Modal */}
      {paySupplier && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Pay Supplier</h3>
              <button onClick={() => setPaySupplier(null)} className="p-1 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="rounded-xl bg-slate-50 dark:bg-slate-950 p-3 text-xs space-y-1">
              <div className="font-semibold text-slate-900 dark:text-white">{paySupplier.name}</div>
              <div className="text-slate-500">
                Balance Owed: <strong className="text-amber-600 font-mono">{formatKES(paySupplier.balanceOwed)}</strong>
              </div>
            </div>
            <form onSubmit={handleRecordSupplierPayment} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Amount Paying (KES)</label>
                <input
                  type="number"
                  required
                  min={1}
                  max={paySupplier.balanceOwed}
                  step="any"
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Method</label>
                <select
                  value={payMethod}
                  onChange={(e) => setPayMethod(e.target.value as 'cash' | 'mpesa' | 'bank')}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  <option value="mpesa">M-Pesa</option>
                  <option value="cash">Cash</option>
                  <option value="bank">Bank Transfer</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Reference / M-Pesa Code</label>
                <input
                  type="text"
                  value={payReference}
                  onChange={(e) => setPayReference(e.target.value.toUpperCase())}
                  placeholder="Optional ref or M-Pesa code"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Notes</label>
                <input
                  type="text"
                  value={payNotes}
                  onChange={(e) => setPayNotes(e.target.value)}
                  placeholder="Invoice / delivery note"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>
              <SaveErrorBanner
                error={payError}
                retrying={payingSaving}
                onRetry={() => void handleRecordSupplierPayment()}
                onDismiss={() => setPayError(null)}
              />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setPaySupplier(null)} className="px-3 py-2 text-xs">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={payingSaving}
                  className="rounded-xl bg-green-600 hover:bg-green-700 text-white px-4 py-2 text-xs font-semibold disabled:opacity-60"
                >
                  {payingSaving ? 'Saving...' : 'Pay & Download Voucher'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Cancel PO Confirmation Modal */}
      {cancelPoTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <h3 className="text-base font-bold text-red-600">Cancel Purchase Order?</h3>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Cancel <strong>{cancelPoTarget.poNumber}</strong> for <strong>{cancelPoTarget.supplierName}</strong>? This action will be logged.
            </p>
            <div className="flex justify-end gap-2">
              <button onClick={() => setCancelPoTarget(null)} className="px-3 py-2 text-xs">
                Keep Order
              </button>
              <button
                onClick={() => void handleConfirmCancelPo()}
                className="rounded-xl bg-red-600 text-white px-4 py-2 text-xs font-semibold"
              >
                Confirm Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
