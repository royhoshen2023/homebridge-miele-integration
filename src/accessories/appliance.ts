import type { PlatformAccessory, Service, WithUUID } from 'homebridge';

import type { MieleConfig } from '../config.js';
import { ApplianceType, StateStatus } from '../lib/miele/const.js';
import { ApplianceInfo, ApplianceState, zonesWithReadings } from '../lib/miele/device.js';
import type { MielePlatform } from '../platform.js';

/** What the accessory stores in the Homebridge cache. */
export interface ApplianceContext {
  id: string;
}

/** HomeKit's RemainingDuration tops out at an hour unless raised. */
const MAX_DURATION_S = 24 * 3600;

const OFF_STATUSES = new Set<number>([StateStatus.RESERVED, StateStatus.OFF, StateStatus.NOT_CONNECTED]);

/**
 * One Miele appliance in HomeKit. Read-only: it shows what the appliance is doing.
 *
 * - Washers, dryers, dishwashers, ovens, coffee machines, vacuums: a valve that is on while a
 *   program runs and shows the remaining time, and a "Finished" occupancy sensor for notifications.
 * - Hoods and hobs: a valve that is on while they are in use.
 * - Fridges, freezers, wine units: a temperature sensor per zone.
 * - Ovens also show the cavity temperature (and the food probe when it is in).
 * - A contact sensor for the door, where the appliance reports one.
 * - Robot vacuums: battery level.
 */
export class ApplianceAccessory {
  private info: ApplianceInfo;
  private readonly settings: MieleConfig;

  constructor(
    private readonly platform: MielePlatform,
    readonly accessory: PlatformAccessory<ApplianceContext>,
    info: ApplianceInfo,
  ) {
    this.info = info;
    this.settings = platform.settings;
    this.setUpServices();
  }

  get id(): string {
    return this.info.id;
  }

  private get hap() {
    return this.platform.api.hap;
  }

  private setUpServices(): void {
    const { Service, Characteristic } = this.hap;
    const info = this.info;

    const infoService = this.accessory.getService(Service.AccessoryInformation)!;
    infoService
      .setCharacteristic(Characteristic.Manufacturer, 'Miele')
      .setCharacteristic(Characteristic.Model, info.model)
      .setCharacteristic(Characteristic.SerialNumber, info.id);
    if (/^\d+(\.\d+){0,2}$/.test(info.firmware)) {
      infoService.setCharacteristic(Characteristic.FirmwareRevision, info.firmware);
    }

    const wantProgram = info.kind === 'program' || info.kind === 'onoff';
    this.toggle(Service.Valve, 'program', wantProgram, info.name, service => {
      service.setCharacteristic(Characteristic.ValveType, Characteristic.ValveType.GENERIC_VALVE);
      // Monitoring only: HomeKit must not offer to switch the appliance on or off.
      service.getCharacteristic(Characteristic.Active).setProps({
        perms: [this.hap.Perms.PAIRED_READ, this.hap.Perms.NOTIFY],
      });
      if (info.kind === 'program') {
        service.getCharacteristic(Characteristic.RemainingDuration).setProps({ maxValue: MAX_DURATION_S });
      }
      service.getCharacteristic(Characteristic.StatusFault);
    });

    this.toggle(Service.OccupancySensor, 'finished', info.kind === 'program' && this.settings.finishedSensor,
      `${info.name} Finished`);
    this.toggle(Service.ContactSensor, 'door', info.hasDoor && this.settings.doorSensor, `${info.name} Door`);

    const wantCavity = info.hasCavityTemperature && this.settings.ovenTemperature;
    this.toggle(Service.TemperatureSensor, 'cavity', wantCavity, `${info.name} Temperature`, s => this.widenTemperature(s));
    if (!wantCavity) {
      this.remove(Service.TemperatureSensor, 'core');
    }
    if (info.kind !== 'cooling') {
      for (const zone of [1, 2, 3]) {
        this.remove(Service.TemperatureSensor, `zone-${zone}`);
      }
    }

    this.toggle(Service.Battery, 'battery', info.hasBattery, `${info.name} Battery`);
  }

