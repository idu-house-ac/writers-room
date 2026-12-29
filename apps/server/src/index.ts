import { buildApp } from './app';
import { bootstrapOwner } from './bootstrap';
import { loadConfig, refuseToStart, SettingsError } from './config';
import { prepareDatabase } from './convert';
import { createDb } from './db';
import { LiveScripts } from './live';
import { createMailer } from './mail';

const config = loadConfig();
const db = createDb(config.DATABASE_URL);

// Wait for the database (Docker Compose may start us a moment before Postgres accepts connections).
for (let attempt = 1; ; attempt++) {
  try {
    await db.query('select 1');
    break;
  } catch (err) {
    if (attempt >= 30) throw err;
    console.log(`Database not ready (${(err as Error).message}); retrying...`);
    await new Promise((r) => setTimeout(r, 1000));
  }
}

await prepareDatabase(db, console.log).catch((err: unknown) => {
  throw err instanceof SettingsError ? refuseToStart(err) : err;
});

const live = new LiveScripts(db);
const app = await buildApp({ config, db, mailer: createMailer(config, (m) => app.log.info(m)), rateLimit: true, live });
await bootstrapOwner(db, config, (m) => app.log.info(m));

/** Docker waits 30 seconds after asking this program to stop, and then ends it. */
const STOP_MS = 25_000;
let stopping = false;

async function stop(): Promise<void> {
  if (stopping) return;
  stopping = true;
  app.log.info('Stopping: storing the scripts that are open');
  setTimeout(() => {
    app.log.error('Stopping took too long');
    process.exit(1);
  }, STOP_MS).unref();
  try {
    await live.stop();
    await app.close();
    await db.end();
  } catch (err) {
    app.log.error(err, 'Something went wrong while stopping');
    process.exit(1);
  }
  app.log.info('Stopped');
  process.exit(0);
}
process.on('SIGINT', () => void stop());
process.on('SIGTERM', () => void stop());

await app.listen({ port: config.PORT, host: config.HOST });
if (config.mailTransport === 'smtp') app.log.info(`Emails are sent through ${config.SMTP_HOST}:${config.SMTP_PORT}`);
else app.log.info(`No mail server is set (SMTP_HOST), so emails are ${config.NODE_ENV === 'production' ? 'not sent. Invitations can be passed on with the link in the Share dialog.' : 'only shown here.'}`);
