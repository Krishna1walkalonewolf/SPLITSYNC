import React, { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { formatMoney, todayDate } from '../api/client.js';

export default function SplitModal({
  title = 'Add Split Expense',
  members,
  currentUserId,
  categories = [],
  currency,
  initialExpense = null,
  onClose,
  onSubmit,
}) {
  const [description, setDescription] = useState(initialExpense?.description || '');
  const [amount, setAmount] = useState(
    initialExpense?.amount != null ? String(initialExpense.amount) : ''
  );
  const [paidBy, setPaidBy] = useState(
    String(initialExpense?.paidBy || currentUserId)
  );
  const [splitType, setSplitType] = useState(initialExpense?.splitType || 'equal');
  const [categoryName, setCategoryName] = useState(
    initialExpense?.categoryName || 'Food & Dining'
  );
  const [expenseDate, setExpenseDate] = useState(
    initialExpense?.expenseDate || todayDate()
  );
  const [notes, setNotes] = useState(initialExpense?.notes || '');
  const [trackPersonalShare, setTrackPersonalShare] = useState(() =>
    initialExpense
      ? Boolean(initialExpense.trackedUserIds?.includes(currentUserId))
      : true
  );

  const [selectedIds, setSelectedIds] = useState(() =>
    initialExpense?.shares?.length
      ? initialExpense.shares.map((s) => s.userId)
      : members.map((m) => m.id)
  );
  const [values, setValues] = useState(() => {
    const init = {};
    const initialType = initialExpense?.splitType || 'equal';
    const equalPct = members.length ? (100 / members.length).toFixed(2) : '0';
    for (const m of members) {
      const share = initialExpense?.shares?.find((s) => s.userId === m.id);
      if (share && initialExpense) {
        if (initialType === 'exact') init[m.id] = String(share.shareAmount);
        else if (initialType === 'percentage') {
          init[m.id] =
            share.rawValue != null
              ? String(share.rawValue)
              : initialExpense.amount
              ? ((share.shareAmount / initialExpense.amount) * 100).toFixed(2)
              : '0';
        } else if (initialType === 'shares') {
          init[m.id] = share.rawValue != null ? String(share.rawValue) : '1';
        } else {
          init[m.id] = equalPct;
        }
      } else {
        init[m.id] = initialType === 'shares' ? '1' : equalPct;
      }
    }
    return init;
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const expenseCategories = categories.filter((c) => c.type === 'expense');

  function toggleParticipant(id) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  function handleSplitTypeChange(nextType) {
    setSplitType(nextType);
    const active = members.filter((m) => selectedIds.includes(m.id));
    const count = active.length || 1;
    const totalNum = Number(amount || 0);
    const nextVals = {};
    for (const m of members) {
      if (nextType === 'shares') nextVals[m.id] = '1';
      else if (nextType === 'percentage') nextVals[m.id] = (100 / count).toFixed(2);
      else if (nextType === 'exact') nextVals[m.id] = totalNum ? (totalNum / count).toFixed(2) : '0';
      else nextVals[m.id] = '';
    }
    setValues(nextVals);
  }

  const preview = useMemo(() => {
    const total = Number(amount || 0);
    const active = members.filter((m) => selectedIds.includes(m.id));
    if (!active.length || total <= 0) return { valid: false, rows: [], hint: '' };

    if (splitType === 'equal') {
      const each = total / active.length;
      return {
        valid: true,
        rows: active.map((m) => ({ userId: m.id, name: m.name, share: each })),
        hint: `${formatMoney(each, currency)} per person`,
      };
    }

    if (splitType === 'exact') {
      const sum = active.reduce((acc, m) => acc + Number(values[m.id] || 0), 0);
      const diff = total - sum;
      return {
        valid: Math.abs(diff) < 0.01,
        rows: active.map((m) => ({ userId: m.id, name: m.name, share: Number(values[m.id] || 0) })),
        hint:
          Math.abs(diff) < 0.01
            ? 'Exact split balances to 100%'
            : `Remaining to assign: ${formatMoney(diff, currency)}`,
      };
    }

    if (splitType === 'percentage') {
      const sum = active.reduce((acc, m) => acc + Number(values[m.id] || 0), 0);
      const diff = 100 - sum;
      return {
        valid: Math.abs(diff) <= 0.05,
        rows: active.map((m) => ({
          userId: m.id,
          name: m.name,
          share: (total * Number(values[m.id] || 0)) / 100,
        })),
        hint:
          Math.abs(diff) <= 0.05
            ? 'Percentages sum to 100%'
            : `Remaining: ${diff.toFixed(2)}%`,
      };
    }

    if (splitType === 'shares') {
      const sum = active.reduce((acc, m) => acc + Number(values[m.id] || 0), 0);
      return {
        valid: sum > 0,
        rows: active.map((m) => ({
          userId: m.id,
          name: m.name,
          share: sum > 0 ? (total * Number(values[m.id] || 0)) / sum : 0,
        })),
        hint: sum > 0 ? `Total ${sum} shares` : 'Enter positive shares',
      };
    }

    return { valid: false, rows: [], hint: '' };
  }, [amount, members, selectedIds, splitType, values, currency]);

  async function handleSubmit(e) {
    e.preventDefault();
    if (selectedIds.length === 0) {
      setError('Select at least one participant');
      return;
    }
    setError('');
    setSaving(true);
    try {
      const participants = selectedIds.map((id) => ({
        userId: id,
        ...(splitType !== 'equal' ? { value: Number(values[id] || 0) } : {}),
      }));
      await onSubmit({
        description,
        categoryName,
        amount: Number(amount),
        paidBy: Number(paidBy),
        splitType,
        participants,
        expenseDate,
        notes,
        trackPersonalShare,
      });
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto bg-slate-900 border border-slate-800 rounded-2xl p-6 shadow-2xl">
        <div className="flex items-center justify-between mb-5">
          <h3 className="text-lg font-semibold text-white">{title}</h3>
          <button onClick={onClose} className="text-slate-400 hover:text-white cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        {error && (
          <div className="mb-4 px-3 py-2 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs text-slate-400 mb-1">Description</label>
            <input
              type="text"
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g., Dinner, Cab ride, Hotel"
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Total Amount</label>
              <input
                type="number"
                inputMode="decimal"
                step="0.01"
                min="0.01"
                required
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder="0.00"
                className="w-full px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-base sm:text-sm focus:outline-none focus:border-emerald-500"
              />
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Date</label>
              <input
                type="date"
                required
                value={expenseDate}
                onChange={(e) => setExpenseDate(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm focus:outline-none focus:border-emerald-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-400 mb-1">Paid By</label>
              <select
                value={paidBy}
                onChange={(e) => setPaidBy(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm focus:outline-none focus:border-emerald-500"
              >
                {members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.id === currentUserId ? `${m.name} (You)` : m.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-slate-400 mb-1">Category</label>
              <select
                value={categoryName}
                onChange={(e) => setCategoryName(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm focus:outline-none focus:border-emerald-500"
              >
                {(expenseCategories.length
                  ? expenseCategories
                  : [{ name: 'Food & Dining' }, { name: 'Travel' }, { name: 'Housing & Rent' }, { name: 'Other Expense' }]
                ).map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Split Type Selector */}
          <div>
            <label className="block text-xs text-slate-400 mb-1.5">Split Method</label>
            <div className="grid grid-cols-4 gap-1.5 p-1 bg-slate-950 rounded-xl border border-slate-800">
              {[
                { id: 'equal', label: 'Equal' },
                { id: 'exact', label: 'Exact' },
                { id: 'percentage', label: '%' },
                { id: 'shares', label: 'Shares' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => handleSplitTypeChange(tab.id)}
                  className={`py-1.5 text-xs font-medium rounded-lg transition cursor-pointer ${
                    splitType === tab.id
                      ? 'bg-emerald-500 text-slate-950 font-semibold'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Participants */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-slate-400">Split Between</span>
              {preview.hint && (
                <span className={preview.valid ? 'text-emerald-400' : 'text-amber-400'}>
                  {preview.hint}
                </span>
              )}
            </div>
            <div className="space-y-2 max-h-44 overflow-y-auto pr-1">
              {members.map((m) => {
                const checked = selectedIds.includes(m.id);
                const previewRow = preview.rows.find((r) => r.userId === m.id);
                return (
                  <div
                    key={m.id}
                    className="flex items-center justify-between gap-3 px-3 py-2 rounded-xl bg-slate-950 border border-slate-800"
                  >
                    <label className="flex items-center gap-2.5 text-sm text-white cursor-pointer flex-1 min-w-0">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleParticipant(m.id)}
                        className="accent-emerald-500 rounded"
                      />
                      <span className="truncate">
                        {m.name} {m.id === currentUserId ? '(You)' : ''}
                      </span>
                    </label>

                    {checked && splitType !== 'equal' ? (
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={values[m.id] ?? ''}
                          onChange={(e) =>
                            setValues((prev) => ({ ...prev, [m.id]: e.target.value }))
                          }
                          className="w-20 px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-white text-xs text-right focus:outline-none focus:border-emerald-500"
                        />
                        <span className="text-xs text-slate-400 w-6">
                          {splitType === 'percentage' ? '%' : splitType === 'shares' ? 'sh' : ''}
                        </span>
                      </div>
                    ) : (
                      <span className="text-xs text-slate-400">
                        {checked && previewRow ? formatMoney(previewRow.share, currency) : 'Excluded'}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={trackPersonalShare}
              onChange={(e) => setTrackPersonalShare(e.target.checked)}
              className="accent-emerald-500 rounded"
            />
            Also track my share in Personal Expenses & monthly budgets
          </label>

          <div>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional notes..."
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm focus:outline-none focus:border-emerald-500"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 text-sm hover:bg-slate-700 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-semibold text-sm cursor-pointer"
            >
              {saving ? 'Saving...' : initialExpense ? 'Save Changes' : 'Add Split Expense'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
