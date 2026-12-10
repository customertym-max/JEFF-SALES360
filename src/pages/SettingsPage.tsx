import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Database,
  Download,
  FileSpreadsheet,
  HardDrive,
  Loader2,
  Plus,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { useToast } from '../components/Toast';
import { PWAInstallButton } from '../components/PWAInstallButton';
import { SaveErrorBanner } from '../components/SaveErrorBanner';
import {
  clearSampleBusinessData,
  createBranch,
  exportBusinessSnapshot,
  fetchBusinessClosureRequest,
  fetchSupportAccessLogs,
  seedSampleBusinessData,
  submitBusinessClosureRequest,
  updateBusinessSettings,
} from '../services/firestoreService';
import { exportCSV } from '../utils/pdfExport';
import {
  getDeviceCode,
  getExportHistory,
  queueOfflinePhoto,
  recordExportHistory,
} from '../utils/offlineQueue';
import { handleSaveFailure, SaveErrorState } from '../utils/safeSave';
import {
  compressImageToDataUrl,
  normalizeKenyanPhone,
} from '../utils/validation';
import { AVAILABLE_TIMEZONES, DEFAULT_BUSINESS_TIMEZONE } from '../utils/reporting';
import {
  AttendanceRecord,
  BusinessMember,
  BusinessType,
  ClosureRequest,
  Customer,
  Expense,
  ExportHistoryEntry,
  KinyoziPayModel,
  PaperSize,
  Product,
  Sale,
  Supplier,
  SupportAccessLog,
} from '../types';

