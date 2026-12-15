import {
  calculateShares,
  computeNetBalances,
  fromCents,
  simplifyDebts,
  toCents,
} from '../utils/splitCalculator.js';
import {
  findUserByContact,
  mergeUnclaimedUserInto,
  normalizeEmail,
  normalizePhone,
} from '../utils/userIdentity.js';

/**
 * Finds an existing user by email or mobile number, or creates an unclaimed placeholder account
 * so friends can be added to splits before they sign up.
 */
export async function findOrCreateFriendUser(db, { name, email, phone }) {
  const cleanEmail = normalizeEmail(email);
  const cleanPhone = normalizePhone(phone);
  if (!cleanEmail && !cleanPhone) {
    throw new Error('Provide an email address or mobile number');
  }

  const cleanName = (name || cleanEmail?.split('@')[0] || cleanPhone).trim();
  const { byEmail, byPhone } = await findUserByContact(db, {
    email: cleanEmail,
    phone: cleanPhone,
  });

  let user = byEmail || byPhone;
  if (user) {
    if (byEmail && byPhone && byEmail.id !== byPhone.id) {
      if (byEmail.is_claimed && !byPhone.is_claimed) {
        await mergeUnclaimedUserInto(db, byPhone.id, byEmail.id);
        user = byEmail;
      } else if (!byEmail.is_claimed && byPhone.is_claimed) {
        await mergeUnclaimedUserInto(db, byEmail.id, byPhone.id);
        user = byPhone;
      }
    }

    const nextEmail = user.email || (!byEmail ? cleanEmail : null);
    const nextPhone = user.phone || (!byPhone ? cleanPhone : null);
    if (nextEmail !== user.email || nextPhone !== user.phone) {
      await db.run(
        'UPDATE users SET email = ?, phone = ? WHERE id = ?',
        nextEmail,
        nextPhone,
        user.id
      );
      user = await db.get(
        'SELECT id, name, email, phone, is_claimed FROM users WHERE id = ?',
        user.id
      );
    }
    return user;
  }

  const info = await db.run(
    'INSERT INTO users (name, email, phone, password_hash, is_claimed) VALUES (?, ?, ?, NULL, 0)',
    cleanName,
    cleanEmail,
    cleanPhone
  );
  return {
    id: Number(info.lastInsertRowid),
    name: cleanName,
    email: cleanEmail,
    phone: cleanPhone,
    is_claimed: 0,
  };
}

export async function ensureSymmetricFriendship(db, userA, userB) {
  if (userA === userB) return;
  await db.run(
    'INSERT INTO friendships (user_id, friend_id) VALUES (?, ?) ON CONFLICT DO NOTHING',
    userA,
    userB
  );
  await db.run(
    'INSERT INTO friendships (user_id, friend_id) VALUES (?, ?) ON CONFLICT DO NOTHING',
    userB,
    userA
  );
}

/**
 * Loads split expenses (with shares) and settlements for a given SQL WHERE clause.
 */
export async function loadSplitLedger(db, whereClause, params) {
  const expenses = await db.all(
    `SELECT se.*, u.name AS paid_by_name, u.email AS paid_by_email
     FROM split_expenses se
     JOIN users u ON u.id = se.paid_by
     WHERE ${whereClause}
     ORDER BY se.expense_date DESC, se.id DESC`,
    ...params
  );

  const formattedExpenses = await Promise.all(
    expenses.map(async (exp) => {
      const [shareRows, trackedRows] = await Promise.all([
        db.all(
          `SELECT ses.*, u.name AS user_name, u.email AS user_email
           FROM split_expense_shares ses
           JOIN users u ON u.id = ses.user_id
           WHERE ses.split_expense_id = ?`,
          exp.id
        ),
        db.all(
          'SELECT user_id FROM personal_transactions WHERE linked_split_expense_id = ?',
          exp.id
        ),
      ]);

      const shares = shareRows.map((s) => ({
        userId: s.user_id,
        userName: s.user_name,
        userEmail: s.user_email,
        shareCents: Number(s.share_cents),
        shareAmount: fromCents(Number(s.share_cents)),
        rawValue: s.raw_value,
      }));
      const trackedUserIds = trackedRows.map((row) => row.user_id);

      return {
        id: exp.id,
        groupId: exp.group_id,
        description: exp.description,
        categoryName: exp.category_name,
        amountCents: Number(exp.amount_cents),
        amount: fromCents(Number(exp.amount_cents)),
        paidBy: exp.paid_by,
        paidByName: exp.paid_by_name,
        paidByEmail: exp.paid_by_email,
        splitType: exp.split_type,
        expenseDate: exp.expense_date,
        notes: exp.notes,
        createdBy: exp.created_by,
        createdAt: exp.created_at,
        shares,
        trackedUserIds,
      };
    })
  );

  const settlements = (
    await db.all(
      `SELECT st.*, fu.name AS from_name, tu.name AS to_name
       FROM settlements st
       JOIN users fu ON fu.id = st.from_user_id
       JOIN users tu ON tu.id = st.to_user_id
       WHERE ${whereClause.replaceAll('se.', 'st.')}
       ORDER BY st.settled_date DESC, st.id DESC`,
      ...params
    )
  ).map((s) => ({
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
    createdAt: s.created_at,
  }));

  return { expenses: formattedExpenses, settlements };
}

