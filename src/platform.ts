import type { API, Characteristic, DynamicPlatformPlugin, Logging, PlatformAccessory, PlatformConfig, Service } from 'homebridge';

import { ApplianceAccessory, ApplianceContext } from './accessories/appliance.js';
import { ConfigError, MieleConfig, parseConfig } from './config.js';
import { MieleApi } from './lib/miele/api.js';
import { MieleAuth, tokenPath } from './lib/miele/auth.js';
import { RawDevice, RawDevices, describeState, mergeDevice, parseInfo, parseState } from './lib/miele/device.js';
import { MieleEventStream } from './lib/miele/events.js';
import { MieleAuthError } from './lib/miele/oauth.js';
import { PLATFORM_NAME, PLUGIN_NAME } from './settings.js';

/** How often to look for tokens while waiting for the user to sign in. */
const SIGN_IN_POLL_MS = 30_000;

/**
 * Signs in to the Miele 3rd Party API with the tokens saved by the plugin settings,
 * keeps one HomeKit accessory per appliance, and updates them from Miele's event stream.
 */
export class MielePlatform implements DynamicPlatformPlugin {
  readonly Service: typeof Service;
  readonly Characteristic: typeof Characteristic;
  readonly settings!: MieleConfig;

  private readonly auth!: MieleAuth;
  private readonly miele!: MieleApi;
  private readonly stream!: MieleEventStream;
  /** Accessories restored from the cache, by UUID. */
  private readonly cached = new Map<string, PlatformAccessory<ApplianceContext>>();
  private readonly appliances = new Map<string, ApplianceAccessory>();
  /** The latest device JSON, by serial. */
  private readonly devices = new Map<string, RawDevice>();
  /** The last state line logged per appliance, so the log only shows changes. */
  private readonly lastLogged = new Map<string, string>();
  private refreshTimer: NodeJS.Timeout | null = null;
  private signInTimer: NodeJS.Timeout | null = null;
  private shuttingDown = false;
  private refreshing: Promise<void> | null = null;

  constructor(
    readonly log: Logging,
    config: PlatformConfig,
    readonly api: API,
  ) {
    this.Service = api.hap.Service;
    this.Characteristic = api.hap.Characteristic;
    try {
      this.settings = parseConfig(config);
    } catch (error) {
      if (error instanceof ConfigError) {
        log.error(`Invalid config: ${error.message}. The plugin will not start.`);
        return;
      }
      throw error;
    }
    this.auth = new MieleAuth(
      { clientId: this.settings.clientId, clientSecret: this.settings.clientSecret, provider: this.settings.provider },
      tokenPath(api.user.storagePath()),
    );
    this.miele = new MieleApi(this.auth, {
      baseUrl: this.settings.apiBaseUrl,
      language: this.settings.language,
      userAgent: `${PLUGIN_NAME}/${api.serverVersion ? `homebridge-${api.serverVersion}` : ''}`.replace(/\/$/, ''),
    });
    this.stream = new MieleEventStream(this.miele);
    this.stream.on('connected', reconnect => {
      this.log.info(reconnect ? 'Reconnected to the Miele event stream.' : 'Connected to the Miele event stream.');
      if (reconnect) {
        // Changes may have been missed while the stream was down.
        this.refreshSoon();
      }
    });
    this.stream.on('disconnected', (error, delayMs) => this.onStreamDown(error, delayMs));
    this.stream.on('devices', devices => this.guard('applying a Miele update', () => this.apply(devices, false)));
    this.stream.on('error', error => this.log.warn(`Miele event stream: ${error.message}`));

    api.on('didFinishLaunching', () => {
      this.start().catch(error => this.log.error(`Could not start: ${(error as Error).message}`));
    });
    api.on('shutdown', () => this.stop());
  }

  configureAccessory(accessory: PlatformAccessory): void {
    this.cached.set(accessory.UUID, accessory as PlatformAccessory<ApplianceContext>);
  }

  private async start(): Promise<void> {
    if (!(await this.auth.load())) {
      this.waitForSignIn();
      return;
    }
    await this.refresh(true);
    this.stream.start();
    this.refreshTimer = setInterval(() => this.refreshSoon(), this.settings.refreshMinutes * 60_000);
  }

