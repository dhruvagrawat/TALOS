<p align="center">
  <img src="apps/web/assets/favicon.svg" width="72" alt="TALOS logo" />
</p>

<h1 align="center">TALOS</h1>

<p align="center"><b>Self-driving from the cameras you already have.</b><br/>
An open, camera-first, hardware-agnostic autonomy stack, with a driving brain written in Rust and a 3D simulator that runs in your browser.</p>

<p align="center">
  <a href="https://talos.dhruvagrawat.com"><b>🌐 Live demo</b></a> ·
  <a href="#quick-start"><b>▶ Run it</b></a> ·
  <a href="#see-it-in-action">See it in action</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#whats-inside">What's inside</a> ·
  <a href="docs/README.md">Docs</a>
</p>

<p align="center">
  <a href="https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fdhruvagrawat%2FTALOS"><img src="https://vercel.com/button" alt="Deploy with Vercel" /></a>
</p>

<p align="center"><img src="docs/media/drive.gif" alt="The TALOS simulator: a white car with a cyan light bar drives itself through a city, follows a car and slows for a traffic light. Four camera feeds with detection boxes run along the bottom; the planner status, minimap and brain panels are overlaid." width="900" /></p>

<p align="center"><sub>Real footage of the simulator. Nobody is driving: the Rust brain sees the city only through the car's four virtual cameras.</sub></p>

---

## What is TALOS?

Most self-driving stacks start with a $10,000 sensor roof. TALOS starts with what's in your pocket.

* **Any camera, any direction.** Phones, dashcams, GoPros, IP cameras, USB/HDMI capture: front, rear, sides, corners, cabin. Declare where it's mounted and its field of view; TALOS does the geometry.
* **One fast brain, written in Rust.** *TALOS Core* ingests every feed over WebSocket, keeps them inside a bandwidth budget, fuses them into one 3D picture of the road, plans and drives. A full decision cycle takes **1–3 µs** natively, with no garbage-collector pauses.
* **The human always wins.** A small, deterministic safety supervisor rate-limits every command, watches every critical sensor, and brings the car to a controlled stop if anything goes quiet.
* **Navigation for people.** A driver app with OpenStreetMap search and routing, live camera thumbnails, one-tap engage and hazard reporting.
* **Every ride makes the next one better.** Rides and hazards flow to a *fleet* ("master") server that builds a shared hazard map and feeds future training and retrieval.
* **Test before you drive.** A procedurally generated 3D city with traffic, pedestrians, traffic lights, day/night and fog, where the *real* brain drives using only its four virtual cameras.

> ⚠️ **Research project.** TALOS is not certified for public roads. Do not use it to control a real vehicle outside a closed course. See [docs/SAFETY.md](docs/SAFETY.md).

## See it in action

Every clip below was recorded from the actual apps in this repository, frame by frame in a headless browser.

### The simulator: a pedestrian steps out

<img src="docs/media/jaywalk.gif" alt="Hood camera view: a pedestrian walks into the road ahead and TALOS brakes to yield, then continues once the road is clear" width="900" />

Pressing **J** sends a jaywalker into the road ahead. The front camera's detector boxes the person, the tracker estimates their walking velocity, and the planner predicts that their path will cross the lane. It switches to **YIELD** and brakes smoothly, then pulls away once the lane is clear. If something appears too close to stop comfortably, **AEB** (automatic emergency braking) takes over.

<table>
<tr>
<td width="50%"><img src="docs/media/night.gif" alt="Cinematic camera at dusk with fog: street lights and headlights on, TALOS drives through the city" /></td>
<td width="50%"><img src="docs/media/bigmap.gif" alt="The big map (M key): the city grid with TALOS's cyan route and camera wedge, traffic as white dots, pedestrians as yellow dots, and orange boxes for the objects TALOS currently perceives" /></td>
</tr>
<tr>
<td><b>Dusk and fog.</b> Time of day and visibility are sliders. The virtual cameras see the same fog and darkness, so perception gets harder for real: detections are lost earlier and ranging gets noisier.</td>
<td><b>The big map</b> (press <kbd>M</kbd>). The cyan line is the lane-level route and the wedge is the front camera's view. White and yellow dots are ground truth (cars, people); orange boxes are what TALOS <i>believes</i>, so you can watch perception errors directly. Click anywhere to set a new destination.</td>
</tr>
</table>

