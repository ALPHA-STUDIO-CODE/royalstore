// SPIKE CODE: throwaway, never merged (step 4).
import type { Request, Response } from 'express';
import { Client } from 'pg';

import { withRetry } from '../db/withRetry.js';
import { describeError, instanceUptimeSeconds, round1 } from './shared.js';
import type { DescribedError } from './shared.js';

const CONNECT_TIMEOUT_MS = 10_000;

interface AttemptLog {
  ok: boolean;
  connectMs: number | undefined;
  totalMs: number;
  error: DescribedError | undefined;
}

/**
 * GET /api/spike/db?via=pooled|direct&retry=on|off
 * Opens a brand-new connection (so Neon's wake-up is included), runs SELECT 1 and reports the
 * timing of every attempt. With retry=on it uses the real withRetry from step 3.
 */
export async function dbProbe(req: Request, res: Response): Promise<void> {
  const via = req.query.via === 'direct' ? 'direct' : 'pooled';
  const useRetry = req.query.retry === 'on';
  const connectionString = via === 'direct' ? process.env.DIRECT_URL : process.env.DATABASE_URL;

  if (!connectionString) {
    res
      .status(500)
      .json({ error: `${via === 'direct' ? 'DIRECT_URL' : 'DATABASE_URL'} is not set` });
    return;
  }

  const attempts: AttemptLog[] = [];

  const probe = async (): Promise<void> => {
    const startedAt = performance.now();
    const client = new Client({ connectionString, connectionTimeoutMillis: CONNECT_TIMEOUT_MS });
    let connectMs: number | undefined;

    try {
      await client.connect();
      connectMs = round1(performance.now() - startedAt);
      await client.query('SELECT 1');
      attempts.push({
        ok: true,
        connectMs,
        totalMs: round1(performance.now() - startedAt),
        error: undefined,
      });
    } catch (error: unknown) {
      attempts.push({
        ok: false,
        connectMs,
        totalMs: round1(performance.now() - startedAt),
        error: describeError(error),
      });
      throw error;
    } finally {
      await client.end().catch(() => undefined);
    }
  };

  const startedAt = performance.now();
  let outcome: 'ok' | 'failed' = 'ok';
  try {
    await (useRetry ? withRetry(probe) : probe());
  } catch {
    outcome = 'failed';
  }

  res.json({
    via,
    retry: useRetry ? 'on' : 'off',
    outcome,
    totalMs: round1(performance.now() - startedAt),
    attempts,
    instanceUptimeS: instanceUptimeSeconds(),
  });
}
