// SPIKE CODE: throwaway, never merged (step 4).
import { isConnectionError } from '../db/connectionErrors.js';

export const round1 = (value: number): number => Math.round(value * 10) / 10;

/** Seconds since this function instance started. A small number means a fresh (cold) instance. */
export function instanceUptimeSeconds(): number {
  return round1(process.uptime());
}

export interface DescribedError {
  name: string;
  message: string;
  code: string | undefined;
  recognizedAsConnectionError: boolean;
}

export function describeError(error: unknown): DescribedError {
  const isObject = typeof error === 'object' && error !== null;
  const code =
    isObject && 'code' in error && typeof error.code === 'string' ? error.code : undefined;

  return {
    name: error instanceof Error ? error.name : 'NonError',
    message: error instanceof Error ? error.message : String(error),
    code,
    recognizedAsConnectionError: isConnectionError(error),
  };
}
