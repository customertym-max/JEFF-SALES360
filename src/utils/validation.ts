import { z } from 'zod';

export const kenyanPhoneRegex = /^(?:\+?254|0)?([17]\d{8})$/;
export const mpesaCodeRegex = /^[A-Z0-9]{10}$/;

export function normalizeKenyanPhone(input: string): string | null {
  const cleaned = input.replace(/[\s\-()]/g, '').trim();
  const m = cleaned.match(kenyanPhoneRegex);
  if (!m) return null;
  return `+254${m[1]}`;
}

export function mapAuthErrorToMessage(
  err: unknown,
  context: 'signup' | 'login' | 'reset' = 'login'
): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const msg = err instanceof Error ? err.message : String(err || '');

  if (code === 'auth/email-already-in-use' || msg.includes('auth/email-already-in-use')) {
    return 'This email already has an account. Please log in.';
  }
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found' ||
    msg.includes('auth/invalid-credential') ||
    msg.includes('auth/wrong-password') ||
    msg.includes('auth/user-not-found')
  ) {
    return 'Incorrect email or password.';
  }
  if (code === 'auth/weak-password' || msg.includes('auth/weak-password')) {
    return 'Password must be at least 8 characters.';
  }
  if (code === 'auth/invalid-email' || msg.includes('auth/invalid-email')) {
    return 'Please enter a valid email.';
  }
  if (code === 'auth/network-request-failed' || msg.includes('auth/network-request-failed')) {
    return 'No internet connection. Please try again.';
  }
  if (code === 'auth/too-many-requests' || msg.includes('auth/too-many-requests')) {
    return 'Too many attempts. Please wait a few minutes.';
  }
  if (code === 'auth/user-disabled' || msg.includes('auth/user-disabled')) {
    return 'This account has been disabled. Please contact support.';
  }
  if (msg.includes('This phone number is already registered')) {
    return 'This phone number is already registered';
  }
  if (msg.includes('New business sign-up requires') || msg.includes('Enter a valid Kenyan phone')) {
    return msg;
  }
  if (context === 'signup') {
    return 'Could not complete setup. Your login details are saved — please try again.';
  }
  if (context === 'reset') {
    return 'Password reset is temporarily unavailable. Please contact support.';
  }
  return 'Sign-in is temporarily unavailable. Please contact support.';
}

export const registerSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Full name is required').max(120),
    businessName: z.string().trim().min(2, 'Business name is required').max(150),
    businessType: z.enum(['shop', 'cyber', 'supermarket', 'kinyozi']),
    phone: z
      .string()
      .trim()
      .refine((v) => normalizeKenyanPhone(v) !== null || /^\+?\d{7,15}$/.test(v.replace(/[\s\-()]/g, '')), {
        message: 'Enter a valid phone number (e.g. 0712345678)',
      }),
    email: z.string().trim().email('Please enter a valid email.').max(200),
    password: z.string().min(8, 'Password must be at least 8 characters.').max(100),
    confirmPassword: z.string(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match.',
    path: ['confirmPassword'],
  });

export const staffSignupSchema = z
  .object({
    fullName: z.string().trim().min(2, 'Full name is required').max(120),
    phone: z
      .string()
      .trim()
      .refine((v) => normalizeKenyanPhone(v) !== null, {
        message: 'Enter a valid Kenyan phone number (07XX or 01XX)',
      }),
    email: z.string().trim().email('Please enter a valid email.').max(200),
    password: z.string().min(8, 'Password must be at least 8 characters.').max(100),
    confirmPassword: z.string(),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match.',
    path: ['confirmPassword'],
  });

export const businessOnboardingSchema = z.object({
  name: z.string().trim().min(2, 'Business name is required').max(150),
  type: z.enum(['shop', 'cyber', 'supermarket', 'kinyozi']),
  location: z.string().trim().min(2, 'Location is required').max(200),
  phone: z
    .string()
    .trim()
    .refine((v) => normalizeKenyanPhone(v) !== null || /^\+?\d{7,15}$/.test(v.replace(/[\s\-()]/g, '')), {
      message: 'Enter a valid phone number (e.g. 0712345678)',
    }),
  email: z.string().trim().email('Please enter a valid email.').max(200),
  kraPin: z.string().trim().max(30).optional().default(''),
  branchName: z.string().trim().min(2, 'Main branch name is required').max(120),
});

