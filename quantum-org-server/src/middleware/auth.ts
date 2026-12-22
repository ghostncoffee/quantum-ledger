import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { config } from '../config/env';

const BEARER_PREFIX = 'Bearer ';
const memberToken = Buffer.from(config.authToken);
const adminToken = Buffer.from(config.adminToken);

const matches = (token: Buffer, expected: Buffer) =>
  token.length === expected.length && crypto.timingSafeEqual(token, expected);

/** Accepts the shared member token or the admin token, and records which in res.locals.isAdmin. */
export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith(BEARER_PREFIX)) {
    res.status(401).json({ error: 'Missing bearer token' });
    return;
  }

  const token = Buffer.from(header.slice(BEARER_PREFIX.length).trim());
  const isAdmin = matches(token, adminToken);
  if (!isAdmin && !matches(token, memberToken)) {
    res.status(401).json({ error: 'Invalid auth token' });
    return;
  }

  res.locals.isAdmin = isAdmin;
  next();
}

/** Use after requireAuth. */
export function requireAdmin(_req: Request, res: Response, next: NextFunction): void {
  if (!res.locals.isAdmin) {
    res.status(403).json({ error: 'This needs the admin token' });
    return;
  }
  next();
}
