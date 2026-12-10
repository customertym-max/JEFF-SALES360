import React, { useMemo, useState } from 'react';
import {
  Archive,
  Armchair,
  Banknote,
  Camera,
  CheckCircle2,
  Clock,
  Edit3,
  Info,
  Loader2,
  Percent,
  Phone,
  Plus,
  RotateCcw,
  Scissors,
  ShieldCheck,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/Toast';
import {
  saveKinyoziBarber,
  softDeleteKinyoziBarber,
} from '../services/firestoreService';
import { SaveErrorBanner } from '../components/SaveErrorBanner';
import { handleSaveFailure, SaveErrorState } from '../utils/safeSave';
import {
  compressImageToDataUrl,
  kinyoziBarberSchema,
} from '../utils/validation';
import {
  BusinessMember,
  formatKES,
  KinyoziBarber,
  KinyoziChair,
  KinyoziPayModel,
  KinyoziService,
} from '../types';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const PAY_MODEL_LABELS: Record<KinyoziPayModel, string> = {
  commission: 'Commission (%) per service',
  chair_rent: 'Fixed Chair Rental',
  salary_plus_commission: 'Base Salary + Commission (%)',
  fixed_per_service: 'Fixed KES per service',
};

function describePayModel(b: KinyoziBarber): string {
  switch (b.payModel) {
    case 'chair_rent':
      return `Chair rent: ${formatKES(b.chairRentAmount)} / ${b.chairRentFrequency}`;
    case 'salary_plus_commission':
      return `${formatKES(b.baseSalary)} salary + ${b.commissionRate}% comm.`;
    case 'fixed_per_service':
      return `${formatKES(b.fixedPerServiceAmount)} fixed / service`;
    default:
      return `${b.commissionRate}% commission`;
  }
}

export const KinyoziBarbersPage: React.FC<{
  barbers: KinyoziBarber[];
  chairs: KinyoziChair[];
  services: KinyoziService[];
  members: BusinessMember[];
}> = ({ barbers, chairs, services, members }) => {
  const {
    business,
    activeBranchId,
    branches,
    user,
    member,
    permissions,
    adminViewBusinessId,
    isReadOnlyInspect,
  } = useAuth();
  const { showToast } = useToast();

  const [showInactive, setShowInactive] = useState(false);

  // Add/Edit Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<KinyoziBarber | null>(null);
  const [staffUid, setStaffUid] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [chairId, setChairId] = useState('');
  const [workStart, setWorkStart] = useState('08:00');
  const [workEnd, setWorkEnd] = useState('20:00');
  const [breakStart, setBreakStart] = useState('13:00');
  const [breakEnd, setBreakEnd] = useState('14:00');
  const [daysOff, setDaysOff] = useState<string[]>(['Sun']);
  const [skills, setSkills] = useState<string[]>([]);
  const [photoUrl, setPhotoUrl] = useState('');
  const [payModel, setPayModel] = useState<KinyoziPayModel>('commission');
  const [commissionRate, setCommissionRate] = useState('40');
  const [serviceOverrides, setServiceOverrides] = useState<Record<string, string>>({});
  const [chairRentAmount, setChairRentAmount] = useState('500');
  const [chairRentFrequency, setChairRentFrequency] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [baseSalary, setBaseSalary] = useState('15000');
  const [fixedPerServiceAmount, setFixedPerServiceAmount] = useState('100');
  const [active, setActive] = useState(true);
  const [saving, setSaving] = useState(false);

  // Deactivate confirm
  const [deactivateTarget, setDeactivateTarget] = useState<KinyoziBarber | null>(null);
  const [deactivating, setDeactivating] = useState(false);

  const [pageError, setPageError] = useState<SaveErrorState | null>(null);
  const [modalError, setModalError] = useState<SaveErrorState | null>(null);
  const [deactivateError, setDeactivateError] = useState<SaveErrorState | null>(null);

  const canViewBarbers =
    member?.role === 'owner' ||
    member?.role === 'manager' ||
    Boolean(permissions.manageBarbers) ||
    !!adminViewBusinessId;

  const canManage =
    !isReadOnlyInspect &&
    (member?.role === 'owner' ||
      member?.role === 'manager' ||
      Boolean(permissions.manageBarbers));

  const activeBranchName =
    branches.find((b) => b.id === activeBranchId)?.name || 'Main Branch';

  const branchChairs = useMemo(
    () => chairs.filter((c) => c.active && c.branchId === activeBranchId),
    [chairs, activeBranchId]
  );

  const activeServices = useMemo(
    () => services.filter((s) => s.active).sort((a, b) => a.name.localeCompare(b.name)),
    [services]
  );

  const branchBarbers = useMemo(
    () =>
      barbers
        .filter((b) => b.branchId === activeBranchId)
        .filter((b) => (showInactive ? !b.active : b.active))
        .sort((a, b) => a.name.localeCompare(b.name)),
    [barbers, activeBranchId, showInactive]
  );

  const inactiveCount = useMemo(
    () => barbers.filter((b) => b.branchId === activeBranchId && !b.active).length,
    [barbers, activeBranchId]
  );

  const openNew = () => {
    if (!canManage) return;
    setEditing(null);
    setStaffUid('');
    setName('');
    setPhone('');
    setChairId('');
    setWorkStart(business?.settings?.kinyoziOpeningTime || '08:00');
    setWorkEnd(business?.settings?.kinyoziClosingTime || '20:00');
    setBreakStart('13:00');
    setBreakEnd('14:00');
    setDaysOff(['Sun']);
    setSkills(activeServices.map((s) => s.id));
    setPhotoUrl('');
    setPayModel(business?.settings?.kinyoziDefaultPayModel || 'commission');
    setCommissionRate(String(business?.settings?.kinyoziDefaultCommissionRate ?? 40));
    setServiceOverrides({});
    setChairRentAmount('500');
    setChairRentFrequency('daily');
    setBaseSalary('15000');
    setFixedPerServiceAmount('100');
    setActive(true);
    setModalOpen(true);
  };

  const openEdit = (b: KinyoziBarber) => {
    if (!canManage) return;
    setEditing(b);
    setStaffUid(b.staffUid || '');
    setName(b.name);
    setPhone(b.phone || '');
    setChairId(b.chairId || '');
    setWorkStart(b.workingHours?.start || '08:00');
    setWorkEnd(b.workingHours?.end || '20:00');
    setBreakStart(b.workingHours?.breakStart || '');
    setBreakEnd(b.workingHours?.breakEnd || '');
    setDaysOff(b.workingHours?.daysOff || []);
    setSkills(b.skills || []);
    setPhotoUrl(b.photoUrl || '');
    setPayModel(b.payModel || 'commission');
    setCommissionRate(String(b.commissionRate ?? 40));
    const overrideStrings: Record<string, string> = {};
    for (const [k, v] of Object.entries(b.serviceCommissionOverrides || {})) {
      overrideStrings[k] = String(v);
    }
    setServiceOverrides(overrideStrings);
    setChairRentAmount(String(b.chairRentAmount ?? 0));
    setChairRentFrequency(b.chairRentFrequency || 'daily');
    setBaseSalary(String(b.baseSalary ?? 0));
    setFixedPerServiceAmount(String(b.fixedPerServiceAmount ?? 0));
    setActive(b.active);
    setModalOpen(true);
  };

  const handleStaffSelect = (uid: string) => {
    setStaffUid(uid);
    const found = members.find((m) => m.uid === uid);
    if (found) {
      if (!name.trim()) setName(found.name);
      if (!phone.trim() && found.phone) setPhone(found.phone);
    }
  };

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageToDataUrl(file, 400, 0.72, 90000);
      setPhotoUrl(compressed);
    } catch {
      showToast('Could not read photo file. Try a smaller JPEG/PNG image.', 'error');
    }
  };

  const toggleDayOff = (day: string) => {
    setDaysOff((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]
    );
  };

  const toggleSkill = (srvId: string) => {
    setSkills((prev) =>
      prev.includes(srvId) ? prev.filter((id) => id !== srvId) : [...prev, srvId]
    );
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!business || !user || saving || !canManage) return;

    const parsed = kinyoziBarberSchema.safeParse({
      name,
      phone,
      payModel,
      commissionRate: payModel === 'commission' || payModel === 'salary_plus_commission' ? commissionRate : 0,
      chairRentAmount: payModel === 'chair_rent' ? chairRentAmount : 0,
      chairRentFrequency,
      baseSalary: payModel === 'salary_plus_commission' ? baseSalary : 0,
      fixedPerServiceAmount: payModel === 'fixed_per_service' ? fixedPerServiceAmount : 0,
    });
    if (!parsed.success) {
      showToast(parsed.error.issues[0]?.message || 'Check barber details.', 'error');
      return;
    }

    const chosenChair = branchChairs.find((c) => c.id === chairId);
    const parsedOverrides: Record<string, number> = {};
    for (const [k, raw] of Object.entries(serviceOverrides)) {
      if (raw.trim() === '') continue;
      const num = Number(raw);
      if (Number.isNaN(num) || num < 0 || num > 100) {
        showToast('Per-service commission overrides must be between 0 and 100%.', 'error');
        return;
      }
      parsedOverrides[k] = num;
    }

    setSaving(true);
    setModalError(null);
    try {
      await saveKinyoziBarber({
        businessId: business.id,
        barber: {
          id: editing?.id,
          branchId: activeBranchId,
          staffUid,
          name: parsed.data.name,
          phone: parsed.data.phone,
          chairId: chosenChair?.id || '',
          chairName: chosenChair?.name || '',
          workingHours: {
            start: workStart,
            end: workEnd,
            breakStart,
            breakEnd,
            daysOff,
          },
          skills,
          photoUrl,
          active,
          payModel: parsed.data.payModel,
          commissionRate: parsed.data.commissionRate,
          serviceCommissionOverrides: parsedOverrides,
          chairRentAmount: parsed.data.chairRentAmount,
          chairRentFrequency: parsed.data.chairRentFrequency,
          baseSalary: parsed.data.baseSalary,
          fixedPerServiceAmount: parsed.data.fixedPerServiceAmount,
        },
        previous: editing,
        isUpdate: Boolean(editing),
        actorUid: user.uid,
        actorName: member?.name || user.email || 'Owner',
      });
      showToast(editing ? 'Barber profile updated' : 'Barber added', 'success');
      setModalOpen(false);
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManage,
        actionLabel: 'save barber profiles',
        requiredPermission: 'manageBarbers',
        route: 'kinyozi-barbers-save',
        path: `businesses/${business.id}/kinyoziBarbers`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Could not save barber profile.',
      });
      setModalError(errState);
      showToast(errState.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDeactivate = async () => {
    if (!business || !user || !deactivateTarget || deactivating || !canManage) return;
    setDeactivating(true);
    setDeactivateError(null);
    try {
      await softDeleteKinyoziBarber({
        businessId: business.id,
        barberId: deactivateTarget.id,
        barberName: deactivateTarget.name,
        actorUid: user.uid,
        actorName: member?.name || user.email || 'Owner',
      });
      showToast(`${deactivateTarget.name} deactivated`, 'info');
      setDeactivateTarget(null);
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManage,
        actionLabel: 'deactivate barbers',
        requiredPermission: 'manageBarbers',
        route: 'kinyozi-barbers-deactivate',
        path: `businesses/${business.id}/kinyoziBarbers/${deactivateTarget.id}`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Could not deactivate barber.',
      });
      setDeactivateError(errState);
      showToast(errState.message, 'error');
    } finally {
      setDeactivating(false);
    }
  };

  const handleRestore = async (b: KinyoziBarber) => {
    if (!business || !user || !canManage) return;
    setPageError(null);
    try {
      await saveKinyoziBarber({
        businessId: business.id,
        barber: {
          ...b,
          active: true,
        },
        previous: b,
        isUpdate: true,
        actorUid: user.uid,
        actorName: member?.name || user.email || 'Owner',
      });
      showToast(`${b.name} reactivated`, 'success');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManage,
        actionLabel: 'reactivate barbers',
        requiredPermission: 'manageBarbers',
        route: 'kinyozi-barbers-restore',
        path: `businesses/${business.id}/kinyoziBarbers/${b.id}`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Could not reactivate barber.',
      });
      setPageError(errState);
      showToast(errState.message, 'error');
    }
  };

  if (!canViewBarbers) {
    return (
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 text-center space-y-2">
        <ShieldCheck className="w-8 h-8 text-slate-400 mx-auto" />
        <h3 className="text-sm font-bold text-slate-900 dark:text-white">
          Restricted to Managers & Owners
        </h3>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          You need the &quot;Manage Barbers & Commissions&quot; permission to edit barber pay models and commission rates.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <SaveErrorBanner error={pageError} onDismiss={() => setPageError(null)} />
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Barbers, Schedules & Pay Models — {activeBranchName}
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Manage barbers & stylists, link staff login accounts, set chair assignments, working hours, skills, and pay/commission rules.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowInactive((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold border min-h-[44px] ${
              showInactive
                ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
            }`}
          >
            <Archive className="w-4 h-4" />
            Inactive ({inactiveCount})
          </button>
          {canManage && (
            <button
              type="button"
              onClick={openNew}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-4 py-2.5 text-xs font-semibold min-h-[44px]"
            >
              <Plus className="w-4 h-4" />
              Add Barber
            </button>
          )}
        </div>
      </div>

      {/* Stage K1 scope notice */}
      <div className="rounded-2xl bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 p-3.5 flex items-start gap-2.5 text-xs text-blue-900 dark:text-blue-200">
        <Info className="w-4 h-4 shrink-0 mt-0.5 text-blue-700 dark:text-blue-400" />
        <div>
          Barber profiles, chair assignments, skills, and pay models saved here are protected by RBAC rules (only owners, managers, or staff with <span className="font-semibold">Manage Barbers</span> permission can change rates). Commission earnings ledger and payout settlements activate in Stage K4.
        </div>
      </div>

      {/* Barbers List / Empty State */}
      {branchBarbers.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-10 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-blue-50 dark:bg-blue-950/40 text-blue-900 dark:text-blue-400 flex items-center justify-center mx-auto">
            <Scissors className="w-6 h-6" />
          </div>
          <div className="max-w-md mx-auto space-y-1">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              {showInactive ? 'No inactive barbers' : `No barbers added to ${activeBranchName} yet`}
            </h3>
            {!showInactive && (
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Add your barbers or stylists, assign their default chairs, working hours, skills, and choose commission, chair rent, salary + commission, or fixed rate per service.
              </p>
            )}
          </div>
          {!showInactive && canManage && (
            <button
              type="button"
              onClick={openNew}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-4 py-2.5 text-xs font-semibold min-h-[44px]"
            >
              <Plus className="w-4 h-4" />
              Add First Barber
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {branchBarbers.map((b) => {
            const linkedMember = b.staffUid
              ? members.find((m) => m.uid === b.staffUid)
              : null;
            const overrideCount = Object.keys(b.serviceCommissionOverrides || {}).length;
            return (
              <div
                key={b.id}
                className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  <div className="flex items-start gap-3">
                    {b.photoUrl ? (
                      <img
                        src={b.photoUrl}
                        alt={b.name}
                        className="w-12 h-12 rounded-xl object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                      />
                    ) : (
                      <div className="w-12 h-12 rounded-xl bg-blue-900 text-white font-bold text-base flex items-center justify-center shrink-0">
                        {b.name.charAt(0).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                          {b.name}
                        </h3>
                        {!b.active && (
                          <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">
                            INACTIVE
                          </span>
                        )}
                      </div>
                      {b.phone && (
                        <div className="inline-flex items-center gap-1 text-xs text-slate-500 dark:text-slate-400">
                          <Phone className="w-3 h-3" />
                          {b.phone}
                        </div>
                      )}
                      {linkedMember && (
                        <div className="mt-1 inline-flex items-center gap-1 text-[11px] font-medium text-green-700 dark:text-green-400 bg-green-50 dark:bg-green-950/30 px-2 py-0.5 rounded">
                          <UserCheck className="w-3 h-3" />
                          Linked: {linkedMember.email}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-950/50 p-2.5">
                      <div className="text-[10px] text-slate-400 uppercase font-semibold">Chair</div>
                      <div className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5 inline-flex items-center gap-1 truncate">
                        <Armchair className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        {b.chairName || 'Unassigned'}
                      </div>
                    </div>
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-950/50 p-2.5">
                      <div className="text-[10px] text-slate-400 uppercase font-semibold">Hours</div>
                      <div className="font-semibold text-slate-800 dark:text-slate-200 mt-0.5 inline-flex items-center gap-1 tabular-nums">
                        <Clock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        {b.workingHours?.start || '08:00'}–{b.workingHours?.end || '20:00'}
                      </div>
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-2.5 text-xs space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-slate-500 inline-flex items-center gap-1">
                        <Banknote className="w-3.5 h-3.5 text-green-600" />
                        Pay Model
                      </span>
                      <span className="font-bold text-slate-900 dark:text-white tabular-nums">
                        {describePayModel(b)}
                      </span>
                    </div>
                    {overrideCount > 0 && (
                      <div className="text-[11px] text-blue-700 dark:text-blue-400">
                        +{overrideCount} custom per-service commission override{overrideCount > 1 ? 's' : ''}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                    <span>{b.skills?.length || 0} skills selected</span>
                    <span>
                      Off: {b.workingHours?.daysOff?.length ? b.workingHours.daysOff.join(', ') : 'None'}
                    </span>
                  </div>
                </div>

                {canManage && (
                  <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => openEdit(b)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[40px]"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      Edit
                    </button>
                    {b.active ? (
                      <button
                        type="button"
                        onClick={() => setDeactivateTarget(b)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-red-200 dark:border-red-900 text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 text-xs font-semibold min-h-[40px]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Deactivate
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleRestore(b)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-green-600 text-white text-xs font-semibold min-h-[40px]"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        Reactivate
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Add / Edit Barber Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-2xl max-h-[92vh] overflow-y-auto shadow-xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800 sticky top-0 bg-white dark:bg-slate-900 z-10">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {editing ? `Edit Barber: ${editing.name}` : 'Add Barber / Stylist'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSave(e)} className="p-5 space-y-5">
              {/* Profile & Photo */}
              <div className="flex flex-wrap items-center gap-4">
                <div className="relative">
                  {photoUrl ? (
                    <img
                      src={photoUrl}
                      alt="Barber"
                      className="w-16 h-16 rounded-2xl object-cover border border-slate-200 dark:border-slate-700"
                    />
                  ) : (
                    <div className="w-16 h-16 rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-400 flex items-center justify-center">
                      <Camera className="w-6 h-6" />
                    </div>
                  )}
                </div>
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
                      <Camera className="w-3.5 h-3.5" />
                      Upload Photo
                      <input
                        type="file"
                        accept="image/*"
                        onChange={(e) => void handlePhotoUpload(e)}
                        className="hidden"
                      />
                    </label>
                    {photoUrl && (
                      <button
                        type="button"
                        onClick={() => setPhotoUrl('')}
                        className="text-xs text-red-600 font-medium"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-400">Optional portrait photo (compressed automatically).</p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Full Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Juma Mwangi"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm min-h-[44px]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Phone Number (Optional)
                  </label>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="07XX XXX XXX"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm min-h-[44px]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Link to Staff Login Account (Optional)
                  </label>
                  <select
                    value={staffUid}
                    onChange={(e) => handleStaffSelect(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 text-sm min-h-[44px]"
                  >
                    <option value="">Standalone barber profile (no app login)</option>
                    {members
                      .filter((m) => m.active)
                      .map((m) => (
                        <option key={m.uid} value={m.uid}>
                          {m.name} ({m.role})
                        </option>
                      ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Assigned Chair (Optional)
                  </label>
                  <select
                    value={chairId}
                    onChange={(e) => setChairId(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 text-sm min-h-[44px]"
                  >
                    <option value="">No fixed chair</option>
                    {branchChairs.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.chairType})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Working Hours & Days Off */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                  Working Hours & Days Off
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Shift Start</label>
                    <input
                      type="time"
                      value={workStart}
                      onChange={(e) => setWorkStart(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs min-h-[38px]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Shift End</label>
                    <input
                      type="time"
                      value={workEnd}
                      onChange={(e) => setWorkEnd(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs min-h-[38px]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Break Start</label>
                    <input
                      type="time"
                      value={breakStart}
                      onChange={(e) => setBreakStart(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs min-h-[38px]"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Break End</label>
                    <input
                      type="time"
                      value={breakEnd}
                      onChange={(e) => setBreakEnd(e.target.value)}
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs min-h-[38px]"
                    />
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500 mb-1.5">Days Off</div>
                  <div className="flex flex-wrap gap-1.5">
                    {WEEKDAYS.map((day) => {
                      const isOff = daysOff.includes(day);
                      return (
                        <button
                          key={day}
                          type="button"
                          onClick={() => toggleDayOff(day)}
                          className={`px-3 py-1.5 rounded-lg text-xs font-semibold border min-h-[36px] ${
                            isOff
                              ? 'bg-red-600 text-white border-red-600'
                              : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                          }`}
                        >
                          {day}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Pay Model */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3 bg-slate-50/70 dark:bg-slate-950/40">
                <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                  Pay Model
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {(Object.keys(PAY_MODEL_LABELS) as KinyoziPayModel[]).map((model) => (
                    <button
                      key={model}
                      type="button"
                      onClick={() => setPayModel(model)}
                      className={`text-left px-3 py-2.5 rounded-xl border text-xs font-semibold min-h-[42px] ${
                        payModel === model
                          ? 'bg-blue-900 text-white border-blue-900'
                          : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {PAY_MODEL_LABELS[model]}
                    </button>
                  ))}
                </div>

                {(payModel === 'commission' || payModel === 'salary_plus_commission') && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    {payModel === 'salary_plus_commission' && (
                      <div>
                        <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                          Monthly Base Salary (KES)
                        </label>
                        <input
                          type="number"
                          min="0"
                          value={baseSalary}
                          onChange={(e) => setBaseSalary(e.target.value)}
                          className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm min-h-[42px]"
                        />
                      </div>
                    )}
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Default Commission (%)
                      </label>
                      <input
                        type="number"
                        min="0"
                        max="100"
                        step="1"
                        value={commissionRate}
                        onChange={(e) => setCommissionRate(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm min-h-[42px]"
                      />
                    </div>
                  </div>
                )}

                {payModel === 'chair_rent' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Chair Rent Amount (KES)
                      </label>
                      <input
                        type="number"
                        min="0"
                        value={chairRentAmount}
                        onChange={(e) => setChairRentAmount(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm min-h-[42px]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                        Rent Frequency
                      </label>
                      <select
                        value={chairRentFrequency}
                        onChange={(e) =>
                          setChairRentFrequency(e.target.value as 'daily' | 'weekly' | 'monthly')
                        }
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm min-h-[42px]"
                      >
                        <option value="daily">Daily</option>
                        <option value="weekly">Weekly</option>
                        <option value="monthly">Monthly</option>
                      </select>
                    </div>
                  </div>
                )}

                {payModel === 'fixed_per_service' && (
                  <div className="pt-1 max-w-xs">
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      Fixed Pay Per Service (KES)
                    </label>
                    <input
                      type="number"
                      min="0"
                      value={fixedPerServiceAmount}
                      onChange={(e) => setFixedPerServiceAmount(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm min-h-[42px]"
                    />
                  </div>
                )}

                {/* Per-service commission overrides */}
                {(payModel === 'commission' || payModel === 'salary_plus_commission') &&
                  activeServices.length > 0 && (
                    <details className="pt-1">
                      <summary className="text-xs font-semibold text-blue-800 dark:text-blue-400 cursor-pointer inline-flex items-center gap-1">
                        <Percent className="w-3.5 h-3.5" />
                        Per-service commission overrides (optional)
                      </summary>
                      <div className="mt-2 max-h-44 overflow-y-auto space-y-1.5 pr-1">
                        {activeServices.map((srv) => (
                          <div
                            key={srv.id}
                            className="flex items-center justify-between gap-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-3 py-1.5 text-xs"
                          >
                            <span className="truncate">{srv.name}</span>
                            <div className="flex items-center gap-1 shrink-0">
                              <input
                                type="number"
                                min="0"
                                max="100"
                                placeholder={`${commissionRate}%`}
                                value={serviceOverrides[srv.id] ?? ''}
                                onChange={(e) =>
                                  setServiceOverrides((prev) => ({
                                    ...prev,
                                    [srv.id]: e.target.value,
                                  }))
                                }
                                className="w-16 rounded border border-slate-200 dark:border-slate-700 bg-transparent px-2 py-1 text-right text-xs"
                              />
                              <span className="text-slate-400">%</span>
                            </div>
                          </div>
                        ))}
                      </div>
                    </details>
                  )}
              </div>

              {/* Skills Checklist */}
              {activeServices.length > 0 && (
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-800 dark:text-slate-200">
                      Services Offered ({skills.length}/{activeServices.length})
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setSkills(
                          skills.length === activeServices.length
                            ? []
                            : activeServices.map((s) => s.id)
                        )
                      }
                      className="text-[11px] font-semibold text-blue-700 dark:text-blue-400"
                    >
                      {skills.length === activeServices.length ? 'Clear all' : 'Select all'}
                    </button>
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-40 overflow-y-auto">
                    {activeServices.map((srv) => (
                      <label
                        key={srv.id}
                        className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={skills.includes(srv.id)}
                          onChange={() => toggleSkill(srv.id)}
                          className="w-4 h-4 rounded text-blue-900"
                        />
                        <span className="truncate">{srv.name}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <SaveErrorBanner error={modalError} onDismiss={() => setModalError(null)} />
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold min-h-[44px]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white text-xs font-semibold min-h-[44px] disabled:opacity-60"
                >
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                  {editing ? 'Save Changes' : 'Save Barber'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Deactivate Barber Confirm */}
      {deactivateTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-sm p-5 space-y-4 shadow-xl">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Deactivate &quot;{deactivateTarget.name}&quot;?
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              All historical service and commission records stay intact. You can reactivate this barber anytime under Inactive.
            </p>
            <SaveErrorBanner error={deactivateError} onDismiss={() => setDeactivateError(null)} />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeactivateTarget(null)}
                className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold min-h-[44px]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deactivating}
                onClick={() => void handleConfirmDeactivate()}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold min-h-[44px] disabled:opacity-60"
              >
                {deactivating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Archive className="w-4 h-4" />}
                Deactivate
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
