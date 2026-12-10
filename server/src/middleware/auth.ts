import type { RequestHandler } from 'express';
import jwt from 'jsonwebtoken';
import { HttpError } from '../lib/errors.ts';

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
  return (req, _res, next) => {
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
    next();
  };
}
