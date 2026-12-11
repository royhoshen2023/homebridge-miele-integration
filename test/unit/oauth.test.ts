import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';

import { buildAuthorizeUrl, exchangeCode, extractCode, MieleAuthError, refreshTokens } from '../../src/lib/miele/oauth.js';
import { FakeMiele } from './fakeMiele.js';

describe('buildAuthorizeUrl', () => {
  test('current provider asks for the third-party scopes', () => {
    const url = new URL(buildAuthorizeUrl({ clientId: 'cid', provider: 'miele-iot', redirectUri: 'https://localhost/cb', state: 's1' }));
    assert.equal(url.origin, 'https://auth.domestic.miele-iot.com');
    assert.equal(url.searchParams.get('client_id'), 'cid');
    assert.equal(url.searchParams.get('response_type'), 'code');
    assert.equal(url.searchParams.get('redirect_uri'), 'https://localhost/cb');
    assert.equal(url.searchParams.get('state'), 's1');
    assert.equal(url.searchParams.get('scope'), 'openid mcs_thirdparty_read mcs_thirdparty_write mcs_thirdparty_media');
  });

  test('legacy provider sends no scope', () => {
    const url = new URL(buildAuthorizeUrl({ clientId: 'cid', provider: 'legacy', redirectUri: 'https://localhost/cb', state: 's' }));
    assert.equal(url.href.startsWith('https://api.mcs3.miele.com/thirdparty/login?'), true);
    assert.equal(url.searchParams.has('scope'), false);
  });
});

describe('extractCode', () => {
  test('from the whole redirect address', () => {
    assert.equal(extractCode('https://localhost/miele-callback?code=abc123&state=s1', 's1'), 'abc123');
  });
  test('a bare code', () => {
    assert.equal(extractCode('  abc123 '), 'abc123');
  });
  test('rejects a state mismatch', () => {
    assert.throws(() => extractCode('https://localhost/cb?code=a&state=other', 's1'), MieleAuthError);
  });
  test('reports an error from Miele', () => {
    assert.throws(() => extractCode('https://localhost/cb?error=access_denied&error_description=No'), /access_denied \(No\)/);
  });
  test('rejects an address without a code', () => {
    assert.throws(() => extractCode('https://localhost/cb?state=s1'), /no "code"/);
  });
});

describe('token requests', () => {
  const fake = new FakeMiele();
  const creds = { clientId: 'cid', clientSecret: 'secret', provider: 'miele-iot' as const };
  before(() => fake.start());
  after(() => fake.stop());

  test('exchanges a code', async () => {
    const tokens = await exchangeCode(creds, 'good-code', 'https://localhost/cb', fake.fetch, () => 1000);
    assert.match(tokens.accessToken, /^access-/);
    assert.match(tokens.refreshToken, /^refresh-/);
    assert.equal(tokens.expiresAt, 1000 + 86400_000);
    const sent = fake.tokenRequests.at(-1)!;
    assert.equal(sent.get('grant_type'), 'authorization_code');
    assert.equal(sent.get('client_secret'), 'secret');
    assert.equal(sent.get('redirect_uri'), 'https://localhost/cb');
  });

  test('a refused code needs a new sign-in', async () => {
    await assert.rejects(exchangeCode(creds, 'bad', 'https://localhost/cb', fake.fetch),
      (e: MieleAuthError) => e.reauthRequired && /invalid_grant|not active/.test(e.message));
  });

  test('refreshes', async () => {
    const tokens = await refreshTokens(creds, 'refresh-1', fake.fetch);
    assert.match(tokens.accessToken, /^access-/);
    assert.equal(fake.tokenRequests.at(-1)!.get('grant_type'), 'refresh_token');
  });

  test('a network failure is not a reason to sign in again', async () => {
    const failing: typeof fetch = async () => {
      throw new Error('ECONNRESET');
    };
    await assert.rejects(refreshTokens(creds, 'refresh-1', failing), (e: MieleAuthError) => !e.reauthRequired);
  });
});