export const productSchema = z.object({
  name: z.string().trim().min(1, 'Product name is required').max(150),
  sku: z.string().trim().max(64).default(''),
  barcode: z.string().trim().max(64).default(''),
  category: z.string().trim().min(1, 'Category is required').max(80),
  buyingPrice: z.coerce.number().min(0, 'Buying price cannot be negative'),
  sellingPrice: z.coerce.number().min(0, 'Selling price cannot be negative'),
  stockQty: z.coerce.number(),
  reorderLevel: z.coerce.number().min(0, 'Reorder level cannot be negative'),
  unit: z.string().trim().min(1, 'Unit is required').max(30),
  supplierId: z.string().trim().max(128).default(''),
  expiryDate: z.string().trim().max(30).default(''),
});

export const customerSchema = z.object({
  name: z.string().trim().min(1, 'Customer name is required').max(120),
  phone: z
    .string()
    .trim()
    .refine((v) => normalizeKenyanPhone(v) !== null, {
      message: 'Enter a valid Kenyan phone number (07XX or 01XX)',
    }),
  email: z.string().trim().max(200).default(''),
  address: z.string().trim().max(200).default(''),
  creditLimit: z.coerce.number().min(0, 'Credit limit cannot be negative').default(0),
  notes: z.string().trim().max(500).default(''),
});

export const supplierSchema = z.object({
  name: z.string().trim().min(1, 'Supplier name is required').max(150),
  contactPerson: z.string().trim().max(120).default(''),
  phone: z.string().trim().min(7, 'Phone number is required').max(30),
  email: z.string().trim().max(200).default(''),
  location: z.string().trim().max(200).default(''),
  productsSupplied: z.string().trim().max(240).default(''),
  paymentTerms: z.string().trim().max(120).default(''),
  notes: z.string().trim().max(500).default(''),
});

export const supplierPaymentSchema = z.object({
  amount: z.coerce.number().positive('Payment amount must be greater than zero'),
  method: z.enum(['cash', 'mpesa', 'bank']),
  reference: z.string().trim().max(60).default(''),
  notes: z.string().trim().max(240).default(''),
});

export const expenseSchema = z.object({
  category: z.string().trim().min(1, 'Category is required').max(80),
  amount: z.coerce.number().positive('Amount must be greater than zero'),
  date: z.string().trim().min(4, 'Date is required').max(30),
  paymentMethod: z.enum(['cash', 'mpesa', 'bank', 'card']).default('cash'),
  payee: z.string().trim().max(150).default(''),
  notes: z.string().trim().max(400).default(''),
});

export const recurringExpenseSchema = z.object({
  category: z.string().trim().min(1, 'Category is required').max(80),
  amount: z.coerce.number().positive('Amount must be greater than zero'),
  paymentMethod: z.enum(['cash', 'mpesa', 'bank', 'card']).default('mpesa'),
  payee: z.string().trim().max(150).default(''),
  notes: z.string().trim().max(400).default(''),
  frequency: z.enum(['weekly', 'monthly']),
  nextDueDate: z.string().trim().min(8, 'Next due date is required').max(20),
});

export const staffHRSchema = z.object({
  idNumber: z.string().trim().max(40).default(''),
  payType: z.enum(['monthly', 'daily']).default('monthly'),
  payRate: z.coerce.number().min(0, 'Pay rate cannot be negative').default(0),
  startDate: z.string().trim().max(20).default(''),
  notes: z.string().trim().max(300).default(''),
});

export const payrollNoteSchema = z.object({
  type: z.enum(['advance', 'deduction', 'bonus']),
  amount: z.coerce.number().positive('Amount must be greater than zero'),
  notes: z.string().trim().max(240).default(''),
});

export const attendanceCorrectionSchema = z.object({
  clockIn: z.string().trim().min(8, 'Clock-in time is required').max(40),
  clockOut: z.string().trim().max(40).default(''),
  editReason: z.string().trim().min(3, 'Enter a reason for correcting attendance').max(240),
  notes: z.string().trim().max(240).default(''),
});

export const mpesaPaymentSubmissionSchema = z.object({
  mpesaTransactionCode: z
    .string()
    .trim()
    .toUpperCase()
    .regex(mpesaCodeRegex, 'M-Pesa code must be exactly 10 letters and numbers (e.g. UC48KL92MP)'),
  phoneUsed: z
    .string()
    .trim()
    .refine((v) => normalizeKenyanPhone(v) !== null, {
      message: 'Enter a valid Kenyan phone number (07XX or 01XX)',
    }),
  amount: z.coerce.number().min(1000, 'Minimum subscription amount is KES 1,000'),
  notes: z.string().trim().max(300).optional().default(''),
});