### The driver app: pick a destination, engage, watch it drive

<img src="docs/media/app.gif" alt="Driver app: an OpenStreetMap map with the vehicle; a destination is clicked, a route appears, Engage is pressed and the car drives along the route while live camera thumbnails and status update" width="900" />

The driver app talks to TALOS Core. Here Core is driving the simulator over a WebSocket. Click the map (or search an address), and Core plans a route and sends it to the vehicle. Press **Engage** and the car drives. The panel shows the speed, the planner's mode and the safety state, plus live thumbnails from every connected camera. The **Report a hazard here** buttons (pothole, works, accident, debris, flooding…) send a report to the fleet server so future rides can avoid it.

<table>
<tr>
<td width="34%"><img src="docs/media/camera.gif" alt="Camera node on a phone: choose a mount position, press Start streaming, and the phone streams video and GPS to TALOS Core" /></td>
<td>

### The camera node: any phone becomes one of the car's eyes

Open `/apps/web/camera/` on a phone, say where it's mounted (front, rear, left, right, the corners or cabin), the lens's field of view and its height, then press **Start streaming**. The phone:

* sends JPEG frames at whatever fps, quality and resolution Core assigns it (shown live as `cfg`);
* shares GPS, compass and accelerometer data for localisation;
* can optionally run object detection **on the phone** (TensorFlow.js) and send boxes instead of relying on a server GPU;
* reports what it's sending: fps, kbps, round-trip time, GPS accuracy.

Dashcams, IP cameras and GoPros join the same way through `npm run camera:bridge` (ffmpeg).

<sub>In this recording the phone's "camera" is fed with footage from the simulator's hood camera, so the picture is synthetic but everything else (encoding, upload, stats) is the real pipeline.</sub>

</td>
</tr>
</table>

### The landing page

<img src="docs/media/landing.gif" alt="The TALOS landing page scrolling: hero animation, how it works, cameras, simulator, safety and quick start sections" width="900" />

The project website (`apps/web/index.html`) has an animated hero, the architecture overview and a button that opens the simulator. It deploys to Vercel with one click.

## How it works

```mermaid
flowchart LR
  A["📱 Phones · 🎥 dashcams · 🏄 GoPros<br/>🏙️ simulator cameras"] -- "binary JPEG frames<br/>(budgeted, latest-wins)" --> B
  subgraph B["TALOS Core (edge) · brain in Rust 🦀"]
    direction TB
    B1["2D detections<br/>(on-device · YOLO service · sim)"] --> B2["Monocular ranging<br/>pixels → metres"]
    B2 --> B3["Multi-camera tracker"]
    B3 --> B4["Planner<br/>pure pursuit + IDM<br/>signals · yield · AEB"]
    B4 --> B5["Safety supervisor"]
  end
  B5 -- "steer · accel" --> C["🚗 Vehicle adapter<br/>sim · shadow · drive-by-wire"]
  B <--> D["🗺️ Driver app"]
  B -- "ride + hazard reports" --> E["☁️ Fleet server"]
  E -- "hazard map" --> B
```

### One ride, step by step

**1. Cameras introduce themselves.** Each sensor opens a WebSocket to Core (`/ws/sensor`) and sends a `hello` message saying what it is and where it sits on the car:

```json
{ "type": "hello", "role": "sensor", "name": "Pixel (rear)", "source": "phone", "position": "rear",
  "kinds": ["camera", "gnss", "imu"], "fov": 100, "width": 1280, "height": 720,
  "mount": { "x": -2.0, "y": 0, "z": 1.3, "yaw": 180, "pitch": 6, "priority": 3 } }
```

Mount presets (front, rear, left, right, front-left, front-right, cabin) fill in sensible positions and angles, so a phone on the dashboard needs one tap.

**2. Core shares out the bandwidth.** Phones on Wi-Fi or LTE share a limited uplink. The bandwidth allocator gives each camera a share weighted by how much it matters for driving (front > sides > rear > cabin). It then picks the highest frame rate, JPEG quality and resolution that fit that share, and sends each camera a `config` message. The split is rebalanced whenever a camera joins or leaves, and corrected using the real size of each camera's frames.

