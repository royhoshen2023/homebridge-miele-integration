import type { PlatformConfig } from 'homebridge';

import type { AuthProvider } from './lib/miele/const.js';

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

export interface MieleConfig {
  name: string;
  clientId: string;
  clientSecret: string;
  provider: AuthProvider;
  /** Language of the program and status texts Miele sends. */
  language: string;
  /** Show a "Finished" occupancy sensor that turns on when a program ends. */
  finishedSensor: boolean;
  /** Show a contact sensor for the door. */
  doorSensor: boolean;
  /** Show the oven cavity temperature. */
  ovenTemperature: boolean;
  /** Full refresh every this many minutes, on top of the live event stream. */
  refreshMinutes: number;
  /** Serial numbers to leave out of HomeKit. */
  exclude: string[];
  /** Development only: another API address, e.g. a local fake. */
  apiBaseUrl?: string;
}

const LANGUAGES = /^[a-z]{2}$/;

export function parseConfig(config: PlatformConfig): MieleConfig {
  const clientId = typeof config.clientId === 'string' ? config.clientId.trim() : '';
  const clientSecret = typeof config.clientSecret === 'string' ? config.clientSecret.trim() : '';
  if (!clientId || !clientSecret) {
    throw new ConfigError('clientId and clientSecret are required. Get them from Miele\'s developer site');
  }
  const provider: AuthProvider = config.provider === 'legacy' ? 'legacy' : 'miele-iot';
  const language = typeof config.language === 'string' && LANGUAGES.test(config.language) ? config.language : 'en';
  const refresh = Number(config.refreshMinutes);
  const refreshMinutes = Number.isFinite(refresh) && refresh >= 1 ? Math.min(Math.round(refresh), 60) : 5;
  const exclude = Array.isArray(config.exclude)
    ? config.exclude.filter((s): s is string => typeof s === 'string').map(s => s.trim()).filter(Boolean)
    : [];
  return {
    name: typeof config.name === 'string' && config.name.trim() ? config.name.trim() : 'Miele',
    clientId,
    clientSecret,
    provider,
    language,
    finishedSensor: config.finishedSensor !== false,
    doorSensor: config.doorSensor !== false,
    ovenTemperature: config.ovenTemperature !== false,
    refreshMinutes,
    exclude,
    apiBaseUrl: typeof config.apiBaseUrl === 'string' && config.apiBaseUrl ? config.apiBaseUrl : undefined,
  };
}
