import express from 'express';
import cors from 'cors';
import { createDatabase } from './db/database.js';
import { ensureDemoUser } from './db/seed.js';
import { createAuthRouter } from './routes/auth.js';
import { createPersonalRouter } from './routes/personal.js';
import { createGroupsRouter } from './routes/groups.js';
import { createFriendsRouter } from './routes/friends.js';
import { createNetWorthRouter } from './routes/networth.js';

export function createApp({ dbPath } = {}) {
  const db = createDatabase(dbPath);
  const app = express();

  app.use(cors());
  app.use(express.json());

  app.get('/api/health', async (_req, res, next) => {
    try {
      await db.ready;
      res.json({ status: 'ok', service: 'splitsync-api', db: db.dialect });
    } catch (err) {
      next(err);
    }
  });

  // Ensure schema & migrations finish before any request hits the DB
  let seededPromise = null;
  app.use(async (_req, _res, next) => {
    try {
      await db.ready;
      const shouldAutoSeed =
        process.env.AUTO_SEED_DEMO === 'true' ||
        (process.env.VERCEL && db.dialect === 'sqlite');
      if (shouldAutoSeed) {
        const row = await db.get('SELECT COUNT(*) AS c FROM users');
        if (!row || Number(row.c) === 0) {
          if (!seededPromise) seededPromise = ensureDemoUser(db);
          await seededPromise;
        }
      }
      next();
    } catch (err) {
      next(err);
    }
  });

  app.use('/api/auth', createAuthRouter(db, { onSeedDemo: ensureDemoUser }));
  app.use('/api/personal', createPersonalRouter(db));
  app.use('/api/groups', createGroupsRouter(db));
  app.use('/api/friends', createFriendsRouter(db));
  app.use('/api/networth', createNetWorthRouter(db));

  app.use((err, _req, res, _next) => {
    if (err.status && err.status < 500) {
      return res.status(err.status).json({ error: err.message });
    }
    console.error(err);
    return res.status(500).json({ error: 'Internal server error' });
  });

  return { app, db };
}
