import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import type { Env } from './config/env.ts';
import { errorHandler, HttpError } from './lib/errors.ts';
import { requireAuth } from './middleware/auth.ts';
import { accountsRouter } from './routes/accounts.ts';
import { authRouter } from './routes/auth.ts';
import { gmailRouter } from './routes/gmail.ts';
import type { GmailConfig } from './services/gmail.ts';
import { importsRouter } from './routes/imports.ts';
import { insightsRouter } from './routes/insights.ts';
import { profileRouter } from './routes/profile.ts';
import { rulesRouter } from './routes/rules.ts';
import { transactionsRouter } from './routes/transactions.ts';

type AppEnv = Pick<Env, 'JWT_SECRET' | 'CLIENT_ORIGIN' | 'NODE_ENV'> &
  Partial<Pick<Env, 'GOOGLE_CLIENT_ID' | 'GOOGLE_CLIENT_SECRET' | 'GMAIL_TOKEN_KEY'>>;

const originsOf = (env: Pick<Env, 'CLIENT_ORIGIN'>) => env.CLIENT_ORIGIN.split(',').map((o) => o.trim());

export function gmailConfig(env: AppEnv): GmailConfig | null {
  return env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.GMAIL_TOKEN_KEY
    ? {
        clientId: env.GOOGLE_CLIENT_ID,
        clientSecret: env.GOOGLE_CLIENT_SECRET,
        tokenKey: Buffer.from(env.GMAIL_TOKEN_KEY, 'base64'),
        redirectUri: `${originsOf(env)[0]}/import`, // must be listed in the Google OAuth client
      }
    : null;
}

export function createApp(env: AppEnv) {
  const app = express();
  const origins = originsOf(env);
  const gmail = gmailConfig(env);
  app.set('trust proxy', 1); // behind one reverse proxy (Caddy on the VM): rate limiting needs the real client IP
  app.use(helmet());
  app.use(cors({ origin: origins }));
  app.use(express.json({ limit: '100kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  const auth = requireAuth(env.JWT_SECRET);
  app.use('/api/auth', authRouter(env.JWT_SECRET, env.NODE_ENV !== 'test'));
  app.use('/api/transactions', auth, transactionsRouter());
  app.use('/api/imports', auth, importsRouter());
  app.use('/api/rules', auth, rulesRouter());
  app.use('/api/gmail', auth, gmailRouter(gmail, env.JWT_SECRET));
  app.use('/api/accounts', auth, accountsRouter());
  app.use('/api/profile', auth, profileRouter());
  app.use('/api', auth, insightsRouter());

  app.use((_req, _res) => {
    throw new HttpError(404, 'Not found');
  });
  app.use(errorHandler);
  return app;
}
