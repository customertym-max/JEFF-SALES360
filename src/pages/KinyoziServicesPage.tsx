import React, { useMemo, useState } from 'react';
import {
  Archive,
  CheckCircle2,
  Clock,
  Edit3,
  Loader2,
  Percent,
  Plus,
  RotateCcw,
  Scissors,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/Toast';
import {
  KINYOZI_DEFAULT_ADDONS,
  saveKinyoziService,
  seedDefaultKinyoziServices,
  softDeleteKinyoziService,
} from '../services/firestoreService';
import { SaveErrorBanner } from '../components/SaveErrorBanner';
import { handleSaveFailure, SaveErrorState } from '../utils/safeSave';
import { kinyoziServiceSchema } from '../utils/validation';
import { formatKES, generateId, KinyoziService, KinyoziServiceAddon } from '../types';

const KINYOZI_SERVICE_CATEGORIES = [
  'Haircuts',
  'Beard & Shave',
  'Dreadlocks & Braids',
  'Wash & Grooming',
  'Salon & Beauty',
  'Other',
];

export const KinyoziServicesPage: React.FC<{
  services: KinyoziService[];
}> = ({ services }) => {
  const { business, user, member, permissions, isReadOnlyInspect } = useAuth();
  const { showToast } = useToast();

  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('All');
  const [showArchived, setShowArchived] = useState(false);

  // Add/Edit Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<KinyoziService | null>(null);
  const [name, setName] = useState('');
  const [category, setCategory] = useState('Haircuts');
  const [price, setPrice] = useState('');
  const [durationMinutes, setDurationMinutes] = useState('30');
  const [hasCommissionOverride, setHasCommissionOverride] = useState(false);
  const [defaultCommissionRate, setDefaultCommissionRate] = useState('40');
  const [priceVaries, setPriceVaries] = useState(false);
  const [addons, setAddons] = useState<KinyoziServiceAddon[]>([]);
  const [newAddonName, setNewAddonName] = useState('');
  const [newAddonPrice, setNewAddonPrice] = useState('');
  const [newAddonMinutes, setNewAddonMinutes] = useState('10');
  const [active, setActive] = useState(true);
  const [saving, setSaving] = useState(false);

  // Seed preset modal / action
  const [seedModalOpen, setSeedModalOpen] = useState(false);
  const [includeSalon, setIncludeSalon] = useState(false);
  const [seeding, setSeeding] = useState(false);

  // Archive confirm modal
  const [archiveTarget, setArchiveTarget] = useState<KinyoziService | null>(null);
  const [archiving, setArchiving] = useState(false);

  const [pageError, setPageError] = useState<SaveErrorState | null>(null);
  const [modalError, setModalError] = useState<SaveErrorState | null>(null);
  const [seedError, setSeedError] = useState<SaveErrorState | null>(null);
  const [archiveError, setArchiveError] = useState<SaveErrorState | null>(null);

  const canManage =
    !isReadOnlyInspect &&
    (member?.role === 'owner' ||
      member?.role === 'manager' ||
      Boolean(permissions.manageServices));

  const activeServices = useMemo(() => services.filter((s) => s.active), [services]);
  const archivedCount = useMemo(() => services.filter((s) => !s.active).length, [services]);

  const categories = useMemo(() => {
    const set = new Set<string>(['All', ...KINYOZI_SERVICE_CATEGORIES]);
    for (const s of services) {
      if (s.category) set.add(s.category);
    }
    return Array.from(set);
  }, [services]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return services
      .filter((s) => (showArchived ? !s.active : s.active))
      .filter((s) => catFilter === 'All' || s.category === catFilter)
      .filter((s) => !q || s.name.toLowerCase().includes(q) || s.category.toLowerCase().includes(q))
      .sort((a, b) => a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
  }, [services, showArchived, catFilter, search]);

  const avgPrice = useMemo(() => {
    if (activeServices.length === 0) return 0;
    return Math.round(activeServices.reduce((sum, s) => sum + s.price, 0) / activeServices.length);
  }, [activeServices]);

  const avgDuration = useMemo(() => {
    if (activeServices.length === 0) return 0;
    return Math.round(
      activeServices.reduce((sum, s) => sum + s.durationMinutes, 0) / activeServices.length
    );
  }, [activeServices]);

  const openNew = () => {
    if (!canManage) return;
    setEditing(null);
    setName('');
    setCategory('Haircuts');
    setPrice('');
    setDurationMinutes('30');
    setHasCommissionOverride(false);
    setDefaultCommissionRate(String(business?.settings?.kinyoziDefaultCommissionRate ?? 40));
    setPriceVaries(false);
    setAddons([]);
    setNewAddonName('');
    setNewAddonPrice('');
    setNewAddonMinutes('10');
    setActive(true);
    setModalOpen(true);
  };

  const openEdit = (srv: KinyoziService) => {
    if (!canManage) return;
    setEditing(srv);
    setName(srv.name);
    setCategory(srv.category);
    setPrice(String(srv.price));
    setDurationMinutes(String(srv.durationMinutes));
    setHasCommissionOverride(srv.defaultCommissionRate !== null && srv.defaultCommissionRate !== undefined);
    setDefaultCommissionRate(
      srv.defaultCommissionRate !== null && srv.defaultCommissionRate !== undefined
        ? String(srv.defaultCommissionRate)
        : String(business?.settings?.kinyoziDefaultCommissionRate ?? 40)
    );
    setPriceVaries(Boolean(srv.priceVaries));
    setAddons(srv.addons || []);
    setNewAddonName('');
    setNewAddonPrice('');
    setNewAddonMinutes('10');
    setActive(srv.active);
    setModalOpen(true);
  };

  const handleAddCustomAddon = () => {
    const trimmed = newAddonName.trim();
    const p = Number(newAddonPrice);
    const mins = Number(newAddonMinutes || 0);
    if (!trimmed) {
      showToast('Enter an add-on name first.', 'error');
      return;
    }
    if (Number.isNaN(p) || p < 0) {
      showToast('Add-on price cannot be negative.', 'error');
      return;
    }
    if (addons.length >= 20) {
      showToast('Maximum 20 add-ons per service.', 'error');
      return;
    }
    setAddons((prev) => [
      ...prev,
      {
        id: generateId('kadd'),
        name: trimmed.slice(0, 80),
        price: p,
        durationMinutes: Math.max(0, Math.min(480, Math.round(mins || 0))),
      },
    ]);
    setNewAddonName('');
    setNewAddonPrice('');
    setNewAddonMinutes('10');
  };

  const togglePresetAddon = (preset: KinyoziServiceAddon) => {
    const exists = addons.some((a) => a.name.toLowerCase() === preset.name.toLowerCase());
    if (exists) {
      setAddons((prev) => prev.filter((a) => a.name.toLowerCase() !== preset.name.toLowerCase()));
    } else if (addons.length < 20) {
      setAddons((prev) => [...prev, { ...preset }]);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!business || !user || saving || !canManage) return;
    const parsed = kinyoziServiceSchema.safeParse({
      name,
      category,
      price,
      durationMinutes,
      defaultCommissionRate: hasCommissionOverride ? defaultCommissionRate : null,
      priceVaries,
      addons,
    });
    if (!parsed.success) {
      showToast(parsed.error.issues[0]?.message || 'Check service details.', 'error');
      return;
    }

    setSaving(true);
    setModalError(null);
    try {
      await saveKinyoziService({
        businessId: business.id,
        service: {
          id: editing?.id,
          name: parsed.data.name,
          category: parsed.data.category,
          price: parsed.data.price,
          durationMinutes: parsed.data.durationMinutes,
          defaultCommissionRate: parsed.data.defaultCommissionRate,
          priceVaries: parsed.data.priceVaries,
          addons: parsed.data.addons,
          active,
        },
        previous: editing,
        isUpdate: Boolean(editing),
        actorUid: user.uid,
        actorName: member?.name || user.email || 'Staff',
      });
      showToast(editing ? 'Service updated' : 'Service added to price list', 'success');
      setModalOpen(false);
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManage,
        actionLabel: 'save kinyozi services',
        requiredPermission: 'manageServices',
        route: 'kinyozi-services-save',
        path: `businesses/${business.id}/kinyoziServices`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Could not save service.',
      });
      setModalError(errState);
      showToast(errState.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmArchive = async () => {
    if (!business || !user || !archiveTarget || archiving || !canManage) return;
    setArchiving(true);
    setArchiveError(null);
    try {
      await softDeleteKinyoziService({
        businessId: business.id,
        serviceId: archiveTarget.id,
        serviceName: archiveTarget.name,
        actorUid: user.uid,
        actorName: member?.name || user.email || 'Staff',
      });
      showToast(`${archiveTarget.name} archived`, 'info');
      setArchiveTarget(null);
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManage,
        actionLabel: 'archive kinyozi services',
        requiredPermission: 'manageServices',
        route: 'kinyozi-services-archive',
        path: `businesses/${business.id}/kinyoziServices/${archiveTarget.id}`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Could not archive service.',
      });
      setArchiveError(errState);
      showToast(errState.message, 'error');
    } finally {
      setArchiving(false);
    }
  };

  const handleRestore = async (srv: KinyoziService) => {
    if (!business || !user || !canManage) return;
    setPageError(null);
    try {
      await saveKinyoziService({
        businessId: business.id,
        service: {
          id: srv.id,
          name: srv.name,
          category: srv.category,
          price: srv.price,
          durationMinutes: srv.durationMinutes,
          defaultCommissionRate: srv.defaultCommissionRate,
          priceVaries: srv.priceVaries,
          addons: srv.addons || [],
          active: true,
        },
        previous: srv,
        isUpdate: true,
        actorUid: user.uid,
        actorName: member?.name || user.email || 'Staff',
      });
      showToast(`${srv.name} restored`, 'success');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManage,
        actionLabel: 'restore kinyozi services',
        requiredPermission: 'manageServices',
        route: 'kinyozi-services-restore',
        path: `businesses/${business.id}/kinyoziServices/${srv.id}`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Could not restore service.',
      });
      setPageError(errState);
      showToast(errState.message, 'error');
    }
  };

  const handleSeedDefaults = async () => {
    if (!business || !user || seeding || !canManage) return;
    setSeeding(true);
    setSeedError(null);
    try {
      const count = await seedDefaultKinyoziServices({
        businessId: business.id,
        includeSalon,
        actorUid: user.uid,
        actorName: member?.name || user.email || 'Owner',
      });
      showToast(`Loaded ${count} Kinyozi services!`, 'success');
      setSeedModalOpen(false);
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManage,
        actionLabel: 'load default kinyozi services',
        requiredPermission: 'manageServices',
        route: 'kinyozi-services-seed',
        path: `businesses/${business.id}/kinyoziServices`,
        uid: user.uid,
        member,
        business,
        fallbackMessage: 'Could not load default price list.',
      });
      setSeedError(errState);
      showToast(errState.message, 'error');
    } finally {
      setSeeding(false);
    }
  };

  return (
    <div className="space-y-5">
      <SaveErrorBanner error={pageError} onDismiss={() => setPageError(null)} />
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Kinyozi Services & Price List
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Configure haircuts, beard trims, dreadlocks, washes, salon add-ons, durations, and service commission overrides.
          </p>
        </div>

        {canManage && (
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSeedModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[44px]"
            >
              <Sparkles className="w-4 h-4 text-green-600" />
              Load Default Price List
            </button>
            <button
              type="button"
              onClick={openNew}
              className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-4 py-2.5 text-xs font-semibold min-h-[44px]"
            >
              <Plus className="w-4 h-4" />
              Add Service
            </button>
          </div>
        )}
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Active Services</div>
          <div className="text-xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">
            {activeServices.length}
          </div>
        </div>
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Average Price</div>
          <div className="text-xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">
            {formatKES(avgPrice)}
          </div>
        </div>
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Average Duration</div>
          <div className="text-xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">
            {avgDuration} min
          </div>
        </div>
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">With Add-ons</div>
          <div className="text-xl font-bold text-slate-900 dark:text-white tabular-nums mt-1">
            {activeServices.filter((s) => (s.addons?.length || 0) > 0).length}
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search skin fade, beard trim, dreadlocks, wash..."
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-10 pr-4 py-2.5 text-sm min-h-[44px]"
          />
        </div>
        <button
          type="button"
          onClick={() => setShowArchived((v) => !v)}
          className={`inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold border min-h-[44px] ${
            showArchived
              ? 'bg-amber-50 dark:bg-amber-950/30 border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
          }`}
        >
          <Archive className="w-3.5 h-3.5" />
          Archived ({archivedCount})
        </button>
      </div>

      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {categories.map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setCatFilter(cat)}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap min-h-[40px] ${
              catFilter === cat
                ? 'bg-blue-900 text-white'
                : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      {/* Empty State or List */}
      {services.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-10 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-blue-50 dark:bg-blue-950/40 text-blue-900 dark:text-blue-400 flex items-center justify-center mx-auto">
            <Scissors className="w-6 h-6" />
          </div>
          <div className="max-w-md mx-auto space-y-1">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              No Kinyozi services configured yet
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Load the ready-made Kenyan barbershop price list (Haircut, Skin Fade, Beard Trim, Dreadlocks, Wash, Facial, Massage) or add your own services.
            </p>
          </div>
          {canManage && (
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => setSeedModalOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-green-600 hover:bg-green-700 text-white px-4 py-2.5 text-xs font-semibold min-h-[44px]"
              >
                <Sparkles className="w-4 h-4" />
                Load Default Kinyozi List
              </button>
              <button
                type="button"
                onClick={openNew}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2.5 text-xs font-semibold min-h-[44px]"
              >
                <Plus className="w-4 h-4" />
                Add Custom Service
              </button>
            </div>
          )}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-8 text-center text-xs text-slate-500 dark:text-slate-400">
          No {showArchived ? 'archived' : 'active'} services match your filter.
        </div>
      ) : (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/40">
                  <th className="py-3 px-4 font-semibold">Service</th>
                  <th className="py-3 px-4 font-semibold">Category</th>
                  <th className="py-3 px-4 font-semibold">Price</th>
                  <th className="py-3 px-4 font-semibold">Duration</th>
                  <th className="py-3 px-4 font-semibold">Commission Override</th>
                  <th className="py-3 px-4 font-semibold">Add-ons</th>
                  {canManage && <th className="py-3 px-4 font-semibold text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {filtered.map((srv) => (
                  <tr key={srv.id} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900 dark:text-white">{srv.name}</div>
                      {srv.priceVaries && (
                        <span className="inline-block mt-0.5 text-[10px] font-medium px-2 py-0.5 rounded bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300">
                          Price varies at checkout
                        </span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                      {srv.category}
                    </td>
                    <td className="py-3 px-4 font-bold text-slate-900 dark:text-white tabular-nums">
                      {formatKES(srv.price)}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300 tabular-nums">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5 text-slate-400" />
                        {srv.durationMinutes} min
                      </span>
                    </td>
                    <td className="py-3 px-4 text-xs tabular-nums">
                      {srv.defaultCommissionRate !== null && srv.defaultCommissionRate !== undefined ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-green-700 dark:text-green-400">
                          <Percent className="w-3 h-3" />
                          {srv.defaultCommissionRate}%
                        </span>
                      ) : (
                        <span className="text-slate-400">Barber default</span>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-600 dark:text-slate-300">
                      {srv.addons && srv.addons.length > 0 ? (
                        <div className="flex flex-wrap gap-1">
                          {srv.addons.slice(0, 3).map((a) => (
                            <span
                              key={a.id}
                              className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[11px]"
                            >
                              {a.name} (+{a.price})
                            </span>
                          ))}
                          {srv.addons.length > 3 && (
                            <span className="text-[11px] text-slate-400">
                              +{srv.addons.length - 3} more
                            </span>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-400">None</span>
                      )}
                    </td>
                    {canManage && (
                      <td className="py-3 px-4 text-right">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => openEdit(srv)}
                            className="p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 min-h-[40px] min-w-[40px] inline-flex items-center justify-center"
                            title="Edit service"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          {srv.active ? (
                            <button
                              type="button"
                              onClick={() => setArchiveTarget(srv)}
                              className="p-2 rounded-lg text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 min-h-[40px] min-w-[40px] inline-flex items-center justify-center"
                              title="Archive service"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => void handleRestore(srv)}
                              className="p-2 rounded-lg text-green-600 hover:bg-green-50 dark:hover:bg-green-950/30 min-h-[40px] min-w-[40px] inline-flex items-center justify-center"
                              title="Restore service"
                            >
                              <RotateCcw className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Add / Edit Service Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto shadow-xl">
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {editing ? `Edit "${editing.name}"` : 'Add Kinyozi / Salon Service'}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSave(e)} className="p-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Service Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Skin Fade, Beard Trim, Dreadlocks Retwist"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm min-h-[44px]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Category *
                  </label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2.5 text-sm min-h-[44px]"
                  >
                    {KINYOZI_SERVICE_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Duration (minutes) *
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="720"
                    required
                    value={durationMinutes}
                    onChange={(e) => setDurationMinutes(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm min-h-[44px]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                    Price (KES) *
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    required
                    value={price}
                    onChange={(e) => setPrice(e.target.value)}
                    placeholder="300"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3.5 py-2.5 text-sm min-h-[44px]"
                  />
                </div>

                <div className="flex items-end pb-1">
                  <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer min-h-[40px]">
                    <input
                      type="checkbox"
                      checked={priceVaries}
                      onChange={(e) => setPriceVaries(e.target.checked)}
                      className="w-4 h-4 rounded text-blue-900"
                    />
                    Price varies at checkout (e.g. braids / dreadlocks)
                  </label>
                </div>
              </div>

              {/* Commission Override */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-2.5 bg-slate-50/70 dark:bg-slate-950/40">
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={hasCommissionOverride}
                    onChange={(e) => setHasCommissionOverride(e.target.checked)}
                    className="w-4 h-4 rounded text-blue-900"
                  />
                  Override barber default commission for this service
                </label>
                {hasCommissionOverride && (
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min="0"
                      max="100"
                      step="1"
                      value={defaultCommissionRate}
                      onChange={(e) => setDefaultCommissionRate(e.target.value)}
                      className="w-28 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-sm min-h-[40px]"
                    />
                    <span className="text-xs text-slate-500">% commission rate</span>
                  </div>
                )}
              </div>

              {/* Service Add-ons */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-3.5 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Optional One-Tap Add-ons ({addons.length}/20)
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {KINYOZI_DEFAULT_ADDONS.map((preset) => {
                    const selected = addons.some(
                      (a) => a.name.toLowerCase() === preset.name.toLowerCase()
                    );
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => togglePresetAddon(preset)}
                        className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium border ${
                          selected
                            ? 'bg-blue-900 text-white border-blue-900'
                            : 'bg-white dark:bg-slate-950 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {selected ? '✓ ' : '+ '}
                        {preset.name} (+{preset.price})
                      </button>
                    );
                  })}
                </div>

                {addons.length > 0 && (
                  <div className="space-y-1.5">
                    {addons.map((a) => (
                      <div
                        key={a.id}
                        className="flex items-center justify-between rounded-lg bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs"
                      >
                        <span>
                          <span className="font-medium text-slate-900 dark:text-white">{a.name}</span>
                          <span className="text-slate-500 ml-2">
                            +{formatKES(a.price)} • +{a.durationMinutes} min
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() => setAddons((prev) => prev.filter((item) => item.id !== a.id))}
                          className="text-red-500 hover:text-red-700 p-1"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-12 gap-2">
                  <input
                    type="text"
                    value={newAddonName}
                    onChange={(e) => setNewAddonName(e.target.value)}
                    placeholder="Custom add-on name"
                    className="col-span-5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs min-h-[38px]"
                  />
                  <input
                    type="number"
                    min="0"
                    value={newAddonPrice}
                    onChange={(e) => setNewAddonPrice(e.target.value)}
                    placeholder="+KES"
                    className="col-span-3 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs min-h-[38px]"
                  />
                  <input
                    type="number"
                    min="0"
                    value={newAddonMinutes}
                    onChange={(e) => setNewAddonMinutes(e.target.value)}
                    placeholder="+Min"
                    className="col-span-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-2.5 py-2 text-xs min-h-[38px]"
                  />
                  <button
                    type="button"
                    onClick={handleAddCustomAddon}
                    className="col-span-2 rounded-lg bg-slate-900 dark:bg-slate-700 text-white text-xs font-semibold min-h-[38px]"
                  >
                    Add
                  </button>
                </div>
              </div>

              {editing && (
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={active}
                    onChange={(e) => setActive(e.target.checked)}
                    className="w-4 h-4 rounded text-green-600"
                  />
                  Active on price list
                </label>
              )}

              <SaveErrorBanner error={modalError} onDismiss={() => setModalError(null)} />
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold min-h-[44px]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white text-xs font-semibold min-h-[44px] disabled:opacity-60"
                >
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                  {editing ? 'Save Changes' : 'Create Service'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Load Default Price List Modal */}
      {seedModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-md p-5 space-y-4 shadow-xl">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Load Kinyozi Default Price List
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Loads 15 standard barbershop services (Haircut Adult, Kids Cut, Skin Fade, Shave, Beard Trim, Haircut + Beard, Dreadlocks Retwist & Starter, Cornrows, Hair Wash, Hair Dye, Facial, Head Massage, Eyebrow Shaping, Ironing) with editable KES prices and durations.
            </p>
            <label className="flex items-start gap-2.5 p-3 rounded-xl border border-slate-200 dark:border-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={includeSalon}
                onChange={(e) => setIncludeSalon(e.target.checked)}
                className="w-4 h-4 rounded mt-0.5 text-blue-900"
              />
              <div className="text-xs">
                <div className="font-semibold text-slate-900 dark:text-white">
                  Also include Hair & Beauty Salon services (4)
                </div>
                <div className="text-slate-500 dark:text-slate-400">
                  Adds Weave, Relaxer, Manicure, and Pedicure.
                </div>
              </div>
            </label>
            <SaveErrorBanner error={seedError} onDismiss={() => setSeedError(null)} />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setSeedModalOpen(false)}
                className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold min-h-[44px]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={seeding}
                onClick={() => void handleSeedDefaults()}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-green-600 hover:bg-green-700 text-white text-xs font-semibold min-h-[44px] disabled:opacity-60"
              >
                {seeding ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                Load Services
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Archive Service Confirmation Modal */}
      {archiveTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl w-full max-w-sm p-5 space-y-4 shadow-xl">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              Archive &quot;{archiveTarget.name}&quot;?
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Historical sales and audit logs are preserved. You can restore this service anytime from the Archived tab.
            </p>
            <SaveErrorBanner error={archiveError} onDismiss={() => setArchiveError(null)} />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setArchiveTarget(null)}
                className="px-4 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 text-xs font-semibold min-h-[44px]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={archiving}
                onClick={() => void handleConfirmArchive()}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-semibold min-h-[44px] disabled:opacity-60"
              >
                {archiving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Archive className="w-4 h-4" />}
                Archive Service
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
