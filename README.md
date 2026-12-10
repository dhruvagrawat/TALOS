<p align="center">
  <img src="apps/web/assets/favicon.svg" width="72" alt="TALOS logo" />
</p>

<h1 align="center">TALOS</h1>

<p align="center"><b>Self-driving from the cameras you already have.</b><br/>
An open, camera-first, hardware-agnostic autonomy stack — with a 3D simulator that runs in your browser.</p>

<p align="center">
  <a href="https://dhruvagrawat.github.io/TALOS/apps/web/sim/"><b>▶ Launch the simulator</b></a> ·
  <a href="https://dhruvagrawat.github.io/TALOS/">Website</a> ·
  <a href="docs/README.md">Documentation</a> ·
  <a href="#quick-start">Quick start</a>
</p>

<p align="center"><img src="apps/web/assets/sim-preview.jpg" alt="TALOS simulator: a white car with a cyan light bar drives itself through a city; four camera feeds with detection boxes run along the bottom, a minimap and planner status are overlaid" width="900" /></p>

---

## What is TALOS?

Most self-driving stacks start with a $10,000 sensor roof. TALOS starts with what's in your pocket.

* **Any camera, any direction.** Phones, dashcams, GoPros, IP cameras, USB/HDMI capture — front, rear, sides, corners, cabin. Declare where it's mounted and its field of view; TALOS does the geometry.
* **One fast edge brain.** *TALOS Core* ingests every feed over WebSocket, keeps them inside a bandwidth budget, fuses them into a single 3D picture of the road, plans, and drives — in about **0.3 ms of compute per 20 Hz cycle**.
* **The human always wins.** A small, deterministic safety supervisor rate-limits every command, watches every critical sensor, and brings the car to a controlled stop if anything goes quiet.
* **Navigation for people.** A driver app with OpenStreetMap search and routing, live camera thumbnails, one-tap engage and hazard reporting.
* **Every ride makes the next one better.** Rides and hazards flow to a *fleet* ("master") server that builds a shared hazard map and feeds future training and retrieval.
* **Test before you drive.** A procedurally generated 3D city with traffic, pedestrians, signals, day/night and fog, where the *real* autopilot drives using only its four virtual cameras.

> ⚠️ **Research project.** TALOS is not certified for public roads. Do not use it to control a real vehicle outside a closed course. See [docs/SAFETY.md](docs/SAFETY.md).

## How it works

```mermaid
flowchart LR
  A["📱 Phones · 🎥 dashcams · 🏄 GoPros<br/>🏙️ simulator cameras"] -- "binary JPEG frames<br/>(budgeted, latest-wins)" --> B
  subgraph B["TALOS Core (edge)"]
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

## Quick start

**Just look:** open the [hosted simulator](https://dhruvagrawat.github.io/TALOS/apps/web/sim/) — the autopilot runs entirely in your browser.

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

**Tests:** `npm test` — protocol, camera geometry, tracker, routing, planner scenarios (red lights, flickering detections, pedestrians, AEB), safety supervisor, bandwidth allocator, fleet server, and a closed-loop integration test where a vehicle is driven by a real Core to its destination.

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
├── packages/
│   ├── autopilot/         the brain: camera model, tracker, road graph, planner, safety, budget
│   └── protocol/          binary frame + JSON message protocol (Node & browser)
├── services/
│   ├── core/              TALOS Core — edge server: sensors, perception, control loop, adapters
│   └── fleet/             TALOS Fleet — master server: rides, hazard map, KPIs
├── ml/                    perception service (YOLO), ride memory (retrieval), training roadmap
├── scripts/               dev orchestrator, static server, camera bridge, Pages build
└── docs/                  everything else
```

The brain (`@talos/autopilot`) is dependency-free ES modules that run unchanged in the browser and in Node, so the simulator, the tests and the vehicle all run **the same code**.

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
| [Deployment](docs/DEPLOYMENT.md) | GitHub Pages, edge hardware, services |
| [Roadmap](docs/ROADMAP.md) | What's next |

## Deploying the website

Push to `main` and the **Deploy site** workflow publishes the landing page and simulator to GitHub Pages. One-time setup: *Settings → Pages → Source: GitHub Actions*. Details: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Ideas especially welcome: on-device detectors, lane detection, visual odometry, OSM city import for the simulator, and vehicle adapters (shadow mode first!).

## License

[MIT](LICENSE)
