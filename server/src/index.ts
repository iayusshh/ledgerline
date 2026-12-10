import { createApp } from './app.ts';
import { loadEnv } from './config/env.ts';
import { connectDb } from './db.ts';

const env = loadEnv();
await connectDb(env.MONGODB_URI);
createApp(env).listen(env.PORT, () => {
  console.log(`Ledgerline API listening on :${env.PORT}`);
});
