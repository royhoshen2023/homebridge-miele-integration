import { describe, test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import type { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { API, Logging, PlatformAccessory, PlatformConfig, Service, WithUUID } from 'homebridge';

import { saveTokens, tokenPath } from '../../src/lib/miele/auth.js';
import { MielePlatform } from '../../src/platform.js';
import { FakeMiele, waitFor } from './fakeMiele.js';

// Homebridge does not export its API class; load it by path, as Homebridge itself would.
const hbDist = new URL('../../../node_modules/homebridge/dist/', import.meta.url);
const { HomebridgeAPI } = await import(new URL('api.js', hbDist).href);
const { User } = await import(new URL('user.js', hbDist).href);

// Homebridge lets the storage path be set only once per process.
const dir = await mkdtemp(join(tmpdir(), 'pymiele-hb-'));
User.setStoragePath(dir);

function fakeLog() {
  const lines: { level: string; text: string }[] = [];
  const record = (level: string) => (...args: unknown[]) => {
    lines.push({ level, text: args.map(String).join(' ') });
  };
  const log = Object.assign(record('info'), {
    info: record('info'), warn: record('warn'), error: record('error'), debug: record('debug'),
    success: record('info'), log: record('info'), prefix: 'Miele',
  }) as unknown as Logging;
  return { log, lines };
}

describe('MielePlatform', () => {
  let fake: FakeMiele;
  let api: API & { emit(event: string): boolean };
  let accessories: Map<string, PlatformAccessory>;
  let logs: ReturnType<typeof fakeLog>;
  let config: PlatformConfig;

  beforeEach(async () => {
    fake = new FakeMiele();
    await fake.start();
    api = new HomebridgeAPI();
    accessories = new Map();
    (api as unknown as EventEmitter).on('registerPlatformAccessories', (list: PlatformAccessory[]) => {
      for (const a of list) {
        accessories.set(a.context.id, a);
      }
    });
    (api as unknown as EventEmitter).on('unregisterPlatformAccessories', (list: PlatformAccessory[]) => {
      for (const a of list) {
        accessories.delete(a.context.id);
      }
    });
    logs = fakeLog();
    config = { platform: 'MieleAppliances', clientId: 'cid', clientSecret: 'secret', apiBaseUrl: `${fake.url}/v1` };
  });

  afterEach(async () => {
    api.emit('shutdown');
    await fake.stop();
    await rm(join(dir, 'miele-integration'), { recursive: true, force: true });
  });

  const signIn = () => saveTokens(tokenPath(dir), {
    accessToken: 'access-1', refreshToken: 'refresh-1', expiresAt: Date.now() + 86400_000, clientId: 'cid', provider: 'miele-iot',
  });

  function value(accessory: PlatformAccessory, type: WithUUID<typeof Service>, subtype: string, characteristic: string) {
    const service = accessory.getServiceById(type, subtype);
    assert.ok(service, `${accessory.displayName} has ${subtype}`);
    return service.characteristics.find(c => c.displayName === characteristic)?.value;
  }

  test('waits for a sign-in without tokens', async () => {
    new MielePlatform(logs.log, config, api);
    api.emit('didFinishLaunching');
    await waitFor(() => logs.lines.some(l => /Not signed in to Miele/.test(l.text)), 3000, 'sign-in warning');
    assert.equal(accessories.size, 0);
  });

  test('shows every appliance and follows the event stream', async () => {
    await signIn();
    new MielePlatform(logs.log, config, api);
    api.emit('didFinishLaunching');
    await waitFor(() => accessories.size === 6, 3000, 'accessories');
    await waitFor(() => fake.streamCount === 1, 3000, 'event stream');
    const { Service } = api.hap;

    const washer = accessories.get('000111222333')!;
    assert.equal(washer.displayName, 'Laundry');
    assert.equal(value(washer, Service.Valve, 'program', 'Active'), 1);
    assert.equal(value(washer, Service.Valve, 'program', 'In Use'), 1);
    assert.equal(value(washer, Service.Valve, 'program', 'Remaining Duration'), 72 * 60);
    assert.equal(value(washer, Service.OccupancySensor, 'finished', 'Occupancy Detected'), 0);
    assert.equal(value(washer, Service.ContactSensor, 'door', 'Contact Sensor State'), 0);
    const active = washer.getServiceById(Service.Valve, 'program')!.getCharacteristic(api.hap.Characteristic.Active);
    assert.equal(active.props.perms.includes(api.hap.Perms.PAIRED_WRITE), false, 'monitor only');
    assert.equal(washer.getService(Service.AccessoryInformation)!.getCharacteristic(api.hap.Characteristic.Model).value, 'WWV980');

    const fridge = accessories.get('000444555666')!;
    assert.equal(value(fridge, Service.TemperatureSensor, 'zone-1', 'Current Temperature'), 4);
    assert.equal(value(fridge, Service.TemperatureSensor, 'zone-2', 'Current Temperature'), -18);
    assert.equal(fridge.getServiceById(Service.TemperatureSensor, 'zone-3'), undefined);
    assert.equal(fridge.getServiceById(Service.Valve, 'program'), undefined);
    assert.equal(value(fridge, Service.ContactSensor, 'door', 'Contact Sensor State'), 1);

    const oven = accessories.get('000777888999')!;
    assert.equal(value(oven, Service.TemperatureSensor, 'cavity', 'Current Temperature'), 175.5);
    assert.equal(value(oven, Service.TemperatureSensor, 'core', 'Current Temperature'), 22);

    const dishwasher = accessories.get('000123123123')!;
    assert.equal(value(dishwasher, Service.Valve, 'program', 'Active'), 0);

    const vacuum = accessories.get('000321321321')!;
    assert.equal(value(vacuum, Service.Battery, 'battery', 'Battery Level'), 15);
    assert.equal(value(vacuum, Service.Battery, 'battery', 'Status Low Battery'), 1);
    assert.equal(value(vacuum, Service.Valve, 'program', 'Status Fault'), 1);
    assert.equal(value(vacuum, Service.Valve, 'program', 'In Use'), 0);

    const hood = accessories.get('000654654654')!;
    assert.equal(value(hood, Service.Valve, 'program', 'Active'), 1);
    assert.equal(hood.getServiceById(Service.OccupancySensor, 'finished'), undefined);

    // The washing machine finishes.
    fake.send('devices', {
      '000111222333': { state: { status: { value_raw: 7, value_localized: 'Finished' }, remainingTime: [0, 0], signalDoor: false } },
    });
    await waitFor(() => value(washer, Service.OccupancySensor, 'finished', 'Occupancy Detected') === 1, 3000, 'finished');
    assert.equal(value(washer, Service.Valve, 'program', 'Active'), 0);
    assert.equal(value(washer, Service.Valve, 'program', 'Remaining Duration'), 0);
    assert.equal(washer.displayName, 'Laundry', 'a partial update keeps the name');
    assert.ok(logs.lines.some(l => l.text === 'Laundry: Finished, Cottons, Main wash'));
    assert.equal(logs.lines.filter(l => l.level === 'error').length, 0, JSON.stringify(logs.lines));
  });

  test('restores cached appliances and removes ones that are gone or excluded', async () => {
    await signIn();
    new MielePlatform(logs.log, config, api);
    api.emit('didFinishLaunching');
    await waitFor(() => accessories.size === 6, 3000, 'accessories');
    const cached = [...accessories.values()];
    api.emit('shutdown');

    const api2 = new HomebridgeAPI();
    const removed: string[] = [];
    const added: string[] = [];
    api2.on('unregisterPlatformAccessories', (list: PlatformAccessory[]) => removed.push(...list.map(a => a.context.id)));
    api2.on('registerPlatformAccessories', (list: PlatformAccessory[]) => added.push(...list.map(a => a.context.id)));
    delete fake.devices['000654654654'];
    const platform = new MielePlatform(logs.log, { ...config, exclude: ['000321321321'], finishedSensor: false }, api2);
    for (const a of cached) {
      platform.configureAccessory(a);
    }
    api2.emit('didFinishLaunching');
    await waitFor(() => removed.length === 2, 3000, 'removal');
    assert.deepEqual(removed.sort(), ['000321321321', '000654654654']);
    assert.deepEqual(added, [], 'cached accessories are not registered again');
    const washer = cached.find(a => a.context.id === '000111222333')!;
    assert.equal(washer.getServiceById(api2.hap.Service.OccupancySensor, 'finished'), undefined, 'turned-off sensor removed');
    api2.emit('shutdown');
  });

  test('asks for a new sign-in when Miele refuses the tokens', async () => {
    await saveTokens(tokenPath(dir), {
      accessToken: 'revoked', refreshToken: 'refused', expiresAt: Date.now() + 86400_000, clientId: 'cid', provider: 'miele-iot',
    });
    // Point the token endpoint at the fake as well.
    const realFetch = globalThis.fetch;
    globalThis.fetch = fake.fetch;
    try {
      new MielePlatform(logs.log, config, api);
      api.emit('didFinishLaunching');
      await waitFor(() => logs.lines.some(l => l.level === 'error' && /sign in with Miele again/.test(l.text)), 3000, 'reauth error');
      assert.equal(accessories.size, 0);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
