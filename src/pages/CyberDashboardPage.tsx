import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Calculator,
  Clock,
  Monitor,
  Package,
  Printer,
  ShoppingBag,
  Ticket,
  Users,
  WifiOff,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { computeSessionMetrics } from '../utils/cyberBilling';
import {
  AttendanceRecord,
  BusinessMember,
  CyberPackage,
  CyberSession,
  CyberStation,
  CyberVoucher,
  DatePresetId,
  formatKES,
  PrintJob,
  ReportId,
  Sale,
} from '../types';

export const CyberDashboardPage: React.FC<{
  stations: CyberStation[];
  sessions: CyberSession[];
  packages: CyberPackage[];
  vouchers: CyberVoucher[];
  printJobs: PrintJob[];
  sales: Sale[];
  attendance: AttendanceRecord[];
  members: BusinessMember[];
  onNavigate: (tab: string) => void;
  onOpenReport?: (report: ReportId, preset?: DatePresetId) => void;
}> = ({
  stations,
  sessions,
  packages,
  vouchers,
  printJobs,
  sales,
  attendance,
  members,
  onNavigate,
  onOpenReport,
}) => {
  const { business, activeBranchId, user, member, permissions, adminViewBusinessId } = useAuth();
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const isManagerOrOwner =
    member?.role === 'owner' || member?.role === 'manager' || !!adminViewBusinessId;
  const canViewManagement = isManagerOrOwner || permissions.viewReports;

  const branchStations = useMemo(
    () =>
      stations.filter(
        (s) => s.active !== false && (!activeBranchId || s.branchId === activeBranchId)
      ),
    [stations, activeBranchId]
  );

  const branchSessions = useMemo(
    () => sessions.filter((s) => !activeBranchId || s.branchId === activeBranchId),
    [sessions, activeBranchId]
  );

  const branchPrintJobs = useMemo(
    () => printJobs.filter((j) => !activeBranchId || j.branchId === activeBranchId),
    [printJobs, activeBranchId]
  );

  const branchSales = useMemo(
    () => sales.filter((s) => !activeBranchId || s.branchId === activeBranchId),
    [sales, activeBranchId]
  );

  const todayLocalStr = useMemo(() => {
    const d = new Date(nowMs);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
      d.getDate()
    ).padStart(2, '0')}`;
  }, [nowMs]);

  const todayStartMs = useMemo(() => {
    const d = new Date(nowMs);
    return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  }, [nowMs]);

  // Live station status counts (safe for both managers & attendants)
  const stationCounts = useMemo(() => {
    let free = 0;
    let inUse = 0;
    let paused = 0;
    let reserved = 0;
    let offline = 0;
    for (const st of branchStations) {
      if (st.status === 'in_use') inUse++;
      else if (st.status === 'paused') paused++;
      else if (st.status === 'reserved') reserved++;
      else if (st.status === 'offline') offline++;
      else free++;
    }
    return { total: branchStations.length, free, inUse, paused, reserved, offline };
  }, [branchStations]);

  const openSessions = useMemo(
    () => branchSessions.filter((s) => s.status === 'active' || s.status === 'paused'),
    [branchSessions]
  );

  // Operational alerts
  const alerts = useMemo(() => {
    const list: Array<{ kind: 'danger' | 'warn'; title: string; detail: string }> = [];
    const offlineAlertHours = Math.max(1, Number(business?.settings.cyberOfflineAlertHours ?? 4));

    for (const sess of openSessions) {
      const m = computeSessionMetrics(sess, business?.settings, nowMs);
      if (m.isPrepaidExhausted) {
        list.push({
          kind: 'danger',
          title: `${sess.stationName}: Prepaid Time Ended`,
          detail: `${sess.customerName} (${m.formattedElapsed})`,
        });
      } else if (m.isPrepaidLow && m.remainingPrepaidMinutes !== null) {
        list.push({
          kind: 'warn',
          title: `${sess.stationName}: ${m.remainingPrepaidMinutes}m Remaining`,
          detail: `${sess.customerName} (${sess.packageName || 'Prepaid'})`,
        });
      }
      if (m.isLongRunning) {
        list.push({
          kind: 'warn',
          title: `${sess.stationName}: Long-Running Session`,
          detail: `${sess.customerName} active ${m.formattedElapsed}`,
        });
      }
    }

    for (const st of branchStations) {
      if (st.status === 'offline' && st.offlineSince) {
        const hrs = (nowMs - new Date(st.offlineSince).getTime()) / 3600000;
        if (hrs >= offlineAlertHours) {
          list.push({
            kind: 'warn',
            title: `${st.name} Offline ${hrs.toFixed(1)} hrs`,
            detail: st.notes || 'Check workstation power/network',
          });
        }
      }
    }

    const pendingCount = branchSessions.filter((s) => s.status === 'pending_payment').length;
    if (pendingCount > 0) {
      list.push({
        kind: 'danger',
        title: `${pendingCount} Unpaid Session${pendingCount === 1 ? '' : 's'} Pending Payment`,
        detail: 'Open Cyber Stations to collect payment',
      });
    }

    return list;
  }, [openSessions, branchStations, branchSessions, business?.settings, nowMs]);

  // Manager/Owner metrics
  const managerStats = useMemo(() => {
    const isTodayMs = (iso?: string) => {
      if (!iso) return false;
      const ms = new Date(iso).getTime();
      return Number.isFinite(ms) && ms >= todayStartMs;
    };

    const printSaleIds = new Set(branchPrintJobs.map((j) => j.saleId).filter(Boolean));
    const voucherSaleIds = new Set(vouchers.map((v) => v.saleId).filter(Boolean));

    let stationTimeRevenue = 0;
    let hoursUsedMinutes = 0;
    let unpaidPendingTotal = 0;
    let unpaidPendingCount = 0;
    const hourBuckets = new Array<number>(24).fill(0);

    for (const s of branchSessions) {
      if (s.status === 'pending_payment') {
        unpaidPendingCount++;
        unpaidPendingTotal += Number(s.totalCost || 0);
      }
      if (isTodayMs(s.startedAt)) {
        const hr = new Date(s.startedAt).getHours();
        if (hr >= 0 && hr < 24) hourBuckets[hr] += 1;
      }
      const settledToday = s.status === 'paid' && isTodayMs(s.endedAt || s.startedAt);
      if (settledToday) {
        stationTimeRevenue += Number(s.timeCost || 0);
        hoursUsedMinutes += Number(s.durationMinutes || 0);
      } else if ((s.status === 'active' || s.status === 'paused') && isTodayMs(s.startedAt)) {
        const m = computeSessionMetrics(s, business?.settings, nowMs);
        hoursUsedMinutes += m.rawMinutes;
      }
    }

    let printRevenue = 0;
    let pagesPrintedToday = 0;
    for (const j of branchPrintJobs) {
      if (j.date === todayLocalStr) {
        pagesPrintedToday += Number(j.pages || 0);
        if (j.paymentMethod !== 'pending') {
          printRevenue += Number(j.totalAmount || 0);
        }
      }
    }

    let packagesSoldCount = 0;
    let packagesRevenue = 0;
    for (const v of vouchers) {
      if (
        (v.status === 'sold' || v.status === 'used') &&
        (!activeBranchId || v.branchId === activeBranchId) &&
        isTodayMs(v.soldAt)
      ) {
        packagesSoldCount++;
        packagesRevenue += Number(v.price || 0);
      }
    }

    let otherServicesRevenue = 0;
    let retailRevenue = 0;
    for (const sale of branchSales) {
      if (sale.status !== 'completed' || !isTodayMs(sale.clientTimestamp)) continue;
      if (printSaleIds.has(sale.id) || voucherSaleIds.has(sale.id)) continue;

      for (const it of sale.items) {
        if (it.isCyber) {
          if (!String(it.productId || '').startsWith('cyber_time_')) {
            otherServicesRevenue += Number(it.total || 0);
          }
        } else {
          retailRevenue += Number(it.total || 0);
        }
      }
    }

    let peakHour = -1;
    let peakCount = 0;
    hourBuckets.forEach((c, h) => {
      if (c > peakCount) {
        peakCount = c;
        peakHour = h;
      }
    });

    const totalCyberToday =
      stationTimeRevenue + printRevenue + otherServicesRevenue + packagesRevenue + retailRevenue;

    // Revenue by attendant today
    const attendantMap = new Map<
      string,
      { name: string; salesTotal: number; printPages: number; sessionsCount: number }
    >();
    for (const m of members.filter((x) => x.active)) {
      attendantMap.set(m.uid, {
        name: m.name,
        salesTotal: 0,
        printPages: 0,
        sessionsCount: 0,
      });
    }
    for (const sale of branchSales) {
      if (sale.status !== 'completed' || !isTodayMs(sale.clientTimestamp)) continue;
      const cur = attendantMap.get(sale.cashierUid) || {
        name: sale.cashierName || 'Staff',
        salesTotal: 0,
        printPages: 0,
        sessionsCount: 0,
      };
      cur.salesTotal += Number(sale.totalAmount || 0);
      attendantMap.set(sale.cashierUid, cur);
    }
    for (const j of branchPrintJobs) {
      if (j.date !== todayLocalStr) continue;
      const cur = attendantMap.get(j.attendantUid) || {
        name: j.attendantName || 'Staff',
        salesTotal: 0,
        printPages: 0,
        sessionsCount: 0,
      };
      cur.printPages += Number(j.pages || 0);
      attendantMap.set(j.attendantUid, cur);
    }
    for (const s of branchSessions) {
      if (!isTodayMs(s.startedAt) || s.status === 'voided') continue;
      const cur = attendantMap.get(s.attendantUid) || {
        name: s.attendantName || 'Staff',
        salesTotal: 0,
        printPages: 0,
        sessionsCount: 0,
      };
      cur.sessionsCount += 1;
      attendantMap.set(s.attendantUid, cur);
    }

    const attendantRows = Array.from(attendantMap.entries())
      .map(([uid, data]) => ({ uid, ...data }))
      .filter((r) => r.salesTotal > 0 || r.printPages > 0 || r.sessionsCount > 0)
      .sort((a, b) => b.salesTotal - a.salesTotal);

    return {
      stationTimeRevenue,
      printRevenue,
      otherServicesRevenue,
      packagesRevenue,
      packagesSoldCount,
      retailRevenue,
      totalCyberToday,
      hoursUsed: (hoursUsedMinutes / 60).toFixed(1),
      pagesPrintedToday,
      unpaidPendingTotal,
      unpaidPendingCount,
      peakHourText:
        peakHour >= 0
          ? `${String(peakHour).padStart(2, '0')}:00–${String((peakHour + 1) % 24).padStart(
              2,
              '0'
            )}:00 (${peakCount})`
          : 'No sessions yet',
      attendantRows,
    };
  }, [
    branchSessions,
    branchPrintJobs,
    branchSales,
    vouchers,
    members,
    activeBranchId,
    todayLocalStr,
    todayStartMs,
    business?.settings,
    nowMs,
  ]);

  // Attendant-isolated personal metrics
  const myStats = useMemo(() => {
    const uid = user?.uid || '';
    const mySalesToday = branchSales.filter(
      (s) =>
        s.status === 'completed' &&
        s.cashierUid === uid &&
        new Date(s.clientTimestamp).getTime() >= todayStartMs
    );
    const myJobsToday = branchPrintJobs.filter(
      (j) => j.date === todayLocalStr && j.attendantUid === uid
    );
    const mySessionsToday = branchSessions.filter(
      (s) =>
        s.attendantUid === uid &&
        s.status !== 'voided' &&
        new Date(s.startedAt).getTime() >= todayStartMs
    );
    const myOpenAtt = attendance.find(
      (a) => a.uid === uid && a.date === todayLocalStr && !a.clockOut
    );
    return {
      salesTotal: mySalesToday.reduce((sum, s) => sum + Number(s.totalAmount || 0), 0),
      salesCount: mySalesToday.length,
      pagesToday: myJobsToday.reduce((sum, j) => sum + Number(j.pages || 0), 0),
      sessionsCount: mySessionsToday.length,
      clockedIn: Boolean(myOpenAtt),
    };
  }, [user?.uid, branchSales, branchPrintJobs, branchSessions, attendance, todayLocalStr, todayStartMs]);

  return (
    <div className="space-y-6">
      {/* Top Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Cyber Cafe Live Operations
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {canViewManagement
              ? 'Real-time station utilization, printing counters, prepaid bundles, and staff activity.'
              : 'Live workstation availability and your personal shift metrics.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigate('cyber-stations')}
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-4 py-2.5 text-xs font-semibold min-h-[42px]"
          >
            <Monitor className="w-4 h-4" />
            Live Station Board
          </button>
          <button
            type="button"
            onClick={() => onNavigate('print-jobs')}
            className="inline-flex items-center gap-1.5 rounded-xl bg-green-600 hover:bg-green-700 text-white px-4 py-2.5 text-xs font-semibold min-h-[42px]"
          >
            <Printer className="w-4 h-4" />
            Log Print Job
          </button>
          <button
            type="button"
            onClick={() => onNavigate('cyber-packages')}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[42px]"
          >
            <Ticket className="w-4 h-4 text-blue-900 dark:text-blue-400" />
            Packages ({packages.filter((p) => p.active !== false).length})
          </button>
          {(permissions.makeSales || isManagerOrOwner) && (
            <button
              type="button"
              onClick={() => onNavigate('shifts')}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[42px]"
            >
              <Calculator className="w-4 h-4 text-green-600" />
              End-of-Day Close
            </button>
          )}
        </div>
      </div>

      {/* Live Station Status Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-green-200 dark:border-green-900 p-4">
          <div className="text-[11px] font-semibold text-green-700 dark:text-green-400">Free Stations</div>
          <div className="text-2xl font-extrabold font-mono text-green-600 mt-1 tabular-nums">
            {stationCounts.free}
          </div>
          <div className="text-[10px] text-slate-500">of {stationCounts.total} active</div>
        </div>
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-900 p-4">
          <div className="text-[11px] font-semibold text-blue-900 dark:text-blue-400">In Use Now</div>
          <div className="text-2xl font-extrabold font-mono text-blue-900 dark:text-white mt-1 tabular-nums">
            {stationCounts.inUse}
          </div>
          <div className="text-[10px] text-slate-500">Live timers running</div>
        </div>
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-900 p-4">
          <div className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">Paused</div>
          <div className="text-2xl font-extrabold font-mono text-amber-600 mt-1 tabular-nums">
            {stationCounts.paused}
          </div>
          <div className="text-[10px] text-slate-500">On hold</div>
        </div>
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-purple-200 dark:border-purple-900 p-4">
          <div className="text-[11px] font-semibold text-purple-700 dark:text-purple-400">Reserved</div>
          <div className="text-2xl font-extrabold font-mono text-purple-600 mt-1 tabular-nums">
            {stationCounts.reserved}
          </div>
          <div className="text-[10px] text-slate-500">Booked stations</div>
        </div>
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
            <WifiOff className="w-3.5 h-3.5 text-red-500" /> Offline
          </div>
          <div className="text-2xl font-extrabold font-mono text-red-600 mt-1 tabular-nums">
            {stationCounts.offline}
          </div>
          <div className="text-[10px] text-slate-500">Out of service</div>
        </div>
      </div>

      {/* Operational Alerts Strip */}
      {alerts.length > 0 && (
        <div className="rounded-2xl border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 p-4 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4" />
              Cyber Alerts ({alerts.length})
            </span>
            <button
              type="button"
              onClick={() => onNavigate('cyber-stations')}
              className="text-xs font-semibold text-blue-900 dark:text-blue-300 inline-flex items-center gap-1"
            >
              Handle on Station Board <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {alerts.slice(0, 6).map((a, idx) => (
              <div
                key={idx}
                className={`rounded-xl px-3 py-2 text-xs border ${
                  a.kind === 'danger'
                    ? 'bg-red-50 dark:bg-red-950/50 border-red-200 dark:border-red-900 text-red-800 dark:text-red-200'
                    : 'bg-white dark:bg-slate-900 border-amber-200 dark:border-amber-800 text-slate-800 dark:text-slate-200'
                }`}
              >
                <div className="font-bold">{a.title}</div>
                <div className="text-[11px] opacity-80">{a.detail}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* MANAGER / OWNER FULL BREAKDOWN */}
      {canViewManagement ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-2xl bg-blue-900 text-white p-4 space-y-1">
              <div className="text-xs text-blue-200">Total Cyber &amp; Retail Today</div>
              <div className="text-2xl font-extrabold font-mono tabular-nums">
                {formatKES(managerStats.totalCyberToday)}
              </div>
              <div className="flex items-center justify-between gap-2 text-[11px] text-blue-200">
                <span>Peak: {managerStats.peakHourText}</span>
                {onOpenReport && (
                  <button
                    type="button"
                    onClick={() => onOpenReport('cyber_revenue', 'today')}
                    className="font-semibold text-white hover:underline whitespace-nowrap"
                  >
                    View report
                  </button>
                )}
              </div>
            </div>

            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-1">
              <div className="text-xs text-slate-500 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-blue-900 dark:text-blue-400" />
                Station Time Revenue
              </div>
              <div className="text-xl font-extrabold font-mono text-slate-900 dark:text-white tabular-nums">
                {formatKES(managerStats.stationTimeRevenue)}
              </div>
              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                <span>{managerStats.hoursUsed} station hrs today</span>
                {onOpenReport && (
                  <button
                    type="button"
                    onClick={() => onOpenReport('cyber_utilization', 'today')}
                    className="font-semibold text-blue-900 dark:text-blue-400 hover:underline whitespace-nowrap"
                  >
                    View report
                  </button>
                )}
              </div>
            </div>

            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-1">
              <div className="text-xs text-slate-500 flex items-center gap-1.5">
                <Printer className="w-3.5 h-3.5 text-green-600" />
                Printing &amp; Copy Revenue
              </div>
              <div className="text-xl font-extrabold font-mono text-green-600 tabular-nums">
                {formatKES(managerStats.printRevenue)}
              </div>
              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                <span>{managerStats.pagesPrintedToday} pages today</span>
                {onOpenReport && (
                  <button
                    type="button"
                    onClick={() => onOpenReport('cyber_print_jobs', 'today')}
                    className="font-semibold text-blue-900 dark:text-blue-400 hover:underline whitespace-nowrap"
                  >
                    View report
                  </button>
                )}
              </div>
            </div>

            <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-1">
              <div className="text-xs text-slate-500 flex items-center gap-1.5">
                <Ticket className="w-3.5 h-3.5 text-blue-900 dark:text-blue-400" />
                Packages &amp; Services
              </div>
              <div className="text-xl font-extrabold font-mono text-slate-900 dark:text-white tabular-nums">
                {formatKES(managerStats.packagesRevenue + managerStats.otherServicesRevenue)}
              </div>
              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
                <span>{managerStats.packagesSoldCount} bundles · Retail {formatKES(managerStats.retailRevenue)}</span>
                {onOpenReport && (
                  <button
                    type="button"
                    onClick={() => onOpenReport('cyber_packages_wallet', 'today')}
                    className="font-semibold text-blue-900 dark:text-blue-400 hover:underline whitespace-nowrap"
                  >
                    View report
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            {/* Active Sessions Preview */}
            <div className="lg:col-span-7 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Active Sessions ({openSessions.length})
                </h3>
                {managerStats.unpaidPendingCount > 0 && (
                  <span className="text-xs font-mono font-bold text-red-600">
                    Pending Unpaid: {formatKES(managerStats.unpaidPendingTotal)} ({managerStats.unpaidPendingCount})
                  </span>
                )}
              </div>

              {openSessions.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500">
                  No workstations are currently occupied. Start a session from the Live Station Board.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {openSessions.map((sess) => {
                    const m = computeSessionMetrics(sess, business?.settings, nowMs);
                    return (
                      <div key={sess.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                        <div className="min-w-0">
                          <div className="font-bold text-slate-900 dark:text-white">
                            {sess.stationName}{' '}
                            <span
                              className={`ml-1 px-1.5 py-0.5 rounded text-[10px] uppercase ${
                                sess.status === 'paused'
                                  ? 'bg-amber-100 dark:bg-amber-950 text-amber-700'
                                  : 'bg-blue-100 dark:bg-blue-950 text-blue-900 dark:text-blue-300'
                              }`}
                            >
                              {sess.status}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 truncate">
                            {sess.customerName} · Attendant: {sess.attendantName}
                          </div>
                        </div>
                        <div className="text-right shrink-0 font-mono">
                          <div className="font-bold text-slate-900 dark:text-white tabular-nums">
                            {m.formattedRemaining ? `Left ${m.formattedRemaining}` : m.formattedElapsed}
                          </div>
                          <div className="text-[11px] font-bold text-green-600 tabular-nums">
                            {formatKES(m.totalCost)}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Revenue by Attendant Today */}
            <div className="lg:col-span-5 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Users className="w-4 h-4 text-blue-900 dark:text-blue-400" />
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Staff Activity Today
                  </h3>
                </div>
                {onOpenReport && (
                  <button
                    type="button"
                    onClick={() => onOpenReport('staff_reports', 'today')}
                    className="text-xs font-semibold text-blue-900 dark:text-blue-400 hover:underline"
                  >
                    View report
                  </button>
                )}
              </div>
              {managerStats.attendantRows.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500">
                  No staff sales, sessions, or print jobs recorded today yet.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800">
                  {managerStats.attendantRows.map((row) => (
                    <div key={row.uid} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 dark:text-white truncate">
                          {row.name}
                        </div>
                        <div className="text-[11px] text-slate-500">
                          {row.sessionsCount} sessions · {row.printPages} pages printed
                        </div>
                      </div>
                      <div className="font-mono font-bold text-green-600 tabular-nums shrink-0">
                        {formatKES(row.salesTotal)}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      ) : (
        /* STRICT ATTENDANT-ISOLATED PERSONAL VIEW */
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-1">
            <div className="text-xs text-slate-500">Your Sales Collected Today</div>
            <div className="text-xl font-extrabold font-mono text-green-600 tabular-nums">
              {formatKES(myStats.salesTotal)}
            </div>
            <div className="text-[11px] text-slate-500">{myStats.salesCount} receipts</div>
          </div>

          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-1">
            <div className="text-xs text-slate-500">Your Sessions Today</div>
            <div className="text-xl font-extrabold font-mono text-blue-900 dark:text-white tabular-nums">
              {myStats.sessionsCount}
            </div>
            <div className="text-[11px] text-slate-500">Started by you today</div>
          </div>

          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-1">
            <div className="text-xs text-slate-500">Your Print Pages Today</div>
            <div className="text-xl font-extrabold font-mono text-slate-900 dark:text-white tabular-nums">
              {myStats.pagesToday} pgs
            </div>
            <div className="text-[11px] text-slate-500">Logged under your shift</div>
          </div>

          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 space-y-2">
            <div className="text-xs text-slate-500">Quick Shortcuts</div>
            <div className="flex flex-wrap gap-2">
              {permissions.makeSales && (
                <button
                  type="button"
                  onClick={() => onNavigate('pos')}
                  className="inline-flex items-center gap-1 rounded-lg bg-blue-900 text-white px-2.5 py-1.5 text-xs font-semibold"
                >
                  <ShoppingBag className="w-3.5 h-3.5" /> Quick Bill
                </button>
              )}
              <button
                type="button"
                onClick={() => onNavigate('services')}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-semibold"
              >
                <Package className="w-3.5 h-3.5" /> Price List
              </button>
            </div>
            <div className="text-[10px] text-slate-400">
              Shift Attendance: {myStats.clockedIn ? 'Clocked In' : 'Not Clocked In'}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
