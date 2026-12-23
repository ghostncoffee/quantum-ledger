import { Router } from 'express';
import { z } from 'zod';
import { logger } from '../lib/logger';
import { routeError } from '../lib/routeError';
import { PathTooLongError, startWithWindows, type StartWithWindows } from '../lib/startWithWindows';

const schema = z.object({ enabled: z.boolean() });

// Mounted behind requireAdmin.
export function startWithWindowsRouter(startup: StartWithWindows): Router {
  const router = Router();

  // GET /api/start-with-windows — only the Windows .exe supports it
  router.get('/', async (_req, res) => {
    try {
      res.json({ supported: startup.supported, enabled: startup.supported && await startup.isEnabled() });
    } catch (e: unknown) { routeError(res, e); }
  });

  // PATCH /api/start-with-windows — { enabled }
  router.patch('/', async (req, res) => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) { res.status(400).json({ error: 'Say whether it should be enabled' }); return; }
    if (!startup.supported) { res.status(409).json({ error: 'Only the Windows .exe can start with Windows' }); return; }
    const { enabled } = parsed.data;
    try {
      await (enabled ? startup.enable() : startup.disable());
      logger.info(`Starting with Windows is ${enabled ? 'on' : 'off'}`);
      res.json({ supported: true, enabled });
    } catch (e: unknown) {
      if (e instanceof PathTooLongError) {
        res.status(409).json({ error: 'The path to the server\'s folder is too long for Windows. Move it to a shorter one, such as C:\\QuantumOrgServer.' });
        return;
      }
      routeError(res, e);
    }
  });

  return router;
}

export default startWithWindowsRouter(startWithWindows);
