/**
 * REST client for the Miele 3rd Party API, after pymiele's MieleAPI.
 */

import { MIELE_API, REQUEST_TIMEOUT_MS } from './const.js';
import type { RawDevices } from './device.js';
import type { FetchFn } from './oauth.js';

export interface TokenSource {
  getAccessToken(): Promise<string>;
  refresh(): Promise<string>;
}

export class MieleApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'MieleApiError';
  }
}

export interface MieleApiOptions {
  baseUrl?: string;
  /** Language for the `value_localized` texts, e.g. "en" or "de". */
  language?: string;
  userAgent?: string;
  fetchFn?: FetchFn;
}

export class MieleApi {
  readonly baseUrl: string;
  readonly language: string;
  readonly userAgent: string;
  readonly fetchFn: FetchFn;

  constructor(readonly auth: TokenSource, options: MieleApiOptions = {}) {
    this.baseUrl = (options.baseUrl ?? MIELE_API).replace(/\/+$/, '');
    this.language = options.language ?? 'en';
    this.userAgent = options.userAgent ?? 'homebridge-miele-integration';
    this.fetchFn = options.fetchFn ?? fetch;
  }

  /** Every appliance on the account, keyed by serial number. */
  async getDevices(): Promise<RawDevices> {
    const devices = await this.request('GET', '/devices');
    return devices && typeof devices === 'object' ? devices as RawDevices : {};
  }

  /** Which actions the appliance accepts right now. */
  getActions(serial: string): Promise<Record<string, unknown>> {
    return this.request('GET', `/devices/${encodeURIComponent(serial)}/actions`) as Promise<Record<string, unknown>>;
  }

  withLanguage(path: string): string {
    const url = new URL(`${this.baseUrl}${path}`);
    url.searchParams.set('language', this.language);
    return url.toString();
  }

  private async request(method: string, path: string, body?: unknown): Promise<unknown> {
    let res = await this.send(method, path, await this.auth.getAccessToken(), body);
    if (res.status === 401) {
      // The token may have been revoked or expired early: refresh once and retry.
      res = await this.send(method, path, await this.auth.refresh(), body);
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new MieleApiError(`${method} ${path} failed (${res.status}) ${text.slice(0, 200)}`.trim(), res.status);
    }
    if (res.status === 204) {
      return null;
    }
    const text = await res.text();
    return text ? JSON.parse(text) : null;
  }

  private send(method: string, path: string, token: string, body?: unknown): Promise<Response> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
      'User-Agent': this.userAgent,
    };
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    return this.fetchFn(this.withLanguage(path), {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  }
}
