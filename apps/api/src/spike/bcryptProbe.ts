// SPIKE CODE: throwaway, never merged (step 4).
import type { Request, Response } from 'express';

import { describeError, instanceUptimeSeconds, round1 } from './shared.js';

const PASSWORD = 'correct horse battery staple 42';
const COST = 12;
const MAX_RUNS = 5;

interface Hasher {
  hash(password: string, rounds: number): Promise<string>;
  compare(password: string, hash: string): Promise<boolean>;
}

function isHasher(value: unknown): value is Hasher {
  return (
    typeof value === 'object' &&
    value !== null &&
    'hash' in value &&
    typeof value.hash === 'function' &&
    'compare' in value &&
    typeof value.compare === 'function'
  );
}

function pickHasher(moduleNamespace: unknown): Hasher {
  if (isHasher(moduleNamespace)) return moduleNamespace;
  if (
    typeof moduleNamespace === 'object' &&
    moduleNamespace !== null &&
    'default' in moduleNamespace &&
    isHasher(moduleNamespace.default)
  ) {
    return moduleNamespace.default;
  }
  throw new Error('The module does not expose hash and compare');
}

/** GET /api/spike/bcrypt?lib=native|js&runs=3: times bcrypt hash and compare at cost 12. */
export async function bcryptProbe(req: Request, res: Response): Promise<void> {
  const lib = req.query.lib === 'native' ? 'native' : 'js';
  const runs = Math.min(Math.max(Math.trunc(Number(req.query.runs)) || 3, 1), MAX_RUNS);
  const startedAt = performance.now();

  let hasher: Hasher;
  const loadStartedAt = performance.now();
  try {
    hasher = pickHasher(lib === 'native' ? await import('bcrypt') : await import('bcryptjs'));
  } catch (error: unknown) {
    res.json({ lib, loaded: false, error: describeError(error) });
    return;
  }
  const loadMs = round1(performance.now() - loadStartedAt);

  const timings: { hashMs: number; compareMs: number; matches: boolean }[] = [];
  for (let run = 0; run < runs; run += 1) {
    const hashStartedAt = performance.now();
    const hash = await hasher.hash(PASSWORD, COST);
    const hashMs = round1(performance.now() - hashStartedAt);

    const compareStartedAt = performance.now();
    const matches = await hasher.compare(PASSWORD, hash);
    const compareMs = round1(performance.now() - compareStartedAt);

    timings.push({ hashMs, compareMs, matches });
  }

  const average = (values: number[]): number =>
    round1(values.reduce((sum, value) => sum + value, 0) / values.length);

  res.json({
    lib,
    loaded: true,
    cost: COST,
    nodeVersion: process.version,
    loadMs,
    timings,
    averageHashMs: average(timings.map((timing) => timing.hashMs)),
    averageCompareMs: average(timings.map((timing) => timing.compareMs)),
    serverMs: round1(performance.now() - startedAt),
    instanceUptimeS: instanceUptimeSeconds(),
  });
}
