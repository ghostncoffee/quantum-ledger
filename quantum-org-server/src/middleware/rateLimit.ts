import { Request, Response } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';

const perMinute = (limit: number) => ({
  windowMs: 60 * 1000,
  limit,
  standardHeaders: 'draft-7' as const,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later.' },
});

// Someone with their own token gets their own limit, wherever they connect from. The shared token
// doesn't say who is asking, so that goes by address. Behind a proxy that needs TRUST_PROXY.
const byMember = (req: Request, res: Response): string =>
  res.locals.member ? `member:${res.locals.member.id}` : ipKeyGenerator(req.ip ?? '');

// General API limit. Use after requireAuth. Not for the admin token, because the Discord bot
// sends a whole org's commands and sign-ups from one address.
export const apiLimiter = rateLimit({
  ...perMinute(100),
  keyGenerator: byMember,
  skip: (_req, res) => res.locals.isAdmin,
});

// Upload endpoints can be hit more frequently (real-time per activity). Use after requireAuth.
export const uploadLimiter = rateLimit({ ...perMinute(200), keyGenerator: byMember });

// Requests without a valid token, per address. Only these count, so that someone who keeps
// guessing can't lock out members behind the same address.
export const refusedLimiter = rateLimit(perMinute(100));

// Health is public — keep it strict to prevent enumeration
export const healthLimiter = rateLimit(perMinute(30));
