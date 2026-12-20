# TALOS Drive Log format (TDL v1)

A TALOS Drive Log is one drive in one file: a manifest, newline-delimited JSON telemetry, and the camera frames or videos. Phones, dashcams, a car running TALOS Core and the simulator all write it. The fleet server, the `talos-log` CLI and the ML pipeline all read it.

The reference implementation is [`packages/datalog`](../packages/datalog/src/schema.js). It has no dependencies and runs in browsers and in Node.

## Layout

```
ring-road.talos.zip
├─ manifest.json              what recorded it, cameras + calibration, licence, privacy, stats
├─ telemetry.ndjson           one record per line, sorted by t
├─ frames/front/000000.jpg    camera frames, referenced by frame records…
├─ frames/rear/000000.jpg
└─ video/front.mp4            …or one video per camera, timed by frame records
```

- The archive is a plain zip. Entries are stored or deflated, names are UTF-8, and CRCs are checked on read. You can open one with any unzip tool.
- A folder with the same layout holds the same data; zip it to share it.
- The file extension is `.talos.zip`. Its media type is `application/zip`.

## manifest.json

```json
{
  "format": "talos-drive-log",
  "version": 1,
  "id": "6f0c2c64-5c3e-4b0e-9d1e-3d1f0b7d2a11",
  "createdAt": "2026-11-02T17:41:09.000Z",
  "source": { "kind": "phone", "app": "talos-mobile 0.1.0", "device": "Pixel 7" },
  "vehicle": { "type": "car", "make": "Maruti", "model": "Swift", "wheelbase": 2.45 },
  "cameras": [
    {
      "id": "front", "position": "front", "width": 1280, "height": 720, "fps": 10, "fov": 78,
      "mount": { "x": 0.3, "y": 0, "z": 1.25, "pitch": -2.1, "roll": 0.4, "yaw": 0.0 },
      "intrinsics": { "fx": 812.4, "fy": 811.9, "cx": 640.2, "cy": 361.7, "k1": -0.21, "k2": 0.05 }
    }
  ],
  "sensors": { "gps": { "rateHz": 1 }, "imu": { "rateHz": 50, "orientation": "device" } },
  "region": { "city": "New Delhi", "country": "IN", "drivingSide": "left" },
  "privacy": { "trimmedM": 200, "zones": 1, "timeCoarsened": true, "blurred": false },
  "license": "CC-BY-4.0",
  "contributor": { "handle": "optional-public-handle" },
  "notes": "",
  "stats": { "durationS": 1260, "distanceM": 9800, "records": 71230, "metrics": { "…": "written by finalize()" } }
}
```

