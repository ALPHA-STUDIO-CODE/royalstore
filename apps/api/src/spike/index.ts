// SPIKE CODE: throwaway, never merged (step 4).
import { Router } from 'express';

import { bcryptProbe } from './bcryptProbe.js';
import { blobProcess, blobToken } from './blobProbe.js';
import { dbProbe } from './dbProbe.js';
import { googleCallback, googleRedirectUri, googleStart } from './googleProbe.js';
import { instanceUptimeSeconds } from './shared.js';

export function createSpikeRouter(): Router {
  const router = Router();

  router.use((_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // Does no work at all: the browser's total time for it is network plus platform overhead.
  router.get('/noop', (_req, res) => {
    res.json({ ok: true, instanceUptimeS: instanceUptimeSeconds() });
  });

  router.get('/info', (req, res) => {
    res.json({
      host: req.get('x-forwarded-host') ?? req.get('host'),
      redirectUri: googleRedirectUri(req),
      vercelId: req.get('x-vercel-id'),
      vercelEnv: process.env.VERCEL_ENV,
      vercelRegion: process.env.VERCEL_REGION,
      nodeVersion: process.version,
      instanceUptimeS: instanceUptimeSeconds(),
      envSet: {
        DATABASE_URL: Boolean(process.env.DATABASE_URL),
        DIRECT_URL: Boolean(process.env.DIRECT_URL),
        BLOB_READ_WRITE_TOKEN: Boolean(process.env.BLOB_READ_WRITE_TOKEN),
        GOOGLE_CLIENT_ID: Boolean(process.env.GOOGLE_CLIENT_ID),
        GOOGLE_CLIENT_SECRET: Boolean(process.env.GOOGLE_CLIENT_SECRET),
      },
    });
  });

  router.get('/bcrypt', bcryptProbe);
  router.get('/db', dbProbe);
  router.post('/blob/token', blobToken);
  router.post('/blob/process', blobProcess);
  router.get('/google/start', googleStart);
  router.get('/google/callback', googleCallback);

  return router;
}
