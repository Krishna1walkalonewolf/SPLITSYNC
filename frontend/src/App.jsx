import React, { useCallback, useEffect, useState } from 'react';
import {
  Landmark,
  LayoutDashboard,
  LogOut,
  Moon,
  Pencil,
  PiggyBank,
  Receipt,
  Split,
  Sun,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { apiRequest, currentMonth, getToken, setToken } from './api/client.js';
import AuthPage from './components/AuthPage.jsx';
import OverviewTab from './components/OverviewTab.jsx';
import PersonalTab from './components/PersonalTab.jsx';
import BudgetsTab from './components/BudgetsTab.jsx';
import GroupsTab from './components/GroupsTab.jsx';
import FriendsTab from './components/FriendsTab.jsx';
import NetWorthTab from './components/NetWorthTab.jsx';
import PasswordInput from './components/PasswordInput.jsx';

const NAV_ITEMS = [
  { id: 'overview', label: 'Overview', shortLabel: 'Home', icon: LayoutDashboard },
  { id: 'networth', label: 'Total Net Worth', shortLabel: 'Net Worth', icon: Landmark },
  { id: 'personal', label: 'Personal Ledger', shortLabel: 'Ledger', icon: Receipt },
  { id: 'budgets', label: 'Budgets & Categories', shortLabel: 'Budgets', icon: PiggyBank },
  { id: 'groups', label: 'Split Groups', shortLabel: 'Groups', icon: Users },
  { id: 'friends', label: 'Friends', shortLabel: 'Friends', icon: UserCheck },
];

const MOBILE_BOTTOM_TABS = ['overview', 'networth', 'personal', 'groups', 'friends'];

export default function App() {
  const [user, setUser] = useState(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [activeTab, setActiveTab] = useState('overview');
  const [month, setMonth] = useState(currentMonth());
  const [theme, setTheme] = useState(() => localStorage.getItem('splitsync_theme') || 'dark');

  useEffect(() => {
    localStorage.setItem('splitsync_theme', theme);
    document.documentElement.dataset.theme = theme;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', theme === 'light' ? '#f1f5f9' : '#020617');
    }
  }, [theme]);

  function toggleTheme() {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }

  const [summary, setSummary] = useState(null);
  const [transactions, setTransactions] = useState([]);
  const [categories, setCategories] = useState([]);
  const [budgets, setBudgets] = useState([]);
  const [groups, setGroups] = useState([]);
  const [friends, setFriends] = useState([]);
  const [netWorth, setNetWorth] = useState(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileName, setProfileName] = useState('');
  const [profilePhone, setProfilePhone] = useState('');
  const [profileEmail, setProfileEmail] = useState('');
  const [profileError, setProfileError] = useState('');
  const [profileSuccess, setProfileSuccess] = useState('');
  const [profileSaving, setProfileSaving] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  useEffect(() => {
    async function checkAuth() {
      const token = getToken();
      if (!token) {
        setAuthChecking(false);
        return;
      }
      try {
        const data = await apiRequest('/api/auth/me');
        setUser(data.user);
      } catch {
        setToken(null);
      } finally {
        setAuthChecking(false);
      }
    }
    checkAuth();
  }, []);

  const refreshData = useCallback(async () => {
    if (!user) return;
    const [sumRes, txRes, catRes, budRes, grpRes, frRes, nwRes] = await Promise.all([
      apiRequest(`/api/personal/summary?month=${month}`),
      apiRequest(`/api/personal/transactions?month=${month}`),
      apiRequest('/api/personal/categories'),
      apiRequest(`/api/personal/budgets?month=${month}`),
      apiRequest('/api/groups'),
      apiRequest('/api/friends'),
      apiRequest('/api/networth'),
    ]);

    setSummary(sumRes);
    setTransactions(txRes.transactions);
    setCategories(catRes.categories);
    setBudgets(budRes.budgets);
    setGroups(grpRes.groups);
    setFriends(frRes.friends);
    setNetWorth(nwRes);
  }, [user, month]);

  useEffect(() => {
    refreshData();
  }, [refreshData]);

  async function handleCurrencyChange(currency) {
    const res = await apiRequest('/api/auth/profile', {
      method: 'PUT',
      body: JSON.stringify({ currency }),
    });
    setUser(res.user);
  }

  function handleLogout() {
    setToken(null);
    setUser(null);
  }

  function openProfileModal() {
    setProfileName(user?.name || '');
    setProfilePhone(user?.phone || '');
    setProfileEmail(user?.email || '');
    setProfileError('');
    setProfileSuccess('');
    setCurrentPassword('');
    setNewPassword('');
    setProfileOpen(true);
  }

  async function handleProfileSave(e) {
    e.preventDefault();
    setProfileError('');
    setProfileSuccess('');
    setProfileSaving(true);
    try {
      const res = await apiRequest('/api/auth/profile', {
        method: 'PUT',
        body: JSON.stringify({
          name: profileName,
          phone: profilePhone,
          email: profileEmail,
        }),
      });
      setUser(res.user);
      setProfileOpen(false);
      await refreshData();
    } catch (err) {
      setProfileError(err.message);
    } finally {
      setProfileSaving(false);
    }
  }

  async function handleChangePassword(e) {
    e.preventDefault();
    setProfileError('');
    setProfileSuccess('');
    setProfileSaving(true);
    try {
      const res = await apiRequest('/api/auth/password', {
        method: 'PUT',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setProfileSuccess(res.message || 'Password updated successfully');
    } catch (err) {
      setProfileError(err.message);
    } finally {
      setProfileSaving(false);
    }
  }

  if (authChecking) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center text-slate-400 text-sm">
        Loading SPLITSYNC...
      </div>
    );
  }

  if (!user) {
    return (
      <AuthPage
        onAuthenticated={(u) => setUser(u)}
        theme={theme}
        onToggleTheme={toggleTheme}
      />
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col md:flex-row">
      {/* Mobile Sticky Top Header */}
      <div className="md:hidden sticky top-0 z-30 bg-slate-900/95 backdrop-blur border-b border-slate-800 px-4 py-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-emerald-500 text-slate-950 flex items-center justify-center shrink-0">
            <Split className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h1 className="text-sm font-bold text-white tracking-wide leading-none">SPLITSYNC</h1>
            <p className="text-[10px] text-slate-400 truncate">Personal Expense &amp; Split</p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            onClick={() => setActiveTab('budgets')}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1 cursor-pointer ${
              activeTab === 'budgets'
                ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                : 'bg-slate-800 text-slate-300'
            }`}
          >
            <PiggyBank className="w-3.5 h-3.5" />
            <span>Budgets</span>
          </button>
          <select
            value={user.currency}
            onChange={(e) => handleCurrencyChange(e.target.value)}
            aria-label="Currency"
            className="px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-200"
          >
            <option value="INR">₹</option>
            <option value="USD">$</option>
            <option value="EUR">€</option>
            <option value="GBP">£</option>
          </select>
          <button
            type="button"
            onClick={openProfileModal}
            className="p-2 rounded-lg bg-slate-800 text-slate-300 cursor-pointer"
            title="Edit profile & mobile number"
            aria-label="Edit profile"
          >
            <Pencil className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={toggleTheme}
            className="p-2 rounded-lg bg-slate-800 text-slate-300 cursor-pointer"
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            aria-label="Toggle color theme"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-indigo-400" />}
          </button>
          <button
            onClick={handleLogout}
            className="p-2 rounded-lg bg-slate-800 text-slate-300"
            title="Log out"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Desktop Sidebar */}
      <aside className="hidden md:flex w-64 bg-slate-900 border-r border-slate-800 p-4 flex-col justify-between shrink-0 sticky top-0 h-screen">
        <div>
          <div className="flex items-center gap-2.5 px-2 py-2 mb-6">
            <div className="w-9 h-9 rounded-xl bg-emerald-500 text-slate-950 flex items-center justify-center font-bold">
              <Split className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-base font-bold text-white tracking-wide leading-none">SPLITSYNC</h1>
              <span className="text-[10px] text-slate-400">Personal Expense &amp; Split Tracker</span>
            </div>
          </div>

          <nav className="flex flex-col gap-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveTab(item.id)}
                  className={`flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium whitespace-nowrap transition cursor-pointer ${
                    active
                      ? 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/20'
                      : 'text-slate-400 hover:text-white hover:bg-slate-800/60'
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="pt-4 border-t border-slate-800 space-y-3">
          <div className="px-2 flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-sm font-medium text-white truncate">{user.name}</p>
              <p className="text-xs text-slate-400 truncate">
                {user.phone || user.email}
              </p>
              {user.phone && user.email && (
                <p className="text-[11px] text-slate-500 truncate">{user.email}</p>
              )}
            </div>
            <button
              type="button"
              onClick={openProfileModal}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer shrink-0"
              title="Edit name, mobile number, or email"
            >
              <Pencil className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="px-2">
            <button
              type="button"
              onClick={toggleTheme}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 hover:border-slate-700 text-xs font-medium text-slate-300 hover:text-white flex items-center justify-between cursor-pointer transition"
            >
              <span className="inline-flex items-center gap-2">
                {theme === 'dark' ? (
                  <Sun className="w-3.5 h-3.5 text-amber-400" />
                ) : (
                  <Moon className="w-3.5 h-3.5 text-indigo-400" />
                )}
                {theme === 'dark' ? 'Light Mode' : 'Dark Mode'}
              </span>
              <span className="text-[10px] text-slate-500 uppercase">
                {theme === 'dark' ? 'Off' : 'On'}
              </span>
            </button>
          </div>
          <div className="flex items-center gap-2 px-2">
            <select
              value={user.currency}
              onChange={(e) => handleCurrencyChange(e.target.value)}
              className="flex-1 px-2.5 py-1.5 rounded-lg bg-slate-950 border border-slate-800 text-xs text-slate-200"
            >
              <option value="INR">INR (₹)</option>
              <option value="USD">USD ($)</option>
              <option value="EUR">EUR (€)</option>
              <option value="GBP">GBP (£)</option>
            </select>
            <button
              onClick={handleLogout}
              className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white cursor-pointer"
              title="Log out"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 min-w-0 p-4 sm:p-6 md:p-8 pb-24 md:pb-8 max-w-7xl mx-auto w-full">
        <header className="flex flex-wrap items-center justify-between gap-3 mb-5 md:mb-6">
          <div>
            <h2 className="text-xl md:text-2xl font-bold text-white">
              {NAV_ITEMS.find((n) => n.id === activeTab)?.label}
            </h2>
          </div>

          <div className="flex items-center gap-2.5">
            <label className="text-xs text-slate-400">Month:</label>
            <input
              type="month"
              value={month}
              onChange={(e) => setMonth(e.target.value)}
              className="px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-sm text-white focus:outline-none focus:border-emerald-500"
            />
          </div>
        </header>

        {activeTab === 'overview' && (
          <OverviewTab
            summary={summary}
            budgets={budgets}
            recentTransactions={transactions}
            currency={user.currency}
            onNavigate={setActiveTab}
          />
        )}
        {activeTab === 'networth' && (
          <NetWorthTab
            netWorth={netWorth}
            currency={user.currency}
            onRefresh={refreshData}
          />
        )}
        {activeTab === 'personal' && (
          <PersonalTab
            month={month}
            transactions={transactions}
            categories={categories}
            currency={user.currency}
            onRefresh={refreshData}
          />
        )}
        {activeTab === 'budgets' && (
          <BudgetsTab
            month={month}
            budgets={budgets}
            categories={categories}
            currency={user.currency}
            onRefresh={refreshData}
          />
        )}
        {activeTab === 'groups' && (
          <GroupsTab
            groups={groups}
            currentUser={user}
            categories={categories}
            currency={user.currency}
            onRefresh={refreshData}
          />
        )}
        {activeTab === 'friends' && (
          <FriendsTab
            friends={friends}
            currentUser={user}
            categories={categories}
            currency={user.currency}
            onRefresh={refreshData}
          />
        )}
      </main>

      {/* Mobile Bottom Navigation Bar */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-slate-900/95 backdrop-blur border-t border-slate-800 px-1 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] grid grid-cols-5">
        {NAV_ITEMS.filter((item) => MOBILE_BOTTOM_TABS.includes(item.id)).map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setActiveTab(item.id)}
              className={`flex flex-col items-center justify-center gap-1 py-1.5 rounded-xl text-[11px] font-medium transition cursor-pointer ${
                active ? 'text-emerald-400' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Icon className="w-5 h-5" />
              <span className="truncate max-w-full px-1">{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>

      {profileOpen && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md max-h-[90vh] overflow-y-auto bg-slate-900 border border-slate-800 rounded-2xl p-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-semibold text-white">Profile &amp; Sync Contacts</h3>
              <button
                type="button"
                onClick={() => setProfileOpen(false)}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {profileSuccess && (
              <p className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 rounded-xl px-3 py-2 mb-3">
                {profileSuccess}
              </p>
            )}
            {profileError && (
              <p className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/20 rounded-xl px-3 py-2 mb-3">
                {profileError}
              </p>
            )}
            <form onSubmit={handleProfileSave} className="space-y-3">
              <div>
                <label className="block text-xs text-slate-400 mb-1">Full Name</label>
                <input
                  type="text"
                  required
                  value={profileName}
                  onChange={(e) => setProfileName(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Mobile Number</label>
                <input
                  type="tel"
                  inputMode="tel"
                  value={profilePhone}
                  onChange={(e) => setProfilePhone(e.target.value)}
                  placeholder="+91 98765 43210"
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Email Address</label>
                <input
                  type="email"
                  value={profileEmail}
                  onChange={(e) => setProfileEmail(e.target.value)}
                  placeholder="you@example.com"
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm"
                />
                <p className="text-[11px] text-slate-500 mt-1">
                  Adding your mobile number or email automatically links any splits created for you.
                </p>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setProfileOpen(false)}
                  className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 text-sm cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={profileSaving}
                  className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 text-slate-950 font-semibold text-sm cursor-pointer"
                >
                  {profileSaving ? 'Saving...' : 'Save Profile'}
                </button>
              </div>
            </form>

            <form onSubmit={handleChangePassword} className="mt-5 pt-4 border-t border-slate-800 space-y-3">
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Set New Password
              </h4>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Current Password</label>
                <PasswordInput
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Enter current password"
                  minLength={1}
                  autoComplete="current-password"
                  className="w-full px-3 py-2 pr-10 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">New Password</label>
                <PasswordInput
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="New password (min 6 chars)"
                  autoComplete="new-password"
                  className="w-full px-3 py-2 pr-10 rounded-xl bg-slate-950 border border-slate-800 text-white text-sm focus:outline-none focus:border-emerald-500"
                />
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={profileSaving}
                  className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-60 text-slate-200 text-xs font-semibold cursor-pointer"
                >
                  Update Password
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
