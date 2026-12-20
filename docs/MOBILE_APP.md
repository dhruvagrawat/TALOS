# Mobile app (Android, Expo Go)

The TALOS app is the cockpit for a TALOS car and a drive recorder for the open dataset. It lives in [`apps/mobile`](../apps/mobile). It is written in TypeScript with Expo SDK 58 and React Native, and it runs inside **Expo Go**. You don't need Android Studio, a developer account, or a build step to use it.

It does three jobs:

1. **Watch and control the car.** It connects to [TALOS Core](ARCHITECTURE.md) over Wi-Fi or a hotspot. From there you can see everything the car sees and decides, set the destination, engage and disengage, and report hazards.
2. **Record drives.** GPS, accelerometer and gyroscope go into a [TALOS Drive Log](DATA_FORMAT.md), with calibration, a live quality score, privacy filtering and upload to the fleet server.
3. **Demo.** A simulated car drives round India Gate inside the app, so every screen works with no hardware.

> **Safety.** The phone is a display and a remote, not a safety device. TALOS Core and its safety supervisor run on the car, and they never wait for the phone to stop. If the link drops, the car carries on under its own supervisor: it degrades, then performs a minimal-risk stop. The driver stays responsible and must be ready to take over at all times.

## Run it

You need Node 20+ on a laptop and the **Expo Go** app from the Play Store on an Android phone.

```bash
cd apps/mobile
npm install
npx expo start          # prints a QR code
```

1. Open Expo Go and scan the QR code. The phone and the laptop must be on the same network.
2. If they can't be on the same network (for example, office Wi-Fi with client isolation), use `npx expo start --tunnel`.
3. The app opens on the **Drive** tab, connected to the built-in demo car.

To connect to a real or simulated car:

1. Start Core on the laptop or the in-car computer: `npm start -w @talos/core`. It listens on port 8080.
2. Optional: attach the simulator. Open `apps/web/sim/?brain=core`, or the Delhi simulator.
3. In the app, open **Settings → Connect to → TALOS Core** and enter the address. For example `192.168.1.20`, `192.168.1.20:8080`, `http://talos.local:8080` or `wss://car.example.org` all work, and the port defaults to 8080.
4. Save. The chip at the top right turns green and shows the round-trip time.

In the car, the simplest network is the phone's own hotspot with the in-car computer joined to it. Core's address is then the computer's address on the hotspot, usually `192.168.43.x` on Android.

## Screens

| Tab | What it shows | What you can do |
| --- | --- | --- |
| **Drive** | Speed, target speed and a 60 s speed trace. Autopilot state (DISENGAGED, ENGAGED, DEGRADED, MRM, FAULT) with its reason, and the planner mode (Cruising, Following, Stopping for signal, Yielding, Caution, Emergency braking, Arriving, Arrived). Acceleration and steering commands. Lead object and gap. Signal state and distance to the stop line. Route remaining and ETA, heading and position. Systems: link RTT, vehicle adapter, localisation source and age, live sensors, control-loop rate and tick time, perception backend and latency, fleet queue, lateral error, ride distance and time. | **Hold to engage** (1 s press). **Disengage** with one tap. **Acknowledge** a fault. |
| **Map** | OpenStreetMap with the car (rotated to heading), the planned route, tracked objects coloured by class, fleet hazards and the destination. | Search a place (Nominatim), paste `lat, lon`, or long-press the map, then **Drive here**. Follow the car, or zoom to the whole route. |
| **Sensors** | A live thumbnail from every camera node, with fps, kbps, latency, dropped frames, age, field of view and detections. A frame older than 2 s is tagged. Shows other sensors (GNSS, IMU), the safety supervisor's view (critical sensors offline, stale sensors), and a summary of perception and tracking by class. | |
| **Events** | Everything Core reports: engagements, safety transitions, route changes, emergency braking, sensor problems, hazard reports. Filter by type. | One-tap hazard reports at the car's position: pothole, speed breaker, waterlogging, construction, accident, stalled vehicle, signal out, animal on road. |
| **Record** | Parked calibration. Live recording stats: time, distance, speed, GPS accuracy, IMU rate, fixes, records, mocked fixes. Live quality score with its breakdown and issues. Saved drives with their grades. | Calibrate, start, mark a moment, mark a pothole, stop and save, discard. Upload, share the `.talos.zip`, delete. Finish interrupted recordings. |
| **Settings** | Connection, fleet server and token, public handle, vehicle, mount height, city, licence, privacy trim, private zones, units, map tiles, keep-awake. | Simulate a camera fault (demo car only). |

Alerts that need attention right now appear as a banner under the title on every screen. These include a lost link while engaged, FAULT, a minimal-risk stop, DEGRADED, emergency braking, a disconnected vehicle adapter, and a critical sensor offline. Safety transitions and emergency braking also vibrate the phone.

## How it talks to Core

The app uses the same viewer socket as the [web driver app](../apps/web/app): `ws://<core>:8080/ws/viewer`. The wire protocol is in [PROTOCOL.md](PROTOCOL.md).

