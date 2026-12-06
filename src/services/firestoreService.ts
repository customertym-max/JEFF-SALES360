import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  orderBy,
  limit,
  where,
  runTransaction,
  setDoc,
  updateDoc,
  deleteDoc,
  writeBatch,
  increment,
  serverTimestamp,
  Timestamp,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { notifyPendingWrite } from '../hooks/useOnlineStatus';
import {
  AdminUser,
  AttendanceRecord,
  AuditLog,
  Branch,
  BranchSchedule,
  Business,
  BusinessMember,
  BusinessSettings,
  BusinessType,
  CashierShift,
  Customer,
  CyberService,
  CyberSession,
  CyberStation,
  DebtPayment,
  DEFAULT_OWNER_PERMISSIONS,
  defaultSettingsForType,
  Expense,
  generateId,
  MONTHLY_PRICE_KES,
  normalizeEmail,
  PayrollNote,
  Product,
  Purchase,
  PurchaseStatus,
  RecurringExpense,
  Sale,
  ScheduleRow,
  StaffHRProfile,
  StaffInvite,
  StaffPermissions,
  StockMovement,
  SubscriptionDoc,
  SubscriptionPayment,
  Supplier,
  SupplierPayment,
  UserProfile,
} from '../types';
import { normalizeKenyanPhone, ParsedCSVProductRow } from '../utils/validation';

