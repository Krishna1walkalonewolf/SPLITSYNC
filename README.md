# SPLITSYNC — Personal Expense and Split Tracker

A unified personal finance, net worth, and Splitwise-style group/friend expense splitting web app (PWA-ready for Android smartphones).

## Features
- **Total Net Worth**: Track Cash & Bank, Investments, Precious Metals, and optional Liabilities. Personal expenses automatically deduct from Cash & Net Worth (with no double-counting on Splitwise expenses).
- **Personal Ledger & Budgets**: Track income/expenses with monthly category budgets, filters, and cash-flow analytics.
- **Splitwise Groups & Friends**: Equal, exact, percentage, and share splits with greedy minimum-cash-flow debt simplification and one-click Settle Up.
- **Android Mobile Friendly (PWA)**: Responsive bottom navigation bar, mobile transaction cards, decimal numeric keyboards, and installable PWA (`manifest.webmanifest`).

## Run Locally
```bash
# Backend (http://localhost:4000)
cd backend && npm install && npm run dev

# Frontend (http://localhost:5173)
cd frontend && npm install && npm run dev
```

## Deploy to Vercel
1. Push this folder to a GitHub repository.
2. Import the repository in Vercel (Node.js 22.x is configured in `package.json` and `vercel.json`).
3. Set `JWT_SECRET` in Vercel Environment Variables.

> **Note on Serverless Storage**: When running on Vercel without an external database, SQLite uses `/tmp/splitsync.db` and automatically seeds the Demo Account on cold starts—ideal for sharing and reviewing with friends. For permanent multi-user persistence across serverless cold starts, connect a managed database (e.g., Neon, Turso, or Supabase).