  /** Applies the latest state from Miele. */
  update(info: ApplianceInfo, state: ApplianceState): void {
    const { Service, Characteristic } = this.hap;
    if (info.name !== this.info.name || info.kind !== this.info.kind) {
      this.info = info;
      this.setUpServices();
    }

    const program = this.find(Service.Valve, 'program');
    if (program) {
      const on = info.kind === 'program' ? state.active : !OFF_STATUSES.has(state.status);
      const working = info.kind === 'program' ? state.working : on;
      program.updateCharacteristic(Characteristic.Active, on ? 1 : 0);
      program.updateCharacteristic(Characteristic.InUse, working ? 1 : 0);
      if (info.kind === 'program') {
        program.updateCharacteristic(Characteristic.RemainingDuration,
          on ? Math.min(state.remainingSeconds, MAX_DURATION_S) : 0);
      }
      program.updateCharacteristic(Characteristic.StatusFault, state.failure ? 1 : 0);
    }

    this.find(Service.OccupancySensor, 'finished')
      ?.updateCharacteristic(Characteristic.OccupancyDetected, state.finished ? 1 : 0);

    const door = this.find(Service.ContactSensor, 'door');
    if (door && state.doorOpen !== null) {
      door.updateCharacteristic(Characteristic.ContactSensorState,
        state.doorOpen ? Characteristic.ContactSensorState.CONTACT_NOT_DETECTED : Characteristic.ContactSensorState.CONTACT_DETECTED);
    }

    if (info.kind === 'cooling') {
      this.updateZones(state);
    }

    const cavity = this.find(Service.TemperatureSensor, 'cavity');
    if (cavity) {
      const t = state.temperatures[0] ?? null;
      // An oven that is off reports no reading; show room temperature instead of a stale value.
      if (t !== null) {
        cavity.updateCharacteristic(Characteristic.CurrentTemperature, t);
      }
      cavity.updateCharacteristic(Characteristic.StatusActive, t !== null);
      if (state.coreTemperature !== null) {
        const core = this.find(Service.TemperatureSensor, 'core')
          ?? this.add(Service.TemperatureSensor, 'core', `${info.name} Food Probe`, s => this.widenTemperature(s));
        core.updateCharacteristic(Characteristic.CurrentTemperature, state.coreTemperature);
      }
    }

    const battery = this.find(Service.Battery, 'battery');
    if (battery && state.batteryLevel !== null) {
      const level = Math.max(0, Math.min(100, Math.round(state.batteryLevel)));
      battery.updateCharacteristic(Characteristic.BatteryLevel, level);
      battery.updateCharacteristic(Characteristic.StatusLowBattery, level < 20 ? 1 : 0);
    }
  }

  private updateZones(state: ApplianceState): void {
    const { Service, Characteristic } = this.hap;
    const zones = zonesWithReadings(state);
    for (const zone of zones) {
      const service = this.find(Service.TemperatureSensor, `zone-${zone}`)
        ?? this.add(Service.TemperatureSensor, `zone-${zone}`, this.zoneName(zone, zones.length),
          s => this.widenTemperature(s));
      service.updateCharacteristic(Characteristic.CurrentTemperature, state.temperatures[zone - 1]!);
      service.updateCharacteristic(Characteristic.StatusFault, state.failure ? 1 : 0);
    }
  }

  private zoneName(zone: number, zoneCount: number): string {
    const name = this.info.name;
    if (this.info.type === ApplianceType.FRIDGE_FREEZER) {
      return zone === 1 ? `${name} Fridge` : zone === 2 ? `${name} Freezer` : `${name} Zone ${zone}`;
    }
    return zoneCount <= 1 && zone === 1 ? name : `${name} Zone ${zone}`;
  }

  private widenTemperature(service: Service): void {
    service.getCharacteristic(this.hap.Characteristic.CurrentTemperature).setProps({ minValue: -50, maxValue: 500 });
  }

  private find(type: WithUUID<typeof Service>, subtype: string): Service | undefined {
    return this.accessory.getServiceById(type, subtype);
  }

  private add(type: WithUUID<typeof Service>, subtype: string, name: string, setUp?: (service: Service) => void): Service {
    const service = this.accessory.addService(type, name, subtype);
    service.setCharacteristic(this.hap.Characteristic.Name, name);
    // Without ConfiguredName, the Home app names every extra service after the accessory.
    service.addOptionalCharacteristic(this.hap.Characteristic.ConfiguredName);
    service.setCharacteristic(this.hap.Characteristic.ConfiguredName, name);
    setUp?.(service);
    return service;
  }

  private remove(type: WithUUID<typeof Service>, subtype: string): void {
    const service = this.find(type, subtype);
    if (service) {
      this.accessory.removeService(service);
    }
  }

  /** Adds the service when wanted (or prepares the cached one), removes it when not. */
  private toggle(type: WithUUID<typeof Service>, subtype: string, wanted: boolean, name: string,
    setUp?: (service: Service) => void): void {
    if (!wanted) {
      this.remove(type, subtype);
      return;
    }
    const existing = this.find(type, subtype);
    if (existing) {
      setUp?.(existing);
    } else {
      this.add(type, subtype, name, setUp);
    }
  }
}