export const staffSchema = z.object({
  name: z.string().trim().min(2, 'Staff name is required').max(120),
  email: z.string().trim().email('Please enter a valid email.').max(200),
  phone: z.string().trim().max(30).optional().default(''),
  role: z.enum(['manager', 'attendant']),
  branchId: z.string().trim().min(1, 'Branch is required').max(128),
});

export const cyberStationSchema = z.object({
  name: z.string().trim().min(1, 'Station name is required').max(60),
  type: z.enum(['PC', 'Gaming PC', 'Printer', 'Wi-Fi voucher point', 'Other']).default('PC'),
  ratePerHour: z.coerce.number().min(0, 'Hourly rate cannot be negative'),
  minCharge: z.coerce.number().min(0, 'Minimum charge cannot be negative'),
  notes: z.string().trim().max(240).optional().default(''),
});

export const bulkCyberStationsSchema = z.object({
  prefix: z.string().trim().min(1, 'Prefix is required (e.g. PC)').max(24),
  startNum: z.coerce.number().int().min(1, 'Start number must be at least 1').max(500),
  endNum: z.coerce.number().int().min(1).max(500),
  type: z.enum(['PC', 'Gaming PC', 'Printer', 'Wi-Fi voucher point', 'Other']).default('PC'),
  ratePerHour: z.coerce.number().min(0),
  minCharge: z.coerce.number().min(0),
});

export const cyberPackageSchema = z.object({
  name: z.string().trim().min(1, 'Package name is required').max(80),
  minutes: z.coerce.number().int().min(5, 'Duration must be at least 5 minutes').max(43200),
  price: z.coerce.number().min(0, 'Price cannot be negative'),
  validityDays: z.coerce.number().int().min(1, 'Validity must be at least 1 day').max(365),
  isDailyPass: z.boolean().default(false),
  stationTypesAllowed: z.array(z.string()).default([]),
});

export const cyberVoucherBatchSchema = z.object({
  packageId: z.string().trim().min(1, 'Select a package'),
  quantity: z.coerce.number().int().min(1, 'Generate at least 1 voucher').max(100, 'Max 100 vouchers per batch'),
  prefix: z.string().trim().min(2, 'Prefix must be 2–10 characters').max(10),
});

export const printJobSchema = z.object({
  jobType: z.string().trim().min(1, 'Job type is required').max(80),
  pages: z.coerce.number().int().min(1, 'Pages must be at least 1').max(50000),
  ratePerPage: z.coerce.number().min(0, 'Rate per page cannot be negative'),
  notes: z.string().trim().max(240).optional().default(''),
});

export const walletTopUpSchema = z.object({
  amount: z.coerce.number().positive('Top-up amount must be greater than zero'),
  method: z.enum(['cash', 'mpesa', 'card']),
  reference: z.string().trim().max(60).optional().default(''),
  notes: z.string().trim().max(240).optional().default(''),
});

export const sessionAdjustmentSchema = z.object({
  reason: z.string().trim().min(3, 'Enter a reason (at least 3 characters)').max(240),
});

export const cyberServiceSchema = z.object({
  name: z.string().trim().min(1, 'Service name is required').max(120),
  category: z.string().trim().min(1, 'Category is required').max(80),
  price: z.coerce.number().min(0),
  unit: z.string().trim().min(1, 'Unit is required').max(30),
});

export const cashierShiftOpenSchema = z.object({
  openingFloat: z.coerce.number().min(0, 'Opening float cannot be negative'),
  notes: z.string().trim().max(240).optional().default(''),
});

export const cashierShiftCloseSchema = z.object({
  closingCashCount: z.coerce.number().min(0, 'Closing cash count cannot be negative'),
  notes: z.string().trim().max(240).optional().default(''),
});

export const dailyClosingReportSchema = z.object({
  date: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a valid date (YYYY-MM-DD)'),
  countedCash: z.coerce.number().min(0, 'Counted cash cannot be negative'),
  notes: z.string().trim().max(400).optional().default(''),
});

