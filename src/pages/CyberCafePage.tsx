import React, { useEffect, useMemo, useState } from 'react';
import {
  Clock,
  Monitor,
  Play,
  Plus,
  Printer,
  Square,
  Wrench,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/Toast';
import { ReceiptModal } from '../components/ReceiptModal';
import {
  createSaleTransaction,
  endAndPayCyberSession,
  saveCyberService,
  saveCyberStation,
  startCyberSession,
  updateCyberSessionServices,
} from '../services/firestoreService';
import { cyberServiceSchema, cyberStationSchema } from '../utils/validation';
import {
  Customer,
  CyberService,
  CyberSession,
  CyberSessionServiceItem,
  CyberStation,
  formatKES,
  generateId,
  PaymentMethod,
  Sale,
} from '../types';

export const CyberCafePage: React.FC<{
  stations: CyberStation[];
  sessions: CyberSession[];
  services: CyberService[];
  customers: Customer[];
}> = ({ stations, sessions, services, customers }) => {
  const { business, branches, activeBranchId, user, member, permissions } = useAuth();
  const { showToast } = useToast();

  const [tab, setTab] = useState<'stations' | 'services' | 'history'>('stations');
  const [tick, setTick] = useState(() => Date.now());
  const [startModalStation, setStartModalStation] = useState<CyberStation | null>(null);
  const [sessionMode, setSessionMode] = useState<'postpaid' | 'prepaid'>('postpaid');
  const [prepaidMinutes, setPrepaidMinutes] = useState('30');
  const [prepaidAmount, setPrepaidAmount] = useState('30');
  const [sessionCustomerId, setSessionCustomerId] = useState('');

  const [attachSession, setAttachSession] = useState<CyberSession | null>(null);
  const [checkoutSession, setCheckoutSession] = useState<CyberSession | null>(null);
  const [payMethod, setPayMethod] = useState<PaymentMethod>('cash');
  const [mpesaRef, setMpesaRef] = useState('');
  const [receiptSale, setReceiptSale] = useState<Sale | null>(null);

  // Station & Service management forms
  const [stationFormOpen, setStationFormOpen] = useState(false);
  const [stationName, setStationName] = useState('');
  const [stationRate, setStationRate] = useState(String(business?.settings.cyberRatePerHour ?? 60));
  const [stationMin, setStationMin] = useState(String(business?.settings.cyberMinCharge ?? 20));

  const [serviceFormOpen, setServiceFormOpen] = useState(false);
  const [srvName, setSrvName] = useState('');
  const [srvCat, setSrvCat] = useState('Printing');
  const [srvPrice, setSrvPrice] = useState('');
  const [srvUnit, setSrvUnit] = useState('page');

  useEffect(() => {
    const id = setInterval(() => setTick(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const branchStations = useMemo(
    () => stations.filter((s) => s.branchId === activeBranchId).sort((a, b) => a.name.localeCompare(b.name)),
    [stations, activeBranchId]
  );

  const activeSessionsMap = useMemo(() => {
    const m = new Map<string, CyberSession>();
    for (const s of sessions) {
      if (s.status === 'active') m.set(s.id, s);
    }
    return m;
  }, [sessions]);

  const computeTimeCost = (sess: CyberSession, nowMs: number) => {
    if (sess.mode === 'prepaid') {
      const elapsedSec = Math.max(0, Math.floor((nowMs - new Date(sess.startedAt).getTime()) / 1000));
      return {
        elapsedSec,
        durationMin: Math.ceil(elapsedSec / 60),
        timeCost: sess.prepaidAmount,
      };
    }
    const elapsedSec = Math.max(0, Math.floor((nowMs - new Date(sess.startedAt).getTime()) / 1000));
    const rawMin = Math.max(1, Math.ceil(elapsedSec / 60));
    const rounding = business?.settings.cyberRoundingMinutes || 5;
    const roundedMin = Math.ceil(rawMin / rounding) * rounding;
    const rawCost = Math.round((roundedMin / 60) * sess.ratePerHour);
    const timeCost = Math.max(sess.minCharge, rawCost);
    return { elapsedSec, durationMin: rawMin, timeCost };
  };

  const formatTimer = (sec: number) => {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const handleStartSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!business || !activeBranchId || !user || !startModalStation) return;
    const cust = customers.find((c) => c.id === sessionCustomerId);
    const prepMins = sessionMode === 'prepaid' ? Number(prepaidMinutes) : 0;
    const prepAmt = sessionMode === 'prepaid' ? Number(prepaidAmount) : 0;
    try {
      await startCyberSession({
        businessId: business.id,
        station: startModalStation,
        session: {
          branchId: activeBranchId,
          stationId: startModalStation.id,
          stationName: startModalStation.name,
          customerId: cust?.id || '',
          customerName: cust?.name || 'Walk-in Customer',
          mode: sessionMode,
          packageName: sessionMode === 'prepaid' ? `${prepMins} Min Package` : 'Standard Timer',
          prepaidMinutes: prepMins,
          prepaidAmount: prepAmt,
          startedAt: new Date().toISOString(),
          endedAt: '',
          durationMinutes: 0,
          ratePerHour: startModalStation.ratePerHour,
          minCharge: startModalStation.minCharge,
          timeCost: sessionMode === 'prepaid' ? prepAmt : startModalStation.minCharge,
          services: [],
          servicesTotal: 0,
          totalCost: sessionMode === 'prepaid' ? prepAmt : startModalStation.minCharge,
          status: 'active',
          saleId: '',
          attendantUid: user.uid,
          attendantName: member?.name || user.email || 'Attendant',
        },
      });
      showToast(`Started session on ${startModalStation.name}`, 'success');
      setStartModalStation(null);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to start session', 'error');
    }
  };

  const handleAddServiceToSession = async (srv: CyberService, qty = 1) => {
    if (!business || !attachSession) return;
    const existingIdx = attachSession.services.findIndex((i) => i.serviceId === srv.id);
    const updatedList: CyberSessionServiceItem[] = [...attachSession.services];
    if (existingIdx >= 0) {
      const ex = updatedList[existingIdx];
      const newQty = ex.qty + qty;
      updatedList[existingIdx] = { ...ex, qty: newQty, total: newQty * ex.unitPrice };
    } else {
      updatedList.push({
        serviceId: srv.id,
        name: srv.name,
        qty,
        unitPrice: srv.price,
        total: srv.price * qty,
      });
    }
    const servicesTotal = updatedList.reduce((acc, s) => acc + s.total, 0);
    const updatedSession: CyberSession = {
      ...attachSession,
      services: updatedList,
      servicesTotal,
    };
    setAttachSession(updatedSession);
    try {
      await updateCyberSessionServices(business.id, updatedSession);
      showToast(`Added ${srv.name} to ${attachSession.stationName}`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to update session services', 'error');
    }
  };

  const handleEndAndPay = async () => {
    if (!business || !user || !activeBranchId || !checkoutSession) return;
    const { durationMin, timeCost } = computeTimeCost(checkoutSession, Date.now());
    const servicesTotal = checkoutSession.servicesTotal;
    const total = timeCost + servicesTotal;

    const saleId = generateId('sale');
    const receiptNumber = `CYB-${Date.now().toString().slice(-6)}`;
    const nowIso = new Date().toISOString();

    const items = [
      {
        productId: checkoutSession.stationId,
        name: `${checkoutSession.stationName} (${durationMin} min)`,
        qty: 1,
        unitPrice: timeCost,
        buyingPrice: 0,
        discount: 0,
        total: timeCost,
        isCyber: true,
      },
      ...checkoutSession.services.map((s) => ({
        productId: s.serviceId,
        name: s.name,
        qty: s.qty,
        unitPrice: s.unitPrice,
        buyingPrice: 0,
        discount: 0,
        total: s.total,
        isCyber: true,
      })),
    ];

    const completedSession: CyberSession = {
      ...checkoutSession,
      endedAt: nowIso,
      durationMinutes: durationMin,
      timeCost,
      totalCost: total,
      status: 'paid',
      saleId,
    };

    const salePayload: Omit<Sale, 'createdAt' | 'updatedAt'> = {
      id: saleId,
      businessId: business.id,
      branchId: activeBranchId,
      receiptNumber,
      items,
      subtotal: total,
      discountTotal: 0,
      vatAmount: 0,
      totalAmount: total,
      profitTotal: total,
      paymentMethod: payMethod,
      paymentSplit: {
        cash: payMethod === 'cash' ? total : 0,
        mpesa: payMethod === 'mpesa' ? total : 0,
        card: payMethod === 'card' ? total : 0,
        credit: payMethod === 'credit' ? total : 0,
      },
      mpesaRef: mpesaRef.trim().toUpperCase(),
      amountPaid: payMethod === 'credit' ? 0 : total,
      changeGiven: 0,
      customerId: checkoutSession.customerId,
      customerName: checkoutSession.customerName,
      cashierUid: user.uid,
      cashierName: member?.name || user.email || 'Attendant',
      status: 'completed',
      voidReason: '',
      voidedBy: '',
      clientTimestamp: nowIso,
    };

    try {
      await endAndPayCyberSession({
        businessId: business.id,
        stationId: checkoutSession.stationId,
        session: completedSession,
        sale: salePayload,
      });
      setCheckoutSession(null);
      setMpesaRef('');
      setReceiptSale({ ...salePayload, createdAt: null, updatedAt: null });
      showToast(`Cyber bill ${receiptNumber} paid (${formatKES(total)})`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to complete cyber bill', 'error');
    }
  };

  const handleDirectServiceSale = async (srv: CyberService) => {
    if (!business || !user || !activeBranchId) return;
    const saleId = generateId('sale');
    const receiptNumber = `SRV-${Date.now().toString().slice(-6)}`;
    const nowIso = new Date().toISOString();
    const salePayload: Omit<Sale, 'createdAt' | 'updatedAt'> = {
      id: saleId,
      businessId: business.id,
      branchId: activeBranchId,
      receiptNumber,
      items: [
        {
          productId: srv.id,
          name: srv.name,
          qty: 1,
          unitPrice: srv.price,
          buyingPrice: 0,
          discount: 0,
          total: srv.price,
          isCyber: true,
        },
      ],
      subtotal: srv.price,
      discountTotal: 0,
      vatAmount: 0,
      totalAmount: srv.price,
      profitTotal: srv.price,
      paymentMethod: 'cash',
      paymentSplit: { cash: srv.price, mpesa: 0, card: 0, credit: 0 },
      mpesaRef: '',
      amountPaid: srv.price,
      changeGiven: 0,
      customerId: '',
      customerName: 'Walk-in Customer',
      cashierUid: user.uid,
      cashierName: member?.name || user.email || 'Attendant',
      status: 'completed',
      voidReason: '',
      voidedBy: '',
      clientTimestamp: nowIso,
    };
    try {
      await createSaleTransaction({
        businessId: business.id,
        sale: salePayload,
        productsMap: new Map(),
      });
      setReceiptSale({ ...salePayload, createdAt: null, updatedAt: null });
      showToast(`Sold ${srv.name} (${formatKES(srv.price)})`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not sell service', 'error');
    }
  };

  const handleSaveStation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!business || !activeBranchId) return;
    const parsed = cyberStationSchema.safeParse({
      name: stationName,
      ratePerHour: stationRate,
      minCharge: stationMin,
    });
    if (!parsed.success) {
      showToast(parsed.error.issues[0]?.message || 'Check station details', 'error');
      return;
    }
    try {
      await saveCyberStation(business.id, {
        branchId: activeBranchId,
        name: parsed.data.name,
        status: 'free',
        ratePerHour: parsed.data.ratePerHour,
        minCharge: parsed.data.minCharge,
        currentSessionId: '',
      });
      showToast('Cyber station added', 'success');
      setStationFormOpen(false);
      setStationName('');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save station', 'error');
    }
  };

  const handleSaveService = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!business) return;
    const parsed = cyberServiceSchema.safeParse({
      name: srvName,
      category: srvCat,
      price: srvPrice,
      unit: srvUnit,
    });
    if (!parsed.success) {
      showToast(parsed.error.issues[0]?.message || 'Check service details', 'error');
      return;
    }
    try {
      await saveCyberService(business.id, {
        ...parsed.data,
        active: true,
      });
      showToast('Cyber service saved', 'success');
      setServiceFormOpen(false);
      setSrvName('');
      setSrvPrice('');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to save service', 'error');
    }
  };

  const isManagerOrOwner = member?.role === 'owner' || member?.role === 'manager';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
          <button
            onClick={() => setTab('stations')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg ${
              tab === 'stations' ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Workstations ({branchStations.length})
          </button>
          <button
            onClick={() => setTab('services')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg ${
              tab === 'services' ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Services Price List ({services.length})
          </button>
          <button
            onClick={() => setTab('history')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg ${
              tab === 'history' ? 'bg-white dark:bg-slate-900 text-blue-900 dark:text-white shadow-sm' : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            Session History
          </button>
        </div>

        {isManagerOrOwner && (
          <div className="flex items-center gap-2">
            <button
              onClick={() => setStationFormOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 text-white px-3.5 py-2 text-xs font-semibold min-h-[40px]"
            >
              <Plus className="w-4 h-4" /> Add PC
            </button>
            <button
              onClick={() => setServiceFormOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2 text-xs font-semibold min-h-[40px]"
            >
              <Wrench className="w-4 h-4" /> Add Service
            </button>
          </div>
        )}
      </div>

      {tab === 'stations' && (
        branchStations.length === 0 ? (
          <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-10 text-center space-y-3">
            <Monitor className="w-10 h-10 text-slate-400 mx-auto" />
            <p className="text-sm text-slate-600 dark:text-slate-400">
              No cyber stations configured for this branch yet.
            </p>
            {isManagerOrOwner && (
              <button
                onClick={() => setStationFormOpen(true)}
                className="rounded-xl bg-blue-900 text-white px-4 py-2 text-xs font-semibold"
              >
                Add First PC Station
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {branchStations.map((st) => {
              const activeSess = st.currentSessionId ? activeSessionsMap.get(st.currentSessionId) : undefined;
              const live = activeSess ? computeTimeCost(activeSess, tick) : null;
              const runningTotal = activeSess && live ? live.timeCost + activeSess.servicesTotal : 0;

              return (
                <div
                  key={st.id}
                  className={`rounded-2xl border p-5 flex flex-col justify-between space-y-4 ${
                    st.status === 'in_use'
                      ? 'bg-blue-50/70 dark:bg-blue-950/30 border-blue-300 dark:border-blue-800'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Monitor className={`w-5 h-5 ${st.status === 'in_use' ? 'text-blue-900 dark:text-blue-400' : 'text-slate-400'}`} />
                        <span className="font-bold text-base text-slate-900 dark:text-white">{st.name}</span>
                      </div>
                      <span
                        className={`text-xs font-semibold uppercase ${
                          st.status === 'in_use'
                            ? 'text-blue-900 dark:text-blue-400'
                            : st.status === 'free'
                            ? 'text-green-600'
                            : 'text-slate-500'
                        }`}
                      >
                        {st.status.replace('_', ' ')}
                      </span>
                    </div>

                    <div className="text-xs text-slate-500 mt-1 font-mono">
                      {formatKES(st.ratePerHour)}/hr · Min {formatKES(st.minCharge)}
                    </div>

                    {activeSess && live && (
                      <div className="mt-4 pt-3 border-t border-blue-200/70 dark:border-blue-900 space-y-1.5">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-slate-600 dark:text-slate-300">{activeSess.customerName}</span>
                          <span className="font-mono font-bold text-blue-900 dark:text-blue-300 flex items-center gap-1">
                            <Clock className="w-3.5 h-3.5" />
                            {formatTimer(live.elapsedSec)}
                          </span>
                        </div>
                        {activeSess.mode === 'prepaid' && (
                          <div className="text-[11px] font-semibold text-amber-700 dark:text-amber-400">
                            Prepaid: {activeSess.packageName}
                            {live.durationMin > activeSess.prepaidMinutes ? ' (TIME UP!)' : ''}
                          </div>
                        )}
                        <div className="flex justify-between text-xs">
                          <span>Time: {formatKES(live.timeCost)}</span>
                          <span>Services: {formatKES(activeSess.servicesTotal)}</span>
                        </div>
                        <div className="flex justify-between text-sm font-mono font-bold text-slate-900 dark:text-white pt-1">
                          <span>Running Total</span>
                          <span>{formatKES(runningTotal)}</span>
                        </div>
                      </div>
                    )}
                  </div>

                  {st.status === 'free' ? (
                    <button
                      onClick={() => {
                        setStartModalStation(st);
                        setSessionMode('postpaid');
                        setSessionCustomerId('');
                      }}
                      disabled={!permissions.makeSales}
                      className="w-full rounded-xl bg-green-600 hover:bg-green-700 text-white py-2.5 text-xs font-semibold flex items-center justify-center gap-1.5 min-h-[42px]"
                    >
                      <Play className="w-4 h-4" /> Start Session
                    </button>
                  ) : activeSess ? (
                    <div className="grid grid-cols-2 gap-2">
                      <button
                        onClick={() => setAttachSession(activeSess)}
                        className="rounded-xl border border-blue-300 dark:border-blue-700 bg-white dark:bg-slate-900 py-2 text-xs font-semibold text-blue-900 dark:text-blue-300 min-h-[40px]"
                      >
                        + Service
                      </button>
                      <button
                        onClick={() => setCheckoutSession(activeSess)}
                        className="rounded-xl bg-blue-900 hover:bg-blue-800 text-white py-2 text-xs font-semibold flex items-center justify-center gap-1 min-h-[40px]"
                      >
                        <Square className="w-3.5 h-3.5" /> End & Bill
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )
      )}

      {tab === 'services' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {services.length === 0 ? (
            <div className="col-span-full rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 text-center text-sm text-slate-500">
              No cyber services added yet (e.g. Printing, Photocopy, eCitizen, Lamination).
            </div>
          ) : (
            services.map((srv) => (
              <div
                key={srv.id}
                className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 flex items-center justify-between gap-3"
              >
                <div>
                  <div className="font-bold text-sm text-slate-900 dark:text-white">{srv.name}</div>
                  <div className="text-xs text-slate-500">
                    {srv.category} · {formatKES(srv.price)} / {srv.unit}
                  </div>
                </div>
                <button
                  onClick={() => void handleDirectServiceSale(srv)}
                  className="rounded-xl bg-green-600 hover:bg-green-700 text-white px-3.5 py-2 text-xs font-semibold min-h-[40px] shrink-0"
                >
                  Quick Sell
                </button>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'history' && (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-slate-500 uppercase">
                <tr>
                  <th className="py-3 px-4">Station</th>
                  <th className="py-3 px-4">Customer</th>
                  <th className="py-3 px-4">Duration</th>
                  <th className="py-3 px-4 text-right">Time</th>
                  <th className="py-3 px-4 text-right">Services</th>
                  <th className="py-3 px-4 text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {sessions
                  .filter((s) => s.branchId === activeBranchId && s.status !== 'active')
                  .slice(0, 60)
                  .map((s) => (
                    <tr key={s.id}>
                      <td className="py-2.5 px-4 font-semibold">{s.stationName}</td>
                      <td className="py-2.5 px-4">{s.customerName}</td>
                      <td className="py-2.5 px-4 font-mono">{s.durationMinutes} min</td>
                      <td className="py-2.5 px-4 text-right font-mono">{formatKES(s.timeCost)}</td>
                      <td className="py-2.5 px-4 text-right font-mono">{formatKES(s.servicesTotal)}</td>
                      <td className="py-2.5 px-4 text-right font-mono font-bold text-slate-900 dark:text-white">
                        {formatKES(s.totalCost)}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Start Session Modal */}
      {startModalStation && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Start Session · {startModalStation.name}
            </h3>
            <form onSubmit={handleStartSession} className="space-y-4">
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setSessionMode('postpaid')}
                  className={`py-2.5 rounded-xl text-xs font-semibold border ${
                    sessionMode === 'postpaid'
                      ? 'bg-blue-900 text-white border-blue-900'
                      : 'border-slate-200 dark:border-slate-700'
                  }`}
                >
                  Open Timer (Postpaid)
                </button>
                <button
                  type="button"
                  onClick={() => setSessionMode('prepaid')}
                  className={`py-2.5 rounded-xl text-xs font-semibold border ${
                    sessionMode === 'prepaid'
                      ? 'bg-blue-900 text-white border-blue-900'
                      : 'border-slate-200 dark:border-slate-700'
                  }`}
                >
                  Prepaid Package
                </button>
              </div>

              {sessionMode === 'prepaid' && (
                <div className="space-y-3">
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setPrepaidMinutes('30');
                        setPrepaidAmount('30');
                      }}
                      className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 py-2 text-xs font-semibold"
                    >
                      30 Min · KES 30
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPrepaidMinutes('60');
                        setPrepaidAmount('60');
                      }}
                      className="flex-1 rounded-xl border border-slate-200 dark:border-slate-700 py-2 text-xs font-semibold"
                    >
                      1 Hr · KES 60
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-xs font-semibold mb-1">Minutes</label>
                      <input
                        type="number"
                        min={5}
                        value={prepaidMinutes}
                        onChange={(e) => setPrepaidMinutes(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1">Package Price (KES)</label>
                      <input
                        type="number"
                        min={0}
                        value={prepaidAmount}
                        onChange={(e) => setPrepaidAmount(e.target.value)}
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                      />
                    </div>
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold mb-1">Customer (Optional)</label>
                <select
                  value={sessionCustomerId}
                  onChange={(e) => setSessionCustomerId(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                >
                  <option value="">Walk-in Customer</option>
                  {customers.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.phone})
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setStartModalStation(null)}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-green-600 text-white px-5 py-2 text-xs font-semibold"
                >
                  Start Session
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Attach Services to Session Modal */}
      {attachSession && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                Add Services · {attachSession.stationName}
              </h3>
              <button onClick={() => setAttachSession(null)} className="text-xs text-slate-500">
                Done
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 max-h-64 overflow-y-auto">
              {services.map((srv) => (
                <button
                  key={srv.id}
                  onClick={() => void handleAddServiceToSession(srv, 1)}
                  className="text-left rounded-xl border border-slate-200 dark:border-slate-700 p-3 hover:border-blue-900"
                >
                  <div className="text-xs font-bold text-slate-900 dark:text-white">{srv.name}</div>
                  <div className="text-[11px] font-mono text-green-600 mt-0.5">
                    +{formatKES(srv.price)} / {srv.unit}
                  </div>
                </button>
              ))}
            </div>
            {attachSession.services.length > 0 && (
              <div className="border-t border-slate-100 dark:border-slate-800 pt-3 text-xs space-y-1">
                <div className="font-semibold">Attached to {attachSession.stationName}:</div>
                {attachSession.services.map((item, idx) => (
                  <div key={idx} className="flex justify-between font-mono">
                    <span>
                      {item.name} x{item.qty}
                    </span>
                    <span>{formatKES(item.total)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* End & Pay Cyber Session Modal */}
      {checkoutSession && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Checkout · {checkoutSession.stationName}
            </h3>
            {(() => {
              const live = computeTimeCost(checkoutSession, tick);
              const grandTotal = live.timeCost + checkoutSession.servicesTotal;
              return (
                <div className="space-y-2 text-xs bg-slate-50 dark:bg-slate-950 rounded-xl p-3.5 font-mono">
                  <div className="flex justify-between">
                    <span>Duration ({live.durationMin} min)</span>
                    <span>{formatKES(live.timeCost)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Services ({checkoutSession.services.length})</span>
                    <span>{formatKES(checkoutSession.servicesTotal)}</span>
                  </div>
                  <div className="flex justify-between text-sm font-bold border-t border-slate-200 dark:border-slate-800 pt-2">
                    <span>Combined Bill</span>
                    <span className="text-blue-900 dark:text-blue-400">{formatKES(grandTotal)}</span>
                  </div>
                </div>
              );
            })()}
            <div className="grid grid-cols-4 gap-1.5">
              {(['cash', 'mpesa', 'card', 'credit'] as PaymentMethod[]).map((m) => (
                <button
                  key={m}
                  onClick={() => setPayMethod(m)}
                  className={`py-2 rounded-xl text-xs font-bold uppercase ${
                    payMethod === m ? 'bg-blue-900 text-white' : 'bg-slate-100 dark:bg-slate-800'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
            {payMethod === 'mpesa' && (
              <input
                type="text"
                value={mpesaRef}
                onChange={(e) => setMpesaRef(e.target.value.toUpperCase())}
                placeholder="M-Pesa Ref (optional)"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs font-mono"
              />
            )}
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setCheckoutSession(null)}
                className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                onClick={() => void handleEndAndPay()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-green-600 text-white px-5 py-2 text-xs font-semibold"
              >
                <Printer className="w-4 h-4" /> Complete & Receipt
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Station Modal */}
      {stationFormOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <h3 className="text-base font-bold">Add Cyber Workstation</h3>
            <form onSubmit={handleSaveStation} className="space-y-3">
              <input
                type="text"
                required
                placeholder="Station Name (e.g. PC 5)"
                value={stationName}
                onChange={(e) => setStationName(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-xs font-semibold mb-1">Rate/Hr (KES)</label>
                  <input
                    type="number"
                    required
                    value={stationRate}
                    onChange={(e) => setStationRate(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Min Charge (KES)</label>
                  <input
                    type="number"
                    required
                    value={stationMin}
                    onChange={(e) => setStationMin(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setStationFormOpen(false)} className="px-3 py-2 text-xs">
                  Cancel
                </button>
                <button type="submit" className="rounded-xl bg-blue-900 text-white px-4 py-2 text-xs font-semibold">
                  Save Station
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add Service Modal */}
      {serviceFormOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <h3 className="text-base font-bold">Add Cyber Service</h3>
            <form onSubmit={handleSaveService} className="space-y-3">
              <input
                type="text"
                required
                placeholder="Service Name (e.g. Colour Printing)"
                value={srvName}
                onChange={(e) => setSrvName(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
              <input
                type="text"
                required
                placeholder="Category (e.g. Printing, eCitizen)"
                value={srvCat}
                onChange={(e) => setSrvCat(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  required
                  placeholder="Price (KES)"
                  value={srvPrice}
                  onChange={(e) => setSrvPrice(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                />
                <input
                  type="text"
                  required
                  placeholder="Unit (page, service)"
                  value={srvUnit}
                  onChange={(e) => setSrvUnit(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setServiceFormOpen(false)} className="px-3 py-2 text-xs">
                  Cancel
                </button>
                <button type="submit" className="rounded-xl bg-blue-900 text-white px-4 py-2 text-xs font-semibold">
                  Save Service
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
          branch={branches.find((b) => b.id === activeBranchId)}
          onClose={() => setReceiptSale(null)}
        />
      )}
    </div>
  );
};
