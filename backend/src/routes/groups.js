import express from 'express';
import { requireAuth } from '../middleware/auth.js';
import { fromCents, toCents } from '../utils/splitCalculator.js';
import {
  createSplitExpenseRecord,
  ensureSymmetricFriendship,
  findOrCreateFriendUser,
  loadSplitLedger,
  summarizeGroupBalances,
  updateSplitExpenseRecord,
} from '../services/splitService.js';

function validateGroupExpenseBody(body, members, defaultPayerId) {
  const {
    description,
    categoryName = 'Food & Dining',
    amount,
    paidBy = defaultPayerId,
    splitType = 'equal',
    participants,
    expenseDate = new Date().toISOString().slice(0, 10),
    notes = '',
    trackPersonalShare = false,
  } = body || {};

  if (!description?.trim()) {
    return { error: 'Description is required' };
  }

  const memberIds = new Set(members.map((m) => m.id));
  if (!memberIds.has(Number(paidBy))) {
    return { error: 'Payer must be a member of the group' };
  }

  const splitParticipants =
    Array.isArray(participants) && participants.length > 0
      ? participants.map((p) => ({ userId: Number(p.userId), value: p.value }))
      : members.map((m) => ({ userId: m.id }));

  for (const p of splitParticipants) {
    if (!memberIds.has(p.userId)) {
      return { error: 'All participants must be members of the group' };
    }
  }

  return {
    data: {
      description,
      categoryName,
      amount,
      paidBy: Number(paidBy),
      splitType,
      participants: splitParticipants,
      expenseDate,
      notes,
      trackPersonalShare: Boolean(trackPersonalShare),
    },
  };
}

const ALLOWED_GROUP_TYPES = new Set(['trip', 'home', 'couple', 'other']);

function formatGroup(group) {
  return {
    id: group.id,
    name: group.name,
    type: group.type,
    createdBy: group.created_by,
    createdAt: group.created_at,
  };
}

