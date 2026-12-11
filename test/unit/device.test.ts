import { describe, test } from 'node:test';
import assert from 'node:assert/strict';

import {
  describeState, durationSeconds, mergeDevice, parseInfo, parseState, temperature, zonesWithReadings,
} from '../../src/lib/miele/device.js';
import { loadFixture } from './fakeMiele.js';

const devices = loadFixture();

describe('parseInfo', () => {
  test('uses the name from the Miele app, else the type', () => {
    assert.equal(parseInfo('000111222333', devices['000111222333']).name, 'Laundry');
    assert.equal(parseInfo('000444555666', devices['000444555666']).name, 'Fridge Freezer');
  });

  test('classifies appliances', () => {
    const kinds = Object.fromEntries(Object.entries(devices).map(([id, raw]) => [id, parseInfo(id, raw).kind]));
    assert.deepEqual(kinds, {
      '000111222333': 'program',
      '000444555666': 'cooling',
      '000777888999': 'program',
      '000123123123': 'program',
      '000321321321': 'program',
      '000654654654': 'onoff',
    });
    const oven = parseInfo('000777888999', devices['000777888999']);
    assert.equal(oven.hasCavityTemperature, true);
    assert.equal(oven.hasDoor, true);
    assert.equal(parseInfo('000321321321', devices['000321321321']).hasBattery, true);
  });

  test('copes with an empty device', () => {
    const info = parseInfo('x', {});
    assert.equal(info.name, 'Miele Appliance');
    assert.equal(info.kind, 'other');
  });
});

describe('parseState', () => {
  test('a running washing machine', () => {
    const s = parseState(devices['000111222333']);
    assert.equal(s.active, true);
    assert.equal(s.working, true);
    assert.equal(s.finished, false);
    assert.equal(s.remainingSeconds, 72 * 60);
    assert.equal(s.elapsedSeconds, 23 * 60);
    assert.equal(s.doorOpen, false);
    assert.deepEqual(s.temperatures, [null]);
    assert.equal(describeState(s), 'In use, Cottons, Main wash, 1h 12m left');
  });

  test('a fridge freezer with an open door', () => {
    const s = parseState(devices['000444555666']);
    assert.deepEqual(s.temperatures, [4, -18, null]);
    assert.deepEqual(zonesWithReadings(s), [1, 2]);
    assert.equal(s.doorOpen, true);
  });

  test('an oven with the food probe in', () => {
    const s = parseState(devices['000777888999']);
    assert.equal(s.temperatures[0], 175.5);
    assert.equal(s.coreTemperature, 22);
  });

  test('an offline dishwasher', () => {
    const s = parseState(devices['000123123123']);
    assert.equal(s.connected, false);
    assert.equal(s.active, false);
    assert.equal(s.doorOpen, null);
  });

  test('a paused vacuum with a failure and a low battery', () => {
    const s = parseState(devices['000321321321']);
    assert.equal(s.active, true);
    assert.equal(s.working, false);
    assert.equal(s.failure, true);
    assert.equal(s.batteryLevel, 15);
  });

  test('a finished program', () => {
    const raw = structuredClone(devices['000111222333']);
    raw.state.status = { value_raw: 7, value_localized: 'Finished' };
    const s = parseState(raw);
    assert.equal(s.finished, true);
    assert.equal(s.active, false);
  });
});

describe('helpers', () => {
  test('durationSeconds', () => {
    assert.equal(durationSeconds([2, 5]), 2 * 3600 + 5 * 60);
    assert.equal(durationSeconds([]), 0);
    assert.equal(durationSeconds(null), 0);
  });

  test('temperature ignores the no-reading values', () => {
    assert.equal(temperature({ value_raw: -32768 }), null);
    assert.equal(temperature({ value_raw: -32766 }), null);
    assert.equal(temperature({ value_raw: -3276800 }), null);
    assert.equal(temperature({ value_raw: -1850 }), -18.5);
    assert.equal(temperature({ value_raw: null }), null);
  });

  test('mergeDevice keeps fields an update leaves out', () => {
    const merged = mergeDevice({ ident: { deviceName: 'A', type: 1 }, state: { a: 1, b: 2 } }, { state: { b: 3 } });
    assert.deepEqual(merged, { ident: { deviceName: 'A', type: 1 }, state: { a: 1, b: 3 } });
  });
});
