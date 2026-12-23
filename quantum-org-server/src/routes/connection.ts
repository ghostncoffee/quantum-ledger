import { Request, Router } from 'express';
import { z } from 'zod';
import { getMemberAddress, memberServerUrl, reachesThisServer, setMemberAddress, toHttpsAddress } from '../lib/connection';
import { routeError } from '../lib/routeError';

const router = Router();

/** An HTTPS proxy that TRUST_PROXY doesn't name yet, judged by how this request got here. */
function untrustedProxy(req: Request): string | null {
  const address = req.socket.remoteAddress ?? '';
  if (!req.headers['x-forwarded-for'] || req.app.get('trust proxy fn')(address, 0)) return null;
  return address.replace(/^::ffff:/, '');
}

async function describe(req: Request) {
  const saved = await getMemberAddress();
  return {
    address: saved?.address ?? null,
    // Before anything is saved: someone who already comes through a proxy most likely has a domain name.
    ownCertificate: saved?.ownCertificate ?? !req.headers['x-forwarded-for'],
    serverUrl: await memberServerUrl(),
    untrustedProxy: untrustedProxy(req),
  };
}

// GET /connection: the address members use, and what is still missing
router.get('/', async (req, res) => {
  try {
    res.json(await describe(req));
  } catch (e: unknown) { routeError(res, e); }
});

const Body = z.object({ address: z.string().max(300), ownCertificate: z.boolean() });

// PATCH /connection: saves that address. `reachable` is null when the server can't tell by itself
router.patch('/', async (req, res) => {
  try {
    const body = Body.safeParse(req.body);
    const address = body.success ? toHttpsAddress(body.data.address, body.data.ownCertificate) : null;
    if (!body.success || !address) {
      res.status(400).json({ error: "That isn't an address. Enter something like 203.0.113.7 or org.example.com" });
      return;
    }
    const { ownCertificate } = body.data;
    await setMemberAddress({ address, ownCertificate });
    res.json({ ...await describe(req), reachable: ownCertificate ? null : await reachesThisServer(address) });
  } catch (e: unknown) { routeError(res, e); }
});

export default router;
