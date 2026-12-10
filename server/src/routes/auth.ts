import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import type { UserDTO } from '@ledgerline/shared';
import { HttpError } from '../lib/errors.ts';
import { requireAuth, signToken } from '../middleware/auth.ts';
import { User } from '../models/user.ts';

const credentials = z.object({
  email: z.email().trim().toLowerCase(),
  password: z.string().min(8, 'Password must be at least 8 characters').max(128),
});
const registration = credentials.extend({ name: z.string().trim().min(1, 'Enter your name').max(80) });

const toUser = (u: { _id: { toString(): string }; name: string; email: string }): UserDTO => ({
  id: u._id.toString(),
  name: u.name,
  email: u.email,
});

export function authRouter(secret: string, limitAttempts = true): Router {
  const router = Router();
  // Slow down password guessing: 20 attempts per 15 minutes per IP.
  if (limitAttempts) router.use(['/login', '/register'], rateLimit({ windowMs: 15 * 60_000, limit: 20 }));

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

  router.get('/me', requireAuth(secret), async (req, res) => {
    const user = await User.findById(req.userId);
    if (!user) throw new HttpError(401, 'Account no longer exists');
    res.json({ user: toUser(user) });
  });

  return router;
}
