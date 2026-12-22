import rateLimit from 'express-rate-limit';
import { isAdminRequest } from './auth';

const message = { error: 'Too many requests, please try again later.' };

// General API limit: 100 req/min per IP (authenticated calls). Not for the admin token,
// because the Discord bot sends a whole org's commands and sign-ups from one address.
export const apiLimiter = rateLimit({
  skip: isAdminRequest,
  windowMs: 60 * 1000,
  limit: 100,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message,
});

// Upload endpoints can be hit more frequently (real-time per activity)
export const uploadLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 200,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message,
});

// Health is public — keep it strict to prevent enumeration
export const healthLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message,
});
