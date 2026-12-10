<p align="center">
  <img src="apps/web/assets/favicon.svg" width="72" alt="TALOS logo" />
</p>

<h1 align="center">TALOS</h1>

<p align="center"><b>Self-driving from the cameras you already have.</b><br/>
An open, camera-first, hardware-agnostic autonomy stack — with a 3D simulator that runs in your browser.</p>

<p align="center">
  <a href="#quick-start"><b>▶ Run the simulator</b></a> ·
  <a href="docs/README.md">Documentation</a> ·
  <a href="docs/PERFORMANCE.md">Performance</a> ·
  <a href="crates/talos-brain">Rust brain</a>
</p>

<p align="center">
  <a href="https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fdhruvagrawat%2FTALOS"><img src="https://vercel.com/button" alt="Deploy with Vercel" /></a>
</p>

<p align="center"><img src="apps/web/assets/sim-preview.jpg" alt="TALOS simulator: a white car with a cyan light bar drives itself through a city; four camera feeds with detection boxes run along the bottom, a minimap and planner status are overlaid" width="900" /></p>

---

## What is TALOS?

Most self-driving stacks start with a $10,000 sensor roof. TALOS starts with what's in your pocket.

* **Any camera, any direction.** Phones, dashcams, GoPros, IP cameras, USB/HDMI capture — front, rear, sides, corners, cabin. Declare where it's mounted and its field of view; TALOS does the geometry.
* **One fast brain, written in Rust.** *TALOS Core* ingests every feed over WebSocket, keeps them inside a bandwidth budget, fuses them into a single 3D picture of the road, plans, and drives. The brain is a Rust crate compiled to native code and WebAssembly: a full decision cycle takes **1–3 µs natively**, with no garbage-collector pauses.
* **The human always wins.** A small, deterministic safety supervisor rate-limits every command, watches every critical sensor, and brings the car to a controlled stop if anything goes quiet.
* **Navigation for people.** A driver app with OpenStreetMap search and routing, live camera thumbnails, one-tap engage and hazard reporting.
* **Every ride makes the next one better.** Rides and hazards flow to a *fleet* ("master") server that builds a shared hazard map and feeds future training and retrieval.
* **Test before you drive.** A procedurally generated 3D city with traffic, pedestrians, signals, day/night and fog, where the *real* autopilot drives using only its four virtual cameras.

> ⚠️ **Research project.** TALOS is not certified for public roads. Do not use it to control a real vehicle outside a closed course. See [docs/SAFETY.md](docs/SAFETY.md).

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

1. **Capture** — each camera says where it's mounted; frames travel as 24-byte-header binary JPEG over WebSocket.
2. **Compress & budget** — Core assigns every camera a frame rate, quality and resolution so the total fits your uplink, prioritising the front view. Stale frames are dropped, never queued.
3. **Perceive & track** — 2D detections (computed on the phone, by a YOLO service, or by the simulator) are lifted into 3D with flat-ground monocular ranging, merged across overlapping cameras and tracked with least-squares velocity.
4. **Plan & supervise** — pure-pursuit lane following and an Intelligent Driver Model over "virtual leads" (vehicles, crossing pedestrians, red lights, curves, the destination), plus emergency braking; then the safety supervisor.
5. **Drive & learn** — commands go to a vehicle adapter; rides and hazards go to the fleet.

Deep dive: [Architecture](docs/ARCHITECTURE.md) · [Perception & planning](docs/PERCEPTION_AND_PLANNING.md) · [Safety](docs/SAFETY.md)

## Speed: the brain is Rust

The driving brain lives in [`crates/talos-brain`](crates/talos-brain). The same code is compiled twice: to native code for the car's computer, and to WebAssembly, which the browser simulator and TALOS Core run. The original JavaScript implementation is kept as a readable reference and automatic fallback. A parity test requires both to make the **same decision on every tick** of recorded drives.

µs per decision cycle (tracking + planning + safety): *mean · p99 · worst*, from `npm run bench:brain`:

| Scene | JavaScript (V8) | Rust → WebAssembly | Rust native |
| --- | ---: | ---: | ---: |
| typical (3 objects, 3 cameras) | 3.5 · 16 · 1268 | 5.3 · 26 · 831 | **1.2 · 2.8 · 86** |
| dense (~30 objects) | 11 · 58 · 626 | 13 · 48 · 2190 | **3.1 · 10 · 52** |

