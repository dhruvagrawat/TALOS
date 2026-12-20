# TALOS mobile (Android, Expo Go)

The TALOS app has two jobs. It is the cockpit for a TALOS car, and it records drives for the open dataset.

- **Cockpit.** A live dashboard, the map and destination, camera thumbnails, hold-to-engage and one-tap disengage, hazard reports, and an event log.
- **Drive recorder.** GPS plus 50 Hz IMU, a parked calibration step, a live quality score, privacy trim and private zones, crash recovery, and upload.
- **Demo car.** A built-in simulated car, so every screen works without hardware.

```bash
npm install
npx expo start            # scan the QR code with Expo Go (Play Store)
```

To connect to TALOS Core, run `npm start -w @talos/core` at the repo root. Then, in the app, enter the laptop's address under **Settings → Connect to → TALOS Core**.

| Command | What it does |
| --- | --- |
| `npm run typecheck` | Strict TypeScript |
| `npm test` | Unit tests for the link, geometry, base64 and the demo safety chain |
| `npm run export:android` | Proves the Android bundle builds |
| `npx expo start --web` | Browser preview |

Full guide: [docs/MOBILE_APP.md](../../docs/MOBILE_APP.md).

This package is not an npm workspace on purpose. React Native wants its own `node_modules`. Metro pulls the shared [`@talos/datalog`](../../packages/datalog) package straight from the monorepo (see `metro.config.js`).
