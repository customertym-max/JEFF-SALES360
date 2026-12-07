import React, { useState } from 'react';
import { Building2, Download, Loader2, Plus, RotateCcw, Save, Sparkles, Trash2 } from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/Toast';
import {
  clearSampleBusinessData,
  createBranch,
  exportBusinessSnapshot,
  seedSampleBusinessData,
  updateBusinessSettings,
} from '../services/firestoreService';
import {
  compressImageToDataUrl,
  mapOperationErrorToMessage,
  normalizeKenyanPhone,
} from '../utils/validation';
import { BusinessType, PaperSize } from '../types';

export const SettingsPage: React.FC<{
  onOpenOnboarding?: () => void;
}> = ({ onOpenOnboarding }) => {
  const { business, branches, activeBranchId, user, member } = useAuth();
  const { showToast } = useToast();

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

  const [newBranchName, setNewBranchName] = useState('');
  const [newBranchLoc, setNewBranchLoc] = useState('');
  const [saving, setSaving] = useState(false);
  const [addingBranch, setAddingBranch] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [seedingDemo, setSeedingDemo] = useState(false);
  const [clearingDemo, setClearingDemo] = useState(false);
  const [confirmClearDemo, setConfirmClearDemo] = useState(false);

  if (!business || !user) return null;

  const actorName = member?.name || user.email || 'Owner';

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;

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
          },
        },
        user.uid,
        actorName
      );
      setPhone(normalizedPhone);
      showToast('Business settings saved', 'success');
    } catch (err) {
      showToast(mapOperationErrorToMessage(err, 'Failed to update settings.'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleAddBranch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newBranchName.trim() || addingBranch) return;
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
      showToast(mapOperationErrorToMessage(err, 'Failed to create branch.'), 'error');
    } finally {
      setAddingBranch(false);
    }
  };

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const url = await compressImageToDataUrl(f, 260, 0.72);
      setLogoUrl(url);
      showToast('Logo ready — click Save Settings to apply', 'info');
    } catch {
      showToast('Could not read the selected logo image.', 'error');
    }
  };

  const handleExportJSON = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const snap = await exportBusinessSnapshot(business.id);
      const blob = new Blob([JSON.stringify(snap, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${business.name.replace(/\s+/g, '_')}_backup.json`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Business data exported', 'success');
    } catch (err) {
      showToast(mapOperationErrorToMessage(err, 'Export failed.'), 'error');
    } finally {
      setExporting(false);
    }
  };

  const handleLoadDemoData = async () => {
    const targetBranch = activeBranchId || branches[0]?.id;
    if (!targetBranch || seedingDemo) return;
    setSeedingDemo(true);
    try {
      await seedSampleBusinessData({
        businessId: business.id,
        branchId: targetBranch,
        businessType: type,
        actorUid: user.uid,
        actorName,
      });
      showToast(`Loaded sample ${type} demo products${type === 'cyber' ? ' & services' : ''}!`, 'success');
    } catch (err) {
      showToast(mapOperationErrorToMessage(err, 'Could not load demo data.'), 'error');
    } finally {
      setSeedingDemo(false);
    }
  };

  const handleClearDemoData = async () => {
    if (clearingDemo) return;
    setClearingDemo(true);
    try {
      await clearSampleBusinessData(business.id);
      setConfirmClearDemo(false);
      showToast('Sample demo items removed.', 'info');
    } catch (err) {
      showToast(mapOperationErrorToMessage(err, 'Could not clear demo items.'), 'error');
    } finally {
      setClearingDemo(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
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
          disabled={saving}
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
            disabled={addingBranch}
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
            disabled={seedingDemo}
            onClick={() => void handleLoadDemoData()}
            className="inline-flex items-center gap-1.5 rounded-xl bg-green-600 hover:bg-green-700 text-white px-4 py-2.5 text-xs font-semibold min-h-[40px] disabled:opacity-60"
          >
            {seedingDemo ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
            Load Sample Demo Data
          </button>

          {!confirmClearDemo ? (
            <button
              type="button"
              onClick={() => setConfirmClearDemo(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 dark:border-red-900 text-red-600 px-4 py-2.5 text-xs font-semibold min-h-[40px]"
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

      {/* Data Backup Export */}
      <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-slate-600 dark:text-slate-400">
          Download a JSON snapshot of your business profile, branches, inventory, and sales anytime.
        </div>
        <button
          type="button"
          onClick={() => void handleExportJSON()}
          disabled={exporting}
          className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 text-white px-4 py-2.5 text-xs font-semibold disabled:opacity-60"
        >
          {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
          {exporting ? 'Exporting...' : 'Export JSON Backup'}
        </button>
      </div>
    </div>
  );
};