| Direction | Message | Use |
| --- | --- | --- |
| core → app | `{type:"status"}` at 4 Hz | Everything on the Drive, Map and Sensors tabs. |
| core → app | `{type:"event", event:{t,type,message}}` | Events tab and banners. |
| core → app | `{type:"route", geometry:[[lat,lon],…]}` | Map. |
| core → app | `{type:"reply", for, ok, reason}` | Result of a command, shown as a toast. |
| core → app | binary | Camera thumbnail: `u16` header length, JSON header `{sensor}`, the 24-byte TALOS frame header, then the JPEG. |
| app → core | `{type:"engage", on}` | Hold to engage, or tap to disengage. |
| app → core | `{type:"destination", lat, lon}` | Drive here. |
| app → core | `{type:"event", hazard, at:{lat,lon}}` | Hazard report. |
| app → core | `{type:"ping", t}` every 3 s | Round-trip time. |
| app → core | `GET /api/hazards` every 30 s | Hazard markers. |

How the link behaves ([`src/lib/core.ts`](../apps/mobile/src/lib/core.ts)):

- **Reconnects forever,** with backoff from 1 s to 5 s, and never opens two sockets.
- **Detects a silent link.** No status for 2 s marks the link **stale**: the chip says NO DATA and controls are disabled. After 6 s the socket is closed and reopened. This catches Wi-Fi that is connected but has no route, and a frozen Core.
- **Never queues commands.** If you press Engage while offline, it fails at once with a reason. Replaying an engage minutes later would be dangerous.
- **Every command gets an answer.** Either Core replies or a 4-second timeout fires. Core's refusals ("set a destination first", "critical sensor offline: front_cam") are shown verbatim.
- **Tolerates older or newer Cores.** Every status field is optional, and a missing value renders as a dash. Route geometry is accepted as `[lat, lon]` pairs or `{lat, lon}` objects, and invalid points are dropped.
- **Caps the thumbnail render rate.** Thumbnails can arrive at 10 Hz or more per camera, but they are drawn at most 4 times a second, so the UI stays smooth.

## Drive recorder

The recorder ([`src/lib/recorder.ts`](../apps/mobile/src/lib/recorder.ts)) writes the same format as everything else in TALOS, using the shared [`@talos/datalog`](../packages/datalog) package. Metro imports it straight from the monorepo. Scores on the phone, from `talos-log report` and on the fleet server are computed by the same code, so they always agree.

| Stream | Rate | Record |
| --- | --- | --- |
| GPS | ~1 Hz (what the phone gives) | `gps`: `lat`, `lon`, `alt`, `acc`, `speed`, `heading` |
| Accelerometer + gyroscope | 50 Hz | `imu`: `ax`, `ay`, `az` (m/s², gravity included); `gx`, `gy`, `gz` (rad/s), device frame |
| Buttons | when pressed | `event`: `marker`, `hazard` (with position) |

**Calibration.** With the car parked and the phone in its mount, **Calibrate** measures 4 seconds of accelerometer data. It reports:

- the gravity magnitude and its error (it should be within 3 %)
- vibration noise (it should be under 0.35 m/s² RMS)
- the mount pitch and roll

It tells you plainly if the phone is moving or tilted. The result is stored in `manifest.sensors.imu.calibration`, and the mount's yaw is estimated later from the drive itself.

**Live score.** The same `computeMetrics()` runs every 5 seconds, and every 20 seconds once a drive passes 150,000 records. A phone-only drive can score at most 70: GPS 30, IMU 20, content 20. The 30 camera points need a camera. To get them, film with a dashcam at the same time and merge it with `talos-log import`, or use the browser camera node (see [Recording](RECORDING.md)).

**Privacy.** These filters run before the file is written; the untrimmed track never leaves the phone.

- **End trim.** The first and last 200 m are cut. You can set this to 0, 200, 500 or 1000 m.
- **Private zones.** Circles you add from your current position (300 m) are cut wherever the drive passes through them.
- **Coarse time.** The start time is rounded to the minute, and all record times are relative to the start.
- **No identity.** No device identifiers are stored. The contributor handle is optional.

If the drive is too short to survive the trim, it is kept on the phone but marked not shareable, with the reason. The privacy filter is never weakened silently.

**Upload.** The app sends `POST <fleet>/v1/contributions` with the zip as the body and an optional `Bearer` token. Each server answer is shown in plain words:

| Answer | Shown as |
| --- | --- |
| 201 | Accepted into the dataset, or held for review, with the grade |
| 200 `duplicate` | Already uploaded |
| 401 | The server needs a token |
| 413 | Too large |
| 422 | Rejected, with the first validation problem |
| 429 | Hourly limit reached |

You can also **Share file** the `.talos.zip` to anywhere: Drive, email, a laptop.

### Recorder edge cases

