import path from 'path';
import express from 'express';
import helmet from 'helmet';
import { config } from './config/env';
import { initDb } from './db';
import { personalTokensOnly, requireAdmin, requireAuth, startWithPersonalTokens } from './middleware/auth';
import { apiLimiter, uploadLimiter, healthLimiter } from './middleware/rateLimit';
import { logger } from './lib/logger';
import { loadCertificate } from './lib/certificate';
import { createServer } from './lib/listen';
import { startCatalogue } from './lib/catalogue';
import { startCleanupJob } from './jobs/cleanupOldData';
import { botProcess, getBotConfig } from './lib/botProcess';
import { startWithWindows } from './lib/startWithWindows';

import healthRouter      from './routes/health';
import uploadRouter      from './routes/upload';
import membersRouter     from './routes/members';
import membershipRouter  from './routes/membership';
import statsRouter       from './routes/stats';
import blueprintsRouter  from './routes/blueprints';
import orgRouter         from './routes/org';
import leaderboardRouter from './routes/leaderboard';
import settingsRouter    from './routes/settings';
import discordRouter     from './routes/discord';
import requestsRouter    from './routes/requests';
import deletedMembersRouter from './routes/deletedMembers';
import opsRouter         from './routes/ops';
import goalsRouter      from './routes/goals';
import wipeRouter        from './routes/wipe';
import connectionRouter  from './routes/connection';
import startWithWindowsRouter from './routes/startWithWindows';

async function main(): Promise<void> {
  if (await initDb()) await startWithPersonalTokens();
  const sharedTokenIsOff = await personalTokensOnly();

  startCatalogue(config.dataDir);

  const certificate = await loadCertificate();

  const app = express();

  // Which proxies may say who a request is really from. Anyone else could make up addresses
  // to get around the limits, so without this nobody is believed.
  app.set('trust proxy', config.trustProxy);

  // Without this, browsers that open the dashboard over plain http:// try to load its
  // script and styles over https://, where they don't accept this server's own certificate. Every
  // URL it uses is relative, so behind an HTTPS proxy everything still loads over HTTPS.
  app.use(helmet({ contentSecurityPolicy: { directives: { upgradeInsecureRequests: null } } }));

  app.use((req, _res, next) => {
    logger.info(`${req.method} ${req.path}`);
    next();
  });

  // Admin dashboard (static; the dashboard itself authenticates against the API with a bearer token)
  app.use(express.static(path.join(__dirname, '../public')));

  // Reads the request only once its sender is known to have a token.
  const readBody = express.json({ limit: '2mb' });
  const signedIn = [requireAuth, apiLimiter, readBody];

  // Unauthenticated
  app.use('/api/health', healthLimiter, healthRouter);

  // Authenticated + rate-limited
  app.get('/api/session',     requireAuth, apiLimiter, (_req, res) => {
    res.json({ isAdmin: res.locals.isAdmin });
  });
  app.use('/api/upload',      requireAuth, uploadLimiter, readBody, uploadRouter);
  app.use('/api/members',     signedIn, membersRouter);
  app.use('/api/membership',  signedIn, membershipRouter);
  app.use('/api/stats',       signedIn, statsRouter);
  app.use('/api/blueprints',  signedIn, blueprintsRouter);
  app.use('/api/org',         signedIn, orgRouter);
  app.use('/api/leaderboard', signedIn, leaderboardRouter);
  app.use('/api/settings',   signedIn, settingsRouter);
  app.use('/api/discord',    signedIn, requireAdmin, discordRouter);
  app.use('/api/requests',   signedIn, requireAdmin, requestsRouter);
  app.use('/api/deleted-members', signedIn, requireAdmin, deletedMembersRouter);
  app.use('/api/ops',        signedIn, opsRouter);
  app.use('/api/goals',      signedIn, goalsRouter);
  app.use('/api/wipe',       signedIn, requireAdmin, wipeRouter);
  app.use('/api/connection', signedIn, requireAdmin, connectionRouter);
  app.use('/api/start-with-windows', signedIn, requireAdmin, startWithWindowsRouter);

  // Global error handler — never leak internal details to the client
  app.use((err: any, _req: any, res: any, _next: any) => {
    if (err.status === 400 || err.status === 413) { // from express.json
      res.status(err.status).json({ error: err.status === 413 ? 'That is too much data at once' : 'Invalid payload' });
      return;
    }
    logger.error('[unhandled error]', err);
    res.status(500).json({ error: 'Internal server error' });
  });

  createServer(app, certificate).listen(config.port, () => {
    logger.info(`Quantum Org Server listening on port ${config.port}`);
    logger.info(`Server ID: ${config.serverId}`);
    logger.info(`Admin token is ADMIN_TOKEN in .env, or in the data folder's .env if it was generated — it approves members and changes settings, so only give it to officers.`);
    logger.info(sharedTokenIsOff
      ? 'Each member needs their own token. Sign in to the dashboard with the admin token and add them under Members.'
      : 'Auth token is AUTH_TOKEN in the same place — share it with org members so they can configure the desktop app.');
    logger.info(`The fingerprint of this server's own certificate is ${certificate.fingerprint}`);
    if (config.adminToken === config.authToken) {
      logger.warn('ADMIN_TOKEN is the same as AUTH_TOKEN, so every member can approve people and change settings.');
    }
    getBotConfig()
      .then(bot => botProcess.apply(bot))
      .catch(err => logger.error('[bot] Could not start', err));
    startWithWindows.refresh()
      .catch(err => logger.error('Could not update how this server starts with Windows', err));
  });

  // Stop right away when asked to, and take the Discord bot along
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      botProcess.kill();
      process.exit(0);
    });
  }

  // Background job
  startCleanupJob();
}

main().catch((err) => {
  logger.error('Failed to start server', err);
  process.exit(1);
});
