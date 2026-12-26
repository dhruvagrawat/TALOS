<p align="center">
  <img src="apps/web/assets/favicon.svg" width="72" alt="TALOS logo" />
</p>

<h1 align="center">TALOS</h1>

<p align="center"><b>Self-driving from the cameras you already have.</b><br/>
An open, camera-first, hardware-agnostic autonomy stack: a driving brain written in Rust, all of New Delhi rebuilt from OpenStreetMap to drive it in, an open drive-data format, laptop-scale training, and an Android app.</p>

<p align="center">
  <a href="https://talos.dhruvagrawat.com"><b>🌐 Website</b></a> ·
  <a href="https://talos.dhruvagrawat.com/drive"><b>🚗 Drive Delhi</b></a> ·
  <a href="#quick-start"><b>▶ Run it</b></a> ·
  <a href="docs/tutorials/README.md"><b>Tutorials</b></a> ·
  <a href="#see-it-in-action">See it in action</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#whats-inside">What's inside</a> ·
  <a href="docs/README.md">Docs</a>
</p>

<p align="center">
  <a href="https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fdhruvagrawat%2FTALOS"><img src="https://vercel.com/button" alt="Deploy with Vercel" /></a>
</p>

<p align="center"><img src="docs/media/delhi-drive.gif" alt="TALOS driving itself through central New Delhi, seen from a helicopter camera: real OpenStreetMap roads, a canal, trees and buildings. Left: speed, gear, pedals, steering and vehicle dynamics. Right: planner mode, next signal, the four camera feeds with detection boxes and the tracked people, cars and traffic lights with time to collision." width="900" /></p>

<p align="center"><sub>Real footage of the Delhi simulator. Nobody is driving: the Rust brain sees the city only through the car's four virtual cameras.</sub></p>

---

## What is TALOS?

Most self-driving stacks start with a $10,000 sensor roof. TALOS starts with what's in your pocket.

* **Any camera, any direction.** Phones, dashcams, GoPros, IP cameras, USB/HDMI capture: front, rear, sides, corners, cabin. Declare where it's mounted and its field of view; TALOS does the geometry.
* **One fast brain, written in Rust.** *TALOS Core* ingests every feed over WebSocket, keeps them inside a bandwidth budget, fuses them into one 3D picture of the road, plans and drives. A full decision cycle takes **1–3 µs** natively, with no garbage-collector pauses.
* **The human always wins.** A small, deterministic safety supervisor rate-limits every command, watches every critical sensor, and brings the car to a controlled stop if anything goes quiet.
* **Navigation for people.** A driver app with OpenStreetMap search and routing, live camera thumbnails, one-tap engage and hazard reporting.
* **Every ride makes the next one better.** Rides and hazards flow to a *fleet* ("master") server that builds a shared hazard map and feeds future training and retrieval.
* **Test before you drive, in a real city.** All of Delhi NCT from OpenStreetMap at 1:1: 36,500 km of roads, flyovers and underpasses, 1,944 signalised junctions, metro lines on their viaducts and 259 stations, 415,000 buildings and street lights. A vehicle-dynamics car with every number on screen, traffic, pedestrians, day/night and haze; the *real* brain drives using only its virtual cameras.
* **Data anyone can contribute.** One drive-log format for the simulator, phones, dashcams and cars, with calibration, a quality score out of 100 and privacy filters. Record a drive with your phone and upload it to the open dataset.
* **Train on a laptop.** `talos-ml`: a driving gym on the real Delhi road graph, behaviour cloning → DAgger → PPO on a CPU, promotion gates, ONNX export, and retrieval (RAG) over the docs and your drives with open models.
* **A cockpit in your pocket.** An Expo Go Android app: live dashboard, map and destination, camera feeds, hold-to-engage, hazard reports, and the drive recorder.

> ⚠️ **Research project.** TALOS is not certified for public roads. Do not use it to control a real vehicle outside a closed course. See [docs/SAFETY.md](docs/SAFETY.md).

## See it in action

Every clip below was recorded from the actual apps in this repository, frame by frame in a headless browser.

### Driving New Delhi

<img src="docs/media/delhi-panels.gif" alt="The Delhi simulator: TALOS drives round Connaught Place's Outer Circle. Left: speed, speed limit, rpm, gear, pedals, steering and the friction circle, then accelerations, power, fuel, grade, odometer and position. Right: planner mode, target speed, next signal, the four camera feeds and the tracked objects with range and time to collision" width="900" />

