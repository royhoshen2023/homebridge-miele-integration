/**
 * Turns the Miele API's device JSON into the values the HomeKit accessories need.
 *
 * Field names and rules follow pymiele's MieleDevice model and Home Assistant's
 * Miele sensors. Every field is optional: appliances leave out what they do not have.
 */

import {
  APPLIANCE_TYPE_NAMES, ApplianceType, COOLING_APPLIANCES, DOOR_APPLIANCES, HEATING_APPLIANCES,
  NO_TEMPERATURE, ON_OFF_APPLIANCES, PROGRAM_APPLIANCES, StateStatus,
} from './const.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
/** A device object as the API returns it, one value of the GET /devices map. */
export type RawDevice = Record<string, any>;
/** The GET /devices response, and the data of an SSE `devices` event: serial -> device. */
export type RawDevices = Record<string, RawDevice>;

/** What kind of HomeKit accessory an appliance becomes. */
export type ApplianceKind = 'program' | 'onoff' | 'cooling' | 'other';

export interface ApplianceInfo {
  /** The serial (fab) number, which is also the key of the devices map. */
  id: string;
  /** The name the user gave it in the Miele app, else its type, e.g. "Washing Machine". */
  name: string;
  type: number;
  typeName: string;
  kind: ApplianceKind;
  model: string;
  firmware: string;
  hasDoor: boolean;
  hasCavityTemperature: boolean;
  hasBattery: boolean;
}

export interface ApplianceState {
  status: number;
  statusText: string;
  programName: string;
  phaseText: string;
  /** False when the appliance is offline (status 255). */
  connected: boolean;
  /** A program is underway: in use, paused, rinse hold or self-cleaning. */
  active: boolean;
  /** The appliance is working right now (in use or self-cleaning). Paused is active but not working. */
  working: boolean;
  /** The program has ended and the appliance has not yet been opened or switched off. */
  finished: boolean;
  /** The appliance reports a failure. */
  failure: boolean;
  /** The appliance has a notification for the user (detergent low, filter, and so on). */
  notification: boolean;
  /** True when the door is open, null when unknown. */
  doorOpen: boolean | null;
  remainingSeconds: number;
  elapsedSeconds: number;
  /** Zone temperatures in °C, null for a zone with no reading. */
  temperatures: (number | null)[];
  targetTemperatures: (number | null)[];
  coreTemperature: number | null;
  /** Percent, robot vacuums only. */
  batteryLevel: number | null;
}

const ACTIVE_STATUSES = new Set<number>([
  StateStatus.IN_USE, StateStatus.PAUSE, StateStatus.RINSE_HOLD, StateStatus.AUTOCLEANING,
]);
const WORKING_STATUSES = new Set<number>([StateStatus.IN_USE, StateStatus.AUTOCLEANING]);

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** `[hours, minutes]` to seconds, as Home Assistant's _convert_duration does in minutes. */
export function durationSeconds(value: unknown): number {
  if (!Array.isArray(value) || value.length < 2) {
    return 0;
  }
  const hours = num(value[0]) ?? 0;
  const minutes = num(value[1]) ?? 0;
  return Math.max(0, hours * 3600 + minutes * 60);
}

/** One temperature object (`value_raw` in hundredths of °C) to °C, or null when there is no reading. */
export function temperature(value: unknown): number | null {
  const raw = num((value as RawDevice | null)?.value_raw);
  if (raw === null) {
    return null;
  }
  const celsius = raw / 100;
  if (NO_TEMPERATURE.includes(celsius) || NO_TEMPERATURE.includes(raw)) {
    return null;
  }
  return celsius;
}

function temperatures(value: unknown): (number | null)[] {
  return Array.isArray(value) ? value.map(temperature) : [];
}

export function applianceKind(type: number): ApplianceKind {
  if (PROGRAM_APPLIANCES.has(type)) {
    return 'program';
  }
  if (ON_OFF_APPLIANCES.has(type)) {
    return 'onoff';
  }
  if (COOLING_APPLIANCES.has(type)) {
    return 'cooling';
  }
  return 'other';
}

export function parseInfo(id: string, raw: RawDevice): ApplianceInfo {
  const ident = raw?.ident ?? {};
  const type = num(ident.type?.value_raw) ?? 0;
  const typeName = APPLIANCE_TYPE_NAMES[type as ApplianceType] ?? (str(ident.type?.value_localized) || 'Miele Appliance');
  return {
    id,
    name: str(ident.deviceName) || typeName,
    type,
    typeName,
    kind: applianceKind(type),
    model: str(ident.deviceIdentLabel?.techType) || typeName,
    firmware: str(ident.xkmIdentLabel?.releaseVersion),
    hasDoor: DOOR_APPLIANCES.has(type),
    hasCavityTemperature: HEATING_APPLIANCES.has(type),
    hasBattery: type === ApplianceType.ROBOT_VACUUM_CLEANER,
  };
}

export function parseState(raw: RawDevice): ApplianceState {
  const state = raw?.state ?? {};
  const status = num(state.status?.value_raw) ?? StateStatus.RESERVED;
  const signalDoor = state.signalDoor;
  return {
    status,
    statusText: str(state.status?.value_localized),
    programName: str(state.ProgramID?.value_localized),
    phaseText: str(state.programPhase?.value_localized),
    connected: status !== StateStatus.NOT_CONNECTED,
    active: ACTIVE_STATUSES.has(status),
    working: WORKING_STATUSES.has(status),
    finished: status === StateStatus.PROGRAM_ENDED,
    failure: state.signalFailure === true || status === StateStatus.FAILURE,
    notification: state.signalInfo === true,
    doorOpen: typeof signalDoor === 'boolean' ? signalDoor : null,
    remainingSeconds: durationSeconds(state.remainingTime),
    elapsedSeconds: durationSeconds(state.elapsedTime),
    temperatures: temperatures(state.temperature),
    targetTemperatures: temperatures(state.targetTemperature),
    coreTemperature: temperatures(state.coreTemperature)[0] ?? null,
    batteryLevel: num(state.batteryLevel),
  };
}

/** Zone numbers (1-based) that have a temperature reading. */
export function zonesWithReadings(state: ApplianceState): number[] {
  return state.temperatures.flatMap((t, i) => (t === null ? [] : [i + 1]));
}

/** A one-line summary for the log, e.g. "In use, Cottons, Main wash, 1h 12m left". */
export function describeState(state: ApplianceState): string {
  const parts = [state.statusText || `status ${state.status}`];
  if (state.programName) {
    parts.push(state.programName);
  }
  if (state.phaseText) {
    parts.push(state.phaseText);
  }
  if (state.active && state.remainingSeconds > 0) {
    const h = Math.floor(state.remainingSeconds / 3600);
    const m = Math.round((state.remainingSeconds % 3600) / 60);
    parts.push(`${h ? `${h}h ` : ''}${m}m left`);
  }
  return parts.join(', ');
}

/** Merges an event update into the device we know, one level deep (ident, state). */
export function mergeDevice(previous: RawDevice | undefined, update: RawDevice): RawDevice {
  if (!previous) {
    return update;
  }
  const merged: RawDevice = { ...previous };
  for (const [key, value] of Object.entries(update)) {
    merged[key] = value && typeof value === 'object' && !Array.isArray(value) && previous[key] && typeof previous[key] === 'object'
      ? { ...previous[key], ...value }
      : value;
  }
  return merged;
}