export const kinyoziServiceAddonSchema = z.object({
  id: z.string().trim().min(1).max(128),
  name: z.string().trim().min(1, 'Add-on name is required').max(80),
  price: z.coerce.number().min(0, 'Add-on price cannot be negative'),
  durationMinutes: z.coerce.number().int().min(0, 'Duration cannot be negative').max(480),
});

export const kinyoziServiceSchema = z.object({
  name: z.string().trim().min(1, 'Service name is required').max(120),
  category: z.string().trim().min(1, 'Category is required').max(80),
  price: z.coerce.number().min(0, 'Price cannot be negative'),
  durationMinutes: z.coerce.number().int().min(1, 'Duration must be at least 1 minute').max(720),
  defaultCommissionRate: z
    .union([z.coerce.number().min(0, 'Rate must be 0–100%').max(100, 'Rate must be 0–100%'), z.null()])
    .default(null),
  priceVaries: z.boolean().default(false),
  addons: z.array(kinyoziServiceAddonSchema).max(20).default([]),
});

export const kinyoziChairSchema = z.object({
  name: z.string().trim().min(1, 'Chair name is required').max(60),
  chairType: z
    .enum(['Barber Chair', 'Wash Basin', 'Styling Station', 'VIP Booth', 'Other'])
    .default('Barber Chair'),
  notes: z.string().trim().max(240).optional().default(''),
});

export const bulkKinyoziChairsSchema = z.object({
  prefix: z.string().trim().min(1, 'Prefix is required (e.g. Chair)').max(24),
  startNum: z.coerce.number().int().min(1, 'Start number must be at least 1').max(200),
  endNum: z.coerce.number().int().min(1).max(200),
  chairType: z
    .enum(['Barber Chair', 'Wash Basin', 'Styling Station', 'VIP Booth', 'Other'])
    .default('Barber Chair'),
});

export const kinyoziBarberSchema = z.object({
  name: z.string().trim().min(2, 'Barber name is required').max(120),
  phone: z
    .string()
    .trim()
    .refine((v) => v === '' || normalizeKenyanPhone(v) !== null, {
      message: 'Enter a valid Kenyan phone number (07XX or 01XX) or leave blank',
    })
    .default(''),
  payModel: z.enum(['commission', 'chair_rent', 'salary_plus_commission', 'fixed_per_service']),
  commissionRate: z.coerce.number().min(0, 'Commission must be 0–100%').max(100, 'Commission must be 0–100%'),
  chairRentAmount: z.coerce.number().min(0, 'Rent amount cannot be negative'),
  chairRentFrequency: z.enum(['daily', 'weekly', 'monthly']).default('daily'),
  baseSalary: z.coerce.number().min(0, 'Base salary cannot be negative'),
  fixedPerServiceAmount: z.coerce.number().min(0, 'Fixed rate cannot be negative'),
});

export function mapOperationErrorToMessage(
  err: unknown,
  fallback = 'Something went wrong. Please try again.'
): string {
  const raw = err instanceof Error ? err.message : String(err || '');

  // Handle JSON-wrapped FirestoreErrorInfo thrown by handleFirestoreError
  let inner = raw;
  if (raw.startsWith('{') && raw.includes('"error"')) {
    try {
      const parsed = JSON.parse(raw) as { error?: string };
      if (parsed?.error) inner = parsed.error;
    } catch {
      // keep raw
    }
  }

  const lower = inner.toLowerCase();
  if (lower.includes('permission-denied') || lower.includes('missing or insufficient permissions')) {
    return 'You do not have permission to perform this action.';
  }
  if (lower.includes('offline') || lower.includes('network') || lower.includes('unavailable')) {
    return 'You appear offline or connection is slow. Changes will sync automatically once back online.';
  }
  if (lower.includes('not-found') || lower.includes('no document to update')) {
    return 'This record could not be found. It may have been removed.';
  }
  if (lower.includes('not enough stock') || lower.includes('insufficient stock')) {
    return inner;
  }
  if (lower.includes('valid kenyan phone') || lower.includes('already submitted') || lower.includes('already registered')) {
    return inner;
  }
  if (!raw.startsWith('{') && raw.length > 0 && raw.length < 140 && !lower.includes('firebase') && !lower.includes('firestore')) {
    return raw;
  }
  return fallback;
}

