import { createApp, gmailConfig } from './app.ts';
import { loadEnv } from './config/env.ts';
import { connectDb } from './db.ts';
import { sweepDemos } from './services/demo.ts';
import { syncDueLinks } from './services/gmail.ts';

const env = loadEnv();
await connectDb(env.MONGODB_URI);
createApp(env).listen(env.PORT, () => {
  console.log(`Ledgerline API listening on :${env.PORT}`);
});

// Background Gmail sync. Tests never load this file; they call syncDueLinks directly. The web app also syncs on
// open, which covers restarts (and covered Render's free tier, which slept through this timer).
const gmail = gmailConfig(env);
if (gmail) {
  const tick = () => {
    syncDueLinks(gmail).catch((err) => console.error('Scheduled Gmail sync failed', err));
  };
  setTimeout(tick, 60_000).unref();
  setInterval(tick, 15 * 60_000).unref(); // a link is due AUTO_SYNC_MS after its last sync, not on this beat
}

// Demo users last 24 hours (docs/research-demo.md); this removes them and their data.
const sweep = () => {
  sweepDemos().catch((err) => console.error('Demo cleanup failed', err));
};
sweep();
setInterval(sweep, 60 * 60_000).unref();
