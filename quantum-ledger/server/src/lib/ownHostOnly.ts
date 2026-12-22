import type { NextFunction, Request, Response } from 'express';

const OWN_NAMES = ['127.0.0.1', 'localhost', '[::1]'];

/** Only answers requests addressed to this computer by its own name. The app never uses another one. */
export function ownHostOnly(req: Request, res: Response, next: NextFunction): void {
  const name = (req.headers.host ?? '').replace(/:\d+$/, '').toLowerCase();
  if (OWN_NAMES.includes(name)) return next();
  res.status(403).json({ error: 'Forbidden' });
}
