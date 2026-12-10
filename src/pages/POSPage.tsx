import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  Calculator,
  Camera,
  CheckCircle2,
  History,
  Minus,
  Package,
  PauseCircle,
  PlayCircle,
  Plus,
  Printer,
  Receipt,
  RotateCcw,
  Scale,
  Search,
  ShoppingBag,
  Sun,
  Trash2,
  User,
  UserPlus,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { usePWA } from '../contexts/PWAContext';
import { useWakeLock } from '../hooks/useWakeLock';
import { useToast } from '../components/Toast';
import { useUsbBarcodeScanner } from '../components/BarcodeScannerModal';
import { ReceiptModal } from '../components/ReceiptModal';

const LazyBarcodeScannerModal = lazy(() =>
  import('../components/BarcodeScannerModal').then((m) => ({ default: m.BarcodeScannerModal }))
);
import {
  createSaleTransaction,
  saveCustomer,
  voidSaleTransaction,
} from '../services/firestoreService';
import { handleSaveFailure, SaveErrorState } from '../utils/safeSave';
import { SaveErrorBanner } from '../components/SaveErrorBanner';
import { customerSchema } from '../utils/validation';
import {
  CashierShift,
  Customer,
  CyberService,
  formatKES,
  generateId,
  PaymentMethod,
  PaymentSplit,
  Product,
  Sale,
  SaleLineItem,
} from '../types';

