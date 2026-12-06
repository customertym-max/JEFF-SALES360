import React, { useState } from 'react';
import {
  CheckCircle2,
  FileSpreadsheet,
  Loader2,
  PackagePlus,
  Printer,
  Sparkles,
  Store,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from './Toast';
import {
  saveProduct,
  seedDefaultCyberServices,
  seedSampleBusinessData,
  updateBusinessSettings,
} from '../services/firestoreService';
import { compressImageToDataUrl, mapOperationErrorToMessage, normalizeKenyanPhone } from '../utils/validation';
import { PaperSize } from '../types';

export const OnboardingModal: React.FC<{
  open: boolean;
  onClose: () => void;
  hasCatalogItems: boolean;
  onOpenInventoryImport?: () => void;
}> = ({ open, onClose, hasCatalogItems, onOpenInventoryImport }) => {
  const { business, user, member, activeBranchId } = useAuth();
  const { showToast } = useToast();

  const [step, setStep] = useState<1 | 2 | 3>(() => {
    if (!business?.settings.onboardingProfileConfirmed) return 1;
    if (!business?.settings.onboardingReceiptConfigured) return 2;
    return 3;
  });

  // Step 1: Business Profile
  const [name, setName] = useState(business?.name || '');
  const [location, setLocation] = useState(business?.location || '');
  const [phone, setPhone] = useState(business?.phone || '');
  const [kraPin, setKraPin] = useState(business?.kraPin || '');
  const [receiptFooter, setReceiptFooter] = useState(business?.settings.receiptFooter || '');
  const [logoUrl, setLogoUrl] = useState(business?.logoUrl || '');

  // Step 2: Receipt Size
  const [paperSize, setPaperSize] = useState<PaperSize>(business?.settings.paperSize || '80mm');

  // Step 3: Quick first product
  const [prodName, setProdName] = useState('');
  const [prodCategory, setProdCategory] = useState(
    business?.type === 'cyber' ? 'Stationery' : 'General'
  );
  const [prodBuying, setProdBuying] = useState('');
  const [prodSelling, setProdSelling] = useState('');
  const [prodQty, setProdQty] = useState('10');
  const [prodUnit, setProdUnit] = useState('pcs');

  const [saving, setSaving] = useState(false);

  if (!open || !business || !user) return null;

  const actorName = member?.name || user.email || 'Owner';

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const url = await compressImageToDataUrl(file, 260, 0.72);
      setLogoUrl(url);
      showToast('Logo ready', 'info');
    } catch {
      showToast('Could not read the selected image file.', 'error');
    }
  };

  const handleSaveStep1 = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const normalizedPhone = normalizeKenyanPhone(phone);
    if (!normalizedPhone) {
      showToast('Enter a valid Kenyan phone number (07XX or 01XX).', 'error');
      return;
    }
    if (name.trim().length < 2 || location.trim().length < 2) {
      showToast('Business name and address must be at least 2 characters.', 'error');
      return;
    }
    setSaving(true);
    try {
      await updateBusinessSettings(
        business.id,
        {
          name: name.trim(),
          location: location.trim(),
          phone: normalizedPhone,
          kraPin: kraPin.trim().toUpperCase(),
          logoUrl,
          settings: {
            ...business.settings,
            receiptFooter: receiptFooter.trim(),
            onboardingProfileConfirmed: true,
          },
        },
        user.uid,
        actorName
      );
      setStep(2);
    } catch (err) {
      showToast(mapOperationErrorToMessage(err, 'Could not save business details.'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveStep2 = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await updateBusinessSettings(
        business.id,
        {
          settings: {
            ...business.settings,
            paperSize,
            onboardingReceiptConfigured: true,
          },
        },
        user.uid,
        actorName
      );
      setStep(3);
    } catch (err) {
      showToast(mapOperationErrorToMessage(err, 'Could not save receipt format.'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const markCatalogDoneAndClose = async () => {
    await updateBusinessSettings(
      business.id,
      {
        settings: {
          ...business.settings,
          onboardingCatalogStarted: true,
          onboardingDismissed: true,
        },
      },
      user.uid,
      actorName
    );
    onClose();
  };

  const handleQuickAddProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || !activeBranchId) return;
    if (!prodName.trim()) {
      showToast('Enter a product name.', 'error');
      return;
    }
    setSaving(true);
    try {
      await saveProduct(
        business.id,
        {
          branchId: activeBranchId,
          name: prodName.trim(),
          sku: '',
          barcode: '',
          category: prodCategory.trim() || 'General',
          buyingPrice: Math.max(0, Number(prodBuying) || 0),
          sellingPrice: Math.max(0, Number(prodSelling) || 0),
          stockQty: Number(prodQty) || 0,
          reorderLevel: 5,
          unit: prodUnit,
          supplierId: '',
          imageUrl: '',
          expiryDate: '',
          active: true,
        },
        user.uid,
        actorName
      );
      await markCatalogDoneAndClose();
      showToast('First product added! Your workspace is ready.', 'success');
    } catch (err) {
      showToast(mapOperationErrorToMessage(err, 'Could not add product.'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleLoadCyberServices = async () => {
    if (saving) return;
    setSaving(true);
    try {
      await seedDefaultCyberServices(business.id);
      await markCatalogDoneAndClose();
      showToast('Kenyan Cyber & Gov services price list loaded!', 'success');
    } catch (err) {
      showToast(mapOperationErrorToMessage(err, 'Could not load services.'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleLoadDemoCatalog = async () => {
    if (saving || !activeBranchId) return;
    setSaving(true);
    try {
      await seedSampleBusinessData({
        businessId: business.id,
        branchId: activeBranchId,
        businessType: business.type,
        actorUid: user.uid,
        actorName,
      });
      await markCatalogDoneAndClose();
      showToast('Sample catalog loaded! You can clear demo items anytime in Settings.', 'success');
    } catch (err) {
      showToast(mapOperationErrorToMessage(err, 'Could not load demo catalog.'), 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSkip = async () => {
    try {
      await updateBusinessSettings(
        business.id,
        {
          settings: {
            ...business.settings,
            onboardingDismissed: true,
          },
        },
        user.uid,
        actorName
      );
    } catch {
      // Allow closing even if offline
    }
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="w-full max-w-xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-5 my-auto">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              Set Up {business.name}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Quick 3-step setup so your receipts and POS are ready. You can skip and resume anytime.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleSkip()}
            className="p-2 rounded-lg text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[40px] min-w-[40px] flex items-center justify-center"
            aria-label="Skip onboarding"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Stepper */}
        <div className="grid grid-cols-3 gap-2">
          {[
            { num: 1 as const, label: 'Business Details' },
            { num: 2 as const, label: 'Receipt Size' },
            { num: 3 as const, label: business.type === 'cyber' ? 'Services & Stock' : 'First Products' },
          ].map((item) => (
            <button
              key={item.num}
              type="button"
              onClick={() => setStep(item.num)}
              className={`rounded-xl px-3 py-2 text-left border transition-colors ${
                step === item.num
                  ? 'border-blue-900 bg-blue-50 dark:bg-blue-950/40 text-blue-900 dark:text-blue-200'
                  : 'border-slate-200 dark:border-slate-800 text-slate-500'
              }`}
            >
              <div className="text-[10px] font-mono uppercase font-bold">Step {item.num}</div>
              <div className="text-xs font-semibold truncate">{item.label}</div>
            </button>
          ))}
        </div>

        {step === 1 && (
          <form onSubmit={handleSaveStep1} className="space-y-3.5">
            <div className="flex items-center gap-2 text-xs font-bold text-blue-900 dark:text-blue-300">
              <Store className="w-4 h-4" /> Confirm Business Profile & Receipt Header
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                <label className="block text-xs font-semibold mb-1">Phone Number</label>
                <input
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Address / Location</label>
                <input
                  type="text"
                  required
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="e.g. Moi Avenue, Nairobi"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">KRA PIN (Optional)</label>
                <input
                  type="text"
                  value={kraPin}
                  onChange={(e) => setKraPin(e.target.value.toUpperCase())}
                  placeholder="P051..."
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1">Receipt Footer Message</label>
              <input
                type="text"
                value={receiptFooter}
                onChange={(e) => setReceiptFooter(e.target.value)}
                placeholder="Thank you for shopping with us!"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
            </div>

            <div className="flex items-center gap-3">
              {logoUrl && (
                <img
                  src={logoUrl}
                  alt="Logo preview"
                  className="h-11 w-11 rounded-lg object-contain border border-slate-200 dark:border-slate-700"
                />
              )}
              <div className="flex-1">
                <label className="block text-xs font-semibold mb-1">Business Logo (Optional)</label>
                <input type="file" accept="image/*" onChange={(e) => void handleLogoUpload(e)} className="text-xs" />
              </div>
            </div>

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={() => void handleSkip()}
                className="text-xs font-semibold text-slate-500 hover:text-slate-700 px-3 py-2"
              >
                Skip for now
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-2 rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-5 py-2.5 text-xs font-semibold min-h-[42px] disabled:opacity-60"
              >
                {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                Save & Continue
              </button>
            </div>
          </form>
        )}

        {step === 2 && (
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-xs font-bold text-blue-900 dark:text-blue-300">
              <Printer className="w-4 h-4" /> Choose Default Receipt Paper Size
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {(
                [
                  { id: '58mm', title: '58mm Thermal', desc: 'Compact portable Bluetooth & POS printers' },
                  { id: '80mm', title: '80mm Thermal', desc: 'Standard supermarket & shop counter printers' },
                  { id: 'A4', title: 'A4 Invoice', desc: 'Full-page desktop printer & PDF invoice' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setPaperSize(opt.id)}
                  className={`text-left rounded-2xl border p-4 space-y-1.5 transition-colors ${
                    paperSize === opt.id
                      ? 'border-blue-900 bg-blue-50 dark:bg-blue-950/40'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold text-slate-900 dark:text-white">{opt.title}</span>
                    {paperSize === opt.id && <CheckCircle2 className="w-4 h-4 text-green-600" />}
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">{opt.desc}</p>
                </button>
              ))}
            </div>

            <div className="flex items-center justify-between pt-2">
              <button
                type="button"
                onClick={() => setStep(1)}
                className="text-xs font-semibold text-slate-500 px-3 py-2"
              >
                Back
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleSaveStep2()}
                className="inline-flex items-center gap-2 rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-5 py-2.5 text-xs font-semibold min-h-[42px] disabled:opacity-60"
              >
                {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                Save & Continue
              </button>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-xs font-bold text-blue-900 dark:text-blue-300">
              <PackagePlus className="w-4 h-4" />
              {business.type === 'cyber'
                ? 'Set Up Cyber Services & Optional Products'
                : 'Add Your First Products'}
            </div>

            {hasCatalogItems ? (
              <div className="rounded-xl bg-green-50 dark:bg-green-950/30 border border-green-200 dark:border-green-900 p-4 text-xs text-green-800 dark:text-green-200 flex items-center justify-between gap-3">
                <span>You already have items in your catalog! You are ready to start selling.</span>
                <button
                  type="button"
                  onClick={() => void markCatalogDoneAndClose()}
                  className="rounded-xl bg-green-600 text-white px-4 py-2 font-semibold shrink-0"
                >
                  Finish Setup
                </button>
              </div>
            ) : (
              <>
                {business.type === 'cyber' && (
                  <div className="rounded-xl border border-blue-200 dark:border-blue-900 bg-blue-50/70 dark:bg-blue-950/20 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="text-xs text-slate-700 dark:text-slate-200">
                      <strong className="block text-blue-900 dark:text-blue-300">
                        Recommended for Kenyan Cyber Cafes
                      </strong>
                      Add 15 standard services (B/W & Colour printing, Photocopy, Scanning, Lamination, Binding, CV, eCitizen, KRA, SHA, NTSA, HELB, KUCCPS). You can edit every price later.
                    </div>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void handleLoadCyberServices()}
                      className="rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-4 py-2.5 text-xs font-semibold shrink-0 min-h-[42px]"
                    >
                      Load Cyber Price List
                    </button>
                  </div>
                )}

                <form onSubmit={handleQuickAddProduct} className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                  <div className="text-xs font-bold text-slate-800 dark:text-slate-200">
                    Quick-Add First Product
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <input
                      type="text"
                      required
                      value={prodName}
                      onChange={(e) => setProdName(e.target.value)}
                      placeholder="Product name (e.g. Maize Meal 2kg)"
                      className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                    />
                    <input
                      type="text"
                      value={prodCategory}
                      onChange={(e) => setProdCategory(e.target.value)}
                      placeholder="Category"
                      className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                    />
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      required
                      value={prodBuying}
                      onChange={(e) => setProdBuying(e.target.value)}
                      placeholder="Buying Price (KES)"
                      className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                    />
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      required
                      value={prodSelling}
                      onChange={(e) => setProdSelling(e.target.value)}
                      placeholder="Selling Price (KES)"
                      className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                    />
                    <input
                      type="number"
                      step="0.01"
                      required
                      value={prodQty}
                      onChange={(e) => setProdQty(e.target.value)}
                      placeholder="Opening Stock Qty"
                      className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
                    />
                    <select
                      value={prodUnit}
                      onChange={(e) => setProdUnit(e.target.value)}
                      className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs"
                    >
                      {(business.settings.units || ['pcs', 'kg', 'litre', 'pack']).map((u) => (
                        <option key={u} value={u}>
                          Unit: {u}
                        </option>
                      ))}
                    </select>
                  </div>
                  <button
                    type="submit"
                    disabled={saving}
                    className="w-full rounded-xl bg-green-600 hover:bg-green-700 text-white py-2.5 text-xs font-semibold min-h-[42px]"
                  >
                    {saving ? 'Adding...' : 'Add Product & Finish Setup'}
                  </button>
                </form>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  {onOpenInventoryImport && (
                    <button
                      type="button"
                      onClick={() => {
                        void handleSkip();
                        onOpenInventoryImport();
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                    >
                      <FileSpreadsheet className="w-4 h-4 text-blue-900 dark:text-blue-400" />
                      Import CSV Instead
                    </button>
                  )}

                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleLoadDemoCatalog()}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                  >
                    <Sparkles className="w-4 h-4 text-green-600" />
                    Load Sample Demo Data
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleSkip()}
                    className="text-xs font-semibold text-slate-500 px-3 py-2 ml-auto"
                  >
                    Skip for now
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
