import React, { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownUp,
  Barcode,
  Camera,
  CheckSquare,
  Download,
  Edit3,
  FileSpreadsheet,
  FolderKanban,
  Loader2,
  Package,
  PackagePlus,
  Power,
  Printer,
  Search,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/Toast';
import {
  adjustStock,
  importProductsCSVBatch,
  saveProduct,
  updateBusinessSettings,
} from '../services/firestoreService';
import { exportCSV } from '../utils/pdfExport';
import { queueOfflinePhoto } from '../utils/offlineQueue';
import { SaveErrorBanner } from '../components/SaveErrorBanner';
import { handleSaveFailure, SaveErrorState } from '../utils/safeSave';
import {
  compressImageToDataUrl,
  ParsedCSVProductRow,
  parseProductsCSV,
  productSchema,
} from '../utils/validation';
import { formatKES, generateId, Product, StockMovement, Supplier } from '../types';

const LazyBarcodeScannerModal = lazy(() =>
  import('../components/BarcodeScannerModal').then((m) => ({ default: m.BarcodeScannerModal }))
);

export type InventoryTabId = 'products' | 'movements' | 'categories' | 'expiry' | 'labels';

const STOCK_IN_REASONS = ['Restock / Delivery', 'Customer Return', 'Opening Stock', 'Branch Transfer'];
const STOCK_ADJ_REASONS = ['Damage', 'Loss / Theft', 'Expired', 'Correction', 'Internal Use'];

function getDaysUntil(dateStr: string): number | null {
  if (!dateStr) return null;
  const target = new Date(`${dateStr}T23:59:59`).getTime();
  if (!Number.isFinite(target)) return null;
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.ceil((target - todayStart) / (24 * 60 * 60 * 1000));
}

function renderBarcodeBars(code: string): number[] {
  const seed = code || '00000000';
  const bars: number[] = [];
  for (let i = 0; i < 28; i++) {
    const ch = seed.charCodeAt(i % seed.length);
    bars.push(((ch + i * 7) % 3) + 1);
  }
  return bars;
}

export const InventoryPage: React.FC<{
  products: Product[];
  movements: StockMovement[];
  suppliers?: Supplier[];
  initialTab?: InventoryTabId;
  openCsvOnMount?: boolean;
  onCsvMounted?: () => void;
}> = ({
  products,
  movements,
  suppliers = [],
  initialTab = 'products',
  openCsvOnMount = false,
  onCsvMounted,
}) => {
  const {
    business,
    activeBranchId,
    user,
    member,
    permissions,
    isReadOnlyInspect,
    adminViewBusinessId,
  } = useAuth();
  const { showToast } = useToast();

  const [tab, setTab] = useState<InventoryTabId>(initialTab);
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'low' | 'out' | 'expiring' | 'inactive'>('all');
  const [categoryFilter, setCategoryFilter] = useState('All');

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Product | null>(null);
  const [adjustModal, setAdjustModal] = useState<Product | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [csvModalOpen, setCsvModalOpen] = useState(false);

  // Product form state
  const [name, setName] = useState('');
  const [sku, setSku] = useState('');
  const [barcode, setBarcode] = useState('');
  const [category, setCategory] = useState('General');
  const [buyingPrice, setBuyingPrice] = useState('0');
  const [sellingPrice, setSellingPrice] = useState('0');
  const [stockQty, setStockQty] = useState('0');
  const [reorderLevel, setReorderLevel] = useState('5');
  const [unit, setUnit] = useState('pcs');
  const [supplierId, setSupplierId] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [savingProduct, setSavingProduct] = useState(false);

  // Adjustment form state
  const [adjType, setAdjType] = useState<'in' | 'adjustment' | 'stocktake'>('in');
  const [adjQty, setAdjQty] = useState('');
  const [adjReasonPreset, setAdjReasonPreset] = useState('Restock / Delivery');
  const [adjReasonNote, setAdjReasonNote] = useState('');
  const [savingAdj, setSavingAdj] = useState(false);

  // CSV Import state
  const [csvRows, setCsvRows] = useState<ParsedCSVProductRow[]>([]);
  const [csvErrors, setCsvErrors] = useState<string[]>([]);
  const [importingCsv, setImportingCsv] = useState(false);

  // Categories / Departments state
  const [newDeptName, setNewDeptName] = useState('');
  const [savingDept, setSavingDept] = useState(false);

  // Barcode labels selection
  const [selectedLabelIds, setSelectedLabelIds] = useState<string[]>([]);
  const [labelCopies, setLabelCopies] = useState<number>(1);

  const [pageError, setPageError] = useState<SaveErrorState | null>(null);
  const [productError, setProductError] = useState<SaveErrorState | null>(null);
  const [adjustError, setAdjustError] = useState<SaveErrorState | null>(null);
  const [csvError, setCsvError] = useState<SaveErrorState | null>(null);

  const isManagerOrOwner =
    member?.role === 'owner' || member?.role === 'manager' || !!adminViewBusinessId;
  const canManageStock =
    !isReadOnlyInspect &&
    (member?.role === 'owner' || member?.role === 'manager' || permissions.manageStock);
  const canEditPrices =
    !isReadOnlyInspect &&
    (member?.role === 'owner' || member?.role === 'manager' || permissions.editPrices);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (openCsvOnMount && canManageStock) {
      setCsvModalOpen(true);
      onCsvMounted?.();
    }
  }, [openCsvOnMount, onCsvMounted, canManageStock]);

  const branchAllProducts = useMemo(
    () => products.filter((p) => p.branchId === activeBranchId),
    [products, activeBranchId]
  );

  const activeProducts = useMemo(
    () => branchAllProducts.filter((p) => p.active),
    [branchAllProducts]
  );

  const categoriesList = useMemo(() => {
    const set = new Set<string>(business?.settings.categories || ['General']);
    for (const p of branchAllProducts) {
      if (p.category) set.add(p.category);
    }
    return Array.from(set);
  }, [business?.settings.categories, branchAllProducts]);

  const metrics = useMemo(() => {
    let costValue = 0;
    let retailValue = 0;
    let lowCount = 0;
    let outCount = 0;
    let expiringCount = 0;
    let inactiveCount = 0;

    for (const p of branchAllProducts) {
      if (!p.active) {
        inactiveCount += 1;
        continue;
      }
      const qty = Math.max(0, Number(p.stockQty || 0));
      costValue += qty * Number(p.buyingPrice || 0);
      retailValue += qty * Number(p.sellingPrice || 0);

      if (p.stockQty <= 0) {
        outCount += 1;
      } else if (p.stockQty <= p.reorderLevel) {
        lowCount += 1;
      }

      const d = getDaysUntil(p.expiryDate);
      if (d !== null && d <= 30) {
        expiringCount += 1;
      }
    }

    return {
      activeCount: activeProducts.length,
      costValue,
      retailValue,
      lowCount,
      outCount,
      expiringCount,
      inactiveCount,
    };
  }, [branchAllProducts, activeProducts.length]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return branchAllProducts.filter((p) => {
      if (filterMode === 'inactive') {
        if (p.active) return false;
      } else {
        if (!p.active) return false;
      }

      if (filterMode === 'low' && (p.stockQty <= 0 || p.stockQty > p.reorderLevel)) return false;
      if (filterMode === 'out' && p.stockQty > 0) return false;
      if (filterMode === 'expiring') {
        const d = getDaysUntil(p.expiryDate);
        if (d === null || d > 30) return false;
      }

      if (categoryFilter !== 'All' && p.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
      );
    });
  }, [branchAllProducts, filterMode, categoryFilter, search]);

  const branchMovements = useMemo(
    () => movements.filter((m) => m.branchId === activeBranchId),
    [movements, activeBranchId]
  );

  const expiryProducts = useMemo(() => {
    return activeProducts
      .filter((p) => Boolean(p.expiryDate))
      .map((p) => ({ product: p, daysLeft: getDaysUntil(p.expiryDate) ?? 9999 }))
      .sort((a, b) => a.daysLeft - b.daysLeft);
  }, [activeProducts]);

  const departmentStats = useMemo(() => {
    const map = new Map<
      string,
      { name: string; count: number; totalQty: number; costValue: number; retailValue: number }
    >();
    for (const c of categoriesList) {
      map.set(c, { name: c, count: 0, totalQty: 0, costValue: 0, retailValue: 0 });
    }
    for (const p of activeProducts) {
      const key = p.category || 'General';
      const cur = map.get(key) || { name: key, count: 0, totalQty: 0, costValue: 0, retailValue: 0 };
      const qty = Math.max(0, Number(p.stockQty || 0));
      cur.count += 1;
      cur.totalQty += qty;
      cur.costValue += qty * Number(p.buyingPrice || 0);
      cur.retailValue += qty * Number(p.sellingPrice || 0);
      map.set(key, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  }, [categoriesList, activeProducts]);

  const openNewModal = () => {
    if (!canManageStock) return;
    setEditing(null);
    setName('');
    setSku('');
    setBarcode('');
    setCategory(categoriesList[0] || 'General');
    setBuyingPrice('');
    setSellingPrice('');
    setStockQty('0');
    setReorderLevel('5');
    setUnit(business?.settings.units[0] || 'pcs');
    setSupplierId('');
    setExpiryDate('');
    setImageUrl('');
    setModalOpen(true);
  };

  const openEditModal = (p: Product) => {
    if (!canManageStock) return;
    setEditing(p);
    setName(p.name);
    setSku(p.sku);
    setBarcode(p.barcode);
    setCategory(p.category);
    setBuyingPrice(String(p.buyingPrice));
    setSellingPrice(String(p.sellingPrice));
    setStockQty(String(p.stockQty));
    setReorderLevel(String(p.reorderLevel));
    setUnit(p.unit);
    setSupplierId(p.supplierId);
    setExpiryDate(p.expiryDate);
    setImageUrl(p.imageUrl);
    setModalOpen(true);
  };

  const openAdjustModal = (
    p: Product,
    defaultType: 'in' | 'adjustment' | 'stocktake' = 'in',
    defaultQty = '',
    defaultPreset = 'Restock / Delivery'
  ) => {
    if (!canManageStock) return;
    setAdjustModal(p);
    setAdjType(defaultType);
    setAdjQty(defaultQty);
    setAdjReasonPreset(defaultPreset);
    setAdjReasonNote('');
  };

  const handleSaveProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!business || !user || !activeBranchId || savingProduct || !canManageStock) return;

    const finalBuying = editing && !canEditPrices ? editing.buyingPrice : buyingPrice;
    const finalSelling = editing && !canEditPrices ? editing.sellingPrice : sellingPrice;

    const parsed = productSchema.safeParse({
      name,
      sku,
      barcode,
      category,
      buyingPrice: finalBuying,
      sellingPrice: finalSelling,
      stockQty,
      reorderLevel,
      unit,
      supplierId,
      expiryDate,
    });
    if (!parsed.success) {
      showToast(parsed.error.issues[0]?.message || 'Check product fields.', 'error');
      return;
    }

    setSavingProduct(true);
    try {
      const targetId = editing?.id || generateId('prod');
      const offlineWithPhoto =
        typeof navigator !== 'undefined' &&
        !navigator.onLine &&
        Boolean(imageUrl) &&
        imageUrl !== editing?.imageUrl;

      await saveProduct(
        business.id,
        {
          id: targetId,
          branchId: activeBranchId,
          ...parsed.data,
          imageUrl: offlineWithPhoto ? editing?.imageUrl || '' : imageUrl,
          active: editing ? editing.active : true,
        },
        user.uid,
        member?.name || user.email || 'Staff',
        editing
      );

      if (offlineWithPhoto) {
        queueOfflinePhoto({
          collectionPath: `businesses/${business.id}/products`,
          docId: targetId,
          field: 'imageUrl',
          dataUrl: imageUrl,
        });
        showToast('Saved offline — product photo queued to upload automatically when online', 'info');
      } else {
        showToast(editing ? 'Product updated' : 'Product added to inventory', 'success');
      }
      setModalOpen(false);
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManageStock,
        actionLabel: 'save products',
        requiredPermission: 'manageStock',
        route: 'inventory-save-product',
        path: `businesses/${business.id}/products`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Could not save product.',
      });
      setProductError(errState);
      showToast(errState.message, 'error');
    } finally {
      setSavingProduct(false);
    }
  };

  const handleToggleProductActive = async (p: Product) => {
    if (!business || !user || !canManageStock) return;
    setPageError(null);
    try {
      await saveProduct(
        business.id,
        {
          id: p.id,
          branchId: p.branchId,
          name: p.name,
          sku: p.sku,
          barcode: p.barcode,
          category: p.category,
          buyingPrice: p.buyingPrice,
          sellingPrice: p.sellingPrice,
          stockQty: p.stockQty,
          reorderLevel: p.reorderLevel,
          unit: p.unit,
          supplierId: p.supplierId,
          imageUrl: p.imageUrl,
          expiryDate: p.expiryDate,
          active: !p.active,
        },
        user.uid,
        member?.name || user.email || 'Staff',
        p
      );
      showToast(p.active ? `${p.name} deactivated` : `${p.name} reactivated`, 'info');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManageStock,
        actionLabel: 'update product status',
        requiredPermission: 'manageStock',
        route: 'inventory-toggle-active',
        path: `businesses/${business.id}/products/${p.id}`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Could not update product status.',
      });
      setPageError(errState);
      showToast(errState.message, 'error');
    }
  };

  const handleAdjustSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!business || !user || !activeBranchId || !adjustModal || savingAdj || !canManageStock) return;
    const val = Number(adjQty);
    if (!Number.isFinite(val)) {
      showToast('Enter a valid quantity.', 'error');
      return;
    }
    const delta = adjType === 'stocktake' ? val - adjustModal.stockQty : val;
    const reasonText = adjReasonNote.trim()
      ? `${adjReasonPreset}: ${adjReasonNote.trim()}`
      : adjReasonPreset;

    setSavingAdj(true);
    setAdjustError(null);
    try {
      await adjustStock({
        businessId: business.id,
        branchId: activeBranchId,
        product: adjustModal,
        type: adjType,
        qtyChange: delta,
        reason: reasonText,
        userId: user.uid,
        userName: member?.name || user.email || 'Staff',
      });
      showToast('Stock updated & movement logged', 'success');
      setAdjustModal(null);
      setAdjQty('');
      setAdjReasonNote('');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManageStock,
        actionLabel: 'adjust stock',
        requiredPermission: 'manageStock',
        route: 'inventory-adjust-stock',
        path: `businesses/${business.id}/products/${adjustModal.id}`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Stock adjustment failed.',
      });
      setAdjustError(errState);
      showToast(errState.message, 'error');
    } finally {
      setSavingAdj(false);
    }
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try {
      const url = await compressImageToDataUrl(f, 1200, 0.72, 90000);
      setImageUrl(url);
    } catch {
      showToast('Could not read the selected image.', 'error');
    }
  };

  const handleExportProductsCSV = () => {
    const headers = [
      'Name',
      'SKU',
      'Barcode',
      'Category',
      'Buying Price',
      'Selling Price',
      'Stock Qty',
      'Reorder Level',
      'Unit',
      'Expiry Date',
    ];
    const rows = branchAllProducts.map((p) => [
      p.name,
      p.sku,
      p.barcode,
      p.category,
      p.buyingPrice,
      p.sellingPrice,
      p.stockQty,
      p.reorderLevel,
      p.unit,
      p.expiryDate,
    ]);
    exportCSV(`${(business?.name || 'inventory').replace(/\s+/g, '_')}_products.csv`, headers, rows);
    showToast('Products exported to CSV', 'success');
  };

  const handleDownloadCSVTemplate = () => {
    exportCSV(
      'jeff_sales360_products_template.csv',
      [
        'Name',
        'SKU',
        'Barcode',
        'Category',
        'Buying Price',
        'Selling Price',
        'Stock Qty',
        'Reorder Level',
        'Unit',
        'Expiry Date',
      ],
      [
        ['Jogoo Maize Meal 2kg', 'JOG-2KG', '6161100010011', 'Groceries', 145, 185, 40, 10, 'pack', '2027-06-30'],
        ['Sugar Loose', 'SUG-KG', '', 'Groceries', 140, 170, 25.5, 5, 'kg', ''],
      ]
    );
  };

  const handleCsvFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseProductsCSV(text);
      setCsvRows(parsed.rows);
      setCsvErrors(parsed.errors);
    } catch {
      showToast('Could not read CSV file.', 'error');
    }
  };

  const handleConfirmCsvImport = async () => {
    if (!business || !user || !activeBranchId || csvRows.length === 0 || importingCsv || !canManageStock) return;
    setImportingCsv(true);
    setCsvError(null);
    try {
      const count = await importProductsCSVBatch({
        businessId: business.id,
        branchId: activeBranchId,
        rows: csvRows,
        actorUid: user.uid,
        actorName: member?.name || user.email || 'Staff',
      });
      showToast(`Imported ${count} product(s) successfully!`, 'success');
      setCsvRows([]);
      setCsvErrors([]);
      setCsvModalOpen(false);
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManageStock,
        actionLabel: 'import products',
        requiredPermission: 'manageStock',
        route: 'inventory-csv-import',
        path: `businesses/${business.id}/products`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'CSV import failed.',
      });
      setCsvError(errState);
      showToast(errState.message, 'error');
    } finally {
      setImportingCsv(false);
    }
  };

  const handleAddDepartment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!business || !user || !newDeptName.trim() || savingDept || !canManageStock) return;
    const clean = newDeptName.trim();
    const existing = business.settings.categories || [];
    if (existing.some((c) => c.toLowerCase() === clean.toLowerCase())) {
      showToast('This category already exists.', 'info');
      return;
    }
    setSavingDept(true);
    setPageError(null);
    try {
      await updateBusinessSettings(
        business.id,
        {
          settings: {
            ...business.settings,
            categories: [...existing, clean],
          },
        },
        user.uid,
        member?.name || user.email || 'Staff'
      );
      setNewDeptName('');
      showToast(`Added department "${clean}"`, 'success');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManageStock,
        actionLabel: 'add categories',
        requiredPermission: 'manageStock',
        route: 'inventory-add-category',
        path: `businesses/${business.id}`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Could not add category.',
      });
      setPageError(errState);
      showToast(errState.message, 'error');
    } finally {
      setSavingDept(false);
    }
  };

  const labelProducts = useMemo(() => {
    if (selectedLabelIds.length === 0) return activeProducts;
    const set = new Set(selectedLabelIds);
    return activeProducts.filter((p) => set.has(p.id));
  }, [activeProducts, selectedLabelIds]);

  const showSupermarketExtras =
    business?.type === 'supermarket' || expiryProducts.length > 0 || initialTab === 'categories' || initialTab === 'expiry';

  return (
    <div className="space-y-5">
      <SaveErrorBanner error={pageError} onDismiss={() => setPageError(null)} />
      {/* Valuation & Alert KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 no-print">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Active Products</div>
          <div className="mt-1 text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {metrics.activeCount}
          </div>
          <div className="text-[11px] text-slate-500">
            {metrics.inactiveCount > 0 ? `${metrics.inactiveCount} deactivated` : 'In this branch'}
          </div>
        </div>
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Stock Cost Value</div>
          <div className="mt-1 text-lg sm:text-xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {formatKES(metrics.costValue)}
          </div>
          <div className="text-[11px] text-slate-500">Buying cost in stock</div>
        </div>
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Retail Valuation</div>
          <div className="mt-1 text-lg sm:text-xl font-bold font-mono tabular-nums text-blue-900 dark:text-blue-400">
            {formatKES(metrics.retailValue)}
          </div>
          <div className="text-[11px] text-green-600 font-medium tabular-nums">
            Est. margin {formatKES(Math.max(0, metrics.retailValue - metrics.costValue))}
          </div>
        </div>
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Stock & Expiry Alerts</div>
          <div className="mt-1.5 flex flex-wrap gap-1.5 text-[11px] font-semibold">
            <button
              type="button"
              onClick={() => {
                setTab('products');
                setFilterMode('low');
              }}
              className="rounded-lg bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 px-2 py-0.5 border border-amber-200 dark:border-amber-900 tabular-nums"
            >
              {metrics.lowCount} Low
            </button>
            <button
              type="button"
              onClick={() => {
                setTab('products');
                setFilterMode('out');
              }}
              className="rounded-lg bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 px-2 py-0.5 border border-red-200 dark:border-red-900 tabular-nums"
            >
              {metrics.outCount} Out
            </button>
            {metrics.expiringCount > 0 && (
              <button
                type="button"
                onClick={() => setTab('expiry')}
                className="rounded-lg bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300 px-2 py-0.5 border border-red-200 dark:border-red-900 tabular-nums"
              >
                {metrics.expiringCount} Expiring
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Sub-navigation & Primary Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl overflow-x-auto max-w-full">
          <button
            type="button"
            onClick={() => setTab('products')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap ${
              tab === 'products'
                ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Products ({activeProducts.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('movements')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap ${
              tab === 'movements'
                ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Stock Movements
          </button>
          {(business?.type === 'shop' || showSupermarketExtras) && (
            <button
              type="button"
              onClick={() => setTab('categories')}
              className={`px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap ${
                tab === 'categories'
                  ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Categories
            </button>
          )}
          {showSupermarketExtras && (
            <button
              type="button"
              onClick={() => setTab('expiry')}
              className={`px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap ${
                tab === 'expiry'
                  ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Expiry ({metrics.expiringCount})
            </button>
          )}
          <button
            type="button"
            onClick={() => setTab('labels')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap ${
              tab === 'labels'
                ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Barcode Labels
          </button>
        </div>

        {(canManageStock || isReadOnlyInspect || isManagerOrOwner || permissions.manageStock) && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportProductsCSV}
              disabled={branchAllProducts.length === 0}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[42px] disabled:opacity-50"
            >
              <Download className="w-4 h-4" />
              Export CSV
            </button>
            {canManageStock && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setCsvRows([]);
                    setCsvErrors([]);
                    setCsvModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[42px]"
                >
                  <Upload className="w-4 h-4 text-green-600" />
                  Import CSV
                </button>
                <button
                  type="button"
                  onClick={openNewModal}
                  className="inline-flex items-center gap-2 rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-4 py-2 text-xs font-semibold min-h-[42px]"
                >
                  <PackagePlus className="w-4 h-4" />
                  Add Product
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* PRODUCTS TAB */}
      {tab === 'products' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search products, SKU, barcode, category..."
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-10 pr-4 py-2.5 text-sm min-h-[42px]"
              />
            </div>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-semibold min-h-[42px]"
              aria-label="Filter by category"
            >
              <option value="All">All Categories</option>
              {categoriesList.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl overflow-x-auto max-w-full">
              {(
                [
                  { id: 'all', label: 'Active' },
                  { id: 'low', label: 'Low Stock' },
                  { id: 'out', label: 'Out of Stock' },
                  { id: 'expiring', label: 'Expiring <=30d' },
                  { id: 'inactive', label: 'Inactive' },
                ] as const
              ).map((fm) => (
                <button
                  key={fm.id}
                  type="button"
                  onClick={() => setFilterMode(fm.id)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap ${
                    filterMode === fm.id
                      ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {fm.label}
                </button>
              ))}
            </div>
          </div>

          {branchAllProducts.length === 0 ? (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-10 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-blue-50 dark:bg-blue-950/40 text-blue-900 dark:text-blue-400 flex items-center justify-center mx-auto">
                <Package className="w-6 h-6" />
              </div>
              <div className="max-w-md mx-auto space-y-1">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  No products in this branch yet
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {business?.type === 'cyber'
                    ? 'Optionally track stationery, flash drives, envelopes, and airtime stock here alongside your Cyber Services.'
                    : 'Add your first product manually or import an existing catalog using a CSV spreadsheet.'}
                </p>
              </div>
              {canManageStock && (
                <div className="flex flex-wrap items-center justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={openNewModal}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 text-white px-4 py-2.5 text-xs font-semibold min-h-[42px]"
                  >
                    <PackagePlus className="w-4 h-4" />
                    Add Your First Product
                  </button>
                  <button
                    type="button"
                    onClick={() => setCsvModalOpen(true)}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2.5 text-xs font-semibold min-h-[42px]"
                  >
                    <FileSpreadsheet className="w-4 h-4 text-green-600" />
                    Import CSV
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                    <tr>
                      <th className="py-3 px-4">Product</th>
                      <th className="py-3 px-4">SKU / Barcode</th>
                      <th className="py-3 px-4 text-right">Buying</th>
                      <th className="py-3 px-4 text-right">Selling</th>
                      <th className="py-3 px-4 text-right">Stock</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {filtered.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-10 text-center text-slate-500">
                          No products match your current search or filter.
                        </td>
                      </tr>
                    ) : (
                      filtered.map((p) => {
                        const expDays = getDaysUntil(p.expiryDate);
                        return (
                          <tr key={p.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                            <td className="py-3 px-4">
                              <div className="flex items-center gap-2.5">
                                {p.imageUrl && (
                                  <img
                                    src={p.imageUrl}
                                    alt={p.name}
                                    className="w-9 h-9 rounded-lg object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                                  />
                                )}
                                <div>
                                  <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                                    <span>{p.name}</span>
                                    {!p.active && (
                                      <span className="text-[10px] uppercase font-mono text-slate-400">
                                        (Inactive)
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[11px] text-slate-500">
                                    {p.category}
                                    {p.expiryDate && (
                                      <span
                                        className={
                                          expDays !== null && expDays <= 14
                                            ? 'text-red-600 font-semibold'
                                            : expDays !== null && expDays <= 30
                                            ? 'text-amber-600 font-semibold'
                                            : ''
                                        }
                                      >
                                        {' '}
                                        · Exp: {p.expiryDate}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td className="py-3 px-4 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                              {p.sku || '-'} {p.barcode ? `/ ${p.barcode}` : ''}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums">
                              {formatKES(p.buyingPrice)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                              {formatKES(p.sellingPrice)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums">
                              <span
                                className={`font-bold ${
                                  p.stockQty <= 0
                                    ? 'text-red-600'
                                    : p.stockQty <= p.reorderLevel
                                    ? 'text-amber-600'
                                    : 'text-green-600'
                                }`}
                              >
                                {p.stockQty} {p.unit}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-right">
                              {canManageStock && (
                                <div className="inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => openAdjustModal(p, 'in', '', 'Restock / Delivery')}
                                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                                  >
                                    <ArrowDownUp className="w-3.5 h-3.5" /> Stock
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openEditModal(p)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" /> Edit
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleToggleProductActive(p)}
                                    title={p.active ? 'Deactivate product' : 'Reactivate product'}
                                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2 py-1.5 font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                                  >
                                    <Power className="w-3.5 h-3.5" />
                                  </button>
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
        </div>
      )}

      {/* MOVEMENTS TAB */}
      {tab === 'movements' && (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                <tr>
                  <th className="py-3 px-4">When</th>
                  <th className="py-3 px-4">Product</th>
                  <th className="py-3 px-4">Type</th>
                  <th className="py-3 px-4 text-right">Before</th>
                  <th className="py-3 px-4 text-right">Change</th>
                  <th className="py-3 px-4 text-right">After</th>
                  <th className="py-3 px-4">Reason</th>
                  <th className="py-3 px-4">Staff</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {branchMovements.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-10 text-center text-slate-500">
                      No stock movements recorded yet. Stock-ins, sales, voids, and adjustments appear here automatically.
                    </td>
                  </tr>
                ) : (
                  branchMovements.slice(0, 150).map((m) => (
                    <tr key={m.id}>
                      <td className="py-2.5 px-4 font-mono text-[11px] text-slate-500 whitespace-nowrap">
                        {m.createdAt?.toDate?.().toLocaleString('en-KE') || 'Pending sync'}
                      </td>
                      <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-white">{m.productName}</td>
                      <td className="py-2.5 px-4 uppercase font-mono text-[11px]">{m.type}</td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500">{m.previousQty}</td>
                      <td
                        className={`py-2.5 px-4 text-right font-mono font-bold tabular-nums ${
                          m.qtyChange >= 0 ? 'text-green-600' : 'text-red-600'
                        }`}
                      >
                        {m.qtyChange >= 0 ? `+${m.qtyChange}` : m.qtyChange}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold">{m.newQty}</td>
                      <td className="py-2.5 px-4 text-slate-600 dark:text-slate-400">{m.reason}</td>
                      <td className="py-2.5 px-4 text-slate-600 dark:text-slate-400">{m.userName}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* CATEGORIES / DEPARTMENTS TAB */}
      {tab === 'categories' && (
        <div className="space-y-4">
          {canManageStock && (
            <form
              onSubmit={handleAddDepartment}
              className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 flex flex-wrap items-center gap-2.5"
            >
              <FolderKanban className="w-4 h-4 text-blue-900 dark:text-blue-400 shrink-0" />
              <input
                type="text"
                required
                value={newDeptName}
                onChange={(e) => setNewDeptName(e.target.value)}
                placeholder="New category / department name (e.g. Fresh Produce, Electronics)"
                className="flex-1 min-w-[220px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs min-h-[40px]"
              />
              <button
                type="submit"
                disabled={savingDept}
                className="rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-4 py-2 text-xs font-semibold min-h-[40px] disabled:opacity-60"
              >
                {savingDept ? 'Saving...' : 'Add Department'}
              </button>
            </form>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {departmentStats.map((dept) => (
              <div
                key={dept.name}
                className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">{dept.name}</h3>
                  <span className="text-xs font-mono font-semibold text-blue-900 dark:text-blue-400 tabular-nums">
                    {dept.count} item(s)
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs border-t border-slate-100 dark:border-slate-800 pt-2.5">
                  <div>
                    <div className="text-[11px] text-slate-500">Cost Value</div>
                    <div className="font-mono font-semibold tabular-nums">{formatKES(dept.costValue)}</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">Retail Value</div>
                    <div className="font-mono font-semibold text-green-600 tabular-nums">
                      {formatKES(dept.retailValue)}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setCategoryFilter(dept.name);
                    setFilterMode('all');
                    setTab('products');
                  }}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 py-2 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800"
                >
                  View Products in {dept.name}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* EXPIRY TRACKING TAB */}
      {tab === 'expiry' && (
        <div className="space-y-4">
          {expiryProducts.length === 0 ? (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-10 text-center space-y-3">
              <AlertTriangle className="w-8 h-8 text-amber-500 mx-auto" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                No expiry dates recorded yet
              </h3>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                Add an expiry date when creating or editing perishable products (milk, bread, fresh produce, pharmaceuticals) to monitor shelf life automatically.
              </p>
            </div>
          ) : (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                    <tr>
                      <th className="py-3 px-4">Product</th>
                      <th className="py-3 px-4">Department</th>
                      <th className="py-3 px-4">Expiry Date</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Stock Remaining</th>
                      <th className="py-3 px-4 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {expiryProducts.map(({ product: p, daysLeft }) => {
                      const statusLabel =
                        daysLeft < 0
                          ? `Expired (${Math.abs(daysLeft)}d ago)`
                          : daysLeft === 0
                          ? 'Expires Today'
                          : daysLeft <= 14
                          ? `Urgent · ${daysLeft}d left`
                          : daysLeft <= 30
                          ? `Soon · ${daysLeft}d left`
                          : `Safe · ${daysLeft}d`;
                      const statusColor =
                        daysLeft <= 0
                          ? 'text-red-600 font-bold'
                          : daysLeft <= 14
                          ? 'text-red-600 font-semibold'
                          : daysLeft <= 30
                          ? 'text-amber-600 font-semibold'
                          : 'text-green-600 font-semibold';

                      return (
                        <tr key={p.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                          <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white">{p.name}</td>
                          <td className="py-3 px-4 text-slate-600 dark:text-slate-400">{p.category}</td>
                          <td className="py-3 px-4 font-mono">{p.expiryDate}</td>
                          <td className={`py-3 px-4 ${statusColor}`}>{statusLabel}</td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums">
                            {p.stockQty} {p.unit}
                          </td>
                          <td className="py-3 px-4 text-right">
                            {canManageStock && p.stockQty > 0 && (
                              <button
                                type="button"
                                onClick={() =>
                                  openAdjustModal(
                                    p,
                                    'adjustment',
                                    String(-p.stockQty),
                                    'Expired'
                                  )
                                }
                                className="inline-flex items-center gap-1 rounded-lg border border-red-200 dark:border-red-900 text-red-600 px-2.5 py-1.5 font-semibold hover:bg-red-50 dark:hover:bg-red-950/30"
                              >
                                <Trash2 className="w-3.5 h-3.5" /> Write Off
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* BARCODE LABELS TAB */}
      {tab === 'labels' && (
        <div className="space-y-4">
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3 no-print">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                  Printable Shelf & Barcode Price Labels
                </p>
                <p className="text-[11px] text-slate-500">
                  {selectedLabelIds.length === 0
                    ? `Showing all ${activeProducts.length} active products`
                    : `${selectedLabelIds.length} product(s) selected`}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <label className="text-xs text-slate-500 flex items-center gap-1.5">
                  Copies each:
                  <select
                    value={labelCopies}
                    onChange={(e) => setLabelCopies(Number(e.target.value))}
                    className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-xs font-mono"
                  >
                    {[1, 2, 4, 6].map((n) => (
                      <option key={n} value={n}>
                        {n}x
                      </option>
                    ))}
                  </select>
                </label>
                {selectedLabelIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedLabelIds([])}
                    className="rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-semibold"
                  >
                    Show All
                  </button>
                )}
                <button
                  type="button"
                  disabled={labelProducts.length === 0}
                  onClick={() => window.print()}
                  className="inline-flex items-center gap-2 rounded-xl bg-blue-900 text-white px-4 py-2 text-xs font-semibold disabled:opacity-50"
                >
                  <Printer className="w-4 h-4" /> Print Labels Sheet
                </button>
              </div>
            </div>

            {activeProducts.length > 0 && (
              <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto pt-1">
                {activeProducts.map((p) => {
                  const checked = selectedLabelIds.includes(p.id);
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() =>
                        setSelectedLabelIds((prev) =>
                          prev.includes(p.id) ? prev.filter((id) => id !== p.id) : [...prev, p.id]
                        )
                      }
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] font-medium ${
                        checked
                          ? 'border-blue-900 bg-blue-50 dark:bg-blue-950/40 text-blue-900 dark:text-blue-200'
                          : 'border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {checked ? <CheckSquare className="w-3.5 h-3.5" /> : <Square className="w-3.5 h-3.5" />}
                      <span className="truncate max-w-[140px]">{p.name}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {labelProducts.length === 0 ? (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-10 text-center text-xs text-slate-500">
              Add products first to generate printable barcode & shelf price labels.
            </div>
          ) : (
            <div id="receipt-print-area" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {labelProducts.flatMap((p) =>
                Array.from({ length: labelCopies }).map((_, copyIdx) => {
                  const code = p.barcode || p.sku || p.id.slice(-8).toUpperCase();
                  const bars = renderBarcodeBars(code);
                  return (
                    <div
                      key={`${p.id}_${copyIdx}`}
                      className="rounded-xl bg-white text-slate-900 border border-slate-300 p-3 text-center space-y-1 break-inside-avoid"
                    >
                      <div className="text-[10px] uppercase tracking-wide text-slate-500 truncate">
                        {business?.name}
                      </div>
                      <div className="text-xs font-bold truncate">{p.name}</div>
                      <div className="text-sm font-mono font-extrabold text-blue-900 tabular-nums">
                        {formatKES(p.sellingPrice)}
                        <span className="text-[10px] font-normal text-slate-500"> / {p.unit}</span>
                      </div>
                      <div className="flex items-end justify-center gap-[1.5px] h-7 pt-1" aria-hidden="true">
                        {bars.map((w, idx) => (
                          <span
                            key={idx}
                            className="bg-slate-900 inline-block h-full"
                            style={{ width: `${w}px` }}
                          />
                        ))}
                      </div>
                      <div className="flex items-center justify-center gap-1 text-slate-700">
                        <Barcode className="w-3.5 h-3.5" />
                        <span className="font-mono text-[10px]">{code}</span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      )}

      {/* Add/Edit Product Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4 my-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {editing ? 'Edit Product' : 'Add New Product'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveProduct} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Product Name</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">SKU</label>
                  <input
                    type="text"
                    value={sku}
                    onChange={(e) => setSku(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Barcode</label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={barcode}
                      onChange={(e) => setBarcode(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => setScannerOpen(true)}
                      className="px-2.5 rounded-xl border border-slate-200 dark:border-slate-700"
                      title="Scan Barcode"
                    >
                      <Camera className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Category / Department</label>
                  <input
                    type="text"
                    required
                    list="inv-category-suggestions"
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                  <datalist id="inv-category-suggestions">
                    {categoriesList.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Unit</label>
                  <select
                    value={unit}
                    onChange={(e) => setUnit(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  >
                    {(business?.settings.units || ['pcs', 'kg', 'litre', 'pack']).map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Buying Price (KES)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    required
                    disabled={Boolean(editing && !canEditPrices)}
                    value={buyingPrice}
                    onChange={(e) => setBuyingPrice(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono disabled:opacity-60"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Selling Price (KES)</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    required
                    disabled={Boolean(editing && !canEditPrices)}
                    value={sellingPrice}
                    onChange={(e) => setSellingPrice(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono disabled:opacity-60"
                  />
                </div>
              </div>
              {editing && !canEditPrices && (
                <p className="text-[11px] text-amber-600">
                  Editing buying/selling prices requires the Edit Prices permission.
                </p>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Current Stock Qty</label>
                  <input
                    type="number"
                    step="0.01"
                    required
                    value={stockQty}
                    onChange={(e) => setStockQty(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Reorder Alert Level</label>
                  <input
                    type="number"
                    min={0}
                    step="0.01"
                    required
                    value={reorderLevel}
                    onChange={(e) => setReorderLevel(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Supplier (Optional)</label>
                  <select
                    value={supplierId}
                    onChange={(e) => setSupplierId(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  >
                    <option value="">None (Stage 2 Suppliers)</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Expiry Date (Optional)</label>
                  <input
                    type="date"
                    value={expiryDate}
                    onChange={(e) => setExpiryDate(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Product Photo (Optional)</label>
                <input type="file" accept="image/*" onChange={(e) => void handleImageUpload(e)} className="text-xs" />
              </div>

              <SaveErrorBanner error={productError} onDismiss={() => setProductError(null)} />
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingProduct}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-5 py-2 text-xs font-semibold disabled:opacity-60"
                >
                  {savingProduct && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Save Product
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Stock In / Adjustment / Stock Take Modal */}
      {adjustModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                Update Stock · {adjustModal.name}
              </h3>
              <button
                type="button"
                onClick={() => setAdjustModal(null)}
                className="text-xs text-slate-500"
              >
                Close
              </button>
            </div>
            <p className="text-xs text-slate-500">
              Current Stock:{' '}
              <strong className="font-mono">
                {adjustModal.stockQty} {adjustModal.unit}
              </strong>
            </p>
            <form onSubmit={handleAdjustSubmit} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Operation</label>
                <select
                  value={adjType}
                  onChange={(e) => {
                    const next = e.target.value as 'in' | 'adjustment' | 'stocktake';
                    setAdjType(next);
                    if (next === 'in') setAdjReasonPreset('Restock / Delivery');
                    else if (next === 'adjustment') setAdjReasonPreset('Damage');
                    else setAdjReasonPreset('Physical Stock Take');
                  }}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  <option value="in">Stock In (+ Added Qty)</option>
                  <option value="adjustment">Adjustment (+/- Qty)</option>
                  <option value="stocktake">Stock Take (Set Exact Count)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">
                  {adjType === 'stocktake' ? 'Actual Physical Count' : 'Quantity Change (use negative e.g. -2 to deduct)'}
                </label>
                <input
                  type="number"
                  required
                  step="0.01"
                  value={adjQty}
                  onChange={(e) => setAdjQty(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Reason Category</label>
                <select
                  value={adjReasonPreset}
                  onChange={(e) => setAdjReasonPreset(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  {(adjType === 'in'
                    ? STOCK_IN_REASONS
                    : adjType === 'stocktake'
                    ? ['Physical Stock Take', 'Monthly Audit']
                    : STOCK_ADJ_REASONS
                  ).map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Additional Note (Optional)</label>
                <input
                  type="text"
                  value={adjReasonNote}
                  onChange={(e) => setAdjReasonNote(e.target.value)}
                  placeholder="e.g. Delivery note #104"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <SaveErrorBanner error={adjustError} onDismiss={() => setAdjustError(null)} />
              <button
                type="submit"
                disabled={savingAdj}
                className="w-full rounded-xl bg-green-600 hover:bg-green-700 text-white py-2.5 text-xs font-semibold min-h-[42px] disabled:opacity-60 flex items-center justify-center gap-1.5"
              >
                {savingAdj && <Loader2 className="w-4 h-4 animate-spin" />}
                Apply Stock Update
              </button>
            </form>
          </div>
        </div>
      )}

      {/* CSV Import Modal */}
      {csvModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
          <div className="w-full max-w-2xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 space-y-4 my-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5 text-green-600" />
                Import Products from CSV
              </h3>
              <button
                type="button"
                onClick={() => setCsvModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="text-slate-600 dark:text-slate-400">
                Columns: <span className="font-mono">Name, SKU, Barcode, Category, Buying Price, Selling Price, Stock Qty, Reorder Level, Unit, Expiry Date</span>
              </div>
              <button
                type="button"
                onClick={handleDownloadCSVTemplate}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 font-semibold"
              >
                <Download className="w-3.5 h-3.5" /> Download Template
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold mb-1.5">Select CSV File</label>
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => void handleCsvFileSelect(e)}
                className="text-xs"
              />
            </div>

            {csvErrors.length > 0 && (
              <div className="rounded-xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900 p-3 text-xs text-red-700 dark:text-red-300 max-h-28 overflow-y-auto space-y-1">
                {csvErrors.map((err, i) => (
                  <div key={i}>{err}</div>
                ))}
              </div>
            )}

            {csvRows.length > 0 && (
              <div className="space-y-2">
                <div className="text-xs font-semibold text-green-600">
                  Ready to import {csvRows.length} product(s) into current branch:
                </div>
                <div className="max-h-48 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800">
                  <table className="w-full text-left text-[11px]">
                    <thead className="bg-slate-50 dark:bg-slate-950 text-slate-500">
                      <tr>
                        <th className="py-2 px-3">Name</th>
                        <th className="py-2 px-3">Category</th>
                        <th className="py-2 px-3 text-right">Buy</th>
                        <th className="py-2 px-3 text-right">Sell</th>
                        <th className="py-2 px-3 text-right">Qty</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {csvRows.slice(0, 10).map((r, i) => (
                        <tr key={i}>
                          <td className="py-1.5 px-3 font-medium">{r.name}</td>
                          <td className="py-1.5 px-3">{r.category}</td>
                          <td className="py-1.5 px-3 text-right font-mono">{r.buyingPrice}</td>
                          <td className="py-1.5 px-3 text-right font-mono">{r.sellingPrice}</td>
                          <td className="py-1.5 px-3 text-right font-mono">
                            {r.stockQty} {r.unit}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <SaveErrorBanner
              error={csvError}
              retrying={importingCsv}
              onRetry={csvError ? () => void handleConfirmCsvImport() : undefined}
              onDismiss={() => setCsvError(null)}
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCsvModalOpen(false)}
                className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={csvRows.length === 0 || importingCsv}
                onClick={() => void handleConfirmCsvImport()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-green-600 hover:bg-green-700 text-white px-5 py-2 text-xs font-semibold disabled:opacity-50"
              >
                {importingCsv && <Loader2 className="w-4 h-4 animate-spin" />}
                Import {csvRows.length} Products
              </button>
            </div>
          </div>
        </div>
      )}

      {scannerOpen && (
        <Suspense fallback={null}>
          <LazyBarcodeScannerModal
            open={scannerOpen}
            onClose={() => setScannerOpen(false)}
            onDetected={(code) => setBarcode(code)}
          />
        </Suspense>
      )}
    </div>
  );
};
