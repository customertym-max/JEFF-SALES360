import { DailyStat, DatePresetId, Sale } from '../types';

export const DEFAULT_BUSINESS_TIMEZONE = 'Africa/Nairobi';

export const AVAILABLE_TIMEZONES = [
  { value: 'Africa/Nairobi', label: 'East Africa Time — Nairobi (EAT, UTC+3)' },
  { value: 'Africa/Kampala', label: 'East Africa Time — Kampala (EAT, UTC+3)' },
  { value: 'Africa/Dar_es_Salaam', label: 'East Africa Time — Dar es Salaam (EAT, UTC+3)' },
  { value: 'Africa/Kigali', label: 'Central Africa Time — Kigali (CAT, UTC+2)' },
  { value: 'UTC', label: 'Coordinated Universal Time (UTC)' },
];

export function getBusinessDateISO(
  input?: string | Date | number | null,
  timezone = DEFAULT_BUSINESS_TIMEZONE
): string {
  const tz = timezone || DEFAULT_BUSINESS_TIMEZONE;
  const dateObj =
    input instanceof Date
      ? input
      : typeof input === 'number'
      ? new Date(input)
      : typeof input === 'string' && input.trim()
      ? /^\d{4}-\d{2}-\d{2}$/.test(input.trim())
        ? new Date(`${input.trim()}T12:00:00Z`)
        : new Date(input.trim())
      : new Date();

  if (Number.isNaN(dateObj.getTime())) {
    return getBusinessDateISO(new Date(), tz);
  }

  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(dateObj);
    const y = parts.find((p) => p.type === 'year')?.value || '1970';
    const m = parts.find((p) => p.type === 'month')?.value || '01';
    const d = parts.find((p) => p.type === 'day')?.value || '01';
    return `${y}-${m}-${d}`;
  } catch {
    const nairobiMs = dateObj.getTime() + 3 * 3600 * 1000;
    return new Date(nairobiMs).toISOString().slice(0, 10);
  }
}

export function toCompactDateKey(dateIso: string): string {
  return dateIso.replace(/[^0-9]/g, '').slice(0, 8);
}

export function sanitizeStatDocKeyPart(raw: string): string {
  const clean = raw.replace(/[^a-zA-Z0-9_-]/g, '_');
  return clean.slice(0, 60) || 'item';
}

