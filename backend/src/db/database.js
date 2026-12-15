import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import pg from 'pg';
import { config } from '../config.js';

const { Pool, types } = pg;
const require = createRequire(import.meta.url);

// Ensure Postgres BIGINT / INT8 (SUM, COUNT, amount_cents) parses cleanly as JS Number
types.setTypeParser(20, (val) => (val === null ? null : Number(val)));

export const DEFAULT_CATEGORIES = [
  { name: 'Food & Dining', type: 'expense', color: '#f97316', icon: 'utensils' },
  { name: 'Groceries', type: 'expense', color: '#84cc16', icon: 'shopping-cart' },
  { name: 'Transport', type: 'expense', color: '#06b6d4', icon: 'car' },
  { name: 'Housing & Rent', type: 'expense', color: '#6366f1', icon: 'home' },
  { name: 'Utilities', type: 'expense', color: '#eab308', icon: 'zap' },
  { name: 'Entertainment', type: 'expense', color: '#ec4899', icon: 'film' },
  { name: 'Shopping', type: 'expense', color: '#8b5cf6', icon: 'shopping-bag' },
  { name: 'Health', type: 'expense', color: '#ef4444', icon: 'heart-pulse' },
  { name: 'Travel', type: 'expense', color: '#14b8a6', icon: 'plane' },
  { name: 'Other Expense', type: 'expense', color: '#64748b', icon: 'tag' },
  { name: 'Salary', type: 'income', color: '#10b981', icon: 'briefcase' },
  { name: 'Freelance', type: 'income', color: '#3b82f6', icon: 'laptop' },
  { name: 'Investments', type: 'income', color: '#a855f7', icon: 'trending-up' },
  { name: 'Other Income', type: 'income', color: '#22c55e', icon: 'wallet' },
];

const PG_SCHEMA_SQL = `
  CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT,
    phone TEXT UNIQUE,
    password_hash TEXT,
    is_claimed INTEGER NOT NULL DEFAULT 1,
    currency TEXT NOT NULL DEFAULT 'INR',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_lower ON users (LOWER(email)) WHERE email IS NOT NULL;
  CREATE UNIQUE INDEX IF NOT EXISTS idx_users_phone ON users (phone) WHERE phone IS NOT NULL;

  CREATE TABLE IF NOT EXISTS friendships (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    friend_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, friend_id),
    CHECK(user_id != friend_id)
  );

  CREATE TABLE IF NOT EXISTS categories (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    type TEXT NOT NULL CHECK(type IN ('expense', 'income')),
    color TEXT NOT NULL DEFAULT '#6366f1',
    icon TEXT NOT NULL DEFAULT 'tag',
    UNIQUE(user_id, name, type)
  );

  CREATE TABLE IF NOT EXISTS budgets (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
    month TEXT NOT NULL,
    limit_cents BIGINT NOT NULL CHECK(limit_cents >= 0),
    UNIQUE(user_id, category_id, month)
  );

  CREATE TABLE IF NOT EXISTS groups (
    id SERIAL PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT 'other',
    created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS group_members (
    group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    joined_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (group_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS split_expenses (
    id SERIAL PRIMARY KEY,
    group_id INTEGER REFERENCES groups(id) ON DELETE CASCADE,
    description TEXT NOT NULL,
    category_name TEXT NOT NULL DEFAULT 'Food & Dining',
    amount_cents BIGINT NOT NULL CHECK(amount_cents > 0),
    paid_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    split_type TEXT NOT NULL CHECK(split_type IN ('equal', 'exact', 'percentage', 'shares')),
    expense_date TEXT NOT NULL,
    notes TEXT,
    created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS split_expense_shares (
    id SERIAL PRIMARY KEY,
    split_expense_id INTEGER NOT NULL REFERENCES split_expenses(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    share_cents BIGINT NOT NULL CHECK(share_cents >= 0),
    raw_value DOUBLE PRECISION,
    UNIQUE(split_expense_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS settlements (
    id SERIAL PRIMARY KEY,
    group_id INTEGER REFERENCES groups(id) ON DELETE CASCADE,
    from_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    to_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    amount_cents BIGINT NOT NULL CHECK(amount_cents > 0),
    settled_date TEXT NOT NULL,
    notes TEXT,
    created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK(from_user_id != to_user_id)
  );

  CREATE TABLE IF NOT EXISTS personal_transactions (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
    type TEXT NOT NULL CHECK(type IN ('expense', 'income')),
    amount_cents BIGINT NOT NULL CHECK(amount_cents > 0),
    description TEXT NOT NULL,
    transaction_date TEXT NOT NULL,
    notes TEXT,
    linked_split_expense_id INTEGER REFERENCES split_expenses(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS net_worth_items (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    asset_class TEXT NOT NULL CHECK(asset_class IN ('cash', 'investment', 'precious_metal', 'liability')),
    amount_cents BIGINT NOT NULL CHECK(amount_cents >= 0),
    quantity DOUBLE PRECISION,
    unit TEXT,
    notes TEXT,
    updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE IF NOT EXISTS password_reset_tokens (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    used INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );

  CREATE INDEX IF NOT EXISTS idx_personal_tx_user_date ON personal_transactions(user_id, transaction_date);
  CREATE INDEX IF NOT EXISTS idx_split_exp_group ON split_expenses(group_id);
  CREATE INDEX IF NOT EXISTS idx_split_shares_user ON split_expense_shares(user_id);
  CREATE INDEX IF NOT EXISTS idx_settlements_group ON settlements(group_id);
  CREATE INDEX IF NOT EXISTS idx_net_worth_user ON net_worth_items(user_id, asset_class);
  CREATE INDEX IF NOT EXISTS idx_pwd_reset_user ON password_reset_tokens(user_id, used);
`;

