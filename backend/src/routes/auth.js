import crypto from 'node:crypto';
import express from 'express';
import bcrypt from 'bcryptjs';
import { seedDefaultCategoriesForUser } from '../db/database.js';
import { requireAuth, signToken } from '../middleware/auth.js';
import { asyncHandler } from '../utils/asyncHandler.js';
import {
  PUBLIC_USER_COLUMNS,
  findUserByContact,
  findUserByEmail,
  findUserByPhone,
  mergeUnclaimedUserInto,
  normalizeEmail,
  normalizePhone,
} from '../utils/userIdentity.js';

async function resolveUserByIdentifier(db, rawIdentifier) {
  const clean = String(rawIdentifier || '').trim();
  if (!clean) return null;
  return clean.includes('@') ? findUserByEmail(db, clean) : findUserByPhone(db, clean);
}

function hashResetCode(code) {
  return crypto.createHash('sha256').update(String(code).trim()).digest('hex');
}

export function createAuthRouter(db, { onSeedDemo } = {}) {
  const router = express.Router();

  router.post(
    '/register',
    asyncHandler(async (req, res) => {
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
      const { byEmail, byPhone } = await findUserByContact(db, {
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
      try {
        userId = await db.transaction(async (tx) => {
          let uid;
          const primary = byEmail || byPhone;
          if (primary) {
            if (byEmail && byPhone && byEmail.id !== byPhone.id) {
              await mergeUnclaimedUserInto(tx, byPhone.id, byEmail.id);
            }
            const finalEmail = cleanEmail || primary.email || null;
            const finalPhone = cleanPhone || primary.phone || null;
            await tx.run(
              `UPDATE users
               SET name = ?, email = ?, phone = ?, password_hash = ?, is_claimed = 1, currency = ?
               WHERE id = ?`,
              cleanName,
              finalEmail,
              finalPhone,
              passwordHash,
              currency,
              primary.id
            );
            uid = primary.id;
          } else {
            const result = await tx.run(
              `INSERT INTO users (name, email, phone, password_hash, is_claimed, currency)
               VALUES (?, ?, ?, ?, 1, ?)`,
              cleanName,
              cleanEmail,
              cleanPhone,
              passwordHash,
              currency
            );
            uid = Number(result.lastInsertRowid);
          }

          await seedDefaultCategoriesForUser(tx, uid);
          return uid;
        });
      } catch (err) {
        return res.status(400).json({ error: err.message });
      }

      const user = await db.get(
        `SELECT ${PUBLIC_USER_COLUMNS} FROM users WHERE id = ?`,
        userId
      );
      const token = signToken(user);

      return res.status(201).json({ token, user });
    })
  );

  router.post(
    '/login',
    asyncHandler(async (req, res) => {
      const { identifier, email, phone, password } = req.body || {};
      const rawId = (identifier || email || phone || '').trim();
      if (!rawId || !password) {
        return res
          .status(400)
          .json({ error: 'Email or mobile number and password are required' });
      }

      const userRow = await resolveUserByIdentifier(db, rawId);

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
    })
  );

  router.post(
    '/demo',
    asyncHandler(async (_req, res) => {
      if (!onSeedDemo) {
        return res.status(404).json({ error: 'Demo login unavailable' });
      }
      const user = await onSeedDemo(db);
      const token = signToken(user);
      return res.json({ token, user });
    })
  );

  router.get('/me', requireAuth(db), (req, res) => {
    res.json({ user: req.user });
  });

  router.put(
    '/profile',
    requireAuth(db),
    asyncHandler(async (req, res) => {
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
        return res
          .status(400)
          .json({ error: 'Keep at least an email or mobile number on your account' });
      }

      const { byEmail, byPhone } = await findUserByContact(db, {
        email: nextEmail,
        phone: nextPhone,
      });
      if (
        (byEmail && byEmail.id !== req.user.id && byEmail.is_claimed) ||
        (byPhone && byPhone.id !== req.user.id && byPhone.is_claimed)
      ) {
        return res.status(409).json({
          error: 'That email or mobile number is already used by another account',
        });
      }

      try {
        await db.transaction(async (tx) => {
          if (byEmail && byEmail.id !== req.user.id && !byEmail.is_claimed) {
            await mergeUnclaimedUserInto(tx, byEmail.id, req.user.id);
          }
          if (byPhone && byPhone.id !== req.user.id && !byPhone.is_claimed) {
            await mergeUnclaimedUserInto(tx, byPhone.id, req.user.id);
          }

          await tx.run(
            'UPDATE users SET name = ?, currency = ?, email = ?, phone = ? WHERE id = ?',
            nextName,
            nextCurrency,
            nextEmail,
            nextPhone,
            req.user.id
          );
        });
      } catch (err) {
        return res.status(400).json({ error: err.message });
      }

      const updated = await db.get(
        `SELECT ${PUBLIC_USER_COLUMNS} FROM users WHERE id = ?`,
        req.user.id
      );
      return res.json({ user: updated });
    })
  );

  router.post(
    '/forgot-password',
    asyncHandler(async (req, res) => {
      const { identifier, email, phone } = req.body || {};
      const rawId = (identifier || email || phone || '').trim();
      if (!rawId) {
        return res.status(400).json({ error: 'Enter your registered email or mobile number' });
      }

      const userRow = await resolveUserByIdentifier(db, rawId);
      if (!userRow || !userRow.is_claimed) {
        return res.status(404).json({
          error: 'No registered account found for that email or mobile number',
        });
      }

      const code = String(crypto.randomInt(100000, 1000000));
      const tokenHash = hashResetCode(code);
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();

      await db.run(
        'UPDATE password_reset_tokens SET used = 1 WHERE user_id = ? AND used = 0',
        userRow.id
      );
      await db.run(
        'INSERT INTO password_reset_tokens (user_id, token_hash, expires_at, used) VALUES (?, ?, ?, 0)',
        userRow.id,
        tokenHash,
        expiresAt
      );

      if (process.env.RESEND_API_KEY && userRow.email) {
        try {
          const mailRes = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              from: process.env.RESEND_FROM || 'SPLITSYNC <onboarding@resend.dev>',
              to: [userRow.email],
              subject: 'SPLITSYNC Password Reset Code',
              text: `Your SPLITSYNC password reset code is ${code}. It expires in 15 minutes.`,
            }),
          });
          if (mailRes.ok) {
            return res.json({
              ok: true,
              delivery: 'email',
              expiresInMinutes: 15,
              message: `Reset code sent to ${userRow.email}.`,
            });
          }
        } catch {
          // Fallback to instant code below if external email call fails
        }
      }

      return res.json({
        ok: true,
        delivery: 'instant',
        resetCode: code,
        expiresInMinutes: 15,
        message:
          'Email/SMS delivery is not configured — enter this one-time verification code to set your new password.',
      });
    })
  );

  router.post(
    '/reset-password',
    asyncHandler(async (req, res) => {
      const { identifier, email, phone, code, newPassword } = req.body || {};
      const rawId = (identifier || email || phone || '').trim();
      if (!rawId || !String(code || '').trim()) {
        return res.status(400).json({ error: 'Account identifier and reset code are required' });
      }
      if (!newPassword || String(newPassword).length < 6) {
        return res.status(400).json({ error: 'New password must be at least 6 characters' });
      }

      const userRow = await resolveUserByIdentifier(db, rawId);
      if (!userRow || !userRow.is_claimed) {
        return res.status(400).json({ error: 'Invalid or expired reset code' });
      }

      const tokenHash = hashResetCode(code);
      const nowIso = new Date().toISOString();
      const tokenRow = await db.get(
        `SELECT id FROM password_reset_tokens
         WHERE user_id = ? AND token_hash = ? AND used = 0 AND expires_at > ?
         ORDER BY id DESC LIMIT 1`,
        userRow.id,
        tokenHash,
        nowIso
      );

      if (!tokenRow) {
        return res.status(400).json({ error: 'Invalid or expired reset code' });
      }

      const passwordHash = await bcrypt.hash(String(newPassword), 10);
      try {
        await db.transaction(async (tx) => {
          await tx.run('UPDATE users SET password_hash = ? WHERE id = ?', passwordHash, userRow.id);
          await tx.run('UPDATE password_reset_tokens SET used = 1 WHERE user_id = ?', userRow.id);
        });
      } catch (err) {
        return res.status(400).json({ error: err.message });
      }

      return res.json({
        reset: true,
        message: 'New password set! Sign in with your new password.',
      });
    })
  );

  router.put(
    '/password',
    requireAuth(db),
    asyncHandler(async (req, res) => {
      const { currentPassword, newPassword } = req.body || {};
      if (!currentPassword || !newPassword || String(newPassword).length < 6) {
        return res.status(400).json({
          error: 'Current password and new password (min 6 characters) are required',
        });
      }

      const userRow = await db.get('SELECT id, password_hash FROM users WHERE id = ?', req.user.id);
      if (!userRow?.password_hash) {
        return res.status(400).json({ error: 'Password cannot be changed for this account' });
      }

      const valid = await bcrypt.compare(String(currentPassword), userRow.password_hash);
      if (!valid) {
        return res.status(401).json({ error: 'Current password is incorrect' });
      }

      const nextHash = await bcrypt.hash(String(newPassword), 10);
      await db.run('UPDATE users SET password_hash = ? WHERE id = ?', nextHash, req.user.id);
      return res.json({ updated: true, message: 'Password updated successfully' });
    })
  );

  return router;
}
