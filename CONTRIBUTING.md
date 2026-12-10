# Contributing to TALOS

Thanks for helping build open, affordable autonomy!

## Setup
```bash
npm install
npm test            # must pass
npm run dev         # Core :8080 + Fleet :8090
npm run serve:web   # static web apps only, :5173
```

## Ground rules
* **Safety first.** Changes to `packages/autopilot/src/safety.js` or anything that sends commands to a vehicle need a test that demonstrates the behaviour, and a second reviewer.
* **One brain.** Driving logic belongs in `packages/autopilot` (dependency-free, runs in Node *and* browsers). Don't fork logic into the simulator or Core.
* **Never queue sensor data on the hot path.** Drop stale work instead.
* **No build step for `apps/web`.** Plain ES modules + import maps.
* Keep the protocol backwards compatible; bump `PROTOCOL_VERSION` for breaking changes.

## Style
* 2-space indentation, single quotes, semicolons, `const` by default.
* Document *why*, not *what*. Public functions get a short JSDoc with units (metres, m/s, radians, ms).
* Coordinate frames: see `docs/ARCHITECTURE.md#coordinate-frames`.

## Pull requests
* Describe the behaviour change and how you tested it (unit test, simulator scenario, recording replay).
* Screenshots/GIFs for UI changes.
* Do not commit credentials, recordings of public roads with identifiable people, or model weights.
