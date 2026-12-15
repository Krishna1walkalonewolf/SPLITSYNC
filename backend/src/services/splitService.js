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
export function findOrCreateFriendUser(db, { name, email, phone }) {
  const cleanEmail = normalizeEmail(email);
  const cleanPhone = normalizePhone(phone);
  if (!cleanEmail && !cleanPhone) {
    throw new Error('Provide an email address or mobile number');
  }

  const cleanName = (name || cleanEmail?.split('@')[0] || cleanPhone).trim();
  const { byEmail, byPhone } = findUserByContact(db, { email: cleanEmail, phone: cleanPhone });

  let user = byEmail || byPhone;
  if (user) {
    if (byEmail && byPhone && byEmail.id !== byPhone.id) {
      if (byEmail.is_claimed && !byPhone.is_claimed) {
        mergeUnclaimedUserInto(db, byPhone.id, byEmail.id);
        user = byEmail;
      } else if (!byEmail.is_claimed && byPhone.is_claimed) {
        mergeUnclaimedUserInto(db, byEmail.id, byPhone.id);
        user = byPhone;
      }
    }

    const nextEmail = user.email || (!byEmail ? cleanEmail : null);
    const nextPhone = user.phone || (!byPhone ? cleanPhone : null);
    if (nextEmail !== user.email || nextPhone !== user.phone) {
      db.prepare('UPDATE users SET email = ?, phone = ? WHERE id = ?').run(
        nextEmail,
        nextPhone,
        user.id
      );
      user = db
        .prepare('SELECT id, name, email, phone, is_claimed FROM users WHERE id = ?')
        .get(user.id);
    }
    return user;
  }

  const info = db
    .prepare(
      'INSERT INTO users (name, email, phone, password_hash, is_claimed) VALUES (?, ?, ?, NULL, 0)'
    )
    .run(cleanName, cleanEmail, cleanPhone);
  return {
    id: Number(info.lastInsertRowid),
    name: cleanName,
    email: cleanEmail,
    phone: cleanPhone,
    is_claimed: 0,
  };
}

export function ensureSymmetricFriendship(db, userA, userB) {
  if (userA === userB) return;
  const stmt = db.prepare('INSERT OR IGNORE INTO friendships (user_id, friend_id) VALUES (?, ?)');
  stmt.run(userA, userB);
  stmt.run(userB, userA);
}

/**
 * Loads split expenses (with shares) and settlements for a given SQL WHERE clause.
 */
export function loadSplitLedger(db, whereClause, params) {
  const expenses = db
    .prepare(
      `SELECT se.*, u.name AS paid_by_name, u.email AS paid_by_email
       FROM split_expenses se
       JOIN users u ON u.id = se.paid_by
       WHERE ${whereClause}
       ORDER BY se.expense_date DESC, se.id DESC`
    )
    .all(...params);

  const sharesStmt = db.prepare(
    `SELECT ses.*, u.name AS user_name, u.email AS user_email
     FROM split_expense_shares ses
     JOIN users u ON u.id = ses.user_id
     WHERE ses.split_expense_id = ?`
  );
  const trackedStmt = db.prepare(
    `SELECT user_id FROM personal_transactions WHERE linked_split_expense_id = ?`
  );

  const formattedExpenses = expenses.map((exp) => {
    const shares = sharesStmt.all(exp.id).map((s) => ({
      userId: s.user_id,
      userName: s.user_name,
      userEmail: s.user_email,
      shareCents: s.share_cents,
      shareAmount: fromCents(s.share_cents),
      rawValue: s.raw_value,
    }));
    const trackedUserIds = trackedStmt.all(exp.id).map((row) => row.user_id);

    return {
      id: exp.id,
      groupId: exp.group_id,
      description: exp.description,
      categoryName: exp.category_name,
      amountCents: exp.amount_cents,
      amount: fromCents(exp.amount_cents),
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
  });

  const settlements = db
    .prepare(
      `SELECT st.*, fu.name AS from_name, tu.name AS to_name
       FROM settlements st
       JOIN users fu ON fu.id = st.from_user_id
       JOIN users tu ON tu.id = st.to_user_id
       WHERE ${whereClause.replaceAll('se.', 'st.')}
       ORDER BY st.settled_date DESC, st.id DESC`
    )
    .all(...params)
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
      createdAt: s.created_at,
    }));

  return { expenses: formattedExpenses, settlements };
}

