import jwt from 'jsonwebtoken';
import { config } from '../config.js';
import { PUBLIC_USER_COLUMNS } from '../utils/userIdentity.js';

export function signToken(user) {
  return jwt.sign(
    { sub: user.id, email: user.email || null, phone: user.phone || null, name: user.name },
    config.jwtSecret,
    { expiresIn: config.jwtExpiresIn }
  );
}

export function requireAuth(db) {
  return async (req, res, next) => {
    const header = req.headers.authorization;
    if (!header || !header.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Authentication required' });
    }

    const token = header.slice(7).trim();
    try {
      const payload = jwt.verify(token, config.jwtSecret);
      const user = await db.get(
        `SELECT ${PUBLIC_USER_COLUMNS} FROM users WHERE id = ?`,
        payload.sub
      );
      if (!user) {
        return res.status(401).json({ error: 'User not found' });
      }
      req.user = user;
      return next();
    } catch {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }
  };
}