function getGroupWithAccessCheck(db, groupId, userId) {
  const group = db.prepare('SELECT * FROM groups WHERE id = ?').get(groupId);
  if (!group) return { error: { status: 404, message: 'Group not found' } };

  const membership = db
    .prepare('SELECT 1 FROM group_members WHERE group_id = ? AND user_id = ?')
    .get(groupId, userId);
  if (!membership) return { error: { status: 403, message: 'Not a member of this group' } };

  const members = db
    .prepare(
      `SELECT u.id, u.name, u.email, u.phone, u.is_claimed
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
          `SELECT u.id, u.name, u.email, u.phone, u.is_claimed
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
        if (!m?.email?.trim() && !m?.phone?.trim()) continue;
        const friend = findOrCreateFriendUser(db, {
          name: m.name,
          email: m.email,
          phone: m.phone,
        });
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
      group: formatGroup(group),
      members,
      memberBalances,
      simplifiedDebts,
      expenses,
      settlements,
    });
  });

  router.patch('/:id', (req, res) => {
    const groupId = Number(req.params.id);
    const access = getGroupWithAccessCheck(db, groupId, req.user.id);
    if (access.error) {
      return res.status(access.error.status).json({ error: access.error.message });
    }

    const { name, type } = req.body || {};
    const nextName = name !== undefined ? String(name).trim() : access.group.name;
    if (!nextName) {
      return res.status(400).json({ error: 'Group name is required' });
    }

    const nextType = type !== undefined ? String(type).trim().toLowerCase() : access.group.type;
    if (!ALLOWED_GROUP_TYPES.has(nextType)) {
      return res.status(400).json({ error: 'Invalid group type' });
    }

    db.prepare('UPDATE groups SET name = ?, type = ? WHERE id = ?').run(nextName, nextType, groupId);
    const updated = db.prepare('SELECT * FROM groups WHERE id = ?').get(groupId);
    return res.json({ group: formatGroup(updated) });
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

    const { name, email, phone, userId } = req.body || {};
    let targetUser;
    if (userId) {
      targetUser = db
        .prepare('SELECT id, name, email, phone, is_claimed FROM users WHERE id = ?')
        .get(Number(userId));
      if (!targetUser) return res.status(404).json({ error: 'User not found' });
    } else if (email?.trim() || phone?.trim()) {
      try {
        targetUser = findOrCreateFriendUser(db, { name, email, phone });
      } catch (err) {
        return res.status(400).json({ error: err.message });
      }
    } else {
      return res.status(400).json({ error: 'Email, mobile number, or userId is required' });
    }

    db.prepare('INSERT OR IGNORE INTO group_members (group_id, user_id) VALUES (?, ?)').run(
      groupId,
      targetUser.id
    );
    ensureSymmetricFriendship(db, req.user.id, targetUser.id);

    return res.status(201).json({ member: targetUser });
  });

  router.delete('/:id/members/:userId', (req, res) => {
    const groupId = Number(req.params.id);
    const targetUserId = Number(req.params.userId);
    const access = getGroupWithAccessCheck(db, groupId, req.user.id);
    if (access.error) {
      return res.status(access.error.status).json({ error: access.error.message });
    }

    const isMember = access.members.some((m) => m.id === targetUserId);
    if (!isMember) {
      return res.status(404).json({ error: 'Member not found in this group' });
    }
    if (access.members.length <= 1) {
      return res.status(400).json({ error: 'A group must have at least one member' });
    }

    const hasActivity = db
      .prepare(
        `SELECT 1 AS used FROM split_expenses WHERE group_id = ? AND paid_by = ?
         UNION ALL
         SELECT 1 AS used FROM split_expense_shares ses
           JOIN split_expenses se ON se.id = ses.split_expense_id
           WHERE se.group_id = ? AND ses.user_id = ?
         UNION ALL
         SELECT 1 AS used FROM settlements WHERE group_id = ? AND (from_user_id = ? OR to_user_id = ?)
         LIMIT 1`
      )
      .get(groupId, targetUserId, groupId, targetUserId, groupId, targetUserId, targetUserId);

    if (hasActivity) {
      return res.status(400).json({
        error: 'Cannot remove a member involved in existing group expenses or settlements',
      });
    }

    db.prepare('DELETE FROM group_members WHERE group_id = ? AND user_id = ?').run(
      groupId,
      targetUserId
    );
    return res.json({ removed: true });
  });

  router.post('/:id/expenses', (req, res) => {
    const groupId = Number(req.params.id);
    const access = getGroupWithAccessCheck(db, groupId, req.user.id);
    if (access.error) {
      return res.status(access.error.status).json({ error: access.error.message });
    }

    const validated = validateGroupExpenseBody(req.body, access.members, req.user.id);
    if (validated.error) {
      return res.status(400).json({ error: validated.error });
    }

    try {
      const expenseId = createSplitExpenseRecord(db, {
        groupId,
        ...validated.data,
        createdBy: req.user.id,
      });
      return res.status(201).json({ id: expenseId });
    } catch (err) {
      return res.status(400).json({ error: err.message });
    }
  });

  router.put('/:id/expenses/:expenseId', (req, res) => {
    const groupId = Number(req.params.id);
    const expenseId = Number(req.params.expenseId);
    const access = getGroupWithAccessCheck(db, groupId, req.user.id);
    if (access.error) {
      return res.status(access.error.status).json({ error: access.error.message });
    }

    const existing = db
      .prepare('SELECT id FROM split_expenses WHERE id = ? AND group_id = ?')
      .get(expenseId, groupId);
    if (!existing) {
      return res.status(404).json({ error: 'Expense not found' });
    }

    const validated = validateGroupExpenseBody(req.body, access.members, req.user.id);
    if (validated.error) {
      return res.status(400).json({ error: validated.error });
    }

    try {
      updateSplitExpenseRecord(db, expenseId, {
        ...validated.data,
        updatedBy: req.user.id,
      });
      return res.json({ updated: true, id: expenseId });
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

  router.delete('/:id/settlements/:settlementId', (req, res) => {
    const groupId = Number(req.params.id);
    const access = getGroupWithAccessCheck(db, groupId, req.user.id);
    if (access.error) {
      return res.status(access.error.status).json({ error: access.error.message });
    }

    const info = db
      .prepare('DELETE FROM settlements WHERE id = ? AND group_id = ?')
      .run(Number(req.params.settlementId), groupId);
    if (info.changes === 0) {
      return res.status(404).json({ error: 'Settlement not found' });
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
