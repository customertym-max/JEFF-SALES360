import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowRightLeft,
  ArrowUp,
  CheckCircle2,
  Clock,
  Layers,
  Loader2,
  Monitor,
  Pause,
  Play,
  Plus,
  Printer,
  Receipt,
  Settings2,
  ShoppingBag,
  Square,
  Sun,
  Ticket,
  User,
  Wallet,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useWakeLock } from '../hooks/useWakeLock';
import { useToast } from '../components/Toast';
import { ReceiptModal } from '../components/ReceiptModal';
import {
  adjustCyberSession,
  bulkCreateCyberStations,
  completeCyberSession,
  pauseCyberSession,
  reorderCyberStations,
  resumeCyberSession,
  saveCyberStation,
  setCyberStationStatus,
  settlePendingCyberSession,
  startCyberSession,
  transferCyberSession,
  updateCyberSessionExtras,
  voidCyberSession,
} from '../services/firestoreService';
import { computeSessionMetrics, formatDurationHMS } from '../utils/cyberBilling';
import { SaveErrorBanner } from '../components/SaveErrorBanner';
import { handleSaveFailure, SaveErrorState } from '../utils/safeSave';
import {
  bulkCyberStationsSchema,
  cyberStationSchema,
  sessionAdjustmentSchema,
} from '../utils/validation';
import {
  Customer,
  CyberBillingMode,
  CyberPackage,
  CyberService,
  CyberSession,
  CyberSessionServiceItem,
  CyberStation,
  CyberStationStatus,
  CyberStationType,
  CyberVoucher,
  formatKES,
  PaymentMethod,
  PaymentSplit,
  Product,
  Sale,
  SaleLineItem,
} from '../types';

type StationTab = 'board' | 'history' | 'manage';

const STATION_TYPES: CyberStationType[] = [
  'PC',
  'Gaming PC',
  'Printer',
  'Wi-Fi voucher point',
  'Other',
];

function statusBadgeStyle(status: CyberStationStatus): {
  card: string;
  badge: string;
  label: string;
} {
  switch (status) {
    case 'in_use':
      return {
        card: 'border-blue-300 dark:border-blue-800 bg-blue-50/40 dark:bg-blue-950/20',
        badge: 'bg-blue-900 text-white',
        label: 'IN USE',
      };
    case 'paused':
      return {
        card: 'border-amber-300 dark:border-amber-800 bg-amber-50/40 dark:bg-amber-950/20',
        badge: 'bg-amber-500 text-white',
        label: 'PAUSED',
      };
    case 'reserved':
      return {
        card: 'border-purple-300 dark:border-purple-800 bg-purple-50/40 dark:bg-purple-950/20',
        badge: 'bg-purple-600 text-white',
        label: 'RESERVED',
      };
    case 'offline':
      return {
        card: 'border-red-200 dark:border-red-900 bg-slate-100/70 dark:bg-slate-900/60 opacity-85',
        badge: 'bg-red-600 text-white',
        label: 'OFFLINE',
      };
    default:
      return {
        card: 'border-green-200 dark:border-green-900/70 bg-white dark:bg-slate-900',
        badge: 'bg-green-600 text-white',
        label: 'FREE',
      };
  }
}

