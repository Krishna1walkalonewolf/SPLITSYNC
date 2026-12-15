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

export async function findUserByEmail(db, email) {
  const cleanEmail = normalizeEmail(email);
  if (!cleanEmail) return null;
  return (await db.get('SELECT * FROM users WHERE LOWER(email) = LOWER(?)', cleanEmail)) || null;
}

export async function findUserByPhone(db, phone) {
  const cleanPhone = normalizePhone(phone);
  if (!cleanPhone) return null;

  const exact = await db.get('SELECT * FROM users WHERE phone = ?', cleanPhone);
  if (exact) return exact;

  // Match 10-digit local numbers against +countrycode variants (e.g. 9876543210 vs +919876543210)
  const digits = cleanPhone.replace(/\D/g, '');
  if (digits.length >= 10) {
    const tail10 = digits.slice(-10);
    const candidates = await db.all(
      'SELECT * FROM users WHERE phone IS NOT NULL AND phone LIKE ?',
      `%${tail10}`
    );
    const matching = candidates.filter((u) => {
      const uDigits = String(u.phone).replace(/\D/g, '');
      return uDigits.length >= 10 && uDigits.slice(-10) === tail10;
    });
    if (matching.length === 1) return matching[0];
  }
  return null;
}

export async function findUserByContact(db, { email, phone }) {
  const [byEmail, byPhone] = await Promise.all([
    findUserByEmail(db, email),
    findUserByPhone(db, phone),
  ]);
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
export async function mergeUnclaimedUserInto(db, sourceId, targetId) {
  if (!sourceId || !targetId || sourceId === targetId) return;
  const source = await db.get('SELECT id, is_claimed FROM users WHERE id = ?', sourceId);
  if (!source || source.is_claimed) return;

  const targetMemberships = await db.all(
    'SELECT group_id FROM group_members WHERE user_id = ?',
    sourceId
  );
  for (const row of targetMemberships) {
    await db.run(
      'INSERT INTO group_members (group_id, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING',
      row.group_id,
      targetId
    );
  }
  await db.run('DELETE FROM group_members WHERE user_id = ?', sourceId);

  await db.run('UPDATE split_expenses SET paid_by = ? WHERE paid_by = ?', targetId, sourceId);
  await db.run('UPDATE split_expenses SET created_by = ? WHERE created_by = ?', targetId, sourceId);

  const sourceShares = await db.all(
    'SELECT id, split_expense_id, share_cents, raw_value FROM split_expense_shares WHERE user_id = ?',
    sourceId
  );
  for (const sh of sourceShares) {
    const targetExisting = await db.get(
      'SELECT id, share_cents FROM split_expense_shares WHERE split_expense_id = ? AND user_id = ?',
      sh.split_expense_id,
      targetId
    );
    if (targetExisting) {
      await db.run(
        'UPDATE split_expense_shares SET share_cents = ? WHERE id = ?',
        Number(targetExisting.share_cents) + Number(sh.share_cents),
        targetExisting.id
      );
      await db.run('DELETE FROM split_expense_shares WHERE id = ?', sh.id);
    } else {
      await db.run(
        'UPDATE split_expense_shares SET user_id = ? WHERE id = ?',
        targetId,
        sh.id
      );
    }
  }

  await db.run(
    'UPDATE settlements SET from_user_id = ? WHERE from_user_id = ?',
    targetId,
    sourceId
  );
  await db.run('UPDATE settlements SET to_user_id = ? WHERE to_user_id = ?', targetId, sourceId);
  await db.run('UPDATE settlements SET created_by = ? WHERE created_by = ?', targetId, sourceId);

  const fRows = await db.all(
    'SELECT user_id, friend_id FROM friendships WHERE user_id = ? OR friend_id = ?',
    sourceId,
    sourceId
  );
  for (const row of fRows) {
    const u = row.user_id === sourceId ? targetId : row.user_id;
    const f = row.friend_id === sourceId ? targetId : row.friend_id;
    if (u !== f) {
      await db.run(
        'INSERT INTO friendships (user_id, friend_id) VALUES (?, ?) ON CONFLICT DO NOTHING',
        u,
        f
      );
    }
  }
  await db.run(
    'DELETE FROM friendships WHERE user_id = ? OR friend_id = ?',
    sourceId,
    sourceId
  );

  await db.run('DELETE FROM users WHERE id = ?', sourceId);
}