Real OpenStreetMap geometry at 1:1, compiled by `tools/osm` into streamed 512 m tiles. The left panel is the car (a bicycle model with tyre slip, a powertrain with gears and rpm, brakes, fuel); the right panel is everything TALOS sees and decides. Open `apps/web/sim/delhi.html`, or **Drive Delhi** on the website. [docs/DELHI_SIMULATOR.md](docs/DELHI_SIMULATOR.md)

<img src="docs/media/delhi-heli.gif" alt="Aerial chase view following TALOS through South Delhi: roads, trees, street lights and buildings from OpenStreetMap" width="900" />

### The Android app

<table>
<tr>
<td width="25%"><img src="docs/media/mobile-drive.jpg" alt="App, Drive tab: engaged, cruising at 12 km/h, signal ahead, 407 m remaining, systems list, a big red disengage button" /></td>
<td width="25%"><img src="docs/media/mobile-map.jpg" alt="App, Map tab: OpenStreetMap with the planned route, the car and a tracked object" /></td>
<td width="25%"><img src="docs/media/mobile-sensors.jpg" alt="App, Sensors tab: live camera thumbnails from the simulator with fps, bandwidth, latency and health" /></td>
<td width="25%"><img src="docs/media/mobile-record.jpg" alt="App, Record tab: parked calibration and start recording, with mount height, privacy trim and licence" /></td>
</tr>
</table>

<table>
<tr>
<td width="34%"><img src="docs/media/mobile-demo.gif" alt="App with the built-in demo car: hold to engage, the car speeds up to 50 km/h, the map shows the route, the sensors tab lists the cameras, then a simulated front-camera fault triggers a minimal-risk stop that brings the car to a halt" /></td>
<td>

**Hold to engage, then watch the safety chain.** The demo car in the app (no hardware needed): hold the button for a second to engage, check the route on the map and the camera health on the Sensors tab, then simulate a front-camera fault from Settings. The supervisor goes to **MRM** (minimal-risk manoeuvre), brakes at a controlled 3 m/s² and tells the driver to take over.

</td>
</tr>
</table>

Connected to a real TALOS Core with the simulator attached. Hold to engage, tap to disengage; set a destination by search or long-press; one-tap hazard reports; and a drive recorder that writes scored, privacy-filtered drive logs. Runs in Expo Go, with a built-in demo car if you have no hardware. [docs/MOBILE_APP.md](docs/MOBILE_APP.md)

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

### The website

<img src="docs/media/website.gif" alt="The TALOS website: the home page hero beside the Delhi capture, the driving loop with measured cycle times, the road network by class, the tutorial path, then the documentation index and the contribute page" width="900" />

