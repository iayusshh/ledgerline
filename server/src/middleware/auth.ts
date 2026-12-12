import type { RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import { isValidObjectId } from 'mongoose';
import { HttpError } from '../lib/errors.ts';
import { User } from '../models/user.ts';

declare global {
  namespace Express {
    interface Request {
      userId: string;
    }
  }
}

const TOKEN_TTL = '7d';

export function signToken(userId: string, secret: string): string {
  return jwt.sign({}, secret, { subject: userId, expiresIn: TOKEN_TTL });
}

export function requireAuth(secret: string): RequestHandler {
  return async (req, _res, next) => {
    const header = req.headers.authorization ?? '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token) throw new HttpError(401, 'Not signed in');
    try {
      const payload = jwt.verify(token, secret);
      if (typeof payload === 'string' || !payload.sub) throw new Error('bad payload');
      req.userId = payload.sub;
    } catch {
      throw new HttpError(401, 'Session expired, please sign in again');
    }
    // A token outlives a deleted or expired demo user (docs/research-demo.md); one _id lookup per request.
    const live = isValidObjectId(req.userId) &&
      (await User.exists({ _id: req.userId, $or: [{ demoExpiresAt: null }, { demoExpiresAt: { $gt: new Date() } }] }));
    if (!live) throw new HttpError(401, 'Session expired, please sign in again');
    next();
  };
}
