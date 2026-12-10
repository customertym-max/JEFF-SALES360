import React, { useMemo, useState } from 'react';
import {
  Archive,
  Award,
  CalendarDays,
  CheckCircle2,
  Clock,
  Edit2,
  Mail,
  Plus,
  Shield,
  Trash2,
  UserCheck,
  UserPlus,
  UserX,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/Toast';
import {
  clockInStaff,
  clockOutStaff,
  correctAttendanceRecord,
  createStaffInvite,
  deletePayrollNote,
  markPayrollPaid,
  removeStaffMember,
  revokeStaffInvite,
  saveBranchSchedule,
  savePayrollNote,
  saveStaffHRProfile,
  saveStaffMember,
} from '../services/firestoreService';
import { SaveErrorBanner } from '../components/SaveErrorBanner';
import {
  CORE_PERMISSION_DEFINITIONS,
  CYBER_PERMISSION_DEFINITIONS,
  KINYOZI_PERMISSION_DEFINITIONS,
  PermissionDefinition,
  ROLE_TEMPLATES,
  resolvePermissions,
  RoleTemplateId,
  serializePermissions,
} from '../utils/permissions';
import { handleSaveFailure, SaveErrorState } from '../utils/safeSave';
import {
  attendanceCorrectionSchema,
  payrollNoteSchema,
  staffHRSchema,
  staffSchema,
} from '../utils/validation';
import {
  AttendanceRecord,
  BranchSchedule,
  BusinessMember,
  formatKES,
  PayrollNote,
  Sale,
  ScheduleRow,
  StaffHRProfile,
  StaffInvite,
  StaffPermissions,
} from '../types';

type StaffTab = 'staff' | 'invites' | 'attendance' | 'schedule' | 'payroll' | 'performance';

function computeDurationHours(clockIn: string, clockOut: string): number {
  if (!clockIn || !clockOut) return 0;
  const start = new Date(clockIn).getTime();
  const end = new Date(clockOut).getTime();
  if (Number.isNaN(start) || Number.isNaN(end) || end <= start) return 0;
  return Number(((end - start) / (1000 * 60 * 60)).toFixed(2));
}

function toLocalDatetimeInput(iso: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const StaffPage: React.FC<{
  members: BusinessMember[];
  invites?: StaffInvite[];
  attendance: AttendanceRecord[];
  sales: Sale[];
  staffHR?: StaffHRProfile[];
  branchSchedules?: BranchSchedule[];
  payrollNotes?: PayrollNote[];
}> = ({
  members,
  invites = [],
  attendance,
  sales,
  staffHR = [],
  branchSchedules = [],
  payrollNotes = [],
}) => {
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

  const isOwner = member?.role === 'owner' && !isReadOnlyInspect;
  const isManagerOrOwner = isOwner || member?.role === 'manager' || !!adminViewBusinessId;
  const canManageStaff =
    !isReadOnlyInspect &&
    (member?.role === 'owner' || member?.role === 'manager' || Boolean(permissions.manageStaff));

  const [tab, setTab] = useState<StaffTab>('staff');

  // Add/Edit Staff & HR Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<BusinessMember | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [role, setRole] = useState<'manager' | 'attendant'>('attendant');
  const [selectedTemplate, setSelectedTemplate] = useState<RoleTemplateId | 'custom'>('attendant');
  const [branchId, setBranchId] = useState(activeBranchId);
  const [active, setActive] = useState(true);
  const [perms, setPerms] = useState<StaffPermissions>(() => serializePermissions(null, 'attendant'));
  const [idNumber, setIdNumber] = useState('');
  const [payType, setPayType] = useState<'monthly' | 'daily'>('monthly');
  const [payRate, setPayRate] = useState('0');
  const [startDate, setStartDate] = useState('');
  const [hrNotes, setHrNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [modalError, setModalError] = useState<SaveErrorState | null>(null);
  const [pageError, setPageError] = useState<SaveErrorState | null>(null);
  const [correctionError, setCorrectionError] = useState<SaveErrorState | null>(null);
  const [noteError, setNoteError] = useState<SaveErrorState | null>(null);

  // Deactivate Confirmation Modal
  const [deactivateTarget, setDeactivateTarget] = useState<BusinessMember | null>(null);

  // Attendance Sheet / Correction Modal
  const [attView, setAttView] = useState<'log' | 'monthly'>('log');
  const [attMonth, setAttMonth] = useState(new Date().toISOString().slice(0, 7));
  const [correctTarget, setCorrectTarget] = useState<AttendanceRecord | null>(null);
  const [corrIn, setCorrIn] = useState('');
  const [corrOut, setCorrOut] = useState('');
  const [corrReason, setCorrReason] = useState('');
  const [corrNotes, setCorrNotes] = useState('');

  // Shift Schedule state
  const [scheduleBranchId, setScheduleBranchId] = useState(activeBranchId || branches[0]?.id || '');
  const [scheduleDraft, setScheduleDraft] = useState<ScheduleRow[] | null>(null);
  const [savingSchedule, setSavingSchedule] = useState(false);

  // Payroll state
  const [payrollMonth, setPayrollMonth] = useState(new Date().toISOString().slice(0, 7));
  const [noteTarget, setNoteTarget] = useState<BusinessMember | null>(null);
  const [noteType, setNoteType] = useState<'advance' | 'deduction' | 'bonus'>('advance');
  const [noteAmount, setNoteAmount] = useState('');
  const [noteDesc, setNoteDesc] = useState('');
  const [paySalaryTarget, setPaySalaryTarget] = useState<{ member: BusinessMember; netPay: number } | null>(null);
  const [salaryMethod, setSalaryMethod] = useState<'cash' | 'mpesa' | 'bank'>('mpesa');

  // Performance tab state
  const [perfRange, setPerfRange] = useState<'today' | '7d' | '30d' | 'all'>('30d');

  const availablePermissionDefs: PermissionDefinition[] = useMemo(() => {
    const isCyber = business?.type === 'cyber' || Boolean(business?.settings?.cyberEnabled);
    if (business?.type === 'kinyozi') {
      return [
        ...CORE_PERMISSION_DEFINITIONS,
        ...KINYOZI_PERMISSION_DEFINITIONS,
        ...(isCyber ? CYBER_PERMISSION_DEFINITIONS : []),
      ];
    }
    return [
      ...CORE_PERMISSION_DEFINITIONS,
      ...(isCyber ? CYBER_PERMISSION_DEFINITIONS : []),
    ];
  }, [business?.type, business?.settings?.cyberEnabled]);

  const hrMap = useMemo(() => {
    const m = new Map<string, StaffHRProfile>();
    for (const h of staffHR) m.set(h.uid, h);
    return m;
  }, [staffHR]);

  const applyRoleTemplate = (tplId: RoleTemplateId) => {
    const tpl = ROLE_TEMPLATES.find((t) => t.id === tplId);
    if (!tpl) return;
    if (tpl.ownerOnly && !isOwner) return;
    setSelectedTemplate(tplId);
    setRole(tpl.role);
    setPerms(serializePermissions(tpl.permissions, tpl.role));
  };

  const openNewInvite = () => {
    if (!canManageStaff) return;
    setEditing(null);
    setName('');
    setEmail('');
    setPhone('');
    setRole('attendant');
    setSelectedTemplate('attendant');
    setBranchId(activeBranchId || branches[0]?.id || '');
    setActive(true);
    setPerms(serializePermissions(null, 'attendant'));
    setIdNumber('');
    setPayType('monthly');
    setPayRate('0');
    setStartDate(new Date().toISOString().slice(0, 10));
    setHrNotes('');
    setModalError(null);
    setModalOpen(true);
  };

  const openEditStaff = (m: BusinessMember) => {
    if (!canManageStaff) return;
    const hr = hrMap.get(m.uid);
    const resolved = resolvePermissions(m);
    const normalizedRole = m.role === 'manager' ? 'manager' : 'attendant';
    setEditing(m);
    setName(m.name);
    setEmail(m.email);
    setPhone(m.phone);
    setRole(normalizedRole);
    setSelectedTemplate('custom');
    setBranchId(m.branchId || activeBranchId);
    setActive(m.active);
    setPerms(serializePermissions(resolved, normalizedRole));
    setIdNumber(hr?.idNumber || '');
    setPayType(hr?.payType || 'monthly');
    setPayRate(String(hr?.payRate ?? 0));
    setStartDate(hr?.startDate || '');
    setHrNotes(hr?.notes || '');
    setModalError(null);
    setModalOpen(true);
  };

  const submitStaffSave = async () => {
    if (!business || !user || saving) return;
    setModalError(null);

    if (!canManageStaff) {
      setModalError({
        kind: 'permission',
        message: 'You do not have permission to manage staff. Ask the business owner to enable Manage Staff.',
      });
      return;
    }
    if (!isOwner && role === 'manager') {
      setModalError({
        kind: 'permission',
        message: 'Only the business owner can invite or assign a Manager.',
      });
      return;
    }

    const parsed = staffSchema.safeParse({ name, email, phone, role, branchId });
    if (!parsed.success) {
      showToast(parsed.error.issues[0]?.message || 'Check staff details', 'error');
      return;
    }

    let parsedHrData: ReturnType<typeof staffHRSchema.parse> | null = null;
    if (isManagerOrOwner) {
      const parsedHr = staffHRSchema.safeParse({
        idNumber,
        payType,
        payRate: Number(payRate || 0),
        startDate,
        notes: hrNotes,
      });
      if (!parsedHr.success) {
        showToast(parsedHr.error.issues[0]?.message || 'Check HR pay fields', 'error');
        return;
      }
      parsedHrData = parsedHr.data;
    }

    const normalizedPerms = serializePermissions(perms, parsed.data.role);

    setSaving(true);
    try {
      if (editing) {
        await saveStaffMember({
          businessId: business.id,
          businessName: business.name,
          uid: editing.uid,
          name: parsed.data.name,
          email: parsed.data.email,
          phone: parsed.data.phone,
          role: parsed.data.role,
          branchId: parsed.data.branchId,
          active,
          permissions: normalizedPerms,
          actorUid: user.uid,
          actorName: member?.name || user.email || 'Owner',
        });
        if (isManagerOrOwner && parsedHrData) {
          await saveStaffHRProfile({
            businessId: business.id,
            hasExisting: hrMap.has(editing.uid),
            profile: {
              uid: editing.uid,
              branchId: parsed.data.branchId,
              idNumber: parsedHrData.idNumber,
              payType: parsedHrData.payType,
              payRate: parsedHrData.payRate,
              startDate: parsedHrData.startDate,
              notes: parsedHrData.notes,
              updatedBy: user.uid,
            },
          });
        }
        showToast(isManagerOrOwner ? 'Staff profile & HR details saved' : 'Staff permissions updated', 'success');
      } else {
        await createStaffInvite({
          businessId: business.id,
          businessName: business.name,
          email: parsed.data.email,
          name: parsed.data.name,
          phone: parsed.data.phone,
          role: parsed.data.role,
          branchId: parsed.data.branchId,
          permissions: normalizedPerms,
          actorUid: user.uid,
          actorName: member?.name || user.email || 'Owner',
        });
        showToast(
          `Invite saved for ${parsed.data.email.toLowerCase()}. They join automatically when signing up with this email.`,
          'success'
        );
      }
      setModalOpen(false);
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManageStaff && (isOwner || parsed.data.role !== 'manager'),
        actionLabel: editing ? 'edit staff member' : 'invite staff member',
        requiredPermission: 'manageStaff',
        route: 'staff-save',
        path: `businesses/${business.id}/${editing ? 'members' : 'invites'}`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Could not save staff member',
      });
      setModalError(errState);
      showToast(errState.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitStaffSave();
  };

  const handleConfirmToggleActive = async () => {
    if (!business || !user || !deactivateTarget || !canManageStaff) return;
    const nextActive = !deactivateTarget.active;
    const uiAllowed = canManageStaff && (isOwner || deactivateTarget.role === 'attendant');
    try {
      await saveStaffMember({
        businessId: business.id,
        businessName: business.name,
        uid: deactivateTarget.uid,
        name: deactivateTarget.name,
        email: deactivateTarget.email,
        phone: deactivateTarget.phone,
        role: deactivateTarget.role === 'manager' ? 'manager' : 'attendant',
        branchId: deactivateTarget.branchId,
        active: nextActive,
        permissions: serializePermissions(
          deactivateTarget.permissions,
          deactivateTarget.role === 'manager' ? 'manager' : 'attendant'
        ),
        actorUid: user.uid,
        actorName: member?.name || user.email || 'Owner',
      });
      showToast(
        nextActive ? `${deactivateTarget.name} reactivated` : `${deactivateTarget.name} deactivated & locked out`,
        'info'
      );
      setDeactivateTarget(null);
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed,
        actionLabel: nextActive ? 'reactivate staff member' : 'suspend staff member',
        requiredPermission: 'manageStaff',
        route: 'staff-status',
        path: `businesses/${business.id}/members/${deactivateTarget.uid}`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Failed to change staff status',
      });
      setPageError(errState);
      showToast(errState.message, 'error');
    }
  };

  const handleRevokeInvite = async (inv: StaffInvite) => {
    if (!business || !user || !canManageStaff) return;
    try {
      await revokeStaffInvite({
        businessId: business.id,
        inviteEmail: inv.email,
        actorUid: user.uid,
        actorName: member?.name || user.email || 'Owner',
      });
      showToast(`Invite revoked for ${inv.email}`, 'info');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManageStaff,
        actionLabel: 'revoke staff invite',
        requiredPermission: 'manageStaff',
        route: 'staff-invite-revoke',
        path: `businesses/${business.id}/invites/${inv.email}`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Could not revoke invite',
      });
      setPageError(errState);
      showToast(errState.message, 'error');
    }
  };

  const handleArchiveMember = async (m: BusinessMember) => {
    if (!business || !user || !isOwner || m.role === 'owner' || m.uid === user.uid) return;
    try {
      await removeStaffMember({
        businessId: business.id,
        memberUid: m.uid,
        memberName: m.name,
        actorUid: user.uid,
        actorName: member?.name || user.email || 'Owner',
      });
      showToast(`Archived ${m.name} (history preserved, access revoked)`, 'info');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: isOwner,
        actionLabel: 'archive staff member',
        requiredPermission: 'manageStaff',
        route: 'staff-archive',
        path: `businesses/${business.id}/members/${m.uid}`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Could not archive staff member',
      });
      setPageError(errState);
      showToast(errState.message, 'error');
    }
  };

  const today = new Date().toISOString().slice(0, 10);
  const myOpenShift = attendance.find((a) => a.uid === user?.uid && !a.clockOut && a.date === today);

  const handleClockToggle = async () => {
    if (!business || !user || !activeBranchId || isReadOnlyInspect) return;
    try {
      if (myOpenShift) {
        await clockOutStaff(business.id, myOpenShift.id);
        showToast('Clocked out for today', 'info');
      } else {
        await clockInStaff({
          businessId: business.id,
          branchId: activeBranchId,
          uid: user.uid,
          staffName: member?.name || user.email || 'Staff',
        });
        showToast('Clocked in!', 'success');
      }
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: true,
        actionLabel: 'update attendance',
        route: 'staff-attendance-clock',
        path: `businesses/${business.id}/attendance`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Attendance update failed',
      });
      setPageError(errState);
      showToast(errState.message, 'error');
    }
  };

  const submitCorrection = async () => {
    if (!business || !user || !correctTarget || !canManageStaff) return;
    setCorrectionError(null);
    const isoIn = corrIn ? new Date(corrIn).toISOString() : '';
    const isoOut = corrOut ? new Date(corrOut).toISOString() : '';
    const parsed = attendanceCorrectionSchema.safeParse({
      clockIn: isoIn,
      clockOut: isoOut,
      editReason: corrReason,
      notes: corrNotes,
    });
    if (!parsed.success) {
      showToast(parsed.error.issues[0]?.message || 'Enter valid correction time & reason', 'error');
      return;
    }
    try {
      await correctAttendanceRecord({
        businessId: business.id,
        record: correctTarget,
        clockIn: parsed.data.clockIn,
        clockOut: parsed.data.clockOut,
        notes: parsed.data.notes,
        editReason: parsed.data.editReason,
        actorUid: user.uid,
        actorName: member?.name || user.email || 'Manager',
      });
      showToast('Attendance corrected & logged', 'success');
      setCorrectTarget(null);
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManageStaff,
        actionLabel: 'correct attendance',
        requiredPermission: 'manageStaff',
        route: 'staff-attendance-correct',
        path: `businesses/${business.id}/attendance/${correctTarget.id}`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Failed to correct attendance',
      });
      setCorrectionError(errState);
      showToast(errState.message, 'error');
    }
  };

  const handleSaveCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitCorrection();
  };

  // Monthly attendance summary
  const monthlyAttendanceSummary = useMemo(() => {
    return members.map((m) => {
      const recs = attendance.filter((a) => a.uid === m.uid && a.date.startsWith(attMonth));
      const daysPresent = new Set(recs.map((r) => r.date)).size;
      const totalHours = recs.reduce((s, r) => s + computeDurationHours(r.clockIn, r.clockOut), 0);
      return {
        member: m,
        shifts: recs.length,
        daysPresent,
        totalHours: Number(totalHours.toFixed(1)),
      };
    });
  }, [members, attendance, attMonth]);

  // Weekly Shift Schedule
  const currentBranchScheduleDoc = useMemo(
    () => branchSchedules.find((s) => s.branchId === scheduleBranchId || s.id === scheduleBranchId) || null,
    [branchSchedules, scheduleBranchId]
  );

  const effectiveScheduleRows: ScheduleRow[] = useMemo(() => {
    if (scheduleDraft) return scheduleDraft;
    const savedMap = new Map<string, ScheduleRow>();
    for (const row of currentBranchScheduleDoc?.shifts || []) {
      savedMap.set(row.uid, row);
    }
    return members
      .filter((m) => m.active && m.branchId === scheduleBranchId)
      .map((m) => {
        const ex = savedMap.get(m.uid);
        return (
          ex || {
            uid: m.uid,
            staffName: m.name,
            mon: '08:00-17:00',
            tue: '08:00-17:00',
            wed: '08:00-17:00',
            thu: '08:00-17:00',
            fri: '08:00-17:00',
            sat: '09:00-15:00',
            sun: 'Off',
          }
        );
      });
  }, [scheduleDraft, currentBranchScheduleDoc, members, scheduleBranchId]);

  const handleSaveSchedule = async () => {
    if (!business || !user || !scheduleBranchId || !canManageStaff) return;
    setSavingSchedule(true);
    try {
      await saveBranchSchedule({
        businessId: business.id,
        branchId: scheduleBranchId,
        shifts: effectiveScheduleRows,
        updatedBy: user.uid,
        hasExisting: Boolean(currentBranchScheduleDoc),
      });
      setScheduleDraft(null);
      showToast('Weekly shift schedule saved', 'success');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManageStaff,
        actionLabel: 'save weekly roster',
        requiredPermission: 'manageStaff',
        route: 'staff-schedule-save',
        path: `businesses/${business.id}/staffSchedules/${scheduleBranchId}`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Failed to save shift schedule',
      });
      setPageError(errState);
      showToast(errState.message, 'error');
    } finally {
      setSavingSchedule(false);
    }
  };

  // Payroll summary for selected month
  const payrollRows = useMemo(() => {
    return members
      .filter((m) => m.active)
      .map((m) => {
        const hr = hrMap.get(m.uid);
        const daysWorked = new Set(
          attendance.filter((a) => a.uid === m.uid && a.date.startsWith(payrollMonth)).map((a) => a.date)
        ).size;
        const rate = Number(hr?.payRate || 0);
        const payTypeVal = hr?.payType || 'monthly';
        const basePay = payTypeVal === 'daily' ? rate * daysWorked : rate;

        const mNotes = payrollNotes.filter((n) => n.uid === m.uid && n.month === payrollMonth);
        const bonuses = mNotes.filter((n) => n.type === 'bonus').reduce((s, n) => s + Number(n.amount), 0);
        const advances = mNotes.filter((n) => n.type === 'advance').reduce((s, n) => s + Number(n.amount), 0);
        const deductions = mNotes.filter((n) => n.type === 'deduction').reduce((s, n) => s + Number(n.amount), 0);
        const paidNote = mNotes.find((n) => n.type === 'salary_paid') || null;
        const netPay = Math.max(0, basePay + bonuses - advances - deductions);

        return {
          member: m,
          payType: payTypeVal,
          rate,
          daysWorked,
          basePay,
          bonuses,
          advances,
          deductions,
          netPay,
          notes: mNotes,
          paidNote,
        };
      });
  }, [members, hrMap, attendance, payrollMonth, payrollNotes]);

  const submitPayrollNote = async () => {
    if (!business || !user || !noteTarget || !canManageStaff) return;
    setNoteError(null);
    const parsed = payrollNoteSchema.safeParse({
      type: noteType,
      amount: Number(noteAmount || 0),
      notes: noteDesc,
    });
    if (!parsed.success) {
      showToast(parsed.error.issues[0]?.message || 'Check payroll note fields', 'error');
      return;
    }
    try {
      await savePayrollNote({
        businessId: business.id,
        note: {
          uid: noteTarget.uid,
          staffName: noteTarget.name,
          month: payrollMonth,
          type: parsed.data.type,
          amount: parsed.data.amount,
          notes: parsed.data.notes,
          recordedBy: user.uid,
          recordedByName: member?.name || user.email || 'Owner',
        },
      });
      showToast(`Added ${parsed.data.type} note for ${noteTarget.name}`, 'success');
      setNoteTarget(null);
      setNoteAmount('');
      setNoteDesc('');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManageStaff,
        actionLabel: 'add payroll note',
        requiredPermission: 'manageStaff',
        route: 'staff-payroll-note',
        path: `businesses/${business.id}/payrollNotes`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Failed to add payroll note',
      });
      setNoteError(errState);
      showToast(errState.message, 'error');
    }
  };

  const handleSavePayrollNote = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitPayrollNote();
  };

  const handleConfirmPaySalary = async () => {
    if (!business || !user || !paySalaryTarget || !canManageStaff) return;
    try {
      await markPayrollPaid({
        businessId: business.id,
        branchId: paySalaryTarget.member.branchId || activeBranchId,
        uid: paySalaryTarget.member.uid,
        staffName: paySalaryTarget.member.name,
        month: payrollMonth,
        amount: paySalaryTarget.netPay,
        paymentMethod: salaryMethod,
        actorUid: user.uid,
        actorName: member?.name || user.email || 'Owner',
        existingNotes: payrollNotes,
        timezone: business.settings.businessTimezone,
      });
      showToast(`Marked salary paid & recorded Salaries expense for ${paySalaryTarget.member.name}`, 'success');
      setPaySalaryTarget(null);
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManageStaff && Boolean(permissions.manageExpenses),
        actionLabel: 'mark salary paid',
        requiredPermission: 'manageExpenses',
        route: 'staff-payroll-pay',
        path: `businesses/${business.id}/payrollNotes`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Failed to mark salary paid',
      });
      setPageError(errState);
      showToast(errState.message, 'error');
    }
  };

  // Performance summary
  const performanceRows = useMemo(() => {
    const now = Date.now();
    const minMs =
      perfRange === 'today'
        ? new Date(new Date().toISOString().slice(0, 10)).getTime()
        : perfRange === '7d'
        ? now - 7 * 24 * 60 * 60 * 1000
        : perfRange === '30d'
        ? now - 30 * 24 * 60 * 60 * 1000
        : 0;

    return members.map((m) => {
      let salesCount = 0;
      let salesTotal = 0;
      let voidsCount = 0;
      let voidsTotal = 0;
      let discountsTotal = 0;

      for (const s of sales) {
        if (s.cashierUid !== m.uid) continue;
        const ts = new Date(s.clientTimestamp).getTime() || 0;
        if (minMs > 0 && ts < minMs) continue;
        if (s.status === 'completed') {
          salesCount += 1;
          salesTotal += Number(s.totalAmount || 0);
          discountsTotal += Number(s.discountTotal || 0);
        } else if (s.status === 'voided' || s.status === 'refunded') {
          voidsCount += 1;
          voidsTotal += Number(s.totalAmount || 0);
        }
      }
      return { member: m, salesCount, salesTotal, voidsCount, voidsTotal, discountsTotal };
    });
  }, [members, sales, perfRange]);

  const pendingInvitesCount = invites.filter((i) => i.status === 'pending').length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
          {[
            { id: 'staff', label: `${isManagerOrOwner ? 'Staff & HR' : 'Staff'} (${members.length})` },
            { id: 'invites', label: `Invites (${pendingInvitesCount})` },
            { id: 'attendance', label: 'Attendance' },
            { id: 'schedule', label: 'Schedule' },
            ...(isManagerOrOwner ? [{ id: 'payroll', label: 'Payroll' }] : []),
            { id: 'performance', label: 'Performance' },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id as StaffTab)}
              className={`px-3 py-2 text-xs font-semibold rounded-lg ${
                tab === t.id
                  ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          {!isReadOnlyInspect && (
            <button
              onClick={() => void handleClockToggle()}
              className={`inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold min-h-[40px] ${
                myOpenShift
                  ? 'bg-amber-600 hover:bg-amber-700 text-white'
                  : 'bg-green-600 hover:bg-green-700 text-white'
              }`}
            >
              <Clock className="w-4 h-4" />
              {myOpenShift ? 'Clock Out' : 'Clock In Shift'}
            </button>
          )}
          {canManageStaff && (
            <button
              onClick={openNewInvite}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-4 py-2 text-xs font-semibold min-h-[40px]"
            >
              <UserPlus className="w-4 h-4" /> Invite Staff
            </button>
          )}
        </div>
      </div>

      <SaveErrorBanner error={pageError} onDismiss={() => setPageError(null)} />

      {/* STAFF & HR TAB */}
      {tab === 'staff' && (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                <tr>
                  <th className="py-3 px-4">Staff Member</th>
                  <th className="py-3 px-4">Role & Branch</th>
                  <th className="py-3 px-4">ID & Start Date</th>
                  <th className="py-3 px-4 text-right">Pay Rate</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {members.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="py-10 text-center text-slate-500">
                      No staff members found yet.
                    </td>
                  </tr>
                ) : (
                  members.map((m) => {
                    const brName = branches.find((b) => b.id === m.branchId)?.name || 'Main';
                    const hr = hrMap.get(m.uid);
                    const canModifyTarget =
                      canManageStaff &&
                      m.role !== 'owner' &&
                      m.uid !== user?.uid &&
                      (isOwner || m.role === 'attendant');
                    return (
                      <tr key={m.uid}>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900 dark:text-white">{m.name}</div>
                          <div className="text-[11px] text-slate-500">
                            {m.email} · {m.phone || 'No phone'}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={`inline-flex items-center gap-1 uppercase font-mono font-semibold ${
                              m.role === 'owner'
                                ? 'rounded-md bg-blue-900 text-white px-2 py-0.5 text-[10px]'
                                : 'text-blue-900 dark:text-blue-400'
                            }`}
                          >
                            {m.role === 'owner' ? 'Owner · Full Access' : m.role}
                          </span>
                          <div className="text-[11px] text-slate-500 mt-0.5">{brName}</div>
                        </td>
                        <td className="py-3 px-4 text-slate-600 dark:text-slate-400">
                          <div>ID: {hr?.idNumber || '-'}</div>
                          <div className="text-[11px]">Start: {hr?.startDate || '-'}</div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono">
                          {hr?.payRate ? `${formatKES(hr.payRate)}/${hr.payType === 'daily' ? 'day' : 'mo'}` : '-'}
                        </td>
                        <td className="py-3 px-4">
                          <span className={m.active ? 'text-green-600 font-semibold' : 'text-red-600 font-semibold'}>
                            {m.active ? 'Active' : 'Deactivated'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right">
                          {canModifyTarget && (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                onClick={() => openEditStaff(m)}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 font-semibold"
                              >
                                <Shield className="w-3.5 h-3.5" /> {isManagerOrOwner ? 'Edit / HR' : 'Permissions'}
                              </button>
                              <button
                                onClick={() => setDeactivateTarget(m)}
                                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 font-semibold ${
                                  m.active
                                    ? 'border-amber-200 dark:border-amber-900 text-amber-700 dark:text-amber-400'
                                    : 'border-green-200 dark:border-green-900 text-green-700 dark:text-green-400'
                                }`}
                              >
                                <UserX className="w-3.5 h-3.5" /> {m.active ? 'Suspend' : 'Restore'}
                              </button>
                              {isOwner && (
                                <button
                                  onClick={() => void handleArchiveMember(m)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-red-200 dark:border-red-900 text-red-600 px-2 py-1.5 font-semibold"
                                  title="Archive staff member"
                                >
                                  <Archive className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          )}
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

      {/* INVITES TAB */}
      {tab === 'invites' && (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="p-4 border-b border-slate-100 dark:border-slate-800 text-xs text-slate-600 dark:text-slate-400">
            Invited staff join automatically when they create a <strong>Staff Invite</strong> account or log in using their exact invited email address.
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                <tr>
                  <th className="py-3 px-4">Invited Email</th>
                  <th className="py-3 px-4">Name & Phone</th>
                  <th className="py-3 px-4">Role & Branch</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {invites.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-10 text-center text-slate-500">
                      No staff invites yet.
                    </td>
                  </tr>
                ) : (
                  invites.map((inv) => {
                    const brName = branches.find((b) => b.id === inv.branchId)?.name || 'Main';
                    return (
                      <tr key={inv.id}>
                        <td className="py-3 px-4 font-mono font-semibold text-slate-900 dark:text-white">
                          <span className="inline-flex items-center gap-1.5">
                            <Mail className="w-3.5 h-3.5 text-blue-900 dark:text-blue-400" />
                            {inv.email}
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-semibold">{inv.name}</div>
                          <div className="text-[11px] text-slate-500">{inv.phone || '-'}</div>
                        </td>
                        <td className="py-3 px-4">
                          <span className="uppercase font-mono font-semibold">{inv.role}</span> · {brName}
                        </td>
                        <td className="py-3 px-4">
                          <span className={`uppercase font-semibold ${inv.status === 'accepted' ? 'text-green-600' : 'text-amber-600'}`}>
                            {inv.status}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right">
                          {canManageStaff && inv.status === 'pending' && (
                            <button
                              onClick={() => void handleRevokeInvite(inv)}
                              className="inline-flex items-center gap-1 rounded-lg border border-red-200 dark:border-red-900 text-red-600 px-2.5 py-1.5 font-semibold"
                            >
                              <XCircle className="w-3.5 h-3.5" /> Revoke
                            </button>
                          )}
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

      {/* ATTENDANCE TAB */}
      {tab === 'attendance' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs">
              <button
                onClick={() => setAttView('log')}
                className={`px-3 py-1.5 rounded-xl font-semibold border ${
                  attView === 'log' ? 'bg-blue-900 text-white border-blue-900' : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700'
                }`}
              >
                Shift Log
              </button>
              <button
                onClick={() => setAttView('monthly')}
                className={`px-3 py-1.5 rounded-xl font-semibold border ${
                  attView === 'monthly' ? 'bg-blue-900 text-white border-blue-900' : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700'
                }`}
              >
                Monthly Attendance Sheet
              </button>
            </div>
            {attView === 'monthly' && (
              <input
                type="month"
                value={attMonth}
                onChange={(e) => setAttMonth(e.target.value)}
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-mono"
              />
            )}
          </div>

          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="overflow-x-auto">
              {attView === 'log' ? (
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                    <tr>
                      <th className="py-3 px-4">Date</th>
                      <th className="py-3 px-4">Staff</th>
                      <th className="py-3 px-4">Clock In</th>
                      <th className="py-3 px-4">Clock Out</th>
                      <th className="py-3 px-4 text-right">Hours</th>
                      <th className="py-3 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {attendance.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-10 text-center text-slate-500">
                          No shift records yet. Tap Clock In Shift to log attendance.
                        </td>
                      </tr>
                    ) : (
                      attendance.slice(0, 80).map((a) => {
                        const hrs = computeDurationHours(a.clockIn, a.clockOut);
                        return (
                          <tr key={a.id}>
                            <td className="py-2.5 px-4 font-mono">{a.date}</td>
                            <td className="py-2.5 px-4">
                              <div className="font-semibold">{a.staffName}</div>
                              {a.editReason && (
                                <div className="text-[10px] text-amber-600">
                                  Corrected by {a.editedByName}: {a.editReason}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-4 font-mono">{new Date(a.clockIn).toLocaleTimeString('en-KE')}</td>
                            <td className="py-2.5 px-4 font-mono">
                              {a.clockOut ? new Date(a.clockOut).toLocaleTimeString('en-KE') : 'On Shift'}
                            </td>
                            <td className="py-2.5 px-4 text-right font-mono">{hrs > 0 ? `${hrs}h` : '-'}</td>
                            <td className="py-2.5 px-4 text-right">
                              {canManageStaff && (
                                <button
                                  onClick={() => {
                                    setCorrectTarget(a);
                                    setCorrIn(toLocalDatetimeInput(a.clockIn));
                                    setCorrOut(toLocalDatetimeInput(a.clockOut));
                                    setCorrReason(a.editReason || '');
                                    setCorrNotes(a.notes || '');
                                    setCorrectionError(null);
                                  }}
                                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 font-semibold"
                                >
                                  <Edit2 className="w-3 h-3" /> Correct
                                </button>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              ) : (
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                    <tr>
                      <th className="py-3 px-4">Staff Member</th>
                      <th className="py-3 px-4 text-right">Days Present ({attMonth})</th>
                      <th className="py-3 px-4 text-right">Total Shifts</th>
                      <th className="py-3 px-4 text-right">Total Hours</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {monthlyAttendanceSummary.map((row) => (
                      <tr key={row.member.uid}>
                        <td className="py-3 px-4 font-semibold">{row.member.name}</td>
                        <td className="py-3 px-4 text-right font-mono font-bold">{row.daysPresent}</td>
                        <td className="py-3 px-4 text-right font-mono">{row.shifts}</td>
                        <td className="py-3 px-4 text-right font-mono">{row.totalHours}h</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        </div>
      )}

      {/* WEEKLY SHIFT SCHEDULE TAB */}
      {tab === 'schedule' && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs">
              <CalendarDays className="w-4 h-4 text-blue-900 dark:text-blue-400" />
              <span className="font-semibold">Branch Weekly Roster:</span>
              <select
                value={scheduleBranchId}
                onChange={(e) => {
                  setScheduleBranchId(e.target.value);
                  setScheduleDraft(null);
                }}
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5"
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
            {canManageStaff && (
              <button
                onClick={() => void handleSaveSchedule()}
                disabled={savingSchedule}
                className="rounded-xl bg-blue-900 text-white px-4 py-2 text-xs font-semibold disabled:opacity-60"
              >
                {savingSchedule ? 'Saving...' : 'Save Weekly Roster'}
              </button>
            )}
          </div>

          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                  <tr>
                    <th className="py-3 px-3">Staff</th>
                    <th className="py-3 px-2">Mon</th>
                    <th className="py-3 px-2">Tue</th>
                    <th className="py-3 px-2">Wed</th>
                    <th className="py-3 px-2">Thu</th>
                    <th className="py-3 px-2">Fri</th>
                    <th className="py-3 px-2">Sat</th>
                    <th className="py-3 px-2">Sun</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {effectiveScheduleRows.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-10 text-center text-slate-500">
                        No active staff assigned to this branch.
                      </td>
                    </tr>
                  ) : (
                    effectiveScheduleRows.map((row, idx) => (
                      <tr key={row.uid}>
                        <td className="py-2 px-3 font-semibold whitespace-nowrap">{row.staffName}</td>
                        {(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const).map((dayKey) => (
                          <td key={dayKey} className="py-2 px-1.5">
                            <input
                              type="text"
                              disabled={!canManageStaff}
                              value={row[dayKey]}
                              onChange={(e) => {
                                const val = e.target.value;
                                setScheduleDraft(
                                  effectiveScheduleRows.map((r, j) => (j === idx ? { ...r, [dayKey]: val } : r))
                                );
                              }}
                              className="w-24 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-[11px] font-mono"
                            />
                          </td>
                        ))}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* PAYROLL TAB */}
      {tab === 'payroll' && isManagerOrOwner && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs">
              <Wallet className="w-4 h-4 text-green-600" />
              <span className="font-semibold">Payroll Month:</span>
              <input
                type="month"
                value={payrollMonth}
                onChange={(e) => setPayrollMonth(e.target.value)}
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 font-mono"
              />
            </div>
            <div className="text-xs font-mono">
              Total Net Payroll:{' '}
              <strong className="text-sm text-blue-900 dark:text-blue-400">
                {formatKES(payrollRows.reduce((s, r) => s + r.netPay, 0))}
              </strong>
            </div>
          </div>

          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                  <tr>
                    <th className="py-3 px-4">Staff & Rate</th>
                    <th className="py-3 px-4 text-right">Base Pay</th>
                    <th className="py-3 px-4 text-right">Bonus (+)</th>
                    <th className="py-3 px-4 text-right">Advance/Ded (-)</th>
                    <th className="py-3 px-4 text-right">Net Pay</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {payrollRows.map((row) => (
                    <tr key={row.member.uid}>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900 dark:text-white">{row.member.name}</div>
                        <div className="text-[11px] text-slate-500 font-mono">
                          {row.rate > 0
                            ? `${formatKES(row.rate)}/${row.payType === 'daily' ? `day (${row.daysWorked}d)` : 'mo'}`
                            : 'Pay rate not set'}
                        </div>
                        {row.notes.filter((n) => n.type !== 'salary_paid').length > 0 && (
                          <div className="mt-1 space-y-0.5">
                            {row.notes
                              .filter((n) => n.type !== 'salary_paid')
                              .map((n) => (
                                <div key={n.id} className="inline-flex items-center gap-1.5 mr-2 text-[10px] text-slate-500">
                                  <span className="uppercase font-semibold">{n.type}:</span> {formatKES(n.amount)}
                                  {canManageStaff && !row.paidNote && business && user && (
                                    <button
                                      onClick={() => {
                                        if (!canManageStaff) return;
                                        void deletePayrollNote(business.id, n.id).catch(async (err) => {
                                          const errState = await handleSaveFailure({
                                            err,
                                            uiAllowed: isManagerOrOwner,
                                            actionLabel: 'delete payroll note',
                                            requiredPermission: 'manageStaff',
                                            route: 'staff-payroll-delete',
                                            path: `businesses/${business.id}/payrollNotes/${n.id}`,
                                            uid: user.uid,
                                            member,
                                            business,
                                            fallbackMessage: 'Could not delete payroll note',
                                          });
                                          setPageError(errState);
                                          showToast(errState.message, 'error');
                                        });
                                      }}
                                      className="text-red-500"
                                      title="Delete note"
                                    >
                                      ×
                                    </button>
                                  )}
                                </div>
                              ))}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono">{formatKES(row.basePay)}</td>
                      <td className="py-3 px-4 text-right font-mono text-green-600">{formatKES(row.bonuses)}</td>
                      <td className="py-3 px-4 text-right font-mono text-red-600">
                        {formatKES(row.advances + row.deductions)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-bold text-slate-900 dark:text-white">
                        {formatKES(row.netPay)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {row.paidNote ? (
                          <span className="inline-flex items-center gap-1 text-green-600 font-semibold">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Paid ({formatKES(row.paidNote.amount)})
                          </span>
                        ) : canManageStaff ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              onClick={() => {
                                setNoteTarget(row.member);
                                setNoteType('advance');
                                setNoteAmount('');
                                setNoteDesc('');
                              }}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 font-semibold"
                            >
                              <Plus className="w-3.5 h-3.5" /> Note
                            </button>
                            {row.netPay > 0 && (
                              <button
                                onClick={() => setPaySalaryTarget({ member: row.member, netPay: row.netPay })}
                                className="inline-flex items-center gap-1 rounded-lg bg-green-600 text-white px-2.5 py-1.5 font-semibold"
                              >
                                Mark Paid
                              </button>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-400">Pending</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* PERFORMANCE TAB */}
      {tab === 'performance' && (
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <div className="text-xs font-semibold flex items-center gap-2">
              <Award className="w-4 h-4 text-blue-900 dark:text-blue-400" /> Attendant Sales Performance
            </div>
            <select
              value={perfRange}
              onChange={(e) => setPerfRange(e.target.value as 'today' | '7d' | '30d' | 'all')}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs"
            >
              <option value="today">Today</option>
              <option value="7d">Last 7 Days</option>
              <option value="30d">Last 30 Days</option>
              <option value="all">All Time</option>
            </select>
          </div>
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                  <tr>
                    <th className="py-3 px-4">Staff Member</th>
                    <th className="py-3 px-4 text-right">Completed Sales</th>
                    <th className="py-3 px-4 text-right">Revenue (KES)</th>
                    <th className="py-3 px-4 text-right">Discounts Given</th>
                    <th className="py-3 px-4 text-right">Voided Sales</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {performanceRows.map((p) => (
                    <tr key={p.member.uid}>
                      <td className="py-3 px-4">
                        <div className="font-semibold text-slate-900 dark:text-white">{p.member.name}</div>
                        <div className="text-[11px] uppercase text-slate-500">{p.member.role}</div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono">{p.salesCount}</td>
                      <td className="py-3 px-4 text-right font-mono font-bold text-green-600">
                        {formatKES(p.salesTotal)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-amber-600">{formatKES(p.discountsTotal)}</td>
                      <td className="py-3 px-4 text-right font-mono text-red-600">
                        {p.voidsCount} ({formatKES(p.voidsTotal)})
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Invite / Edit Staff & HR Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold flex items-center gap-2">
                <UserCheck className="w-5 h-5 text-blue-900 dark:text-blue-400" />
                {editing ? `Manage ${editing.name}` : 'Invite Staff Member'}
              </h3>
              <button onClick={() => setModalOpen(false)} className="p-1 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveStaff} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <input
                  type="text"
                  required
                  placeholder="Full Name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
                <input
                  type="tel"
                  placeholder="Phone (e.g. 0712345678)"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <input
                  type="email"
                  required
                  disabled={!!editing}
                  placeholder="Staff Email Address"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm disabled:opacity-60"
                />
                {!editing && (
                  <p className="text-[11px] text-slate-500 mt-1">
                    No password needed here — staff creates their password using Invited Staff sign-up.
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold">One-Tap Role Template</label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {ROLE_TEMPLATES.filter((tpl) => !tpl.ownerOnly || isOwner).map((tpl) => (
                    <button
                      key={tpl.id}
                      type="button"
                      onClick={() => applyRoleTemplate(tpl.id)}
                      className={`text-left rounded-xl border p-2.5 text-xs transition ${
                        selectedTemplate === tpl.id
                          ? 'border-blue-900 bg-blue-50 dark:bg-blue-950/40 dark:border-blue-400'
                          : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                      }`}
                    >
                      <div className="font-bold text-slate-900 dark:text-white">{tpl.label}</div>
                      <div className="text-[11px] text-slate-500 mt-0.5 leading-snug">{tpl.description}</div>
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Role</label>
                  <select
                    value={role}
                    onChange={(e) => {
                      const r = e.target.value as 'manager' | 'attendant';
                      setRole(r);
                      setSelectedTemplate(r);
                      setPerms(serializePermissions(null, r));
                    }}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  >
                    <option value="attendant">Attendant / Cashier</option>
                    {isOwner && <option value="manager">Branch Manager</option>}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Assigned Branch</label>
                  <select
                    value={branchId}
                    onChange={(e) => setBranchId(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  >
                    {branches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {editing && isManagerOrOwner && (
                <div className="border-t border-slate-100 dark:border-slate-800 pt-3 space-y-3">
                  <div className="text-xs font-bold">HR & Pay Details (Owner/Manager Only)</div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">National ID Number</label>
                      <input
                        type="text"
                        value={idNumber}
                        onChange={(e) => setIdNumber(e.target.value)}
                        placeholder="e.g. 32456789"
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">Start Date</label>
                      <input
                        type="date"
                        value={startDate}
                        onChange={(e) => setStartDate(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">Pay Type</label>
                      <select
                        value={payType}
                        onChange={(e) => setPayType(e.target.value as 'monthly' | 'daily')}
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                      >
                        <option value="monthly">Monthly Salary</option>
                        <option value="daily">Daily Rate</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">Pay Rate (KES)</label>
                      <input
                        type="number"
                        min={0}
                        value={payRate}
                        onChange={(e) => setPayRate(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                      />
                    </div>
                  </div>
                  <input
                    type="text"
                    value={hrNotes}
                    onChange={(e) => setHrNotes(e.target.value)}
                    placeholder="Private HR notes (emergency contact, role notes)"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                  />
                </div>
              )}

              <div className="border-t border-slate-100 dark:border-slate-800 pt-3">
                <div className="text-xs font-bold mb-2">Granular Permissions</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {availablePermissionDefs.map((item) => (
                    <label
                      key={item.key}
                      className="flex items-start gap-2 rounded-xl border border-slate-200 dark:border-slate-800 p-2 text-xs cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        className="mt-0.5"
                        checked={Boolean(perms[item.key])}
                        onChange={(e) => {
                          setSelectedTemplate('custom');
                          setPerms((prev) => ({ ...prev, [item.key]: e.target.checked }));
                        }}
                      />
                      <span>
                        <span className="font-medium block">{item.label}</span>
                        <span className="text-[10px] text-slate-500">{item.description}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </div>

              <SaveErrorBanner
                error={modalError}
                onRetry={() => void submitStaffSave()}
                onDismiss={() => setModalError(null)}
                retrying={saving}
              />

              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-3 py-2 text-xs">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-xl bg-blue-900 text-white px-5 py-2 text-xs font-semibold disabled:opacity-60"
                >
                  {saving ? 'Saving...' : editing ? 'Save Changes' : 'Send Invite'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Deactivate / Restore Confirmation Modal */}
      {deactivateTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <h3 className="text-base font-bold text-amber-600">
              {deactivateTarget.active ? 'Suspend Staff Member?' : 'Reactivate Staff Member?'}
            </h3>
            <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              {deactivateTarget.active
                ? `Deactivating ${deactivateTarget.name} will immediately block them from logging in or making sales, while preserving all their historical sales and attendance records.`
                : `Restore workspace access for ${deactivateTarget.name}?`}
            </p>
            <div className="flex justify-end gap-2">
              <button onClick={() => setDeactivateTarget(null)} className="px-3 py-2 text-xs">
                Cancel
              </button>
              <button
                onClick={() => void handleConfirmToggleActive()}
                className={`rounded-xl text-white px-4 py-2 text-xs font-semibold ${
                  deactivateTarget.active ? 'bg-amber-600' : 'bg-green-600'
                }`}
              >
                Confirm
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Correct Attendance Modal */}
      {correctTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">Correct Attendance · {correctTarget.staffName}</h3>
              <button onClick={() => setCorrectTarget(null)} className="p-1 text-slate-400">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveCorrection} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Clock In *</label>
                <input
                  type="datetime-local"
                  required
                  value={corrIn}
                  onChange={(e) => setCorrIn(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Clock Out</label>
                <input
                  type="datetime-local"
                  value={corrOut}
                  onChange={(e) => setCorrOut(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Correction Reason *</label>
                <input
                  type="text"
                  required
                  value={corrReason}
                  onChange={(e) => setCorrReason(e.target.value)}
                  placeholder="e.g. Forgot to clock out before closing"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Notes</label>
                <input
                  type="text"
                  value={corrNotes}
                  onChange={(e) => setCorrNotes(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                />
              </div>
              <SaveErrorBanner
                error={correctionError}
                onRetry={() => void submitCorrection()}
                onDismiss={() => setCorrectionError(null)}
              />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setCorrectTarget(null)} className="px-3 py-2 text-xs">
                  Cancel
                </button>
                <button type="submit" className="rounded-xl bg-blue-900 text-white px-4 py-2 text-xs font-semibold">
                  Save Correction
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Payroll Note Modal */}
      {noteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <h3 className="text-base font-bold">Add Payroll Note · {noteTarget.name}</h3>
            <form onSubmit={handleSavePayrollNote} className="space-y-3">
              <select
                value={noteType}
                onChange={(e) => setNoteType(e.target.value as 'advance' | 'deduction' | 'bonus')}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                <option value="advance">Salary Advance (-)</option>
                <option value="deduction">Deduction (-)</option>
                <option value="bonus">Bonus / Commission (+)</option>
              </select>
              <input
                type="number"
                min={1}
                required
                value={noteAmount}
                onChange={(e) => setNoteAmount(e.target.value)}
                placeholder="Amount (KES)"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
              />
              <input
                type="text"
                value={noteDesc}
                onChange={(e) => setNoteDesc(e.target.value)}
                placeholder="Reason / notes (optional)"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
              />
              <SaveErrorBanner
                error={noteError}
                onRetry={() => void submitPayrollNote()}
                onDismiss={() => setNoteError(null)}
              />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setNoteTarget(null)} className="px-3 py-2 text-xs">
                  Cancel
                </button>
                <button type="submit" className="rounded-xl bg-blue-900 text-white px-4 py-2 text-xs font-semibold">
                  Add Note
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Mark Salary Paid Modal */}
      {paySalaryTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <h3 className="text-base font-bold">Mark Salary Paid</h3>
            <p className="text-xs text-slate-600 dark:text-slate-300">
              Record <strong>{formatKES(paySalaryTarget.netPay)}</strong> for{' '}
              <strong>{paySalaryTarget.member.name}</strong> ({payrollMonth})? This also posts an expense under{' '}
              <strong>Salaries</strong>.
            </p>
            <div>
              <label className="block text-xs font-semibold mb-1">Payment Method</label>
              <select
                value={salaryMethod}
                onChange={(e) => setSalaryMethod(e.target.value as 'cash' | 'mpesa' | 'bank')}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              >
                <option value="mpesa">M-Pesa</option>
                <option value="cash">Cash</option>
                <option value="bank">Bank Transfer</option>
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setPaySalaryTarget(null)} className="px-3 py-2 text-xs">
                Cancel
              </button>
              <button
                onClick={() => void handleConfirmPaySalary()}
                className="rounded-xl bg-green-600 text-white px-4 py-2 text-xs font-semibold"
              >
                Confirm & Record Expense
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