**3. Frames flow as compact binary.** Images are never base64-encoded or wrapped in JSON. Each one is a 24-byte header followed by the JPEG bytes:

| Bytes | Field |
| --- | --- |
| 0–1 | magic `0x5441` ("TA") |
| 2 | protocol version |
| 3 | kind: JPEG · IMU · GNSS · detections · WebP |
| 4–7 | sequence number |
| 8–15 | capture timestamp (ms) |
| 16–19 | width, height |
| 20–23 | payload length |

Core keeps only the **newest** frame per camera (*latest-wins*). Stale frames are dropped, never queued: a 300 ms-old image is worse than none for driving.

**4. Objects are detected in 2D.** Three interchangeable backends produce boxes such as `{cls: "car", score: 0.91, bbox: [x, y, w, h]}`:
* **on the phone** (TensorFlow.js COCO-SSD), costing the server nothing;
* **an inference service** (`ml/serve`, YOLO on a GPU box or Jetson), with one request in flight per camera;
* **the simulator**, which projects ground-truth objects through each virtual camera.

**5. Pixels become metres.** For every box, the [camera model](crates/talos-brain/src/camera.rs) casts a ray through the bottom-centre of the box (where the object touches the road) and intersects it with the ground plane, using the camera's mounting height and pitch. This puts a car 20 m ahead to within a few centimetres in tests. When the bottom of the box is cut off by the image edge, it falls back to the object's known real-world height (a car is ~1.5 m tall, a person ~1.7 m).

**6. Cameras are fused into one world.** The [tracker](crates/talos-brain/src/tracker.rs) converts every observation into world coordinates using the car's pose, merges duplicates of the same object seen by overlapping cameras, and matches observations to existing tracks. It estimates each track's velocity by least squares over a ~0.9 s window. That is what lets the planner tell a pedestrian standing at the kerb from one about to step out.

