import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import type { UserDTO } from '@ledgerline/shared';
import { HttpError } from '../lib/errors.ts';
import { requireAuth, signToken } from '../middleware/auth.ts';
import { User } from '../models/user.ts';
import { createDemoUser, deleteUserData } from '../services/demo.ts';

const credentials = z.object({
  email: z.email().trim().toLowerCase(),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
});
const registration = credentials.extend({ name: z.string().trim().min(1, 'Enter your name').max(80) });

const toUser = (u: { _id: { toString(): string }; name: string; email: string; demoExpiresAt?: Date | null }): UserDTO => ({
  id: u._id.toString(),
  name: u.name,
  email: u.email,
  demo: Boolean(u.demoExpiresAt),
});

export function authRouter(secret: string, limitAttempts = true): Router {
  const router = Router();
  // The limiter's own reply is plain text; this keeps the { error } shape the app shows.
  const limited = (message: string) => () => { throw new HttpError(429, message); };
  // Slow down password guessing: 20 attempts per 15 minutes per IP.
  if (limitAttempts) {
    router.use(['/login', '/register'], rateLimit({ windowMs: 15 * 60_000, limit: 20, handler: limited('Too many attempts. Try again in a few minutes.') }));
  }

  router.post('/register', async (req, res) => {
    const { name, email, password } = registration.parse(req.body);
    if (await User.exists({ email })) throw new HttpError(409, 'An account with this email already exists');
    const user = await User.create({ name, email, passwordHash: await bcrypt.hash(password, 10) });
    res.status(201).json({ token: signToken(user._id.toString(), secret), user: toUser(user) });
  });

  router.post('/login', async (req, res) => {
    const { email, password } = credentials.parse(req.body);
    const user = await User.findOne({ email });
    // Same message for unknown email and wrong password, so the API doesn't reveal who has an account.
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      throw new HttpError(401, 'Incorrect email or password');
    }
    res.json({ token: signToken(user._id.toString(), secret), user: toUser(user) });
  });

  // One-click demo: a fresh, seeded, throwaway user per visitor (docs/research-demo.md). 10 per IP per hour.
  if (limitAttempts) router.use('/demo', rateLimit({ windowMs: 60 * 60_000, limit: 10, skip: (req) => req.method !== 'POST', handler: limited('Too many demos from this network. Try again in an hour, or create an account.') }));
  router.post('/demo', async (_req, res) => {
    const user = await createDemoUser();
    res.status(201).json({ token: signToken(user._id.toString(), secret), user: toUser(user) });
  });

  // Signing out of a demo deletes it at once; real accounts can't be deleted here.
  router.delete('/demo', requireAuth(secret), async (req, res) => {
    if (!(await User.exists({ _id: req.userId, demoExpiresAt: { $ne: null } }))) throw new HttpError(403, 'Not a demo account');
    await deleteUserData(req.userId);
    res.status(204).end();
  });

  router.get('/me', requireAuth(secret), async (req, res) => {
    const user = await User.findById(req.userId);
    if (!user) throw new HttpError(401, 'Account no longer exists');
    res.json({ user: toUser(user) });
  });

  return router;
}
