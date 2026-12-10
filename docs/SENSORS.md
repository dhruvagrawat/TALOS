# Sensors & cameras

TALOS accepts any number of video sources, in any direction, plus optional GNSS/IMU. Each source is a WebSocket connection to `ws(s)://<core>/ws/sensor` that sends one JSON `hello` and then binary frames (see [PROTOCOL.md](PROTOCOL.md)).

## Supported sources

| Source | How | Notes |
| --- | --- | --- |
| **Phone (Android/iOS)** | Open `/apps/web/camera/` | Video + GPS + motion sensors. Optional on-device detection (TensorFlow.js COCO-SSD) sends boxes alongside frames. Needs HTTPS (see below). |
| **USB webcam / HDMI capture stick** | `/apps/web/camera/` in a laptop browser, or `npm run camera:bridge -- --input /dev/video0` | Capture sticks turn any HDMI camera (GoPro, mirrorless) into a webcam. |
| **IP camera (RTSP/ONVIF)** | `npm run camera:bridge -- --input rtsp://…` | Uses ffmpeg with low-latency flags over TCP. |
| **Dashcam** | RTSP/HTTP stream if it has one, otherwise USB/UVC mode | Many Wi-Fi dashcams expose RTSP on the local network. |
| **GoPro** | Webcam mode (USB) → `/dev/videoN`, or its UDP preview stream | Use `--fov 118` for wide, `--fov 90` for linear. |
| **Recorded video** | `--input drive.mp4 --realtime` | Replays a drive as if it were live — great for regression tests. |
| **Simulator** | Built in | Four virtual cameras with exact intrinsics. |

## Mounting guide

| Position | Preset yaw | Priority | Typical use |
| --- | --- | --- | --- |
| `front` | 0° | 5 (critical) | Lead vehicles, signals, pedestrians, lane |
| `front-left` / `front-right` | ±45° | 4 | Intersections, cut-ins |
| `left` / `right` | ±90° | 3 | Lane changes, cyclists, crossing pedestrians |
| `rear` | 180° | 3 | Approaching traffic, reversing |
| `cabin` | 180° | 1 | Driver monitoring (attention, hands on wheel) |

Tips:
* **Front camera:** high and centred behind the windshield (behind the mirror), level with the horizon. Avoid the wiper-free zone's dirt and dashboard reflections (a black cloth on the dash helps).
* Set **Mount height** to the lens height above the road (≈1.2–1.4 m in a car). Monocular ranging scales directly with it: 10 cm of error ≈ 8% range error.
* Mount rigidly. Vibrating phone holders blur frames and break ranging. Suction mounts on glass are best.
* Keep phones cool: shade them and lower `TALOS_BANDWIDTH_KBPS` on hot days — encoding is the main heat source.

### Calibration

Out of the box TALOS uses the mount preset (`packages/protocol/src/index.js → MountPresets`) plus the declared field of view. To refine, send `mount: {x, y, z, yaw, pitch}` in the hello (metres/degrees, ego frame: x forward, y right, z up; yaw + = right; pitch + = down). Roadmap: automatic extrinsic calibration from lane lines and vanishing points.

## Bandwidth & latency management

* The Core assigns each camera `{fps, quality, scale}` so the **sum fits `TALOS_BANDWIDTH_KBPS`**. Front cameras keep frame rate; low-priority cameras lose resolution first.
* Cameras obey the budget and **skip frames when the socket is congested** (`bufferedAmount` check) — they never queue.
* The Core re-measures actual bitrate every 2 s and corrects its size model per camera, so scene complexity (night noise, foliage) is accounted for.
* Typical budgets: 6 Mbps on 5 GHz Wi-Fi handles a 720p front camera at 30 fps plus three 15 fps side/rear cameras.

## HTTPS for phone cameras

`getUserMedia` (camera access) is only allowed on `https://` or `localhost`.

```bash
# Option A: tunnel (no certificates to manage)
cloudflared tunnel --url http://localhost:8080      # gives https://<random>.trycloudflare.com

# Option B: local certificate
mkcert -install && mkcert 192.168.1.20               # your laptop's LAN IP
TALOS_TLS_CERT=192.168.1.20.pem TALOS_TLS_KEY=192.168.1.20-key.pem npm run dev
# phone: https://192.168.1.20:8080/apps/web/camera/
```

For a car, the simplest topology is: edge computer (laptop/mini-PC) as a **Wi-Fi hotspot**, phones join it. No internet needed except for map tiles and fleet uploads.

## GNSS & IMU

* GNSS frames: `[lat, lon, alt, accuracy, speed, heading]` (Float64). The first fix anchors the local map.
* IMU frames: `[ax, ay, az, gx, gy, gz]` (Float32, m/s² and rad/s) at up to 50 Hz.
* Currently GNSS drives localisation directly; IMU is recorded and forwarded for the upcoming visual-inertial odometry.
