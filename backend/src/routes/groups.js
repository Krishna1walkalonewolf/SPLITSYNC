import express from 'express';
import { requireAuth } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import { fromCents, toCents } from '../utils/splitCalculator.js';
import {
  createSplitExpenseRecord,
  ensureSymmetricFriendship,
  findOrCreateFriendUser,
  loadSplitLedger,
  summarizeGroupBalances,
  updateSplitExpenseRecord,
} from '../services/splitService.js';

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

async function getGroupWithAccessCheck(db, groupId, userId) {
  const group = await db.get('SELECT * FROM groups WHERE id = ?', groupId);
  if (!group) return { error: { status: 404, message: 'Group not found' } };

  const membership = await db.get(
    'SELECT 1 AS ok FROM group_members WHERE group_id = ? AND user_id = ?',
    groupId,
    userId
  );
  if (!membership) return { error: { status: 403, message: 'Not a member of this group' } };

  const members = await db.all(
    `SELECT u.id, u.name, u.email, u.phone, u.is_claimed
     FROM group_members gm
     JOIN users u ON u.id = gm.user_id
     WHERE gm.group_id = ?
     ORDER BY u.name ASC`,
    groupId
  );

  return { group, members };
}

export function createGroupsRouter(db) {
  const router = express.Router();
  router.use(requireAuth(db));

  router.get(
    '/',
    asyncHandler(async (req, res) => {
      const groups = await db.all(
        `SELECT g.*
         FROM groups g
         JOIN group_members gm ON gm.group_id = g.id
         WHERE gm.user_id = ?
         ORDER BY g.id DESC`,
        req.user.id
      );

      const enriched = await Promise.all(
        groups.map(async (g) => {
          const [members, ledger] = await Promise.all([
            db.all(
              `SELECT u.id, u.name, u.email, u.phone, u.is_claimed
               FROM group_members gm
               JOIN users u ON u.id = gm.user_id
               WHERE gm.group_id = ?`,
              g.id
            ),
            loadSplitLedger(db, 'se.group_id = ?', [g.id]),
          ]);
          const { memberBalances, simplifiedDebts } = summarizeGroupBalances(
            members,
            ledger.expenses,
            ledger.settlements
          );
          const myBalance = memberBalances.find((m) => m.userId === req.user.id)?.netCents || 0;
          const totalSpentCents = ledger.expenses.reduce((sum, e) => sum + e.amountCents, 0);

          return {
            ...formatGroup(g),
            memberCount: members.length,
            members,
            myNetCents: myBalance,
            myNetAmount: fromCents(myBalance),
            totalSpent: fromCents(totalSpentCents),
            simplifiedDebts,
          };
        })
      );

      res.json({ groups: enriched });
    })
  );

  router.post(
    '/',
    asyncHandler(async (req, res) => {
      const { name, type = 'other', members = [] } = req.body || {};
      if (!name?.trim()) {
        return res.status(400).json({ error: 'Group name is required' });
      }

      try {
        const groupId = await db.transaction(async (tx) => {
          const info = await tx.run(
            'INSERT INTO groups (name, type, created_by) VALUES (?, ?, ?)',
            name.trim(),
            type,
            req.user.id
          );
          const gid = Number(info.lastInsertRowid);

          await tx.run(
            'INSERT INTO group_members (group_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING',
            gid,
            req.user.id
          );

          for (const m of members) {
            if (!m?.email?.trim() && !m?.phone?.trim()) continue;
            const friend = await findOrCreateFriendUser(tx, {
              name: m.name,
              email: m.email,
              phone: m.phone,
            });
            await tx.run(
              'INSERT INTO group_members (group_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING',
              gid,
              friend.id
            );
            await ensureSymmetricFriendship(tx, req.user.id, friend.id);
          }

          return gid;
        });

        const group = await db.get('SELECT * FROM groups WHERE id = ?', groupId);
        return res.status(201).json({ group: formatGroup(group) });
      } catch (err) {
        return res.status(400).json({ error: err.message });
      }
    })
  );

  router.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const groupId = Number(req.params.id);
      const access = await getGroupWithAccessCheck(db, groupId, req.user.id);
      if (access.error) {
        return res.status(access.error.status).json({ error: access.error.message });
      }

      const { group, members } = access;
      const { expenses, settlements } = await loadSplitLedger(db, 'se.group_id = ?', [groupId]);
      const { memberBalances, simplifiedDebts } = summarizeGroupBalances(
        members,
        expenses,
        settlements
      );

      return res.json({
        group: formatGroup(group),
        members,
        memberBalances,
        simplifiedDebts,
        expenses,
        settlements,
      });
    })
  );

  router.patch(
    '/:id',
    asyncHandler(async (req, res) => {
      const groupId = Number(req.params.id);
      const access = await getGroupWithAccessCheck(db, groupId, req.user.id);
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

      await db.run('UPDATE groups SET name = ?, type = ? WHERE id = ?', nextName, nextType, groupId);
      const updated = await db.get('SELECT * FROM groups WHERE id = ?', groupId);
      return res.json({ group: formatGroup(updated) });
    })
  );

  router.delete(
    '/:id',
    asyncHandler(async (req, res) => {
      const groupId = Number(req.params.id);
      const access = await getGroupWithAccessCheck(db, groupId, req.user.id);
      if (access.error) {
        return res.status(access.error.status).json({ error: access.error.message });
      }
      await db.run('DELETE FROM groups WHERE id = ?', groupId);
      return res.json({ deleted: true });
    })
  );

  router.post(
    '/:id/members',
    asyncHandler(async (req, res) => {
      const groupId = Number(req.params.id);
      const access = await getGroupWithAccessCheck(db, groupId, req.user.id);
      if (access.error) {
        return res.status(access.error.status).json({ error: access.error.message });
      }

      const { name, email, phone, userId } = req.body || {};
      let targetUser;
      if (userId) {
        targetUser = await db.get(
          'SELECT id, name, email, phone, is_claimed FROM users WHERE id = ?',
          Number(userId)
        );
        if (!targetUser) return res.status(404).json({ error: 'User not found' });
      } else if (email?.trim() || phone?.trim()) {
        try {
          targetUser = await findOrCreateFriendUser(db, { name, email, phone });
        } catch (err) {
          return res.status(400).json({ error: err.message });
        }
      } else {
        return res.status(400).json({ error: 'Email, mobile number, or userId is required' });
      }

      await db.run(
        'INSERT INTO group_members (group_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING',
        groupId,
        targetUser.id
      );
      await ensureSymmetricFriendship(db, req.user.id, targetUser.id);

      return res.status(201).json({ member: targetUser });
    })
  );

  router.delete(
    '/:id/members/:userId',
    asyncHandler(async (req, res) => {
      const groupId = Number(req.params.id);
      const targetUserId = Number(req.params.userId);
      const access = await getGroupWithAccessCheck(db, groupId, req.user.id);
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

      const hasActivity = await db.get(
        `SELECT 1 AS used FROM split_expenses WHERE group_id = ? AND paid_by = ?
         UNION ALL
         SELECT 1 AS used FROM split_expense_shares ses
           JOIN split_expenses se ON se.id = ses.split_expense_id
           WHERE se.group_id = ? AND ses.user_id = ?
         UNION ALL
         SELECT 1 AS used FROM settlements WHERE group_id = ? AND (from_user_id = ? OR to_user_id = ?)
         LIMIT 1`,
        groupId,
        targetUserId,
        groupId,
        targetUserId,
        groupId,
        targetUserId,
        targetUserId
      );

      if (hasActivity) {
        return res.status(400).json({
          error: 'Cannot remove a member involved in existing group expenses or settlements',
        });
      }

      await db.run(
        'DELETE FROM group_members WHERE group_id = ? AND user_id = ?',
        groupId,
        targetUserId
      );
      return res.json({ removed: true });
    })
  );

  router.post(
    '/:id/expenses',
    asyncHandler(async (req, res) => {
      const groupId = Number(req.params.id);
      const access = await getGroupWithAccessCheck(db, groupId, req.user.id);
      if (access.error) {
        return res.status(access.error.status).json({ error: access.error.message });
      }

      const validated = validateGroupExpenseBody(req.body, access.members, req.user.id);
      if (validated.error) {
        return res.status(400).json({ error: validated.error });
      }

      try {
        const expenseId = await createSplitExpenseRecord(db, {
          groupId,
          ...validated.data,
          createdBy: req.user.id,
        });
        return res.status(201).json({ id: expenseId });
      } catch (err) {
        return res.status(400).json({ error: err.message });
      }
    })
  );

  router.put(
    '/:id/expenses/:expenseId',
    asyncHandler(async (req, res) => {
      const groupId = Number(req.params.id);
      const expenseId = Number(req.params.expenseId);
      const access = await getGroupWithAccessCheck(db, groupId, req.user.id);
      if (access.error) {
        return res.status(access.error.status).json({ error: access.error.message });
      }

      const existing = await db.get(
        'SELECT id FROM split_expenses WHERE id = ? AND group_id = ?',
        expenseId,
        groupId
      );
      if (!existing) {
        return res.status(404).json({ error: 'Expense not found' });
      }

      const validated = validateGroupExpenseBody(req.body, access.members, req.user.id);
      if (validated.error) {
        return res.status(400).json({ error: validated.error });
      }

      try {
        await updateSplitExpenseRecord(db, expenseId, {
          ...validated.data,
          updatedBy: req.user.id,
        });
        return res.json({ updated: true, id: expenseId });
      } catch (err) {
        return res.status(400).json({ error: err.message });
      }
    })
  );

  router.delete(
    '/:id/expenses/:expenseId',
    asyncHandler(async (req, res) => {
      const groupId = Number(req.params.id);
      const access = await getGroupWithAccessCheck(db, groupId, req.user.id);
      if (access.error) {
        return res.status(access.error.status).json({ error: access.error.message });
      }

      const info = await db.run(
        'DELETE FROM split_expenses WHERE id = ? AND group_id = ?',
        Number(req.params.expenseId),
        groupId
      );
      if (info.changes === 0) {
        return res.status(404).json({ error: 'Expense not found' });
      }
      return res.json({ deleted: true });
    })
  );

  router.delete(
    '/:id/settlements/:settlementId',
    asyncHandler(async (req, res) => {
      const groupId = Number(req.params.id);
      const access = await getGroupWithAccessCheck(db, groupId, req.user.id);
      if (access.error) {
        return res.status(access.error.status).json({ error: access.error.message });
      }

      const info = await db.run(
        'DELETE FROM settlements WHERE id = ? AND group_id = ?',
        Number(req.params.settlementId),
        groupId
      );
      if (info.changes === 0) {
        return res.status(404).json({ error: 'Settlement not found' });
      }
      return res.json({ deleted: true });
    })
  );

  router.post(
    '/:id/settle',
    asyncHandler(async (req, res) => {
      const groupId = Number(req.params.id);
      const access = await getGroupWithAccessCheck(db, groupId, req.user.id);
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

      const info = await db.run(
        `INSERT INTO settlements (group_id, from_user_id, to_user_id, amount_cents, settled_date, notes, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        groupId,
        Number(fromUserId),
        Number(toUserId),
        amountCents,
        settledDate,
        notes || null,
        req.user.id
      );

      return res.status(201).json({ id: Number(info.lastInsertRowid) });
    })
  );

  return router;
}
