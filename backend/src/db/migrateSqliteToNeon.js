import 'dotenv/config';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';
import { createDatabase } from './database.js';
import { findUserByContact } from '../utils/userIdentity.js';

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const localSqlitePath = path.resolve(__dirname, '../../data/expense_split.db');

export async function migrateSqliteToNeon(sqlitePath = localSqlitePath) {
  if (!config.databaseUrl) {
    throw new Error(
      'DATABASE_URL is not set. Add DATABASE_URL to backend/.env (from Vercel -> Neon Quickstart -> .env.local).'
    );
  }

  const sqlite = new DatabaseSync(sqlitePath);
  const pg = createDatabase();
  await pg.ready;

  try {
    const users = sqlite.prepare('SELECT * FROM users ORDER BY id ASC').all();
    const categories = sqlite.prepare('SELECT * FROM categories ORDER BY id ASC').all();
    const friendships = sqlite.prepare('SELECT * FROM friendships ORDER BY id ASC').all();
    const budgets = sqlite.prepare('SELECT * FROM budgets ORDER BY id ASC').all();
    const groups = sqlite.prepare('SELECT * FROM groups ORDER BY id ASC').all();
    const groupMembers = sqlite.prepare('SELECT * FROM group_members').all();
    const splitExpenses = sqlite.prepare('SELECT * FROM split_expenses ORDER BY id ASC').all();
    const splitShares = sqlite.prepare('SELECT * FROM split_expense_shares ORDER BY id ASC').all();
    const settlements = sqlite.prepare('SELECT * FROM settlements ORDER BY id ASC').all();
    const personalTxs = sqlite.prepare('SELECT * FROM personal_transactions ORDER BY id ASC').all();
    const netWorthItems = sqlite.prepare('SELECT * FROM net_worth_items ORDER BY id ASC').all();

    const userMap = new Map();
    const catMap = new Map();
    const groupMap = new Map();
    const splitExpMap = new Map();

    await pg.transaction(async (tx) => {
      for (const u of users) {
        const found = await findUserByContact(tx, { email: u.email, phone: u.phone });
        if (found.primary) {
          userMap.set(u.id, found.primary.id);
        } else {
          const info = await tx.run(
            `INSERT INTO users (name, email, phone, password_hash, is_claimed, currency, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            u.name,
            u.email,
            u.phone,
            u.password_hash,
            u.is_claimed,
            u.currency,
            u.created_at
          );
          userMap.set(u.id, Number(info.lastInsertRowid));
        }
      }

      for (const c of categories) {
        const uid = userMap.get(c.user_id);
        if (!uid) continue;
        await tx.run(
          `INSERT INTO categories (user_id, name, type, color, icon)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (user_id, name, type) DO NOTHING`,
          uid,
          c.name,
          c.type,
          c.color,
          c.icon
        );
        const pgCat = await tx.get(
          'SELECT id FROM categories WHERE user_id = ? AND name = ? AND type = ?',
          uid,
          c.name,
          c.type
        );
        if (pgCat) catMap.set(c.id, pgCat.id);
      }

      for (const f of friendships) {
        const u1 = userMap.get(f.user_id);
        const u2 = userMap.get(f.friend_id);
        if (!u1 || !u2 || u1 === u2) continue;
        await tx.run(
          'INSERT INTO friendships (user_id, friend_id, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING',
          u1,
          u2,
          f.created_at
        );
      }

      for (const b of budgets) {
        const uid = userMap.get(b.user_id);
        const cid = catMap.get(b.category_id);
        if (!uid || !cid) continue;
        await tx.run(
          `INSERT INTO budgets (user_id, category_id, month, limit_cents)
           VALUES (?, ?, ?, ?)
           ON CONFLICT (user_id, category_id, month) DO UPDATE SET limit_cents = excluded.limit_cents`,
          uid,
          cid,
          b.month,
          b.limit_cents
        );
      }

      for (const g of groups) {
        const creator = userMap.get(g.created_by);
        if (!creator) continue;
        const info = await tx.run(
          'INSERT INTO groups (name, type, created_by, created_at) VALUES (?, ?, ?, ?)',
          g.name,
          g.type,
          creator,
          g.created_at
        );
        groupMap.set(g.id, Number(info.lastInsertRowid));
      }

      for (const gm of groupMembers) {
        const gid = groupMap.get(gm.group_id);
        const uid = userMap.get(gm.user_id);
        if (!gid || !uid) continue;
        await tx.run(
          'INSERT INTO group_members (group_id, user_id, joined_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING',
          gid,
          uid,
          gm.joined_at
        );
      }

      for (const se of splitExpenses) {
        const gid = se.group_id ? groupMap.get(se.group_id) : null;
        const paidBy = userMap.get(se.paid_by);
        const createdBy = userMap.get(se.created_by);
        if (!paidBy || !createdBy) continue;
        const info = await tx.run(
          `INSERT INTO split_expenses
           (group_id, description, category_name, amount_cents, paid_by, split_type, expense_date, notes, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          gid,
          se.description,
          se.category_name,
          se.amount_cents,
          paidBy,
          se.split_type,
          se.expense_date,
          se.notes,
          createdBy,
          se.created_at
        );
        splitExpMap.set(se.id, Number(info.lastInsertRowid));
      }

      for (const sh of splitShares) {
        const expId = splitExpMap.get(sh.split_expense_id);
        const uid = userMap.get(sh.user_id);
        if (!expId || !uid) continue;
        await tx.run(
          `INSERT INTO split_expense_shares (split_expense_id, user_id, share_cents, raw_value)
           VALUES (?, ?, ?, ?)
           ON CONFLICT (split_expense_id, user_id) DO NOTHING`,
          expId,
          uid,
          sh.share_cents,
          sh.raw_value
        );
      }

      for (const st of settlements) {
        const gid = st.group_id ? groupMap.get(st.group_id) : null;
        const fromId = userMap.get(st.from_user_id);
        const toId = userMap.get(st.to_user_id);
        const createdBy = userMap.get(st.created_by);
        if (!fromId || !toId || !createdBy) continue;
        await tx.run(
          `INSERT INTO settlements (group_id, from_user_id, to_user_id, amount_cents, settled_date, notes, created_by, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          gid,
          fromId,
          toId,
          st.amount_cents,
          st.settled_date,
          st.notes,
          createdBy,
          st.created_at
        );
      }

      for (const pt of personalTxs) {
        const uid = userMap.get(pt.user_id);
        const cid = pt.category_id ? catMap.get(pt.category_id) : null;
        const linkedId = pt.linked_split_expense_id
          ? splitExpMap.get(pt.linked_split_expense_id)
          : null;
        if (!uid) continue;
        await tx.run(
          `INSERT INTO personal_transactions
           (user_id, category_id, type, amount_cents, description, transaction_date, notes, linked_split_expense_id, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          uid,
          cid,
          pt.type,
          pt.amount_cents,
          pt.description,
          pt.transaction_date,
          pt.notes,
          linkedId,
          pt.created_at
        );
      }

      for (const nw of netWorthItems) {
        const uid = userMap.get(nw.user_id);
        if (!uid) continue;
        await tx.run(
          `INSERT INTO net_worth_items
           (user_id, name, asset_class, amount_cents, quantity, unit, notes, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          uid,
          nw.name,
          nw.asset_class,
          nw.amount_cents,
          nw.quantity,
          nw.unit,
          nw.notes,
          nw.updated_at
        );
      }
    });

    return {
      users: users.length,
      groups: groups.length,
      splitExpenses: splitExpenses.length,
      personalTransactions: personalTxs.length,
      netWorthItems: netWorthItems.length,
    };
  } finally {
    sqlite.close();
    await pg.close();
  }
}

if (process.argv[1] && process.argv[1].endsWith('migrateSqliteToNeon.js')) {
  const counts = await migrateSqliteToNeon();
  console.log('Migrated local SQLite data to Neon Postgres:', counts);
}
