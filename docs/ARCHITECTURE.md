# Architecture

TALOS is a **camera-first, hardware-agnostic** autonomy stack. Its premise: the cheapest sensors that can drive are the cameras people already own, so the system must accept *any* camera, mounted *anywhere*, over *any* link — and still react in tens of milliseconds.

## System overview

```mermaid
flowchart LR
  subgraph Vehicle["In / on the vehicle"]
    P1["📱 Phone<br/>/camera page<br/>video · GPS · IMU"]
    P2["🎥 Dashcam / IP cam / GoPro<br/>camera-bridge (ffmpeg)"]
    SIM["🏙️ 3D simulator<br/>4 virtual cameras"]
    subgraph CORE["TALOS Core — edge brain (services/core)"]
      HUB["Sensor hub<br/>latest-wins · bandwidth budget"]
      PER["Perception backend<br/>passthrough · http(YOLO)"]
      LOC["Localisation<br/>sim pose · GNSS/IMU"]
      AP["@talos/autopilot<br/>Tracker → Planner → Safety"]
      RT["Router<br/>road graph A* · OSRM"]
      VA["Vehicle adapter<br/>sim · dry-run · drive-by-wire"]
    end
    APP["🗺️ Driver app<br/>OSM navigation · engage · hazards"]
  end
  FLEET["☁️ TALOS Fleet — master server<br/>ride reports · hazard map · KPIs"]
  ML["🧠 ml/<br/>perception service · training · ride memory"]

  P1 -- binary frames / WS --> HUB
  P2 -- binary frames / WS --> HUB
  SIM -- sim_state + video / WS --> HUB
  HUB --> PER --> AP
  LOC --> AP
  RT --> AP
  AP --> VA
  VA -- control --> SIM
  APP <-- status · thumbnails · commands --> CORE
  CORE -- ride & hazard reports --> FLEET
  FLEET -- hazards for future rides --> CORE
  PER <-. HTTP .-> ML
  FLEET -. datasets .-> ML
```

## Monorepo layout

| Path | Package | Runs on | Responsibility |
| --- | --- | --- | --- |
| `packages/protocol` | `@talos/protocol` | Node + browser | 24-byte-header binary frames, JSON message types, mount presets |
| `crates/talos-brain` | Rust crate | Native (vehicle) + WebAssembly | **The driving brain**: camera model & monocular ranging, multi-camera tracker, road graph & A*, lane paths, planner, safety supervisor, bandwidth allocator, `Autopilot` |
| `packages/brain` | `@talos/brain` | Node + browser | Loads the Rust brain's WebAssembly build behind the same API as `@talos/autopilot` (zero-JSON tick fast path) |
| `packages/autopilot` | `@talos/autopilot` | Node + browser | JavaScript reference implementation of the brain (parity-tested against Rust), automatic fallback; also used for simulator traffic |
| `services/core` | `@talos/core` | Edge computer (laptop, mini-PC, Pi 5, Jetson) | Sensor hub, perception backends, localisation, routing, control loop, vehicle adapters, fleet client, web-app hosting |
| `services/fleet` | `@talos/fleet` | Cloud / home server | Ride + hazard ingestion, hazard clustering, KPIs |
| `apps/web` | static | Browser | Landing page, `sim/` 3D simulator, `app/` driver app, `camera/` camera node |
| `ml/` | Python | GPU box / Jetson / cloud | YOLO perception service (`http` backend), ride-memory retrieval, training roadmap |
| `scripts/` | Node | Dev machine | `dev` orchestrator, static server, camera bridge, website build, Rust brain build + benchmark |

**The key design decision:** there is exactly one driving brain, and it runs everywhere. It is written in Rust ([`crates/talos-brain`](../crates/talos-brain)) and compiled to WebAssembly for the browser simulator and for TALOS Core on Node, and to native code for a vehicle computer. The simulator runs the very same brain in-browser (so the hosted demo is real), and Core runs it on the vehicle. "What you test is what you drive." The JavaScript version (`@talos/autopilot`) is kept as a readable reference and automatic fallback; a parity test requires both to make the same decision on every tick. See [Performance & the Rust brain](PERFORMANCE.md).

## Data flow & timing budget

One control cycle at the default 20 Hz (50 ms):

