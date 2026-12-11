import { describe, test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { ChildProcess, fork } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { loadTokens, tokenPath } from '../../src/lib/miele/auth.js';
import { FakeMiele } from './fakeMiele.js';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const serverPath = join(root, 'homebridge-ui', 'server.js');
const built = existsSync(join(root, 'dist', 'lib', 'miele', 'oauth.js'));

describe('settings page server', { skip: !built && 'run npm run build first' }, () => {
  let child: ChildProcess;
  let dir: string;
  let fake: FakeMiele;
  let nextId = 1;
  const pending = new Map<number, (payload: { success: boolean; data: unknown }) => void>();

  before(async () => {
    dir = await mkdtemp(join(tmpdir(), 'pymiele-ui-'));
    fake = new FakeMiele();
    await fake.start();
    child = fork(serverPath, [], {
      env: { ...process.env, HOMEBRIDGE_STORAGE_PATH: dir, FAKE_MIELE_URL: fake.url },
      execArgv: ['--import', fileURLToPath(new URL('./fetchRedirect.js', import.meta.url))],
      stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    });
    child.on('message', (message: { action: string; payload: { requestId: number; success: boolean; data: unknown } }) => {
      if (message?.action === 'response') {
        pending.get(message.payload.requestId)?.(message.payload);
      }
    });
    await new Promise<void>(resolve => child.on('message', (m: { action: string }) => m?.action === 'ready' && resolve()));
  });

  after(async () => {
    child?.kill();
    await fake.stop();
    await rm(dir, { recursive: true, force: true });
  });

  function request(path: string, body: unknown): Promise<{ success: boolean; data: unknown }> {
    const requestId = nextId++;
    return new Promise(resolve => {
      pending.set(requestId, resolve);
      child.send({ action: 'request', requestId, path, body });
    });
  }

  const config = { clientId: 'cid', clientSecret: 'secret' };

  test('signs in and lists the appliances', async () => {
    assert.deepEqual((await request('/status', config)).data, { signedIn: false, savedAt: null });

    const start = await request('/start', config);
    assert.equal(start.success, true);
    const url = new URL((start.data as { url: string }).url);
    assert.equal(url.searchParams.get('redirect_uri'), 'https://localhost/miele-callback');
    const state = url.searchParams.get('state');

    const wrong = await request('/finish', { ...config, pasted: 'https://localhost/miele-callback?code=good-code&state=nope' });
    assert.equal(wrong.success, false);
    assert.match((wrong.data as { message: string }).message, /does not match/);

    const finish = await request('/finish', { ...config, pasted: `https://localhost/miele-callback?code=good-code&state=${state}` });
    assert.equal(finish.success, true, JSON.stringify(finish.data));
    const appliances = (finish.data as { appliances: { id: string; name: string }[] }).appliances;
    assert.equal(appliances.length, 6);
    assert.ok(appliances.some(a => a.name === 'Laundry'));

    const saved = await loadTokens(tokenPath(dir));
    assert.equal(saved?.clientId, 'cid');
    assert.match(saved?.refreshToken ?? '', /^refresh-/);
    assert.equal(((await request('/status', config)).data as { signedIn: boolean }).signedIn, true);
  });

  test('needs a client ID', async () => {
    const res = await request('/start', {});
    assert.equal(res.success, false);
  });
});
