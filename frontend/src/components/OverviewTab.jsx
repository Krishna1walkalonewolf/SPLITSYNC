import React from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Landmark,
  PiggyBank,
  TrendingDown,
  TrendingUp,
  Users,
} from 'lucide-react';
import { formatMoney } from '../api/client.js';

export default function OverviewTab({ summary, budgets, recentTransactions, currency, onNavigate }) {
  if (!summary) return null;

  const maxCat = Math.max(...(summary.byCategory || []).map((c) => c.amount), 1);
  const maxTrend = Math.max(
    ...(summary.monthlyTrend || []).flatMap((m) => [m.income, m.expense]),
    1
  );

  const activeBudgets = (budgets || []).filter((b) => b.limitAmount !== null);

  const nw = summary.netWorth || {
    cash: 0,
    investments: 0,
    preciousMetals: 0,
    liabilities: 0,
    totalNetWorth: 0,
  };

  return (
    <div className="space-y-6">
      {/* Total Net Worth Banner */}
      <div
        onClick={() => onNavigate('networth')}
        className="bg-gradient-to-r from-emerald-600/15 via-slate-900 to-indigo-600/15 border border-slate-800 hover:border-emerald-500/40 rounded-2xl p-5 cursor-pointer transition flex flex-wrap items-center justify-between gap-4"
      >
        <div>
          <div className="flex items-center gap-2 text-xs font-medium text-emerald-400 uppercase tracking-wider">
            <Landmark className="w-4 h-4" />
            Total Net Worth
          </div>
          <div className="mt-1.5 text-3xl font-bold text-white">
            {formatMoney(nw.totalNetWorth, currency)}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-5 text-xs">
          <div>
            <span className="text-slate-400 block">Cash</span>
            <span className="text-sm font-semibold text-emerald-300">
              {formatMoney(nw.cash, currency)}
            </span>
          </div>
          <div>
            <span className="text-slate-400 block">Investments</span>
            <span className="text-sm font-semibold text-indigo-300">
              {formatMoney(nw.investments, currency)}
            </span>
          </div>
          <div>
            <span className="text-slate-400 block">Precious Metals</span>
            <span className="text-sm font-semibold text-amber-300">
              {formatMoney(nw.preciousMetals, currency)}
            </span>
          </div>
          <span className="text-xs text-emerald-400 font-medium">Manage →</span>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
          <div className="flex items-center justify-between text-slate-400 text-xs font-medium">
            <span>Monthly Income</span>
            <TrendingUp className="w-4 h-4 text-emerald-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-white">
            {formatMoney(summary.income, currency)}
          </div>
          <p className="mt-1 text-xs text-slate-500">For {summary.month}</p>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
          <div className="flex items-center justify-between text-slate-400 text-xs font-medium">
            <span>Monthly Expenses</span>
            <TrendingDown className="w-4 h-4 text-rose-400" />
          </div>
          <div className="mt-2 text-2xl font-bold text-white">
            {formatMoney(summary.expense, currency)}
          </div>
          <p className="mt-1 text-xs text-slate-500">Includes synced split shares</p>
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
          <div className="flex items-center justify-between text-slate-400 text-xs font-medium">
            <span>Net Monthly Savings</span>
            <PiggyBank className="w-4 h-4 text-indigo-400" />
          </div>
          <div
            className={`mt-2 text-2xl font-bold ${
              summary.netSavings >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {formatMoney(summary.netSavings, currency)}
          </div>
          <p className="mt-1 text-xs text-slate-500">
            {summary.income > 0
              ? `${Math.round((summary.netSavings / summary.income) * 100)}% savings rate`
              : 'Add income to see rate'}
          </p>
        </div>

        <div
          onClick={() => onNavigate('groups')}
          className="bg-slate-900 border border-slate-800 hover:border-slate-700 rounded-2xl p-5 cursor-pointer transition"
        >
          <div className="flex items-center justify-between text-slate-400 text-xs font-medium">
            <span>Splitwise Net Balance</span>
            <Users className="w-4 h-4 text-amber-400" />
          </div>
          <div
            className={`mt-2 text-2xl font-bold ${
              summary.splitwise.netBalance >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {summary.splitwise.netBalance >= 0 ? '+' : ''}
            {formatMoney(summary.splitwise.netBalance, currency)}
          </div>
          <div className="mt-1 flex items-center gap-3 text-xs">
            <span className="text-emerald-400 inline-flex items-center gap-0.5">
              <ArrowDownLeft className="w-3 h-3" />
              Owed: {formatMoney(summary.splitwise.owedToYou, currency)}
            </span>
            <span className="text-rose-400 inline-flex items-center gap-0.5">
              <ArrowUpRight className="w-3 h-3" />
              Owe: {formatMoney(summary.splitwise.youOwe, currency)}
            </span>
          </div>
        </div>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Category Breakdown */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-white">Spending by Category</h3>
            <button
              onClick={() => onNavigate('personal')}
              className="text-xs text-emerald-400 hover:text-emerald-300 cursor-pointer"
            >
              View all
            </button>
          </div>
          {summary.byCategory.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">
              No personal expenses recorded for {summary.month}.
            </p>
          ) : (
            <div className="space-y-3">
              {summary.byCategory.slice(0, 6).map((cat) => (
                <div key={cat.name}>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="text-slate-300 font-medium">{cat.name}</span>
                    <span className="text-slate-200 font-semibold">
                      {formatMoney(cat.amount, currency)}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all"
                      style={{
                        width: `${Math.max(4, (cat.amount / maxCat) * 100)}%`,
                        backgroundColor: cat.color,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Monthly Cash-flow Trend */}
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-white">Income vs Expense Trend</h3>
            <div className="flex items-center gap-3 text-xs text-slate-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" /> Income
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-rose-500" /> Expense
              </span>
            </div>
          </div>
          {summary.monthlyTrend.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">No transaction history yet.</p>
          ) : (
            <div className="h-48 flex items-end gap-3 pt-4">
              {summary.monthlyTrend.map((m) => (
                <div key={m.month} className="flex-1 flex flex-col items-center gap-2 h-full justify-end">
                  <div className="w-full flex items-end justify-center gap-1.5 h-36">
                    <div
                      title={`Income: ${formatMoney(m.income, currency)}`}
                      className="w-4 sm:w-5 rounded-t-md bg-emerald-500/90 transition-all"
                      style={{ height: `${Math.max(4, (m.income / maxTrend) * 100)}%` }}
                    />
                    <div
                      title={`Expense: ${formatMoney(m.expense, currency)}`}
                      className="w-4 sm:w-5 rounded-t-md bg-rose-500/90 transition-all"
                      style={{ height: `${Math.max(4, (m.expense / maxTrend) * 100)}%` }}
                    />
                  </div>
                  <span className="text-[11px] text-slate-400">{m.month}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Budgets & Recent Transactions */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-white">Budget Health</h3>
            <button
              onClick={() => onNavigate('budgets')}
              className="text-xs text-emerald-400 hover:text-emerald-300 cursor-pointer"
            >
              Manage budgets
            </button>
          </div>
          {activeBudgets.length === 0 ? (
            <p className="text-sm text-slate-500 py-6 text-center">
              No monthly category budgets set yet.
            </p>
          ) : (
            <div className="space-y-3.5">
              {activeBudgets.slice(0, 5).map((b) => {
                const pct = Math.min(100, b.percentUsed || 0);
                const over = (b.percentUsed || 0) > 100;
                const warn = !over && pct >= 80;
                return (
                  <div key={b.categoryId}>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="text-slate-300 font-medium">{b.categoryName}</span>
                      <span className={over ? 'text-rose-400 font-semibold' : 'text-slate-400'}>
                        {formatMoney(b.spentAmount, currency)} / {formatMoney(b.limitAmount, currency)} (
                        {b.percentUsed}%)
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          over ? 'bg-rose-500' : warn ? 'bg-amber-400' : 'bg-emerald-500'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-sm font-semibold text-white">Recent Personal Activity</h3>
            <button
              onClick={() => onNavigate('personal')}
              className="text-xs text-emerald-400 hover:text-emerald-300 cursor-pointer"
            >
              Add entry
            </button>
          </div>
          {recentTransactions.length === 0 ? (
            <p className="text-sm text-slate-500 py-6 text-center">No recent transactions.</p>
          ) : (
            <div className="divide-y divide-slate-800/80">
              {recentTransactions.slice(0, 5).map((tx) => (
                <div key={tx.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm text-white font-medium truncate">{tx.description}</p>
                    <p className="text-xs text-slate-400">
                      {tx.categoryName} · {tx.transactionDate}
                    </p>
                  </div>
                  <span
                    className={`text-sm font-semibold shrink-0 ${
                      tx.type === 'income' ? 'text-emerald-400' : 'text-slate-200'
                    }`}
                  >
                    {tx.type === 'income' ? '+' : '-'}
                    {formatMoney(tx.amount, currency)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
