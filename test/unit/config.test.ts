import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { PlatformConfig } from 'homebridge';

import { ConfigError, parseConfig } from '../../src/config.js';

const base = { platform: 'MieleAppliances', clientId: ' id ', clientSecret: 'secret' } as PlatformConfig;

describe('parseConfig', () => {
  test('defaults', () => {
    assert.deepEqual(parseConfig(base), {
      name: 'Miele', clientId: 'id', clientSecret: 'secret', provider: 'miele-iot', language: 'en',
      finishedSensor: true, doorSensor: true, ovenTemperature: true, refreshMinutes: 5, exclude: [], apiBaseUrl: undefined,
    });
  });

  test('requires the client credentials', () => {
    assert.throws(() => parseConfig({ platform: 'MieleAppliances' } as PlatformConfig), ConfigError);
    assert.throws(() => parseConfig({ ...base, clientSecret: '' }), ConfigError);
  });

  test('options', () => {
    const c = parseConfig({
      ...base, provider: 'legacy', language: 'de', finishedSensor: false, doorSensor: false, ovenTemperature: false,
      refreshMinutes: 500, exclude: ['a', ' ', 3, 'b '],
    });
    assert.equal(c.provider, 'legacy');
    assert.equal(c.language, 'de');
    assert.equal(c.finishedSensor, false);
    assert.equal(c.doorSensor, false);
    assert.equal(c.ovenTemperature, false);
    assert.equal(c.refreshMinutes, 60);
    assert.deepEqual(c.exclude, ['a', 'b']);
  });

  test('bad values fall back to defaults', () => {
    const c = parseConfig({ ...base, language: 'english', refreshMinutes: 0, provider: 'x' });
    assert.equal(c.language, 'en');
    assert.equal(c.refreshMinutes, 5);
    assert.equal(c.provider, 'miele-iot');
  });
});