| Field | Required | Meaning |
| --- | --- | --- |
| `format`, `version` | yes | Always `talos-drive-log` and `1`. Readers refuse other versions. |
| `id` | yes | 6–64 characters of letters, digits, `-` and `_`. A UUID v4 is used by default. The fleet appends a hash suffix if an id is already taken. |
| `createdAt` | yes | ISO-8601 time of the first record. After the privacy filter it is coarsened to the minute. |
| `source.kind` | yes | `sim`, `phone`, `dashcam`, `gopro`, `car`, `ipcam` or `other`. |
| `license` | yes | `CC-BY-4.0` (default), `CC0-1.0`, `CC-BY-SA-4.0` or `ODbL-1.0`. |
| `cameras[]` | yes (may be empty) | One entry per camera. See below. |
| `vehicle`, `sensors`, `region`, `contributor`, `notes` | no | Free-form context. Nothing in them is required to identify the contributor. |
| `privacy` | no | What has been removed. Filled in by the privacy filter. |
| `stats` | no | Written by `finalize()`. Contains the metrics described in [quality metrics](#quality-metrics). |

### Cameras and calibration

| Field | Unit | Notes |
| --- | --- | --- |
| `id` | | Unique within the drive, for example `front` or `rear`. |
| `position` | | `front`, `front_left`, `front_right`, `left`, `right`, `rear`, `rear_left`, `rear_right` or `cabin`. |
| `width`, `height`, `fps` | px, Hz | Nominal values. Actual timing comes from the frame records. |
| `fov` | degrees | Horizontal field of view. It is needed for monocular ranging. Lens presets: phone main ≈ 70–78°, dashcam ≈ 120–140°, GoPro wide ≈ 118°. |
| `mount.x, y, z` | m | Position relative to the vehicle reference point on the road surface: x forward, y left, z up. `z` (mount height) matters most. |
| `mount.pitch, roll, yaw` | degrees | Pitch is positive nose-up. If you leave these out they are estimated from the IMU. |
| `intrinsics` | px | Full pinhole calibration `fx, fy, cx, cy` with optional `k1, k2, p1, p2, k3`, for example from a checkerboard (`talos-ml calib`). |

Calibration levels, used by the quality score:

- **full**: `intrinsics` are present.
- **estimated**: `fov` and `mount` are present, and the IMU yielded a mount estimate.
- **basic**: `fov` and the mount height are present.
- **none**: neither is present. Ranging will be inaccurate and the camera scores 0 for calibration.

## telemetry.ndjson

Each line is one JSON object. `t` is milliseconds since the start of the drive and records are sorted by `t`. Unknown fields are kept, so writers can add their own as long as they don't reuse the names below.

| type | Required | Optional | Notes |
| --- | --- | --- | --- |
| `gps` | `lat`, `lon` | `alt` (m), `acc` (m, horizontal), `speed` (m/s), `heading` (deg, 0 = north, clockwise), `sats` | A fix at 0,0 is rejected. `speed` must be between 0 and 120 m/s. |
| `imu` | `ax`, `ay`, `az` (m/s², gravity included) | `gx`, `gy`, `gz` (rad/s), `mx`, `my`, `mz` | In the device frame unless `sensors.imu.orientation` is `vehicle`. Readings above 20 g are rejected. |
| `state` | `speed` (m/s) | `steer` (rad, road wheel), `throttle`, `brake` (0..1), `gear`, `rpm`, `yawRate`, `x`, `y`, `z`, `yaw`, `odometer`, `fuel`, `soc` | From CAN/OBD, TALOS Core or the simulator. |
| `control` | none | `steer` (rad), `accel` (m/s²), `mode`, `safety` | What the autopilot asked for. Used for imitation learning and for audits. |
| `frame` | `camera`, `index` | `file`, `pts` (s), `w`, `h` | Either `file` (a path inside the archive) or `pts` (a timestamp in `video/<camera>.mp4`). |
| `objects` | none | `source` (`truth` or `perception`), `list: [{id, cls, x, y, yaw, vx, vy, conf}]` | Simulator ground truth is in local map metres (x east, y south). Perception output is in the vehicle frame (x forward, y left). |
| `event` | `kind` | `value`, `lat`, `lon`, `note` | `hard_brake`, `hard_accel`, `harsh_turn`, `disengage`, `engage`, `hazard`, `collision`, `near_miss`, `aeb`, `override`, `note` or `marker`. |

Example:

```json
{"t":0,"type":"gps","lat":28.63151,"lon":77.21672,"acc":2.4,"speed":11.2,"heading":42}
{"t":20,"type":"imu","ax":0.41,"ay":-0.08,"az":9.79,"gx":0.001,"gy":-0.002,"gz":0.012}
{"t":100,"type":"state","speed":11.3,"steer":0.02,"throttle":0.18,"brake":0,"gear":"3"}
{"t":100,"type":"control","steer":0.021,"accel":0.3,"mode":"CRUISE"}
{"t":500,"type":"frame","camera":"front","index":1,"file":"frames/front/000001.jpg"}
{"t":8420,"type":"event","kind":"hard_brake","value":-3.6}
```

Recommended rates:

| Stream | Rate |
| --- | --- |
| imu | 50–100 Hz |
| gps | 1–10 Hz |
| state and control | 10–20 Hz |
| frames | 2–15 fps per camera |
| objects | 5–10 Hz |

## Quality metrics

`computeMetrics(manifest, records)` in [`metrics.js`](../packages/datalog/src/metrics.js) needs only telemetry, not image decoding. It runs in four places, and they all produce the same numbers:

- in the browser before upload
- in the phone app
- in `talos-log report`
- on the fleet server

**Score breakdown (out of 100)**

| Part | Points | What earns them |
| --- | --- | --- |
| GPS | 30 | Rate ≥ 1 Hz; median accuracy ≤ 5 m; no jumps (implied speed above 70 m/s) and no gaps over 2 s. |
| IMU | 20 | Rate ≥ 20 Hz; measured gravity within 3 % of 9.81; a confident mount/yaw alignment; low vibration. |
| Camera | 30 | Frames present; at least 10 fps; under 5 % dropped; calibration level (full 6, estimated 5, basic 3). |
| Content | 20 | At least 2 minutes; at least 500 m; moving at least 30 % of the time. |

**Grades and acceptance**

- Grades: A ≥ 85, B ≥ 70, C ≥ 55, D ≥ 40, F below 40.
- A drive is **accepted** into the open dataset when all of these hold:
  - the score is ≥ 40
  - there are at least 10 GPS fixes
  - it lasts at least 30 s
  - there are no blocking errors
- Drives that are not accepted are kept for review.

**IMU calibration (how the mount is estimated)**

1. **Pitch and roll.** While the vehicle is stationary (speed under 0.3 m/s), the accelerometer measures only gravity. Its direction gives the mount pitch and roll, and its noise gives the vibration floor.
2. **Yaw.** While moving, the longitudinal acceleration from GPS speed (dv/dt) is correlated against the horizontal accelerometer axes over candidate yaw angles. The best angle is the mount yaw. The correlation `r` sets the confidence: high above 0.8, medium above 0.5.
3. **Clock offset.** The GPS clock offset is found by cross-correlating the same two signals at different lags.

**Driving events**

| Event | Threshold |
| --- | --- |
| Hard brake | ≤ −3.0 m/s² (≈ 0.3 g) |
| Hard acceleration | ≥ 2.5 m/s² |
| Harsh turn | lateral ≥ 3.0 m/s² |

An event must last at least 0.3 s to count. The thresholds follow common telematics practice.

## Privacy filter

`log.privacy({ trimEndsM, zones, coarsenTime })` is also available as `talos-log privacy`:

- **Trim ends.** Drops everything recorded within `trimEndsM` (default 200 m) of the first and last fix. This includes frames and events, so home and work can't be recovered.
- **Zones.** Drops everything inside extra circles `{lat, lon, radiusM}`.
- **Coarsen time.** Keeps the date and time of day to the minute only, and shifts `t` to start at 0.
- **Faces and number plates.** These need a detector, so they are blurred by the ML pipeline (`talos-ml privacy blur`). `privacy.blurred` records whether that has been done.

## API

```js
import { DriveLog } from '@talos/datalog';

const rec = DriveLog.recorder({ source: { kind: 'sim', app: 'my-tool' }, cameras: [{ id: 'front', position: 'front', fov: 90, width: 640, height: 360 }] });
rec.push('gps', { lat: 28.6315, lon: 77.2167, speed: 0 });
rec.frame('front', jpegBytes, {}, 'jpg');
rec.event('marker', { note: 'start' });
const log = rec.finish();             // DriveLog, finalized (stats + metrics in the manifest)
const zip = log.toZip();              // Uint8Array

const back = await DriveLog.fromZip(zip);
back.validate();                      // { ok, errors, warnings }
back.finalize().metrics;              // score, grade, calibration…
```

The recorder has a cap (2 million records or 1.5 GiB by default). When it reaches the cap, `push` and `frame` return `false` and `rec.full` becomes `true`, so a long drive can't exhaust memory in a browser tab.

## Versioning

Additive changes are not breaking. New optional fields, record types and event kinds keep `version: 1`, and readers ignore what they don't know. Renaming or removing a field, or changing a unit, bumps the version. Readers then refuse the file with a clear error instead of guessing.