export const POSPage: React.FC<{
  products: Product[];
  services?: CyberService[];
  cashierShifts?: CashierShift[];
  customers?: Customer[];
  sales: Sale[];
  onNavigate?: (tab: string) => void;
}> = ({ products, services = [], cashierShifts = [], customers = [], sales, onNavigate }) => {
  const { business, branches, activeBranchId, user, member, permissions, isReadOnlyInspect } = useAuth();
  const { setSaleInProgress } = usePWA();
  const { isSupported: wakeSupported, isActive: wakeActive, toggle: toggleWake } = useWakeLock('pos');
  const { showToast } = useToast();
  const hydratedCartBizRef = useRef<string>('');

  const isCyberMode = business?.type === 'cyber' || business?.settings.cyberEnabled;
  const [catalogMode, setCatalogMode] = useState<'services' | 'products'>(
    business?.type === 'cyber' ? 'services' : 'products'
  );
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [cart, setCart] = useState<SaleLineItem[]>([]);
  const [cartDiscount, setCartDiscount] = useState<number>(0);
  const [promotionName, setPromotionName] = useState<string>('');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [walkInCustomerName, setWalkInCustomerName] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [mpesaRef, setMpesaRef] = useState('');
  const [amountTendered, setAmountTendered] = useState('');
  const [splitAmounts, setSplitAmounts] = useState<PaymentSplit>({
    cash: 0,
    mpesa: 0,
    card: 0,
    credit: 0,
  });
  const [resumedSaleId, setResumedSaleId] = useState<string | undefined>(undefined);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [heldModalOpen, setHeldModalOpen] = useState(false);
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [receiptSale, setReceiptSale] = useState<Sale | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [checkoutError, setCheckoutError] = useState<{
    state: SaveErrorState;
    status: 'completed' | 'held';
  } | null>(null);
  const [voidError, setVoidError] = useState<SaveErrorState | null>(null);
  const [quickCustError, setQuickCustError] = useState<SaveErrorState | null>(null);

  // Weighed item modal
  const [weightProduct, setWeightProduct] = useState<Product | null>(null);
  const [weightQtyInput, setWeightQtyInput] = useState('1');

  // Inline void modal
  const [voidModalSale, setVoidModalSale] = useState<Sale | null>(null);
  const [voidReason, setVoidReason] = useState('');
  const [voiding, setVoiding] = useState(false);

  // Stage 2: Customer search, quick-add, loyalty & credit limit override
  const [custSearch, setCustSearch] = useState('');
  const [redeemPoints, setRedeemPoints] = useState<number>(0);
  const [quickCustOpen, setQuickCustOpen] = useState(false);
  const [quickCustName, setQuickCustName] = useState('');
  const [quickCustPhone, setQuickCustPhone] = useState('');
  const [quickCustAddress, setQuickCustAddress] = useState('');
  const [quickCustSaving, setQuickCustSaving] = useState(false);

  const [overrideModalOpen, setOverrideModalOpen] = useState(false);
  const [creditOverrideReason, setCreditOverrideReason] = useState('');
  const [creditOverrideInfo, setCreditOverrideInfo] = useState<{
    curBal: number;
    creditPortion: number;
    limitAmt: number;
  } | null>(null);

  const allowNegativeStock = Boolean(business?.settings.allowNegativeStock);
  const isManagerOrOwner = member?.role === 'owner' || member?.role === 'manager';
  const loyaltyEnabled = Boolean(business?.settings.loyaltyEnabled);
  const kesPerPoint = Math.max(1, Number(business?.settings.loyaltyKesPerPoint || 100));
  const pointValueKes = Math.max(0.1, Number(business?.settings.loyaltyPointValueKes || 1));

  const currentBranchIndex = useMemo(() => {
    const idx = branches.findIndex((b) => b.id === activeBranchId);
    return idx >= 0 ? idx : 0;
  }, [branches, activeBranchId]);

  const currentBranch = branches[currentBranchIndex];

  const branchProducts = useMemo(
    () => products.filter((p) => p.branchId === activeBranchId && p.active),
    [products, activeBranchId]
  );

  const activeServices = useMemo(
    () => services.filter((s) => s.active),
    [services]
  );

  const productsMap = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of branchProducts) map.set(p.id, p);
    return map;
  }, [branchProducts]);

  // Cashier Daily Total for logged-in staff
  const myTodayStats = useMemo(() => {
    const now = new Date();
    const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    let total = 0;
    let count = 0;
    for (const s of sales) {
      if (
        s.branchId !== activeBranchId ||
        s.status !== 'completed' ||
        s.cashierUid !== user?.uid
      ) {
        continue;
      }
      const ts = new Date(s.clientTimestamp).getTime();
      if (Number.isFinite(ts) && ts >= todayStart) {
        total += Number(s.totalAmount || 0);
        count += 1;
      }
    }
    return { total, count };
  }, [sales, activeBranchId, user?.uid]);

  const myOpenShift = useMemo(
    () =>
      cashierShifts.find(
        (sh) =>
          sh.branchId === activeBranchId &&
          sh.cashierUid === user?.uid &&
          sh.status === 'open'
      ) || null,
    [cashierShifts, activeBranchId, user?.uid]
  );

  const categories = useMemo(() => {
    const set = new Set<string>(['All']);
    if (catalogMode === 'services') {
      for (const s of activeServices) {
        if (s.category) set.add(s.category);
      }
    } else {
      for (const p of branchProducts) {
        if (p.category) set.add(p.category);
      }
    }
    return Array.from(set);
  }, [catalogMode, activeServices, branchProducts]);

  const filteredProducts = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return branchProducts.filter((p) => {
      const catOk = selectedCategory === 'All' || p.category === selectedCategory;
      if (!catOk) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q)
      );
    });
  }, [branchProducts, selectedCategory, searchTerm]);

  const filteredServices = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return activeServices.filter((s) => {
      const catOk = selectedCategory === 'All' || s.category === selectedCategory;
      if (!catOk) return false;
      if (!q) return true;
      return s.name.toLowerCase().includes(q) || s.category.toLowerCase().includes(q);
    });
  }, [activeServices, selectedCategory, searchTerm]);

  const commitProductToCart = useCallback(
    (product: Product, qtyToAdd: number) => {
      if (qtyToAdd <= 0 || !Number.isFinite(qtyToAdd)) return;
      const currentInCart = cart.find((c) => c.productId === product.id)?.qty || 0;
      const nextTotalQty = Number((currentInCart + qtyToAdd).toFixed(3));
      if (!allowNegativeStock && nextTotalQty > Number(product.stockQty)) {
        showToast(
          `Only ${product.stockQty} ${product.unit} of ${product.name} left in stock.`,
          'error'
        );
        return;
      }

      setCart((prev) => {
        const idx = prev.findIndex((c) => c.productId === product.id);
        if (idx >= 0) {
          const next = [...prev];
          const item = next[idx];
          const qty = Number((item.qty + qtyToAdd).toFixed(3));
          next[idx] = {
            ...item,
            qty,
            total: Math.max(0, Number((qty * item.unitPrice - item.discount).toFixed(2))),
          };
          return next;
        }
        return [
          ...prev,
          {
            productId: product.id,
            name: product.name,
            qty: Number(qtyToAdd.toFixed(3)),
            unitPrice: product.sellingPrice,
            buyingPrice: product.buyingPrice,
            discount: 0,
            total: Math.max(0, Number((qtyToAdd * product.sellingPrice).toFixed(2))),
            unit: product.unit || 'pcs',
            isCyber: false,
          },
        ];
      });
    },
    [cart, allowNegativeStock, showToast]
  );

  const handleProductTileClick = useCallback(
    (product: Product) => {
      if (isReadOnlyInspect) return;
      if (!allowNegativeStock && product.stockQty <= 0) {
        showToast(
          `${product.name} is out of stock. Restock in Inventory or allow negative stock in Settings.`,
          'error'
        );
        return;
      }
      if (product.unit === 'kg') {
        setWeightProduct(product);
        setWeightQtyInput('1');
        return;
      }
      commitProductToCart(product, 1);
    },
    [isReadOnlyInspect, allowNegativeStock, commitProductToCart, showToast]
  );

  const addServiceToCart = useCallback((srv: CyberService) => {
    if (isReadOnlyInspect) return;
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.productId === srv.id);
      if (idx >= 0) {
        const next = [...prev];
        const item = next[idx];
        const qty = item.qty + 1;
        next[idx] = {
          ...item,
          qty,
          total: Math.max(0, qty * item.unitPrice - item.discount),
        };
        return next;
      }
      return [
        ...prev,
        {
          productId: srv.id,
          name: srv.name,
          qty: 1,
          unitPrice: srv.price,
          buyingPrice: 0,
          discount: 0,
          total: srv.price,
          unit: srv.unit || 'service',
          isCyber: true,
        },
      ];
    });
  }, [isReadOnlyInspect]);

  const handleBarcodeDetected = useCallback(
    (code: string) => {
      const clean = code.trim().toLowerCase();
      const found = branchProducts.find(
        (p) => p.barcode.toLowerCase() === clean || p.sku.toLowerCase() === clean
      );
      if (found) {
        handleProductTileClick(found);
        showToast(`Scanned ${found.name}`, 'success');
      } else {
        showToast(`No product found for barcode "${code}"`, 'error');
      }
    },
    [branchProducts, handleProductTileClick, showToast]
  );

  useUsbBarcodeScanner(
    !scannerOpen && !weightProduct && !voidModalSale && !quickCustOpen && !overrideModalOpen,
    handleBarcodeDetected
  );

  const setExactCartQty = (productId: string, nextQtyRaw: number) => {
    if (!Number.isFinite(nextQtyRaw)) return;
    if (nextQtyRaw <= 0) {
      setCart((prev) => prev.filter((item) => item.productId !== productId));
      return;
    }
    const prod = productsMap.get(productId);
    const nextQty = Number(nextQtyRaw.toFixed(3));
    if (prod && !allowNegativeStock && nextQty > Number(prod.stockQty)) {
      showToast(`Only ${prod.stockQty} ${prod.unit} left in stock.`, 'error');
      return;
    }
    setCart((prev) =>
      prev.map((item) =>
        item.productId === productId
          ? {
              ...item,
              qty: nextQty,
              total: Math.max(0, Number((nextQty * item.unitPrice - item.discount).toFixed(2))),
            }
          : item
      )
    );
  };

  const updateCartQty = (productId: string, delta: number) => {
    const item = cart.find((c) => c.productId === productId);
    if (!item) return;
    setExactCartQty(productId, Number((item.qty + delta).toFixed(3)));
  };

  const updateItemPrice = (productId: string, newPrice: number) => {
    if (!isManagerOrOwner && !permissions.editPrices) return;
    const cleanPrice = Math.max(0, Number(newPrice) || 0);
    setCart((prev) =>
      prev.map((item) =>
        item.productId === productId
          ? {
              ...item,
              unitPrice: cleanPrice,
              total: Math.max(0, Number((item.qty * cleanPrice - item.discount).toFixed(2))),
            }
          : item
      )
    );
  };

  const updateItemDiscount = (productId: string, discountVal: number) => {
    if (!isManagerOrOwner && !permissions.giveDiscounts) return;
    const cleanDisc = Math.max(0, Number(discountVal) || 0);
    setCart((prev) =>
      prev.map((item) =>
        item.productId === productId
          ? {
              ...item,
              discount: cleanDisc,
              total: Math.max(0, Number((item.qty * item.unitPrice - cleanDisc).toFixed(2))),
            }
          : item
      )
    );
  };

  const branchCustomers = useMemo(
    () =>
      customers.filter(
        (c) => c.active !== false && (c.branchId === activeBranchId || !c.branchId)
      ),
    [customers, activeBranchId]
  );

  const filteredCustomerOptions = useMemo(() => {
    const q = custSearch.trim().toLowerCase();
    if (!q) return branchCustomers;
    return branchCustomers.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.phone.toLowerCase().includes(q) ||
        (c.address || '').toLowerCase().includes(q)
    );
  }, [branchCustomers, custSearch]);

  const selectedCustomer = branchCustomers.find((c) => c.id === selectedCustomerId) || null;

  const subtotal = useMemo(() => cart.reduce((sum, i) => sum + i.qty * i.unitPrice, 0), [cart]);
  const lineDiscount = useMemo(() => cart.reduce((sum, i) => sum + i.discount, 0), [cart]);
  const totalDiscount =
    lineDiscount + (isManagerOrOwner || permissions.giveDiscounts ? Math.max(0, cartDiscount) : 0);
  const afterDiscount = Math.max(0, subtotal - totalDiscount);

  const maxRedeemablePoints =
    loyaltyEnabled && selectedCustomer
      ? Math.min(
          Math.floor(Number(selectedCustomer.loyaltyPoints || 0)),
          Math.floor(afterDiscount / pointValueKes)
        )
      : 0;
  const appliedRedeemPoints = Math.min(Math.max(0, Math.floor(redeemPoints)), maxRedeemablePoints);
  const loyaltyDiscount = Number((appliedRedeemPoints * pointValueKes).toFixed(2));
  const taxableBase = Math.max(0, afterDiscount - loyaltyDiscount);

  const vatAmount = business?.settings.vatEnabled
    ? Math.round((taxableBase * (business.settings.vatRate || 16)) / 100)
    : 0;
  const totalAmount = Math.round(taxableBase + vatAmount);
  const totalCost = cart.reduce((sum, i) => sum + i.qty * i.buyingPrice, 0);
  const profitTotal = taxableBase - totalCost;
  const loyaltyPointsEarned =
    loyaltyEnabled && selectedCustomer ? Math.floor(taxableBase / kesPerPoint) : 0;

  const heldSales = useMemo(
    () => sales.filter((s) => s.branchId === activeBranchId && s.status === 'held'),
    [sales, activeBranchId]
  );

  const recentSales = useMemo(
    () => sales.filter((s) => s.branchId === activeBranchId && s.status !== 'held').slice(0, 30),
    [sales, activeBranchId]
  );

  useEffect(() => {
    setCheckoutError(null);
  }, [cart, paymentMethod, selectedCustomerId, cartDiscount, amountTendered, mpesaRef, splitAmounts]);

  // Hydrate persisted draft cart on mount/unlock (C4)
  useEffect(() => {
    if (!business?.id || isReadOnlyInspect) return;
    if (hydratedCartBizRef.current === business.id) return;
    hydratedCartBizRef.current = business.id;
    try {
      const raw = localStorage.getItem(`sales360_pos_cart_${business.id}`);
      if (!raw) return;
      const parsed = JSON.parse(raw) as {
        cart?: SaleLineItem[];
        cartDiscount?: number;
        promotionName?: string;
        selectedCustomerId?: string;
        walkInCustomerName?: string;
        redeemPoints?: number;
        paymentMethod?: PaymentMethod;
        resumedSaleId?: string;
      };
      if (Array.isArray(parsed.cart) && parsed.cart.length > 0) {
        setCart(parsed.cart);
        if (typeof parsed.cartDiscount === 'number') setCartDiscount(parsed.cartDiscount);
        if (typeof parsed.promotionName === 'string') setPromotionName(parsed.promotionName);
        if (typeof parsed.selectedCustomerId === 'string') setSelectedCustomerId(parsed.selectedCustomerId);
        if (typeof parsed.walkInCustomerName === 'string') setWalkInCustomerName(parsed.walkInCustomerName);
        if (typeof parsed.redeemPoints === 'number') setRedeemPoints(parsed.redeemPoints);
        if (parsed.paymentMethod) setPaymentMethod(parsed.paymentMethod);
        if (typeof parsed.resumedSaleId === 'string') setResumedSaleId(parsed.resumedSaleId);
      }
    } catch {
      // Ignore corrupt local draft
    }
  }, [business?.id, isReadOnlyInspect]);

  // Keep draft cart saved in localStorage so subscription lock never loses an in-progress sale (C4)
  useEffect(() => {
    if (!business?.id || isReadOnlyInspect) return;
    if (hydratedCartBizRef.current !== business.id) return;
    const key = `sales360_pos_cart_${business.id}`;
    try {
      if (cart.length === 0) {
        localStorage.removeItem(key);
      } else {
        localStorage.setItem(
          key,
          JSON.stringify({
            cart,
            cartDiscount,
            promotionName,
            selectedCustomerId,
            walkInCustomerName,
            redeemPoints,
            paymentMethod,
            resumedSaleId,
          })
        );
      }
    } catch {
      // Ignore storage quota errors
    }
  }, [
    business?.id,
    isReadOnlyInspect,
    cart,
    cartDiscount,
    promotionName,
    selectedCustomerId,
    walkInCustomerName,
    redeemPoints,
    paymentMethod,
    resumedSaleId,
  ]);

  const resetCart = () => {
    setCart([]);
    setCartDiscount(0);
    setPromotionName('');
    setSelectedCustomerId('');
    setWalkInCustomerName('');
    setCustSearch('');
    setRedeemPoints(0);
    setPaymentMethod('cash');
    setMpesaRef('');
    setAmountTendered('');
    setSplitAmounts({ cash: 0, mpesa: 0, card: 0, credit: 0 });
    setResumedSaleId(undefined);
    setOverrideModalOpen(false);
    setCreditOverrideReason('');
    setCreditOverrideInfo(null);
    setCheckoutError(null);
    if (business?.id) {
      try {
        localStorage.removeItem(`sales360_pos_cart_${business.id}`);
      } catch {
        // Ignore
      }
    }
  };

  const handleCheckout = async (status: 'completed' | 'held', overrideReasonArg?: string) => {
    if (isReadOnlyInspect || !business || !user || !activeBranchId || submitting) return;
    setCheckoutError(null);
    if (!isManagerOrOwner && !permissions.makeSales) {
      showToast('You do not have permission to process sales.', 'error');
      return;
    }
    if (cart.length === 0) {
      showToast('Add at least one item to the cart.', 'error');
      return;
    }

    if (status === 'completed' && !allowNegativeStock) {
      for (const item of cart) {
        if (item.isCyber) continue;
        const prod = productsMap.get(item.productId);
        if (prod && Number(prod.stockQty) < Number(item.qty)) {
          showToast(`Not enough stock for ${prod.name} (${prod.stockQty} ${prod.unit} left).`, 'error');
          return;
        }
      }
    }

    const creditCustomerLabel = selectedCustomer?.name || walkInCustomerName.trim();
    const creditPortion =
      paymentMethod === 'credit'
        ? totalAmount
        : paymentMethod === 'split'
        ? Number(splitAmounts.credit || 0)
        : 0;

    if (status === 'completed' && creditPortion > 0) {
      if (!selectedCustomer) {
        showToast(
          'Please select or quick-add a registered customer for Credit / Debt sales.',
          'error'
        );
        return;
      }
      const limitAmt = Number(selectedCustomer.creditLimit || 0);
      const curBal = Number(selectedCustomer.creditBalance || 0);
      if (limitAmt > 0 && curBal + creditPortion > limitAmt && !overrideReasonArg?.trim()) {
        if (isManagerOrOwner) {
          setCreditOverrideInfo({ curBal, creditPortion, limitAmt });
          setCreditOverrideReason('');
          setOverrideModalOpen(true);
        } else {
          showToast(
            `Credit limit exceeded (${formatKES(curBal + creditPortion)} > ${formatKES(limitAmt)}). Owner or Manager override required.`,
            'error'
          );
        }
        return;
      }
    }

    let paid = totalAmount;
    let change = 0;
    let splitPayload: PaymentSplit = { cash: 0, mpesa: 0, card: 0, credit: 0 };

    if (status === 'completed') {
      if (paymentMethod === 'cash') {
        const tendered = amountTendered ? Number(amountTendered) : totalAmount;
        if (tendered < totalAmount) {
          showToast('Cash tendered is less than total amount.', 'error');
          return;
        }
        paid = tendered;
        change = tendered - totalAmount;
        splitPayload.cash = totalAmount;
      } else if (paymentMethod === 'mpesa') {
        splitPayload.mpesa = totalAmount;
      } else if (paymentMethod === 'card') {
        splitPayload.card = totalAmount;
      } else if (paymentMethod === 'credit') {
        paid = 0;
        splitPayload.credit = totalAmount;
      } else if (paymentMethod === 'split') {
        const sumSplit =
          Number(splitAmounts.cash || 0) +
          Number(splitAmounts.mpesa || 0) +
          Number(splitAmounts.card || 0) +
          Number(splitAmounts.credit || 0);
        if (Math.abs(sumSplit - totalAmount) > 0.5) {
          showToast(
            `Split payments (${formatKES(sumSplit)}) must equal ${formatKES(totalAmount)}.`,
            'error'
          );
          return;
        }
        paid = sumSplit - Number(splitAmounts.credit || 0);
        splitPayload = splitAmounts;
      }
    }

    const saleId = resumedSaleId || generateId('sale');
    const tempHoldCode = `HOLD-${Date.now().toString().slice(-5)}`;
    const nowIso = new Date().toISOString();

    const salePayload: Omit<Sale, 'createdAt' | 'updatedAt'> = {
      id: saleId,
      businessId: business.id,
      branchId: activeBranchId,
      receiptNumber: status === 'held' ? tempHoldCode : `BR${currentBranchIndex + 1}-PENDING`,
      items: cart,
      subtotal,
      discountTotal: totalDiscount + loyaltyDiscount,
      vatAmount,
      totalAmount,
      profitTotal,
      paymentMethod,
      paymentSplit: splitPayload,
      mpesaRef: mpesaRef.trim().toUpperCase(),
      amountPaid: paid,
      changeGiven: change,
      customerId: selectedCustomer?.id || '',
      customerName: creditCustomerLabel || 'Walk-in Customer',
      cashierUid: user.uid,
      cashierName: member?.name || user.displayName || user.email || 'Cashier',
      status,
      voidReason: '',
      voidedBy: '',
      clientTimestamp: nowIso,
      loyaltyPointsEarned: status === 'completed' ? loyaltyPointsEarned : 0,
      loyaltyPointsRedeemed: status === 'completed' ? appliedRedeemPoints : 0,
      loyaltyDiscount: status === 'completed' ? loyaltyDiscount : 0,
      creditOverrideReason: overrideReasonArg?.trim() || '',
      promotionName: totalDiscount > 0 ? promotionName.trim().slice(0, 80) : '',
    };

    setSubmitting(true);
    try {
      const { receiptNumber, summaryPending } = await createSaleTransaction({
        businessId: business.id,
        sale: salePayload,
        productsMap,
        branch: currentBranch,
        branchIndex: currentBranchIndex,
        allowNegativeStock,
        customer: selectedCustomer,
        creditDueDays: business.settings.creditDueDays || 30,
        resumeHeldSaleId: resumedSaleId,
        timezone: business.settings.businessTimezone,
        cashierRole: member?.role || 'unknown',
      });

      if (status === 'held') {
        showToast('Sale placed on hold', 'info');
      } else {
        showToast(`Sale ${receiptNumber} completed (${formatKES(totalAmount)})`, 'success');
        setReceiptSale({
          ...salePayload,
          receiptNumber,
          summaryPending,
          createdAt: null,
          updatedAt: null,
        });
      }
      resetCart();
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: isManagerOrOwner || permissions.makeSales,
        actionLabel: 'complete sales',
        requiredPermission: 'makeSales',
        route: 'pos-checkout',
        path: `businesses/${business.id}/sales/${saleId}`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Checkout failed. Please check your items.',
      });
      if (errState.kind === 'validation') {
        showToast(errState.message, 'error');
      } else {
        setCheckoutError({ state: errState, status });
        showToast(errState.message, 'error');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickAddCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyInspect || !business || !activeBranchId || quickCustSaving) return;

    const parsed = customerSchema.safeParse({
      name: quickCustName.trim(),
      phone: quickCustPhone.trim(),
      email: '',
      address: quickCustAddress.trim(),
      creditLimit: Number(business.settings.defaultCreditLimit || 0),
      notes: '',
    });
    if (!parsed.success) {
      showToast(parsed.error.issues[0]?.message || 'Enter valid customer details.', 'error');
      return;
    }

    setQuickCustSaving(true);
    setQuickCustError(null);
    try {
      const newId = await saveCustomer(
        business.id,
        {
          branchId: activeBranchId,
          name: parsed.data.name,
          phone: parsed.data.phone,
          email: '',
          address: parsed.data.address,
          creditLimit: parsed.data.creditLimit,
          notes: '',
          loyaltyPoints: 0,
          active: true,
        },
        { isUpdate: false, existingCustomers: customers }
      );
      setSelectedCustomerId(newId);
      setQuickCustOpen(false);
      setQuickCustName('');
      setQuickCustPhone('');
      setQuickCustAddress('');
      showToast('Customer added and selected', 'success');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: isManagerOrOwner || permissions.manageCustomers || permissions.makeSales,
        actionLabel: 'add customers',
        requiredPermission: 'manageCustomers',
        route: 'pos-quick-add-customer',
        path: `businesses/${business.id}/customers`,
        uid: user?.uid,
        member,
        business,
        fallbackMessage: 'Could not add customer.',
      });
      setQuickCustError(errState);
      showToast(errState.message, 'error');
    } finally {
      setQuickCustSaving(false);
    }
  };

  const handleResumeHeld = (held: Sale) => {
    if (isReadOnlyInspect) return;
    setCart(held.items);
    setCartDiscount(held.discountTotal);
    setPromotionName(held.promotionName || '');
    setSelectedCustomerId(held.customerId);
    setWalkInCustomerName(held.customerName === 'Walk-in Customer' ? '' : held.customerName);
    setRedeemPoints(0);
    setResumedSaleId(held.id);
    setHeldModalOpen(false);
    showToast(`Resumed held sale ${held.receiptNumber}`, 'info');
  };

  const handleConfirmVoid = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyInspect || !business || !user || !voidModalSale || voiding) return;
    if (!voidReason.trim()) {
      showToast('Enter a reason to void this receipt.', 'error');
      return;
    }
    setVoiding(true);
    setVoidError(null);
    try {
      await voidSaleTransaction({
        businessId: business.id,
        sale: voidModalSale,
        reason: voidReason.trim(),
        actorUid: user.uid,
        actorName: member?.name || user.email || 'Staff',
        productsMap,
        customer: customers.find((c) => c.id === voidModalSale.customerId) || null,
        timezone: business.settings.businessTimezone,
      });
      showToast(`Sale ${voidModalSale.receiptNumber} voided & stock restored.`, 'success');
      setVoidModalSale(null);
      setVoidReason('');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: isManagerOrOwner || permissions.voidSales,
        actionLabel: 'void sales',
        requiredPermission: 'voidSales',
        route: 'pos-void-sale',
        path: `businesses/${business.id}/sales/${voidModalSale.id}`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Could not void sale.',
      });
      setVoidError(errState);
      showToast(errState.message, 'error');
    } finally {
      setVoiding(false);
    }
  };

  const quickCashAmounts = useMemo(() => {
    if (totalAmount <= 0) return [];
    const candidates = [
      totalAmount,
      Math.ceil(totalAmount / 100) * 100,
      Math.ceil(totalAmount / 500) * 500,
      Math.ceil(totalAmount / 1000) * 1000,
    ];
    return Array.from(new Set(candidates)).slice(0, 4);
  }, [totalAmount]);

  useEffect(() => {
    setSaleInProgress(cart.length > 0);
    return () => setSaleInProgress(false);
  }, [cart.length, setSaleInProgress]);

  return (
    <div className="space-y-4 pos-touch-surface">
      {/* Cashier Daily Total + Shift Status Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 px-4 py-3">
        <div className="flex flex-wrap items-center gap-4 text-xs">
          <div>
            <span className="text-slate-500">My Sales Today: </span>
            <strong className="font-mono text-sm text-blue-900 dark:text-blue-400 tabular-nums">
              {formatKES(myTodayStats.total)}
            </strong>
            <span className="text-slate-500 ml-1.5 font-mono tabular-nums">
              ({myTodayStats.count} receipt{myTodayStats.count === 1 ? '' : 's'})
            </span>
          </div>

          {business?.type === 'supermarket' && (
            <button
              type="button"
              onClick={() => onNavigate?.('shifts')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[11px] font-semibold border ${
                myOpenShift
                  ? 'bg-green-50 dark:bg-green-950/30 border-green-200 dark:border-green-900 text-green-700 dark:text-green-300'
                  : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-300'
              }`}
            >
              <Calculator className="w-3.5 h-3.5" />
              {myOpenShift
                ? `Drawer Open · Float ${formatKES(myOpenShift.openingFloat)}`
                : 'No Open Shift · Tap to Start'}
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {wakeSupported && (
            <button
              type="button"
              onClick={() => void toggleWake()}
              title="Keep screen awake at POS counter"
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold min-h-[40px] transition-colors ${
                wakeActive
                  ? 'border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-800 text-amber-800 dark:text-amber-300'
                  : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200'
              }`}
            >
              <Sun className="w-4 h-4" />
              {wakeActive ? 'Screen Awake' : 'Keep Awake'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setHeldModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[40px]"
          >
            <PauseCircle className="w-4 h-4 text-amber-600" />
            Held ({heldSales.length})
          </button>
          <button
            type="button"
            onClick={() => setHistoryModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[40px]"
          >
            <History className="w-4 h-4" />
            Recent Sales
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Catalog & Search */}
        <div className="lg:col-span-7 space-y-4">
          {isCyberMode && (
            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl w-fit">
              <button
                type="button"
                onClick={() => {
                  setCatalogMode('services');
                  setSelectedCategory('All');
                }}
                className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg min-h-[40px] ${
                  catalogMode === 'services'
                    ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Printer className="w-4 h-4 text-green-600" />
                Quick Bill Services ({activeServices.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setCatalogMode('products');
                  setSelectedCategory('All');
                }}
                className={`inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg min-h-[40px] ${
                  catalogMode === 'products'
                    ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                <Package className="w-4 h-4" />
                Products ({branchProducts.length})
              </button>
            </div>
          )}

          {/* Search + Scanner Bar */}
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                data-barcode-input="true"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && searchTerm.trim()) {
                    const exact = branchProducts.find(
                      (p) =>
                        p.barcode.toLowerCase() === searchTerm.trim().toLowerCase() ||
                        p.sku.toLowerCase() === searchTerm.trim().toLowerCase()
                    );
                    if (exact) {
                      handleProductTileClick(exact);
                      setSearchTerm('');
                    }
                  }
                }}
                placeholder={
                  catalogMode === 'services'
                    ? 'Search printing, eCitizen, KRA, lamination...'
                    : 'Search item, SKU, or scan barcode...'
                }
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-10 pr-4 py-2.5 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-900 min-h-[44px]"
              />
            </div>
            {catalogMode === 'products' && (
              <button
                type="button"
                onClick={() => setScannerOpen(true)}
                className="inline-flex items-center gap-2 rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-4 py-2.5 text-xs font-semibold min-h-[44px] whitespace-nowrap"
              >
                <Camera className="w-4 h-4" />
                Scan Barcode
              </button>
            )}
          </div>

          {/* Category Filter Tabs */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors min-h-[40px] ${
                  selectedCategory === cat
                    ? 'bg-blue-900 text-white'
                    : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          {/* Cyber Quick Bill Grid */}
          {catalogMode === 'services' ? (
            filteredServices.length === 0 ? (
              <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-10 text-center space-y-3">
                <Printer className="w-8 h-8 text-blue-900 dark:text-blue-400 mx-auto" />
                <div className="text-sm font-bold text-slate-900 dark:text-white">
                  {activeServices.length === 0
                    ? 'No Quick Bill services configured yet'
                    : 'No services match your search'}
                </div>
                <p className="text-xs text-slate-500 max-w-sm mx-auto">
                  Add printing, photocopying, scanning, and eCitizen/KRA service prices so cashiers can bill in one tap.
                </p>
                {onNavigate && (
                  <button
                    type="button"
                    onClick={() => onNavigate('services')}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 text-white px-4 py-2.5 text-xs font-semibold min-h-[42px]"
                  >
                    Open Services & Price List
                  </button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                {filteredServices.map((srv) => (
                  <button
                    key={srv.id}
                    type="button"
                    onClick={() => addServiceToCart(srv)}
                    className="text-left rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-blue-900 dark:hover:border-blue-500 p-3.5 transition-colors flex flex-col justify-between min-h-[108px] active:scale-[0.98]"
                  >
                    <div>
                      <div className="text-sm font-bold text-slate-900 dark:text-white line-clamp-2 leading-snug">
                        {srv.name}
                      </div>
                      <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
                        {srv.category} · per {srv.unit}
                      </div>
                    </div>
                    <div className="mt-3 flex items-center justify-between">
                      <span className="text-sm font-mono font-bold text-blue-900 dark:text-blue-400 tabular-nums">
                        {formatKES(srv.price)}
                      </span>
                      <span className="text-[11px] font-semibold text-green-600">+ Add</span>
                    </div>
                  </button>
                ))}
              </div>
            )
          ) : filteredProducts.length === 0 ? (
            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-10 text-center space-y-3">
              <Package className="w-8 h-8 text-blue-900 dark:text-blue-400 mx-auto" />
              <div className="text-sm font-bold text-slate-900 dark:text-white">
                {branchProducts.length === 0
                  ? 'No products in this branch yet'
                  : 'No products match your search'}
              </div>
              <p className="text-xs text-slate-500 max-w-sm mx-auto">
                Add products in Inventory to start scanning barcodes and ringing up sales.
              </p>
              {onNavigate && permissions.manageStock && branchProducts.length === 0 && (
                <button
                  type="button"
                  onClick={() => onNavigate('inventory')}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 text-white px-4 py-2.5 text-xs font-semibold min-h-[42px]"
                >
                  Add Products in Inventory
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {filteredProducts.map((p) => {
                const blocked = !allowNegativeStock && p.stockQty <= 0;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handleProductTileClick(p)}
                    className={`text-left rounded-2xl bg-white dark:bg-slate-900 border p-3.5 transition-colors flex flex-col justify-between min-h-[116px] active:scale-[0.98] ${
                      blocked
                        ? 'border-slate-200 dark:border-slate-800 opacity-65'
                        : 'border-slate-200 dark:border-slate-800 hover:border-blue-900 dark:hover:border-blue-500'
                    }`}
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-sm font-bold text-slate-900 dark:text-white line-clamp-2 leading-snug">
                          {p.name}
                        </span>
                        {p.unit === 'kg' && (
                          <Scale className="w-3.5 h-3.5 text-blue-900 dark:text-blue-400 shrink-0 mt-0.5" />
                        )}
                      </div>
                      <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                        {p.category} · {p.stockQty} {p.unit}
                      </div>
                    </div>
                    <div className="mt-3 flex items-center justify-between">
                      <span className="text-sm font-mono font-bold text-blue-900 dark:text-blue-400 tabular-nums">
                        {formatKES(p.sellingPrice)}
                        {p.unit === 'kg' ? '/kg' : ''}
                      </span>
                      <span
                        className={`text-[11px] font-semibold ${
                          p.stockQty <= 0
                            ? 'text-red-600'
                            : p.stockQty <= p.reorderLevel
                            ? 'text-amber-600'
                            : 'text-green-600'
                        }`}
                      >
                        {p.stockQty <= 0 ? 'Out' : 'In stock'}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Cart & Payment */}
        <div className="lg:col-span-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4 lg:sticky lg:top-20">
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 pb-3">
            <div className="flex items-center gap-2">
              <ShoppingBag className="w-5 h-5 text-blue-900 dark:text-blue-400" />
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Current Sale ({cart.length} line{cart.length === 1 ? '' : 's'})
              </h2>
            </div>
            {cart.length > 0 && (
              <button
                type="button"
                onClick={resetCart}
                className="text-xs font-semibold text-red-600 hover:underline inline-flex items-center gap-1"
              >
                <Trash2 className="w-3.5 h-3.5" /> Clear
              </button>
            )}
          </div>

          {/* Customer Selector + Quick Add + Loyalty */}
          <div className="space-y-2 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 p-2.5">
            <div className="flex items-center gap-1.5">
              <User className="w-4 h-4 text-slate-400 shrink-0" />
              {branchCustomers.length > 4 && (
                <input
                  type="text"
                  value={custSearch}
                  onChange={(e) => setCustSearch(e.target.value)}
                  placeholder="Filter..."
                  className="w-24 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-[11px] min-h-[36px]"
                />
              )}
              <select
                value={selectedCustomerId}
                onChange={(e) => {
                  setSelectedCustomerId(e.target.value);
                  setRedeemPoints(0);
                }}
                className="flex-1 min-w-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs text-slate-800 dark:text-slate-200 min-h-[36px]"
              >
                <option value="">Walk-in Customer</option>
                {filteredCustomerOptions.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.phone})
                    {c.creditBalance > 0 ? ` · Bal ${formatKES(c.creditBalance)}` : ''}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={isReadOnlyInspect}
                onClick={() => setQuickCustOpen(true)}
                title="Quick-add customer"
                className="inline-flex items-center gap-1 rounded-lg bg-blue-900 hover:bg-blue-800 text-white px-2.5 py-1.5 text-[11px] font-semibold shrink-0 min-h-[36px] disabled:opacity-50"
              >
                <UserPlus className="w-3.5 h-3.5" />
                Quick Add
              </button>
            </div>

            {selectedCustomer ? (
              <div className="text-[11px] flex flex-wrap items-center justify-between gap-2 px-1 text-slate-600 dark:text-slate-400">
                <span>
                  Debt:{' '}
                  <strong
                    className={`font-mono ${
                      selectedCustomer.creditBalance > 0
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    {formatKES(selectedCustomer.creditBalance)}
                  </strong>
                  {(selectedCustomer.creditLimit || 0) > 0 && (
                    <span className="font-mono"> / {formatKES(selectedCustomer.creditLimit || 0)}</span>
                  )}
                </span>
                {loyaltyEnabled && (
                  <span className="inline-flex items-center gap-1 font-mono font-semibold text-blue-900 dark:text-blue-400">
                    <Award className="w-3.5 h-3.5" />
                    {selectedCustomer.loyaltyPoints || 0} pts
                  </span>
                )}
              </div>
            ) : (
              (paymentMethod === 'credit' || (paymentMethod === 'split' && splitAmounts.credit > 0)) && (
                <p className="text-[11px] text-amber-600 font-semibold px-1">
                  Credit / Debt sales require selecting or quick-adding a registered customer.
                </p>
              )
            )}

            {loyaltyEnabled && selectedCustomer && (selectedCustomer.loyaltyPoints || 0) > 0 && cart.length > 0 && (
              <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-200 dark:border-slate-800 text-[11px]">
                <span className="text-slate-600 dark:text-slate-400">
                  Redeem pts (1 pt = {formatKES(pointValueKes)}, max {maxRedeemablePoints})
                </span>
                <input
                  type="number"
                  min={0}
                  max={maxRedeemablePoints}
                  value={appliedRedeemPoints || ''}
                  onChange={(e) => setRedeemPoints(Math.max(0, Number(e.target.value) || 0))}
                  placeholder="0"
                  className="w-20 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1 text-right font-mono text-xs"
                />
              </div>
            )}
          </div>

          {/* Cart Items */}
          <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
            {cart.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-500">
                Tap items, services, or scan a barcode to build the receipt.
              </p>
            ) : (
              cart.map((item) => (
                <div key={item.productId} className="py-2.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {item.name}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 mt-1">
                        {permissions.editPrices ? (
                          <input
                            type="number"
                            min={0}
                            step="1"
                            value={item.unitPrice}
                            onChange={(e) => updateItemPrice(item.productId, Number(e.target.value))}
                            title="Unit price"
                            className="w-20 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1 text-xs font-mono"
                          />
                        ) : (
                          <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                            {formatKES(item.unitPrice)}/{item.unit || 'pcs'}
                          </span>
                        )}
                        {permissions.giveDiscounts && (
                          <input
                            type="number"
                            min={0}
                            value={item.discount || ''}
                            onChange={(e) => updateItemDiscount(item.productId, Number(e.target.value))}
                            placeholder="Disc"
                            title="Item discount (KES)"
                            className="w-16 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1 text-xs font-mono"
                          />
                        )}
                        <span className="text-[11px] font-mono font-bold text-slate-800 dark:text-slate-200 tabular-nums">
                          = {formatKES(item.total)}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => updateCartQty(item.productId, item.unit === 'kg' ? -0.25 : -1)}
                        className="w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800"
                        aria-label="Decrease quantity"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <input
                        type="number"
                        step={item.unit === 'kg' ? '0.01' : '1'}
                        min={0}
                        value={item.qty}
                        onChange={(e) => setExactCartQty(item.productId, Number(e.target.value))}
                        className="w-12 text-center text-xs font-mono font-bold bg-transparent border border-slate-200 dark:border-slate-700 rounded-lg py-1.5"
                      />
                      <button
                        type="button"
                        onClick={() => updateCartQty(item.productId, item.unit === 'kg' ? 0.25 : 1)}
                        className="w-9 h-9 rounded-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center hover:bg-slate-100 dark:hover:bg-slate-800"
                        aria-label="Increase quantity"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Discount & Totals */}
          <div className="border-t border-slate-100 dark:border-slate-800 pt-3 space-y-2 text-xs">
            <div className="flex justify-between text-slate-600 dark:text-slate-400">
              <span>Subtotal</span>
              <span className="font-mono tabular-nums">{formatKES(subtotal)}</span>
            </div>
            {permissions.giveDiscounts && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-600 dark:text-slate-400">Cart Discount (KES)</span>
                  <input
                    type="number"
                    min={0}
                    value={cartDiscount || ''}
                    onChange={(e) => setCartDiscount(Math.max(0, Number(e.target.value)))}
                    placeholder="0"
                    className="w-24 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1 text-right font-mono text-xs"
                  />
                </div>
                {totalDiscount > 0 && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-slate-500 text-[11px]">Promo / Tag (optional)</span>
                    <input
                      type="text"
                      maxLength={80}
                      list="sales360-promo-presets"
                      value={promotionName}
                      onChange={(e) => setPromotionName(e.target.value)}
                      placeholder="e.g. Weekend Promo"
                      className="w-36 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2 py-1 text-[11px]"
                    />
                    <datalist id="sales360-promo-presets">
                      <option value="Weekend Promo" />
                      <option value="Clearance" />
                      <option value="Bulk Discount" />
                      <option value="Staff Discount" />
                    </datalist>
                  </div>
                )}
              </div>
            )}
            {lineDiscount > 0 && (
              <div className="flex justify-between text-green-600">
                <span>Line Discounts</span>
                <span className="font-mono tabular-nums">-{formatKES(lineDiscount)}</span>
              </div>
            )}
            {loyaltyDiscount > 0 && (
              <div className="flex justify-between text-green-600">
                <span>Loyalty Redeemed ({appliedRedeemPoints} pts)</span>
                <span className="font-mono tabular-nums">-{formatKES(loyaltyDiscount)}</span>
              </div>
            )}
            {loyaltyEnabled && selectedCustomer && loyaltyPointsEarned > 0 && (
              <div className="flex justify-between text-blue-900 dark:text-blue-400">
                <span>Points to Earn</span>
                <span className="font-mono font-semibold">+{loyaltyPointsEarned} pts</span>
              </div>
            )}
            {business?.settings.vatEnabled && (
              <div className="flex justify-between text-slate-600 dark:text-slate-400">
                <span>VAT ({business.settings.vatRate}%)</span>
                <span className="font-mono tabular-nums">{formatKES(vatAmount)}</span>
              </div>
            )}
            <div className="flex justify-between items-baseline text-base font-bold text-slate-900 dark:text-white pt-1">
              <span>Total</span>
              <span className="font-mono text-xl text-blue-900 dark:text-blue-400 tabular-nums">
                {formatKES(totalAmount)}
              </span>
            </div>
          </div>

          {/* Payment Method Selector */}
          <div className="space-y-2.5">
            <div className="grid grid-cols-5 gap-1.5">
              {(['cash', 'mpesa', 'card', 'credit', 'split'] as PaymentMethod[]).map((pm) => (
                <button
                  key={pm}
                  type="button"
                  onClick={() => setPaymentMethod(pm)}
                  className={`py-2.5 rounded-xl text-[11px] font-bold uppercase transition-colors min-h-[44px] ${
                    paymentMethod === pm
                      ? 'bg-blue-900 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {pm}
                </button>
              ))}
            </div>

            {paymentMethod === 'cash' && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <input
                    type="number"
                    min={0}
                    value={amountTendered}
                    onChange={(e) => setAmountTendered(e.target.value)}
                    placeholder={`Cash tendered (default ${totalAmount})`}
                    className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono min-h-[42px]"
                  />
                  {Number(amountTendered) > totalAmount && (
                    <div className="text-xs font-mono font-bold text-green-600 shrink-0 tabular-nums">
                      Change: {formatKES(Number(amountTendered) - totalAmount)}
                    </div>
                  )}
                </div>
                {quickCashAmounts.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {quickCashAmounts.map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => setAmountTendered(String(amt))}
                        className="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-[11px] font-mono font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        {formatKES(amt)}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {(paymentMethod === 'mpesa' || paymentMethod === 'split') && (
              <input
                type="text"
                value={mpesaRef}
                onChange={(e) => setMpesaRef(e.target.value.toUpperCase())}
                placeholder="M-Pesa Ref Code (optional, e.g. UC48KL92MP)"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono uppercase min-h-[42px]"
              />
            )}

            {paymentMethod === 'split' && (
              <div className="grid grid-cols-2 gap-2">
                {(['cash', 'mpesa', 'card', 'credit'] as const).map((k) => (
                  <div key={k}>
                    <label className="block text-[10px] uppercase font-semibold text-slate-500 mb-0.5">{k}</label>
                    <input
                      type="number"
                      min={0}
                      value={splitAmounts[k] || ''}
                      onChange={(e) =>
                        setSplitAmounts((prev) => ({ ...prev, [k]: Number(e.target.value) || 0 }))
                      }
                      className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono"
                    />
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Persistent Save Error & Retry Card (Never Lose a Sale) */}
          <SaveErrorBanner
            error={checkoutError?.state ?? null}
            retrying={submitting}
            onRetry={
              checkoutError ? () => void handleCheckout(checkoutError.status) : undefined
            }
            onDismiss={() => setCheckoutError(null)}
          />

          {/* Action Buttons */}
          <div className="grid grid-cols-3 gap-2 pt-1">
            <button
              type="button"
              disabled={submitting || cart.length === 0 || isReadOnlyInspect}
              onClick={() => void handleCheckout('held')}
              className="rounded-xl border border-slate-200 dark:border-slate-700 py-3 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[48px] disabled:opacity-50"
            >
              Hold Sale
            </button>
            <button
              type="button"
              disabled={submitting || cart.length === 0 || isReadOnlyInspect}
              onClick={() => void handleCheckout('completed')}
              className="col-span-2 rounded-xl bg-green-600 hover:bg-green-700 text-white py-3 text-sm font-bold flex items-center justify-center gap-2 min-h-[48px] disabled:opacity-50"
            >
              <CheckCircle2 className="w-4 h-4" />
              {isReadOnlyInspect ? 'Read-Only Support View' : submitting ? 'Processing...' : `Complete · ${formatKES(totalAmount)}`}
            </button>
          </div>
        </div>
      </div>

      {/* Weighed Item Entry Modal (kg items) */}
      {weightProduct && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Scale className="w-4 h-4 text-blue-900 dark:text-blue-400" />
                Enter Weight · {weightProduct.name}
              </h3>
              <button
                type="button"
                onClick={() => setWeightProduct(null)}
                className="p-1 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-slate-500 font-mono">
              Price: {formatKES(weightProduct.sellingPrice)} per kg · Available: {weightProduct.stockQty} kg
            </p>
            <div className="grid grid-cols-5 gap-1.5">
              {[0.25, 0.5, 1, 1.5, 2].map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => setWeightQtyInput(String(w))}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 py-2 text-xs font-mono font-semibold hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[40px]"
                >
                  {w}kg
                </button>
              ))}
            </div>
            <div>
              <label className="block text-xs font-semibold mb-1">Exact Weight (kg)</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                autoFocus
                value={weightQtyInput}
                onChange={(e) => setWeightQtyInput(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 text-sm font-mono"
              />
              <div className="mt-1.5 text-xs font-mono font-bold text-blue-900 dark:text-blue-400">
                Line Total: {formatKES((Number(weightQtyInput) || 0) * weightProduct.sellingPrice)}
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                const qty = Number(weightQtyInput);
                if (!Number.isFinite(qty) || qty <= 0) {
                  showToast('Enter a weight greater than zero.', 'error');
                  return;
                }
                commitProductToCart(weightProduct, qty);
                setWeightProduct(null);
              }}
              className="w-full rounded-xl bg-green-600 hover:bg-green-700 text-white py-2.5 text-xs font-semibold min-h-[44px]"
            >
              Add {weightQtyInput || 0} kg to Cart
            </button>
          </div>
        </div>
      )}

      {/* Camera Barcode Modal (lazy loaded) */}
      {scannerOpen && (
        <Suspense fallback={null}>
          <LazyBarcodeScannerModal
            open={scannerOpen}
            onClose={() => setScannerOpen(false)}
            onDetected={handleBarcodeDetected}
          />
        </Suspense>
      )}

      {/* Held Sales Modal */}
      {heldModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">Held Sales</h3>
              <button type="button" onClick={() => setHeldModalOpen(false)} className="text-xs text-slate-500">
                Close
              </button>
            </div>
            {heldSales.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">No held sales right now.</p>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-80 overflow-y-auto">
                {heldSales.map((hs) => (
                  <div key={hs.id} className="py-3 flex items-center justify-between gap-3">
                    <div>
                      <div className="text-xs font-mono font-bold text-slate-900 dark:text-white">
                        {hs.receiptNumber} · {formatKES(hs.totalAmount)}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {hs.items.length} item(s) · {hs.customerName}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleResumeHeld(hs)}
                      className="inline-flex items-center gap-1 rounded-lg bg-blue-900 text-white px-3 py-1.5 text-xs font-semibold"
                    >
                      <PlayCircle className="w-3.5 h-3.5" /> Resume
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Recent Sales & Void Modal */}
      {historyModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-2xl rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">Recent Branch Sales</h3>
              <button type="button" onClick={() => setHistoryModalOpen(false)} className="text-xs text-slate-500">
                Close
              </button>
            </div>
            <div className="divide-y divide-slate-100 dark:divide-slate-800 max-h-96 overflow-y-auto">
              {recentSales.length === 0 ? (
                <p className="text-xs text-slate-500 py-6 text-center">No completed sales yet.</p>
              ) : (
                recentSales.map((s) => (
                  <div key={s.id} className="py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="font-mono font-bold text-slate-900 dark:text-white">
                        {s.receiptNumber} · {formatKES(s.totalAmount)}
                        {s.status === 'voided' && (
                          <span className="ml-2 text-red-600 uppercase">[VOIDED]</span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {new Date(s.clientTimestamp).toLocaleString('en-KE')} · {s.paymentMethod.toUpperCase()} · {s.cashierName}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setReceiptSale(s);
                          setHistoryModalOpen(false);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 font-semibold"
                      >
                        <Receipt className="w-3.5 h-3.5" /> Receipt
                      </button>
                      {s.status === 'completed' && permissions.voidSales && !isReadOnlyInspect && (
                        <button
                          type="button"
                          onClick={() => {
                            setHistoryModalOpen(false);
                            setVoidModalSale(s);
                            setVoidReason('');
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-red-200 text-red-600 px-2.5 py-1.5 font-semibold hover:bg-red-50"
                        >
                          <RotateCcw className="w-3.5 h-3.5" /> Void
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Inline Void Sale Confirmation Modal */}
      {voidModalSale && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Void Receipt {voidModalSale.receiptNumber}
              </h3>
              <button type="button" onClick={() => setVoidModalSale(null)} className="text-xs text-slate-500">
                Close
              </button>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Voiding restores product stock and records an entry in the security audit log. Amount:{' '}
              <strong className="font-mono">{formatKES(voidModalSale.totalAmount)}</strong>.
            </p>
            <form onSubmit={handleConfirmVoid} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Reason for Void</label>
                <input
                  type="text"
                  required
                  value={voidReason}
                  onChange={(e) => setVoidReason(e.target.value)}
                  placeholder="e.g. Wrong item / Customer cancelled"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <SaveErrorBanner error={voidError} onDismiss={() => setVoidError(null)} />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setVoidModalSale(null)}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={voiding}
                  className="rounded-xl bg-red-600 hover:bg-red-700 text-white px-4 py-2 text-xs font-semibold disabled:opacity-60"
                >
                  {voiding ? 'Voiding...' : 'Confirm Void'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Quick Add Customer Modal */}
      {quickCustOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-blue-900 dark:text-blue-400" />
                Quick-Add Customer
              </h3>
              <button type="button" onClick={() => setQuickCustOpen(false)} className="text-xs text-slate-500">
                Close
              </button>
            </div>
            <form onSubmit={handleQuickAddCustomer} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={quickCustName}
                  onChange={(e) => setQuickCustName(e.target.value)}
                  placeholder="e.g. Jane Wanjiku"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Phone (07XX / 01XX)</label>
                <input
                  type="text"
                  required
                  value={quickCustPhone}
                  onChange={(e) => setQuickCustPhone(e.target.value)}
                  placeholder="0712 345 678"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Address / Estate (Optional)</label>
                <input
                  type="text"
                  value={quickCustAddress}
                  onChange={(e) => setQuickCustAddress(e.target.value)}
                  placeholder="e.g. Kasarani"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <SaveErrorBanner error={quickCustError} onDismiss={() => setQuickCustError(null)} />
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setQuickCustOpen(false)}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={quickCustSaving}
                  className="rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-4 py-2 text-xs font-semibold disabled:opacity-60"
                >
                  {quickCustSaving ? 'Saving...' : 'Save & Select'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Owner/Manager Credit Limit Override Modal */}
      {overrideModalOpen && creditOverrideInfo && selectedCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center gap-2 text-amber-600">
              <AlertTriangle className="w-5 h-5" />
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Credit Limit Override
              </h3>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              <strong>{selectedCustomer.name}</strong> has a credit limit of{' '}
              <strong className="font-mono">{formatKES(creditOverrideInfo.limitAmt)}</strong>. Adding{' '}
              <strong className="font-mono">{formatKES(creditOverrideInfo.creditPortion)}</strong> brings balance to{' '}
              <strong className="font-mono text-red-600">
                {formatKES(creditOverrideInfo.curBal + creditOverrideInfo.creditPortion)}
              </strong>.
            </p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!creditOverrideReason.trim()) {
                  showToast('Enter an override reason.', 'error');
                  return;
                }
                setOverrideModalOpen(false);
                void handleCheckout('completed', creditOverrideReason.trim());
              }}
              className="space-y-3"
            >
              <div>
                <label className="block text-xs font-semibold mb-1">Override Reason (Logged to Audit)</label>
                <input
                  type="text"
                  required
                  value={creditOverrideReason}
                  onChange={(e) => setCreditOverrideReason(e.target.value)}
                  placeholder="e.g. Approved to pay by Friday"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setOverrideModalOpen(false)}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-amber-600 hover:bg-amber-700 text-white px-4 py-2 text-xs font-semibold"
                >
                  Override & Complete
                </button>
              </div>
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