export const SettingsPage: React.FC<{
  onOpenOnboarding?: () => void;
  products?: Product[];
  sales?: Sale[];
  customers?: Customer[];
  suppliers?: Supplier[];
  expenses?: Expense[];
  members?: BusinessMember[];
  attendance?: AttendanceRecord[];
}> = ({
  onOpenOnboarding,
  products = [],
  sales = [],
  customers = [],
  suppliers = [],
  expenses = [],
  members = [],
  attendance = [],
}) => {
  const { business, branches, activeBranchId, user, member, adminViewBusinessId, isReadOnlyInspect } = useAuth();
  const {
    isOnline,
    pendingOpsCount,
    queuedPhotoCount,
    storageQuota,
    clearLocalCacheAfterSync,
  } = useOnlineStatus();
  const { showToast } = useToast();
  const [settingsError, setSettingsError] = useState<SaveErrorState | null>(null);
  const canManageSettings =
    !isReadOnlyInspect && (member?.role === 'owner' || member?.role === 'manager');

  const [name, setName] = useState(business?.name || '');
  const [type, setType] = useState<BusinessType>(business?.type || 'shop');
  const [location, setLocation] = useState(business?.location || '');
  const [phone, setPhone] = useState(business?.phone || '');
  const [kraPin, setKraPin] = useState(business?.kraPin || '');
  const [logoUrl, setLogoUrl] = useState(business?.logoUrl || '');

  const [vatEnabled, setVatEnabled] = useState(business?.settings.vatEnabled ?? false);
  const [vatRate, setVatRate] = useState(String(business?.settings.vatRate ?? 16));
  const [paperSize, setPaperSize] = useState<PaperSize>(business?.settings.paperSize || '80mm');
  const [receiptFooter, setReceiptFooter] = useState(business?.settings.receiptFooter || '');
  const [allowNegativeStock, setAllowNegativeStock] = useState(
    business?.settings.allowNegativeStock ?? false
  );
  const [categoriesText, setCategoriesText] = useState(
    (business?.settings.categories || ['General']).join(', ')
  );
  const [cyberEnabled, setCyberEnabled] = useState(
    business?.type === 'cyber' || (business?.settings.cyberEnabled ?? false)
  );
  const [cyberRatePerHour, setCyberRatePerHour] = useState(
    String(business?.settings.cyberRatePerHour ?? 60)
  );
  const [cyberPerMinuteRate, setCyberPerMinuteRate] = useState(
    String(business?.settings.cyberPerMinuteRate ?? 1)
  );
  const [cyberMinCharge, setCyberMinCharge] = useState(
    String(business?.settings.cyberMinCharge ?? 20)
  );
  const [cyberRounding, setCyberRounding] = useState(
    String(business?.settings.cyberRoundingMinutes ?? 5)
  );
  const [cyberGraceMinutes, setCyberGraceMinutes] = useState(
    String(business?.settings.cyberGraceMinutes ?? 0)
  );
  const [cyberDailyPassRate, setCyberDailyPassRate] = useState(
    String(business?.settings.cyberDailyPassRate ?? 250)
  );
  const [cyberBillPausedTime, setCyberBillPausedTime] = useState(
    business?.settings.cyberBillPausedTime ?? false
  );
  const [cyberWalletEnabled, setCyberWalletEnabled] = useState(
    business?.settings.cyberWalletEnabled ?? false
  );
  const [cyberVoucherPrefix, setCyberVoucherPrefix] = useState(
    business?.settings.cyberVoucherPrefix || 'CYB'
  );
  const [cyberLowTimeAlertMinutes, setCyberLowTimeAlertMinutes] = useState(
    String(business?.settings.cyberLowTimeAlertMinutes ?? 5)
  );
  const [cyberLongSessionHours, setCyberLongSessionHours] = useState(
    String(business?.settings.cyberLongSessionHours ?? 6)
  );
  const [cyberOfflineAlertHours, setCyberOfflineAlertHours] = useState(
    String(business?.settings.cyberOfflineAlertHours ?? 4)
  );
  const [cyberReceiptFooter, setCyberReceiptFooter] = useState(
    business?.settings.cyberReceiptFooter ||
      'Thank you for browsing & printing with us! Keep your voucher/receipt safe.'
  );
  const [loyaltyEnabled, setLoyaltyEnabled] = useState(business?.settings.loyaltyEnabled ?? false);
  const [loyaltyKesPerPoint, setLoyaltyKesPerPoint] = useState(
    String(business?.settings.loyaltyKesPerPoint ?? 100)
  );
  const [loyaltyPointValueKes, setLoyaltyPointValueKes] = useState(
    String(business?.settings.loyaltyPointValueKes ?? 1)
  );
  const [defaultCreditLimit, setDefaultCreditLimit] = useState(
    String(business?.settings.defaultCreditLimit ?? 0)
  );
  const [creditDueDays, setCreditDueDays] = useState(
    String(business?.settings.creditDueDays ?? 30)
  );
  const [businessTimezone, setBusinessTimezone] = useState(
    business?.settings.businessTimezone || DEFAULT_BUSINESS_TIMEZONE
  );
  const [kinyoziChairsEnabled, setKinyoziChairsEnabled] = useState(
    business?.settings.kinyoziChairsEnabled ?? true
  );
  const [kinyoziDefaultPayModel, setKinyoziDefaultPayModel] = useState<KinyoziPayModel>(
    business?.settings.kinyoziDefaultPayModel || 'commission'
  );
  const [kinyoziDefaultCommissionRate, setKinyoziDefaultCommissionRate] = useState(
    String(business?.settings.kinyoziDefaultCommissionRate ?? 40)
  );
  const [kinyoziOpeningTime, setKinyoziOpeningTime] = useState(
    business?.settings.kinyoziOpeningTime || '08:00'
  );
  const [kinyoziClosingTime, setKinyoziClosingTime] = useState(
    business?.settings.kinyoziClosingTime || '21:00'
  );
  const [kinyoziWorkingDays, setKinyoziWorkingDays] = useState<string[]>(
    business?.settings.kinyoziWorkingDays || ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
  );

  const [newBranchName, setNewBranchName] = useState('');
  const [newBranchLoc, setNewBranchLoc] = useState('');
  const [saving, setSaving] = useState(false);
  const [addingBranch, setAddingBranch] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [seedingDemo, setSeedingDemo] = useState(false);
  const [clearingDemo, setClearingDemo] = useState(false);
  const [confirmClearDemo, setConfirmClearDemo] = useState(false);
  const [clearingCache, setClearingCache] = useState(false);
  const [exportHistory, setExportHistory] = useState<ExportHistoryEntry[]>(() =>
    business?.id ? getExportHistory(business.id) : []
  );
  const [closureRequest, setClosureRequest] = useState<ClosureRequest | null>(null);
  const [closureReason, setClosureReason] = useState('');
  const [submittingClosure, setSubmittingClosure] = useState(false);
  const [supportAccessLogs, setSupportAccessLogs] = useState<SupportAccessLog[]>([]);
  const [loadingSupportLogs, setLoadingSupportLogs] = useState(false);

  const loadSupportLogs = async (bizId: string) => {
    setLoadingSupportLogs(true);
    try {
      const logs = await fetchSupportAccessLogs(bizId, 80);
      setSupportAccessLogs(logs);
    } finally {
      setLoadingSupportLogs(false);
    }
  };

  useEffect(() => {
    if (!business?.id) return;
    setExportHistory(getExportHistory(business.id));
    fetchBusinessClosureRequest(business.id)
      .then((req) => setClosureRequest(req))
      .catch(() => {
        // Offline or unavailable; ignore quietly
      });
    void loadSupportLogs(business.id);
  }, [business?.id]);

  if (!business || !user) return null;

  const actorName = member?.name || user.email || 'Owner';

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyInspect || saving) return;

    const normalizedPhone = normalizeKenyanPhone(phone);
    if (!normalizedPhone) {
      showToast('Enter a valid Kenyan phone number (07XX or 01XX).', 'error');
      return;
    }
    if (name.trim().length < 2 || location.trim().length < 2) {
      showToast('Business name and location must be at least 2 characters.', 'error');
      return;
    }

    const parsedCategories = Array.from(
      new Set(
        categoriesText
          .split(',')
          .map((c) => c.trim())
          .filter(Boolean)
      )
    );

    setSaving(true);
    try {
      await updateBusinessSettings(
        business.id,
        {
          name: name.trim(),
          type,
          location: location.trim(),
          phone: normalizedPhone,
          kraPin: kraPin.trim().toUpperCase(),
          logoUrl,
          settings: {
            ...business.settings,
            vatEnabled,
            vatRate: Math.min(50, Math.max(0, Number(vatRate) || 16)),
            paperSize,
            receiptFooter: receiptFooter.trim(),
            allowNegativeStock,
            categories: parsedCategories.length > 0 ? parsedCategories : ['General'],
            cyberEnabled: type === 'cyber' ? true : cyberEnabled,
            cyberRatePerHour: Math.max(0, Number(cyberRatePerHour) || 0),
            cyberPerMinuteRate: Math.max(0, Number(cyberPerMinuteRate) || 0),
            cyberMinCharge: Math.max(0, Number(cyberMinCharge) || 0),
            cyberRoundingMinutes: Math.min(60, Math.max(0, Number(cyberRounding) || 0)),
            cyberGraceMinutes: Math.min(60, Math.max(0, Number(cyberGraceMinutes) || 0)),
            cyberDailyPassRate: Math.max(0, Number(cyberDailyPassRate) || 0),
            cyberBillPausedTime,
            cyberWalletEnabled,
            cyberVoucherPrefix:
              cyberVoucherPrefix.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12) ||
              'CYB',
            cyberLowTimeAlertMinutes: Math.min(
              60,
              Math.max(1, Number(cyberLowTimeAlertMinutes) || 5)
            ),
            cyberLongSessionHours: Math.min(
              48,
              Math.max(1, Number(cyberLongSessionHours) || 6)
            ),
            cyberOfflineAlertHours: Math.min(
              168,
              Math.max(1, Number(cyberOfflineAlertHours) || 4)
            ),
            cyberReceiptFooter: cyberReceiptFooter.trim().slice(0, 300),
            loyaltyEnabled,
            loyaltyKesPerPoint: Math.max(1, Number(loyaltyKesPerPoint) || 100),
            loyaltyPointValueKes: Math.max(0.1, Number(loyaltyPointValueKes) || 1),
            defaultCreditLimit: Math.max(0, Number(defaultCreditLimit) || 0),
            creditDueDays: Math.max(1, Number(creditDueDays) || 30),
            businessTimezone: businessTimezone || DEFAULT_BUSINESS_TIMEZONE,
            kinyoziChairsEnabled,
            kinyoziDefaultPayModel,
            kinyoziDefaultCommissionRate: Math.min(
              100,
              Math.max(0, Number(kinyoziDefaultCommissionRate) || 0)
            ),
            kinyoziOpeningTime: kinyoziOpeningTime.slice(0, 10) || '08:00',
            kinyoziClosingTime: kinyoziClosingTime.slice(0, 10) || '21:00',
            kinyoziWorkingDays: kinyoziWorkingDays.slice(0, 7),
          },
        },
        user.uid,
        actorName
      );
      setPhone(normalizedPhone);
      setSettingsError(null);
      showToast('Business settings saved', 'success');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManageSettings,
        actionLabel: 'update business settings',
        route: 'settings-save',
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Failed to update settings.',
      });
      setSettingsError(errState);
      showToast(errState.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleAddBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyInspect || !newBranchName.trim() || addingBranch) return;
    setSettingsError(null);
    setAddingBranch(true);
    try {
      await createBranch(business.id, {
        name: newBranchName.trim(),
        location: newBranchLoc.trim() || business.location,
        phone: business.phone,
      });
      setNewBranchName('');
      setNewBranchLoc('');
      showToast('Branch created', 'success');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: member?.role === 'owner' || member?.role === 'manager' || Boolean(adminViewBusinessId),
        actionLabel: 'create branch',
        route: 'settings-create-branch',
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Failed to create branch.',
      });
      setSettingsError(errState);
      showToast(errState.message, 'error');
    } finally {
      setAddingBranch(false);
    }
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (isReadOnlyInspect) return;
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const url = await compressImageToDataUrl(f, 1200, 0.72, 140000);
      if (!navigator.onLine) {
        queueOfflinePhoto({
          collectionPath: 'businesses',
          docId: business.id,
          field: 'logoUrl',
          dataUrl: url,
        });
        showToast('Offline: logo queued to sync automatically when online', 'info');
      } else {
        setLogoUrl(url);
        showToast('Logo ready — click Save Settings to apply', 'info');
      }
    } catch {
      showToast('Could not read the selected logo image.', 'error');
    }
  };

  const handleExportJSON = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const snap = await exportBusinessSnapshot(business.id);
      const dateStr = new Date().toISOString().slice(0, 10);
      const filename = `${business.name.replace(/\s+/g, '_')}_backup_${dateStr}.json`;
      const blob = new Blob([JSON.stringify(snap, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);

      const exportedAt = new Date().toISOString();
      if (!isReadOnlyInspect) {
        await updateBusinessSettings(
          business.id,
          {
            settings: {
              ...business.settings,
              lastExportedAt: exportedAt,
            },
          },
          user.uid,
          actorName
        );
      }
      recordExportHistory(business.id, {
        type: 'full_json',
        label: `Full JSON Backup (${filename})`,
        rowCount: Object.keys(snap).length,
        actorName,
      });
      setExportHistory(getExportHistory(business.id));
      showToast(isReadOnlyInspect ? 'Full JSON backup downloaded' : 'Full JSON backup exported & recorded', 'success');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManageSettings,
        actionLabel: 'export business backup',
        route: 'settings-export-json',
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Export failed.',
      });
      setSettingsError(errState);
      showToast(errState.message, 'error');
    } finally {
      setExporting(false);
    }
  };

  const handleExportModuleCSV = (
    label: string,
    suffix: string,
    headers: string[],
    rows: Array<Array<string | number>>
  ) => {
    const filename = `${business.name.replace(/\s+/g, '_')}_${suffix}_${new Date().toISOString().slice(0, 10)}.csv`;
    exportCSV(filename, headers, rows);
    recordExportHistory(business.id, {
      type: suffix,
      label: `${label} (${filename})`,
      rowCount: rows.length,
      actorName,
    });
    setExportHistory(getExportHistory(business.id));
    showToast(`${label} exported to CSV`, 'success');
  };

  const handleClearLocalCache = async () => {
    if (isReadOnlyInspect || clearingCache) return;
    setClearingCache(true);
    try {
      const result = await clearLocalCacheAfterSync();
      showToast(result.message, result.ok ? 'success' : 'error');
    } finally {
      setClearingCache(false);
    }
  };

  const handleRequestClosure = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyInspect || submittingClosure) return;
    if (!business.settings.lastExportedAt) {
      showToast('Export your full JSON backup first before requesting closure.', 'error');
      return;
    }
    if (!isOnline) {
      showToast('Connect to the internet to submit an account closure request.', 'error');
      return;
    }
    setSubmittingClosure(true);
    try {
      await submitBusinessClosureRequest({
        business,
        requestedByUid: user.uid,
        requestedByName: actorName,
        reason: closureReason,
        lastExportedAt: business.settings.lastExportedAt,
      });
      const updatedReq = await fetchBusinessClosureRequest(business.id);
      setClosureRequest(updatedReq);
      setClosureReason('');
      showToast('Account closure request sent to Super Admin for confirmation.', 'info');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: member?.role === 'owner',
        actionLabel: 'request account closure',
        route: 'settings-closure-request',
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Could not submit closure request.',
      });
      setSettingsError(errState);
      showToast(errState.message, 'error');
    } finally {
      setSubmittingClosure(false);
    }
  };

  const handleLoadDemoData = async () => {
    const targetBranch = activeBranchId || branches[0]?.id;
    if (isReadOnlyInspect || !targetBranch || seedingDemo) return;
    setSeedingDemo(true);
    try {
      await seedSampleBusinessData({
        businessId: business.id,
        branchId: targetBranch,
        businessType: type,
        actorUid: user.uid,
        actorName,
      });
      showToast(
        `Loaded sample ${type} demo products${
          type === 'cyber'
            ? ' & services'
            : type === 'kinyozi'
            ? ', services, chairs & barbers'
            : ''
        }!`,
        'success'
      );
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManageSettings,
        actionLabel: 'load demo data',
        route: 'settings-load-demo',
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Could not load demo data.',
      });
      setSettingsError(errState);
      showToast(errState.message, 'error');
    } finally {
      setSeedingDemo(false);
    }
  };

  const handleClearDemoData = async () => {
    if (isReadOnlyInspect || clearingDemo) return;
    setClearingDemo(true);
    try {
      await clearSampleBusinessData(business.id, user.uid, actorName);
      setConfirmClearDemo(false);
      showToast('Sample demo items removed.', 'info');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManageSettings,
        actionLabel: 'clear demo items',
        route: 'settings-clear-demo',
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Could not clear demo items.',
      });
      setSettingsError(errState);
      showToast(errState.message, 'error');
    } finally {
      setClearingDemo(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <SaveErrorBanner error={settingsError} onDismiss={() => setSettingsError(null)} />
      <form
        onSubmit={handleSaveSettings}
        className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Business Profile & Preferences
          </h2>
          {onOpenOnboarding && (
            <button
              type="button"
              onClick={onOpenOnboarding}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Resume Setup Wizard
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold mb-1">Business Name</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Business Type</label>
            <select
              value={type}
              onChange={(e) => setType(e.target.value as BusinessType)}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              <option value="shop">Shop / Duka</option>
              <option value="cyber">Cyber Cafe</option>
              <option value="supermarket">Supermarket</option>
              <option value="kinyozi">Kinyozi / Barbershop</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Location</label>
            <input
              type="text"
              required
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Phone (07XX / 01XX)</label>
            <input
              type="text"
              required
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">KRA PIN (Optional)</label>
            <input
              type="text"
              value={kraPin}
              onChange={(e) => setKraPin(e.target.value)}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Logo Upload</label>
            <input type="file" accept="image/*" onChange={(e) => void handleLogoUpload(e)} className="text-xs" />
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Business Day Timezone</label>
            <select
              value={businessTimezone}
              onChange={(e) => setBusinessTimezone(e.target.value)}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              {AVAILABLE_TIMEZONES.map((tz) => (
                <option key={tz.value} value={tz.value}>
                  {tz.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="border-t border-slate-100 dark:border-slate-800 pt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-2.5">
            <label className="flex items-center gap-2 text-xs font-semibold">
              <input type="checkbox" checked={vatEnabled} onChange={(e) => setVatEnabled(e.target.checked)} />
              Enable VAT on Receipts
            </label>
            {vatEnabled && (
              <input
                type="number"
                min={0}
                max={50}
                value={vatRate}
                onChange={(e) => setVatRate(e.target.value)}
                placeholder="VAT %"
                className="w-32 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-1.5 text-xs font-mono"
              />
            )}
            <label className="flex items-center gap-2 text-xs font-semibold pt-1">
              <input
                type="checkbox"
                checked={allowNegativeStock}
                onChange={(e) => setAllowNegativeStock(e.target.checked)}
              />
              Allow Selling When Stock is Zero / Negative
            </label>
          </div>
          <div>
            <label className="block text-xs font-semibold mb-1">Default Receipt Paper Size</label>
            <select
              value={paperSize}
              onChange={(e) => setPaperSize(e.target.value as PaperSize)}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
            >
              <option value="58mm">58mm Thermal</option>
              <option value="80mm">80mm Thermal</option>
              <option value="A4">A4 Invoice</option>
            </select>
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold mb-1">Receipt Footer Text</label>
          <input
            type="text"
            value={receiptFooter}
            onChange={(e) => setReceiptFooter(e.target.value)}
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
          />
        </div>

        <div>
          <label className="block text-xs font-semibold mb-1">
            Product Categories / Departments (comma-separated)
          </label>
          <input
            type="text"
            value={categoriesText}
            onChange={(e) => setCategoriesText(e.target.value)}
            placeholder="Groceries, Beverages, Dairy, Household"
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
          />
        </div>

        <div className="border-t border-slate-100 dark:border-slate-800 pt-4 space-y-3">
          <div className="text-xs font-bold text-slate-900 dark:text-white">
            Modules &amp; Cyber Cafe Configuration
          </div>
          <label className="flex items-center gap-2 text-xs font-semibold">
            <input
              type="checkbox"
              checked={type === 'cyber' ? true : cyberEnabled}
              disabled={type === 'cyber'}
              onChange={(e) => setCyberEnabled(e.target.checked)}
            />
            Enable Cyber Cafe Module (Stations, Live Sessions, Vouchers &amp; Print Jobs)
          </label>
          {(type === 'cyber' || cyberEnabled) && (
            <div className="space-y-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Default Rate / Hr (KES)</label>
                  <input
                    type="number"
                    min={0}
                    value={cyberRatePerHour}
                    onChange={(e) => setCyberRatePerHour(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Per-Minute Rate (KES)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.5"
                    value={cyberPerMinuteRate}
                    onChange={(e) => setCyberPerMinuteRate(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Minimum Charge (KES)</label>
                  <input
                    type="number"
                    min={0}
                    value={cyberMinCharge}
                    onChange={(e) => setCyberMinCharge(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Time Rounding Step</label>
                  <select
                    value={cyberRounding}
                    onChange={(e) => setCyberRounding(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
                  >
                    <option value="0">Exact (No rounding)</option>
                    <option value="5">Round up to 5 mins</option>
                    <option value="10">Round up to 10 mins</option>
                    <option value="15">Round up to 15 mins</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Grace Period (Min)</label>
                  <input
                    type="number"
                    min={0}
                    max={60}
                    value={cyberGraceMinutes}
                    onChange={(e) => setCyberGraceMinutes(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Daily Pass Rate (KES)</label>
                  <input
                    type="number"
                    min={0}
                    value={cyberDailyPassRate}
                    onChange={(e) => setCyberDailyPassRate(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Voucher Prefix</label>
                  <input
                    type="text"
                    maxLength={12}
                    value={cyberVoucherPrefix}
                    onChange={(e) => setCyberVoucherPrefix(e.target.value.toUpperCase())}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono uppercase"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Low-Time Alert (Min)</label>
                  <input
                    type="number"
                    min={1}
                    max={60}
                    value={cyberLowTimeAlertMinutes}
                    onChange={(e) => setCyberLowTimeAlertMinutes(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Long Session Alert (Hrs)</label>
                  <input
                    type="number"
                    min={1}
                    max={48}
                    value={cyberLongSessionHours}
                    onChange={(e) => setCyberLongSessionHours(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Offline Alert (Hrs)</label>
                  <input
                    type="number"
                    min={1}
                    max={168}
                    value={cyberOfflineAlertHours}
                    onChange={(e) => setCyberOfflineAlertHours(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Cyber Receipt Footer</label>
                <input
                  type="text"
                  maxLength={300}
                  value={cyberReceiptFooter}
                  onChange={(e) => setCyberReceiptFooter(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
                />
              </div>

              <div className="flex flex-wrap gap-4 pt-1">
                <label className="flex items-center gap-2 text-xs font-semibold">
                  <input
                    type="checkbox"
                    checked={cyberBillPausedTime}
                    onChange={(e) => setCyberBillPausedTime(e.target.checked)}
                  />
                  Count paused time toward bill
                </label>
                <label className="flex items-center gap-2 text-xs font-semibold">
                  <input
                    type="checkbox"
                    checked={cyberWalletEnabled}
                    onChange={(e) => setCyberWalletEnabled(e.target.checked)}
                  />
                  Enable Customer Prepaid Cyber Wallet
                </label>
              </div>
            </div>
          )}
        </div>

        {type === 'kinyozi' && (
          <div className="border-t border-slate-100 dark:border-slate-800 pt-4 space-y-3">
            <div className="text-xs font-bold text-slate-900 dark:text-white">
              Kinyozi / Barbershop Configuration
            </div>
            <label className="flex items-center gap-2 text-xs font-semibold">
              <input
                type="checkbox"
                checked={kinyoziChairsEnabled}
                onChange={(e) => setKinyoziChairsEnabled(e.target.checked)}
              />
              Enable Chairs / Stations Live Board (switch off if you don&apos;t track individual chairs)
            </label>
            <div className="space-y-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Default Pay Model</label>
                  <select
                    value={kinyoziDefaultPayModel}
                    onChange={(e) => setKinyoziDefaultPayModel(e.target.value as KinyoziPayModel)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
                  >
                    <option value="commission">Commission (%)</option>
                    <option value="chair_rent">Fixed Chair Rental</option>
                    <option value="salary_plus_commission">Salary + Commission</option>
                    <option value="fixed_per_service">Fixed KES per Service</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Default Commission (%)</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={kinyoziDefaultCommissionRate}
                    onChange={(e) => setKinyoziDefaultCommissionRate(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Opening Time</label>
                  <input
                    type="time"
                    value={kinyoziOpeningTime}
                    onChange={(e) => setKinyoziOpeningTime(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Closing Time</label>
                  <input
                    type="time"
                    value={kinyoziClosingTime}
                    onChange={(e) => setKinyoziClosingTime(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs"
                  />
                </div>
              </div>
              <div>
                <div className="text-xs font-semibold mb-1.5">Working Days</div>
                <div className="flex flex-wrap gap-1.5">
                  {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => {
                    const activeDay = kinyoziWorkingDays.includes(d);
                    return (
                      <button
                        key={d}
                        type="button"
                        onClick={() =>
                          setKinyoziWorkingDays((prev) =>
                            prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]
                          )
                        }
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                          activeDay
                            ? 'bg-blue-900 text-white border-blue-900'
                            : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {d}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        )}

        <div className="border-t border-slate-100 dark:border-slate-800 pt-4 space-y-3">
          <div className="text-xs font-bold text-slate-900 dark:text-white">
            Customer Credit &amp; Loyalty Program
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold mb-1">Default Credit Limit (KES, 0 = unlimited)</label>
              <input
                type="number"
                min={0}
                value={defaultCreditLimit}
                onChange={(e) => setDefaultCreditLimit(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Credit Due Days (Overdue Threshold)</label>
              <input
                type="number"
                min={1}
                value={creditDueDays}
                onChange={(e) => setCreditDueDays(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs font-semibold pt-1">
            <input
              type="checkbox"
              checked={loyaltyEnabled}
              onChange={(e) => setLoyaltyEnabled(e.target.checked)}
            />
            Enable Customer Loyalty Points (Earn &amp; Redeem at POS)
          </label>
          {loyaltyEnabled && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">KES Spent per 1 Point Earned</label>
                <input
                  type="number"
                  min={1}
                  value={loyaltyKesPerPoint}
                  onChange={(e) => setLoyaltyKesPerPoint(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">1 Point Value on Redeem (KES)</label>
                <input
                  type="number"
                  min={0.1}
                  step="0.5"
                  value={loyaltyPointValueKes}
                  onChange={(e) => setLoyaltyPointValueKes(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                />
              </div>
            </div>
          )}
        </div>

        <button
          type="submit"
          disabled={saving || isReadOnlyInspect}
          className="inline-flex items-center gap-2 rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-5 py-2.5 text-xs font-semibold min-h-[42px] disabled:opacity-60"
        >
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
          {saving ? 'Saving...' : 'Save Settings'}
        </button>
      </form>

      {/* Branches Management */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
        <div className="flex items-center gap-2">
          <Building2 className="w-5 h-5 text-blue-900 dark:text-blue-400" />
          <h3 className="text-base font-bold text-slate-900 dark:text-white">Branches ({branches.length})</h3>
        </div>
        {branches.length === 0 ? (
          <p className="text-xs text-slate-500">No active branches found.</p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-xs">
            {branches.map((b) => (
              <div key={b.id} className="py-2.5 flex items-center justify-between">
                <div>
                  <span className="font-semibold text-slate-900 dark:text-white">{b.name}</span>
                  <span className="text-slate-500 ml-2">{b.location}</span>
                </div>
                <span className="font-mono text-[11px] text-slate-500">{b.isMain ? 'Main Branch' : 'Branch'}</span>
              </div>
            ))}
          </div>
        )}
        <form onSubmit={handleAddBranch} className="flex flex-wrap gap-2">
          <input
            type="text"
            required
            placeholder="New Branch Name (e.g. Westlands)"
            value={newBranchName}
            onChange={(e) => setNewBranchName(e.target.value)}
            className="flex-1 min-w-[180px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
          />
          <input
            type="text"
            placeholder="Location"
            value={newBranchLoc}
            onChange={(e) => setNewBranchLoc(e.target.value)}
            className="flex-1 min-w-[150px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
          />
          <button
            type="submit"
            disabled={addingBranch || isReadOnlyInspect}
            className="inline-flex items-center gap-1 rounded-xl bg-slate-900 text-white px-4 py-2 text-xs font-semibold min-h-[38px] disabled:opacity-60"
          >
            {addingBranch ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
            {addingBranch ? 'Adding...' : 'Add Branch'}
          </button>
        </form>
      </div>

      {/* Optional Demo Data Seed & Clear */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-3">
        <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <Sparkles className="w-4 h-4 text-green-600" />
          Sample Demo Catalog (Optional)
        </h3>
        <p className="text-xs text-slate-600 dark:text-slate-400">
          Need to test receipts and POS quickly? Load Kenyan sample products (and services for Cyber) tailored to your business type, or remove them cleanly when ready to go live.
        </p>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={seedingDemo || isReadOnlyInspect}
            onClick={() => void handleLoadDemoData()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-green-600 hover:bg-green-700 text-white px-4 py-2.5 text-xs font-semibold min-h-[40px] disabled:opacity-60"
          >
            {seedingDemo ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            Load Sample Demo Data
          </button>

          {!confirmClearDemo ? (
            <button
              type="button"
              disabled={isReadOnlyInspect}
              onClick={() => setConfirmClearDemo(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 dark:border-red-900 text-red-600 px-4 py-2.5 text-xs font-semibold min-h-[40px] disabled:opacity-50"
            >
              <Trash2 className="w-4 h-4" /> Clear Demo Data
            </button>
          ) : (
            <div className="inline-flex items-center gap-2 rounded-xl border border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950/30 px-3 py-1.5 text-xs">
              <span className="text-red-700 dark:text-red-300 font-semibold">Remove demo items?</span>
              <button
                type="button"
                disabled={clearingDemo}
                onClick={() => void handleClearDemoData()}
                className="rounded-lg bg-red-600 text-white px-2.5 py-1 font-semibold"
              >
                {clearingDemo ? 'Removing...' : 'Yes, Clear'}
              </button>
              <button
                type="button"
                onClick={() => setConfirmClearDemo(false)}
                className="text-slate-600 dark:text-slate-300 px-2 py-1"
              >
                Cancel
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Install App on Any Device */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Install App (Android, iPhone &amp; Desktop)
          </h3>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            Install JEFF SALES360 on your counter tablet, phone, or Windows PC for fast offline startup.
          </p>
        </div>
        <PWAInstallButton showGuideButton />
      </div>

      {/* Data, Backups & Local Cache (Settings > Data) */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Database className="w-5 h-5 text-blue-900 dark:text-blue-400" />
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Data, Backups &amp; Offline Storage
              </h3>
              <p className="text-xs text-slate-500">
                Download CSV spreadsheets per module or a full JSON backup anytime.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void handleExportJSON()}
            disabled={exporting}
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-4 py-2.5 text-xs font-semibold min-h-[40px] disabled:opacity-60"
          >
            {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            {exporting ? 'Exporting...' : 'Export Full JSON Backup'}
          </button>
        </div>

        {/* Individual CSV Exports */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
          <button
            type="button"
            onClick={() =>
              handleExportModuleCSV(
                'Products CSV',
                'products',
                ['Name', 'SKU', 'Barcode', 'Category', 'Buy KES', 'Sell KES', 'Stock', 'Unit', 'Active'],
                products.map((p) => [
                  p.name,
                  p.sku,
                  p.barcode,
                  p.category,
                  p.buyingPrice,
                  p.sellingPrice,
                  p.stockQty,
                  p.unit,
                  p.active ? 'Yes' : 'Archived',
                ])
              )
            }
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[40px]"
          >
            <FileSpreadsheet className="w-4 h-4 text-green-600" />
            Products ({products.length})
          </button>
          <button
            type="button"
            onClick={() =>
              handleExportModuleCSV(
                'Sales CSV',
                'sales',
                ['Receipt', 'Date', 'Cashier', 'Customer', 'Method', 'Total KES', 'Status'],
                sales.map((s) => [
                  s.receiptNumber,
                  s.clientTimestamp,
                  s.cashierName,
                  s.customerName || 'Walk-in',
                  s.paymentMethod,
                  s.totalAmount,
                  s.status,
                ])
              )
            }
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[40px]"
          >
            <FileSpreadsheet className="w-4 h-4 text-green-600" />
            Sales ({sales.length})
          </button>
          <button
            type="button"
            onClick={() =>
              handleExportModuleCSV(
                'Customers CSV',
                'customers',
                ['Name', 'Phone', 'Email', 'Spent KES', 'Debt KES', 'Credit Limit', 'Active'],
                customers.map((c) => [
                  c.name,
                  c.phone,
                  c.email,
                  c.totalSpent,
                  c.creditBalance,
                  c.creditLimit || 0,
                  c.active === false ? 'Archived' : 'Yes',
                ])
              )
            }
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[40px]"
          >
            <FileSpreadsheet className="w-4 h-4 text-green-600" />
            Customers ({customers.length})
          </button>
          <button
            type="button"
            onClick={() =>
              handleExportModuleCSV(
                'Suppliers CSV',
                'suppliers',
                ['Name', 'Contact', 'Phone', 'Location', 'Balance Owed KES', 'Active'],
                suppliers.map((s) => [
                  s.name,
                  s.contactPerson || '',
                  s.phone,
                  s.location || '',
                  s.balanceOwed,
                  s.active === false ? 'Archived' : 'Yes',
                ])
              )
            }
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[40px]"
          >
            <FileSpreadsheet className="w-4 h-4 text-green-600" />
            Suppliers ({suppliers.length})
          </button>
          <button
            type="button"
            onClick={() =>
              handleExportModuleCSV(
                'Expenses CSV',
                'expenses',
                ['Date', 'Category', 'Payee', 'Method', 'Amount KES', 'Recorded By', 'Notes'],
                expenses.map((ex) => [
                  ex.date || '',
                  ex.category || '',
                  ex.payee || '',
                  ex.paymentMethod || 'cash',
                  ex.amount || 0,
                  ex.recordedByName || '',
                  ex.notes || '',
                ])
              )
            }
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[40px]"
          >
            <FileSpreadsheet className="w-4 h-4 text-green-600" />
            Expenses ({expenses.length})
          </button>
          <button
            type="button"
            onClick={() =>
              handleExportModuleCSV(
                'Staff & Attendance CSV',
                'staff_attendance',
                ['Staff', 'Role/Date', 'Phone/ClockIn', 'Email/ClockOut', 'Status/Notes'],
                [
                  ...members.map((m) => [m.name, m.role, m.phone, m.email, m.active ? 'Active' : 'Archived']),
                  ...attendance.map((a) => [
                    a.staffName,
                    a.date,
                    a.clockIn,
                    a.clockOut || 'Open',
                    a.notes || (a.clockOut ? 'Closed' : 'Open'),
                  ]),
                ]
              )
            }
            className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[40px]"
          >
            <FileSpreadsheet className="w-4 h-4 text-green-600" />
            Staff &amp; Logs ({members.length})
          </button>
        </div>

        {/* Storage Quota & Clear Cache */}
        <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1 text-xs">
            <div className="font-bold flex items-center gap-1.5 text-slate-900 dark:text-white">
              <HardDrive className="w-4 h-4 text-blue-900 dark:text-blue-400" />
              Device Offline Storage · Device Prefix <span className="font-mono">{getDeviceCode()}</span>
            </div>
            <div className="text-slate-500 font-mono">
              {storageQuota
                ? `${storageQuota.usageMb} MB used of ${storageQuota.quotaMb} MB (${storageQuota.percentUsed}%)`
                : 'Storage estimate unavailable on this browser'}{' '}
              · Pending sync items: {pendingOpsCount} · Queued photos: {queuedPhotoCount}
            </div>
            {storageQuota?.isLowSpace && (
              <div className="text-amber-700 dark:text-amber-300 font-semibold flex items-center gap-1">
                <AlertTriangle className="w-3.5 h-3.5" />
                Device browser storage is running low ({storageQuota.percentUsed}% used).
              </div>
            )}
          </div>
          <button
            type="button"
            disabled={clearingCache || isReadOnlyInspect}
            onClick={() => void handleClearLocalCache()}
            className="rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 min-h-[40px]"
          >
            {clearingCache ? 'Clearing...' : 'Clear local cache after sync'}
          </button>
        </div>

        {/* Export History Log */}
        {exportHistory.length > 0 && (
          <div className="space-y-2">
            <div className="text-xs font-bold text-slate-700 dark:text-slate-300">
              Recent Exports on This Device
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 text-xs">
              {exportHistory.slice(0, 6).map((item) => (
                <div key={item.id} className="px-3 py-2 flex items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold text-slate-900 dark:text-white">{item.label}</span>
                    <span className="text-slate-500 font-mono ml-2">
                      {item.rowCount} items · {item.actorName}
                    </span>
                  </div>
                  <span className="text-[11px] text-slate-500 font-mono shrink-0">
                    {new Date(item.exportedAt).toLocaleString('en-KE')}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Account Closure Request (Never Auto-Deletes) */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900/50 p-6 space-y-3">
        <div className="flex items-center gap-2">
          <ShieldAlert className="w-5 h-5 text-red-600" />
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">
            Business Account Closure Request
          </h3>
        </div>
        <p className="text-xs text-slate-600 dark:text-slate-400">
          For data safety, closing a business never auto-deletes your records. Export your full JSON backup first, then submit a closure request for Super Admin confirmation.
        </p>

        {closureRequest ? (
          <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 p-3.5 text-xs space-y-1">
            <div className="font-bold flex items-center gap-1.5 text-amber-900 dark:text-amber-200">
              <CheckCircle2 className="w-4 h-4" />
              Closure Request Status: <span className="uppercase">{closureRequest.status}</span>
            </div>
            <div className="text-slate-600 dark:text-slate-300">
              Requested: {closureRequest.createdAt?.toDate?.().toLocaleString('en-KE') || 'Just now'} · Last backup:{' '}
              {new Date(closureRequest.lastExportedAt).toLocaleString('en-KE')}
            </div>
            {closureRequest.reason && (
              <div className="text-slate-600 dark:text-slate-400">Reason: {closureRequest.reason}</div>
            )}
          </div>
        ) : (
          <form onSubmit={handleRequestClosure} className="space-y-3">
            {!business.settings.lastExportedAt && (
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 p-3 text-xs text-amber-800 dark:text-amber-300">
                Export your <strong>Full JSON Backup</strong> above before submitting a closure request.
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={closureReason}
                onChange={(e) => setClosureReason(e.target.value)}
                placeholder="Optional reason for closing account..."
                className="flex-1 min-w-[220px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
              />
              <button
                type="submit"
                disabled={submittingClosure || !business.settings.lastExportedAt || !isOnline || isReadOnlyInspect}
                className="rounded-xl bg-red-600 hover:bg-red-700 text-white px-4 py-2 text-xs font-semibold min-h-[40px] disabled:opacity-50"
              >
                {submittingClosure ? 'Submitting...' : 'Request Account Closure'}
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Security & Support Access Log (B2) */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-blue-900 dark:text-blue-400" />
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Security &amp; Support Access Log
              </h3>
              <p className="text-xs text-slate-500">
                Audit trail of when platform support opened read-only support view or revealed masked customer details.
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={loadingSupportLogs}
            onClick={() => void loadSupportLogs(business.id)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingSupportLogs ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        {supportAccessLogs.length === 0 ? (
          <p className="text-xs text-slate-500 py-3">
            No platform support access has been recorded for this business.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                <tr>
                  <th className="py-2.5 px-3">Date &amp; Time</th>
                  <th className="py-2.5 px-3">Support Admin</th>
                  <th className="py-2.5 px-3">Action</th>
                  <th className="py-2.5 px-3">Section</th>
                  <th className="py-2.5 px-3">Reason / Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {supportAccessLogs.map((log) => (
                  <tr key={log.id}>
                    <td className="py-2 px-3 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                      {log.createdAt?.toDate?.().toLocaleString('en-KE') || 'Just now'}
                    </td>
                    <td className="py-2 px-3 font-medium text-slate-900 dark:text-white">
                      {log.adminName}
                      <div className="text-[10px] text-slate-500 font-mono">{log.adminEmail}</div>
                    </td>
                    <td className="py-2 px-3">
                      <span
                        className={`inline-flex px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                          log.action === 'REVEAL_CUSTOMER_PII'
                            ? 'bg-amber-100 dark:bg-amber-900/30 text-amber-800 dark:text-amber-300'
                            : 'bg-blue-100 dark:bg-blue-900/30 text-blue-800 dark:text-blue-300'
                        }`}
                      >
                        {log.action.replace(/_/g, ' ')}
                      </span>
                    </td>
                    <td className="py-2 px-3 capitalize">{log.section}</td>
                    <td className="py-2 px-3 text-slate-600 dark:text-slate-400">
                      {log.reason || (log.targetId ? `Record: ${log.targetId}` : 'Read-only inspection')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
