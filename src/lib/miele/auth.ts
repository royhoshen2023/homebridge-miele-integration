/**
 * Keeps a valid access token: loads the tokens saved by the sign-in in the plugin
 * settings, refreshes them before they expire, and saves the refreshed ones.
 */

import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

import type { AuthProvider } from './const.js';
import { ClientCredentials, FetchFn, MieleAuthError, TokenSet, refreshTokens } from './oauth.js';

/** What the token file holds. */
export interface StoredTokens extends TokenSet {
  clientId: string;
  provider: AuthProvider;
  savedAt: string;
}

/** Path of the token file, inside the Homebridge storage folder. */
export function tokenPath(storagePath: string): string {
  return join(storagePath, 'miele-integration', 'tokens.json');
}

export async function loadTokens(path: string): Promise<StoredTokens | null> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return null;
    }
    throw error;
  }
  const json = JSON.parse(text);
  if (typeof json?.accessToken !== 'string' || typeof json?.refreshToken !== 'string') {
    return null;
  }
  return json as StoredTokens;
}

/** Writes the tokens readable by the owner only, through a temporary file so a crash never leaves half a file. */
export async function saveTokens(path: string, tokens: Omit<StoredTokens, 'savedAt'>): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const tmp = `${path}.${process.pid}.tmp`;
  const stored: StoredTokens = { ...tokens, savedAt: new Date().toISOString() };
  await writeFile(tmp, JSON.stringify(stored, null, 2), { mode: 0o600 });
  await rename(tmp, path);
}

/** Refresh this long before the access token expires. */
const REFRESH_MARGIN_MS = 5 * 60_000;

export class MieleAuth {
  private tokens: StoredTokens | null = null;
  private refreshing: Promise<string> | null = null;
  /** A refresh token Miele refused; ignored on disk until the user signs in again. */
  private rejected: string | null = null;

  constructor(
    private readonly creds: ClientCredentials,
    private readonly path: string,
    private readonly fetchFn: FetchFn = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  /** Loads the saved tokens. Returns false when there are none for this client ID. */
  async load(): Promise<boolean> {
    const tokens = await loadTokens(this.path);
    if (!tokens) {
      return false;
    }
    if (tokens.clientId && tokens.clientId !== this.creds.clientId) {
      return false;
    }
    if (tokens.refreshToken === this.rejected) {
      return false;
    }
    this.tokens = tokens;
    return true;
  }

  get signedIn(): boolean {
    return this.tokens !== null;
  }

  /** A valid access token, refreshed first when it is about to expire. */
  async getAccessToken(): Promise<string> {
    if (!this.tokens) {
      throw new MieleAuthError('Not signed in to Miele', true);
    }
    if (this.tokens.expiresAt - this.now() > REFRESH_MARGIN_MS) {
      return this.tokens.accessToken;
    }
    return this.refresh();
  }

  /** Refreshes now, e.g. after the API answered 401. Concurrent callers share one refresh. */
  refresh(): Promise<string> {
    if (!this.refreshing) {
      this.refreshing = this.doRefresh().finally(() => {
        this.refreshing = null;
      });
    }
    return this.refreshing;
  }

  private async doRefresh(): Promise<string> {
    if (!this.tokens) {
      throw new MieleAuthError('Not signed in to Miele', true);
    }
    // The sign-in in the settings may have saved newer tokens since we loaded ours.
    const onDisk = await loadTokens(this.path).catch(() => null);
    if (onDisk && onDisk.refreshToken !== this.tokens.refreshToken && onDisk.clientId === this.creds.clientId) {
      this.tokens = onDisk;
      if (onDisk.expiresAt - this.now() > REFRESH_MARGIN_MS) {
        return onDisk.accessToken;
      }
    }
    let fresh: TokenSet;
    try {
      fresh = await refreshTokens(this.creds, this.tokens.refreshToken, this.fetchFn, this.now);
    } catch (error) {
      if (error instanceof MieleAuthError && error.reauthRequired) {
        this.rejected = this.tokens.refreshToken;
        this.tokens = null;
      }
      throw error;
    }
    this.tokens = { ...fresh, clientId: this.creds.clientId, provider: this.creds.provider, savedAt: '' };
    await saveTokens(this.path, { ...fresh, clientId: this.creds.clientId, provider: this.creds.provider });
    return fresh.accessToken;
  }
}
