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

  // On ephemeral serverless environments (e.g. Vercel /tmp), auto-seed demo data once per cold start
  if (process.env.VERCEL || process.env.AUTO_SEED_DEMO === 'true') {
    let seededPromise = null;
    app.use(async (_req, _res, next) => {
      try {
        const count = db.prepare('SELECT COUNT(*) AS c FROM users').get()?.c || 0;
        if (count === 0) {
          if (!seededPromise) seededPromise = ensureDemoUser(db);
          await seededPromise;
        }
        next();
      } catch (err) {
        next(err);
      }
    });
  }

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', service: 'splitsync-api' });
  });

  app.use('/api/auth', createAuthRouter(db, { onSeedDemo: ensureDemoUser }));
  app.use('/api/personal', createPersonalRouter(db));
  app.use('/api/groups', createGroupsRouter(db));
  app.use('/api/friends', createFriendsRouter(db));
  app.use('/api/networth', createNetWorthRouter(db));

  app.use((err, _req, res, _next) => {
    console.error(err);
    res.status(500).json({ error: 'Internal server error' });
  });

  return { app, db };
}
