/**
 * Constants of the Miele 3rd Party API.
 *
 * Values follow pymiele (https://github.com/astrandb/pymiele) and Home Assistant's Miele
 * integration (homeassistant/components/miele/const.py).
 */

export const MIELE_API = 'https://api.mcs3.miele.com/v1';

/**
 * Miele has two OAuth2 providers. `miele-iot` is the provider Miele introduced in
 * September 2025 (device-specific permissions). `legacy` is the original one that
 * pymiele and Home Assistant still use by default.
 */
export type AuthProvider = 'miele-iot' | 'legacy';

export interface OAuthEndpoints {
  authorize: string;
  token: string;
  scope: string;
}

export const OAUTH_ENDPOINTS: Record<AuthProvider, OAuthEndpoints> = {
  'miele-iot': {
    authorize: 'https://auth.domestic.miele-iot.com/partner/realms/mcs/protocol/openid-connect/auth',
    token: 'https://auth.domestic.miele-iot.com/partner/realms/mcs/protocol/openid-connect/token',
    scope: 'openid mcs_thirdparty_read mcs_thirdparty_write mcs_thirdparty_media',
  },
  legacy: {
    authorize: 'https://api.mcs3.miele.com/thirdparty/login',
    token: 'https://api.mcs3.miele.com/thirdparty/token',
    scope: '',
  },
};

/** Where Miele hands out client IDs and secrets. */
export const REGISTER_URL = 'https://www.miele.com/f/com/en/register_api.aspx';

/** Timeout for one REST call, as in pymiele. */
export const REQUEST_TIMEOUT_MS = 15_000;

/** Appliance types (`ident.type.value_raw`). */
export enum ApplianceType {
  WASHING_MACHINE = 1,
  TUMBLE_DRYER = 2,
  WASHING_MACHINE_SEMI_PROFESSIONAL = 3,
  TUMBLE_DRYER_SEMI_PROFESSIONAL = 4,
  WASHING_MACHINE_PROFESSIONAL = 5,
  DRYER_PROFESSIONAL = 6,
  DISHWASHER = 7,
  DISHWASHER_SEMI_PROFESSIONAL = 8,
  DISHWASHER_PROFESSIONAL = 9,
  OVEN = 12,
  OVEN_MICROWAVE = 13,
  HOB_HIGHLIGHT = 14,
  STEAM_OVEN = 15,
  MICROWAVE = 16,
  COFFEE_SYSTEM = 17,
  HOOD = 18,
  FRIDGE = 19,
  FREEZER = 20,
  FRIDGE_FREEZER = 21,
  ROBOT_VACUUM_CLEANER = 23,
  WASHER_DRYER = 24,
  DISH_WARMER = 25,
  HOB_INDUCTION = 27,
  STEAM_OVEN_COMBI = 31,
  WINE_CABINET = 32,
  WINE_CONDITIONING_UNIT = 33,
  WINE_STORAGE_CONDITIONING_UNIT = 34,
  STEAM_OVEN_MICRO = 45,
  DIALOG_OVEN = 67,
  WINE_CABINET_FREEZER = 68,
  STEAM_OVEN_MK2 = 73,
  HOB_INDUCT_EXTR = 74,
}

/** Appliance status (`state.status.value_raw`). */
export enum StateStatus {
  RESERVED = 0,
  OFF = 1,
  ON = 2,
  PROGRAMMED = 3,
  WAITING_TO_START = 4,
  IN_USE = 5,
  PAUSE = 6,
  PROGRAM_ENDED = 7,
  FAILURE = 8,
  PROGRAM_INTERRUPTED = 9,
  IDLE = 10,
  RINSE_HOLD = 11,
  SERVICE = 12,
  SUPERFREEZING = 13,
  SUPERCOOLING = 14,
  SUPERHEATING = 15,
  SUPERCOOLING_SUPERFREEZING = 146,
  AUTOCLEANING = 147,
  NOT_CONNECTED = 255,
}

/**
 * Temperatures the API sends when a zone has no reading, after dividing by 100.
 * Same list as Home Assistant's DISABLED_TEMP_ENTITIES.
 */
export const NO_TEMPERATURE = [-327.68, -327.66, -32768, -32766];

const T = ApplianceType;

/** Appliances that run programs with a start, a remaining time and an end. */
export const PROGRAM_APPLIANCES: ReadonlySet<ApplianceType> = new Set([
  T.WASHING_MACHINE, T.WASHING_MACHINE_SEMI_PROFESSIONAL, T.WASHING_MACHINE_PROFESSIONAL,
  T.TUMBLE_DRYER, T.TUMBLE_DRYER_SEMI_PROFESSIONAL, T.DRYER_PROFESSIONAL,
  T.WASHER_DRYER,
  T.DISHWASHER, T.DISHWASHER_SEMI_PROFESSIONAL, T.DISHWASHER_PROFESSIONAL,
  T.OVEN, T.OVEN_MICROWAVE, T.STEAM_OVEN, T.MICROWAVE, T.STEAM_OVEN_COMBI, T.STEAM_OVEN_MICRO,
  T.DIALOG_OVEN, T.STEAM_OVEN_MK2, T.DISH_WARMER,
  T.COFFEE_SYSTEM,
  T.ROBOT_VACUUM_CLEANER,
]);

