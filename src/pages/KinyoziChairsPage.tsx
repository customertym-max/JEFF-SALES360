import React, { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Armchair,
  CheckCircle2,
  Clock,
  Edit3,
  Layers,
  Loader2,
  Play,
  Plus,
  Settings2,
  Square,
  Trash2,
  User,
  Wrench,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/Toast';
import {
  bulkCreateKinyoziChairs,
  saveKinyoziChair,
  softDeleteKinyoziChair,
  updateKinyoziChairStatus,
} from '../services/firestoreService';
import { formatDurationHMS } from '../utils/cyberBilling';
import { SaveErrorBanner } from '../components/SaveErrorBanner';
import { handleSaveFailure, SaveErrorState } from '../utils/safeSave';
import {
  bulkKinyoziChairsSchema,
  kinyoziChairSchema,
} from '../utils/validation';
import {
  KinyoziBarber,
  KinyoziChair,
  KinyoziChairStatus,
  KinyoziChairType,
  KinyoziService,
} from '../types';

const CHAIR_TYPES: KinyoziChairType[] = [
  'Barber Chair',
  'Wash Basin',
  'Styling Station',
  'VIP Booth',
  'Other',
];

function chairStatusStyle(status: KinyoziChairStatus): {
  card: string;
  badge: string;
  label: string;
} {
  switch (status) {
    case 'busy':
      return {
        card: 'border-blue-300 dark:border-blue-800 bg-blue-50/40 dark:bg-blue-950/20',
        badge: 'bg-blue-900 text-white',
        label: 'BUSY',
      };
    case 'reserved':
      return {
        card: 'border-purple-300 dark:border-purple-800 bg-purple-50/40 dark:bg-purple-950/20',
        badge: 'bg-purple-600 text-white',
        label: 'RESERVED',
      };
    case 'out_of_service':
      return {
        card: 'border-red-200 dark:border-red-900 bg-slate-100/70 dark:bg-slate-900/60 opacity-85',
        badge: 'bg-red-600 text-white',
        label: 'OUT OF SERVICE',
      };
    default:
      return {
        card: 'border-green-200 dark:border-green-900/70 bg-white dark:bg-slate-900',
        badge: 'bg-green-600 text-white',
        label: 'FREE',
      };
  }
}

export const KinyoziChairsPage: React.FC<{
  chairs: KinyoziChair[];
  barbers: KinyoziBarber[];
  services: KinyoziService[];
  onNavigate: (tab: string) => void;
}> = ({ chairs, barbers, services, onNavigate }) => {
  const { business, activeBranchId, branches, user, member, permissions, isReadOnlyInspect } =
    useAuth();
  const { showToast } = useToast();

  const [nowMs, setNowMs] = useState(() => Date.now());
  const [statusFilter, setStatusFilter] = useState<'all' | KinyoziChairStatus>('all');
  const [showArchived, setShowArchived] = useState(false);

  // Add / Edit Chair Modal
  const [chairModalOpen, setChairModalOpen] = useState(false);
  const [editingChair, setEditingChair] = useState<KinyoziChair | null>(null);
  const [chairName, setChairName] = useState('');
  const [chairType, setChairType] = useState<KinyoziChairType>('Barber Chair');
  const [chairBarberId, setChairBarberId] = useState('');
  const [chairNotes, setChairNotes] = useState('');
  const [savingChair, setSavingChair] = useState(false);

  // Bulk Add Chairs Modal
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkPrefix, setBulkPrefix] = useState('Chair');
  const [bulkStart, setBulkStart] = useState('1');
  const [bulkEnd, setBulkEnd] = useState('4');
  const [bulkType, setBulkType] = useState<KinyoziChairType>('Barber Chair');
  const [bulking, setBulking] = useState(false);

  // Seat / Start Chair Modal
  const [seatTarget, setSeatTarget] = useState<KinyoziChair | null>(null);
  const [seatBarberId, setSeatBarberId] = useState('');
  const [seatCustomerName, setSeatCustomerName] = useState('');
  const [seatServiceName, setSeatServiceName] = useState('');
  const [seating, setSeating] = useState(false);

  // Archive confirm modal
  const [archiveTarget, setArchiveTarget] = useState<KinyoziChair | null>(null);
  const [archiving, setArchiving] = useState(false);

  const [pageError, setPageError] = useState<SaveErrorState | null>(null);
  const [chairError, setChairError] = useState<SaveErrorState | null>(null);
  const [bulkError, setBulkError] = useState<SaveErrorState | null>(null);
  const [seatError, setSeatError] = useState<SaveErrorState | null>(null);
  const [archiveError, setArchiveError] = useState<SaveErrorState | null>(null);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const canManageStructure =
    !isReadOnlyInspect &&
    (member?.role === 'owner' ||
      member?.role === 'manager' ||
      Boolean(permissions.manageBarbers) ||
      Boolean(permissions.manageServices));

  const canUpdateBoard =
    !isReadOnlyInspect &&
    (canManageStructure ||
      Boolean(permissions.runQueue) ||
      Boolean(permissions.makeSales));

  const activeBranchName =
    branches.find((b) => b.id === activeBranchId)?.name || 'Main Branch';

  const branchChairs = useMemo(
    () =>
      chairs
        .filter((c) => c.branchId === activeBranchId)
        .sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0) || a.name.localeCompare(b.name)),
    [chairs, activeBranchId]
  );

  const activeBranchChairs = useMemo(
    () => branchChairs.filter((c) => c.active),
    [branchChairs]
  );
  const archivedCount = useMemo(
    () => branchChairs.filter((c) => !c.active).length,
    [branchChairs]
  );

  const branchBarbers = useMemo(
    () => barbers.filter((b) => b.active && b.branchId === activeBranchId),
    [barbers, activeBranchId]
  );

  const activeServices = useMemo(
    () => services.filter((s) => s.active),
    [services]
  );

  const counts = useMemo(() => {
    return {
      free: activeBranchChairs.filter((c) => c.status === 'free').length,
      busy: activeBranchChairs.filter((c) => c.status === 'busy').length,
      reserved: activeBranchChairs.filter((c) => c.status === 'reserved').length,
      out_of_service: activeBranchChairs.filter((c) => c.status === 'out_of_service').length,
    };
  }, [activeBranchChairs]);

  const visibleChairs = useMemo(() => {
    if (showArchived) return branchChairs.filter((c) => !c.active);
    if (statusFilter === 'all') return activeBranchChairs;
    return activeBranchChairs.filter((c) => c.status === statusFilter);
  }, [branchChairs, activeBranchChairs, showArchived, statusFilter]);

  const openNewChair = () => {
    if (!canManageStructure) return;
    setEditingChair(null);
    setChairName(`Chair ${activeBranchChairs.length + 1}`);
    setChairType('Barber Chair');
    setChairBarberId('');
    setChairNotes('');
    setChairModalOpen(true);
  };

  const openEditChair = (c: KinyoziChair) => {
    if (!canManageStructure) return;
    setEditingChair(c);
    setChairName(c.name);
    setChairType(c.chairType);
    setChairBarberId(c.assignedBarberId || '');
    setChairNotes(c.notes || '');
    setChairModalOpen(true);
  };

  const handleSaveChair = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!business || !user || savingChair || !canManageStructure) return;
    const parsed = kinyoziChairSchema.safeParse({
      name: chairName,
      chairType,
      notes: chairNotes,
    });
    if (!parsed.success) {
      showToast(parsed.error.issues[0]?.message || 'Check chair details.', 'error');
      return;
    }
    const assignedBarber = branchBarbers.find((b) => b.id === chairBarberId);
    setSavingChair(true);
    setChairError(null);
    try {
      await saveKinyoziChair({
        businessId: business.id,
        chair: {
          id: editingChair?.id,
          branchId: activeBranchId,
          name: parsed.data.name,
          chairType: parsed.data.chairType,
          status: editingChair?.status || 'free',
          assignedBarberId: assignedBarber?.id || '',
          assignedBarberName: assignedBarber?.name || '',
          currentCustomerName: editingChair?.currentCustomerName || '',
          currentServiceName: editingChair?.currentServiceName || '',
          serviceStartedAt: editingChair?.serviceStartedAt || '',
          notes: parsed.data.notes || '',
          sortOrder: editingChair?.sortOrder ?? activeBranchChairs.length + 1,
          active: true,
        },
        isUpdate: Boolean(editingChair),
        actorUid: user.uid,
        actorName: member?.name || user.email || 'Staff',
      });
      showToast(editingChair ? 'Chair updated' : 'Chair added', 'success');
      setChairModalOpen(false);
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManageStructure,
        actionLabel: 'save kinyozi chairs',
        requiredPermission: 'manageBarbers',
        route: 'kinyozi-chairs-save',
        path: `businesses/${business.id}/kinyoziChairs`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Could not save chair.',
      });
      setChairError(errState);
      showToast(errState.message, 'error');
    } finally {
      setSavingChair(false);
    }
  };

  const handleBulkAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!business || !user || bulking || !canManageStructure) return;
    const parsed = bulkKinyoziChairsSchema.safeParse({
      prefix: bulkPrefix,
      startNum: bulkStart,
      endNum: bulkEnd,
      chairType: bulkType,
    });
    if (!parsed.success) {
      showToast(parsed.error.issues[0]?.message || 'Check bulk chair numbers.', 'error');
      return;
    }
    if (parsed.data.endNum < parsed.data.startNum) {
      showToast('End number must be greater than or equal to start number.', 'error');
      return;
    }
    setBulking(true);
    setBulkError(null);
    try {
      const created = await bulkCreateKinyoziChairs({
        businessId: business.id,
        branchId: activeBranchId,
        prefix: parsed.data.prefix,
        startNum: parsed.data.startNum,
        endNum: parsed.data.endNum,
        chairType: parsed.data.chairType,
        baseSortOrder: activeBranchChairs.length,
        actorUid: user.uid,
        actorName: member?.name || user.email || 'Staff',
      });
      showToast(`Created ${created} chairs`, 'success');
      setBulkOpen(false);
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManageStructure,
        actionLabel: 'bulk add kinyozi chairs',
        requiredPermission: 'manageBarbers',
        route: 'kinyozi-chairs-bulk-add',
        path: `businesses/${business.id}/kinyoziChairs`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Could not bulk add chairs.',
      });
      setBulkError(errState);
      showToast(errState.message, 'error');
    } finally {
      setBulking(false);
    }
  };

  const openSeatModal = (chair: KinyoziChair) => {
    if (!canUpdateBoard) return;
    setSeatTarget(chair);
    const defaultBarber =
      branchBarbers.find((b) => b.id === chair.assignedBarberId) ||
      branchBarbers.find((b) => b.chairId === chair.id);
    setSeatBarberId(defaultBarber?.id || '');
    setSeatCustomerName(chair.currentCustomerName || '');
    setSeatServiceName(chair.currentServiceName || activeServices[0]?.name || '');
    setSeatError(null);
  };

  const handleSeatCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!business || !seatTarget || seating || !canUpdateBoard) return;
    const pickedBarber = branchBarbers.find((b) => b.id === seatBarberId);
    setSeating(true);
    setSeatError(null);
    try {
      await updateKinyoziChairStatus({
        businessId: business.id,
        chairId: seatTarget.id,
        status: 'busy',
        assignedBarberId: pickedBarber?.id || '',
        assignedBarberName: pickedBarber?.name || '',
        currentCustomerName: seatCustomerName.trim() || 'Walk-in Client',
        currentServiceName: seatServiceName.trim() || 'Service',
        serviceStartedAt: new Date().toISOString(),
      });
      showToast(`${seatTarget.name} marked Busy`, 'success');
      setSeatTarget(null);
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canUpdateBoard,
        actionLabel: 'seat client on chair',
        requiredPermission: 'runQueue',
        route: 'kinyozi-chairs-seat',
        path: `businesses/${business.id}/kinyoziChairs/${seatTarget.id}`,
        uid: user?.uid,
        member,
        business,
        fallbackMessage: 'Could not update chair status.',
      });
      setSeatError(errState);
      showToast(errState.message, 'error');
    } finally {
      setSeating(false);
    }
  };

  const handleQuickStatus = async (chair: KinyoziChair, nextStatus: KinyoziChairStatus) => {
    if (!business || !canUpdateBoard) return;
    setPageError(null);
    try {
      await updateKinyoziChairStatus({
        businessId: business.id,
        chairId: chair.id,
        status: nextStatus,
        assignedBarberId: chair.assignedBarberId,
        assignedBarberName: chair.assignedBarberName,
      });
      showToast(`${chair.name} marked ${nextStatus.replace('_', ' ')}`, 'info');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canUpdateBoard,
        actionLabel: 'update chair status',
        requiredPermission: 'runQueue',
        route: 'kinyozi-chairs-status',
        path: `businesses/${business.id}/kinyoziChairs/${chair.id}`,
        uid: user?.uid,
        member,
        business,
        fallbackMessage: 'Could not update chair status.',
      });
      setPageError(errState);
      showToast(errState.message, 'error');
    }
  };

  const handleConfirmArchive = async () => {
    if (!business || !user || !archiveTarget || archiving || !canManageStructure) return;
    setArchiving(true);
    setArchiveError(null);
    try {
      await softDeleteKinyoziChair({
        businessId: business.id,
        chairId: archiveTarget.id,
        chairName: archiveTarget.name,
        actorUid: user.uid,
        actorName: member?.name || user.email || 'Staff',
      });
      showToast(`${archiveTarget.name} archived`, 'info');
      setArchiveTarget(null);
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManageStructure,
        actionLabel: 'archive kinyozi chair',
        requiredPermission: 'manageBarbers',
        route: 'kinyozi-chairs-archive',
        path: `businesses/${business.id}/kinyoziChairs/${archiveTarget.id}`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Could not archive chair.',
      });
      setArchiveError(errState);
      showToast(errState.message, 'error');
    } finally {
      setArchiving(false);
    }
  };

  const chairsDisabledInSettings = business?.settings?.kinyoziChairsEnabled === false;

  return (
    <div className="space-y-5">
      <SaveErrorBanner error={pageError} onDismiss={() => setPageError(null)} />
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Chairs & Stations — {activeBranchName}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Live board showing each barber chair or wash basin, assigned barber, current client, and elapsed service timer.
          </p>
        </div>

        {canManageStructure && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setBulkOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[44px]"
            >
              <Layers className="w-4 h-4 text-blue-700 dark:text-blue-400" />
              Bulk Add Chairs
            </button>
            <button
              type="button"
              onClick={openNewChair}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-4 py-2.5 text-xs font-semibold min-h-[44px]"
            >
              <Plus className="w-4 h-4" />
              Add Chair
            </button>
          </div>
        )}
      </div>

      {chairsDisabledInSettings && (
        <div className="rounded-2xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-amber-900 dark:text-amber-200">
            <span className="font-bold">Chairs tracking is switched off in Settings.</span> You can switch it back on anytime to show Chairs & Stations in your sidebar.
          </div>
          <button
            type="button"
            onClick={() => onNavigate('settings')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-600 text-white text-xs font-semibold min-h-[38px]"
          >
            <Settings2 className="w-3.5 h-3.5" />
            Open Settings
          </button>
        </div>
      )}

      {/* Status Filter Pills / Summary */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => {
            setShowArchived(false);
            setStatusFilter('all');
          }}
          className={`px-3.5 py-2 rounded-xl text-xs font-semibold min-h-[40px] border ${
            !showArchived && statusFilter === 'all'
              ? 'bg-blue-900 text-white border-blue-900'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
          }`}
        >
          All ({activeBranchChairs.length})
        </button>
        <button
          type="button"
          onClick={() => {
            setShowArchived(false);
            setStatusFilter('free');
          }}
          className={`px-3.5 py-2 rounded-xl text-xs font-semibold min-h-[40px] border ${
            !showArchived && statusFilter === 'free'
              ? 'bg-green-600 text-white border-green-600'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-green-700 dark:text-green-400'
          }`}
        >
          Free ({counts.free})
        </button>
        <button
          type="button"
          onClick={() => {
            setShowArchived(false);
            setStatusFilter('busy');
          }}
          className={`px-3.5 py-2 rounded-xl text-xs font-semibold min-h-[40px] border ${
            !showArchived && statusFilter === 'busy'
              ? 'bg-blue-800 text-white border-blue-800'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-blue-700 dark:text-blue-400'
          }`}
        >
          Busy ({counts.busy})
        </button>
        <button
          type="button"
          onClick={() => {
            setShowArchived(false);
            setStatusFilter('reserved');
          }}
          className={`px-3.5 py-2 rounded-xl text-xs font-semibold min-h-[40px] border ${
            !showArchived && statusFilter === 'reserved'
              ? 'bg-purple-600 text-white border-purple-600'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-purple-700 dark:text-purple-400'
          }`}
        >
          Reserved ({counts.reserved})
        </button>
        <button
          type="button"
          onClick={() => {
            setShowArchived(false);
            setStatusFilter('out_of_service');
          }}
          className={`px-3.5 py-2 rounded-xl text-xs font-semibold min-h-[40px] border ${
            !showArchived && statusFilter === 'out_of_service'
              ? 'bg-red-600 text-white border-red-600'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-red-600 dark:text-red-400'
          }`}
        >
          Out of Service ({counts.out_of_service})
        </button>
        <button
          type="button"
          onClick={() => setShowArchived((v) => !v)}
          className={`ml-auto inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold min-h-[40px] border ${
            showArchived
              ? 'bg-amber-100 dark:bg-amber-950/40 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-500'
          }`}
        >
          <Archive className="w-3.5 h-3.5" />
          Archived ({archivedCount})
        </button>
      </div>

      {/* Chair Grid / Empty State */}
      {activeBranchChairs.length === 0 && !showArchived ? (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-10 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-blue-50 dark:bg-blue-950/40 text-blue-900 dark:text-blue-400 flex items-center justify-center mx-auto">
            <Armchair className="w-6 h-6" />
          </div>
          <div className="max-w-md mx-auto space-y-1">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              No chairs set up for {activeBranchName}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Add your barber chairs, wash basins, or styling stations to track who is busy, free, reserved, or out of service.
            </p>
          </div>
          {canManageStructure && (
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => setBulkOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-4 py-2.5 text-xs font-semibold min-h-[44px]"
              >
                <Layers className="w-4 h-4" />
                Bulk Add Chairs (1–4)
              </button>
              <button
                type="button"
                onClick={openNewChair}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2.5 text-xs font-semibold min-h-[44px]"
              >
                <Plus className="w-4 h-4" />
                Add Single Chair
              </button>
            </div>
          )}
        </div>
      ) : visibleChairs.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 text-center text-xs text-slate-500">
          No chairs match the selected filter.
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          {visibleChairs.map((chair) => {
            const st = chairStatusStyle(chair.status);
            const elapsedMs =
              chair.status === 'busy' && chair.serviceStartedAt
                ? Math.max(0, nowMs - new Date(chair.serviceStartedAt).getTime())
                : 0;
            const defaultBarberForChair = branchBarbers.find(
              (b) => b.id === chair.assignedBarberId || b.chairId === chair.id
            );

            return (
              <div
                key={chair.id}
                className={`rounded-2xl border p-4 flex flex-col justify-between gap-3 ${st.card}`}
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-sm font-bold text-slate-900 dark:text-white">
                        {chair.name}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        {chair.chairType}
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-md text-[10px] font-bold tracking-wide ${st.badge}`}
                    >
                      {chair.active ? st.label : 'ARCHIVED'}
                    </span>
                  </div>

                  {/* Assigned Barber */}
                  <div className="flex items-center gap-1.5 text-xs text-slate-700 dark:text-slate-300">
                    <User className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="truncate">
                      {chair.assignedBarberName || defaultBarberForChair?.name || 'Unassigned barber'}
                    </span>
                  </div>

                  {/* Busy Details & Elapsed Timer */}
                  {chair.status === 'busy' && (
                    <div className="rounded-xl bg-white/80 dark:bg-slate-900/80 border border-blue-200 dark:border-blue-800 p-2.5 space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-slate-900 dark:text-white truncate">
                          {chair.currentCustomerName || 'Walk-in Client'}
                        </span>
                        <span className="inline-flex items-center gap-1 font-mono font-bold text-blue-800 dark:text-blue-300 tabular-nums">
                          <Clock className="w-3 h-3" />
                          {formatDurationHMS(elapsedMs)}
                        </span>
                      </div>
                      {chair.currentServiceName && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {chair.currentServiceName}
                        </div>
                      )}
                    </div>
                  )}

                  {chair.notes && (
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 italic truncate">
                      {chair.notes}
                    </div>
                  )}
                </div>

                {/* Actions */}
                {chair.active && (canUpdateBoard || canManageStructure) && (
                  <div className="pt-2 border-t border-slate-200/70 dark:border-slate-800 flex flex-wrap items-center gap-1.5">
                    {canUpdateBoard && (
                      <>
                        {chair.status === 'free' || chair.status === 'reserved' ? (
                          <button
                            type="button"
                            onClick={() => openSeatModal(chair)}
                            className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-2 rounded-xl bg-blue-900 hover:bg-blue-800 text-white text-xs font-semibold min-h-[40px]"
                          >
                            <Play className="w-3.5 h-3.5" />
                            Seat
                          </button>
                        ) : chair.status === 'busy' ? (
                          <button
                            type="button"
                            onClick={() => void handleQuickStatus(chair, 'free')}
                            className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-2 rounded-xl bg-green-600 hover:bg-green-700 text-white text-xs font-semibold min-h-[40px]"
                          >
                            <Square className="w-3.5 h-3.5" />
                            Mark Free
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => void handleQuickStatus(chair, 'free')}
                            className="flex-1 inline-flex items-center justify-center gap-1 px-2.5 py-2 rounded-xl bg-green-600 hover:bg-green-700 text-white text-xs font-semibold min-h-[40px]"
                          >
                            Restore Free
                          </button>
                        )}

                        {chair.status === 'free' && (
                          <button
                            type="button"
                            onClick={() => void handleQuickStatus(chair, 'reserved')}
                            className="px-2.5 py-2 rounded-xl border border-purple-200 dark:border-purple-800 text-purple-700 dark:text-purple-300 text-xs font-semibold min-h-[40px]"
                            title="Reserve chair"
                          >
                            Reserve
                          </button>
                        )}

                        {chair.status !== 'out_of_service' && chair.status !== 'busy' && (
                          <button
                            type="button"
                            onClick={() => void handleQuickStatus(chair, 'out_of_service')}
                            className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-600 min-h-[40px] min-w-[40px] inline-flex items-center justify-center"
                            title="Mark Out of Service"
                          >
                            <Wrench className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </>
                    )}

                    {canManageStructure && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditChair(chair)}
                          className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[40px] min-w-[40px] inline-flex items-center justify-center"
                          title="Edit chair"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setArchiveTarget(chair)}
                          className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 min-h-[40px] min-w-[40px] inline-flex items-center justify-center"
                          title="Archive chair"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Add / Edit Chair Modal */}
      {chairModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-md shadow-xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {editingChair ? `Edit ${editingChair.name}` : 'Add Chair / Station'}
              </h3>
              <button
                type="button"
                onClick={() => setChairModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSaveChair(e)} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Chair Name *
                </label>
                <input
                  type="text"
                  required
                  value={chairName}
                  onChange={(e) => setChairName(e.target.value)}
                  placeholder="Chair 1, VIP Booth, Wash Basin"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm min-h-[44px]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Chair Type
                </label>
                <select
                  value={chairType}
                  onChange={(e) => setChairType(e.target.value as KinyoziChairType)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 text-sm min-h-[44px]"
                >
                  {CHAIR_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Default Assigned Barber (Optional)
                </label>
                <select
                  value={chairBarberId}
                  onChange={(e) => setChairBarberId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 text-sm min-h-[44px]"
                >
                  <option value="">Unassigned / Shared</option>
                  {branchBarbers.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Notes
                </label>
                <input
                  type="text"
                  value={chairNotes}
                  onChange={(e) => setChairNotes(e.target.value)}
                  placeholder="e.g. Near window, kids booster seat"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm min-h-[44px]"
                />
              </div>
              <SaveErrorBanner error={chairError} onDismiss={() => setChairError(null)} />
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setChairModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold min-h-[44px]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingChair}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white text-xs font-semibold min-h-[44px] disabled:opacity-60"
                >
                  {savingChair ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                  {editingChair ? 'Save Changes' : 'Add Chair'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bulk Add Chairs Modal */}
      {bulkOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-md shadow-xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Bulk Add Chairs
              </h3>
              <button
                type="button"
                onClick={() => setBulkOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={(e) => void handleBulkAdd(e)} className="p-5 space-y-4">
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-3">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Name Prefix
                  </label>
                  <input
                    type="text"
                    required
                    value={bulkPrefix}
                    onChange={(e) => setBulkPrefix(e.target.value)}
                    placeholder="Chair"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm min-h-[44px]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Start #
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="200"
                    value={bulkStart}
                    onChange={(e) => setBulkStart(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 text-sm min-h-[44px]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    End #
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="200"
                    value={bulkEnd}
                    onChange={(e) => setBulkEnd(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 text-sm min-h-[44px]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Type
                  </label>
                  <select
                    value={bulkType}
                    onChange={(e) => setBulkType(e.target.value as KinyoziChairType)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2.5 text-xs min-h-[44px]"
                  >
                    {CHAIR_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <SaveErrorBanner error={bulkError} onDismiss={() => setBulkError(null)} />
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setBulkOpen(false)}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold min-h-[44px]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={bulking}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white text-xs font-semibold min-h-[44px] disabled:opacity-60"
                >
                  {bulking ? <Loader2 className="w-4 h-4 animate-spin" /> : <Layers className="w-4 h-4" />}
                  Create Chairs
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Seat Customer on Chair Modal */}
      {seatTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-md shadow-xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Seat Client on {seatTarget.name}
              </h3>
              <button
                type="button"
                onClick={() => setSeatTarget(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={(e) => void handleSeatCustomer(e)} className="p-5 space-y-4">
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Barber / Stylist
                </label>
                <select
                  value={seatBarberId}
                  onChange={(e) => setSeatBarberId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 text-sm min-h-[44px]"
                >
                  <option value="">Select barber (optional)</option>
                  {branchBarbers.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Customer Name (Optional)
                </label>
                <input
                  type="text"
                  value={seatCustomerName}
                  onChange={(e) => setSeatCustomerName(e.target.value)}
                  placeholder="Walk-in Client"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm min-h-[44px]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Service Being Done (Optional)
                </label>
                <input
                  type="text"
                  list="kinyozi-services-datalist"
                  value={seatServiceName}
                  onChange={(e) => setSeatServiceName(e.target.value)}
                  placeholder="Skin Fade, Beard Trim..."
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm min-h-[44px]"
                />
                <datalist id="kinyozi-services-datalist">
                  {activeServices.map((s) => (
                    <option key={s.id} value={s.name} />
                  ))}
                </datalist>
              </div>
              <SaveErrorBanner error={seatError} onDismiss={() => setSeatError(null)} />
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setSeatTarget(null)}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold min-h-[44px]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={seating}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white text-xs font-semibold min-h-[44px] disabled:opacity-60"
                >
                  {seating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                  Start Timer
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Archive Chair Confirm */}
      {archiveTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-sm p-5 space-y-4 shadow-xl">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Archive &quot;{archiveTarget.name}&quot;?
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Historical records remain intact. Archived chairs will no longer appear on the live floor board.
            </p>
            <SaveErrorBanner error={archiveError} onDismiss={() => setArchiveError(null)} />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setArchiveTarget(null)}
                className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold min-h-[44px]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={archiving}
                onClick={() => void handleConfirmArchive()}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold min-h-[44px] disabled:opacity-60"
              >
                {archiving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Archive className="w-4 h-4" />}
                Archive Chair
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
