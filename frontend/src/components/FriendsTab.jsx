import React, { useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, Pencil, Plus, Receipt, Trash2, UserPlus, X } from 'lucide-react';
import { apiRequest, formatMoney, todayDate } from '../api/client.js';
import SplitModal from './SplitModal.jsx';

export default function FriendsTab({
  friends,
  currentUser,
  categories,
  currency,
  onRefresh,
}) {
  const [selectedFriendId, setSelectedFriendId] = useState(null);
  const [ledger, setLedger] = useState(null);
  const [addOpen, setAddOpen] = useState(false);
  const [friendName, setFriendName] = useState('');
  const [friendPhone, setFriendPhone] = useState('');
  const [friendEmail, setFriendEmail] = useState('');
  const [splitOpen, setSplitOpen] = useState(false);
  const [editingSplit, setEditingSplit] = useState(null);
  const [editingMembers, setEditingMembers] = useState([]);
  const [settleOpen, setSettleOpen] = useState(false);
  const [settleAmount, setSettleAmount] = useState('');
  const [settleDirection, setSettleDirection] = useState('i_paid');

  const [editFriendTarget, setEditFriendTarget] = useState(null);
  const [editFriendName, setEditFriendName] = useState('');
  const [editFriendPhone, setEditFriendPhone] = useState('');
  const [editFriendEmail, setEditFriendEmail] = useState('');
  const [editFriendError, setEditFriendError] = useState('');
  const [editFriendSaving, setEditFriendSaving] = useState(false);

  const [deleteFriendTarget, setDeleteFriendTarget] = useState(null);
  const [deleteFriendError, setDeleteFriendError] = useState('');
  const [deleteFriendSaving, setDeleteFriendSaving] = useState(false);

  const [error, setError] = useState('');

  async function loadLedger(id) {
    const data = await apiRequest(`/api/friends/${id}/ledger`);
    setLedger(data);
  }

  useEffect(() => {
    if (selectedFriendId) {
      loadLedger(selectedFriendId);
    } else {
      setLedger(null);
    }
  }, [selectedFriendId]);

  async function handleAddFriend(e) {
    e.preventDefault();
    setError('');
    if (!friendEmail.trim() && !friendPhone.trim()) {
      setError('Enter a mobile number or email address');
      return;
    }
    try {
      await apiRequest('/api/friends', {
        method: 'POST',
        body: JSON.stringify({ name: friendName, phone: friendPhone, email: friendEmail }),
      });
      setAddOpen(false);
      setFriendName('');
      setFriendPhone('');
      setFriendEmail('');
      await onRefresh();
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleAddDirectExpense(payload) {
    await apiRequest(`/api/friends/${selectedFriendId}/expenses`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    await Promise.all([loadLedger(selectedFriendId), onRefresh()]);
  }

  async function openEditSplitModal(exp) {
    setError('');
    if (exp.groupId) {
      try {
        const groupData = await apiRequest(`/api/groups/${exp.groupId}`);
        setEditingMembers(groupData.members || []);
      } catch {
        setEditingMembers([
          { id: currentUser.id, name: currentUser.name, email: currentUser.email },
          { id: ledger.friend.id, name: ledger.friend.name, email: ledger.friend.email },
        ]);
      }
    } else {
      setEditingMembers([
        { id: currentUser.id, name: currentUser.name, email: currentUser.email },
        { id: ledger.friend.id, name: ledger.friend.name, email: ledger.friend.email },
      ]);
    }
    setEditingSplit(exp);
  }

  async function handleUpdateFriendExpense(payload) {
    if (!editingSplit) return;
    await apiRequest(`/api/friends/${selectedFriendId}/expenses/${editingSplit.id}`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    });
    setEditingSplit(null);
    await Promise.all([loadLedger(selectedFriendId), onRefresh()]);
  }

  async function handleDeleteFriendExpense(expenseId) {
    setError('');
    try {
      await apiRequest(`/api/friends/${selectedFriendId}/expenses/${expenseId}`, {
        method: 'DELETE',
      });
      await Promise.all([loadLedger(selectedFriendId), onRefresh()]);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleDeleteFriendSettlement(settlementId) {
    setError('');
    try {
      await apiRequest(`/api/friends/${selectedFriendId}/settlements/${settlementId}`, {
        method: 'DELETE',
      });
      await Promise.all([loadLedger(selectedFriendId), onRefresh()]);
    } catch (err) {
      setError(err.message);
    }
  }

  async function handleSettle(e) {
    e.preventDefault();
    await apiRequest(`/api/friends/${selectedFriendId}/settle`, {
      method: 'POST',
      body: JSON.stringify({
        direction: settleDirection,
        amount: Number(settleAmount),
        settledDate: todayDate(),
      }),
    });
    setSettleOpen(false);
    await Promise.all([loadLedger(selectedFriendId), onRefresh()]);
  }

  function openEditFriendModal(friend) {
    setEditFriendTarget(friend);
    setEditFriendName(friend.name || '');
    setEditFriendPhone(friend.phone || '');
    setEditFriendEmail(friend.email || '');
    setEditFriendError('');
  }

  async function handleSaveFriendEdit(e) {
    e.preventDefault();
    if (!editFriendTarget) return;
    if (!editFriendEmail.trim() && !editFriendPhone.trim()) {
      setEditFriendError('Provide a mobile number or email address');
      return;
    }
    setEditFriendError('');
    setEditFriendSaving(true);
    try {
      await apiRequest(`/api/friends/${editFriendTarget.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: editFriendName,
          phone: editFriendPhone,
          email: editFriendEmail,
        }),
      });
      const updatedId = editFriendTarget.id;
      setEditFriendTarget(null);
      if (selectedFriendId === updatedId) {
        await Promise.all([loadLedger(updatedId), onRefresh()]);
      } else {
        await onRefresh();
      }
    } catch (err) {
      setEditFriendError(err.message);
    } finally {
      setEditFriendSaving(false);
    }
  }

  function openDeleteFriendModal(friend) {
    setDeleteFriendTarget(friend);
    setDeleteFriendError('');
  }

  async function handleConfirmDeleteFriend() {
    if (!deleteFriendTarget) return;
    setDeleteFriendError('');
    setDeleteFriendSaving(true);
    try {
      await apiRequest(`/api/friends/${deleteFriendTarget.id}`, {
        method: 'DELETE',
      });
      const removedId = deleteFriendTarget.id;
      setDeleteFriendTarget(null);
      if (selectedFriendId === removedId) {
        setSelectedFriendId(null);
      }
      await onRefresh();
    } catch (err) {
      setDeleteFriendError(err.message);
    } finally {
      setDeleteFriendSaving(false);
    }
  }

  const friendManageModals = (
    <>
      {editFriendTarget && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-semibold text-white">Edit Friend Details</h3>
              <button
                type="button"
                onClick={() => setEditFriendTarget(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {editFriendTarget.isClaimed ? (
              <div className="space-y-4">
                <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-300 space-y-1">
                  <p className="font-semibold text-white">{editFriendTarget.name}</p>
                  <p>{[editFriendTarget.phone, editFriendTarget.email].filter(Boolean).join(' · ')}</p>
                  <p className="text-slate-400 pt-1">
                    This friend has already created their own SPLITSYNC account, so their name,
                    mobile number, and email are managed from their profile.
                  </p>
                </div>
                <div className="flex justify-between items-center pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      const t = editFriendTarget;
                      setEditFriendTarget(null);
                      openDeleteFriendModal(t);
                    }}
                    className="text-xs text-rose-400 hover:text-rose-300 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Remove Friend
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditFriendTarget(null)}
                    className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 text-sm cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              </div>
            ) : (
              <>
                {editFriendError && (
                  <p className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/20 rounded-xl px-3 py-2 mb-3">
                    {editFriendError}
                  </p>
                )}
                <form onSubmit={handleSaveFriendEdit} className="space-y-3">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Name</label>
                    <input
                      type="text"
                      required
                      value={editFriendName}
                      onChange={(e) => setEditFriendName(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      Mobile Number (optional if email given)
                    </label>
                    <input
                      type="tel"
                      inputMode="tel"
                      value={editFriendPhone}
                      onChange={(e) => setEditFriendPhone(e.target.value)}
                      placeholder="+91 98765 43210"
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">
                      Email (optional if mobile given)
                    </label>
                    <input
                      type="email"
                      value={editFriendEmail}
                      onChange={(e) => setEditFriendEmail(e.target.value)}
                      placeholder="friend@example.com"
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm"
                    />
                  </div>
                  <div className="flex justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => setEditFriendTarget(null)}
                      className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 text-sm cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={editFriendSaving}
                      className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 font-semibold text-sm cursor-pointer"
                    >
                      {editFriendSaving ? 'Saving...' : 'Save Changes'}
                    </button>
                  </div>
                </form>
              </>
            )}
          </div>
        </div>
      )}

      {deleteFriendTarget && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-slate-900 border border-slate-800 rounded-2xl p-6">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-base font-semibold text-white">Remove Friend</h3>
              <button
                type="button"
                onClick={() => setDeleteFriendTarget(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <p className="text-xs text-slate-400 mb-4 leading-relaxed">
              Remove <strong className="text-white">{deleteFriendTarget.name}</strong> from your
              friends list? Unsettled splits must be settled or deleted first.
            </p>
            {deleteFriendError && (
              <p className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/20 rounded-xl px-3 py-2 mb-4">
                {deleteFriendError}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteFriendTarget(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 text-sm cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleteFriendSaving}
                onClick={handleConfirmDeleteFriend}
                className="px-4 py-2 rounded-xl bg-rose-500 text-white font-semibold text-sm cursor-pointer disabled:opacity-60"
              >
                {deleteFriendSaving ? 'Removing...' : 'Remove'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );

  if (selectedFriendId && ledger) {
    const f = ledger.friend;
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setSelectedFriendId(null)}
              className="p-2 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 hover:text-white cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div>
              <h2 className="text-xl font-bold text-white">{f.name}</h2>
              <p className="text-xs text-slate-400">
                {[f.phone, f.email].filter(Boolean).join(' · ') || 'No contact'} ·{' '}
                <span
                  className={
                    f.netAmount > 0
                      ? 'text-emerald-400 font-semibold'
                      : f.netAmount < 0
                      ? 'text-rose-400 font-semibold'
                      : 'text-slate-300'
                  }
                >
                  {f.netAmount > 0
                    ? `Owes you ${formatMoney(f.netAmount, currency)}`
                    : f.netAmount < 0
                    ? `You owe ${formatMoney(-f.netAmount, currency)}`
                    : 'All settled up'}
                </span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => openEditFriendModal(f)}
              className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm inline-flex items-center gap-1.5 cursor-pointer"
              title="Edit friend"
            >
              <Pencil className="w-4 h-4" /> Edit
            </button>
            <button
              type="button"
              onClick={() => openDeleteFriendModal(f)}
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-400 hover:text-rose-400 cursor-pointer"
              title="Remove friend"
            >
              <Trash2 className="w-4 h-4" />
            </button>
            <button
              onClick={() => {
                setSettleDirection(f.netAmount < 0 ? 'i_paid' : 'friend_paid');
                setSettleAmount(f.netAmount !== 0 ? String(Math.abs(f.netAmount)) : '');
                setSettleOpen(true);
              }}
              className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm cursor-pointer"
            >
              Settle Up
            </button>
            <button
              onClick={() => setSplitOpen(true)}
              className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-4 h-4" /> Split Expense
            </button>
          </div>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
          <h3 className="text-sm font-semibold text-white">Shared Ledger</h3>
          {error && (
            <p className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/20 rounded-xl px-3 py-2">
              {error}
            </p>
          )}
          {ledger.expenses.length === 0 && ledger.settlements.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">No shared expenses yet.</p>
          ) : (
            <div className="space-y-2.5">
              {ledger.settlements.map((s) => (
                <div
                  key={`s-${s.id}`}
                  className="flex items-center justify-between gap-3 p-3 rounded-xl bg-emerald-500/5 border border-emerald-500/20 text-sm"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span className="truncate">
                      <strong>{s.fromName}</strong> paid <strong>{s.toName}</strong> ({s.settledDate})
                    </span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="font-semibold text-emerald-400">
                      {formatMoney(s.amount, currency)}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleDeleteFriendSettlement(s.id)}
                      className="p-1.5 text-slate-500 hover:text-rose-400 cursor-pointer"
                      title="Delete settlement"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
              {ledger.expenses.map((exp) => {
                const myShare = exp.shares?.find((s) => s.userId === currentUser.id);
                return (
                  <div
                    key={`e-${exp.id}`}
                    className="flex items-start justify-between gap-3 p-3.5 rounded-xl bg-slate-950 border border-slate-800 text-sm"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <Receipt className="w-4 h-4 text-indigo-400 shrink-0 mt-0.5" />
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="font-medium text-white">{exp.description}</p>
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 capitalize">
                            {exp.splitType}
                          </span>
                        </div>
                        <p className="text-xs text-slate-400 mt-0.5">
                          Paid by {exp.paidByName} · {exp.expenseDate} ·{' '}
                          {exp.groupId ? 'Group expense' : '1-on-1 split'}
                        </p>
                        {exp.shares?.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 mt-2">
                            {exp.shares.map((sh) => (
                              <span
                                key={sh.userId}
                                className="text-[11px] px-2 py-0.5 rounded-md bg-slate-900 border border-slate-800 text-slate-300"
                              >
                                {sh.userName}: {formatMoney(sh.shareAmount, currency)}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-start gap-2 shrink-0">
                      <div className="text-right">
                        <span className="font-semibold text-white block">
                          {formatMoney(exp.amount, currency)}
                        </span>
                        {myShare && (
                          <span className="text-xs text-slate-400">
                            Your share: {formatMoney(myShare.shareAmount, currency)}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => openEditSplitModal(exp)}
                        className="p-1.5 text-slate-400 hover:text-white cursor-pointer"
                        title="Edit split"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteFriendExpense(exp.id)}
                        className="p-1.5 text-slate-500 hover:text-rose-400 cursor-pointer"
                        title="Delete split"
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

        {splitOpen && (
          <SplitModal
            title={`Split with ${f.name}`}
            members={[
              { id: currentUser.id, name: currentUser.name, email: currentUser.email },
              { id: f.id, name: f.name, email: f.email },
            ]}
            currentUserId={currentUser.id}
            categories={categories}
            currency={currency}
            onClose={() => setSplitOpen(false)}
            onSubmit={handleAddDirectExpense}
          />
        )}

        {editingSplit && (
          <SplitModal
            title={`Edit Split · ${editingSplit.description}`}
            members={editingMembers}
            currentUserId={currentUser.id}
            categories={categories}
            currency={currency}
            initialExpense={editingSplit}
            onClose={() => setEditingSplit(null)}
            onSubmit={handleUpdateFriendExpense}
          />
        )}

        {settleOpen && (
          <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
            <div className="w-full max-w-sm bg-slate-900 border border-slate-800 rounded-2xl p-6">
              <h3 className="text-base font-semibold text-white mb-4">Settle Up with {f.name}</h3>
              <form onSubmit={handleSettle} className="space-y-4">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Payment Direction</label>
                  <select
                    value={settleDirection}
                    onChange={(e) => setSettleDirection(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm"
                  >
                    <option value="i_paid">You paid {f.name}</option>
                    <option value="friend_paid">{f.name} paid you</option>
                  </select>
                </div>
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
                    onClick={() => setSettleOpen(false)}
                    className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 text-sm cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 rounded-xl bg-emerald-500 text-slate-950 font-semibold text-sm cursor-pointer"
                  >
                    Record Payment
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
        {friendManageModals}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold text-white">Friends & Direct Balances</h2>
          <p className="text-xs text-slate-400">
            Net balance across all shared groups and 1-on-1 splits.
          </p>
        </div>
        <button
          onClick={() => setAddOpen(true)}
          className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-semibold text-sm inline-flex items-center gap-2 cursor-pointer"
        >
          <UserPlus className="w-4 h-4" /> Add Friend
        </button>
      </div>

      {friends.length === 0 ? (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-10 text-center text-slate-400 text-sm">
          No friends added yet. Add a friend to split bills 1-on-1!
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {friends.map((f) => (
            <div
              key={f.id}
              onClick={() => setSelectedFriendId(f.id)}
              className="bg-slate-900 border border-slate-800 hover:border-emerald-500/50 rounded-2xl p-5 cursor-pointer transition flex items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <h3 className="text-sm font-semibold text-white truncate">{f.name}</h3>
                <p className="text-xs text-slate-400 truncate">
                  {[f.phone, f.email].filter(Boolean).join(' · ') || 'No contact'}
                </p>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                <div className="text-right">
                  {f.netAmount > 0 ? (
                    <>
                      <span className="text-[11px] text-emerald-400 block">owes you</span>
                      <span className="text-sm font-bold text-emerald-400">
                        {formatMoney(f.netAmount, currency)}
                      </span>
                    </>
                  ) : f.netAmount < 0 ? (
                    <>
                      <span className="text-[11px] text-rose-400 block">you owe</span>
                      <span className="text-sm font-bold text-rose-400">
                        {formatMoney(-f.netAmount, currency)}
                      </span>
                    </>
                  ) : (
                    <span className="text-xs text-slate-400">Settled up</span>
                  )}
                </div>
                <div className="flex items-center gap-1 pl-1 border-l border-slate-800">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      openEditFriendModal(f);
                    }}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                    title="Edit friend"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      openDeleteFriendModal(f);
                    }}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                    title="Remove friend"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {addOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-slate-900 border border-slate-800 rounded-2xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-semibold text-white">Add Friend</h3>
              <button
                onClick={() => setAddOpen(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {error && <p className="text-xs text-rose-400 mb-3">{error}</p>}
            <form onSubmit={handleAddFriend} className="space-y-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Name</label>
                <input
                  type="text"
                  required
                  value={friendName}
                  onChange={(e) => setFriendName(e.target.value)}
                  placeholder="Friend's name"
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Mobile Number (optional if email given)
                </label>
                <input
                  type="tel"
                  inputMode="tel"
                  value={friendPhone}
                  onChange={(e) => setFriendPhone(e.target.value)}
                  placeholder="+91 98765 43210"
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">
                  Email (optional if mobile given)
                </label>
                <input
                  type="email"
                  value={friendEmail}
                  onChange={(e) => setFriendEmail(e.target.value)}
                  placeholder="friend@example.com"
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Splits update automatically when your friend signs in with this mobile or email.
                </p>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAddOpen(false)}
                  className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 text-sm cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-emerald-500 text-slate-950 font-semibold text-sm cursor-pointer"
                >
                  Add Friend
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {friendManageModals}
    </div>
  );
}
