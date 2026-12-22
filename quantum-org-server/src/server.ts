import path from 'path';
import express from 'express';
import helmet from 'helmet';
import { config } from './config/env';
import { initDb } from './db';
import { requireAdmin, requireAuth } from './middleware/auth';
import { apiLimiter, uploadLimiter, healthLimiter } from './middleware/rateLimit';
import { logger } from './lib/logger';
import { startAggregationJob } from './jobs/aggregateStats';
import { startCleanupJob } from './jobs/cleanupOldData';
import { botProcess, getBotConfig } from './lib/botProcess';

import healthRouter      from './routes/health';
import uploadRouter      from './routes/upload';
import membersRouter     from './routes/members';
import statsRouter       from './routes/stats';
import blueprintsRouter  from './routes/blueprints';
import leaderboardRouter from './routes/leaderboard';
import settingsRouter    from './routes/settings';
import discordRouter     from './routes/discord';
import requestsRouter    from './routes/requests';
import deletedMembersRouter from './routes/deletedMembers';
import opsRouter         from './routes/ops';
import wipeRouter        from './routes/wipe';

async function main(): Promise<void> {
  await initDb();

  const app = express();

  // Without this, browsers that open the dashboard over plain http:// try to load its
  // script and styles over https://, which this server doesn't speak. Every URL it uses
  // is relative, so behind an HTTPS proxy everything still loads over HTTPS.
  app.use(helmet({ contentSecurityPolicy: { directives: { upgradeInsecureRequests: null } } }));
  app.use(express.json({ limit: '10mb' }));

  app.use((req, _res, next) => {
    logger.info(`${req.method} ${req.path}`);
    next();
  });

  // Admin dashboard (static; the dashboard itself authenticates against the API with a bearer token)
  app.use(express.static(path.join(__dirname, '../public')));

  // Unauthenticated
  app.use('/api/health', healthLimiter, healthRouter);

  // Authenticated + rate-limited
  app.get('/api/session',     apiLimiter,    requireAuth, (_req, res) => {
    res.json({ isAdmin: res.locals.isAdmin });
  });
  app.use('/api/upload',      uploadLimiter, requireAuth, uploadRouter);
  app.use('/api/members',     apiLimiter,    requireAuth, membersRouter);
  app.use('/api/stats',       apiLimiter,    requireAuth, statsRouter);
  app.use('/api/blueprints',  apiLimiter,    requireAuth, blueprintsRouter);
  app.use('/api/leaderboard', apiLimiter,    requireAuth, leaderboardRouter);
  app.use('/api/settings',   apiLimiter,    requireAuth, settingsRouter);
  app.use('/api/discord',    apiLimiter,    requireAuth, requireAdmin, discordRouter);
  app.use('/api/requests',   apiLimiter,    requireAuth, requireAdmin, requestsRouter);
  app.use('/api/deleted-members', apiLimiter, requireAuth, requireAdmin, deletedMembersRouter);
  app.use('/api/ops',        apiLimiter,    requireAuth, opsRouter);
  app.use('/api/wipe',       apiLimiter,    requireAuth, requireAdmin, wipeRouter);

  // Global error handler — never leak internal details to the client
  app.use((err: any, _req: any, res: any, _next: any) => {
    logger.error('[unhandled error]', err);
    res.status(500).json({ error: 'Internal server error' });
  });

  app.listen(config.port, () => {
    logger.info(`Quantum Org Server listening on port ${config.port}`);
    logger.info(`Server ID: ${config.serverId}`);
    logger.info(`Auth token is AUTH_TOKEN in .env, or in the data folder's .env if it was generated — share it with org members so they can configure the desktop app.`);
    logger.info(`Admin token is ADMIN_TOKEN in the same place — it approves members and changes settings, so only give it to officers.`);
    if (config.adminToken === config.authToken) {
      logger.warn('ADMIN_TOKEN is the same as AUTH_TOKEN, so every member can approve people and change settings.');
    }
    getBotConfig()
      .then(bot => botProcess.apply(bot))
      .catch(err => logger.error('[bot] Could not start', err));
  });

  // Stop right away when asked to, and take the Discord bot along
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.on(signal, () => {
      botProcess.kill();
      process.exit(0);
    });
  }

  // Background jobs
  startAggregationJob();
  startCleanupJob();
}

main().catch((err) => {
  logger.error('Failed to start server', err);
  process.exit(1);
});