export async function logAudit(
  businessId: string,
  actorUid: string,
  actorName: string,
  action: string,
  targetType: string,
  targetId: string,
  details: string
): Promise<void> {
  const id = generateId('log');
  const path = `businesses/${businessId}/auditLogs/${id}`;
  try {
    notifyPendingWrite(1);
    await setDoc(doc(db, 'businesses', businessId, 'auditLogs', id), {
      id,
      businessId,
      actorUid,
      actorName: actorName.slice(0, 120) || 'System',
      action: action.slice(0, 80),
      targetType: targetType.slice(0, 60),
      targetId: targetId.slice(0, 128),
      details: details.slice(0, 500),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function upsertUserProfile(params: {
  uid: string;
  email: string;
  name: string;
  phone: string;
  businessId?: string;
  activeBranchId?: string;
}): Promise<void> {
  const path = `users/${params.uid}`;
  try {
    const userRef = doc(db, 'users', params.uid);
    const snap = await getDoc(userRef);
    if (!snap.exists()) {
      await setDoc(userRef, {
        uid: params.uid,
        email: params.email.slice(0, 200),
        name: (params.name || 'User').slice(0, 120),
        phone: (params.phone || '').slice(0, 30),
        businessId: params.businessId || '',
        activeBranchId: params.activeBranchId || '',
        lastLoginAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existing = snap.data() as UserProfile;
      await updateDoc(userRef, {
        name: (params.name || existing.name || 'User').slice(0, 120),
        phone: (params.phone || existing.phone || '').slice(0, 30),
        activeBranchId: params.activeBranchId ?? existing.activeBranchId ?? '',
        lastLoginAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function claimPendingInviteIfAny(
  uid: string,
  email: string,
  name: string,
  phone: string
): Promise<{ businessId: string; branchId: string } | null> {
  const lowerEmail = normalizeEmail(email);
  if (!lowerEmail) return null;
  const lookupRef = doc(db, 'inviteLookup', lowerEmail);

  try {
    const lookupSnap = await getDoc(lookupRef);
    if (!lookupSnap.exists()) return null;
    const lookup = lookupSnap.data() as { businessId: string; email: string };
    const inviteRef = doc(db, 'businesses', lookup.businessId, 'invites', lowerEmail);
    const inviteSnap = await getDoc(inviteRef);
    if (!inviteSnap.exists()) return null;
    const invite = inviteSnap.data() as StaffInvite;
    if (invite.status !== 'pending') return null;

    const memberRef = doc(db, 'businesses', invite.businessId, 'members', uid);
    const existingMemberSnap = await getDoc(memberRef);
    const batch = writeBatch(db);
    if (!existingMemberSnap.exists()) {
      batch.set(memberRef, {
        uid,
        businessId: invite.businessId,
        name: (name || invite.name || 'Staff').slice(0, 120),
        email: lowerEmail.slice(0, 200),
        phone: (phone || invite.phone || '').slice(0, 30),
        role: invite.role,
        active: true,
        branchId: invite.branchId,
        permissions: invite.permissions,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.update(inviteRef, {
      status: 'accepted',
      acceptedByUid: uid,
      acceptedAt: new Date().toISOString(),
    });

    const userRef = doc(db, 'users', uid);
    const userSnap = await getDoc(userRef);
    if (!userSnap.exists()) {
      batch.set(userRef, {
        uid,
        email: lowerEmail.slice(0, 200),
        name: (name || invite.name || 'Staff').slice(0, 120),
        phone: (phone || invite.phone || '').slice(0, 30),
        businessId: invite.businessId,
        activeBranchId: invite.branchId,
        lastLoginAt: serverTimestamp(),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(userRef, {
        businessId: invite.businessId,
        activeBranchId: invite.branchId,
        lastLoginAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.delete(lookupRef);
    await batch.commit();
    return { businessId: invite.businessId, branchId: invite.branchId };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('Missing or insufficient permissions') || msg.includes('not-found')) {
      return null;
    }
    handleFirestoreError(err, OperationType.WRITE, `inviteLookup/${lowerEmail}`);
  }
}

export async function isPhoneAlreadyRegistered(phone: string): Promise<boolean> {
  const normalized = normalizeKenyanPhone(phone);
  if (!normalized) return false;
  const snap = await getDoc(doc(db, 'phoneIndex', normalized));
  return snap.exists();
}

export async function createBusinessOnboarding(params: {
  ownerUid: string;
  ownerName: string;
  ownerEmail: string;
  ownerPhone: string;
  businessName: string;
  businessType: BusinessType;
  location: string;
  kraPin: string;
  logoUrl: string;
  branchName: string;
}): Promise<{ businessId: string; branchId: string }> {
  const normalizedPhone = normalizeKenyanPhone(params.ownerPhone);
  if (!normalizedPhone) {
    throw new Error('Enter a valid Kenyan phone number (07XX or 01XX)');
  }

  // Enforce unique phone across free trials
  const phoneRef = doc(db, 'phoneIndex', normalizedPhone);
  const existingPhone = await getDoc(phoneRef);
  if (existingPhone.exists()) {
    throw new Error('This phone number is already registered');
  }

  const businessId = generateId('biz');
  const branchId = generateId('br');
  // Subtract 30s buffer so client clock skew never exceeds server request.time + 7 days
  const trialEndMs = Date.now() + 7 * 24 * 60 * 60 * 1000 - 30000;
  const trialEndsAt = Timestamp.fromMillis(trialEndMs);
  const nowTs = Timestamp.now();

  const batch = writeBatch(db);
  const businessRef = doc(db, 'businesses', businessId);
  const subRef = doc(db, 'businesses', businessId, 'subscription', 'current');
  const memberRef = doc(db, 'businesses', businessId, 'members', params.ownerUid);
  const branchRef = doc(db, 'businesses', businessId, 'branches', branchId);
  const userRef = doc(db, 'users', params.ownerUid);

  batch.set(businessRef, {
    id: businessId,
    name: params.businessName.slice(0, 150),
    type: params.businessType,
    location: (params.location || 'Kenya').slice(0, 200),
    phone: normalizedPhone,
    email: normalizeEmail(params.ownerEmail).slice(0, 200),
    kraPin: (params.kraPin || '').slice(0, 30),
    logoUrl: (params.logoUrl || '').slice(0, 150000),
    ownerUid: params.ownerUid,
    settings: defaultSettingsForType(params.businessType),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(subRef, {
    businessId,
    status: 'trial',
    trialEndsAt,
    currentPeriodStart: nowTs,
    currentPeriodEnd: trialEndsAt,
    manualLocked: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    updatedBy: params.ownerUid,
  });

  batch.set(memberRef, {
    uid: params.ownerUid,
    businessId,
    name: params.ownerName.slice(0, 120),
    email: normalizeEmail(params.ownerEmail).slice(0, 200),
    phone: normalizedPhone,
    role: 'owner',
    active: true,
    branchId,
    permissions: DEFAULT_OWNER_PERMISSIONS,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(branchRef, {
    id: branchId,
    businessId,
    name: (params.branchName || 'Main').slice(0, 120),
    location: (params.location || 'Kenya').slice(0, 200),
    phone: normalizedPhone,
    isMain: true,
    active: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(phoneRef, {
    phone: normalizedPhone,
    businessId,
    uid: params.ownerUid,
    createdAt: serverTimestamp(),
  });

  const userSnap = await getDoc(userRef);
  if (!userSnap.exists()) {
    batch.set(userRef, {
      uid: params.ownerUid,
      email: normalizeEmail(params.ownerEmail).slice(0, 200),
      name: params.ownerName.slice(0, 120),
      phone: normalizedPhone,
      businessId,
      activeBranchId: branchId,
      lastLoginAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.update(userRef, {
      name: params.ownerName.slice(0, 120),
      phone: normalizedPhone,
      businessId,
      activeBranchId: branchId,
      lastLoginAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
    return { businessId, branchId };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('already-exists')) {
      throw new Error('This phone number is already registered');
    }
    handleFirestoreError(err, OperationType.CREATE, `businesses/${businessId}`);
  }
}

export async function updateBusinessSettings(
  businessId: string,
  updates: Partial<Pick<Business, 'name' | 'type' | 'location' | 'phone' | 'email' | 'kraPin' | 'logoUrl'>> & {
    settings?: BusinessSettings;
  },
  actorUid: string,
  actorName: string
): Promise<void> {
  const path = `businesses/${businessId}`;
  try {
    notifyPendingWrite(1);
    await updateDoc(doc(db, 'businesses', businessId), {
      ...updates,
      updatedAt: serverTimestamp(),
    });
    await logAudit(businessId, actorUid, actorName, 'UPDATE_SETTINGS', 'business', businessId, 'Updated business profile/settings');
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, path);
  }
}

export async function createBranch(
  businessId: string,
  data: { name: string; location: string; phone: string }
): Promise<string> {
  const id = generateId('br');
  const path = `businesses/${businessId}/branches/${id}`;
  try {
    notifyPendingWrite(1);
    await setDoc(doc(db, 'businesses', businessId, 'branches', id), {
      id,
      businessId,
      name: data.name.slice(0, 120),
      location: data.location.slice(0, 200),
      phone: data.phone.slice(0, 30),
      isMain: false,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function saveProduct(
  businessId: string,
  product: Omit<Product, 'id' | 'businessId' | 'createdAt' | 'updatedAt'> & { id?: string },
  actorUid: string,
  actorName: string,
  previousProduct?: Product | null
): Promise<string> {
  const id = product.id || generateId('prod');
  const path = `businesses/${businessId}/products/${id}`;
  try {
    notifyPendingWrite(1);
    if (product.id && previousProduct) {
      await updateDoc(doc(db, 'businesses', businessId, 'products', id), {
        branchId: product.branchId,
        name: product.name.slice(0, 150),
        sku: product.sku.slice(0, 64),
        barcode: product.barcode.slice(0, 64),
        category: product.category.slice(0, 80),
        buyingPrice: Number(product.buyingPrice),
        sellingPrice: Number(product.sellingPrice),
        stockQty: Number(product.stockQty),
        reorderLevel: Number(product.reorderLevel),
        unit: product.unit.slice(0, 30),
        supplierId: product.supplierId.slice(0, 128),
        imageUrl: product.imageUrl.slice(0, 100000),
        expiryDate: product.expiryDate.slice(0, 30),
        active: product.active,
        updatedAt: serverTimestamp(),
      });
      if (
        previousProduct.sellingPrice !== product.sellingPrice ||
        previousProduct.buyingPrice !== product.buyingPrice
      ) {
        await logAudit(
          businessId,
          actorUid,
          actorName,
          'PRICE_CHANGE',
          'product',
          id,
          `${product.name}: Sell KES ${previousProduct.sellingPrice} -> KES ${product.sellingPrice} (Buy KES ${previousProduct.buyingPrice} -> KES ${product.buyingPrice})`
        );
      }
    } else {
      await setDoc(doc(db, 'businesses', businessId, 'products', id), {
        id,
        businessId,
        branchId: product.branchId,
        name: product.name.slice(0, 150),
        sku: product.sku.slice(0, 64),
        barcode: product.barcode.slice(0, 64),
        category: product.category.slice(0, 80),
        buyingPrice: Number(product.buyingPrice),
        sellingPrice: Number(product.sellingPrice),
        stockQty: Number(product.stockQty),
        reorderLevel: Number(product.reorderLevel),
        unit: product.unit.slice(0, 30),
        supplierId: product.supplierId.slice(0, 128),
        imageUrl: product.imageUrl.slice(0, 100000),
        expiryDate: product.expiryDate.slice(0, 30),
        active: product.active,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function importProductsCSVBatch(params: {
  businessId: string;
  branchId: string;
  rows: ParsedCSVProductRow[];
  actorUid: string;
  actorName: string;
}): Promise<number> {
  if (params.rows.length === 0) return 0;
  const chunks: ParsedCSVProductRow[][] = [];
  for (let i = 0; i < params.rows.length; i += 400) {
    chunks.push(params.rows.slice(i, i + 400));
  }

  try {
    notifyPendingWrite(chunks.length);
    for (const chunk of chunks) {
      const batch = writeBatch(db);
      for (const r of chunk) {
        const id = generateId('prod');
        batch.set(doc(db, 'businesses', params.businessId, 'products', id), {
          id,
          businessId: params.businessId,
          branchId: params.branchId,
          name: r.name.slice(0, 150),
          sku: r.sku.slice(0, 64),
          barcode: r.barcode.slice(0, 64),
          category: r.category.slice(0, 80),
          buyingPrice: Number(r.buyingPrice),
          sellingPrice: Number(r.sellingPrice),
          stockQty: Number(r.stockQty),
          reorderLevel: Number(r.reorderLevel),
          unit: r.unit.slice(0, 30),
          supplierId: '',
          imageUrl: '',
          expiryDate: r.expiryDate.slice(0, 30),
          active: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
    await logAudit(
      params.businessId,
      params.actorUid,
      params.actorName,
      'CSV_IMPORT',
      'product',
      params.branchId,
      `Imported ${params.rows.length} product(s) via CSV`
    );
    return params.rows.length;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `businesses/${params.businessId}/products`);
  }
}

export async function adjustStock(params: {
  businessId: string;
  branchId: string;
  product: Product;
  type: StockMovement['type'];
  qtyChange: number;
  reason: string;
  userId: string;
  userName: string;
  referenceId?: string;
}): Promise<void> {
  const movementId = generateId('mov');
  const batch = writeBatch(db);
  const prodRef = doc(db, 'businesses', params.businessId, 'products', params.product.id);
  const movRef = doc(db, 'businesses', params.businessId, 'stockMovements', movementId);

  const newQty = Number(params.product.stockQty) + Number(params.qtyChange);
  batch.update(prodRef, {
    stockQty: increment(Number(params.qtyChange)),
    updatedAt: serverTimestamp(),
  });
  batch.set(movRef, {
    id: movementId,
    businessId: params.businessId,
    branchId: params.branchId,
    productId: params.product.id,
    productName: params.product.name.slice(0, 150),
    type: params.type,
    qtyChange: Number(params.qtyChange),
    previousQty: Number(params.product.stockQty),
    newQty,
    reason: params.reason.slice(0, 240),
    referenceId: (params.referenceId || '').slice(0, 128),
    userId: params.userId,
    userName: params.userName.slice(0, 120),
    createdAt: serverTimestamp(),
  });

  try {
    notifyPendingWrite(1);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${params.businessId}/stockMovements/${movementId}`);
  }
}

function buildBranchPrefix(branch: Branch | undefined, branchIndex = 0): string {
  if (branch?.branchCode) return branch.branchCode.toUpperCase();
  return `BR${Math.max(1, branchIndex + 1)}`;
}

function nextLocalReceiptNumber(businessId: string, branch: Branch | undefined, branchIndex = 0): string {
  const prefix = buildBranchPrefix(branch, branchIndex);
  const key = `sales360_seq_${businessId}_${branch?.id || 'main'}`;
  let current = Number(branch?.receiptSeq || 0);
  try {
    const stored = Number(localStorage.getItem(key) || 0);
    if (stored > current) current = stored;
  } catch {
    // ignore storage errors
  }
  const next = current + 1;
  try {
    localStorage.setItem(key, String(next));
  } catch {
    // ignore storage errors
  }
  return `${prefix}-${String(next).padStart(5, '0')}`;
}

export async function createSaleTransaction(params: {
  businessId: string;
  sale: Omit<Sale, 'createdAt' | 'updatedAt'>;
  productsMap: Map<string, Product>;
  branch?: Branch;
  branchIndex?: number;
  allowNegativeStock?: boolean;
  customer?: Customer | null;
  creditDueDays?: number;
  resumeHeldSaleId?: string;
}): Promise<{ receiptNumber: string }> {
  const isCompleted = params.sale.status === 'completed';
  const branchRef = doc(db, 'businesses', params.businessId, 'branches', params.sale.branchId);
  const saleRef = doc(db, 'businesses', params.businessId, 'sales', params.sale.id);
  const prefix = buildBranchPrefix(params.branch, params.branchIndex ?? 0);

  const creditAdded =
    params.sale.paymentMethod === 'credit'
      ? Number(params.sale.totalAmount || 0)
      : Number(params.sale.paymentSplit?.credit || 0);

  if (isCompleted && creditAdded > 0 && !params.customer) {
    throw new Error('Please select or quick-add a registered customer for Credit / Debt sales.');
  }

  const dueDays = Math.max(1, Number(params.creditDueDays || 30));
  const newDueDate = new Date(Date.now() + dueDays * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  // Use a full Firestore transaction when online so sequential receipt number + stock + credit + loyalty commit atomically.
  const runOnlineTx = async (): Promise<string> => {
    return runTransaction(db, async (tx) => {
      const branchSnap = await tx.get(branchRef);
      const currentSeq = branchSnap.exists()
        ? Number((branchSnap.data() as Branch).receiptSeq || 0)
        : Number(params.branch?.receiptSeq || 0);
      const nextSeq = isCompleted ? currentSeq + 1 : currentSeq;
      const finalReceiptNumber = isCompleted
        ? `${prefix}-${String(nextSeq).padStart(5, '0')}`
        : params.sale.receiptNumber;

      // Read customer doc upfront if attached
      let liveCustomer: Customer | null = null;
      const custRef = params.customer
        ? doc(db, 'businesses', params.businessId, 'customers', params.customer.id)
        : null;
      if (isCompleted && custRef) {
        const custSnap = await tx.get(custRef);
        if (custSnap.exists()) {
          liveCustomer = custSnap.data() as Customer;
        }
      }

      // Enforce credit limit when online
      if (isCompleted && creditAdded > 0) {
        const cust = liveCustomer || params.customer;
        if (cust) {
          const limitAmt = Number(cust.creditLimit || 0);
          const curBal = Number(cust.creditBalance || 0);
          if (limitAmt > 0 && curBal + creditAdded > limitAmt && !params.sale.creditOverrideReason?.trim()) {
            throw new Error(
              `Credit limit exceeded (${formatKES(curBal + creditAdded)} > ${formatKES(limitAmt)}). Owner/Manager override required.`
            );
          }
        }
      }

      // Read all product docs first (Firestore transactions require all reads before writes)
      const productSnapshots = new Map<string, Product>();
      if (isCompleted) {
        for (const item of params.sale.items) {
          if (item.isCyber) continue;
          if (productSnapshots.has(item.productId)) continue;
          const prodRef = doc(db, 'businesses', params.businessId, 'products', item.productId);
          const prodSnap = await tx.get(prodRef);
          if (prodSnap.exists()) {
            productSnapshots.set(item.productId, prodSnap.data() as Product);
          }
        }
      }

      // Check stock availability
      if (isCompleted && !params.allowNegativeStock) {
        const qtyByProduct = new Map<string, number>();
        for (const item of params.sale.items) {
          if (item.isCyber) continue;
          qtyByProduct.set(item.productId, (qtyByProduct.get(item.productId) || 0) + Number(item.qty));
        }
        for (const [productId, needed] of qtyByProduct.entries()) {
          const prod = productSnapshots.get(productId) || params.productsMap.get(productId);
          if (prod && Number(prod.stockQty) < needed) {
            throw new Error(`Not enough stock for ${prod.name} (${prod.stockQty} ${prod.unit} left).`);
          }
        }
      }

      const salePayload = {
        ...params.sale,
        receiptNumber: finalReceiptNumber,
        creditDueDate: creditAdded > 0 ? params.sale.creditDueDate || newDueDate : params.sale.creditDueDate || '',
      };

      if (params.resumeHeldSaleId) {
        tx.update(doc(db, 'businesses', params.businessId, 'sales', params.resumeHeldSaleId), {
          receiptNumber: finalReceiptNumber,
          items: salePayload.items,
          subtotal: salePayload.subtotal,
          discountTotal: salePayload.discountTotal,
          vatAmount: salePayload.vatAmount,
          totalAmount: salePayload.totalAmount,
          profitTotal: salePayload.profitTotal,
          paymentMethod: salePayload.paymentMethod,
          paymentSplit: salePayload.paymentSplit,
          mpesaRef: salePayload.mpesaRef,
          amountPaid: salePayload.amountPaid,
          changeGiven: salePayload.changeGiven,
          customerId: salePayload.customerId,
          customerName: salePayload.customerName,
          status: salePayload.status,
          voidReason: salePayload.voidReason,
          voidedBy: salePayload.voidedBy,
          loyaltyPointsEarned: Number(salePayload.loyaltyPointsEarned || 0),
          loyaltyPointsRedeemed: Number(salePayload.loyaltyPointsRedeemed || 0),
          loyaltyDiscount: Number(salePayload.loyaltyDiscount || 0),
          creditDueDate: salePayload.creditDueDate || '',
          creditOverrideReason: salePayload.creditOverrideReason || '',
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.set(saleRef, {
          ...salePayload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      if (isCompleted) {
        if (branchSnap.exists()) {
          tx.update(branchRef, {
            receiptSeq: nextSeq,
            updatedAt: serverTimestamp(),
          });
        }

        // Write normalized saleItems + deduct stock + record stockMovements
        for (let idx = 0; idx < salePayload.items.length; idx++) {
          const item = salePayload.items[idx];
          const itemId = `${salePayload.id}_i${idx + 1}`;
          tx.set(doc(db, 'businesses', params.businessId, 'saleItems', itemId), {
            id: itemId,
            businessId: params.businessId,
            branchId: salePayload.branchId,
            saleId: salePayload.id,
            receiptNumber: finalReceiptNumber,
            productId: item.productId,
            name: item.name.slice(0, 150),
            qty: Number(item.qty),
            unitPrice: Number(item.unitPrice),
            buyingPrice: Number(item.buyingPrice),
            discount: Number(item.discount || 0),
            total: Number(item.total),
            unit: (item.unit || 'pcs').slice(0, 30),
            isCyber: Boolean(item.isCyber),
            cashierUid: salePayload.cashierUid,
            createdAt: serverTimestamp(),
          });

          if (!item.isCyber) {
            const product = productSnapshots.get(item.productId) || params.productsMap.get(item.productId);
            if (product) {
              const prevQty = Number(product.stockQty);
              const nextQty = Number((prevQty - Number(item.qty)).toFixed(3));
              productSnapshots.set(item.productId, { ...product, stockQty: nextQty });

              tx.update(doc(db, 'businesses', params.businessId, 'products', product.id), {
                stockQty: nextQty,
                updatedAt: serverTimestamp(),
              });

              const movId = generateId('mov');
              tx.set(doc(db, 'businesses', params.businessId, 'stockMovements', movId), {
                id: movId,
                businessId: params.businessId,
                branchId: salePayload.branchId,
                productId: product.id,
                productName: product.name.slice(0, 150),
                type: 'sale',
                qtyChange: -Number(item.qty),
                previousQty: prevQty,
                newQty: nextQty,
                reason: `POS Sale ${finalReceiptNumber}`,
                referenceId: salePayload.id,
                userId: salePayload.cashierUid,
                userName: salePayload.cashierName.slice(0, 120),
                createdAt: serverTimestamp(),
              });
            }
          }
        }

        if (custRef && (liveCustomer || params.customer)) {
          const cust = liveCustomer || params.customer!;
          const curSpent = Number(cust.totalSpent || 0);
          const curBal = Number(cust.creditBalance || 0);
          const curPts = Number(cust.loyaltyPoints || 0);
          const redeemed = Math.min(curPts, Math.max(0, Number(salePayload.loyaltyPointsRedeemed || 0)));
          const earned = Math.max(0, Number(salePayload.loyaltyPointsEarned || 0));
          const nextPts = Math.max(0, curPts - redeemed + earned);

          const custUpdates: Record<string, unknown> = {
            totalSpent: Number((curSpent + Number(salePayload.totalAmount)).toFixed(2)),
            creditBalance: Number((curBal + creditAdded).toFixed(2)),
            loyaltyPoints: nextPts,
            updatedAt: serverTimestamp(),
          };
          if (creditAdded > 0) {
            const existingDue = cust.creditDueDate || '';
            const targetDue = salePayload.creditDueDate || newDueDate;
            custUpdates.lastCreditSaleAt = new Date().toISOString().slice(0, 10);
            custUpdates.creditDueDate =
              curBal > 0 && existingDue && existingDue < targetDue ? existingDue : targetDue;
          }
          tx.update(custRef, custUpdates);
        }
      }

      return finalReceiptNumber;
    });
  };

  // Offline-safe atomic writeBatch fallback using Firestore persistent local cache
  const runOfflineBatch = async (): Promise<string> => {
    if (isCompleted && creditAdded > 0 && params.customer) {
      const limitAmt = Number(params.customer.creditLimit || 0);
      const curBal = Number(params.customer.creditBalance || 0);
      if (limitAmt > 0 && curBal + creditAdded > limitAmt && !params.sale.creditOverrideReason?.trim()) {
        throw new Error(
          `Credit limit exceeded (${formatKES(curBal + creditAdded)} > ${formatKES(limitAmt)}). Owner/Manager override required.`
        );
      }
    }

    if (isCompleted && !params.allowNegativeStock) {
      const qtyByProduct = new Map<string, number>();
      for (const item of params.sale.items) {
        if (item.isCyber) continue;
        qtyByProduct.set(item.productId, (qtyByProduct.get(item.productId) || 0) + Number(item.qty));
      }
      for (const [productId, needed] of qtyByProduct.entries()) {
        const prod = params.productsMap.get(productId);
        if (prod && Number(prod.stockQty) < needed) {
          throw new Error(`Not enough stock for ${prod.name} (${prod.stockQty} ${prod.unit} left).`);
        }
      }
    }

    const finalReceiptNumber = isCompleted
      ? nextLocalReceiptNumber(params.businessId, params.branch, params.branchIndex ?? 0)
      : params.sale.receiptNumber;

    const batch = writeBatch(db);
    const salePayload = {
      ...params.sale,
      receiptNumber: finalReceiptNumber,
      creditDueDate: creditAdded > 0 ? params.sale.creditDueDate || newDueDate : params.sale.creditDueDate || '',
    };

    if (params.resumeHeldSaleId) {
      batch.update(doc(db, 'businesses', params.businessId, 'sales', params.resumeHeldSaleId), {
        receiptNumber: finalReceiptNumber,
        items: salePayload.items,
        subtotal: salePayload.subtotal,
        discountTotal: salePayload.discountTotal,
        vatAmount: salePayload.vatAmount,
        totalAmount: salePayload.totalAmount,
        profitTotal: salePayload.profitTotal,
        paymentMethod: salePayload.paymentMethod,
        paymentSplit: salePayload.paymentSplit,
        mpesaRef: salePayload.mpesaRef,
        amountPaid: salePayload.amountPaid,
        changeGiven: salePayload.changeGiven,
        customerId: salePayload.customerId,
        customerName: salePayload.customerName,
        status: salePayload.status,
        voidReason: salePayload.voidReason,
        voidedBy: salePayload.voidedBy,
        loyaltyPointsEarned: Number(salePayload.loyaltyPointsEarned || 0),
        loyaltyPointsRedeemed: Number(salePayload.loyaltyPointsRedeemed || 0),
        loyaltyDiscount: Number(salePayload.loyaltyDiscount || 0),
        creditDueDate: salePayload.creditDueDate || '',
        creditOverrideReason: salePayload.creditOverrideReason || '',
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(saleRef, {
        ...salePayload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    if (isCompleted) {
      if (params.branch) {
        batch.update(branchRef, {
          receiptSeq: increment(1),
          updatedAt: serverTimestamp(),
        });
      }

      for (let idx = 0; idx < salePayload.items.length; idx++) {
        const item = salePayload.items[idx];
        const itemId = `${salePayload.id}_i${idx + 1}`;
        batch.set(doc(db, 'businesses', params.businessId, 'saleItems', itemId), {
          id: itemId,
          businessId: params.businessId,
          branchId: salePayload.branchId,
          saleId: salePayload.id,
          receiptNumber: finalReceiptNumber,
          productId: item.productId,
          name: item.name.slice(0, 150),
          qty: Number(item.qty),
          unitPrice: Number(item.unitPrice),
          buyingPrice: Number(item.buyingPrice),
          discount: Number(item.discount || 0),
          total: Number(item.total),
          unit: (item.unit || 'pcs').slice(0, 30),
          isCyber: Boolean(item.isCyber),
          cashierUid: salePayload.cashierUid,
          createdAt: serverTimestamp(),
        });

        if (!item.isCyber) {
          const product = params.productsMap.get(item.productId);
          if (product) {
            batch.update(doc(db, 'businesses', params.businessId, 'products', product.id), {
              stockQty: increment(-Number(item.qty)),
              updatedAt: serverTimestamp(),
            });
            const movId = generateId('mov');
            batch.set(doc(db, 'businesses', params.businessId, 'stockMovements', movId), {
              id: movId,
              businessId: params.businessId,
              branchId: salePayload.branchId,
              productId: product.id,
              productName: product.name.slice(0, 150),
              type: 'sale',
              qtyChange: -Number(item.qty),
              previousQty: Number(product.stockQty),
              newQty: Number((Number(product.stockQty) - Number(item.qty)).toFixed(3)),
              reason: `POS Sale ${finalReceiptNumber}`,
              referenceId: salePayload.id,
              userId: salePayload.cashierUid,
              userName: salePayload.cashierName.slice(0, 120),
              createdAt: serverTimestamp(),
            });
          }
        }
      }

      if (params.customer) {
        const earned = Math.max(0, Number(salePayload.loyaltyPointsEarned || 0));
        const redeemed = Math.max(0, Number(salePayload.loyaltyPointsRedeemed || 0));
        const custUpdates: Record<string, unknown> = {
          totalSpent: increment(Number(salePayload.totalAmount)),
          creditBalance: increment(creditAdded),
          loyaltyPoints: increment(earned - redeemed),
          updatedAt: serverTimestamp(),
        };
        if (creditAdded > 0) {
          const curBal = Number(params.customer.creditBalance || 0);
          const existingDue = params.customer.creditDueDate || '';
          const targetDue = salePayload.creditDueDate || newDueDate;
          custUpdates.lastCreditSaleAt = new Date().toISOString().slice(0, 10);
          custUpdates.creditDueDate =
            curBal > 0 && existingDue && existingDue < targetDue ? existingDue : targetDue;
        }
        batch.update(doc(db, 'businesses', params.businessId, 'customers', params.customer.id), custUpdates);
      }
    }

    notifyPendingWrite(1);
    await batch.commit();
    return finalReceiptNumber;
  };

  try {
    let receiptNumber = '';
    if (typeof navigator !== 'undefined' && navigator.onLine) {
      try {
        receiptNumber = await runOnlineTx();
        try {
          const numPart = Number(receiptNumber.split('-')[1] || 0);
          if (numPart > 0) {
            localStorage.setItem(`sales360_seq_${params.businessId}_${params.sale.branchId}`, String(numPart));
          }
        } catch {
          // ignore
        }
      } catch (txErr) {
        const msg = txErr instanceof Error ? txErr.message.toLowerCase() : '';
        if (
          msg.includes('not enough stock') ||
          msg.includes('credit limit exceeded') ||
          msg.includes('registered customer')
        ) {
          throw txErr;
        }
        if (msg.includes('offline') || msg.includes('unavailable') || msg.includes('network')) {
          receiptNumber = await runOfflineBatch();
        } else {
          throw txErr;
        }
      }
    } else {
      receiptNumber = await runOfflineBatch();
    }

    if (isCompleted && params.sale.creditOverrideReason?.trim()) {
      await logAudit(
        params.businessId,
        params.sale.cashierUid,
        params.sale.cashierName,
        'CREDIT_LIMIT_OVERRIDE',
        'sale',
        params.sale.id,
        `Override for ${params.sale.customerName} (${receiptNumber}, +${formatKES(creditAdded)}): ${params.sale.creditOverrideReason}`
      );
    }

    return { receiptNumber };
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes('Not enough stock') ||
        err.message.includes('Credit limit exceeded') ||
        err.message.includes('registered customer'))
    ) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `businesses/${params.businessId}/sales/${params.sale.id}`);
  }
}

export async function voidSaleTransaction(params: {
  businessId: string;
  sale: Sale;
  reason: string;
  actorUid: string;
  actorName: string;
  productsMap: Map<string, Product>;
  customer?: Customer | null;
}): Promise<void> {
  const batch = writeBatch(db);
  const saleRef = doc(db, 'businesses', params.businessId, 'sales', params.sale.id);
  batch.update(saleRef, {
    status: 'voided',
    voidReason: params.reason.slice(0, 240),
    voidedBy: params.actorUid,
    updatedAt: serverTimestamp(),
  });

  if (params.sale.status === 'completed') {
    for (const item of params.sale.items) {
      if (item.isCyber) continue;
      const product = params.productsMap.get(item.productId);
      if (product) {
        batch.update(doc(db, 'businesses', params.businessId, 'products', product.id), {
          stockQty: increment(Number(item.qty)),
          updatedAt: serverTimestamp(),
        });
        const movId = generateId('mov');
        batch.set(doc(db, 'businesses', params.businessId, 'stockMovements', movId), {
          id: movId,
          businessId: params.businessId,
          branchId: params.sale.branchId,
          productId: product.id,
          productName: product.name.slice(0, 150),
          type: 'void',
          qtyChange: Number(item.qty),
          previousQty: Number(product.stockQty),
          newQty: Number(product.stockQty) + Number(item.qty),
          reason: `Void ${params.sale.receiptNumber}: ${params.reason}`.slice(0, 240),
          referenceId: params.sale.id,
          userId: params.actorUid,
          userName: params.actorName.slice(0, 120),
          createdAt: serverTimestamp(),
        });
      }
    }

    if (params.sale.customerId && params.customer) {
      const creditReversed =
        params.sale.paymentMethod === 'credit'
          ? Number(params.sale.totalAmount || 0)
          : Number(params.sale.paymentSplit?.credit || 0);
      const netPtsDelta =
        Number(params.sale.loyaltyPointsEarned || 0) - Number(params.sale.loyaltyPointsRedeemed || 0);
      const nextSpent = Math.max(0, Number(params.customer.totalSpent || 0) - Number(params.sale.totalAmount || 0));
      const nextCredit = Math.max(0, Number(params.customer.creditBalance || 0) - creditReversed);
      const nextPts = Math.max(0, Number(params.customer.loyaltyPoints || 0) - netPtsDelta);

      batch.update(doc(db, 'businesses', params.businessId, 'customers', params.sale.customerId), {
        totalSpent: Number(nextSpent.toFixed(2)),
        creditBalance: Number(nextCredit.toFixed(2)),
        loyaltyPoints: nextPts,
        ...(nextCredit === 0 ? { creditDueDate: '' } : {}),
        updatedAt: serverTimestamp(),
      });
    }
  }

  try {
    notifyPendingWrite(1);
    await batch.commit();
    await logAudit(
      params.businessId,
      params.actorUid,
      params.actorName,
      'VOID_SALE',
      'sale',
      params.sale.id,
      `Voided ${params.sale.receiptNumber} (${params.sale.totalAmount} KES): ${params.reason}`
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `businesses/${params.businessId}/sales/${params.sale.id}`);
  }
}

export async function recordCustomerDebtPayment(params: {
  businessId: string;
  branchId: string;
  customer: Customer;
  amount: number;
  method: 'cash' | 'mpesa' | 'card';
  mpesaRef: string;
  notes: string;
  recordedBy: string;
  recordedByName: string;
}): Promise<{ payment: DebtPayment; previousBalance: number; newBalance: number }> {
  const payId = generateId('debt');
  const receiptNumber = `DPAY-${Date.now().toString().slice(-6)}`;
  const previousBalance = Number(params.customer.creditBalance || 0);
  const newBalance = Math.max(0, Number((previousBalance - Number(params.amount)).toFixed(2)));

  const batch = writeBatch(db);
  const paymentDoc: Omit<DebtPayment, 'createdAt'> = {
    id: payId,
    businessId: params.businessId,
    branchId: params.branchId,
    customerId: params.customer.id,
    customerName: params.customer.name.slice(0, 120),
    amount: Number(params.amount),
    method: params.method,
    mpesaRef: params.mpesaRef.slice(0, 40),
    notes: params.notes.slice(0, 240),
    recordedBy: params.recordedBy,
    recordedByName: params.recordedByName.slice(0, 120),
    receiptNumber,
  };

  batch.set(doc(db, 'businesses', params.businessId, 'debtPayments', payId), {
    ...paymentDoc,
    createdAt: serverTimestamp(),
  });
  batch.update(doc(db, 'businesses', params.businessId, 'customers', params.customer.id), {
    creditBalance: newBalance,
    ...(newBalance === 0 ? { creditDueDate: '' } : {}),
    updatedAt: serverTimestamp(),
  });

  try {
    notifyPendingWrite(1);
    await batch.commit();
    await logAudit(
      params.businessId,
      params.recordedBy,
      params.recordedByName,
      'DEBT_PAYMENT',
      'customer',
      params.customer.id,
      `${params.customer.name} paid ${formatKES(Number(params.amount))} via ${params.method.toUpperCase()} (${receiptNumber}). Balance: ${formatKES(previousBalance)} -> ${formatKES(newBalance)}`
    );
    return {
      payment: { ...paymentDoc, createdAt: null },
      previousBalance,
      newBalance,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${params.businessId}/debtPayments/${payId}`);
  }
}

export async function saveCustomer(
  businessId: string,
  data: Omit<Customer, 'id' | 'businessId' | 'totalSpent' | 'creditBalance' | 'createdAt' | 'updatedAt'> & {
    id?: string;
    active?: boolean;
  },
  options?: {
    existingCustomers?: Customer[];
    actorUid?: string;
    actorName?: string;
    previousCustomer?: Customer | null;
  }
): Promise<string> {
  const normalizedPhone = normalizeKenyanPhone(data.phone);
  if (!normalizedPhone) {
    throw new Error('Enter a valid Kenyan phone number (07XX or 01XX)');
  }

  const id = data.id || generateId('cust');

  // Uniqueness check across business customers
  if (options?.existingCustomers?.some((c) => c.id !== id && normalizeKenyanPhone(c.phone) === normalizedPhone)) {
    throw new Error('A customer with this phone number already exists.');
  }
  try {
    const dupSnap = await getDocs(
      query(collection(db, 'businesses', businessId, 'customers'), where('phone', '==', normalizedPhone), limit(5))
    );
    if (dupSnap.docs.some((d) => d.id !== id)) {
      throw new Error('A customer with this phone number already exists.');
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('already exists')) throw err;
  }

  const creditLimitVal = Math.max(0, Number(data.creditLimit ?? 0));

  try {
    notifyPendingWrite(1);
    if (data.id) {
      await updateDoc(doc(db, 'businesses', businessId, 'customers', id), {
        name: data.name.slice(0, 120),
        phone: normalizedPhone,
        email: data.email.slice(0, 200),
        address: (data.address || '').slice(0, 200),
        notes: data.notes.slice(0, 500),
        creditLimit: creditLimitVal,
        active: data.active ?? true,
        updatedAt: serverTimestamp(),
      });
      if (
        options?.actorUid &&
        options?.actorName &&
        options?.previousCustomer &&
        Number(options.previousCustomer.creditLimit ?? 0) !== creditLimitVal
      ) {
        await logAudit(
          businessId,
          options.actorUid,
          options.actorName,
          'CUSTOMER_CREDIT_LIMIT',
          'customer',
          id,
          `${data.name}: credit limit ${formatKES(Number(options.previousCustomer.creditLimit ?? 0))} -> ${formatKES(creditLimitVal)}`
        );
      }
    } else {
      await setDoc(doc(db, 'businesses', businessId, 'customers', id), {
        id,
        businessId,
        branchId: data.branchId,
        name: data.name.slice(0, 120),
        phone: normalizedPhone,
        email: data.email.slice(0, 200),
        address: (data.address || '').slice(0, 200),
        notes: data.notes.slice(0, 500),
        creditLimit: creditLimitVal,
        loyaltyPoints: Number(data.loyaltyPoints ?? 0),
        totalSpent: 0,
        creditBalance: 0,
        creditDueDate: '',
        lastCreditSaleAt: '',
        active: data.active ?? true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${businessId}/customers/${id}`);
  }
}

export async function saveSupplier(
  businessId: string,
  data: Omit<Supplier, 'id' | 'businessId' | 'balanceOwed' | 'createdAt' | 'updatedAt'> & {
    id?: string;
    balanceOwed?: number;
  }
): Promise<string> {
  const id = data.id || generateId('sup');
  try {
    notifyPendingWrite(1);
    if (data.id) {
      await updateDoc(doc(db, 'businesses', businessId, 'suppliers', id), {
        name: data.name.slice(0, 150),
        contactPerson: (data.contactPerson || '').slice(0, 120),
        phone: data.phone.slice(0, 30),
        email: data.email.slice(0, 200),
        location: data.location.slice(0, 200),
        productsSupplied: (data.productsSupplied || '').slice(0, 240),
        paymentTerms: (data.paymentTerms || '').slice(0, 120),
        notes: data.notes.slice(0, 500),
        balanceOwed: Math.max(0, Number(data.balanceOwed ?? 0)),
        active: data.active ?? true,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'businesses', businessId, 'suppliers', id), {
        id,
        businessId,
        name: data.name.slice(0, 150),
        contactPerson: (data.contactPerson || '').slice(0, 120),
        phone: data.phone.slice(0, 30),
        email: data.email.slice(0, 200),
        location: data.location.slice(0, 200),
        productsSupplied: (data.productsSupplied || '').slice(0, 240),
        paymentTerms: (data.paymentTerms || '').slice(0, 120),
        notes: data.notes.slice(0, 500),
        balanceOwed: Math.max(0, Number(data.balanceOwed ?? 0)),
        active: data.active ?? true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${businessId}/suppliers/${id}`);
  }
}

export async function createPurchaseOrder(params: {
  businessId: string;
  purchase: Omit<Purchase, 'id' | 'businessId' | 'createdAt' | 'updatedAt'>;
  productsMap: Map<string, Product>;
  actorUid: string;
  actorName: string;
}): Promise<string> {
  const id = generateId('po');
  const batch = writeBatch(db);
  const isImmediateReceive =
    params.purchase.status === 'received' || params.purchase.status === 'paid';

  const normalizedItems = params.purchase.items.map((item) => ({
    ...item,
    receivedQty: isImmediateReceive ? Number(item.qty) : Number(item.receivedQty ?? 0),
  }));

  batch.set(doc(db, 'businesses', params.businessId, 'purchases', id), {
    ...params.purchase,
    items: normalizedItems,
    id,
    businessId: params.businessId,
    expectedDate: (params.purchase.expectedDate || '').slice(0, 20),
    updateBuyingPrices: Boolean(params.purchase.updateBuyingPrices),
    receivedBy: isImmediateReceive ? params.actorName.slice(0, 120) : '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  if (isImmediateReceive) {
    const unpaid = Math.max(0, Number(params.purchase.totalAmount) - Number(params.purchase.amountPaid));
    if (unpaid > 0) {
      batch.update(doc(db, 'businesses', params.businessId, 'suppliers', params.purchase.supplierId), {
        balanceOwed: increment(unpaid),
        updatedAt: serverTimestamp(),
      });
    }

    for (const item of normalizedItems) {
      const prod = params.productsMap.get(item.productId);
      if (prod) {
        const prodUpdate: Record<string, unknown> = {
          stockQty: increment(Number(item.qty)),
          updatedAt: serverTimestamp(),
        };
        if (params.purchase.updateBuyingPrices) {
          prodUpdate.buyingPrice = Number(item.unitCost);
        }
        batch.update(doc(db, 'businesses', params.businessId, 'products', prod.id), prodUpdate);

        const movId = generateId('mov');
        batch.set(doc(db, 'businesses', params.businessId, 'stockMovements', movId), {
          id: movId,
          businessId: params.businessId,
          branchId: params.purchase.branchId,
          productId: prod.id,
          productName: prod.name.slice(0, 150),
          type: 'in',
          qtyChange: Number(item.qty),
          previousQty: Number(prod.stockQty),
          newQty: Number(prod.stockQty) + Number(item.qty),
          reason: `Goods Received ${params.purchase.poNumber}`,
          referenceId: id,
          userId: params.actorUid,
          userName: params.actorName.slice(0, 120),
          createdAt: serverTimestamp(),
        });
      }
    }
  }

  try {
    notifyPendingWrite(1);
    await batch.commit();
    await logAudit(
      params.businessId,
      params.actorUid,
      params.actorName,
      isImmediateReceive ? 'GOODS_RECEIVED' : 'PURCHASE_ORDER_CREATED',
      'purchase',
      id,
      `${params.purchase.poNumber} · ${params.purchase.supplierName} (${formatKES(params.purchase.totalAmount)}, status=${params.purchase.status})`
    );
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${params.businessId}/purchases/${id}`);
  }
}

export async function receivePurchaseOrder(params: {
  businessId: string;
  purchase: Purchase;
  productsMap: Map<string, Product>;
  actorUid: string;
  actorName: string;
  receivedLines?: Array<{ productId: string; receiveNowQty: number; unitCost: number }>;
  amountPaidNow?: number;
  updateBuyingPrices?: boolean;
}): Promise<void> {
  const batch = writeBatch(db);
  const receiveMap = new Map<string, { qty: number; unitCost: number }>();
  if (params.receivedLines) {
    for (const line of params.receivedLines) {
      receiveMap.set(line.productId, {
        qty: Math.max(0, Number(line.receiveNowQty || 0)),
        unitCost: Math.max(0, Number(line.unitCost || 0)),
      });
    }
  }

  let receivedValueNow = 0;
  const updatedItems = params.purchase.items.map((item) => {
    const prevRec = Number(item.receivedQty ?? 0);
    const remaining = Math.max(0, Number(item.qty) - prevRec);
    const lineSpec = receiveMap.get(item.productId);
    const receiveNow = params.receivedLines ? Math.min(remaining, lineSpec?.qty ?? 0) : remaining;
    const unitCost = lineSpec ? lineSpec.unitCost : Number(item.unitCost);
    receivedValueNow += receiveNow * unitCost;
    return {
      ...item,
      unitCost,
      receivedQty: prevRec + receiveNow,
      total: Number(item.qty) * unitCost,
    };
  });

  const allReceived = updatedItems.every((i) => Number(i.receivedQty || 0) >= Number(i.qty));
  const nextAmountPaid = Number(params.purchase.amountPaid || 0) + Math.max(0, Number(params.amountPaidNow || 0));
  const nextTotal = updatedItems.reduce((s, i) => s + i.total, 0);
  const nextStatus: PurchaseStatus = allReceived ? 'received' : 'partially_received';

  batch.update(doc(db, 'businesses', params.businessId, 'purchases', params.purchase.id), {
    items: updatedItems,
    totalAmount: nextTotal,
    amountPaid: nextAmountPaid,
    status: nextStatus,
    receivedDate: new Date().toISOString().slice(0, 10),
    updateBuyingPrices: Boolean(params.updateBuyingPrices),
    receivedBy: params.actorName.slice(0, 120),
    updatedAt: serverTimestamp(),
  });

  for (let idx = 0; idx < params.purchase.items.length; idx++) {
    const orig = params.purchase.items[idx];
    const upd = updatedItems[idx];
    const receiveNow = Number(upd.receivedQty || 0) - Number(orig.receivedQty || 0);
    if (receiveNow <= 0) continue;

    const prod = params.productsMap.get(orig.productId);
    if (prod) {
      const prodUpdates: Record<string, unknown> = {
        stockQty: increment(receiveNow),
        updatedAt: serverTimestamp(),
      };
      if (params.updateBuyingPrices) {
        prodUpdates.buyingPrice = Number(upd.unitCost);
      }
      batch.update(doc(db, 'businesses', params.businessId, 'products', prod.id), prodUpdates);

      const movId = generateId('mov');
      batch.set(doc(db, 'businesses', params.businessId, 'stockMovements', movId), {
        id: movId,
        businessId: params.businessId,
        branchId: params.purchase.branchId,
        productId: prod.id,
        productName: prod.name.slice(0, 150),
        type: 'in',
        qtyChange: receiveNow,
        previousQty: Number(prod.stockQty),
        newQty: Number(prod.stockQty) + receiveNow,
        reason: `PO Received ${params.purchase.poNumber}`,
        referenceId: params.purchase.id,
        userId: params.actorUid,
        userName: params.actorName.slice(0, 120),
        createdAt: serverTimestamp(),
      });
    }
  }

  const netOwedAdded = Math.max(0, receivedValueNow - Math.max(0, Number(params.amountPaidNow || 0)));
  if (netOwedAdded > 0) {
    batch.update(doc(db, 'businesses', params.businessId, 'suppliers', params.purchase.supplierId), {
      balanceOwed: increment(netOwedAdded),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    notifyPendingWrite(1);
    await batch.commit();
    await logAudit(
      params.businessId,
      params.actorUid,
      params.actorName,
      'GOODS_RECEIVED',
      'purchase',
      params.purchase.id,
      `Received goods on ${params.purchase.poNumber} (${params.purchase.supplierName}): +${formatKES(receivedValueNow)} stock${params.updateBuyingPrices ? ' + buying prices updated' : ''}`
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `businesses/${params.businessId}/purchases/${params.purchase.id}`);
  }
}

export async function updatePurchaseOrderStatus(params: {
  businessId: string;
  purchase: Purchase;
  status: PurchaseStatus;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  try {
    notifyPendingWrite(1);
    await updateDoc(doc(db, 'businesses', params.businessId, 'purchases', params.purchase.id), {
      status: params.status,
      updatedAt: serverTimestamp(),
    });
    await logAudit(
      params.businessId,
      params.actorUid,
      params.actorName,
      'PO_STATUS_CHANGED',
      'purchase',
      params.purchase.id,
      `${params.purchase.poNumber}: ${params.purchase.status} -> ${params.status}`
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `businesses/${params.businessId}/purchases/${params.purchase.id}`);
  }
}

export async function recordSupplierPayment(params: {
  businessId: string;
  supplier: Supplier;
  amount: number;
  method: 'cash' | 'mpesa' | 'bank';
  reference: string;
  notes: string;
  recordedBy: string;
  recordedByName: string;
}): Promise<{ payment: SupplierPayment; previousBalance: number; newBalance: number }> {
  const payId = generateId('spay');
  const voucherNumber = `PV-${Date.now().toString().slice(-6)}`;
  const previousBalance = Number(params.supplier.balanceOwed || 0);
  const newBalance = Math.max(0, Number((previousBalance - Number(params.amount)).toFixed(2)));

  const paymentDoc: Omit<SupplierPayment, 'createdAt'> = {
    id: payId,
    businessId: params.businessId,
    supplierId: params.supplier.id,
    supplierName: params.supplier.name.slice(0, 150),
    amount: Number(params.amount),
    method: params.method,
    reference: params.reference.slice(0, 60),
    notes: params.notes.slice(0, 240),
    voucherNumber,
    recordedBy: params.recordedBy,
    recordedByName: params.recordedByName.slice(0, 120),
  };

  const batch = writeBatch(db);
  batch.set(doc(db, 'businesses', params.businessId, 'supplierPayments', payId), {
    ...paymentDoc,
    createdAt: serverTimestamp(),
  });
  batch.update(doc(db, 'businesses', params.businessId, 'suppliers', params.supplier.id), {
    balanceOwed: newBalance,
    updatedAt: serverTimestamp(),
  });

  try {
    notifyPendingWrite(1);
    await batch.commit();
    await logAudit(
      params.businessId,
      params.recordedBy,
      params.recordedByName,
      'SUPPLIER_PAYMENT',
      'supplier',
      params.supplier.id,
      `Paid ${params.supplier.name} ${formatKES(Number(params.amount))} via ${params.method.toUpperCase()} (${voucherNumber}). Owed: ${formatKES(previousBalance)} -> ${formatKES(newBalance)}`
    );
    return {
      payment: { ...paymentDoc, createdAt: null },
      previousBalance,
      newBalance,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${params.businessId}/supplierPayments/${payId}`);
  }
}

export async function saveExpense(
  businessId: string,
  expense: Omit<Expense, 'id' | 'businessId' | 'createdAt' | 'updatedAt'> & { id?: string },
  actor?: { uid: string; name: string }
): Promise<string> {
  const id = expense.id || generateId('exp');
  try {
    notifyPendingWrite(1);
    if (expense.id) {
      await updateDoc(doc(db, 'businesses', businessId, 'expenses', id), {
        category: expense.category.slice(0, 80),
        amount: Number(expense.amount),
        date: expense.date.slice(0, 30),
        paymentMethod: expense.paymentMethod || 'cash',
        payee: (expense.payee || '').slice(0, 150),
        notes: expense.notes.slice(0, 400),
        receiptUrl: expense.receiptUrl.slice(0, 100000),
        updatedAt: serverTimestamp(),
      });
      if (actor) {
        await logAudit(
          businessId,
          actor.uid,
          actor.name,
          'EXPENSE_UPDATED',
          'expense',
          id,
          `Edited expense: ${expense.category} ${formatKES(Number(expense.amount))} (${expense.date})`
        );
      }
    } else {
      await setDoc(doc(db, 'businesses', businessId, 'expenses', id), {
        id,
        businessId,
        branchId: expense.branchId,
        category: expense.category.slice(0, 80),
        amount: Number(expense.amount),
        date: expense.date.slice(0, 30),
        paymentMethod: expense.paymentMethod || 'cash',
        payee: (expense.payee || '').slice(0, 150),
        supplierId: (expense.supplierId || '').slice(0, 128),
        recurringId: (expense.recurringId || '').slice(0, 128),
        notes: expense.notes.slice(0, 400),
        receiptUrl: expense.receiptUrl.slice(0, 100000),
        recordedBy: expense.recordedBy,
        recordedByName: expense.recordedByName.slice(0, 120),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${businessId}/expenses/${id}`);
  }
}

export async function deleteExpense(
  businessId: string,
  expenseId: string,
  actor?: { uid: string; name: string; summary: string }
): Promise<void> {
  try {
    notifyPendingWrite(1);
    await deleteDoc(doc(db, 'businesses', businessId, 'expenses', expenseId));
    if (actor) {
      await logAudit(
        businessId,
        actor.uid,
        actor.name,
        'EXPENSE_DELETED',
        'expense',
        expenseId,
        `Deleted expense: ${actor.summary}`
      );
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `businesses/${businessId}/expenses/${expenseId}`);
  }
}

export async function saveRecurringExpense(
  businessId: string,
  data: Omit<RecurringExpense, 'id' | 'businessId' | 'createdAt' | 'updatedAt'> & { id?: string }
): Promise<string> {
  const id = data.id || generateId('rec');
  try {
    notifyPendingWrite(1);
    if (data.id) {
      await updateDoc(doc(db, 'businesses', businessId, 'recurringExpenses', id), {
        branchId: data.branchId,
        category: data.category.slice(0, 80),
        amount: Number(data.amount),
        paymentMethod: data.paymentMethod,
        payee: data.payee.slice(0, 150),
        notes: data.notes.slice(0, 400),
        frequency: data.frequency,
        nextDueDate: data.nextDueDate.slice(0, 20),
        active: data.active,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'businesses', businessId, 'recurringExpenses', id), {
        ...data,
        id,
        businessId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${businessId}/recurringExpenses/${id}`);
  }
}

export async function deleteRecurringExpense(businessId: string, recurringId: string): Promise<void> {
  try {
    notifyPendingWrite(1);
    await deleteDoc(doc(db, 'businesses', businessId, 'recurringExpenses', recurringId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `businesses/${businessId}/recurringExpenses/${recurringId}`);
  }
}

function advanceDueDate(dateStr: string, frequency: 'weekly' | 'monthly'): string {
  const d = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) {
    const fallback = new Date();
    fallback.setDate(fallback.getDate() + (frequency === 'weekly' ? 7 : 30));
    return fallback.toISOString().slice(0, 10);
  }
  if (frequency === 'weekly') {
    d.setDate(d.getDate() + 7);
  } else {
    d.setMonth(d.getMonth() + 1);
  }
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export async function confirmRecurringExpense(params: {
  businessId: string;
  recurring: RecurringExpense;
  actorUid: string;
  actorName: string;
}): Promise<string> {
  const expId = generateId('exp');
  const today = new Date().toISOString().slice(0, 10);
  const nextDue = advanceDueDate(params.recurring.nextDueDate || today, params.recurring.frequency);

  const batch = writeBatch(db);
  batch.set(doc(db, 'businesses', params.businessId, 'expenses', expId), {
    id: expId,
    businessId: params.businessId,
    branchId: params.recurring.branchId,
    category: params.recurring.category.slice(0, 80),
    amount: Number(params.recurring.amount),
    date: today,
    paymentMethod: params.recurring.paymentMethod,
    payee: params.recurring.payee.slice(0, 150),
    supplierId: '',
    recurringId: params.recurring.id,
    notes: (params.recurring.notes || `Recurring (${params.recurring.frequency})`).slice(0, 400),
    receiptUrl: '',
    recordedBy: params.actorUid,
    recordedByName: params.actorName.slice(0, 120),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'businesses', params.businessId, 'recurringExpenses', params.recurring.id), {
    nextDueDate: nextDue,
    lastPostedDate: today,
    updatedAt: serverTimestamp(),
  });

  try {
    notifyPendingWrite(1);
    await batch.commit();
    await logAudit(
      params.businessId,
      params.actorUid,
      params.actorName,
      'RECURRING_EXPENSE_POSTED',
      'expense',
      expId,
      `Posted recurring ${params.recurring.category} (${formatKES(params.recurring.amount)}) -> next due ${nextDue}`
    );
    return expId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${params.businessId}/expenses/${expId}`);
  }
}

export async function saveCyberStation(
  businessId: string,
  station: Omit<CyberStation, 'id' | 'businessId' | 'createdAt' | 'updatedAt'> & { id?: string }
): Promise<string> {
  const id = station.id || generateId('pc');
  try {
    notifyPendingWrite(1);
    if (station.id) {
      await updateDoc(doc(db, 'businesses', businessId, 'cyberStations', id), {
        name: station.name.slice(0, 60),
        status: station.status,
        ratePerHour: Number(station.ratePerHour),
        minCharge: Number(station.minCharge),
        currentSessionId: station.currentSessionId,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'businesses', businessId, 'cyberStations', id), {
        ...station,
        id,
        businessId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${businessId}/cyberStations/${id}`);
  }
}

export async function saveCyberService(
  businessId: string,
  service: Omit<CyberService, 'id' | 'businessId' | 'createdAt' | 'updatedAt'> & { id?: string }
): Promise<string> {
  const id = service.id || generateId('srv');
  try {
    notifyPendingWrite(1);
    if (service.id) {
      await updateDoc(doc(db, 'businesses', businessId, 'services', id), {
        name: service.name.slice(0, 120),
        category: service.category.slice(0, 80),
        price: Number(service.price),
        unit: service.unit.slice(0, 30),
        active: service.active,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'businesses', businessId, 'services', id), {
        ...service,
        id,
        businessId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${businessId}/services/${id}`);
  }
}

export async function startCyberSession(params: {
  businessId: string;
  station: CyberStation;
  session: Omit<CyberSession, 'id' | 'businessId' | 'createdAt' | 'updatedAt'>;
}): Promise<string> {
  const sessionId = generateId('csess');
  const batch = writeBatch(db);
  batch.set(doc(db, 'businesses', params.businessId, 'cyberSessions', sessionId), {
    ...params.session,
    id: sessionId,
    businessId: params.businessId,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'businesses', params.businessId, 'cyberStations', params.station.id), {
    status: 'in_use',
    currentSessionId: sessionId,
    updatedAt: serverTimestamp(),
  });

  try {
    notifyPendingWrite(1);
    await batch.commit();
    return sessionId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${params.businessId}/cyberSessions/${sessionId}`);
  }
}

export async function updateCyberSessionServices(
  businessId: string,
  session: CyberSession
): Promise<void> {
  try {
    notifyPendingWrite(1);
    await updateDoc(doc(db, 'businesses', businessId, 'cyberSessions', session.id), {
      services: session.services,
      servicesTotal: session.servicesTotal,
      totalCost: session.timeCost + session.servicesTotal,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `businesses/${businessId}/cyberSessions/${session.id}`);
  }
}

export async function endAndPayCyberSession(params: {
  businessId: string;
  stationId: string;
  session: CyberSession;
  sale: Omit<Sale, 'createdAt' | 'updatedAt'>;
}): Promise<void> {
  const batch = writeBatch(db);
  batch.update(doc(db, 'businesses', params.businessId, 'cyberSessions', params.session.id), {
    endedAt: params.session.endedAt,
    durationMinutes: params.session.durationMinutes,
    timeCost: params.session.timeCost,
    services: params.session.services,
    servicesTotal: params.session.servicesTotal,
    totalCost: params.session.totalCost,
    status: 'paid',
    saleId: params.sale.id,
    updatedAt: serverTimestamp(),
  });

  batch.update(doc(db, 'businesses', params.businessId, 'cyberStations', params.stationId), {
    status: 'free',
    currentSessionId: '',
    updatedAt: serverTimestamp(),
  });

  batch.set(doc(db, 'businesses', params.businessId, 'sales', params.sale.id), {
    ...params.sale,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    notifyPendingWrite(1);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${params.businessId}/cyberSessions/${params.session.id}`);
  }
}

export async function saveStaffMember(params: {
  businessId: string;
  businessName: string;
  uid?: string;
  name: string;
  email: string;
  phone: string;
  role: 'manager' | 'attendant';
  branchId: string;
  active: boolean;
  permissions: StaffPermissions;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  try {
    if (params.uid) {
      const memberRef = doc(db, 'businesses', params.businessId, 'members', params.uid);
      const existing = await getDoc(memberRef);
      if (existing.exists()) {
        await updateDoc(memberRef, {
          name: params.name.slice(0, 120),
          phone: params.phone.slice(0, 30),
          role: params.role,
          active: params.active,
          branchId: params.branchId,
          permissions: params.permissions,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(memberRef, {
          uid: params.uid,
          businessId: params.businessId,
          name: params.name.slice(0, 120),
          email: params.email.slice(0, 200),
          phone: params.phone.slice(0, 30),
          role: params.role,
          active: params.active,
          branchId: params.branchId,
          permissions: params.permissions,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await logAudit(
        params.businessId,
        params.actorUid,
        params.actorName,
        'STAFF_UPDATE',
        'member',
        params.uid,
        `${params.name} (${params.role}, active=${params.active})`
      );
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${params.businessId}/members`);
  }
}

export async function createStaffInvite(params: {
  businessId: string;
  businessName: string;
  email: string;
  name: string;
  phone: string;
  role: 'manager' | 'attendant';
  branchId: string;
  permissions: StaffPermissions;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const lowerEmail = normalizeEmail(params.email).slice(0, 200);
  const batch = writeBatch(db);
  batch.set(doc(db, 'businesses', params.businessId, 'invites', lowerEmail), {
    id: lowerEmail,
    businessId: params.businessId,
    businessName: params.businessName.slice(0, 150),
    email: lowerEmail,
    name: params.name.slice(0, 120),
    phone: params.phone.slice(0, 30),
    role: params.role,
    branchId: params.branchId,
    permissions: params.permissions,
    status: 'pending',
    acceptedByUid: '',
    acceptedAt: '',
    createdBy: params.actorUid,
    createdAt: serverTimestamp(),
  });
  batch.set(doc(db, 'inviteLookup', lowerEmail), {
    email: lowerEmail,
    businessId: params.businessId,
    businessName: params.businessName.slice(0, 150),
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    await logAudit(
      params.businessId,
      params.actorUid,
      params.actorName,
      'STAFF_INVITE',
      'invite',
      lowerEmail,
      `Invited ${lowerEmail} as ${params.role}`
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `businesses/${params.businessId}/invites/${lowerEmail}`);
  }
}

export async function revokeStaffInvite(params: {
  businessId: string;
  inviteEmail: string;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const lowerEmail = normalizeEmail(params.inviteEmail);
  const batch = writeBatch(db);
  batch.delete(doc(db, 'businesses', params.businessId, 'invites', lowerEmail));
  batch.delete(doc(db, 'inviteLookup', lowerEmail));
  try {
    await batch.commit();
    await logAudit(
      params.businessId,
      params.actorUid,
      params.actorName,
      'STAFF_INVITE_REVOKED',
      'invite',
      lowerEmail,
      `Revoked invite for ${lowerEmail}`
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `businesses/${params.businessId}/invites/${lowerEmail}`);
  }
}

export async function removeStaffMember(params: {
  businessId: string;
  memberUid: string;
  memberName: string;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  try {
    await deleteDoc(doc(db, 'businesses', params.businessId, 'members', params.memberUid));
    await logAudit(
      params.businessId,
      params.actorUid,
      params.actorName,
      'STAFF_REMOVED',
      'member',
      params.memberUid,
      `Removed staff member ${params.memberName}`
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `businesses/${params.businessId}/members/${params.memberUid}`);
  }
}

export async function clockInStaff(params: {
  businessId: string;
  branchId: string;
  uid: string;
  staffName: string;
  notes?: string;
}): Promise<string> {
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  try {
    const existingSnap = await getDocs(
      query(collection(db, 'businesses', params.businessId, 'attendance'), where('uid', '==', params.uid), limit(25))
    );
    if (existingSnap.docs.some((d) => {
      const r = d.data() as AttendanceRecord;
      return r.date === today && !r.clockOut;
    })) {
      throw new Error('You are already clocked in for an open shift today. Please clock out first.');
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('already clocked in')) throw err;
  }

  const id = generateId('att');
  try {
    notifyPendingWrite(1);
    await setDoc(doc(db, 'businesses', params.businessId, 'attendance', id), {
      id,
      businessId: params.businessId,
      branchId: params.branchId,
      uid: params.uid,
      staffName: params.staffName.slice(0, 120),
      date: today,
      clockIn: now.toISOString(),
      clockOut: '',
      notes: (params.notes || '').slice(0, 240),
      editedBy: '',
      editedByName: '',
      editReason: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `businesses/${params.businessId}/attendance/${id}`);
  }
}

export async function clockOutStaff(businessId: string, recordId: string): Promise<void> {
  try {
    notifyPendingWrite(1);
    await updateDoc(doc(db, 'businesses', businessId, 'attendance', recordId), {
      clockOut: new Date().toISOString(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `businesses/${businessId}/attendance/${recordId}`);
  }
}

export async function correctAttendanceRecord(params: {
  businessId: string;
  record: AttendanceRecord;
  clockIn: string;
  clockOut: string;
  notes: string;
  editReason: string;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  try {
    notifyPendingWrite(1);
    await updateDoc(doc(db, 'businesses', params.businessId, 'attendance', params.record.id), {
      clockIn: params.clockIn.slice(0, 40),
      clockOut: params.clockOut.slice(0, 40),
      notes: params.notes.slice(0, 240),
      editedBy: params.actorUid,
      editedByName: params.actorName.slice(0, 120),
      editReason: params.editReason.slice(0, 240),
      updatedAt: serverTimestamp(),
    });
    await logAudit(
      params.businessId,
      params.actorUid,
      params.actorName,
      'ATTENDANCE_CORRECTED',
      'attendance',
      params.record.id,
      `Corrected ${params.record.staffName} (${params.record.date}): ${params.editReason}`
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `businesses/${params.businessId}/attendance/${params.record.id}`);
  }
}

export async function saveStaffHRProfile(params: {
  businessId: string;
  profile: Omit<StaffHRProfile, 'businessId' | 'createdAt' | 'updatedAt'>;
  hasExisting: boolean;
}): Promise<void> {
  const path = `businesses/${params.businessId}/staffHR/${params.profile.uid}`;
  try {
    notifyPendingWrite(1);
    const ref = doc(db, 'businesses', params.businessId, 'staffHR', params.profile.uid);
    if (params.hasExisting) {
      await updateDoc(ref, {
        branchId: params.profile.branchId,
        idNumber: params.profile.idNumber.slice(0, 40),
        payType: params.profile.payType,
        payRate: Math.max(0, Number(params.profile.payRate)),
        startDate: params.profile.startDate.slice(0, 20),
        notes: params.profile.notes.slice(0, 300),
        updatedBy: params.profile.updatedBy,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ...params.profile,
        businessId: params.businessId,
        idNumber: params.profile.idNumber.slice(0, 40),
        payRate: Math.max(0, Number(params.profile.payRate)),
        startDate: params.profile.startDate.slice(0, 20),
        notes: params.profile.notes.slice(0, 300),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function saveBranchSchedule(params: {
  businessId: string;
  branchId: string;
  shifts: ScheduleRow[];
  updatedBy: string;
  hasExisting: boolean;
}): Promise<void> {
  const path = `businesses/${params.businessId}/staffSchedules/${params.branchId}`;
  try {
    notifyPendingWrite(1);
    const ref = doc(db, 'businesses', params.businessId, 'staffSchedules', params.branchId);
    if (params.hasExisting) {
      await updateDoc(ref, {
        shifts: params.shifts,
        updatedBy: params.updatedBy,
        updatedAt: serverTimestamp(),
      });
    } else {
      const payload: Omit<BranchSchedule, 'createdAt' | 'updatedAt'> = {
        id: params.branchId,
        businessId: params.businessId,
        branchId: params.branchId,
        shifts: params.shifts,
        updatedBy: params.updatedBy,
      };
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function savePayrollNote(params: {
  businessId: string;
  note: Omit<PayrollNote, 'id' | 'businessId' | 'createdAt'>;
}): Promise<string> {
  const id = generateId('payn');
  try {
    notifyPendingWrite(1);
    await setDoc(doc(db, 'businesses', params.businessId, 'payrollNotes', id), {
      ...params.note,
      id,
      businessId: params.businessId,
      notes: params.note.notes.slice(0, 240),
      recordedByName: params.note.recordedByName.slice(0, 120),
      createdAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `businesses/${params.businessId}/payrollNotes/${id}`);
  }
}

export async function deletePayrollNote(businessId: string, noteId: string): Promise<void> {
  try {
    notifyPendingWrite(1);
    await deleteDoc(doc(db, 'businesses', businessId, 'payrollNotes', noteId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `businesses/${businessId}/payrollNotes/${noteId}`);
  }
}

export async function markPayrollPaid(params: {
  businessId: string;
  branchId: string;
  uid: string;
  staffName: string;
  month: string;
  amount: number;
  paymentMethod: 'cash' | 'mpesa' | 'bank';
  actorUid: string;
  actorName: string;
  existingNotes: PayrollNote[];
}): Promise<string> {
  if (
    params.existingNotes.some(
      (n) => n.uid === params.uid && n.month === params.month && n.type === 'salary_paid'
    )
  ) {
    throw new Error(`Salary for ${params.staffName} (${params.month}) is already marked paid.`);
  }

  const noteId = generateId('payn');
  const expId = generateId('exp');
  const today = new Date().toISOString().slice(0, 10);

  const batch = writeBatch(db);
  batch.set(doc(db, 'businesses', params.businessId, 'expenses', expId), {
    id: expId,
    businessId: params.businessId,
    branchId: params.branchId,
    category: 'Salaries',
    amount: Math.max(1, Number(params.amount)),
    date: today,
    paymentMethod: params.paymentMethod,
    payee: params.staffName.slice(0, 150),
    supplierId: '',
    recurringId: '',
    notes: `Salary payment for ${params.staffName} (${params.month})`.slice(0, 400),
    receiptUrl: '',
    recordedBy: params.actorUid,
    recordedByName: params.actorName.slice(0, 120),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'businesses', params.businessId, 'payrollNotes', noteId), {
    id: noteId,
    businessId: params.businessId,
    uid: params.uid,
    staffName: params.staffName.slice(0, 120),
    month: params.month.slice(0, 10),
    type: 'salary_paid',
    amount: Math.max(1, Number(params.amount)),
    notes: `Paid via ${params.paymentMethod.toUpperCase()}`,
    expenseId: expId,
    recordedBy: params.actorUid,
    recordedByName: params.actorName.slice(0, 120),
    createdAt: serverTimestamp(),
  });

  try {
    notifyPendingWrite(1);
    await batch.commit();
    await logAudit(
      params.businessId,
      params.actorUid,
      params.actorName,
      'SALARY_PAID',
      'payrollNote',
      noteId,
      `Marked salary paid for ${params.staffName} (${params.month}): ${formatKES(params.amount)} via ${params.paymentMethod.toUpperCase()}`
    );
    return expId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${params.businessId}/payrollNotes/${noteId}`);
  }
}

export async function submitMpesaPayment(params: {
  businessId: string;
  businessName: string;
  ownerEmail: string;
  ownerPhone: string;
  submittedBy: string;
  mpesaTransactionCode: string;
  phoneUsed: string;
  amount: number;
  notes: string;
}): Promise<string> {
  const code = params.mpesaTransactionCode.trim().toUpperCase();
  const normalizedPhone = normalizeKenyanPhone(params.phoneUsed) || params.phoneUsed.trim();
  const codeRef = doc(db, 'paymentCodes', code);
  try {
    const existingCode = await getDoc(codeRef);
    if (existingCode.exists()) {
      throw new Error('This M-Pesa transaction code has already been submitted. Each code can only be used once.');
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes('already been submitted')) {
      throw err;
    }
    // Continue to batch where rules enforce uniqueness atomically
  }

  const paymentId = generateId('pay');
  const batch = writeBatch(db);
  batch.set(codeRef, {
    code,
    businessId: params.businessId,
    paymentId,
    createdAt: serverTimestamp(),
  });
  batch.set(doc(db, 'payments', paymentId), {
    id: paymentId,
    businessId: params.businessId,
    businessName: params.businessName.slice(0, 150),
    ownerEmail: params.ownerEmail.slice(0, 200),
    ownerPhone: params.ownerPhone.slice(0, 30),
    amount: Math.max(MONTHLY_PRICE_KES, Number(params.amount)),
    mpesaTransactionCode: code,
    phoneUsed: normalizedPhone.slice(0, 30),
    submittedAt: serverTimestamp(),
    submittedBy: params.submittedBy,
    status: 'pending',
    approvedBy: '',
    approvedAt: '',
    notes: params.notes.slice(0, 300),
  });

  try {
    await batch.commit();
    return paymentId;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('already-exists') || msg.includes('permission-denied')) {
      throw new Error('This M-Pesa transaction code has already been submitted. Each code can only be used once.');
    }
    handleFirestoreError(err, OperationType.CREATE, `payments/${paymentId}`);
  }
}

// ============================================================================
// SUPER ADMIN ACTIONS
// ============================================================================
export async function ensureSuperAdminRecord(uid: string, email: string, name: string): Promise<void> {
  const adminRef = doc(db, 'admins', uid);
  try {
    const snap = await getDoc(adminRef);
    if (!snap.exists()) {
      await setDoc(adminRef, {
        uid,
        email: email.slice(0, 200),
        name: (name || 'Super Admin').slice(0, 120),
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `admins/${uid}`);
  }
}

export async function adminApprovePayment(params: {
  payment: SubscriptionPayment;
  adminUid: string;
  adminName: string;
  notes?: string;
}): Promise<void> {
  const subRef = doc(db, 'businesses', params.payment.businessId, 'subscription', 'current');
  const subSnap = await getDoc(subRef);
  const nowMs = Date.now();
  let baseStartMs = nowMs;
  if (subSnap.exists()) {
    const subData = subSnap.data() as SubscriptionDoc;
    const prevEndMs = subData.currentPeriodEnd?.toMillis?.() ?? 0;
    if (subData.status === 'active' && prevEndMs > nowMs) {
      baseStartMs = prevEndMs;
    }
  }
  const newEndMs = baseStartMs + 30 * 24 * 60 * 60 * 1000;

  const batch = writeBatch(db);
  batch.update(doc(db, 'payments', params.payment.id), {
    status: 'approved',
    approvedBy: params.adminUid,
    approvedAt: new Date().toISOString(),
    notes: (params.notes ?? params.payment.notes ?? '').slice(0, 300),
  });
  batch.update(subRef, {
    status: 'active',
    currentPeriodStart: Timestamp.fromMillis(nowMs),
    currentPeriodEnd: Timestamp.fromMillis(newEndMs),
    manualLocked: false,
    updatedAt: serverTimestamp(),
    updatedBy: params.adminUid,
  });

  try {
    await batch.commit();
    await logAudit(
      params.payment.businessId,
      params.adminUid,
      params.adminName,
      'PAYMENT_APPROVED',
      'payment',
      params.payment.id,
      `Approved M-Pesa ${params.payment.mpesaTransactionCode} (${formatKES(params.payment.amount)})`
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `payments/${params.payment.id}`);
  }
}

export async function adminRejectPayment(params: {
  payment: SubscriptionPayment;
  adminUid: string;
  adminName: string;
  notes: string;
}): Promise<void> {
  try {
    await updateDoc(doc(db, 'payments', params.payment.id), {
      status: 'rejected',
      approvedBy: params.adminUid,
      approvedAt: new Date().toISOString(),
      notes: params.notes.slice(0, 300),
    });
    await logAudit(
      params.payment.businessId,
      params.adminUid,
      params.adminName,
      'PAYMENT_REJECTED',
      'payment',
      params.payment.id,
      `Rejected M-Pesa ${params.payment.mpesaTransactionCode}: ${params.notes}`
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `payments/${params.payment.id}`);
  }
}

export async function adminUpdateSubscription(params: {
  businessId: string;
  adminUid: string;
  adminName: string;
  updates: Partial<Pick<SubscriptionDoc, 'status' | 'trialEndsAt' | 'currentPeriodStart' | 'currentPeriodEnd' | 'manualLocked'>>;
  auditAction: string;
  auditDetails: string;
}): Promise<void> {
  try {
    await updateDoc(doc(db, 'businesses', params.businessId, 'subscription', 'current'), {
      ...params.updates,
      updatedAt: serverTimestamp(),
      updatedBy: params.adminUid,
    });
    await logAudit(
      params.businessId,
      params.adminUid,
      params.adminName,
      params.auditAction,
      'subscription',
      'current',
      params.auditDetails
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `businesses/${params.businessId}/subscription/current`);
  }
}

function formatKES(n: number): string {
  return `KES ${n.toLocaleString('en-KE')}`;
}

export async function fetchAllBusinessesForAdmin(): Promise<
  Array<{ business: Business; subscription: SubscriptionDoc | null }>
> {
  try {
    const bizSnap = await getDocs(query(collection(db, 'businesses'), limit(200)));
    const results: Array<{ business: Business; subscription: SubscriptionDoc | null }> = [];
    for (const bDoc of bizSnap.docs) {
      const business = bDoc.data() as Business;
      let subscription: SubscriptionDoc | null = null;
      try {
        const subSnap = await getDoc(doc(db, 'businesses', business.id, 'subscription', 'current'));
        if (subSnap.exists()) {
          subscription = subSnap.data() as SubscriptionDoc;
        }
      } catch {
        // ignore missing sub
      }
      results.push({ business, subscription });
    }
    return results;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'businesses');
  }
}

// ============================================================================
// CASHIER SHIFTS (SUPERMARKET) & CYBER SERVICE PRESETS
// ============================================================================
export async function openCashierShift(params: {
  businessId: string;
  branchId: string;
  cashierUid: string;
  cashierName: string;
  openingFloat: number;
  notes?: string;
}): Promise<string> {
  const id = generateId('shift');
  try {
    notifyPendingWrite(1);
    await setDoc(doc(db, 'businesses', params.businessId, 'cashierShifts', id), {
      id,
      businessId: params.businessId,
      branchId: params.branchId,
      cashierUid: params.cashierUid,
      cashierName: params.cashierName.slice(0, 120),
      openingFloat: Math.max(0, Number(params.openingFloat)),
      closingCashCount: 0,
      expectedCash: Math.max(0, Number(params.openingFloat)),
      cashSalesTotal: 0,
      mpesaSalesTotal: 0,
      cardSalesTotal: 0,
      salesCount: 0,
      variance: 0,
      status: 'open',
      notes: (params.notes || '').slice(0, 240),
      openedAt: new Date().toISOString(),
      closedAt: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `businesses/${params.businessId}/cashierShifts/${id}`);
  }
}

export async function closeCashierShift(params: {
  businessId: string;
  shift: CashierShift;
  closingCashCount: number;
  cashSalesTotal: number;
  mpesaSalesTotal: number;
  cardSalesTotal: number;
  salesCount: number;
  notes?: string;
}): Promise<void> {
  const expectedCash = Number(params.shift.openingFloat) + Number(params.cashSalesTotal);
  const variance = Number(params.closingCashCount) - expectedCash;
  try {
    notifyPendingWrite(1);
    await updateDoc(doc(db, 'businesses', params.businessId, 'cashierShifts', params.shift.id), {
      closingCashCount: Number(params.closingCashCount),
      expectedCash,
      cashSalesTotal: Number(params.cashSalesTotal),
      mpesaSalesTotal: Number(params.mpesaSalesTotal),
      cardSalesTotal: Number(params.cardSalesTotal),
      salesCount: Number(params.salesCount),
      variance,
      status: 'closed',
      notes: (params.notes ?? params.shift.notes ?? '').slice(0, 240),
      closedAt: new Date().toISOString(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `businesses/${params.businessId}/cashierShifts/${params.shift.id}`);
  }
}

export const KENYAN_CYBER_DEFAULT_SERVICES = [
  { id: 'cyber_srv_bw', name: 'B/W Printing', category: 'Printing', price: 10, unit: 'page' },
  { id: 'cyber_srv_clr', name: 'Colour Printing', category: 'Printing', price: 30, unit: 'page' },
  { id: 'cyber_srv_copy', name: 'Photocopy', category: 'Copying', price: 5, unit: 'page' },
  { id: 'cyber_srv_scan', name: 'Document Scanning', category: 'Scanning', price: 20, unit: 'page' },
  { id: 'cyber_srv_type', name: 'Typing & Editing', category: 'Typing', price: 30, unit: 'page' },
  { id: 'cyber_srv_pass', name: 'Passport Photos (4 pcs)', category: 'Photography', price: 150, unit: 'set' },
  { id: 'cyber_srv_lam', name: 'Lamination A4', category: 'Finishing', price: 50, unit: 'page' },
  { id: 'cyber_srv_bind', name: 'Spiral Binding', category: 'Finishing', price: 80, unit: 'book' },
  { id: 'cyber_srv_cv', name: 'CV Writing & Formatting', category: 'Documents', price: 300, unit: 'service' },
  { id: 'cyber_srv_ecitizen', name: 'eCitizen Service', category: 'Government', price: 150, unit: 'service' },
  { id: 'cyber_srv_kra', name: 'KRA PIN / iTax Returns', category: 'Government', price: 150, unit: 'service' },
  { id: 'cyber_srv_sha', name: 'SHA Registration / Update', category: 'Government', price: 150, unit: 'service' },
  { id: 'cyber_srv_ntsa', name: 'NTSA TIMS / DL Application', category: 'Government', price: 200, unit: 'service' },
  { id: 'cyber_srv_helb', name: 'HELB Application', category: 'Government', price: 200, unit: 'service' },
  { id: 'cyber_srv_kuccps', name: 'KUCCPS Placement', category: 'Government', price: 250, unit: 'service' },
];

export async function seedDefaultCyberServices(businessId: string): Promise<void> {
  const batch = writeBatch(db);
  for (const s of KENYAN_CYBER_DEFAULT_SERVICES) {
    batch.set(doc(db, 'businesses', businessId, 'services', s.id), {
      ...s,
      businessId,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }
  try {
    notifyPendingWrite(1);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${businessId}/services`);
  }
}

// ============================================================================
// OPTIONAL DEMO DATA SEED & CLEAR (TAILORED BY BUSINESS TYPE)
// ============================================================================
export async function seedSampleBusinessData(params: {
  businessId: string;
  branchId: string;
  businessType: BusinessType;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const batch = writeBatch(db);

  const soonDate = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const laterDate = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  const shopProducts = [
    { id: 'demo_prod_1', name: 'Jogoo Maize Meal 2kg', sku: 'JOG-2KG', barcode: '6161100010011', category: 'Groceries', buyingPrice: 145, sellingPrice: 185, stockQty: 42, reorderLevel: 10, unit: 'pack', expiryDate: laterDate },
    { id: 'demo_prod_2', name: 'Brookside Fresh Milk 500ml', sku: 'BRK-500', barcode: '6161100020027', category: 'Dairy', buyingPrice: 52, sellingPrice: 65, stockQty: 28, reorderLevel: 12, unit: 'pcs', expiryDate: soonDate },
    { id: 'demo_prod_3', name: 'Elianto Cooking Oil 1L', sku: 'ELI-1L', barcode: '6161100030033', category: 'Cooking', buyingPrice: 280, sellingPrice: 340, stockQty: 18, reorderLevel: 6, unit: 'litre', expiryDate: laterDate },
    { id: 'demo_prod_4', name: 'Kabras Sugar 2kg', sku: 'KAB-2KG', barcode: '6161100040049', category: 'Groceries', buyingPrice: 270, sellingPrice: 330, stockQty: 24, reorderLevel: 8, unit: 'pack', expiryDate: laterDate },
    { id: 'demo_prod_5', name: 'Coca-Cola Soda 500ml', sku: 'COK-500', barcode: '6161100060061', category: 'Beverages', buyingPrice: 55, sellingPrice: 75, stockQty: 36, reorderLevel: 12, unit: 'pcs', expiryDate: laterDate },
    { id: 'demo_prod_6', name: 'Geisha Bathing Soap 225g', sku: 'GEI-225', barcode: '6161100070078', category: 'Toiletries', buyingPrice: 95, sellingPrice: 130, stockQty: 4, reorderLevel: 6, unit: 'pcs', expiryDate: '' },
  ];

  const supermarketProducts = [
    ...shopProducts,
    { id: 'demo_prod_7', name: 'Fresh Sukuma / Tomatoes (Weighed)', sku: 'PRO-KG1', barcode: '2001001000012', category: 'Fresh Produce', buyingPrice: 80, sellingPrice: 130, stockQty: 35.5, reorderLevel: 8, unit: 'kg', expiryDate: soonDate },
    { id: 'demo_prod_8', name: 'Pishori Rice Basmati (Loose)', sku: 'RIC-KG1', barcode: '2001001000029', category: 'Groceries', buyingPrice: 165, sellingPrice: 220, stockQty: 60, reorderLevel: 15, unit: 'kg', expiryDate: laterDate },
    { id: 'demo_prod_9', name: 'Festive White Bread 400g', sku: 'BRD-400', barcode: '6161100080085', category: 'Dairy & Bakery', buyingPrice: 52, sellingPrice: 65, stockQty: 19, reorderLevel: 10, unit: 'pcs', expiryDate: soonDate },
    { id: 'demo_prod_10', name: 'Ariel Washing Powder 1kg', sku: 'ARI-1KG', barcode: '6161100090092', category: 'Household', buyingPrice: 310, sellingPrice: 390, stockQty: 14, reorderLevel: 5, unit: 'pack', expiryDate: '' },
  ];

  const cyberProducts = [
    { id: 'demo_prod_1', name: 'A4 Exercise Book 200 Pages', sku: 'EXB-200', barcode: '6161100040049', category: 'Stationery', buyingPrice: 65, sellingPrice: 100, stockQty: 45, reorderLevel: 12, unit: 'pcs', expiryDate: '' },
    { id: 'demo_prod_2', name: 'SanDisk USB Flash Drive 16GB', sku: 'USB-16G', barcode: '6161100050055', category: 'Accessories', buyingPrice: 450, sellingPrice: 700, stockQty: 9, reorderLevel: 3, unit: 'pcs', expiryDate: '' },
    { id: 'demo_prod_3', name: 'Brown A4 Envelopes (Pack of 10)', sku: 'ENV-A4', barcode: '6161100091112', category: 'Stationery', buyingPrice: 80, sellingPrice: 150, stockQty: 20, reorderLevel: 5, unit: 'pack', expiryDate: '' },
    { id: 'demo_prod_4', name: 'BIC Ball Pen Blue', sku: 'BIC-BLU', barcode: '6161100092228', category: 'Stationery', buyingPrice: 15, sellingPrice: 25, stockQty: 80, reorderLevel: 20, unit: 'pcs', expiryDate: '' },
    { id: 'demo_prod_5', name: 'Safaricom / Airtel Airtime Scratch 100', sku: 'AIR-100', barcode: '6161100093334', category: 'Airtime & Bundles', buyingPrice: 95, sellingPrice: 100, stockQty: 25, reorderLevel: 5, unit: 'pcs', expiryDate: '' },
  ];

  const chosenProducts =
    params.businessType === 'supermarket'
      ? supermarketProducts
      : params.businessType === 'cyber'
      ? cyberProducts
      : shopProducts;

  for (const p of chosenProducts) {
    batch.set(doc(db, 'businesses', params.businessId, 'products', p.id), {
      ...p,
      businessId: params.businessId,
      branchId: params.branchId,
      supplierId: '',
      imageUrl: '',
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  if (params.businessType === 'cyber') {
    for (const s of KENYAN_CYBER_DEFAULT_SERVICES) {
      batch.set(doc(db, 'businesses', params.businessId, 'services', s.id), {
        ...s,
        businessId: params.businessId,
        active: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }

  // Stage 2 demo Customers, Suppliers & Expenses
  const today = new Date().toISOString().slice(0, 10);
  const pastDue = new Date(Date.now() - 10 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const nextDue = new Date(Date.now() + 14 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  const demoCustomers = [
    {
      id: 'demo_cust_1',
      name: 'Wanjiku Kamau',
      phone: '+254712345601',
      email: 'wanjiku@example.co.ke',
      address: 'Kasarani, Nairobi',
      notes: 'Regular household shopper',
      creditLimit: 5000,
      loyaltyPoints: 45,
      totalSpent: 14500,
      creditBalance: 1200,
      creditDueDate: pastDue,
      lastCreditSaleAt: pastDue,
    },
    {
      id: 'demo_cust_2',
      name: 'Brian Ochieng',
      phone: '+254722345602',
      email: '',
      address: 'CBD Stage',
      notes: 'Wholesale buyer',
      creditLimit: 10000,
      loyaltyPoints: 120,
      totalSpent: 32000,
      creditBalance: 2500,
      creditDueDate: nextDue,
      lastCreditSaleAt: today,
    },
    {
      id: 'demo_cust_3',
      name: 'Faith Muthoni',
      phone: '+254733345603',
      email: '',
      address: 'Ruaka',
      notes: 'Cash / M-Pesa customer',
      creditLimit: 2000,
      loyaltyPoints: 18,
      totalSpent: 4800,
      creditBalance: 0,
      creditDueDate: '',
      lastCreditSaleAt: '',
    },
  ];
  for (const c of demoCustomers) {
    batch.set(doc(db, 'businesses', params.businessId, 'customers', c.id), {
      ...c,
      businessId: params.businessId,
      branchId: params.branchId,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  const demoSuppliers = [
    {
      id: 'demo_sup_1',
      name: 'Nairobi Wholesale Distributors',
      contactPerson: 'Peter Mwangi',
      phone: '+254720112233',
      email: 'orders@nairobiwholesale.co.ke',
      location: 'Industrial Area, Nairobi',
      productsSupplied: 'Maize meal, Sugar, Cooking oil',
      paymentTerms: '14 Days Credit',
      notes: 'Delivers Tuesdays & Fridays',
      balanceOwed: 12500,
    },
    {
      id: 'demo_sup_2',
      name: 'Rift Dairy & Beverages Ltd',
      contactPerson: 'Grace Chebet',
      phone: '+254711998877',
      email: '',
      location: 'Nakuru / Nairobi Depot',
      productsSupplied: 'Milk, Bread, Sodas',
      paymentTerms: 'Cash on Delivery / 7 Days',
      notes: 'Early morning deliveries',
      balanceOwed: 0,
    },
  ];
  for (const s of demoSuppliers) {
    batch.set(doc(db, 'businesses', params.businessId, 'suppliers', s.id), {
      ...s,
      businessId: params.businessId,
      active: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  const demoExpenses = [
    {
      id: 'demo_exp_1',
      category: 'Electricity',
      amount: 1500,
      date: today,
      paymentMethod: 'mpesa',
      payee: 'Kenya Power (KPLC Tokens)',
      notes: 'Shop meter prepaid tokens',
    },
    {
      id: 'demo_exp_2',
      category: 'Internet/Data',
      amount: 2500,
      date: today,
      paymentMethod: 'mpesa',
      payee: 'Safaricom Fibre',
      notes: 'Monthly business internet',
    },
    {
      id: 'demo_exp_3',
      category: 'Transport',
      amount: 450,
      date: today,
      paymentMethod: 'cash',
      payee: 'Boda Boda Delivery',
      notes: 'Stock pickup from wholesale market',
    },
  ];
  for (const ex of demoExpenses) {
    batch.set(doc(db, 'businesses', params.businessId, 'expenses', ex.id), {
      ...ex,
      businessId: params.businessId,
      branchId: params.branchId,
      supplierId: '',
      recurringId: '',
      receiptUrl: '',
      recordedBy: params.actorUid,
      recordedByName: params.actorName.slice(0, 120),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    notifyPendingWrite(1);
    await batch.commit();
    await logAudit(
      params.businessId,
      params.actorUid,
      params.actorName,
      'DEMO_SEED',
      'business',
      params.businessId,
      `Loaded sample ${params.businessType} catalog, customers, suppliers & expenses`
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `businesses/${params.businessId}`);
  }
}

export async function clearSampleBusinessData(businessId: string): Promise<void> {
  const batch = writeBatch(db);
  for (let i = 1; i <= 10; i++) {
    batch.delete(doc(db, 'businesses', businessId, 'products', `demo_prod_${i}`));
    batch.delete(doc(db, 'businesses', businessId, 'services', `demo_srv_${i}`));
    batch.delete(doc(db, 'businesses', businessId, 'customers', `demo_cust_${i}`));
    batch.delete(doc(db, 'businesses', businessId, 'suppliers', `demo_sup_${i}`));
    batch.delete(doc(db, 'businesses', businessId, 'expenses', `demo_exp_${i}`));
  }
  for (const s of KENYAN_CYBER_DEFAULT_SERVICES) {
    batch.delete(doc(db, 'businesses', businessId, 'services', s.id));
  }
  try {
    notifyPendingWrite(1);
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `businesses/${businessId}`);
  }
}

export async function exportBusinessSnapshot(businessId: string): Promise<Record<string, unknown[]>> {
  const colNames = [
    'branches',
    'products',
    'sales',
    'saleItems',
    'stockMovements',
    'cashierShifts',
    'services',
    'customers',
    'debtPayments',
    'suppliers',
    'purchases',
    'supplierPayments',
    'expenses',
    'recurringExpenses',
    'attendance',
    'staffHR',
    'staffSchedules',
    'payrollNotes',
  ];
  const out: Record<string, unknown[]> = {};
  for (const colName of colNames) {
    const snap = await getDocs(
      query(collection(db, 'businesses', businessId, colName), orderBy('createdAt', 'desc'), limit(500))
    );
    out[colName] = snap.docs.map((d) => d.data());
  }
  return out;
}
