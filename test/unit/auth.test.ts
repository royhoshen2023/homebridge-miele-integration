import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { MieleApi } from '../../src/lib/miele/api.js';
import { MieleAuth, loadTokens, saveTokens, tokenPath } from '../../src/lib/miele/auth.js';
import { MieleAuthError } from '../../src/lib/miele/oauth.js';
import { FakeMiele } from './fakeMiele.js';

const creds = { clientId: 'cid', clientSecret: 'secret', provider: 'miele-iot' as const };

describe('MieleAuth and MieleApi', () => {
  let dir: string;
  let path: string;
  let fake: FakeMiele;
  let now: number;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'pymiele-'));
    path = tokenPath(dir);
    fake = new FakeMiele();
    await fake.start();
    now = 1_000_000;
  });

  afterEach(async () => {
    await fake.stop();
    await rm(dir, { recursive: true, force: true });
  });

  const save = (accessToken: string, refreshToken: string, expiresAt: number, clientId = 'cid') =>
    saveTokens(path, { accessToken, refreshToken, expiresAt, clientId, provider: 'miele-iot' });

  test('not signed in without a token file', async () => {
    const auth = new MieleAuth(creds, path, fake.fetch, () => now);
    assert.equal(await auth.load(), false);
    await assert.rejects(auth.getAccessToken(), MieleAuthError);
  });

  test('ignores tokens saved for another client ID', async () => {
    await save('access-1', 'refresh-1', now + 3600_000, 'other');
    assert.equal(await new MieleAuth(creds, path, fake.fetch, () => now).load(), false);
  });

  test('saves tokens readable by the owner only', async () => {
    await save('access-1', 'refresh-1', now + 3600_000);
    assert.equal((await stat(path)).mode & 0o777, 0o600);
  });

  test('uses a valid token as is and refreshes one about to expire', async () => {
    await save('access-1', 'refresh-1', now + 3600_000);
    const auth = new MieleAuth(creds, path, fake.fetch, () => now);
    assert.equal(await auth.load(), true);
    assert.equal(await auth.getAccessToken(), 'access-1');
    assert.equal(fake.tokenRequests.length, 0);

    now += 3600_000 - 60_000;
    const [a, b] = await Promise.all([auth.getAccessToken(), auth.getAccessToken()]);
    assert.equal(a, 'access-2');
    assert.equal(b, 'access-2');
    assert.equal(fake.tokenRequests.length, 1, 'concurrent callers share one refresh');
    const saved = await loadTokens(path);
    assert.equal(saved?.refreshToken, 'refresh-2');
  });

  test('the API refreshes once after a 401', async () => {
    await save('revoked', 'refresh-1', now + 3600_000);
    const auth = new MieleAuth(creds, path, fake.fetch, () => now);
    await auth.load();
    const api = new MieleApi(auth, { fetchFn: fake.fetch, language: 'de' });
    const devices = await api.getDevices();
    assert.equal(Object.keys(devices).length, 6);
    assert.deepEqual(fake.requests.filter(r => r !== 'POST /token'), ['GET /v1/devices', 'GET /v1/devices']);
  });

  test('a refused refresh token needs a new sign-in, and is not reused', async () => {
    await save('revoked', 'revoked-refresh', now + 3600_000);
    const auth = new MieleAuth(creds, path, fake.fetch, () => now);
    await auth.load();
    const api = new MieleApi(auth, { fetchFn: fake.fetch });
    await assert.rejects(api.getDevices(), (e: MieleAuthError) => e.reauthRequired);
    assert.equal(await auth.load(), false, 'the same refused tokens are ignored');
    await save('access-1', 'refresh-1', now + 3600_000);
    assert.equal(await auth.load(), true, 'a new sign-in is picked up');
    assert.equal(Object.keys(await api.getDevices()).length, 6);
  });

  test('picks up tokens saved by a new sign-in instead of refreshing old ones', async () => {
    await save('revoked', 'old-refresh', now + 3600_000);
    const auth = new MieleAuth(creds, path, fake.fetch, () => now);
    await auth.load();
    await save('access-1', 'refresh-1', now + 3600_000);
    assert.equal(await auth.refresh(), 'access-1');
    assert.equal(fake.tokenRequests.length, 0);
  });
});