export function shiftIsoDate(dateIso: string, deltaDays: number): string {
  const d = new Date(`${dateIso}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return dateIso;
  d.setUTCDate(d.getUTCDate() + deltaDays);
  return d.toISOString().slice(0, 10);
}

export function diffDaysInclusive(startIso: string, endIso: string): number {
  const s = new Date(`${startIso}T00:00:00Z`).getTime();
  const e = new Date(`${endIso}T00:00:00Z`).getTime();
  if (!Number.isFinite(s) || !Number.isFinite(e)) return 1;
  return Math.max(1, Math.round((e - s) / 86400000) + 1);
}

export function enumerateDatesInRange(startIso: string, endIso: string): string[] {
  const out: string[] = [];
  if (!startIso || !endIso || startIso > endIso) return out;
  let cur = startIso;
  let guard = 0;
  while (cur <= endIso && guard < 366) {
    out.push(cur);
    cur = shiftIsoDate(cur, 1);
    guard += 1;
  }
  return out;
}

export interface ResolvedDateRange {
  preset: DatePresetId;
  startDate: string;
  endDate: string;
  prevStartDate: string;
  prevEndDate: string;
  label: string;
}

export function resolveDateRangePreset(
  preset: DatePresetId,
  timezone = DEFAULT_BUSINESS_TIMEZONE,
  customStart?: string,
  customEnd?: string
): ResolvedDateRange {
  const today = getBusinessDateISO(new Date(), timezone);
  const yesterday = shiftIsoDate(today, -1);

  if (preset === 'today') {
    return {
      preset,
      startDate: today,
      endDate: today,
      prevStartDate: yesterday,
      prevEndDate: yesterday,
      label: `Today (${today})`,
    };
  }

  if (preset === 'yesterday') {
    const twoDaysAgo = shiftIsoDate(today, -2);
    return {
      preset,
      startDate: yesterday,
      endDate: yesterday,
      prevStartDate: twoDaysAgo,
      prevEndDate: twoDaysAgo,
      label: `Yesterday (${yesterday})`,
    };
  }

  if (preset === 'this_week') {
    const todayDate = new Date(`${today}T12:00:00Z`);
    const utcDay = todayDate.getUTCDay(); // 0=Sun..6=Sat
    const mondayOffset = utcDay === 0 ? -6 : 1 - utcDay;
    const weekStart = shiftIsoDate(today, mondayOffset);
    const span = diffDaysInclusive(weekStart, today);
    const prevEnd = shiftIsoDate(weekStart, -1);
    const prevStart = shiftIsoDate(prevEnd, -(span - 1));
    return {
      preset,
      startDate: weekStart,
      endDate: today,
      prevStartDate: prevStart,
      prevEndDate: prevEnd,
      label: `This Week (${weekStart} to ${today})`,
    };
  }

  if (preset === 'this_month') {
    const monthStart = `${today.slice(0, 7)}-01`;
    const [yStr, mStr] = today.split('-');
    const y = Number(yStr);
    const m = Number(mStr);
    const prevMonthYear = m === 1 ? y - 1 : y;
    const prevMonth = m === 1 ? 12 : m - 1;
    const prevMonthStart = `${prevMonthYear}-${String(prevMonth).padStart(2, '0')}-01`;
    const lastDayPrevMonth = new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10);
    return {
      preset,
      startDate: monthStart,
      endDate: today,
      prevStartDate: prevMonthStart,
      prevEndDate: lastDayPrevMonth,
      label: `This Month (${monthStart} to ${today})`,
    };
  }

  if (preset === 'last_month') {
    const [yStr, mStr] = today.split('-');
    const y = Number(yStr);
    const m = Number(mStr);
    const lastMonthYear = m === 1 ? y - 1 : y;
    const lastMonth = m === 1 ? 12 : m - 1;
    const start = `${lastMonthYear}-${String(lastMonth).padStart(2, '0')}-01`;
    const end = new Date(Date.UTC(y, m - 1, 0)).toISOString().slice(0, 10);

    const prev2Year = lastMonth === 1 ? lastMonthYear - 1 : lastMonthYear;
    const prev2Month = lastMonth === 1 ? 12 : lastMonth - 1;
    const prevStart = `${prev2Year}-${String(prev2Month).padStart(2, '0')}-01`;
    const prevEnd = new Date(Date.UTC(lastMonthYear, lastMonth - 1, 0)).toISOString().slice(0, 10);
    return {
      preset,
      startDate: start,
      endDate: end,
      prevStartDate: prevStart,
      prevEndDate: prevEnd,
      label: `Last Month (${start} to ${end})`,
    };
  }

  const s = customStart && /^\d{4}-\d{2}-\d{2}$/.test(customStart) ? customStart : today;
  const eRaw = customEnd && /^\d{4}-\d{2}-\d{2}$/.test(customEnd) ? customEnd : s;
  const start = s <= eRaw ? s : eRaw;
  const end = s <= eRaw ? eRaw : s;
  const span = diffDaysInclusive(start, end);
  const prevEnd = shiftIsoDate(start, -1);
  const prevStart = shiftIsoDate(prevEnd, -(span - 1));
  return {
    preset: 'custom',
    startDate: start,
    endDate: end,
    prevStartDate: prevStart,
    prevEndDate: prevEnd,
    label: start === end ? start : `${start} to ${end}`,
  };
}

export function getBusinessHourAndWeekday(
  iso: string,
  timezone = DEFAULT_BUSINESS_TIMEZONE
): { hour: number; weekday: number } {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { hour: 12, weekday: 0 };
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone || DEFAULT_BUSINESS_TIMEZONE,
      hour: '2-digit',
      hour12: false,
      weekday: 'short',
    }).formatToParts(d);
    const hrStr = parts.find((p) => p.type === 'hour')?.value || '12';
    const wkStr = parts.find((p) => p.type === 'weekday')?.value || 'Mon';
    const hour = Math.min(23, Math.max(0, Number(hrStr) % 24));
    const wkMap: Record<string, number> = {
      Mon: 0,
      Tue: 1,
      Wed: 2,
      Thu: 3,
      Fri: 4,
      Sat: 5,
      Sun: 6,
    };
    return { hour, weekday: wkMap[wkStr] ?? 0 };
  } catch {
    const nairobi = new Date(d.getTime() + 3 * 3600 * 1000);
    const utcDay = nairobi.getUTCDay();
    return {
      hour: nairobi.getUTCHours(),
      weekday: utcDay === 0 ? 6 : utcDay - 1,
    };
  }
}

export function extractSalePaymentSplits(sale: Sale): {
  cash: number;
  mpesa: number;
  card: number;
  credit: number;
  wallet: number;
} {
  const total = Number(sale.totalAmount || 0);
  const walletPaid = Number(sale.walletPaid || 0);
  if (sale.paymentMethod === 'wallet') {
    return { cash: 0, mpesa: 0, card: 0, credit: 0, wallet: total };
  }
  if (sale.paymentMethod === 'split') {
    return {
      cash: Number(sale.paymentSplit?.cash || 0),
      mpesa: Number(sale.paymentSplit?.mpesa || 0),
      card: Number(sale.paymentSplit?.card || 0),
      credit: Number(sale.paymentSplit?.credit || 0),
      wallet: walletPaid,
    };
  }
  return {
    cash: sale.paymentMethod === 'cash' ? total : 0,
    mpesa: sale.paymentMethod === 'mpesa' ? total : 0,
    card: sale.paymentMethod === 'card' ? total : 0,
    credit: sale.paymentMethod === 'credit' ? total : 0,
    wallet: walletPaid,
  };
}

export function splitSaleRevenueCategories(sale: Sale): {
  costOfGoods: number;
  cyberTimeRevenue: number;
  servicesRevenue: number;
  itemsRevenue: number;
} {
  let costOfGoods = 0;
  let cyberTimeRevenue = 0;
  let servicesRevenue = 0;
  let itemsRevenue = 0;

  for (const it of sale.items || []) {
    const qty = Number(it.qty || 0);
    const rev = Number(it.total || 0);
    costOfGoods += Number(it.buyingPrice || 0) * qty;
    if (it.isCyber) {
      if (String(it.productId || '').startsWith('cyber_time_')) {
        cyberTimeRevenue += rev;
      } else {
        servicesRevenue += rev;
      }
    } else {
      itemsRevenue += rev;
    }
  }

  return {
    costOfGoods: Number(costOfGoods.toFixed(2)),
    cyberTimeRevenue: Number(cyberTimeRevenue.toFixed(2)),
    servicesRevenue: Number(servicesRevenue.toFixed(2)),
    itemsRevenue: Number(itemsRevenue.toFixed(2)),
  };
}

export interface AggregatedPeriodTotals {
  salesTotal: number;
  transactionCount: number;
  costOfGoods: number;
  grossProfit: number;
  discountsTotal: number;
  vatTotal: number;
  voidsCount: number;
  voidsTotal: number;
  cashTotal: number;
  mpesaTotal: number;
  cardTotal: number;
  creditTotal: number;
  walletTotal: number;
  expensesTotal: number;
  netProfit: number;
  grossMarginPct: number;
  netMarginPct: number;
  avgTicket: number;
  cyberTimeRevenue: number;
  servicesRevenue: number;
  itemsRevenue: number;
  pagesPrinted: number;
  cyberSessionsCount: number;
  debtPaymentsTotal: number;
  supplierPaymentsTotal: number;
  stockMovementsCount: number;
}

export function aggregateDailyStats(stats: DailyStat[]): AggregatedPeriodTotals {
  let salesTotal = 0;
  let transactionCount = 0;
  let costOfGoods = 0;
  let grossProfit = 0;
  let discountsTotal = 0;
  let vatTotal = 0;
  let voidsCount = 0;
  let voidsTotal = 0;
  let cashTotal = 0;
  let mpesaTotal = 0;
  let cardTotal = 0;
  let creditTotal = 0;
  let walletTotal = 0;
  let expensesTotal = 0;
  let cyberTimeRevenue = 0;
  let servicesRevenue = 0;
  let itemsRevenue = 0;
  let pagesPrinted = 0;
  let cyberSessionsCount = 0;
  let debtPaymentsTotal = 0;
  let supplierPaymentsTotal = 0;
  let stockMovementsCount = 0;

  for (const s of stats) {
    salesTotal += Number(s.salesTotal || 0);
    transactionCount += Number(s.transactionCount || 0);
    costOfGoods += Number(s.costOfGoods || 0);
    grossProfit += Number(s.grossProfit || 0);
    discountsTotal += Number(s.discountsTotal || 0);
    vatTotal += Number(s.vatTotal || 0);
    voidsCount += Number(s.voidsCount || 0);
    voidsTotal += Number(s.voidsTotal || 0);
    cashTotal += Number(s.cashTotal || 0);
    mpesaTotal += Number(s.mpesaTotal || 0);
    cardTotal += Number(s.cardTotal || 0);
    creditTotal += Number(s.creditTotal || 0);
    walletTotal += Number(s.walletTotal || 0);
    expensesTotal += Number(s.expensesTotal || 0);
    cyberTimeRevenue += Number(s.cyberTimeRevenue || 0);
    servicesRevenue += Number(s.servicesRevenue || 0);
    itemsRevenue += Number(s.itemsRevenue || 0);
    pagesPrinted += Number(s.pagesPrinted || 0);
    cyberSessionsCount += Number(s.cyberSessionsCount || 0);
    debtPaymentsTotal += Number(s.debtPaymentsTotal || 0);
    supplierPaymentsTotal += Number(s.supplierPaymentsTotal || 0);
    stockMovementsCount += Number(s.stockMovementsCount || 0);
  }

  const netProfit = grossProfit - expensesTotal;
  const netRevenueExVat = Math.max(0, salesTotal - vatTotal);
  const grossMarginPct = netRevenueExVat > 0 ? (grossProfit / netRevenueExVat) * 100 : 0;
  const netMarginPct = netRevenueExVat > 0 ? (netProfit / netRevenueExVat) * 100 : 0;
  const avgTicket = transactionCount > 0 ? salesTotal / transactionCount : 0;

  return {
    salesTotal,
    transactionCount,
    costOfGoods,
    grossProfit,
    discountsTotal,
    vatTotal,
    voidsCount,
    voidsTotal,
    cashTotal,
    mpesaTotal,
    cardTotal,
    creditTotal,
    walletTotal,
    expensesTotal,
    netProfit,
    grossMarginPct,
    netMarginPct,
    avgTicket,
    cyberTimeRevenue,
    servicesRevenue,
    itemsRevenue,
    pagesPrinted,
    cyberSessionsCount,
    debtPaymentsTotal,
    supplierPaymentsTotal,
    stockMovementsCount,
  };
}
