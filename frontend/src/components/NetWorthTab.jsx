import React, { useState } from 'react';
import {
  Banknote,
  Coins,
  CreditCard,
  Edit2,
  Landmark,
  Plus,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import { apiRequest, formatMoney } from '../api/client.js';

const ASSET_CLASS_META = {
  cash: {
    label: 'Cash & Bank',
    badgeClass: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/20',
    barColor: '#10b981',
    icon: Banknote,
    placeholder: 'e.g., Savings Account, Cash in Hand',
  },
  investment: {
    label: 'Investments',
    badgeClass: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/20',
    barColor: '#6366f1',
    icon: TrendingUp,
    placeholder: 'e.g., Index Funds, Stocks, FD',
  },
  precious_metal: {
    label: 'Precious Metals',
    badgeClass: 'bg-amber-500/15 text-amber-300 border-amber-500/20',
    barColor: '#f59e0b',
    icon: Coins,
    placeholder: 'e.g., 24K Gold, Silver Coins, Platinum',
  },
  liability: {
    label: 'Liabilities',
    badgeClass: 'bg-rose-500/15 text-rose-300 border-rose-500/20',
    barColor: '#f43f5e',
    icon: CreditCard,
    placeholder: 'e.g., Credit Card, Personal Loan',
  },
};

export default function NetWorthTab({ netWorth, currency, onRefresh }) {
  const [filterClass, setFilterClass] = useState('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState(null);
  const [form, setForm] = useState({
    name: '',
    assetClass: 'cash',
    amount: '',
    quantity: '',
    unit: '',
    notes: '',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const items = netWorth?.items || [];
  const totals = netWorth?.totals || {
    cashHoldings: 0,
    personalIncome: 0,
    personalExpenses: 0,
    directPersonalExpenses: 0,
    splitwiseCashFlow: 0,
    cash: 0,
    investments: 0,
    preciousMetals: 0,
    liabilities: 0,
    grossAssets: 0,
    splitwiseNet: 0,
    assetsNetWorth: 0,
    totalNetWorth: 0,
  };

  const filteredItems =
    filterClass === 'all' ? items : items.filter((item) => item.assetClass === filterClass);

  const positiveCash = Math.max(totals.cash, 0);
  const allocTotal = positiveCash + totals.investments + totals.preciousMetals;
  const pct = (val) => (allocTotal > 0 ? Math.round((Math.max(val, 0) / allocTotal) * 100) : 0);
  const netCashFlow =
    (totals.personalIncome || 0) -
    (totals.directPersonalExpenses || 0) +
    (totals.splitwiseCashFlow || 0);

  function openCreate(defaultClass = 'cash') {
    setEditingItem(null);
    setForm({
      name: '',
      assetClass: defaultClass,
      amount: '',
      quantity: '',
      unit: defaultClass === 'precious_metal' ? 'g' : '',
      notes: '',
    });
    setError('');
    setModalOpen(true);
  }

  function openEdit(item) {
    setEditingItem(item);
    setForm({
      name: item.name,
      assetClass: item.assetClass,
      amount: String(item.amount),
      quantity: item.quantity !== null && item.quantity !== undefined ? String(item.quantity) : '',
      unit: item.unit || '',
      notes: item.notes || '',
    });
    setError('');
    setModalOpen(true);
  }

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const payload = {
        name: form.name,
        assetClass: form.assetClass,
        amount: Number(form.amount),
        quantity: form.quantity !== '' ? Number(form.quantity) : null,
        unit: form.unit,
        notes: form.notes,
      };
      if (editingItem) {
        await apiRequest(`/api/networth/${editingItem.id}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
      } else {
        await apiRequest('/api/networth', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
      }
      setModalOpen(false);
      await onRefresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(id) {
    await apiRequest(`/api/networth/${id}`, { method: 'DELETE' });
    await onRefresh();
  }

  return (
    <div className="space-y-6">
      {/* Total Net Worth Hero Banner */}
      <div className="bg-gradient-to-br from-emerald-600/15 via-slate-900 to-indigo-600/15 border border-slate-800 rounded-2xl p-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-medium text-emerald-400 uppercase tracking-wider">
            <Landmark className="w-4 h-4" />
            Total Net Worth
          </div>
          <div className="mt-2 text-3xl sm:text-4xl font-bold text-white">
            {formatMoney(totals.totalNetWorth, currency)}
          </div>
          <p className="mt-1.5 text-xs text-slate-400">
            Cash ({formatMoney(totals.cash, currency)}) + Investments (
            {formatMoney(totals.investments, currency)}) + Precious Metals (
            {formatMoney(totals.preciousMetals, currency)})
            {totals.liabilities > 0 ? ` − Liabilities (${formatMoney(totals.liabilities, currency)})` : ''}
            {totals.splitwiseNet !== 0
              ? ` ${totals.splitwiseNet >= 0 ? '+' : '−'} Splitwise Net (${formatMoney(
                  Math.abs(totals.splitwiseNet),
                  currency
                )})`
              : ''}
          </p>
        </div>

        <button
          onClick={() => openCreate('cash')}
          className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm inline-flex items-center gap-2 transition cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          Add Asset / Holding
        </button>
      </div>

      {/* Category Breakdown Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div
          onClick={() => setFilterClass(filterClass === 'cash' ? 'all' : 'cash')}
          className={`bg-slate-900 border rounded-2xl p-5 cursor-pointer transition ${
            filterClass === 'cash' ? 'border-emerald-500' : 'border-slate-800 hover:border-slate-700'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-slate-400 font-medium">
            <span>Cash &amp; Bank</span>
            <Banknote className="w-4 h-4 text-emerald-400" />
          </div>
          <div className={`mt-2 text-2xl font-bold ${totals.cash < 0 ? 'text-rose-400' : 'text-white'}`}>
            {formatMoney(totals.cash, currency)}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Holdings: {formatMoney(totals.cashHoldings || 0, currency)} · Net expenses/income:{' '}
            <span className={netCashFlow >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
              {netCashFlow >= 0 ? '+' : ''}
              {formatMoney(netCashFlow, currency)}
            </span>
          </p>
        </div>

        <div
          onClick={() => setFilterClass(filterClass === 'investment' ? 'all' : 'investment')}
          className={`bg-slate-900 border rounded-2xl p-5 cursor-pointer transition ${
            filterClass === 'investment' ? 'border-indigo-500' : 'border-slate-800 hover:border-slate-700'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-slate-400 font-medium">
            <span>Investments</span>
            <TrendingUp className="w-4 h-4 text-indigo-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-white">
            {formatMoney(totals.investments, currency)}
          </div>
          <p className="mt-1 text-xs text-slate-500">{pct(totals.investments)}% of gross assets</p>
        </div>

        <div
          onClick={() => setFilterClass(filterClass === 'precious_metal' ? 'all' : 'precious_metal')}
          className={`bg-slate-900 border rounded-2xl p-5 cursor-pointer transition ${
            filterClass === 'precious_metal'
              ? 'border-amber-500'
              : 'border-slate-800 hover:border-slate-700'
          }`}
        >
          <div className="flex items-center justify-between text-xs text-slate-400 font-medium">
            <span>Precious Metals</span>
            <Coins className="w-4 h-4 text-amber-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-white">
            {formatMoney(totals.preciousMetals, currency)}
          </div>
          <p className="mt-1 text-xs text-slate-500">{pct(totals.preciousMetals)}% of gross assets</p>
        </div>
      </div>

      {/* Allocation Bar */}
      {allocTotal > 0 && (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-white">Asset Allocation</h3>
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                Cash ({pct(positiveCash)}%)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-indigo-500" />
                Investments ({pct(totals.investments)}%)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
                Precious Metals ({pct(totals.preciousMetals)}%)
              </span>
            </div>
          </div>
          <div className="h-3 w-full rounded-full bg-slate-800 overflow-hidden flex">
            {positiveCash > 0 && (
              <div
                className="h-full bg-emerald-500 transition-all"
                style={{ width: `${(positiveCash / allocTotal) * 100}%` }}
              />
            )}
            {totals.investments > 0 && (
              <div
                className="h-full bg-indigo-500 transition-all"
                style={{ width: `${(totals.investments / allocTotal) * 100}%` }}
              />
            )}
            {totals.preciousMetals > 0 && (
              <div
                className="h-full bg-amber-500 transition-all"
                style={{ width: `${(totals.preciousMetals / allocTotal) * 100}%` }}
              />
            )}
          </div>
        </div>
      )}

      {/* Filter Pills + Holdings Table */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
        <div className="p-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {[
              { id: 'all', label: 'All Holdings' },
              { id: 'cash', label: 'Cash' },
              { id: 'investment', label: 'Investments' },
              { id: 'precious_metal', label: 'Precious Metals' },
              { id: 'liability', label: 'Liabilities' },
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => setFilterClass(tab.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-medium transition cursor-pointer ${
                  filterClass === tab.id
                    ? 'bg-emerald-500 text-slate-950 font-semibold'
                    : 'bg-slate-950 text-slate-400 hover:text-white border border-slate-800'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <span className="text-xs text-slate-400">{filteredItems.length} entries</span>
        </div>

        {filteredItems.length === 0 ? (
          <div className="p-10 text-center text-slate-500 text-sm">
            No holdings recorded in this category yet. Click "Add Asset / Holding" to get started.
          </div>
        ) : (
          <div className="divide-y divide-slate-800/80">
            {filteredItems.map((item) => {
              const meta = ASSET_CLASS_META[item.assetClass] || ASSET_CLASS_META.cash;
              const Icon = meta.icon;
              return (
                <div
                  key={item.id}
                  className="p-4 flex items-center justify-between gap-4 hover:bg-slate-800/30 transition"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${meta.badgeClass}`}
                    >
                      <Icon className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold text-white truncate">{item.name}</span>
                        <span className={`text-[11px] px-2 py-0.5 rounded-full border ${meta.badgeClass}`}>
                          {meta.label}
                        </span>
                        {item.quantity !== null && item.quantity !== undefined && (
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300">
                            {item.quantity} {item.unit || 'units'}
                          </span>
                        )}
                      </div>
                      {item.notes && <p className="text-xs text-slate-400 mt-0.5 truncate">{item.notes}</p>}
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <span
                      className={`text-sm font-bold ${
                        item.assetClass === 'liability' ? 'text-rose-400' : 'text-white'
                      }`}
                    >
                      {item.assetClass === 'liability' ? '-' : ''}
                      {formatMoney(item.amount, currency)}
                    </span>
                    <button
                      onClick={() => openEdit(item)}
                      className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 cursor-pointer"
                      title="Edit"
                    >
                      <Edit2 className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => handleDelete(item.id)}
                      className="p-1.5 text-slate-400 hover:text-rose-400 rounded-lg hover:bg-slate-800 cursor-pointer"
                      title="Delete"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Add/Edit Holding Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-5">
              <h3 className="text-lg font-semibold text-white">
                {editingItem ? 'Edit Holding' : 'Add Net Worth Holding'}
              </h3>
              <button
                onClick={() => setModalOpen(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {error && (
              <div className="mb-4 px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
                {error}
              </div>
            )}

            <form onSubmit={handleSave} className="space-y-4">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Category</label>
                <select
                  value={form.assetClass}
                  onChange={(e) => setForm({ ...form, assetClass: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm focus:outline-none focus:border-emerald-500"
                >
                  <option value="cash">Cash &amp; Bank</option>
                  <option value="investment">Investments (Stocks, Mutual Funds, FD)</option>
                  <option value="precious_metal">Precious Metals (Gold, Silver, Platinum)</option>
                  <option value="liability">Liability / Debt (Optional)</option>
                </select>
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">Holding Name</label>
                <input
                  type="text"
                  required
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder={ASSET_CLASS_META[form.assetClass]?.placeholder}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">Current Market Value</label>
                <input
                  type="number"
                  inputMode="decimal"
                  step="0.01"
                  min="0"
                  required
                  value={form.amount}
                  onChange={(e) => setForm({ ...form, amount: e.target.value })}
                  placeholder="0.00"
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-base sm:text-sm focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Quantity (optional)</label>
                  <input
                    type="number"
                    inputMode="decimal"
                    step="0.001"
                    min="0"
                    value={form.quantity}
                    onChange={(e) => setForm({ ...form, quantity: e.target.value })}
                    placeholder="e.g., 25"
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-base sm:text-sm focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Unit (optional)</label>
                  <input
                    type="text"
                    value={form.unit}
                    onChange={(e) => setForm({ ...form, unit: e.target.value })}
                    placeholder="g, oz, shares, units"
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-slate-400 mb-1">Notes (optional)</label>
                <input
                  type="text"
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  placeholder="e.g., Sovereign Gold Bond / Vault"
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 text-sm hover:bg-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm cursor-pointer"
                >
                  {saving ? 'Saving...' : editingItem ? 'Update' : 'Save Holding'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
