# Getting started

This page gets every part of TALOS running on your machine. For step-by-step walkthroughs of each part, see the [tutorials](tutorials/README.md).

## Prerequisites

| Tool | Version | Needed for |
| --- | --- | --- |
| **Node.js** | 20 or newer (22 recommended; `.nvmrc` pins it) | Everything: Core, Fleet, the simulators, the website, the tools |
| git | any | Cloning and contributing |
| Python | 3.10 or newer | Optional: `ml/` (training, RAG, the perception service) |
| ffmpeg | any recent | Optional: the camera bridge and importing dashcam video |
| Rust | stable, with `wasm32-unknown-unknown` | Optional: only to change the brain; a prebuilt `.wasm` is committed |
| Expo Go | from the Play Store | Optional: the Android app |

Works on Linux, macOS and Windows (PowerShell). Nothing needs a GPU.

## 1. Try it with zero setup

Open [talos.dhruvagrawat.com/drive](https://talos.dhruvagrawat.com/drive), or, from a clone, without installing anything:

```bash
npm run serve:web          # http://localhost:5173/apps/web/sim/delhi.html
```

The whole autopilot runs **in your browser**. Press `H` for controls. Walkthrough: [Tutorial 1](tutorials/01-drive-delhi.md).

## 2. Set up

```bash
git clone https://github.com/dhruvagrawat/TALOS
cd TALOS
npm run setup                  # checks your tools, installs the workspaces, creates .env
```

Add the parts you want:

| Command | Adds |
| --- | --- |
| `npm run setup -- --mobile` | The Expo app in `apps/mobile` |
| `npm run setup -- --ml` | `ml/.venv` with `talos-ml` (NumPy only: gym, evaluation, RAG) |
| `npm run setup -- --ml-train` | The same, plus PyTorch and ONNX for training |
| `npm run setup -- --all` | Everything |

`npm run doctor` re-checks everything at any time and changes nothing: tools, versions, the prebuilt brain, the Delhi world files, installed parts and free ports.

## 3. Run the full stack

```bash
npm run dev
```

This starts two processes:

| Process | Port | Role |
| --- | --- | --- |
| **TALOS Core** (`services/core`) | 8080 | Edge brain: sensor ingest, perception, tracking, planning, safety, vehicle adapter. Also serves the web apps |
| **TALOS Fleet** (`services/fleet`) | 8090 | Master server: ride reports, hazard map, KPIs, drive-log contributions |

Open <http://localhost:8080>. The launcher shows whether Core and Fleet are online and links to every app:

| URL | What |
| --- | --- |
| <http://localhost:8080/apps/web/sim/?brain=core> | Simulator, driven **by TALOS Core** over WebSocket |
| <http://localhost:8080/apps/web/sim/delhi.html> | The Delhi simulator |
| <http://localhost:8080/apps/web/app/> | Driver app: map, route, engage, live camera thumbnails, hazard reports |
| <http://localhost:8080/apps/web/camera/> | Camera node: open it on a phone ([Tutorial 3](tutorials/03-phone-as-camera.md)) |
| <http://localhost:8090/v1/stats> | Fleet KPIs |

**Drive the simulator from Core:**

1. Open the simulator with `?brain=core`.
2. Open the driver app in a second tab, click its map (or the simulator's minimap) to set a destination, and press **Engage autopilot**.
3. Watch the `npm run dev` log: route, engagement, safety transitions and AEB events are printed, and finished rides are sent to Fleet.

Walkthrough, including deliberately breaking things to see the safety supervisor act: [Tutorial 2](tutorials/02-run-the-stack.md).

## 4. Add real cameras

**A phone.** Browsers only allow camera access on **HTTPS** or **localhost**. Either:

- use a tunnel: `cloudflared tunnel --url http://localhost:8080`, then open `https://<tunnel>/apps/web/camera/` on the phone; or
- make a local certificate: `mkcert <laptop-ip>`, start Core with `TALOS_TLS_CERT=<ip>.pem TALOS_TLS_KEY=<ip>-key.pem npm run dev`, and open `https://<laptop-ip>:8080/apps/web/camera/`.

**A dashcam, GoPro, IP camera, webcam or video file** (needs ffmpeg):

```bash
npm run camera:bridge -- --input rtsp://user:pass@192.168.1.50/stream1 --position front --fov 110
npm run camera:bridge -- --input /dev/video0 --position rear --fov 120     # webcam / HDMI capture stick
npm run camera:bridge -- --input drive.mp4 --realtime --position front    # replay a recording
```

Details: [Sensors & cameras](SENSORS.md) and [Tutorial 3](tutorials/03-phone-as-camera.md).

## 5. The Android app

```bash
cd apps/mobile && npx expo start
```

Scan the QR code with Expo Go. The app opens in demo mode. Point it at Core under **Settings → Connect to → TALOS Core**, using your computer's LAN address. [Tutorial 4](tutorials/04-mobile-app.md).

## 6. Machine learning

```bash
source ml/.venv/bin/activate       # Windows: ml\.venv\Scripts\activate
talos-ml --help
```

Train a policy in about 8 minutes on a CPU: [Tutorial 7](tutorials/07-train-a-policy.md). Full guide: [AI / ML](AI_ML.md).

## 7. Run the tests

| Command | Covers |
| --- | --- |
| `npm test` | Protocol, camera geometry, tracker, routing, planner scenarios (red lights, flickering detections, pedestrians, AEB), the safety supervisor, bandwidth, fleet server, drive logs, **Rust ⇄ JavaScript parity**, and a closed loop where a real Core drives a vehicle to its destination |
| `npm run test:rust` | The brain's native Rust tests |
| `npm run check:docs` | Every link and anchor in the Markdown, and the tutorial format |
| `cd ml && pytest` | The gym on the real Delhi graph, expert, policies, data tools, RAG |
| `cd apps/mobile && npm run typecheck && npm test` | The app's types, link handling and demo car |

CI runs all of them on every pull request.

## Configuration

All settings are environment variables. `npm run setup` copies [`.env.example`](../.env.example) to `.env`, which documents every one. The most useful:

| Variable | Default | Meaning |
| --- | --- | --- |
| `TALOS_VEHICLE` | `sim` | `sim` (browser simulator) or `dryrun` (shadow mode: log commands, never actuate) |
| `TALOS_BRAIN_ENGINE` | `rust` | `rust` (WebAssembly) or `js` (reference implementation) |
| `TALOS_PERCEPTION` | `passthrough` | `passthrough` (detections come from the sensor or simulator) or `http` (send frames to `ml/serve`) |
| `TALOS_BANDWIDTH_KBPS` | `6000` | Total uplink budget shared by all cameras |
| `TALOS_SENSOR_TIMEOUT_MS` | `400` | Critical-camera silence before a minimal-risk stop |
| `TALOS_FLEET_URL` | `http://localhost:8090` | Where ride reports go (empty to disable) |
| `TALOS_OSRM_URL` | public OSRM demo | Routing engine for real-world (non-simulator) routes |

## Troubleshooting

| Problem | Fix |
| --- | --- |
| Anything odd | `npm run doctor` first |
| `EADDRINUSE` on 8080 or 8090 | An earlier `npm run dev` is still running; `npm run doctor` shows which ports are taken |
| Phone camera page: camera blocked | It needs HTTPS: see step 4 |
| Simulator is slow | `?lowres&noshadows`, and close other tabs |
| Engages, then a minimal-risk stop: "lost front" | Camera frames arrive too slowly (a slow machine or a weak Wi-Fi link): the supervisor is doing its job. See [Tutorial 2 → Troubleshooting](tutorials/02-run-the-stack.md#troubleshooting) |
