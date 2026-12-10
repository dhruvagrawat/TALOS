# Getting started

## 1. Try it with zero setup

Open the hosted simulator (if you deployed the site to Vercel, see [Deployment](DEPLOYMENT.md)) or run the static site locally:

```bash
npm run serve:web          # http://localhost:5173/apps/web/  (no install needed)
```

The simulator runs the whole autopilot **in your browser**. Press `H` for controls.

## 2. Run the full stack

Requirements: **Node.js 20+** (and optionally `ffmpeg` for dashcams/IP cams, Python 3.10+ for `ml/`).

```bash
git clone https://github.com/dhruvagrawat/TALOS
cd TALOS
npm install
cp .env.example .env        # optional: tweak ports, budget, adapters
npm run dev
```

`npm run dev` starts two processes:

| Process | Port | Role |
| --- | --- | --- |
| **TALOS Core** (`services/core`) | 8080 | Edge brain: sensor ingest, perception, tracking, planning, safety, vehicle adapter. Also serves the web apps. |
| **TALOS Fleet** (`services/fleet`) | 8090 | Master server: ride reports, hazard map, KPIs. |

Then open:

| URL | What |
| --- | --- |
| <http://localhost:8080/apps/web/sim/?brain=core> | Simulator, driven **by TALOS Core** over WebSocket |
| <http://localhost:8080/apps/web/app/> | Driver app: map, route, engage, live camera thumbnails, hazard reports |
| <http://localhost:8080/apps/web/camera/> | Camera node (open on a phone, see below) |
| <http://localhost:8090/v1/stats> | Fleet KPIs |

### Drive the simulator from the server

1. Open the simulator with `?brain=core` (or click **Brain → TALOS Core** in its side panel).
2. Open the driver app in a second tab. You will see the car on a real OpenStreetMap map — the virtual city is anchored in San Francisco for display.
3. Click anywhere on the simulator's minimap **or** the driver app's map to set a destination, then press **Engage**.
4. Watch `npm run dev`'s log: route, engagement, safety transitions and AEB events are printed, and finished rides are sent to the fleet server.

## 3. Add a real camera (phone)

Browsers only expose cameras to pages served over **HTTPS** or from **localhost**. Pick one:

* **Quickest:** use a tunnel that gives you an HTTPS URL for port 8080 (e.g. `cloudflared tunnel --url http://localhost:8080`) and open `https://<tunnel>/apps/web/camera/` on the phone. Set the Core address to `wss://<tunnel>/ws/sensor`.
* **Local network:** create a certificate (e.g. with `mkcert <laptop-ip>`), then start Core with
  `TALOS_TLS_CERT=certs/<ip>.pem TALOS_TLS_KEY=certs/<ip>-key.pem npm run dev`
  and open `https://<laptop-ip>:8080/apps/web/camera/` on the phone (install mkcert's root CA on the phone, or accept the warning).

On the camera page choose **Mounted facing** (front, rear, left, right…), the lens field of view, and press **Start streaming**. The Core assigns a frame rate/quality budget and the camera appears in the driver app. Details: [SENSORS.md](SENSORS.md).

## 4. Add a dashcam, GoPro or IP camera

```bash
npm run camera:bridge -- --input rtsp://user:pass@192.168.1.50/stream1 --position front --fov 110
npm run camera:bridge -- --input /dev/video0 --position rear --fov 120     # webcam / HDMI capture stick
npm run camera:bridge -- --input drive.mp4 --realtime --position front    # replay a recording
```

## 5. Run the tests

```bash
npm test
```

The suite covers the protocol codec, camera geometry, tracker, routing, planner scenarios (lane keeping, red lights, flickering detections, pedestrians, AEB), the safety supervisor, the bandwidth allocator, the fleet server, and a closed-loop integration test in which a simulated vehicle is driven by a real TALOS Core instance to its destination and the ride report lands on a real fleet server.

## Configuration

All settings are environment variables — see [`.env.example`](../.env.example). The most useful:

| Variable | Default | Meaning |
| --- | --- | --- |
| `TALOS_VEHICLE` | `sim` | `sim` (browser simulator) or `dryrun` (shadow mode: log commands, never actuate) |
| `TALOS_PERCEPTION` | `passthrough` | `passthrough` (detections come from the sensor/sim) or `http` (send frames to `ml/serve`) |
| `TALOS_BANDWIDTH_KBPS` | `6000` | Total uplink budget shared by all cameras |
| `TALOS_SENSOR_TIMEOUT_MS` | `400` | Critical-camera silence before a minimal-risk stop |
| `TALOS_FLEET_URL` | `http://localhost:8090` | Where ride reports go (empty to disable) |
| `TALOS_OSRM_URL` | public OSRM demo | Routing engine for real-world (non-simulator) routes |
