// SPIKE CODE: throwaway, never merged (step 4).
import { createHash, randomBytes } from 'node:crypto';

import type { Request, Response } from 'express';

import { describeError, round1 } from './shared.js';

const GOOGLE_AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_ISSUERS = ['https://accounts.google.com', 'accounts.google.com'];
const COOKIE_NAME = 'spike_oauth';
const COOKIE_PATH = '/api/spike';
const COOKIE_MAX_AGE_MS = 10 * 60 * 1000;

interface OauthCookie {
  state: string;
  nonce: string;
  verifier: string;
}

/** The address Google must be told about. It is built from the host the browser used. */
export function googleRedirectUri(req: Request): string {
  const host = (req.get('x-forwarded-host') ?? req.get('host') ?? 'localhost')
    .split(',')[0]
    ?.trim();
  const isLocal = host?.startsWith('localhost') || host?.startsWith('127.');
  return `${isLocal ? 'http' : 'https'}://${host}${COOKIE_PATH}/google/callback`;
}

function readCookie(req: Request): OauthCookie | undefined {
  const raw = req
    .get('cookie')
    ?.split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${COOKIE_NAME}=`));
  if (!raw) return undefined;

  try {
    const parsed: unknown = JSON.parse(decodeURIComponent(raw.slice(COOKIE_NAME.length + 1)));
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'state' in parsed &&
      typeof parsed.state === 'string' &&
      'nonce' in parsed &&
      typeof parsed.nonce === 'string' &&
      'verifier' in parsed &&
      typeof parsed.verifier === 'string'
    ) {
      return { state: parsed.state, nonce: parsed.nonce, verifier: parsed.verifier };
    }
  } catch {
    return undefined;
  }
  return undefined;
}

/** GET /api/spike/google/start: send the browser to Google with state, nonce and PKCE. */
export function googleStart(req: Request, res: Response): void {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  if (!clientId) {
    res.status(500).json({ error: 'GOOGLE_CLIENT_ID is not set for this environment' });
    return;
  }

  const state = randomBytes(16).toString('base64url');
  const nonce = randomBytes(16).toString('base64url');
  const verifier = randomBytes(32).toString('base64url');
  const challenge = createHash('sha256').update(verifier).digest('base64url');

  res.cookie(COOKIE_NAME, JSON.stringify({ state, nonce, verifier }), {
    httpOnly: true,
    secure: !googleRedirectUri(req).startsWith('http://'),
    sameSite: 'lax',
    path: COOKIE_PATH,
    maxAge: COOKIE_MAX_AGE_MS,
  });

  const query = new URLSearchParams({
    client_id: clientId,
    redirect_uri: googleRedirectUri(req),
    response_type: 'code',
    scope: 'openid email profile',
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    prompt: 'select_account',
  });
  res.redirect(`${GOOGLE_AUTH_URL}?${query.toString()}`);
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : undefined;
}

function decodeIdToken(idToken: string): Record<string, unknown> | undefined {
  const payload = idToken.split('.')[1];
  if (!payload) return undefined;
  return asRecord(JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')));
}

/** GET /api/spike/google/callback: exchange the code, check the ID token, show what came back. */
export async function googleCallback(req: Request, res: Response): Promise<void> {
  const startedAt = performance.now();
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const redirectUri = googleRedirectUri(req);
  const cookie = readCookie(req);
  const { code, state, error } = req.query;

  res.clearCookie(COOKIE_NAME, { path: COOKIE_PATH });

  if (typeof error === 'string') {
    res.json({ ok: false, step: 'google returned an error', error, redirectUri });
    return;
  }
  if (!clientId || !clientSecret || typeof code !== 'string') {
    res.status(400).json({ ok: false, step: 'missing client settings or code', redirectUri });
    return;
  }
  if (!cookie || cookie.state !== state) {
    res.status(400).json({ ok: false, step: 'state check failed', stateOk: false, redirectUri });
    return;
  }

  try {
    const exchangeStartedAt = performance.now();
    const tokenResponse = await fetch(GOOGLE_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri,
        grant_type: 'authorization_code',
        code_verifier: cookie.verifier,
      }),
    });
    const tokens = asRecord(await tokenResponse.json());
    const tokenExchangeMs = round1(performance.now() - exchangeStartedAt);

    const idToken = typeof tokens?.id_token === 'string' ? tokens.id_token : undefined;
    if (!idToken) {
      res.json({
        ok: false,
        step: 'token exchange failed',
        status: tokenResponse.status,
        tokens,
        redirectUri,
      });
      return;
    }

    const claims = decodeIdToken(idToken);
    const sub = typeof claims?.sub === 'string' ? claims.sub : '';
    res.json({
      ok: true,
      redirectUri,
      stateOk: true,
      tokenExchangeMs,
      checks: {
        issuerOk: typeof claims?.iss === 'string' && GOOGLE_ISSUERS.includes(claims.iss),
        audienceOk: claims?.aud === clientId,
        notExpired: typeof claims?.exp === 'number' && claims.exp * 1000 > Date.now(),
        nonceOk: claims?.nonce === cookie.nonce,
        emailVerified: claims?.email_verified === true,
      },
      claims: {
        sub: `${sub.slice(0, 6)}...`,
        email: claims?.email,
        name: claims?.name,
      },
      serverMs: round1(performance.now() - startedAt),
    });
  } catch (caught: unknown) {
    res
      .status(500)
      .json({ ok: false, step: 'unexpected error', error: describeError(caught), redirectUri });
  }
}