**7. Where are we, and where are we going?** Localisation uses the simulator's pose, or a phone's GPS + compass, with the first fix becoming the local map origin. Routing runs **A\*** over a road graph (the simulator's city, or OpenStreetMap via OSRM). It starts on the road segment the car is already on and never asks for a U-turn. The route becomes a **lane-centre path**: offset to the right-hand lane, corners smoothed with Bézier curves, with stop lines marked at intersections and a speed limit per segment.

**8. The planner decides, 20 times a second.**
* **Steering:** *pure pursuit* aims at a point further along the lane, looking further ahead at higher speeds (4–22 m).
* **Speed:** the *Intelligent Driver Model* is evaluated against every **virtual lead**: a vehicle ahead, a pedestrian predicted to cross the lane within 3.5 s, a red or yellow light's stop line, the destination, and the speed limit for upcoming curves. The most constraining one wins and sets the mode you see in the HUD: `CRUISE`, `FOLLOW`, `YIELD`, `STOP_SIGNAL`, `CAUTION`, `ARRIVING`, `ARRIVED`.
* **Traffic lights:** a perceived light is matched to the next intersection on the route. The last seen state is remembered for ~2 s, so a flickering detection never releases a car waiting at a red. An unverified light ahead caps the speed.
* **Emergency braking:** if the time-to-collision with anything in the lane drops below 1.6 s, the planner brakes at the maximum rate (`AEB`).

**9. The safety supervisor has the last word.** Every command passes through a small state machine: `DISENGAGED → ENGAGED ⇄ DEGRADED → MRM → FAULT`.
* Any driver input disengages instantly.
* Steering is rate-limited and increases in acceleration are jerk-limited. Braking harder is never delayed.
* A non-critical camera going stale → `DEGRADED` (speed capped).
* A critical camera going silent for 400 ms, or the planner stopping → `MRM`, a minimal-risk manoeuvre: a controlled stop in lane. Once stopped it latches `FAULT` until a human resets it.

**10. The car moves, and the fleet learns.** A vehicle adapter turns `steer` + `accel` into motion: the simulator, a dry-run "shadow mode" logger, or a drive-by-wire integration. When a ride ends, Core sends a report to the fleet server (distance, autonomous distance, disengagements and their reasons, hazards). The fleet clusters hazard reports from many cars into a shared map that future rides fetch.

```mermaid
sequenceDiagram
  participant Cam as Phone / dashcam
  participant Core as TALOS Core
  participant Brain as Rust brain
  participant Car as Vehicle adapter
  participant App as Driver app
  participant Fleet as Fleet server
  Cam->>Core: hello (mount, fov, resolution)
  Core->>Cam: config (fps, quality, scale)
  App->>Core: destination (lat, lon)
  Core->>Core: A* route → lane path
  App->>Core: engage
  loop every 50 ms
    Cam-->>Core: newest JPEG frame (+ GPS / IMU)
    Core->>Brain: tick(pose, speed, detections)
    Brain-->>Core: steer, accel, mode, tracks
    Core->>Car: control
    Core-->>App: status + thumbnails
  end
  Core->>Fleet: ride report + hazards
```

Deep dives: [Architecture](docs/ARCHITECTURE.md) · [Perception & planning maths](docs/PERCEPTION_AND_PLANNING.md) · [Safety](docs/SAFETY.md) · [Protocol](docs/PROTOCOL.md)

## What's inside

### Apps (`apps/web`, static, no build step)

| App | Path | What it does |
| --- | --- | --- |
| **Landing page** | `apps/web/` | Project website with an animated hero, architecture, and links to the simulator and docs |
| **3D simulator** | `apps/web/sim/` | three.js city with 36 intersections, traffic lights, crosswalks, ~200 buildings, parks and street lights. Traffic uses the same planner as TALOS; pedestrians cross on walk signals. Four virtual cameras feed the real brain. Day/night, fog, traffic density, jaywalker button, five camera views (chase, orbit, hood, top, cinematic), minimap of truth vs perception, and a switch that hands the car to TALOS Core |
| **Driver app** | `apps/web/app/` | Leaflet + OpenStreetMap: address search (Nominatim), click-to-route, engage/disengage, speed, mode, safety state, live camera thumbnails, hazard reports and the event log |
| **Camera node** | `apps/web/camera/` | Turns any phone or webcam into a sensor: video, GPS, compass and accelerometer data, optional on-device detection. Installable as a web app |

**Inside the simulator's interface:** the top bar shows who is driving (`TALOS DRIVING` / `MANUAL`) and the safety reason. The centre card shows speed, steering, the planner's mode, target speed, the lead vehicle and its gap, the next signal's state and distance, and the distance left. On the left are controls (engage, random destination, jaywalker, camera view, time of day, visibility, traffic, sim speed, autoplay). On the right are the minimap, the **Brain** panel (in-browser Rust/WebAssembly, or TALOS Core over WebSocket, with how many objects are tracked), session stats (distance, % autonomous, takeovers, collisions) and the event log. Along the bottom are the four camera feeds with live detection boxes and ranges.

### The brain

| Path | What it is |
| --- | --- |
| [`crates/talos-brain`](crates/talos-brain) | 🦀 **The driving brain in Rust**: `camera` (pinhole model, monocular ranging), `tracker` (multi-camera fusion), `roadgraph` (A*, lane paths), `planner` (pure pursuit, IDM, signals, yield, AEB), `safety` (supervisor), `budget` (bandwidth allocator), `autopilot` (all of it behind one `tick()`). Builds to native code and WebAssembly |
| [`packages/brain`](packages/brain) | `@talos/brain`: loads the WebAssembly build behind the same API as the JavaScript version, passing each tick as flat number arrays rather than text. The prebuilt `.wasm` is committed |
| [`packages/autopilot`](packages/autopilot) | The JavaScript reference implementation. Parity tests hold it to the same decisions as Rust on every tick; it is the automatic fallback, and also drives the simulator's background traffic |
| [`packages/protocol`](packages/protocol) | The binary frame format, JSON message types and mount presets, shared by every component |

### Services

| Service | Endpoints | What it does |
| --- | --- | --- |
| **TALOS Core** (`services/core`, port 8080) | `WS /ws/sensor` · `/ws/sim` · `/ws/viewer` · `GET /api/status` · `/api/health` · `/api/hazards` · `POST /api/destination` · `/api/engage` · `/api/report` | The edge server. Runs the sensor hub (latest-wins, bandwidth budget), perception backends, localisation, routing (road graph or OSRM), the 20 Hz control loop with the Rust brain, vehicle adapters (sim, dry-run) and the fleet client. Also serves the web apps |
| **TALOS Fleet** (`services/fleet`, port 8090) | `POST /v1/reports` · `GET /v1/hazards` · `/v1/rides` · `/v1/stats` · `/health` | The master server. Stores ride reports and hazards (JSONL), clusters hazards into a map with confidence scores, and computes KPIs (km, autonomous km, km per disengagement) |

### Machine learning (`ml/`)

| Path | What it does |
| --- | --- |
| `ml/serve` | FastAPI + Ultralytics YOLO `/detect` endpoint, including traffic-light colour classification. Plug it in with `TALOS_PERCEPTION=http` |
| `ml/rag` | Ride memory: BM25 retrieval over fleet reports with a geographic filter, e.g. "what happened near here before?" |
| `ml/README.md` | Data from the fleet, training plan, retrieval roadmap |

### Tooling

| Script | What it does |
| --- | --- |
| `npm run dev` | Starts Fleet + Core together (reads `.env`) |
| `npm run serve:web` | Serves the static apps on :5173 |
| `npm run camera:bridge` | ffmpeg bridge: RTSP/HTTP/USB/HDMI cameras → TALOS frames |
| `npm run build:web` | Builds the static site into `_site/` (used by Vercel) |
| `npm run build:brain` | Compiles the Rust brain to WebAssembly |
| `npm run bench:brain` | JavaScript vs WebAssembly vs native-Rust benchmark |
| CI (`.github/workflows/ci.yml`) | rustfmt, clippy, Rust tests, a fresh WebAssembly build, and Node 20/22 tests against both the committed and freshly built `.wasm` |

## Speed: the brain is Rust

The driving brain lives in [`crates/talos-brain`](crates/talos-brain). The same code is compiled twice: to native code for the car's computer, and to WebAssembly, which the browser simulator and TALOS Core run. The original JavaScript implementation is kept as a readable reference and automatic fallback. A parity test requires both to make the **same decision on every tick** of recorded drives.

µs per decision cycle (tracking + planning + safety): *mean · p99 · worst*, from `npm run bench:brain`:

| Scene | JavaScript (V8) | Rust → WebAssembly | Rust native |
| --- | ---: | ---: | ---: |
| typical (3 objects, 3 cameras) | 3.5 · 16 · 1268 | 5.3 · 26 · 831 | **1.2 · 2.8 · 86** |
| dense (~30 objects) | 11 · 58 · 626 | 13 · 48 · 2190 | **3.1 · 10 · 52** |

The budget at 20 Hz is 50 000 µs, so the brain uses well under 0.1 % of it. What makes a car *react* faster is the camera frame rate, the network and the object detector. [docs/PERFORMANCE.md](docs/PERFORMANCE.md) breaks the latency down and lists the next optimisations in order of impact.

## Quick start

**Just look** (Node only, no install): `npm run serve:web`, then open http://localhost:5173/apps/web/sim/. The Rust brain runs in your browser as WebAssembly (add `?engine=js` to compare with the JavaScript reference). Once you deploy the site to Vercel (button above), the same simulator is online.

**Run the whole stack** (Node 20+):

```bash
git clone https://github.com/dhruvagrawat/TALOS
cd TALOS
npm install
npm run dev
```

| Open | What you get |
| --- | --- |
| http://localhost:8080/apps/web/sim/?brain=core | The simulator, now driven **by TALOS Core** over WebSocket |
| http://localhost:8080/apps/web/app/ | Driver app: map, route, engage, live feeds, hazard reports |
| http://localhost:8080/apps/web/camera/ | Camera node: open it on a phone (phones need HTTPS, see [SENSORS.md](docs/SENSORS.md)) |
| http://localhost:8090/v1/stats | Fleet KPIs (km, autonomous km, km per disengagement) |

**Add a dashcam / IP camera / GoPro** (needs `ffmpeg`):

```bash
npm run camera:bridge -- --input rtsp://user:pass@192.168.1.50/stream1 --position front --fov 110
```

**Tests:** `npm test` covers the protocol, camera geometry, tracker, routing, planner scenarios (red lights, flickering detections, pedestrians, AEB), the safety supervisor, the bandwidth allocator, the fleet server, **Rust ⇄ JavaScript parity**, and a closed-loop integration test where a real Core drives a vehicle to its destination. `npm run test:rust` runs the native Rust tests. Rust is only needed to *change* the brain, because a prebuilt `.wasm` is committed.

Full guide: [docs/GETTING_STARTED.md](docs/GETTING_STARTED.md)

### Simulator controls

| Key | Action | Key | Action |
| --- | --- | --- | --- |
| `E` | Engage / disengage | `J` | Send a jaywalker |
| `W A S D` | Drive manually (overrides TALOS) | `C` | Cycle camera view |
| click minimap / `R` | Set / random destination | `H` | Help |

URL options: `?brain=core` (TALOS Core drives) · `?engine=js` (JavaScript brain) · `?cam=hood|orbit|top|cinematic` · `?hour=19.5` · `?traffic=40` · `?seed=7` · `?autoplay=0` · `?lowres`. More: [docs/SIMULATOR.md](docs/SIMULATOR.md)

## Monorepo

```
talos/
├── apps/web/              static web apps (no build step)
│   ├── index.html         landing page
│   ├── sim/               3D simulator (three.js)
│   ├── app/               driver app (Leaflet + OpenStreetMap)
│   └── camera/            camera node: any phone/webcam becomes a sensor
├── crates/
│   └── talos-brain/       🦀 THE BRAIN in Rust: camera model, tracker, road graph, planner, safety, budget
├── packages/
│   ├── brain/             @talos/brain: the Rust brain as WebAssembly (prebuilt .wasm)
│   ├── autopilot/         JavaScript reference implementation of the brain (parity-tested fallback)
│   └── protocol/          binary frame + JSON message protocol (Node & browser)
├── services/
│   ├── core/              TALOS Core, the edge server: sensors, perception, control loop, adapters
│   └── fleet/             TALOS Fleet, the master server: rides, hazard map, KPIs
├── ml/                    perception service (YOLO), ride memory (retrieval), training roadmap
├── scripts/               dev orchestrator, static server, camera bridge, website build, brain build + benchmark
└── docs/                  guides, plus the GIFs in docs/media/
```

## Documentation

| | |
| --- | --- |
| [Getting started](docs/GETTING_STARTED.md) | Install, run, connect phones and cameras |
| [Architecture](docs/ARCHITECTURE.md) | Components, data flow, timing budget, coordinate frames |
| [Sensors & cameras](docs/SENSORS.md) | Supported sources, mounting, calibration, bandwidth, HTTPS |
| [Perception & planning](docs/PERCEPTION_AND_PLANNING.md) | The maths: ranging, tracking, routing, pure pursuit, IDM, AEB |
| [Safety](docs/SAFETY.md) | Supervisor state machine, guarantees, operating rules |
| [Vehicle integration](docs/VEHICLE_INTEGRATION.md) | Adapter interface, shadow mode, drive-by-wire options |
| [Protocol & API](docs/PROTOCOL.md) | Wire format, WebSocket messages, REST |
| [Simulator](docs/SIMULATOR.md) | World, sensors, controls, bridge, extending |
| [Fleet server](docs/FLEET.md) | Reports, hazard map, KPIs, scaling, ride memory |
| [Machine learning](ml/README.md) | Perception service, data, training roadmap |
| [Performance & the Rust brain](docs/PERFORMANCE.md) | Latency breakdown, why Rust, engines, benchmarks |
| [Rust brain crate](crates/talos-brain/README.md) | Modules, native use, WebAssembly interface |
| [Deployment](docs/DEPLOYMENT.md) | Vercel (website), edge hardware, services |
| [Roadmap](docs/ROADMAP.md) | What's next |

## Deploying the website

The landing page and simulator are a static site, and `vercel.json` is included. Import the repository in Vercel (or use the button at the top) and deploy; no settings are needed. Vercel builds `_site/` with `node scripts/build-web.mjs` and redirects `/` to the landing page. Details: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Ideas especially welcome: on-device detectors, lane detection, visual odometry, OSM city import for the simulator, and vehicle adapters (shadow mode first!).

## License

[MIT](LICENSE)