async function syncLinkedPersonalTransaction(
  db,
  { userId, splitExpenseId, categoryName, shares, description, expenseDate, notes, trackPersonalShare }
) {
  const userShare = shares.find((s) => s.userId === userId);
  const existing = await db.get(
    `SELECT id FROM personal_transactions
     WHERE linked_split_expense_id = ? AND user_id = ?`,
    splitExpenseId,
    userId
  );

  if (!trackPersonalShare || !userShare || userShare.shareCents <= 0) {
    if (existing) {
      await db.run('DELETE FROM personal_transactions WHERE id = ?', existing.id);
    }
    return;
  }

  const cat = await db.get(
    `SELECT id FROM categories
     WHERE user_id = ? AND type = 'expense' AND LOWER(name) = LOWER(?)`,
    userId,
    categoryName
  );

  const txDescription = `${description.trim()} (Split share)`;
  const txNotes = notes || 'Synced from Splitwise expense';

  if (existing) {
    await db.run(
      `UPDATE personal_transactions
       SET category_id = ?, amount_cents = ?, description = ?, transaction_date = ?, notes = ?
       WHERE id = ?`,
      cat ? cat.id : null,
      userShare.shareCents,
      txDescription,
      expenseDate,
      txNotes,
      existing.id
    );
  } else {
    await db.run(
      `INSERT INTO personal_transactions
       (user_id, category_id, type, amount_cents, description, transaction_date, notes, linked_split_expense_id)
       VALUES (?, ?, 'expense', ?, ?, ?, ?, ?)`,
      userId,
      cat ? cat.id : null,
      userShare.shareCents,
      txDescription,
      expenseDate,
      txNotes,
      splitExpenseId
    );
  }
}

async function saveSplitSharesAndFriendships(db, splitExpenseId, shares, paidBy, actorId) {
  if (shares.length > 0) {
    const sharePlaceholders = shares.map(() => '(?, ?, ?, ?)').join(', ');
    const shareParams = shares.flatMap((share) => [
      splitExpenseId,
      share.userId,
      share.shareCents,
      share.rawValue ?? null,
    ]);
    await db.run(
      `INSERT INTO split_expense_shares (split_expense_id, user_id, share_cents, raw_value)
       VALUES ${sharePlaceholders}`,
      ...shareParams
    );
  }

  const otherIds = new Set(shares.map((s) => s.userId));
  otherIds.add(paidBy);
  otherIds.delete(actorId);
  if (otherIds.size > 0) {
    const pairs = [];
    for (const otherId of otherIds) {
      pairs.push([actorId, otherId], [otherId, actorId]);
    }
    const fPlaceholders = pairs.map(() => '(?, ?)').join(', ');
    await db.run(
      `INSERT INTO friendships (user_id, friend_id)
       VALUES ${fPlaceholders}
       ON CONFLICT DO NOTHING`,
      ...pairs.flat()
    );
  }
}

/**
 * Inserts a split expense, its validated shares, and optionally links the creator's
 * personal share into personal_transactions.
 */
