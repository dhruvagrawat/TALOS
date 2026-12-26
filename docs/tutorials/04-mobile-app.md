# Tutorial 4: Control the car from the Android app

> **Time:** 20 minutes · **You need:** an Android phone with [Expo Go](https://play.google.com/store/apps/details?id=host.exp.exponent) installed, and a computer with Node 20+ · **You'll learn:** how to run the app in demo mode, connect it to TALOS Core, set a destination, engage, and handle faults.

The app is a cockpit in your pocket: a live dashboard, the map and route, camera feeds, engage and disengage, hazard reports, and a drive recorder. It runs in Expo Go, so there is nothing to build or sign.

<p>
<img src="../media/mobile-drive.jpg" alt="Drive tab" width="200" />
<img src="../media/mobile-map.jpg" alt="Map tab" width="200" />
<img src="../media/mobile-sensors.jpg" alt="Sensors tab" width="200" />
</p>

## 1. Start the app

```bash
npm run setup -- --mobile        # once: installs apps/mobile
cd apps/mobile
npx expo start
```

A QR code appears in the terminal. Open **Expo Go** on the phone and scan it. The phone and computer must be on the same Wi-Fi. If they can't be, use `npx expo start --tunnel`.

The first load bundles the app (about 2 MB) and takes 10–30 seconds. After that, changes you make to the code reload instantly.

> Just want a look? `npx expo start --web` runs the same app in a browser.

## 2. Try the demo car

The app starts in **demo mode**: a simulated car circles India Gate inside the app, with traffic, signals and pedestrians. Nothing is real, but every screen works.

1. **Drive tab:** **press and hold** *HOLD TO ENGAGE* for one second. Engaging is deliberately hard to do by accident; disengaging is one tap.
2. Watch speed, planner mode, the lead car, the next signal, accelerations and steering.
3. **Map tab:** long-press anywhere, then tap **Drive here**. The car routes there, arrives, and stops.
4. **Settings → Simulate a camera fault (demo):** the car goes DEGRADED → MRM (a controlled stop) → DISENGAGED. The tab turns red, the phone vibrates, and the Drive tab offers **ACKNOWLEDGE FAULT**.
5. **Events tab:** tap a hazard (pothole, accident…) and see it in the event list.

## 3. Connect to TALOS Core

1. On the computer, start the stack and the simulator as in [tutorial 2](02-run-the-stack.md):

   ```bash
   npm run dev
   ```

   Then open <http://localhost:8080/apps/web/sim/?brain=core>.

2. Find the computer's LAN address, for example `192.168.1.20`.
3. In the app: **Settings → Connect to → TALOS Core**, type `192.168.1.20:8080` in **TALOS Core address**, and press **Save changes**. The app adds `ws://` and `/ws/viewer` itself and shows the full address below the field.
4. The chip at the top turns **LIVE**, with the round-trip time in milliseconds.

## 4. Drive

1. **Map tab:** search for a place (search uses OpenStreetMap's Nominatim), paste `lat, lon`, or long-press the map. Then tap **Drive here**. Core plans the route and the map draws it.
2. **Drive tab:** hold **HOLD TO ENGAGE**. If Core refuses, the reason appears on screen, for example "set a destination first" or "critical sensor offline".
3. The car in the simulator drives itself, and the app mirrors it: speed, mode, signal, remaining distance and ETA.
4. **Sensors tab:** live thumbnails from every camera, with frame rate, bandwidth, latency and health, plus the safety supervisor's view.
5. Tap **DISENGAGE** at any time.

## 5. What happens when things go wrong

The app is built for the case where the link is bad. Try these:

| Do this | The app |
| --- | --- |
| Stop `npm run dev` while engaged | Shows **NO DATA** after 2 s, vibrates if the car was engaged, and reconnects with backoff when Core returns. Core's own supervisor stops the car if its sensors are lost; it never depends on the phone. |
| Switch Wi-Fi off and on | Reconnects by itself. Commands are **never queued** while offline, so an old "engage" can't fire later. |
| Press engage on a stale link | Refused locally, with a message |

How the link behaves, and why, is in [Mobile app → How it talks to Core](../MOBILE_APP.md#how-it-talks-to-core).

## Check it worked

- The top chip reads **LIVE** with a latency of a few milliseconds.
- Engaging from the phone makes the simulator car drive, and DISENGAGE stops it.
- Hazards you tap show up at `curl localhost:8080/api/hazards`.

## Build an APK (optional)

To install the app without Expo Go, build it with EAS (a free Expo account):

```bash
cd apps/mobile
npx eas-cli build -p android --profile preview
```

The `preview` profile in [`eas.json`](../../apps/mobile/eas.json) produces an APK you can install directly. [docs/MOBILE_APP.md](../MOBILE_APP.md#develop-and-verify) has the alternatives.

## Troubleshooting

| Problem | Fix |
| --- | --- |
| Expo Go: "Project is incompatible with this version of Expo Go" | Update Expo Go from the Play Store; the app targets Expo SDK 58 |
| Never turns LIVE, and `http://<core>/api/health` in the phone's browser shows `"tokenRequired":true` | Core has `TALOS_TOKEN` set: add it to the address, for example `192.168.1.20:8080?token=…`. Settings shows it masked |
| QR code opens but loading hangs | Phone and computer aren't on the same network: `npx expo start --tunnel` |
| Chip stays OFFLINE | Use the address the phone can reach (not `localhost`), check that port 8080 is allowed through the firewall, and try `http://<address>:8080` in the phone's browser |
| Map tiles are grey | Tiles come from OpenStreetMap over the internet; with no data, the route and car still draw |

**Next:** [Tutorial 5](05-record-a-drive.md) uses the same app to record a real drive.
