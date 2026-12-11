# homebridge-miele-integration

See what your Miele appliances are doing in the Apple Home app: how long the washing machine has
left, when the dishwasher is done, the fridge and freezer temperatures, whether the oven door is
open.

The plugin uses the [Miele 3rd Party API](https://developer.miele.com), the same cloud API as Home
Assistant's [Miele integration](https://www.home-assistant.io/integrations/miele/) and its library
[pymiele](https://github.com/astrandb/pymiele), and follows their choices about which appliances
report what. It only reads appliance state: it cannot start, stop or change anything.

> **Early version.** The plugin is tested against a simulated Miele cloud, but not yet with real
> appliances. If something doesn't work, please
> [open an issue](https://github.com/royhoshen2023/homebridge-miele-integration/issues) with the lines from the
> Homebridge log that start with `[Miele]`.

This project is not affiliated with or endorsed by Miele.

## In the Home app

| Appliance | In HomeKit |
| --- | --- |
| Washing machines, tumble dryers, washer-dryers, dishwashers, ovens, steam ovens, microwaves, warming drawers, coffee machines, robot vacuums | A **valve** that is on while a program runs and shows the **time left**, and a **Finished** occupancy sensor that turns on when the program ends, so the Home app can notify you |
| Cooker hoods, hobs | A **valve** that is on while they are in use |
| Fridges, freezers, fridge-freezers, wine units | A **temperature sensor** for each zone (Fridge and Freezer on a fridge-freezer) |
| Ovens and steam ovens | The **oven temperature**, and the **food probe** temperature while it is in |
| Appliances that report their door | A **contact sensor** for the door |
| Robot vacuums | **Battery** level and low battery |

A failure reported by the appliance shows as a fault on it. The valve is read-only: HomeKit cannot
switch the appliance on or off through it.

The program, phase and time left are also written to the Homebridge log whenever they change, for
example `[Miele] Laundry: In use, Cottons, Main wash, 1h 12m left`.

## Requirements

- Homebridge 1.8 or later (Homebridge 2 works), with the Homebridge UI for the sign-in
- Node.js 22 (22.12 or later), 24 or 26
- Miele appliances added to your account in the Miele app (Miele@home / Miele app)
- A Client ID and Client Secret for the Miele 3rd Party API (free, see below)

## Setup

### 1. Get a Client ID and Client Secret

Register at [Miele's developer site](https://www.miele.com/f/com/en/register_api.aspx). Miele e-mails
you a link to activate the account, then shows (or e-mails) your **Client ID** and **Client Secret**.

Use the same e-mail address as your Miele app account, in lowercase. Home Assistant's notes also
recommend a Miele password without special characters.

### 2. Install the plugin

In the Homebridge UI, open **Plugins**, search for `homebridge-miele-integration` and click **Install**, then
restart Homebridge.

### 3. Sign in with Miele

1. Open the plugin's **Settings**. Enter the Client ID and Client Secret in the **Sign in with Miele**
   card.
2. Press **Open Miele sign-in**. Sign in with your Miele app account and allow access to your
   appliances.
3. Miele then sends your browser to `https://localhost/miele-callback?code=…`. That page will not
   load; that is expected. Copy the whole address from the address bar.
4. Paste it into the settings and press **Finish sign-in**. The settings list the appliances found
   and save your keys.
5. Restart Homebridge. Your appliances appear in the Home app.

Your Miele password is entered only on Miele's own page. The tokens are saved in the Homebridge
storage folder in `miele-integration/tokens.json`, readable only by the user Homebridge runs as.

If the log later says `Miele sign-in is no longer valid`, repeat step 3.

## Settings

| Setting | Default | |
| --- | --- | --- |
| Client ID, Client Secret | | From Miele's developer site |
| Finished sensor | on | The occupancy sensor that turns on when a program ends |
| Door sensor | on | A contact sensor for appliances that report their door |
| Oven temperatures | on | Oven and food probe temperatures |
| Language | English | Language of the program and status names in the log |
| Appliances to leave out | | Serial numbers, as shown in the log |
| Full refresh interval | 5 minutes | Changes arrive instantly over Miele's event stream; this is a safety net |
| Miele sign-in server | Current | `Legacy` uses Miele's older sign-in server (`api.mcs3.miele.com`), as Home Assistant does. Try it if sign-in fails with the current one |
| Redirect URI | `https://localhost/miele-callback` | Change only if Miele asks you to register a specific one |

Without the Homebridge UI, the platform block in `config.json` looks like this, but the sign-in itself
needs the UI:

```json
{
  "platform": "MieleAppliances",
  "name": "Miele",
  "clientId": "YOUR_CLIENT_ID",
  "clientSecret": "YOUR_CLIENT_SECRET"
}
```

## Limits

These come from the Miele API, as in Home Assistant:

- Appliances that are switched off completely may show as "Not connected" until they are switched on.
- Notifications and failures show only that there is one, not what it is.
- Not every program and option in the Miele app is available through the API.
- Professional and semi-professional appliances are mostly not supported by Miele's API.

## Development

```bash
npm install
npm run lint
npm run build
npm test
```

The tests run the plugin, the API client and the settings page server against a simulated Miele
cloud (`test/unit/fakeMiele.ts`); they need no Miele account.

## License

Apache-2.0. See [NOTICE](NOTICE) for the projects this plugin follows.
