/**
 * A small stand-in for the Miele cloud: the token endpoint, GET /v1/devices and the
 * /v1/devices/all/events stream. Tests point the plugin at it with fetchFn or apiBaseUrl.
 */

import { readFileSync } from 'node:fs';
import { createServer, IncomingMessage, Server, ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';

import type { RawDevices } from '../../src/lib/miele/device.js';

/** The real fetch, kept in case a test replaces the global one with FakeMiele.fetch. */
const realFetch = globalThis.fetch;

export function loadFixture(): RawDevices {
  const path = fileURLToPath(new URL('../../../test/fixtures/devices.json', import.meta.url));
  return JSON.parse(readFileSync(path, 'utf8'));
}

export class FakeMiele {
  devices: RawDevices = loadFixture();
  /** Access tokens the API accepts. */
  validTokens = new Set<string>(['access-1']);
  /** Refresh tokens the token endpoint accepts. */
  validRefresh = new Set<string>(['refresh-1']);
  tokenCounter = 1;
  requests: string[] = [];
  tokenRequests: URLSearchParams[] = [];
  private streams = new Set<ServerResponse>();
  private server: Server | null = null;
  url = '';

  async start(): Promise<void> {
    this.server = createServer((req, res) => {
      this.handle(req, res).catch(error => {
        res.writeHead(500).end(String(error));
      });
    });
    await new Promise<void>(resolve => this.server!.listen(0, '127.0.0.1', resolve));
    this.url = `http://127.0.0.1:${(this.server!.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    this.closeStreams();
    await new Promise<void>(resolve => this.server?.close(() => resolve()) ?? resolve());
    this.server?.closeAllConnections();
  }

  get streamCount(): number {
    return this.streams.size;
  }

  /** Sends one SSE event to every open stream. */
  send(event: string, data: unknown): void {
    for (const res of this.streams) {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    }
  }

  closeStreams(): void {
    for (const res of this.streams) {
      res.end();
    }
    this.streams.clear();
  }

  /** A fetch that sends Miele token URLs here too. */
  fetch: typeof fetch = (input, init) => {
    const url = new URL(String(input));
    if (url.pathname.endsWith('/token')) {
      return realFetch(`${this.url}/token`, init);
    }
    return realFetch(`${this.url}${url.pathname}${url.search}`, init);
  };

  private authorized(req: IncomingMessage): boolean {
    const token = (req.headers.authorization ?? '').replace(/^Bearer /, '');
    return this.validTokens.has(token);
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = new URL(req.url ?? '/', 'http://x');
    this.requests.push(`${req.method} ${url.pathname}`);
    if (url.pathname === '/token' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
      }
      const params = new URLSearchParams(body);
      this.tokenRequests.push(params);
      const ok = params.get('grant_type') === 'authorization_code'
        ? params.get('code') === 'good-code'
        : this.validRefresh.has(params.get('refresh_token') ?? '');
      if (!ok) {
        res.writeHead(400, { 'Content-Type': 'application/json' })
          .end(JSON.stringify({ error: 'invalid_grant', error_description: 'Token is not active' }));
        return;
      }
      this.tokenCounter++;
      const access = `access-${this.tokenCounter}`;
      const refresh = `refresh-${this.tokenCounter}`;
      this.validTokens.add(access);
      this.validRefresh.add(refresh);
      res.writeHead(200, { 'Content-Type': 'application/json' })
        .end(JSON.stringify({ access_token: access, refresh_token: refresh, expires_in: 86400, token_type: 'Bearer' }));
      return;
    }
    if (!this.authorized(req)) {
      res.writeHead(401, { 'Content-Type': 'application/json' }).end('{"message":"Unauthorized"}');
      return;
    }
    if (url.pathname === '/v1/devices') {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(this.devices));
      return;
    }
    if (url.pathname === '/v1/devices/all/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.flushHeaders();
      res.write('event: ping\ndata: ping\n\n');
      this.streams.add(res);
      res.on('close', () => this.streams.delete(res));
      return;
    }
    res.writeHead(404).end();
  }
}

export async function waitFor(check: () => boolean, timeoutMs = 3000, what = 'condition'): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) {
      throw new Error(`Timed out waiting for ${what}`);
    }
    await new Promise(r => setTimeout(r, 10));
  }
}
