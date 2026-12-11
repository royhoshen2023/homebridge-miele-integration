import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';

import { MieleApi } from '../../src/lib/miele/api.js';
import type { RawDevices } from '../../src/lib/miele/device.js';
import { MieleEventStream, SseParser } from '../../src/lib/miele/events.js';
import { FakeMiele, waitFor } from './fakeMiele.js';

describe('SseParser', () => {
  test('parses events split across chunks', () => {
    const p = new SseParser();
    assert.deepEqual(p.push('event: devi'), []);
    assert.deepEqual(p.push('ces\ndata: {"a":'), []);
    assert.deepEqual(p.push('1}\n'), []);
    assert.deepEqual(p.push('\nevent: ping\r\ndata: ping\r\n\r\n: comment\n\n'), [
      { event: 'devices', data: '{"a":1}' },
      { event: 'ping', data: 'ping' },
    ]);
  });

  test('joins multi-line data', () => {
    assert.deepEqual(new SseParser().push('data: a\ndata: b\n\n'), [{ event: 'message', data: 'a\nb' }]);
  });

  test('waits for the second half of a CRLF', () => {
    const p = new SseParser();
    assert.deepEqual(p.push('event: x\r'), []);
    assert.deepEqual(p.push('\ndata: 1\r\n\r\n'), [{ event: 'x', data: '1' }]);
  });
});

describe('MieleEventStream', () => {
  let fake: FakeMiele;
  let token: string;
  let stream: MieleEventStream;

  beforeEach(async () => {
    fake = new FakeMiele();
    await fake.start();
    token = 'access-1';
  });

  afterEach(async () => {
    stream?.stop();
    await fake.stop();
  });

  function makeStream(idleTimeoutMs = 5000) {
    const auth = {
      getAccessToken: async () => token,
      refresh: async () => {
        token = 'access-1';
        return token;
      },
    };
    const api = new MieleApi(auth, { fetchFn: fake.fetch });
    stream = new MieleEventStream(api, { initialBackoffMs: 20, maxBackoffMs: 100, idleTimeoutMs, random: () => 0 });
    return stream;
  }

  test('delivers device updates', async () => {
    const s = makeStream();
    const got: RawDevices[] = [];
    s.on('devices', d => got.push(d));
    s.start();
    await waitFor(() => fake.streamCount === 1, 3000, 'stream');
    fake.send('devices', { '000111222333': { state: { status: { value_raw: 7 } } } });
    fake.send('ping', 'ping');
    await waitFor(() => got.length === 1, 3000, 'event');
    assert.equal(got[0]['000111222333'].state.status.value_raw, 7);
  });

  test('reconnects after the server closes the stream, and says so', async () => {
    const s = makeStream();
    const connected: boolean[] = [];
    const drops: Error[] = [];
    s.on('connected', r => connected.push(r));
    s.on('disconnected', e => drops.push(e));
    s.start();
    await waitFor(() => fake.streamCount === 1, 3000, 'stream');
    fake.closeStreams();
    await waitFor(() => connected.length === 2, 3000, 'reconnect');
    assert.deepEqual(connected, [false, true]);
    assert.equal(drops.length, 1);
  });

  test('refreshes the token when the stream answers 401', async () => {
    token = 'expired';
    const s = makeStream();
    const connected: boolean[] = [];
    s.on('connected', r => connected.push(r));
    s.start();
    await waitFor(() => connected.length === 1, 3000, 'connect');
    assert.deepEqual(fake.requests.slice(0, 2), ['GET /v1/devices/all/events', 'GET /v1/devices/all/events']);
  });

  test('reopens a silent stream', async () => {
    const s = makeStream(150);
    const drops: Error[] = [];
    s.on('disconnected', e => drops.push(e));
    s.start();
    await waitFor(() => drops.length >= 1, 3000, 'idle timeout');
    assert.match(drops[0].message, /No data from the event stream/);
  });

  test('reports bad JSON and keeps going', async () => {
    const s = makeStream();
    const errors: Error[] = [];
    const got: RawDevices[] = [];
    s.on('error', e => errors.push(e));
    s.on('devices', d => got.push(d));
    s.start();
    await waitFor(() => fake.streamCount === 1, 3000, 'stream');
    for (const res of (fake as unknown as { streams: Set<import('node:http').ServerResponse> }).streams) {
      res.write('event: devices\ndata: {not json\n\n');
    }
    fake.send('devices', { a: {} });
    await waitFor(() => got.length === 1, 3000, 'event');
    assert.equal(errors.length, 1);
  });
});
