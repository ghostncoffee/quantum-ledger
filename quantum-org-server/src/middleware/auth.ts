import { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import { config } from '../config/env';
import { noteApp, serverVersion, VERSION_HEADER } from '../lib/appVersions';
import { db } from '../db';
import { findTokenOwner } from '../lib/memberTokens';
import { routeError } from '../lib/routeError';
import { refusedLimiter } from './rateLimit';

const BEARER_PREFIX = 'Bearer ';
const sharedToken = Buffer.from(config.authToken);
const adminToken = Buffer.from(config.adminToken);

const matches = (token: string, expected: Buffer) => {
  const given = Buffer.from(token);
  return given.length === expected.length && crypto.timingSafeEqual(given, expected);
};

function readToken(req: Request): string | null {
  const header = req.headers.authorization;
  return header?.startsWith(BEARER_PREFIX) ? header.slice(BEARER_PREFIX.length).trim() : null;
}

export async function personalTokensOnly(): Promise<boolean> {
  const row = await db.get("SELECT value FROM server_settings WHERE key = 'personalTokensOnly'");
  return row?.value === 'true';
}

/** For new servers only. On one that is already in use, this would cut off everyone without their own token. */
export const startWithPersonalTokens = () =>
  db.run("INSERT OR IGNORE INTO server_settings (key, value) VALUES ('personalTokensOnly', 'true')");

/** Answers 401, or 429 to an address that keeps trying. */
const refuse = (req: Request, res: Response, error: string) =>
  refusedLimiter(req, res, () => { res.status(401).json({ error }); });

/**
 * Accepts the admin token, a member's personal token, or the token all members share.
 * Sets res.locals.isAdmin, and res.locals.member when the token belongs to one person.
 */
export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
  const token = readToken(req);
  if (!token) {
    refuse(req, res, 'Missing bearer token');
    return;
  }

  try {
    res.locals.isAdmin = matches(token, adminToken);
    if (!res.locals.isAdmin) {
      if (!matches(token, sharedToken)) {
        res.locals.member = await findTokenOwner(token);
        if (!res.locals.member) {
          refuse(req, res, 'Invalid auth token');
          return;
        }
      } else if (await personalTokensOnly()) {
        refuse(req, res, 'This server only accepts personal tokens. Ask an officer for yours.');
        return;
      }
    }
  } catch (e: unknown) { routeError(res, e); return; }
  res.set(VERSION_HEADER, serverVersion); // only for members, because it would tell others which weaknesses to try
  // Without the header it can also be someone's browser. An older app is noticed when it uploads.
  if (res.locals.member && req.get(VERSION_HEADER)) noteApp(res.locals.member.id, req);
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
