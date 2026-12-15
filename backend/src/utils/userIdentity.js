export const PUBLIC_USER_COLUMNS =
  'id, name, email, phone, currency, is_claimed, created_at';

export function normalizeEmail(raw) {
  if (!raw || !String(raw).trim()) return null;
  return String(raw).trim().toLowerCase();
}

export function normalizePhone(raw) {
  if (!raw || !String(raw).trim()) return null;
  const trimmed = String(raw).trim();
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 7) return null;
  return hasPlus ? `+${digits}` : digits;
}

export function findUserByEmail(db, email) {
  const cleanEmail = normalizeEmail(email);
  if (!cleanEmail) return null;
  return db.prepare('SELECT * FROM users WHERE email = ?').get(cleanEmail) || null;
}

export function findUserByPhone(db, phone) {
  const cleanPhone = normalizePhone(phone);
  if (!cleanPhone) return null;

  const exact = db.prepare('SELECT * FROM users WHERE phone = ?').get(cleanPhone);
  if (exact) return exact;

  // Match 10-digit local numbers against +countrycode variants (e.g. 9876543210 vs +919876543210)
  const digits = cleanPhone.replace(/\D/g, '');
  if (digits.length >= 10) {
    const tail10 = digits.slice(-10);
    const candidates = db
      .prepare('SELECT * FROM users WHERE phone IS NOT NULL AND phone LIKE ?')
      .all(`%${tail10}`);
    const matching = candidates.filter((u) => {
      const uDigits = String(u.phone).replace(/\D/g, '');
      return uDigits.length >= 10 && uDigits.slice(-10) === tail10;
    });
    if (matching.length === 1) return matching[0];
  }
  return null;
}

export function findUserByContact(db, { email, phone }) {
  const byEmail = findUserByEmail(db, email);
  const byPhone = findUserByPhone(db, phone);
  return {
    byEmail,
    byPhone,
    primary: byEmail || byPhone || null,
  };
}

/**
 * Merges an unclaimed placeholder user (`sourceId`) into `targetId`, transferring all
 * group memberships, splits, settlements, and friendships without duplicating rows.
 */
export function mergeUnclaimedUserInto(db, sourceId, targetId) {
  if (!sourceId || !targetId || sourceId === targetId) return;
  const source = db.prepare('SELECT id, is_claimed FROM users WHERE id = ?').get(sourceId);
  if (!source || source.is_claimed) return;

  const targetMemberships = db
    .prepare('SELECT group_id FROM group_members WHERE user_id = ?')
    .all(sourceId);
  const insertMember = db.prepare(
    'INSERT OR IGNORE INTO group_members (group_id, user_id) VALUES (?, ?)'
  );
  for (const row of targetMemberships) {
    insertMember.run(row.group_id, targetId);
  }
  db.prepare('DELETE FROM group_members WHERE user_id = ?').run(sourceId);

  db.prepare('UPDATE split_expenses SET paid_by = ? WHERE paid_by = ?').run(targetId, sourceId);
  db.prepare('UPDATE split_expenses SET created_by = ? WHERE created_by = ?').run(targetId, sourceId);

  // Merge split_expense_shares carefully where targetId might already have a share on the same expense
  const sourceShares = db
    .prepare('SELECT id, split_expense_id, share_cents, raw_value FROM split_expense_shares WHERE user_id = ?')
    .all(sourceId);
  for (const sh of sourceShares) {
    const targetExisting = db
      .prepare(
        'SELECT id, share_cents FROM split_expense_shares WHERE split_expense_id = ? AND user_id = ?'
      )
      .get(sh.split_expense_id, targetId);
    if (targetExisting) {
      db.prepare('UPDATE split_expense_shares SET share_cents = ? WHERE id = ?').run(
        targetExisting.share_cents + sh.share_cents,
        targetExisting.id
      );
      db.prepare('DELETE FROM split_expense_shares WHERE id = ?').run(sh.id);
    } else {
      db.prepare('UPDATE split_expense_shares SET user_id = ? WHERE id = ?').run(targetId, sh.id);
    }
  }

  db.prepare('UPDATE settlements SET from_user_id = ? WHERE from_user_id = ?').run(
    targetId,
    sourceId
  );
  db.prepare('UPDATE settlements SET to_user_id = ? WHERE to_user_id = ?').run(targetId, sourceId);
  db.prepare('UPDATE settlements SET created_by = ? WHERE created_by = ?').run(targetId, sourceId);

  const fRows = db
    .prepare('SELECT user_id, friend_id FROM friendships WHERE user_id = ? OR friend_id = ?')
    .all(sourceId, sourceId);
  const insertFriend = db.prepare(
    'INSERT OR IGNORE INTO friendships (user_id, friend_id) VALUES (?, ?)'
  );
  for (const row of fRows) {
    const u = row.user_id === sourceId ? targetId : row.user_id;
    const f = row.friend_id === sourceId ? targetId : row.friend_id;
    if (u !== f) insertFriend.run(u, f);
  }
  db.prepare('DELETE FROM friendships WHERE user_id = ? OR friend_id = ?').run(sourceId, sourceId);

  db.prepare('DELETE FROM users WHERE id = ?').run(sourceId);
}
