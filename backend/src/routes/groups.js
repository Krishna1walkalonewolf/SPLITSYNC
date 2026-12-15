import express from 'express';
import { requireAuth } from '../middleware/auth.js';
import { fromCents, toCents } from '../utils/splitCalculator.js';
import {
  createSplitExpenseRecord,
  ensureSymmetricFriendship,
  findOrCreateFriendUser,
  loadSplitLedger,
  summarizeGroupBalances,
} from '../services/splitService.js';

function getGroupWithAccessCheck(db, groupId, userId) {
  const group = db.prepare('SELECT * FROM groups WHERE id = ?').get(groupId);
  if (!group) return { error: { status: 404, message: 'Group not found' } };

  const membership = db
    .prepare('SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?')
    .get(groupId, userId);
  if (!membership) return { error: { status: 403, message: 'Not a member of this group' } };

  const members = db
    .prepare(
      `SELECT u.id, u.name, u.email, u.is_claimed
       FROM group_members gm
       JOIN users u ON u.id = gm.user_id
       WHERE gm.group_id = ?
       ORDER BY u.name ASC`
    )
    .all(groupId);

  return { group, members };
}

export function createGroupsRouter(db) {
  const router = express.Router();
  router.use(requireAuth(db));

  router.get('/', (req, res) => {
    const groups = db
      .prepare(
        `SELECT g.*
         FROM groups g
         JOIN group_members gm ON gm.group_id = g.id
         WHERE gm.user_id = ?
         ORDER BY g.id DESC`
      )
      .all(req.user.id);

    const enriched = groups.map((g) => {
      const members = db
        .prepare(
          `SELECT u.id, u.name, u.email, u.is_claimed
           FROM group_members gm
           JOIN users u ON u.id = gm.user_id
           WHERE gm.group_id = ?`
        )
        .all(g.id);
      const { expenses, settlements } = loadSplitLedger(db, 'se.group_id = ?', [g.id]);
      const { memberBalances, simplifiedDebts } = summarizeGroupBalances(members, expenses, settlements);
      const myBalance = memberBalances.find((m) => m.userId === req.user.id)?.netCents || 0;
      const totalSpentCents = expenses.reduce((sum, e) => sum + e.amountCents, 0);

      return {
        id: g.id,
        name: g.name,
        type: g.type,
        createdBy: g.created_by,
        createdAt: g.created_at,
        memberCount: members.length,
        members,
        myNetCents: myBalance,
        myNetAmount: fromCents(myBalance),
        totalSpent: fromCents(totalSpentCents),
        simplifiedDebts,
      };
    });

    res.json({ groups: enriched });
  });

  router.post('/', (req, res) => {
    const { name, type = 'other', members = [] } = req.body || {};
    if (!name?.trim()) {
      return res.status(400).json({ error: 'Group name is required' });
    }

    db.exec('BEGIN');
    try {
      const info = db
        .prepare('INSERT INTO groups (name, type, created_by) VALUES (?, ?, ?)')
        .run(name.trim(), type, req.user.id);
      const groupId = Number(info.lastInsertRowid);

      const addMember = db.prepare('INSERT OR IGNORE INTO group_members (group_id, user_id) VALUES (?, ?)');
      addMember.run(groupId, req.user.id);

      for (const m of members) {
        if (!m?.email?.trim()) continue;
        const friend = findOrCreateFriendUser(db, { name: m.name, email: m.email });
        addMember.run(groupId, friend.id);
        ensureSymmetricFriendship(db, req.user.id, friend.id);
      }

      db.exec('COMMIT');
      const group = db.prepare('SELECT * FROM groups WHERE id = ?').get(groupId);
      return res.status(201).json({ group });
    } catch (err) {
      db.exec('ROLLBACK');
      return res.status(400).json({ error: err.message });
    }
  });

  router.get('/:id', (req, res) => {
    const groupId = Number(req.params.id);
    const access = getGroupWithAccessCheck(db, groupId, req.user.id);
    if (access.error) {
      return res.status(access.error.status).json({ error: access.error.message });
    }

    const { group, members } = access;
    const { expenses, settlements } = loadSplitLedger(db, 'se.group_id = ?', [groupId]);
    const { memberBalances, simplifiedDebts } = summarizeGroupBalances(members, expenses, settlements);

    return res.json({
      group: {
        id: group.id,
        name: group.name,
        type: group.type,
        createdBy: group.created_by,
        createdAt: group.created_at,
      },
      members,
      memberBalances,
      simplifiedDebts,
      expenses,
      settlements,
    });
  });

  router.delete('/:id', (req, res) => {
    const groupId = Number(req.params.id);
    const access = getGroupWithAccessCheck(db, groupId, req.user.id);
    if (access.error) {
      return res.status(access.error.status).json({ error: access.error.message });
    }
    db.prepare('DELETE FROM groups WHERE id = ?').run(groupId);
    return res.json({ deleted: true });
  });

  router.post('/:id/members', (req, res) => {
    const groupId = Number(req.params.id);
    const access = getGroupWithAccessCheck(db, groupId, req.user.id);
    if (access.error) {
      return res.status(access.error.status).json({ error: access.error.message });
    }

    const { name, email, userId } = req.body || {};
    let targetUser;
    if (userId) {
      targetUser = db.prepare('SELECT id, name, email, is_claimed FROM users WHERE id = ?').get(Number(userId));
      if (!targetUser) return res.status(404).json({ error: 'User not found' });
    } else if (email?.trim()) {
      targetUser = findOrCreateFriendUser(db, { name, email });
    } else {
      return res.status(400).json({ error: 'Email or userId is required' });
    }

    db.prepare('INSERT OR IGNORE INTO group_members (group_id, user_id) VALUES (?, ?)').run(
      groupId,
      targetUser.id
    );
    ensureSymmetricFriendship(db, req.user.id, targetUser.id);

    return res.status(201).json({ member: targetUser });
  });

  router.post('/:id/expenses', (req, res) => {
    const groupId = Number(req.params.id);
    const access = getGroupWithAccessCheck(db, groupId, req.user.id);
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

    const memberIds = new Set(access.members.map((m) => m.id));
    if (!memberIds.has(Number(paidBy))) {
      return res.status(400).json({ error: 'Payer must be a member of the group' });
    }

    const splitParticipants =
      Array.isArray(participants) && participants.length > 0
        ? participants.map((p) => ({ userId: Number(p.userId), value: p.value }))
        : access.members.map((m) => ({ userId: m.id }));

    for (const p of splitParticipants) {
      if (!memberIds.has(p.userId)) {
        return res.status(400).json({ error: 'All participants must be members of the group' });
      }
    }

    try {
      const expenseId = createSplitExpenseRecord(db, {
        groupId,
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

  router.delete('/:id/expenses/:expenseId', (req, res) => {
    const groupId = Number(req.params.id);
    const access = getGroupWithAccessCheck(db, groupId, req.user.id);
    if (access.error) {
      return res.status(access.error.status).json({ error: access.error.message });
    }

    const info = db
      .prepare('DELETE FROM split_expenses WHERE id = ? AND group_id = ?')
      .run(Number(req.params.expenseId), groupId);
    if (info.changes === 0) {
      return res.status(404).json({ error: 'Expense not found' });
    }
    return res.json({ deleted: true });
  });

  router.post('/:id/settle', (req, res) => {
    const groupId = Number(req.params.id);
    const access = getGroupWithAccessCheck(db, groupId, req.user.id);
    if (access.error) {
      return res.status(access.error.status).json({ error: access.error.message });
    }

    const {
      fromUserId,
      toUserId,
      amount,
      settledDate = new Date().toISOString().slice(0, 10),
      notes = '',
    } = req.body || {};

    const memberIds = new Set(access.members.map((m) => m.id));
    if (!memberIds.has(Number(fromUserId)) || !memberIds.has(Number(toUserId))) {
      return res.status(400).json({ error: 'Both users must be group members' });
    }
    if (Number(fromUserId) === Number(toUserId)) {
      return res.status(400).json({ error: 'Cannot settle with yourself' });
    }

    let amountCents;
    try {
      amountCents = toCents(amount);
      if (amountCents <= 0) throw new Error();
    } catch {
      return res.status(400).json({ error: 'Settlement amount must be greater than zero' });
    }

    const info = db
      .prepare(
        `INSERT INTO settlements (group_id, from_user_id, to_user_id, amount_cents, settled_date, notes, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        groupId,
        Number(fromUserId),
        Number(toUserId),
        amountCents,
        settledDate,
        notes || null,
        req.user.id
      );

    return res.status(201).json({ id: Number(info.lastInsertRowid) });
  });

  return router;
}
