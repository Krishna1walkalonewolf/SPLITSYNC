import express from 'express';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { fromCents, toCents } from '../utils/splitCalculator.js';
import {
  computeUserOverallFriendBalances,
  createSplitExpenseRecord,
  ensureSymmetricFriendship,
  findOrCreateFriendUser,
  loadSplitLedger,
  updateSplitExpenseRecord,
} from '../services/splitService.js';
import { findUserByContact, normalizeEmail, normalizePhone } from '../utils/userIdentity.js';

async function getFriendExpenseAccess(db, expenseId, userId, friendId) {
  const expense = await db.get('SELECT * FROM split_expenses WHERE id = ?', expenseId);
  if (!expense) {
    return { error: { status: 404, message: 'Split expense not found' } };
  }

  if (expense.group_id) {
    const members = (
      await db.all('SELECT user_id FROM group_members WHERE group_id = ?', expense.group_id)
    ).map((r) => r.user_id);
    if (!members.includes(userId)) {
      return { error: { status: 403, message: 'Not authorized to modify this split expense' } };
    }
    return { expense, allowedMemberIds: new Set(members) };
  }

  const shares = (
    await db.all(
      'SELECT user_id FROM split_expense_shares WHERE split_expense_id = ?',
      expenseId
    )
  ).map((r) => r.user_id);
  const involved = new Set([expense.paid_by, expense.created_by, ...shares]);

  if (!involved.has(userId) || !involved.has(friendId)) {
    return { error: { status: 403, message: 'Not authorized to modify this split expense' } };
  }

  return { expense, allowedMemberIds: new Set([userId, friendId]) };
}

