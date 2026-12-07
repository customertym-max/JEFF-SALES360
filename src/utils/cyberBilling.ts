import { BusinessSettings, CyberSession } from '../types';

export interface SessionTimerMetrics {
  elapsedTotalMs: number;
  pausedTotalMs: number;
  activeMs: number;
  billableMs: number;
  rawMinutes: number;
  billableMinutes: number;
  roundedMinutes: number;
  remainingPrepaidMinutes: number | null;
  isPrepaidExhausted: boolean;
  isPrepaidLow: boolean;
  isLongRunning: boolean;
  timeCost: number;
  servicesTotal: number;
  itemsTotal: number;
  discount: number;
  totalCost: number;
  formattedElapsed: string;
  formattedRemaining: string | null;
}

export function formatDurationHMS(ms: number): string {
  const safeSec = Math.max(0, Math.floor(ms / 1000));
  const hrs = Math.floor(safeSec / 3600);
  const mins = Math.floor((safeSec % 3600) / 60);
  const secs = safeSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(hrs)}:${pad(mins)}:${pad(secs)}`;
}

export function computeSessionMetrics(
  session: CyberSession,
  settings: Partial<BusinessSettings> | undefined,
  nowMs = Date.now()
): SessionTimerMetrics {
  const startedMs = new Date(session.startedAt).getTime();
  const safeStart = Number.isFinite(startedMs) ? startedMs : nowMs;
  const refEndMs = session.endedAt ? new Date(session.endedAt).getTime() : nowMs;
  const safeEnd = Number.isFinite(refEndMs) ? Math.max(safeStart, refEndMs) : nowMs;

  const currentPauseMs =
    session.status === 'paused' && session.pausedAt
      ? Math.max(0, safeEnd - new Date(session.pausedAt).getTime())
      : 0;

  const pausedTotalMs = Math.max(0, Number(session.totalPausedMs || 0) + currentPauseMs);
  const elapsedTotalMs = Math.max(0, safeEnd - safeStart);
  const activeMs = Math.max(0, elapsedTotalMs - pausedTotalMs);

  const billPausedTime = Boolean(settings?.cyberBillPausedTime);
  const billableMs = billPausedTime ? elapsedTotalMs : activeMs;

  const rawMinutes = Math.max(0, billableMs / 60000);
  const graceMinutes = Math.max(0, Number(settings?.cyberGraceMinutes ?? 0));
  const afterGraceMinutes = Math.max(0, rawMinutes - graceMinutes);

  const roundingStep = Math.max(0, Number(settings?.cyberRoundingMinutes ?? 5));
  const roundedMinutes =
    afterGraceMinutes <= 0
      ? 0
      : roundingStep <= 1
      ? Math.ceil(afterGraceMinutes)
      : Math.ceil(afterGraceMinutes / roundingStep) * roundingStep;

  const billingMode =
    session.billingMode ||
    (session.mode === 'prepaid' ? 'prepaid_package' : 'per_hour');

  const ratePerHour = Math.max(0, Number(session.ratePerHour ?? settings?.cyberRatePerHour ?? 60));
  const perMinuteRate = Math.max(
    0,
    Number(session.perMinuteRate ?? settings?.cyberPerMinuteRate ?? ratePerHour / 60)
  );
  const minCharge = Math.max(0, Number(session.minCharge ?? settings?.cyberMinCharge ?? 20));
  const dailyPassRate = Math.max(0, Number(settings?.cyberDailyPassRate ?? 250));

  let timeCost = 0;
  let remainingPrepaidMinutes: number | null = null;
  let isPrepaidExhausted = false;
  let isPrepaidLow = false;
  let formattedRemaining: string | null = null;

  if (session.status === 'paid' || session.status === 'completed' || session.status === 'pending_payment') {
    timeCost = Math.max(0, Number(session.timeCost || 0));
  } else if (billingMode === 'prepaid_package') {
    const prepaidMin = Math.max(0, Number(session.prepaidMinutes || 0));
    const remMs = Math.max(0, prepaidMin * 60000 - activeMs);
    remainingPrepaidMinutes = Math.ceil(remMs / 60000);
    formattedRemaining = formatDurationHMS(remMs);
    isPrepaidExhausted = activeMs >= prepaidMin * 60000 && prepaidMin > 0;
    const lowThreshold = Math.max(1, Number(settings?.cyberLowTimeAlertMinutes ?? 5));
    isPrepaidLow = !isPrepaidExhausted && remainingPrepaidMinutes <= lowThreshold;
    // Prepaid package already paid upfront (or overage charged per minute if they exceed prepaid minutes)
    if (isPrepaidExhausted) {
      const overageMin = Math.ceil((activeMs - prepaidMin * 60000) / 60000);
      timeCost = Math.round(overageMin * (ratePerHour / 60));
    } else {
      timeCost = 0;
    }
  } else if (billingMode === 'daily_pass') {
    timeCost = Number(session.prepaidAmount || dailyPassRate);
  } else if (billingMode === 'per_minute') {
    if (afterGraceMinutes <= 0 && graceMinutes > 0) {
      timeCost = 0;
    } else {
      const rawPerMinCost = roundedMinutes * perMinuteRate;
      timeCost = Math.round(Math.max(minCharge, rawPerMinCost));
    }
  } else {
    // per_hour
    if (afterGraceMinutes <= 0 && graceMinutes > 0) {
      timeCost = 0;
    } else {
      const computed = (roundedMinutes / 60) * ratePerHour;
      timeCost = Math.round(Math.max(minCharge, computed));
    }
  }

  const servicesTotal = (session.services || []).reduce((s, it) => s + Number(it.total || 0), 0);
  const itemsTotal = (session.items || []).reduce((s, it) => s + Number(it.total || 0), 0);
  const discount = Math.max(0, Number(session.discount || 0));
  const totalCost = Math.max(0, Math.round(timeCost + servicesTotal + itemsTotal - discount));

  const longSessionHours = Math.max(1, Number(settings?.cyberLongSessionHours ?? 6));
  const isLongRunning =
    (session.status === 'active' || session.status === 'paused') &&
    activeMs >= longSessionHours * 3600000;

  return {
    elapsedTotalMs,
    pausedTotalMs,
    activeMs,
    billableMs,
    rawMinutes: Math.ceil(rawMinutes),
    billableMinutes: roundedMinutes,
    roundedMinutes,
    remainingPrepaidMinutes,
    isPrepaidExhausted,
    isPrepaidLow,
    isLongRunning,
    timeCost,
    servicesTotal,
    itemsTotal,
    discount,
    totalCost,
    formattedElapsed: formatDurationHMS(activeMs),
    formattedRemaining,
  };
}