/** Appliances that are only on or off (no program end): hoods and hobs. */
export const ON_OFF_APPLIANCES: ReadonlySet<ApplianceType> = new Set([
  T.HOOD, T.HOB_HIGHLIGHT, T.HOB_INDUCTION, T.HOB_INDUCT_EXTR,
]);

/** Fridges, freezers and wine units: they always run and report zone temperatures. */
export const COOLING_APPLIANCES: ReadonlySet<ApplianceType> = new Set([
  T.FRIDGE, T.FREEZER, T.FRIDGE_FREEZER,
  T.WINE_CABINET, T.WINE_CONDITIONING_UNIT, T.WINE_STORAGE_CONDITIONING_UNIT, T.WINE_CABINET_FREEZER,
]);

/** Appliances with a cavity temperature worth showing (ovens and their relatives). */
export const HEATING_APPLIANCES: ReadonlySet<ApplianceType> = new Set([
  T.OVEN, T.OVEN_MICROWAVE, T.STEAM_OVEN, T.STEAM_OVEN_COMBI, T.STEAM_OVEN_MICRO,
  T.DIALOG_OVEN, T.STEAM_OVEN_MK2, T.DISH_WARMER,
]);

/** Appliances with a door sensor, the same list as Home Assistant's door binary sensor. */
export const DOOR_APPLIANCES: ReadonlySet<ApplianceType> = new Set([
  T.COFFEE_SYSTEM, T.DISH_WARMER, T.DISHWASHER, T.FREEZER, T.FRIDGE_FREEZER, T.FRIDGE,
  T.MICROWAVE, T.OVEN_MICROWAVE, T.OVEN, T.STEAM_OVEN_COMBI, T.STEAM_OVEN_MICRO, T.STEAM_OVEN_MK2,
  T.STEAM_OVEN, T.TUMBLE_DRYER_SEMI_PROFESSIONAL, T.TUMBLE_DRYER, T.WASHER_DRYER,
  T.WASHING_MACHINE_SEMI_PROFESSIONAL, T.WASHING_MACHINE, T.WINE_CABINET_FREEZER, T.WINE_CABINET,
  T.WINE_CONDITIONING_UNIT, T.WINE_STORAGE_CONDITIONING_UNIT,
]);

/** English names for appliance types, used when the appliance has no name of its own. */
export const APPLIANCE_TYPE_NAMES: Partial<Record<ApplianceType, string>> = {
  [T.WASHING_MACHINE]: 'Washing Machine',
  [T.TUMBLE_DRYER]: 'Tumble Dryer',
  [T.WASHING_MACHINE_SEMI_PROFESSIONAL]: 'Washing Machine',
  [T.TUMBLE_DRYER_SEMI_PROFESSIONAL]: 'Tumble Dryer',
  [T.WASHING_MACHINE_PROFESSIONAL]: 'Washing Machine',
  [T.DRYER_PROFESSIONAL]: 'Tumble Dryer',
  [T.DISHWASHER]: 'Dishwasher',
  [T.DISHWASHER_SEMI_PROFESSIONAL]: 'Dishwasher',
  [T.DISHWASHER_PROFESSIONAL]: 'Dishwasher',
  [T.OVEN]: 'Oven',
  [T.OVEN_MICROWAVE]: 'Oven Microwave',
  [T.HOB_HIGHLIGHT]: 'Hob',
  [T.STEAM_OVEN]: 'Steam Oven',
  [T.MICROWAVE]: 'Microwave',
  [T.COFFEE_SYSTEM]: 'Coffee Machine',
  [T.HOOD]: 'Cooker Hood',
  [T.FRIDGE]: 'Refrigerator',
  [T.FREEZER]: 'Freezer',
  [T.FRIDGE_FREEZER]: 'Fridge Freezer',
  [T.ROBOT_VACUUM_CLEANER]: 'Robot Vacuum',
  [T.WASHER_DRYER]: 'Washer Dryer',
  [T.DISH_WARMER]: 'Warming Drawer',
  [T.HOB_INDUCTION]: 'Induction Hob',
  [T.STEAM_OVEN_COMBI]: 'Steam Oven Combi',
  [T.WINE_CABINET]: 'Wine Cabinet',
  [T.WINE_CONDITIONING_UNIT]: 'Wine Conditioning Unit',
  [T.WINE_STORAGE_CONDITIONING_UNIT]: 'Wine Unit',
  [T.STEAM_OVEN_MICRO]: 'Steam Oven Micro',
  [T.DIALOG_OVEN]: 'Dialog Oven',
  [T.WINE_CABINET_FREEZER]: 'Wine Cabinet Freezer',
  [T.STEAM_OVEN_MK2]: 'Steam Oven',
  [T.HOB_INDUCT_EXTR]: 'Hob with Extraction',
};