export async function createSplitExpenseRecord(
  db,
  {
    groupId = null,
    description,
    categoryName = 'Food & Dining',
    amount,
    paidBy,
    splitType = 'equal',
    participants,
    expenseDate,
    notes = '',
    createdBy,
    trackPersonalShare = false,
  }
) {
  const amountCents = toCents(amount);
  const shares = calculateShares(amountCents, splitType, participants);

  return db.transaction(async (tx) => {
    const expRes = await tx.run(
      `INSERT INTO split_expenses
       (group_id, description, category_name, amount_cents, paid_by, split_type, expense_date, notes, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      groupId,
      description.trim(),
      categoryName,
      amountCents,
      paidBy,
      splitType,
      expenseDate,
      notes || null,
      createdBy
    );

    const splitExpenseId = Number(expRes.lastInsertRowid);
    await saveSplitSharesAndFriendships(tx, splitExpenseId, shares, paidBy, createdBy);
    await syncLinkedPersonalTransaction(tx, {
      userId: createdBy,
      splitExpenseId,
      categoryName,
      shares,
      description,
      expenseDate,
      notes,
      trackPersonalShare,
    });

    return splitExpenseId;
  });
}

/**
 * Updates an existing split expense, replaces its shares, and keeps any linked
 * personal transaction for `updatedBy` in sync.
 */
export async function updateSplitExpenseRecord(
  db,
  expenseId,
  {
    description,
    categoryName = 'Food & Dining',
    amount,
    paidBy,
    splitType = 'equal',
    participants,
    expenseDate,
    notes = '',
    updatedBy,
    trackPersonalShare = false,
  }
) {
  const amountCents = toCents(amount);
  const shares = calculateShares(amountCents, splitType, participants);

  await db.transaction(async (tx) => {
    await tx.run(
      `UPDATE split_expenses
       SET description = ?, category_name = ?, amount_cents = ?, paid_by = ?, split_type = ?, expense_date = ?, notes = ?
       WHERE id = ?`,
      description.trim(),
      categoryName,
      amountCents,
      paidBy,
      splitType,
      expenseDate,
      notes || null,
      expenseId
    );

    await tx.run('DELETE FROM split_expense_shares WHERE split_expense_id = ?', expenseId);
    await saveSplitSharesAndFriendships(tx, expenseId, shares, paidBy, updatedBy);
    await syncLinkedPersonalTransaction(tx, {
      userId: updatedBy,
      splitExpenseId: expenseId,
      categoryName,
      shares,
      description,
      expenseDate,
      notes,
      trackPersonalShare,
    });
  });
}

/**
 * Computes overall pairwise net balance between `userId` and every friend across ALL groups
 * and direct 1-on-1 splits, using each expense's direct payer<->participant relationship
 * plus settlements, and also computes group-level simplified debts.
 */
export async function computeUserOverallFriendBalances(db, userId) {
  const [friends, paidByMeShares, owedByMeShares, sentSettlements, receivedSettlements] =
    await Promise.all([
      db.all(
        `SELECT u.id, u.name, u.email, u.phone, u.is_claimed
         FROM friendships f
         JOIN users u ON u.id = f.friend_id
         WHERE f.user_id = ?
         ORDER BY u.name ASC`,
        userId
      ),
      db.all(
        `SELECT ses.user_id AS other_id, ses.share_cents
         FROM split_expenses se
         JOIN split_expense_shares ses ON ses.split_expense_id = se.id
         WHERE se.paid_by = ? AND ses.user_id != ?`,
        userId,
        userId
      ),
      db.all(
        `SELECT se.paid_by AS other_id, ses.share_cents
         FROM split_expense_shares ses
         JOIN split_expenses se ON se.id = ses.split_expense_id
         WHERE ses.user_id = ? AND se.paid_by != ?`,
        userId,
        userId
      ),
      db.all('SELECT to_user_id AS other_id, amount_cents FROM settlements WHERE from_user_id = ?', userId),
      db.all('SELECT from_user_id AS other_id, amount_cents FROM settlements WHERE to_user_id = ?', userId),
    ]);

  const pairNet = new Map();
  const addPair = (otherId, delta) => {
    if (otherId === userId) return;
    pairNet.set(otherId, (pairNet.get(otherId) || 0) + Number(delta));
  };

  for (const row of paidByMeShares) addPair(row.other_id, row.share_cents);
  for (const row of owedByMeShares) addPair(row.other_id, -Number(row.share_cents));
  for (const row of sentSettlements) addPair(row.other_id, row.amount_cents);
  for (const row of receivedSettlements) addPair(row.other_id, -Number(row.amount_cents));

  const nonZeroPairIds = Array.from(pairNet.entries())
    .filter(([, net]) => net !== 0)
    .map(([id]) => id);
  const allOtherIds = new Set([...friends.map((f) => f.id), ...nonZeroPairIds]);

  const results = [];
  for (const otherId of allOtherIds) {
    const info =
      friends.find((f) => f.id === otherId) ||
      (await db.get('SELECT id, name, email, phone, is_claimed FROM users WHERE id = ?', otherId));
    if (!info) continue;
    const netCents = pairNet.get(otherId) || 0;
    results.push({
      id: info.id,
      name: info.name,
      email: info.email,
      phone: info.phone || null,
      isClaimed: Boolean(info.is_claimed),
      netCents,
      netAmount: fromCents(netCents),
    });
  }

  results.sort((a, b) => Math.abs(b.netCents) - Math.abs(a.netCents) || a.name.localeCompare(b.name));
  return results;
}

export function summarizeGroupBalances(groupMembers, expenses, settlements) {
  const balancesMap = computeNetBalances(expenses, settlements);
  for (const m of groupMembers) {
    if (!balancesMap.has(m.id)) {
      balancesMap.set(m.id, 0);
    }
  }

  const simplified = simplifyDebts(balancesMap).map((t) => {
    const fromUser = groupMembers.find((m) => m.id === t.fromUserId);
    const toUser = groupMembers.find((m) => m.id === t.toUserId);
    return {
      fromUserId: t.fromUserId,
      fromName: fromUser?.name || `User ${t.fromUserId}`,
      toUserId: t.toUserId,
      toName: toUser?.name || `User ${t.toUserId}`,
      amountCents: t.amountCents,
      amount: fromCents(t.amountCents),
    };
  });

  const memberBalances = groupMembers.map((m) => {
    const netCents = balancesMap.get(m.id) || 0;
    return {
      userId: m.id,
      name: m.name,
      email: m.email,
      phone: m.phone || null,
      netCents,
      netAmount: fromCents(netCents),
    };
  });

  return { memberBalances, simplifiedDebts: simplified };
}
