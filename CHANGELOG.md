# Changelog

## 0.1.0 (first version, unreleased)

The first version of homebridge-miele-integration: Miele appliances in the Apple Home app through the
[Miele 3rd Party API](https://developer.miele.com), following Home Assistant's Miele integration and
[pymiele](https://github.com/astrandb/pymiele).

This is an early version. It is tested against a simulated Miele cloud, not yet against real
appliances.

### Sign-in

- **Sign in with Miele** in the plugin settings: the OAuth2 sign-in runs in your browser, and the
  plugin saves the tokens in the Homebridge storage folder (`miele-integration/tokens.json`, readable by the
  Homebridge user only). Your Miele password never passes through the plugin.
- Tokens are refreshed automatically. When Miele refuses them, the log says to sign in again, and
  the plugin picks up the new sign-in without a restart.
- Both of Miele's sign-in servers are supported: the current one (`auth.domestic.miele-iot.com`,
  the default) and the legacy one that Home Assistant uses.

### In the Home app (monitoring only)

- Washers, dryers, washer-dryers, dishwashers, ovens, steam ovens, microwaves, warming drawers,
  coffee machines and robot vacuums: a **valve** that is on while a program runs and shows the time
  left, and a **Finished** occupancy sensor for a notification when the program ends.
- Cooker hoods and hobs: a **valve** that is on while they are in use.
- Fridges, freezers and wine units: a **temperature sensor** per zone.
- Ovens: the **oven temperature**, and the **food probe** when it is in.
- A **door** contact sensor on appliances that report one.
- Robot vacuums: **battery** level.
- Failures show as a fault on the appliance.

### Updates

- Changes arrive instantly over Miele's event stream, with a full refresh every 5 minutes (adjustable)
  and after the stream reconnects.