| Case | What happens |
| --- | --- |
| App killed, phone dies, crash mid-drive | Records are journalled to `drives/<id>/journal.ndjson` every 3 s. On the next launch, **Interrupted recordings** offers **Finish**, which skips a torn last line and applies the privacy filter. The journal is deleted once the trimmed zip exists. |
| Mock-location app active | Mocked fixes are dropped and counted, and the manifest notes say so. |
| Phone reports speed or heading as −1 or null | The field is left out of that fix. |
| The same fix delivered twice | Dropped. |
| A GPS jump of more than 200 m | Ignored by the live distance counter; the quality score counts it as a jump. |
| No gyroscope or accelerometer | Records GPS only, with a warning. |
| Location permission denied, or GPS switched off | Recording doesn't start, and you are told why. |
| Very long drive | Stops cleanly at 1.2 M records (about 6 hours at 50 Hz) with a warning, instead of running out of memory. |
| You switch tabs while recording | All tabs stay mounted, so recording continues. |
| Screen sleep | The Record tab keeps the screen on while recording. You can turn this off in Settings. |

**Limitation.** Expo Go can't record in the background on Android. Keep the app open, with the phone on a charger. A development build with a foreground service could lift this; see [Roadmap](ROADMAP.md).

## Demo car

[`src/lib/demo.ts`](../apps/mobile/src/lib/demo.ts) implements the same interface as the Core client. A car drives the C-Hexagon round India Gate with:

- four signalised approaches on a 58 s cycle
- a lead car that speeds up and slows down
- traffic in both lanes
- a pedestrian who now and then steps out, triggering YIELD or AEB depending on time to collision

It obeys the same commands:

- **Engage.** Refused while a sensor is down.
- **Destination.** A straight-line route; the car arrives, stops, and returns to the loop 8 s later.
- **Hazard reports.** They appear on the map.

**Simulate a camera fault** (in Settings) runs the safety chain: DEGRADED → MRM → a controlled stop → DISENGAGED, with banners and vibration.

## Map and search

- **Map.** Leaflet runs in a WebView. Tiles come from openstreetmap.org, darkened with a CSS filter. That is fine for personal use under the [OSM tile policy](https://operations.osmfoundation.org/policies/tiles/). For a fleet, set **Settings → Map tiles** to your own XYZ server (https only).
- **Search.** Nominatim is called only when you press search, never per keystroke. Searches are spaced at least 1.1 s apart, the app identifies itself in the User-Agent, and results are biased to about 25 km around the car.
- **Offline.** Without internet, the map says so, and every other screen keeps working over the local link to Core.

## Code layout

```
apps/mobile/
├─ App.tsx                    tab shell, toasts; every screen stays mounted
├─ index.ts                   polyfills (TextDecoder, structuredClone) then the app
├─ metro.config.js            imports @talos/datalog from the monorepo; node:* → empty module
├─ src/lib/core.ts            Core viewer client (reconnect, stale detection, replies, thumbnails)
├─ src/lib/demo.ts            simulated car with the same interface
├─ src/lib/store.tsx          React context: link, status, events, thumbnails, route, hazards, haptics
├─ src/lib/recorder.ts        calibration, recorder, journal, recovery, privacy, upload
├─ src/lib/settings.ts        persisted settings (AsyncStorage) with validation
├─ src/components/            UI kit (cards, chips, hold button, sparkline), map WebView, header and alerts
├─ src/screens/               Drive, Map, Sensors, Events, Record, Settings
└─ test/                      node --test: URL parsing, geometry, base64, demo safety chain
```

## Develop and verify

```bash
cd apps/mobile
npm run typecheck                                   # tsc, strict
npm test                                            # 7 tests on the pure logic (Node ≥ 22.18)
npx expo export --platform android                  # proves the Android bundle builds
npx expo start --web                                # browser preview (map in an iframe; no sensors)
```

The screenshots on the website are taken from this browser preview, connected to a real Core with the simulator attached.

To build a standalone APK instead of using Expo Go: `npx eas-cli build -p android --profile preview` (needs a free Expo account; the `preview` profile in `eas.json` builds an installable APK), or `npx expo prebuild && cd android && ./gradlew assembleRelease`.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| Chip says OFFLINE | Is Core running (`curl http://<ip>:8080/api/health`)? Are the phone and Core on the same network? Some routers isolate Wi-Fi clients; use a hotspot. |
| Chip says NO DATA | Connected but silent: Core is overloaded or frozen, or the network drops packets. The app reconnects by itself after 6 s. |
| "set a destination first" | Core won't engage without a route. Pick one on the Map tab. |
| "critical sensor offline: …" | A camera node that Core treats as critical is not sending frames. See the Sensors tab. |
| "Vehicle adapter … not connected" | Core can plan but has nothing to drive: start the simulator, or check the CAN/serial adapter ([Vehicle integration](VEHICLE_INTEGRATION.md)). |
| Map is blank | No internet for tiles, or the custom tile URL is wrong. |
| Upload says 401 | The fleet server has `FLEET_CONTRIB_TOKEN` set. Ask its operator for the token. |
| Expo Go says the SDK is incompatible | Update Expo Go from the Play Store; the app targets SDK 58. |