  private stop(): void {
    this.shuttingDown = true;
    this.stream?.stop();
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer);
      this.refreshTimer = null;
    }
    if (this.signInTimer) {
      clearInterval(this.signInTimer);
      this.signInTimer = null;
    }
  }

  /** No tokens yet: say how to sign in, and start as soon as the settings page saves them. */
  private waitForSignIn(): void {
    this.log.warn('Not signed in to Miele. Open this plugin\'s settings in the Homebridge UI and choose "Sign in with Miele".');
    if (this.signInTimer) {
      return;
    }
    this.signInTimer = setInterval(() => {
      this.auth.load().then(signedIn => {
        if (signedIn && this.signInTimer) {
          clearInterval(this.signInTimer);
          this.signInTimer = null;
          this.log.info('Signed in to Miele.');
          return this.start();
        }
      }).catch(error => this.log.error(`Could not start: ${(error as Error).message}`));
    }, SIGN_IN_POLL_MS);
  }

  private refreshSoon(): void {
    this.refresh(false).catch(() => undefined);
  }

  /** Fetches every appliance. `initial` makes errors propagate to the caller. */
  private refresh(initial: boolean): Promise<void> {
    if (this.refreshing) {
      return this.refreshing;
    }
    this.refreshing = (async () => {
      try {
        const devices = await this.miele.getDevices();
        this.guard('updating appliances', () => this.apply(devices, true));
      } catch (error) {
        this.onApiError(error as Error);
        if (initial && !(error instanceof MieleAuthError)) {
          this.log.warn(`Will try again in ${this.settings.refreshMinutes} minutes.`);
        }
      } finally {
        this.refreshing = null;
      }
    })();
    return this.refreshing;
  }

  private onApiError(error: Error): void {
    if (error instanceof MieleAuthError && error.reauthRequired) {
      this.log.error(`Miele sign-in is no longer valid (${error.message}). `
        + 'Open this plugin\'s settings in the Homebridge UI and sign in with Miele again.');
      this.stopForReauth();
      return;
    }
    this.log.warn(`Could not read appliances from Miele: ${error.message}`);
  }

  private stopForReauth(): void {
    this.stream.stop();
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer);
      this.refreshTimer = null;
    }
    if (!this.shuttingDown) {
      this.waitForSignIn();
    }
  }

  private streamDownLogged = false;

  private onStreamDown(error: Error, delayMs: number): void {
    if (this.shuttingDown) {
      return;
    }
    if (error instanceof MieleAuthError && error.reauthRequired) {
      this.onApiError(error);
      return;
    }
    const text = `Miele event stream lost (${error.message}). Retrying in ${Math.round(delayMs / 1000)} s.`;
    // Miele closes idle streams now and then; only the first drop in a row is worth a warning.
    if (this.streamDownLogged) {
      this.log.debug(text);
    } else {
      this.log.warn(text);
      this.streamDownLogged = true;
    }
  }

  /**
   * Applies device JSON. `full` means it is the whole account: appliances missing from it
   * are removed from HomeKit.
   */
  private apply(devices: RawDevices, full: boolean): void {
    this.streamDownLogged = false;
    const seen = new Set<string>();
    for (const [id, raw] of Object.entries(devices)) {
      if (!raw || typeof raw !== 'object' || this.settings.exclude.includes(id)) {
        continue;
      }
      seen.add(id);
      // Event updates may carry only part of a device: keep what we knew.
      const merged = full ? raw : mergeDevice(this.devices.get(id), raw);
      this.devices.set(id, merged);
      this.guard(`updating appliance ${id}`, () => this.applyOne(id, merged));
    }
    if (full) {
      this.removeMissing(seen);
    }
  }

  private applyOne(id: string, raw: RawDevice): void {
    const info = parseInfo(id, raw);
    const state = parseState(raw);
    let appliance = this.appliances.get(id);
    if (!appliance) {
      appliance = this.createAccessory(id, info);
    }
    appliance.update(info, state);
    const line = describeState(state);
    if (this.lastLogged.get(id) !== line) {
      this.lastLogged.set(id, line);
      this.log.info(`${info.name}: ${line}`);
    }
  }

  private createAccessory(id: string, info: ReturnType<typeof parseInfo>): ApplianceAccessory {
    const uuid = this.api.hap.uuid.generate(`miele:${id}`);
    let accessory = this.cached.get(uuid);
    if (accessory) {
      this.log.debug(`Restoring ${info.name} (${id}) from the cache.`);
      const appliance = new ApplianceAccessory(this, accessory, info);
      this.api.updatePlatformAccessories([accessory]);
      this.appliances.set(id, appliance);
      return appliance;
    }
    this.log.info(`Adding ${info.typeName} "${info.name}" (${id}).`);
    accessory = new this.api.platformAccessory<ApplianceContext>(info.name, uuid);
    accessory.context.id = id;
    const appliance = new ApplianceAccessory(this, accessory, info);
    this.api.registerPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
    this.cached.set(uuid, accessory);
    this.appliances.set(id, appliance);
    return appliance;
  }

  private removeMissing(seen: Set<string>): void {
    for (const [uuid, accessory] of this.cached) {
      const id = accessory.context?.id;
      if (id && seen.has(id)) {
        continue;
      }
      this.log.info(`Removing ${accessory.displayName}: it is no longer on the Miele account${id && this.settings.exclude.includes(id)
        ? ' (excluded in the settings)' : ''}.`);
      this.api.unregisterPlatformAccessories(PLUGIN_NAME, PLATFORM_NAME, [accessory]);
      this.cached.delete(uuid);
      if (id) {
        this.appliances.delete(id);
        this.devices.delete(id);
        this.lastLogged.delete(id);
      }
    }
  }

  /** Runs `fn` and logs instead of throwing, so one bad appliance cannot stop the rest. */
  private guard(what: string, fn: () => void): void {
    try {
      fn();
    } catch (error) {
      this.log.error(`Error while ${what}: ${(error as Error)?.stack ?? error}`);
    }
  }
}