function convertPlaceholdersToPg(sql) {
  let out = '';
  let idx = 1;
  let inSingleQuote = false;
  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    if (ch === "'") {
      if (inSingleQuote && sql[i + 1] === "'") {
        out += "''";
        i += 1;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      out += ch;
    } else if (ch === '?' && !inSingleQuote) {
      out += `$${idx}`;
      idx += 1;
    } else {
      out += ch;
    }
  }
  return out;
}

function makePgRunner(executor) {
  return {
    dialect: 'postgres',
    async get(sql, ...params) {
      const res = await executor.query(convertPlaceholdersToPg(sql), params);
      return res.rows[0];
    },
    async all(sql, ...params) {
      const res = await executor.query(convertPlaceholdersToPg(sql), params);
      return res.rows;
    },
    async run(sql, ...params) {
      let pgSql = convertPlaceholdersToPg(sql);
      const isPlainInsert =
        /^\s*INSERT\b/i.test(pgSql) &&
        !/\bRETURNING\b/i.test(pgSql) &&
        !/\bON\s+CONFLICT\b/i.test(pgSql);
      if (isPlainInsert) {
        pgSql = `${pgSql.replace(/;\s*$/, '')} RETURNING id`;
      }
      const res = await executor.query(pgSql, params);
      return {
        lastInsertRowid: res.rows?.[0]?.id != null ? Number(res.rows[0].id) : null,
        changes: res.rowCount ?? 0,
      };
    },
    async exec(sql) {
      await executor.query(sql);
    },
  };
}

