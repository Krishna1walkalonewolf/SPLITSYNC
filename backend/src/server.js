import 'dotenv/config';
import { config } from './config.js';
import { createApp } from './app.js';

const { app, db } = createApp();

await db.ready;

app.listen(config.port, () => {
  console.log(`SPLITSYNC API (${db.dialect}) running on http://localhost:${config.port}`);
});
