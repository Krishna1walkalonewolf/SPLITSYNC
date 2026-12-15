import React, { useState } from 'react';
import { Check, Pencil, Plus, Trash2 } from 'lucide-react';
import { apiRequest, formatMoney } from '../api/client.js';

export default function BudgetsTab({ month, budgets, categories, currency, onRefresh }) {
  const [editingCatId, setEditingCatId] = useState(null);
  const [limitInput, setLimitInput] = useState('');
  const [catName, setCatName] = useState('');
  const [catType, setCatType] = useState('expense');
  const [catColor, setCatColor] = useState('#6366f1');
  const [error, setError] = useState('');

  async function saveBudget(categoryId) {
    setError('');
    try {
      await apiRequest('/api/personal/budgets', {
        method: 'PUT',
        body: JSON.stringify({
          categoryId,
          month,
          limitAmount: Number(limitInput || 0),
        }),
      });
      setEditingCatId(null);
      await onRefresh();
    } catch (err) {
      setError(err.message);
    }
  }

  async function removeBudget(budgetId) {
    await apiRequest(`/api/personal/budgets/${budgetId}`, { method: 'DELETE' });
    await onRefresh();
  }

  async function createCategory(e) {
    e.preventDefault();
    setError('');
    try {
      await apiRequest('/api/personal/categories', {
        method: 'POST',
        body: JSON.stringify({ name: catName, type: catType, color: catColor }),
      });
      setCatName('');
      await onRefresh();
    } catch (err) {
      setError(err.message);
    }
  }

  async function deleteCategory(id) {
    await apiRequest(`/api/personal/categories/${id}`, { method: 'DELETE' });
    await onRefresh();
  }

  return (
    <div className="space-y-6">
      {error && (
        <div className="px-4 py-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-sm">
          {error}
        </div>
      )}

      {/* Monthly Category Budgets */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className="text-base font-semibold text-white">Monthly Category Budgets ({month})</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Set monthly spending limits and track real-time usage across categories.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {budgets.map((b) => {
            const isEditing = editingCatId === b.categoryId;
            const pct = b.percentUsed !== null ? Math.min(100, b.percentUsed) : 0;
            const over = (b.percentUsed || 0) > 100;
            const warn = !over && pct >= 80;

            return (
              <div
                key={b.categoryId}
                className="p-4 rounded-xl bg-slate-950 border border-slate-800 flex flex-col justify-between gap-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="w-3 h-3 rounded-full" style={{ backgroundColor: b.color }} />
                    <span className="text-sm font-medium text-white">{b.categoryName}</span>
                  </div>

                  {isEditing ? (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min="0"
                        step="1"
                        value={limitInput}
                        onChange={(e) => setLimitInput(e.target.value)}
                        placeholder="Limit"
                        className="w-24 px-2 py-1 rounded-lg bg-slate-900 border border-emerald-500 text-white text-xs focus:outline-none"
                      />
                      <button
                        onClick={() => saveBudget(b.categoryId)}
                        className="p-1.5 rounded-lg bg-emerald-500 text-slate-950 hover:bg-emerald-400 cursor-pointer"
                        title="Save limit"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-1">
                      <button
                        onClick={() => {
                          setEditingCatId(b.categoryId);
                          setLimitInput(b.limitAmount !== null ? String(b.limitAmount) : '');
                        }}
                        className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Pencil className="w-3 h-3" />
                        {b.limitAmount !== null ? 'Edit' : 'Set Limit'}
                      </button>
                      {b.budgetId && (
                        <button
                          onClick={() => removeBudget(b.budgetId)}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 cursor-pointer"
                          title="Clear budget"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  )}
                </div>

                <div>
                  <div className="flex justify-between text-xs mb-1.5">
                    <span className="text-slate-400">
                      Spent: <strong className="text-slate-200">{formatMoney(b.spentAmount, currency)}</strong>
                    </span>
                    <span className={over ? 'text-rose-400 font-semibold' : 'text-slate-400'}>
                      {b.limitAmount !== null
                        ? `Limit: ${formatMoney(b.limitAmount, currency)} (${b.percentUsed}%)`
                        : 'No limit set'}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${
                        b.limitAmount === null
                          ? 'bg-slate-600'
                          : over
                          ? 'bg-rose-500'
                          : warn
                          ? 'bg-amber-400'
                          : 'bg-emerald-500'
                      }`}
                      style={{ width: `${b.limitAmount !== null ? pct : 0}%` }}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Custom Categories */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6">
        <h3 className="text-base font-semibold text-white mb-4">Manage Categories</h3>
        <form onSubmit={createCategory} className="flex flex-wrap items-end gap-3 mb-5">
          <div className="flex-1 min-w-[180px]">
            <label className="block text-xs text-slate-400 mb-1">Category Name</label>
            <input
              type="text"
              required
              value={catName}
              onChange={(e) => setCatName(e.target.value)}
              placeholder="e.g., Subscriptions"
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm focus:outline-none focus:border-emerald-500"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Type</label>
            <select
              value={catType}
              onChange={(e) => setCatType(e.target.value)}
              className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm focus:outline-none focus:border-emerald-500"
            >
              <option value="expense">Expense</option>
              <option value="income">Income</option>
            </select>
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Color</label>
            <input
              type="color"
              value={catColor}
              onChange={(e) => setCatColor(e.target.value)}
              className="h-9 w-12 rounded-lg bg-slate-950 border border-slate-800 p-1 cursor-pointer"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" /> Add Category
          </button>
        </form>

        <div className="flex flex-wrap gap-2">
          {categories.map((c) => (
            <div
              key={c.id}
              className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-slate-950 border border-slate-800 text-xs text-slate-200"
            >
              <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: c.color }} />
              <span>{c.name}</span>
              <span className="text-slate-500">({c.type})</span>
              <button
                onClick={() => deleteCategory(c.id)}
                className="text-slate-500 hover:text-rose-400 cursor-pointer ml-1"
                title="Delete category"
              >
                ×
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