The budget at 20 Hz is 50 000 µs, so the brain uses well under 0.1 % of it. What makes a car *react* faster is the camera frame rate, the network and the object detector. [docs/PERFORMANCE.md](docs/PERFORMANCE.md) breaks the latency down and lists the next optimisations in order of impact.

## Quick start

**Just look** (no install needed): `npm run serve:web`, then open http://localhost:5173/apps/web/sim/. The Rust brain runs in your browser as WebAssembly (add `?engine=js` to compare with the JavaScript reference). Once you deploy the site to Vercel (button above), the same simulator is online.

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
| http://localhost:8080/apps/web/app/ | Driver app — map, route, engage, live feeds, hazard reports |
| http://localhost:8080/apps/web/camera/ | Camera node — open on a phone (needs HTTPS, see [SENSORS.md](docs/SENSORS.md)) |
| http://localhost:8090/v1/stats | Fleet KPIs (km, autonomous km, km per disengagement) |

**Add a dashcam / IP camera / GoPro** (needs `ffmpeg`):

```bash
npm run camera:bridge -- --input rtsp://user:pass@192.168.1.50/stream1 --position front --fov 110
```

**Tests:** `npm test` covers the protocol, camera geometry, tracker, routing, planner scenarios (red lights, flickering detections, pedestrians, AEB), the safety supervisor, the bandwidth allocator, the fleet server, **Rust ⇄ JavaScript parity**, and a closed-loop integration test where a real Core drives a vehicle to its destination. `npm run test:rust` runs the native Rust tests. Rust is only needed to *change* the brain: a prebuilt `.wasm` is committed.

Full guide: [docs/GETTING_STARTED.md](docs/GETTING_STARTED.md)

## The simulator

<table>
<tr><td>

* Procedural city: 36 signalised intersections, crosswalks, ~200 buildings, parks, street lights
* Traffic driven by the **same planner** as TALOS; pedestrians that cross on walk signals
* Four virtual cameras whose detections go through the **real** perception → tracking → planning → safety stack
* Time of day, visibility (fog), traffic density, jaywalker button, five camera views
* Minimap shows ground truth *and* what TALOS believes
* One switch to hand the car to a TALOS Core server

</td><td>

| Key | Action |
| --- | --- |
| `E` | Engage / disengage |
| `WASD` | Drive (overrides) |
| click map / `R` | Destination |
| `J` | Jaywalker |
| `C` | Camera view |
| `H` | Help |

</td></tr>
</table>

More: [docs/SIMULATOR.md](docs/SIMULATOR.md)

## Monorepo

```
talos/
├── apps/web/              static web apps (no build step)
│   ├── index.html         landing page
│   ├── sim/               3D simulator (three.js)
│   ├── app/               driver app (Leaflet + OpenStreetMap)
│   └── camera/            camera node — any phone/webcam becomes a sensor
├── crates/
│   └── talos-brain/       🦀 THE BRAIN in Rust: camera model, tracker, road graph, planner, safety, budget
├── packages/
│   ├── brain/             @talos/brain: the Rust brain as WebAssembly, same API as autopilot (prebuilt .wasm)
│   ├── autopilot/         JavaScript reference implementation of the brain (parity-tested, fallback)
│   └── protocol/          binary frame + JSON message protocol (Node & browser)
├── services/
│   ├── core/              TALOS Core — edge server: sensors, perception, control loop, adapters
│   └── fleet/             TALOS Fleet — master server: rides, hazard map, KPIs
├── ml/                    perception service (YOLO), ride memory (retrieval), training roadmap
├── scripts/               dev orchestrator, static server, camera bridge, website build, brain build + benchmark
└── docs/                  everything else
```

There is one brain: the Rust crate. It is compiled to WebAssembly for the browser and Node, and to native code for the vehicle, so the simulator, the tests and the car all run **the same code**.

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
| [Rust brain crate](crates/talos-brain/README.md) | Modules, native use, WebAssembly ABI |
| [Deployment](docs/DEPLOYMENT.md) | Vercel (website), edge hardware, services |
| [Roadmap](docs/ROADMAP.md) | What's next |

## Deploying the website

The landing page and simulator are a static site, and `vercel.json` is included. Import the repository in Vercel (or use the button at the top) and deploy; no settings are needed. Vercel builds `_site/` with `node scripts/build-web.mjs` and redirects `/` to the landing page. Details: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Ideas especially welcome: on-device detectors, lane detection, visual odometry, OSM city import for the simulator, and vehicle adapters (shadow mode first!).

## License

[MIT](LICENSE)
