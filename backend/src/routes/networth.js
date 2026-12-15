import express from 'express';
import { requireAuth } from '../middleware/auth.js';
import { fromCents, toCents } from '../utils/splitCalculator.js';
import { computeUserOverallFriendBalances } from '../services/splitService.js';

const ASSET_CLASSES = new Set(['cash', 'investment', 'precious_metal', 'liability']);

export function computeNetWorthSummary(db, userId) {
  const rows = db
    .prepare(
      `SELECT id, name, asset_class, amount_cents, quantity, unit, notes, updated_at
       FROM net_worth_items
       WHERE user_id = ?
       ORDER BY asset_class ASC, amount_cents DESC, id DESC`
    )
    .all(userId);

  let cashCents = 0;
  let investmentCents = 0;
  let preciousMetalCents = 0;
  let liabilityCents = 0;

  const items = rows.map((r) => {
    if (r.asset_class === 'cash') cashCents += r.amount_cents;
    else if (r.asset_class === 'investment') investmentCents += r.amount_cents;
    else if (r.asset_class === 'precious_metal') preciousMetalCents += r.amount_cents;
    else if (r.asset_class === 'liability') liabilityCents += r.amount_cents;

    return {
      id: r.id,
      name: r.name,
      assetClass: r.asset_class,
      amountCents: r.amount_cents,
      amount: fromCents(r.amount_cents),
      quantity: r.quantity,
      unit: r.unit,
      notes: r.notes,
      updatedAt: r.updated_at,
    };
  });

  const friendBalances = computeUserOverallFriendBalances(db, userId);
  const splitwiseNetCents = friendBalances.reduce((sum, f) => sum + f.netCents, 0);

  // Personal ledger cash flow (exclude split-linked copies so Splitwise cash + receivables don't double-count)
  const personalTotals = db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN type = 'income' THEN amount_cents ELSE 0 END), 0) AS income_cents,
         COALESCE(SUM(CASE WHEN type = 'expense' AND linked_split_expense_id IS NULL THEN amount_cents ELSE 0 END), 0) AS direct_expense_cents,
         COALESCE(SUM(CASE WHEN type = 'expense' THEN amount_cents ELSE 0 END), 0) AS total_expense_cents
       FROM personal_transactions
       WHERE user_id = ?`
    )
    .get(userId);

  // Out-of-pocket Splitwise cash paid & settlements sent/received
  const splitPaidRow = db
    .prepare('SELECT COALESCE(SUM(amount_cents), 0) AS paid_cents FROM split_expenses WHERE paid_by = ?')
    .get(userId);
  const splitSentRow = db
    .prepare('SELECT COALESCE(SUM(amount_cents), 0) AS sent_cents FROM settlements WHERE from_user_id = ?')
    .get(userId);
  const splitRecvRow = db
    .prepare('SELECT COALESCE(SUM(amount_cents), 0) AS recv_cents FROM settlements WHERE to_user_id = ?')
    .get(userId);

  const directCashFlowCents =
    (personalTotals?.income_cents || 0) - (personalTotals?.direct_expense_cents || 0);
  const splitwiseCashFlowCents =
    -(splitPaidRow?.paid_cents || 0) -
    (splitSentRow?.sent_cents || 0) +
    (splitRecvRow?.recv_cents || 0);

  const effectiveCashCents = cashCents + directCashFlowCents + splitwiseCashFlowCents;
  const grossAssetsCents = effectiveCashCents + investmentCents + preciousMetalCents;
  const assetsNetWorthCents = grossAssetsCents - liabilityCents;
  const totalNetWorthCents = assetsNetWorthCents + splitwiseNetCents;

  return {
    items,
    totals: {
      cashHoldings: fromCents(cashCents),
      personalIncome: fromCents(personalTotals?.income_cents || 0),
      personalExpenses: fromCents(personalTotals?.total_expense_cents || 0),
      directPersonalExpenses: fromCents(personalTotals?.direct_expense_cents || 0),
      splitwiseCashFlow: fromCents(splitwiseCashFlowCents),
      cash: fromCents(effectiveCashCents),
      investments: fromCents(investmentCents),
      preciousMetals: fromCents(preciousMetalCents),
      liabilities: fromCents(liabilityCents),
      grossAssets: fromCents(grossAssetsCents),
      splitwiseNet: fromCents(splitwiseNetCents),
      assetsNetWorth: fromCents(assetsNetWorthCents),
      totalNetWorth: fromCents(totalNetWorthCents),
    },
  };
}

export function createNetWorthRouter(db) {
  const router = express.Router();
  router.use(requireAuth(db));

  router.get('/', (req, res) => {
    res.json(computeNetWorthSummary(db, req.user.id));
  });

  router.post('/', (req, res) => {
    const { name, assetClass, amount, quantity = null, unit = '', notes = '' } = req.body || {};
    if (!name?.trim() || !ASSET_CLASSES.has(assetClass)) {
      return res.status(400).json({
        error: 'Valid name and assetClass (cash, investment, precious_metal, liability) are required',
      });
    }

    let amountCents;
    try {
      amountCents = toCents(amount);
      if (amountCents < 0) throw new Error();
    } catch {
      return res.status(400).json({ error: 'Valid non-negative amount is required' });
    }

    const parsedQty =
      quantity !== null && quantity !== '' && Number.isFinite(Number(quantity))
        ? Number(quantity)
        : null;

    const info = db
      .prepare(
        `INSERT INTO net_worth_items (user_id, name, asset_class, amount_cents, quantity, unit, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        req.user.id,
        name.trim(),
        assetClass,
        amountCents,
        parsedQty,
        unit?.trim() || null,
        notes?.trim() || null
      );

    const row = db.prepare('SELECT * FROM net_worth_items WHERE id = ?').get(Number(info.lastInsertRowid));
    return res.status(201).json({
      item: {
        id: row.id,
        name: row.name,
        assetClass: row.asset_class,
        amountCents: row.amount_cents,
        amount: fromCents(row.amount_cents),
        quantity: row.quantity,
        unit: row.unit,
        notes: row.notes,
        updatedAt: row.updated_at,
      },
    });
  });

  router.put('/:id', (req, res) => {
    const existing = db
      .prepare('SELECT * FROM net_worth_items WHERE id = ? AND user_id = ?')
      .get(Number(req.params.id), req.user.id);
    if (!existing) {
      return res.status(404).json({ error: 'Net worth item not found' });
    }

    const { name, assetClass, amount, quantity, unit, notes } = req.body || {};
    const nextClass = assetClass && ASSET_CLASSES.has(assetClass) ? assetClass : existing.asset_class;
    let nextCents = existing.amount_cents;
    if (amount !== undefined) {
      try {
        nextCents = toCents(amount);
        if (nextCents < 0) throw new Error();
      } catch {
        return res.status(400).json({ error: 'Valid non-negative amount is required' });
      }
    }

    const nextQty =
      quantity === undefined
        ? existing.quantity
        : quantity === null || quantity === ''
        ? null
        : Number.isFinite(Number(quantity))
        ? Number(quantity)
        : existing.quantity;

    db.prepare(
      `UPDATE net_worth_items
       SET name = ?, asset_class = ?, amount_cents = ?, quantity = ?, unit = ?, notes = ?, updated_at = datetime('now')
       WHERE id = ? AND user_id = ?`
    ).run(
      name?.trim() || existing.name,
      nextClass,
      nextCents,
      nextQty,
      unit !== undefined ? unit?.trim() || null : existing.unit,
      notes !== undefined ? notes?.trim() || null : existing.notes,
      existing.id,
      req.user.id
    );

    const updated = db.prepare('SELECT * FROM net_worth_items WHERE id = ?').get(existing.id);
    return res.json({
      item: {
        id: updated.id,
        name: updated.name,
        assetClass: updated.asset_class,
        amountCents: updated.amount_cents,
        amount: fromCents(updated.amount_cents),
        quantity: updated.quantity,
        unit: updated.unit,
        notes: updated.notes,
        updatedAt: updated.updated_at,
      },
    });
  });

  router.delete('/:id', (req, res) => {
    const info = db
      .prepare('DELETE FROM net_worth_items WHERE id = ? AND user_id = ?')
      .run(Number(req.params.id), req.user.id);
    if (info.changes === 0) {
      return res.status(404).json({ error: 'Net worth item not found' });
    }
    return res.json({ deleted: true });
  });

  return router;
}