function createPostgresDatabase(connectionString) {
  const isLocal =
    connectionString.includes('localhost') || connectionString.includes('127.0.0.1');
  const pool = new Pool({
    connectionString,
    max: 5,
    connectionTimeoutMillis: 15000,
    idleTimeoutMillis: 20000,
    ssl: isLocal ? false : { rejectUnauthorized: false },
  });
  pool.on('error', (err) => {
    console.error('Postgres pool idle error:', err.message);
  });
  const base = makePgRunner(pool);

  let readyPromise = null;
  function ensureReady() {
    if (!readyPromise) {
      readyPromise = pool.query(PG_SCHEMA_SQL).catch((err) => {
        readyPromise = null;
        throw err;
      });
    }
    return readyPromise;
  }

  return {
    ...base,
    get ready() {
      return ensureReady();
    },
    async transaction(fn) {
      const client = await pool.connect();
      const tx = makePgRunner(client);
      try {
        await client.query('BEGIN');
        const result = await fn(tx);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    },
    async close() {
      await pool.end();
    },
  };
}

function migrateSqliteUsersTableIfNeeded(sqlite) {
  const cols = sqlite.prepare('PRAGMA table_info(users)').all();
  const hasPhone = cols.some((c) => c.name === 'phone');
  const emailCol = cols.find((c) => c.name === 'email');
  const emailNotNull = emailCol?.notnull === 1;

  if (!hasPhone && !emailNotNull) {
    sqlite.exec('ALTER TABLE users ADD COLUMN phone TEXT;');
    sqlite.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_phone ON users(phone);');
    return;
  }

  if (emailNotNull || !hasPhone) {
    sqlite.exec('PRAGMA foreign_keys = OFF;');
    sqlite.exec('BEGIN');
    try {
      sqlite.exec(`
        CREATE TABLE users_migrated (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL,
          email TEXT UNIQUE COLLATE NOCASE,
          phone TEXT UNIQUE,
          password_hash TEXT,
          is_claimed INTEGER NOT NULL DEFAULT 1,
          currency TEXT NOT NULL DEFAULT 'INR',
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );
        INSERT INTO users_migrated (id, name, email, phone, password_hash, is_claimed, currency, created_at)
        SELECT id, name, email, ${hasPhone ? 'phone' : 'NULL'}, password_hash, is_claimed, currency, created_at FROM users;
        DROP TABLE users;
        ALTER TABLE users_migrated RENAME TO users;
      `);
      sqlite.exec('COMMIT');
    } catch (err) {
      sqlite.exec('ROLLBACK');
      throw err;
    } finally {
      sqlite.exec('PRAGMA foreign_keys = ON;');
    }
  }
  sqlite.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_phone ON users(phone);');
}

function createSqliteDatabase(dbPath) {
  const { DatabaseSync } = require('node:sqlite');
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const sqlite = new DatabaseSync(dbPath);
  sqlite.exec('PRAGMA foreign_keys = ON;');
  sqlite.exec('PRAGMA journal_mode = WAL;');

  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT UNIQUE COLLATE NOCASE,
      phone TEXT UNIQUE,
      password_hash TEXT,
      is_claimed INTEGER NOT NULL DEFAULT 1,
      currency TEXT NOT NULL DEFAULT 'INR',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS friendships (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      friend_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, friend_id),
      CHECK(user_id != friend_id)
    );

    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      type TEXT NOT NULL CHECK(type IN ('expense', 'income')),
      color TEXT NOT NULL DEFAULT '#6366f1',
      icon TEXT NOT NULL DEFAULT 'tag',
      UNIQUE(user_id, name, type)
    );

    CREATE TABLE IF NOT EXISTS budgets (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      category_id INTEGER NOT NULL REFERENCES categories(id) ON DELETE CASCADE,
      month TEXT NOT NULL,
      limit_cents INTEGER NOT NULL CHECK(limit_cents >= 0),
      UNIQUE(user_id, category_id, month)
    );

    CREATE TABLE IF NOT EXISTS groups (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'other',
      created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS group_members (
      group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      joined_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (group_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS split_expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id INTEGER REFERENCES groups(id) ON DELETE CASCADE,
      description TEXT NOT NULL,
      category_name TEXT NOT NULL DEFAULT 'Food & Dining',
      amount_cents INTEGER NOT NULL CHECK(amount_cents > 0),
      paid_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      split_type TEXT NOT NULL CHECK(split_type IN ('equal', 'exact', 'percentage', 'shares')),
      expense_date TEXT NOT NULL,
      notes TEXT,
      created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS split_expense_shares (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      split_expense_id INTEGER NOT NULL REFERENCES split_expenses(id) ON DELETE CASCADE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      share_cents INTEGER NOT NULL CHECK(share_cents >= 0),
      raw_value REAL,
      UNIQUE(split_expense_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS settlements (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      group_id INTEGER REFERENCES groups(id) ON DELETE CASCADE,
      from_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      to_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      amount_cents INTEGER NOT NULL CHECK(amount_cents > 0),
      settled_date TEXT NOT NULL,
      notes TEXT,
      created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      CHECK(from_user_id != to_user_id)
    );

    CREATE TABLE IF NOT EXISTS personal_transactions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
      type TEXT NOT NULL CHECK(type IN ('expense', 'income')),
      amount_cents INTEGER NOT NULL CHECK(amount_cents > 0),
      description TEXT NOT NULL,
      transaction_date TEXT NOT NULL,
      notes TEXT,
      linked_split_expense_id INTEGER REFERENCES split_expenses(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS net_worth_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      asset_class TEXT NOT NULL CHECK(asset_class IN ('cash', 'investment', 'precious_metal', 'liability')),
      amount_cents INTEGER NOT NULL CHECK(amount_cents >= 0),
      quantity REAL,
      unit TEXT,
      notes TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS password_reset_tokens (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE INDEX IF NOT EXISTS idx_personal_tx_user_date ON personal_transactions(user_id, transaction_date);
    CREATE INDEX IF NOT EXISTS idx_split_exp_group ON split_expenses(group_id);
    CREATE INDEX IF NOT EXISTS idx_split_shares_user ON split_expense_shares(user_id);
    CREATE INDEX IF NOT EXISTS idx_settlements_group ON settlements(group_id);
    CREATE INDEX IF NOT EXISTS idx_net_worth_user ON net_worth_items(user_id, asset_class);
    CREATE INDEX IF NOT EXISTS idx_pwd_reset_user ON password_reset_tokens(user_id, used);
  `);

  migrateSqliteUsersTableIfNeeded(sqlite);

  const runner = {
    dialect: 'sqlite',
    async get(sql, ...params) {
      return sqlite.prepare(sql).get(...params);
    },
    async all(sql, ...params) {
      return sqlite.prepare(sql).all(...params);
    },
    async run(sql, ...params) {
      const info = sqlite.prepare(sql).run(...params);
      return {
        lastInsertRowid: info.lastInsertRowid != null ? Number(info.lastInsertRowid) : null,
        changes: Number(info.changes ?? 0),
      };
    },
    async exec(sql) {
      sqlite.exec(sql);
    },
  };

  return {
    ...runner,
    ready: Promise.resolve(),
    async transaction(fn) {
      sqlite.exec('BEGIN');
      try {
        const result = await fn(runner);
        sqlite.exec('COMMIT');
        return result;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
    async close() {
      sqlite.close();
    },
  };
}

export function createDatabase(dbPath = config.dbPath) {
  if (dbPath !== ':memory:' && !process.env.DB_PATH && config.databaseUrl) {
    return createPostgresDatabase(config.databaseUrl);
  }
  return createSqliteDatabase(dbPath);
}

export async function seedDefaultCategoriesForUser(db, userId) {
  const placeholders = DEFAULT_CATEGORIES.map(() => '(?, ?, ?, ?, ?)').join(', ');
  const params = DEFAULT_CATEGORIES.flatMap((cat) => [
    userId,
    cat.name,
    cat.type,
    cat.color,
    cat.icon,
  ]);
  await db.run(
    `INSERT INTO categories (user_id, name, type, color, icon)
     VALUES ${placeholders}
     ON CONFLICT (user_id, name, type) DO NOTHING`,
    ...params
  );
}