function syncLinkedPersonalTransaction(
  db,
  { userId, splitExpenseId, categoryName, shares, description, expenseDate, notes, trackPersonalShare }
) {
  const userShare = shares.find((s) => s.userId === userId);
  const existing = db
    .prepare(
      `SELECT id FROM personal_transactions
       WHERE linked_split_expense_id = ? AND user_id = ?`
    )
    .get(splitExpenseId, userId);

  if (!trackPersonalShare || !userShare || userShare.shareCents <= 0) {
    if (existing) {
      db.prepare('DELETE FROM personal_transactions WHERE id = ?').run(existing.id);
    }
    return;
  }

  const cat = db
    .prepare(
      `SELECT id FROM categories
       WHERE user_id = ? AND type = 'expense' AND lower(name) = lower(?)`
    )
    .get(userId, categoryName);

  const txDescription = `${description.trim()} (Split share)`;
  const txNotes = notes || 'Synced from Splitwise expense';

  if (existing) {
    db.prepare(
      `UPDATE personal_transactions
       SET category_id = ?, amount_cents = ?, description = ?, transaction_date = ?, notes = ?
       WHERE id = ?`
    ).run(cat ? cat.id : null, userShare.shareCents, txDescription, expenseDate, txNotes, existing.id);
  } else {
    db.prepare(
      `INSERT INTO personal_transactions
       (user_id, category_id, type, amount_cents, description, transaction_date, notes, linked_split_expense_id)
       VALUES (?, ?, 'expense', ?, ?, ?, ?, ?)`
    ).run(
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

/**
 * Inserts a split expense, its validated shares, and optionally links the creator's
 * personal share into personal_transactions.
 */
export function createSplitExpenseRecord(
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

  db.exec('BEGIN');
  try {
    const expRes = db
      .prepare(
        `INSERT INTO split_expenses
         (group_id, description, category_name, amount_cents, paid_by, split_type, expense_date, notes, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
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
    const shareInsert = db.prepare(
      `INSERT INTO split_expense_shares (split_expense_id, user_id, share_cents, raw_value)
       VALUES (?, ?, ?, ?)`
    );

    for (const share of shares) {
      shareInsert.run(splitExpenseId, share.userId, share.shareCents, share.rawValue);
      if (share.userId !== createdBy) {
        ensureSymmetricFriendship(db, createdBy, share.userId);
      }
    }
    if (paidBy !== createdBy) {
      ensureSymmetricFriendship(db, createdBy, paidBy);
    }

    syncLinkedPersonalTransaction(db, {
      userId: createdBy,
      splitExpenseId,
      categoryName,
      shares,
      description,
      expenseDate,
      notes,
      trackPersonalShare,
    });

    db.exec('COMMIT');
    return splitExpenseId;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * Updates an existing split expense, replaces its shares, and keeps any linked
 * personal transaction for `updatedBy` in sync.
 */
export function updateSplitExpenseRecord(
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

  db.exec('BEGIN');
  try {
    db.prepare(
      `UPDATE split_expenses
       SET description = ?, category_name = ?, amount_cents = ?, paid_by = ?, split_type = ?, expense_date = ?, notes = ?
       WHERE id = ?`
    ).run(
      description.trim(),
      categoryName,
      amountCents,
      paidBy,
      splitType,
      expenseDate,
      notes || null,
      expenseId
    );

    db.prepare('DELETE FROM split_expense_shares WHERE split_expense_id = ?').run(expenseId);
    const shareInsert = db.prepare(
      `INSERT INTO split_expense_shares (split_expense_id, user_id, share_cents, raw_value)
       VALUES (?, ?, ?, ?)`
    );

    for (const share of shares) {
      shareInsert.run(expenseId, share.userId, share.shareCents, share.rawValue);
      if (share.userId !== updatedBy) {
        ensureSymmetricFriendship(db, updatedBy, share.userId);
      }
    }
    if (paidBy !== updatedBy) {
      ensureSymmetricFriendship(db, updatedBy, paidBy);
    }

    syncLinkedPersonalTransaction(db, {
      userId: updatedBy,
      splitExpenseId: expenseId,
      categoryName,
      shares,
      description,
      expenseDate,
      notes,
      trackPersonalShare,
    });

    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * Computes overall pairwise net balance between `userId` and every friend across ALL groups
 * and direct 1-on-1 splits, using each expense's direct payer<->participant relationship
 * plus settlements, and also computes group-level simplified debts.
 */
export function computeUserOverallFriendBalances(db, userId) {
  const friends = db
    .prepare(
      `SELECT u.id, u.name, u.email, u.phone, u.is_claimed
       FROM friendships f
       JOIN users u ON u.id = f.friend_id
       WHERE f.user_id = ?
       ORDER BY u.name ASC`
    )
    .all(userId);

  const pairNet = new Map();
  const addPair = (otherId, delta) => {
    if (otherId === userId) return;
    pairNet.set(otherId, (pairNet.get(otherId) || 0) + delta);
  };

  // 1. Direct expenses and group expenses where userId paid or owes a share
  const paidByMeShares = db
    .prepare(
      `SELECT ses.user_id AS other_id, ses.share_cents
       FROM split_expenses se
       JOIN split_expense_shares ses ON ses.split_expense_id = se.id
       WHERE se.paid_by = ? AND ses.user_id != ?`
    )
    .all(userId, userId);

  for (const row of paidByMeShares) {
    addPair(row.other_id, row.share_cents);
  }

  const owedByMeShares = db
    .prepare(
      `SELECT se.paid_by AS other_id, ses.share_cents
       FROM split_expense_shares ses
       JOIN split_expenses se ON se.id = ses.split_expense_id
       WHERE ses.user_id = ? AND se.paid_by != ?`
    )
    .all(userId, userId);

  for (const row of owedByMeShares) {
    addPair(row.other_id, -row.share_cents);
  }

  // 2. Settlements involving userId
  const sentSettlements = db
    .prepare('SELECT to_user_id AS other_id, amount_cents FROM settlements WHERE from_user_id = ?')
    .all(userId);
  for (const row of sentSettlements) {
    addPair(row.other_id, row.amount_cents);
  }

  const receivedSettlements = db
    .prepare('SELECT from_user_id AS other_id, amount_cents FROM settlements WHERE to_user_id = ?')
    .all(userId);
  for (const row of receivedSettlements) {
    addPair(row.other_id, -row.amount_cents);
  }

  // Ensure anyone userId has a non-zero balance with is included even if friendship row was removed
  const nonZeroPairIds = Array.from(pairNet.entries())
    .filter(([, net]) => net !== 0)
    .map(([id]) => id);
  const allOtherIds = new Set([...friends.map((f) => f.id), ...nonZeroPairIds]);
  const userLookup = db.prepare('SELECT id, name, email, phone, is_claimed FROM users WHERE id = ?');

  const results = [];
  for (const otherId of allOtherIds) {
    const info = friends.find((f) => f.id === otherId) || userLookup.get(otherId);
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