export interface ParsedCSVProductRow {
  name: string;
  sku: string;
  barcode: string;
  category: string;
  buyingPrice: number;
  sellingPrice: number;
  stockQty: number;
  reorderLevel: number;
  unit: string;
  expiryDate: string;
}

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

export function parseProductsCSV(text: string): {
  rows: ParsedCSVProductRow[];
  errors: string[];
} {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length === 0) {
    return { rows: [], errors: ['CSV file is empty.'] };
  }

  const headerCells = splitCsvLine(lines[0]).map((h) => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
  const hasHeader = headerCells.includes('name') || headerCells.includes('productname');
  const startIdx = hasHeader ? 1 : 0;

  const colIdx = (aliases: string[], defaultIdx: number) => {
    if (!hasHeader) return defaultIdx;
    for (const a of aliases) {
      const idx = headerCells.indexOf(a);
      if (idx >= 0) return idx;
    }
    return -1;
  };

  const idxName = colIdx(['name', 'productname', 'item'], 0);
  const idxSku = colIdx(['sku', 'code'], 1);
  const idxBarcode = colIdx(['barcode', 'ean', 'upc'], 2);
  const idxCategory = colIdx(['category', 'department', 'dept'], 3);
  const idxBuying = colIdx(['buyingprice', 'cost', 'costprice', 'buying'], 4);
  const idxSelling = colIdx(['sellingprice', 'price', 'retailprice', 'selling'], 5);
  const idxStock = colIdx(['stockqty', 'stock', 'qty', 'quantity'], 6);
  const idxReorder = colIdx(['reorderlevel', 'reorder', 'minstock'], 7);
  const idxUnit = colIdx(['unit', 'uom'], 8);
  const idxExpiry = colIdx(['expirydate', 'expiry', 'exp'], 9);

  const rows: ParsedCSVProductRow[] = [];
  const errors: string[] = [];

  for (let i = startIdx; i < lines.length; i++) {
    const cells = splitCsvLine(lines[i]);
    const getCell = (idx: number) => (idx >= 0 && idx < cells.length ? cells[idx] : '');
    const parsed = productSchema.safeParse({
      name: getCell(idxName),
      sku: getCell(idxSku),
      barcode: getCell(idxBarcode),
      category: getCell(idxCategory) || 'General',
      buyingPrice: getCell(idxBuying) || 0,
      sellingPrice: getCell(idxSelling) || 0,
      stockQty: getCell(idxStock) || 0,
      reorderLevel: getCell(idxReorder) || 5,
      unit: getCell(idxUnit) || 'pcs',
      supplierId: '',
      expiryDate: getCell(idxExpiry),
    });

    if (!parsed.success) {
      errors.push(`Row ${i + 1}: ${parsed.error.issues[0]?.message || 'Invalid row'}`);
    } else {
      rows.push({
        name: parsed.data.name,
        sku: parsed.data.sku,
        barcode: parsed.data.barcode,
        category: parsed.data.category,
        buyingPrice: parsed.data.buyingPrice,
        sellingPrice: parsed.data.sellingPrice,
        stockQty: parsed.data.stockQty,
        reorderLevel: parsed.data.reorderLevel,
        unit: parsed.data.unit,
        expiryDate: parsed.data.expiryDate,
      });
    }
  }

  return { rows, errors };
}

export async function compressImageToDataUrl(
  file: File,
  maxDimension = 1200,
  quality = 0.72,
  maxChars = 90000
): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file'));
      img.onload = () => {
        const renderAt = (dim: number, q: number): string => {
          const ratio = Math.min(1, dim / Math.max(img.width, img.height));
          const width = Math.max(1, Math.round(img.width * ratio));
          const height = Math.max(1, Math.round(img.height * ratio));
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('Canvas context unavailable');
          ctx.drawImage(img, 0, 0, width, height);
          return canvas.toDataURL('image/jpeg', q);
        };

        try {
          let dataUrl = renderAt(maxDimension, quality);
          const steps: Array<[number, number]> = [
            [maxDimension, 0.56],
            [Math.min(maxDimension, 900), 0.5],
            [Math.min(maxDimension, 640), 0.45],
            [420, 0.4],
          ];
          for (const [dim, q] of steps) {
            if (dataUrl.length <= maxChars) break;
            dataUrl = renderAt(dim, q);
          }
          resolve(dataUrl);
        } catch (err) {
          reject(err instanceof Error ? err : new Error('Image compression failed'));
        }
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}
