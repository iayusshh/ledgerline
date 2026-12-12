import { Router } from 'express';
import jwt from 'jsonwebtoken';
import { z } from 'zod';
import { HttpError } from '../lib/errors.ts';
import { GmailLink } from '../models/gmailLink.ts';
import { User } from '../models/user.ts';
import { connect, consentUrl, disconnect, startSync, statusOf, type GmailConfig } from '../services/gmail.ts';

const STATE_AUDIENCE = 'gmail-connect';

const callback = z.object({
  code: z.string().min(1).max(2000),
  state: z.string().min(1).max(2000),
});

// Google redirects to the web app, which posts the code here with the user's bearer token. Checking
// the state's subject against that user stops someone attaching their own consent to another account.
export function gmailRouter(cfg: GmailConfig | null, jwtSecret: string): Router {
  const router = Router();
  const configured = () => {
    if (!cfg) throw new HttpError(503, 'Gmail linking is not set up on this server');
    return cfg;
  };

  router.get('/', async (req, res) => {
    res.json(statusOf(cfg, req.userId, await GmailLink.findOne({ userId: req.userId })));
  });

  router.post('/connect', async (req, res) => {
    // Google's Testing mode only lets listed users in, and a demo is deleted within a day anyway.
    if (await User.exists({ _id: req.userId, demoExpiresAt: { $ne: null } })) {
      throw new HttpError(403, 'Gmail isn’t part of the demo. Create an account to connect your inbox.');
    }
    const state = jwt.sign({}, jwtSecret, { subject: req.userId, audience: STATE_AUDIENCE, expiresIn: '10m' });
    res.json({ url: consentUrl(configured(), state) });
  });

  router.post('/callback', async (req, res) => {
    const google = configured();
    const { code, state } = callback.parse(req.body);
    let subject: string | undefined;
    try {
      subject = (jwt.verify(state, jwtSecret, { audience: STATE_AUDIENCE }) as jwt.JwtPayload).sub;
    } catch {
      throw new HttpError(400, 'That Google sign-in expired. Connect Gmail again.');
    }
    if (subject !== req.userId) throw new HttpError(403, 'This Google sign-in was started from a different account');
    res.json(await connect(google, req.userId, code));
  });

  // 202: the sync runs in the background; poll GET / for progress. A second call returns the running sync.
  router.post('/sync', async (req, res) => {
    const { rescan } = z.object({ rescan: z.boolean().optional() }).parse(req.body ?? {});
    res.status(202).json(await startSync(configured(), req.userId, rescan));
  });

  router.delete('/', async (req, res) => {
    await disconnect(cfg, req.userId);
    res.status(204).end();
  });

  return router;
}
