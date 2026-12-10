import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Edit3,
  Loader2,
  Plus,
  Printer,
  Search,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../components/Toast';
import { saveCyberService, seedDefaultCyberServices } from '../services/firestoreService';
import { SaveErrorBanner } from '../components/SaveErrorBanner';
import { handleSaveFailure, SaveErrorState } from '../utils/safeSave';
import { cyberServiceSchema } from '../utils/validation';
import { CyberService, formatKES } from '../types';

const SERVICE_CATEGORIES = [
  'Printing',
  'Copying',
  'Scanning',
  'Typing',
  'Photography',
  'Finishing',
  'Documents',
  'Government',
  'Other',
];

export const CyberServicesPage: React.FC<{
  services: CyberService[];
  onQuickBill?: () => void;
}> = ({ services, onQuickBill }) => {
  const { user, business, member, permissions, isReadOnlyInspect } = useAuth();
  const { showToast } = useToast();

  const [search, setSearch] = useState('');
  const [catFilter, setCatFilter] = useState('All');
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CyberService | null>(null);

  const [name, setName] = useState('');
  const [category, setCategory] = useState('Printing');
  const [price, setPrice] = useState('');
  const [unit, setUnit] = useState('page');
  const [active, setActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [seeding, setSeeding] = useState(false);
  const [pageError, setPageError] = useState<SaveErrorState | null>(null);
  const [modalError, setModalError] = useState<SaveErrorState | null>(null);

  const canManage =
    !isReadOnlyInspect &&
    (member?.role === 'owner' || member?.role === 'manager' || Boolean(permissions.manageCyber));

  const categories = useMemo(() => {
    const set = new Set<string>(['All']);
    for (const s of services) {
      if (s.category) set.add(s.category);
    }
    return Array.from(set);
  }, [services]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return services.filter((s) => {
      if (catFilter !== 'All' && s.category !== catFilter) return false;
      if (!q) return true;
      return s.name.toLowerCase().includes(q) || s.category.toLowerCase().includes(q);
    });
  }, [services, catFilter, search]);

  const openNew = () => {
    setEditing(null);
    setName('');
    setCategory('Printing');
    setPrice('');
    setUnit('page');
    setActive(true);
    setModalOpen(true);
  };

  const openEdit = (srv: CyberService) => {
    setEditing(srv);
    setName(srv.name);
    setCategory(srv.category);
    setPrice(String(srv.price));
    setUnit(srv.unit);
    setActive(srv.active);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnlyInspect || !business || saving) return;
    const parsed = cyberServiceSchema.safeParse({
      name,
      category,
      price,
      unit,
    });
    if (!parsed.success) {
      showToast(parsed.error.issues[0]?.message || 'Check service details.', 'error');
      return;
    }

    setSaving(true);
    setModalError(null);
    try {
      await saveCyberService(
        business.id,
        {
          id: editing?.id,
          name: parsed.data.name,
          category: parsed.data.category,
          price: parsed.data.price,
          unit: parsed.data.unit,
          active,
        },
        { isUpdate: Boolean(editing) }
      );
      showToast(editing ? 'Service updated' : 'Service added to price list', 'success');
      setModalOpen(false);
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManage,
        actionLabel: 'save cyber services',
        requiredPermission: 'manageCyber',
        route: 'cyber-services-save',
        path: `businesses/${business.id}/services`,
        uid: user?.uid,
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

  const handleToggleActive = async (srv: CyberService) => {
    if (!business || !canManage) return;
    setPageError(null);
    try {
      await saveCyberService(
        business.id,
        {
          id: srv.id,
          name: srv.name,
          category: srv.category,
          price: srv.price,
          unit: srv.unit,
          active: !srv.active,
        },
        { isUpdate: true }
      );
      showToast(srv.active ? `${srv.name} paused` : `${srv.name} activated`, 'info');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManage,
        actionLabel: 'update cyber services',
        requiredPermission: 'manageCyber',
        route: 'cyber-services-toggle',
        path: `businesses/${business.id}/services/${srv.id}`,
        uid: user?.uid,
        member,
        business,
        fallbackMessage: 'Could not update service status.',
      });
      setPageError(errState);
      showToast(errState.message, 'error');
    }
  };

  const handleLoadKenyanDefaults = async () => {
    if (isReadOnlyInspect || !business || seeding) return;
    setSeeding(true);
    setPageError(null);
    try {
      await seedDefaultCyberServices(business.id);
      showToast('Loaded Kenyan Cyber & Gov services price list!', 'success');
    } catch (err) {
      const errState = await handleSaveFailure({
        err,
        uiAllowed: canManage,
        actionLabel: 'load default cyber services',
        requiredPermission: 'manageCyber',
        route: 'cyber-services-seed',
        path: `businesses/${business.id}/services`,
        uid: user?.uid,
        member,
        business,
        fallbackMessage: 'Could not load default services.',
      });
      setPageError(errState);
      showToast(errState.message, 'error');
    } finally {
      setSeeding(false);
    }
  };

  return (
    <div className="space-y-5">
      <SaveErrorBanner error={pageError} onDismiss={() => setPageError(null)} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white">
            Cyber Services & Price List
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Configure printing, photocopying, scanning, lamination, binding, and Kenyan e-Government fees (eCitizen, KRA, SHA, NTSA, HELB, KUCCPS).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onQuickBill && (
            <button
              type="button"
              onClick={onQuickBill}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[42px]"
            >
              <Printer className="w-4 h-4 text-green-600" />
              Open Quick Bill
            </button>
          )}
          {canManage && (
            <>
              <button
                type="button"
                disabled={seeding}
                onClick={() => void handleLoadKenyanDefaults()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3.5 py-2.5 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-slate-800 min-h-[42px] disabled:opacity-60"
              >
                {seeding ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4 text-green-600" />}
                Load Standard Preset
              </button>
              <button
                type="button"
                onClick={openNew}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-4 py-2.5 text-xs font-semibold min-h-[42px]"
              >
                <Plus className="w-4 h-4" />
                Add Service
              </button>
            </>
          )}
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
            placeholder="Search printing, KRA, eCitizen, lamination..."
            className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-10 pr-4 py-2.5 text-sm min-h-[42px]"
          />
        </div>
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
          {categories.map((cat) => (
            <button
              key={cat}
              onClick={() => setCatFilter(cat)}
              className={`px-3 py-2 rounded-xl text-xs font-semibold whitespace-nowrap min-h-[38px] ${
                catFilter === cat
                  ? 'bg-blue-900 text-white'
                  : 'bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {cat}
            </button>
          ))}
        </div>
      </div>

      {/* Services Table / Empty State */}
      {services.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-10 text-center space-y-4">
          <div className="w-12 h-12 rounded-2xl bg-blue-50 dark:bg-blue-950/40 text-blue-900 dark:text-blue-400 flex items-center justify-center mx-auto">
            <Printer className="w-6 h-6" />
          </div>
          <div className="max-w-md mx-auto space-y-1">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">
              No cyber services configured yet
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Add your printing, photocopy, scanning, lamination, and government portal service fees so attendants can bill customers in one tap.
            </p>
          </div>
          {canManage && (
            <div className="flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={openNew}
                className="inline-flex items-center gap-1.5 rounded-xl bg-blue-900 text-white px-4 py-2.5 text-xs font-semibold min-h-[42px]"
              >
                <Plus className="w-4 h-4" />
                Add Your First Service
              </button>
              <button
                type="button"
                disabled={seeding}
                onClick={() => void handleLoadKenyanDefaults()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-green-600 hover:bg-green-700 text-white px-4 py-2.5 text-xs font-semibold min-h-[42px]"
              >
                <Sparkles className="w-4 h-4" />
                Load 15 Standard Kenyan Cyber Services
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
                  <th className="py-3 px-4">Service Name</th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4 text-right">Fee / Price</th>
                  <th className="py-3 px-4">Unit</th>
                  <th className="py-3 px-4">Status</th>
                  {canManage && <th className="py-3 px-4 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {filtered.length === 0 ? (
                  <tr>
                    <td colSpan={canManage ? 6 : 5} className="py-10 text-center text-slate-500">
                      No services match your search.
                    </td>
                  </tr>
                ) : (
                  filtered.map((srv) => (
                    <tr key={srv.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td className="py-3 px-4 font-semibold text-slate-900 dark:text-white">
                        {srv.name}
                      </td>
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-400">
                        {srv.category}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-bold text-blue-900 dark:text-blue-400 tabular-nums">
                        {formatKES(srv.price)}
                      </td>
                      <td className="py-3 px-4 text-slate-600 dark:text-slate-400">
                        per {srv.unit}
                      </td>
                      <td className="py-3 px-4">
                        {srv.active ? (
                          <span className="inline-flex items-center gap-1 text-green-600 font-semibold">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Active
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-slate-400 font-semibold">
                            <XCircle className="w-3.5 h-3.5" /> Paused
                          </span>
                        )}
                      </td>
                      {canManage && (
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEdit(srv)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              <Edit3 className="w-3.5 h-3.5" /> Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleToggleActive(srv)}
                              className="rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              {srv.active ? 'Pause' : 'Activate'}
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Add/Edit Service Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {editing ? 'Edit Service' : 'Add Cyber / Gov Service'}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)} className="text-xs text-slate-500">
                Close
              </button>
            </div>
            <form onSubmit={handleSave} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Service Name</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. KRA Nil Returns / Colour Print"
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold mb-1">Category</label>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  >
                    {SERVICE_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-semibold mb-1">Unit</label>
                  <input
                    type="text"
                    required
                    value={unit}
                    onChange={(e) => setUnit(e.target.value)}
                    placeholder="page / service / book"
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1">Service Fee / Price (KES)</label>
                <input
                  type="number"
                  min={0}
                  step="1"
                  required
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-sm font-mono"
                />
              </div>

              <label className="flex items-center gap-2 text-xs font-semibold">
                <input
                  type="checkbox"
                  checked={active}
                  onChange={(e) => setActive(e.target.checked)}
                />
                Show this service in Quick Bill POS
              </label>

              <SaveErrorBanner error={modalError} onDismiss={() => setModalError(null)} />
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
                  disabled={saving}
                  className="rounded-xl bg-blue-900 hover:bg-blue-800 text-white px-5 py-2 text-xs font-semibold min-h-[40px] disabled:opacity-60"
                >
                  {saving ? 'Saving...' : 'Save Service'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
