# Simulator

`apps/web/sim/` — a three.js world that runs in any modern browser, with no build step and no binary assets (all textures are generated procedurally at load time).

## What's in the world

* **City:** 6 × 6 street grid (110 m blocks), two-lane roads with dashed centre lines, edge lines, stop lines and zebra crossings; BSP-subdivided blocks of buildings with six facade styles (taller downtown), three parks, street trees, street lights, a forest ring and distant hills.
* **Signals:** every intersection except the four corners runs a fixed-time controller (15 s green, 3 s yellow, 1.5 s all-red per axis) with a random offset. Heads hang over the lanes and face oncoming traffic.
* **Traffic:** ~26 NPC vehicles (cars, SUVs, vans, buses) driving random routes with the **same `Planner` as TALOS**, using ground-truth perception. Stuck vehicles respawn out of sight.
* **Pedestrians:** walk the sidewalks, wait at the kerb and cross on walk phases. Press `J` to make one step into the road in front of the TALOS car.
* **Time of day & weather:** physically based sky, sun/moon light with shadows, lit windows, street and head lights at night; a visibility slider adds fog and shortens detection range.

## The TALOS vehicle and its sensors

The white car with the cyan light bar has four cameras (`apps/web/sim/sensors.js`):

| Camera | FOV | Resolution (model) | Mount |
| --- | --- | --- | --- |
| front | 90° | 640 × 360 | `MountPresets.front` |
| left / right | 100° | 480 × 270 | `MountPresets.left/right` |
| rear | 100° | 480 × 270 | `MountPresets.rear` |

Each camera is simultaneously a three.js camera (rendered into the feed thumbnails) and an autopilot `CameraModel` with the *same* intrinsics/extrinsics. The **simulated detector** projects every actor's 3D box through the `CameraModel`, then applies:

* building occlusion (line-of-sight test against building footprints) and object-vs-object occlusion,
* range limits that shrink with visibility,
* distance-dependent miss probability, box jitter and score noise,
* traffic-light readability only when the head faces the camera.

From there on it is the real stack: monocular ranging, multi-camera tracking, planning and safety. The minimap shows ground truth (grey/yellow) **and** what TALOS believes (orange squares) so you can see perception errors.

The ego vehicle has actuator dynamics (steering-rate limit, 150 ms longitudinal lag), so the controller is not driving an idealised model.

## Controls

| Key | Action |
| --- | --- |
| `E` | Engage / disengage |
| `W A S D` / arrows, `Space` | Manual driving — overrides the autopilot instantly (counted as a takeover) |
| Click minimap / `R` | Set destination / random destination |
| `J` | Pedestrian steps out ahead |
| `C` | Camera: chase · orbit · hood · top · cinematic |
| `M` / `F` | Big map / hide camera feeds |
| `T` / `P` | Sim speed 1×/2×/4× / pause |
| `H` | Help |

**Autoplay demo** (on by default) picks destinations, engages, and triggers a jaywalker every ~40 s.

URL parameters: `?seed=`, `?hour=`, `?traffic=`, `?cam=`, `?autoplay=0`, `?lowres` (for slow GPUs), `?brain=core`, `?core=ws://host:8080/ws/sim`.

## In-browser vs TALOS Core brain

| | In-browser | TALOS Core |
| --- | --- | --- |
| Where the autopilot runs | The page (same `@talos/autopilot` code) | `services/core` over `/ws/sim` |
| Needs a server | No (any static host, e.g. Vercel) | `npm run dev` |
| Sim speed | 1×, 2×, 4× | Locked to 1× (Core runs on wall-clock time) |
| Extras | — | Driver app, live video to dashboards, fleet reports, Core logs |

In bridge mode the simulator sends `sim_state` (pose, speed, per-camera detections) at 20 Hz and a 5 fps JPEG of the front camera; Core replies with `control`. If the browser can't keep up (e.g. software rendering) the Core's watchdog will — correctly — perform a minimal-risk stop.

## Extending

* **New scenario:** add a function in `main.js` that spawns actors (see `spawnJaywalker`) and bind it to a key or URL parameter.
* **New sensor:** add an entry to `RIG` in `sensors.js` (id, position, fov, resolution) and a tile in `index.html`.
* **Different city:** `buildCity()` takes a seed; change `CITY.N` / `CITY.SPACING` for size, or replace the generator with OSM import (the planner only needs a `RoadGraph`).
* **Headless runs:** everything is exposed on `window.talos` for Playwright-driven regression tests.
