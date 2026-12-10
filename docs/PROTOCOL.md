# Protocol & API

Implementation: [`packages/protocol/src/index.js`](../packages/protocol/src/index.js) — works in Node and browsers.

## WebSocket endpoints (TALOS Core)

| Path | Who connects | Direction |
| --- | --- | --- |
| `/ws/sensor` | Cameras, phones, bridges | sensor → core: `hello`, binary frames, `ping`. core → sensor: `hello` (assigned id), `config`, `pong` |
| `/ws/sim` | The simulator (acts as vehicle **and** sensors) | sim → core: `hello`, `sim_state`, binary video, commands. core → sim: `control`, `route`, `event`, `pong` |
| `/ws/viewer` | Driver app, dashboards | core → viewer: `status` (4 Hz), `event`, `route`, binary thumbnails. viewer → core: commands |

## Binary frames

Little-endian, 24-byte header followed by the payload:

| Offset | Size | Field |
| --- | --- | --- |
| 0 | 2 | magic `0x5441` ("TA") |
| 2 | 1 | version (`1`) |
| 3 | 1 | kind: `1` JPEG · `2` IMU · `3` GNSS · `4` DETECTIONS (UTF-8 JSON) · `5` WebP |
| 4 | 4 | sequence number (uint32) |
| 8 | 8 | capture timestamp, ms since epoch (float64) |
| 16 | 2 | width (px, images only) |
| 18 | 2 | height (px, images only) |
| 20 | 4 | payload length |
| 24 | … | payload |

Why binary: no base64 inflation (+33 %), no JSON parsing of image bytes, and the header is cheap enough to parse on every frame. A frame's sensor identity comes from the WebSocket it arrives on (bound by `hello`).

Payloads: IMU = `Float32[6]` `[ax, ay, az, gx, gy, gz]`; GNSS = `Float64[6]` `[lat, lon, alt, accuracy_m, speed_mps, heading_deg]`; DETECTIONS = JSON array of `{cls, score, bbox:[x,y,w,h], state?}`.

Viewer thumbnails are wrapped as `[uint16 header length][JSON {"sensor": id}\n][TALOS frame]`.

## JSON messages

Every message is `{ "type": string, "t": ms, ...body }`.

### `hello` (sensor → core)
```json
{ "type": "hello", "name": "Pixel windshield", "source": "phone", "position": "front",
  "width": 1280, "height": 720, "fov": 68, "mount": { "z": 1.25 },
  "kinds": ["camera", "gnss", "imu"], "onDeviceDetection": false }
```
`position` ∈ `front, rear, left, right, front-left, front-right, cabin`; `mount` overrides the preset `{x, y, z, yaw, pitch}`.

### `config` (core → sensor)
```json
{ "type": "config", "id": "front-1", "fps": 30, "quality": 0.75, "scale": 1, "kbps": 4200 }
```
Sensors must not exceed `fps`, should encode JPEG at `quality` and scale frames by `scale`.

### `hello` (simulator → core)
```json
{ "type": "hello", "role": "vehicle", "geo": { "lat0": 37.7749, "lon0": -122.4194 },
  "graph": { "nodes": [...], "edges": [...] },
  "cameras": [{ "id": "front", "position": "front", "width": 640, "height": 360, "fov": 90, "mount": {...} }] }
```

### `sim_state` (simulator → core, 20 Hz)
```json
{ "type": "sim_state", "pose": { "x": 12.3, "y": -51.2, "yaw": 0.02 }, "speed": 9.8,
  "detections": { "front": [{ "cls": "car", "score": 0.93, "bbox": [301, 160, 42, 31] }] },
  "override": null }
```

### `control` (core → vehicle)
```json
{ "type": "control", "steer": 0.031, "accel": -0.8, "active": true, "state": "ENGAGED",
  "reason": "engaged by driver",
  "plan": { "mode": "FOLLOW", "targetSpeed": 13.9, "remaining": 412, "lead": { "kind": "vehicle", "gap": 18.2 } },
  "tracks": [{ "id": 7, "cls": "car", "x": 40.1, "y": -51.4, "vx": 8.9, "vy": 0 }] }
```
When `active` is `false` the vehicle must ignore steer/accel (the human is driving).

### Commands (viewer or simulator → core)
| Message | Effect |
| --- | --- |
| `{type:"destination", lat, lon}` or `{type:"destination", x, y}` | Plan a route (graph A* or OSRM) |
| `{type:"engage", on:true\|false}` | Engage / disengage (disengaging also acknowledges a FAULT) |
| `{type:"override", kind}` | Driver override — always disengages |
| `{type:"event", hazard:"pothole", note?, at?:{lat,lon}}` | Report a hazard to the fleet |
| `{type:"ping", t}` | → `pong` with `echo` |

## REST (TALOS Core)

| Method & path | Body / query | Returns |
| --- | --- | --- |
| `GET /api/status` | — | Full system snapshot (sensors, localisation, plan, safety, tracks, route, ride, fleet) |
| `GET /api/health` | — | `{ok, uptime}` |
| `POST /api/destination` | `{lat, lon}` or `{x, y}` | `{ok, lengthM}` |
| `POST /api/engage` | `{on?: boolean}` | `{ok, reason?}` |
| `POST /api/report` | `{hazard, note?, at?}` | `{ok, report}` |
| `GET /api/hazards` | `?bbox=w,s,e,n` | Hazards from the fleet server |

Fleet REST API: see [FLEET.md](FLEET.md).
