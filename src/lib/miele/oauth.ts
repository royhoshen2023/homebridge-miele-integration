/**
 * OAuth2 authorization-code flow against Miele's providers.
 *
 * Shared by the plugin (to refresh tokens) and the Homebridge UI server (to sign in),
 * so it must not depend on Homebridge.
 */

import { randomBytes } from 'node:crypto';

import { AuthProvider, OAUTH_ENDPOINTS, REQUEST_TIMEOUT_MS } from './const.js';

export type FetchFn = typeof fetch;

export interface TokenSet {
  accessToken: string;
  refreshToken: string;
  /** Epoch milliseconds when the access token expires. */
  expiresAt: number;
}

export class MieleAuthError extends Error {
  /** True when the user must sign in again (the refresh token was refused). */
  constructor(message: string, readonly reauthRequired: boolean) {
    super(message);
    this.name = 'MieleAuthError';
  }
}

export interface ClientCredentials {
  clientId: string;
  clientSecret: string;
  provider: AuthProvider;
}

export function newState(): string {
  return randomBytes(16).toString('hex');
}

export function buildAuthorizeUrl(opts: {
  clientId: string;
  provider: AuthProvider;
  redirectUri: string;
  state: string;
}): string {
  const endpoints = OAUTH_ENDPOINTS[opts.provider];
  const url = new URL(endpoints.authorize);
  url.searchParams.set('client_id', opts.clientId);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('redirect_uri', opts.redirectUri);
  url.searchParams.set('state', opts.state);
  if (endpoints.scope) {
    url.searchParams.set('scope', endpoints.scope);
  }
  return url.toString();
}

/**
 * Pulls the authorization code out of what the user pasted: either the whole address
 * Miele redirected the browser to, or the bare code.
 * Throws when the redirect carries an error or a state that does not match.
 */
export function extractCode(pasted: string, expectedState?: string): string {
  const text = pasted.trim();
  if (!text) {
    throw new MieleAuthError('Paste the address your browser was sent to after signing in.', true);
  }
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(text) && !text.includes('code=')) {
    return text;
  }
  let params: URLSearchParams;
  try {
    params = text.includes('://') ? new URL(text).searchParams : new URLSearchParams(text.replace(/^.*\?/, ''));
  } catch {
    throw new MieleAuthError('That does not look like the address Miele sent you to.', true);
  }
  const error = params.get('error');
  if (error) {
    const description = params.get('error_description');
    throw new MieleAuthError(`Miele refused the sign-in: ${error}${description ? ` (${description})` : ''}`, true);
  }
  const code = params.get('code');
  if (!code) {
    throw new MieleAuthError('The address has no "code" in it. Copy the whole address from the browser.', true);
  }
  const state = params.get('state');
  if (expectedState && state && state !== expectedState) {
    throw new MieleAuthError('The sign-in does not match this request. Start the sign-in again.', true);
  }
  return code;
}

async function tokenRequest(
  provider: AuthProvider,
  body: Record<string, string>,
  fetchFn: FetchFn,
  now: () => number,
): Promise<TokenSet> {
  let res: Response;
  try {
    res = await fetchFn(OAUTH_ENDPOINTS[provider].token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: new URLSearchParams(body).toString(),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    throw new MieleAuthError(`Could not reach Miele's sign-in server: ${(error as Error).message}`, false);
  }
  const text = await res.text();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let json: any = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    // not JSON; handled below
  }
  if (!res.ok) {
    const reason = json.error_description || json.error || json.message || text.slice(0, 200) || res.statusText;
    // 400/401 mean the code, refresh token or client credentials were refused; anything else is transient.
    throw new MieleAuthError(`Miele token request failed (${res.status}): ${reason}`, res.status === 400 || res.status === 401);
  }
  if (typeof json.access_token !== 'string') {
    throw new MieleAuthError('Miele token response has no access token', false);
  }
  const expiresIn = Number(json.expires_in) > 0 ? Number(json.expires_in) : 3600;
  return {
    accessToken: json.access_token,
    // Keep the previous refresh token when the server does not rotate it.
    refreshToken: typeof json.refresh_token === 'string' ? json.refresh_token : (body.refresh_token ?? ''),
    expiresAt: now() + expiresIn * 1000,
  };
}

export function exchangeCode(
  creds: ClientCredentials,
  code: string,
  redirectUri: string,
  fetchFn: FetchFn = fetch,
  now: () => number = Date.now,
): Promise<TokenSet> {
  return tokenRequest(creds.provider, {
    grant_type: 'authorization_code',
    client_id: creds.clientId,
    client_secret: creds.clientSecret,
    code,
    redirect_uri: redirectUri,
  }, fetchFn, now);
}

export function refreshTokens(
  creds: ClientCredentials,
  refreshToken: string,
  fetchFn: FetchFn = fetch,
  now: () => number = Date.now,
): Promise<TokenSet> {
  return tokenRequest(creds.provider, {
    grant_type: 'refresh_token',
    client_id: creds.clientId,
    client_secret: creds.clientSecret,
    refresh_token: refreshToken,
  }, fetchFn, now);
}
