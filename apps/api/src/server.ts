import { createApp } from './app';
import { env } from './env';
import { runLifecycle } from './services/billing';

const app = createApp();
app.listen(env.port, () => {
  console.log(`API listening on http://localhost:${env.port} (${env.nodeEnv})`);
});

// Renewals, expiries and package end dates. Hourly is enough; the job is idempotent.
const HOUR = 60 * 60 * 1000;
setInterval(() => {
  runLifecycle().catch((e) => console.error('[lifecycle]', e));
}, HOUR);
