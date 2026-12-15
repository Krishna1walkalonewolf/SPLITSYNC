import express from 'express';
import bcrypt from 'bcryptjs';
import { seedDefaultCategoriesForUser } from '../db/database.js';
import { requireAuth, signToken } from '../middleware/auth.js';

export function createAuthRouter(db, { onSeedDemo } = {}) {
  const router = express.Router();

  router.post('/register', async (req, res) => {
    const { name, email, password, currency = 'INR' } = req.body || {};
    if (!name?.trim() || !email?.trim() || !password || password.length < 6) {
      return res.status(400).json({
        error: 'Name, valid email, and password (min 6 characters) are required',
      });
    }

    const cleanEmail = email.trim().toLowerCase();
    const cleanName = name.trim();

    const existing = db.prepare('SELECT id, is_claimed FROM users WHERE email = ?').get(cleanEmail);
    if (existing && existing.is_claimed) {
      return res.status(409).json({ error: 'An account with this email already exists' });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    let userId;

    if (existing && !existing.is_claimed) {
      // Claim invited placeholder account
      db.prepare(
        'UPDATE users SET name = ?, password_hash = ?, is_claimed = 1, currency = ? WHERE id = ?'
      ).run(cleanName, passwordHash, currency, existing.id);
      userId = existing.id;
    } else {
      const result = db
        .prepare('INSERT INTO users (name, email, password_hash, is_claimed, currency) VALUES (?, ?, ?, 1, ?)')
        .run(cleanName, cleanEmail, passwordHash, currency);
      userId = Number(result.lastInsertRowid);
    }

    seedDefaultCategoriesForUser(db, userId);

    const user = db
      .prepare('SELECT id, name, email, currency, is_claimed, created_at FROM users WHERE id = ?')
      .get(userId);
    const token = signToken(user);

    return res.status(201).json({ token, user });
  });

  router.post('/login', async (req, res) => {
    const { email, password } = req.body || {};
    if (!email?.trim() || !password) {
      return res.status(400).json({ error: 'Email and password are required' });
    }

    const cleanEmail = email.trim().toLowerCase();
    const userRow = db.prepare('SELECT * FROM users WHERE email = ?').get(cleanEmail);
    if (!userRow || !userRow.is_claimed || !userRow.password_hash) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const valid = await bcrypt.compare(password, userRow.password_hash);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }

    const user = {
      id: userRow.id,
      name: userRow.name,
      email: userRow.email,
      currency: userRow.currency,
      is_claimed: userRow.is_claimed,
      created_at: userRow.created_at,
    };
    const token = signToken(user);

    return res.json({ token, user });
  });

  router.post('/demo', async (_req, res) => {
    if (!onSeedDemo) {
      return res.status(404).json({ error: 'Demo login unavailable' });
    }
    const user = await onSeedDemo(db);
    const token = signToken(user);
    return res.json({ token, user });
  });

  router.get('/me', requireAuth(db), (req, res) => {
    res.json({ user: req.user });
  });

  router.put('/profile', requireAuth(db), (req, res) => {
    const { name, currency } = req.body || {};
    const nextName = name?.trim() || req.user.name;
    const allowedCurrencies = new Set(['INR', 'USD', 'EUR', 'GBP']);
    const nextCurrency = allowedCurrencies.has(currency) ? currency : req.user.currency;

    db.prepare('UPDATE users SET name = ?, currency = ? WHERE id = ?').run(
      nextName,
      nextCurrency,
      req.user.id
    );
    const updated = db
      .prepare('SELECT id, name, email, currency, is_claimed, created_at FROM users WHERE id = ?')
      .get(req.user.id);
    return res.json({ user: updated });
  });

  return router;
}