The website (`apps/site`, React + Tailwind, prerendered) carries the full documentation, the contribution guide (record a drive, calibrate, upload), and pages for the simulator, the data format, the AI stack and the app. Every page is static HTML with its own title, description, Open Graph card and structured data, plus a sitemap. It deploys to Vercel with one click, together with the simulator and the browser apps. Live at [talos.dhruvagrawat.com](https://talos.dhruvagrawat.com).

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

### Apps

| App | Path | What it does |
| --- | --- | --- |
| **Website** | `apps/site/` | React 19 + Tailwind v4, prerendered to static HTML: home, docs (every guide in `docs/`), contribute, simulator, data, AI and app pages; per-page SEO, sitemap, Open Graph |
| **Delhi simulator** | `apps/web/sim/delhi.html` | Delhi NCT from OpenStreetMap at 1:1, streamed in tiles: roads with lanes and markings, flyovers, underpasses, metro viaducts and stations, signals on real cycles, street lights, buildings, parks, water. A vehicle-dynamics car, left- and right-hand telemetry panels, traffic and pedestrians, places menu, day/night, haze, drive-log recorder |
| **Android app** | `apps/mobile/` | Expo Go: live dashboard, map + destination search, camera thumbnails, hold-to-engage, hazard reports, event log, drive recorder with calibration and upload, demo car |
| **Grid simulator** | `apps/web/sim/` | three.js city with 36 intersections, traffic lights, crosswalks, ~200 buildings, parks and street lights. Traffic uses the same planner as TALOS; pedestrians cross on walk signals. Four virtual cameras feed the real brain. Day/night, fog, traffic density, jaywalker button, five camera views (chase, orbit, hood, top, cinematic), minimap of truth vs perception, and a switch that hands the car to TALOS Core |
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
| [`packages/datalog`](packages/datalog) | TALOS Drive Log: one format for drives from the simulator, phones, dashcams and cars. Validation, quality and calibration metrics, privacy filters, GPX/NMEA/CSV importers, and the `talos-log` CLI. No dependencies; runs in Node, browsers and the app |

### Services

| Service | Endpoints | What it does |
| --- | --- | --- |
| **TALOS Core** (`services/core`, port 8080) | `WS /ws/sensor` · `/ws/sim` · `/ws/viewer` · `GET /api/status` · `/api/health` · `/api/hazards` · `POST /api/destination` · `/api/engage` · `/api/report` | The edge server. Runs the sensor hub (latest-wins, bandwidth budget), perception backends, localisation, routing (road graph or OSRM), the 20 Hz control loop with the Rust brain, vehicle adapters (sim, dry-run) and the fleet client. Also serves the web apps |
| **TALOS Fleet** (`services/fleet`, port 8090) | `POST /v1/reports` · `/v1/contributions` · `GET /v1/hazards` · `/v1/rides` · `/v1/stats` · `/health` | The master server. Stores ride reports and hazards (JSONL), clusters hazards into a map with confidence scores, computes KPIs (km, autonomous km, km per disengagement), and takes contributed drive logs: re-scores them, de-duplicates, rate-limits, and files them as accepted or for review |

### Machine learning (`ml/`)

Everything runs on a laptop CPU; nothing is pre-trained or downloaded for you. [docs/AI_ML.md](docs/AI_ML.md)

| Path | What it does |
| --- | --- |
| `ml/talos_ml/sim` | A driving gym on the real Delhi road graph (or a synthetic grid): the same signal timing, traffic and pedestrians as the browser simulator, 30 observations, 2 actions, Gymnasium wrapper |
| `ml/talos_ml/train` | Expert data collection, behaviour cloning, DAgger and PPO (with safe fine-tuning from imitation) |
| `talos-ml eval --gate` | Closed-loop evaluation on fixed routes and a promotion gate: a candidate replaces the current model only if it is no worse on collisions, red lights and leaving the road |
| `talos-ml export` | ONNX and plain-JSON weights, checked against the NumPy policy |
| `ml/talos_ml/data` | Drive-log reports, YOLO auto-labelling, face/plate blurring, checkerboard camera calibration |
| `ml/talos_ml/rag` | Retrieval over the docs and your drives (BM25 + optional embeddings) answered by an open model through Ollama, or any OpenAI-compatible server |
| `ml/serve` | FastAPI + Ultralytics YOLO `/detect` endpoint, including traffic-light colour classification. Plug it in with `TALOS_PERCEPTION=http` |

### Tooling

| Script | What it does |
| --- | --- |
| `npm run dev` | Starts Fleet + Core together (reads `.env`) |
| `npm run serve:web` | Serves the static apps on :5173 |
| `npm run camera:bridge` | ffmpeg bridge: RTSP/HTTP/USB/HDMI cameras → TALOS frames |
| `npm run build:web` | Builds the static site into `_site/` (used by Vercel) |
| `npm run build:brain` | Compiles the Rust brain to WebAssembly |
| `npm run bench:brain` | JavaScript vs WebAssembly vs native-Rust benchmark |
| `npm run osm:fetch` / `osm:compile` | Download OpenStreetMap for a region (resumable, mirror fallback) and compile it into the simulator's tiles and routing graph |
| `npx talos-log` | Inspect, validate, score, privacy-filter and import drive logs (dashcam video + GPX/NMEA/CSV) |
| `npm run dev -w @talos/site` | The website with hot reload |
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

**Just look** (Node only, no install): `npm run serve:web`, then open http://localhost:5173/apps/web/sim/delhi.html to drive New Delhi, or http://localhost:5173/apps/web/sim/ for the grid city. The Rust brain runs in your browser as WebAssembly (add `?engine=js` to compare with the JavaScript reference). Once you deploy the site to Vercel (button above), the same simulator is online.

**Run the whole stack** (Node 20+):

```bash
git clone https://github.com/dhruvagrawat/TALOS
cd TALOS
npm run setup        # checks your tools, installs, creates .env; add --all for the app and ML
npm run dev          # then open http://localhost:8080
```

`npm run doctor` re-checks your setup at any time: tools, the prebuilt brain, the Delhi world files and free ports.

| Open | What you get |
| --- | --- |
| http://localhost:8080 | Launcher: live status of Core and Fleet, links to every app |
| http://localhost:8080/apps/web/sim/?brain=core | The simulator, now driven **by TALOS Core** over WebSocket |
| http://localhost:8080/apps/web/app/ | Driver app: map, route, engage, live feeds, hazard reports |
| http://localhost:8080/apps/web/camera/ | Camera node: open it on a phone (phones need HTTPS, see [SENSORS.md](docs/SENSORS.md)) |
| http://localhost:8090/v1/stats | Fleet KPIs (km, autonomous km, km per disengagement) |

**Add a dashcam / IP camera / GoPro** (needs `ffmpeg`):

```bash
npm run camera:bridge -- --input rtsp://user:pass@192.168.1.50/stream1 --position front --fov 110
```

**Tests:** `npm test` covers the protocol, camera geometry, tracker, routing, planner scenarios (red lights, flickering detections, pedestrians, AEB), the safety supervisor, the bandwidth allocator, the fleet server, **Rust ⇄ JavaScript parity**, and a closed-loop integration test where a real Core drives a vehicle to its destination. `npm run test:rust` runs the native Rust tests. Rust is only needed to *change* the brain, because a prebuilt `.wasm` is committed.

**The Android app** (Expo Go on your phone):

```bash
npm run setup -- --mobile
cd apps/mobile && npx expo start
```

Scan the QR code with Expo Go. It opens in demo mode; in Settings, point it at `ws://<your-computer's-LAN-IP>:8080` to drive the real stack. [docs/MOBILE_APP.md](docs/MOBILE_APP.md)

**Training on a laptop** (Python 3.10+):

```bash
npm run setup -- --ml-train && source ml/.venv/bin/activate && cd ml
talos-ml collect --episodes 200 --out data/expert            # expert demonstrations, ~4 min
talos-ml train bc --data data/expert --out runs/bc
talos-ml train dagger --init runs/bc --data data/expert --out runs/dagger
talos-ml eval runs/dagger --gate                               # same fixed routes, promotion gate
```

[docs/AI_ML.md](docs/AI_ML.md) · **Contribute a drive:** [docs/RECORDING.md](docs/RECORDING.md)

Full guide: [docs/GETTING_STARTED.md](docs/GETTING_STARTED.md)

### Simulator controls

| Key | Action | Key | Action |
| --- | --- | --- | --- |
| `E` | Engage / disengage | `J` | Send a jaywalker |
| `W A S D` | Drive manually (overrides TALOS) | `C` | Cycle camera view |
| click minimap / `R` | Set / random destination | `H` | Help |

URL options: `?brain=core` (TALOS Core drives) · `?engine=js` (JavaScript brain) · `?cam=hood|orbit|top|cinematic` · `?hour=19.5` · `?traffic=40` · `?seed=7` · `?autoplay=0` · `?lowres`. More: [docs/SIMULATOR.md](docs/SIMULATOR.md)

## Tutorials

Step-by-step guides. Each starts from a fresh clone, says what you need, and ends with a check that it worked. Every one was run end to end while it was written.

| | Tutorial | Time |
| --- | --- | --- |
| 1 | [Drive New Delhi in your browser](docs/tutorials/01-drive-delhi.md) | 10 min |
| 2 | [Run the whole stack: TALOS Core drives the simulator](docs/tutorials/02-run-the-stack.md) | 15 min |
| 3 | [Turn a phone, webcam or dashcam into a camera](docs/tutorials/03-phone-as-camera.md) | 20 min |
| 4 | [Control the car from the Android app](docs/tutorials/04-mobile-app.md) | 20 min |
| 5 | [Record a drive with your phone and contribute it](docs/tutorials/05-record-a-drive.md) | 10 min + drive |
| 6 | [Import dashcam footage](docs/tutorials/06-import-dashcam.md) | 15 min |
| 7 | [Train a driving policy on your laptop](docs/tutorials/07-train-a-policy.md) | 30 min |
| 8 | [Ask the docs with a local model (RAG)](docs/tutorials/08-ask-the-docs.md) | 15 min |
| 9 | [Plug in a real object detector](docs/tutorials/09-real-detector.md) | 20 min |
| 10 | [Build your own city from OpenStreetMap](docs/tutorials/10-your-city.md) | 20 min |
| 11 | [Shadow mode and writing a vehicle adapter](docs/tutorials/11-vehicle-adapter.md) | 30 min |
| 12 | [Change the Rust brain](docs/tutorials/12-change-the-brain.md) | 30 min |
| 13 | [Deploy the website and simulators to Vercel](docs/tutorials/13-deploy.md) | 10 min |

## Monorepo

```
talos/
├── apps/
│   ├── site/              the website: React + Tailwind, prerendered docs, contribute, SEO
│   ├── mobile/            Android app (Expo Go): dashboard, map, control, recorder
│   └── web/               static web apps (no build step)
│       ├── sim/           simulators (three.js): delhi.html (OpenStreetMap) and the grid city
│       │   └── worlds/    compiled worlds (Delhi: 10,959 tiles + routing graph)
│       ├── app/           driver app (Leaflet + OpenStreetMap)
│       └── camera/        camera node: any phone/webcam becomes a sensor
├── crates/
│   └── talos-brain/       🦀 THE BRAIN in Rust: camera model, tracker, road graph, planner, safety, budget
├── packages/
│   ├── brain/             @talos/brain: the Rust brain as WebAssembly (prebuilt .wasm)
│   ├── autopilot/         JavaScript reference implementation of the brain (parity-tested fallback)
│   ├── protocol/          binary frame + JSON message protocol (Node & browser)
│   └── datalog/           TALOS Drive Log: format, metrics, privacy, importers, talos-log CLI
├── services/
│   ├── core/              TALOS Core, the edge server: sensors, perception, control loop, adapters
│   └── fleet/             TALOS Fleet, the master server: rides, hazard map, KPIs
├── ml/                    talos_ml: driving gym, BC/DAgger/PPO, eval gates, ONNX, data tools, RAG; YOLO service
├── tools/osm/             OpenStreetMap fetch + compile into simulator worlds
├── scripts/               setup + doctor, dev orchestrator, static server, camera bridge, website build, docs check, brain build + benchmark
└── docs/                  reference guides, tutorials/ (step by step), and the GIFs in docs/media/
```

## Documentation

| | |
| --- | --- |
| [Getting started](docs/GETTING_STARTED.md) | Prerequisites, one-command setup, run every part, tests, configuration |
| [Tutorials](docs/tutorials/README.md) | 13 step-by-step walkthroughs |
| [Architecture](docs/ARCHITECTURE.md) | Components, data flow, timing budget, coordinate frames |
| [Sensors & cameras](docs/SENSORS.md) | Supported sources, mounting, calibration, bandwidth, HTTPS |
| [Perception & planning](docs/PERCEPTION_AND_PLANNING.md) | The maths: ranging, tracking, routing, pure pursuit, IDM, AEB |
| [Safety](docs/SAFETY.md) | Supervisor state machine, guarantees, operating rules |
| [Vehicle integration](docs/VEHICLE_INTEGRATION.md) | Adapter interface, shadow mode, drive-by-wire options |
| [Protocol & API](docs/PROTOCOL.md) | Wire format, WebSocket messages, REST |
| [Delhi simulator](docs/DELHI_SIMULATOR.md) | OpenStreetMap pipeline, what is modelled, vehicle dynamics, panels, building other cities |
| [Grid simulator](docs/SIMULATOR.md) | World, sensors, controls, bridge, extending |
| [Drive log format](docs/DATA_FORMAT.md) | The TALOS Drive Log: files, fields, metrics, quality score, privacy |
| [Recording drives](docs/RECORDING.md) | Phone, dashcam and car recording; calibration; uploading |
| [Mobile app](docs/MOBILE_APP.md) | The Android app: screens, protocol, recorder, edge cases, building an APK |
| [AI / ML](docs/AI_ML.md) | Gym, imitation and reinforcement learning, gates, export, RAG with open models |
| [Fleet server](docs/FLEET.md) | Reports, hazard map, KPIs, scaling, ride memory |
| [ML package](ml/README.md) | `talos-ml` commands and layout |
| [Performance & the Rust brain](docs/PERFORMANCE.md) | Latency breakdown, why Rust, engines, benchmarks |
| [Rust brain crate](crates/talos-brain/README.md) | Modules, native use, WebAssembly interface |
| [Deployment](docs/DEPLOYMENT.md) | Vercel (website), edge hardware, services |
| [Contributing](CONTRIBUTING.md) | Code, drives, dashcam footage, labels, cities |
| [Roadmap](docs/ROADMAP.md) | What's next |

## Deploying the website

The website, the simulators and the browser apps deploy together as one static site, and `vercel.json` is included. Import the repository in Vercel (or use the button at the top) and deploy; no settings are needed. Vercel runs `node scripts/build-web.mjs`, which builds the website into the root of `_site/` and copies the simulators (with the compiled Delhi world) and apps beside it. `/drive` opens the Delhi simulator. Details: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). You don't need to write code: **record a drive** with the app or a dashcam and upload it, label frames, or compile your own city for the simulator ([docs/CONTRIBUTING.md](CONTRIBUTING.md)). Code ideas especially welcome: on-device detectors, lane detection, visual odometry, better traffic behaviour in the Delhi simulator, and vehicle adapters (shadow mode first!).

## License

[MIT](LICENSE)