export function createFriendsRouter(db) {
  const router = express.Router();
  router.use(requireAuth(db));

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const friends = await computeUserOverallFriendBalances(db, req.user.id);
      res.json({ friends });
    })
  );

  router.post(
    '/',
    asyncHandler(async (req, res) => {
      const { name, email, phone } = req.body || {};
      const cleanEmail = normalizeEmail(email);
      const cleanPhone = normalizePhone(phone);

      if (phone && String(phone).trim() && !cleanPhone) {
        return res.status(400).json({ error: 'Enter a valid mobile number (at least 7 digits)' });
      }
      if (!cleanEmail && !cleanPhone) {
        return res.status(400).json({ error: 'Friend email or mobile number is required' });
      }
      if (
        (cleanEmail && req.user.email && cleanEmail === req.user.email.toLowerCase()) ||
        (cleanPhone &&
          req.user.phone &&
          cleanPhone.slice(-10) === String(req.user.phone).replace(/\D/g, '').slice(-10))
      ) {
        return res.status(400).json({ error: 'You cannot add yourself as a friend' });
      }

      const friend = await findOrCreateFriendUser(db, {
        name,
        email: cleanEmail,
        phone: cleanPhone,
      });
      await ensureSymmetricFriendship(db, req.user.id, friend.id);

      return res.status(201).json({
        friend: {
          id: friend.id,
          name: friend.name,
          email: friend.email,
          phone: friend.phone || null,
          isClaimed: Boolean(friend.is_claimed),
          netCents: 0,
          netAmount: 0,
        },
      });
    })
  );

  router.get(
    '/:friendId/ledger',
    asyncHandler(async (req, res) => {
      const friendId = Number(req.params.friendId);
      const friend = await db.get(
        'SELECT id, name, email, phone, is_claimed FROM users WHERE id = ?',
        friendId
      );
      if (!friend) {
        return res.status(404).json({ error: 'Friend not found' });
      }

      const [balances, ledger, directSettlementRows] = await Promise.all([
        computeUserOverallFriendBalances(db, req.user.id),
        loadSplitLedger(
          db,
          `se.id IN (
             SELECT se2.id FROM split_expenses se2
             JOIN split_expense_shares ses2 ON ses2.split_expense_id = se2.id
             WHERE (se2.paid_by = ? AND ses2.user_id = ?) OR (se2.paid_by = ? AND ses2.user_id = ?)
           )`,
          [req.user.id, friendId, friendId, req.user.id]
        ),
        db.all(
          `SELECT st.*, fu.name AS from_name, tu.name AS to_name
           FROM settlements st
           JOIN users fu ON fu.id = st.from_user_id
           JOIN users tu ON tu.id = st.to_user_id
           WHERE (st.from_user_id = ? AND st.to_user_id = ?)
              OR (st.from_user_id = ? AND st.to_user_id = ?)
           ORDER BY st.settled_date DESC, st.id DESC`,
          req.user.id,
          friendId,
          friendId,
          req.user.id
        ),
      ]);

      const summary = balances.find((b) => b.id === friendId) || {
        id: friend.id,
        name: friend.name,
        email: friend.email,
        phone: friend.phone || null,
        isClaimed: Boolean(friend.is_claimed),
        netCents: 0,
        netAmount: 0,
      };

      const directSettlements = directSettlementRows.map((s) => ({
        id: s.id,
        groupId: s.group_id,
        fromUserId: s.from_user_id,
        fromName: s.from_name,
        toUserId: s.to_user_id,
        toName: s.to_name,
        amountCents: Number(s.amount_cents),
        amount: fromCents(Number(s.amount_cents)),
        settledDate: s.settled_date,
        notes: s.notes,
      }));

      res.json({
        friend: summary,
        expenses: ledger.expenses,
        settlements: directSettlements,
      });
    })
  );

  router.post(
    '/:friendId/expenses',
    asyncHandler(async (req, res) => {
      const friendId = Number(req.params.friendId);
      if (friendId === req.user.id) {
        return res.status(400).json({ error: 'Cannot split a 1-on-1 expense with yourself' });
      }
      const friend = await db.get('SELECT id FROM users WHERE id = ?', friendId);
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
        const expenseId = await createSplitExpenseRecord(db, {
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
    })
  );

  router.put(
    '/:friendId/expenses/:expenseId',
    asyncHandler(async (req, res) => {
      const friendId = Number(req.params.friendId);
      const expenseId = Number(req.params.expenseId);
      const access = await getFriendExpenseAccess(db, expenseId, req.user.id, friendId);
      if (access.error) {
        return res.status(access.error.status).json({ error: access.error.message });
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
      if (!access.allowedMemberIds.has(Number(paidBy))) {
        return res.status(400).json({ error: 'Invalid payer for this split' });
      }

      const splitParticipants =
        Array.isArray(participants) && participants.length > 0
          ? participants.map((p) => ({ userId: Number(p.userId), value: p.value }))
          : Array.from(access.allowedMemberIds).map((id) => ({ userId: id }));

      for (const p of splitParticipants) {
        if (!access.allowedMemberIds.has(p.userId)) {
          return res.status(400).json({ error: 'Invalid participant for this split' });
        }
      }

      try {
        await updateSplitExpenseRecord(db, expenseId, {
          description,
          categoryName,
          amount,
          paidBy: Number(paidBy),
          splitType,
          participants: splitParticipants,
          expenseDate,
          notes,
          updatedBy: req.user.id,
          trackPersonalShare: Boolean(trackPersonalShare),
        });
        return res.json({ updated: true, id: expenseId });
      } catch (err) {
        return res.status(400).json({ error: err.message });
      }
    })
  );

  router.delete(
    '/:friendId/expenses/:expenseId',
    asyncHandler(async (req, res) => {
      const friendId = Number(req.params.friendId);
      const expenseId = Number(req.params.expenseId);
      const access = await getFriendExpenseAccess(db, expenseId, req.user.id, friendId);
      if (access.error) {
        return res.status(access.error.status).json({ error: access.error.message });
      }

      await db.run('DELETE FROM split_expenses WHERE id = ?', expenseId);
      return res.json({ deleted: true });
    })
  );

  router.delete(
    '/:friendId/settlements/:settlementId',
    asyncHandler(async (req, res) => {
      const friendId = Number(req.params.friendId);
      const settlementId = Number(req.params.settlementId);
      const existing = await db.get(
        `SELECT id FROM settlements
         WHERE id = ?
           AND ((from_user_id = ? AND to_user_id = ?) OR (from_user_id = ? AND to_user_id = ?))`,
        settlementId,
        req.user.id,
        friendId,
        friendId,
        req.user.id
      );

      if (!existing) {
        return res.status(404).json({ error: 'Settlement not found' });
      }

      await db.run('DELETE FROM settlements WHERE id = ?', settlementId);
      return res.json({ deleted: true });
    })
  );

  router.post(
    '/:friendId/settle',
    asyncHandler(async (req, res) => {
      const friendId = Number(req.params.friendId);
      if (friendId === req.user.id) {
        return res.status(400).json({ error: 'Cannot settle with yourself' });
      }
      const friend = await db.get('SELECT id FROM users WHERE id = ?', friendId);
      if (!friend) {
        return res.status(404).json({ error: 'Friend not found' });
      }

      const {
        direction = 'i_paid',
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

      const info = await db.run(
        `INSERT INTO settlements (group_id, from_user_id, to_user_id, amount_cents, settled_date, notes, created_by)
         VALUES (NULL, ?, ?, ?, ?, ?, ?)`,
        fromUserId,
        toUserId,
        amountCents,
        settledDate,
        notes || null,
        req.user.id
      );

      return res.status(201).json({ id: Number(info.lastInsertRowid) });
    })
  );

  router.put(
    '/:friendId',
    asyncHandler(async (req, res) => {
      const friendId = Number(req.params.friendId);
      if (friendId === req.user.id) {
        return res.status(400).json({ error: 'Use Profile settings to edit your own details' });
      }

      const friend = await db.get(
        'SELECT id, name, email, phone, is_claimed FROM users WHERE id = ?',
        friendId
      );
      if (!friend) {
        return res.status(404).json({ error: 'Friend not found' });
      }
      if (friend.is_claimed) {
        return res.status(403).json({
          error: 'This friend has already registered an account and manages their own profile details',
        });
      }

      const { name, email, phone } = req.body || {};
      const nextName = name !== undefined ? String(name).trim() : friend.name;
      if (!nextName) {
        return res.status(400).json({ error: 'Friend name is required' });
      }

      const nextEmail = email !== undefined ? normalizeEmail(email) : friend.email;
      const nextPhone = phone !== undefined ? normalizePhone(phone) : friend.phone;
      if (phone !== undefined && String(phone).trim() && !nextPhone) {
        return res.status(400).json({ error: 'Enter a valid mobile number (at least 7 digits)' });
      }
      if (!nextEmail && !nextPhone) {
        return res.status(400).json({ error: 'Provide an email address or mobile number' });
      }

      const { byEmail, byPhone } = await findUserByContact(db, {
        email: nextEmail,
        phone: nextPhone,
      });
      if ((byEmail && byEmail.id !== friendId) || (byPhone && byPhone.id !== friendId)) {
        return res.status(409).json({
          error: 'That email or mobile number already belongs to another contact or user',
        });
      }

      await db.run(
        'UPDATE users SET name = ?, email = ?, phone = ? WHERE id = ?',
        nextName,
        nextEmail,
        nextPhone,
        friendId
      );

      const updated = await db.get(
        'SELECT id, name, email, phone, is_claimed FROM users WHERE id = ?',
        friendId
      );
      return res.json({
        friend: {
          id: updated.id,
          name: updated.name,
          email: updated.email,
          phone: updated.phone || null,
          isClaimed: Boolean(updated.is_claimed),
        },
      });
    })
  );

  router.delete(
    '/:friendId',
    asyncHandler(async (req, res) => {
      const friendId = Number(req.params.friendId);
      if (friendId === req.user.id) {
        return res.status(400).json({ error: 'Cannot remove yourself' });
      }

      const friend = await db.get('SELECT id, name, is_claimed FROM users WHERE id = ?', friendId);
      if (!friend) {
        return res.status(404).json({ error: 'Friend not found' });
      }

      const balances = await computeUserOverallFriendBalances(db, req.user.id);
      const summary = balances.find((b) => b.id === friendId);
      if (summary && summary.netCents !== 0) {
        return res.status(400).json({
          error: `Settle up or delete unsettled splits with ${friend.name} before removing them`,
        });
      }

      await db.transaction(async (tx) => {
        await tx.run(
          'DELETE FROM friendships WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)',
          req.user.id,
          friendId,
          friendId,
          req.user.id
        );

        if (!friend.is_claimed) {
          const stillReferenced = await tx.get(
            `SELECT 1 AS used FROM friendships WHERE user_id = ? OR friend_id = ?
             UNION ALL
             SELECT 1 AS used FROM group_members WHERE user_id = ?
             UNION ALL
             SELECT 1 AS used FROM split_expenses WHERE paid_by = ? OR created_by = ?
             UNION ALL
             SELECT 1 AS used FROM split_expense_shares WHERE user_id = ?
             UNION ALL
             SELECT 1 AS used FROM settlements WHERE from_user_id = ? OR to_user_id = ? OR created_by = ?
             LIMIT 1`,
            friendId,
            friendId,
            friendId,
            friendId,
            friendId,
            friendId,
            friendId,
            friendId,
            friendId
          );
          if (!stillReferenced) {
            await tx.run('DELETE FROM users WHERE id = ?', friendId);
          }
        }
      });

      return res.json({ deleted: true });
    })
  );

  return router;
}
