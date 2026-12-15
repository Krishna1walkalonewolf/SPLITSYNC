import express from 'express';
import bcrypt from 'bcryptjs';
import { seedDefaultCategoriesForUser } from '../db/database.js';
import { requireAuth, signToken } from '../middleware/auth.js';
import {
  PUBLIC_USER_COLUMNS,
  findUserByContact,
  findUserByEmail,
  findUserByPhone,
  mergeUnclaimedUserInto,
  normalizeEmail,
  normalizePhone,
} from '../utils/userIdentity.js';

export function createAuthRouter(db, { onSeedDemo } = {}) {
  const router = express.Router();

  router.post('/register', async (req, res) => {
    const { name, email, phone, password, currency = 'INR' } = req.body || {};
    const cleanEmail = normalizeEmail(email);
    const cleanPhone = normalizePhone(phone);

    if (phone && String(phone).trim() && !cleanPhone) {
      return res.status(400).json({ error: 'Enter a valid mobile number (at least 7 digits)' });
    }
    if (!name?.trim() || (!cleanEmail && !cleanPhone) || !password || password.length < 6) {
      return res.status(400).json({
        error:
          'Name, email or mobile number, and password (min 6 characters) are required',
      });
    }

    const cleanName = name.trim();
    const { byEmail, byPhone } = findUserByContact(db, {
      email: cleanEmail,
      phone: cleanPhone,
    });

    if (byEmail?.is_claimed || byPhone?.is_claimed) {
      return res.status(409).json({
        error: 'An account with this email or mobile number already exists',
      });
    }

    const passwordHash = await bcrypt.hash(password, 10);
    let userId;

    db.exec('BEGIN');
    try {
      const primary = byEmail || byPhone;
      if (primary) {
        if (byEmail && byPhone && byEmail.id !== byPhone.id) {
          mergeUnclaimedUserInto(db, byPhone.id, byEmail.id);
        }
        const finalEmail = cleanEmail || primary.email || null;
        const finalPhone = cleanPhone || primary.phone || null;
        db.prepare(
          `UPDATE users
           SET name = ?, email = ?, phone = ?, password_hash = ?, is_claimed = 1, currency = ?
           WHERE id = ?`
        ).run(cleanName, finalEmail, finalPhone, passwordHash, currency, primary.id);
        userId = primary.id;
      } else {
        const result = db
          .prepare(
            `INSERT INTO users (name, email, phone, password_hash, is_claimed, currency)
             VALUES (?, ?, ?, ?, 1, ?)`
          )
          .run(cleanName, cleanEmail, cleanPhone, passwordHash, currency);
        userId = Number(result.lastInsertRowid);
      }

      seedDefaultCategoriesForUser(db, userId);
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      return res.status(400).json({ error: err.message });
    }

    const user = db.prepare(`SELECT ${PUBLIC_USER_COLUMNS} FROM users WHERE id = ?`).get(userId);
    const token = signToken(user);

    return res.status(201).json({ token, user });
  });

  router.post('/login', async (req, res) => {
    const { identifier, email, phone, password } = req.body || {};
    const rawId = (identifier || email || phone || '').trim();
    if (!rawId || !password) {
      return res.status(400).json({ error: 'Email or mobile number and password are required' });
    }

    const userRow = rawId.includes('@')
      ? findUserByEmail(db, rawId)
      : findUserByPhone(db, rawId);

    if (!userRow || !userRow.is_claimed || !userRow.password_hash) {
      return res.status(401).json({ error: 'Invalid credentials or password' });
    }

    const valid = await bcrypt.compare(password, userRow.password_hash);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid credentials or password' });
    }

    const user = {
      id: userRow.id,
      name: userRow.name,
      email: userRow.email,
      phone: userRow.phone,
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
    const { name, currency, email, phone } = req.body || {};
    const nextName = name?.trim() || req.user.name;
    const allowedCurrencies = new Set(['INR', 'USD', 'EUR', 'GBP']);
    const nextCurrency = allowedCurrencies.has(currency) ? currency : req.user.currency;

    const nextEmail = email !== undefined ? normalizeEmail(email) : req.user.email;
    const nextPhone = phone !== undefined ? normalizePhone(phone) : req.user.phone;

    if (phone !== undefined && String(phone).trim() && !nextPhone) {
      return res.status(400).json({ error: 'Enter a valid mobile number (at least 7 digits)' });
    }
    if (!nextEmail && !nextPhone) {
      return res.status(400).json({ error: 'Keep at least an email or mobile number on your account' });
    }

    const { byEmail, byPhone } = findUserByContact(db, {
      email: nextEmail,
      phone: nextPhone,
    });
    if ((byEmail && byEmail.id !== req.user.id && byEmail.is_claimed) ||
        (byPhone && byPhone.id !== req.user.id && byPhone.is_claimed)) {
      return res.status(409).json({
        error: 'That email or mobile number is already used by another account',
      });
    }

    db.exec('BEGIN');
    try {
      if (byEmail && byEmail.id !== req.user.id && !byEmail.is_claimed) {
        mergeUnclaimedUserInto(db, byEmail.id, req.user.id);
      }
      if (byPhone && byPhone.id !== req.user.id && !byPhone.is_claimed) {
        mergeUnclaimedUserInto(db, byPhone.id, req.user.id);
      }

      db.prepare('UPDATE users SET name = ?, currency = ?, email = ?, phone = ? WHERE id = ?').run(
        nextName,
        nextCurrency,
        nextEmail,
        nextPhone,
        req.user.id
      );
      db.exec('COMMIT');
    } catch (err) {
      db.exec('ROLLBACK');
      return res.status(400).json({ error: err.message });
    }

    const updated = db
      .prepare(`SELECT ${PUBLIC_USER_COLUMNS} FROM users WHERE id = ?`)
      .get(req.user.id);
    return res.json({ user: updated });
  });

  return router;
}
