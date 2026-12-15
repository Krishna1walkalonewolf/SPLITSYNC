import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Plus,
  Receipt,
  Sparkles,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { apiRequest, formatMoney, todayDate } from '../api/client.js';
import SplitModal from './SplitModal.jsx';

export default function GroupsTab({
  groups,
  currentUser,
  categories,
  currency,
  onRefresh,
}) {
  const [selectedGroupId, setSelectedGroupId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [groupName, setGroupName] = useState('');
  const [groupType, setGroupType] = useState('trip');
  const [initialMembers, setInitialMembers] = useState([{ name: '', email: '' }]);

  const [addMemberOpen, setAddMemberOpen] = useState(false);
  const [memberName, setMemberName] = useState('');
  const [memberEmail, setMemberEmail] = useState('');

  const [splitModalOpen, setSplitModalOpen] = useState(false);
  const [settleTarget, setSettleTarget] = useState(null);
  const [settleAmount, setSettleAmount] = useState('');
  const [error, setError] = useState('');

  async function loadDetail(id) {
    setLoadingDetail(true);
    try {
      const data = await apiRequest(`/api/groups/${id}`);
      setDetail(data);
    } finally {
      setLoadingDetail(false);
    }
  }

  useEffect(() => {
    if (selectedGroupId) {
      loadDetail(selectedGroupId);
    } else {
      setDetail(null);
    }
  }, [selectedGroupId]);

  async function handleCreateGroup(e) {
    e.preventDefault();
    setError('');
    try {
      const members = initialMembers.filter((m) => m.email.trim());
      const res = await apiRequest('/api/groups', {
        method: 'POST',
        body: JSON.stringify({ name: groupName, type: groupType, members }),
      });
      setCreateOpen(false);
      setGroupName('');
      setInitialMembers([{ name: '', email: '' }]);
      await onRefresh();
      setSelectedGroupId(res.group.id);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleAddMember(e) {
    e.preventDefault();
    setError('');
    try {
      await apiRequest(`/api/groups/${selectedGroupId}/members`, {
        method: 'POST',
        body: JSON.stringify({ name: memberName, email: memberEmail }),
      });
      setAddMemberOpen(false);
      setMemberName('');
      setMemberEmail('');
      await Promise.all([loadDetail(selectedGroupId), onRefresh()]);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleAddExpense(payload) {
    await apiRequest(`/api/groups/${selectedGroupId}/expenses`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    await Promise.all([loadDetail(selectedGroupId), onRefresh()]);
  }

  async function handleDeleteExpense(expenseId) {
    await apiRequest(`/api/groups/${selectedGroupId}/expenses/${expenseId}`, {
      method: 'DELETE',
    });
    await Promise.all([loadDetail(selectedGroupId), onRefresh()]);
  }

  async function handleSettle(e) {
    e.preventDefault();
    if (!settleTarget) return;
    await apiRequest(`/api/groups/${selectedGroupId}/settle`, {
      method: 'POST',
      body: JSON.stringify({
        fromUserId: settleTarget.fromUserId,
        toUserId: settleTarget.toUserId,
        amount: Number(settleAmount),
        settledDate: todayDate(),
      }),
    });
    setSettleTarget(null);
    await Promise.all([loadDetail(selectedGroupId), onRefresh()]);
  }

  // Group Detail View
  if (selectedGroupId && detail) {
    const myBalance =
      detail.memberBalances.find((m) => m.userId === currentUser.id)?.netAmount || 0;

    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setSelectedGroupId(null)}
              className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 hover:text-white cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-xl font-bold text-white">{detail.group.name}</h2>
                <span className="px-2 py-0.5 rounded-full text-xs bg-slate-800 text-slate-300 capitalize">
                  {detail.group.type}
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                {detail.members.length} members · Your net:{' '}
                <span
                  className={
                    myBalance > 0
                      ? 'text-emerald-400 font-semibold'
                      : myBalance < 0
                      ? 'text-rose-400 font-semibold'
                      : 'text-slate-300'
                  }
                >
                  {myBalance > 0
                    ? `You get back ${formatMoney(myBalance, currency)}`
                    : myBalance < 0
                    ? `You owe ${formatMoney(-myBalance, currency)}`
                    : 'All settled up'}
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setAddMemberOpen(true)}
              className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm inline-flex items-center gap-1.5 cursor-pointer"
            >
              <UserPlus className="w-4 h-4" /> Add Member
            </button>
            <button
              onClick={() => setSplitModalOpen(true)}
              className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" /> Add Expense
            </button>
          </div>
        </div>

        {/* Simplified Debts + Member Balances */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
            <div className="flex items-center gap-2 mb-4">
              <Sparkles className="w-4 h-4 text-amber-400" />
              <h3 className="text-sm font-semibold text-white">Simplified Debts (Settle Up)</h3>
            </div>
            {detail.simplifiedDebts.length === 0 ? (
              <div className="py-6 text-center text-sm text-emerald-400 flex flex-col items-center gap-2">
                <CheckCircle2 className="w-6 h-6" />
                Everyone in this group is settled up!
              </div>
            ) : (
              <div className="space-y-2.5">
                {detail.simplifiedDebts.map((debt, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-950 border border-slate-800"
                  >
                    <div className="text-sm">
                      <span className="font-medium text-white">{debt.fromName}</span>{' '}
                      <span className="text-slate-400">owes</span>{' '}
                      <span className="font-medium text-white">{debt.toName}</span>
                      <div className="text-xs font-semibold text-amber-400 mt-0.5">
                        {formatMoney(debt.amount, currency)}
                      </div>
                    </div>
                    <button
                      onClick={() => {
                        setSettleTarget(debt);
                        setSettleAmount(String(debt.amount));
                      }}
                      className="px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-xs font-semibold cursor-pointer"
                    >
                      Settle Up
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
            <h3 className="text-sm font-semibold text-white mb-4">Member Net Balances</h3>
            <div className="space-y-2.5">
              {detail.memberBalances.map((m) => (
                <div
                  key={m.userId}
                  className="flex items-center justify-between px-3 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-sm"
                >
                  <div>
                    <span className="text-white font-medium">
                      {m.name} {m.userId === currentUser.id ? '(You)' : ''}
                    </span>
                    <p className="text-xs text-slate-500">{m.email}</p>
                  </div>
                  <span
                    className={`font-semibold ${
                      m.netAmount > 0
                        ? 'text-emerald-400'
                        : m.netAmount < 0
                        ? 'text-rose-400'
                        : 'text-slate-400'
                    }`}
                  >
                    {m.netAmount > 0
                      ? `+${formatMoney(m.netAmount, currency)}`
                      : formatMoney(m.netAmount, currency)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Expenses & Settlements Feed */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
          <h3 className="text-sm font-semibold text-white mb-4">Group Activity</h3>
          {detail.expenses.length === 0 && detail.settlements.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">
              No shared expenses in this group yet.
            </p>
          ) : (
            <div className="space-y-3">
              {detail.settlements.map((s) => (
                <div
                  key={`st-${s.id}`}
                  className="flex items-center justify-between p-3.5 rounded-xl bg-emerald-500/5 border border-emerald-500/20 text-sm"
                >
                  <div className="flex items-center gap-3">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    <div>
                      <p className="text-slate-200">
                        <strong>{s.fromName}</strong> paid <strong>{s.toName}</strong>
                      </p>
                      <p className="text-xs text-slate-400">Settlement · {s.settledDate}</p>
                    </div>
                  </div>
                  <span className="font-semibold text-emerald-400">
                    {formatMoney(s.amount, currency)}
                  </span>
                </div>
              ))}

              {detail.expenses.map((exp) => {
                const myShare = exp.shares.find((s) => s.userId === currentUser.id);
                return (
                  <div
                    key={`exp-${exp.id}`}
                    className="flex items-start justify-between gap-4 p-4 rounded-xl bg-slate-950 border border-slate-800"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-indigo-500/15 text-indigo-400 flex items-center justify-center shrink-0 mt-0.5">
                        <Receipt className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-semibold text-white">{exp.description}</span>
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 capitalize">
                            {exp.splitType}
                          </span>
                        </div>
                        <p className="text-xs text-slate-400 mt-0.5">
                          Paid by <strong className="text-slate-200">{exp.paidByName}</strong> ·{' '}
                          {exp.expenseDate} · {exp.categoryName}
                        </p>
                        <div className="flex flex-wrap gap-2 mt-2">
                          {exp.shares.map((sh) => (
                            <span
                              key={sh.userId}
                              className="text-[11px] px-2 py-0.5 rounded-md bg-slate-900 border border-slate-800 text-slate-300"
                            >
                              {sh.userName}: {formatMoney(sh.shareAmount, currency)}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="text-right shrink-0 flex items-start gap-2">
                      <div>
                        <div className="text-sm font-bold text-white">
                          {formatMoney(exp.amount, currency)}
                        </div>
                        {myShare && (
                          <div className="text-xs text-slate-400">
                            Your share: {formatMoney(myShare.shareAmount, currency)}
                          </div>
                        )}
                      </div>
                      <button
                        onClick={() => handleDeleteExpense(exp.id)}
                        className="p-1.5 text-slate-500 hover:text-rose-400 cursor-pointer"
                        title="Delete expense"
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

        {/* Modals inside detail view */}
        {splitModalOpen && (
          <SplitModal
            title={`Add Expense to ${detail.group.name}`}
            members={detail.members}
            currentUserId={currentUser.id}
            categories={categories}
            currency={currency}
            onClose={() => setSplitModalOpen(false)}
            onSubmit={handleAddExpense}
          />
        )}

        {addMemberOpen && (
          <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6">
              <div className="flex items-center justify-between mb-4">
                <h3 className="text-base font-semibold text-white">Add Group Member</h3>
                <button
                  onClick={() => setAddMemberOpen(false)}
                  className="text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              {error && <p className="text-xs text-rose-400 mb-3">{error}</p>}
              <form onSubmit={handleAddMember} className="space-y-3">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Name</label>
                  <input
                    type="text"
                    required
                    value={memberName}
                    onChange={(e) => setMemberName(e.target.value)}
                    placeholder="Friend's name"
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Email</label>
                  <input
                    type="email"
                    required
                    value={memberEmail}
                    onChange={(e) => setMemberEmail(e.target.value)}
                    placeholder="friend@example.com"
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm"
                  />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setAddMemberOpen(false)}
                    className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 text-sm cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-xl bg-emerald-500 text-slate-950 font-semibold text-sm cursor-pointer"
                  >
                    Add Member
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {settleTarget && (
          <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="w-full max-w-sm bg-slate-900 border border-slate-800 rounded-2xl p-6">
              <h3 className="text-base font-semibold text-white mb-2">Record Settlement</h3>
              <p className="text-xs text-slate-400 mb-4">
                <strong>{settleTarget.fromName}</strong> pays <strong>{settleTarget.toName}</strong>
              </p>
              <form onSubmit={handleSettle} className="space-y-4">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Amount</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={settleAmount}
                    onChange={(e) => setSettleAmount(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm"
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setSettleTarget(null)}
                    className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 text-sm cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-xl bg-emerald-500 text-slate-950 font-semibold text-sm cursor-pointer"
                  >
                    Confirm Payment
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    );
  }

  // Groups Grid View
  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold text-white">Splitwise Groups</h2>
          <p className="text-xs text-slate-400">
            Create groups for trips, roommates, or projects with automatic debt simplification.
          </p>
        </div>
        <button
          onClick={() => setCreateOpen(true)}
          className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm inline-flex items-center gap-2 cursor-pointer"
        >
          <Plus className="w-4 h-4" /> Create Group
        </button>
      </div>

      {loadingDetail && (
        <div className="text-sm text-slate-400 py-4">Loading group details...</div>
      )}

      {groups.length === 0 ? (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-10 text-center text-slate-400 text-sm">
          You have no groups yet. Create one to start splitting expenses!
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {groups.map((g) => (
            <div
              key={g.id}
              onClick={() => setSelectedGroupId(g.id)}
              className="bg-slate-900 border border-slate-800 hover:border-emerald-500/50 rounded-2xl p-5 cursor-pointer transition flex flex-col justify-between gap-4"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="w-10 h-10 rounded-xl bg-indigo-500/15 text-indigo-400 flex items-center justify-center">
                    <Users className="w-5 h-5" />
                  </div>
                  <span className="px-2.5 py-0.5 rounded-full text-xs bg-slate-800 text-slate-300 capitalize">
                    {g.type}
                  </span>
                </div>
                <h3 className="mt-3 text-base font-semibold text-white">{g.name}</h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  {g.memberCount} members · Total spent: {formatMoney(g.totalSpent, currency)}
                </p>
              </div>

              <div className="pt-3 border-t border-slate-800 flex items-center justify-between text-sm">
                <span className="text-xs text-slate-400">Your status</span>
                <span
                  className={`font-semibold ${
                    g.myNetAmount > 0
                      ? 'text-emerald-400'
                      : g.myNetAmount < 0
                      ? 'text-rose-400'
                      : 'text-slate-400'
                  }`}
                >
                  {g.myNetAmount > 0
                    ? `Owed ${formatMoney(g.myNetAmount, currency)}`
                    : g.myNetAmount < 0
                    ? `Owe ${formatMoney(-g.myNetAmount, currency)}`
                    : 'Settled up'}
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create Group Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-semibold text-white">Create Split Group</h3>
              <button
                onClick={() => setCreateOpen(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {error && <p className="text-xs text-rose-400 mb-3">{error}</p>}
            <form onSubmit={handleCreateGroup} className="space-y-4">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Group Name</label>
                <input
                  type="text"
                  required
                  value={groupName}
                  onChange={(e) => setGroupName(e.target.value)}
                  placeholder="e.g., Goa Trip, Apartment 4B"
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Type</label>
                <select
                  value={groupType}
                  onChange={(e) => setGroupType(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm"
                >
                  <option value="trip">Trip</option>
                  <option value="home">Home / Roommates</option>
                  <option value="couple">Couple</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs text-slate-400">Add Friends (optional)</label>
                  <button
                    type="button"
                    onClick={() => setInitialMembers([...initialMembers, { name: '', email: '' }])}
                    className="text-xs text-emerald-400 hover:text-emerald-300 cursor-pointer"
                  >
                    + Add another
                  </button>
                </div>
                <div className="space-y-2">
                  {initialMembers.map((m, idx) => (
                    <div key={idx} className="grid grid-cols-2 gap-2">
                      <input
                        type="text"
                        value={m.name}
                        onChange={(e) => {
                          const next = [...initialMembers];
                          next[idx].name = e.target.value;
                          setInitialMembers(next);
                        }}
                        placeholder="Name"
                        className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs"
                      />
                      <input
                        type="email"
                        value={m.email}
                        onChange={(e) => {
                          const next = [...initialMembers];
                          next[idx].email = e.target.value;
                          setInitialMembers(next);
                        }}
                        placeholder="Email"
                        className="px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs"
                      />
                    </div>
                  ))}
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 text-sm cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-emerald-500 text-slate-950 font-semibold text-sm cursor-pointer"
                >
                  Create Group
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