export const CyberStationsPage: React.FC<{
  stations: CyberStation[];
  sessions: CyberSession[];
  services: CyberService[];
  products: Product[];
  customers: Customer[];
  packages: CyberPackage[];
  vouchers: CyberVoucher[];
  onNavigate: (tab: string) => void;
}> = ({
  stations,
  sessions,
  services,
  products,
  customers,
  packages,
  vouchers,
  onNavigate,
}) => {
  const {
    business,
    branches,
    activeBranchId,
    user,
    member,
    permissions,
    adminViewBusinessId,
    isReadOnlyInspect,
  } = useAuth();
  const { isSupported: wakeSupported, isActive: wakeActive, toggle: toggleWake } =
    useWakeLock('cyber-stations');
  const { showToast } = useToast();

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [tab, setTab] = useState<StationTab>('board');
  const [showInactiveStations, setShowInactiveStations] = useState(false);

  const [pageError, setPageError] = useState<SaveErrorState | null>(null);
  const [startError, setStartError] = useState<SaveErrorState | null>(null);
  const [extrasError, setExtrasError] = useState<SaveErrorState | null>(null);
  const [transferError, setTransferError] = useState<SaveErrorState | null>(null);
  const [adjustError, setAdjustError] = useState<SaveErrorState | null>(null);
  const [stopError, setStopError] = useState<SaveErrorState | null>(null);
  const [voidError, setVoidError] = useState<SaveErrorState | null>(null);
  const [stationError, setStationError] = useState<SaveErrorState | null>(null);
  const [bulkError, setBulkError] = useState<SaveErrorState | null>(null);

  // Start Session modal
  const [startStation, setStartStation] = useState<CyberStation | null>(null);
  const [startBillingMode, setStartBillingMode] = useState<CyberBillingMode>('per_hour');
  const [startCustId, setStartCustId] = useState('');
  const [startWalkIn, setStartWalkIn] = useState('');
  const [startCustSearch, setStartCustSearch] = useState('');
  const [startPackageId, setStartPackageId] = useState('');
  const [startVoucherCode, setStartVoucherCode] = useState('');
  const [startNotes, setStartNotes] = useState('');
  const [starting, setStarting] = useState(false);

  // Add service/item modal
  const [extrasSession, setExtrasSession] = useState<CyberSession | null>(null);
  const [extrasSearch, setExtrasSearch] = useState('');
  const [extrasSaving, setExtrasSaving] = useState(false);

  // Transfer station modal
  const [transferSession, setTransferSession] = useState<CyberSession | null>(null);
  const [transferTargetId, setTransferTargetId] = useState('');
  const [transferring, setTransferring] = useState(false);

  // Adjust / Waive modal
  const [adjustTarget, setAdjustTarget] = useState<CyberSession | null>(null);
  const [adjTimeCost, setAdjTimeCost] = useState('');
  const [adjDiscount, setAdjDiscount] = useState('0');
  const [adjReason, setAdjReason] = useState('');
  const [adjusting, setAdjusting] = useState(false);

  // Stop & Pay / Settle Pending modal
  const [stopTarget, setStopTarget] = useState<{
    session: CyberSession;
    isPendingSettle: boolean;
  } | null>(null);
  const [payMethod, setPayMethod] = useState<PaymentMethod>('cash');
  const [payCustomerId, setPayCustomerId] = useState('');
  const [payMpesaRef, setPayMpesaRef] = useState('');
  const [payTendered, setPayTendered] = useState('');
  const [payDiscount, setPayDiscount] = useState('0');
  const [payWaiveReason, setPayWaiveReason] = useState('');
  const [payCreditOverrideReason, setPayCreditOverrideReason] = useState('');
  const [paySplit, setPaySplit] = useState<PaymentSplit>({
    cash: 0,
    mpesa: 0,
    card: 0,
    credit: 0,
  });
  const [settling, setSettling] = useState(false);
  const [receiptSale, setReceiptSale] = useState<Sale | null>(null);

  // Void Session modal
  const [voidTarget, setVoidTarget] = useState<CyberSession | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voiding, setVoiding] = useState(false);

  // Manage Stations modals
  const [stationModalOpen, setStationModalOpen] = useState(false);
  const [editingStation, setEditingStation] = useState<CyberStation | null>(null);
  const [stName, setStName] = useState('');
  const [stType, setStType] = useState<CyberStationType>('PC');
  const [stRate, setStRate] = useState(String(business?.settings.cyberRatePerHour ?? 60));
  const [stMinCharge, setStMinCharge] = useState(String(business?.settings.cyberMinCharge ?? 20));
  const [stNotes, setStNotes] = useState('');
  const [stStatusEdit, setStStatusEdit] = useState<CyberStationStatus>('free');
  const [stSaving, setStSaving] = useState(false);

  // Bulk add modal
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkPrefix, setBulkPrefix] = useState('PC');
  const [bulkStart, setBulkStart] = useState('1');
  const [bulkEnd, setBulkEnd] = useState('10');
  const [bulkType, setBulkType] = useState<CyberStationType>('PC');
  const [bulkRate, setBulkRate] = useState(String(business?.settings.cyberRatePerHour ?? 60));
  const [bulkMin, setBulkMin] = useState(String(business?.settings.cyberMinCharge ?? 20));
  const [bulkSaving, setBulkSaving] = useState(false);

  const isManagerOrOwner =
    member?.role === 'owner' || member?.role === 'manager' || !!adminViewBusinessId;
  const isPrivilegedRole = member?.role === 'owner' || member?.role === 'manager';
  const canViewManageStations = isManagerOrOwner || Boolean(permissions.manageCyber);
  const canManageCyber =
    !isReadOnlyInspect && (isPrivilegedRole || Boolean(permissions.manageCyber));
  const canRunSessions =
    !isReadOnlyInspect &&
    (isPrivilegedRole || Boolean(permissions.runSessions) || Boolean(permissions.makeSales));
  const canGiveDiscounts =
    !isReadOnlyInspect && (isPrivilegedRole || Boolean(permissions.giveDiscounts));
  const canVoid =
    !isReadOnlyInspect && (isPrivilegedRole || Boolean(permissions.voidSales));
  const canCollectMoney =
    !isReadOnlyInspect && (isPrivilegedRole || Boolean(permissions.makeSales));
  const walletEnabled = Boolean(business?.settings.cyberWalletEnabled);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const currentBranchIndex = useMemo(() => {
    const idx = branches.findIndex((b) => b.id === activeBranchId);
    return idx >= 0 ? idx : 0;
  }, [branches, activeBranchId]);
  const currentBranch = branches[currentBranchIndex];

  const branchStations = useMemo(() => {
    return stations
      .filter((s) => s.branchId === activeBranchId && (showInactiveStations || s.active !== false))
      .sort((a, b) => {
        const oa = Number(a.sortOrder ?? 9999);
        const ob = Number(b.sortOrder ?? 9999);
        if (oa !== ob) return oa - ob;
        return a.name.localeCompare(b.name, undefined, { numeric: true });
      });
  }, [stations, activeBranchId, showInactiveStations]);

  const activeBoardStations = useMemo(
    () => branchStations.filter((s) => s.active !== false),
    [branchStations]
  );

  const branchSessions = useMemo(
    () => sessions.filter((s) => s.branchId === activeBranchId),
    [sessions, activeBranchId]
  );

  const sessionsMap = useMemo(() => {
    const map = new Map<string, CyberSession>();
    for (const s of branchSessions) map.set(s.id, s);
    return map;
  }, [branchSessions]);

  const activeSessions = useMemo(
    () => branchSessions.filter((s) => s.status === 'active' || s.status === 'paused'),
    [branchSessions]
  );

  const pendingPaymentSessions = useMemo(
    () =>
      branchSessions.filter(
        (s) =>
          s.status === 'pending_payment' &&
          (isManagerOrOwner || s.attendantUid === user?.uid)
      ),
    [branchSessions, isManagerOrOwner, user?.uid]
  );

  const visibleHistorySessions = useMemo(() => {
    return branchSessions
      .filter((s) => {
        if (s.status === 'active' || s.status === 'paused') return false;
        if (!isManagerOrOwner && s.attendantUid !== user?.uid) return false;
        return true;
      })
      .sort((a, b) => (b.endedAt || b.startedAt).localeCompare(a.endedAt || a.startedAt));
  }, [branchSessions, isManagerOrOwner, user?.uid]);

  const activeServices = useMemo(() => services.filter((s) => s.active), [services]);
  const branchProducts = useMemo(
    () => products.filter((p) => p.branchId === activeBranchId && p.active),
    [products, activeBranchId]
  );
  const productsMap = useMemo(() => {
    const m = new Map<string, Product>();
    for (const p of branchProducts) m.set(p.id, p);
    return m;
  }, [branchProducts]);
  const customersMap = useMemo(() => {
    const m = new Map<string, Customer>();
    for (const c of customers) m.set(c.id, c);
    return m;
  }, [customers]);

  // Operational Alerts
  const alerts = useMemo(() => {
    const offlineAlertHours = Math.max(1, Number(business?.settings.cyberOfflineAlertHours ?? 4));
    const lowTimeStations: string[] = [];
    const longSessions: string[] = [];
    const offlineTooLong: string[] = [];

    for (const s of activeSessions) {
      const m = computeSessionMetrics(s, business?.settings, nowMs);
      if (m.isPrepaidLow || m.isPrepaidExhausted) {
        lowTimeStations.push(
          `${s.stationName} (${m.isPrepaidExhausted ? '0 min left' : `${m.remainingPrepaidMinutes}m left`})`
        );
      }
      if (m.isLongRunning) {
        longSessions.push(`${s.stationName} (${m.formattedElapsed})`);
      }
    }

    for (const st of activeBoardStations) {
      if (st.status === 'offline' && st.offlineSince) {
        const offMs = nowMs - new Date(st.offlineSince).getTime();
        if (Number.isFinite(offMs) && offMs >= offlineAlertHours * 3600000) {
          offlineTooLong.push(st.name);
        }
      }
    }

    return {
      lowTimeStations,
      longSessions,
      offlineTooLong,
      unpaidCount: pendingPaymentSessions.length,
    };
  }, [activeSessions, activeBoardStations, business?.settings, nowMs, pendingPaymentSessions.length]);

  const freeTransferStations = useMemo(
    () =>
      activeBoardStations.filter(
        (st) => st.status === 'free' && st.id !== transferSession?.stationId
      ),
    [activeBoardStations, transferSession]
  );

  // Matched voucher in Start Modal
  const matchedVoucher = useMemo(() => {
    const code = startVoucherCode.trim().toUpperCase();
    if (!code) return null;
    return vouchers.find((v) => v.code.toUpperCase() === code) || null;
  }, [startVoucherCode, vouchers]);

  const startCustomerObj = startCustId ? customersMap.get(startCustId) || null : null;

  const filteredStartCustomers = useMemo(() => {
    const q = startCustSearch.trim().toLowerCase();
    const list = customers.filter((c) => c.active !== false);
    if (!q) return list.slice(0, 30);
    return list
      .filter((c) => c.name.toLowerCase().includes(q) || c.phone.includes(q))
      .slice(0, 30);
  }, [customers, startCustSearch]);

  const openStartModal = (st: CyberStation) => {
    if (!canRunSessions) return;
    setStartStation(st);
    setStartBillingMode('per_hour');
    setStartCustId('');
    setStartWalkIn('');
    setStartCustSearch('');
    setStartPackageId(packages.find((p) => p.active)?.id || '');
    setStartVoucherCode('');
    setStartNotes('');
  };

  const handleStartSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!business || !user || !startStation || starting || !canRunSessions) return;

    let prepaidMinutes = 0;
    let prepaidAmount = 0;
    let packageId = '';
    let packageName = '';
    let voucherId = '';
    let voucherCode = '';
    let mode: 'postpaid' | 'prepaid' = 'postpaid';

    if (startBillingMode === 'daily_pass') {
      mode = 'prepaid';
      prepaidMinutes = 600;
      prepaidAmount = Number(business.settings.cyberDailyPassRate ?? 250);
      packageName = 'Daily Pass';
    } else if (startBillingMode === 'prepaid_package') {
      mode = 'prepaid';
      if (startVoucherCode.trim()) {
        if (!matchedVoucher) {
          showToast('Voucher code not found. Check spelling or pick a package.', 'error');
          return;
        }
        if (matchedVoucher.status === 'used') {
          showToast('This voucher has already been used.', 'error');
          return;
        }
        if (
          matchedVoucher.expiresAt &&
          new Date(matchedVoucher.expiresAt).getTime() < Date.now()
        ) {
          showToast('This voucher has expired.', 'error');
          return;
        }
        const stType = startStation.type || 'PC';
        if (
          matchedVoucher.stationTypesAllowed.length > 0 &&
          !matchedVoucher.stationTypesAllowed.includes(stType)
        ) {
          showToast(
            `Voucher "${matchedVoucher.packageName}" is only valid for ${matchedVoucher.stationTypesAllowed.join(', ')}.`,
            'error'
          );
          return;
        }
        prepaidMinutes = matchedVoucher.minutes;
        prepaidAmount = matchedVoucher.price;
        packageId = matchedVoucher.packageId;
        packageName = matchedVoucher.packageName;
        voucherId = matchedVoucher.id;
        voucherCode = matchedVoucher.code;
      } else {
        const pkg = packages.find((p) => p.id === startPackageId && p.active);
        if (!pkg) {
          showToast('Select a prepaid package or enter a voucher code.', 'error');
          return;
        }
        const stType = startStation.type || 'PC';
        if (pkg.stationTypesAllowed.length > 0 && !pkg.stationTypesAllowed.includes(stType)) {
          showToast(
            `Package "${pkg.name}" is only allowed on: ${pkg.stationTypesAllowed.join(', ')}.`,
            'error'
          );
          return;
        }
        prepaidMinutes = pkg.minutes;
        prepaidAmount = pkg.price;
        packageId = pkg.id;
        packageName = pkg.name;
      }
    }

    setStarting(true);
    setStartError(null);
    try {
      const custName =
        startCustomerObj?.name || startWalkIn.trim() || matchedVoucher?.customerName || 'Walk-in Customer';
      const custId = startCustomerObj?.id || matchedVoucher?.customerId || '';
      const nowIso = new Date().toISOString();

      const safeRatePerHour = Number.isFinite(Number(startStation.ratePerHour))
        ? Math.max(0, Number(startStation.ratePerHour))
        : 60;
      const safeMinCharge = Number.isFinite(Number(startStation.minCharge))
        ? Math.max(0, Number(startStation.minCharge))
        : 0;
      const rawPerMinute =
        business.settings.cyberPerMinuteRate ?? Number((safeRatePerHour / 60).toFixed(2));
      const safePerMinute = Number.isFinite(Number(rawPerMinute))
        ? Math.max(0, Number(rawPerMinute))
        : 0;

      await startCyberSession({
        businessId: business.id,
        station: startStation,
        voucherId: voucherId || undefined,
        session: {
          branchId: activeBranchId || startStation.branchId || branches[0]?.id || 'main',
          stationId: startStation.id,
          stationName: (startStation.name || 'Station').trim().slice(0, 60) || 'Station',
          customerId: custId,
          customerName: custName.slice(0, 120),
          mode,
          billingMode: startBillingMode,
          packageId,
          packageName: packageName.slice(0, 80),
          voucherId,
          voucherCode: voucherCode.slice(0, 40),
          prepaidMinutes,
          prepaidAmount,
          startedAt: nowIso,
          endedAt: '',
          pausedAt: '',
          totalPausedMs: 0,
          lastResumedAt: nowIso,
          durationMinutes: 0,
          ratePerHour: safeRatePerHour,
          perMinuteRate: safePerMinute,
          minCharge: safeMinCharge,
          timeCost: 0,
          services: [],
          servicesTotal: 0,
          items: [],
          itemsTotal: 0,
          discount: 0,
          totalCost: startBillingMode === 'daily_pass' ? prepaidAmount : 0,
          notes: startNotes.trim().slice(0, 240),
          status: 'active',
          saleId: '',
          attendantUid: user.uid,
          attendantName: (member?.name || user.email || 'Attendant').trim().slice(0, 120) || 'Attendant',
        },
      });
      showToast(`Started session on ${startStation.name}`, 'success');
      setStartStation(null);
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canRunSessions,
        actionLabel: 'start cyber sessions',
        requiredPermission: 'runSessions',
        route: 'cyber-session-start',
        path: `businesses/${business.id}/cyberSessions`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Could not start session.',
      });
      setStartError(errState);
      showToast(errState.message, 'error');
    } finally {
      setStarting(false);
    }
  };

  const handlePause = async (session: CyberSession) => {
    if (!business || !canRunSessions) return;
    setPageError(null);
    try {
      await pauseCyberSession({ businessId: business.id, session });
      showToast(`${session.stationName} paused`, 'info');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canRunSessions,
        actionLabel: 'pause cyber sessions',
        requiredPermission: 'runSessions',
        route: 'cyber-session-pause',
        path: `businesses/${business.id}/cyberSessions/${session.id}`,
        uid: user?.uid,
        member,
        business,
        fallbackMessage: 'Could not pause session.',
      });
      setPageError(errState);
      showToast(errState.message, 'error');
    }
  };

  const handleResume = async (session: CyberSession) => {
    if (!business || !canRunSessions) return;
    setPageError(null);
    try {
      await resumeCyberSession({ businessId: business.id, session });
      showToast(`${session.stationName} resumed`, 'success');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canRunSessions,
        actionLabel: 'resume cyber sessions',
        requiredPermission: 'runSessions',
        route: 'cyber-session-resume',
        path: `businesses/${business.id}/cyberSessions/${session.id}`,
        uid: user?.uid,
        member,
        business,
        fallbackMessage: 'Could not resume session.',
      });
      setPageError(errState);
      showToast(errState.message, 'error');
    }
  };

  const handleToggleStationReserveOrOffline = async (
    station: CyberStation,
    nextStatus: CyberStationStatus
  ) => {
    if (!business || (!canRunSessions && !canManageCyber)) return;
    setPageError(null);
    try {
      await setCyberStationStatus({
        businessId: business.id,
        stationId: station.id,
        status: nextStatus,
      });
      showToast(`${station.name} marked ${nextStatus.replace('_', ' ')}`, 'info');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canRunSessions || canManageCyber,
        actionLabel: 'update station status',
        requiredPermission: 'runSessions',
        route: 'cyber-station-status',
        path: `businesses/${business.id}/cyberStations/${station.id}`,
        uid: user?.uid,
        member,
        business,
        fallbackMessage: 'Could not update station status.',
      });
      setPageError(errState);
      showToast(errState.message, 'error');
    }
  };

  // Add/update services or products on an active session
  const extrasMetrics = useMemo(
    () => (extrasSession ? computeSessionMetrics(extrasSession, business?.settings, nowMs) : null),
    [extrasSession, business?.settings, nowMs]
  );

  const handleAddServiceToSession = async (srv: CyberService) => {
    if (!business || !extrasSession || extrasSaving || !canRunSessions) return;
    const prevServices: CyberSessionServiceItem[] = [...(extrasSession.services || [])];
    const idx = prevServices.findIndex((x) => x.serviceId === srv.id);
    if (idx >= 0) {
      const nextQty = prevServices[idx].qty + 1;
      prevServices[idx] = {
        ...prevServices[idx],
        qty: nextQty,
        total: Number((nextQty * srv.price).toFixed(2)),
      };
    } else {
      prevServices.push({
        serviceId: srv.id,
        name: srv.name,
        qty: 1,
        unitPrice: srv.price,
        total: srv.price,
      });
    }
    const servicesTotal = prevServices.reduce((s, it) => s + Number(it.total || 0), 0);
    const itemsTotal = Number(extrasSession.itemsTotal || 0);
    const timeCost = extrasMetrics?.timeCost ?? extrasSession.timeCost;
    setExtrasSaving(true);
    setExtrasError(null);
    try {
      await updateCyberSessionExtras({
        businessId: business.id,
        session: extrasSession,
        services: prevServices,
        servicesTotal,
        items: extrasSession.items || [],
        itemsTotal,
        timeCost,
      });
      setExtrasSession({
        ...extrasSession,
        services: prevServices,
        servicesTotal,
      });
      showToast(`Added ${srv.name} to ${extrasSession.stationName}`, 'success');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canRunSessions,
        actionLabel: 'add services to session',
        requiredPermission: 'runSessions',
        route: 'cyber-session-add-service',
        path: `businesses/${business.id}/cyberSessions/${extrasSession.id}`,
        uid: user?.uid,
        member,
        business,
        fallbackMessage: 'Could not add service.',
      });
      setExtrasError(errState);
      showToast(errState.message, 'error');
    } finally {
      setExtrasSaving(false);
    }
  };

  const handleAddProductToSession = async (prod: Product) => {
    if (!business || !extrasSession || extrasSaving || !canRunSessions) return;
    const prevItems: SaleLineItem[] = [...(extrasSession.items || [])];
    const idx = prevItems.findIndex((x) => x.productId === prod.id);
    const currentQty = idx >= 0 ? prevItems[idx].qty : 0;
    if (!business.settings.allowNegativeStock && currentQty + 1 > prod.stockQty) {
      showToast(`Only ${prod.stockQty} ${prod.unit} of ${prod.name} in stock.`, 'error');
      return;
    }
    if (idx >= 0) {
      const nextQty = prevItems[idx].qty + 1;
      prevItems[idx] = {
        ...prevItems[idx],
        qty: nextQty,
        total: Number((nextQty * prevItems[idx].unitPrice).toFixed(2)),
      };
    } else {
      prevItems.push({
        productId: prod.id,
        name: prod.name,
        qty: 1,
        unitPrice: prod.sellingPrice,
        buyingPrice: prod.buyingPrice,
        discount: 0,
        total: prod.sellingPrice,
        unit: prod.unit || 'pcs',
        isCyber: false,
      });
    }
    const itemsTotal = prevItems.reduce((s, it) => s + Number(it.total || 0), 0);
    const servicesTotal = Number(extrasSession.servicesTotal || 0);
    const timeCost = extrasMetrics?.timeCost ?? extrasSession.timeCost;
    setExtrasSaving(true);
    setExtrasError(null);
    try {
      await updateCyberSessionExtras({
        businessId: business.id,
        session: extrasSession,
        services: extrasSession.services || [],
        servicesTotal,
        items: prevItems,
        itemsTotal,
        timeCost,
      });
      setExtrasSession({
        ...extrasSession,
        items: prevItems,
        itemsTotal,
      });
      showToast(`Added ${prod.name} to ${extrasSession.stationName}`, 'success');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canRunSessions,
        actionLabel: 'add products to session',
        requiredPermission: 'runSessions',
        route: 'cyber-session-add-product',
        path: `businesses/${business.id}/cyberSessions/${extrasSession.id}`,
        uid: user?.uid,
        member,
        business,
        fallbackMessage: 'Could not add product.',
      });
      setExtrasError(errState);
      showToast(errState.message, 'error');
    } finally {
      setExtrasSaving(false);
    }
  };

  const handleRemoveExtra = async (kind: 'service' | 'item', index: number) => {
    if (!business || !extrasSession || extrasSaving || !canRunSessions) return;
    const nextServices =
      kind === 'service'
        ? (extrasSession.services || []).filter((_, i) => i !== index)
        : extrasSession.services || [];
    const nextItems =
      kind === 'item'
        ? (extrasSession.items || []).filter((_, i) => i !== index)
        : extrasSession.items || [];
    const servicesTotal = nextServices.reduce((s, it) => s + Number(it.total || 0), 0);
    const itemsTotal = nextItems.reduce((s, it) => s + Number(it.total || 0), 0);
    const timeCost = extrasMetrics?.timeCost ?? extrasSession.timeCost;

    setExtrasSaving(true);
    setExtrasError(null);
    try {
      await updateCyberSessionExtras({
        businessId: business.id,
        session: extrasSession,
        services: nextServices,
        servicesTotal,
        items: nextItems,
        itemsTotal,
        timeCost,
      });
      setExtrasSession({
        ...extrasSession,
        services: nextServices,
        servicesTotal,
        items: nextItems,
        itemsTotal,
      });
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canRunSessions,
        actionLabel: 'remove session items',
        requiredPermission: 'runSessions',
        route: 'cyber-session-remove-extra',
        path: `businesses/${business.id}/cyberSessions/${extrasSession.id}`,
        uid: user?.uid,
        member,
        business,
        fallbackMessage: 'Could not remove item.',
      });
      setExtrasError(errState);
      showToast(errState.message, 'error');
    } finally {
      setExtrasSaving(false);
    }
  };

  const handleConfirmTransfer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!business || !transferSession || !transferTargetId || transferring || !canRunSessions) return;
    const target = freeTransferStations.find((st) => st.id === transferTargetId);
    if (!target) {
      showToast('Select a free station to transfer to.', 'error');
      return;
    }
    setTransferring(true);
    setTransferError(null);
    try {
      await transferCyberSession({
        businessId: business.id,
        session: transferSession,
        fromStationId: transferSession.stationId,
        toStation: target,
      });
      showToast(`Moved session to ${target.name}`, 'success');
      setTransferSession(null);
      setTransferTargetId('');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canRunSessions,
        actionLabel: 'transfer cyber session',
        requiredPermission: 'runSessions',
        route: 'cyber-session-transfer',
        path: `businesses/${business.id}/cyberSessions/${transferSession.id}`,
        uid: user?.uid,
        member,
        business,
        fallbackMessage: 'Transfer failed.',
      });
      setTransferError(errState);
      showToast(errState.message, 'error');
    } finally {
      setTransferring(false);
    }
  };

  const openAdjustModal = (session: CyberSession) => {
    if (!canGiveDiscounts) return;
    const m = computeSessionMetrics(session, business?.settings, nowMs);
    setAdjustTarget(session);
    setAdjTimeCost(String(m.timeCost));
    setAdjDiscount(String(session.discount || 0));
    setAdjReason('');
    setAdjustError(null);
  };

  const handleSaveAdjust = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!business || !user || !adjustTarget || adjusting || !canGiveDiscounts) return;
    const parsed = sessionAdjustmentSchema.safeParse({ reason: adjReason });
    if (!parsed.success) {
      showToast(parsed.error.issues[0]?.message || 'Reason is required.', 'error');
      return;
    }
    setAdjusting(true);
    setAdjustError(null);
    try {
      await adjustCyberSession({
        businessId: business.id,
        session: adjustTarget,
        timeCost: Math.max(0, Number(adjTimeCost) || 0),
        discount: Math.max(0, Number(adjDiscount) || 0),
        waiveReason: Number(adjTimeCost) === 0 ? parsed.data.reason : undefined,
        adjustedReason: parsed.data.reason,
        actorUid: user.uid,
        actorName: member?.name || user.email || 'Staff',
      });
      showToast('Session adjustment saved & audited.', 'success');
      setAdjustTarget(null);
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canGiveDiscounts || canRunSessions,
        actionLabel: 'adjust cyber session',
        requiredPermission: 'giveDiscounts',
        route: 'cyber-session-adjust',
        path: `businesses/${business.id}/cyberSessions/${adjustTarget.id}`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Could not adjust session.',
      });
      setAdjustError(errState);
      showToast(errState.message, 'error');
    } finally {
      setAdjusting(false);
    }
  };

  const openStopSettlement = (session: CyberSession, isPendingSettle: boolean) => {
    if (isPendingSettle ? !canCollectMoney : !canRunSessions) return;
    const m = computeSessionMetrics(session, business?.settings, nowMs);
    const total = isPendingSettle ? Number(session.totalCost || 0) : m.totalCost;
    setStopTarget({ session, isPendingSettle });
    setPayMethod(canCollectMoney ? 'cash' : 'credit');
    setPayCustomerId(session.customerId || '');
    setPayMpesaRef('');
    setPayTendered(String(total));
    setPayDiscount(String(session.discount || 0));
    setPayWaiveReason('');
    setPayCreditOverrideReason('');
    setPaySplit({ cash: total, mpesa: 0, card: 0, credit: 0 });
  };

  const stopMetrics = useMemo(() => {
    if (!stopTarget) return null;
    const { session, isPendingSettle } = stopTarget;
    if (isPendingSettle) {
      const discVal = canGiveDiscounts ? Math.max(0, Number(payDiscount || 0)) : Number(session.discount || 0);
      const gross =
        Number(session.timeCost || 0) +
        Number(session.servicesTotal || 0) +
        Number(session.itemsTotal || 0);
      const finalTotal = Math.max(0, Math.round(gross - discVal));
      return {
        durationMinutes: session.durationMinutes,
        timeCost: session.timeCost,
        servicesTotal: session.servicesTotal,
        itemsTotal: Number(session.itemsTotal || 0),
        discount: discVal,
        totalCost: finalTotal,
      };
    }
    const m = computeSessionMetrics(session, business?.settings, nowMs);
    const discVal = canGiveDiscounts ? Math.max(0, Number(payDiscount || 0)) : m.discount;
    const totalCost = Math.max(
      0,
      Math.round(m.timeCost + m.servicesTotal + m.itemsTotal - discVal)
    );
    return {
      durationMinutes: Math.max(1, m.roundedMinutes || m.rawMinutes || 1),
      timeCost: m.timeCost,
      servicesTotal: m.servicesTotal,
      itemsTotal: m.itemsTotal,
      discount: discVal,
      totalCost,
    };
  }, [stopTarget, payDiscount, canGiveDiscounts, business?.settings, nowMs]);

  const handleFinalizeSession = async (mode: 'paid' | 'pending_payment') => {
    if (!business || !user || !stopTarget || !stopMetrics || settling) return;
    if (mode === 'pending_payment' && !canRunSessions) return;
    const { session, isPendingSettle } = stopTarget;
    const customer = payCustomerId ? customersMap.get(payCustomerId) || null : null;

    if (
      canGiveDiscounts &&
      stopMetrics.discount > Number(session.discount || 0) &&
      payWaiveReason.trim().length < 3
    ) {
      showToast('Enter a short reason (min 3 chars) for giving a discount.', 'error');
      return;
    }

    if (mode === 'paid') {
      if (!canCollectMoney) {
        showToast('You do not have permission to take payments. Save as Pending Payment instead.', 'error');
        return;
      }
      if (payMethod === 'mpesa' && payMpesaRef.trim().length < 4) {
        showToast('Enter the M-Pesa transaction code or confirmation reference.', 'error');
        return;
      }
      if ((payMethod === 'credit' || (payMethod === 'split' && paySplit.credit > 0)) && !customer) {
        showToast('Select a registered customer for Credit / Debt billing.', 'error');
        return;
      }
      if (payMethod === 'wallet') {
        if (!customer) {
          showToast('Select a registered customer to pay from Prepaid Wallet.', 'error');
          return;
        }
        const avail = Number(customer.prepaidWalletBalance || 0);
        if (avail < stopMetrics.totalCost) {
          showToast(
            `Wallet balance (${formatKES(avail)}) is less than ${formatKES(stopMetrics.totalCost)}.`,
            'error'
          );
          return;
        }
      }
      if (payMethod === 'split') {
        const splitSum =
          Number(paySplit.cash || 0) +
          Number(paySplit.mpesa || 0) +
          Number(paySplit.card || 0) +
          Number(paySplit.credit || 0);
        if (Math.abs(splitSum - stopMetrics.totalCost) > 0.5) {
          showToast(
            `Split payments (${formatKES(splitSum)}) must equal ${formatKES(stopMetrics.totalCost)}.`,
            'error'
          );
          return;
        }
      }

      const creditPortion =
        payMethod === 'credit'
          ? stopMetrics.totalCost
          : payMethod === 'split'
          ? Number(paySplit.credit || 0)
          : 0;
      if (creditPortion > 0 && customer) {
        const limitAmt = Number(customer.creditLimit || 0);
        const curBal = Number(customer.creditBalance || 0);
        if (limitAmt > 0 && curBal + creditPortion > limitAmt && !payCreditOverrideReason.trim()) {
          if (!isManagerOrOwner) {
            showToast(
              `Customer credit limit (${formatKES(limitAmt)}) exceeded. Ask a Manager/Owner to override.`,
              'error'
            );
            return;
          }
          showToast('Enter a credit limit override reason below to proceed.', 'error');
          return;
        }
      }
    }

    const tendered =
      payMethod === 'cash'
        ? Math.max(stopMetrics.totalCost, Number(payTendered || stopMetrics.totalCost))
        : payMethod === 'credit'
        ? 0
        : stopMetrics.totalCost;
    const changeGiven =
      payMethod === 'cash' ? Math.max(0, Number((tendered - stopMetrics.totalCost).toFixed(2))) : 0;

    setSettling(true);
    setStopError(null);
    try {
      const commonParams = {
        businessId: business.id,
        session: {
          ...session,
          customerId: customer?.id || session.customerId,
          customerName: customer?.name || session.customerName,
          durationMinutes: stopMetrics.durationMinutes,
          timeCost: stopMetrics.timeCost,
          servicesTotal: stopMetrics.servicesTotal,
          itemsTotal: stopMetrics.itemsTotal,
          discount: stopMetrics.discount,
          totalCost: stopMetrics.totalCost,
        },
        paymentMethod: payMethod,
        paymentSplit:
          payMethod === 'split'
            ? paySplit
            : {
                cash: payMethod === 'cash' ? stopMetrics.totalCost : 0,
                mpesa: payMethod === 'mpesa' ? stopMetrics.totalCost : 0,
                card: payMethod === 'card' ? stopMetrics.totalCost : 0,
                credit: payMethod === 'credit' ? stopMetrics.totalCost : 0,
              },
        mpesaRef: payMpesaRef.trim().toUpperCase(),
        amountPaid: tendered,
        changeGiven,
        walletPaid: payMethod === 'wallet' ? stopMetrics.totalCost : 0,
        customer,
        productsMap,
        branch: currentBranch,
        branchIndex: currentBranchIndex,
        allowNegativeStock: Boolean(business.settings.allowNegativeStock),
        creditDueDays: Number(business.settings.creditDueDays || 30),
        creditOverrideReason: payCreditOverrideReason.trim(),
        actorUid: user.uid,
        actorName: member?.name || user.email || 'Attendant',
        timezone: business.settings.businessTimezone,
      };

      const res = isPendingSettle
        ? await settlePendingCyberSession(commonParams)
        : await completeCyberSession({
            ...commonParams,
            stationId: session.stationId,
            endedAt: new Date().toISOString(),
            durationMinutes: stopMetrics.durationMinutes,
            timeCost: stopMetrics.timeCost,
            servicesTotal: stopMetrics.servicesTotal,
            itemsTotal: stopMetrics.itemsTotal,
            discount: stopMetrics.discount,
            totalCost: stopMetrics.totalCost,
            mode,
            waiveReason: payWaiveReason.trim() || undefined,
          });

      setStopTarget(null);
      if (mode === 'pending_payment') {
        showToast(`${session.stationName} stopped · Saved to Unpaid list`, 'info');
      } else {
        showToast(`Session settled (${res.receiptNumber || 'Completed'})`, 'success');
        if (res.sale) setReceiptSale(res.sale);
      }
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: mode === 'pending_payment' ? canRunSessions : canCollectMoney,
        actionLabel: mode === 'pending_payment' ? 'save pending cyber session' : 'settle cyber session',
        requiredPermission: mode === 'pending_payment' ? 'runSessions' : 'makeSales',
        route: 'cyber-session-finalize',
        path: `businesses/${business.id}/cyberSessions/${session.id}`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Could not settle session.',
      });
      setStopError(errState);
      showToast(errState.message, 'error');
    } finally {
      setSettling(false);
    }
  };

  const handleConfirmVoid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!business || !user || !voidTarget || voiding || !canVoid) return;
    if (voidReason.trim().length < 3) {
      showToast('Enter a clear reason for voiding this session.', 'error');
      return;
    }
    setVoiding(true);
    setVoidError(null);
    try {
      const station = stations.find((st) => st.id === voidTarget.stationId) || null;
      await voidCyberSession({
        businessId: business.id,
        session: voidTarget,
        station,
        reason: voidReason.trim(),
        actorUid: user.uid,
        actorName: member?.name || user.email || 'Manager',
      });
      showToast('Session voided & station freed', 'info');
      setVoidTarget(null);
      setVoidReason('');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canVoid,
        actionLabel: 'void cyber sessions',
        requiredPermission: 'voidSales',
        route: 'cyber-session-void',
        path: `businesses/${business.id}/cyberSessions/${voidTarget.id}`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Could not void session.',
      });
      setVoidError(errState);
      showToast(errState.message, 'error');
    } finally {
      setVoiding(false);
    }
  };

  // Manage Stations CRUD handlers
  const openAddStation = () => {
    if (!canManageCyber) return;
    setEditingStation(null);
    setStName(`PC ${branchStations.length + 1}`);
    setStType('PC');
    setStRate(String(business?.settings.cyberRatePerHour ?? 60));
    setStMinCharge(String(business?.settings.cyberMinCharge ?? 20));
    setStNotes('');
    setStStatusEdit('free');
    setStationError(null);
    setStationModalOpen(true);
  };

  const openEditStation = (st: CyberStation) => {
    if (!canManageCyber) return;
    setEditingStation(st);
    setStName(st.name);
    setStType(st.type || 'PC');
    setStRate(String(st.ratePerHour));
    setStMinCharge(String(st.minCharge));
    setStNotes(st.notes || '');
    setStStatusEdit(st.status);
    setStationError(null);
    setStationModalOpen(true);
  };

  const handleSaveStation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!business || !activeBranchId || stSaving || !canManageCyber) return;
    const parsed = cyberStationSchema.safeParse({
      name: stName,
      type: stType,
      ratePerHour: stRate,
      minCharge: stMinCharge,
      notes: stNotes,
    });
    if (!parsed.success) {
      showToast(parsed.error.issues[0]?.message || 'Check station details.', 'error');
      return;
    }
    setStSaving(true);
    setStationError(null);
    try {
      await saveCyberStation(
        business.id,
        {
          id: editingStation?.id,
          branchId: editingStation?.branchId || activeBranchId,
          name: parsed.data.name,
          type: parsed.data.type,
          status: editingStation ? stStatusEdit : 'free',
          ratePerHour: parsed.data.ratePerHour,
          minCharge: parsed.data.minCharge,
          sortOrder: editingStation?.sortOrder ?? branchStations.length + 1,
          notes: parsed.data.notes,
          offlineSince: editingStation?.offlineSince,
          active: editingStation?.active ?? true,
          currentSessionId: editingStation?.currentSessionId || '',
        },
        { isUpdate: Boolean(editingStation) }
      );
      showToast(editingStation ? 'Station updated' : 'Station added', 'success');
      setStationModalOpen(false);
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManageCyber,
        actionLabel: 'save cyber stations',
        requiredPermission: 'manageCyber',
        route: 'cyber-station-save',
        path: `businesses/${business.id}/cyberStations`,
        uid: user?.uid,
        member,
        business,
        fallbackMessage: 'Could not save station.',
      });
      setStationError(errState);
      showToast(errState.message, 'error');
    } finally {
      setStSaving(false);
    }
  };

  const handleToggleStationActive = async (st: CyberStation) => {
    if (!business || !canManageCyber) return;
    if (st.status === 'in_use' || st.status === 'paused') {
      showToast('Stop or transfer the active session before deactivating.', 'error');
      return;
    }
    setPageError(null);
    try {
      await saveCyberStation(
        business.id,
        {
          ...st,
          active: st.active === false,
        },
        { isUpdate: true }
      );
      showToast(st.active === false ? `${st.name} reactivated` : `${st.name} deactivated`, 'info');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManageCyber,
        actionLabel: 'update cyber stations',
        requiredPermission: 'manageCyber',
        route: 'cyber-station-toggle',
        path: `businesses/${business.id}/cyberStations/${st.id}`,
        uid: user?.uid,
        member,
        business,
        fallbackMessage: 'Could not update station.',
      });
      setPageError(errState);
      showToast(errState.message, 'error');
    }
  };

  const handleMoveStation = async (index: number, dir: -1 | 1) => {
    if (!business || !canManageCyber) return;
    const targetIdx = index + dir;
    if (targetIdx < 0 || targetIdx >= branchStations.length) return;
    const copy = [...branchStations];
    const [item] = copy.splice(index, 1);
    copy.splice(targetIdx, 0, item);
    setPageError(null);
    try {
      await reorderCyberStations(
        business.id,
        copy.map((s, idx) => ({ id: s.id, sortOrder: idx + 1 }))
      );
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManageCyber,
        actionLabel: 'reorder cyber stations',
        requiredPermission: 'manageCyber',
        route: 'cyber-station-reorder',
        path: `businesses/${business.id}/cyberStations`,
        uid: user?.uid,
        member,
        business,
        fallbackMessage: 'Could not reorder stations.',
      });
      setPageError(errState);
      showToast(errState.message, 'error');
    }
  };

  const handleBulkAddStations = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!business || !activeBranchId || bulkSaving || !canManageCyber) return;
    const parsed = bulkCyberStationsSchema.safeParse({
      prefix: bulkPrefix,
      startNum: bulkStart,
      endNum: bulkEnd,
      type: bulkType,
      ratePerHour: bulkRate,
      minCharge: bulkMin,
    });
    if (!parsed.success) {
      showToast(parsed.error.issues[0]?.message || 'Check bulk add inputs.', 'error');
      return;
    }
    if (parsed.data.endNum < parsed.data.startNum) {
      showToast('End number must be greater than or equal to start number.', 'error');
      return;
    }
    setBulkSaving(true);
    setBulkError(null);
    try {
      const count = await bulkCreateCyberStations({
        businessId: business.id,
        branchId: activeBranchId,
        prefix: parsed.data.prefix,
        startNum: parsed.data.startNum,
        endNum: parsed.data.endNum,
        type: parsed.data.type,
        ratePerHour: parsed.data.ratePerHour,
        minCharge: parsed.data.minCharge,
        baseSortOrder: branchStations.length,
      });
      showToast(`Created ${count} stations (${parsed.data.prefix} ${parsed.data.startNum}–${parsed.data.endNum})`, 'success');
      setBulkOpen(false);
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManageCyber,
        actionLabel: 'bulk add cyber stations',
        requiredPermission: 'manageCyber',
        route: 'cyber-station-bulk-add',
        path: `businesses/${business.id}/cyberStations`,
        uid: user?.uid,
        member,
        business,
        fallbackMessage: 'Could not bulk add stations.',
      });
      setBulkError(errState);
      showToast(errState.message, 'error');
    } finally {
      setBulkSaving(false);
    }
  };

  const freeCount = activeBoardStations.filter((s) => s.status === 'free').length;
  const inUseCount = activeBoardStations.filter((s) => s.status === 'in_use').length;
  const pausedCount = activeBoardStations.filter((s) => s.status === 'paused').length;
  const offlineCount = activeBoardStations.filter((s) => s.status === 'offline').length;

  return (
    <div className="space-y-5">
      <SaveErrorBanner error={pageError} onDismiss={() => setPageError(null)} />
      {/* Header & Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
          <button
            type="button"
            onClick={() => setTab('board')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg min-h-[38px] ${
              tab === 'board'
                ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Live Board ({activeBoardStations.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('history')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg min-h-[38px] inline-flex items-center gap-1.5 ${
              tab === 'history'
                ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Unpaid &amp; Sessions
            {pendingPaymentSessions.length > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-red-600 text-white text-[10px] font-mono">
                {pendingPaymentSessions.length}
              </span>
            )}
          </button>
          {canViewManageStations && (
            <button
              type="button"
              onClick={() => setTab('manage')}
              className={`px-3.5 py-2 text-xs font-semibold rounded-lg min-h-[38px] ${
                tab === 'manage'
                  ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Manage Stations
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {wakeSupported && (
            <button
              type="button"
              onClick={() => void toggleWake()}
              title="Keep screen awake while monitoring live stations"
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold min-h-[40px] transition-colors ${
                wakeActive
                  ? 'border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-800 text-amber-800 dark:text-amber-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200'
              }`}
            >
              <Sun className="w-4 h-4" />
              {wakeActive ? 'Screen Awake' : 'Keep Awake'}
            </button>
          )}
          <button
            type="button"
            onClick={() => onNavigate('print-jobs')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-semibold min-h-[40px]"
          >
            <Printer className="w-4 h-4 text-blue-900 dark:text-blue-400" />
            Log Print Job
          </button>
          <button
            type="button"
            onClick={() => onNavigate('cyber-packages')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-semibold min-h-[40px]"
          >
            <Ticket className="w-4 h-4 text-green-600" />
            Sell Package / Voucher
          </button>
          {canManageCyber && (
            <button
              type="button"
              onClick={openAddStation}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-4 py-2 text-xs font-semibold min-h-[40px]"
            >
              <Plus className="w-4 h-4" /> Add Station
            </button>
          )}
        </div>
      </div>

      {/* Summary Counts */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5">
          <div className="text-[11px] text-slate-500">Free Stations</div>
          <div className="text-xl font-bold font-mono text-green-600 tabular-nums">{freeCount}</div>
        </div>
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5">
          <div className="text-[11px] text-slate-500">In Use Now</div>
          <div className="text-xl font-bold font-mono text-blue-900 dark:text-blue-400 tabular-nums">
            {inUseCount}
          </div>
        </div>
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5">
          <div className="text-[11px] text-slate-500">Paused</div>
          <div className="text-xl font-bold font-mono text-amber-600 tabular-nums">{pausedCount}</div>
        </div>
        <div className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-3.5">
          <div className="text-[11px] text-slate-500">Offline / Pending Pay</div>
          <div className="text-xl font-bold font-mono text-slate-900 dark:text-white tabular-nums">
            {offlineCount} / {pendingPaymentSessions.length}
          </div>
        </div>
      </div>

      {/* Live Operational Alerts */}
      {(alerts.lowTimeStations.length > 0 ||
        alerts.longSessions.length > 0 ||
        alerts.offlineTooLong.length > 0 ||
        alerts.unpaidCount > 0) && (
        <div className="rounded-2xl border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/30 p-3.5 space-y-1.5 text-xs">
          <div className="font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4 shrink-0" /> Cyber Station Alerts
          </div>
          {alerts.lowTimeStations.length > 0 && (
            <div className="text-amber-800 dark:text-amber-300">
              <strong>Prepaid time low/ended:</strong> {alerts.lowTimeStations.join(', ')}
            </div>
          )}
          {alerts.longSessions.length > 0 && (
            <div className="text-amber-800 dark:text-amber-300">
              <strong>Long-running sessions:</strong> {alerts.longSessions.join(', ')}
            </div>
          )}
          {alerts.offlineTooLong.length > 0 && (
            <div className="text-red-700 dark:text-red-300">
              <strong>Stations offline &gt; {business?.settings.cyberOfflineAlertHours ?? 4}h:</strong>{' '}
              {alerts.offlineTooLong.join(', ')}
            </div>
          )}
          {alerts.unpaidCount > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-red-700 dark:text-red-300">
              <span>
                <strong>{alerts.unpaidCount}</strong> stopped session(s) awaiting payment.
              </span>
              <button
                type="button"
                onClick={() => setTab('history')}
                className="underline font-bold"
              >
                Collect now
              </button>
            </div>
          )}
        </div>
      )}

      {/* LIVE STATION BOARD TAB */}
      {tab === 'board' && (
        <>
          {activeBoardStations.length === 0 ? (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-10 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-blue-50 dark:bg-blue-950/40 text-blue-900 dark:text-blue-400 flex items-center justify-center mx-auto">
                <Monitor className="w-6 h-6" />
              </div>
              <div className="max-w-md mx-auto space-y-1">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  No cyber stations added to this branch yet
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Add individual computers, gaming rigs, printers, or bulk-create PC 1 to PC 20 in seconds.
                </p>
              </div>
              {canManageCyber && (
                <div className="flex flex-wrap justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setBulkOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-green-600 hover:bg-green-700 text-white px-4 py-2.5 text-xs font-semibold min-h-[42px]"
                  >
                    <Layers className="w-4 h-4" /> Bulk Add (PC 1 – PC 20)
                  </button>
                  <button
                    type="button"
                    onClick={openAddStation}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-4 py-2.5 text-xs font-semibold min-h-[42px]"
                  >
                    <Plus className="w-4 h-4" /> Add Single Station
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="pos-touch-surface grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {activeBoardStations.map((st) => {
                const session = st.currentSessionId ? sessionsMap.get(st.currentSessionId) || null : null;
                const metrics = session ? computeSessionMetrics(session, business?.settings, nowMs) : null;
                const visual = statusBadgeStyle(st.status);

                return (
                  <div
                    key={st.id}
                    className={`rounded-2xl border p-4 flex flex-col justify-between gap-3 transition-shadow hover:shadow-sm ${visual.card}`}
                  >
                    <div className="space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-bold text-base text-slate-900 dark:text-white truncate">
                            {st.name}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono">
                            {st.type || 'PC'} · {formatKES(st.ratePerHour)}/hr
                          </div>
                        </div>
                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-mono font-bold shrink-0 ${visual.badge}`}
                        >
                          {visual.label}
                        </span>
                      </div>

                      {session && metrics ? (
                        <div className="rounded-xl bg-white dark:bg-slate-950 border border-slate-200/80 dark:border-slate-800 p-3 space-y-2">
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-semibold text-slate-800 dark:text-slate-200 truncate inline-flex items-center gap-1">
                              <User className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              {session.customerName || 'Walk-in Customer'}
                            </span>
                            <span className="text-[10px] font-mono text-slate-500 uppercase shrink-0">
                              {session.billingMode === 'prepaid_package'
                                ? 'PREPAID'
                                : session.billingMode === 'daily_pass'
                                ? 'DAILY PASS'
                                : session.billingMode === 'per_minute'
                                ? 'PER MIN'
                                : 'PER HR'}
                            </span>
                          </div>

                          <div className="flex items-baseline justify-between gap-2">
                            <div>
                              <div className="text-lg font-mono font-bold text-slate-900 dark:text-white tabular-nums">
                                {metrics.formattedElapsed}
                              </div>
                              {metrics.formattedRemaining !== null && (
                                <div
                                  className={`text-[11px] font-mono font-semibold ${
                                    metrics.isPrepaidExhausted
                                      ? 'text-red-600'
                                      : metrics.isPrepaidLow
                                      ? 'text-amber-600'
                                      : 'text-green-600'
                                  }`}
                                >
                                  {metrics.isPrepaidExhausted
                                    ? 'Prepaid ended (overage billing)'
                                    : `Left: ${metrics.formattedRemaining}`}
                                </div>
                              )}
                            </div>
                            <div className="text-right">
                              <div className="text-base font-mono font-bold text-blue-900 dark:text-blue-400 tabular-nums">
                                {formatKES(metrics.totalCost)}
                              </div>
                              {(metrics.servicesTotal > 0 || metrics.itemsTotal > 0) && (
                                <div className="text-[10px] text-slate-500 font-mono">
                                  +{formatKES(metrics.servicesTotal + metrics.itemsTotal)} extras
                                </div>
                              )}
                            </div>
                          </div>

                          {metrics.isLongRunning && (
                            <div className="text-[10px] font-semibold text-amber-700 dark:text-amber-400 flex items-center gap-1">
                              <AlertTriangle className="w-3 h-3" /> Long session running
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="rounded-xl border border-dashed border-slate-200 dark:border-slate-800 p-3 text-xs text-slate-500 min-h-[76px] flex flex-col justify-center">
                          {st.status === 'offline' ? (
                            <span className="inline-flex items-center gap-1.5 text-red-600 font-semibold">
                              <WifiOff className="w-3.5 h-3.5" /> Station offline / out of order
                            </span>
                          ) : st.status === 'reserved' ? (
                            <span className="font-semibold text-purple-700 dark:text-purple-400">
                              Reserved for customer
                            </span>
                          ) : (
                            <span>Ready for walk-in, registered customer, or voucher.</span>
                          )}
                          {st.notes && <div className="text-[11px] mt-1 truncate">{st.notes}</div>}
                        </div>
                      )}
                    </div>

                    {/* Action Buttons */}
                    {session && (st.status === 'in_use' || st.status === 'paused') ? (
                      <div className="grid grid-cols-2 gap-1.5 pt-1">
                        {st.status === 'in_use' ? (
                          <button
                            type="button"
                            disabled={!canRunSessions}
                            onClick={() => void handlePause(session)}
                            className="inline-flex items-center justify-center gap-1 rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 px-2.5 py-2 text-xs font-semibold min-h-[40px] disabled:opacity-50"
                          >
                            <Pause className="w-3.5 h-3.5" /> Pause
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={!canRunSessions}
                            onClick={() => void handleResume(session)}
                            className="inline-flex items-center justify-center gap-1 rounded-xl bg-green-600 hover:bg-green-700 text-white px-2.5 py-2 text-xs font-semibold min-h-[40px] disabled:opacity-50"
                          >
                            <Play className="w-3.5 h-3.5" /> Resume
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={!canRunSessions}
                          onClick={() => openStopSettlement(session, false)}
                          className="inline-flex items-center justify-center gap-1 rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-2.5 py-2 text-xs font-semibold min-h-[40px] disabled:opacity-50"
                        >
                          <Square className="w-3.5 h-3.5" /> Stop &amp; Pay
                        </button>
                        <button
                          type="button"
                          disabled={!canRunSessions}
                          onClick={() => {
                            if (!canRunSessions) return;
                            setExtrasSession(session);
                            setExtrasSearch('');
                          }}
                          className="inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs font-semibold min-h-[38px] disabled:opacity-50"
                        >
                          <ShoppingBag className="w-3.5 h-3.5 text-green-600" /> Add Item
                        </button>
                        <button
                          type="button"
                          disabled={!canRunSessions}
                          onClick={() => {
                            if (!canRunSessions) return;
                            setTransferSession(session);
                            setTransferTargetId('');
                          }}
                          className="inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs font-semibold min-h-[38px] disabled:opacity-50"
                        >
                          <ArrowRightLeft className="w-3.5 h-3.5 text-blue-900 dark:text-blue-400" /> Transfer
                        </button>
                        {canGiveDiscounts && (
                          <button
                            type="button"
                            onClick={() => openAdjustModal(session)}
                            className="col-span-2 inline-flex items-center justify-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300"
                          >
                            Adjust / Waive Time
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="space-y-1.5 pt-1">
                        {st.status !== 'offline' && (
                          <button
                            type="button"
                            disabled={!canRunSessions}
                            onClick={() => openStartModal(st)}
                            className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-green-600 hover:bg-green-700 text-white py-2.5 text-xs font-bold min-h-[44px] disabled:opacity-50"
                          >
                            <Play className="w-4 h-4" /> Start Session
                          </button>
                        )}
                        {(canRunSessions || canManageCyber) && (
                          <div className="flex items-center gap-1.5">
                            {st.status === 'free' && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => void handleToggleStationReserveOrOffline(st, 'reserved')}
                                  className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 py-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300"
                                >
                                  Reserve
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleToggleStationReserveOrOffline(st, 'offline')}
                                  className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 py-1.5 text-[11px] font-semibold text-slate-600 dark:text-slate-300"
                                >
                                  Mark Offline
                                </button>
                              </>
                            )}
                            {(st.status === 'reserved' || st.status === 'offline') && (
                              <button
                                type="button"
                                onClick={() => void handleToggleStationReserveOrOffline(st, 'free')}
                                className="flex-1 rounded-lg border border-green-200 dark:border-green-800 bg-green-50 dark:bg-green-950/30 py-1.5 text-[11px] font-semibold text-green-700 dark:text-green-300"
                              >
                                Mark Free / Online
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}

      {/* UNPAID & SESSIONS HISTORY TAB */}
      {tab === 'history' && (
        <div className="space-y-5">
          {pendingPaymentSessions.length > 0 && (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900 overflow-hidden">
              <div className="px-5 py-3.5 bg-red-50 dark:bg-red-950/30 border-b border-red-200 dark:border-red-900 flex items-center justify-between">
                <span className="text-xs font-bold text-red-800 dark:text-red-300">
                  Unpaid / Pending Payment Sessions ({pendingPaymentSessions.length})
                </span>
                <span className="text-xs font-mono font-bold text-red-700 dark:text-red-300">
                  Total:{' '}
                  {formatKES(pendingPaymentSessions.reduce((s, x) => s + Number(x.totalCost || 0), 0))}
                </span>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800">
                {pendingPaymentSessions.map((s) => (
                  <div
                    key={s.id}
                    className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs"
                  >
                    <div>
                      <div className="font-bold text-slate-900 dark:text-white">
                        {s.stationName} · {s.customerName}
                      </div>
                      <div className="text-slate-500 font-mono">
                        {s.durationMinutes} min · Time {formatKES(s.timeCost)} + Extras{' '}
                        {formatKES(s.servicesTotal + Number(s.itemsTotal || 0))} · Stopped{' '}
                        {s.endedAt ? new Date(s.endedAt).toLocaleTimeString('en-KE') : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-mono font-bold text-red-600">
                        {formatKES(s.totalCost)}
                      </span>
                      {canCollectMoney && (
                        <button
                          type="button"
                          onClick={() => openStopSettlement(s, true)}
                          className="rounded-xl bg-green-600 hover:bg-green-700 text-white px-3.5 py-2 font-semibold min-h-[38px]"
                        >
                          Collect Payment
                        </button>
                      )}
                      {canVoid && (
                        <button
                          type="button"
                          onClick={() => {
                            setVoidTarget(s);
                            setVoidReason('');
                          }}
                          className="rounded-xl border border-red-200 dark:border-red-900 text-red-600 px-3 py-2 font-semibold min-h-[38px]"
                        >
                          Void
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-100 dark:border-slate-800">
              <h3 className="text-sm font-bold">
                {isManagerOrOwner ? 'Recent Station Sessions' : 'My Completed Sessions'}
              </h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                  <tr>
                    <th className="py-3 px-4">Station &amp; Time</th>
                    <th className="py-3 px-4">Customer</th>
                    <th className="py-3 px-4">Duration</th>
                    <th className="py-3 px-4 text-right">Amount</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Attendant</th>
                    {canVoid && <th className="py-3 px-4 text-right">Void</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {visibleHistorySessions.length === 0 ? (
                    <tr>
                      <td colSpan={canVoid ? 7 : 6} className="py-10 text-center text-slate-500">
                        No completed or pending sessions recorded yet.
                      </td>
                    </tr>
                  ) : (
                    visibleHistorySessions.slice(0, 100).map((s) => (
                      <tr key={s.id}>
                        <td className="py-2.5 px-4">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {s.stationName}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500">
                            {new Date(s.startedAt).toLocaleString('en-KE')}
                          </div>
                        </td>
                        <td className="py-2.5 px-4">{s.customerName}</td>
                        <td className="py-2.5 px-4 font-mono">{s.durationMinutes}m</td>
                        <td className="py-2.5 px-4 text-right font-mono font-bold">
                          {formatKES(s.totalCost)}
                        </td>
                        <td className="py-2.5 px-4">
                          <span
                            className={`uppercase font-mono text-[10px] font-bold px-2 py-0.5 rounded ${
                              s.status === 'paid' || s.status === 'completed'
                                ? 'bg-green-100 text-green-700 dark:bg-green-950 dark:text-green-300'
                                : s.status === 'pending_payment'
                                ? 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300'
                                : 'bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                            }`}
                          >
                            {s.status.replace('_', ' ')}
                          </span>
                        </td>
                        <td className="py-2.5 px-4">{s.attendantName}</td>
                        {canVoid && (
                          <td className="py-2.5 px-4 text-right">
                            {s.status !== 'voided' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setVoidTarget(s);
                                  setVoidReason('');
                                }}
                                className="rounded-lg border border-red-200 dark:border-red-900 text-red-600 px-2.5 py-1 font-semibold"
                              >
                                Void
                              </button>
                            )}
                          </td>
                        )}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* MANAGE STATIONS TAB */}
      {tab === 'manage' && canViewManageStations && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-2 text-xs font-semibold">
              <input
                type="checkbox"
                checked={showInactiveStations}
                onChange={(e) => setShowInactiveStations(e.target.checked)}
              />
              Show deactivated stations
            </label>
            {canManageCyber && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setBulkOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-semibold min-h-[40px]"
                >
                  <Layers className="w-4 h-4 text-green-600" /> Bulk Add (PC 1 – PC 20)
                </button>
                <button
                  type="button"
                  onClick={openAddStation}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 text-white px-4 py-2 text-xs font-semibold min-h-[40px]"
                >
                  <Plus className="w-4 h-4" /> Add Station
                </button>
              </div>
            )}
          </div>

          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                  <tr>
                    {canManageCyber && <th className="py-3 px-4">Order</th>}
                    <th className="py-3 px-4">Station</th>
                    <th className="py-3 px-4">Type</th>
                    <th className="py-3 px-4 text-right">Rate/Hr</th>
                    <th className="py-3 px-4 text-right">Min Charge</th>
                    <th className="py-3 px-4">Status</th>
                    {canManageCyber && <th className="py-3 px-4 text-right">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {branchStations.map((st, idx) => (
                    <tr key={st.id} className={st.active === false ? 'opacity-60' : ''}>
                      {canManageCyber && (
                        <td className="py-2.5 px-4">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={idx === 0}
                              onClick={() => void handleMoveStation(idx, -1)}
                              className="p-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                              aria-label="Move up"
                            >
                              <ArrowUp className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              disabled={idx === branchStations.length - 1}
                              onClick={() => void handleMoveStation(idx, 1)}
                              className="p-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40"
                              aria-label="Move down"
                            >
                              <ArrowDown className="w-3 h-3" />
                            </button>
                          </div>
                        </td>
                      )}
                      <td className="py-2.5 px-4 font-bold">{st.name}</td>
                      <td className="py-2.5 px-4">{st.type || 'PC'}</td>
                      <td className="py-2.5 px-4 text-right font-mono">{formatKES(st.ratePerHour)}</td>
                      <td className="py-2.5 px-4 text-right font-mono">{formatKES(st.minCharge)}</td>
                      <td className="py-2.5 px-4 uppercase font-mono text-[11px]">{st.status}</td>
                      {canManageCyber && (
                        <td className="py-2.5 px-4 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditStation(st)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 font-semibold"
                            >
                              <Settings2 className="w-3 h-3" /> Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleToggleStationActive(st)}
                              className="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 font-semibold"
                            >
                              {st.active === false ? 'Reactivate' : 'Deactivate'}
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* START SESSION MODAL */}
      {startStation && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 my-auto">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold">Start Session · {startStation.name}</h3>
                <p className="text-xs text-slate-500">
                  {startStation.type || 'PC'} · {formatKES(startStation.ratePerHour)}/hr (min{' '}
                  {formatKES(startStation.minCharge)})
                </p>
              </div>
              <button type="button" onClick={() => setStartStation(null)} className="p-1.5 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleStartSession} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Billing Mode</label>
                <div className="grid grid-cols-2 gap-2">
                  {[
                    { id: 'per_hour', label: `Per Hour (${formatKES(startStation.ratePerHour)})` },
                    {
                      id: 'per_minute',
                      label: `Per Minute (${formatKES(business?.settings.cyberPerMinuteRate ?? Number((startStation.ratePerHour / 60).toFixed(2)))})`,
                    },
                    {
                      id: 'daily_pass',
                      label: `Daily Pass (${formatKES(business?.settings.cyberDailyPassRate ?? 250)})`,
                    },
                    { id: 'prepaid_package', label: 'Prepaid Pkg / Voucher' },
                  ].map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setStartBillingMode(m.id as CyberBillingMode)}
                      className={`px-3 py-2 rounded-xl border text-xs font-semibold text-left ${
                        startBillingMode === m.id
                          ? 'bg-blue-900 text-white border-blue-900'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {m.label}
                    </button>
                  ))}
                </div>
              </div>

              {startBillingMode === 'prepaid_package' && (
                <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3 space-y-2.5">
                  <div>
                    <label className="block text-xs font-semibold mb-1">
                      Enter Voucher Code (if customer has one)
                    </label>
                    <input
                      type="text"
                      value={startVoucherCode}
                      onChange={(e) => setStartVoucherCode(e.target.value.toUpperCase())}
                      placeholder="e.g. CYB-4K9M2P"
                      className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono uppercase"
                    />
                    {matchedVoucher && (
                      <div className="mt-1 text-[11px] font-semibold text-green-600">
                        Matched: {matchedVoucher.packageName} ({matchedVoucher.minutes} min ·{' '}
                        {matchedVoucher.status.toUpperCase()})
                      </div>
                    )}
                  </div>
                  {!startVoucherCode.trim() && (
                    <div>
                      <label className="block text-xs font-semibold mb-1">Or Select Package</label>
                      <select
                        value={startPackageId}
                        onChange={(e) => setStartPackageId(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
                      >
                        <option value="">-- Choose package --</option>
                        {packages
                          .filter((p) => p.active)
                          .map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name} ({p.minutes} min · {formatKES(p.price)})
                            </option>
                          ))}
                      </select>
                    </div>
                  )}
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold mb-1">
                  Customer (Optional — leave blank for Walk-in)
                </label>
                <input
                  type="text"
                  value={startCustSearch}
                  onChange={(e) => setStartCustSearch(e.target.value)}
                  placeholder="Filter registered customer by name/phone..."
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs mb-1.5"
                />
                <select
                  value={startCustId}
                  onChange={(e) => setStartCustId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                >
                  <option value="">Walk-in Customer</option>
                  {filteredStartCustomers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.phone})
                      {walletEnabled && Number(c.prepaidWalletBalance || 0) > 0
                        ? ` · Wallet ${formatKES(Number(c.prepaidWalletBalance || 0))}`
                        : ''}
                    </option>
                  ))}
                </select>
                {!startCustId && (
                  <input
                    type="text"
                    value={startWalkIn}
                    onChange={(e) => setStartWalkIn(e.target.value)}
                    placeholder="Or type walk-in label (e.g. Student Blue Shirt)"
                    className="mt-1.5 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs"
                  />
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Session Notes (Optional)</label>
                <input
                  type="text"
                  value={startNotes}
                  onChange={(e) => setStartNotes(e.target.value)}
                  placeholder="e.g. Typing assignment"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>

              <SaveErrorBanner error={startError} onDismiss={() => setStartError(null)} />
              <button
                type="submit"
                disabled={starting}
                className="w-full rounded-xl bg-green-600 hover:bg-green-700 text-white py-3 text-xs font-bold min-h-[46px] flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {starting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                Start Timer Now
              </button>
            </form>
          </div>
        </div>
      )}

      {/* ADD SERVICES OR RETAIL PRODUCTS MODAL */}
      {extrasSession && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
          <div className="w-full max-w-2xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 my-auto">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold">
                  Add Services / Items · {extrasSession.stationName}
                </h3>
                <p className="text-xs text-slate-500">{extrasSession.customerName}</p>
              </div>
              <button
                type="button"
                onClick={() => setExtrasSession(null)}
                className="p-1.5 text-slate-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <SaveErrorBanner error={extrasError} onDismiss={() => setExtrasError(null)} />

            <input
              type="text"
              value={extrasSearch}
              onChange={(e) => setExtrasSearch(e.target.value)}
              placeholder="Search printing, scanning, KRA, flash drive, stationery..."
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
            />

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 max-h-[340px] overflow-y-auto">
              <div className="space-y-2">
                <div className="text-[11px] font-bold uppercase text-slate-400">Cyber Services</div>
                {activeServices
                  .filter(
                    (s) =>
                      !extrasSearch.trim() ||
                      s.name.toLowerCase().includes(extrasSearch.toLowerCase())
                  )
                  .map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      disabled={extrasSaving}
                      onClick={() => void handleAddServiceToSession(s)}
                      className="w-full flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs hover:border-blue-900 text-left"
                    >
                      <span className="font-semibold truncate pr-2">{s.name}</span>
                      <span className="font-mono font-bold text-blue-900 dark:text-blue-400 shrink-0">
                        {formatKES(s.price)}
                      </span>
                    </button>
                  ))}
              </div>

              <div className="space-y-2">
                <div className="text-[11px] font-bold uppercase text-slate-400">
                  Retail Products (Stock Deducted on Pay)
                </div>
                {branchProducts
                  .filter(
                    (p) =>
                      !extrasSearch.trim() ||
                      p.name.toLowerCase().includes(extrasSearch.toLowerCase())
                  )
                  .slice(0, 30)
                  .map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      disabled={extrasSaving}
                      onClick={() => void handleAddProductToSession(p)}
                      className="w-full flex items-center justify-between rounded-xl border border-slate-200 dark:border-slate-800 px-3 py-2 text-xs hover:border-green-600 text-left"
                    >
                      <div className="min-w-0 pr-2">
                        <div className="font-semibold truncate">{p.name}</div>
                        <div className="text-[10px] text-slate-400 font-mono">
                          Stock: {p.stockQty} {p.unit}
                        </div>
                      </div>
                      <span className="font-mono font-bold text-green-600 shrink-0">
                        {formatKES(p.sellingPrice)}
                      </span>
                    </button>
                  ))}
              </div>
            </div>

            {((extrasSession.services || []).length > 0 || (extrasSession.items || []).length > 0) && (
              <div className="border-t border-slate-100 dark:border-slate-800 pt-3 space-y-1.5 text-xs">
                <div className="font-bold">Attached to Session:</div>
                {(extrasSession.services || []).map((s, idx) => (
                  <div key={`s_${idx}`} className="flex items-center justify-between">
                    <span>
                      {s.name} × {s.qty}
                    </span>
                    <div className="flex items-center gap-2 font-mono">
                      <span>{formatKES(s.total)}</span>
                      <button
                        type="button"
                        onClick={() => void handleRemoveExtra('service', idx)}
                        className="text-red-500 font-bold"
                      >
                        ×
                      </button>
                    </div>
                  </div>
                ))}
                {(extrasSession.items || []).map((it, idx) => (
                  <div key={`i_${idx}`} className="flex items-center justify-between">
                    <span>
                      {it.name} × {it.qty}
                    </span>
                    <div className="flex items-center gap-2 font-mono">
                      <span>{formatKES(it.total)}</span>
                      <button
                        type="button"
                        onClick={() => void handleRemoveExtra('item', idx)}
                        className="text-red-500 font-bold"
                      >
                        ×
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TRANSFER STATION MODAL */}
      {transferSession && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">
                Transfer from {transferSession.stationName}
              </h3>
              <button
                type="button"
                onClick={() => setTransferSession(null)}
                className="p-1 text-slate-400"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleConfirmTransfer} className="space-y-3">
              {freeTransferStations.length === 0 ? (
                <p className="text-xs text-slate-500">
                  No other free stations available right now.
                </p>
              ) : (
                <select
                  required
                  value={transferTargetId}
                  onChange={(e) => setTransferTargetId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 text-xs"
                >
                  <option value="">Select destination free station...</option>
                  {freeTransferStations.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.name} ({st.type || 'PC'})
                    </option>
                  ))}
                </select>
              )}
              <SaveErrorBanner error={transferError} onDismiss={() => setTransferError(null)} />
              <button
                type="submit"
                disabled={transferring || freeTransferStations.length === 0}
                className="w-full rounded-xl bg-blue-900 text-white py-2.5 text-xs font-semibold min-h-[42px] disabled:opacity-50"
              >
                {transferring ? 'Moving...' : 'Confirm Transfer'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* ADJUST / WAIVE MODAL */}
      {adjustTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Adjust / Waive · {adjustTarget.stationName}</h3>
              <button type="button" onClick={() => setAdjustTarget(null)} className="p-1 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveAdjust} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Override Time Cost (KES)</label>
                <input
                  type="number"
                  min={0}
                  value={adjTimeCost}
                  onChange={(e) => setAdjTimeCost(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Session Discount (KES)</label>
                <input
                  type="number"
                  min={0}
                  value={adjDiscount}
                  onChange={(e) => setAdjDiscount(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Reason (Logged in Audit Trail)</label>
                <input
                  type="text"
                  required
                  value={adjReason}
                  onChange={(e) => setAdjReason(e.target.value)}
                  placeholder="e.g. Power interruption / Staff error"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>
              <SaveErrorBanner error={adjustError} onDismiss={() => setAdjustError(null)} />
              <button
                type="submit"
                disabled={adjusting}
                className="w-full rounded-xl bg-blue-900 text-white py-2.5 text-xs font-semibold min-h-[42px]"
              >
                {adjusting ? 'Saving...' : 'Save Adjustment'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* STOP & SETTLEMENT MODAL */}
      {stopTarget && stopMetrics && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 overflow-y-auto">
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 my-auto">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold">
                  {stopTarget.isPendingSettle ? 'Collect Payment' : 'Stop Session & Pay'} ·{' '}
                  {stopTarget.session.stationName}
                </h3>
                <p className="text-xs text-slate-500">
                  Duration: {stopMetrics.durationMinutes} min · {stopTarget.session.customerName}
                </p>
              </div>
              <button type="button" onClick={() => setStopTarget(null)} className="p-1 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-3.5 space-y-1.5 text-xs">
              <div className="flex justify-between">
                <span>Computer / Station Time ({stopMetrics.durationMinutes} min)</span>
                <span className="font-mono font-semibold">{formatKES(stopMetrics.timeCost)}</span>
              </div>
              {stopMetrics.servicesTotal > 0 && (
                <div className="flex justify-between">
                  <span>Cyber Services ({stopTarget.session.services.length})</span>
                  <span className="font-mono font-semibold">{formatKES(stopMetrics.servicesTotal)}</span>
                </div>
              )}
              {stopMetrics.itemsTotal > 0 && (
                <div className="flex justify-between">
                  <span>Retail Items ({(stopTarget.session.items || []).length})</span>
                  <span className="font-mono font-semibold">{formatKES(stopMetrics.itemsTotal)}</span>
                </div>
              )}
              {stopMetrics.discount > 0 && (
                <div className="flex justify-between text-green-600">
                  <span>Discount</span>
                  <span className="font-mono">-{formatKES(stopMetrics.discount)}</span>
                </div>
              )}
              <div className="flex justify-between pt-2 border-t border-slate-200 dark:border-slate-800 text-base font-bold">
                <span>TOTAL DUE</span>
                <span className="font-mono text-blue-900 dark:text-blue-400">
                  {formatKES(stopMetrics.totalCost)}
                </span>
              </div>
            </div>

            {canGiveDiscounts && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div>
                  <label className="block font-semibold mb-1">Discount (KES)</label>
                  <input
                    type="number"
                    min={0}
                    value={payDiscount}
                    onChange={(e) => setPayDiscount(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Discount Reason</label>
                  <input
                    type="text"
                    value={payWaiveReason}
                    onChange={(e) => setPayWaiveReason(e.target.value)}
                    placeholder="Required if giving discount"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                  />
                </div>
              </div>
            )}

            <div className="text-xs">
              <label className="block font-semibold mb-1">Customer Account (Optional unless Credit/Wallet)</label>
              <select
                value={payCustomerId}
                onChange={(e) => setPayCustomerId(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
              >
                <option value="">Walk-in Customer</option>
                {customers
                  .filter((c) => c.active !== false)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.phone})
                      {walletEnabled ? ` · Wallet ${formatKES(Number(c.prepaidWalletBalance || 0))}` : ''}
                      {Number(c.creditBalance || 0) > 0 ? ` · Debt ${formatKES(c.creditBalance)}` : ''}
                    </option>
                  ))}
              </select>
            </div>

            {canCollectMoney && (
              <>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5 text-xs">
                  {(
                    [
                      { id: 'cash', label: 'Cash' },
                      { id: 'mpesa', label: 'M-Pesa' },
                      { id: 'card', label: 'Card' },
                      { id: 'credit', label: 'Credit' },
                      ...(walletEnabled ? [{ id: 'wallet', label: 'Wallet' }] : []),
                      { id: 'split', label: 'Split' },
                    ] as Array<{ id: PaymentMethod; label: string }>
                  ).map((pm) => (
                    <button
                      key={pm.id}
                      type="button"
                      onClick={() => setPayMethod(pm.id)}
                      className={`py-2 px-2 rounded-xl border font-semibold ${
                        payMethod === pm.id
                          ? 'bg-blue-900 text-white border-blue-900'
                          : 'border-slate-200 dark:border-slate-700'
                      }`}
                    >
                      {pm.label}
                    </button>
                  ))}
                </div>

                {payMethod === 'cash' && (
                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    <div>
                      <label className="block font-semibold mb-1">Cash Tendered (KES)</label>
                      <input
                        type="number"
                        min={0}
                        value={payTendered}
                        onChange={(e) => setPayTendered(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono"
                      />
                    </div>
                    <div className="flex flex-col justify-end pb-1">
                      <span className="text-slate-500">Change Due:</span>
                      <span className="text-base font-mono font-bold text-green-600">
                        {formatKES(Math.max(0, Number(payTendered || 0) - stopMetrics.totalCost))}
                      </span>
                    </div>
                  </div>
                )}

                {payMethod === 'mpesa' && (
                  <div className="text-xs">
                    <label className="block font-semibold mb-1">M-Pesa Reference Code</label>
                    <input
                      type="text"
                      value={payMpesaRef}
                      onChange={(e) => setPayMpesaRef(e.target.value.toUpperCase())}
                      placeholder="e.g. UC48KL92MP"
                      className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 font-mono uppercase"
                    />
                  </div>
                )}

                {payMethod === 'split' && (
                  <div className="grid grid-cols-2 gap-2 text-xs">
                    {(['cash', 'mpesa', 'card', 'credit'] as const).map((k) => (
                      <div key={k}>
                        <label className="block uppercase font-semibold mb-1 text-[10px]">{k}</label>
                        <input
                          type="number"
                          min={0}
                          value={paySplit[k]}
                          onChange={(e) =>
                            setPaySplit((p) => ({ ...p, [k]: Number(e.target.value || 0) }))
                          }
                          className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 font-mono"
                        />
                      </div>
                    ))}
                  </div>
                )}

                {(payMethod === 'credit' || (payMethod === 'split' && paySplit.credit > 0)) &&
                  isManagerOrOwner && (
                    <div className="text-xs">
                      <label className="block font-semibold mb-1">
                        Credit Limit Override Reason (if exceeding limit)
                      </label>
                      <input
                        type="text"
                        value={payCreditOverrideReason}
                        onChange={(e) => setPayCreditOverrideReason(e.target.value)}
                        placeholder="Optional unless customer credit limit exceeded"
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2"
                      />
                    </div>
                  )}
              </>
            )}

            <SaveErrorBanner error={stopError} onDismiss={() => setStopError(null)} />
            <div className="flex flex-wrap gap-2 pt-2">
              {!stopTarget.isPendingSettle && (
                <button
                  type="button"
                  disabled={settling}
                  onClick={() => void handleFinalizeSession('pending_payment')}
                  className="flex-1 rounded-xl border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 py-2.5 text-xs font-semibold min-h-[44px]"
                >
                  Save as Pending Pay
                </button>
              )}
              {canCollectMoney && (
                <button
                  type="button"
                  disabled={settling}
                  onClick={() => void handleFinalizeSession('paid')}
                  className="flex-1 rounded-xl bg-green-600 hover:bg-green-700 text-white py-2.5 text-xs font-bold min-h-[44px] flex items-center justify-center gap-1.5"
                >
                  {settling ? <Loader2 className="w-4 h-4 animate-spin" /> : <Receipt className="w-4 h-4" />}
                  Confirm Paid &amp; Receipt
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* VOID SESSION MODAL */}
      {voidTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <h3 className="text-base font-bold text-red-600">
              Void Session · {voidTarget.stationName}
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Sessions are never deleted. Voiding keeps the audit record and frees the station.
            </p>
            <form onSubmit={handleConfirmVoid} className="space-y-3">
              <input
                type="text"
                required
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                placeholder="Reason for voiding (min 3 chars)"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
              />
              <SaveErrorBanner error={voidError} onDismiss={() => setVoidError(null)} />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setVoidTarget(null)}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={voiding}
                  className="rounded-xl bg-red-600 text-white px-4 py-2 text-xs font-semibold"
                >
                  {voiding ? 'Voiding...' : 'Confirm Void'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ADD / EDIT STATION MODAL */}
      {stationModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">
                {editingStation ? `Edit ${editingStation.name}` : 'Add Cyber Station'}
              </h3>
              <button type="button" onClick={() => setStationModalOpen(false)} className="p-1 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveStation} className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Station Name</label>
                  <input
                    type="text"
                    required
                    value={stName}
                    onChange={(e) => setStName(e.target.value)}
                    placeholder="e.g. PC 1 / Gaming 2"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Station Type</label>
                  <select
                    value={stType}
                    onChange={(e) => setStType(e.target.value as CyberStationType)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  >
                    {STATION_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Hourly Rate (KES)</label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={stRate}
                    onChange={(e) => setStRate(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Min Charge (KES)</label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={stMinCharge}
                    onChange={(e) => setStMinCharge(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                  />
                </div>
              </div>

              {editingStation && editingStation.status !== 'in_use' && editingStation.status !== 'paused' && (
                <div>
                  <label className="block text-xs font-semibold mb-1">Status</label>
                  <select
                    value={stStatusEdit}
                    onChange={(e) => setStStatusEdit(e.target.value as CyberStationStatus)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  >
                    <option value="free">Free</option>
                    <option value="reserved">Reserved</option>
                    <option value="offline">Offline / Out of Order</option>
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold mb-1">Notes (Optional)</label>
                <input
                  type="text"
                  value={stNotes}
                  onChange={(e) => setStNotes(e.target.value)}
                  placeholder="Specs, GPU, printer model, maintenance notes..."
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>

              <SaveErrorBanner error={stationError} onDismiss={() => setStationError(null)} />
              <button
                type="submit"
                disabled={stSaving}
                className="w-full rounded-xl bg-blue-900 text-white py-2.5 text-xs font-semibold min-h-[42px]"
              >
                {stSaving ? 'Saving...' : 'Save Station'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* BULK ADD STATIONS MODAL */}
      {bulkOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Bulk Add Stations (e.g. PC 1 to PC 20)</h3>
              <button type="button" onClick={() => setBulkOpen(false)} className="p-1 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleBulkAddStations} className="space-y-3">
              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold mb-1">Prefix</label>
                  <input
                    type="text"
                    required
                    value={bulkPrefix}
                    onChange={(e) => setBulkPrefix(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">From #</label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={bulkStart}
                    onChange={(e) => setBulkStart(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">To #</label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={bulkEnd}
                    onChange={(e) => setBulkEnd(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Station Type</label>
                <select
                  value={bulkType}
                  onChange={(e) => setBulkType(e.target.value as CyberStationType)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                >
                  {STATION_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Hourly Rate (KES)</label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={bulkRate}
                    onChange={(e) => setBulkRate(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Min Charge (KES)</label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={bulkMin}
                    onChange={(e) => setBulkMin(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                  />
                </div>
              </div>
              <SaveErrorBanner error={bulkError} onDismiss={() => setBulkError(null)} />
              <button
                type="submit"
                disabled={bulkSaving}
                className="w-full rounded-xl bg-green-600 hover:bg-green-700 text-white py-2.5 text-xs font-semibold min-h-[42px]"
              >
                {bulkSaving ? 'Creating...' : 'Create Stations'}
              </button>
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