| Stage | Where | Typical cost | Notes |
| --- | --- | --- | --- |
| Capture + JPEG encode | camera node / bridge | 5–15 ms | Hardware JPEG on phones; resolution/quality from the Core's budget |
| Network | Wi-Fi / USB tether / LTE | 2–40 ms | Binary frames, no base64; one WebSocket per sensor |
| Ingest | Core sensor hub | < 0.1 ms | Zero-copy decode, **latest-wins** (never queue frames) |
| Detection | on-device, sim, or `ml/serve` | 5–30 ms | Runs in parallel per camera, one in-flight request per camera |
| Tracking + planning + safety | Core | **1–13 µs** (measured) | Rust brain; O(objects × cameras); see [PERFORMANCE.md](PERFORMANCE.md) |
| Actuation | vehicle adapter | < 1 ms + vehicle | Simulator, shadow log, or drive-by-wire |

Every stage drops stale work instead of queuing it: if the network hiccups, TALOS acts on the newest information available, and the safety supervisor brings the car to a controlled stop if critical sensors fall silent for `TALOS_SENSOR_TIMEOUT_MS` (400 ms by default).

## Components

### Sensor hub (`services/core/src/sensors.js`)
* Registers every sensor from its `hello` (id, source, mount position, resolution, field of view, kinds).
* Allocates the shared uplink with `allocateBandwidth()`: weight ∝ priority^1.5 (front 5, corners 4, sides/rear 3, cabin 1). It walks a ladder of (fps, quality, scale) until each camera fits its share, preferring frame rate for high-priority views.
* Self-calibrates the JPEG size model against the bytes actually received and re-balances every 2 s, pushing `config` messages to cameras when their budget changes.
* Keeps only the newest frame per camera and forwards ≤ 7 fps thumbnails to dashboards, skipping slow viewers instead of buffering.

### Perception backends (`services/core/src/perception.js`)
* `passthrough` — detections are produced upstream (simulator, or the phone's on-device model). Zero server cost.
* `http` — frames are POSTed to an inference service (`ml/serve`, any YOLO). One request in flight per camera; newer frames replace pending ones.
* Output contract: `{cls, score, bbox:[x,y,w,h], state?}` in image pixels. Everything 3D happens in the autopilot.

### Autopilot (`packages/autopilot`)
`Autopilot.tick({t, pose, speed, detections})` →
1. **CameraModel.locate** lifts each 2D box into the vehicle frame (flat-ground ranging, object-height fallback).
2. **Tracker** merges overlapping cameras, associates to tracks, estimates velocity by least squares.
3. **Planner** computes steering (pure pursuit) and acceleration (IDM over virtual leads: vehicles, crossing pedestrians, red lights, curves, destination) plus AEB.
4. **SafetySupervisor** enforces overrides, watchdogs and rate limits.

See [PERCEPTION_AND_PLANNING.md](PERCEPTION_AND_PLANNING.md) and [SAFETY.md](SAFETY.md).

### Localisation (`services/core/src/localization.js`)
* Simulator: pose streamed with each `sim_state`.
* Real world: phone GNSS (+ heading) projected into a local metric frame anchored at the first fix.
* Roadmap: visual-inertial odometry + map matching to OSM lanes (same interface).

### Routing (`services/core/src/routing.js`)
* If the vehicle provides a road graph (the simulator does), A* by travel time, then lane-level paths offset to the right-hand lane with corner fillets and stop-line annotations.
* Otherwise OSRM (OpenStreetMap) routes between lat/lon points.

### Fleet (`services/fleet`)
Ride summaries (distance, autonomous distance, mode times, disengagements, hard-brake events, sensor set) and hazard reports. Hazards are clustered on a ~50 m grid with confidence from independent reporters and recency. See [FLEET.md](FLEET.md).

## Coordinate frames

| Frame | Axes | Used by |
| --- | --- | --- |
| **World (local metric)** | x = east, y = **south**, yaw from +x towards +y | planner, tracker, routing |
| **Ego** | x forward, y **right**, z up | camera mounts, detections → ego |
| **Camera** | forward, right, down | pinhole projection |
| **three.js** | x = world x, y = up, z = world y | simulator rendering (`rotation.y = -yaw`) |
| **Geographic** | lat/lon (WGS84) | driver app, fleet; `LocalProjection` converts |

Choosing y = south keeps the world right-handed together with the 3D renderer *and* makes a north-up map render without flips. Positive steering turns right.

## Design principles

1. **Any sensor, declared not calibrated.** A mount preset + field of view gets you driving; precise calibration is an improvement, not a prerequisite.
2. **Latest information wins.** Never queue sensor data on the hot path.
3. **One brain, everywhere.** The same autopilot code in simulator, edge server and tests.
4. **Safety is a separate, boring layer.** Planners may be clever (or learned); the supervisor is small, deterministic and tested.
5. **Plain protocols.** WebSocket + 24-byte binary header + JSON. Debuggable with a browser.
6. **No build step for the web apps.** ES modules + import maps; deployable to any static host.
