import express from 'express';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { fromCents, toCents } from '../utils/splitCalculator.js';
import { computeUserOverallFriendBalances } from '../services/splitService.js';
import { computeNetWorthSummary } from './networth.js';

function currentMonthStr() {
  return new Date().toISOString().slice(0, 7);
}

export function createPersonalRouter(db) {
  const router = express.Router();
  router.use(requireAuth(db));

  // --- Categories ---
  router.get(
    '/categories',
    asyncHandler(async (req, res) => {
      const categories = await db.all(
        'SELECT id, name, type, color, icon FROM categories WHERE user_id = ? ORDER BY type, name',
        req.user.id
      );
      res.json({ categories });
    })
  );

  router.post(
    '/categories',
    asyncHandler(async (req, res) => {
      const { name, type = 'expense', color = '#6366f1', icon = 'tag' } = req.body || {};
      if (!name?.trim() || !['expense', 'income'].includes(type)) {
        return res
          .status(400)
          .json({ error: 'Valid category name and type (expense|income) are required' });
      }
      try {
        const info = await db.run(
          'INSERT INTO categories (user_id, name, type, color, icon) VALUES (?, ?, ?, ?, ?)',
          req.user.id,
          name.trim(),
          type,
          color,
          icon
        );
        const category = await db.get(
          'SELECT id, name, type, color, icon FROM categories WHERE id = ?',
          Number(info.lastInsertRowid)
        );
        return res.status(201).json({ category });
      } catch {
        return res.status(409).json({ error: 'Category already exists' });
      }
    })
  );

  router.delete(
    '/categories/:id',
    asyncHandler(async (req, res) => {
      const info = await db.run(
        'DELETE FROM categories WHERE id = ? AND user_id = ?',
        Number(req.params.id),
        req.user.id
      );
      if (info.changes === 0) {
        return res.status(404).json({ error: 'Category not found' });
      }
      return res.json({ deleted: true });
    })
  );

  // --- Transactions ---
  router.get(
    '/transactions',
    asyncHandler(async (req, res) => {
      const { month, type, categoryId, search } = req.query;
      const clauses = ['pt.user_id = ?'];
      const params = [req.user.id];

      if (month) {
        clauses.push('substr(pt.transaction_date, 1, 7) = ?');
        params.push(String(month));
      }
      if (type && ['expense', 'income'].includes(String(type))) {
        clauses.push('pt.type = ?');
        params.push(String(type));
      }
      if (categoryId) {
        clauses.push('pt.category_id = ?');
        params.push(Number(categoryId));
      }
      if (search) {
        clauses.push(
          "(LOWER(pt.description) LIKE LOWER(?) OR LOWER(COALESCE(pt.notes, '')) LIKE LOWER(?))"
        );
        const term = `%${String(search).trim()}%`;
        params.push(term, term);
      }

      const rows = await db.all(
        `SELECT pt.*, c.name AS category_name, c.color AS category_color, c.icon AS category_icon
         FROM personal_transactions pt
         LEFT JOIN categories c ON c.id = pt.category_id
         WHERE ${clauses.join(' AND ')}
         ORDER BY pt.transaction_date DESC, pt.id DESC`,
        ...params
      );

      const transactions = rows.map((r) => ({
        id: r.id,
        type: r.type,
        amountCents: Number(r.amount_cents),
        amount: fromCents(Number(r.amount_cents)),
        description: r.description,
        transactionDate: r.transaction_date,
        notes: r.notes,
        categoryId: r.category_id,
        categoryName: r.category_name || 'Uncategorized',
        categoryColor: r.category_color || '#64748b',
        categoryIcon: r.category_icon || 'tag',
        linkedSplitExpenseId: r.linked_split_expense_id,
        createdAt: r.created_at,
      }));

      res.json({ transactions });
    })
  );

  router.post(
    '/transactions',
    asyncHandler(async (req, res) => {
      const { type, amount, description, categoryId, transactionDate, notes } = req.body || {};
      if (!['expense', 'income'].includes(type) || !description?.trim() || !transactionDate) {
        return res
          .status(400)
          .json({ error: 'Type, description, amount, and date are required' });
      }

      let amountCents;
      try {
        amountCents = toCents(amount);
        if (amountCents <= 0) throw new Error();
      } catch {
        return res.status(400).json({ error: 'Amount must be greater than zero' });
      }

      if (categoryId) {
        const cat = await db.get(
          'SELECT id FROM categories WHERE id = ? AND user_id = ?',
          Number(categoryId),
          req.user.id
        );
        if (!cat) return res.status(400).json({ error: 'Invalid category' });
      }

      const info = await db.run(
        `INSERT INTO personal_transactions
         (user_id, category_id, type, amount_cents, description, transaction_date, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        req.user.id,
        categoryId ? Number(categoryId) : null,
        type,
        amountCents,
        description.trim(),
        transactionDate,
        notes || null
      );

      const row = await db.get(
        `SELECT pt.*, c.name AS category_name, c.color AS category_color
         FROM personal_transactions pt
         LEFT JOIN categories c ON c.id = pt.category_id
         WHERE pt.id = ?`,
        Number(info.lastInsertRowid)
      );

      return res.status(201).json({
        transaction: {
          id: row.id,
          type: row.type,
          amountCents: Number(row.amount_cents),
          amount: fromCents(Number(row.amount_cents)),
          description: row.description,
          transactionDate: row.transaction_date,
          notes: row.notes,
          categoryId: row.category_id,
          categoryName: row.category_name || 'Uncategorized',
          categoryColor: row.category_color || '#64748b',
          linkedSplitExpenseId: row.linked_split_expense_id,
        },
      });
    })
  );

  router.put(
    '/transactions/:id',
    asyncHandler(async (req, res) => {
      const existing = await db.get(
        'SELECT * FROM personal_transactions WHERE id = ? AND user_id = ?',
        Number(req.params.id),
        req.user.id
      );
      if (!existing) {
        return res.status(404).json({ error: 'Transaction not found' });
      }

      const { type, amount, description, categoryId, transactionDate, notes } = req.body || {};
      const nextType = type && ['expense', 'income'].includes(type) ? type : existing.type;
      let nextCents = Number(existing.amount_cents);
      if (amount !== undefined) {
        try {
          nextCents = toCents(amount);
          if (nextCents <= 0) throw new Error();
        } catch {
          return res.status(400).json({ error: 'Amount must be greater than zero' });
        }
      }

      await db.run(
        `UPDATE personal_transactions
         SET type = ?, amount_cents = ?, description = ?, category_id = ?, transaction_date = ?, notes = ?
         WHERE id = ? AND user_id = ?`,
        nextType,
        nextCents,
        description?.trim() || existing.description,
        categoryId !== undefined
          ? categoryId
            ? Number(categoryId)
            : null
          : existing.category_id,
        transactionDate || existing.transaction_date,
        notes !== undefined ? notes : existing.notes,
        existing.id,
        req.user.id
      );

      const updated = await db.get(
        `SELECT pt.*, c.name AS category_name, c.color AS category_color
         FROM personal_transactions pt
         LEFT JOIN categories c ON c.id = pt.category_id
         WHERE pt.id = ?`,
        existing.id
      );

      return res.json({
        transaction: {
          id: updated.id,
          type: updated.type,
          amountCents: Number(updated.amount_cents),
          amount: fromCents(Number(updated.amount_cents)),
          description: updated.description,
          transactionDate: updated.transaction_date,
          notes: updated.notes,
          categoryId: updated.category_id,
          categoryName: updated.category_name || 'Uncategorized',
          categoryColor: updated.category_color || '#64748b',
          linkedSplitExpenseId: updated.linked_split_expense_id,
        },
      });
    })
  );

  router.delete(
    '/transactions/:id',
    asyncHandler(async (req, res) => {
      const info = await db.run(
        'DELETE FROM personal_transactions WHERE id = ? AND user_id = ?',
        Number(req.params.id),
        req.user.id
      );
      if (info.changes === 0) {
        return res.status(404).json({ error: 'Transaction not found' });
      }
      return res.json({ deleted: true });
    })
  );

  // --- Budgets ---
  router.get(
    '/budgets',
    asyncHandler(async (req, res) => {
      const month = String(req.query.month || currentMonthStr());
      const rows = await db.all(
        `SELECT c.id AS category_id, c.name AS category_name, c.color, c.icon,
                b.id AS budget_id, b.limit_cents,
                COALESCE(SUM(pt.amount_cents), 0) AS spent_cents
         FROM categories c
         LEFT JOIN budgets b
           ON b.category_id = c.id AND b.user_id = c.user_id AND b.month = ?
         LEFT JOIN personal_transactions pt
           ON pt.category_id = c.id AND pt.user_id = c.user_id
           AND pt.type = 'expense' AND substr(pt.transaction_date, 1, 7) = ?
         WHERE c.user_id = ? AND c.type = 'expense'
         GROUP BY c.id, c.name, c.color, c.icon, b.id, b.limit_cents
         ORDER BY COALESCE(b.limit_cents, 0) DESC, spent_cents DESC, c.name ASC`,
        month,
        month,
        req.user.id
      );

      const budgets = rows.map((r) => {
        const limitCents = r.limit_cents !== null && r.limit_cents !== undefined ? Number(r.limit_cents) : null;
        const spentCents = Number(r.spent_cents || 0);
        const percent =
          limitCents && limitCents > 0 ? Math.round((spentCents / limitCents) * 100) : null;
        return {
          budgetId: r.budget_id,
          categoryId: r.category_id,
          categoryName: r.category_name,
          color: r.color,
          icon: r.icon,
          month,
          limitCents,
          limitAmount: limitCents !== null ? fromCents(limitCents) : null,
          spentCents,
          spentAmount: fromCents(spentCents),
          percentUsed: percent,
        };
      });

      res.json({ month, budgets });
    })
  );

  router.put(
    '/budgets',
    asyncHandler(async (req, res) => {
      const { categoryId, month = currentMonthStr(), limitAmount } = req.body || {};
      if (!categoryId) {
        return res.status(400).json({ error: 'Category is required' });
      }

      const cat = await db.get(
        "SELECT id FROM categories WHERE id = ? AND user_id = ? AND type = 'expense'",
        Number(categoryId),
        req.user.id
      );
      if (!cat) {
        return res.status(404).json({ error: 'Expense category not found' });
      }

      let limitCents;
      try {
        limitCents = toCents(limitAmount);
        if (limitCents < 0) throw new Error();
      } catch {
        return res.status(400).json({ error: 'Valid non-negative budget limit is required' });
      }

      await db.run(
        `INSERT INTO budgets (user_id, category_id, month, limit_cents)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(user_id, category_id, month) DO UPDATE SET limit_cents = excluded.limit_cents`,
        req.user.id,
        Number(categoryId),
        String(month),
        limitCents
      );

      return res.json({
        saved: true,
        categoryId: Number(categoryId),
        month,
        limitAmount: fromCents(limitCents),
      });
    })
  );

  router.delete(
    '/budgets/:id',
    asyncHandler(async (req, res) => {
      const info = await db.run(
        'DELETE FROM budgets WHERE id = ? AND user_id = ?',
        Number(req.params.id),
        req.user.id
      );
      if (info.changes === 0) {
        return res.status(404).json({ error: 'Budget not found' });
      }
      return res.json({ deleted: true });
    })
  );

  // --- Dashboard Summary & Analytics ---
  router.get(
    '/summary',
    asyncHandler(async (req, res) => {
      const month = String(req.query.month || currentMonthStr());

      const [totals, byCategoryRows, trendRowsRaw, friendBalances, netWorth] = await Promise.all([
        db.get(
          `SELECT
             COALESCE(SUM(CASE WHEN type = 'income' THEN amount_cents ELSE 0 END), 0) AS income_cents,
             COALESCE(SUM(CASE WHEN type = 'expense' THEN amount_cents ELSE 0 END), 0) AS expense_cents
           FROM personal_transactions
           WHERE user_id = ? AND substr(transaction_date, 1, 7) = ?`,
          req.user.id,
          month
        ),
        db.all(
          `SELECT COALESCE(c.name, 'Uncategorized') AS name,
                  COALESCE(c.color, '#64748b') AS color,
                  SUM(pt.amount_cents) AS total_cents
           FROM personal_transactions pt
           LEFT JOIN categories c ON c.id = pt.category_id
           WHERE pt.user_id = ? AND pt.type = 'expense' AND substr(pt.transaction_date, 1, 7) = ?
           GROUP BY pt.category_id, c.name, c.color
           ORDER BY total_cents DESC`,
          req.user.id,
          month
        ),
        db.all(
          `SELECT substr(transaction_date, 1, 7) AS month,
                  COALESCE(SUM(CASE WHEN type = 'income' THEN amount_cents ELSE 0 END), 0) AS income_cents,
                  COALESCE(SUM(CASE WHEN type = 'expense' THEN amount_cents ELSE 0 END), 0) AS expense_cents
           FROM personal_transactions
           WHERE user_id = ?
           GROUP BY substr(transaction_date, 1, 7)
           ORDER BY month DESC
           LIMIT 6`,
          req.user.id
        ),
        computeUserOverallFriendBalances(db, req.user.id),
        computeNetWorthSummary(db, req.user.id),
      ]);

      const byCategory = byCategoryRows.map((r) => ({
        name: r.name,
        color: r.color,
        totalCents: Number(r.total_cents),
        amount: fromCents(Number(r.total_cents)),
      }));

      const monthlyTrend = trendRowsRaw.reverse().map((r) => ({
        month: r.month,
        income: fromCents(Number(r.income_cents)),
        expense: fromCents(Number(r.expense_cents)),
      }));

      let owedToYouCents = 0;
      let youOweCents = 0;
      for (const f of friendBalances) {
        if (f.netCents > 0) owedToYouCents += f.netCents;
        else if (f.netCents < 0) youOweCents += -f.netCents;
      }

      const incomeCents = Number(totals?.income_cents || 0);
      const expenseCents = Number(totals?.expense_cents || 0);

      res.json({
        month,
        income: fromCents(incomeCents),
        expense: fromCents(expenseCents),
        netSavings: fromCents(incomeCents - expenseCents),
        byCategory,
        monthlyTrend,
        splitwise: {
          owedToYou: fromCents(owedToYouCents),
          youOwe: fromCents(youOweCents),
          netBalance: fromCents(owedToYouCents - youOweCents),
        },
        netWorth: netWorth.totals,
      });
    })
  );

  return router;
}
