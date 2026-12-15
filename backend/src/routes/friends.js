import express from 'express';
import { requireAuth } from '../middleware/auth.js';
import { fromCents, toCents } from '../utils/splitCalculator.js';
import {
  computeUserOverallFriendBalances,
  createSplitExpenseRecord,
  ensureSymmetricFriendship,
  findOrCreateFriendUser,
  loadSplitLedger,
} from '../services/splitService.js';

export function createFriendsRouter(db) {
  const router = express.Router();
  router.use(requireAuth(db));

  router.get('/', (req, res) => {
    const friends = computeUserOverallFriendBalances(db, req.user.id);
    res.json({ friends });
  });

  router.post('/', (req, res) => {
    const { name, email } = req.body || {};
    if (!email?.trim()) {
      return res.status(400).json({ error: 'Friend email is required' });
    }

    const cleanEmail = email.trim().toLowerCase();
    if (cleanEmail === req.user.email.toLowerCase()) {
      return res.status(400).json({ error: 'You cannot add yourself as a friend' });
    }

    const friend = findOrCreateFriendUser(db, { name, email: cleanEmail });
    ensureSymmetricFriendship(db, req.user.id, friend.id);

    return res.status(201).json({
      friend: {
        id: friend.id,
        name: friend.name,
        email: friend.email,
        isClaimed: Boolean(friend.is_claimed),
        netCents: 0,
        netAmount: 0,
      },
    });
  });

  // Ledger with a specific friend (direct 1-on-1 + shared group expenses involving both)
  router.get('/:friendId/ledger', (req, res) => {
    const friendId = Number(req.params.friendId);
    const friend = db
      .prepare('SELECT id, name, email, is_claimed FROM users WHERE id = ?')
      .get(friendId);
    if (!friend) {
      return res.status(404).json({ error: 'Friend not found' });
    }

    const balances = computeUserOverallFriendBalances(db, req.user.id);
    const summary = balances.find((b) => b.id === friendId) || {
      id: friend.id,
      name: friend.name,
      email: friend.email,
      isClaimed: Boolean(friend.is_claimed),
      netCents: 0,
      netAmount: 0,
    };

    const { expenses, settlements } = loadSplitLedger(
      db,
      `se.id IN (
         SELECT se2.id FROM split_expenses se2
         JOIN split_expense_shares ses2 ON ses2.split_expense_id = se2.id
         WHERE (se2.paid_by = ? AND ses2.user_id = ?) OR (se2.paid_by = ? AND ses2.user_id = ?)
       )`,
      [req.user.id, friendId, friendId, req.user.id]
    );

    const directSettlements = db
      .prepare(
        `SELECT st.*, fu.name AS from_name, tu.name AS to_name
         FROM settlements st
         JOIN users fu ON fu.id = st.from_user_id
         JOIN users tu ON tu.id = st.to_user_id
         WHERE (st.from_user_id = ? AND st.to_user_id = ?)
            OR (st.from_user_id = ? AND st.to_user_id = ?)
         ORDER BY st.settled_date DESC, st.id DESC`
      )
      .all(req.user.id, friendId, friendId, req.user.id)
      .map((s) => ({
        id: s.id,
        groupId: s.group_id,
        fromUserId: s.from_user_id,
        fromName: s.from_name,
        toUserId: s.to_user_id,
        toName: s.to_name,
        amountCents: s.amount_cents,
        amount: fromCents(s.amount_cents),
        settledDate: s.settled_date,
        notes: s.notes,
      }));

    res.json({
      friend: summary,
      expenses,
      settlements: directSettlements.length ? directSettlements : settlements,
    });
  });

  // Add a direct 1-on-1 split expense with a friend (outside any group)
  router.post('/:friendId/expenses', (req, res) => {
    const friendId = Number(req.params.friendId);
    if (friendId === req.user.id) {
      return res.status(400).json({ error: 'Cannot split a 1-on-1 expense with yourself' });
    }
    const friend = db.prepare('SELECT id FROM users WHERE id = ?').get(friendId);
    if (!friend) {
      return res.status(404).json({ error: 'Friend not found' });
    }

    const {
      description,
      categoryName = 'Food & Dining',
      amount,
      paidBy = req.user.id,
      splitType = 'equal',
      participants,
      expenseDate = new Date().toISOString().slice(0, 10),
      notes = '',
      trackPersonalShare = false,
    } = req.body || {};

    if (!description?.trim()) {
      return res.status(400).json({ error: 'Description is required' });
    }
    if (![req.user.id, friendId].includes(Number(paidBy))) {
      return res.status(400).json({ error: 'Payer must be you or your friend' });
    }

    const splitParticipants =
      Array.isArray(participants) && participants.length > 0
        ? participants.map((p) => ({ userId: Number(p.userId), value: p.value }))
        : [{ userId: req.user.id }, { userId: friendId }];

    try {
      const expenseId = createSplitExpenseRecord(db, {
        groupId: null,
        description,
        categoryName,
        amount,
        paidBy: Number(paidBy),
        splitType,
        participants: splitParticipants,
        expenseDate,
        notes,
        createdBy: req.user.id,
        trackPersonalShare: Boolean(trackPersonalShare),
      });
      return res.status(201).json({ id: expenseId });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  });

  // Record a direct 1-on-1 settlement with a friend
  router.post('/:friendId/settle', (req, res) => {
    const friendId = Number(req.params.friendId);
    if (friendId === req.user.id) {
      return res.status(400).json({ error: 'Cannot settle with yourself' });
    }
    const friend = db.prepare('SELECT id FROM users WHERE id = ?').get(friendId);
    if (!friend) {
      return res.status(404).json({ error: 'Friend not found' });
    }

    const {
      direction = 'i_paid', // 'i_paid' or 'friend_paid'
      amount,
      settledDate = new Date().toISOString().slice(0, 10),
      notes = '',
    } = req.body || {};

    let amountCents;
    try {
      amountCents = toCents(amount);
      if (amountCents <= 0) throw new Error();
    } catch {
      return res.status(400).json({ error: 'Settlement amount must be greater than zero' });
    }

    const fromUserId = direction === 'friend_paid' ? friendId : req.user.id;
    const toUserId = direction === 'friend_paid' ? req.user.id : friendId;

    const info = db
      .prepare(
        `INSERT INTO settlements (group_id, from_user_id, to_user_id, amount_cents, settled_date, notes, created_by)
         VALUES (NULL, ?, ?, ?, ?, ?, ?)`
      )
      .run(fromUserId, toUserId, amountCents, settledDate, notes || null, req.user.id);

    return res.status(201).json({ id: Number(info.lastInsertRowid) });
  });

  return router;
}
