import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  CreditCard,
  Edit3,
  Loader2,
  Package,
  Plus,
  Printer,
  Search,
  Sparkles,
  Ticket,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/Toast';
import { ReceiptModal } from '../components/ReceiptModal';
import {
  generateCyberVouchersBatch,
  recordWalletTopUp,
  saveCyberPackage,
  sellCyberPackageVoucher,
} from '../services/firestoreService';
import { exportCyberVouchersPDF } from '../utils/pdfExport';
import { SaveErrorBanner } from '../components/SaveErrorBanner';
import { handleSaveFailure, SaveErrorState } from '../utils/safeSave';
import {
  cyberPackageSchema,
  cyberVoucherBatchSchema,
  walletTopUpSchema,
} from '../utils/validation';
import {
  Customer,
  CyberPackage,
  CyberStationType,
  CyberVoucher,
  formatKES,
  PaperSize,
  Sale,
  WalletTransaction,
} from '../types';

const STATION_TYPES: CyberStationType[] = [
  'PC',
  'Gaming PC',
  'Printer',
  'Wi-Fi voucher point',
  'Other',
];

export const CyberPackagesVouchersPage: React.FC<{
  packages: CyberPackage[];
  vouchers: CyberVoucher[];
  customers: Customer[];
  walletTransactions: WalletTransaction[];
}> = ({ packages, vouchers, customers, walletTransactions }) => {
  const {
    user,
    userProfile,
    business,
    branches,
    activeBranchId,
    member,
    permissions,
    isReadOnlyInspect,
  } = useAuth();
  const { showToast } = useToast();

  const activeBranch = useMemo(
    () => branches.find((b) => b.id === activeBranchId) || branches[0],
    [branches, activeBranchId]
  );

  const isPrivilegedRole = member?.role === 'owner' || member?.role === 'manager';
  const canManageCyber =
    !isReadOnlyInspect && (isPrivilegedRole || Boolean(permissions.manageCyber));
  const canSell = !isReadOnlyInspect && (isPrivilegedRole || permissions.makeSales);
  const canWalletTopUp =
    !isReadOnlyInspect &&
    (isPrivilegedRole ||
      permissions.manageCustomers ||
      permissions.makeSales ||
      Boolean(permissions.runSessions));
  const walletEnabled = Boolean(business?.settings.cyberWalletEnabled);

  const [tab, setTab] = useState<'packages' | 'vouchers' | 'wallet'>('packages');
  const [pageError, setPageError] = useState<SaveErrorState | null>(null);
  const [pkgError, setPkgError] = useState<SaveErrorState | null>(null);
  const [batchError, setBatchError] = useState<SaveErrorState | null>(null);
  const [sellError, setSellError] = useState<SaveErrorState | null>(null);
  const [topUpError, setTopUpError] = useState<SaveErrorState | null>(null);

  // Package Add/Edit Modal
  const [pkgModalOpen, setPkgModalOpen] = useState(false);
  const [editingPkg, setEditingPkg] = useState<CyberPackage | null>(null);
  const [pkgName, setPkgName] = useState('');
  const [pkgMinutes, setPkgMinutes] = useState('60');
  const [pkgPrice, setPkgPrice] = useState('50');
  const [pkgValidityDays, setPkgValidityDays] = useState('1');
  const [pkgIsDailyPass, setPkgIsDailyPass] = useState(false);
  const [pkgStationTypes, setPkgStationTypes] = useState<string[]>(['PC']);
  const [pkgActive, setPkgActive] = useState(true);
  const [savingPkg, setSavingPkg] = useState(false);

  // Batch Voucher Generator Modal
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [batchPkgId, setBatchPkgId] = useState('');
  const [batchQty, setBatchQty] = useState('10');
  const [batchPrefix, setBatchPrefix] = useState(business?.settings.cyberVoucherPrefix || 'CYB');
  const [generatingBatch, setGeneratingBatch] = useState(false);

  // Sell Package / Voucher Modal
  const [sellModalOpen, setSellModalOpen] = useState(false);
  const [sellPkg, setSellPkg] = useState<CyberPackage | null>(null);
  const [sellExistingVoucher, setSellExistingVoucher] = useState<CyberVoucher | null>(null);
  const [sellCustomerId, setSellCustomerId] = useState('');
  const [sellPaymentMethod, setSellPaymentMethod] = useState<Sale['paymentMethod']>('cash');
  const [sellMpesaRef, setSellMpesaRef] = useState('');
  const [selling, setSelling] = useState(false);

  // Issued Voucher + Receipt
  const [issuedVoucher, setIssuedVoucher] = useState<CyberVoucher | null>(null);
  const [receiptSale, setReceiptSale] = useState<Sale | null>(null);

  // Vouchers Filter & Selection
  const [voucherSearch, setVoucherSearch] = useState('');
  const [voucherStatusFilter, setVoucherStatusFilter] = useState<'all' | CyberVoucher['status']>('all');
  const [selectedVoucherIds, setSelectedVoucherIds] = useState<string[]>([]);
  const [voucherPaperSize, setVoucherPaperSize] = useState<PaperSize>('A4');

  // Wallet Tab
  const [walletSearch, setWalletSearch] = useState('');
  const [topUpModalCustomer, setTopUpModalCustomer] = useState<Customer | null>(null);
  const [topUpAmount, setTopUpAmount] = useState('200');
  const [topUpMethod, setTopUpMethod] = useState<'cash' | 'mpesa' | 'card'>('cash');
  const [topUpRef, setTopUpRef] = useState('');
  const [topUpNotes, setTopUpNotes] = useState('');
  const [savingTopUp, setSavingTopUp] = useState(false);

  const actorName = member?.name || userProfile?.name || user?.email || 'Staff';
  const branchIndex = useMemo(() => {
    if (!activeBranch) return 0;
    const idx = branches.findIndex((b) => b.id === activeBranch.id);
    return idx >= 0 ? idx : 0;
  }, [branches, activeBranch]);

  const activeCustomers = useMemo(
    () => customers.filter((c) => c.active !== false),
    [customers]
  );

  const filteredVouchers = useMemo(() => {
    const q = voucherSearch.trim().toLowerCase();
    const now = Date.now();
    return vouchers.filter((v) => {
      const isExpired =
        v.status === 'expired' ||
        (v.status !== 'used' && v.expiresAt && new Date(v.expiresAt).getTime() < now);
      const effectiveStatus = isExpired ? 'expired' : v.status;
      if (voucherStatusFilter !== 'all' && effectiveStatus !== voucherStatusFilter) return false;
      if (!q) return true;
      return (
        v.code.toLowerCase().includes(q) ||
        v.packageName.toLowerCase().includes(q) ||
        v.customerName.toLowerCase().includes(q)
      );
    });
  }, [vouchers, voucherSearch, voucherStatusFilter]);

  const voucherCounts = useMemo(() => {
    const now = Date.now();
    let available = 0;
    let sold = 0;
    let used = 0;
    let expired = 0;
    for (const v of vouchers) {
      const isExpired =
        v.status === 'expired' ||
        (v.status !== 'used' && v.expiresAt && new Date(v.expiresAt).getTime() < now);
      if (isExpired) expired++;
      else if (v.status === 'available') available++;
      else if (v.status === 'sold') sold++;
      else if (v.status === 'used') used++;
    }
    return { available, sold, used, expired, total: vouchers.length };
  }, [vouchers]);

  const filteredWalletCustomers = useMemo(() => {
    const q = walletSearch.trim().toLowerCase();
    return activeCustomers
      .filter((c) => {
        if (!q) return true;
        return c.name.toLowerCase().includes(q) || c.phone.toLowerCase().includes(q);
      })
      .sort((a, b) => Number(b.prepaidWalletBalance || 0) - Number(a.prepaidWalletBalance || 0));
  }, [activeCustomers, walletSearch]);

  const openNewPkg = () => {
    if (!canManageCyber) return;
    setEditingPkg(null);
    setPkgName('');
    setPkgMinutes('60');
    setPkgPrice('50');
    setPkgValidityDays('1');
    setPkgIsDailyPass(false);
    setPkgStationTypes(['PC', 'Wi-Fi voucher point']);
    setPkgActive(true);
    setPkgModalOpen(true);
  };

  const openEditPkg = (pkg: CyberPackage) => {
    if (!canManageCyber) return;
    setEditingPkg(pkg);
    setPkgName(pkg.name);
    setPkgMinutes(String(pkg.minutes));
    setPkgPrice(String(pkg.price));
    setPkgValidityDays(String(pkg.validityDays));
    setPkgIsDailyPass(Boolean(pkg.isDailyPass));
    setPkgStationTypes(pkg.stationTypesAllowed || []);
    setPkgActive(pkg.active !== false);
    setPkgModalOpen(true);
  };

  const toggleStationTypeAllowed = (type: string) => {
    setPkgStationTypes((prev) =>
      prev.includes(type) ? prev.filter((t) => t !== type) : [...prev, type]
    );
  };

  const handleSavePkg = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!business || savingPkg || !canManageCyber) return;
    const parsed = cyberPackageSchema.safeParse({
      name: pkgName,
      minutes: pkgMinutes,
      price: pkgPrice,
      validityDays: pkgValidityDays,
      isDailyPass: pkgIsDailyPass,
      stationTypesAllowed: pkgStationTypes,
    });
    if (!parsed.success) {
      showToast(parsed.error.issues[0]?.message || 'Check package details.', 'error');
      return;
    }
    setSavingPkg(true);
    setPkgError(null);
    try {
      await saveCyberPackage(
        business.id,
        {
          id: editingPkg?.id,
          name: parsed.data.name,
          minutes: parsed.data.minutes,
          price: parsed.data.price,
          validityDays: parsed.data.validityDays,
          isDailyPass: parsed.data.isDailyPass,
          stationTypesAllowed: parsed.data.stationTypesAllowed,
          active: pkgActive,
        },
        { isUpdate: Boolean(editingPkg) }
      );
      showToast(editingPkg ? 'Package updated' : 'Prepaid package added', 'success');
      setPkgModalOpen(false);
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManageCyber,
        actionLabel: 'save cyber packages',
        requiredPermission: 'manageCyber',
        route: 'cyber-packages-save',
        path: `businesses/${business.id}/cyberPackages`,
        uid: user?.uid,
        member,
        business,
        fallbackMessage: 'Could not save package.',
      });
      setPkgError(errState);
      showToast(errState.message, 'error');
    } finally {
      setSavingPkg(false);
    }
  };

  const handleTogglePkgActive = async (pkg: CyberPackage) => {
    if (!business || !canManageCyber) return;
    setPageError(null);
    try {
      await saveCyberPackage(
        business.id,
        {
          id: pkg.id,
          name: pkg.name,
          minutes: pkg.minutes,
          price: pkg.price,
          validityDays: pkg.validityDays,
          isDailyPass: pkg.isDailyPass,
          stationTypesAllowed: pkg.stationTypesAllowed,
          active: !pkg.active,
        },
        { isUpdate: true }
      );
      showToast(pkg.active ? `${pkg.name} paused` : `${pkg.name} activated`, 'info');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManageCyber,
        actionLabel: 'update cyber packages',
        requiredPermission: 'manageCyber',
        route: 'cyber-packages-toggle',
        path: `businesses/${business.id}/cyberPackages/${pkg.id}`,
        uid: user?.uid,
        member,
        business,
        fallbackMessage: 'Could not update package.',
      });
      setPageError(errState);
      showToast(errState.message, 'error');
    }
  };

  const openBatchGenerator = () => {
    if (!canManageCyber) return;
    const firstActive = packages.find((p) => p.active !== false) || packages[0];
    setBatchPkgId(firstActive?.id || '');
    setBatchQty('10');
    setBatchPrefix(business?.settings.cyberVoucherPrefix || 'CYB');
    setBatchModalOpen(true);
  };

  const handleGenerateBatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!business || !activeBranch || !user || generatingBatch || !canManageCyber) return;
    const parsed = cyberVoucherBatchSchema.safeParse({
      packageId: batchPkgId,
      quantity: batchQty,
      prefix: batchPrefix,
    });
    if (!parsed.success) {
      showToast(parsed.error.issues[0]?.message || 'Invalid voucher batch settings.', 'error');
      return;
    }
    const pkg = packages.find((p) => p.id === parsed.data.packageId);
    if (!pkg) {
      showToast('Select a valid package.', 'error');
      return;
    }
    setGeneratingBatch(true);
    setBatchError(null);
    try {
      const created = await generateCyberVouchersBatch({
        businessId: business.id,
        branchId: activeBranch.id,
        pkg,
        quantity: parsed.data.quantity,
        prefix: parsed.data.prefix,
        actorUid: user.uid,
      });
      showToast(`Generated ${created.length} voucher codes`, 'success');
      setBatchModalOpen(false);
      setTab('vouchers');
      setSelectedVoucherIds(created.map((v) => v.id));
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManageCyber,
        actionLabel: 'generate vouchers',
        requiredPermission: 'manageCyber',
        route: 'cyber-vouchers-batch',
        path: `businesses/${business.id}/cyberVouchers`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Could not generate vouchers.',
      });
      setBatchError(errState);
      showToast(errState.message, 'error');
    } finally {
      setGeneratingBatch(false);
    }
  };

  const openSellPackage = (pkg: CyberPackage, existingVoucher?: CyberVoucher) => {
    if (!canSell) {
      showToast('You need the Make Sales permission to sell packages.', 'error');
      return;
    }
    setSellPkg(pkg);
    setSellExistingVoucher(existingVoucher || null);
    setSellCustomerId('');
    setSellPaymentMethod('cash');
    setSellMpesaRef('');
    setSellModalOpen(true);
  };

  const handleSellSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!business || !activeBranch || !user || !sellPkg || selling || !canSell) return;

    const selectedCust = customers.find((c) => c.id === sellCustomerId) || null;
    if (sellPaymentMethod === 'mpesa' && !sellMpesaRef.trim()) {
      showToast('Enter the M-Pesa confirmation code or phone reference.', 'error');
      return;
    }
    if (sellPaymentMethod === 'credit') {
      if (!selectedCust) {
        showToast('Select a registered customer for Credit payment.', 'error');
        return;
      }
      const limit = Number(selectedCust.creditLimit || 0);
      if (limit > 0 && Number(selectedCust.creditBalance || 0) + sellPkg.price > limit) {
        showToast('Customer credit limit would be exceeded.', 'error');
        return;
      }
    }
    if (sellPaymentMethod === 'wallet') {
      if (!selectedCust) {
        showToast('Select a registered customer to pay from Prepaid Wallet.', 'error');
        return;
      }
      if (Number(selectedCust.prepaidWalletBalance || 0) < sellPkg.price) {
        showToast(
          `Insufficient wallet balance (${formatKES(Number(selectedCust.prepaidWalletBalance || 0))}).`,
          'error'
        );
        return;
      }
    }

    setSelling(true);
    setSellError(null);
    try {
      const { sale, voucher } = await sellCyberPackageVoucher({
        businessId: business.id,
        branchId: activeBranch.id,
        pkg: sellPkg,
        voucher: sellExistingVoucher,
        prefix: business.settings.cyberVoucherPrefix || 'CYB',
        paymentMethod: sellPaymentMethod,
        mpesaRef: sellMpesaRef,
        customer: selectedCust,
        branch: activeBranch,
        branchIndex,
        actorUid: user.uid,
        actorName,
      });
      setSellModalOpen(false);
      setIssuedVoucher(voucher);
      setReceiptSale(sale);
      showToast(`Sold ${sellPkg.name} — Voucher ${voucher.code}`, 'success');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canSell,
        actionLabel: 'sell cyber packages',
        requiredPermission: 'makeSales',
        route: 'cyber-package-sell',
        path: `businesses/${business.id}/sales`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Could not complete package sale.',
      });
      setSellError(errState);
      showToast(errState.message, 'error');
    } finally {
      setSelling(false);
    }
  };

  const handlePrintSelectedVouchers = () => {
    if (!business) return;
    const list =
      selectedVoucherIds.length > 0
        ? vouchers.filter((v) => selectedVoucherIds.includes(v.id))
        : filteredVouchers;
    if (list.length === 0) {
      showToast('No vouchers selected or matching current filter to print.', 'info');
      return;
    }
    exportCyberVouchersPDF(list, business, voucherPaperSize);
    showToast(`Downloaded ${list.length} voucher(s) as ${voucherPaperSize} PDF`, 'success');
  };

  const toggleSelectVoucher = (id: string) => {
    setSelectedVoucherIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleTopUpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!business || !activeBranch || !user || !topUpModalCustomer || savingTopUp || !canWalletTopUp) return;
    const parsed = walletTopUpSchema.safeParse({
      amount: topUpAmount,
      method: topUpMethod,
      reference: topUpRef,
      notes: topUpNotes,
    });
    if (!parsed.success) {
      showToast(parsed.error.issues[0]?.message || 'Enter a valid top-up amount.', 'error');
      return;
    }
    if (parsed.data.method === 'mpesa' && !parsed.data.reference.trim()) {
      showToast('Enter the M-Pesa transaction code.', 'error');
      return;
    }

    setSavingTopUp(true);
    setTopUpError(null);
    try {
      const nextBal = await recordWalletTopUp({
        businessId: business.id,
        branchId: activeBranch.id,
        customer: topUpModalCustomer,
        amount: parsed.data.amount,
        method: parsed.data.method,
        reference: parsed.data.reference,
        notes: parsed.data.notes,
        actorUid: user.uid,
        actorName,
      });
      showToast(
        `Topped up ${topUpModalCustomer.name} (+${formatKES(parsed.data.amount)}). New balance: ${formatKES(nextBal)}`,
        'success'
      );
      setTopUpModalCustomer(null);
      setTopUpAmount('200');
      setTopUpRef('');
      setTopUpNotes('');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canWalletTopUp,
        actionLabel: 'top up customer wallet',
        requiredPermission: 'manageCustomers',
        route: 'cyber-wallet-topup',
        path: `businesses/${business.id}/customers/${topUpModalCustomer.id}`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Could not record wallet top-up.',
      });
      setTopUpError(errState);
      showToast(errState.message, 'error');
    } finally {
      setSavingTopUp(false);
    }
  };

  return (
    <div className="space-y-5">
      <SaveErrorBanner error={pageError} onDismiss={() => setPageError(null)} />
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Prepaid Packages, Wi-Fi Vouchers & Customer Wallet
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Sell timed internet bundles, daily passes, printable voucher codes, and manage customer prepaid cyber balances.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canManageCyber && (
            <>
              <button
                type="button"
                onClick={openBatchGenerator}
                disabled={packages.length === 0}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[42px] disabled:opacity-50"
              >
                <Sparkles className="w-4 h-4 text-green-600" />
                Generate Voucher Batch
              </button>
              <button
                type="button"
                onClick={openNewPkg}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-4 py-2.5 text-xs font-semibold min-h-[42px]"
              >
                <Plus className="w-4 h-4" />
                New Package
              </button>
            </>
          )}
        </div>
      </div>

      {/* Sub-Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
        <button
          type="button"
          onClick={() => setTab('packages')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold min-h-[40px] transition-colors ${
            tab === 'packages'
              ? 'bg-blue-900 text-white'
              : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
          }`}
        >
          <Package className="w-4 h-4" />
          Packages & Daily Passes ({packages.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('vouchers')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold min-h-[40px] transition-colors ${
            tab === 'vouchers'
              ? 'bg-blue-900 text-white'
              : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
          }`}
        >
          <Ticket className="w-4 h-4" />
          Wi-Fi & Time Vouchers ({voucherCounts.available} avail / {voucherCounts.total})
        </button>
        <button
          type="button"
          onClick={() => setTab('wallet')}
          className={`inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold min-h-[40px] transition-colors ${
            tab === 'wallet'
              ? 'bg-blue-900 text-white'
              : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300'
          }`}
        >
          <Wallet className="w-4 h-4" />
          Customer Prepaid Wallet
        </button>
      </div>

      {/* Recently Sold Voucher Banner */}
      {issuedVoucher && (
        <div className="rounded-2xl border border-green-300 dark:border-green-800 bg-green-50 dark:bg-green-950/30 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-green-600 text-white flex items-center justify-center shrink-0">
              <Ticket className="w-5 h-5" />
            </div>
            <div>
              <div className="text-xs font-semibold text-green-800 dark:text-green-300">
                Voucher Issued ({issuedVoucher.packageName})
              </div>
              <div className="text-lg font-mono font-bold text-slate-900 dark:text-white tracking-wider">
                {issuedVoucher.code}
              </div>
              <div className="text-[11px] text-slate-600 dark:text-slate-400">
                {issuedVoucher.minutes} mins · Customer: {issuedVoucher.customerName} · Valid {issuedVoucher.validityDays}d
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {business && (
              <button
                type="button"
                onClick={() => exportCyberVouchersPDF([issuedVoucher], business, '80mm')}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 text-white px-3.5 py-2 text-xs font-semibold min-h-[40px]"
              >
                <Printer className="w-4 h-4" />
                Print Voucher Slip (80mm)
              </button>
            )}
            <button
              type="button"
              onClick={() => setIssuedVoucher(null)}
              className="p-2 rounded-lg text-slate-500 hover:bg-white/70 dark:hover:bg-slate-800"
              aria-label="Dismiss voucher banner"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* TAB 1: PACKAGES */}
      {tab === 'packages' && (
        <div className="space-y-4">
          {packages.length === 0 ? (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-10 text-center space-y-3">
              <Package className="w-10 h-10 text-blue-900 dark:text-blue-400 mx-auto" />
              <div className="text-sm font-bold text-slate-900 dark:text-white">
                No prepaid packages yet
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                Create bundles such as 30 Mins (KES 30), 1 Hour (KES 50), 3 Hours (KES 140), or Full-Day Pass (KES 250).
              </p>
              {canManageCyber && (
                <button
                  type="button"
                  onClick={openNewPkg}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 text-white px-4 py-2.5 text-xs font-semibold min-h-[42px]"
                >
                  <Plus className="w-4 h-4" />
                  Create First Package
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {packages.map((pkg) => (
                <div
                  key={pkg.id}
                  className={`rounded-2xl border p-4 bg-white dark:bg-slate-900 flex flex-col justify-between gap-4 ${
                    pkg.active === false
                      ? 'border-slate-200 dark:border-slate-800 opacity-65'
                      : pkg.isDailyPass
                      ? 'border-green-300 dark:border-green-800'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="text-sm font-bold text-slate-900 dark:text-white">
                          {pkg.name}
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {pkg.isDailyPass ? 'Daily Pass · ' : 'Prepaid Bundle · '}
                          Valid {pkg.validityDays} day{pkg.validityDays === 1 ? '' : 's'}
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                          pkg.active === false
                            ? 'bg-slate-100 dark:bg-slate-800 text-slate-500'
                            : 'bg-green-100 dark:bg-green-950/60 text-green-700 dark:text-green-400'
                        }`}
                      >
                        {pkg.active === false ? 'Paused' : 'Active'}
                      </span>
                    </div>

                    <div className="flex items-baseline justify-between pt-1">
                      <div className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                        <Clock className="w-3.5 h-3.5 text-blue-900 dark:text-blue-400" />
                        <span className="font-semibold">
                          {pkg.minutes >= 60
                            ? `${(pkg.minutes / 60).toFixed(pkg.minutes % 60 === 0 ? 0 : 1)} hr${pkg.minutes === 60 ? '' : 's'} (${pkg.minutes}m)`
                            : `${pkg.minutes} mins`}
                        </span>
                      </div>
                      <div className="text-lg font-extrabold font-mono text-blue-900 dark:text-blue-400 tabular-nums">
                        {formatKES(pkg.price)}
                      </div>
                    </div>

                    {pkg.stationTypesAllowed && pkg.stationTypesAllowed.length > 0 && (
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        Stations: {pkg.stationTypesAllowed.join(', ')}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    {canSell && pkg.active !== false && (
                      <button
                        type="button"
                        onClick={() => openSellPackage(pkg)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-green-600 hover:bg-green-700 text-white px-3 py-2.5 text-xs font-semibold min-h-[42px]"
                      >
                        <Ticket className="w-4 h-4" />
                        Sell & Issue Voucher
                      </button>
                    )}
                    {canManageCyber && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditPkg(pkg)}
                          className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[40px]"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleTogglePkgActive(pkg)}
                          className="rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[40px]"
                        >
                          {pkg.active === false ? 'Enable' : 'Pause'}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: VOUCHERS */}
      {tab === 'vouchers' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[240px]">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={voucherSearch}
                  onChange={(e) => setVoucherSearch(e.target.value)}
                  placeholder="Search voucher code, package, customer..."
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-10 pr-4 py-2.5 text-sm min-h-[42px]"
                />
              </div>
              <div className="flex items-center gap-1 overflow-x-auto">
                {(['all', 'available', 'sold', 'used', 'expired'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setVoucherStatusFilter(st)}
                    className={`px-3 py-2 rounded-xl text-xs font-semibold capitalize whitespace-nowrap min-h-[38px] ${
                      voucherStatusFilter === st
                        ? 'bg-blue-900 text-white'
                        : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={voucherPaperSize}
                onChange={(e) => setVoucherPaperSize(e.target.value as PaperSize)}
                aria-label="Voucher print paper size"
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold min-h-[40px]"
              >
                <option value="A4">A4 Voucher Sheet (3-col)</option>
                <option value="80mm">80mm Thermal Slips</option>
                <option value="58mm">58mm Thermal Slips</option>
              </select>
              <button
                type="button"
                onClick={handlePrintSelectedVouchers}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-4 py-2 text-xs font-semibold min-h-[40px]"
              >
                <Printer className="w-4 h-4" />
                Print PDF ({selectedVoucherIds.length > 0 ? selectedVoucherIds.length : filteredVouchers.length})
              </button>
              {selectedVoucherIds.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelectedVoucherIds([])}
                  className="text-xs font-semibold text-slate-500 underline px-2"
                >
                  Clear ({selectedVoucherIds.length})
                </button>
              )}
            </div>
          </div>

          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                  <tr>
                    <th className="py-3 px-3 w-8">
                      <input
                        type="checkbox"
                        aria-label="Select all visible vouchers"
                        checked={
                          filteredVouchers.length > 0 &&
                          filteredVouchers.every((v) => selectedVoucherIds.includes(v.id))
                        }
                        onChange={(e) =>
                          setSelectedVoucherIds(
                            e.target.checked ? filteredVouchers.map((v) => v.id) : []
                          )
                        }
                      />
                    </th>
                    <th className="py-3 px-3">Voucher Code</th>
                    <th className="py-3 px-3">Package</th>
                    <th className="py-3 px-3 text-right">Time</th>
                    <th className="py-3 px-3 text-right">Price</th>
                    <th className="py-3 px-3">Status</th>
                    <th className="py-3 px-3">Customer / Expires</th>
                    <th className="py-3 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {filteredVouchers.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-slate-500">
                        No vouchers found. Generate a voucher batch or sell a package above.
                      </td>
                    </tr>
                  ) : (
                    filteredVouchers.map((v) => {
                      const isExpired =
                        v.status === 'expired' ||
                        (v.status !== 'used' && v.expiresAt && new Date(v.expiresAt).getTime() < Date.now());
                      const statusLabel = isExpired ? 'expired' : v.status;
                      const matchedPkg = packages.find((p) => p.id === v.packageId);

                      return (
                        <tr key={v.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="py-3 px-3">
                            <input
                              type="checkbox"
                              checked={selectedVoucherIds.includes(v.id)}
                              onChange={() => toggleSelectVoucher(v.id)}
                              aria-label={`Select voucher ${v.code}`}
                            />
                          </td>
                          <td className="py-3 px-3 font-mono font-bold text-slate-900 dark:text-white tracking-wider">
                            {v.code}
                          </td>
                          <td className="py-3 px-3 font-medium">{v.packageName}</td>
                          <td className="py-3 px-3 text-right font-mono">{v.minutes}m</td>
                          <td className="py-3 px-3 text-right font-mono font-semibold tabular-nums">
                            {formatKES(v.price)}
                          </td>
                          <td className="py-3 px-3">
                            <span
                              className={`inline-flex px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                                statusLabel === 'available'
                                  ? 'bg-blue-100 dark:bg-blue-950 text-blue-900 dark:text-blue-300'
                                  : statusLabel === 'sold'
                                  ? 'bg-green-100 dark:bg-green-950 text-green-700 dark:text-green-400'
                                  : statusLabel === 'used'
                                  ? 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                                  : 'bg-red-100 dark:bg-red-950 text-red-700 dark:text-red-400'
                              }`}
                            >
                              {statusLabel}
                            </span>
                          </td>
                          <td className="py-3 px-3 text-slate-500 dark:text-slate-400">
                            <div>{v.customerName || '-'}</div>
                            {v.expiresAt && (
                              <div className="text-[10px]">
                                Exp {new Date(v.expiresAt).toLocaleDateString('en-KE')}
                              </div>
                            )}
                          </td>
                          <td className="py-3 px-3 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              {statusLabel === 'available' && canSell && matchedPkg && (
                                <button
                                  type="button"
                                  onClick={() => openSellPackage(matchedPkg, v)}
                                  className="rounded-lg bg-green-600 hover:bg-green-700 text-white px-2.5 py-1.5 text-[11px] font-semibold"
                                >
                                  Sell
                                </button>
                              )}
                              {business && (
                                <button
                                  type="button"
                                  onClick={() => exportCyberVouchersPDF([v], business, '80mm')}
                                  className="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-[11px] font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                                >
                                  PDF
                                </button>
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
        </div>
      )}

      {/* TAB 3: PREPAID WALLET */}
      {tab === 'wallet' && (
        <div className="space-y-4">
          {!walletEnabled && (
            <div className="rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-4 text-xs text-amber-900 dark:text-amber-200">
              Customer Prepaid Wallet is currently switched <strong>OFF</strong> for checkout in Settings. The owner can switch it on under <strong>Settings &gt; Modules &amp; Cyber Cafe</strong> to let regulars pay sessions and packages directly from wallet credit.
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Customer Balances */}
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Customer Wallet Balances
                </h3>
                <span className="text-xs font-mono font-bold text-green-600">
                  Total:{' '}
                  {formatKES(
                    activeCustomers.reduce(
                      (s, c) => s + Number(c.prepaidWalletBalance || 0),
                      0
                    )
                  )}
                </span>
              </div>

              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={walletSearch}
                  onChange={(e) => setWalletSearch(e.target.value)}
                  placeholder="Search customer name or phone..."
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3 py-2 text-xs min-h-[40px]"
                />
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[420px] overflow-y-auto">
                {filteredWalletCustomers.length === 0 ? (
                  <div className="py-8 text-center text-xs text-slate-500">
                    No customers match your search. Add customers in Customers &amp; Debts.
                  </div>
                ) : (
                  filteredWalletCustomers.map((c) => (
                    <div key={c.id} className="py-3 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
                          {c.name}
                        </div>
                        <div className="text-[11px] text-slate-500">{c.phone}</div>
                      </div>
                      <div className="flex items-center gap-3 shrink-0">
                        <div className="text-right">
                          <div className="text-xs font-mono font-bold text-blue-900 dark:text-blue-400 tabular-nums">
                            {formatKES(Number(c.prepaidWalletBalance || 0))}
                          </div>
                          <div className="text-[10px] text-slate-400">Wallet</div>
                        </div>
                        {canWalletTopUp && (
                          <button
                            type="button"
                            onClick={() => {
                              setTopUpModalCustomer(c);
                              setTopUpAmount('200');
                              setTopUpMethod('cash');
                              setTopUpRef('');
                              setTopUpNotes('');
                            }}
                            className="rounded-xl bg-green-600 hover:bg-green-700 text-white px-3 py-2 text-xs font-semibold min-h-[36px]"
                          >
                            + Top Up
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Wallet Ledger */}
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Recent Wallet Transactions
              </h3>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-[470px] overflow-y-auto">
                {walletTransactions.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-500">
                    No wallet top-ups or redemptions recorded yet.
                  </div>
                ) : (
                  walletTransactions.slice(0, 60).map((tx) => {
                    const isTopUp = tx.type === 'topup' || tx.type === 'refund';
                    return (
                      <div key={tx.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 dark:text-white truncate">
                            {tx.customerName}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {isTopUp ? 'Top-up' : 'Spent'} · {tx.method.toUpperCase()}
                            {tx.reference ? ` (${tx.reference})` : ''} · {tx.recordedByName}
                          </div>
                          {tx.notes && (
                            <div className="text-[10px] text-slate-400 truncate">{tx.notes}</div>
                          )}
                        </div>
                        <div className="text-right shrink-0">
                          <div
                            className={`font-mono font-bold tabular-nums ${
                              isTopUp ? 'text-green-600' : 'text-blue-900 dark:text-blue-400'
                            }`}
                          >
                            {isTopUp ? '+' : '-'}
                            {formatKES(tx.amount)}
                          </div>
                          <div className="text-[10px] text-slate-400 font-mono">
                            Bal: {formatKES(tx.balanceAfter)}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: ADD / EDIT PACKAGE */}
      {pkgModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 my-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {editingPkg ? 'Edit Cyber Package' : 'Create Prepaid Package'}
              </h3>
              <button
                type="button"
                onClick={() => setPkgModalOpen(false)}
                className="text-xs text-slate-500"
              >
                Close
              </button>
            </div>
            <form onSubmit={handleSavePkg} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Package Name</label>
                <input
                  type="text"
                  required
                  value={pkgName}
                  onChange={(e) => setPkgName(e.target.value)}
                  placeholder="e.g. 1 Hour Browse / Full-Day Pass"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-xs font-semibold mb-1">Minutes</label>
                  <input
                    type="number"
                    min={5}
                    required
                    value={pkgMinutes}
                    onChange={(e) => setPkgMinutes(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Price (KES)</label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={pkgPrice}
                    onChange={(e) => setPkgPrice(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Valid Days</label>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    required
                    value={pkgValidityDays}
                    onChange={(e) => setPkgValidityDays(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1.5">
                  Station Types Allowed
                </label>
                <div className="flex flex-wrap gap-1.5">
                  {STATION_TYPES.map((t) => {
                    const checked = pkgStationTypes.includes(t);
                    return (
                      <button
                        key={t}
                        type="button"
                        onClick={() => toggleStationTypeAllowed(t)}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border ${
                          checked
                            ? 'bg-blue-900 border-blue-900 text-white'
                            : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {t}
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs font-semibold">
                <input
                  type="checkbox"
                  checked={pkgIsDailyPass}
                  onChange={(e) => setPkgIsDailyPass(e.target.checked)}
                />
                Mark as Daily Unlimited / Full-Day Pass
              </label>

              <label className="flex items-center gap-2 text-xs font-semibold">
                <input
                  type="checkbox"
                  checked={pkgActive}
                  onChange={(e) => setPkgActive(e.target.checked)}
                />
                Active (available for attendants to sell)
              </label>

              <SaveErrorBanner error={pkgError} onDismiss={() => setPkgError(null)} />
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPkgModalOpen(false)}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingPkg}
                  className="rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-5 py-2 text-xs font-semibold min-h-[40px] disabled:opacity-60"
                >
                  {savingPkg ? 'Saving...' : 'Save Package'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: GENERATE VOUCHER BATCH */}
      {batchModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Generate Wi-Fi / Time Vouchers Batch
              </h3>
              <button
                type="button"
                onClick={() => setBatchModalOpen(false)}
                className="text-xs text-slate-500"
              >
                Close
              </button>
            </div>
            <form onSubmit={handleGenerateBatch} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Package</label>
                <select
                  value={batchPkgId}
                  onChange={(e) => setBatchPkgId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  {packages.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({p.minutes}m · {formatKES(p.price)})
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Quantity (max 100)</label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    required
                    value={batchQty}
                    onChange={(e) => setBatchQty(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Code Prefix</label>
                  <input
                    type="text"
                    required
                    maxLength={10}
                    value={batchPrefix}
                    onChange={(e) => setBatchPrefix(e.target.value.toUpperCase())}
                    placeholder="CYB"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono uppercase"
                  />
                </div>
              </div>
              <SaveErrorBanner error={batchError} onDismiss={() => setBatchError(null)} />
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setBatchModalOpen(false)}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={generatingBatch}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-green-600 hover:bg-green-700 text-white px-5 py-2 text-xs font-semibold min-h-[40px] disabled:opacity-60"
                >
                  {generatingBatch && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Generate Vouchers
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: SELL PACKAGE & ISSUE VOUCHER */}
      {sellModalOpen && sellPkg && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Sell Package: {sellPkg.name}
                </h3>
                <p className="text-xs text-slate-500">
                  {sellPkg.minutes} mins · {formatKES(sellPkg.price)}
                  {sellExistingVoucher ? ` · Voucher ${sellExistingVoucher.code}` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSellModalOpen(false)}
                className="text-xs text-slate-500"
              >
                Close
              </button>
            </div>

            <form onSubmit={handleSellSubmit} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Customer (Optional unless Credit/Wallet)</label>
                <select
                  value={sellCustomerId}
                  onChange={(e) => setSellCustomerId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  <option value="">Walk-in Customer</option>
                  {activeCustomers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.phone})
                      {walletEnabled ? ` · Wallet ${formatKES(Number(c.prepaidWalletBalance || 0))}` : ''}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1.5">Payment Method</label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'cash', label: 'Cash' },
                      { id: 'mpesa', label: 'M-Pesa' },
                      { id: 'card', label: 'Card' },
                      { id: 'credit', label: 'Credit' },
                      ...(walletEnabled ? [{ id: 'wallet', label: 'Wallet' }] : []),
                    ] as Array<{ id: Sale['paymentMethod']; label: string }>
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setSellPaymentMethod(m.id)}
                      className={`py-2.5 px-3 rounded-xl text-xs font-semibold border min-h-[42px] ${
                        sellPaymentMethod === m.id
                          ? 'bg-blue-900 border-blue-900 text-white'
                          : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {sellPaymentMethod === 'mpesa' && (
                <div>
                  <label className="block text-xs font-semibold mb-1">M-Pesa Reference</label>
                  <input
                    type="text"
                    required
                    value={sellMpesaRef}
                    onChange={(e) => setSellMpesaRef(e.target.value.toUpperCase())}
                    placeholder="e.g. UC48KL92MP"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono uppercase"
                  />
                </div>
              )}

              <div className="rounded-xl bg-slate-50 dark:bg-slate-950 p-3 flex items-center justify-between text-sm font-bold">
                <span>Total Due</span>
                <span className="font-mono text-green-600">{formatKES(sellPkg.price)}</span>
              </div>

              <SaveErrorBanner error={sellError} onDismiss={() => setSellError(null)} />
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setSellModalOpen(false)}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={selling}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-green-600 hover:bg-green-700 text-white px-5 py-2.5 text-xs font-semibold min-h-[42px] disabled:opacity-60"
                >
                  {selling ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                  Confirm & Issue Voucher
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: WALLET TOP-UP */}
      {topUpModalCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Top Up Prepaid Wallet
                </h3>
                <p className="text-xs text-slate-500">
                  {topUpModalCustomer.name} · Current:{' '}
                  {formatKES(Number(topUpModalCustomer.prepaidWalletBalance || 0))}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTopUpModalCustomer(null)}
                className="text-xs text-slate-500"
              >
                Close
              </button>
            </div>
            <form onSubmit={handleTopUpSubmit} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Top-Up Amount (KES)</label>
                <input
                  type="number"
                  min={1}
                  required
                  value={topUpAmount}
                  onChange={(e) => setTopUpAmount(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Method</label>
                <div className="grid grid-cols-3 gap-2">
                  {(['cash', 'mpesa', 'card'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setTopUpMethod(m)}
                      className={`py-2 rounded-xl text-xs font-semibold border uppercase ${
                        topUpMethod === m
                          ? 'bg-blue-900 border-blue-900 text-white'
                          : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      <CreditCard className="w-3.5 h-3.5 inline mr-1" />
                      {m}
                    </button>
                  ))}
                </div>
              </div>
              {topUpMethod === 'mpesa' && (
                <div>
                  <label className="block text-xs font-semibold mb-1">M-Pesa Code</label>
                  <input
                    type="text"
                    required
                    value={topUpRef}
                    onChange={(e) => setTopUpRef(e.target.value.toUpperCase())}
                    placeholder="e.g. UC48KL92MP"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono uppercase"
                  />
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold mb-1">Notes (Optional)</label>
                <input
                  type="text"
                  value={topUpNotes}
                  onChange={(e) => setTopUpNotes(e.target.value)}
                  placeholder="Prepaid cyber deposit"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <SaveErrorBanner error={topUpError} onDismiss={() => setTopUpError(null)} />
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setTopUpModalCustomer(null)}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingTopUp}
                  className="rounded-xl bg-green-600 hover:bg-green-700 text-white px-5 py-2 text-xs font-semibold min-h-[40px] disabled:opacity-60"
                >
                  {savingTopUp ? 'Saving...' : 'Record Top-Up'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* RECEIPT MODAL */}
      {business && (
        <ReceiptModal
          sale={receiptSale}
          business={business}
          branch={activeBranch}
          onClose={() => setReceiptSale(null)}
        />
      )}
    </div>
  );
};
